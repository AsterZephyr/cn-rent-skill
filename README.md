<div align="center">

# cn-rent-skill

**中国城市只读找房 AI Skill 与零依赖 TypeScript CLI（`cn-rent`）**

[![CI](https://github.com/AsterZephyr/cn-rent-skill/actions/workflows/ci.yml/badge.svg)](https://github.com/AsterZephyr/cn-rent-skill/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict%20ESM-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Dependencies](https://img.shields.io/badge/runtime%20deps-0-brightgreen)](#为什么用纯-typescript-与预编译-dist)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

[中文文档](./README.md) | [English](./README_EN.md) | [浏览器 3 分钟配置](./references/setup-browser.md) | [可选平台扩展](./references/setup-optional.md) | [常见问题排查](./references/troubleshooting.md)

</div>

> 在自如、Wellcee、豆瓣租房小组（以及可选的小红书避坑、58、安居客）之间来回切 30 个标签页、手算服务费折扣、躲避低价引流和重复刷屏帖，这活应该交给 AI 干。

`cn-rent-skill` 复用你本机浏览器里的 **Kimi 浏览器扩展 + `kimi-webbridge`** 读取真实房源页面，不保存账号密码、不装无头浏览器。抓回来的数据在本地完成**通勤分级、全包预算测算、风险打标、刷屏与跨平台去重**，最后生成一份可直接放进 **Obsidian** 的 `tracker.md` 追踪表。

---

## 为什么用纯 TypeScript 与预编译 `dist/`

只要你会用 `npx skills add` 装 Agent 技能，电脑上就已经有 Node.js：

- **零运行时依赖**：只用 Node.js >= 20 内置模块和原生 `fetch`，`package.json` 里没有一条 `dependencies`。
- **拉下来就能跑**：仓库直接提交编译好的 `dist/`（由 GitHub Actions 校验 `git diff --exit-code dist`），无需 `npm install`，无需安装 Go、Python 或 Playwright，也没有 macOS 未签名二进制拦截弹窗。
- **开箱支持三站**：**自如 (`ziroom`)、Wellcee (`wellcee`)、豆瓣租房小组 (`douban`)** 原生内置；**小红书避坑 (`xiaohongshu-cli`)** 和 **58 / 安居客 (`x-cli`)** 装了就自动启用，不装完全不影响使用。
- **不会配也能用**：[SKILL.md](./SKILL.md) 内置引导状态机。装完后直接对 AI 说「帮我找房」，它会自动跑 `doctor`，按你的浏览器（**Ego Lite / Chrome / Edge**）一步步带你装好扩展、问清预算与通勤站、生成配置并完成首轮扫描。

---

## 工作流程

```text
数据源                          本地处理（零外部依赖）                输出产物（Obsidian 友好）
──────────────────────         ──────────────────────────────       ──────────────────────────
自如 (内置 TS)       ──┐
Wellcee (内置 TS)    ──┼──► 1. Kimi WebBridge 复用标签页抓取
豆瓣小组 (内置 TS)   ──┤    2. 通勤分级 (T1-T4，最长词优先)     ──►  state.json（保留手工核价）
58 / 安居客 (可选)   ──┘    3. 全包预算 + 服务费 + 折扣月摊     ──►  tracker.md（候选追踪总表）
                            4. 风险标记 + 刷屏/同源 ID 折叠     ──►  checklist.md（看房清单）
小红书避坑 (可选)    ─────► 5. 小区 / 机构口碑笔记检索          ──►  risk-reports/*.md（自动挂链）
```

---

## 3 步快速开始

### 第 1 步：安装

**方式 A：作为 Agent Skill 安装（推荐，兼容 Claude Code / Antigravity / Codex 等）**

```bash
npx skills add AsterZephyr/cn-rent-skill
```

**方式 B：直接克隆跑 CLI**

```bash
git clone https://github.com/AsterZephyr/cn-rent-skill.git
cd cn-rent-skill

# 无需 npm install，直接运行预编译产物
node dist/cli.js --help

# 可选：注册全局 cn-rent 命令
npm link
```

### 第 2 步：连接本机浏览器（约 3 分钟）

完整图文步骤、浏览器扩展权限说明和离线包加载方式见 **[references/setup-browser.md](./references/setup-browser.md)**。

```bash
# 1. 安装并启动本地守护进程（推荐加 --no-skill，不往全局技能目录塞多余文件）
curl -fsSL https://cdn.kimi.com/webbridge/install.sh | bash -s -- --no-skill
~/.kimi-webbridge/bin/kimi-webbridge start

# 2. 在浏览器安装 Kimi 扩展（三选一，建议用 Ego Lite 或独立 Profile 与主力浏览器隔离）
#    Chrome 商店: https://chromewebstore.google.com/detail/kimi/fldmhceldgbpfpkbgopacenieobmligc
#    官方离线包:  https://kimi-web-img.kimi.ai/webbridge/latest/extension/kimi-webbridge-extension.zip

# 3. 验收连通性（看到 running=true ext_connected=true 即可）
node dist/cli.js doctor --fast
```

### 第 3 步：初始化工作区并扫描

**跟 AI 对话（最省事）**：

```text
> 帮我配置找房环境
> 我在上海人民广场上班，想在静安寺/徐家汇附近找整租一室，纯房租不超过 5000，全包 5600 以内，养 1 只猫
> 把 ziroom:9001 标成重点，我点进去看标价是 4800，管家确认可养猫
> 用小红书查一下「徐家汇花园」有没有避坑帖，保存成报告
```

**或直接在终端运行 CLI**：

```bash
# 交互式初始化（一步步问答）
node dist/cli.js init --preset shanghai --dir ./rent-workspace

# 非交互一行初始化
node dist/cli.js init --preset shanghai --dir ./rent-workspace \
  --anchor "人民广场站" --keywords "静安寺,徐家汇,中山公园" \
  --max-rent 5000 --max-total 5600 --whole-only --pet --pet-type 猫 --yes

# 扫描全部已启用平台，自动去重、关闭标签页并刷新 tracker.md
node dist/cli.js scan --config ./rent-workspace/config.json
```

> 配置文件查找顺序：`--config <path>` > 环境变量 `CN_RENT_CONFIG` > `./rent-workspace/config.json` > `~/.config/cn-rent/config.json`。

---

## 生成效果预览（`tracker.md` 脱敏示例）

下面的示例由 `src/render.ts` 的真实模板结构生成（数字与小区名为虚构演示数据），直接拖进 Obsidian 即可渲染 Callout、`[[wikilink]]` 双向链接与多维筛选表：

```markdown
# 上海人民广场/徐家汇候选房源追踪表

关联文档：[[checklist|看房与签约核查清单]]

> [!INFO] 最近扫描概况
> - 更新时间：`2026-08-01 10:00:00` | 通勤锚点：**人民广场站** | 目标片区：**人民广场 / 静安 / 徐家汇**
> - 预算口径：纯房租 <= **5000** 元/月，全包 <= **5400~5600** 元/月（自如整租常规服务费 8%）
> - 居住约束：**仅看整租（已隐藏合租）** | 首选 **一室** | **携带1 只猫（已标明宠物友好 1 套，其余需确认合同可养宠）**
> - 有效候选：**3** 套（原始 5 条，已折叠重复/跨平台同源 2 条，已过滤合租 1 条，已淘汰 0 套）
> - 通勤分级：T1 **2** | T2 **1** | T3 **0** | T4 待核实 **0**

## 2. 优先看房：T1/T2 整租一室精选（3 套）

| 状态 | 分数 | 平台 | 类型 | 房源（原链接） | 规格 | 通勤/地铁 | 标价(元) | 预估全包(元) | 优惠/亮点 | 风险提示 | 备注 |
| :--- | :---: | :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 重点 | 123 | 自如 | 整租 | [自如整租·示范小区1居](https://sh.ziroom.com/x/9001.html) | 34㎡ / 3/6层 / 朝南 | **T1** 距2号线-静安寺站约350米 | 4800(实) | 5364~5504 | 朝南/南北、非首次出租、宠物友好 | - | 管家确认可养猫 |
| 新发现 | 100 | Wellcee | 整租 | [徐汇 徐家汇花园](https://www.wellcee.com/rent-apartment/w1) | - | **T2** 徐汇 | 4800 | 4950~5100 | 宠物友好、民水民电、独卫 | - | 2026-08-01 |
| 新发现 | 85 | 自如 | 整租 | [自如整租·某路新村1居](https://sh.ziroom.com/x/9002.html) | 30㎡ / 6/6层 / 朝南 | **T1** 距1号线-新闸路站约480米 | 4000-5000 档(点链接) | 标价+8%服务费+水电 | 朝南/南北 | 顶楼(注意隔热/漏水)、步梯高楼层 | - |
```

你用 `cn-rent status` 写下的**状态、人工核实月租 `(实)`、核实租型和备注**会持久保存在 `state.json` 中，**之后无论重跑多少次 `scan` 都不会被覆盖**，还会自动重算全包区间和排序分数。

---

## 支持平台与内置预设

### 平台支持矩阵

| 平台 | 接入方式 | 列表/搜索需登录 | 详情需登录 | 关键处理细节 |
| :--- | :---: | :---: | :---: | :--- |
| **自如 (`ziroom`)** | 内置 TS | 否 | 否 | 价格为 CSS 雪碧图，**不做 OCR、不破解**，`price_rmb` 保持 `null`；动态匹配 `z1`/`z2` 服务端价格档位，核价后用 `status --price` 回填 |
| **Wellcee (`wellcee`)** | 内置 TS | 否 | 否 | 解析 Nuxt 3 hydration 与列表接口，全明文价格；自动归一化英文标签（`Private Bathroom`、`Pet Friendly`、`Low-rate utilities`、`Sublet` 等） |
| **豆瓣小组 (`douban`)** | 内置 TS | 否 | **是** | 标题保守正则提取月租（自动屏蔽年份、`1234弄`、门牌号、距离，支持 `3.7k`/`1.2w`）；正文如未登录会返回 `login_required` 提示 |
| **小红书 (`risk`)** | 可选 CLI | **是** | **是** | 通过 `xiaohongshu-cli` 查小区/公寓口碑避坑，`--save` 自动写入 `risk-reports/*.md` 并挂入 `tracker.md` |
| **58 / 安居客** | 可选 CLI | 否 | 否 | 通过 `better-world-ai/x-cli` 接入；放大拉取批次做本地二次价格过滤，自动按 `58ajk-id:<id>` 折叠两站共享的 12 位房源 ID |

### 内置城市预设（`presets/`）

| 预设名 | 城市 | 自如代码 | Wellcee Slug | 示例通勤锚点 | 豆瓣小组 ID |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `shanghai` | 上海 | `sh` | `shanghai` | 人民广场站 | `146409`（上海租房小组，已实测） |
| `beijing` | 北京 | `bj` | `beijing` | 国贸站 | 留空（防失效/误填，自行填入即可开启） |
| `shenzhen` | 深圳 | `sz` | `shenzhen` | 高新园站 | 留空（同上） |
| `hangzhou` | 杭州 | `hz` | `hangzhou` | 凤起路站 | 留空（同上） |

> 其他城市也能用：选任意预设初始化后，修改 `config.json` 里的 `profile`（`city_code`、`city_slug`）、`commute_tiers` 与 `scan` 查询词即可。

---

## 全部 CLI 命令

| 命令 | 说明 |
| :--- | :--- |
| `cn-rent doctor [--fast] [--json]` | 检查 Node 版本、配置文件、`kimi-webbridge` 守护进程与扩展连接、版本一致性、可选 CLI 状态 |
| `cn-rent init [flags]` | 生成工作区 `config.json` 与 `checklist.md`（支持交互式问答和 `--yes` 非交互模式） |
| `cn-rent scan [--platforms auto\|...] [--delay-ms N] [--dry-run] [--skip-close]` | 顺序扫描已启用平台（默认间隔 `2500ms` 防限流），自动关闭标签页、合并去重并渲染 `tracker.md` |
| `cn-rent search <ziroom\|wellcee\|douban> [flags]` | 单站只读检索，输出统一 JSON（`{ "ok": true, "data": ... }`） |
| `cn-rent list douban --group <id> [--sort new\|default]` | 拉取豆瓣租房小组最新讨论帖 JSON |
| `cn-rent detail <url> [--close]` | 自动识别自如 / Wellcee / 豆瓣链接，输出单条详情 JSON |
| `cn-rent risk <query> [--raw-query] [--limit 8] [--save]` | 调用可选 `xiaohongshu-cli` 检索避坑笔记并可选落盘 |
| `cn-rent status <key\|id\|url> <状态> [--price N] [--rent-type whole\|share\|unknown] [--note "..."]` | 更新状态（`新发现`/`待看`/`重点`/`已看`/`淘汰`）与核实信息；重复扫描不覆盖 |
| `cn-rent report [--recompute] [--top 12] [--out <path>]` | 改完 `config.json` 后重算通勤分级、预算与分数，并重新渲染 `tracker.md` |
| `cn-rent close [--session all\|ziroom\|wellcee\|doubanrent\|58\|anjuke\|xiaohongshu]` | 手动关闭 WebBridge 管理的浏览器标签页分组 |

---

## 预算口径、通勤分级与评分规则

所有计算都在 [src/core.ts](./src/core.ts) 中确定性完成，不靠大模型猜数：

- **全包月支出公式**：`纯月租 + 平台服务费 - 限时优惠月摊 + 预估水电区间`。
  - 自如默认服务费率：整租 `8%`、合租 `10%`（均可在 `config.json` 调整，最终以合同为准）。
  - 优惠解析支持：`97折`（`0.97`）、`9.5折`（`0.95`）、`9折`（`0.90`）、`0.6个月租金`、`优惠￥N` / `立减￥N`，按租期月数（默认 12）摊算。
  - 自如未人工核价时，`price_rmb` 保持 `null`，仅按服务端价格档位与 `max_pure_rent_rmb` 的关系标记为 `档位稳妥(待看标价)`、`档位踩线(待看标价)` 或 `大概率超预算`。
- **通勤分级（`T1` 到 `T4`）**：完全读取 `config.json` 中的 `stations` 和 `aliases`（源码零硬编码个人站点）。按**最长词优先**匹配（避免短站名误命中长站名），自动剥离「某某大学附属某某医院」干扰词，优先采信 `距X号线-站名` 格式。
- **综合排序分数**：
  - 加分项：通勤等级（`T1 +40` / `T2 +32` / `T3 +18` / `T4 +5`）、预算匹配（最高 `+35`）、整租（`+10`）、步行距离（`<=450m +8` / `<=800m +5` / `<=1100m +2`）、亮点标签（最多 `+12`）、面积达标、目标入住月匹配；开启 `has_pet` 后宠物友好额外 `+14`。
  - 扣分与风险标记：`疑似低价引流`（`-32`，阈值可在 `config.budget` 配置）、`面积极小(<8㎡)`（`-28`）、`超预算`（`-20`）、开启 `whole_only` 时的合租（`-30`）、开启 `has_pet` 时的 `禁宠` 强扣分，以及 `1楼`、`顶楼`、`步梯高楼层`、`朝北`、`首次出租(核查甲醛)`、`商水商电`、`疑似隔断`、`阁楼/亭子间`（单项 `-5`）。
- **去重与折叠**：`state.json` 保留全部原始记录；渲染 `tracker.md` 时自动折叠重复刷屏帖（同平台 + 归一化标题 + 价格 + 面积）与 58/安居客跨平台同源 12 位 ID，保留人工状态优先级最高、发布时间最新的一条，并在备注标出 `重复发帖xN` 或 `跨平台同源`。

---

## 常见问题（FAQ）

**1. 为什么用 Kimi 浏览器扩展，而不是 Playwright？**  
国内租房与社区站点对无头浏览器拦截极严，且豆瓣正文、小红书需要真实登录态。复用本机浏览器扩展能免去维护反检测与 Cookie 导出，遇到验证码时你也能直接在浏览器里手动点掉。担心主力浏览器权限？看 [references/setup-browser.md](./references/setup-browser.md) 用 **Ego Lite** 或独立 Chrome Profile 隔离即可。

**2. 会读取或上传我的 Cookie、密码吗？**  
`cn-rent` 本身零网络外连，只和本机 `http://127.0.0.1:10086` 通信，不接触、不落盘任何密码或 Cookie。关于 `kimi-webbridge` 扩展本身的权限与网络白名单，我们在 [references/setup-browser.md](./references/setup-browser.md) 中已按 `v2.0.40` `manifest.json` 完整披露。

**3. 为什么不破解自如的价格雪碧图？**  
为了守住只读与低侵入边界。用服务端原生价格档位（如 `4000-5000`）已经足够筛掉明显超预算的房源，真正打算约看的前十几套点开原链接看一眼精确价再 `cn-rent status --price` 回填，既准确又合规。

**4. 自如连扫几次报 `page_not_loaded` 怎么办？**  
短时高频访问容易触发自如临时限流。调大 `--delay-ms`（例如 `4000` 到 `6000`）并控制每次查询词数量在 2 到 4 个即可，更多排查见 [references/troubleshooting.md](./references/troubleshooting.md)。

---

## 仓库结构

```text
cn-rent-skill/
├── SKILL.md                   # Agent Skill 入口与小白自动引导状态机
├── AGENTS.md / CLAUDE.md      # 仓库级开发与安全规范
├── src/                       # 纯 TypeScript 源码（零运行时依赖）
│   ├── cli.ts                 # cn-rent 命令行入口
│   ├── core.ts                # 归一化、通勤分级、预算/折扣、风险标、评分、去重
│   ├── render.ts              # Obsidian tracker.md 与避坑报告渲染器
│   ├── init.ts                # 交互式 / 非交互式工作区初始化
│   ├── webbridge.ts           # Kimi WebBridge HTTP 客户端与门禁检测
│   └── adapters/              # ziroom / wellcee / douban / external CLI
├── dist/                      # 预编译 JS 产物（随仓提交，CI 校验无漂移）
├── test/                      # node:test 单元测试与本地 HTTP mock 测试
├── presets/                   # 上海 / 北京 / 深圳 / 杭州脱敏配置预设
├── templates/checklist.md     # 线上初筛 -> 看房 -> 签约 -> 交房核查清单
├── references/                # 浏览器配置、可选 CLI 安装、排障文档
└── scripts/                   # verify.sh 总校验 + privacy-check.sh 隐私门禁
```

## 本地开发与校验

```bash
npm install                    # 仅安装 devDependencies (typescript, @types/node)
bash scripts/verify.sh         # typecheck + build + shebang + 单元测试 + CLI 烟雾 + 隐私门禁
```

每次改动 `src/` 后请务必重新执行 `npm run build` 更新 `dist/`。提交前 `scripts/privacy-check.sh` 会拦截本机绝对路径、常见密钥前缀、抓取数据文件（`state.json`、`tracker.md`、`rent-workspace/`）、非空运行时依赖以及中英文破折号。

## 致谢与上游项目

- **Kimi WebBridge / Browser Extension**：<https://www.kimi.com/products/kimi-webbridge>
- **`better-world-ai/x-cli`**（MIT）：<https://github.com/better-world-ai/x-cli>（可选 `58-cli`、`anjuke-cli` 来源）
- **`xpzouying/homebrew-agent-cli`**：<https://github.com/xpzouying/homebrew-agent-cli>（可选 `xiaohongshu-cli` Homebrew tap）

## 免责声明与合规边界

- 本项目仅供个人低频找房与只读信息整理，**严禁用于商业爬虫、批量数据转售、自动发帖或高频压测**。
- 工具严格遵守**只读、低频、不绕过验证码、不破解雪碧图/不做 OCR、不自动登录**原则；使用前请自行遵守各目标网站的服务条款（ToS）与当地法律法规。
- 房源真实性、月租、服务费率、优惠规则与养宠条款均以平台最新页面及正式租赁合同为准。

## License

[MIT](./LICENSE) Copyright (c) 2026 AsterZephyr
