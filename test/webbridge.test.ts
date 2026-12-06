import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect as tcpConnect, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { BridgeServer, stopBridgeDaemon } from "../src/bridge-server.js";
import { loadConfig } from "../src/core.js";
import { RentError } from "../src/types.js";
import {
  DEFAULT_BRIDGE_URL,
  WebBridgeClient,
  classifyPageState,
  fetchDaemonStatus,
  isLegacyExternalBridgeUrl,
} from "../src/webbridge.js";

function encodeClientFrame(opcode: number, payload: Buffer, fin = true, masked = true): Buffer {
  const len = payload.length;
  let hdr: Buffer;
  const maskBit = masked ? 0x80 : 0;
  if (len < 126) {
    hdr = Buffer.alloc(2);
    hdr[0] = (fin ? 0x80 : 0) | (opcode & 0x0f);
    hdr[1] = maskBit | len;
  } else if (len < 65536) {
    hdr = Buffer.alloc(4);
    hdr[0] = (fin ? 0x80 : 0) | (opcode & 0x0f);
    hdr[1] = maskBit | 126;
    hdr.writeUInt16BE(len, 2);
  } else {
    hdr = Buffer.alloc(10);
    hdr[0] = (fin ? 0x80 : 0) | (opcode & 0x0f);
    hdr[1] = maskBit | 127;
    hdr.writeBigUInt64BE(BigInt(len), 2);
  }
  if (!masked) return Buffer.concat([hdr, payload]);
  const key = randomBytes(4);
  const out = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i += 1) out[i] = payload[i]! ^ key[i & 3]!;
  return Buffer.concat([hdr, key, out]);
}

interface RawWsClient {
  socket: Socket;
  statusLine: string;
  sendJson: (obj: unknown) => void;
  nextFrame: () => Promise<{ opcode: number; payload: Buffer }>;
  close: () => void;
}

function openRawWs(port: number, path = "/ws", origin?: string): Promise<RawWsClient> {
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString("base64");
    const socket = tcpConnect(port, "127.0.0.1", () => {
      const headers = [
        `GET ${path} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${key}`,
        "Sec-WebSocket-Version: 13",
      ];
      if (origin) headers.push(`Origin: ${origin}`);
      socket.write(`${headers.join("\r\n")}\r\n\r\n`);
    });

    let handshakeDone = false;
    let buf = Buffer.alloc(0);
    const frameQueue: Array<{ opcode: number; payload: Buffer }> = [];
    const waiters: Array<(f: { opcode: number; payload: Buffer }) => void> = [];

    const flushFrames = () => {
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
        const frame = { opcode, payload };
        const w = waiters.shift();
        if (w) w(frame);
        else frameQueue.push(frame);
      }
    };

    socket.on("data", (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      if (!handshakeDone) {
        const sep = buf.indexOf("\r\n\r\n");
        if (sep === -1) return;
        handshakeDone = true;
        const headerText = buf.subarray(0, sep).toString("utf-8");
        const statusLine = headerText.split("\r\n")[0] || "";
        buf = buf.subarray(sep + 4);
        flushFrames();
        resolve({
          socket,
          statusLine,
          sendJson: (obj) => {
            socket.write(encodeClientFrame(0x1, Buffer.from(JSON.stringify(obj), "utf-8")));
          },
          nextFrame: () =>
            new Promise((res) => {
              const queued = frameQueue.shift();
              if (queued) res(queued);
              else waiters.push(res);
            }),
          close: () => {
            socket.destroy();
          },
        });
        return;
      }
      flushFrames();
    });
    socket.on("error", reject);
  });
}

