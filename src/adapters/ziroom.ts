import { RentError, RentType } from "../types.js";
import { WebBridgeClient } from "../webbridge.js";

export const ZIROOM_SESSION = "ziroom";
const GROUP_TITLE = "cn-rent:ziroom";
const PRICE_NOTE = "ziroom renders price via CSS sprite image; open url to verify exact digits";

export interface ZiroomSearchOptions {
  city: string;
  type: "all" | "whole" | "share";
  keyword: string;
  price?: string;
  page?: number;
  limit?: number;
}

export interface ZiroomCard {
  id: string;
  title: string;
  url: string;
  rent_type: RentType;
  area_sqm: number | null;
  floor: string;
  orientation: string;
  metro_info: string;
  promo_tag: string;
  promo_text: string;
  tags: string[];
  price_band: string;
  price_rmb: number | null;
  price_note: string;
}

export interface ZiroomSearchResult {
  query: ZiroomSearchOptions;
  source_url: string;
  page: number;
  count: number;
  items: ZiroomCard[];
  available_price_bands?: string[];
}

export interface ZiroomDetailResult {
  id: string;
  title: string;
  url: string;
  rent_type: RentType;
  area_sqm: number | null;
  orientation: string;
  layout: string;
  floor: string;
  elevator: string;
  build_year: number | null;
  metro_info: string;
  tags: string[];
  promo_text: string[];
  is_first_rent: boolean | null;
  price_rmb: number | null;
  price_note: string;
  standard_service_fee_rate: number | null;
}

// Reads only visible DOM text and link hrefs. Never reads CSS background images or sprite positions.
const LIST_JS = `(() => {
  const txt = e => e ? e.textContent.replace(/\\s+/g, ' ').trim() : '';
  const items = [...document.querySelectorAll('.Z_list-box .item[data-inv-no]')].map(it => {
    const a = it.querySelector('.info-box h5 a') || it.querySelector('a.pic-wrap');
    const desc = it.querySelector('.info-box .desc > div');
    return {
      id: it.getAttribute('data-inv-no') || '',
      house_type: it.getAttribute('data-house-type') || '',
      href: a ? a.getAttribute('href') || '' : '',
      title: txt(it.querySelector('.info-box h5')),
      desc: txt(desc),
      location: txt(it.querySelector('.info-box .location')),
      tags: [...it.querySelectorAll('.tag span')].map(txt).filter(Boolean)
    };
  });
  return JSON.stringify({ has_box: !!document.querySelector('.Z_list-box'), items });
})()`;

const FILTERS_JS = `(() => {
  const links = [...document.querySelectorAll('a')]
    .filter(a => /元/.test(a.textContent || '') && /-r\\d+/.test(a.getAttribute('href') || ''))
    .map(a => ({ text: (a.textContent || '').replace(/\\s+/g, '').trim(), href: a.getAttribute('href') || '' }));
  return JSON.stringify(links);
})()`;

const DETAIL_JS = `(() => {
  const txt = e => e ? e.textContent.replace(/\\s+/g, ' ').trim() : '';
  const pairs = {};
  document.querySelectorAll('.Z_home_b dl').forEach(dl => {
    pairs[txt(dl.querySelector('dt'))] = txt(dl.querySelector('dd'));
  });
  const info = {};
  document.querySelectorAll('.Z_home_o li').forEach(li => {
    info[txt(li.querySelector('.la'))] = txt(li.querySelector('.va'));
  });
  const promo = [...new Set([...document.querySelectorAll('a, span, div, p')]
    .filter(e => e.children.length < 4)
    .map(txt)
    .filter(t => t.length > 0 && t.length < 60 && /立减|优惠|折/.test(t) && !/扫码|下载|订阅|APP/i.test(t)))].slice(0, 5);
  return JSON.stringify({
    title: txt(document.querySelector('h1.Z_name')),
    pairs,
    info,
    metro: txt(document.querySelector('.Z_home_o .ad')),
    tags: [...document.querySelectorAll('.Z_tags .tag')].map(txt).filter(Boolean),
    promo,
    body_flags: (document.body ? document.body.innerText : '').match(/非首次出租|首次出租/g) || []
  });
})()`;

