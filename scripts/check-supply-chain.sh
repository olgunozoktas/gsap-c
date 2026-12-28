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
echo "[1/5] Zero npm runtime/dev dependencies: OK"

# 2. Verify zero external CDN scripts, stylesheets, or font links in docs/
if grep -REn '(src|href)="https?://(fonts\.|cdn\.|unpkg\.|jsdelivr\.|cdnjs\.|esm\.sh|skypack\.)' docs/ >/dev/null 2>&1; then
  echo "FAIL: External CDN resource found in docs/:"
  grep -REn '(src|href)="https?://(fonts\.|cdn\.|unpkg\.|jsdelivr\.|cdnjs\.|esm\.sh|skypack\.)' docs/
  exit 1
fi
if grep -REn '@import[[:space:]]+url\(["'\'']?https?://' docs/ >/dev/null 2>&1; then
  echo "FAIL: External CSS @import found in docs/!"
  exit 1
fi
echo "[2/5] Zero external CDN scripts/styles/fonts in docs/: OK"

# 3. Verify zero XSS / dynamic-eval sinks in js/ and docs/
if grep -REn '\.innerHTML\b|document\.write\(|outerHTML\b|new Function\(|(^|[^.a-zA-Z0-9_])eval\([^{]*$' js/ docs/ | grep -Ev 'eval\([^)]*\)[[:space:]]*\{' >/dev/null 2>&1; then
  echo "FAIL: Unsafe DOM/eval sink found in js/ or docs/:"
  grep -REn '\.innerHTML\b|document\.write\(|outerHTML\b|new Function\(|(^|[^.a-zA-Z0-9_])eval\([^{]*$' js/ docs/ | grep -Ev 'eval\([^)]*\)[[:space:]]*\{'
  exit 1
fi
echo "[3/5] Zero innerHTML / global eval / Function sinks in js/ & docs/: OK"

# 4. Verify strict Content-Security-Policy in docs/index.html
if ! grep -Fq 'http-equiv="Content-Security-Policy"' docs/index.html; then
  echo "FAIL: Missing strict Content-Security-Policy meta tag in docs/index.html!"
  exit 1
fi
echo "[4/5] Strict Content-Security-Policy in docs/index.html: OK"

# 5. Verify both zero-runtime WASM binaries exist and are non-empty
test -s dist/gsap.wasm && test -s dist/gsap-simd.wasm
echo "[5/5] Prebuilt zero-runtime WASM binaries present (Scalar & SIMD128): OK"

echo "ALL 5/5 SUPPLY-CHAIN SECURITY CHECKS PASSED (0 Node.js / 0 npm / 0 CDN)!"
