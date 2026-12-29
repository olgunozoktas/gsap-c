# GSAP-C handoff

Start with [AGENTS.md](../AGENTS.md), the [task template](../.github/ISSUE_TEMPLATE/upgrade.md) and [issues](https://github.com/olgunozoktas/gsap-c/issues).

## Issue 1 • workflow upgrade from 28cff63

The animation engine and GPUI-C integration have separate release cycles. Record both revisions for every integration run so another agent can reproduce the combined build. This upgrade adds contributor rules, a task template and this log. It changes no animation behavior. Verification used `make test test-host test-c23` on Linux with GCC and Clang. See [issue 1](https://github.com/olgunozoktas/gsap-c/issues/1) for release evidence.

## GSAP-C v2.2.0 • Beyond-GSAP upgrade (merged with eb24809)

Added analytical C11/WASM damped harmonic spring physics (`GSAP_EASE_SPRING = 39`, `gsap_spring_eval`, O(1) `gsap_spring_settle_time`, `gsap.springTo()` velocity-preserving mid-flight retargeting), GSAP 3.9+ `keyframes` (array, `%`, property-array), `gsap.exportRoot()`, `gsap.prefersReducedMotion()` / `gsap.config({ respectReducedMotion })`, `ticker.deltaRatio()`, `N=1` bulk fast-path, MIT open-source zero-`innerHTML` `MotionPathHelper.editPath()` interactive SVG Bezier editor, 4 new live docs demos (Demos 18–21, total 21 live demos), and the redesigned 6-stage `examples/browser-demo.html` Showcase Studio (strict CSP external module `examples/browser-demo.js`). Combined with `origin/main` staggered WASM tick optimization (`src/gsap_core.c`), `BulkCycle.tla`, and incremental `Makefile` builds. Reproducible verification: `make all && ./scripts/formal-gate.sh` (all 8/8 gates including 4 TLA+ specs, AnTT 51 admitted, AnTT Polyglot 91 proved, C11/C23/ASan 225 core + 484 host, 698 WASM + 9 full parity + 19 types, 6/6 supply chain) plus Headless Chrome visual & 0-console-error verification on `_site/`.

## GSAP-C v2.3.0 • O(active) Native GPUI Host + 100% Complete/Beyond Compatibility

Closed the last remaining `Partial` row in [docs/COMPATIBILITY.md](COMPATIBILITY.md) (now **17/17 Complete or Complete + Beyond**) and completed the Native GPUI Host hot-loop optimization:
- **Native GPUI Host (`src/gsap_host.c`, `examples/native_gpui_harness.c`)**: Added single-arena O(1) swap-remove `live_anims[]` + `live_anim_pos[]` + `delayed_anim_count` (eliminating all O(`max_anims`) scans in `sweep_inactive_anims`, `gsap_host_next_wake`, `gsap_host_advance`, `gsap_host_unbind`, and `gsap_host_get_stats`), O(1) steady-state sweep/wake fast-paths, linear `acknowledge` fast-path, `__builtin_ctz` bit-iterated direct-channel `gsap_host_read_changes` (replacing 16 external `gsap_target_get` calls/binding), and native `GSAP_EASE_SPRING` auto-settle duration (`gsap_spring_settle_time`) when `duration_ns == 0`.
  - **Before → After (Clang `-std=c23 -O3`, Linux, `make test-c23`, 0 layout invalidations, 0 steady-state allocs, 493/493 passed)**:
    - `100 bindings (100% dense)`: P50 `0.0042 ms` → **`0.0034 ms`** (`−19%`)
    - `1,000 bindings (10% sparse, 100 active)`: P50 `0.0050 ms` → **`0.0035 ms`** (`−30%`), P95 `0.0055 ms` → **`0.0036 ms`** (`−35%`), P99 `0.0118 ms` → **`0.0037 ms`** (**3.2× faster**)
    - `1,000 bindings (100% dense)`: P50 `0.0444 ms` → **`0.0352 ms`** (`−21%`)
    - `10,000 bindings (10% sparse, 1,000 active)`: P50 `0.0475 ms` → **`0.0357 ms`** (`−25%`), P95 `0.0755 ms` → **`0.0578 ms`** (`−23%`), P99 `0.1131 ms` → **`0.0622 ms`** (`−45%`) — matches 1,000 dense (`0.0352 ms`), proving true O(active) scaling!
    - `10,000 bindings (100% dense)`: P50 `0.6559 ms` → **`0.5329 ms`** (`−19%`), P95 `0.7387 ms` → **`0.6183 ms`** (`−16%`), P99 `0.7674 ms` → **`0.6585 ms`** (`−14%`)
- **Plugins, ScrollTrigger & Docs (`js/plugins.js`, `js/scroll-trigger.js`, `js/gsap-wasm.js`, `types/gsap-c.d.ts`, `tests/test_full_parity.mjs`, `docs/`, `examples/browser-demo.*`)**: Full `Flip` (`nested`, `simple`, `absolute`, `absoluteOnLeave`, `fade`, `prune`, `props`, `data-flip-id`, `onEnter`, `onLeave`, `fit()`, `makeAbsolute()`), `Draggable` (`bounds`, `snap`, `liveSnap`, `lockAxis`, `lockedAxis`, `minimumMovement`, `inertia`, `enable/disable/update/startDrag/endDrag`), `Observer` (`lockAxis`, `axis`, `wheelSpeed`, `onChangeX/Y`, `onHover/onHoverEnd`, `onClick`), zero-`innerHTML` `ScrollTrigger` visual `markers`, `getVelocity()`, rich `snap` (array/fn/directional/`"labels"` via new `tl.labels`), upgraded Demos 11 & 13 + new **Demo 22** (22 live demos total), and global `exportRoot()` speed/pause strip in Showcase Studio.
- **Verification**: `make all && ./scripts/formal-gate.sh` (all **8/8 gates PASS**: 4 TLA+ specs, AnTT 51 admitted, AnTT Polyglot 91 proved, 225 C11 core + 493 C11/C23/ASan GPUI host, 698 WASM + 15 audit + 13 full-parity + 19 types, 6/6 zero-Node supply chain) + Headless Chrome verification (`0 console/page errors`).

## Next performance task

- Check SIMD128 vectorization of `src/gsap_core.c` root-tween evaluation (`gsap_tick` for N=100..10,000 individual native/GPUI host tweens where `gsap_host_advance` currently spends ~65% of its 10k-dense frame time inside per-tween `gsap_tick`!).
- Recheck the pinned GSAP-C revision in GPUI-C (`libgsap.a` + `gsap_host.h` v2.3.0) to unlock O(active) sparse frames and native `GSAP_EASE_SPRING` auto-settle in live GPUI views.
- Keep C11 support alongside C23, 0 steady-state allocations, and `./scripts/formal-gate.sh` 8/8 PASS.
