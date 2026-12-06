# Repository Guidelines (`cn-rent-skill`)

## Overview

`cn-rent-skill` is a pure TypeScript (ESM, Node.js >= 20, **zero runtime dependencies**) read-only Chinese rental search CLI (`cn-rent`), Agent Skill, and bundled open-source Manifest V3 browser extension (`extension/`).

- Source code lives in `src/`.
- Prebuilt CLI output is committed in `dist/` so users can run `node dist/cli.js` immediately with zero `npm install`, zero Go, and zero Python.
- Bundled MV3 extension lives in `extension/` (plain ESM JS, no build step required, auditable directly).
- Built-in local bridge (`cn-rent bridge`) uses a zero-dependency RFC 6455 WebSocket + HTTP server (`src/ws.ts`, `src/bridge-server.ts`) bound strictly to `127.0.0.1:17890` with random per-install Bearer token authentication and cross-origin `Origin` blocking.
- Built-in adapters: `ziroom`, `wellcee`, `douban` using strictly whitelisted, read-only extractor RPC calls (zero arbitrary `eval`).
- Optional external CLIs (`xiaohongshu-cli`, `58-cli`, `anjuke-cli`) are completely decoupled third-party integrations and are not enabled by default in presets.

## End-User Onboarding Flow

When a user asks to search for apartments or set up this tool, follow `SKILL.md`:

1. Run `node dist/cli.js doctor --fast --json` first.
2. Start the bundled local bridge (`node dist/cli.js bridge start`) if not running.
3. Walk the user through loading `extension/` in Chrome / Edge (`chrome://extensions`) and pasting the pairing token. Never leak or commit `bridge.token`.
4. Run `node dist/cli.js init --preset <city> --dir ./rent-workspace ... --yes` to generate a workspace.
5. Run `node dist/cli.js scan` and report the generated `tracker.md` highlights.

## Engineering Rules

- **Zero runtime dependencies**: Do not add packages to `dependencies` in `package.json`. Use `node:*` built-ins and native `fetch`.
- **Keep `dist/` in sync**: After any edit in `src/`, run `npm run build` (CI checks `git diff --exit-code dist`).
- **Keep extension extractors in sync**: `EXTRACTOR_NAMES` in `extension/extractors.js` must match `ALLOWED_EXTRACTORS` in `src/webbridge.ts` (enforced by `test/extension.test.ts`).
- **Keep manifest version in sync**: `extension/manifest.json` `version` must match `package.json` `version`.
- **Least-privilege extension invariant**: Never add `<all_urls>`, `debugger`, `webRequest`, `cookies`, `eval()`, `new Function()`, or external `connect-src` hosts to `extension/` (enforced by `scripts/privacy-check.sh` and `test/extension.test.ts`).
- **Verify before finishing**: Run `bash scripts/verify.sh`.
- **Hard safety boundaries**:
  - Strictly read-only: no auto-login, posting, messaging, or form submission.
  - Never bypass CAPTCHAs or anti-bot checks; surface `captcha_required` / `login_required` to the user.
  - Never decode Ziroom CSS price sprites or run OCR; keep `price_rmb: null` until manually verified via `cn-rent status --price`.
  - Never commit `state.json`, `tracker.md`, `rent-workspace/`, `live_sample.json`, `bridge.token`, personal paths, personal search criteria, or credentials.
- **No fabricated city metadata**: Keep unverified Douban group IDs blank (`""`) in presets.
- **Prose hygiene**: Do not use em-dashes (`U+2014`), en-dashes (`U+2013`), or emojis in code, comments, or documentation.
