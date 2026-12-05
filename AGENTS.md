# Repository Guidelines (`cn-rent-skill`)

## Overview

`cn-rent-skill` is a pure TypeScript (ESM, Node.js >= 20, **zero runtime dependencies**) read-only Chinese rental search CLI (`cn-rent`) and Agent Skill.

- Source code lives in `src/`.
- Prebuilt output is committed in `dist/` so skill users (`npx skills add AsterZephyr/cn-rent-skill`) can run `node dist/cli.js` immediately with zero `npm install`, zero Go, and zero Python.
- Built-in adapters: `ziroom`, `wellcee`, `douban` (communicating with the local Kimi Browser Extension daemon `kimi-webbridge` over `http://127.0.0.1:10086`).
- Optional external CLIs: `xiaohongshu-cli`, `58-cli`, `anjuke-cli` (invoked only if found in PATH / standard install paths).

## End-User Onboarding Flow

When a user asks to search for apartments or set up this tool, follow `SKILL.md`:

1. Run `node dist/cli.js doctor --fast --json` first.
2. Branch cleanly on missing Node >= 20, `kimi-webbridge` daemon, browser extension (`references/setup-browser.md`), or `config.json`.
3. Run `node dist/cli.js init --preset <city> --dir ./rent-workspace ... --yes` to generate a workspace.
4. Run `node dist/cli.js scan` and report the generated `tracker.md` highlights.

## Engineering Rules

- **Zero runtime dependencies**: Do not add packages to `dependencies` in `package.json`. Use Node.js built-in modules (`node:*`) and native `fetch`.
- **Keep `dist/` in sync**: After any edit in `src/`, run `npm run build` (CI checks `git diff --exit-code dist`).
- **Verify before finishing**: Run `bash scripts/verify.sh`, which checks TypeScript types, builds `dist/`, runs `node --test`, executes CLI smoke tests, and runs `scripts/privacy-check.sh`.
- **Hard safety boundaries**:
  - Strictly read-only: no auto-login, posting, messaging, or form submission.
  - Never bypass CAPTCHAs or anti-bot checks; always surface `captcha_required` / `login_required` to the user.
  - Never decode Ziroom CSS price sprites or run OCR; keep `price_rmb: null` until manually verified via `cn-rent status --price`.
  - Never commit real scraped state files (`state.json`, `tracker.md`, `rent-workspace/`, `live_sample.json`), personal paths, personal search criteria, or credentials.
- **No fabricated city metadata**: Keep unverified Douban group IDs blank (`""`) in presets.
- **Prose hygiene**: Do not use em-dashes (`U+2014`), en-dashes (`U+2013`), or emojis in code, comments, or documentation.
