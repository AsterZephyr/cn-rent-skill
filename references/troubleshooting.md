# 常见问题排查（Troubleshooting）

## 1. `daemon_unreachable`（无法连接 `127.0.0.1:17890`）

- **原因**：内置本地桥接服务 `cn-rent-bridge` 还没启动，或电脑重启后进程退出了。
- **处理**：
  1. 启动本地桥接：
     ```bash
     cn-rent bridge start
     ```
  2. 若启动失败，查看日志文件 `~/.config/cn-rent/bridge.log`，或用前台模式排查报错：
     ```bash
     cn-rent bridge serve
     ```
  3. 若 `17890` 端口被其他程序占用，可换端口启动 `cn-rent bridge start --port 17990`，同步在扩展弹窗和 `config.json` 的 `scan.bridge_url` 修改为 `http://127.0.0.1:17990`。

## 2. `extension_not_connected`（桥接在运行，但扩展未连接）

- **原因**：浏览器没打开、还没加载 `extension/`、没粘贴 Token，或者两个浏览器抢连了同一个端口。
- **处理**：
  1. 确认 Chrome / Edge 至少打开了一个正常窗口。
  2. 打开 `chrome://extensions`（Edge 打开 `edge://extensions`），确认 **cn-rent Local Bridge** 已启用。
  3. 点工具栏扩展图标，看弹窗里的具体错误提示；点击 **重试**，或重新粘贴 `cn-rent bridge token` 输出的配对码后保存。
  4. 等待 2 秒运行 `cn-rent doctor --fast` 确认 `ext_connected=true`。

## 3. `unauthorized` 或扩展提示 `Token 校验失败`（code `4001`）

- **原因**：扩展里保存的 Token 和 `~/.config/cn-rent/bridge.token` 不一致（比如轮换过 Token 后没重启桥接或没更新弹窗）。
- **处理**：
  ```bash
  cn-rent bridge stop
  cn-rent bridge start
  ```
  把最新打印的 Token 复制粘贴到扩展弹窗，点 **保存并连接**。

## 4. `version_match=false`（CLI 与扩展版本不一致）

- **原因**：更新了 `cn-rent-skill` 仓库代码，但浏览器里还缓存着旧版扩展 Service Worker。
- **处理**：打开 `chrome://extensions`，在 **cn-rent Local Bridge** 卡片上点击刷新图标，然后重跑 `cn-rent bridge stop && cn-rent bridge start`。

## 5. 自如列表 `price_rmb` 始终为 `null`

- **这是正常设计，不是 Bug**。
- 自如网页版用 CSS 雪碧图渲染价格数字。为守住只读边界，`cn-rent` **不做 OCR、不读取雪碧图偏移、不猜价格**。
- 在 `config.json` 用自如自带的价格档位（如 `"4000-5000"`）粗筛，点 `tracker.md` 里的原链接人工核对精确月租，再用以下命令回填：
  ```bash
  cn-rent status ziroom:<id> 待看 --price 4600 --note "朝南带阳台"
  ```
  之后会自动重算服务费（整租默认 8% / 合租 10%）、优惠月摊与全包区间，且下次 `scan` 不会覆盖你的手工标价。

## 6. 自如连续扫描出现 `page_not_loaded`（文本仅约 100 多字符）

- **原因**：短时间连续请求过多容易触发自如临时限流。
- **处理**：
  1. 调大 `config.json` 的 `scan.delay_ms`（默认 `2500` 毫秒，可调至 `4000` 到 `6000`），或临时加 `--delay-ms 5000`。
  2. 精简 `ziroom_queries` 数量，每次聚焦 2 到 4 个关键词。
  3. 等几分钟后在浏览器手动打开一次自如列表页确认恢复，再跑 `cn-rent scan --platforms ziroom`。

## 7. 自如报错 `price band "..." not found`

- **原因**：不同城市、不同租型（`whole` / `share`）的价格档位文案不同。
- **处理**：报错信息会直接列出 `available: ...` 可用档位，把 `config.json` 的 `ziroom_queries[].price` 改成其中之一，或删掉 `price` 字段不限档位。

## 8. 豆瓣 `detail` 报错 `login_required`（重定向登录或 `没有访问权限`）

- **原因**：豆瓣租房小组的讨论列表和搜索页通常免登录可读，但打开单个帖子正文要求登录态。
- **处理**：在已安装 `cn-rent Local Bridge` 的浏览器里手动登录 <https://www.douban.com>，然后重新运行 `cn-rent detail <url>` 或直接点 `tracker.md` 原链接阅读。

## 9. 豆瓣扫描显示 `跳过(未配小组ID)`

- **原因**：除上海已实测验证小组 `146409` 外，北京、深圳、杭州等预设故意将 `douban_group` 留空，避免写入未经核实的小组 ID。
- **处理**：在浏览器打开当地豆瓣租房小组，复制 URL 中 `/group/<小组ID>/` 的 `<小组ID>`，填入 `config.json` 的 `scan.douban_group`（或初始化时传 `--douban-group <ID>`）。

## 10. 如何清理残留标签页或停止后台服务

`cn-rent scan` 默认在扫描结束后自动关闭本次打开的受管标签页（绝不碰你自己的其他标签页）。如使用了 `--skip-close` 或单站 `search` / `detail`，可随时清理：

```bash
cn-rent close
cn-rent bridge stop
```
