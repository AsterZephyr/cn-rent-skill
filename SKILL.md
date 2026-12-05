---
name: cn-rent-skill
description: 中国城市只读找房与房源追踪 AI 技能（纯 TypeScript 零运行时依赖 CLI `cn-rent`）。内置自如、Wellcee、豆瓣租房小组适配器，可选接入小红书避坑（xiaohongshu-cli）与 58/安居客（x-cli），自动完成通勤分级、全包预算测算、风险打标、刷屏折叠与 Obsidian 友好 `tracker.md` 生成。当用户说"帮我找房"、"租房"、"配找房环境"、"扫一下房源"、"查自如/Wellcee/豆瓣租房"、"小区避坑"、"更新看房状态"时触发。
---

# cn-rent-skill: 中国租房 AI 助手（只读）

本技能提供开箱即用的纯 TypeScript CLI（预编译在 `dist/cli.js`，仅需 **Node.js >= 20**，零第三方运行时依赖），通过本机浏览器的 **Kimi Browser Extension + `kimi-webbridge`** 读取真实页面，绝不保存账号密码。

> 下文命令中 `<CLI>` 表示：若已全局安装（`npm link`）则用 `cn-rent`；否则用 `node <本技能目录>/dist/cli.js`。

## 一、首次使用自动引导状态机（小白零门槛）

收到用户的找房、配置或扫描请求时，**第一步永远先跑只读体检**，不要凭记忆假设环境已就绪：

```bash
<CLI> doctor --fast --json
```

严格按返回 JSON 字段从上到下分支处理：

1. **`node.ok === false`（Node < 20）**
   - 告知用户当前 Node 版本过低，请先升级至 Node.js 20 或以上后再继续。
2. **`webbridge.binary === null`（未安装 `kimi-webbridge`）**
   - 先说明权限与隐私范围（详见 [references/setup-browser.md](./references/setup-browser.md)：申请 `debugger`/`tabs`/`scripting`/`webRequest`/`<all_urls>`，建议用独立 Profile 或 Ego Lite）。
   - 提供官方安装命令（推荐带 `--no-skill` 保持全局技能目录干净）：
     ```bash
     curl -fsSL https://cdn.kimi.com/webbridge/install.sh | bash -s -- --no-skill
     ~/.kimi-webbridge/bin/kimi-webbridge start
     ```
   - 等待用户确认安装完成，再重跑 `doctor --fast --json`。
3. **`webbridge.running === false`（守护进程未启动）**
   - 提示用户运行 `<webbridge.binary> start`（或在用户授权后执行），随后重跑 `doctor --fast --json`。
4. **`webbridge.extension_connected === false`（浏览器扩展未连接）**
   - 询问用户当前使用的浏览器（**Ego Lite** / **Google Chrome** / **Microsoft Edge**）。
   - 按 [references/setup-browser.md](./references/setup-browser.md) 给出对应一步步指引：
     - Chrome 应用店：`https://chromewebstore.google.com/detail/kimi/fldmhceldgbpfpkbgopacenieobmligc`
     - 官方离线包（适合 Ego Lite 或无法访问应用店）：`https://kimi-web-img.kimi.ai/webbridge/latest/extension/kimi-webbridge-extension.zip`，在 `chrome://extensions` 开开发者模式加载已解压目录。
   - 提醒保持浏览器至少打开一个正常窗口，且不要同时在两个浏览器启用该扩展。等用户回复装好后重跑 `doctor --fast --json`。
5. **`config.exists === false`（未初始化找房工作区）**
   - 用一句自然的话向用户收集 5 个关键信息（支持直接套默认示例）：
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
   - 直接告知已就绪，询问是否立即执行首次多平台扫描（或按用户要求直接扫描）。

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
- 优先推荐的前几套 T1/T2 候选（标明价格口径：自如为服务端档位，待点原链接核对精确月租）。
- 若有平台提示 `需人工介入` / `需过验证码`，明确给出浏览器手动处理方式，绝不尝试绕过。

### 2. 单站只读检索与详情查看（输出 JSON）

```bash
<CLI> search ziroom --city sh --type whole --keyword 徐家汇 --price 4000-5000 --limit 15
<CLI> search wellcee --city shanghai --district 徐汇 --type whole --max-price 5300 --pages 2
<CLI> search douban --group 146409 --keyword 徐家汇 --limit 15
<CLI> list douban --group 146409 --sort new --limit 25
<CLI> detail "<自如/Wellcee/豆瓣原链接>"
```

### 3. 人工核价与看房状态回填

用户点开原链接看完精确价格或线下看完房后，用 `status` 持久化记录（**后续重复 `scan` 会完整保留手工字段并自动重算全包预算与分数**）：

```bash
<CLI> status <key或id或url> <新发现|待看|重点|已看|淘汰> \
  [--price <核实月租>] [--rent-type whole|share|unknown] [--note "<备注>"]
```

### 4. 小区/机构避坑检索（可选）

仅当 `doctor` 显示 `xiaohongshu-cli` 已安装时可用（安装方法见 [references/setup-optional.md](./references/setup-optional.md)）：

```bash
<CLI> risk "<小区名或公寓品牌>" --limit 8 --save
```

### 5. 修改配置后重算与清理标签页

```bash
<CLI> report --recompute --top 15
<CLI> close
```

## 三、严格安全与合规边界（不可违反）

1. **严格只读**：绝不自动登录、绝不发帖/评论/点赞/预约看房/发私信。
2. **绝不绕过反爬与验证码**：遇到 `captcha_required`、`login_required` 或任何滑块/图形验证，立即停止该平台并请用户在浏览器手动操作。
3. **绝不破解自如价格雪碧图**：自如网页价格为 CSS 雪碧图，`price_rmb` 保持 `null`；禁止使用 OCR、截图识字或偏移反解，也禁止替用户编造精确数字。
4. **不擅自操作守护进程生命周期**：禁止自动执行 `kimi-webbridge stop`、`restart`、`upgrade` 或 `uninstall`（仅在明确未运行且获用户确认时执行 `start`）。
5. **故障排查参考**：遇到限流、价格档位不匹配、版本不一致或豆瓣正文权限提示时，查阅 [references/troubleshooting.md](./references/troubleshooting.md)。
