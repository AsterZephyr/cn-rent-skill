import { spawn } from "node:child_process";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RentError } from "./types.js";
import { acceptWebSocket, rejectUpgrade } from "./ws.js";
export const DEFAULT_BRIDGE_PORT = 17890;
export const DEFAULT_BRIDGE_HOST = "127.0.0.1";
export const BRIDGE_NAME = "cn-rent-bridge";
export const BRIDGE_PROTOCOL_VERSION = 1;
const MAX_HTTP_BODY_BYTES = 1024 * 1024;
const ALLOWED_ACTIONS = new Set(["open_tab", "navigate", "wait", "extract", "close_session"]);
export const ALLOWED_URL_PATTERNS = [
    /^https:\/\/[a-z]{2,10}\.ziroom\.com\//i,
    /^https:\/\/www\.wellcee\.com\//i,
    /^https:\/\/www\.douban\.com\//i,
];
export function isAllowedRentalUrl(rawUrl) {
    if (typeof rawUrl !== "string")
        return false;
    return ALLOWED_URL_PATTERNS.some((re) => re.test(rawUrl));
}
export function getRentHomeDir() {
    const override = process.env.CN_RENT_HOME?.trim();
    if (override)
        return override;
    return join(homedir(), ".config", "cn-rent");
}
export function getTokenFilePath() {
    return join(getRentHomeDir(), "bridge.token");
}
export function getPidFilePath() {
    return join(getRentHomeDir(), "bridge.pid");
}
export function getLogFilePath() {
    return join(getRentHomeDir(), "bridge.log");
}
export function findExtensionDir() {
    let cur = dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 4; i += 1) {
        const candidate = join(cur, "extension");
        if (existsSync(join(candidate, "manifest.json"))) {
            return candidate;
        }
        cur = dirname(cur);
    }
    throw new RentError("invalid_args", "unable to locate extension/ directory");
}
export function readBridgeToken() {
    const envTok = process.env.CN_RENT_BRIDGE_TOKEN?.trim();
    if (envTok)
        return envTok;
    const p = getTokenFilePath();
    if (!existsSync(p))
        return null;
    const tok = readFileSync(p, "utf-8").trim();
    return tok || null;
}
function writeSecretFile(filePath, content) {
    const dir = dirname(filePath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") {
        try {
            chmodSync(dir, 0o700);
        }
        catch {
            // ignore on restrictive filesystems
        }
    }
    writeFileSync(filePath, `${content}\n`, { encoding: "utf-8", mode: 0o600 });
    if (process.platform !== "win32") {
        try {
            chmodSync(filePath, 0o600);
        }
        catch {
            // ignore
        }
    }
}
export function ensureBridgeToken() {
    const existing = readBridgeToken();
    if (existing && existing.length >= 32)
        return existing;
    const token = randomBytes(32).toString("hex");
    writeSecretFile(getTokenFilePath(), token);
    return token;
}
export function rotateBridgeToken() {
    const token = randomBytes(32).toString("hex");
    writeSecretFile(getTokenFilePath(), token);
    return token;
}
export function tokensEqual(a, b) {
    if (!a || !b)
        return false;
    const ba = Buffer.from(a, "utf-8");
    const bb = Buffer.from(b, "utf-8");
    if (ba.length !== bb.length)
        return false;
    return timingSafeEqual(ba, bb);
}
function isWebOrigin(origin) {
    if (!origin)
        return false;
    return !/^(?:chrome-extension|moz-extension|extension):\/\//i.test(origin.trim());
}
function isAllowedHostHeader(hostHeader, expectedPort) {
    if (!hostHeader)
        return true;
    const norm = hostHeader.trim().toLowerCase();
    return (norm === `127.0.0.1:${expectedPort}` ||
        norm === `localhost:${expectedPort}` ||
        norm === `[::1]:${expectedPort}` ||
        norm === "127.0.0.1" ||
        norm === "localhost" ||
        norm === "[::1]");
}
function writeJson(res, status, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "content-length": String(Buffer.byteLength(body)),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
    });
    res.end(body);
}
function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        req.on("data", (c) => {
            total += c.length;
            if (total > MAX_HTTP_BODY_BYTES) {
                reject(new RentError("invalid_args", "request body too large"));
                req.destroy();
                return;
            }
            chunks.push(c);
        });
        req.on("end", () => {
            const raw = Buffer.concat(chunks).toString("utf-8").trim();
            if (!raw) {
                resolve({});
                return;
            }
            try {
                const parsed = JSON.parse(raw);
                if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                    reject(new RentError("invalid_args", "JSON body must be an object"));
                    return;
                }
                resolve(parsed);
            }
            catch {
                reject(new RentError("invalid_args", "invalid JSON request body"));
            }
        });
        req.on("error", (err) => reject(err));
    });
}
export class BridgeServer {
    opts;
    server;
    startedAt = Date.now();
    heartbeatMs;
    authTimeoutMs;
    requestTimeoutMs;
    extSocket = null;
    extId = null;
    extVersion = null;
    heartbeatTimer = null;
    pending = new Map();
    port;
    host;
    constructor(opts) {
        this.opts = opts;
        this.port = opts.port ?? DEFAULT_BRIDGE_PORT;
        this.host = opts.host ?? DEFAULT_BRIDGE_HOST;
        this.heartbeatMs = opts.heartbeatMs ?? 20000;
        this.authTimeoutMs = opts.authTimeoutMs ?? 5000;
        this.requestTimeoutMs = opts.requestTimeoutMs ?? 85000;
        this.server = createServer((req, res) => {
            void this.handleHttp(req, res);
        });
        this.server.on("upgrade", (req, socket, head) => {
            this.handleUpgrade(req, socket, head);
        });
    }
    get extensionConnected() {
        return Boolean(this.extSocket && this.extSocket.isOpen);
    }
    async listen() {
        await new Promise((resolve, reject) => {
            const onErr = (err) => reject(err);
            this.server.once("error", onErr);
            this.server.listen(this.port, this.host, () => {
                this.server.off("error", onErr);
                const addr = this.server.address();
                this.port = addr.port;
                resolve();
            });
        });
        if (this.heartbeatMs > 0) {
            this.heartbeatTimer = setInterval(() => {
                if (this.extSocket && this.extSocket.isOpen) {
                    this.extSocket.sendText(JSON.stringify({ type: "ping", ts: Date.now() }));
                }
            }, this.heartbeatMs);
            this.heartbeatTimer.unref();
        }
        return this.port;
    }
    async close() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
        this.rejectAllPending("daemon_unreachable", "bridge server shutting down");
        if (this.extSocket) {
            this.extSocket.close(1001, "server shutting down");
            this.extSocket = null;
        }
        await new Promise((resolve) => {
            this.server.close(() => resolve());
            this.server.closeIdleConnections?.();
            this.server.closeAllConnections?.();
        });
    }
    checkBearer(req) {
        const raw = String(req.headers.authorization || "");
        const m = raw.match(/^Bearer\s+(.+)$/i);
        if (!m || !m[1])
            return false;
        return tokensEqual(m[1].trim(), this.opts.token);
    }
    async handleHttp(req, res) {
        if (!isAllowedHostHeader(req.headers.host, this.port)) {
            writeJson(res, 403, {
                ok: false,
                error: { code: "forbidden_host", message: "invalid Host header (DNS rebinding protection)" },
            });
            return;
        }
        const origin = req.headers.origin;
        // Block cross-origin requests from websites to defend against local CSRF / DNS rebinding abuse.
        if (origin && isWebOrigin(origin)) {
            writeJson(res, 403, {
                ok: false,
                error: { code: "forbidden_origin", message: "cross-origin web requests are blocked" },
            });
            return;
        }
        const method = (req.method || "GET").toUpperCase();
        const pathname = (req.url || "/").split("?")[0] || "/";
        if (method === "GET" && pathname === "/status") {
            writeJson(res, 200, {
                running: true,
                bridge: BRIDGE_NAME,
                protocol_version: BRIDGE_PROTOCOL_VERSION,
                version: this.opts.version,
                port: this.port,
                addr: `${this.host}:${this.port}`,
                extension_connected: this.extensionConnected,
                extension_id: this.extId,
                extension_version: this.extVersion,
                uptime_seconds: Math.floor((Date.now() - this.startedAt) / 1000),
            });
            return;
        }
        // Mutating / RPC endpoints require absent browser Origin and valid Bearer token.
        if (origin) {
            writeJson(res, 403, {
                ok: false,
                error: { code: "forbidden_origin", message: "Origin header not allowed on RPC endpoints" },
            });
            return;
        }
        if (!this.checkBearer(req)) {
            writeJson(res, 401, {
                ok: false,
                error: { code: "unauthorized", message: "missing or invalid bridge bearer token" },
            });
            return;
        }
        if (method === "POST" && pathname === "/shutdown") {
            writeJson(res, 200, { ok: true, data: { stopping: true } });
            setTimeout(() => {
                void this.close().then(() => {
                    this.opts.onShutdownRequested?.();
                });
            }, 20);
            return;
        }
        if (method === "POST" && pathname === "/command") {
            let body;
            try {
                body = await readJsonBody(req);
            }
            catch (err) {
                const re = err instanceof RentError ? err : new RentError("invalid_args", String(err));
                writeJson(res, 400, { ok: false, error: { code: re.code, message: re.message } });
                return;
            }
            const action = String(body.action || "").trim();
            const session = String(body.session || "default").trim() || "default";
            const args = body.args && typeof body.args === "object" && !Array.isArray(body.args)
                ? body.args
                : {};
            if (!ALLOWED_ACTIONS.has(action)) {
                writeJson(res, 400, {
                    ok: false,
                    error: {
                        code: "unsupported_action",
                        message: `action "${action}" is not allowed by cn-rent-bridge`,
                    },
                });
                return;
            }
            if (action === "open_tab" || action === "navigate") {
                const url = String(args.url || "");
                if (!isAllowedRentalUrl(url)) {
                    writeJson(res, 400, {
                        ok: false,
                        error: {
                            code: "url_not_allowed",
                            message: `URL is outside the 3-domain rental allowlist: ${url}`,
                        },
                    });
                    return;
                }
            }
            if (!this.extSocket || !this.extSocket.isOpen) {
                writeJson(res, 503, {
                    ok: false,
                    error: {
                        code: "extension_not_connected",
                        message: "browser extension is not connected; open Chrome/Edge and pair cn-rent Local Bridge",
                    },
                });
                return;
            }
            const rpcId = randomUUID();
            const result = await new Promise((resolve) => {
                const timer = setTimeout(() => {
                    this.pending.delete(rpcId);
                    resolve({
                        ok: false,
                        error: { code: "timeout", message: `extension request "${action}" timed out` },
                    });
                }, this.requestTimeoutMs);
                this.pending.set(rpcId, { resolve, timer });
                this.extSocket.sendText(JSON.stringify({ type: "request", id: rpcId, action, session, args }));
            });
            writeJson(res, result.ok ? 200 : 502, result);
            return;
        }
        writeJson(res, 404, { ok: false, error: { code: "not_found", message: "endpoint not found" } });
    }
    handleUpgrade(req, socket, head) {
        if (!isAllowedHostHeader(req.headers.host, this.port)) {
            rejectUpgrade(socket, 403, "Forbidden Host");
            return;
        }
        const pathname = (req.url || "/").split("?")[0] || "/";
        if (pathname !== "/ws") {
            rejectUpgrade(socket, 404, "Not Found");
            return;
        }
        // Block WebSocket connections originating from normal http(s) webpages (CSWSH defense).
        const origin = req.headers.origin;
        if (origin && isWebOrigin(origin)) {
            rejectUpgrade(socket, 403, "Forbidden Origin");
            return;
        }
        const conn = acceptWebSocket(req, socket, head);
        if (!conn)
            return;
        let authed = false;
        const authTimer = setTimeout(() => {
            if (!authed) {
                conn.close(4001, "auth timeout");
            }
        }, this.authTimeoutMs);
        authTimer.unref();
        conn.on("message", (raw) => {
            let msg;
            try {
                msg = JSON.parse(raw);
            }
            catch {
                conn.close(1003, "invalid JSON");
                return;
            }
            if (!authed) {
                if (msg.type !== "hello" || typeof msg.token !== "string") {
                    clearTimeout(authTimer);
                    conn.close(4001, "expected hello with token");
                    return;
                }
                if (!tokensEqual(msg.token.trim(), this.opts.token)) {
                    clearTimeout(authTimer);
                    conn.close(4001, "invalid token");
                    return;
                }
                clearTimeout(authTimer);
                authed = true;
                if (this.extSocket && this.extSocket !== conn) {
                    this.rejectAllPending("extension_not_connected", "browser extension reconnected; please retry request");
                    this.extSocket.close(4002, "replaced by new extension connection");
                }
                this.extSocket = conn;
                this.extId = typeof msg.extension_id === "string" ? msg.extension_id : null;
                this.extVersion = typeof msg.extension_version === "string" ? msg.extension_version : null;
                conn.sendText(JSON.stringify({
                    type: "welcome",
                    bridge: BRIDGE_NAME,
                    protocol_version: BRIDGE_PROTOCOL_VERSION,
                    version: this.opts.version,
                }));
                return;
            }
            if (msg.type === "pong")
                return;
            if (msg.type === "ping") {
                conn.sendText(JSON.stringify({ type: "pong", ts: Date.now() }));
                return;
            }
            if (msg.type === "response" && typeof msg.id === "string") {
                const entry = this.pending.get(msg.id);
                if (!entry)
                    return;
                clearTimeout(entry.timer);
                this.pending.delete(msg.id);
                if (msg.ok) {
                    entry.resolve({ ok: true, data: msg.data });
                }
                else {
                    const errObj = msg.error && typeof msg.error === "object"
                        ? msg.error
                        : {};
                    entry.resolve({
                        ok: false,
                        error: {
                            code: String(errObj.code || "extension_error"),
                            message: String(errObj.message || "extension returned error"),
                        },
                    });
                }
            }
        });
        conn.on("close", () => {
            clearTimeout(authTimer);
            if (this.extSocket === conn) {
                this.extSocket = null;
                this.extId = null;
                this.extVersion = null;
                this.rejectAllPending("extension_not_connected", "browser extension disconnected");
            }
        });
    }
    rejectAllPending(code, message) {
        for (const [id, entry] of this.pending.entries()) {
            clearTimeout(entry.timer);
            entry.resolve({ ok: false, error: { code, message } });
            this.pending.delete(id);
        }
    }
}
async function probeStatus(port) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1500);
    try {
        const resp = await fetch(`http://${DEFAULT_BRIDGE_HOST}:${port}/status`, {
            signal: ctrl.signal,
        });
        const parsed = (await resp.json());
        return {
            running: Boolean(parsed.running),
            bridge: typeof parsed.bridge === "string" ? parsed.bridge : undefined,
            version: typeof parsed.version === "string" ? parsed.version : undefined,
            extension_connected: Boolean(parsed.extension_connected),
        };
    }
    catch {
        return { running: false };
    }
    finally {
        clearTimeout(timer);
    }
}
export async function startBridgeDaemon(cliScriptPath, port = DEFAULT_BRIDGE_PORT) {
    const token = ensureBridgeToken();
    const extensionDir = findExtensionDir();
    const existing = await probeStatus(port);
    if (existing.running) {
        if (existing.bridge && existing.bridge !== BRIDGE_NAME) {
            throw new RentError("invalid_args", `port ${port} is already occupied by another service (${existing.bridge}); choose a different --port`);
        }
        let pid = null;
        if (existsSync(getPidFilePath())) {
            try {
                const rec = JSON.parse(readFileSync(getPidFilePath(), "utf-8"));
                if (typeof rec.pid === "number")
                    pid = rec.pid;
            }
            catch {
                // ignore
            }
        }
        return {
            alreadyRunning: true,
            port,
            url: `http://${DEFAULT_BRIDGE_HOST}:${port}`,
            pid,
            token,
            extensionDir,
            extensionConnected: Boolean(existing.extension_connected),
        };
    }
    mkdirSync(getRentHomeDir(), { recursive: true, mode: 0o700 });
    const logFd = openSync(getLogFilePath(), "a", 0o600);
    let childPid = null;
    try {
        const child = spawn(process.execPath, [cliScriptPath, "bridge", "serve", "--port", String(port)], {
            detached: true,
            stdio: ["ignore", logFd, logFd],
            env: process.env,
        });
        childPid = child.pid ?? null;
        child.unref();
    }
    finally {
        closeSync(logFd);
    }
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 150));
        const st = await probeStatus(port);
        if (st.running && st.bridge === BRIDGE_NAME) {
            return {
                alreadyRunning: false,
                port,
                url: `http://${DEFAULT_BRIDGE_HOST}:${port}`,
                pid: childPid,
                token,
                extensionDir,
                extensionConnected: Boolean(st.extension_connected),
            };
        }
    }
    throw new RentError("daemon_unreachable", `failed to start cn-rent-bridge on ${DEFAULT_BRIDGE_HOST}:${port}; inspect log at ${getLogFilePath()}`);
}
export async function stopBridgeDaemon(port = DEFAULT_BRIDGE_PORT) {
    const token = readBridgeToken();
    const st = await probeStatus(port);
    if (st.running && st.bridge === BRIDGE_NAME && token) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3000);
        try {
            const resp = await fetch(`http://${DEFAULT_BRIDGE_HOST}:${port}/shutdown`, {
                method: "POST",
                headers: { authorization: `Bearer ${token}` },
                signal: ctrl.signal,
            });
            if (resp.ok) {
                try {
                    rmSync(getPidFilePath(), { force: true });
                }
                catch {
                    // ignore
                }
                return { stopped: true, message: `stopped cn-rent-bridge on port ${port}` };
            }
        }
        catch {
            // fall through to PID file
        }
        finally {
            clearTimeout(timer);
        }
    }
    const pidPath = getPidFilePath();
    if (existsSync(pidPath)) {
        try {
            const info = JSON.parse(readFileSync(pidPath, "utf-8"));
            if (!info.port || info.port === port) {
                rmSync(pidPath, { force: true });
                return {
                    stopped: false,
                    message: `cn-rent-bridge is not running on port ${port} (removed stale pid file without signaling)`,
                };
            }
        }
        catch {
            rmSync(pidPath, { force: true });
        }
    }
    return { stopped: false, message: `cn-rent-bridge is not running on port ${port}` };
}
export function writePidFile(port, version) {
    mkdirSync(getRentHomeDir(), { recursive: true, mode: 0o700 });
    writeFileSync(getPidFilePath(), `${JSON.stringify({ pid: process.pid, host: DEFAULT_BRIDGE_HOST, port, version, started_at: new Date().toISOString() }, null, 2)}\n`, { encoding: "utf-8", mode: 0o600 });
}
export function removePidFile() {
    try {
        const p = getPidFilePath();
        if (!existsSync(p))
            return;
        const info = JSON.parse(readFileSync(p, "utf-8"));
        if (info.pid === process.pid) {
            rmSync(p, { force: true });
        }
    }
    catch {
        // ignore
    }
}