describe("classifyPageState", () => {
  it("checks CAPTCHA URL and text before minText length", () => {
    const errUrl = classifyPageState(
      { url: "https://sec.douban.com/a", title: "", text: "", textLen: 0, redirected: true },
      200,
    );
    assert.ok(errUrl instanceof RentError);
    assert.equal(errUrl.code, "captcha_required");

    const errText = classifyPageState(
      { url: "https://example.com/list", title: "安全验证", text: "请完成下方验证", textLen: 12 },
      200,
    );
    assert.equal(errText?.code, "captcha_required");
  });

  it("ignores bare 验证码 in normal booking widgets while catching image CAPTCHA prompts", () => {
    const ok = classifyPageState(
      {
        url: "https://sh.ziroom.com/z/",
        title: "上海租房",
        text: "预约看房 请输入手机验证码 获取验证码 ".repeat(20),
        textLen: 420,
      },
      200,
    );
    assert.equal(ok, null);

    const bad = classifyPageState(
      {
        url: "https://sh.ziroom.com/z/",
        title: "验证",
        text: "请输入图中验证码后继续访问",
        textLen: 300,
      },
      200,
    );
    assert.equal(bad?.code, "captcha_required");
  });

  it("detects redirected login pages even with empty text", () => {
    const redir = classifyPageState(
      { url: "https://accounts.douban.com/passport/login", title: "登录", text: "", textLen: 0, redirected: true },
      100,
    );
    assert.equal(redir?.code, "login_required");

    const gate = classifyPageState(
      {
        url: "https://www.douban.com/group/topic/123/",
        title: "豆瓣",
        text: "没有访问权限，请登录后重试",
        textLen: 20,
      },
      100,
    );
    assert.equal(gate?.code, "login_required");
  });

  it("returns page_not_loaded when clean page text is shorter than minText", () => {
    const shortErr = classifyPageState(
      { url: "https://sh.ziroom.com/z/", title: "", text: "loading...", textLen: 10 },
      200,
    );
    assert.equal(shortErr?.code, "page_not_loaded");
  });
});

