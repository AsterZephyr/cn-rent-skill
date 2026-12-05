#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "[1/6] TypeScript typecheck..."
npm run typecheck

echo "[2/6] Build dist/..."
npm run build

echo "[3/6] Check dist/cli.js shebang..."
head -n 1 dist/cli.js | grep -qx '#!/usr/bin/env node'

echo "[4/6] Run unit tests (node --test)..."
./node_modules/.bin/tsc -p tsconfig.test.json
node --test .test-dist/test/*.test.js

echo "[5/6] Run CLI smoke tests..."
node dist/cli.js --help >/dev/null
node dist/cli.js --version >/dev/null
node dist/cli.js doctor --help >/dev/null
node dist/cli.js scan --help >/dev/null

# Verify unreachable daemon returns structured JSON error envelope and non-zero exit
set +e
ERR_OUT="$(node dist/cli.js search ziroom --daemon-url http://127.0.0.1:19999 --keyword 徐家汇 2>/dev/null)"
ERR_RC=$?
set -e
if [ "$ERR_RC" -eq 0 ]; then
  echo "expected non-zero exit for unreachable daemon" >&2
  exit 1
fi
echo "$ERR_OUT" | node --input-type=module -e '
import { readFileSync } from "node:fs";
const d = JSON.parse(readFileSync(0, "utf8"));
if (d.ok !== false || d.error?.code !== "daemon_unreachable") {
  console.error("unexpected envelope:", d);
  process.exit(1);
}
'

# Verify non-interactive init + report smoke flow in temp dir
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
node dist/cli.js init --preset shanghai --dir "$TMP_DIR/ws" --max-rent 5000 --max-total 5600 --whole-only --yes --json >/dev/null
node dist/cli.js report --config "$TMP_DIR/ws/config.json" --json >/dev/null
test -f "$TMP_DIR/ws/config.json"
test -f "$TMP_DIR/ws/checklist.md"
test -f "$TMP_DIR/ws/tracker.md"

echo "[6/6] Run privacy and formatting check..."
bash scripts/privacy-check.sh

echo "ALL CHECKS PASSED."
