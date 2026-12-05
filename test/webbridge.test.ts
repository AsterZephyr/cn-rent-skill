import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { RentError } from "../src/types.js";
import { WebBridgeClient, classifyPageState, fetchDaemonStatus } from "../src/webbridge.js";

describe("classifyPageState", () => {
  it("checks CAPTCHA URL and text before minText length", () => {
    const errUrl = classifyPageState(
      { url: "https://example.com/antibot/verifycode", title: "", text: "short", textLen: 5 },
      200,
    );
    assert.ok(errUrl instanceof RentError);
    assert.equal(errUrl.code, "captcha_required");

    const errText = classifyPageState(
      { url: "https://example.com/list", title: "安全验证", text: "请完成下方验证", textLen: 12 },
      200,
    );
    assert.ok(errText instanceof RentError);
    assert.equal(errText.code, "captcha_required");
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

  it("detects login redirects and Douban topic permission gates before minText", () => {
    const redir = classifyPageState(
      { url: "https://accounts.douban.com/passport/login", title: "登录", text: "登录", textLen: 10 },
      200,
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

  it("returns page_not_loaded only when no gate matches and text is shorter than minText", () => {
    const shortErr = classifyPageState(
      { url: "https://sh.ziroom.com/z/", title: "", text: "loading...", textLen: 10 },
      200,
    );
    assert.equal(shortErr?.code, "page_not_loaded");
  });
});

describe("WebBridgeClient and fetchDaemonStatus", () => {
  it("reuses existing tab via find_tab + navigate(newTab=false, tabId)", async () => {
    const calls: Array<{ action: string; session: string; args?: Record<string, unknown> }> = [];
    const srv = createServer((req, res) => {
      if (req.url === "/status") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ running: true, version: "2.0.40", extension_connected: true }));
        return;
      }
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
      });
      req.on("end", () => {
        const payload = JSON.parse(body) as {
          action: string;
          session: string;
          args?: Record<string, unknown>;
        };
        calls.push(payload);
        res.writeHead(200, { "content-type": "application/json" });
        if (payload.action === "find_tab") {
          res.end(JSON.stringify({ ok: true, data: { tabId: 42 } }));
        } else if (payload.action === "navigate") {
          res.end(JSON.stringify({ ok: true, data: { tabId: 42 } }));
        } else {
          res.end(JSON.stringify({ ok: true, data: { closed: 1 } }));
        }
      });
    });

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = (srv.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    try {
      const st = await fetchDaemonStatus(baseUrl);
      assert.equal(st.running, true);
      assert.equal(st.extension_connected, true);

      const client = new WebBridgeClient("ziroom", baseUrl);
      const tab = await client.open("https://sh.ziroom.com/z/z2/", "cn-rent:ziroom");
      assert.equal(tab.id, 42);
      assert.equal(calls.length, 2);
      assert.equal(calls[0]!.action, "find_tab");
      assert.deepEqual(calls[0]!.args, { url: "https://sh.ziroom.com/" });
      assert.equal(calls[1]!.action, "navigate");
      assert.equal(calls[1]!.args?.newTab, false);
      assert.equal(calls[1]!.args?.tabId, 42);

      const closed = await client.closeSession();
      assert.equal(closed.closed, 1);
    } finally {
      srv.close();
    }
  });

  it("opens newTab=true only when find_tab reports no tab matching", async () => {
    const calls: Array<{ action: string; args?: Record<string, unknown> }> = [];
    const srv = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
      });
      req.on("end", () => {
        const payload = JSON.parse(body) as { action: string; args?: Record<string, unknown> };
        calls.push(payload);
        res.writeHead(200, { "content-type": "application/json" });
        if (payload.action === "find_tab") {
          res.end(
            JSON.stringify({
              ok: false,
              error: { code: "not_found", message: "No tab matching https://www.wellcee.com/" },
            }),
          );
        } else {
          res.end(JSON.stringify({ ok: true, data: { tabId: 99 } }));
        }
      });
    });

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = (srv.address() as AddressInfo).port;
    try {
      const client = new WebBridgeClient("wellcee", `http://127.0.0.1:${port}`);
      const tab = await client.open("https://www.wellcee.com/rent-apartment/shanghai/list", "cn-rent:wellcee");
      assert.equal(tab.id, 99);
      assert.equal(calls[1]!.args?.newTab, true);
      assert.equal(calls[1]!.args?.group_title, "cn-rent:wellcee");
    } finally {
      srv.close();
    }
  });

  it("propagates extension_not_connected without falling back to newTab", async () => {
    let navCalled = false;
    const srv = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
      });
      req.on("end", () => {
        const payload = JSON.parse(body) as { action: string };
        if (payload.action === "navigate") navCalled = true;
        res.writeHead(503, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ok: false,
            error: { code: "extension_not_connected", message: "browser extension disconnected" },
          }),
        );
      });
    });

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = (srv.address() as AddressInfo).port;
    try {
      const client = new WebBridgeClient("doubanrent", `http://127.0.0.1:${port}`);
      await assert.rejects(
        () => client.open("https://www.douban.com/group/146409/discussion", "cn-rent:douban"),
        (err: unknown) => err instanceof RentError && err.code === "extension_not_connected",
      );
      assert.equal(navCalled, false);
    } finally {
      srv.close();
    }
  });

  it("reports daemon_unreachable on closed port", async () => {
    const srv = createServer();
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const closedPort = (srv.address() as AddressInfo).port;
    await new Promise<void>((resolve) => srv.close(() => resolve()));

    const url = `http://127.0.0.1:${closedPort}`;
    const st = await fetchDaemonStatus(url, 1500);
    assert.equal(st.running, false);

    const client = new WebBridgeClient("ziroom", url, 1500);
    await assert.rejects(
      () => client.open("https://sh.ziroom.com/z/", "cn-rent:ziroom"),
      (err: unknown) => err instanceof RentError && err.code === "daemon_unreachable",
    );
  });
});
