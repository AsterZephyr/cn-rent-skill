// Whitelisted read-only DOM extractors injected via chrome.scripting.executeScript.
// Every function runs strictly self-contained (serialized by Chrome) with zero arbitrary code execution.
// Ziroom extractors read ONLY visible DOM text and link hrefs (never CSS sprites or background images).

export function extractPageState() {
  const t = (document.body ? document.body.innerText : "") || "";
  return {
    url: location.href,
    title: document.title || "",
    text: t.replace(/\s+/g, " ").slice(0, 1500),
    textLen: t.length,
  };
}

export function extractZiroomList() {
  const txt = (e) => (e ? (e.textContent || "").replace(/\s+/g, " ").trim() : "");
  const items = [...document.querySelectorAll(".Z_list-box .item[data-inv-no]")].map((it) => {
    const a = it.querySelector(".info-box h5 a") || it.querySelector("a.pic-wrap");
    const desc = it.querySelector(".info-box .desc > div");
    return {
      id: it.getAttribute("data-inv-no") || "",
      house_type: it.getAttribute("data-house-type") || "",
      href: a ? a.getAttribute("href") || "" : "",
      title: txt(it.querySelector(".info-box h5")),
      desc: txt(desc),
      location: txt(it.querySelector(".info-box .location")),
      tags: [...it.querySelectorAll(".tag span")].map(txt).filter(Boolean),
    };
  });
  return { has_box: Boolean(document.querySelector(".Z_list-box")), items };
}

export function extractZiroomFilters() {
  return [...document.querySelectorAll("a")]
    .filter((a) => /元/.test(a.textContent || "") && /-r\d+/.test(a.getAttribute("href") || ""))
    .map((a) => ({
      text: (a.textContent || "").replace(/\s+/g, "").trim(),
      href: a.getAttribute("href") || "",
    }));
}

export function extractZiroomDetail() {
  const txt = (e) => (e ? (e.textContent || "").replace(/\s+/g, " ").trim() : "");
  const pairs = {};
  document.querySelectorAll(".Z_home_b dl").forEach((dl) => {
    pairs[txt(dl.querySelector("dt"))] = txt(dl.querySelector("dd"));
  });
  const info = {};
  document.querySelectorAll(".Z_home_o li").forEach((li) => {
    info[txt(li.querySelector(".la"))] = txt(li.querySelector(".va"));
  });
  const promo = [
    ...new Set(
      [...document.querySelectorAll("a, span, div, p")]
        .filter((e) => e.children.length < 4)
        .map(txt)
        .filter(
          (t) =>
            t.length > 0 &&
            t.length < 60 &&
            /立减|优惠|折/.test(t) &&
            !/扫码|下载|订阅|APP/i.test(t),
        ),
    ),
  ].slice(0, 5);
  return {
    title: txt(document.querySelector("h1.Z_name")),
    pairs,
    info,
    metro: txt(document.querySelector(".Z_home_o .ad")),
    tags: [...document.querySelectorAll(".Z_tags .tag")].map(txt).filter(Boolean),
    promo,
    body_flags: (document.body ? document.body.innerText : "").match(/非首次出租|首次出租/g) || [],
  };
}

