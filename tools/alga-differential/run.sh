#!/usr/bin/env bash
# Differential test against Haskell alga. Not part of `pnpm check`; see README.md.
# Usage: tools/alga-differential/run.sh [count] [seed]
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
alga="${ALGA_DIR:-$repo/../alga}"
count="${1:-2000}"
seed="${2:-$(( $(date +%s) % 2147483647 ))}"
# Prefer the active toolchain (including the Nix shell) over a local GHCup install.
export PATH="$PATH:$HOME/.ghcup/bin"

[[ -d "$alga/src/Algebra/Graph" ]] || { echo "alga source not found at $alga (set ALGA_DIR)" >&2; exit 2; }
# A fresh directory avoids reusing compilation outputs from another alga revision or GHC.
work="${WORK_DIR:-$(mktemp -d "${TMPDIR:-/tmp}/alga-differential.XXXXXX")}"
mkdir -p "$work/js" "$work/ghc"
printf 'Differential test outputs: %s\n' "$work"

# Compiled JS resolves `effect` and Hegel through this symlink.
ln -sfn "$repo/node_modules" "$work/js/node_modules"
echo '{ "type": "module" }' > "$work/js/package.json"
"$repo/node_modules/.bin/tsc" -p "$here/tsconfig.json" --outDir "$work/js"

# alga's own cabal default-extensions; only GHC boot packages are needed.
ghc -O1 -v0 -i"$alga/src" -outputdir "$work/ghc" -o "$work/alga-oracle" \
  -XConstraintKinds -XDeriveFunctor -XDeriveGeneric -XFlexibleContexts -XFlexibleInstances \
  -XGADTs -XGeneralizedNewtypeDeriving -XMultiParamTypeClasses -XRankNTypes \
  -XScopedTypeVariables -XTupleSections -XTypeApplications -XTypeFamilies -XTypeOperators \
  -XLambdaCase "$here/AlgaOracle.hs"

node "$work/js/tools/alga-differential/generate.js" "$work" "$count" "$seed"
"$work/alga-oracle" < "$work/cases.hs.txt" > "$work/alga.jsonl"
node "$work/js/tools/alga-differential/compare.js" "$work"

# Successful runs only need to retain outputs when explicitly requested.
# Earlier failures exit via set -e, leaving their artifacts available for debugging.
if [[ -z "${WORK_DIR:-}" ]]; then
  rm -rf -- "$work"
fi