function normalizeCity(city: string): string {
  const c = city.trim().toLowerCase();
  if (!/^[a-z]{2,10}$/.test(c)) {
    throw new RentError("invalid_args", `invalid ziroom city code: ${city}`);
  }
  return c;
}

function absUrl(city: string, href: string): string {
  if (href.startsWith("//")) return `https:${href}`;
  if (href.startsWith("/")) return `https://${city}.ziroom.com${href}`;
  return href;
}

function parseDesc(desc: string): { areaSqm: number | null; floor: string; orientation: string } {
  const mArea = desc.match(/(\d+(?:\.\d+)?)\s*㎡/);
  const mFloor = desc.match(/(\d+\/\d+)层?/);
  const mOrient = desc.match(/朝[东南西北中]+/);
  return {
    areaSqm: mArea ? Number.parseFloat(mArea[1]!) : null,
    floor: mFloor ? mFloor[1]! : "",
    orientation: mOrient ? mOrient[0]! : "",
  };
}

function matchPriceBand(
  want: string,
  links: Array<{ text: string; href: string }>,
): { text: string; href: string } | undefined {
  const norm = want.replace(/\s+|元/g, "").toLowerCase();
  return links.find((l) => l.text.replace(/\s+|元/g, "").toLowerCase() === norm);
}

export async function searchZiroom(
  client: WebBridgeClient,
  opts: ZiroomSearchOptions,
): Promise<ZiroomSearchResult> {
  const city = normalizeCity(opts.city || "sh");
  const type = opts.type || "all";
  const page = Math.max(1, opts.page ?? 1);
  const limit = Math.min(100, Math.max(1, opts.limit ?? 20));
  const seg = type === "whole" ? "z2" : type === "share" ? "z1" : "";
  const pageSeg = page > 1 ? `p${page}` : "";
  const pathSeg = [seg, pageSeg].filter(Boolean).join("-");
  const q = opts.keyword ? `?qwd=${encodeURIComponent(opts.keyword.trim())}` : "";
  const baseUrl = `https://${city}.ziroom.com/z/${pathSeg ? `${pathSeg}/` : ""}${q}`;

  const tab = await client.open(baseUrl, GROUP_TITLE);
  await tab.wait({ selector: ".Z_list-box", timeoutMs: 12000 });
  let state = await tab.checkGate(200);

  let appliedBand = "";
  let availableBands: string[] | undefined;
  if (opts.price && opts.price.trim()) {
    const filters = await tab.evalJSON<Array<{ text: string; href: string }>>(FILTERS_JS);
    availableBands = filters.map((f) => f.text.replace(/元/g, ""));
    const hit = matchPriceBand(opts.price, filters);
    if (!hit) {
      throw new RentError(
        "invalid_args",
        `price band "${opts.price}" not found; available: ${availableBands.join(", ") || "none"}`,
      );
    }
    appliedBand = opts.price.replace(/元/g, "").trim();
    const target = absUrl(city, hit.href);
    await tab.navigate(target);
    await tab.wait({ selector: ".Z_list-box", timeoutMs: 12000 });
    state = await tab.checkGate(200);
  }

  const raw = await tab.evalJSON<{
    has_box: boolean;
    items: Array<{
      id: string;
      house_type: string;
      href: string;
      title: string;
      desc: string;
      location: string;
      tags: string[];
    }>;
  }>(LIST_JS);

  if (!raw.has_box) {
    throw new RentError("page_not_loaded", `missing .Z_list-box at ${state.url}`);
  }

  const items: ZiroomCard[] = raw.items
    .filter((it) => it.id || it.title)
    .slice(0, limit)
    .map((it) => {
      const parsed = parseDesc(it.desc);
      const promoTag = (it.tags || []).find((t) => /立减|优惠|折/.test(t)) || "";
      const cleanPromo = promoTag.replace(/\s*>\s*$/, "").trim();
      const rt: RentType =
        type === "whole"
          ? "whole"
          : type === "share"
            ? "share"
            : it.house_type === "1"
              ? "share"
              : it.title.includes("卧")
                ? "share"
                : "whole";
      const url = it.id
        ? `https://${city}.ziroom.com/x/${it.id}.html`
        : absUrl(city, it.href).split("?")[0] || "";
      return {
        id: it.id,
        title: it.title,
        url,
        rent_type: rt,
        area_sqm: parsed.areaSqm,
        floor: parsed.floor,
        orientation: parsed.orientation,
        metro_info: it.location,
        promo_tag: cleanPromo,
        promo_text: cleanPromo,
        tags: (it.tags || []).map((t) => t.replace(/\s*>\s*$/, "").trim()).filter(Boolean),
        price_band: appliedBand,
        price_rmb: null,
        price_note: PRICE_NOTE,
      };
    });

  return {
    query: { ...opts, city, type, page, limit },
    source_url: state.url,
    page,
    count: items.length,
    items,
    ...(availableBands ? { available_price_bands: availableBands } : {}),
  };
}

