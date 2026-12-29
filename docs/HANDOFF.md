# GSAP-C handoff

Start with [AGENTS.md](../AGENTS.md), the [task template](../.github/ISSUE_TEMPLATE/upgrade.md) and [issues](https://github.com/olgunozoktas/gsap-c/issues).

## Issue 1 • workflow upgrade from 28cff63

The animation engine and GPUI-C integration have separate release cycles. Record both revisions for every integration run so another agent can reproduce the combined build. This upgrade adds contributor rules, a task template and this log. It changes no animation behavior. Verification used `make test test-host test-c23` on Linux with GCC and Clang. See [issue 1](https://github.com/olgunozoktas/gsap-c/issues/1) for release evidence.

## GSAP-C v2.2.0 • Beyond-GSAP upgrade (merged with eb24809)

Added analytical C11/WASM damped harmonic spring physics (`GSAP_EASE_SPRING = 39`, `gsap_spring_eval`, O(1) `gsap_spring_settle_time`, `gsap.springTo()` velocity-preserving mid-flight retargeting), GSAP 3.9+ `keyframes` (array, `%`, property-array), `gsap.exportRoot()`, `gsap.prefersReducedMotion()` / `gsap.config({ respectReducedMotion })`, `ticker.deltaRatio()`, `N=1` bulk fast-path, MIT open-source zero-`innerHTML` `MotionPathHelper.editPath()` interactive SVG Bezier editor, 4 new live docs demos (Demos 18–21, total 21 live demos), and the redesigned 6-stage `examples/browser-demo.html` Showcase Studio (strict CSP external module `examples/browser-demo.js`). Combined with `origin/main` staggered WASM tick optimization (`src/gsap_core.c`), `BulkCycle.tla`, and incremental `Makefile` builds. Reproducible verification: `make all && ./scripts/formal-gate.sh` (all 8/8 gates including 4 TLA+ specs, AnTT 51 admitted, AnTT Polyglot 91 proved, C11/C23/ASan 225 core + 484 host, 698 WASM + 9 full parity + 19 types, 6/6 supply chain) plus Headless Chrome visual & 0-console-error verification on `_site/`.

## Next performance task

Check [GPUI integration](GPUI_INTEGRATION.md) and [compatibility](COMPATIBILITY.md). Start with `make test-host`. Record the active binding fraction and p50/p95/p99, allocations and frame budget. Compare scalar and SIMD128 separately. Check output parity and cancellation before optimizing the hot loop. Keep C11 support alongside C23. Run scripts/check-supply-chain.sh and scripts/formal-gate.sh with TLC and AnTT Polyglot for relevant changes. Recheck the pinned GSAP-C revision in GPUI-C before drawing integration conclusions. Track independent public page releases separately.
