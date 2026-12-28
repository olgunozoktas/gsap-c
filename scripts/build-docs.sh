#!/usr/bin/env bash
set -euo pipefail

# Assemble the complete static GitHub Pages bundle into _site/
# Includes docs/, real WASM binaries (dist/), JS ES modules (js/), and examples/.

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="${1:-$ROOT_DIR/_site}"

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR/dist" "$OUT_DIR/js" "$OUT_DIR/examples"

cp "$ROOT_DIR"/docs/index.html "$OUT_DIR/"
cp "$ROOT_DIR"/docs/styles.css "$OUT_DIR/"
cp "$ROOT_DIR"/docs/app.js "$OUT_DIR/"
cp "$ROOT_DIR"/dist/gsap.wasm "$ROOT_DIR"/dist/gsap-simd.wasm "$OUT_DIR/dist/"
cp "$ROOT_DIR"/js/*.js "$OUT_DIR/js/"
cp "$ROOT_DIR"/examples/*.mjs "$ROOT_DIR"/examples/*.html "$ROOT_DIR"/examples/README.md "$OUT_DIR/examples/"
touch "$OUT_DIR/.nojekyll"

echo "Built GitHub Pages site bundle in $OUT_DIR:"
ls -lh "$OUT_DIR" "$OUT_DIR/dist"
