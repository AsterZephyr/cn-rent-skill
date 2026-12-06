import { RentError } from "../types.js";
export const DOUBAN_SESSION = "doubanrent";
const GROUP_TITLE = "cn-rent:douban";
function validateGroup(group) {
    const g = group.trim();
    if (!/^[a-zA-Z0-9_-]{2,40}$/.test(g)) {
        throw new RentError("invalid_args", `invalid douban group id: ${group}`);
    }
    return g;
}
function cleanTopicUrl(href) {
    const m = href.match(/\/group\/topic\/(\d+)/);
    if (m)
        return { id: m[1], url: `https://www.douban.com/group/topic/${m[1]}/` };
    return { id: "", url: href.split("?")[0] || href };
}
function parseIntLoose(raw) {
    const m = String(raw || "").match(/(\d+)/);
    return m ? Number.parseInt(m[1], 10) : 0;
}
export async function listDouban(client, opts) {
    const group = validateGroup(opts.group);
    const sort = opts.sort || "new";
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(100, Math.max(1, opts.limit ?? 25));
    const start = (page - 1) * 25;
    const sortParam = sort === "new" ? "&type=new" : "";
    const url = `https://www.douban.com/group/${group}/discussion?start=${start}${sortParam}`;
    const tab = await client.open(url, GROUP_TITLE);
    await tab.wait({ selector: "table.olt", timeoutMs: 15000 });
    const state = await tab.checkGate(100);
    const raw = await tab.extract("douban_list");
    const kw = (opts.keyword || "").trim().toLowerCase();
    const items = [];
    const rows = raw?.rows || [];
    for (const r of rows) {
        const title = r.title.replace(/\s+/g, " ").trim();
        if (kw && !title.toLowerCase().includes(kw))
            continue;
        const { id, url: tUrl } = cleanTopicUrl(r.href);
        items.push({
            id,
            title,
            url: tUrl,
            ...(r.author ? { author: r.author } : {}),
            replies: parseIntLoose(r.replies),
            time: r.time.trim(),
        });
        if (items.length >= limit)
            break;
    }
    return {
        query: { group, sort, page, keyword: opts.keyword || "", limit },
        source_url: state.url,
        scanned: rows.length,
        count: items.length,
        items,
    };
}
export async function searchDouban(client, opts) {
    const group = validateGroup(opts.group);
    const kw = (opts.keyword || "").trim();
    if (!kw) {
        throw new RentError("invalid_args", "douban search requires --keyword");
    }
    const sort = opts.sort || "time";
    const limit = Math.min(100, Math.max(1, opts.limit ?? 20));
    const url = `https://www.douban.com/group/search?cat=1013&group=${encodeURIComponent(group)}&q=${encodeURIComponent(kw)}&sort=${sort}`;
    const tab = await client.open(url, GROUP_TITLE);
    await tab.wait({ selector: "table.olt", timeoutMs: 15000 });
    const state = await tab.checkGate(100);
    const raw = await tab.extract("douban_search");
    const rows = raw?.rows || [];
    const items = rows.slice(0, limit).map((r) => {
        const { id, url: tUrl } = cleanTopicUrl(r.href);
        return {
            id,
            title: r.title.replace(/\s+/g, " ").trim(),
            url: tUrl,
            replies: parseIntLoose(r.replies),
            time: r.time.trim(),
        };
    });
    return {
        query: { group, keyword: kw, sort, limit },
        source_url: state.url,
        scanned: rows.length,
        count: items.length,
        items,
    };
}
export async function detailDouban(client, targetUrl) {
    const m = targetUrl.trim().match(/^https?:\/\/(?:www\.)?douban\.com\/group\/topic\/(\d+)/i);
    if (!m) {
        throw new RentError("invalid_args", `invalid douban topic url: ${targetUrl}`);
    }
    const id = m[1];
    const cleanUrl = `https://www.douban.com/group/topic/${id}/`;
    const tab = await client.open(cleanUrl, GROUP_TITLE);
    await tab.wait({ selector: ".topic-content, .topic-richtext", timeoutMs: 15000 });
    const state = await tab.checkGate(100);
    const raw = await tab.extract("douban_detail");
    if (!raw || (!raw.has_content && !raw.title)) {
        throw new RentError("page_not_loaded", `topic body not found at ${state.url}`);
    }
    const parsedReplies = parseIntLoose(raw.reply_text);
    return {
        id,
        url: cleanUrl,
        title: raw.title.trim(),
        author: raw.author.trim(),
        published_at: raw.published_at.trim(),
        content: raw.content.trim().slice(0, 4000),
        image_count: raw.image_count ?? 0,
        reply_count: parsedReplies || raw.reply_items || 0,
    };
}
