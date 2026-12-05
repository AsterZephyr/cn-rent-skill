# 常见问题排查（Troubleshooting）

## 1. `daemon_unreachable`（无法连接 `127.0.0.1:10086`）

- **原因**：`kimi-webbridge` 本地守护进程未启动，或系统/终端重启后进程退出。
- **处理**：
  1. 手动启动守护进程：
     ```bash
     ~/.kimi-webbridge/bin/kimi-webbridge start
     ```
  2. 若尚未安装，请先按 [setup-browser.md](./setup-browser.md) 第 1 步安装。
  3. 如果本地 `10086` 端口被其他程序占用，排查占用进程（`lsof -i :10086`），或在 `config.json` 的 `scan.daemon_url` / 命令行 `--daemon-url` 指定对应地址。

## 2. `extension_not_connected`（守护进程在线，但浏览器扩展未连接）

- **原因**：装了 Kimi 扩展的浏览器没打开、扩展被禁用、或同时在两个浏览器打开导致抢占。
- **处理**：
  1. 确保 Ego Lite / Chrome / Edge 至少有一个正常窗口打开（不要用无痕模式，除非手动勾选允许在无痕模式下运行）。
  2. 打开 `chrome://extensions`，确认 Kimi 扩展已启用，必要时点一次扩展卡片上的刷新图标。
  3. 等待 3 到 5 秒后执行 `cn-rent doctor --fast` 确认 `ext_connected=true`。

## 3. `version_mismatch`（daemon 与扩展版本不一致）

- **现象**：`doctor` 提示 `match=false`，例如 `daemon=2.0.40 ext=2.0.35`。
- **处理**：`cn-rent` 不会擅自升级或重启你的守护进程。请按官方页 <https://www.kimi.com/products/kimi-webbridge> 的指引手动同步更新 `kimi-webbridge` 与浏览器扩展（离线安装用户需重新下载解压 `kimi-webbridge-extension.zip` 并在 `chrome://extensions` 点击刷新）。

## 4. 自如列表 `price_rmb` 始终为 `null`

- **这是正常设计，不是 Bug**。
- 自如网页版用 CSS 雪碧图渲染价格数字。为遵守平台规则与只读边界，`cn-rent` **不做 OCR、不读取雪碧图偏移、不编造价格**。
- 正确用法：在 `config.json` 中用自如服务端原生价格档位（如 `"4000-5000"`）粗筛，点 `tracker.md` 中的原链接人工看精确月租，再用以下命令回填：
  ```bash
  cn-rent status ziroom:<id> 待看 --price 4600 --note "朝南带阳台"
  ```
  之后 `cn-rent` 会按真实标价重新计算服务费（整租默认 8% / 合租默认 10%）、优惠月摊与预估全包区间，且下次 `scan` 不会覆盖你的手工标价。

## 5. 自如连续扫描出现 `page_not_loaded`（文本仅约 100 多字符）

- **原因**：短时间连续请求过多（实测 2 分钟内连续 8 次以上查询）容易触发自如短暂限流。
- **处理**：
  1. 调大 `config.json` 中的 `scan.delay_ms`（默认 `2500` 毫秒，可调至 `4000` 到 `6000`），或临时传 `cn-rent scan --delay-ms 5000`。
  2. 精简 `ziroom_queries` 数量，每次聚焦 2 到 4 个核心关键词。
  3. 等待几分钟后，在浏览器手动打开一次自如列表页确认恢复，再单独重跑 `cn-rent scan --platforms ziroom`。

## 6. 自如报错 `price band "..." not found`

- **原因**：自如不同城市、不同租赁类型（`whole` / `share`）的价格档位文案不同（例如整租常见 `4000-5000` 或 `4000-6000`，合租常见 `2000-3000`）。
- **处理**：报错信息会直接列出 `available: ...` 可用档位，把 `config.json` 里 `ziroom_queries[].price` 改成其中之一，或删掉 `price` 字段不限档位即可。

## 7. 豆瓣 `detail` 报错 `login_required`（`没有访问权限`）

- **原因**：豆瓣租房小组的讨论列表与搜索页通常免登录可读，但打开单个帖子正文要求登录态。
- **处理**：在装有 Kimi 扩展的浏览器中手动登录 <https://www.douban.com>，然后重新运行 `cn-rent detail <url>` 或直接在浏览器点击 `tracker.md` 原链接阅读。

## 8. 豆瓣扫描显示 `跳过(未配小组ID)`

- **原因**：除上海已实测验证小组 `146409` 外，北京、深圳、杭州等预设故意将 `douban_group` 留空，避免写入未经核实或失效的小组 ID。
- **处理**：在浏览器打开你想看的豆瓣租房小组，复制 URL 中 `/group/<小组ID>/` 的 `<小组ID>`，填入 `config.json` 的 `scan.douban_group`（或 `cn-rent init --douban-group <ID>`）。

## 9. 58 / 安居客触发人机验证（`captcha_required` / `需过验证码`）

- **原因**：58 系对高频请求较敏感。上游 `58-cli` / `anjuke-cli` 有时会把短文本验证码页报成 `page_not_loaded`。
- **处理**：打开浏览器手动访问对应页面完成滑块/图形验证，间隔几分钟后再单独扫描 `cn-rent scan --platforms anjuke`；如果不依赖 58 系，可直接把 `"58"` / `"anjuke"` 加入 `config.json` 的 `scan.excluded_platforms`。

## 10. 如何清理残留的浏览器标签页

`cn-rent scan` 默认在扫描结束后自动关闭本次创建的标签页分组（`cn-rent:ziroom`、`cn-rent:wellcee`、`cn-rent:douban`）。如果你使用了 `--skip-close` 或单站 `search` / `detail`，可随时运行：

```bash
cn-rent close
```
