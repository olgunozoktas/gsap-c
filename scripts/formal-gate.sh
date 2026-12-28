#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TLC_JAR="${TLC_JAR:-/home/antigravity/tools/tla2tools.jar}"
if [ -z "${ANTT_BIN:-}" ]; then
    if [ -x "/home/antigravity/tools/antt-polyglot/target/release/antt" ]; then
        ANTT_BIN="/home/antigravity/tools/antt-polyglot/target/release/antt"
    else
        ANTT_BIN="/home/antigravity/tools/antt-polyglot/target/debug/antt"
    fi
fi
ANTT_CORE_BIN="${ANTT_CORE_BIN:-/home/antigravity/tools/antt-x86_64-linux/antt}"

echo "=================================================================="
echo "  GSAP-C Formal Verification, Security & Build Gate (6/6)"
echo "=================================================================="

echo "[1/6] TLA+ / TLC Exhaustive Model Check #1 (specs/tla/GsapEngine.tla)..."
(cd "$ROOT/specs/tla" && java -XX:+UseParallelGC -cp "$TLC_JAR" tlc2.TLC -workers auto -cleanup -config GsapEngine.cfg GsapEngine.tla | tail -n 8)

echo "[2/6] TLA+ / TLC Exhaustive Model Check #2 (specs/tla/ScrollTrigger.tla)..."
(cd "$ROOT/specs/tla" && java -XX:+UseParallelGC -cp "$TLC_JAR" tlc2.TLC -workers auto -cleanup -config ScrollTrigger.cfg ScrollTrigger.tla | tail -n 8)

echo "[3/6] AnTT Dependent-Type Kernel Proofs (specs/antt/src/Lib.antt)..."
(cd "$ROOT/specs/antt" && "$ANTT_CORE_BIN" check --no-cache src/Lib.antt)

echo "[4/6] AnTT Polyglot v1.5.0 Contract & Toolchain Gate (ALL C11 + JS files)..."
"$ANTT_BIN" verify --min-obligations 34 \
    "$ROOT/src" \
    "$ROOT/js"
"$ANTT_BIN" verify --min-obligations 34 --sarif \
    "$ROOT/src" \
    "$ROOT/js" > "$ROOT/dist/antt-polyglot.sarif"

echo "[5/6] Zero-Runtime Scalar + SIMD128 WASM Builds, Native C11 & ASan/UBSan Tests..."
(cd "$ROOT" && make all && make asan)

echo "[6/6] Full-Suite Scalar + SIMD128 WASM + Official GSAP 3.15.1 Parity & Security Tests..."
(cd "$ROOT" && node tests/test_wasm.mjs)

echo "=================================================================="
echo "  ALL 6/6 FORMAL, SECURITY, BUILD, AND PARITY GATES PASSED!"
echo "=================================================================="
