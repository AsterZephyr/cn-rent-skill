# 浏览器扩展配置指南（自建开源 MV3 扩展）

`cn-rent-skill` 自带一个极简开源浏览器扩展（位于仓库 [`extension/`](../extension/) 目录）和内置本地桥接服务（`cn-rent bridge`），**不需要安装任何闭源第三方插件、Playwright 或无头浏览器**。

整个配对只需 **3 步（约 2 分钟）**，之后自动重连。

## 权限与安全清单（全部可审计）

扩展源码就是 `extension/` 下的 3 个纯 JS 文件（`background.js`、`extractors.js`、`popup.js`），没有打包混淆。`manifest.json` 申请的权限严格遵循最小化原则：

| 项目 | 配置内容 | 说明 |
| :--- | :--- | :--- |
| 域名权限 (`host_permissions`) | `https://*.ziroom.com/*`、`https://www.wellcee.com/*`、`https://www.douban.com/*` | **仅限这 3 个租房域名**，无 `<all_urls>`，无法读取你的邮箱、银行或任何其他网站 |
| 浏览器 API (`permissions`) | `tabs`、`tabGroups`、`scripting`、`storage`、`alarms` | **无 `debugger`**（不会弹黄色调试警告条）、无 `webRequest`、无 `cookies` |
| 网络连接 (`content_security_policy`) | `connect-src ws://127.0.0.1:* http://127.0.0.1:*` | 浏览器强制限制只能连本机回环地址，**零外连、零埋点** |
| 代码执行 | 仅允许 9 个写死的只读提取函数 | **禁止 `eval` 与 `new Function`**，防止任意 JS 注入 |
| 标签页隔离 | 仅操作 `cn-rent` 自己新建并跟踪的标签页 | 绝不读取、跳转或关闭你自己日常浏览的标签页 |
| 本地鉴权 | 32 字节随机十六进制 Bearer Token（`0600` 权限） + `Origin` 校验 | 拦截恶意网页的跨站 HTTP / WebSocket 请求 |

> CI 与 `scripts/privacy-check.sh` 会自动检查上述最小权限约束，任何误加 `<all_urls>`、`debugger` 或 `eval` 的改动都会直接失败。

---

## 第 1 步：启动内置本地桥接服务

在 `cn-rent-skill` 目录运行（如已全局 `npm link`，可用 `cn-rent` 替代 `node dist/cli.js`）：

```bash
node dist/cli.js bridge start
```

首次运行会自动完成三件事：

1. 在 `~/.config/cn-rent/bridge.token` 生成随机 64 位配对 Token（文件权限 `0600`）。
2. 在后台启动本地桥接服务，默认仅监听 `http://127.0.0.1:17890`。
3. 在终端打印 **扩展目录路径**（`.../extension`）和 **配对 Token**。

> **安全提醒**：Token 仅用于你本机浏览器与本机 CLI 配对，请勿粘贴到公开 Issue、截图或 Git 仓库中。随时可用 `node dist/cli.js bridge token --rotate` 轮换。

---

## 第 2 步：在浏览器加载自带 `extension/` 扩展

> 如想进一步与日常主力浏览器隔离，可先在 Chrome / Edge 右上角新建一个独立 Profile（配置文件）。

### Google Chrome / Ego Lite（及其他 Chromium 浏览器）

1. 地址栏输入 `chrome://extensions` 并回车。
2. 打开右上角的 **开发者模式（Developer mode）**。
3. 点击 **加载已解压的扩展程序（Load unpacked）**。
4. 选择第 1 步打印出来的 `extension` 目录（也可随时运行 `node dist/cli.js bridge path` 查看）。
5. 建议把 **cn-rent Local Bridge** 固定到浏览器工具栏，方便看连接状态。

### Microsoft Edge

1. 地址栏输入 `edge://extensions` 并回车。
2. 打开左侧 **开发人员模式**。
3. 点击 **加载解压缩的扩展**，选择 `extension` 目录。

> **注意**：加载后请保留 `extension` 目录在原位不要删除；不要同时在两个浏览器里连接同一个端口（后连上的会顶掉先连上的连接）。

---

## 第 3 步：粘贴 Token 完成配对并验收

1. 点击浏览器工具栏里的 **cn-rent Local Bridge** 图标，打开弹窗。
2. 端口保持默认 `17890`（如启动时改过 `--port` 则填对应端口）。
3. 粘贴第 1 步显示的配对 Token，点击 **保存并连接**。
4. 右上角状态标签变为绿色 **已连接**，图标出现绿色 `ON` 角标即表示成功。

回到终端运行体检：

```bash
node dist/cli.js doctor --fast
```

看到 `running=true ext_connected=true match=true` 即全部打通。

## 登录态要求速查

| 平台 | 列表/搜索需登录 | 查看详情需登录 |
| :--- | :---: | :---: |
| 自如 (`ziroom`) | 否 | 否（精确价格需点原链接人工核对） |
| Wellcee (`wellcee`) | 否 | 否 |
| 豆瓣租房小组 (`douban`) | 否 | **是**（在浏览器手动登录 `douban.com` 后可看正文） |

> 本工具严禁自动登录、严禁保存账号密码、严禁绕过验证码。平时不用时可执行 `cn-rent bridge stop` 关闭后台进程。
