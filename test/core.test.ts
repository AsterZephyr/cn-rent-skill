import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  classifyCommute,
  collapseReposts,
  computeBudget,
  createEmptyState,
  detectMoveInHint,
  detectPetPolicy,
  extractFlags,
  loadConfig,
  mergeRecords,
  normalizeDouban,
  normalizeExternal,
  normalizeWellcee,
  normalizeZiroom,
  parseDoubanPrice,
  parsePromo,
  updateManualFields,
} from "../src/core.js";
import { runInit } from "../src/init.js";
import { renderTrackerMd } from "../src/render.js";
import type { RentConfig } from "../src/types.js";

function makeTestConfig(overrides: Partial<RentConfig> = {}): RentConfig {
  return {
    profile: {
      name: "上海测试片区追踪表",
      city_name: "上海",
      city_code: "sh",
      city_slug: "shanghai",
      commute_anchor: "人民广场站",
      target_area: "市中心",
    },
    preferences: {
      whole_only: true,
      prefer_one_bedroom: true,
      has_pet: true,
      pet_type: "猫",
      pet_count: 1,
      target_move_in: "2026-09-30",
    },
    budget: {
      max_pure_rent_rmb: 5000,
      target_total_low_rmb: 5400,
      max_total_monthly_rmb: 5600,
      est_utilities_low_rmb: 180,
      est_utilities_high_rmb: 320,
      non_ziroom_utilities_low_rmb: 150,
      non_ziroom_utilities_high_rmb: 300,
      ziroom_whole_service_fee_rate: 0.08,
      ziroom_share_service_fee_rate: 0.1,
      lease_months_for_amortization: 12,
      bait_whole_min_rmb: 2800,
      bait_whole_min_unit_rmb: 65,
      bait_share_min_rmb: 1400,
    },
    scan: {
      bridge_url: "http://127.0.0.1:17890",
      delay_ms: 0,
      enabled_platforms: ["ziroom", "wellcee", "douban"],
      ziroom_queries: [],
      wellcee_queries: [],
      douban_group: "146409",
      douban_keywords: ["徐家汇"],
    },
    commute_tiers: {
      T1: {
        label: "T1 直达",
        stations: ["人民广场", "世纪", "静安寺"],
        aliases: ["南京东路"],
      },
      T2: {
        label: "T2 1换乘",
        stations: ["世纪公园", "徐家汇"],
        aliases: ["漕河泾"],
      },
      T3: {
        label: "T3 延伸",
        stations: ["中山公园", "虹桥路"],
      },
    },
    paths: {
      workspace_dir: ".",
      state_file: "./state.json",
      tracker_file: "./tracker.md",
      risk_dir: "./risk-reports",
    },
    ...overrides,
  };
}

describe("parsePromo", () => {
  it("parses two-digit and one-digit Chinese discounts correctly", () => {
    assert.equal(parsePromo("年签租金97折").promo_discount_pct, 0.97);
    assert.equal(parsePromo("限时租金9.5折").promo_discount_pct, 0.95);
    assert.equal(parsePromo("租金9折").promo_discount_pct, 0.9);
  });

  it("parses free months and flat RMB discounts", () => {
    const p1 = parsePromo("签约立减0.6个月租金");
    assert.equal(p1.promo_months, 0.6);
    const p2 = parsePromo("3日签约限时立减｜优惠￥3036");
    assert.equal(p2.promo_discount_rmb, 3036);
  });
});

describe("parseDoubanPrice", () => {
  it("supports k and w shorthand", () => {
    assert.equal(parseDoubanPrice("徐家汇一室户转租 3.7k 随时看"), 3700);
    assert.equal(parseDoubanPrice("静安寺两房整租 1.2w 押一付一"), 12000);
  });

  it("masks years, lane numbers, street numbers, and distances", () => {
    assert.equal(parseDoubanPrice("2026年8月起租 南京西路1234弄 距地铁1500米"), null);
    assert.equal(parseDoubanPrice("2026年转租 1288弄 整租月租5200元 朝南"), 5200);
    assert.equal(parseDoubanPrice("静安寺 2025号 独卫 4600/月"), 4600);
  });
});

