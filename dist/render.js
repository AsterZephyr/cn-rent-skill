import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, extname } from "node:path";
import { collapseReposts, formatPriceCell, formatTotalCell, nowLocalIso, sortListings, } from "./core.js";
export const PLATFORM_LABELS = {
    ziroom: "自如",
    wellcee: "Wellcee",
    douban: "豆瓣小组",
    anjuke: "安居客",
    "58": "58同城",
};
export const TYPE_LABELS = {
    whole: "整租",
    share: "合租",
    unknown: "待确认",
};
function esc(val) {
    return String(val ?? "")
        .replace(/\|/g, "/")
        .replace(/\r?\n/g, " ")
        .trim();
}
function shortLink(title, url, maxLen = 34) {
    let t = esc(title);
    if (t.length > maxLen) {
        t = `${t.slice(0, maxLen - 1)}...`;
    }
    return url ? `[${t}](${url})` : t;
}
function formatArea(area) {
    return Number.isInteger(area) ? `${area}㎡` : `${Number(area.toFixed(1))}㎡`;
}
function specCell(rec) {
    const parts = [];
    if (typeof rec.area_sqm === "number" && rec.area_sqm > 0) {
        parts.push(formatArea(rec.area_sqm));
    }
    if (rec.layout)
        parts.push(rec.layout);
    if (rec.floor)
        parts.push(rec.floor.includes("/") ? `${rec.floor}层` : rec.floor);
    if (rec.orientation)
        parts.push(rec.orientation);
    return esc(parts.join(" / ")) || "-";
}
function renderTable(rows, includePlatform = true, limit) {
    if (rows.length === 0) {
        return ["_暂无符合条件的记录。_", ""];
    }
    const subset = limit ? rows.slice(0, limit) : rows;
    const lines = [];
    if (includePlatform) {
        lines.push("| 状态 | 分数 | 平台 | 类型 | 房源（原链接） | 规格 | 通勤/地铁 | 标价(元) | 预估全包(元) | 优惠/亮点 | 风险提示 | 备注 |");
        lines.push("| :--- | :---: | :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |");
    }
    else {
        lines.push("| 状态 | 分数 | 类型 | 房源（原链接） | 规格 | 通勤/地铁 | 标价(元) | 预估全包(元) | 优惠/亮点 | 风险提示 | 备注 |");
        lines.push("| :--- | :---: | :---: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |");
    }
    for (const r of subset) {
        let metro = (r.metro_info || r.district || "-").replace(/步行约/g, "约");
        if (metro.length > 22)
            metro = `${metro.slice(0, 21)}...`;
        const commute = `**${r.commute_tier}** ${metro}`;
        const goodParts = [];
        if (r.promo_text) {
            goodParts.push(r.promo_text.replace("3日签约限时立减｜", "立减"));
        }
        goodParts.push(...r.highlights.filter((g) => g !== "有限时优惠").slice(0, 3));
        const goodStr = esc(goodParts.join("、")) || "-";
        const riskStr = esc(r.risk_flags.join("、")) || "-";
        const noteParts = [];
        if (r.note)
            noteParts.push(r.note);
        else if (r.posted_at)
            noteParts.push(r.posted_at);
        if ((r.repost_count ?? 1) > 1) {
            if (r.cross_platform && r.cross_platform.length > 0) {
                noteParts.push(`跨平台同源(${r.cross_platform.join("/")})`);
            }
            else {
                noteParts.push(`重复发帖x${r.repost_count}`);
            }
        }
        const noteStr = esc(noteParts.join("；")) || "-";
        const cols = [esc(r.status || "新发现"), String(r.score ?? 0)];
        if (includePlatform) {
            cols.push(PLATFORM_LABELS[r.platform] || r.platform);
        }
        cols.push(TYPE_LABELS[r.rent_type] || "待确认", shortLink(r.title || r.key, r.url), specCell(r), esc(commute), esc(formatPriceCell(r)), esc(formatTotalCell(r)), goodStr, riskStr, noteStr);
        lines.push(`| ${cols.join(" | ")} |`);
    }
    if (limit && rows.length > limit) {
        lines.push(`\n_（本表展示前 ${limit} 条，共 ${rows.length} 条，完整明细见下方分平台表或 \`state.json\`。）_`);
    }
    lines.push("");
    return lines;
}
function summarizeTierStations(config, key) {
    const def = config.commute_tiers?.[key];
    if (!def)
        return key;
    const top = (def.stations || []).slice(0, 5).join("/");
    return top ? `${key}：${top}` : def.label || key;
}
export function renderTrackerMd(state, config) {
    const updatedAt = state.last_scan_at || nowLocalIso();
    const dateOnly = updatedAt.slice(0, 10);
    const profile = config.profile;
    const prefs = config.preferences;
    const budget = config.budget;
    const wholeOnly = Boolean(prefs.whole_only);
    const hasPet = Boolean(prefs.has_pet);
    const petDesc = prefs.pet_type
        ? `${prefs.pet_count && prefs.pet_count > 0 ? `${prefs.pet_count} 只` : ""}${prefs.pet_type}`
        : "宠物";
    const targetMoveIn = prefs.target_move_in || "";
    const allRecs = sortListings(Object.values(state.listings || {}));
    const activeAll = allRecs.filter((r) => r.status !== "淘汰");
    let hiddenShareCnt = 0;
    const activeRaw = wholeOnly
        ? activeAll.filter((r) => {
            if (r.rent_type === "share") {
                hiddenShareCnt += 1;
                return false;
            }
            return true;
        })
        : activeAll;
    const active = sortListings(collapseReposts(activeRaw));
    const eliminated = allRecs.filter((r) => r.status === "淘汰");
    const collapsedCnt = activeRaw.length - active.length;
    const byPlat = new Map();
    const byTier = new Map();
    let petOkCnt = 0;
    for (const r of active) {
        byPlat.set(r.platform, (byPlat.get(r.platform) ?? 0) + 1);
        byTier.set(r.commute_tier, (byTier.get(r.commute_tier) ?? 0) + 1);
        if (r.pet_policy === "allowed")
            petOkCnt += 1;
    }
    const prefParts = [];
    if (wholeOnly)
        prefParts.push("**仅看整租（已隐藏合租）**");
    if (prefs.prefer_one_bedroom)
        prefParts.push("首选 **一室**");
    if (hasPet) {
        prefParts.push(`**携带${petDesc}（已标明宠物友好 ${petOkCnt} 套，其余需确认合同可养宠）**`);
    }
    if (targetMoveIn)
        prefParts.push(`目标入住：**${targetMoveIn}**`);
    const shareSuffix = hiddenShareCnt > 0 ? `，已过滤合租 ${hiddenShareCnt} 条` : "";
    const headingTitle = profile.name || `${profile.city_name}${profile.target_area}候选房源追踪表`;
    const cityTag = (profile.city_slug || "china").toLowerCase().replace(/[^a-z0-9_-]/g, "");
    const platDist = [...byPlat.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([p, c]) => `${PLATFORM_LABELS[p] || p} ${c}`)
        .join(" / ");
    const wholeFeePct = Math.round((budget.ziroom_whole_service_fee_rate || 0.08) * 100);
    const shareFeePct = Math.round((budget.ziroom_share_service_fee_rate || 0.1) * 100);
    const feeNote = wholeOnly
        ? `自如整租常规服务费 ${wholeFeePct}%`
        : `自如常规服务费整租 ${wholeFeePct}% / 合租 ${shareFeePct}%`;
    const lines = [
        "---",
        `title: ${headingTitle}`,
        "tags:",
        "  - life/rent",
        `  - city/${cityTag}`,
        "  - tracker",
        `date: ${dateOnly}`,
        `updated: "${updatedAt}"`,
        "status: active",
        "---",
        "",
        `# ${headingTitle}`,
        "",
        "关联文档：[[checklist|看房与签约核查清单]]",
        "",
        "> [!INFO] 最近扫描概况",
        `> - 更新时间：\`${updatedAt}\` | 通勤锚点：**${profile.commute_anchor}** | 目标片区：**${profile.target_area}**`,
        `> - 预算口径：纯房租 <= **${budget.max_pure_rent_rmb}** 元/月，全包 <= **${budget.target_total_low_rmb}~${budget.max_total_monthly_rmb}** 元/月（${feeNote}）`,
    ];
    if (prefParts.length > 0) {
        lines.push(`> - 居住约束：${prefParts.join(" | ")}`);
    }
    if (platDist) {
        lines.push(`> - 有效候选：**${active.length}** 套（原始 ${activeRaw.length} 条，已折叠重复/跨平台同源 ${collapsedCnt} 条${shareSuffix}，已淘汰 ${eliminated.length} 套） | 分布：${platDist}`);
    }
    else {
        lines.push(`> - 有效候选：**0** 套${shareSuffix}`);
    }
    lines.push(`> - 通勤分级：T1 **${byTier.get("T1") ?? 0}** | T2 **${byTier.get("T2") ?? 0}** | T3 **${byTier.get("T3") ?? 0}** | T4 待核实 **${byTier.get("T4") ?? 0}**`, "");
    let secIdx = 1;
    const runLog = state.last_run_platforms || [];
    if (runLog.length > 0) {
        lines.push(`## ${secIdx}. 最近一次扫描平台状态`, "");
        lines.push("| 平台 | 状态 | 查询数 | 原始命中 | 说明 |");
        lines.push("| :--- | :---: | :---: | :---: | :--- |");
        for (const entry of runLog) {
            const pname = PLATFORM_LABELS[entry.platform] || entry.platform;
            lines.push(`| ${pname} | ${esc(entry.status)} | ${entry.queries ?? 0} | ${entry.raw_hits ?? 0} | ${esc(entry.message || "-")} |`);
        }
        lines.push("");
        secIdx += 1;
    }
    if (hasPet) {
        const petPicks = active.filter((r) => r.pet_policy === "allowed" &&
            r.budget_fit !== "超预算" &&
            (r.commute_tier === "T1" || r.commute_tier === "T2" || r.commute_tier === "T3"));
        lines.push(`## ${secIdx}. 明确标明可养宠 / 宠物友好精选（${petPicks.length} 套）`, "");
        lines.push(`以下房源在平台标签、标题或备注中**明确写有可养宠 / 宠物友好**。签约前仍须写入合同补充协议（注明饲养${petDesc}及退租清洁费上限）。`, "");
        lines.push(...renderTable(petPicks, true, 25));
        secIdx += 1;
    }
    const topWhole = active.filter((r) => (r.commute_tier === "T1" || r.commute_tier === "T2") &&
        r.rent_type === "whole" &&
        r.budget_fit !== "超预算" &&
        r.pet_policy !== "forbidden");
    const wholeTitle = prefs.prefer_one_bedroom
        ? "优先看房：T1/T2 整租一室精选"
        : "优先看房：T1/T2 整租精选";
    lines.push(`## ${secIdx}. ${wholeTitle}（${topWhole.length} 套）`, "");
    const petReminder = hasPet
        ? `未标明可养宠的房源默认需先向房东或管家确认可养${petDesc}。`
        : "";
    lines.push(`按通勤锚点 **${profile.commute_anchor}**（${summarizeTierStations(config, "T1")}；${summarizeTierStations(config, "T2")}）综合打分排序。${petReminder}点原链接核对精确标价后，用 \`cn-rent status <key或id> 待看 --price <标价>\` 回填。`, "");
    lines.push(...renderTable(topWhole, true, 30));
    secIdx += 1;
    const topOther = active.filter((r) => (r.commute_tier === "T1" || r.commute_tier === "T2") &&
        r.rent_type !== "whole" &&
        r.budget_fit !== "超预算" &&
        r.pet_policy !== "forbidden");
    const otherHeading = wholeOnly
        ? "T1/T2 户型待确认（疑似整租/个人转租，不含合租）"
        : "T1/T2 合租与直租/转租";
    lines.push(`## ${secIdx}. 备选核查：${otherHeading}（${topOther.length} 套）`, "");
    lines.push(...renderTable(topOther, true, 25));
    secIdx += 1;
    for (const plat of ["ziroom", "wellcee", "anjuke", "58", "douban"]) {
        const recs = active.filter((r) => r.platform === plat && r.budget_fit !== "超预算");
        if (recs.length === 0)
            continue;
        const label = PLATFORM_LABELS[plat] || plat;
        lines.push(`## ${secIdx}. 分平台明细：${label}（${recs.length} 条）`, "");
        if (plat === "ziroom") {
            lines.push("_说明：自如列表页价格以 CSS 雪碧图渲染，本工具不破解、不做 OCR；`price_band` 为自如服务端筛选档位，点原链接即可核实精确月租与当前优惠。_", "");
        }
        else if (plat === "douban") {
            lines.push("_说明：豆瓣小组搜索页通常免登录可读；帖子正文如未登录会提示无访问权限，可在浏览器手动登录后点击原链接查看。_", "");
        }
        lines.push(...renderTable(recs, false));
        secIdx += 1;
    }
    const riskFiles = [...(state.risk_reports || [])];
    const seenSlugs = new Set(riskFiles.map((rf) => rf.slug));
    const riskDir = config.paths?.risk_dir;
    if (riskDir && existsSync(riskDir)) {
        try {
            const files = readdirSync(riskDir)
                .filter((f) => f.endsWith(".md"))
                .sort();
            for (const f of files) {
                const stem = basename(f, extname(f));
                if (!seenSlugs.has(stem)) {
                    riskFiles.push({
                        slug: stem,
                        query: stem,
                        count: null,
                        updated_at: dateOnly,
                    });
                }
            }
        }
        catch {
            // ignore unreadable risk directory
        }
    }
    if (riskFiles.length > 0) {
        lines.push(`## ${secIdx}. 避坑尽调报告`, "");
        for (const rf of riskFiles) {
            const extra = rf.count !== null && rf.count !== undefined ? `，${rf.count} 条笔记` : "，公开信息汇总";
            lines.push(`- [[risk-reports/${rf.slug}|${rf.query}]]（\`${rf.updated_at}\`${extra}）`);
        }
        lines.push("");
        secIdx += 1;
    }
    if (eliminated.length > 0) {
        lines.push(`## ${secIdx}. 已淘汰房源（${eliminated.length} 条）`, "");
        lines.push(...renderTable(eliminated, true, 30));
    }
    lines.push("---", "", "### 常用更新命令", "", "```bash", "cn-rent doctor                                            # 检查 Node / WebBridge / 扩展 / 可选 CLI", "cn-rent scan                                              # 扫描已启用平台并刷新本表", "cn-rent status ziroom:123456789 重点 --price 4800 --note \"朝南有阳台，待约看\"", "cn-rent risk 目标小区名 --save                             # 小红书查小区避坑并生成报告（可选）", "cn-rent report --recompute                                # 改完 config.json 后重算分数并重渲染", "```", "");
    return lines.join("\n");
}
export function writeTracker(state, config, outPath) {
    const target = outPath || config.paths.tracker_file;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, renderTrackerMd(state, config), "utf-8");
    return target;
}
export function renderRiskMd(query, notes, fetchedAt, citySlug = "china") {
    const dateOnly = fetchedAt.slice(0, 10);
    const tagSlug = citySlug.toLowerCase().replace(/[^a-z0-9_-]/g, "") || "china";
    const lines = [
        "---",
        `title: 小红书避坑检索：${query}`,
        "tags:",
        "  - life/rent",
        `  - city/${tagSlug}`,
        "  - risk-report",
        `date: ${dateOnly}`,
        `updated: "${fetchedAt}"`,
        "---",
        "",
        `# 小红书避坑检索：${query}`,
        "",
        `返回 **[[../tracker|候选房源追踪表]]** | 检索时间：\`${fetchedAt}\` | 命中：${notes.length} 条`,
        "",
    ];
    if (notes.length === 0) {
        lines.push("_未命中相关笔记。_", "");
        return lines.join("\n");
    }
    lines.push("| 标题 | 作者 | 点赞 | 链接 / Note ID |");
    lines.push("| :--- | :--- | :---: | :--- |");
    for (const n of notes) {
        let title = esc(n.title ?? n.display_title ?? n.desc ?? "(无标题)");
        if (title.length > 50)
            title = `${title.slice(0, 49)}...`;
        const userObj = (n.user && typeof n.user === "object" ? n.user : {});
        const interact = (n.interact_info && typeof n.interact_info === "object" ? n.interact_info : {});
        const author = esc(n.author ?? userObj.nickname ?? "-");
        const likes = esc(n.likes ?? n.liked_count ?? interact.liked_count ?? "-");
        const nid = String(n.id ?? n.note_id ?? "");
        const rawUrl = String(n.url ?? "");
        const url = rawUrl || (nid ? `https://www.xiaohongshu.com/explore/${nid}` : "");
        const link = url ? `[查看](${url})` : nid ? `\`${nid}\`` : "-";
        lines.push(`| ${title} | ${author} | ${likes} | ${link} |`);
    }
    lines.push("");
    return lines.join("\n");
}
