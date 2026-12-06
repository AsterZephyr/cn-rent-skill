# cn-rent-skill

[![CI](https://github.com/AsterZephyr/cn-rent-skill/actions/workflows/ci.yml/badge.svg)](https://github.com/AsterZephyr/cn-rent-skill/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

[中文](./README.md) | English

Apartment hunting in Chinese cities means bouncing between Ziroom, Wellcee, and Douban rental groups every night. Every site uses different filters, the same apartment gets reposted dozens of times, listed rents hide service fees and utilities, and bait listings sit right next to real ones.

`cn-rent-skill` hands that busywork to your AI assistant (or runs straight from your terminal as `cn-rent`).

Give Claude Code or Codex your commute station, budget, and preferences (such as whole-unit only or pet-friendly). It uses its own **bundled, open-source Manifest V3 browser extension** to read live pages in your Chrome or Edge browser, groups listings by commute tier, calculates **all-in monthly cost** (service fees, promo discounts, and estimated utilities), flags risks (top floor, ground floor, north-facing, tiny partitions, bait pricing), collapses duplicate reposts, and outputs one clean Markdown table (`tracker.md`) that works in Obsidian or any Markdown editor.

No closed-source third-party browser daemon required. Everything needed for the three built-in platforms lives inside this repository.

## Supported Platforms

| Platform | Extra Install | Login Needed | Notes |
|:---|:---:|:---:|:---|
| Ziroom | Built-in | No | Prices render as images; filters by official price bands without OCR so you verify exact rent on the original link |
| Wellcee | Built-in | No | Plain-text monthly rents; normalizes English amenity tags |
| Douban groups | Built-in | Detail only | Extracts rent conservatively from post titles (ignoring years, lane numbers, and distances) |
| Xiaohongshu | Optional 3rd-party CLI | Yes | Community risk search via `xiaohongshu-cli` (uses its own upstream bridge) |
| 58.com / Anjuke | Optional 3rd-party CLI | No | Via `better-world-ai/x-cli`; deduplicates shared 12-digit listing IDs across both sites |

Ships with starter presets for **Shanghai, Beijing, Shenzhen, and Hangzhou** (edit `config.json` for any other city). The Shanghai preset includes verified public Douban group `146409`; other presets leave `douban_group` blank until you add your local group ID.

## How It Looks in Practice

Once installed, talk to your AI assistant directly:

```text
> Help me find a whole 1BR near Jing'an Temple or Xujiahui in Shanghai. I commute to People's Square, pure rent <= 5000 RMB, all-in <= 5600 RMB, with one cat.
```

On the first run, the agent checks whether the local bridge and browser extension are connected and walks you through any missing step. When scanning finishes, you get `tracker.md` plus a viewing and contract `checklist.md`.

Sample `tracker.md` preview (illustrative mock data):

| Status | Platform | Listing | Spec | Commute | Listed Rent | Est. All-In | Highlights / Risks | Note |
|:---|:---:|:---|:---|:---|:---|:---|:---|:---|
| 重点 | Ziroom | Demo Apt 1BR | 34㎡ / 3/6F / South | **T1** Jing'an ~350m | 4800(实) | 5364~5504 | South-facing, pet-friendly | Agent confirmed cat OK |
| 新发现 | Wellcee | Xuhui Garden | - | **T2** Xuhui | 4800 | 4950~5100 | Pet-friendly, residential utilities | 2026-08-01 |
| 新发现 | Ziroom | Example Lane 1BR | 30㎡ / 6/6F / South | **T1** Xinzha ~480m | 4000-5000 band | Rent+8%+util | Risk: top floor, walk-up | Open link to verify |

After opening a link or visiting in person, save the real rent, status, and notes. Edits are stored in `state.json` and preserved across future scans, automatically recalculating all-in cost and ranking.

## Setup

### Requirements

**Node.js 20+** and **Chrome or Edge** (other Chromium browsers such as Ego Lite also work). No Python, Go, Playwright, or `npm install` needed.

**Why a browser extension?** Ziroom, Wellcee, and Douban have no public rental APIs. The bundled [`extension/`](./extension/) is a minimal, auditable Manifest V3 extension: it requests access **only to 3 rental domains** (`*.ziroom.com`, `www.wellcee.com`, `www.douban.com`), no `<all_urls>`, no `debugger` (no yellow debugging banner), no arbitrary `eval`, and a browser-enforced CSP restricting connections strictly to `127.0.0.1`.

### Step 1: Get `cn-rent-skill` (pick one)

**With an AI coding agent (recommended: Claude Code, Codex, etc.)**

```bash
npx skills add AsterZephyr/cn-rent-skill
```

Open Chrome or Edge, then ask your agent to help you find an apartment. First-time use still requires the one-time extension load and token pairing in Step 2 below; the agent starts the local bridge and walks you through it.

**Directly from the terminal**

```bash
git clone https://github.com/AsterZephyr/cn-rent-skill.git
cd cn-rent-skill
```

Run `npm link` inside the repo if you want the shorter global `cn-rent` command.

### Step 2: Start the Local Bridge and Load `extension/` (once)

1. Start the built-in localhost bridge (listens on `127.0.0.1:17890`, creates a random pairing token, and prints the extension folder path):

   ```bash
   node dist/cli.js bridge start
   ```

2. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, click **Load unpacked**, and pick the printed `extension/` folder.
3. Click the **cn-rent Local Bridge** toolbar icon, paste the pairing token, and click **Save & Connect** until the pill turns green.

### Step 3: Initialize and Scan

```bash
# 1. Confirm bridge and extension are paired (expect running=true ext_connected=true)
node dist/cli.js doctor --fast

# 2. Generate a workspace config interactively (shanghai / beijing / shenzhen / hangzhou)
node dist/cli.js init --preset shanghai --dir ./rent-workspace

# 3. Scan platforms and generate ./rent-workspace/tracker.md
node dist/cli.js scan
```

## Everyday Commands

> If you did not run `npm link`, replace `cn-rent` below with `node dist/cli.js`.

```bash
cn-rent scan                                                        # Scan platforms and refresh tracker.md
cn-rent status ziroom:9001 重点 --price 4800 --note "cat allowed"   # Save verified rent, status, and note
cn-rent report --recompute                                          # Recalculate scores after editing config.json
cn-rent bridge stop                                                 # Stop the background local bridge
```

Only tabs opened by `cn-rent` are touched or closed automatically after each scan (default 2.5s delay between queries). Full CLI flags, token rotation, and scoring weights live in [references/cli-and-scoring.md](./references/cli-and-scoring.md).

## Boundaries

- **Read-only**: Never logs in, posts, comments, messages landlords, or books viewings.
- **No CAPTCHA bypass**: Stops and asks you to complete any anti-bot verification manually in your browser.
- **No Ziroom price scraping**: Ziroom renders price digits as CSS sprite images. This tool never runs OCR or guesses digits; filter by band first, then check the real link and save the verified rent with `status --price`.
- **Zero telemetry, local auth**: Zero external network calls. Local HTTP/WebSocket endpoints require a per-install random Bearer token (`0600`) and block cross-origin webpage requests (`Origin` check).

## Docs & Credits

- Browser extension setup & permission table: [references/setup-browser.md](./references/setup-browser.md)
- Optional 3rd-party CLIs (Xiaohongshu / 58 / Anjuke): [references/setup-optional.md](./references/setup-optional.md)
- Troubleshooting: [references/troubleshooting.md](./references/troubleshooting.md)
- Full CLI & scoring reference: [references/cli-and-scoring.md](./references/cli-and-scoring.md)
- Local development check: `npm install && bash scripts/verify.sh`

Optional external integrations support [better-world-ai/x-cli](https://github.com/better-world-ai/x-cli) (MIT) and [xpzouying/homebrew-agent-cli](https://github.com/xpzouying/homebrew-agent-cli).

For personal, low-frequency apartment hunting only. Respect each website's Terms of Service and verify listing details, fees, and pet clauses against official pages and your lease contract. [MIT License](./LICENSE).