describe("classifyCommute", () => {
  it("prefers longest matching token across tiers", () => {
    const cfg = makeTestConfig();
    const res = classifyCommute("距2号线-世纪公园站步行约420米", cfg);
    assert.equal(res.tier, "T2");
    assert.equal(res.walkMeters, 420);
  });

  it("strips university hospital false positives", () => {
    const cfg = makeTestConfig({
      commute_tiers: {
        T1: { label: "T1", stations: ["交通大学"] },
      },
    });
    const res = classifyCommute("靠近上海交通大学附属第六人民医院 步梯3楼", cfg);
    assert.equal(res.tier, "T4");
  });

  it("prioritizes explicit metro station mentions over broad text", () => {
    const cfg = makeTestConfig();
    const res = classifyCommute("近人民广场商圈 距3号线-中山公园站600m", cfg);
    assert.equal(res.tier, "T3");
    assert.equal(res.walkMeters, 600);
  });

  it("returns T4 when station is not configured (no hardcoded anchors)", () => {
    const cfg = makeTestConfig({ commute_tiers: {} });
    const res = classifyCommute("距1号线-人民广场站200m", cfg);
    assert.equal(res.tier, "T4");
  });
});

describe("computeBudget", () => {
  it("applies Ziroom 8% whole and 10% share service fees", () => {
    const cfg = makeTestConfig();
    const whole = computeBudget("ziroom", "whole", 5000, "", parsePromo(""), cfg);
    assert.equal(whole.service_fee_rate, 0.08);
    assert.equal(whole.service_fee_rmb, 400);
    assert.equal(whole.est_total_low, 5580);
    assert.equal(whole.est_total_high, 5720);
    assert.equal(whole.budget_fit, "符合预算");

    const share = computeBudget("ziroom", "share", 3000, "", parsePromo(""), cfg);
    assert.equal(share.service_fee_rate, 0.1);
    assert.equal(share.service_fee_rmb, 300);
    assert.equal(share.budget_fit, "舒适达标");
  });

  it("never fabricates digits when price_rmb is null and classifies price bands dynamically", () => {
    const cfg = makeTestConfig();
    const safe = computeBudget("ziroom", "whole", null, "4000-5000", parsePromo(""), cfg);
    assert.equal(safe.est_total_low, null);
    assert.equal(safe.service_fee_rmb, null);
    assert.equal(safe.budget_fit, "档位稳妥(待看标价)");

    const edge = computeBudget("ziroom", "whole", null, "4500-5500", parsePromo(""), cfg);
    assert.equal(edge.budget_fit, "档位踩线(待看标价)");

    const over = computeBudget("ziroom", "whole", null, "6000+", parsePromo(""), cfg);
    assert.equal(over.budget_fit, "大概率超预算");
  });
});

describe("policies, move-in hints, and flags", () => {
  it("detects pet policy with forbidden overriding allowed", () => {
    assert.equal(detectPetPolicy("宠物友好 可养猫"), "allowed");
    assert.equal(detectPetPolicy("Pet Friendly balcony"), "allowed");
    assert.equal(detectPetPolicy("原本宠物友好 但现房东不可养猫"), "forbidden");
    assert.equal(detectPetPolicy("朝南一室一厅 民水民电"), "unknown");
  });

  it("detects generalized move-in hint based on target_move_in", () => {
    assert.equal(detectMoveInHint("9月底空出可搬", "2026-09-30"), "9月底");
    assert.equal(detectMoveInHint("九月中旬起租", "2026-09-30"), "9月中");
    assert.equal(detectMoveInHint("支持可预租", "2026-09-30"), "可预租");
    assert.equal(detectMoveInHint("空房随时入住", ""), "随时入住");
  });

  it("normalizes Wellcee English tags and flags bait prices and tiny area", () => {
    const cfg = makeTestConfig();
    const { riskFlags, highlights } = extractFlags({
      title: "整租一室",
      floor: "6/6",
      orientation: "朝北",
      tags: [
        "Private Bathroom",
        "Low-rate utilities",
        "Sublet",
        "Short Lease Allowed",
        "Pet Friendly",
        "Cooking Allowed",
        "South-Facing",
        "Balcony",
      ],
      promoText: "",
      platform: "anjuke",
      rentType: "whole",
      priceRmb: 2200,
      areaSqm: 7,
      commuteTier: "T1",
      config: cfg,
    });
    assert.ok(highlights.includes("独卫"));
    assert.ok(highlights.includes("民水民电"));
    assert.ok(highlights.includes("个人转租"));
    assert.ok(highlights.includes("可短租"));
    assert.ok(highlights.includes("宠物友好"));
    assert.ok(highlights.includes("可做饭"));
    assert.ok(highlights.includes("朝南/南北"));
    assert.ok(highlights.includes("独立阳台"));
    assert.ok(riskFlags.some((r) => r.includes("顶楼")));
    assert.ok(riskFlags.some((r) => r.includes("步梯高楼层")));
    assert.ok(riskFlags.some((r) => r.includes("面积极小")));
    assert.ok(riskFlags.some((r) => r.includes("疑似低价引流")));
  });
});

