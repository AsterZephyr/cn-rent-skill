# CLI 完整命令、配置与评分参考

## 配置文件查找顺序

`cn-rent` 按以下优先级查找 `config.json`：

1. 命令行参数 `--config <path>`
2. 环境变量 `CN_RENT_CONFIG`
3. 当前目录下的 `./rent-workspace/config.json`
4. `~/.config/cn-rent/config.json`

`config.json` 中 `paths` 下的相对路径会自动相对于 `config.json` 所在目录解析。本地桥接状态目录默认为 `~/.config/cn-rent/`（可用环境变量 `CN_RENT_HOME` 覆盖），保存 `bridge.token`（`0600`）、`bridge.pid` 与 `bridge.log`。

## 全部命令

| 命令 | 说明 |
| :--- | :--- |
| `cn-rent bridge start [--port 17890] [--json]` | 后台启动内置本地桥接服务（仅监听 `127.0.0.1`），生成随机配对 Token 并打印 `extension/` 路径 |
| `cn-rent bridge stop [--port 17890] [--json]` | 停止后台本地桥接服务 |
| `cn-rent bridge status [--port 17890] [--json]` | 查看本地桥接运行状态与浏览器扩展连接状态 |
| `cn-rent bridge serve [--port 17890]` | 前台运行本地桥接服务（便于调试，Ctrl+C 退出） |
| `cn-rent bridge token [--rotate] [--json]` | 查看当前配对 Token，或加 `--rotate` 轮换新 Token |
| `cn-rent bridge path [--json]` | 打印内置 `extension/` 目录的绝对路径 |
| `cn-rent doctor [--fast] [--bridge-url <url>] [--json]` | 检查 Node.js 版本、扩展目录、Token、配置文件、本地桥接/扩展连接与版本一致性 |
| `cn-rent init [flags]` | 生成工作区 `config.json` 与 `checklist.md`（支持交互式问答和 `--yes` 非交互模式） |
| `cn-rent scan [--platforms auto\|...] [--delay-ms N] [--out <path>] [--dry-run] [--skip-close] [--json]` | 顺序扫描已启用平台（默认请求间隔 `2500ms`），自动关闭受管标签页、合并去重并渲染 `tracker.md` |
| `cn-rent search ziroom [--city sh] [--type all\|whole\|share] --keyword <kw> [--price 4000-5000] [--page 1] [--limit 20] [--close]` | 单站只读搜索自如，输出 JSON（`{ "ok": true, "data": ... }`） |
| `cn-rent search wellcee [--city shanghai] [--district 徐汇] [--type all\|whole\|share\|sublet] [--keyword <kw>] [--min-price N] [--max-price N] [--pages 2] [--limit 20] [--close]` | 单站只读搜索 Wellcee，输出 JSON |
| `cn-rent search douban --group <id> --keyword <kw> [--sort time\|relevance] [--limit 20] [--close]` | 按关键词搜索指定豆瓣租房小组，输出 JSON |
| `cn-rent list douban --group <id> [--sort new\|default] [--page 1] [--keyword <kw>] [--limit 25] [--close]` | 按发帖时间列出指定豆瓣租房小组最新帖子，输出 JSON |
| `cn-rent detail <url> [--close]` | 自动识别自如（`/x/<id>.html`）、Wellcee（`/rent-apartment/<id>`）或豆瓣帖子（`/group/topic/<id>/`）链接并输出详情 JSON |
| `cn-rent risk <query> [--raw-query] [--limit 8] [--save] [--json]` | 调用可选第三方 `xiaohongshu-cli` 检索避坑笔记，`--save` 写入 `risk-reports/<slug>.md` 并挂入 `tracker.md` |
| `cn-rent status <key\|id\|url> <状态> [--price N] [--rent-type whole\|share\|unknown] [--note "..."] [--json]` | 更新状态（`新发现` / `待看` / `重点` / `已看` / `淘汰`）、人工核实月租、租型与备注；后续 `scan` 完整保留手工字段 |
| `cn-rent report [--recompute] [--top 12] [--out <path>] [--json]` | 重新渲染 `tracker.md`；修改 `config.json` 后加 `--recompute` 重算通勤分级、预算与分数 |
| `cn-rent close [--session all\|ziroom\|wellcee\|doubanrent] [--json]` | 手动关闭 `cn-rent` 管理的浏览器标签页分组 |

> 所有支持 `--bridge-url` 的命令均保留 `--daemon-url` 兼容别名；`cn-rent` 客户端强制校验目标地址必须是本机回环地址（`127.0.0.1` / `localhost` / `::1`），防止 Bearer Token 泄露到外部主机。

## 内置城市预设（`presets/`）

| 预设名 | 城市 | 自如 `city_code` | Wellcee `city_slug` | 示例锚点 | 豆瓣小组 ID |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `shanghai` | 上海 | `sh` | `shanghai` | 人民广场站 | `146409`（上海租房小组，已实测） |
| `beijing` | 北京 | `bj` | `beijing` | 国贸站 | 留空（自行填入后生效） |
| `shenzhen` | 深圳 | `sz` | `shenzhen` | 高新园站 | 留空（自行填入后生效） |
| `hangzhou` | 杭州 | `hz` | `hangzhou` | 凤起路站 | 留空（自行填入后生效） |

默认 `enabled_platforms` 为 `["ziroom", "wellcee", "douban"]`。如需用于其他城市，先用任意预设执行 `init`，再修改 `config.json` 中的 `profile`、`commute_tiers` 与 `scan` 查询词即可。

## 预算口径、通勤分级与评分规则

