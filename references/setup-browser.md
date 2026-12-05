# 浏览器与 Kimi WebBridge 配置指南（新手一步步）

`cn-rent` 不需要单独安装 Playwright 或无头浏览器，也不保存你的账号密码。它通过 **Kimi 浏览器扩展 + 本地 `kimi-webbridge` 守护进程**，复用你本机已打开浏览器的真实标签页执行只读页面抓取。

整个配置只需 **3 步（约 3 分钟）**。

## 权限与隐私说明（安装前必读）

以官方 `kimi-webbridge` 扩展 `v2.0.40` 的 `manifest.json` 为例，该扩展会申请以下浏览器权限：

- `debugger`、`tabs`、`scripting`、`webRequest`、`<all_urls>`（用于控制与读取标签页 DOM）。
- 网络连接范围（`connect-src`）包含本地 `ws://*:*`（连接本机 `127.0.0.1:10086` 守护进程）以及 `kimi.com`、`kimi.ai`、`agent-gw.kimi.com`、`gator.volces.com`。

**建议**：如果你介意在主力浏览器上授予 `<all_urls>` 与 `debugger` 权限，强烈建议新建一个独立的 Chrome / Edge Profile，或直接使用 **Ego Lite** 作为专用浏览器，仅在其中登录需要查阅的租房/社交网站。

---

## 第 1 步：安装并启动本地守护进程 `kimi-webbridge`

官方说明页：

- 中文：<https://www.kimi.com/products/kimi-webbridge>
- English：<https://www.kimi.com/en/products/kimi-webbridge>

在终端运行官方安装脚本（推荐使用 `--no-skill`，避免额外向全局 Agent 技能目录写入文件）：

```bash
curl -fsSL https://cdn.kimi.com/webbridge/install.sh | bash -s -- --no-skill
```

> 如希望同时安装 Kimi 官方自带的通用 webbridge skill，可去掉 `-s -- --no-skill`。

安装完成后启动守护进程（默认监听 `http://127.0.0.1:10086`）：

```bash
~/.kimi-webbridge/bin/kimi-webbridge start
```

验证守护进程是否存活：

```bash
curl -s http://127.0.0.1:10086/status
```

看到 `"running": true` 即表示本地进程已启动（此时 `extension_connected` 可能是 `false`，完成第 2 步后会自动变为 `true`）。

---

## 第 2 步：在浏览器安装 Kimi 浏览器扩展

按你使用的浏览器任选一种方式：

### 方式 A：Ego Lite（推荐，与日常主力浏览器隔离）

Ego Lite 基于 Chromium，直接用官方离线扩展包加载最稳妥：

1. 下载官方最新扩展压缩包并解压到一个**长期不删除**的目录（例如 `~/.kimi-webbridge/extension`）：
   ```bash
   mkdir -p ~/.kimi-webbridge/extension
   curl -fsSL https://kimi-web-img.kimi.ai/webbridge/latest/extension/kimi-webbridge-extension.zip -o /tmp/kimi-ext.zip
   unzip -oq /tmp/kimi-ext.zip -d ~/.kimi-webbridge/extension
   rm -f /tmp/kimi-ext.zip
   ```
   > 解压后请确认目录内包含 `manifest.json`（如果外面多套了一层子目录，加载时选中包含 `manifest.json` 的那一层）。
2. 在 Ego Lite 地址栏输入 `chrome://extensions` 并回车。
3. 打开右上角的 **开发者模式（Developer mode）**。
4. 点击 **加载已解压的扩展程序（Load unpacked）**，选择刚才解压的目录。
5. 确认 Kimi 扩展开关为开启状态，且保持 Ego Lite 至少有一个窗口处于打开状态。

### 方式 B：Google Chrome

- **能访问 Chrome 网上应用店**：直接打开官方商店链接点击「添加至 Chrome」：
  <https://chromewebstore.google.com/detail/kimi/fldmhceldgbpfpkbgopacenieobmligc>
- **无法访问应用店**：完全按照上方「方式 A：离线压缩包」的步骤在 Chrome 的 `chrome://extensions` 中加载即可。

### 方式 C：Microsoft Edge

- 打开 `edge://extensions`，先开启左下角 **允许来自其他商店的扩展**，再打开 Chrome 应用店链接直接安装；
- 或开启 **开发人员模式** 后点击 **加载解压缩的扩展**，选择方式 A 解压的官方离线包。

> **注意**：不要同时在两个浏览器里启用同一个 `kimi-webbridge` 扩展，否则可能抢占本地 `10086` 端口连接。

---

## 第 3 步：一键验收连通性

在 `cn-rent-skill` 仓库目录下执行（如果已全局 `npm link`，可直接把 `node dist/cli.js` 换成 `cn-rent`）：

```bash
node dist/cli.js doctor --fast
```

看到以下两项都为 `true` 即表示浏览器桥接彻底打通：

```text
WebBridge:  running=true ext_connected=true daemon=2.x.x ext=2.x.x match=true
```

## 登录态要求速查

| 平台 | 列表/搜索是否需要登录 | 查看详情是否需要登录 |
| :--- | :---: | :---: |
| 自如 (`ziroom`) | 否 | 否（精确价格需在浏览器点原链接人工核对） |
| Wellcee (`wellcee`) | 否 | 否 |
| 豆瓣租房小组 (`douban`) | 否 | **是**（需在浏览器手动登录豆瓣后查看帖子正文） |
| 小红书（`xiaohongshu-cli`，可选） | **是** | **是**（需在浏览器打开 `xiaohongshu.com` 扫码登录） |
| 58 / 安居客（可选） | 否 | 否（频繁访问会弹出人机验证，需人工手动完成） |

> 本工具严禁自动登录、严禁保存 Cookie/密码、严禁自动绕过验证码。
