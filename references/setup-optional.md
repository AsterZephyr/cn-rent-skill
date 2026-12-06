# 可选第三方 CLI 扩展安装指南

`cn-rent-skill` 内置的 **自如、Wellcee、豆瓣租房小组** 全部运行在仓库自带的开源 `extension/` 上，**不装任何第三方工具也能完整使用**。

如果你希望额外补充 **小红书小区避坑检索**，或 **58 同城 / 安居客** 房源抓取，可以按需安装下面两个外部开源 CLI。

> **重要说明**：`xiaohongshu-cli`、`58-cli` 与 `anjuke-cli` 是独立编译的第三方二进制，它们底层调用了 Chrome DevTools Protocol（`cdp` / `evaluate`），因此**不走** `cn-rent` 自带的免 `debugger` 扩展（`17890` 端口），而是使用它们各自上游要求的浏览器桥接（默认 `10086` 端口，见各自仓库 README）。如果你只希望使用最小权限、零外连环境，**直接跳过本页即可**。

---

## 1. 小红书避坑检索：`xiaohongshu-cli`（macOS Homebrew）

- 仓库地址：<https://github.com/xpzouying/homebrew-agent-cli>
- 安装命令：
  ```bash
  brew install xpzouying/agent-cli/xiaohongshu-cli
  ```
- 按上游说明连接浏览器后，手动打开 <https://www.xiaohongshu.com> 扫码登录。
- 查询小区避坑并自动保存 Markdown 报告、挂入 `tracker.md`：
  ```bash
  cn-rent risk 目标小区名 --save
  ```

---

## 2. 58 同城 / 安居客：`58-cli` 与 `anjuke-cli`（`better-world-ai/x-cli`）

- 仓库地址：<https://github.com/better-world-ai/x-cli>（MIT License）
- **说明**：上游 GitHub Releases 默认**不包含**租房系列二进制，需要本地安装 **Go >= 1.25.1** 从源码编译，并按上游 README 配置其浏览器桥接。
- 编译参考（如上游目录结构调整，请以 `x-cli` 最新 README 为准）：
  ```bash
  git clone https://github.com/better-world-ai/x-cli.git
  cd x-cli
  mkdir -p ~/.local/bin
  go build -o ~/.local/bin/58-cli ./cmd/58-cli
  go build -o ~/.local/bin/anjuke-cli ./cmd/anjuke-cli
  ```
- 启用方式：默认城市预设只启用 `["ziroom", "wellcee", "douban"]`。装好后可临时指定，或加入 `config.json` 的 `scan.enabled_platforms`：
  ```bash
  cn-rent scan --platforms ziroom,wellcee,douban,anjuke,58
  ```
- **内置兜底处理**：
  1. 上游 `58-cli` / `anjuke-cli` 的 `--max-price` 在部分城市不一定严格生效，`cn-rent scan` 会放大拉取批次后在本地按 `max_price + 300` 二次过滤。
  2. 58 与安居客常共享 12 位以上纯数字房源 ID，渲染 `tracker.md` 时会自动通过 `58ajk-id:<id>` 折叠跨平台重复房源。
  3. 触发人机验证时立即停止该平台，提示你在浏览器手动完成验证。
