export type RentType = "whole" | "share" | "unknown";
export type PetPolicy = "allowed" | "forbidden" | "unknown";
export type BedroomBucket = "1br" | "multi" | "unknown";
export type CommuteTier = "T1" | "T2" | "T3" | "T4";
export type ListingStatus = "新发现" | "待看" | "重点" | "已看" | "淘汰";

export const VALID_STATUSES: readonly ListingStatus[] = [
  "新发现",
  "待看",
  "重点",
  "已看",
  "淘汰",
] as const;

export type ErrorCode =
  | "daemon_unreachable"
  | "extension_not_connected"
  | "captcha_required"
  | "login_required"
  | "page_not_loaded"
  | "invalid_args"
  | "parse_error"
  | "bad_daemon_response"
  | "binary_missing"
  | "timeout"
  | "url_not_allowed"
  | "unauthorized"
  | "unsupported_action"
  | "unknown_error";

export class RentError extends Error {
  readonly code: ErrorCode | string;
  constructor(code: ErrorCode | string, message: string) {
    super(message);
    this.name = "RentError";
    this.code = code;
  }
}

export interface ZiroomQuery {
  type: "all" | "whole" | "share";
  keyword: string;
  price?: string;
  page?: number;
  limit?: number;
}

export interface WellceeQuery {
  district: string;
  type?: "all" | "whole" | "share" | "sublet";
  keyword?: string;
  min_price?: number;
  max_price?: number;
  pages?: number;
  limit?: number;
}

export interface CommuteTierDef {
  label: string;
  stations: string[];
  aliases?: string[];
}

export interface RentConfig {
  profile: {
    name: string;
    city_name: string;
    city_code: string;
    city_slug: string;
    commute_anchor: string;
    target_area: string;
  };
  preferences: {
    whole_only: boolean;
    prefer_one_bedroom: boolean;
    has_pet: boolean;
    pet_type?: string;
    pet_count?: number;
    target_move_in?: string;
    note?: string;
  };
  budget: {
    max_pure_rent_rmb: number;
    target_total_low_rmb: number;
    max_total_monthly_rmb: number;
    est_utilities_low_rmb: number;
    est_utilities_high_rmb: number;
    non_ziroom_utilities_low_rmb: number;
    non_ziroom_utilities_high_rmb: number;
    ziroom_whole_service_fee_rate: number;
    ziroom_share_service_fee_rate: number;
    lease_months_for_amortization: number;
    bait_whole_min_rmb?: number;
    bait_whole_min_unit_rmb?: number;
    bait_share_min_rmb?: number;
  };
  scan: {
    bridge_url?: string;
    daemon_url?: string;
    delay_ms: number;
    enabled_platforms: string[];
    excluded_platforms?: string[];
    ziroom_queries: ZiroomQuery[];
    wellcee_queries: WellceeQuery[];
    douban_group: string;
    douban_keywords: string[];
    douban_limit?: number;
    "58_keywords"?: string[];
    "58_max_price"?: number;
    "58_limit"?: number;
    anjuke_keywords?: string[];
    anjuke_max_price?: number;
    anjuke_limit?: number;
  };
  commute_tiers: {
    T1?: CommuteTierDef;
    T2?: CommuteTierDef;
    T3?: CommuteTierDef;
  };
  paths: {
    workspace_dir: string;
    state_file: string;
    tracker_file: string;
    risk_dir: string;
  };
}

export interface ListingRecord {
  key: string;
  id: string;
  platform: string;
  rent_type: RentType;
  verified_rent_type?: RentType;
  title: string;
  community: string;
  district: string;
  url: string;
  canonical_url: string;
  area_sqm: number | null;
  layout: string;
  floor: string;
  orientation: string;
  metro_info: string;
  price_rmb: number | null;
  verified_price_rmb?: number;
  price_band: string;
  price_note: string;
  promo_text: string;
  promo_months: number | null;
  promo_discount_pct: number | null;
  promo_discount_rmb: number | null;
  service_fee_rate: number;
  service_fee_rmb: number | null;
  promo_monthly_save_rmb: number | null;
  est_total_low: number | null;
  est_total_high: number | null;
  budget_fit: string;
  commute_tier: CommuteTier;
  commute_label: string;
  walk_meters: number | null;
  pet_policy: PetPolicy;
  move_in_hint: string;
  bedroom_bucket: BedroomBucket;
  tags: string[];
  risk_flags: string[];
  highlights: string[];
  posted_at: string;
  query_tags: string[];
  fetched_at: string;
  first_seen_at?: string;
  status: ListingStatus;
  note: string;
  score: number;
  repost_count?: number;
  cross_platform?: string[];
}

export interface PlatformRunLog {
  platform: string;
  status: string;
  queries: number;
  raw_hits: number;
  message: string;
}

export interface RiskReportMeta {
  slug: string;
  query: string;
  count: number | null;
  updated_at: string;
}

export interface RentState {
  listings: Record<string, ListingRecord>;
  last_scan_at: string | null;
  last_run_platforms: PlatformRunLog[];
  risk_reports: RiskReportMeta[];
}

export interface DaemonStatus {
  running: boolean;
  bridge?: string;
  protocol_version?: number;
  port?: number;
  addr?: string;
  version?: string;
  extension_connected?: boolean;
  extension_id?: string;
  extension_version?: string;
  tab_id_arg?: boolean;
  uptime_seconds?: number;
  error?: string;
}
