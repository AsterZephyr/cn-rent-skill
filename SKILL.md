---
name: cn-rent-skill
description: 中国城市只读找房与房源追踪 AI 技能（自带开源轻量 MV3 浏览器扩展与零运行时依赖 TypeScript CLI `cn-rent`）。内置自如、Wellcee、豆瓣租房小组适配器，可选接入第三方小红书避坑（xiaohongshu-cli）与 58/安居客（x-cli），自动完成通勤分级、全包预算测算、风险打标、刷屏折叠与 `tracker.md` 生成。当用户说"帮我找房"、"租房"、"配找房环境"、"扫一下房源"、"查自如/Wellcee/豆瓣租房"、"小区避坑"、"更新看房状态"时触发。
---

# cn-rent-skill: 中国租房 AI 助手（只读）

本技能自带纯 TypeScript CLI（预编译在 `dist/cli.js`，仅需 **Node.js >= 20**，零第三方运行时依赖）和开源最小权限浏览器扩展（`extension/`，仅授权 `*.ziroom.com`、`www.wellcee.com`、`www.douban.com`，无 `debugger`、无 `<all_urls>`、无任意 `eval`、零外连）。

> 下文 `<CLI>` 表示：若已全局安装（`npm link`）则用 `cn-rent`；否则用 `node <本技能目录>/dist/cli.js`。

## 一、首次使用自动引导状态机（小白零门槛）

收到用户的找房、配置或扫描请求时，**第一步永远先跑只读体检**，不要凭记忆假设环境已就绪：

```bash
<CLI> doctor --fast --json
```

严格按返回 JSON 字段从上到下分支处理：

1. **`node.ok === false`（Node < 20）**
   - 告知用户当前 Node 版本过低，请先升级至 Node.js 20 或以上后再继续。
2. **`bridge.running === false`（内置本地桥接未启动）**
   - 直接提示或经用户确认后启动本仓库自带的 `cn-rent-bridge`（仅监听 `127.0.0.1:17890`，自动生成随机配对 Token 写入 `~/.config/cn-rent/bridge.token`）：
     ```bash
     <CLI> bridge start
     ```
   - **安全提示**：不要把 Token 写入仓库文件、笔记或公开聊天记录；仅在需要配对时展示给用户本人粘贴到扩展弹窗。
3. **`bridge.extension_connected === false`（浏览器扩展未配对/未连接）**
   - 询问用户当前使用的浏览器（**Chrome** / **Edge** / **Ego Lite** 等 Chromium 浏览器），给出 3 步极简指引（详见 [references/setup-browser.md](./references/setup-browser.md)）：
     1. 打开 `chrome://extensions`（Edge 打开 `edge://extensions`），开启右上角 **开发者模式**。
     2. 点击 **加载已解压的扩展程序**，选择 `<bridge.extension_dir>`（可用 `<CLI> bridge path` 查看）。
     3. 点击浏览器工具栏里的 **cn-rent Local Bridge** 图标，粘贴配对 Token（用户可在本地终端跑 `<CLI> bridge token` 获取），点击 **保存并连接**，看到绿色「已连接」即可。
   - 顺手说明权限：扩展只申请自如、Wellcee、豆瓣 3 个域名，无 `debugger`，不外连任何远程服务器。等用户回复配对完成后重跑 `doctor --fast --json`。
4. **`bridge.version_match === false`（扩展与 CLI 版本不一致）**
   - 提醒用户在 `chrome://extensions` 对 `cn-rent Local Bridge` 点一次刷新按钮，等待 2 秒后重跑 `doctor`。
