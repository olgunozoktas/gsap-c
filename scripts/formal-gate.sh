#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -z "${TLC_JAR:-}" ]; then
    if [ -n "${TLA2TOOLS_JAR:-}" ] && [ -f "$TLA2TOOLS_JAR" ]; then
        TLC_JAR="$TLA2TOOLS_JAR"
    elif [ -f "$HOME/.local/share/tla/tla2tools.jar" ]; then
        TLC_JAR="$HOME/.local/share/tla/tla2tools.jar"
    else
        TLC_JAR="$HOME/tools/tla2tools.jar"
    fi
fi
if [ -z "${ANTT_BIN:-}" ]; then
    if command -v antt >/dev/null 2>&1; then
        ANTT_BIN="$(command -v antt)"
    elif [ -x "$HOME/tools/antt-polyglot/target/release/antt" ]; then
        ANTT_BIN="$HOME/tools/antt-polyglot/target/release/antt"
    else
        ANTT_BIN="$HOME/tools/antt-polyglot/target/debug/antt"
    fi
fi
if [ -z "${ANTT_CORE_BIN:-}" ]; then
    if [ -x "$HOME/tools/antt-x86_64-linux/antt" ]; then
        ANTT_CORE_BIN="$HOME/tools/antt-x86_64-linux/antt"
    else
        ANTT_CORE_BIN="$ANTT_BIN"
    fi
fi

echo "=================================================================="
echo "  GSAP-C Formal Verification, Security & Build Gate (8/8)"
echo "=================================================================="

echo "[1/8] TLA+ / TLC Exhaustive Model Check #1 (specs/tla/GsapEngine.tla)..."
(cd "$ROOT/specs/tla" && java -XX:+UseParallelGC -cp "$TLC_JAR" tlc2.TLC -workers auto -cleanup -config GsapEngine.cfg GsapEngine.tla | tail -n 8)

echo "[2/8] TLA+ / TLC Exhaustive Model Check #2 (specs/tla/ScrollTrigger.tla)..."
(cd "$ROOT/specs/tla" && java -XX:+UseParallelGC -cp "$TLC_JAR" tlc2.TLC -workers auto -cleanup -config ScrollTrigger.cfg ScrollTrigger.tla | tail -n 8)

echo "[3/8] TLA+ / TLC Exhaustive Model Checks #3–#9 (GsapHost, BulkCycle, GsapHostSpring, GsapHostTimeline, GsapHostKeyframes, GsapHostScrub, GsapHostNested)..."
(cd "$ROOT/specs/tla" && java -XX:+UseParallelGC -cp "$TLC_JAR" tlc2.TLC -workers auto -cleanup -config GsapHost.cfg GsapHost.tla | tail -n 8)

(cd "$ROOT/specs/tla" && java -XX:+UseParallelGC -cp "$TLC_JAR" tlc2.TLC -workers auto -cleanup -config BulkCycle.cfg BulkCycle.tla | tail -n 8)

(cd "$ROOT/specs/tla" && java -XX:+UseParallelGC -cp "$TLC_JAR" tlc2.TLC -workers auto -cleanup -config GsapHostSpring.cfg GsapHostSpring.tla | tail -n 8)

(cd "$ROOT/specs/tla" && java -XX:+UseParallelGC -cp "$TLC_JAR" tlc2.TLC -workers auto -cleanup -config GsapHostTimeline.cfg GsapHostTimeline.tla | tail -n 8)

(cd "$ROOT/specs/tla" && java -XX:+UseParallelGC -cp "$TLC_JAR" tlc2.TLC -workers auto -cleanup -config GsapHostKeyframes.cfg GsapHostKeyframes.tla | tail -n 8)

(cd "$ROOT/specs/tla" && java -XX:+UseParallelGC -cp "$TLC_JAR" tlc2.TLC -workers auto -cleanup -config GsapHostScrub.cfg GsapHostScrub.tla | tail -n 8)

(cd "$ROOT/specs/tla" && java -XX:+UseParallelGC -cp "$TLC_JAR" tlc2.TLC -workers auto -cleanup -config GsapHostNested.cfg GsapHostNested.tla | tail -n 8)

(cd "$ROOT/specs/tla" && java -XX:+UseParallelGC -cp "$TLC_JAR" tlc2.TLC -workers auto -cleanup -config GsapHostShift.cfg GsapHostShift.tla | tail -n 8)

echo "[4/8] AnTT Dependent-Type Kernel Proofs (specs/antt/src/Lib.antt)..."
(cd "$ROOT/specs/antt" && "$ANTT_CORE_BIN" check --no-cache src/Lib.antt)

echo "[5/8] AnTT Polyglot Contract & Toolchain Gate (ALL C11/C23 + JS files)..."
"$ANTT_BIN" verify --min-obligations 34 \
    "$ROOT/src" \
    "$ROOT/js"
"$ANTT_BIN" verify --min-obligations 34 --sarif \
    "$ROOT/src" \
    "$ROOT/js" > "$ROOT/dist/antt-polyglot.sarif"

echo "[6/8] Zero-Runtime Scalar + SIMD128 WASM, C11+C23 Native Lib, Host & ASan/UBSan..."
(cd "$ROOT" && make all && make test-c23 && make asan)

echo "[7/8] Oracle, Full-Suite WASM Parity, Audit Regressions, Full Feature Parity, Types & 10k Stress..."
(cd "$ROOT" && node bench/oracle_test.mjs && node tests/test_wasm.mjs && node tests/test_capabilities.mjs && node tests/test_audit_regressions.mjs && node tests/test_full_parity.mjs && node tests/test_types.mjs)

echo "[8/8] Zero-Node Supply-Chain & Production Docs Build Gate..."
(cd "$ROOT" && make docs && ./scripts/check-supply-chain.sh)

echo "=================================================================="
echo "  ALL 8/8 FORMAL, SECURITY, BUILD, AND PARITY GATES PASSED!"
echo "=================================================================="
