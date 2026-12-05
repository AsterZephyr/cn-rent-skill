import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { expandHome } from "./core.js";
import { RentConfig, RentError, ZiroomQuery } from "./types.js";

export const AVAILABLE_PRESETS = ["shanghai", "beijing", "shenzhen", "hangzhou"] as const;
export type PresetName = (typeof AVAILABLE_PRESETS)[number];

export interface InitOptions {
  preset?: string;
  dir?: string;
  anchor?: string;
  area?: string;
  keywords?: string;
  districts?: string;
  maxRent?: number;
  maxTotal?: number;
  wholeOnly?: boolean;
  allowShare?: boolean;
  hasPet?: boolean;
  petType?: string;
  moveIn?: string;
  doubanGroup?: string;
  force?: boolean;
  yes?: boolean;
}

export interface InitResult {
  workspaceDir: string;
  configPath: string;
  checklistPath: string;
  preset: PresetName;
  config: RentConfig;
}

export function findPackageRoot(): string {
  let cur = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i += 1) {
    if (existsSync(join(cur, "package.json")) && existsSync(join(cur, "presets"))) {
      return cur;
    }
    cur = dirname(cur);
  }
  throw new RentError("invalid_args", "unable to locate package root (presets/ missing)");
}

export function loadPresetConfig(preset: string): { preset: PresetName; config: RentConfig } {
  const norm = preset.trim().toLowerCase() as PresetName;
  if (!AVAILABLE_PRESETS.includes(norm)) {
    throw new RentError(
      "invalid_args",
      `unknown preset "${preset}"; available: ${AVAILABLE_PRESETS.join(", ")}`,
    );
  }
  const root = findPackageRoot();
  const filePath = join(root, "presets", `${norm}.example.json`);
  const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as RentConfig;
  return { preset: norm, config: parsed };
}