5. **`config.exists === false`（未初始化找房工作区）**
   - 用自然简洁的话向用户收集 5 个关键信息（用户没说全的可先用预设默认值，事后再改）：
     1. 城市（内置预设：`shanghai` / `beijing` / `shenzhen` / `hangzhou`）
     2. 通勤锚点（地铁站或商圈）与 2 到 4 个想看的片区/关键词
     3. 预算（纯房租上限 + 含服务费水电的全包上限，元/月）
     4. 仅看整租还是接受合租
     5. 是否养宠（如猫/狗）以及目标入住日期（可选）
   - 执行非交互初始化（`--yes`）：
     ```bash
     <CLI> init --preset <city> --dir ./rent-workspace \
       --anchor "<地铁站>" --keywords "<kw1,kw2,kw3>" \
       --max-rent <纯房租> --max-total <全包上限> \
       [--whole-only | --allow-share] [--pet --pet-type 猫] \
       [--move-in YYYY-MM-DD] [--douban-group <ID>] --yes
     ```
   - **重要**：除上海预设已内置验证过的 `146409` 外，北京/深圳/杭州的 `douban_group` 默认为空；提醒用户如需扫豆瓣，可去 `douban.com` 打开当地租房小组复制 URL 中的小组 ID 填入 `config.json`。
6. **`ok === true`（全部就绪）**
   - 告知已就绪，询问是否立即执行首次扫描（或按用户要求直接扫描）。

## 二、日常核心工作流

### 1. 多平台扫描并更新 `tracker.md`

```bash
<CLI> scan --config <config.json>
# 仅扫指定平台或调慢请求间隔（防自如短时限流）：
<CLI> scan --platforms ziroom,wellcee --delay-ms 4000
# 试跑不落盘：
<CLI> scan --dry-run --json
```

扫描完成后，向用户简明汇报：
- 各平台状态、原始命中、去重与折叠后有效候选数。
- 优先推荐的前几套 T1/T2 候选（明确说明自如价格为服务端档位，需点原链接核对精确月租）。
- 若遇到 `需人工介入` / `captcha_required` / `login_required`，请用户在浏览器里手动处理，绝不尝试绕过。

### 2. 单站只读检索与详情查看（输出 JSON）

```bash
<CLI> search ziroom --city sh --type whole --keyword 徐家汇 --price 4000-5000 --limit 15
<CLI> search wellcee --city shanghai --district 徐汇 --type whole --max-price 5300 --pages 2
<CLI> search douban --group 146409 --keyword 徐家汇 --limit 15
<CLI> list douban --group 146409 --sort new --limit 25
<CLI> detail "<自如/Wellcee/豆瓣原链接>"
```

### 3. 人工核价与看房状态回填

用户看完原链接价格或线下看完房后，用 `status` 持久化记录（**后续重复 `scan` 会完整保留手工字段并自动重算全包预算与分数**）：

```bash
<CLI> status <key或id或url> <新发现|待看|重点|已看|淘汰> \
  [--price <核实月租>] [--rent-type whole|share|unknown] [--note "<备注>"]
```

### 4. 可选第三方避坑检索

仅当用户已按 [references/setup-optional.md](./references/setup-optional.md) 自行安装 `xiaohongshu-cli` 及其上游桥接时可用：

```bash
<CLI> risk "<小区名或公寓品牌>" --limit 8 --save
```

### 5. 重算排序、关闭标签页与停止桥接

```bash
<CLI> report --recompute --top 15
<CLI> close
<CLI> bridge stop
```

## 三、严格安全与合规边界（不可违反）

1. **严格只读**：绝不自动登录、绝不发帖/评论/点赞/预约看房/发私信。
2. **绝不绕过反爬与验证码**：遇到 `captcha_required`、`login_required` 或任何滑块/图形验证，立即停止该平台并请用户在浏览器手动操作。
3. **绝不破解自如价格雪碧图**：自如网页价格为 CSS 雪碧图，`price_rmb` 保持 `null`；禁止使用 OCR、截图识字或偏移反解，也禁止替用户编造精确数字。
4. **绝不扩大扩展权限或引入 `eval`**：`extension/manifest.json` 必须保持 3 域名最小权限、无 `debugger`、无 `<all_urls>`、无外部网络 `connect-src`。
5. **故障排查参考**：遇到连接、Token、限流、价格档位不匹配或豆瓣正文权限提示时，查阅 [references/troubleshooting.md](./references/troubleshooting.md)。