export async function extractWellceeSearch(params) {
  const P = {
    district: String((params && params.district) || ""),
    rentType: String((params && params.rentType) || ""),
    pages: Math.min(10, Math.max(1, Number((params && params.pages) || 1))),
  };
  const NUXT = JSON.parse((document.querySelector("#__NUXT_DATA__") || {}).textContent || "[]");
  const WRAP = {
    Reactive: 1,
    ShallowReactive: 1,
    Ref: 1,
    ShallowRef: 1,
    EmptyRef: 1,
    EmptyShallowRef: 1,
  };
  const deref = (i, d) =>
    typeof i === "number" && i >= 0 && i < NUXT.length ? hyd(NUXT[i], d) : i;
  const hyd = (x, d) => {
    if (d > 8 || x === null || typeof x !== "object") return x;
    if (Array.isArray(x)) {
      if (typeof x[0] === "string" && WRAP[x[0]]) return deref(x[1], d + 1);
      if (typeof x[0] === "string" && (x[0] === "Set" || x[0] === "Map" || x[0] === "Date")) {
        return null;
      }
      return x.map((i) => deref(i, d + 1));
    }
    const o = {};
    for (const k of Object.keys(x)) o[k] = deref(x[k], d + 1);
    return o;
  };
  const objsWith = (keys) =>
    NUXT.map((o, i) => [o, i]).filter(
      ([o]) => o && typeof o === "object" && !Array.isArray(o) && keys.every((k) => k in o),
    );

  const districts = objsWith(["chDistrictName", "id", "cityId"]).map(([o]) => ({
    zh: deref(o.chDistrictName, 0),
    en: deref(o.enDistrictName, 0),
    id: String(deref(o.id, 0)),
    city: String(deref(o.cityId, 0)),
  }));
  const rentTypes = objsWith(["id", "name"])
    .map(([o]) => ({ id: String(deref(o.id, 0)), name: deref(o.name, 0) }))
    .filter((t) => /^(整租|合租|短租)$/.test(String(t.name || "")));

  let cityId = districts.length ? districts[0].city : "";
  let districtId = "";
  if (P.district) {
    const want = P.district.replace(/区$/, "").toLowerCase();
    const hit = districts.find(
      (d) =>
        String(d.zh || "").replace(/区$/, "") === want ||
        String(d.en || "").toLowerCase() === want,
    );
    if (!hit) {
      return { error: "district_not_found", districts: districts.map((d) => d.zh) };
    }
    districtId = hit.id;
    cityId = hit.city;
  }

  let rentTypeId = "";
  if (P.rentType) {
    const t = rentTypes.find((x) => x.name === P.rentType);
    if (!t) {
      return { error: "rent_type_not_found", rentTypes: rentTypes.map((x) => x.name) };
    }
    rentTypeId = t.id;
  }
  if (!cityId) return { error: "city_id_not_found" };

  const outPages = [];
  for (let n = 1; n <= P.pages; n += 1) {
    if (n > 1) await new Promise((r) => setTimeout(r, 700));
    const body = {
      districtIds: districtId ? [districtId] : [],
      subways: [],
      subwayStationIds: [],
      businessIds: [],
      rentTypeIds: rentTypeId ? [rentTypeId] : [],
      timeTypeIds: [],
      tagTypeIds: [],
      bedroom: [],
      price: [],
      recommend: true,
      cityId,
      lang: 1,
      pageNum: n,
    };
    const r = await fetch("/api/v3/frontend/house/get", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    let j = null;
    try {
      j = await r.json();
    } catch {
      j = null;
    }
    if (!j || j.code !== 200 || !j.data) {
      outPages.push({ page: n, status: r.status, total: 0, list: [] });
      break;
    }
    const list = (j.data.list || []).map((it) => ({
      id: String(it.id),
      rent: String(it.rent || ""),
      address: String(it.address || ""),
      district: String(it.district || ""),
      typeTags: Array.isArray(it.typeTags) ? it.typeTags : [],
      tags: Array.isArray(it.tags) ? it.tags : [],
      poster_name: String((it.userInfo || {}).name || ""),
      poster_role: String((it.userInfo || {}).occupation || ""),
      last_login: String((it.userInfo || {}).loginTime || ""),
    }));
    outPages.push({ page: n, status: r.status, total: Number(j.data.total || 0), list });
    if (list.length === 0) break;
  }

  return {
    pages: outPages,
    districtMap: districts.map((d) => ({ zh: String(d.zh || ""), en: String(d.en || "") })),
  };
}

export function extractWellceeDetail(params) {
  const id = String((params && params.id) || "");
  const NUXT = JSON.parse((document.querySelector("#__NUXT_DATA__") || {}).textContent || "[]");
  const WRAP = {
    Reactive: 1,
    ShallowReactive: 1,
    Ref: 1,
    ShallowRef: 1,
    EmptyRef: 1,
    EmptyShallowRef: 1,
  };
  const deref = (i, d) =>
    typeof i === "number" && i >= 0 && i < NUXT.length ? hyd(NUXT[i], d) : i;
  const hyd = (x, d) => {
    if (d > 8 || x === null || typeof x !== "object") return x;
    if (Array.isArray(x)) {
      if (typeof x[0] === "string" && WRAP[x[0]]) return deref(x[1], d + 1);
      if (typeof x[0] === "string" && (x[0] === "Set" || x[0] === "Map" || x[0] === "Date")) {
        return null;
      }
      return x.map((i) => deref(i, d + 1));
    }
    const o = {};
    for (const k of Object.keys(x)) o[k] = deref(x[k], d + 1);
    return o;
  };
  const objsWith = (keys) =>
    NUXT.map((o, i) => [o, i]).filter(
      ([o]) => o && typeof o === "object" && !Array.isArray(o) && keys.every((k) => k in o),
    );

  const hit = objsWith(["imgs", "rent", "id"])
    .map(([o]) => o)
    .find((o) => String(deref(o.id, 0)) === id);
  if (!hit) return { found: false };
  const h = hyd(hit, 0);
  const u = h.userInfo || {};
  const h1 = document.querySelector("h1");
  const strs = (a) =>
    (Array.isArray(a) ? a : [])
      .map((t) => (typeof t === "string" ? t : (t && (t.name || t.title || t.tagName)) || ""))
      .filter(Boolean);
  return {
    found: true,
    id: String(h.id),
    title: h1 ? (h1.textContent || "").trim() : "",
    rent: String(h.rent || ""),
    district: String(h.district || ""),
    address: String(h.address || ""),
    desc: String(h.desc || h.targetDesc || ""),
    tags: strs(h.tags),
    typeTags: strs(h.typeTags),
    rentType: String(h.rentType || ""),
    imgs: Array.isArray(h.imgs) ? h.imgs.length : 0,
    poster_name: String(u.name || ""),
    last_login: String(u.loginTime || ""),
  };
}

export function extractDoubanList() {
  const txt = (e) => (e ? (e.textContent || "").replace(/\s+/g, " ").trim() : "");
  const rows = [...document.querySelectorAll("table.olt tr")].filter((r) =>
    r.querySelector("td.title a"),
  );
  return {
    has_table: Boolean(document.querySelector("table.olt")),
    rows: rows.map((r) => {
      const a = r.querySelector("td.title a");
      const tds = r.querySelectorAll("td");
      const au = tds[1] ? tds[1].querySelector("a") : null;
      return {
        title: (a && (a.getAttribute("title") || txt(a))) || "",
        href: (a && a.getAttribute("href")) || "",
        author: txt(au),
        replies: txt(r.querySelector("td.r-count")),
        time: txt(r.querySelector("td.time")),
      };
    }),
  };
}

export function extractDoubanSearch() {
  const txt = (e) => (e ? (e.textContent || "").replace(/\s+/g, " ").trim() : "");
  const rows = [...document.querySelectorAll("table.olt tr.pl")].filter((r) =>
    r.querySelector("td.td-subject a"),
  );
  return {
    has_table: Boolean(document.querySelector("table.olt")),
    rows: rows.map((r) => {
      const a = r.querySelector("td.td-subject a");
      const t = r.querySelector("td.td-time");
      return {
        title: (a && (a.getAttribute("title") || txt(a))) || "",
        href: (a && a.getAttribute("href")) || "",
        time: t ? t.getAttribute("title") || txt(t) : "",
        replies: txt(r.querySelector("td.td-reply")),
      };
    }),
  };
}

export function extractDoubanDetail() {
  const txt = (e) => (e ? (e.textContent || "").replace(/\s+/g, " ").trim() : "");
  const full = document.querySelector(".tablecc");
  const content =
    document.querySelector(".topic-richtext") ||
    document.querySelector(".topic-content .rich-content") ||
    document.querySelector(".topic-content");
  const replyText =
    txt(document.querySelector("#comments-count")) || txt(document.querySelector(".reply-count"));
  return {
    title: full ? txt(full).replace(/^标题：/, "") : txt(document.querySelector("h1")),
    author:
      txt(document.querySelector(".topic-doc .from a")) ||
      txt(document.querySelector(".topic-meta .from a")),
    published_at:
      txt(document.querySelector(".topic-doc .create-time")) ||
      txt(document.querySelector(".create-time")),
    content: content ? content.innerText : "",
    image_count: content ? content.querySelectorAll("img").length : 0,
    reply_text: replyText,
    reply_items: document.querySelectorAll("#comments > li, ul.topic-reply > li").length,
    has_content: Boolean(content),
  };
}

export const EXTRACTORS = {
  page_state: extractPageState,
  ziroom_list: extractZiroomList,
  ziroom_filters: extractZiroomFilters,
  ziroom_detail: extractZiroomDetail,
  wellcee_search: extractWellceeSearch,
  wellcee_detail: extractWellceeDetail,
  douban_list: extractDoubanList,
  douban_search: extractDoubanSearch,
  douban_detail: extractDoubanDetail,
};

export const EXTRACTOR_NAMES = Object.keys(EXTRACTORS);
