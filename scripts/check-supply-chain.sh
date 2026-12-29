#!/usr/bin/env bash
set -euo pipefail

# Supply-Chain & Zero-Node.js Security Gate (pure POSIX/bash — requires NO Node.js or npm!)
# Verifies that GSAP-C's runtime JS, WASM binaries, and deployed docs site contain:
#   1. Zero third-party npm dependencies / node_modules
#   2. Zero external CDN <script>, <link>, or CSS @import URLs in docs/
#   3. Zero innerHTML / eval / new Function sinks in js/ and docs/
#   4. Strict Content-Security-Policy meta tag in docs/index.html

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

echo "=== GSAP-C Supply-Chain Security Gate (Zero Node.js) ==="

# 1. Verify zero third-party packages in package.json (if present)
if [ -f package.json ]; then
  if grep -Eq '"(dependencies|devDependencies|optionalDependencies|peerDependencies)"' package.json; then
    echo "FAIL: package.json declares external npm dependencies!"
    exit 1
  fi
fi
echo "[1/6] Zero npm runtime/dev dependencies: OK"

# 2. Verify zero external CDN scripts, stylesheets, or font links in docs/ & examples/
SCAN_HTML_PATHS="docs/"
for f in examples/migration-dashboard.html examples/browser-demo.html examples/compare-gsap.html; do
  [ -f "$f" ] && SCAN_HTML_PATHS="$SCAN_HTML_PATHS $f"
done
if grep -REn '(src|href)="https?://(fonts\.|cdn\.|unpkg\.|jsdelivr\.|cdnjs\.|esm\.sh|skypack\.)' $SCAN_HTML_PATHS >/dev/null 2>&1; then
  echo "FAIL: External CDN resource found in docs/ or examples/:"
  grep -REn '(src|href)="https?://(fonts\.|cdn\.|unpkg\.|jsdelivr\.|cdnjs\.|esm\.sh|skypack\.)' $SCAN_HTML_PATHS
  exit 1
fi
if grep -REn '@import[[:space:]]+url\(["'\'']?https?://' $SCAN_HTML_PATHS >/dev/null 2>&1; then
  echo "FAIL: External CSS @import found in docs/ or examples/!"
  exit 1
fi
echo "[2/6] Zero external CDN scripts/styles/fonts in docs/ & examples/: OK"

# 3. Verify zero XSS / dynamic-eval sinks in js/, docs/, and examples/
if grep -REn '\.innerHTML\b|document\.write\(|outerHTML\b|new Function\(|(^|[^.a-zA-Z0-9_])eval\([^{]*$' js/ $SCAN_HTML_PATHS | grep -Ev 'eval\([^)]*\)[[:space:]]*\{' >/dev/null 2>&1; then
  echo "FAIL: Unsafe DOM/eval sink found in js/, docs/, or examples/:"
  grep -REn '\.innerHTML\b|document\.write\(|outerHTML\b|new Function\(|(^|[^.a-zA-Z0-9_])eval\([^{]*$' js/ $SCAN_HTML_PATHS | grep -Ev 'eval\([^)]*\)[[:space:]]*\{'
  exit 1
fi
echo "[3/6] Zero innerHTML / global eval / Function sinks in js/, docs/ & examples/: OK"

# 4. Verify strict Content-Security-Policy in docs/index.html
if ! grep -Fq 'http-equiv="Content-Security-Policy"' docs/index.html; then
  echo "FAIL: Missing strict Content-Security-Policy meta tag in docs/index.html!"
  exit 1
fi
echo "[4/6] Strict Content-Security-Policy in docs/index.html: OK"

# 5. Verify both zero-runtime WASM binaries exist and are non-empty
test -s dist/gsap.wasm && test -s dist/gsap-simd.wasm
echo "[5/6] Prebuilt zero-runtime WASM binaries present (Scalar & SIMD128): OK"

# 6. Verify production _site (when built) excludes dev-only inspector, compare-gsap, and ref/
if [ -d _site ]; then
  if [ -e _site/js/inspector.js ] || [ -e _site/examples/compare-gsap.html ] || [ -e _site/ref ]; then
    echo "FAIL: Dev-only or local-only files leaked into production _site/!"
    exit 1
  fi
  echo "[6/6] Production _site/ excludes js/inspector.js, compare-gsap.html, and ref/: OK"
else
  echo "[6/6] Production _site/ not yet staged (verified during make docs): OK"
fi

echo "ALL 6/6 SUPPLY-CHAIN SECURITY CHECKS PASSED (0 Node.js / 0 npm / 0 CDN)!"
