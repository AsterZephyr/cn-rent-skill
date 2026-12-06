import {
  BRIDGE_NAME,
  DEFAULT_BRIDGE_HOST,
  DEFAULT_BRIDGE_PORT,
  isAllowedRentalUrl,
  readBridgeToken,
} from "./bridge-server.js";
import { DaemonStatus, RentError } from "./types.js";

export const DEFAULT_BRIDGE_URL = `http://${DEFAULT_BRIDGE_HOST}:${DEFAULT_BRIDGE_PORT}`;
export const DEFAULT_DAEMON_URL = DEFAULT_BRIDGE_URL;

export const ALLOWED_EXTRACTORS = [
  "page_state",
  "ziroom_list",
  "ziroom_filters",
  "ziroom_detail",
  "wellcee_search",
  "wellcee_detail",
  "douban_list",
  "douban_search",
  "douban_detail",
] as const;

export type ExtractorName = (typeof ALLOWED_EXTRACTORS)[number];

export interface PageState {
  url: string;
  title: string;
  text: string;
  textLen: number;
  redirected?: boolean;
}

const CAPTCHA_URL_MARKERS = [
  "captcha",
  "sec.douban.com",
  "/verify",
  "verifycode",
  "antibot",
  "anti-spider",
];

// Bare "验证码" is excluded intentionally so phone-code booking widgets do not trigger false positives.
const CAPTCHA_TEXT_MARKERS = [
  "安全验证",
  "人机验证",
  "滑动验证",
  "拖动滑块",
  "请完成验证",
  "请完成下方验证",
  "请输入图中验证码",
  "访问过于频繁",
  "访问频率过高",
  "异常访问",
  "异常请求",
  "检测到您的网络",
  "unusual traffic",
  "are you a robot",
];

const LOGIN_URL_MARKERS = [
  "accounts.douban.com",
  "passport.",
  "/login",
  "/signin",
];

const LOGIN_TEXT_MARKERS = [
  "请登录后重试",
  "你没有权限访问这个页面",
  "没有访问权限",
  "登录后查看",
  "请先登录",
];

export function classifyPageState(s: PageState, minText: number): RentError | null {
  const lowUrl = (s.url || "").toLowerCase();
  const hay = `${s.title || ""} ${s.text || ""}`.toLowerCase();

  for (const m of CAPTCHA_URL_MARKERS) {
    if (lowUrl.includes(m)) {
      return new RentError(
        "captcha_required",
        `anti-bot verification page at ${s.url}; open it in your browser and complete it manually`,
      );
    }
  }
  for (const m of CAPTCHA_TEXT_MARKERS) {
    if (hay.includes(m.toLowerCase())) {
      return new RentError(
        "captcha_required",
        `page shows verification ("${m}") at ${s.url}; complete it manually in your browser`,
      );
    }
  }
  for (const m of LOGIN_URL_MARKERS) {
    if (lowUrl.includes(m)) {
      return new RentError(
        "login_required",
        `redirected to login at ${s.url}; sign in manually in your browser`,
      );
    }
  }
  for (const m of LOGIN_TEXT_MARKERS) {
    if (hay.includes(m.toLowerCase())) {
      return new RentError(
        "login_required",
        `page requires login ("${m}") at ${s.url}; sign in manually in your browser`,
      );
    }
  }
  if ((s.textLen ?? 0) < minText) {
    return new RentError(
      "page_not_loaded",
      `page text too short (${s.textLen ?? 0} chars) at ${s.url}`,
    );
  }
  return null;
}

export async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchDaemonStatus(
  bridgeUrl: string = DEFAULT_BRIDGE_URL,
  timeoutMs = 5000,
): Promise<DaemonStatus> {
  const url = `${bridgeUrl.replace(/\/+$/, "")}/status`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    const text = await resp.text();
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (typeof parsed.running !== "boolean") {
      return { running: false, error: "unexpected non-bridge response on port" };
    }
    if (parsed.bridge !== BRIDGE_NAME) {
      return {
        running: false,
        bridge: typeof parsed.bridge === "string" ? parsed.bridge : "unknown",
        error: `port is serving "${String(parsed.bridge || "unknown")}" instead of ${BRIDGE_NAME}`,
      };
    }
    return parsed as unknown as DaemonStatus;
  } catch (err) {
    return {
      running: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

interface BridgeEnvelope {
  ok?: boolean;
  data?: unknown;
  error?: { code?: string; message?: string };
}

export class WebBridgeTab {
  constructor(
    private readonly client: WebBridgeClient,
    public readonly id: number,
  ) {}

  async navigate(targetUrl: string): Promise<void> {
    if (!isAllowedRentalUrl(targetUrl)) {
      throw new RentError("url_not_allowed", `URL outside rental allowlist: ${targetUrl}`);
    }
    await this.client.call("navigate", {
      url: targetUrl,
      tabId: this.id,
    });
  }

  async wait(opts: {
    selector?: string;
    text?: string;
    timeoutMs?: number;
  }): Promise<{ ok: boolean; timedOut: boolean; redirected?: boolean }> {
    const args: Record<string, unknown> = {
      timeout_ms: opts.timeoutMs ?? 12000,
      tabId: this.id,
    };
    if (opts.selector) args.selector = opts.selector;
    if (opts.text) args.text = opts.text;
    const raw = (await this.client.call("wait", args)) as Record<string, unknown> | null;
    return {
      ok: Boolean(raw?.ok),
      timedOut: Boolean(raw?.timedOut),
      ...(raw?.redirected ? { redirected: true } : {}),
    };
  }

  async extract<T>(extractor: ExtractorName, params?: Record<string, unknown>): Promise<T> {
    const args: Record<string, unknown> = {
      tabId: this.id,
      extractor,
    };
    if (params !== undefined) args.params = params;
    return (await this.client.call("extract", args)) as T;
  }

  async checkGate(minText: number): Promise<PageState> {
    const state = await this.extract<PageState>("page_state");
    const err = classifyPageState(state, minText);
    if (err) throw err;
    return state;
  }
}

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
  } catch {
    return false;
  }
}

export function isLegacyExternalBridgeUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl || !rawUrl.trim()) return false;
  try {
    const u = new URL(rawUrl.trim());
    const h = u.hostname.toLowerCase();
    return (h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]") && u.port === "10086";
  } catch {
    return false;
  }
}

export class WebBridgeClient {
  private readonly baseUrl: string;
  public readonly session: string;
  private readonly timeoutMs: number;
  private readonly explicitToken?: string;
  private verifiedIdentity = false;

  constructor(
    session: string,
    bridgeUrl: string = DEFAULT_BRIDGE_URL,
    timeoutMs = 90000,
    token?: string,
  ) {
    const clean = bridgeUrl.replace(/\/+$/, "");
    if (!isLoopbackUrl(clean)) {
      throw new RentError(
        "url_not_allowed",
        `bridge URL must point to localhost / 127.0.0.1 (got: ${bridgeUrl})`,
      );
    }
    this.baseUrl = clean;
    this.session = session;
    this.timeoutMs = timeoutMs;
    this.explicitToken = token;
  }

  private async verifyBridgeIdentity(): Promise<void> {
    if (this.verifiedIdentity) return;
    const st = await fetchDaemonStatus(this.baseUrl, Math.min(this.timeoutMs, 4000));
    if (!st.running) {
      if (st.bridge && st.bridge !== BRIDGE_NAME) {
        throw new RentError(
          "bad_daemon_response",
          `refusing to send auth token to foreign service "${st.bridge}" at ${this.baseUrl}`,
        );
      }
      throw new RentError(
        "daemon_unreachable",
        `bridge at ${this.baseUrl}: ${st.error || "not running"}`,
      );
    }
    this.verifiedIdentity = true;
  }

  async call(action: string, args?: Record<string, unknown>): Promise<unknown> {
    await this.verifyBridgeIdentity();
    const token = this.explicitToken ?? readBridgeToken();
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (token) {
      headers.authorization = `Bearer ${token}`;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let resp: Response;
    try {
      resp = await fetch(`${this.baseUrl}/command`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          action,
          session: this.session,
          ...(args ? { args } : {}),
        }),
        signal: ctrl.signal,
      });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      throw new RentError(
        isAbort ? "timeout" : "daemon_unreachable",
        `bridge at ${this.baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      clearTimeout(timer);
    }

    const text = await resp.text();
    let env: BridgeEnvelope;
    try {
      env = JSON.parse(text) as BridgeEnvelope;
    } catch {
      throw new RentError(
        "bad_daemon_response",
        `HTTP ${resp.status} non-JSON response: ${text.slice(0, 180)}`,
      );
    }

    if (!env.ok) {
      const code = env.error?.code || "unknown_error";
      const message = env.error?.message || `HTTP ${resp.status} bridge error`;
      throw new RentError(code, message);
    }
    return env.data;
  }

  async open(targetUrl: string, groupTitle: string): Promise<WebBridgeTab> {
    if (!isAllowedRentalUrl(targetUrl)) {
      throw new RentError("url_not_allowed", `URL outside rental allowlist: ${targetUrl}`);
    }
    const res = (await this.call("open_tab", {
      url: targetUrl,
      group_title: groupTitle,
    })) as { tabId?: number } | null;
    if (!res || typeof res.tabId !== "number" || res.tabId <= 0) {
      throw new RentError("bad_daemon_response", "open_tab returned no tabId");
    }
    return new WebBridgeTab(this, res.tabId);
  }

  async closeSession(): Promise<{ closed: number }> {
    const raw = (await this.call("close_session")) as { closed?: number } | null;
    return { closed: Number(raw?.closed ?? 0) };
  }
}
