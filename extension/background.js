import { EXTRACTORS } from "./extractors.js";

const DEFAULT_PORT = 17890;
const STORAGE_KEY_CONFIG = "cn_rent_bridge_config";
const STORAGE_KEY_TABS = "cn_rent_session_tabs";
const RECONNECT_ALARM = "cn_rent_reconnect";

const ALLOWED_URL_PATTERNS = [
  /^https:\/\/[a-z]{2,10}\.ziroom\.com\//i,
  /^https:\/\/www\.wellcee\.com\//i,
  /^https:\/\/www\.douban\.com\//i,
];

let ws = null;
let connected = false;
let authenticated = false;
let lastError = "";
let reconnectDelayMs = 1000;
let reconnectTimer = null;

function isAllowedUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  return ALLOWED_URL_PATTERNS.some((re) => re.test(rawUrl));
}

function makeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

async function getConfig() {
  const stored = await chrome.storage.local.get(STORAGE_KEY_CONFIG);
  const cfg = stored[STORAGE_KEY_CONFIG] || {};
  const port = Number.isInteger(cfg.port) && cfg.port >= 1024 && cfg.port <= 65535
    ? cfg.port
    : DEFAULT_PORT;
  const token = typeof cfg.token === "string" ? cfg.token.trim() : "";
  return { port, token };
}

async function getSessionTabs() {
  const stored = await chrome.storage.session.get(STORAGE_KEY_TABS);
  const map = stored[STORAGE_KEY_TABS];
  return map && typeof map === "object" ? map : {};
}

async function saveSessionTabs(map) {
  await chrome.storage.session.set({ [STORAGE_KEY_TABS]: map });
}

async function isManagedTabForSession(session, tabId) {
  const map = await getSessionTabs();
  const ids = map[session];
  return Array.isArray(ids) && ids.includes(tabId);
}

async function trackTab(session, tabId) {
  const map = await getSessionTabs();
  const list = Array.isArray(map[session]) ? map[session] : [];
  if (!list.includes(tabId)) list.push(tabId);
  map[session] = list;
  await saveSessionTabs(map);
}

async function untrackTab(tabId) {
  const map = await getSessionTabs();
  let changed = false;
  for (const sess of Object.keys(map)) {
    const next = (map[sess] || []).filter((id) => id !== tabId);
    if (next.length !== (map[sess] || []).length) {
      changed = true;
      if (next.length > 0) map[sess] = next;
      else delete map[sess];
    }
  }
  if (changed) await saveSessionTabs(map);
}

chrome.tabs.onRemoved.addListener((tabId) => {
  void untrackTab(tabId);
});

function waitForTabComplete(tabId, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      resolve();
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === "complete") done();
    };
    const onRemoved = (id) => {
      if (id === tabId) done();
    };
    const timer = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab && tab.status === "complete") done();
    }).catch(done);
  });
}

async function attachTabGroup(tabId, title) {
  if (!title || !chrome.tabs.group) return;
  try {
    const groupId = await chrome.tabs.group({ tabIds: [tabId] });
    if (chrome.tabGroups && chrome.tabGroups.update) {
      await chrome.tabGroups.update(groupId, { title, color: "blue" });
    }
  } catch {
    // Ignore on Chromium builds or windows that do not support tabGroups.
  }
}

async function handleOpenTab(session, args) {
  const targetUrl = String((args && args.url) || "");
  const groupTitle = String((args && args.group_title) || `cn-rent:${session}`);
  if (!isAllowedUrl(targetUrl)) {
    throw makeError("url_not_allowed", `blocked non-allowlisted url: ${targetUrl}`);
  }
  const wantHost = new URL(targetUrl).host.toLowerCase();
  const map = await getSessionTabs();
  const existingIds = Array.isArray(map[session]) ? [...map[session]] : [];

  // Reuse an existing tab owned by this session with the same host.
  for (const tid of existingIds) {
    try {
      const tab = await chrome.tabs.get(tid);
      if (tab && tab.id) {
        const curHost = tab.url ? new URL(tab.url).host.toLowerCase() : "";
        if (!curHost || curHost === wantHost) {
          await chrome.tabs.update(tab.id, { url: targetUrl });
          await waitForTabComplete(tab.id, 20000);
          return { tabId: tab.id, reused: true };
        }
      }
    } catch {
      await untrackTab(tid);
    }
  }

  const created = await chrome.tabs.create({ url: targetUrl, active: false });
  if (!created || typeof created.id !== "number") {
    throw makeError("tab_error", "failed to create browser tab");
  }
  await trackTab(session, created.id);
  await attachTabGroup(created.id, groupTitle);
  await waitForTabComplete(created.id, 20000);
  return { tabId: created.id, reused: false };
}

