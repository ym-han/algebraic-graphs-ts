#!/usr/bin/env bash
# Benchmarks library operations; see bench.ts. Not part of `pnpm check`.
# Usage: tools/bench/run.sh [scale]
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
work="${WORK_DIR:-${TMPDIR:-/tmp}/alga-bench}"

mkdir -p "$work"
# Compiled JS resolves `effect` through this symlink.
ln -sfn "$repo/node_modules" "$work/node_modules"
echo '{ "type": "module" }' > "$work/package.json"
"$repo/node_modules/.bin/tsc" -p "$here/tsconfig.json" --outDir "$work"
node --expose-gc "$work/tools/bench/bench.js" "$@"
