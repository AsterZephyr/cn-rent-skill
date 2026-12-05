<div align="center">

# cn-rent-skill

**Read-only Chinese rental search AI Skill and zero-dependency TypeScript CLI (`cn-rent`)**

[![CI](https://github.com/AsterZephyr/cn-rent-skill/actions/workflows/ci.yml/badge.svg)](https://github.com/AsterZephyr/cn-rent-skill/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict%20ESM-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Dependencies](https://img.shields.io/badge/runtime%20deps-0-brightgreen)](#why-pure-typescript-and-prebuilt-dist)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

[中文文档](./README.md) | [English](./README_EN.md) | [Browser Setup (ZH)](./references/setup-browser.md) | [Optional CLIs (ZH)](./references/setup-optional.md) | [Troubleshooting (ZH)](./references/troubleshooting.md)

</div>

> Stop juggling 30 browser tabs across Ziroom, Wellcee, and Douban rental groups, recalculating service fees by hand, and filtering out repost spam.

`cn-rent-skill` reads live listing pages through your own browser via **Kimi Browser Extension + `kimi-webbridge`** (no stored passwords, no headless browser). It runs deterministic **commute tiering, all-in monthly budget estimation, risk tagging, and repost/cross-platform deduplication** locally, then writes an **Obsidian-friendly `tracker.md`**.

---

## Why Pure TypeScript and Prebuilt `dist/`

If you already run `npx skills add`, you already have Node.js:

- **Zero runtime dependencies**: Uses only `node:*` built-ins and native `fetch`. No entries in `dependencies`.
- **Instant execution**: Compiled `dist/` is committed to the repository and drift-checked by CI (`git diff --exit-code dist`). No `npm install`, no Go, no Python, no Playwright, and no macOS unsigned-binary warnings.
- **3 built-in adapters**: **Ziroom (`ziroom`)**, **Wellcee (`wellcee`)**, and **Douban rental groups (`douban`)** work out of the box. **Xiaohongshu risk search (`xiaohongshu-cli`)** and **58.com / Anjuke (`better-world-ai/x-cli`)** are auto-detected if installed.
- **Guided setup for beginners**: [SKILL.md](./SKILL.md) includes a step-by-step onboarding state machine (`doctor` -> browser extension setup for **Ego Lite / Chrome / Edge** -> `init` -> `scan`).

---

## Pipeline

```text
Sources                        Local Processing (0 runtime deps)        Outputs (Obsidian-ready)
──────────────────────         ─────────────────────────────────        ─────────────────────────
Ziroom (built-in TS)  ──┐
Wellcee (built-in TS) ──┼──► 1. Reuse browser tabs via WebBridge
Douban (built-in TS)  ──┤    2. Commute tiers (T1-T4, longest match) ─► state.json (keeps edits)
58 / Anjuke (optional)──┘    3. All-in budget + fee + promo math     ─► tracker.md (ranked table)
                             4. Risk flags + spam/ID deduplication   ─► checklist.md (viewing)
Xiaohongshu (optional)─────► 5. Community review / risk lookup       ─► risk-reports/*.md
```

---

## 3-Step Quick Start

### 1. Install

As an Agent Skill (Claude Code, Antigravity, Codex, etc.):

```bash
npx skills add AsterZephyr/cn-rent-skill
```

Or clone and run the CLI directly:

```bash
git clone https://github.com/AsterZephyr/cn-rent-skill.git
cd cn-rent-skill

# Runs directly without npm install
node dist/cli.js --help

# Optional: register global cn-rent binary
npm link
```

### 2. Connect Your Browser (~3 minutes)

See [references/setup-browser.md](./references/setup-browser.md) for full instructions, offline ZIP loading for Ego Lite / Chrome / Edge, and extension permission disclosure (`v2.0.40`).

```bash
# 1. Install and start local daemon (--no-skill avoids adding extra global skill files)
curl -fsSL https://cdn.kimi.com/webbridge/install.sh | bash -s -- --no-skill
~/.kimi-webbridge/bin/kimi-webbridge start

# 2. Install Kimi Browser Extension (dedicated Ego Lite or separate browser profile recommended)
#    Chrome Web Store: https://chromewebstore.google.com/detail/kimi/fldmhceldgbpfpkbgopacenieobmligc
#    Official ZIP:     https://kimi-web-img.kimi.ai/webbridge/latest/extension/kimi-webbridge-extension.zip

# 3. Verify connectivity (expect running=true ext_connected=true)
node dist/cli.js doctor --fast
```

### 3. Initialize a Workspace and Scan

```bash
# Interactive wizard
node dist/cli.js init --preset shanghai --dir ./rent-workspace

# Non-interactive one-liner
node dist/cli.js init --preset shanghai --dir ./rent-workspace \
  --anchor "人民广场站" --keywords "静安寺,徐家汇,中山公园" \
  --max-rent 5000 --max-total 5600 --whole-only --pet --pet-type 猫 --yes

# Scan enabled platforms and render tracker.md
node dist/cli.js scan --config ./rent-workspace/config.json
```

Config lookup order: `--config <path>` > `CN_RENT_CONFIG` > `./rent-workspace/config.json` > `~/.config/cn-rent/config.json`.

---

## Supported Platforms & Presets

| Platform | Integration | Login for Search | Login for Detail | Key Behavior |
|:---|:---:|:---:|:---:|:---|
| **Ziroom (`ziroom`)** | Built-in TS | No | No | Prices render as CSS sprites; **never OCR'd or decoded** (`price_rmb: null`). Filters by native price bands; backfill verified rent via `status --price`. |
| **Wellcee (`wellcee`)** | Built-in TS | No | No | Plain-text rents via Nuxt 3 hydration and listing API; normalizes English tags (`Private Bathroom`, `Pet Friendly`, `Low-rate utilities`, `Sublet`, etc.). |
| **Douban (`douban`)** | Built-in TS | No | **Yes** | Conservative regex extracts title rent (masks years, lane numbers, distances; supports `3.7k`/`1.2w`). Unauthenticated detail pages return `login_required`. |
| **Xiaohongshu (`risk`)** | Optional CLI | **Yes** | **Yes** | Community review/risk lookup via `xiaohongshu-cli`; `--save` links reports inside `tracker.md`. |
| **58 / Anjuke** | Optional CLI | No | No | Via `better-world-ai/x-cli`; local price filtering plus cross-platform deduplication on shared 12+ digit listing IDs (`58ajk-id:<id>`). |

Built-in city presets under `presets/`: `shanghai` (includes verified Douban group `146409`), `beijing`, `shenzhen`, and `hangzhou` (Douban group IDs outside Shanghai are intentionally left blank so unverified IDs are never shipped).

---

## CLI Commands

| Command | Purpose |
|:---|:---|
| `cn-rent doctor [--fast] [--json]` | Check Node.js version, config, WebBridge daemon/extension status, version match, and optional CLIs |
| `cn-rent init [flags]` | Generate `config.json` and `checklist.md` (interactive or `--yes`) |
| `cn-rent scan [--platforms auto\|...] [--delay-ms 2500] [--dry-run]` | Sequentially scan enabled platforms, merge into `state.json`, close tabs, render `tracker.md` |
| `cn-rent search <ziroom\|wellcee\|douban> [flags]` | Single-site read-only search returning `{ "ok": true, "data": ... }` |
| `cn-rent list douban --group <id> [--sort new\|default]` | Fetch latest Douban rental group posts as JSON |
| `cn-rent detail <url> [--close]` | Fetch single Ziroom, Wellcee, or Douban topic detail as JSON |
| `cn-rent risk <query> [--raw-query] [--limit 8] [--save]` | Query Xiaohongshu review notes via optional `xiaohongshu-cli` |
| `cn-rent status <key\|id\|url> <status> [--price N] [--rent-type ...] [--note "..."]` | Save manual status, verified price, rent type, and notes (preserved across future scans) |
| `cn-rent report [--recompute] [--top 12] [--out <path>]` | Recompute commute tiers, budgets, and scores after editing `config.json` and re-render `tracker.md` |
| `cn-rent close [--session all\|...]` | Close managed WebBridge browser tab groups |

---

## Honest Pricing, Scoring & Safety Boundaries

- **All-in monthly formula**: `rent + service_fee - amortized_promo + utility_range` (defaults: Ziroom `8%` whole / `10%` share; supports Chinese promo formats `97折`, `9.5折`, `0.6个月租金`, `优惠￥N`).
- **Strictly config-driven commute tiering**: Zero hardcoded personal stations. Longest token matches first, strips university-hospital false positives, and prioritizes explicit metro-station patterns (`距X号线-站名`).
- **Manual edits stay safe**: Re-running `cn-rent scan` preserves manual `status`, `verified_price_rmb`, `verified_rent_type`, `note`, and `first_seen_at`.
- **Hard boundaries**: Read-only, low-frequency (`delay_ms: 2500` default), no auto-login, no posting/messaging, no CAPTCHA bypass, and no OCR/sprite decoding. `cn-rent` talks only to localhost (`http://127.0.0.1:10086`).

---

## Development & Verification

```bash
npm install              # Installs devDependencies only (typescript, @types/node)
bash scripts/verify.sh   # typecheck + build + shebang + node --test + CLI smoke + privacy-check
```

## Attribution

- **Kimi WebBridge / Browser Extension**: <https://www.kimi.com/en/products/kimi-webbridge>
- **`better-world-ai/x-cli`** (MIT): <https://github.com/better-world-ai/x-cli> (optional `58-cli` / `anjuke-cli`)
- **`xpzouying/homebrew-agent-cli`**: <https://github.com/xpzouying/homebrew-agent-cli> (optional `xiaohongshu-cli`)

## Disclaimer

For personal, low-frequency, read-only apartment hunting and note organization only. Respect each target website's Terms of Service and applicable laws. Do not use this project for commercial scraping, automated posting, or bypassing anti-bot controls. Always verify listing accuracy, service fees, promotions, and pet clauses on the official page and in your signed lease contract.

## License

[MIT](./LICENSE) Copyright (c) 2026 AsterZephyr