async function handleNavigate(session, args) {
  const tabId = Number(args && args.tabId);
  const targetUrl = String((args && args.url) || "");
  if (!Number.isInteger(tabId) || tabId <= 0) {
    throw makeError("invalid_args", "missing valid tabId");
  }
  if (!(await isManagedTabForSession(session, tabId))) {
    throw makeError("tab_not_managed", `refusing to navigate tab ${tabId} outside session "${session}"`);
  }
  if (!isAllowedUrl(targetUrl)) {
    throw makeError("url_not_allowed", `blocked non-allowlisted url: ${targetUrl}`);
  }
  await chrome.tabs.update(tabId, { url: targetUrl });
  await waitForTabComplete(tabId, 20000);
  return { tabId };
}

function pollDomCondition(selector, text) {
  if (selector && document.querySelector(selector)) return true;
  if (text && document.body && (document.body.innerText || "").includes(text)) return true;
  return false;
}

async function handleWait(session, args) {
  const tabId = Number(args && args.tabId);
  const selector = args && typeof args.selector === "string" ? args.selector : "";
  const text = args && typeof args.text === "string" ? args.text : "";
  const timeoutMs = Math.min(30000, Math.max(500, Number((args && args.timeout_ms) || 12000)));
  if (!Number.isInteger(tabId) || tabId <= 0) {
    throw makeError("invalid_args", "missing valid tabId");
  }
  if (!(await isManagedTabForSession(session, tabId))) {
    throw makeError("tab_not_managed", `refusing to inspect tab ${tabId} outside session "${session}"`);
  }
  if (!selector && !text) {
    return { ok: true, timedOut: false };
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab && tab.url && !isAllowedUrl(tab.url)) {
        // Redirected to an external login or verification page; stop waiting so checkGate can inspect tab.url.
        return { ok: false, timedOut: false, redirected: true };
      }
      const res = await chrome.scripting.executeScript({
        target: { tabId },
        func: pollDomCondition,
        args: [selector, text],
      });
      if (res && res[0] && res[0].result === true) {
        return { ok: true, timedOut: false };
      }
    } catch {
      // Page may still be navigating or redirected to a non-permitted login host.
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab && tab.url && !isAllowedUrl(tab.url)) {
          return { ok: false, timedOut: false, redirected: true };
        }
      } catch {
        return { ok: false, timedOut: true };
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { ok: false, timedOut: true };
}

async function handleExtract(session, args) {
  const tabId = Number(args && args.tabId);
  const name = String((args && args.extractor) || "");
  const params = args && args.params !== undefined ? args.params : undefined;
  if (!Number.isInteger(tabId) || tabId <= 0) {
    throw makeError("invalid_args", "missing valid tabId");
  }
  if (!(await isManagedTabForSession(session, tabId))) {
    throw makeError("tab_not_managed", `refusing to read tab ${tabId} outside session "${session}"`);
  }
  const fn = Object.prototype.hasOwnProperty.call(EXTRACTORS, name) ? EXTRACTORS[name] : null;
  if (!fn) {
    throw makeError("invalid_args", `unknown extractor: ${name}`);
  }

  const tab = await chrome.tabs.get(tabId);
  if (!tab || !tab.url) {
    throw makeError("page_not_loaded", `tab ${tabId} has no active url`);
  }
  if (!isAllowedUrl(tab.url)) {
    if (name === "page_state") {
      // Allow checkGate to classify login/captcha redirects (e.g. accounts.douban.com / sec.douban.com) cleanly.
      return {
        url: tab.url,
        title: tab.title || "",
        text: "",
        textLen: 0,
        redirected: true,
      };
    }
    throw makeError("url_not_allowed", `tab redirected outside allowlist: ${tab.url}`);
  }

  const execArgs = params !== undefined ? [params] : [];
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: fn,
    args: execArgs,
  });
  if (!results || results.length === 0) {
    throw makeError("page_not_loaded", `extractor ${name} returned empty result`);
  }
  return results[0].result;
}

async function handleCloseSession(session) {
  const map = await getSessionTabs();
  const ids = Array.isArray(map[session]) ? [...map[session]] : [];
  delete map[session];
  await saveSessionTabs(map);
  let closed = 0;
  for (const tid of ids) {
    try {
      await chrome.tabs.remove(tid);
      closed += 1;
    } catch {
      // Tab already closed by user.
    }
  }
  return { closed };
}