describe("BridgeServer + WebBridgeClient end-to-end security and RPC", () => {
  it("enforces bearer auth, Origin blocking, action whitelist, domain allowlist, and RPC flow", async () => {
    const token = randomBytes(32).toString("hex");
    const srv = new BridgeServer({ port: 0, token, version: "0.2.0", heartbeatMs: 0 });
    const port = await srv.listen();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // /status works without token and never leaks token
      const st0 = await fetchDaemonStatus(baseUrl);
      assert.equal(st0.running, true);
      assert.equal(st0.bridge, "cn-rent-bridge");
      assert.equal(st0.extension_connected, false);
      assert.ok(!JSON.stringify(st0).includes(token));

      // Cross-origin webpage blocked on HTTP and WebSocket
      const corsStatus = await fetch(`${baseUrl}/status`, {
        headers: { origin: "https://evil.example" },
      });
      assert.equal(corsStatus.status, 403);

      const badWsOrigin = await openRawWs(port, "/ws", "https://evil.example");
      assert.match(badWsOrigin.statusLine, /403/);
      badWsOrigin.close();

      // Missing / invalid bearer token returns 401
      const noAuth = new WebBridgeClient("ziroom", baseUrl, 5000, "");
      await assert.rejects(
        () => noAuth.call("close_session"),
        (err: unknown) => err instanceof RentError && err.code === "unauthorized",
      );

      // Non-loopback bridge URL rejected client-side so token cannot leak
      assert.throws(
        () => new WebBridgeClient("ziroom", "https://evil.example:17890", 5000, token),
        (err: unknown) => err instanceof RentError && err.code === "url_not_allowed",
      );

      // Wrong WS hello token closes socket with 4001
      const badTokWs = await openRawWs(port, "/ws", "chrome-extension://testext");
      assert.match(badTokWs.statusLine, /101/);
      badTokWs.sendJson({ type: "hello", token: "wrong-token" });
      const closeFrame = await badTokWs.nextFrame();
      assert.equal(closeFrame.opcode, 0x8);
      assert.equal(closeFrame.payload.readUInt16BE(0), 4001);
      badTokWs.close();

      // Arbitrary evaluate action rejected (zero eval)
      const client = new WebBridgeClient("ziroom", baseUrl, 5000, token);
      await assert.rejects(
        () => client.call("evaluate", { code: "alert(1)" }),
        (err: unknown) => err instanceof RentError && err.code === "unsupported_action",
      );

      // Non-rental URL rejected both client-side and server-side
      await assert.rejects(
        () => client.open("https://bank.example.com/", "cn-rent:ziroom"),
        (err: unknown) => err instanceof RentError && err.code === "url_not_allowed",
      );
      const rawBadUrl = await fetch(`${baseUrl}/command`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: "open_tab", session: "ziroom", args: { url: "https://bank.example.com/" } }),
      });
      assert.equal(rawBadUrl.status, 400);

      // Authenticated extension connection
      const ext = await openRawWs(port, "/ws", "chrome-extension://abcdefghijklmnop");
      assert.match(ext.statusLine, /101/);
      ext.sendJson({
        type: "hello",
        token,
        extension_id: "abcdefghijklmnop",
        extension_version: "0.2.0",
      });
      const welcome = JSON.parse((await ext.nextFrame()).payload.toString("utf-8")) as { type: string };
      assert.equal(welcome.type, "welcome");

      const st1 = await fetchDaemonStatus(baseUrl);
      assert.equal(st1.extension_connected, true);
      assert.equal(st1.extension_version, "0.2.0");

      // Handle open_tab -> wait -> extract -> close_session round trip
      const seenActions: string[] = [];
      const loopDone = (async () => {
        for (let i = 0; i < 4; i += 1) {
          const frame = await ext.nextFrame();
          const req = JSON.parse(frame.payload.toString("utf-8")) as {
            id: string;
            action: string;
            args?: Record<string, unknown>;
          };
          seenActions.push(req.action);
          if (req.action === "open_tab") {
            ext.sendJson({ type: "response", id: req.id, ok: true, data: { tabId: 77, reused: false } });
          } else if (req.action === "wait") {
            ext.sendJson({ type: "response", id: req.id, ok: true, data: { ok: true, timedOut: false } });
          } else if (req.action === "extract") {
            assert.equal(req.args?.extractor, "ziroom_list");
            ext.sendJson({ type: "response", id: req.id, ok: true, data: { has_box: true, items: [] } });
          } else if (req.action === "close_session") {
            ext.sendJson({ type: "response", id: req.id, ok: true, data: { closed: 1 } });
          }
        }
      })();

      const tab = await client.open("https://sh.ziroom.com/z/z2/", "cn-rent:ziroom");
      assert.equal(tab.id, 77);
      const w = await tab.wait({ selector: ".Z_list-box", timeoutMs: 2000 });
      assert.equal(w.ok, true);
      const extracted = await tab.extract<{ has_box: boolean; items: unknown[] }>("ziroom_list");
      assert.equal(extracted.has_box, true);
      const closed = await client.closeSession();
      assert.equal(closed.closed, 1);
      await loopDone;
      assert.deepEqual(seenActions, ["open_tab", "wait", "extract", "close_session"]);

      // Replacement extension rejects in-flight RPC on previous socket instead of hanging
      const inflightReplace = tab.extract("page_state");
      await ext.nextFrame();
      const ext2 = await openRawWs(port, "/ws", "chrome-extension://abcdefghijklmnop");
      ext2.sendJson({
        type: "hello",
        token,
        extension_id: "abcdefghijklmnop",
        extension_version: "0.2.0",
      });
      const w2 = JSON.parse((await ext2.nextFrame()).payload.toString("utf-8")) as { type: string };
      assert.equal(w2.type, "welcome");
      await assert.rejects(
        () => inflightReplace,
        (err: unknown) => err instanceof RentError && err.code === "extension_not_connected",
      );
      ext.close();

      // Abrupt disconnect rejects in-flight RPC immediately
      const inflight = tab.extract("page_state");
      await ext2.nextFrame();
      ext2.close();
      await assert.rejects(
        () => inflight,
        (err: unknown) => err instanceof RentError && err.code === "extension_not_connected",
      );

      // Invalid Host header blocked (DNS rebinding defense)
      const rebindStatus = await new Promise<string>((resolve, reject) => {
        const s = tcpConnect(port, "127.0.0.1", () => {
          s.write("GET /status HTTP/1.1\r\nHost: rebind.evil.example\r\nConnection: close\r\n\r\n");
        });
        let raw = "";
        s.on("data", (c: Buffer) => {
          raw += c.toString("utf-8");
        });
        s.on("end", () => resolve(raw.split("\r\n")[0] || ""));
        s.on("error", reject);
      });
      assert.match(rebindStatus, /403/);
    } finally {
      await srv.close();
    }
  });

  it("never sends bearer token to foreign service and ignores legacy daemon_url on port 10086", async () => {
    let sawAuthHeader = false;
    const foreign = createServer((req, res) => {
      if (req.headers.authorization) sawAuthHeader = true;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ running: true, version: "9.9.9" }));
    });
    await new Promise<void>((resolve) => foreign.listen(0, "127.0.0.1", resolve));
    const fPort = (foreign.address() as AddressInfo).port;
    try {
      const st = await fetchDaemonStatus(`http://127.0.0.1:${fPort}`);
      assert.equal(st.running, false);
      assert.match(st.error || "", /cn-rent-bridge/);

      const clientToForeign = new WebBridgeClient("ziroom", `http://127.0.0.1:${fPort}`, 2000, "secret-token");
      await assert.rejects(
        () => clientToForeign.call("close_session"),
        (err: unknown) => err instanceof RentError && err.code === "bad_daemon_response",
      );
      assert.equal(sawAuthHeader, false);
    } finally {
      await new Promise<void>((resolve) => {
        foreign.close(() => resolve());
        foreign.closeAllConnections?.();
      });
    }

    assert.equal(isLegacyExternalBridgeUrl("http://127.0.0.1:10086"), true);
    assert.equal(isLegacyExternalBridgeUrl("http://127.0.0.1:17890"), false);

    const tmp = mkdtempSync(join(tmpdir(), "cn-rent-legacy-"));
    const prevHome = process.env.CN_RENT_HOME;
    try {
      const cfgFile = join(tmp, "config.json");
      writeFileSync(
        cfgFile,
        JSON.stringify({
          profile: { name: "t", city_name: "上海", city_code: "sh", city_slug: "shanghai", commute_anchor: "x", target_area: "x" },
          preferences: { whole_only: true, prefer_one_bedroom: true, has_pet: false },
          budget: {
            max_pure_rent_rmb: 5000,
            target_total_low_rmb: 5400,
            max_total_monthly_rmb: 5600,
            est_utilities_low_rmb: 180,
            est_utilities_high_rmb: 320,
            non_ziroom_utilities_low_rmb: 150,
            non_ziroom_utilities_high_rmb: 300,
            ziroom_whole_service_fee_rate: 0.08,
            ziroom_share_service_fee_rate: 0.1,
            lease_months_for_amortization: 12,
          },
          scan: { daemon_url: "http://127.0.0.1:10086", delay_ms: 0, enabled_platforms: ["ziroom"], ziroom_queries: [], wellcee_queries: [], douban_group: "", douban_keywords: [] },
          commute_tiers: {},
          paths: { workspace_dir: ".", state_file: "./state.json", tracker_file: "./tracker.md", risk_dir: "./risk-reports" },
        }),
      );
      const loaded = loadConfig(cfgFile);
      assert.equal(loaded.scan.bridge_url, DEFAULT_BRIDGE_URL);

      // stopBridgeDaemon cleans stale PID file without signaling process.pid
      process.env.CN_RENT_HOME = tmp;
      writeFileSync(join(tmp, "bridge.pid"), JSON.stringify({ pid: process.pid, port: fPort }));
      const stopRes = await stopBridgeDaemon(fPort);
      assert.equal(stopRes.stopped, false);
      assert.match(stopRes.message, /stale pid file/);
    } finally {
      if (prevHome === undefined) delete process.env.CN_RENT_HOME;
      else process.env.CN_RENT_HOME = prevHome;
      rmSync(tmp, { recursive: true, force: true });
    }

    const dead = await fetchDaemonStatus(`http://127.0.0.1:${fPort}`, 1000);
    assert.equal(dead.running, false);

    const client = new WebBridgeClient("ziroom", `http://127.0.0.1:${fPort}`, 1000, "tok");
    await assert.rejects(
      () => client.open("https://sh.ziroom.com/z/", "cn-rent:ziroom"),
      (err: unknown) => err instanceof RentError && err.code === "daemon_unreachable",
    );
  });
});
