import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { DoubanTopic } from "./adapters/douban.js";
import type { WellceeCard } from "./adapters/wellcee.js";
import type { ZiroomCard } from "./adapters/ziroom.js";
import {
  BedroomBucket,
  CommuteTier,
  ListingRecord,
  ListingStatus,
  PetPolicy,
  RentConfig,
  RentError,
  RentState,
  RentType,
  VALID_STATUSES,
} from "./types.js";
import { DEFAULT_BRIDGE_URL, isLegacyExternalBridgeUrl } from "./webbridge.js";

const PROMO_MONTHS_RE = /([0-9]+(?:\.[0-9]+)?)\s*个月租金/;
const PROMO_PCT_RE = /租金\s*([0-9]+(?:\.[0-9]+)?)\s*折/;
const PROMO_RMB_RE = /(?:优惠|立减)\s*[￥¥]?\s*([0-9]{2,5})/;
const FLOOR_RATIO_RE = /(\d+)\s*\/\s*(\d+)/;
const WALK_M_RE = /(?:步行约|距离?)\s*(\d+)\s*(?:米|m)/;
const METRO_DIST_RE = /距\d+号线[^0-9]{1,12}(\d{2,4})\s*m\b/;
const EXPLICIT_STATION_RE = /距\d+号线(?:\([^)]*\))?[-]?\s*([\u4e00-\u9fff]{2,8}?)(?:站|\d+\s*[m米])/g;
const HOSPITAL_NOISE_RE = /(?:[\u4e00-\u9fff]{0,4})?[\u4e00-\u9fff]*大学附属[\u4e00-\u9fff]*医院/g;
const TITLE_NORM_RE = /[\s|｜,，。!！?？【】[\]()（）:：'"`~·•\-\u2014\u2013]+/g;
const DOUBAN_PRICE_K_RE = /(?<!\d)([1-9](?:\.\d{1,2})?)\s*([kKwW])(?!\w)/;
const DOUBAN_PRICE_RMB_RE =
  /(?:月租|租金|价|押一付[一三]|预算|仅|现|降价?|转租|独卫|整租|合租|次卧|主卧|单间|室户?|[￥¥:：\s/|｜\p{So}])\s*([1-9]\d{3})(?:\s*(?:元|块|r|R|\/月|每月))?(?!\d|号|年|弄|平|㎡|m)/gu;
const DOUBAN_YEAR_OR_DIST_RE = /(?:19|20)\d{2}|(?:\d{4})\s*(?:弄|号|米|年)/g;
const MULTI_SPACE_RE = /\s+/g;

export interface PromoInfo {
  promo_months: number | null;
  promo_discount_pct: number | null;
  promo_discount_rmb: number | null;
}

export interface BudgetResult {
  service_fee_rate: number;
  service_fee_rmb: number | null;
  promo_monthly_save_rmb: number | null;
  est_total_low: number | null;
  est_total_high: number | null;
  budget_fit: string;
}

export interface MergeStats {
  added: number;
  updated: number;
  deduped_in_batch: number;
}

export function nowLocalIso(date: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

export function expandHome(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return join(homedir(), p.slice(2));
  }
  return p;
}

export function resolveConfigPath(flagPath?: string): string {
  if (flagPath && flagPath.trim()) {
    return resolve(expandHome(flagPath.trim()));
  }
  const envPath = process.env.CN_RENT_CONFIG;
  if (envPath && envPath.trim()) {
    return resolve(expandHome(envPath.trim()));
  }
  const localDefault = resolve("rent-workspace", "config.json");
  if (existsSync(localDefault)) {
    return localDefault;
  }
  return join(homedir(), ".config", "cn-rent", "config.json");
}

function resolveRelPath(baseDir: string, value: string | undefined, fallback: string): string {
  const raw = expandHome((value && value.trim()) || fallback);
  return isAbsolute(raw) ? raw : resolve(baseDir, raw);
}

export function loadConfig(configPath: string): RentConfig {
  const absPath = resolve(expandHome(configPath));
  if (!existsSync(absPath)) {
    throw new RentError(
      "invalid_args",
      `config file not found: ${absPath} (run "cn-rent init" to create one)`,
    );
  }
  let parsed: RentConfig;
  try {
    parsed = JSON.parse(readFileSync(absPath, "utf-8")) as RentConfig;
  } catch (err) {
    throw new RentError(
      "parse_error",
      `failed to parse config ${absPath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const baseDir = dirname(absPath);
  const paths = parsed.paths ?? {
    workspace_dir: ".",
    state_file: "./state.json",
    tracker_file: "./tracker.md",
    risk_dir: "./risk-reports",
  };
  const workspaceDir = resolveRelPath(baseDir, paths.workspace_dir, ".");
  const rawDaemonUrl = parsed.scan?.daemon_url;
  const resolvedBridgeUrl =
    parsed.scan?.bridge_url ||
    (rawDaemonUrl && !isLegacyExternalBridgeUrl(rawDaemonUrl) ? rawDaemonUrl : DEFAULT_BRIDGE_URL);
  return {
    ...parsed,
    scan: {
      ...parsed.scan,
      bridge_url: resolvedBridgeUrl,
      daemon_url: rawDaemonUrl,
      delay_ms: typeof parsed.scan?.delay_ms === "number" ? parsed.scan.delay_ms : 2500,
      enabled_platforms: parsed.scan?.enabled_platforms ?? ["ziroom", "wellcee", "douban"],
      ziroom_queries: parsed.scan?.ziroom_queries ?? [],
      wellcee_queries: parsed.scan?.wellcee_queries ?? [],
      douban_group: parsed.scan?.douban_group ?? "",
      douban_keywords: parsed.scan?.douban_keywords ?? [],
    },
    commute_tiers: parsed.commute_tiers ?? {},
    paths: {
      workspace_dir: workspaceDir,
      state_file: resolveRelPath(baseDir, paths.state_file, "./state.json"),
      tracker_file: resolveRelPath(baseDir, paths.tracker_file, "./tracker.md"),
      risk_dir: resolveRelPath(baseDir, paths.risk_dir, "./risk-reports"),
    },
  };
}

export function createEmptyState(): RentState {
  return {
    listings: {},
    last_scan_at: null,
    last_run_platforms: [],
    risk_reports: [],
  };
}

export function loadState(statePath: string): RentState {
  if (!existsSync(statePath)) {
    return createEmptyState();
  }
  try {
    const raw = JSON.parse(readFileSync(statePath, "utf-8")) as Partial<RentState>;
    return {
      listings: raw.listings && typeof raw.listings === "object" ? raw.listings : {},
      last_scan_at: raw.last_scan_at ?? null,
      last_run_platforms: Array.isArray(raw.last_run_platforms) ? raw.last_run_platforms : [],
      risk_reports: Array.isArray(raw.risk_reports) ? raw.risk_reports : [],
    };
  } catch (err) {
    throw new RentError(
      "parse_error",
      `failed to parse state file ${statePath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function saveState(statePath: string, state: RentState): void {
  mkdirSync(dirname(statePath), { recursive: true });
  const tmpPath = `${statePath}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, "utf-8");
  renameSync(tmpPath, statePath);
}

export function cleanText(text: string | null | undefined): string {
  if (!text) return "";
  return String(text).replace(MULTI_SPACE_RE, " ").trim();
}

export function canonicalUrl(url: string): string {
  if (!url) return "";
  let u = url.trim();
  if (u.startsWith("//")) u = `https:${u}`;
  try {
    const parsed = new URL(u);
    const pathname = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${pathname}`;
  } catch {
    return u.split("?")[0]?.replace(/\/+$/, "") || u;
  }
}

export function parsePromo(text: string): PromoInfo {
  if (!text) {
    return { promo_months: null, promo_discount_pct: null, promo_discount_rmb: null };
  }
  const mMonths = text.match(PROMO_MONTHS_RE);
  const mPct = text.match(PROMO_PCT_RE);
  const mRmb = text.match(PROMO_RMB_RE);
  const months = mMonths ? Number.parseFloat(mMonths[1]!) : null;
  let pct: number | null = null;
  if (mPct) {
    const raw = Number.parseFloat(mPct[1]!);
    pct = raw >= 10 ? raw / 100 : raw / 10;
  }
  const rmb = mRmb ? Number.parseInt(mRmb[1]!, 10) : null;
  return {
    promo_months: months,
    promo_discount_pct: pct,
    promo_discount_rmb: rmb,
  };
}

export function parseDoubanPrice(title: string): number | null {
  if (!title) return null;
  const mK = title.match(DOUBAN_PRICE_K_RE);
  if (mK) {
    const val = Number.parseFloat(mK[1]!);
    const unit = (mK[2] || "").toLowerCase();
    const rmb = Math.round(val * (unit === "w" ? 10000 : 1000));
    if (rmb >= 1000 && rmb <= 30000) return rmb;
  }
  const masked = title.replace(DOUBAN_YEAR_OR_DIST_RE, " ");
  DOUBAN_PRICE_RMB_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DOUBAN_PRICE_RMB_RE.exec(masked)) !== null) {
    const val = Number.parseInt(m[1]!, 10);
    if (val >= 1000 && val <= 30000) return val;
  }
  return null;
}

export function classifyCommute(
  text: string,
  config: RentConfig,
): { tier: CommuteTier; label: string; walkMeters: number | null } {
  const tiers = config.commute_tiers ?? {};
  const cleaned = (text || "").replace(HOSPITAL_NOISE_RE, " ");

  let walkMeters: number | null = null;
  const mWalk = cleaned.match(WALK_M_RE);
  if (mWalk) {
    walkMeters = Number.parseInt(mWalk[1]!, 10);
  } else {
    const mDist = cleaned.match(METRO_DIST_RE);
    if (mDist) walkMeters = Number.parseInt(mDist[1]!, 10);
  }

  const tierOrder: Record<"T1" | "T2" | "T3", number> = { T1: 1, T2: 2, T3: 3 };
  const tokens: Array<{ token: string; tier: "T1" | "T2" | "T3"; label: string }> = [];
  for (const tierKey of ["T1", "T2", "T3"] as const) {
    const def = tiers[tierKey];
    if (!def) continue;
    const label = def.label || tierKey;
    for (const st of def.stations || []) {
      const s = st.trim();
      if (s) tokens.push({ token: s, tier: tierKey, label });
    }
    for (const alias of def.aliases || []) {
      const a = alias.trim();
      if (a) tokens.push({ token: a, tier: tierKey, label });
    }
  }

  // Longest token first so specific station names beat shorter prefix matches.
  tokens.sort((a, b) => b.token.length - a.token.length || tierOrder[a.tier] - tierOrder[b.tier]);

  EXPLICIT_STATION_RE.lastIndex = 0;
  const explicitStations: string[] = [];
  let sm: RegExpExecArray | null;
  while ((sm = EXPLICIT_STATION_RE.exec(cleaned)) !== null) {
    if (sm[1]) explicitStations.push(sm[1]);
  }
  if (explicitStations.length > 0) {
    const blob = explicitStations.join(" ");
    for (const entry of tokens) {
      if (blob.includes(entry.token)) {
        return { tier: entry.tier, label: entry.label, walkMeters };
      }
    }
  }

  for (const entry of tokens) {
    if (cleaned.includes(entry.token)) {
      return { tier: entry.tier, label: entry.label, walkMeters };
    }
  }

  return { tier: "T4", label: "T4 偏远/待核实", walkMeters };
}

function classifyPriceBand(priceBand: string, maxPure: number): string {
  const norm = priceBand.replace(/[\s,，元]/g, "");
  if (!norm) return "待核实精确价";
  const rangeM = norm.match(/^(\d{3,6})[-~](\d{3,6})$/);
  if (rangeM) {
    const lo = Number.parseInt(rangeM[1]!, 10);
    const hi = Number.parseInt(rangeM[2]!, 10);
    if (hi <= maxPure) return "档位稳妥(待看标价)";
    if (lo <= maxPure) return "档位踩线(待看标价)";
    return "大概率超预算";
  }
  const belowM = norm.match(/^(?:<=?)?(\d{3,6})以下$/);
  if (belowM) {
    const hi = Number.parseInt(belowM[1]!, 10);
    return hi <= maxPure ? "档位稳妥(待看标价)" : "档位踩线(待看标价)";
  }
  const aboveM = norm.match(/^(\d{3,6})(?:\+|以上)$/);
  if (aboveM) {
    const lo = Number.parseInt(aboveM[1]!, 10);
    return lo > maxPure ? "大概率超预算" : "档位踩线(待看标价)";
  }
  return "待核实精确价";
}

export function computeBudget(
  platform: string,
  rentType: RentType,
  priceRmb: number | null,
  priceBand: string,
  promo: PromoInfo,
  config: RentConfig,
): BudgetResult {
  const b = config.budget;
  const maxPure = Math.round(b.max_pure_rent_rmb);
  const maxTotal = Math.round(b.max_total_monthly_rmb);
  const targetLow = Math.round(b.target_total_low_rmb);
  const leaseMonths = Math.max(1, Math.round(b.lease_months_for_amortization || 12));

  const isZiroom = platform === "ziroom";
  const feeRate = isZiroom
    ? rentType === "whole"
      ? b.ziroom_whole_service_fee_rate
      : b.ziroom_share_service_fee_rate
    : 0;
  const utilLow = Math.round(
    isZiroom ? b.est_utilities_low_rmb : (b.non_ziroom_utilities_low_rmb ?? 150),
  );
  const utilHigh = Math.round(
    isZiroom ? b.est_utilities_high_rmb : (b.non_ziroom_utilities_high_rmb ?? 300),
  );

  if (priceRmb === null || priceRmb <= 0) {
    return {
      service_fee_rate: feeRate,
      service_fee_rmb: null,
      promo_monthly_save_rmb: null,
      est_total_low: null,
      est_total_high: null,
      budget_fit: classifyPriceBand(priceBand, maxPure),
    };
  }

  const serviceFee = Math.round(priceRmb * feeRate);
  let saveMonthly = 0;
  if (promo.promo_months && promo.promo_months > 0) {
    saveMonthly = Math.max(saveMonthly, Math.round((priceRmb * promo.promo_months) / leaseMonths));
  }
  if (promo.promo_discount_pct && promo.promo_discount_pct >= 0.5 && promo.promo_discount_pct < 1) {
    saveMonthly = Math.max(saveMonthly, Math.round(priceRmb * (1 - promo.promo_discount_pct)));
  }
  if (promo.promo_discount_rmb && promo.promo_discount_rmb > 0) {
    saveMonthly = Math.max(saveMonthly, Math.round(promo.promo_discount_rmb / leaseMonths));
  }

  const base = priceRmb + serviceFee - saveMonthly;
  const totalLow = base + utilLow;
  const totalHigh = base + utilHigh;

  let fit = "超预算";
  if (priceRmb <= maxPure && totalHigh <= targetLow) {
    fit = "舒适达标";
  } else if (priceRmb <= maxPure && totalLow <= maxTotal) {
    fit = "符合预算";
  } else if (totalLow <= maxTotal) {
    fit = "折后踩线";
  } else if (totalLow <= maxTotal + 300) {
    fit = "略超(可谈价)";
  }

  return {
    service_fee_rate: feeRate,
    service_fee_rmb: serviceFee,
    promo_monthly_save_rmb: saveMonthly > 0 ? saveMonthly : null,
    est_total_low: totalLow,
    est_total_high: totalHigh,
    budget_fit: fit,
  };
}

export function detectPetPolicy(text: string): PetPolicy {
  const low = (text || "").toLowerCase();
  const forbiddenTokens = [
    "禁宠",
    "禁养",
    "不可养宠",
    "不能养宠",
    "不让养宠",
    "谢绝宠物",
    "禁止养宠",
    "不可养猫",
    "不能养猫",
    "不可养狗",
    "不能养狗",
    "不养宠",
    "不接受宠物",
    "无宠物",
    "no pet",
    "no pets",
  ];
  for (const tok of forbiddenTokens) {
    if (low.includes(tok)) return "forbidden";
  }
  const allowedTokens = [
    "宠物友好",
    "可养宠",
    "可养猫",
    "可养狗",
    "允许养宠",
    "允许养猫",
    "允许养狗",
    "可以养猫",
    "可以养宠",
    "可以养狗",
    "支持养宠",
    "带猫",
    "养猫友好",
    "pet friendly",
    "pets allowed",
    "cat friendly",
    "dog friendly",
  ];
  for (const tok of allowedTokens) {
    if (low.includes(tok)) return "allowed";
  }
  return "unknown";
}

const CN_MONTHS = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];

export function detectMoveInHint(text: string, targetMoveIn?: string): string {
  const t = text || "";
  if (targetMoveIn) {
    const m = targetMoveIn.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
    if (m) {
      const monthNum = Number.parseInt(m[2]!, 10);
      const cn = CN_MONTHS[monthNum] || "";
      if (monthNum >= 1 && monthNum <= 12) {
        const mPat = cn ? `(?:${monthNum}|${cn})` : `${monthNum}`;
        if (new RegExp(`${mPat}月底|${mPat}月下旬`).test(t)) return `${monthNum}月底`;
        if ((monthNum === 1 || monthNum === 2) && /年前/.test(t)) return `${monthNum}月/年前`;
        if (new RegExp(`${mPat}月中|${mPat}月中旬`).test(t)) return `${monthNum}月中`;
        if (new RegExp(`${mPat}月初|${mPat}月上旬`).test(t)) return `${monthNum}月初`;
        if (new RegExp(`(?:${m[1]}年)?${mPat}月(?:起|空|入住|搬|转租|可看)`).test(t)) {
          return `${monthNum}月可入住`;
        }
      }
    }
  }
  if (/可预租|预租|提前定/.test(t)) return "可预租";
  if (/随时入住|随时可搬|立即可住|空房随时/.test(t)) return "随时入住";
  return "";
}

export function detectBedroomBucket(title: string, layout: string): BedroomBucket {
  const t = `${title} ${layout}`;
  if (/[23456两三四五][室居房]|两房|三房/.test(t)) return "multi";
  if (/[1一][室居房]|一室户|单身公寓|独居|studio/i.test(t)) return "1br";
  return "unknown";
}

export interface ExtractFlagsInput {
  title: string;
  floor: string;
  orientation: string;
  tags: string[];
  promoText: string;
  platform: string;
  rentType: RentType;
  priceRmb: number | null;
  areaSqm: number | null;
  commuteTier: CommuteTier;
  config: RentConfig;
}

export function extractFlags(input: ExtractFlagsInput): {
  riskFlags: string[];
  highlights: string[];
} {
  const { title, floor, orientation, tags, promoText, platform, rentType, priceRmb, areaSqm, commuteTier, config } =
    input;
  const joined = [title, floor, orientation, promoText, ...tags].join(" ");
  const joinedLow = joined.toLowerCase();
  const risks: string[] = [];
  const goods: string[] = [];

  const mFl = (floor || "").match(FLOOR_RATIO_RE);
  if (mFl) {
    const cur = Number.parseInt(mFl[1]!, 10);
    const tot = Number.parseInt(mFl[2]!, 10);
    if (cur === 1) risks.push("1楼(注意潮湿/蚊虫)");
    if (cur === tot && tot >= 3) risks.push("顶楼(注意隔热/漏水)");
    if (tot <= 7 && cur >= 5 && !joined.includes("有电梯") && !joinedLow.includes("elevator")) {
      risks.push("步梯高楼层");
    }
  } else if (floor.includes("低层") || joined.includes("底楼") || joined.includes("一楼")) {
    risks.push("低/底楼(确认采光防潮)");
  }

  if (orientation.includes("朝北") || (orientation.includes("北") && !orientation.includes("南"))) {
    risks.push("朝北");
  }
  if (joined.includes("首次出租") && !joined.includes("非首次出租")) {
    risks.push("首次出租(核查甲醛)");
  }
  if (joined.includes("商水") || joined.includes("商电")) {
    risks.push("商水商电");
  }
  if (joined.includes("隔断") || title.includes("3居+") || title.includes("4居+")) {
    risks.push("疑似隔断/加间");
  }
  if (joined.includes("阁楼") || joined.includes("亭子间")) {
    risks.push("阁楼/亭子间");
  }
  if (typeof areaSqm === "number" && areaSqm > 0 && areaSqm < 8) {
    risks.push("面积极小(疑似隔断/假信息)");
  }

  if (typeof priceRmb === "number" && priceRmb > 0 && (commuteTier === "T1" || commuteTier === "T2")) {
    const maxPure = config.budget.max_pure_rent_rmb;
    const baitWholeMin = config.budget.bait_whole_min_rmb ?? Math.round(maxPure * 0.55);
    const baitWholeUnit = config.budget.bait_whole_min_unit_rmb ?? 0;
    const baitShareMin = config.budget.bait_share_min_rmb ?? Math.round(maxPure * 0.28);
    const unitPrice = typeof areaSqm === "number" && areaSqm >= 20 ? priceRmb / areaSqm : null;

    if (platform === "anjuke" || platform === "58" || platform === "douban") {
      if (
        rentType === "whole" &&
        ((baitWholeMin > 0 && priceRmb < baitWholeMin) ||
          (baitWholeUnit > 0 && unitPrice !== null && unitPrice < baitWholeUnit))
      ) {
        risks.push("疑似低价引流(核实真伪)");
      } else if (rentType === "share" && baitShareMin > 0 && priceRmb < baitShareMin) {
        risks.push("疑似低价引流(合租过低)");
      }
    } else if (platform === "wellcee" && rentType === "whole" && baitWholeMin > 0 && priceRmb < baitWholeMin) {
      risks.push("低价整租(核实面积/阁楼/转租费)");
    }
  }

  if (joined.includes("朝南") || joined.includes("南北") || joinedLow.includes("south-facing")) {
    goods.push("朝南/南北");
  }
  if (joined.includes("独立阳台") || joined.includes("带阳台") || joinedLow.includes("balcony")) {
    goods.push("独立阳台");
  }
  if (joined.includes("独立卫浴") || joined.includes("独卫") || joinedLow.includes("private bathroom")) {
    goods.push("独卫");
  }
  if (joined.includes("民水民电") || joined.includes("民用水电") || joinedLow.includes("low-rate utilities")) {
    goods.push("民水民电");
  }
  if (joined.includes("有电梯") || joinedLow.includes("elevator")) {
    goods.push("有电梯");
  }
  if (joined.includes("非首次出租")) {
    goods.push("非首次出租");
  }
  if (joined.includes("业主原装")) {
    goods.push("业主原装");
  }
  if (joined.includes("可短签") || joined.includes("短租") || joinedLow.includes("short lease")) {
    goods.push("可短租");
  }
  if (joined.includes("可做饭") || joinedLow.includes("cooking allowed")) {
    goods.push("可做饭");
  }
  if (joined.includes("宠物友好") || joinedLow.includes("pet friendly")) {
    goods.push("宠物友好");
  }
  if (promoText) {
    goods.push("有限时优惠");
  }
  if (joined.includes("转租") || joinedLow.includes("sublet")) {
    goods.push("个人转租");
  }
  if (joined.includes("房东直") || joined.includes("直签")) {
    goods.push("疑似直租");
  }

  return { riskFlags: risks, highlights: goods };
}

export function scoreListing(rec: ListingRecord, config?: RentConfig): number {
  const prefs = config?.preferences;
  const hasPet = Boolean(prefs?.has_pet);
  const prefer1br = Boolean(prefs?.prefer_one_bedroom);
  const wholeOnly = Boolean(prefs?.whole_only);
  const targetMoveIn = prefs?.target_move_in || "";

  const tierPtsMap: Record<CommuteTier, number> = { T1: 40, T2: 32, T3: 18, T4: 5 };
  const tierPts = tierPtsMap[rec.commute_tier] ?? 0;

  const fitPtsMap: Record<string, number> = {
    舒适达标: 35,
    符合预算: 30,
    折后踩线: 24,
    "档位稳妥(待看标价)": 25,
    "档位踩线(待看标价)": 20,
    待核实精确价: 12,
    "略超(可谈价)": 10,
    超预算: -20,
  };
  const fitPts = fitPtsMap[rec.budget_fit] ?? 0;

  const typePts =
    rec.rent_type === "whole"
      ? 10
      : wholeOnly && rec.rent_type === "share"
        ? -30
        : rec.rent_type === "share"
          ? 4
          : 2;

  let walkPts = 0;
  if (typeof rec.walk_meters === "number") {
    if (rec.walk_meters <= 450) walkPts = 8;
    else if (rec.walk_meters <= 800) walkPts = 5;
    else if (rec.walk_meters <= 1100) walkPts = 2;
  }

  const goodPts = Math.min(12, rec.highlights.length * 3);
  let riskPts = 0;
  for (const rf of rec.risk_flags) {
    if (rf.includes("疑似低价引流")) riskPts += 32;
    else if (rf.includes("面积极小")) riskPts += 28;
    else if (rf.includes("禁宠")) riskPts += hasPet ? 40 : 5;
    else riskPts += 5;
  }

  let areaPts = 0;
  if (typeof rec.area_sqm === "number" && rec.area_sqm > 0) {
    if (rec.rent_type === "whole" && rec.area_sqm >= 30) areaPts = 6;
    else if (rec.rent_type === "share" && rec.area_sqm >= 12) areaPts = 4;
  }

  let petPts = 0;
  if (hasPet) {
    if (rec.pet_policy === "allowed") petPts = 14;
    else if (rec.pet_policy === "forbidden") petPts = -40;
  }

  let layoutPts = 0;
  if (prefer1br) {
    if (rec.bedroom_bucket === "1br") layoutPts = 6;
    else if (rec.bedroom_bucket === "multi" && rec.rent_type === "whole") layoutPts = -8;
  }

  let movePts = 0;
  if (targetMoveIn && rec.move_in_hint) {
    if (rec.move_in_hint.includes("月底") || rec.move_in_hint.includes("年前")) movePts = 10;
    else if (rec.move_in_hint.includes("月") || rec.move_in_hint === "可预租") movePts = 6;
  }

  return Math.round(
    tierPts + fitPts + typePts + walkPts + goodPts + areaPts + petPts + layoutPts + movePts - riskPts,
  );
}

export function inferCommunity(platform: string, title: string, community = "", district = ""): string {
  if (community) return cleanText(community);
  let t = cleanText(title);
  if (platform === "ziroom") {
    t = t.replace(/^\s*自如(?:整租|友家|合租)[·•]?/, "");
    t = t.replace(/(?:\d+居\+?[·•]?\d*卧?|\d+室\d*厅).*$/, "");
    return t.replace(/^[\s·•-]+|[\s·•-]+$/g, "");
  }
  if ((platform === "anjuke" || platform === "58") && district) {
    return district.split(/\s+/)[0]?.trim() || "";
  }
  return "";
}

type DraftRecord = Pick<
  ListingRecord,
  | "key"
  | "id"
  | "platform"
  | "rent_type"
  | "title"
  | "community"
  | "district"
  | "url"
  | "area_sqm"
  | "layout"
  | "floor"
  | "orientation"
  | "metro_info"
  | "price_rmb"
  | "price_band"
  | "price_note"
  | "promo_text"
  | "tags"
  | "posted_at"
  | "query_tags"
> &
  Partial<Pick<ListingRecord, "status" | "note" | "first_seen_at" | "verified_price_rmb" | "verified_rent_type">>;

function finalizeRecord(draft: DraftRecord, config: RentConfig, fetchedAt: string): ListingRecord {
  const promo = parsePromo(draft.promo_text || "");
  const ctxText = [draft.title, draft.community, draft.district, draft.metro_info, ...draft.tags].join(" ");
  const { tier, label: tierLabel, walkMeters } = classifyCommute(ctxText, config);
  const budget = computeBudget(
    draft.platform,
    draft.rent_type,
    draft.price_rmb,
    draft.price_band || "",
    promo,
    config,
  );
  const { riskFlags, highlights } = extractFlags({
    title: draft.title,
    floor: draft.floor,
    orientation: draft.orientation,
    tags: draft.tags,
    promoText: draft.promo_text,
    platform: draft.platform,
    rentType: draft.rent_type,
    priceRmb: draft.price_rmb,
    areaSqm: draft.area_sqm,
    commuteTier: tier,
    config,
  });

  const policyBlob = [draft.title, draft.note || "", ...draft.tags].join(" ");
  const petPolicy = detectPetPolicy(policyBlob);
  if (petPolicy === "forbidden" && !riskFlags.some((r) => r.includes("禁宠"))) {
    riskFlags.push("禁宠(不可养宠)");
  } else if (petPolicy === "allowed" && !highlights.includes("宠物友好")) {
    highlights.push("宠物友好");
  }

  const moveInHint = detectMoveInHint(policyBlob, config.preferences?.target_move_in);
  const bedroomBucket = detectBedroomBucket(draft.title, draft.layout);

  const rec: ListingRecord = {
    ...draft,
    canonical_url: canonicalUrl(draft.url),
    commute_tier: tier,
    commute_label: tierLabel,
    walk_meters: walkMeters,
    promo_months: promo.promo_months,
    promo_discount_pct: promo.promo_discount_pct,
    promo_discount_rmb: promo.promo_discount_rmb,
    ...budget,
    pet_policy: petPolicy,
    move_in_hint: moveInHint,
    bedroom_bucket: bedroomBucket,
    risk_flags: riskFlags,
    highlights,
    fetched_at: fetchedAt,
    status: draft.status ?? "新发现",
    note: draft.note ?? "",
    score: 0,
  };
  rec.score = scoreListing(rec, config);
  return rec;
}

export function normalizeZiroom(
  item: ZiroomCard,
  config: RentConfig,
  queryTag: string,
  fetchedAt: string,
): ListingRecord {
  const title = cleanText(item.title);
  const tags = (item.tags || []).map((t) => cleanText(t)).filter(Boolean);
  const promoText = cleanText(item.promo_text || item.promo_tag);
  const url = canonicalUrl(item.url || "");
  return finalizeRecord(
    {
      key: `ziroom:${item.id || url}`,
      id: String(item.id || ""),
      platform: "ziroom",
      rent_type: item.rent_type || "unknown",
      title,
      community: inferCommunity("ziroom", title),
      district: "",
      url,
      area_sqm: typeof item.area_sqm === "number" ? item.area_sqm : null,
      layout: "",
      floor: cleanText(item.floor),
      orientation: cleanText(item.orientation),
      metro_info: cleanText(item.metro_info),
      price_rmb: typeof item.price_rmb === "number" ? Math.round(item.price_rmb) : null,
      price_band: cleanText(item.price_band),
      price_note: cleanText(item.price_note),
      promo_text: promoText,
      tags,
      posted_at: "",
      query_tags: queryTag ? [queryTag] : [],
    },
    config,
    fetchedAt,
  );
}

export function normalizeWellcee(
  item: WellceeCard,
  config: RentConfig,
  queryTag: string,
  fetchedAt: string,
  forcedRentType: "" | "whole" | "share" = "",
): ListingRecord {
  const tags = (item.tags || []).map((t) => cleanText(t)).filter(Boolean);
  const cat = cleanText(item.category);
  if (cat && !tags.includes(cat)) tags.unshift(cat);
  const joined = tags.join(" ");

  let rentType: RentType = "unknown";
  if (forcedRentType === "whole" || forcedRentType === "share") {
    rentType = forcedRentType;
  } else if (/整租|一室|独立公寓|whole|studio/i.test(joined)) {
    rentType = "whole";
  } else if (/合租|单间|室友|share|roommate/i.test(joined)) {
    rentType = "share";
  }

  const district = cleanText(item.district);
  const community = cleanText(item.community);
  const title = cleanText(`${district} ${community}`) || `Wellcee #${item.id || ""}`;
  const priceInt = typeof item.price_rmb === "number" && item.price_rmb > 0 ? Math.round(item.price_rmb) : null;
  const url = canonicalUrl(item.url || "");

  return finalizeRecord(
    {
      key: `wellcee:${item.id || url}`,
      id: String(item.id || ""),
      platform: "wellcee",
      rent_type: rentType,
      title,
      community,
      district,
      url,
      area_sqm: null,
      layout: "",
      floor: "",
      orientation: /朝南|south-facing/i.test(joined) ? "朝南" : "",
      metro_info: "",
      price_rmb: priceInt,
      price_band: "",
      price_note: "",
      promo_text: "",
      tags,
      posted_at: cleanText(item.last_login),
      query_tags: queryTag ? [queryTag] : [],
    },
    config,
    fetchedAt,
  );
}

export function normalizeDouban(
  item: DoubanTopic,
  config: RentConfig,
  queryTag: string,
  fetchedAt: string,
): ListingRecord {
  const title = cleanText(item.title);
  const price = parseDoubanPrice(title);
  let rentType: RentType = "unknown";
  if (/(?:整租|一室户|一室一厅|1室户|1室1厅|一室精装|独居)/.test(title)) {
    rentType = "whole";
  } else if (/(?:合租|次卧|主卧|室友|单间)/.test(title)) {
    rentType = "share";
  }
  const url = canonicalUrl(item.url || "");
  return finalizeRecord(
    {
      key: `douban:${item.id || url}`,
      id: String(item.id || ""),
      platform: "douban",
      rent_type: rentType,
      title,
      community: "",
      district: "",
      url,
      area_sqm: null,
      layout: "",
      floor: "",
      orientation: title.includes("朝南") ? "朝南" : title.includes("南北") ? "南北" : "",
      metro_info: "",
      price_rmb: price,
      price_band: "",
      price_note: price ? "标题正则提取(待核实)" : "未写明价格",
      promo_text: "",
      tags: [],
      posted_at: cleanText(item.time),
      query_tags: queryTag ? [queryTag] : [],
    },
    config,
    fetchedAt,
  );
}

export function normalizeExternal(
  platform: string,
  item: Record<string, unknown>,
  config: RentConfig,
  queryTag: string,
  fetchedAt: string,
): ListingRecord {
  const title = cleanText(String(item.title ?? ""));
  const rawTags = Array.isArray(item.tags) ? item.tags : [];
  const tags = rawTags.map((t) => cleanText(String(t ?? ""))).filter(Boolean);
  const district = cleanText(String(item.district ?? ""));
  const joined = [title, ...tags].join(" ");
  const rentType: RentType = joined.includes("整租")
    ? "whole"
    : joined.includes("合租")
      ? "share"
      : "unknown";
  const rawPrice = item.rent_monthly;
  const priceInt = typeof rawPrice === "number" && rawPrice > 0 ? Math.round(rawPrice) : null;
  const rawArea = item.area_sqm;
  const areaSqm = typeof rawArea === "number" && rawArea > 0 ? rawArea : null;
  const orient = joined.includes("南北")
    ? "南北"
    : joined.includes("朝南")
      ? "朝南"
      : joined.includes("朝北")
        ? "朝北"
        : "";
  const metroTags = tags.filter((t) => t.includes("号线") || t.includes("地铁"));
  const url = canonicalUrl(String(item.url ?? ""));
  const id = String(item.id ?? "");

  return finalizeRecord(
    {
      key: `${platform}:${id || url}`,
      id,
      platform,
      rent_type: rentType,
      title,
      community: inferCommunity(platform, title, "", district),
      district,
      url,
      area_sqm: areaSqm,
      layout: cleanText(String(item.layout ?? "")),
      floor: cleanText(String(item.floor ?? "")),
      orientation: orient,
      metro_info: metroTags.join(" "),
      price_rmb: priceInt,
      price_band: "",
      price_note: "",
      promo_text: "",
      tags,
      posted_at: "",
      query_tags: queryTag ? [queryTag] : [],
    },
    config,
    fetchedAt,
  );
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort();
}

export function mergeRecords(
  existingState: RentState,
  incoming: ListingRecord[],
  config: RentConfig,
): { merged: Record<string, ListingRecord>; stats: MergeStats } {
  const merged: Record<string, ListingRecord> = {};
  const urlToKey = new Map<string, string>();
  for (const [k, v] of Object.entries(existingState.listings || {})) {
    merged[k] = { ...v, tags: [...(v.tags || [])], query_tags: [...(v.query_tags || [])] };
    if (v.canonical_url) urlToKey.set(v.canonical_url, k);
  }

  let added = 0;
  let updated = 0;
  let dedupedInBatch = 0;
  const seenBatch = new Set<string>();

  for (const rawRec of incoming) {
    let rec: ListingRecord = { ...rawRec, tags: [...rawRec.tags], query_tags: [...rawRec.query_tags] };
    let key = rec.key;
    const curl = rec.canonical_url || "";
    if (!(key in merged) && curl && urlToKey.has(curl)) {
      key = urlToKey.get(curl)!;
      rec.key = key;
    }

    if (seenBatch.has(key)) {
      dedupedInBatch += 1;
      const cur = merged[key]!;
      cur.query_tags = uniqueSorted([...cur.query_tags, ...rec.query_tags]);
      continue;
    }
    seenBatch.add(key);

    const prev = merged[key];
    if (prev) {
      const prevStatus = prev.status || "新发现";
      const prevNote = prev.note || "";
      const prevVprice = prev.verified_price_rmb;
      const prevVtype = prev.verified_rent_type;
      const prevFirstSeen = prev.first_seen_at || prev.fetched_at || rec.fetched_at;
      const qtags = uniqueSorted([...(prev.query_tags || []), ...rec.query_tags]);

      rec.status = prevStatus;
      rec.note = prevNote;
      rec.first_seen_at = prevFirstSeen;
      rec.query_tags = qtags;

      const hasManualPrice = typeof prevVprice === "number" && prevVprice > 0;
      const hasManualType = prevVtype === "whole" || prevVtype === "share" || prevVtype === "unknown";
      if (hasManualType) {
        rec.rent_type = prevVtype;
        rec.verified_rent_type = prevVtype;
      }
      if (hasManualPrice) {
        rec.verified_price_rmb = prevVprice;
        rec.price_rmb = prevVprice;
        rec.price_note = "人工核实标价";
      }
      if (prevNote || hasManualType || hasManualPrice) {
        rec = finalizeRecord(rec, config, rec.fetched_at);
        rec.status = prevStatus;
        rec.note = prevNote;
        rec.first_seen_at = prevFirstSeen;
        rec.query_tags = qtags;
        if (hasManualPrice) rec.verified_price_rmb = prevVprice;
        if (hasManualType) rec.verified_rent_type = prevVtype;
      }
      merged[key] = rec;
      updated += 1;
    } else {
      rec.first_seen_at = rec.fetched_at;
      merged[key] = rec;
      if (curl) urlToKey.set(curl, key);
      added += 1;
    }
  }

  return { merged, stats: { added, updated, deduped_in_batch: dedupedInBatch } };
}

const STATUS_COLLAPSE_PRIO: Record<ListingStatus, number> = {
  重点: 0,
  待看: 1,
  已看: 2,
  新发现: 3,
  淘汰: 9,
};

export function collapseReposts(records: ListingRecord[]): ListingRecord[] {
  const groups = new Map<string, ListingRecord[]>();
  const order: string[] = [];

  for (const r of records) {
    const normTitle = (r.title || "").replace(TITLE_NORM_RE, "").toLowerCase().slice(0, 26);
    const plat = r.platform || "";
    const rid = String(r.id || "");
    let sig: string;
    if ((plat === "58" || plat === "anjuke") && /^\d{12,}$/.test(rid)) {
      sig = `58ajk-id:${rid}`;
    } else if (normTitle) {
      const areaB = typeof r.area_sqm === "number" ? String(Math.round(r.area_sqm)) : "";
      sig = `${plat}:${normTitle}:${r.price_rmb ?? "null"}:${areaB}`;
    } else {
      sig = r.key;
    }
    const list = groups.get(sig);
    if (list) {
      list.push(r);
    } else {
      groups.set(sig, [r]);
      order.push(sig);
    }
  }

  const collapsed: ListingRecord[] = [];
  for (const sig of order) {
    const grp = groups.get(sig)!;
    if (grp.length === 1) {
      collapsed.push({ ...grp[0]! });
      continue;
    }
    const sorted = [...grp].sort((a, b) => {
      const pa = STATUS_COLLAPSE_PRIO[a.status] ?? 5;
      const pb = STATUS_COLLAPSE_PRIO[b.status] ?? 5;
      if (pa !== pb) return pa - pb;
      if (a.score !== b.score) return b.score - a.score;
      return (b.posted_at || "").localeCompare(a.posted_at || "");
    });
    const best = { ...sorted[0]! };
    best.repost_count = grp.length;
    const otherPlats = [...new Set(grp.map((x) => x.platform).filter((p) => p !== best.platform))].sort();
    if (otherPlats.length > 0) {
      best.cross_platform = otherPlats;
    }
    collapsed.push(best);
  }
  return collapsed;
}

const TIER_SORT_RANK: Record<CommuteTier, number> = { T1: 1, T2: 2, T3: 3, T4: 4 };
const STATUS_SORT_RANK: Record<ListingStatus, number> = {
  重点: 0,
  待看: 1,
  新发现: 2,
  已看: 3,
  淘汰: 9,
};

export function sortListings(records: ListingRecord[]): ListingRecord[] {
  return [...records].sort((a, b) => {
    const sa = STATUS_SORT_RANK[a.status] ?? 5;
    const sb = STATUS_SORT_RANK[b.status] ?? 5;
    if (sa !== sb) return sa - sb;
    if (a.score !== b.score) return b.score - a.score;
    const ta = TIER_SORT_RANK[a.commute_tier] ?? 9;
    const tb = TIER_SORT_RANK[b.commute_tier] ?? 9;
    if (ta !== tb) return ta - tb;
    const wa = typeof a.walk_meters === "number" ? a.walk_meters : 99999;
    const wb = typeof b.walk_meters === "number" ? b.walk_meters : 99999;
    if (wa !== wb) return wa - wb;
    const pa = typeof a.price_rmb === "number" ? a.price_rmb : 99999;
    const pb = typeof b.price_rmb === "number" ? b.price_rmb : 99999;
    if (pa !== pb) return pa - pb;
    return a.key.localeCompare(b.key);
  });
}

export interface ManualUpdateOptions {
  status?: string;
  verifiedPriceRmb?: number;
  note?: string;
  rentType?: RentType;
}

export function updateManualFields(
  rec: ListingRecord,
  config: RentConfig,
  opts: ManualUpdateOptions = {},
): ListingRecord {
  const next: ListingRecord = {
    ...rec,
    tags: [...(rec.tags || [])],
    query_tags: [...(rec.query_tags || [])],
  };

  if (opts.verifiedPriceRmb !== undefined) {
    if (!Number.isFinite(opts.verifiedPriceRmb) || opts.verifiedPriceRmb <= 0) {
      throw new RentError("invalid_args", `invalid --price: ${opts.verifiedPriceRmb}`);
    }
    const p = Math.round(opts.verifiedPriceRmb);
    next.verified_price_rmb = p;
    next.price_rmb = p;
    next.price_note = "人工核实标价";
  }

  if (opts.rentType !== undefined) {
    if (opts.rentType !== "whole" && opts.rentType !== "share" && opts.rentType !== "unknown") {
      throw new RentError("invalid_args", `invalid --rent-type: ${String(opts.rentType)}`);
    }
    next.rent_type = opts.rentType;
    next.verified_rent_type = opts.rentType;
  }

  if (opts.status !== undefined) {
    if (!VALID_STATUSES.includes(opts.status as ListingStatus)) {
      throw new RentError(
        "invalid_args",
        `invalid status "${opts.status}"; allowed: ${VALID_STATUSES.join(", ")}`,
      );
    }
    next.status = opts.status as ListingStatus;
  }

  if (opts.note !== undefined) {
    next.note = cleanText(opts.note);
  }

  const st = next.status || "新发现";
  const nt = next.note || "";
  const vp = next.verified_price_rmb;
  const vrt = next.verified_rent_type;
  const fs = next.first_seen_at || next.fetched_at || nowLocalIso();
  const qt = next.query_tags;

  const finalized = finalizeRecord(next, config, next.fetched_at || nowLocalIso());
  finalized.status = st;
  finalized.note = nt;
  finalized.first_seen_at = fs;
  finalized.query_tags = qt;
  if (vp !== undefined) finalized.verified_price_rmb = vp;
  if (vrt !== undefined) finalized.verified_rent_type = vrt;
  return finalized;
}

export function recomputeAll(state: RentState, config: RentConfig): number {
  const keys = Object.keys(state.listings || {});
  for (const k of keys) {
    state.listings[k] = updateManualFields(state.listings[k]!, config);
  }
  return keys.length;
}

export function formatPriceCell(rec: ListingRecord): string {
  if (typeof rec.price_rmb === "number" && rec.price_rmb > 0) {
    return `${rec.price_rmb}${rec.verified_price_rmb ? "(实)" : ""}`;
  }
  if (rec.price_band) {
    return `${rec.price_band} 档(点链接)`;
  }
  return "待核实";
}

export function formatTotalCell(rec: ListingRecord): string {
  if (typeof rec.est_total_low === "number" && typeof rec.est_total_high === "number") {
    return `${rec.est_total_low}~${rec.est_total_high}`;
  }
  if (rec.platform === "ziroom" && rec.price_band) {
    const rate = Math.round((rec.service_fee_rate || 0.08) * 100);
    return `标价+${rate}%服务费+水电`;
  }
  return "待核实";
}

export function slugify(text: string): string {
  const s = text
    .trim()
    .replace(/[^\w\u4e00-\u9fff-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "query";
}
