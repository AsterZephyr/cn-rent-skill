#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { DOUBAN_SESSION, detailDouban, listDouban, searchDouban, } from "./adapters/douban.js";
import { resolveExecutable, runJsonCli } from "./adapters/external.js";
import { WELLCEE_SESSION, detailWellcee, searchWellcee } from "./adapters/wellcee.js";
import { ZIROOM_SESSION, detailZiroom, searchZiroom } from "./adapters/ziroom.js";
import { formatPriceCell, formatTotalCell, loadConfig, loadState, mergeRecords, normalizeDouban, normalizeExternal, normalizeWellcee, normalizeZiroom, nowLocalIso, recomputeAll, resolveConfigPath, saveState, slugify, sortListings, updateManualFields, } from "./core.js";
import { AVAILABLE_PRESETS, runInit } from "./init.js";
import { PLATFORM_LABELS, renderRiskMd, writeTracker } from "./render.js";
import { RentError, VALID_STATUSES, } from "./types.js";
import { BridgeServer, DEFAULT_BRIDGE_PORT, ensureBridgeToken, findExtensionDir, getLogFilePath, getTokenFilePath, readBridgeToken, removePidFile, rotateBridgeToken, startBridgeDaemon, stopBridgeDaemon, writePidFile, } from "./bridge-server.js";
import { DEFAULT_BRIDGE_URL, WebBridgeClient, fetchDaemonStatus, isLegacyExternalBridgeUrl, sleep, } from "./webbridge.js";
const ALL_PLATFORMS = ["ziroom", "wellcee", "douban", "58", "anjuke"];
const BUILTIN_SESSIONS = ["ziroom", "wellcee", "doubanrent"];
function getPackageVersion() {
    let cur = dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 4; i += 1) {
        const p = join(cur, "package.json");
        if (existsSync(p)) {
            try {
                const pkg = JSON.parse(readFileSync(p, "utf-8"));
                if (pkg.version)
                    return pkg.version;
            }
            catch {
                // continue
            }
        }
        cur = dirname(cur);
    }
    return "0.1.0";
}
function printJson(payload) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}
function toRentError(err) {
    if (err instanceof RentError)
        return err;
    return new RentError("unknown_error", err instanceof Error ? err.message : String(err));
}
function parseIntOpt(val, name) {
    if (val === undefined)
        return undefined;
    const n = Number.parseInt(val, 10);
    if (!Number.isFinite(n)) {
        throw new RentError("invalid_args", `invalid integer for --${name}: ${val}`);
    }
    return n;
}
const ROOT_HELP = `cn-rent v${getPackageVersion()} - Read-only Chinese rental search CLI

Usage:
  cn-rent <command> [options]

Commands:
  bridge     Manage the built-in local browser bridge (start | stop | status | serve | token | path)
  init       Initialize a rental workspace (config.json + checklist.md)
  doctor     Check Node.js, config, local bridge/extension, and optional CLIs
  scan       Run multi-platform read-only scan, merge into state.json, render tracker.md
  search     Single-site read-only search (ziroom | wellcee | douban) -> JSON
  list       List latest Douban rental group topics -> JSON
  detail     Fetch single listing/topic detail by URL (Ziroom / Wellcee / Douban) -> JSON
  risk       Search Xiaohongshu risk/review notes via optional xiaohongshu-cli
  status     Update listing status, verified price, rent type, or note
  report     Re-render tracker.md and print top candidates
  close      Close managed browser tab sessions

Global flags:
  -h, --help                 Show help for root or subcommand
  -v, --version              Show CLI version
  --config <path>            Config path (fallback: $CN_RENT_CONFIG -> ./rent-workspace/config.json -> ~/.config/cn-rent/config.json)
  --bridge-url <url>         Override local bridge URL (default: http://127.0.0.1:17890; alias: --daemon-url)

Examples:
  cn-rent bridge start
  cn-rent doctor --fast
  cn-rent init --preset shanghai --dir ./rent-workspace
  cn-rent scan --platforms ziroom,wellcee
  cn-rent search ziroom --city sh --type whole --keyword 徐家汇 --price 4000-5000
  cn-rent status ziroom:123456789 重点 --price 4500 --note "朝南带阳台"
`;
const SUB_HELP = {
    bridge: `Usage:
  cn-rent bridge start [--port 17890] [--json]    Start local bridge in background and show pairing token + extension path
  cn-rent bridge stop [--port 17890] [--json]     Stop background local bridge
  cn-rent bridge status [--port 17890] [--json]   Check bridge & Chrome/Edge extension connection status
  cn-rent bridge serve [--port 17890]             Run local bridge in foreground (Ctrl+C to stop)
  cn-rent bridge token [--rotate] [--json]        Print (or rotate) the local pairing token
  cn-rent bridge path                             Print local path to the unpacked Chrome/Edge extension folder
`,
    init: `Usage: cn-rent init [options]

Options:
  --preset <city>         City preset: ${AVAILABLE_PRESETS.join(" | ")}
  --dir <path>            Workspace directory (default: ./rent-workspace)
  --anchor <station>      Commute anchor station/area
  --area <name>           Target residential area label
  --keywords <k1,k2>      Comma-separated search keywords
  --districts <d1,d2>     Comma-separated Wellcee districts
  --max-rent <rmb>        Max pure monthly rent (RMB)
  --max-total <rmb>       Max all-in monthly budget (RMB)
  --whole-only            Show whole-rent only (hide shared rooms)
  --allow-share           Include shared rooms
  --pet                   Enable pet-friendly scoring and section
  --pet-type <type>       Pet type label (default: 猫)
  --move-in <YYYY-MM-DD>  Target move-in date
  --douban-group <id>     Douban group ID (leave empty to skip)
  --force                 Overwrite existing config.json / checklist.md
  -y, --yes               Non-interactive mode (accept defaults/flags)
  --json                  Print JSON result
`,
    doctor: `Usage: cn-rent doctor [options]

Options:
  --fast                  Quick local check (default)
  --config <path>         Config file path
  --bridge-url <url>      Local bridge URL (default: http://127.0.0.1:17890)
  --json                  Print JSON report
`,
    scan: `Usage: cn-rent scan [options]

Options:
  --platforms <list>      "auto" (from config) or comma-separated: ${ALL_PLATFORMS.join(",")}
  --delay-ms <ms>         Delay between queries in ms (default: config.scan.delay_ms or 2500)
  --out <path>            Override output tracker.md path
  --dry-run               Run queries without writing state.json or tracker.md
  --skip-close            Leave browser tab sessions open after scan
  --config <path>         Config file path
  --bridge-url <url>      Local bridge URL (default: http://127.0.0.1:17890)
  --json                  Print JSON summary
`,
    search: `Usage:
  cn-rent search ziroom [--city sh] [--type all|whole|share] --keyword <kw> [--price 4000-5000] [--page 1] [--limit 20] [--close]
  cn-rent search wellcee [--city shanghai] [--district 徐汇] [--type all|whole|share|sublet] [--keyword <kw>] [--min-price N] [--max-price N] [--pages 2] [--limit 20] [--close]
  cn-rent search douban --group <id> --keyword <kw> [--sort time|relevance] [--limit 20] [--close]
`,
    list: `Usage:
  cn-rent list douban --group <id> [--sort new|default] [--page 1] [--keyword <kw>] [--limit 25] [--close]
`,
    detail: `Usage:
  cn-rent detail <url> [--bridge-url <url>] [--close]

Supports Ziroom (/x/<id>.html), Wellcee (/rent-apartment/<id>), and Douban (/group/topic/<id>/).
`,
    risk: `Usage:
  cn-rent risk <query> [--raw-query] [--limit 8] [--save] [--skip-close] [--config <path>] [--daemon-url <url>] [--json]

Requires optional xiaohongshu-cli (see references/setup-optional.md).
`,
    status: `Usage:
  cn-rent status <key|id|url> <status> [--price <rmb>] [--rent-type whole|share|unknown] [--note <text>] [--config <path>] [--json]

Allowed statuses: ${VALID_STATUSES.join(" | ")}
`,
    report: `Usage:
  cn-rent report [--recompute] [--top 12] [--out <path>] [--config <path>] [--json]
`,
    close: `Usage:
  cn-rent close [--session all|${BUILTIN_SESSIONS.join("|")}] [--bridge-url <url>] [--json]
`,
};
function pickBridgeUrl(values, cfg) {
    const fromFlag = values["bridge-url"] || values["daemon-url"];
    if (fromFlag)
        return fromFlag;
    if (cfg?.scan.bridge_url)
        return cfg.scan.bridge_url;
    if (cfg?.scan.daemon_url && !isLegacyExternalBridgeUrl(cfg.scan.daemon_url)) {
        return cfg.scan.daemon_url;
    }
    return DEFAULT_BRIDGE_URL;
}
function isGatingCode(code) {
    return (code === "captcha_required" ||
        code === "login_required" ||
        code === "extension_not_connected" ||
        code === "daemon_unreachable" ||
        code === "unauthorized" ||
        code === "url_not_allowed");
}
async function cmdBridge(argv) {
    const sub = argv[0];
    if (!sub || sub === "-h" || sub === "--help") {
        process.stdout.write(SUB_HELP.bridge);
        return 0;
    }
    const rest = argv.slice(1);
    const { values } = parseArgs({
        args: rest,
        allowPositionals: false,
        options: {
            help: { type: "boolean", short: "h" },
            port: { type: "string" },
            rotate: { type: "boolean" },
            json: { type: "boolean" },
        },
    });
    if (values.help) {
        process.stdout.write(SUB_HELP.bridge);
        return 0;
    }
    const port = parseIntOpt(values.port, "port") ?? DEFAULT_BRIDGE_PORT;
    if (port < 1024 || port > 65535) {
        throw new RentError("invalid_args", `port must be between 1024 and 65535 (got ${port})`);
    }
    if (sub === "path") {
        const extDir = findExtensionDir();
        if (values.json)
            printJson({ ok: true, data: { extension_dir: extDir } });
        else
            console.log(extDir);
        return 0;
    }
    if (sub === "token") {
        const tok = values.rotate ? rotateBridgeToken() : ensureBridgeToken();
        if (values.json) {
            printJson({
                ok: true,
                data: { token: tok, rotated: Boolean(values.rotate), token_file: getTokenFilePath() },
            });
        }
        else {
            console.log(tok);
            if (values.rotate) {
                console.error("已轮换 Token。如桥接服务正在运行，请执行 cn-rent bridge stop && cn-rent bridge start，并在浏览器扩展弹窗粘贴新 Token。");
            }
        }
        return 0;
    }
    if (sub === "status") {
        const url = `http://127.0.0.1:${port}`;
        const st = await fetchDaemonStatus(url, 3000);
        if (values.json) {
            printJson({ ok: Boolean(st.running && st.extension_connected), data: { url, ...st } });
        }
        else {
            console.log(`Bridge (${url}): running=${Boolean(st.running)} ext_connected=${Boolean(st.extension_connected)} ` +
                `version=${st.version ?? "-"} ext=${st.extension_version ?? "-"}`);
            if (st.error)
                console.log(`说明: ${st.error}`);
        }
        return st.running ? 0 : 1;
    }
    if (sub === "stop") {
        const res = await stopBridgeDaemon(port);
        if (values.json)
            printJson({ ok: true, data: res });
        else
            console.log(res.stopped ? `已停止本地桥接服务（端口 ${port}）。` : `端口 ${port} 上没有运行中的 cn-rent-bridge。`);
        return 0;
    }
    if (sub === "start") {
        const cliScript = fileURLToPath(import.meta.url);
        const res = await startBridgeDaemon(cliScript, port);
        if (values.json) {
            printJson({
                ok: true,
                data: {
                    already_running: res.alreadyRunning,
                    url: res.url,
                    port: res.port,
                    pid: res.pid,
                    extension_connected: res.extensionConnected,
                    extension_dir: res.extensionDir,
                    token: res.token,
                    log_file: getLogFilePath(),
                },
            });
        }
        else {
            console.log(res.alreadyRunning
                ? `cn-rent 本地桥接已在运行: ${res.url} (ext_connected=${res.extensionConnected})`
                : `已启动 cn-rent 本地桥接: ${res.url} (pid=${res.pid ?? "-"})`);
            console.log(`扩展目录: ${res.extensionDir}`);
            console.log(`配对 Token: ${res.token}`);
            console.log("（请勿公开分享或提交该 Token，仅用于本机 127.0.0.1 配对。）");
            if (!res.extensionConnected) {
                console.log("\n首次配对 3 步:");
                console.log("  1. 在 Chrome / Edge 地址栏打开 chrome://extensions 并开启右上角「开发者模式」");
                console.log(`  2. 点击「加载已解压的扩展程序」，选择目录: ${res.extensionDir}`);
                console.log("  3. 点击浏览器工具栏里的 cn-rent Local Bridge 图标，粘贴上方 Token 点「保存并连接」");
            }
        }
        return 0;
    }
    if (sub === "serve") {
        const token = ensureBridgeToken();
        const version = getPackageVersion();
        const srv = new BridgeServer({
            port,
            token,
            version,
            onShutdownRequested: () => {
                removePidFile();
                process.exit(0);
            },
        });
        const boundPort = await srv.listen();
        writePidFile(boundPort, version);
        const shutdown = () => {
            void srv.close().finally(() => {
                removePidFile();
                process.exit(0);
            });
        };
        process.on("SIGINT", shutdown);
        process.on("SIGTERM", shutdown);
        console.log(`[cn-rent-bridge v${version}] listening on http://127.0.0.1:${boundPort}`);
        await new Promise(() => {
            // Keep running until SIGINT / SIGTERM / POST /shutdown.
        });
        return 0;
    }
    throw new RentError("invalid_args", `unknown bridge subcommand "${sub}"; expected start, stop, status, serve, token, or path`);
}
async function closeSessions(daemonUrl, sessions) {
    const closed = {};
    for (const sess of sessions) {
        const client = new WebBridgeClient(sess, daemonUrl, 10000);
        try {
            const res = await client.closeSession();
            closed[sess] = res.closed;
        }
        catch {
            closed[sess] = 0;
        }
    }
    return closed;
}
async function cmdInit(argv) {
    const { values } = parseArgs({
        args: argv,
        allowPositionals: false,
        options: {
            help: { type: "boolean", short: "h" },
            preset: { type: "string" },
            dir: { type: "string" },
            anchor: { type: "string" },
            area: { type: "string" },
            keywords: { type: "string" },
            districts: { type: "string" },
            "max-rent": { type: "string" },
            "max-total": { type: "string" },
            "whole-only": { type: "boolean" },
            "allow-share": { type: "boolean" },
            pet: { type: "boolean" },
            "pet-type": { type: "string" },
            "move-in": { type: "string" },
            "douban-group": { type: "string" },
            force: { type: "boolean" },
            yes: { type: "boolean", short: "y" },
            json: { type: "boolean" },
        },
    });
    if (values.help) {
        process.stdout.write(SUB_HELP.init);
        return 0;
    }
    const res = await runInit({
        preset: values.preset,
        dir: values.dir,
        anchor: values.anchor,
        area: values.area,
        keywords: values.keywords,
        districts: values.districts,
        maxRent: parseIntOpt(values["max-rent"], "max-rent"),
        maxTotal: parseIntOpt(values["max-total"], "max-total"),
        wholeOnly: values["whole-only"],
        allowShare: values["allow-share"],
        hasPet: values.pet ? true : undefined,
        petType: values["pet-type"],
        moveIn: values["move-in"],
        doubanGroup: values["douban-group"],
        force: values.force,
        yes: values.yes,
    });
    if (values.json) {
        printJson({
            ok: true,
            data: {
                preset: res.preset,
                workspace_dir: res.workspaceDir,
                config_path: res.configPath,
                checklist_path: res.checklistPath,
                douban_group_configured: Boolean(res.config.scan.douban_group),
            },
        });
    }
    else {
        console.log(`已初始化找房工作区 (${res.preset}): ${res.workspaceDir}`);
        console.log(`  - 配置文件: ${res.configPath}`);
        console.log(`  - 看房清单: ${res.checklistPath}`);
        if (!res.config.scan.douban_group) {
            console.log("  - 提示: 当前 preset 的 douban_group 为空，扫描时将自动跳过豆瓣小组；如需开启请在 config.json 中填入当地租房小组 ID。");
        }
        console.log("\n下一步:");
        console.log(`  1. cn-rent doctor --config "${res.configPath}"`);
        console.log(`  2. cn-rent scan --config "${res.configPath}"`);
    }
    return 0;
}
async function cmdDoctor(argv) {
    const { values } = parseArgs({
        args: argv,
        allowPositionals: false,
        options: {
            help: { type: "boolean", short: "h" },
            fast: { type: "boolean" },
            config: { type: "string" },
            "bridge-url": { type: "string" },
            "daemon-url": { type: "string" },
            json: { type: "boolean" },
        },
    });
    if (values.help) {
        process.stdout.write(SUB_HELP.doctor);
        return 0;
    }
    const nodeMajor = Number.parseInt(process.versions.node.split(".")[0] || "0", 10);
    const nodeOk = nodeMajor >= 20;
    const cfgPath = resolveConfigPath(values.config);
    const cfgExists = existsSync(cfgPath);
    let cfg = null;
    let cfgError = null;
    if (cfgExists) {
        try {
            cfg = loadConfig(cfgPath);
        }
        catch (err) {
            cfgError = err instanceof Error ? err.message : String(err);
        }
    }
    let extDir = null;
    try {
        extDir = findExtensionDir();
    }
    catch {
        extDir = null;
    }
    const hasToken = Boolean(readBridgeToken());
    const legacyDaemonUrlDetected = Boolean(cfg && isLegacyExternalBridgeUrl(cfg.scan.daemon_url));
    const bridgeUrl = pickBridgeUrl(values, cfg);
    const daemon = await fetchDaemonStatus(bridgeUrl, 4000);
    const daemonVer = String(daemon.version || "").replace(/^v/, "");
    const extVer = String(daemon.extension_version || "").replace(/^v/, "");
    const versionMatch = Boolean(daemonVer && extVer && daemonVer === extVer);
    const optionalClis = {
        "xiaohongshu-cli": resolveExecutable("xiaohongshu-cli"),
        "58-cli": resolveExecutable("58-cli"),
        "anjuke-cli": resolveExecutable("anjuke-cli"),
    };
    const nextSteps = [];
    if (legacyDaemonUrlDetected) {
        nextSteps.push(`检测到旧版 scan.daemon_url (${cfg?.scan.daemon_url})，已自动忽略并改用 ${bridgeUrl}（未向旧端口发送 Token）；建议在 config.json 中替换为 "bridge_url": "${DEFAULT_BRIDGE_URL}"。`);
    }
    if (!nodeOk) {
        nextSteps.push(`升级 Node.js 至 >= 20（当前 ${process.versions.node}）。`);
    }
    if (!daemon.running) {
        nextSteps.push("启动内置本地桥接服务: cn-rent bridge start（会生成配对 Token 并打印扩展目录）。");
    }
    if (!daemon.extension_connected) {
        nextSteps.push(`在 Chrome / Edge 打开 chrome://extensions，开启「开发者模式」加载已解压目录 ${extDir || "./extension"}，点扩展图标粘贴 Token（cn-rent bridge token）保存。`);
    }
    else if (daemonVer && extVer && !versionMatch) {
        nextSteps.push(`扩展版本不一致（bridge=${daemon.version}, extension=${daemon.extension_version}），请在 chrome://extensions 点一次刷新。`);
    }
    if (!cfgExists) {
        nextSteps.push("初始化找房工作区: cn-rent init --preset shanghai --dir ./rent-workspace");
    }
    else if (cfgError) {
        nextSteps.push(`修复配置文件 JSON 错误 (${cfgPath}): ${cfgError}`);
    }
    const ready = Boolean(nodeOk && hasToken && daemon.running && daemon.extension_connected && cfg !== null);
    const report = {
        ok: ready,
        node: { version: process.versions.node, ok: nodeOk },
        config: { path: cfgPath, exists: cfgExists, valid: cfg !== null, ...(cfgError ? { error: cfgError } : {}) },
        bridge: {
            url: bridgeUrl,
            name: daemon.bridge ?? null,
            token_configured: hasToken,
            extension_dir: extDir,
            running: Boolean(daemon.running),
            version: daemon.version ?? null,
            extension_connected: Boolean(daemon.extension_connected),
            extension_version: daemon.extension_version ?? null,
            extension_id: daemon.extension_id ?? null,
            version_match: versionMatch,
            ...(daemon.error ? { error: daemon.error } : {}),
        },
        builtin_platforms: ["ziroom", "wellcee", "douban"],
        optional_clis: Object.fromEntries(Object.entries(optionalClis).map(([k, v]) => [k, { installed: Boolean(v), path: v }])),
        next_steps: nextSteps,
    };
    if (values.json) {
        printJson(report);
    }
    else {
        console.log(`Node.js:    v${process.versions.node} [${nodeOk ? "OK" : "NEED >=20"}]`);
        console.log(`扩展目录:   ${extDir || "MISSING"} [${extDir ? "OK" : "MISSING"}]`);
        console.log(`配对 Token: ${hasToken ? "已生成" : "未生成（运行 cn-rent bridge start 自动创建）"}`);
        console.log(`配置文件:   ${cfgPath} [${cfg ? "OK" : cfgExists ? "INVALID" : "MISSING"}]`);
        console.log(`本地桥接:   ${bridgeUrl} running=${Boolean(daemon.running)} ext_connected=${Boolean(daemon.extension_connected)} ` +
            `bridge=${daemon.version ?? "-"} ext=${daemon.extension_version ?? "-"} match=${versionMatch}`);
        console.log("内置平台:   ziroom, wellcee, douban（仅授权此 3 个域名，无 debugger，零外连）");
        console.log("可选 CLI:");
        for (const [name, p] of Object.entries(optionalClis)) {
            console.log(`  - ${name.padEnd(16)} [${p ? "OK" : "OPTIONAL"}] ${p || "未安装（不影响自如/Wellcee/豆瓣）"}`);
        }
        if (nextSteps.length > 0) {
            console.log("\n建议按顺序处理:");
            nextSteps.forEach((step, idx) => console.log(`  ${idx + 1}. ${step}`));
        }
        else {
            console.log("\n全部就绪，可直接运行: cn-rent scan");
        }
    }
    return ready ? 0 : 1;
}
async function scanZiroomPlatform(cfg, daemonUrl, delayMs, fetchedAt) {
    const queries = cfg.scan.ziroom_queries || [];
    if (queries.length === 0) {
        return {
            items: [],
            log: { platform: "ziroom", status: "跳过(未配置查询)", queries: 0, raw_hits: 0, message: "ziroom_queries 为空" },
        };
    }
    const client = new WebBridgeClient(ZIROOM_SESSION, daemonUrl);
    const city = cfg.profile.city_code || "sh";
    const items = [];
    const errors = [];
    let gated = null;
    for (let i = 0; i < queries.length; i += 1) {
        if (i > 0)
            await sleep(delayMs);
        const q = queries[i];
        const qtag = `ziroom:${q.type || "all"}:${q.keyword}:${q.price || ""}`;
        try {
            const res = await searchZiroom(client, {
                city,
                type: q.type || "all",
                keyword: q.keyword,
                price: q.price,
                page: q.page ?? 1,
                limit: q.limit ?? 15,
            });
            for (const card of res.items) {
                items.push(normalizeZiroom(card, cfg, qtag, fetchedAt));
            }
        }
        catch (err) {
            const re = toRentError(err);
            if (isGatingCode(re.code)) {
                gated = `${re.code}: ${re.message}`;
                break;
            }
            errors.push(`${q.keyword}(${re.code})`);
        }
    }
    let status = "正常";
    let message = "价格为雪碧图，按服务端档位筛选";
    if (gated) {
        status = "需人工介入";
        message = gated;
    }
    else if (errors.length > 0 && items.length === 0) {
        status = "失败";
        message = errors.slice(0, 3).join("; ");
    }
    else if (errors.length > 0) {
        status = "部分成功";
        message = `少量查询跳过: ${errors.slice(0, 3).join(", ")}`;
    }
    return {
        items,
        log: { platform: "ziroom", status, queries: queries.length, raw_hits: items.length, message },
    };
}
async function scanWellceePlatform(cfg, daemonUrl, delayMs, fetchedAt) {
    const queries = cfg.scan.wellcee_queries || [];
    if (queries.length === 0) {
        return {
            items: [],
            log: { platform: "wellcee", status: "跳过(未配置查询)", queries: 0, raw_hits: 0, message: "wellcee_queries 为空" },
        };
    }
    const client = new WebBridgeClient(WELLCEE_SESSION, daemonUrl);
    const city = cfg.profile.city_slug || "shanghai";
    const items = [];
    const errors = [];
    let gated = null;
    for (let i = 0; i < queries.length; i += 1) {
        if (i > 0)
            await sleep(delayMs);
        const q = queries[i];
        const qType = q.type || "all";
        const maxPrice = q.max_price ?? cfg.budget.max_pure_rent_rmb + 300;
        const qtag = `wellcee:${q.district}:${qType}:${maxPrice}`;
        const forcedRt = qType === "whole" || qType === "share" ? qType : "";
        try {
            const res = await searchWellcee(client, {
                city,
                district: q.district,
                type: qType,
                keyword: q.keyword,
                minPrice: q.min_price,
                maxPrice,
                pages: q.pages ?? 2,
                limit: q.limit ?? 25,
            });
            for (const card of res.items) {
                items.push(normalizeWellcee(card, cfg, qtag, fetchedAt, forcedRt));
            }
        }
        catch (err) {
            const re = toRentError(err);
            if (isGatingCode(re.code)) {
                gated = `${re.code}: ${re.message}`;
                break;
            }
            errors.push(`${q.district}(${re.code})`);
        }
    }
    let status = "正常";
    let message = "全明文价格";
    if (gated) {
        status = "需人工介入";
        message = gated;
    }
    else if (errors.length > 0 && items.length === 0) {
        status = "失败";
        message = errors.slice(0, 3).join("; ");
    }
    else if (errors.length > 0) {
        status = "部分成功";
        message = `少量查询跳过: ${errors.slice(0, 3).join(", ")}`;
    }
    return {
        items,
        log: { platform: "wellcee", status, queries: queries.length, raw_hits: items.length, message },
    };
}
async function scanDoubanPlatform(cfg, daemonUrl, delayMs, fetchedAt) {
    const group = (cfg.scan.douban_group || "").trim();
    if (!group) {
        return {
            items: [],
            log: {
                platform: "douban",
                status: "跳过(未配小组ID)",
                queries: 0,
                raw_hits: 0,
                message: "请在 config.json 的 scan.douban_group 填入目标城市豆瓣租房小组 ID",
            },
        };
    }
    const keywords = cfg.scan.douban_keywords || [];
    if (keywords.length === 0) {
        return {
            items: [],
            log: { platform: "douban", status: "跳过(未配置关键词)", queries: 0, raw_hits: 0, message: "douban_keywords 为空" },
        };
    }
    const client = new WebBridgeClient(DOUBAN_SESSION, daemonUrl);
    const limit = cfg.scan.douban_limit ?? 15;
    const items = [];
    const errors = [];
    let gated = null;
    for (let i = 0; i < keywords.length; i += 1) {
        if (i > 0)
            await sleep(delayMs);
        const kw = keywords[i];
        try {
            const res = await searchDouban(client, { group, keyword: kw, sort: "time", limit });
            for (const topic of res.items) {
                items.push(normalizeDouban(topic, cfg, `douban:${kw}`, fetchedAt));
            }
        }
        catch (err) {
            const re = toRentError(err);
            if (isGatingCode(re.code)) {
                gated = `${re.code}: ${re.message}`;
                break;
            }
            errors.push(`${kw}(${re.code})`);
        }
    }
    let status = "正常";
    let message = `小组 ${group} 搜索完成；查看正文需浏览器登录`;
    if (gated) {
        status = "需人工介入";
        message = gated;
    }
    else if (errors.length > 0 && items.length === 0) {
        status = "失败";
        message = errors.slice(0, 3).join("; ");
    }
    else if (errors.length > 0) {
        status = "部分成功";
        message = `少量查询跳过: ${errors.slice(0, 3).join(", ")}`;
    }
    return {
        items,
        log: { platform: "douban", status, queries: keywords.length, raw_hits: items.length, message },
    };
}
async function scanExternalPlatform(platform, cfg, delayMs, fetchedAt) {
    const binName = `${platform}-cli`;
    const binPath = resolveExecutable(binName);
    if (!binPath) {
        return {
            items: [],
            log: {
                platform,
                status: "跳过(未安装可选CLI)",
                queries: 0,
                raw_hits: 0,
                message: `未检测到 ${binName}（可选安装见 references/setup-optional.md）`,
            },
        };
    }
    const city = cfg.profile.city_code || "sh";
    const keywords = platform === "58" ? (cfg.scan["58_keywords"] ?? []) : (cfg.scan.anjuke_keywords ?? []);
    if (keywords.length === 0) {
        return {
            items: [],
            log: { platform, status: "跳过(未配置关键词)", queries: 0, raw_hits: 0, message: `${platform}_keywords 为空` },
        };
    }
    const maxPrice = platform === "58"
        ? (cfg.scan["58_max_price"] ?? cfg.budget.max_pure_rent_rmb + 200)
        : (cfg.scan.anjuke_max_price ?? cfg.budget.max_pure_rent_rmb + 200);
    const cfgLimit = platform === "58" ? (cfg.scan["58_limit"] ?? 10) : (cfg.scan.anjuke_limit ?? 10);
    // Upstream 58-cli / anjuke-cli may not reliably filter --max-price server-side, so fetch larger batch and filter locally.
    const rawLimit = Math.max(50, cfgLimit * 5);
    const items = [];
    const errors = [];
    let rawTotal = 0;
    let gated = null;
    for (let i = 0; i < keywords.length; i += 1) {
        if (i > 0)
            await sleep(delayMs);
        const kw = keywords[i];
        const res = await runJsonCli(binPath, ["search", "--city", city, "--keyword", kw, "--max-price", String(maxPrice), "--limit", String(rawLimit)], 90000);
        if (res.ok && res.data) {
            const rawListings = Array.isArray(res.data.listings)
                ? res.data.listings
                : [];
            rawTotal += rawListings.length;
            for (const raw of rawListings) {
                const rec = normalizeExternal(platform, raw, cfg, `${platform}:${kw}`, fetchedAt);
                if (rec.price_rmb === null || rec.price_rmb <= maxPrice + 300) {
                    items.push(rec);
                }
            }
        }
        else {
            const code = res.error?.code || "unknown_error";
            const msg = res.error?.message || "";
            if (code.includes("captcha") || msg.includes("captcha") || msg.includes("page_not_loaded")) {
                gated = `疑似触发人机验证 (${code}: ${msg.trim()})，请在浏览器手动完成后重试`;
                break;
            }
            errors.push(`${kw}(${code})`);
        }
    }
    let status = "正常";
    let message = `原始抓回 ${rawTotal} 条，本地按 <= ${maxPrice + 300} 过滤后保留 ${items.length} 条`;
    if (gated) {
        status = "需过验证码";
        message = gated;
    }
    else if (errors.length > 0 && rawTotal === 0) {
        status = "失败";
        message = errors.slice(0, 3).join("; ");
    }
    return {
        items,
        log: { platform, status, queries: keywords.length, raw_hits: items.length, message },
    };
}
async function cmdScan(argv) {
    const { values } = parseArgs({
        args: argv,
        allowPositionals: false,
        options: {
            help: { type: "boolean", short: "h" },
            platforms: { type: "string", default: "auto" },
            "delay-ms": { type: "string" },
            out: { type: "string" },
            "dry-run": { type: "boolean" },
            "skip-close": { type: "boolean" },
            config: { type: "string" },
            "bridge-url": { type: "string" },
            "daemon-url": { type: "string" },
            json: { type: "boolean" },
        },
    });
    if (values.help) {
        process.stdout.write(SUB_HELP.scan);
        return 0;
    }
    const cfgPath = resolveConfigPath(values.config);
    const cfg = loadConfig(cfgPath);
    const daemonUrl = pickBridgeUrl(values, cfg);
    const delayMs = parseIntOpt(values["delay-ms"], "delay-ms") ?? cfg.scan.delay_ms ?? 2500;
    const excluded = new Set(cfg.scan.excluded_platforms || []);
    const requested = !values.platforms || values.platforms === "auto"
        ? cfg.scan.enabled_platforms.filter((p) => !excluded.has(p))
        : values.platforms
            .split(",")
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
    for (const p of requested) {
        if (!ALL_PLATFORMS.includes(p)) {
            throw new RentError("invalid_args", `unknown platform "${p}"; allowed: ${ALL_PLATFORMS.join(", ")}`);
        }
    }
    const needsBuiltinBridge = requested.some((p) => p === "ziroom" || p === "wellcee" || p === "douban");
    if (needsBuiltinBridge) {
        const daemon = await fetchDaemonStatus(daemonUrl, 4000);
        if (!daemon.running) {
            throw new RentError("daemon_unreachable", `cn-rent-bridge is not running at ${daemonUrl}; run "cn-rent bridge start" or check "cn-rent doctor"`);
        }
        if (!daemon.extension_connected) {
            throw new RentError("extension_not_connected", "cn-rent Local Bridge extension is not connected; open Chrome/Edge and pair the token from \"cn-rent bridge token\"");
        }
    }
    const fetchedAt = nowLocalIso();
    const incoming = [];
    const runLog = [];
    const touchedSessions = [];
    for (const plat of requested) {
        let result;
        if (plat === "ziroom") {
            touchedSessions.push(ZIROOM_SESSION);
            result = await scanZiroomPlatform(cfg, daemonUrl, delayMs, fetchedAt);
        }
        else if (plat === "wellcee") {
            touchedSessions.push(WELLCEE_SESSION);
            result = await scanWellceePlatform(cfg, daemonUrl, delayMs, fetchedAt);
        }
        else if (plat === "douban") {
            touchedSessions.push(DOUBAN_SESSION);
            result = await scanDoubanPlatform(cfg, daemonUrl, delayMs, fetchedAt);
        }
        else {
            result = await scanExternalPlatform(plat, cfg, delayMs, fetchedAt);
        }
        incoming.push(...result.items);
        runLog.push(result.log);
    }
    if (!values["skip-close"] && touchedSessions.length > 0) {
        await closeSessions(daemonUrl, touchedSessions);
    }
    const state = loadState(cfg.paths.state_file);
    const { merged, stats } = mergeRecords(state, incoming, cfg);
    state.listings = merged;
    state.last_scan_at = fetchedAt;
    state.last_run_platforms = runLog;
    let trackerFile = null;
    if (!values["dry-run"]) {
        saveState(cfg.paths.state_file, state);
        trackerFile = writeTracker(state, cfg, values.out ? resolve(values.out) : undefined);
    }
    const summary = {
        ok: true,
        scanned_at: fetchedAt,
        dry_run: Boolean(values["dry-run"]),
        platforms: runLog,
        incoming_total: incoming.length,
        merge_stats: stats,
        total_stored: Object.keys(merged).length,
        state_file: cfg.paths.state_file,
        tracker_file: trackerFile,
    };
    if (values.json) {
        printJson(summary);
    }
    else {
        const mode = values["dry-run"] ? "[dry-run] " : "";
        console.log(`${mode}扫描完成 (${fetchedAt}): 抓回 ${incoming.length} 条，新增 ${stats.added}，更新 ${stats.updated}，批内去重 ${stats.deduped_in_batch}，累计 ${summary.total_stored} 条。`);
        for (const entry of runLog) {
            const label = (PLATFORM_LABELS[entry.platform] || entry.platform).padEnd(8);
            console.log(`  - ${label} [${entry.status}] 命中=${entry.raw_hits} | ${entry.message}`);
        }
        if (trackerFile) {
            console.log(`已更新追踪表: ${trackerFile}`);
        }
    }
    return 0;
}
async function cmdSearch(argv) {
    const site = argv[0];
    if (!site || site === "-h" || site === "--help") {
        process.stdout.write(SUB_HELP.search);
        return 0;
    }
    const rest = argv.slice(1);
    if (site === "ziroom") {
        const { values } = parseArgs({
            args: rest,
            allowPositionals: false,
            options: {
                help: { type: "boolean", short: "h" },
                city: { type: "string", default: "sh" },
                type: { type: "string", default: "all" },
                keyword: { type: "string", default: "" },
                price: { type: "string" },
                page: { type: "string" },
                limit: { type: "string" },
                "bridge-url": { type: "string" },
                "daemon-url": { type: "string" },
                close: { type: "boolean" },
            },
        });
        if (values.help) {
            process.stdout.write(SUB_HELP.search);
            return 0;
        }
        const t = values.type;
        if (!["all", "whole", "share"].includes(t)) {
            throw new RentError("invalid_args", `invalid ziroom --type: ${values.type}`);
        }
        const client = new WebBridgeClient(ZIROOM_SESSION, pickBridgeUrl(values));
        try {
            const data = await searchZiroom(client, {
                city: values.city || "sh",
                type: t,
                keyword: values.keyword || "",
                price: values.price,
                page: parseIntOpt(values.page, "page"),
                limit: parseIntOpt(values.limit, "limit"),
            });
            printJson({ ok: true, data });
            return 0;
        }
        finally {
            if (values.close)
                await client.closeSession().catch(() => undefined);
        }
    }
    if (site === "wellcee") {
        const { values } = parseArgs({
            args: rest,
            allowPositionals: false,
            options: {
                help: { type: "boolean", short: "h" },
                city: { type: "string", default: "shanghai" },
                district: { type: "string" },
                type: { type: "string", default: "all" },
                keyword: { type: "string" },
                "min-price": { type: "string" },
                "max-price": { type: "string" },
                pages: { type: "string" },
                limit: { type: "string" },
                "bridge-url": { type: "string" },
                "daemon-url": { type: "string" },
                close: { type: "boolean" },
            },
        });
        if (values.help) {
            process.stdout.write(SUB_HELP.search);
            return 0;
        }
        const t = values.type;
        if (!["all", "whole", "share", "sublet"].includes(t)) {
            throw new RentError("invalid_args", `invalid wellcee --type: ${values.type}`);
        }
        const client = new WebBridgeClient(WELLCEE_SESSION, pickBridgeUrl(values));
        try {
            const data = await searchWellcee(client, {
                city: values.city || "shanghai",
                district: values.district,
                type: t,
                keyword: values.keyword,
                minPrice: parseIntOpt(values["min-price"], "min-price"),
                maxPrice: parseIntOpt(values["max-price"], "max-price"),
                pages: parseIntOpt(values.pages, "pages"),
                limit: parseIntOpt(values.limit, "limit"),
            });
            printJson({ ok: true, data });
            return 0;
        }
        finally {
            if (values.close)
                await client.closeSession().catch(() => undefined);
        }
    }
    if (site === "douban") {
        const { values } = parseArgs({
            args: rest,
            allowPositionals: false,
            options: {
                help: { type: "boolean", short: "h" },
                group: { type: "string" },
                keyword: { type: "string" },
                sort: { type: "string", default: "time" },
                limit: { type: "string" },
                "bridge-url": { type: "string" },
                "daemon-url": { type: "string" },
                close: { type: "boolean" },
            },
        });
        if (values.help) {
            process.stdout.write(SUB_HELP.search);
            return 0;
        }
        if (!values.group)
            throw new RentError("invalid_args", "douban search requires --group <id>");
        if (!values.keyword)
            throw new RentError("invalid_args", "douban search requires --keyword <kw>");
        const sort = values.sort === "relevance" ? "relevance" : "time";
        const client = new WebBridgeClient(DOUBAN_SESSION, pickBridgeUrl(values));
        try {
            const data = await searchDouban(client, {
                group: values.group,
                keyword: values.keyword,
                sort,
                limit: parseIntOpt(values.limit, "limit"),
            });
            printJson({ ok: true, data });
            return 0;
        }
        finally {
            if (values.close)
                await client.closeSession().catch(() => undefined);
        }
    }
    throw new RentError("invalid_args", `unsupported search site "${site}"; expected ziroom, wellcee, or douban`);
}
async function cmdList(argv) {
    const site = argv[0];
    if (!site || site === "-h" || site === "--help") {
        process.stdout.write(SUB_HELP.list);
        return 0;
    }
    if (site !== "douban") {
        throw new RentError("invalid_args", `unsupported list site "${site}"; expected douban`);
    }
    const { values } = parseArgs({
        args: argv.slice(1),
        allowPositionals: false,
        options: {
            help: { type: "boolean", short: "h" },
            group: { type: "string" },
            sort: { type: "string", default: "new" },
            page: { type: "string" },
            keyword: { type: "string" },
            limit: { type: "string" },
            "bridge-url": { type: "string" },
            "daemon-url": { type: "string" },
            close: { type: "boolean" },
        },
    });
    if (values.help) {
        process.stdout.write(SUB_HELP.list);
        return 0;
    }
    if (!values.group)
        throw new RentError("invalid_args", "douban list requires --group <id>");
    const sort = values.sort === "default" ? "default" : "new";
    const client = new WebBridgeClient(DOUBAN_SESSION, pickBridgeUrl(values));
    try {
        const data = await listDouban(client, {
            group: values.group,
            sort,
            page: parseIntOpt(values.page, "page"),
            keyword: values.keyword,
            limit: parseIntOpt(values.limit, "limit"),
        });
        printJson({ ok: true, data });
        return 0;
    }
    finally {
        if (values.close)
            await client.closeSession().catch(() => undefined);
    }
}
async function cmdDetail(argv) {
    const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
            help: { type: "boolean", short: "h" },
            "bridge-url": { type: "string" },
            "daemon-url": { type: "string" },
            close: { type: "boolean" },
        },
    });
    if (values.help || positionals.length === 0) {
        process.stdout.write(SUB_HELP.detail);
        return positionals.length === 0 && !values.help ? 1 : 0;
    }
    const url = positionals[0].trim();
    const dUrl = pickBridgeUrl(values);
    if (/ziroom\.com\/x\/\d+\.html/i.test(url)) {
        const client = new WebBridgeClient(ZIROOM_SESSION, dUrl);
        try {
            const data = await detailZiroom(client, url);
            printJson({ ok: true, data });
            return 0;
        }
        finally {
            if (values.close)
                await client.closeSession().catch(() => undefined);
        }
    }
    if (/wellcee\.com\/rent-apartment\/\d+/i.test(url)) {
        const client = new WebBridgeClient(WELLCEE_SESSION, dUrl);
        try {
            const data = await detailWellcee(client, url);
            printJson({ ok: true, data });
            return 0;
        }
        finally {
            if (values.close)
                await client.closeSession().catch(() => undefined);
        }
    }
    if (/douban\.com\/group\/topic\/\d+/i.test(url)) {
        const client = new WebBridgeClient(DOUBAN_SESSION, dUrl);
        try {
            const data = await detailDouban(client, url);
            printJson({ ok: true, data });
            return 0;
        }
        finally {
            if (values.close)
                await client.closeSession().catch(() => undefined);
        }
    }
    throw new RentError("invalid_args", `unrecognized detail URL: ${url} (expected Ziroom, Wellcee, or Douban topic URL)`);
}
async function cmdRisk(argv) {
    const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
            help: { type: "boolean", short: "h" },
            "raw-query": { type: "boolean" },
            limit: { type: "string", default: "8" },
            save: { type: "boolean" },
            "skip-close": { type: "boolean" },
            config: { type: "string" },
            "daemon-url": { type: "string" },
            json: { type: "boolean" },
        },
    });
    if (values.help || positionals.length === 0) {
        process.stdout.write(SUB_HELP.risk);
        return positionals.length === 0 && !values.help ? 1 : 0;
    }
    const binPath = resolveExecutable("xiaohongshu-cli");
    if (!binPath) {
        throw new RentError("binary_missing", "xiaohongshu-cli not found; install via Homebrew (brew install xpzouying/agent-cli/xiaohongshu-cli), see references/setup-optional.md");
    }
    const cfgPath = resolveConfigPath(values.config);
    const cfg = values.save || existsSync(cfgPath) ? loadConfig(cfgPath) : null;
    const rawInput = positionals.join(" ").trim();
    const cityPrefix = cfg?.profile.city_name ? `${cfg.profile.city_name} ` : "";
    const query = values["raw-query"] ? rawInput : `${cityPrefix}${rawInput} 租房 避坑`;
    const limit = parseIntOpt(values.limit, "limit") ?? 8;
    const res = await runJsonCli(binPath, ["search", query, "--limit", String(limit)], 90000);
    if (!res.ok) {
        const code = res.error?.code || "unknown_error";
        const msg = res.error?.message || "xiaohongshu search failed";
        const hint = msg.includes("not found") || code.includes("login")
            ? "请确认已在浏览器登录 https://www.xiaohongshu.com 后重试"
            : msg;
        if (values.json) {
            printJson({ ok: false, query, error: { code, message: msg, hint } });
        }
        else {
            console.error(`小红书检索失败 [${code}]: ${hint}`);
        }
        return 1;
    }
    const data = res.data || {};
    const notes = (Array.isArray(data.notes)
        ? data.notes
        : Array.isArray(data.items)
            ? data.items
            : Array.isArray(data)
                ? data
                : []);
    const fetchedAt = nowLocalIso();
    let savedFile = null;
    if (values.save && cfg) {
        mkdirSync(cfg.paths.risk_dir, { recursive: true });
        const slug = slugify(rawInput);
        const outFile = join(cfg.paths.risk_dir, `${slug}.md`);
        writeFileSync(outFile, renderRiskMd(query, notes, fetchedAt, cfg.profile.city_slug), "utf-8");
        savedFile = outFile;
        const state = loadState(cfg.paths.state_file);
        state.risk_reports = [
            { slug, query, count: notes.length, updated_at: fetchedAt },
            ...state.risk_reports.filter((r) => r.slug !== slug),
        ];
        saveState(cfg.paths.state_file, state);
        writeTracker(state, cfg);
    }
    if (values.json) {
        printJson({ ok: true, query, count: notes.length, saved_file: savedFile, notes });
    }
    else {
        console.log(`小红书避坑检索「${query}」命中 ${notes.length} 条:`);
        for (const n of notes.slice(0, limit)) {
            const title = String(n.title ?? n.display_title ?? "(无标题)");
            const likes = String(n.likes ?? n.liked_count ?? "-");
            console.log(`  - [${likes}赞] ${title}`);
        }
        if (savedFile) {
            console.log(`已保存报告并更新 tracker.md: ${savedFile}`);
        }
    }
    return 0;
}
async function cmdStatus(argv) {
    const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
            help: { type: "boolean", short: "h" },
            price: { type: "string" },
            "rent-type": { type: "string" },
            note: { type: "string" },
            config: { type: "string" },
            json: { type: "boolean" },
        },
    });
    if (values.help || positionals.length < 2) {
        process.stdout.write(SUB_HELP.status);
        return positionals.length < 2 && !values.help ? 1 : 0;
    }
    const target = positionals[0].trim();
    const status = positionals[1].trim();
    const cfg = loadConfig(resolveConfigPath(values.config));
    const state = loadState(cfg.paths.state_file);
    let matchedKey = null;
    if (target in state.listings) {
        matchedKey = target;
    }
    else {
        const trimmed = target.replace(/\/+$/, "");
        for (const [k, v] of Object.entries(state.listings)) {
            if (v.id === target || v.url === target || v.canonical_url === trimmed) {
                matchedKey = k;
                break;
            }
        }
    }
    if (!matchedKey) {
        throw new RentError("invalid_args", `listing not found: ${target}`);
    }
    const updated = updateManualFields(state.listings[matchedKey], cfg, {
        status,
        verifiedPriceRmb: parseIntOpt(values.price, "price"),
        rentType: values["rent-type"],
        note: values.note,
    });
    state.listings[matchedKey] = updated;
    saveState(cfg.paths.state_file, state);
    const trackerFile = writeTracker(state, cfg);
    if (values.json) {
        printJson({ ok: true, data: updated, tracker_file: trackerFile });
    }
    else {
        console.log(`已更新 ${updated.key}: 状态=${updated.status} 标价=${formatPriceCell(updated)} ` +
            `预估全包=${formatTotalCell(updated)} 分数=${updated.score}`);
        console.log(`已刷新追踪表: ${trackerFile}`);
    }
    return 0;
}
async function cmdReport(argv) {
    const { values } = parseArgs({
        args: argv,
        allowPositionals: false,
        options: {
            help: { type: "boolean", short: "h" },
            recompute: { type: "boolean" },
            top: { type: "string", default: "12" },
            out: { type: "string" },
            config: { type: "string" },
            json: { type: "boolean" },
        },
    });
    if (values.help) {
        process.stdout.write(SUB_HELP.report);
        return 0;
    }
    const cfg = loadConfig(resolveConfigPath(values.config));
    const state = loadState(cfg.paths.state_file);
    if (values.recompute) {
        recomputeAll(state, cfg);
        saveState(cfg.paths.state_file, state);
    }
    const trackerFile = writeTracker(state, cfg, values.out ? resolve(values.out) : undefined);
    const topN = parseIntOpt(values.top, "top") ?? 12;
    const active = sortListings(Object.values(state.listings).filter((r) => {
        if (r.status === "淘汰")
            return false;
        if (cfg.preferences.whole_only && r.rent_type === "share")
            return false;
        return true;
    }));
    const top = active.slice(0, topN);
    if (values.json) {
        printJson({
            ok: true,
            recomputed: Boolean(values.recompute),
            total_active: active.length,
            tracker_file: trackerFile,
            top,
        });
    }
    else {
        console.log(`已渲染追踪表: ${trackerFile} (有效候选 ${active.length} 条)`);
        top.forEach((r, idx) => {
            console.log(`  ${String(idx + 1).padStart(2)}. [${r.status}/${r.score}] ${r.commute_tier} ${r.platform} ` +
                `${formatPriceCell(r)} -> ${formatTotalCell(r)} | ${r.title.slice(0, 32)}`);
        });
    }
    return 0;
}
async function cmdClose(argv) {
    const { values } = parseArgs({
        args: argv,
        allowPositionals: false,
        options: {
            help: { type: "boolean", short: "h" },
            session: { type: "string", default: "all" },
            "bridge-url": { type: "string" },
            "daemon-url": { type: "string" },
            json: { type: "boolean" },
        },
    });
    if (values.help) {
        process.stdout.write(SUB_HELP.close);
        return 0;
    }
    const dUrl = pickBridgeUrl(values);
    const target = (values.session || "all").trim();
    const list = target === "all" ? [...BUILTIN_SESSIONS] : [target];
    const closed = await closeSessions(dUrl, list);
    if (values.json) {
        printJson({ ok: true, data: { closed } });
    }
    else {
        const total = Object.values(closed).reduce((a, b) => a + b, 0);
        console.log(`已关闭 ${total} 个受管浏览器标签页 (${list.join(", ")})。`);
    }
    return 0;
}
async function main() {
    const argv = process.argv.slice(2);
    const cmd = argv[0];
    if (!cmd || cmd === "-h" || cmd === "--help") {
        process.stdout.write(ROOT_HELP);
        process.exit(0);
    }
    if (cmd === "-v" || cmd === "--version") {
        process.stdout.write(`${getPackageVersion()}\n`);
        process.exit(0);
    }
    const rest = argv.slice(1);
    const jsonEnvelopeMode = cmd === "search" || cmd === "list" || cmd === "detail" || rest.includes("--json");
    try {
        let code = 0;
        switch (cmd) {
            case "bridge":
                code = await cmdBridge(rest);
                break;
            case "init":
                code = await cmdInit(rest);
                break;
            case "doctor":
                code = await cmdDoctor(rest);
                break;
            case "scan":
                code = await cmdScan(rest);
                break;
            case "search":
                code = await cmdSearch(rest);
                break;
            case "list":
                code = await cmdList(rest);
                break;
            case "detail":
                code = await cmdDetail(rest);
                break;
            case "risk":
                code = await cmdRisk(rest);
                break;
            case "status":
                code = await cmdStatus(rest);
                break;
            case "report":
                code = await cmdReport(rest);
                break;
            case "close":
                code = await cmdClose(rest);
                break;
            default:
                throw new RentError("invalid_args", `unknown command "${cmd}"; run "cn-rent --help"`);
        }
        process.exit(code);
    }
    catch (err) {
        const re = toRentError(err);
        if (jsonEnvelopeMode) {
            printJson({ ok: false, error: { code: re.code, message: re.message } });
        }
        else {
            console.error(`错误 [${re.code}]: ${re.message}`);
        }
        process.exit(1);
    }
}
void main();