所有计算都在 [src/core.ts](../src/core.ts) 中确定性执行：

- **全包月支出公式**：`纯月租 + 平台服务费 - 限时优惠月摊 + 预估水电区间`。
  - 自如默认服务费率：整租 `8%`、合租 `10%`（可在 `config.json` 的 `budget` 中调整，以合同为准）。
  - 优惠解析支持：`97折`（`0.97`）、`9.5折`（`0.95`）、`9折`（`0.90`）、`0.6个月租金`、`优惠￥N` / `立减￥N`，按 `lease_months_for_amortization`（默认 `12`）摊算。
  - 自如未人工核价时 `price_rmb` 保持 `null`，按服务端价格档位与 `max_pure_rent_rmb` 的关系标记为 `档位稳妥(待看标价)`、`档位踩线(待看标价)` 或 `大概率超预算`。
- **豆瓣标题价格提取**：自动屏蔽 4 位年份（`19xx`/`20xx`）、弄号（`1234弄`）、门牌号与距离，支持 `3.7k`、`1.2w` 简写。
- **Wellcee 标签归一化**：自动将接口返回的英文标签（`Private Bathroom`、`Low-rate utilities`、`Sublet`、`Short Lease Allowed`、`Pet Friendly`、`Cooking Allowed`、`South-Facing`、`Balcony`）映射为中文亮点。
- **通勤分级（`T1` 到 `T4`）**：完全读取 `config.json` 中的 `stations` 与 `aliases`（源码无硬编码站点）。按最长词优先匹配，自动剥离「某某大学附属某某医院」误伤词，优先采信 `距X号线-站名`。
- **排序分数**：
  - 通勤：`T1 +40`、`T2 +32`、`T3 +18`、`T4 +5`。
  - 预算：`舒适达标 +35`、`符合预算 +30`、`档位稳妥(待看标价) +25`、`折后踩线 +24`、`档位踩线(待看标价) +20`、`待核实精确价 +12`、`略超(可谈价) +10`、`超预算 -20`。
  - 租型与步行：整租 `+10`；开启 `whole_only` 时合租 `-30`（否则 `+4`）；步行 `<=450m +8`、`<=800m +5`、`<=1100m +2`。
  - 亮点与面积：亮点最多 `+12`（每项 `+3`）；整租 `>=30㎡ +6`，合租 `>=12㎡ +4`；开启 `prefer_one_bedroom` 时一室 `+6`、整租多居 `-8`；命中目标入住月份 `+6` 到 `+10`。
  - 宠物（`has_pet: true`）：明确可养宠 `+14`，明确禁宠触发强扣分。
  - 风险扣分：`疑似低价引流 -32`（阈值可在 `config.budget` 中配置 `bait_whole_min_rmb` / `bait_whole_min_unit_rmb` / `bait_share_min_rmb`）、`面积极小(<8㎡) -28`，其余单项风险（`1楼`、`顶楼`、`步梯高楼层`、`朝北`、`首次出租(核查甲醛)`、`商水商电`、`疑似隔断/加间`、`阁楼/亭子间`）每项 `-5`。
- **去重与折叠**：`state.json` 保留全部原始记录；渲染 `tracker.md` 时折叠同平台重复发帖（归一化标题 + 价格 + 面积）以及 58/安居客共享的 12 位以上纯数字房源 ID（`58ajk-id:<id>`），保留人工状态优先级最高、发布时间最新的一条。

## 仓库结构与本地开发

```text
cn-rent-skill/
├── SKILL.md                   # Agent Skill 入口与新手引导流程
├── AGENTS.md / CLAUDE.md      # 仓库开发与安全规则
├── extension/                 # 自建最小权限 MV3 浏览器扩展（零外连，免编译）
│   ├── manifest.json          # 仅授权 ziroom / wellcee / douban 三域名
│   ├── background.js          # WebSocket 连接、标签页隔离、白名单 RPC 分发
│   ├── extractors.js          # 9 个写死的只读 DOM 提取函数（零 eval）
│   ├── popup.{html,css,js}    # 配对 Token 与状态弹窗
│   └── icons/                 # 16 / 48 / 128 PNG 图标
├── src/                       # TypeScript 源码（零运行时依赖，Node.js >= 20）
│   ├── cli.ts                 # CLI 入口（含 bridge 子命令）
│   ├── ws.ts                  # RFC 6455 零依赖 WebSocket 服务端
│   ├── bridge-server.ts       # 本地 HTTP/WS 桥接守护进程与鉴权
│   ├── webbridge.ts           # 本地桥接客户端、门禁分类与 loopback 校验
│   ├── core.ts                # 归一化、通勤分级、预算、风险标、评分、去重
│   ├── render.ts              # tracker.md 与避坑报告渲染
│   ├── init.ts                # 工作区初始化
│   └── adapters/              # ziroom / wellcee / douban / external CLI
├── dist/                      # 预编译产物（随仓提交，CI 校验无漂移）
├── test/                      # node:test 单元测试（core / webbridge / ws / extension）
├── presets/                   # 上海 / 北京 / 深圳 / 杭州示例预设
├── templates/checklist.md     # 线上初筛到交房的核查清单
├── references/                # 浏览器配置、可选扩展、排障与本参考文档
└── scripts/                   # verify.sh 与 privacy-check.sh（含扩展权限门禁）
```

本地修改源码后运行：

```bash
npm install
bash scripts/verify.sh
```

仓库要求提交编译后的 `dist/`，CI 会在 Node 20 与 22 上运行 `scripts/verify.sh` 并检查 `git diff --exit-code dist`。
