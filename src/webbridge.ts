import { DaemonStatus, RentError } from "./types.js";

export const DEFAULT_DAEMON_URL = "http://127.0.0.1:10086";

export interface PageState {
  url: string;
  title: string;
  text: string;
  textLen: number;
}

const STATE_JS = `(() => {
  const t = (document.body ? document.body.innerText : '') || '';
  return JSON.stringify({
    url: location.href,
    title: document.title || '',
    text: t.replace(/\\s+/g, ' ').slice(0, 1500),
    textLen: t.length
  });
})()`;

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
  daemonUrl: string = DEFAULT_DAEMON_URL,
  timeoutMs = 5000,
): Promise<DaemonStatus> {
  const url = `${daemonUrl.replace(/\/+$/, "")}/status`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    const text = await resp.text();
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (typeof parsed.running !== "boolean") {
      return { running: false, error: "unexpected non-webbridge response on port" };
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

interface DaemonEnvelope {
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
    await this.client.call("navigate", {
      url: targetUrl,
      newTab: false,
      tabId: this.id,
    });
  }

  async wait(opts: { selector?: string; text?: string; timeoutMs?: number }): Promise<{ ok: boolean; timedOut: boolean }> {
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
    };
  }

  async evalJSON<T>(code: string): Promise<T> {
    const raw = await this.client.call("evaluate", { code, tabId: this.id });
    if (raw && typeof raw === "object" && (raw as Record<string, unknown>).type === "string") {
      const val = (raw as Record<string, unknown>).value;
      if (typeof val === "string") {
        try {
          return JSON.parse(val) as T;
        } catch (err) {
          throw new RentError(
            "parse_error",
            `failed to parse page JSON: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }
    if (typeof raw === "string") {
      try {
        return JSON.parse(raw) as T;
      } catch (err) {
        throw new RentError(
          "parse_error",
          `failed to parse raw JSON: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return raw as T;
  }

  async checkGate(minText: number): Promise<PageState> {
    const state = await this.evalJSON<PageState>(STATE_JS);
    const err = classifyPageState(state, minText);
    if (err) throw err;
    return state;
  }
}

export class WebBridgeClient {
  private readonly baseUrl: string;
  public readonly session: string;
  private readonly timeoutMs: number;

  constructor(session: string, daemonUrl: string = DEFAULT_DAEMON_URL, timeoutMs = 90000) {
    this.baseUrl = daemonUrl.replace(/\/+$/, "");
    this.session = session;
    this.timeoutMs = timeoutMs;
  }

  async call(action: string, args?: Record<string, unknown>): Promise<unknown> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let resp: Response;
    try {
      resp = await fetch(`${this.baseUrl}/command`, {
        method: "POST",
        headers: { "content-type": "application/json" },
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
        `daemon at ${this.baseUrl}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      clearTimeout(timer);
    }

    const text = await resp.text();
    let env: DaemonEnvelope;
    try {
      env = JSON.parse(text) as DaemonEnvelope;
    } catch {
      throw new RentError(
        "bad_daemon_response",
        `HTTP ${resp.status} non-JSON response: ${text.slice(0, 180)}`,
      );
    }

    if (!env.ok) {
      const code = env.error?.code || "unknown_error";
      const message = env.error?.message || `HTTP ${resp.status} daemon error`;
      throw new RentError(code, message);
    }
    return env.data;
  }

  async open(targetUrl: string, groupTitle: string): Promise<WebBridgeTab> {
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      throw new RentError("invalid_args", `invalid target url: ${targetUrl}`);
    }
    const hostRoot = `${parsed.protocol}//${parsed.host}/`;

    try {
      const found = (await this.call("find_tab", { url: hostRoot })) as { tabId?: number } | null;
      if (found && typeof found.tabId === "number" && found.tabId > 0) {
        const nav = (await this.call("navigate", {
          url: targetUrl,
          newTab: false,
          tabId: found.tabId,
        })) as { tabId?: number } | null;
        return new WebBridgeTab(this, nav?.tabId || found.tabId);
      }
    } catch (err) {
      const isNoMatch =
        err instanceof RentError &&
        err.code !== "extension_not_connected" &&
        err.code !== "daemon_unreachable" &&
        err.message.toLowerCase().includes("no tab matching");
      if (!isNoMatch) throw err;
    }

    const created = (await this.call("navigate", {
      url: targetUrl,
      newTab: true,
      group_title: groupTitle,
    })) as { tabId?: number } | null;
    if (!created || typeof created.tabId !== "number" || created.tabId <= 0) {
      throw new RentError("bad_daemon_response", "navigate returned no tabId");
    }
    return new WebBridgeTab(this, created.tabId);
  }

  async closeSession(): Promise<{ closed: number }> {
    const raw = (await this.call("close_session")) as { closed?: number } | null;
    return { closed: Number(raw?.closed ?? 0) };
  }
}
