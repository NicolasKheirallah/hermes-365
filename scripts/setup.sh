#!/usr/bin/env bash
# Hermes 365 setup wizard launcher (macOS / Linux / WSL2).
# Finds Node >= 22.13, then runs the dependency-free wizard so it works
# even before `pnpm install` has ever run.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js not found on PATH." >&2
  if [[ "$(uname -s)" == "Darwin" ]] && command -v brew >/dev/null 2>&1; then
    echo "Install it with: brew install node" >&2
  else
    echo "Install Node.js 22.13+ from https://nodejs.org (or: nvm install 22)" >&2
  fi
  exit 1
fi

# Minimal >= 22.13 check without assuming sort -V everywhere.
OK="$(node -e "
const [a, b] = process.version.replace(/^v/, '').split('.').map(Number);
const ok = a > 22 || (a === 22 && b >= 13);
process.stdout.write(ok ? 'yes' : 'no');
")"
if [[ "$OK" != "yes" ]]; then
  echo "Error: Node $(node -v) is too old. Hermes 365 needs Node >= 22.13." >&2
  echo "Upgrade Node, then re-run: ./scripts/setup.sh" >&2
  exit 1
fi

exec node "$ROOT_DIR/scripts/setup.mjs" "$@"
