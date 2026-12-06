import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
export const MAX_WS_PAYLOAD_BYTES = 8 * 1024 * 1024;
export function encodeServerFrame(opcode, payload = Buffer.alloc(0)) {
    const len = payload.length;
    let header;
    if (len < 126) {
        header = Buffer.alloc(2);
        header[0] = 0x80 | (opcode & 0x0f);
        header[1] = len;
    }
    else if (len < 65536) {
        header = Buffer.alloc(4);
        header[0] = 0x80 | (opcode & 0x0f);
        header[1] = 126;
        header.writeUInt16BE(len, 2);
    }
    else {
        header = Buffer.alloc(10);
        header[0] = 0x80 | (opcode & 0x0f);
        header[1] = 127;
        header.writeBigUInt64BE(BigInt(len), 2);
    }
    return Buffer.concat([header, payload]);
}
export class WsConnection extends EventEmitter {
    socket;
    buf = Buffer.alloc(0);
    fragOpcode = null;
    fragChunks = [];
    fragTotalBytes = 0;
    closed = false;
    maxPayloadBytes;
    constructor(socket, initialHead = Buffer.alloc(0), opts = {}) {
        super();
        this.socket = socket;
        this.maxPayloadBytes = opts.maxPayloadBytes ?? MAX_WS_PAYLOAD_BYTES;
        this.socket.on("data", (chunk) => {
            if (this.closed)
                return;
            this.buf = this.buf.length > 0 ? Buffer.concat([this.buf, chunk]) : chunk;
            this.drain();
        });
        this.socket.on("error", (err) => {
            this.emit("error", err);
            this.finalizeClose(1006, err.message);
            if (!this.socket.destroyed)
                this.socket.destroy();
        });
        this.socket.on("close", () => {
            this.finalizeClose(1006, "");
        });
        this.socket.on("end", () => {
            if (!this.socket.destroyed)
                this.socket.destroy();
            this.finalizeClose(1000, "");
        });
        if (initialHead.length > 0) {
            this.buf = initialHead;
            queueMicrotask(() => this.drain());
        }
    }
    get isOpen() {
        return !this.closed && !this.socket.destroyed;
    }
    sendText(text) {
        if (!this.isOpen)
            return;
        const data = Buffer.from(text, "utf-8");
        this.socket.write(encodeServerFrame(0x1, data));
    }
    sendPing(payload = Buffer.alloc(0)) {
        if (!this.isOpen)
            return;
        this.socket.write(encodeServerFrame(0x9, payload.subarray(0, 125)));
    }
    close(code = 1000, reason = "") {
        if (this.closed)
            return;
        const reasonBuf = Buffer.from(reason, "utf-8").subarray(0, 123);
        const body = Buffer.alloc(2 + reasonBuf.length);
        body.writeUInt16BE(code, 0);
        reasonBuf.copy(body, 2);
        try {
            if (!this.socket.destroyed) {
                this.socket.write(encodeServerFrame(0x8, body));
                this.socket.end();
            }
        }
        catch {
            // ignore socket teardown error
        }
        this.finalizeClose(code, reason);
    }
    finalizeClose(code, reason) {
        if (this.closed)
            return;
        this.closed = true;
        this.buf = Buffer.alloc(0);
        this.fragChunks = [];
        this.emit("close", code, reason);
    }
    fail(code, reason) {
        this.close(code, reason);
        if (!this.socket.destroyed)
            this.socket.destroy();
    }
    drain() {
        while (!this.closed && this.buf.length >= 2) {
            const b0 = this.buf[0];
            const b1 = this.buf[1];
            const fin = (b0 & 0x80) !== 0;
            const rsv = b0 & 0x70;
            const opcode = b0 & 0x0f;
            const masked = (b1 & 0x80) !== 0;
            let payloadLen = b1 & 0x7f;
            let offset = 2;
            if (rsv !== 0) {
                this.fail(1002, "unsupported RSV bits");
                return;
            }
            // RFC 6455 section 5.1 requires all client-to-server frames to be masked.
            if (!masked) {
                this.fail(1002, "unmasked client frame");
                return;
            }
            if (payloadLen === 126) {
                if (this.buf.length < offset + 2)
                    return;
                payloadLen = this.buf.readUInt16BE(offset);
                offset += 2;
            }
            else if (payloadLen === 127) {
                if (this.buf.length < offset + 8)
                    return;
                const bigLen = this.buf.readBigUInt64BE(offset);
                if (bigLen > BigInt(this.maxPayloadBytes)) {
                    this.fail(1009, "payload too large");
                    return;
                }
                payloadLen = Number(bigLen);
                offset += 8;
            }
            if (payloadLen > this.maxPayloadBytes) {
                this.fail(1009, "payload too large");
                return;
            }
            const frameSize = offset + 4 + payloadLen;
            if (this.buf.length < frameSize)
                return;
            const maskKey = this.buf.subarray(offset, offset + 4);
            const maskedPayload = this.buf.subarray(offset + 4, frameSize);
            const payload = Buffer.allocUnsafe(payloadLen);
            for (let i = 0; i < payloadLen; i += 1) {
                payload[i] = maskedPayload[i] ^ maskKey[i & 3];
            }
            this.buf = this.buf.subarray(frameSize);
            // Control frames (opcode >= 0x8) must not be fragmented and payload <= 125.
            if (opcode >= 0x8) {
                if (!fin || payloadLen > 125) {
                    this.fail(1002, "invalid control frame");
                    return;
                }
                if (opcode === 0x8) {
                    if (payload.length === 1) {
                        this.fail(1002, "invalid close payload length");
                        return;
                    }
                    const rawCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
                    const validClose = (rawCode >= 1000 && rawCode <= 1003) ||
                        (rawCode >= 1007 && rawCode <= 1011) ||
                        (rawCode >= 3000 && rawCode <= 4999);
                    if (!validClose) {
                        this.fail(1002, "invalid close status code");
                        return;
                    }
                    const reason = payload.length > 2 ? payload.subarray(2).toString("utf-8") : "";
                    this.close(rawCode, reason);
                    return;
                }
                if (opcode === 0x9) {
                    if (this.isOpen)
                        this.socket.write(encodeServerFrame(0xA, payload));
                    continue;
                }
                if (opcode === 0xA) {
                    this.emit("pong", payload);
                    continue;
                }
                this.fail(1002, "unknown control opcode");
                return;
            }
            if (opcode === 0x0) {
                if (this.fragOpcode === null) {
                    this.fail(1002, "unexpected continuation frame");
                    return;
                }
                this.fragTotalBytes += payload.length;
                if (this.fragTotalBytes > this.maxPayloadBytes) {
                    this.fail(1009, "fragmented message too large");
                    return;
                }
                this.fragChunks.push(payload);
                if (fin) {
                    const full = Buffer.concat(this.fragChunks);
                    const op = this.fragOpcode;
                    this.fragOpcode = null;
                    this.fragChunks = [];
                    this.fragTotalBytes = 0;
                    if (op === 0x1)
                        this.emit("message", full.toString("utf-8"));
                }
            }
            else if (opcode === 0x1 || opcode === 0x2) {
                if (this.fragOpcode !== null) {
                    this.fail(1002, "interleaved data frame");
                    return;
                }
                if (!fin) {
                    this.fragOpcode = opcode;
                    this.fragChunks = [payload];
                    this.fragTotalBytes = payload.length;
                }
                else if (opcode === 0x1) {
                    this.emit("message", payload.toString("utf-8"));
                }
            }
            else {
                this.fail(1002, "unsupported opcode");
                return;
            }
        }
    }
}
export function rejectUpgrade(socket, statusCode, text) {
    const body = `${text}\n`;
    socket.write(`HTTP/1.1 ${statusCode} ${text}\r\n` +
        `Content-Type: text/plain; charset=utf-8\r\n` +
        `Content-Length: ${Buffer.byteLength(body)}\r\n` +
        `Connection: close\r\n\r\n${body}`);
    socket.destroy();
}
export function acceptWebSocket(req, socket, head, opts = {}) {
    const upgrade = String(req.headers.upgrade || "").toLowerCase();
    const key = String(req.headers["sec-websocket-key"] || "").trim();
    const version = String(req.headers["sec-websocket-version"] || "").trim();
    if (upgrade !== "websocket" || !key || version !== "13") {
        rejectUpgrade(socket, 400, "Bad Request");
        return null;
    }
    const accept = createHash("sha1").update(`${key}${WS_GUID}`).digest("base64");
    socket.write("HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
    return new WsConnection(socket, head, opts);
}