export async function detailZiroom(
  client: WebBridgeClient,
  targetUrl: string,
): Promise<ZiroomDetailResult> {
  const cleanUrl = targetUrl.trim();
  if (!/^https?:\/\/[a-z]+\.ziroom\.com\/x\/\d+\.html/i.test(cleanUrl)) {
    throw new RentError("invalid_args", `invalid ziroom detail url: ${cleanUrl}`);
  }
  const idMatch = cleanUrl.match(/\/x\/(\d+)\.html/);
  const id = idMatch ? idMatch[1]! : "";

  const tab = await client.open(cleanUrl, GROUP_TITLE);
  await tab.wait({ selector: "h1.Z_name", timeoutMs: 20000 });
  const state = await tab.checkGate(200);

  const raw = await tab.evalJSON<{
    title: string;
    pairs: Record<string, string>;
    info: Record<string, string>;
    metro: string;
    tags: string[];
    promo: string[];
    body_flags: string[];
  }>(DETAIL_JS);

  if (!raw.title && Object.keys(raw.pairs || {}).length === 0) {
    throw new RentError("page_not_loaded", `listing fields not found at ${state.url}`);
  }

  const areaStr = raw.pairs["建筑面积"] || raw.pairs["使用面积"] || "";
  const mArea = areaStr.match(/(\d+(?:\.\d+)?)/);
  const yearStr = raw.info["年代"] || "";
  const mYear = yearStr.match(/(19|20)\d{2}/);
  const title = raw.title;
  const rt: RentType = title.includes("整租") || title.includes("业主原装")
    ? "whole"
    : title.includes("友家") || title.includes("合租") || title.includes("卧")
      ? "share"
      : "unknown";
  const allFlags = [...(raw.tags || []), ...(raw.body_flags || [])].join(" ");
  const isFirst = allFlags.includes("非首次出租")
    ? false
    : allFlags.includes("首次出租")
      ? true
      : null;

  return {
    id,
    title,
    url: cleanUrl.split("?")[0] || cleanUrl,
    rent_type: rt,
    area_sqm: mArea ? Number.parseFloat(mArea[1]!) : null,
    orientation: raw.pairs["朝向"] || "",
    layout: raw.pairs["户型"] || "",
    floor: (raw.pairs["楼层"] || raw.info["楼层"] || "").replace(/层$/, ""),
    elevator: raw.info["电梯"] || "",
    build_year: mYear ? Number.parseInt(mYear[0]!, 10) : null,
    metro_info: raw.metro || raw.info["位置"] || "",
    tags: raw.tags || [],
    promo_text: (raw.promo || []).map((t) => t.replace(/\s*>\s*$/, "").trim()),
    is_first_rent: isFirst,
    price_rmb: null,
    price_note: PRICE_NOTE,
    standard_service_fee_rate: rt === "whole" ? 0.08 : rt === "share" ? 0.1 : null,
  };
}