async function dispatchRequest(msg) {
  const { id, action, session, args } = msg;
  const sess = typeof session === "string" && session.trim() ? session.trim() : "default";
  try {
    let data;
    switch (action) {
      case "open_tab":
        data = await handleOpenTab(sess, args);
        break;
      case "navigate":
        data = await handleNavigate(sess, args);
        break;
      case "wait":
        data = await handleWait(sess, args);
        break;
      case "extract":
        data = await handleExtract(sess, args);
        break;
      case "close_session":
        data = await handleCloseSession(sess);
        break;
      default:
        throw makeError("unsupported_action", `action "${String(action)}" is not permitted`);
    }
    sendWs({ type: "response", id, ok: true, data });
  } catch (err) {
    const code = (err && err.code) || "extension_error";
    const message = err instanceof Error ? err.message : String(err);
    sendWs({ type: "response", id, ok: false, error: { code, message } });
  }
}

function sendWs(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

function updateBadge() {
  if (authenticated) {
    void chrome.action.setBadgeText({ text: "ON" });
    void chrome.action.setBadgeBackgroundColor({ color: "#15803d" });
  } else {
    void chrome.action.setBadgeText({ text: "" });
  }
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  const delay = reconnectDelayMs;
  reconnectDelayMs = Math.min(15000, reconnectDelayMs * 2);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connect();
  }, delay);
}

async function connect(force = false) {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    if (!force) return;
    try {
      ws.close(1000, "reconnecting");
    } catch {
      // ignore
    }
    ws = null;
  }

  const { port, token } = await getConfig();
  if (!token) {
    connected = false;
    authenticated = false;
    lastError = "未配置 Token，请先运行 cn-rent bridge start 并粘贴配对码。";
    updateBadge();
    return;
  }

  const manifest = chrome.runtime.getManifest();
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  ws = socket;

  socket.onopen = () => {
    if (ws !== socket) return;
    connected = true;
    lastError = "";
    socket.send(
      JSON.stringify({
        type: "hello",
        token,
        extension_id: chrome.runtime.id,
        extension_version: manifest.version,
      }),
    );
  };

  socket.onmessage = (event) => {
    if (ws !== socket) return;
    let msg;
    try {
      msg = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (msg.type === "welcome") {
      authenticated = true;
      lastError = "";
      reconnectDelayMs = 1000;
      updateBadge();
      return;
    }
    if (msg.type === "ping") {
      sendWs({ type: "pong", ts: Date.now() });
      return;
    }
    if (msg.type === "request" && typeof msg.id === "string") {
      void dispatchRequest(msg);
    }
  };

  socket.onerror = () => {
    if (ws !== socket) return;
    lastError = `无法连接 127.0.0.1:${port}，请确认已运行 cn-rent bridge start。`;
  };

  socket.onclose = (ev) => {
    if (ws !== socket) return;
    ws = null;
    connected = false;
    authenticated = false;
    if (ev.code === 4001) {
      lastError = "Token 校验失败，请运行 cn-rent bridge token 核对后重新保存。";
      updateBadge();
      return;
    }
    if (!lastError && ev.code !== 1000) {
      lastError = `连接已断开（code ${ev.code}），等待本地服务重连。`;
    }
    updateBadge();
    scheduleReconnect();
  };
}

function ensureAlarm() {
  try {
    chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 });
  } catch {
    chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 1 });
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM && !authenticated) {
    void connect(false);
  }
});

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm();
  void connect(false);
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  void connect(false);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "get_status") {
    getConfig().then((cfg) => {
      sendResponse({
        connected,
        authenticated,
        port: cfg.port,
        hasToken: Boolean(cfg.token),
        lastError,
        version: chrome.runtime.getManifest().version,
      });
    });
    return true;
  }
  if (msg && msg.type === "save_config") {
    const port = Number.parseInt(String(msg.port || DEFAULT_PORT), 10);
    const safePort = Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_PORT;
    const token = typeof msg.token === "string" ? msg.token.trim() : "";
    chrome.storage.local
      .set({ [STORAGE_KEY_CONFIG]: { port: safePort, token } })
      .then(async () => {
        reconnectDelayMs = 1000;
        lastError = "";
        await connect(true);
        sendResponse({ ok: true });
      });
    return true;
  }
  if (msg && msg.type === "reconnect") {
    reconnectDelayMs = 1000;
    lastError = "";
    connect(true).then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});

ensureAlarm();
void connect(false);