describe("mergeRecords, collapseReposts, and renderTrackerMd", () => {
  it("preserves manual status, verified price, rent type, note, and unions query tags", () => {
    const cfg = makeTestConfig();
    const first = normalizeZiroom(
      {
        id: "9001",
        title: "自如整租·示范小区1居",
        url: "https://sh.ziroom.com/x/9001.html",
        rent_type: "unknown",
        area_sqm: 34,
        floor: "3/6",
        orientation: "朝南",
        metro_info: "距2号线-静安寺站步行约350米",
        promo_tag: "",
        promo_text: "",
        tags: ["非首次出租"],
        price_band: "4000-5000",
        price_rmb: null,
        price_note: "sprite",
      },
      cfg,
      "q1",
      "2026-08-01 10:00:00",
    );
    const state = createEmptyState();
    state.listings[first.key] = updateManualFields(first, cfg, {
      status: "重点",
      verifiedPriceRmb: 4800,
      rentType: "whole",
      note: "管家确认可养猫",
    });

    const second = normalizeZiroom(
      {
        id: "9001",
        title: "自如整租·示范小区1居",
        url: "https://sh.ziroom.com/x/9001.html",
        rent_type: "unknown",
        area_sqm: 34,
        floor: "3/6",
        orientation: "朝南",
        metro_info: "距2号线-静安寺站步行约350米",
        promo_tag: "",
        promo_text: "",
        tags: ["非首次出租"],
        price_band: "4000-5000",
        price_rmb: null,
        price_note: "sprite",
      },
      cfg,
      "q2",
      "2026-08-02 10:00:00",
    );

    const { merged, stats } = mergeRecords(state, [second], cfg);
    assert.equal(stats.updated, 1);
    const saved = merged["ziroom:9001"]!;
    assert.equal(saved.status, "重点");
    assert.equal(saved.verified_price_rmb, 4800);
    assert.equal(saved.price_rmb, 4800);
    assert.equal(saved.rent_type, "whole");
    assert.equal(saved.pet_policy, "allowed");
    assert.equal(saved.note, "管家确认可养猫");
    assert.deepEqual(saved.query_tags, ["q1", "q2"]);
  });

  it("collapses 58/Anjuke shared numeric listing IDs and spam reposts", () => {
    const cfg = makeTestConfig();
    const r58 = normalizeExternal(
      "58",
      {
        id: "12345678901234",
        title: "整租 静安寺一室户 精装",
        url: "https://sh.58.com/zufang/12345678901234x.shtml",
        rent_monthly: 4900,
        area_sqm: 35,
        district: "静安",
        tags: ["整租", "2号线"],
      },
      cfg,
      "58:静安寺",
      "2026-08-01 10:00:00",
    );
    const rAjk = normalizeExternal(
      "anjuke",
      {
        id: "12345678901234",
        title: "整租 静安寺一室户 精装",
        url: "https://sh.zu.anjuke.com/fangyuan/12345678901234",
        rent_monthly: 4900,
        area_sqm: 35,
        district: "静安",
        tags: ["整租", "2号线"],
      },
      cfg,
      "anjuke:静安寺",
      "2026-08-01 10:05:00",
    );
    rAjk.status = "重点";

    const d1 = normalizeDouban(
      { id: "1", title: "【转租】徐家汇一室户4800元朝南", url: "https://www.douban.com/group/topic/1/", replies: 0, time: "2026-08-01" },
      cfg,
      "db",
      "2026-08-01 10:00:00",
    );
    const d2 = normalizeDouban(
      { id: "2", title: "转租 徐家汇一室户4800元朝南!", url: "https://www.douban.com/group/topic/2/", replies: 2, time: "2026-08-03" },
      cfg,
      "db",
      "2026-08-03 10:00:00",
    );

    const out = collapseReposts([r58, rAjk, d1, d2]);
    assert.equal(out.length, 2);
    const shared = out.find((x) => x.id === "12345678901234")!;
    assert.equal(shared.platform, "anjuke");
    assert.equal(shared.repost_count, 2);
    assert.deepEqual(shared.cross_platform, ["58"]);

    const db = out.find((x) => x.platform === "douban")!;
    assert.equal(db.id, "2");
    assert.equal(db.repost_count, 2);
  });

  it("renders tracker.md hiding shared listings when whole_only=true and contains no em/en-dashes", () => {
    const tmp = mkdtempSync(join(tmpdir(), "cn-rent-render-"));
    try {
      const riskDir = join(tmp, "risk-reports");
      const cfg = makeTestConfig({
        paths: {
          workspace_dir: tmp,
          state_file: join(tmp, "state.json"),
          tracker_file: join(tmp, "tracker.md"),
          risk_dir: riskDir,
        },
      });
      const whole = normalizeWellcee(
        {
          id: "w1",
          url: "https://www.wellcee.com/rent-apartment/w1",
          price_rmb: 4800,
          district: "徐汇",
          community: "徐家汇花园",
          poster_name: "Alice",
          poster_role: "",
          last_login: "2026-08-01",
          category: "整租",
          tags: ["Pet Friendly"],
        },
        cfg,
        "wc",
        "2026-08-01 10:00:00",
        "whole",
      );
      const share = normalizeWellcee(
        {
          id: "w2",
          url: "https://www.wellcee.com/rent-apartment/w2",
          price_rmb: 2800,
          district: "静安",
          community: "静安寺次卧",
          poster_name: "Bob",
          poster_role: "",
          last_login: "2026-08-01",
          category: "合租",
          tags: [],
        },
        cfg,
        "wc",
        "2026-08-01 10:00:00",
        "share",
      );
      const state = createEmptyState();
      state.last_scan_at = "2026-08-01 10:00:00";
      state.listings[whole.key] = whole;
      state.listings[share.key] = share;
      state.risk_reports = [{ slug: "sample-note", query: "示范小区", count: null, updated_at: "2026-08-01" }];

      const md = renderTrackerMd(state, cfg);
      assert.ok(md.includes("徐家汇花园"));
      assert.ok(!md.includes("静安寺次卧"));
      assert.ok(md.includes("已过滤合租 1 条"));
      assert.ok(md.includes("，公开信息汇总"));
      assert.ok(!md.includes("\u2014"));
      assert.ok(!md.includes("\u2013"));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("runInit and loadConfig", () => {
  it("generates preset workspace non-interactively and resolves relative paths", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "cn-rent-init-"));
    try {
      const ws = join(tmp, "ws");
      const res = await runInit({
        preset: "hangzhou",
        dir: ws,
        anchor: "凤起路站",
        keywords: "凤起路,武林广场",
        maxRent: 3800,
        maxTotal: 4200,
        wholeOnly: true,
        hasPet: true,
        petType: "猫",
        yes: true,
      });
      assert.ok(existsSync(res.configPath));
      assert.ok(existsSync(res.checklistPath));
      const loaded = loadConfig(res.configPath);
      assert.equal(loaded.profile.city_code, "hz");
      assert.equal(loaded.budget.max_pure_rent_rmb, 3800);
      assert.equal(loaded.budget.max_total_monthly_rmb, 4200);
      assert.equal(loaded.preferences.has_pet, true);
      assert.equal(loaded.paths.state_file, join(ws, "state.json"));
      assert.equal(loaded.paths.tracker_file, join(ws, "tracker.md"));

      await assert.rejects(
        () => runInit({ preset: "hangzhou", dir: ws, yes: true }),
        /already exists/,
      );

      writeFileSync(res.configPath, "{}", "utf-8");
      await runInit({ preset: "shanghai", dir: ws, yes: true, force: true });
      const reloaded = loadConfig(res.configPath);
      assert.equal(reloaded.profile.city_code, "sh");
      assert.equal(reloaded.scan.douban_group, "146409");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
