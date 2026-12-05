import { RentError } from "../types.js";
import { WebBridgeClient } from "../webbridge.js";

export const WELLCEE_SESSION = "wellcee";
const GROUP_TITLE = "cn-rent:wellcee";

export interface WellceeSearchOptions {
  city: string;
  district?: string;
  keyword?: string;
  minPrice?: number;
  maxPrice?: number;
  type?: "all" | "whole" | "share" | "sublet";
  pages?: number;
  limit?: number;
}

export interface WellceeCard {
  id: string;
  url: string;
  price_rmb: number | null;
  district: string;
  community: string;
  poster_name: string;
  poster_role: string;
  last_login: string;
  category: string;
  tags: string[];
}

export interface WellceeSearchResult {
  query: WellceeSearchOptions;
  source_url: string;
  server_total: number;
  pages_fetched: number;
  scanned: number;
  count: number;
  items: WellceeCard[];
}

export interface WellceeDetailResult {
  id: string;
  url: string;
  title: string;
  price_rmb: number | null;
  district: string;
  community: string;
  rent_type: string;
  category: string;
  description: string;
  tags: string[];
  poster_name: string;
  last_login: string;
  image_count: number;
}

const NUXT_HELPERS = `
  const NUXT = JSON.parse((document.querySelector('#__NUXT_DATA__') || {}).textContent || '[]');
  const WRAP = { Reactive: 1, ShallowReactive: 1, Ref: 1, ShallowRef: 1, EmptyRef: 1, EmptyShallowRef: 1 };
  const hyd = (x, d) => {
    if (d > 8 || x === null || typeof x !== 'object') return x;
    if (Array.isArray(x)) {
      if (typeof x[0] === 'string' && WRAP[x[0]]) return deref(x[1], d + 1);
      if (typeof x[0] === 'string' && (x[0] === 'Set' || x[0] === 'Map' || x[0] === 'Date')) return null;
      return x.map(i => deref(i, d + 1));
    }
    const o = {};
    for (const k of Object.keys(x)) o[k] = deref(x[k], d + 1);
    return o;
  };
  const deref = (i, d) => (typeof i === 'number' && i >= 0 && i < NUXT.length) ? hyd(NUXT[i], d) : i;
  const objsWith = keys => NUXT.map((o, i) => [o, i]).filter(([o]) => o && typeof o === 'object' && !Array.isArray(o) && keys.every(k => k in o));
`;

function parseRentInt(raw: string): number | null {
  const m = String(raw || "").replace(/,/g, "").match(/(\d{3,6})/);
  return m ? Number.parseInt(m[1]!, 10) : null;
}

function formatLoginDate(raw: string): string {
  const s = String(raw || "").trim();
  if (/^\d{10,13}$/.test(s)) {
    const ms = s.length === 13 ? Number(s) : Number(s) * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  const m = s.match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1]! : s;
}

