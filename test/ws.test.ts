import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { connect as tcpConnect, type AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { acceptWebSocket } from "../src/ws.js";

function makeClientFrame(opcode: number, payload: Buffer, fin = true, masked = true): Buffer {
  const len = payload.length;
  const mb = masked ? 0x80 : 0;
  let hdr: Buffer;
  if (len < 126) {
    hdr = Buffer.alloc(2);
    hdr[0] = (fin ? 0x80 : 0) | opcode;
    hdr[1] = mb | len;
  } else if (len < 65536) {
    hdr = Buffer.alloc(4);
    hdr[0] = (fin ? 0x80 : 0) | opcode;
    hdr[1] = mb | 126;
    hdr.writeUInt16BE(len, 2);
  } else {
    hdr = Buffer.alloc(10);
    hdr[0] = (fin ? 0x80 : 0) | opcode;
    hdr[1] = mb | 127;
    hdr.writeBigUInt64BE(BigInt(len), 2);
  }
  if (!masked) return Buffer.concat([hdr, payload]);
  const key = randomBytes(4);
  const body = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i += 1) body[i] = payload[i]! ^ key[i & 3]!;
  return Buffer.concat([hdr, key, body]);
}

function connectWs(port: number) {
  return new Promise<{
    send: (b: Buffer) => void;
    readFrame: () => Promise<{ opcode: number; payload: Buffer }>;
    acceptHeader: string;
    expectedAccept: string;
    destroy: () => void;
  }>((resolve, reject) => {
    const key = randomBytes(16).toString("base64");
    const expectedAccept = createHash("sha1")
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    const sock = tcpConnect(port, "127.0.0.1", () => {
      sock.write(
        `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\n` +
          `Connection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    let ready = false;
    let buf = Buffer.alloc(0);
    const q: Array<{ opcode: number; payload: Buffer }> = [];
    const w: Array<(f: { opcode: number; payload: Buffer }) => void> = [];
    const parse = () => {
      while (buf.length >= 2) {
        const opcode = buf[0]! & 0x0f;
        let len = buf[1]! & 0x7f;
        let off = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          off = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          off = 10;
        }
        if (buf.length < off + len) return;
        const payload = Buffer.from(buf.subarray(off, off + len));
        buf = buf.subarray(off + len);
        const f = { opcode, payload };
        const fn = w.shift();
        if (fn) fn(f);
        else q.push(f);
      }
    };
    sock.on("data", (c: Buffer) => {
      buf = Buffer.concat([buf, c]);
      if (!ready) {
        const sep = buf.indexOf("\r\n\r\n");
        if (sep === -1) return;
        ready = true;
        const hdrs = buf.subarray(0, sep).toString("utf-8");
        const m = hdrs.match(/Sec-WebSocket-Accept:\s*([^\r\n]+)/i);
        buf = buf.subarray(sep + 4);
        parse();
        resolve({
          send: (b) => sock.write(b),
          readFrame: () =>
            new Promise((r) => {
              const x = q.shift();
              if (x) r(x);
              else w.push(r);
            }),
          acceptHeader: m ? m[1]!.trim() : "",
          expectedAccept,
          destroy: () => sock.destroy(),
        });
        return;
      }
      parse();
    });
    sock.on("error", reject);
  });
}

describe("RFC 6455 WsConnection", () => {
  it("handles handshake, small/medium/large payloads, fragmented frames, and ping/pong", async () => {
    const srv = createServer();
    srv.on("upgrade", (req, socket, head) => {
      const ws = acceptWebSocket(req, socket, head, { maxPayloadBytes: 256 * 1024 });
      ws?.on("message", (msg: string) => ws.sendText(msg));
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = (srv.address() as AddressInfo).port;
    const c = await connectWs(port);
    try {
      assert.equal(c.acceptHeader, c.expectedAccept);

      for (const size of [12, 300, 70000]) {
        const text = "x".repeat(size);
        c.send(makeClientFrame(0x1, Buffer.from(text, "utf-8")));
        const echo = await c.readFrame();
        assert.equal(echo.opcode, 0x1);
        assert.equal(echo.payload.toString("utf-8"), text);
      }

      // Fragmented UTF-8 message across 3 frames
      c.send(makeClientFrame(0x1, Buffer.from("hello "), false));
      c.send(makeClientFrame(0x0, Buffer.from("上海"), false));
      c.send(makeClientFrame(0x0, Buffer.from("租房"), true));
      const frag = await c.readFrame();
      assert.equal(frag.payload.toString("utf-8"), "hello 上海租房");

      // Ping -> Pong
      c.send(makeClientFrame(0x9, Buffer.from("hb")));
      const pong = await c.readFrame();
      assert.equal(pong.opcode, 0xA);
      assert.equal(pong.payload.toString("utf-8"), "hb");
    } finally {
      c.destroy();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it("rejects unmasked client frames (1002) and oversized payloads (1009)", async () => {
    const srv = createServer();
    srv.on("upgrade", (req, socket, head) => {
      acceptWebSocket(req, socket, head, { maxPayloadBytes: 64 });
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = (srv.address() as AddressInfo).port;

    const c1 = await connectWs(port);
    try {
      c1.send(makeClientFrame(0x1, Buffer.from("nope"), true, false));
      const f1 = await c1.readFrame();
      assert.equal(f1.opcode, 0x8);
      assert.equal(f1.payload.readUInt16BE(0), 1002);
    } finally {
      c1.destroy();
    }

    const c2 = await connectWs(port);
    try {
      c2.send(makeClientFrame(0x1, Buffer.alloc(128, 65), true, true));
      const f2 = await c2.readFrame();
      assert.equal(f2.opcode, 0x8);
      assert.equal(f2.payload.readUInt16BE(0), 1009);
    } finally {
      c2.destroy();
    }

    // 1-byte close frame payload rejected with 1002
    const c3 = await connectWs(port);
    try {
      c3.send(makeClientFrame(0x8, Buffer.from([0x03]), true, true));
      const f3 = await c3.readFrame();
      assert.equal(f3.opcode, 0x8);
      assert.equal(f3.payload.readUInt16BE(0), 1002);
    } finally {
      c3.destroy();
    }

    // Reserved close status code 1005 rejected with 1002
    const c4 = await connectWs(port);
    try {
      const badCode = Buffer.alloc(2);
      badCode.writeUInt16BE(1005, 0);
      c4.send(makeClientFrame(0x8, badCode, true, true));
      const f4 = await c4.readFrame();
      assert.equal(f4.opcode, 0x8);
      assert.equal(f4.payload.readUInt16BE(0), 1002);
    } finally {
      c4.destroy();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});