function splitCsv(raw: string): string[] {
  return raw
    .split(/[,，、]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function suggestZiroomBand(maxRent: number): string {
  if (maxRent <= 2000) return "2000以下";
  if (maxRent <= 3000) return "2000-3000";
  if (maxRent <= 4000) return "3000-4000";
  if (maxRent <= 5000) return "4000-5000";
  if (maxRent <= 6000) return "5000-6000";
  if (maxRent <= 8000) return "6000-8000";
  return "";
}

function parseBoolAnswer(answer: string, fallback: boolean): boolean {
  const norm = answer.trim().toLowerCase();
  if (!norm) return fallback;
  if (["y", "yes", "1", "true", "是", "要"].includes(norm)) return true;
  if (["n", "no", "0", "false", "否", "不要"].includes(norm)) return false;
  return fallback;
}

export async function runInit(opts: InitOptions): Promise<InitResult> {
  const isInteractive = Boolean(!opts.yes && process.stdin.isTTY && process.stdout.isTTY);
  const rl = isInteractive
    ? createInterface({ input: process.stdin, output: process.stdout })
    : null;

  const ask = async (label: string, fallback: string): Promise<string> => {
    if (!rl) return fallback;
    const raw = (await rl.question(`${label} [${fallback}]: `)).trim();
    return raw || fallback;
  };

  try {
    let presetInput = opts.preset;
    if (!presetInput) {
      presetInput = rl
        ? await ask(`选择城市预设 (${AVAILABLE_PRESETS.join("/")})`, "shanghai")
        : "shanghai";
    }
    const { preset, config } = loadPresetConfig(presetInput);

    const dirInput =
      opts.dir ?? (rl ? await ask("工作区输出目录", "./rent-workspace") : "./rent-workspace");
    const workspaceDir = resolve(expandHome(dirInput));
    const configPath = join(workspaceDir, "config.json");
    const checklistPath = join(workspaceDir, "checklist.md");

    if (existsSync(configPath) && !opts.force) {
      throw new RentError(
        "invalid_args",
        `config already exists at ${configPath} (pass --force to overwrite)`,
      );
    }

    const anchor =
      opts.anchor ?? (rl ? await ask("通勤锚点（地铁站或商圈）", config.profile.commute_anchor) : config.profile.commute_anchor);
    const area =
      opts.area ?? (rl ? await ask("目标居住片区", config.profile.target_area) : config.profile.target_area);

    const maxRentRaw =
      opts.maxRent !== undefined
        ? opts.maxRent
        : Number.parseInt(
            await ask("纯房租上限（元/月）", String(config.budget.max_pure_rent_rmb)),
            10,
          );
    const maxRent = Number.isFinite(maxRentRaw) && maxRentRaw > 0 ? Math.round(maxRentRaw) : config.budget.max_pure_rent_rmb;

    const defaultMaxTotal = Math.max(maxRent + 400, config.budget.max_total_monthly_rmb);
    const maxTotalRaw =
      opts.maxTotal !== undefined
        ? opts.maxTotal
        : Number.parseInt(await ask("全包预算上限（含服务费水电，元/月）", String(defaultMaxTotal)), 10);
    const maxTotal = Number.isFinite(maxTotalRaw) && maxTotalRaw >= maxRent ? Math.round(maxTotalRaw) : maxRent + 400;

    let wholeOnly = config.preferences.whole_only;
    if (opts.wholeOnly) wholeOnly = true;
    else if (opts.allowShare) wholeOnly = false;
    else if (rl) {
      wholeOnly = parseBoolAnswer(
        await ask("是否仅看整租（y=仅整租 / n=整租合租都看）", wholeOnly ? "y" : "n"),
        wholeOnly,
      );
    }

    let hasPet = config.preferences.has_pet;
    if (opts.hasPet !== undefined) hasPet = opts.hasPet;
    else if (rl) {
      hasPet = parseBoolAnswer(await ask("是否携带宠物 (y/n)", hasPet ? "y" : "n"), hasPet);
    }

    let petType = opts.petType ?? config.preferences.pet_type;
    if (hasPet && !opts.petType && rl) {
      petType = await ask("宠物类型（如 猫 / 狗）", petType || "猫");
    }

    const moveIn =
      opts.moveIn ?? (rl ? await ask("目标入住日期（YYYY-MM-DD，可留空）", config.preferences.target_move_in || "") : config.preferences.target_move_in || "");

    const defaultKws = config.scan.douban_keywords.join(",");
    const kwInput =
      opts.keywords ?? (rl ? await ask("检索关键词（逗号分隔，2-4个）", defaultKws) : "");
    const customKws = kwInput ? splitCsv(kwInput) : [];

    const doubanGroup =
      opts.doubanGroup !== undefined
        ? opts.doubanGroup.trim()
        : rl
          ? await ask("豆瓣租房小组 ID（留空则扫描时跳过豆瓣）", config.scan.douban_group || "")
          : config.scan.douban_group;

    config.profile.commute_anchor = anchor;
    config.profile.target_area = area;
    config.profile.name = `${config.profile.city_name}${area}候选房源追踪表`;

    config.preferences.whole_only = wholeOnly;
    config.preferences.has_pet = hasPet;
    if (hasPet) {
      config.preferences.pet_type = petType || "猫";
      config.preferences.pet_count = config.preferences.pet_count ?? 1;
    } else {
      delete config.preferences.pet_type;
      delete config.preferences.pet_count;
    }
    config.preferences.target_move_in = moveIn.trim();

    config.budget.max_pure_rent_rmb = maxRent;
    config.budget.max_total_monthly_rmb = maxTotal;
    config.budget.target_total_low_rmb = Math.max(maxRent, maxTotal - 200);
    config.budget.bait_whole_min_rmb = Math.round(maxRent * 0.55);
    config.budget.bait_share_min_rmb = Math.round(maxRent * 0.28);

    const zType: "whole" | "all" = wholeOnly ? "whole" : "all";
    const band = suggestZiroomBand(maxRent);
    if (customKws.length > 0) {
      const zQueries: ZiroomQuery[] = customKws.map((kw) => ({
        type: zType,
        keyword: kw,
        ...(band ? { price: band } : {}),
        limit: 15,
      }));
      config.scan.ziroom_queries = zQueries;
      config.scan.douban_keywords = customKws;
      config.scan["58_keywords"] = customKws.slice(0, 2);
      config.scan.anjuke_keywords = customKws.slice(0, 2);
    } else {
      config.scan.ziroom_queries = config.scan.ziroom_queries.map((q) => ({
        ...q,
        type: wholeOnly ? "whole" : q.type,
        ...(band && opts.maxRent !== undefined ? { price: band } : {}),
      }));
    }

    if (opts.districts) {
      const ds = splitCsv(opts.districts);
      if (ds.length > 0) {
        config.scan.wellcee_queries = ds.map((district) => ({
          district,
          type: wholeOnly ? "whole" : "all",
          max_price: maxRent + 300,
          pages: 2,
          limit: 25,
        }));
      }
    } else {
      config.scan.wellcee_queries = config.scan.wellcee_queries.map((q) => ({
        ...q,
        type: wholeOnly ? "whole" : q.type,
        max_price: maxRent + 300,
      }));
    }

    config.scan.douban_group = doubanGroup;
    config.scan["58_max_price"] = maxRent + 200;
    config.scan.anjuke_max_price = maxRent + 200;

    if (opts.anchor && config.commute_tiers.T1) {
      const st = opts.anchor.replace(/站$/, "").trim();
      if (st && !config.commute_tiers.T1.stations.includes(st)) {
        config.commute_tiers.T1.stations = [st, ...config.commute_tiers.T1.stations];
      }
    }

    config.paths = {
      workspace_dir: ".",
      state_file: "./state.json",
      tracker_file: "./tracker.md",
      risk_dir: "./risk-reports",
    };

    mkdirSync(workspaceDir, { recursive: true });
    mkdirSync(join(workspaceDir, "risk-reports"), { recursive: true });
    writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf-8");

    const tplChecklist = join(findPackageRoot(), "templates", "checklist.md");
    if (existsSync(tplChecklist) && (!existsSync(checklistPath) || opts.force)) {
      copyFileSync(tplChecklist, checklistPath);
    }

    return {
      workspaceDir,
      configPath,
      checklistPath,
      preset,
      config,
    };
  } finally {
    rl?.close();
  }
}