export async function searchWellcee(
  client: WebBridgeClient,
  opts: WellceeSearchOptions,
): Promise<WellceeSearchResult> {
  const city = (opts.city || "shanghai").trim().toLowerCase();
  if (!/^[a-z-]{2,24}$/.test(city)) {
    throw new RentError("invalid_args", `invalid wellcee city slug: ${opts.city}`);
  }
  const pages = Math.min(10, Math.max(1, opts.pages ?? 2));
  const limit = Math.min(200, Math.max(1, opts.limit ?? 20));
  const type = opts.type || "all";
  const serverRentType = type === "whole" ? "整租" : type === "share" ? "合租" : "";
  const listUrl = `https://www.wellcee.com/rent-apartment/${city}/list`;

  const tab = await client.open(listUrl, GROUP_TITLE);
  await tab.wait({ selector: "#__NUXT_DATA__", timeoutMs: 15000 });
  const state = await tab.checkGate(200);

  const params = JSON.stringify({
    district: (opts.district || "").trim(),
    rentType: serverRentType,
    pages,
  });

  const js = `(async () => {
    const P = ${params};
    ${NUXT_HELPERS}
    const districts = objsWith(['chDistrictName', 'id', 'cityId']).map(([o]) => ({
      zh: deref(o.chDistrictName, 0),
      en: deref(o.enDistrictName, 0),
      id: String(deref(o.id, 0)),
      city: String(deref(o.cityId, 0))
    }));
    const rentTypes = objsWith(['id', 'name'])
      .map(([o]) => ({ id: String(deref(o.id, 0)), name: deref(o.name, 0) }))
      .filter(t => /^(整租|合租|短租)$/.test(String(t.name || '')));
    let cityId = districts.length ? districts[0].city : '';
    let districtId = '';
    if (P.district) {
      const want = P.district.replace(/区$/, '').toLowerCase();
      const hit = districts.find(d => String(d.zh || '').replace(/区$/, '') === want || String(d.en || '').toLowerCase() === want);
      if (!hit) return JSON.stringify({ error: 'district_not_found', districts: districts.map(d => d.zh) });
      districtId = hit.id;
      cityId = hit.city;
    }
    let rentTypeId = '';
    if (P.rentType) {
      const t = rentTypes.find(t => t.name === P.rentType);
      if (!t) return JSON.stringify({ error: 'rent_type_not_found', rentTypes: rentTypes.map(t => t.name) });
      rentTypeId = t.id;
    }
    if (!cityId) return JSON.stringify({ error: 'city_id_not_found' });
    const outPages = [];
    for (let n = 1; n <= P.pages; n++) {
      if (n > 1) await new Promise(r => setTimeout(r, 700));
      const body = {
        districtIds: districtId ? [districtId] : [],
        subways: [], subwayStationIds: [], businessIds: [],
        rentTypeIds: rentTypeId ? [rentTypeId] : [],
        timeTypeIds: [], tagTypeIds: [], bedroom: [], price: [],
        recommend: true, cityId, lang: 1, pageNum: n
      };
      const r = await fetch('/api/v3/frontend/house/get', {
        method: 'POST', credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
      let j = null;
      try { j = await r.json(); } catch {}
      if (!j || j.code !== 200 || !j.data) {
        outPages.push({ page: n, status: r.status, total: 0, list: [] });
        break;
      }
      const list = (j.data.list || []).map(it => ({
        id: String(it.id),
        rent: String(it.rent || ''),
        address: String(it.address || ''),
        district: String(it.district || ''),
        typeTags: Array.isArray(it.typeTags) ? it.typeTags : [],
        tags: Array.isArray(it.tags) ? it.tags : [],
        poster_name: String((it.userInfo || {}).name || ''),
        poster_role: String((it.userInfo || {}).occupation || ''),
        last_login: String((it.userInfo || {}).loginTime || '')
      }));
      outPages.push({ page: n, status: r.status, total: Number(j.data.total || 0), list });
      if (list.length === 0) break;
    }
    return JSON.stringify({
      pages: outPages,
      districtMap: districts.map(d => ({ zh: String(d.zh || ''), en: String(d.en || '') }))
    });
  })()`;

  const res = await tab.evalJSON<{
    error?: string;
    districts?: string[];
    rentTypes?: string[];
    pages?: Array<{
      page: number;
      total: number;
      list: Array<{
        id: string;
        rent: string;
        address: string;
        district: string;
        typeTags: string[];
        tags: string[];
        poster_name: string;
        poster_role: string;
        last_login: string;
      }>;
    }>;
    districtMap?: Array<{ zh: string; en: string }>;
  }>(js);

  if (res.error) {
    const extra = res.districts
      ? ` (available: ${res.districts.join(", ")})`
      : res.rentTypes
        ? ` (available: ${res.rentTypes.join(", ")})`
        : "";
    throw new RentError("invalid_args", `wellcee: ${res.error}${extra}`);
  }

  const enToZh = new Map<string, string>();
  for (const dm of res.districtMap || []) {
    if (dm.en && dm.zh) enToZh.set(dm.en.toLowerCase(), dm.zh.replace(/区$/, ""));
  }

  const pageList = res.pages || [];
  const serverTotal = pageList[0]?.total ?? 0;
  let scanned = 0;
  const kw = (opts.keyword || "").trim().toLowerCase();
  const minP = opts.minPrice ?? 0;
  const maxP = opts.maxPrice ?? 0;
  const items: WellceeCard[] = [];
  const seen = new Set<string>();

  for (const pg of pageList) {
    for (const it of pg.list || []) {
      scanned += 1;
      if (seen.has(it.id)) continue;
      seen.add(it.id);

      const price = parseRentInt(it.rent);
      if (minP > 0 && (price === null || price < minP)) continue;
      if (maxP > 0 && (price === null || price > maxP)) continue;

      const distClean = enToZh.get(it.district.toLowerCase()) || it.district.replace(/区$/, "");
      const tags = (it.tags || []).map((t) => String(t).trim()).filter(Boolean);
      const cat = (it.typeTags || []).map((t) => String(t).trim()).filter(Boolean).join("/");
      const hay = `${distClean} ${it.address} ${cat} ${tags.join(" ")}`.toLowerCase();
      if (type === "sublet" && !hay.includes("转租") && !hay.includes("sublet")) continue;
      if (kw && !hay.includes(kw)) continue;

      items.push({
        id: it.id,
        url: `https://www.wellcee.com/rent-apartment/${it.id}`,
        price_rmb: price,
        district: distClean,
        community: it.address.trim(),
        poster_name: it.poster_name.trim(),
        poster_role: it.poster_role.trim(),
        last_login: formatLoginDate(it.last_login),
        category: cat,
        tags,
      });
      if (items.length >= limit) break;
    }
    if (items.length >= limit) break;
  }

  return {
    query: { ...opts, city, type, pages, limit },
    source_url: state.url,
    server_total: serverTotal,
    pages_fetched: pageList.length,
    scanned,
    count: items.length,
    items,
  };
}

