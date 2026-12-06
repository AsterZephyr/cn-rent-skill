# cn-rent-skill

[![CI](https://github.com/AsterZephyr/cn-rent-skill/actions/workflows/ci.yml/badge.svg)](https://github.com/AsterZephyr/cn-rent-skill/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

中文 | [English](./README_EN.md)

在国内找房，最耗精力的往往不是线下看房，而是每天晚上在自如、Wellcee、豆瓣租房小组之间来回切标签页：每个网站筛选条件不一样，同一套房反复刷屏，标价里不算服务费和水电，低价引流帖混在真房源里，看了一圈还是拿不出一张能直接对比的表。

`cn-rent-skill` 把这件事交给你的 AI 助手（或命令行）。

告诉 Claude Code、Codex 这类工具你的上班地铁站、预算和要求（比如仅整租、带猫），它会通过仓库自带的**开源轻量浏览器扩展**借用你桌面上的 Chrome / Edge 读取房源页面，按通勤距离排好优先级，把服务费、限时折扣和水电算进真实月开销，标出顶楼、1 楼、朝北、隔断和低价引流风险，折叠重复发帖，最后生成一份干净的 Markdown 追踪表 `tracker.md`（拖进 Obsidian 可以用双向链接，用普通编辑器也能直接看）。

不接 AI 也行，可以直接在终端跑 `cn-rent` 命令。**不需要安装任何闭源第三方插件或守护进程**，全部代码都在本仓库内。

## 支持的平台

| 平台 | 需要额外安装吗 | 需要登录吗 | 说明 |
| :--- | :---: | :---: | :--- |
| 自如 | 不用，内置 | 不用 | 网页价格是图片，只按价格档位初筛，看中后点原链接核对真实月租 |
| Wellcee | 不用，内置 | 不用 | 直接读出明文价格，自动把英文标签转成中文 |
| 豆瓣租房小组 | 不用，内置 | 搜索不用，看正文要 | 从帖子标题提取月租，自动过滤年份、弄号和距离数字 |
| 小红书避坑 | 可选第三方 CLI | 需要扫码 | 装好 `xiaohongshu-cli` 后，可按小区名搜避坑帖并存成笔记 |
| 58 同城 / 安居客 | 可选第三方 CLI | 不用 | 装好 `x-cli` 后自动加入扫描，并折叠两站重复的同一套房 |

内置 **上海、北京、深圳、杭州** 四套示例配置，其他城市改几行 `config.json` 就能用。上海预设自带公开租房小组 `146409`，其他城市默认把豆瓣小组留空，填上当地小组 ID 即可开启。

## 用起来什么样

装好之后，打开你的 AI 助手直接说人话就行：

```text
> 帮我找房，我在上海人民广场上班，想在静安寺或徐家汇找整租一室，纯房租 5000 以内，全包不超过 5600，养一只猫
```

如果是第一次用，AI 会先检查你的本地桥接服务和浏览器扩展连没连上；缺哪一步就一步步带你补齐，不用自己翻文档。扫完之后，工作区里会多出一份 `tracker.md`（和一份从线上初筛到交房留证的 `checklist.md`）。

下面是一段 `tracker.md` 的实际呈现效果（虚构示例数据）：

| 状态 | 平台 | 房源 | 规格 | 通勤 | 标价 | 预估全包 | 亮点 / 风险 | 备注 |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 重点 | 自如 | 自如整租·示范小区 1 居 | 34㎡ / 3/6 层 / 朝南 | **T1** 静安寺约 350m | 4800（实） | 5364~5504 | 朝南、非首次出租、宠物友好 | 管家确认可养猫 |
| 新发现 | Wellcee | 徐汇 徐家汇花园 | - | **T2** 徐汇 | 4800 | 4950~5100 | 宠物友好、民水民电、独卫 | 2026-08-01 |
| 新发现 | 自如 | 自如整租·某路新村 1 居 | 30㎡ / 6/6 层 / 朝南 | **T1** 新闸路约 480m | 4000-5000 档 | 标价+8%+水电 | 风险：顶楼、步梯高楼层 | 点原链接看实价 |

点开原链接看完精确价格，或者线下看完房，直接对 AI 说「把这套标成重点，真实月租 4800，确认可养猫」，工具会把它写进本地 `state.json`。之后无论重新扫描多少次，你的状态、实价和备注都不会被覆盖，还会自动重算全包开销和排序。

## 安装与上手

### 准备工作

只需要两样东西：**Node.js 20+** 和 **Chrome / Edge** 浏览器（也支持 Ego Lite 等基于 Chromium 的浏览器）。不需要 Python、Go、Playwright，也不用运行 `npm install` 或下载闭源二进制。

**为什么需要装一个扩展？** 自如、Wellcee、豆瓣都没有公开租房 API，数据只存在于正常打开的网页里。仓库自带的 [`extension/`](./extension/) 是一个极简开源 Manifest V3 扩展：只向浏览器申请 **3 个租房域名**（`*.ziroom.com`、`www.wellcee.com`、`www.douban.com`），不要 `<all_urls>`，不要 `debugger`（没有黄色调试警告条），不支持任意 `eval`，浏览器 CSP 强制锁定只能连接本机 `127.0.0.1`。

### 第一步：获取 `cn-rent-skill`（二选一）

**给 AI 助手用（推荐，支持 Claude Code、Codex 等）**

```bash
npx skills add AsterZephyr/cn-rent-skill
```

装完后打开 Chrome / Edge，在 AI 对话框里说「帮我找房」。首次使用仍需完成下面第二步的一次性扩展加载与 Token 粘贴，AI 会自动启动本地桥接并把扩展路径和配对 Token 发给你。

**直接在终端用**

```bash
git clone https://github.com/AsterZephyr/cn-rent-skill.git
cd cn-rent-skill
```

如果想直接敲 `cn-rent` 而不是 `node dist/cli.js`，运行一次 `npm link` 即可。

### 第二步：启动本地桥接并加载自带扩展（只需配对一次）

1. 启动内置本地桥接（默认监听 `127.0.0.1:17890`，会自动生成随机配对 Token 并打印扩展目录）：

   ```bash
   node dist/cli.js bridge start
   ```

2. 在 Chrome / Edge 地址栏打开 `chrome://extensions`（Edge 打开 `edge://extensions`），打开右上角**开发者模式**，点击**加载已解压的扩展程序**，选择上一步打印出来的 `extension` 文件夹。
3. 点击浏览器工具栏里的 **cn-rent Local Bridge** 图标，粘贴上一步打印的配对 Token，点**保存并连接**，看到绿色「已连接」即可。

详细截图级步骤与权限清单见 [浏览器扩展配置指南](./references/setup-browser.md)。

### 第三步：初始化并开始扫描

```bash
# 1. 确认扩展已连通（看到 running=true ext_connected=true 就通了）
node dist/cli.js doctor --fast

# 2. 按问答生成你的找房配置（可选 shanghai / beijing / shenzhen / hangzhou）
node dist/cli.js init --preset shanghai --dir ./rent-workspace

# 3. 开始扫描，结果会写到 ./rent-workspace/tracker.md
node dist/cli.js scan
```

## 日常最常用的命令

> 如未运行 `npm link`，请将下面命令中的 `cn-rent` 替换为 `node dist/cli.js`。

```bash
cn-rent scan                                                    # 扫一轮房源并刷新 tracker.md
cn-rent status ziroom:9001 重点 --price 4800 --note "可养猫"     # 回填真实价格、状态和备注
cn-rent report --recompute                                      # 改完预算或地铁站后重算排序
cn-rent bridge stop                                             # 不用时停止后台本地桥接
```

扫描结束后会自动关闭本次打开的受管标签页（绝不碰你自己的其他标签页），默认每条查询间隔 2.5 秒防限流。完整命令（含单站 JSON、Token 轮换、可选小红书避坑 `risk`）与打分规则见 [CLI 与评分参考](./references/cli-and-scoring.md)。

## 几点提前说清的边界

- **只读，不替你操作**：不会自动登录、发帖、评论、私信或预约看房。
- **不绕过验证码**：遇到滑块或人机验证会立刻停下，由你在浏览器里手动完成。
- **不破解自如价格**：自如价格用图片渲染，工具不做 OCR 也不猜数字；列表先按档位筛，想看的房点原链接看一眼实价再回填。
- **零外连、不存密码**：不连接任何远程服务器，不上传房源记录或 Cookie；本地 HTTP 与 WebSocket 接口强制校验随机 Bearer Token 并拦截网页跨站 `Origin`。

## 更多文档

- [浏览器扩展配置与安全权限清单](./references/setup-browser.md)（Chrome / Edge / Ego Lite、Token 轮换）
- [可选第三方扩展](./references/setup-optional.md)（小红书避坑 `xiaohongshu-cli`、58 / 安居客 `x-cli`）
- [常见问题排查](./references/troubleshooting.md)（连接失败、自如限流、豆瓣登录提示、价格档位报错）
- [CLI 完整命令、预设与评分规则](./references/cli-and-scoring.md)

本地修改源码后跑校验：`npm install && bash scripts/verify.sh`。

## 致谢与说明

可选第三方集成支持 [better-world-ai/x-cli](https://github.com/better-world-ai/x-cli)（MIT）与 [xpzouying/homebrew-agent-cli](https://github.com/xpzouying/homebrew-agent-cli)。

仅供个人低频找房与信息整理，请遵守各网站服务条款；房源真实性、价格、服务费与养宠条款均以平台页面和正式合同为准。[MIT License](./LICENSE)。
