# 可选外部 CLI 扩展安装指南

`cn-rent` 内置了 **自如 (`ziroom`)、Wellcee (`wellcee`)、豆瓣租房小组 (`douban`)** 三个纯 TypeScript 适配器，**不装任何外部 CLI 也能完整使用**。

如果你希望补充 **小红书小区避坑检索**，或 **58 同城 / 安居客** 房源抓取，可按需安装以下第三方开源工具。

---

## 1. 小红书避坑检索：`xiaohongshu-cli`（推荐，macOS Homebrew 一键安装）

- 仓库地址：<https://github.com/xpzouying/homebrew-agent-cli>
- 安装命令：
  ```bash
  brew install xpzouying/agent-cli/xiaohongshu-cli
  ```
- 使用前登录：在已安装 Kimi 扩展的浏览器中手动打开 <https://www.xiaohongshu.com> 并扫码登录。
- 验证登录态：
  ```bash
  cn-rent doctor
  ```
- 查询小区避坑并自动保存 Markdown 报告、挂入 `tracker.md`：
  ```bash
  cn-rent risk 目标小区名 --save
  ```

---

## 2. 58 同城 / 安居客：`58-cli` 与 `anjuke-cli`（来自 `better-world-ai/x-cli`，需 Go 编译）

- 仓库地址：<https://github.com/better-world-ai/x-cli>（MIT License）
- **重要说明**：上游 GitHub Releases 默认**不包含**租房系列二进制文件，需要本地安装 **Go >= 1.25.1** 从源码编译。
- 参考步骤：
  ```bash
  git clone https://github.com/better-world-ai/x-cli.git
  cd x-cli
  # 按上游 README 说明编译 58-cli 与 anjuke-cli，并放入 ~/.local/bin/
  mkdir -p ~/.local/bin
  go build -o ~/.local/bin/58-cli ./cmd/58-cli
  go build -o ~/.local/bin/anjuke-cli ./cmd/anjuke-cli
  ```
  > 若上游目录结构有调整，请以 `better-world-ai/x-cli` 仓库最新 README 为准。

- **已知特性（`cn-rent` 已自动兜底）**：
  1. 上游 `58-cli` / `anjuke-cli` 的 `--max-price` 筛选在部分城市不一定严格生效，`cn-rent scan` 会主动拉取更大的 `--limit` 批次后在本地按 `max_price + 300` 二次过滤。
  2. 58 与安居客常共享 12 位以上纯数字房源 ID，`cn-rent` 在渲染 `tracker.md` 时会自动通过 `58ajk-id:<id>` 折叠跨平台重复房源。
  3. 58 系反爬较严格，触发人机验证时 `cn-rent` 会立刻停止该平台并提示你在浏览器手动完成验证，绝不尝试自动绕过。

- 验证是否被 `cn-rent` 识别：
  ```bash
  cn-rent doctor --fast
  ```
  `可选 CLI` 栏显示 `[OK]` 后，下次 `cn-rent scan` 会自动纳入扫描。