export async function detailWellcee(
  client: WebBridgeClient,
  targetUrl: string,
): Promise<WellceeDetailResult> {
  const cleanUrl = targetUrl.trim();
  const m = cleanUrl.match(/wellcee\.com\/rent-apartment\/(\d+)/i);
  if (!m) {
    throw new RentError("invalid_args", `invalid wellcee detail url: ${cleanUrl}`);
  }
  const id = m[1]!;
  const tab = await client.open(cleanUrl, GROUP_TITLE);
  await tab.wait({ selector: "#__NUXT_DATA__", timeoutMs: 15000 });
  const state = await tab.checkGate(200);

  const js = `(() => {
    const P = ${JSON.stringify({ id })};
    ${NUXT_HELPERS}
    const hit = objsWith(['imgs', 'rent', 'id']).map(([o]) => o).find(o => String(deref(o.id, 0)) === P.id);
    if (!hit) return JSON.stringify({ found: false });
    const h = hyd(hit, 0);
    const u = h.userInfo || {};
    const h1 = document.querySelector('h1');
    const strs = a => (Array.isArray(a) ? a : [])
      .map(t => typeof t === 'string' ? t : (t && (t.name || t.title || t.tagName)) || '')
      .filter(Boolean);
    return JSON.stringify({
      found: true,
      id: String(h.id),
      title: h1 ? h1.textContent.trim() : '',
      rent: String(h.rent || ''),
      district: String(h.district || ''),
      address: String(h.address || ''),
      desc: String(h.desc || h.targetDesc || ''),
      tags: strs(h.tags),
      typeTags: strs(h.typeTags),
      rentType: String(h.rentType || ''),
      imgs: Array.isArray(h.imgs) ? h.imgs.length : 0,
      poster_name: String(u.name || ''),
      last_login: String(u.loginTime || '')
    });
  })()`;

  const raw = await tab.evalJSON<{
    found: boolean;
    id?: string;
    title?: string;
    rent?: string;
    district?: string;
    address?: string;
    desc?: string;
    tags?: string[];
    typeTags?: string[];
    rentType?: string;
    imgs?: number;
    poster_name?: string;
    last_login?: string;
  }>(js);

  if (!raw.found) {
    throw new RentError("page_not_loaded", `listing payload not found at ${state.url}`);
  }

  return {
    id: raw.id || id,
    url: `https://www.wellcee.com/rent-apartment/${id}`,
    title: (raw.title || "").trim(),
    price_rmb: parseRentInt(raw.rent || ""),
    district: (raw.district || "").replace(/区$/, "").trim(),
    community: (raw.address || "").trim(),
    rent_type: (raw.rentType || "").trim(),
    category: (raw.typeTags || []).join("/"),
    description: (raw.desc || "").trim().slice(0, 4000),
    tags: raw.tags || [],
    poster_name: (raw.poster_name || "").trim(),
    last_login: formatLoginDate(raw.last_login || ""),
    image_count: raw.imgs ?? 0,
  };
}
