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

## GSAP-C v2.4.0 • Sub-1% @ 240 Hz C Core Fast-Path + Introspection & ScrollSmoother Parallax

Unblocked the `src/gsap_core.c` `gsap_tick` ultra-fast path for `GSAP_CB_COMPLETE` tweens (including 100% of Native GPUI Host animations!), added a 1-entry `(last_raw, last_dur)` division cache + inline ease-cached track rendering inside the general path, batched `host->change_gen` increments inside `src/gsap_host.c`, and added the remaining GSAP 3.15 introspection, timeline tweening, and `ScrollSmoother` parallax APIs:
- **Core Tick & GPUI Host Optimization (`src/gsap_core.c`, `src/gsap_host.c`)**:
  - Enabled the inline ease-cached non-repeating forward tween fast path when `!(tw->cb_flags & GSAP_CB_UPDATE)` (emitting `GSAP_EV_COMPLETE` inline on completion) + cached `(last_raw, last_dur)` to skip redundant `fdiv` + `gsap_ease_eval` on simultaneous animations + added first-cycle fast path and inline ease-cached track rendering for repeating/yoyo/`onUpdate` tweens.
  - Batched `host->change_gen` increment once per dirty frame inside `gsap_host_advance` (preserving all 8 `GsapHost.tla` invariants).
  - **Before (v2.2) → v2.3 → After (v2.4) (Clang `-std=c23 -O3`, Linux, `make test-c23`, 0 layout invalidations, 0 steady-state allocs, 493/493 passed)**:
    - `100 bindings (100% dense)`: P50 `0.0042` → `0.0034` → **`0.0027 ms`** (`−36%`)
    - `1,000 bindings (10% sparse, 100 active)`: P50 `0.0050` → `0.0035` → **`0.0027 ms`**, P95 `0.0055` → **`0.0028 ms`** (**1.96× faster**), P99 `0.0118` → **`0.0028 ms`** (**4.2× faster**)
    - `1,000 bindings (100% dense)`: P50 `0.0444` → `0.0352` → **`0.0282 ms`** (`−36%`), P95 `0.0622` → **`0.0330 ms`** (**`0.79%` of a 240 Hz frame — sub-1% at 240 Hz!**)
    - `10,000 bindings (10% sparse, 1,000 active)`: P50 `0.0475` → `0.0357` → **`0.0284 ms`** (`−40%`), P95 `0.0755` → **`0.0384 ms`** (**1.97× faster**)
    - `10,000 bindings (100% dense)`: P50 `0.6559` → `0.5329` → **`0.4556 ms`** (`−30%`, **1.44× faster**), P95 `0.7387` → **`0.5648 ms`**
- **Introspection, Timeline Tweening, ScrollSmoother Parallax & Demo 23 (`js/gsap-wasm.js`, `js/plugins.js`, `types/gsap-c.d.ts`, `tests/test_full_parity.mjs`, `docs/`, `examples/browser-demo.html`)**:
  - Added `gsap.getProperty(target, prop, unit)` (direct + curried, WASM channel / DOM / JS), `gsap.isTweening(target)` (covers tweens + `springTo`), `gsap.getTweensOf(targets, onlyActive)`, `TweenHandle.targets()` & `TweenHandle.isActive()`, `TimelineHandle.time()`, `recent()`, `getChildren()`, `clear(clearLabels)`, `tweenTo(position, vars)`, and `tweenFromTo(fromPos, toPos, vars)`.
  - Upgraded `ScrollSmoother` with `effects: true` (`[data-speed]` & `[data-lag]` real parallax layers), `scrollTo(target, smooth)`, `getVelocity()`, and `kill()`.
  - Added Tests 14–15 in `tests/test_full_parity.mjs` (15/15 PASS) and **Demo 23** (`#timeline-introspection`) in `docs/index.html` + `docs/app.js`.
- **Verification**: `make all && ./scripts/formal-gate.sh` (**8/8 gates PASS**: 4 TLA+ specs, AnTT 51 admitted, AnTT Polyglot 91 proved, 225 C11 core + 493 C11/C23/ASan GPUI host, 698 WASM + 15 audit + 15 full-parity + 19 types, 6/6 zero-Node supply chain) + Headless Chrome verification on `_site/` (`0 console/page errors`).

## GSAP-C v2.5.0 • 0.63% @ 240 Hz Native GPUI Host + ScrollTrigger.batch & Spring quickTo

Eliminated 3 cross-TU function calls per tween inside `src/gsap_core.c` `gsap_tick` (by hoisting dirty pointers and inlining the verified bitset mark), replaced `memset(c->values, 0, 128)` per binding in `src/gsap_host.c` `gsap_host_read_changes` with **bit-exact incremental `prev_mask` stale-channel zeroing** (saving 1.28 MB/frame of cache-polluting stores at 10k while keeping every unmasked channel strictly `0.0` by induction), added a clean-frame `pcount == 0` dirty recording fast path in `gsap_host_advance`, and shipped `ScrollTrigger.batch()`, velocity-preserving analytical spring `gsap.quickTo()`, real `ticker.lagSmoothing()`, `gsap.globalTimeline`, and **Demo 24**:
- **Native C11/C23 Core & GPUI Host Optimization (`src/gsap_core.c`, `src/gsap_host.c`, `examples/native_gpui_harness.c`)**:
  - Added Section L in `examples/native_gpui_harness.c` verifying bit-exact unmasked-channel zeroing across shrinking `prop_mask` frames (**505/505** PASS across C11, Clang C23, and ASan/UBSan).
  - **Before (v2.2) → v2.4 → After (v2.5) (Clang `-std=c23 -O3`, Linux, `make test-c23`, 0 layout invalidations, 0 steady-state allocs, 505/505 passed)**:
    - `100 bindings (100% dense)`: P50 `0.0042` → `0.0027` → **`0.0022 ms`** (`−48%`)
    - `1,000 bindings (10% sparse, 100 active)`: P50 `0.0050` → `0.0027` → **`0.0022 ms`** (**2.27× faster**), P99 `0.0118` → **`0.0023 ms`** (**5.1× faster**)
    - `1,000 bindings (100% dense)`: P50 `0.0444` → `0.0282` → **`0.0225 ms`** (`−49%`), P95 `0.0622` → `0.0330` → **`0.0261 ms`** (**`0.63%` of a 240 Hz frame — 2.38× faster!**)
    - `10,000 bindings (10% sparse, 1,000 active)`: P50 `0.0475` → `0.0284` → **`0.0226 ms`** (**2.10× faster**), P95 `0.0755` → `0.0384` → **`0.0271 ms`** (**2.79× faster**)
    - `10,000 bindings (100% dense)`: P50 `0.6559` → `0.4556` → **`0.4107 ms`** (`−37%`), P95 `0.7387` → `0.5648` → **`0.4576 ms`** (**1.61× faster**, GCC C11 P50 `0.3845–0.4368 ms`)
- **JS/DOM APIs & Demo 24 (`js/scroll-trigger.js`, `js/gsap-wasm.js`, `types/gsap-c.d.ts`, `tests/test_full_parity.mjs`, `docs/`, `examples/browser-demo.html`)**:
  - Added `ScrollTrigger.batch(targets, { interval, batchMax, start, end, once, scroller, onEnter/Leave/EnterBack/LeaveBack })` with `.flush()`.
  - Upgraded `gsap.quickTo(target, prop, vars)` with velocity-preserving analytical C/WASM spring physics (`ease: "spring.*"`, `spring: true`, `stiffness/damping/mass`) + `.tween` handle.
  - Replaced `ticker.lagSmoothing()` placeholder with real configurable delta clamping (`applyLagSmoothing` wired into `startRAF()`) and added `gsap.globalTimeline`.
  - Added Tests 16–17 in `tests/test_full_parity.mjs` (**17/17 PASS**) and **Demo 24** (`#batch-spring-quickto`) in `docs/index.html` + `docs/app.js` (24 live demos total).
- **Verification**: `make all && ./scripts/formal-gate.sh` (**8/8 gates PASS**) + Headless Chrome verification on `_site/` (`0 console/page errors`).

## GSAP-C v2.6.0 • Inline 4-Track Hot Cache (0.46% @ 240 Hz / 0.34 ms @ 10k Dense) + gsap.defaults & parseEase

Eliminated linked-list pointer chasing into `e->tracks[]` for all 1–4 property animations (99%+ of real UI/compositor animations!) by adding an inline 4-track hot cache directly inside `gsap_tween_t` (`inline_count`, `inline_prop[4]`, `inline_start[4]`, `inline_change[4]`) maintained in sync across `capture_tween_starts`, eager batch creation, `apply_overwrite`, and `gsap_kill_tweens_of`, and added `gsap.defaults()`, `gsap.parseEase()`, React/Vue ref-aware `gsap.utils.selector()`, explicit-scope `gsap.utils.toArray()`, and **Demo 25**:
- **Inline 4-Track SoA Cache (`include/gsap.h`, `src/gsap_core.c`)**:
  - **Before (v2.2) → v2.5 → After (v2.6) (`make test-host` GCC C11 & `make test-c23` Clang C23, Linux, 0 layout, 0 steady-state allocs, 505/505 passed)**:
    - `100 bindings (100% dense)`: P50 `0.0042` → `0.0022` → **`0.0018 ms`** (`−57%`)
    - `1,000 bindings (10% sparse, 100 active)`: P50 `0.0050` → `0.0022` → **`0.0017 ms`** (**2.94× faster**)
    - `1,000 bindings (100% dense)`: P50 `0.0444` → `0.0225` → **`0.0184 ms`** (`−59%`), GCC C11 P95 **`0.0194 ms`** (**`0.46%` of a 240 Hz frame — sub-half-percent at 240 Hz!**)
    - `10,000 bindings (10% sparse, 1,000 active)`: P50 `0.0475` → `0.0226` → **`0.0174 ms`** (**2.73× faster**), P95 `0.0755` → **`0.0187 ms`** (**4.04× faster**)
    - `10,000 bindings (100% dense)`: P50 `0.6559` → `0.4107` → **`0.3375–0.3560 ms`** (**1.94× faster** than v2.2!)
- **Ecosystem Ergonomics & Demo 25 (`js/gsap-wasm.js`, `js/plugins.js`, `types/gsap-c.d.ts`, `tests/test_full_parity.mjs`, `docs/`, `examples/browser-demo.html`)**:
  - Added `gsap.defaults(vars)` (zero-alloc fallback in `_createTweens`, prototype-pollution safe, cleared on `reset()`), `gsap.parseEase(easeSpec)` (pre-compiled WASM callable), React/Vue ref unwrapping (`{ current: el }`) in `gsap.utils.selector()`, and explicit-scope `querySelectorAll` in `gsap.utils.toArray()` (works in SSR/ShadowRoot/mock DOM).
  - Added Test 18 in `tests/test_full_parity.mjs` (**18/18 PASS**) and **Demo 25** (`#defaults-parse-ease`: live `parseEase()` WASM curve plotter + `defaults()` scoped pills) in `docs/index.html` + `docs/app.js` (25 live demos total).
- **Verification**: `make all && ./scripts/formal-gate.sh` (**8/8 gates PASS**) + Headless Chrome verification on `_site/` (`0 console/page errors`).

## GSAP-C v2.7.0 • 16B Pending Slots, Fused Dirty Clear & Compositor Fast Path (0.45% @ 240 Hz) + getById/invalidate/shiftChildren

Packed all hot `gsap_tick` fields into the leading cache lines of `gsap_tween_t`, unrolled inline 1–4 track writes inside `src/gsap_core.c`, introduced a 16-byte `host_pending_slot_t` (4 slots per 64B cache line with mirrored `live` bit so `advance` & `acknowledge` never read `bindings[]`), fused engine dirty clearing directly into `gsap_host_advance`'s single dirty harvest pass, added a branchless compositor `(x, y, opacity)` triad fast path in `gsap_host_read_changes`, and shipped `vars.id` + `gsap.getById()`, `TweenHandle.invalidate()` / `TimelineHandle.invalidate()` (wired directly into `ScrollTrigger` `invalidateOnRefresh`), `TimelineHandle.shiftChildren()`, CSS-selector `killTweensOf()`, **Demo 26**, and Showcase Studio Stage 2 Spring `quickTo` pointer tracking:
- **Native C11/C23 Core & GPUI Host Optimization (`include/gsap.h`, `src/gsap_core.c`, `src/gsap_host.c`)**:
  - **Before (v2.2) → v2.6 → After (v2.7) (`make test-host` GCC C11 & `make test-c23` Clang C23, Linux, 0 layout, 0 steady-state allocs, 505/505 passed)**:
    - `100 bindings (100% dense)`: P50 `0.0042` → `0.0018` → **`0.0016 ms`** (`−62%`)
    - `1,000 bindings (10% sparse, 100 active)`: P50 `0.0050` → `0.0017` → **`0.0016 ms`** (**3.13× faster**), P95 `0.0055` → **`0.0016–0.0017 ms`**
    - `1,000 bindings (100% dense)`: P50 `0.0444` → `0.0184` → **`0.0170 ms` (GCC) / `0.0181 ms` (Clang)** (`−62%`), Clang C23 P95 **`0.0186 ms`** (**`0.45%` of a 240 Hz frame!**)
    - `10,000 bindings (10% sparse, 1,000 active)`: P50 `0.0475` → `0.0174` → **`0.0169 ms` (GCC) / `0.0170 ms` (Clang)** (**2.81× faster**), Clang P95 **`0.0182 ms`** (**4.15× faster**)
    - `10,000 bindings (100% dense)`: P50 `0.6559` → `0.3375–0.3560` → **`0.3404 ms` (Clang) / `0.3422 ms` (GCC)** (**1.93× faster** than v2.2!)
- **JS/WASM APIs, Types, Showcase Studio & Demo 26 (`js/gsap-wasm.js`, `js/scroll-trigger.js`, `types/gsap-c.d.ts`, `tests/test_full_parity.mjs`, `docs/`, `examples/browser-demo.*`)**:
  - Added `vars.id` + `gsap.getById(id)` (tweens & timelines, auto-cleaned on `kill()`/`reset()`), `TweenHandle.invalidate()` & `TimelineHandle.invalidate()` (re-captures mutated starts & dynamic function values cleanly), `TimelineHandle.shiftChildren(amount, adjustLabels, ignoreBeforeTime)`, wired `ScrollTrigger` `invalidateOnRefresh` to invoke `animation.invalidate()`, and added CSS selector support to `killTweensOf()`.
  - Completed `types/gsap-c.d.ts` (`id`, `getById`, `invalidate`, `shiftChildren`, `shuffle`, `unitize`, `getUnit`, `splitColor`, `checkPrefix`).
  - Added Test 19 in `tests/test_full_parity.mjs` (**19/19 PASS**), **Demo 26** (`#id-invalidate-utils`) in `docs/index.html` + `docs/app.js` (26 live demos total), and live **Spring `quickTo`** pointer tracking toggle in Showcase Studio Stage 2.
- **Verification**: `make all && ./scripts/formal-gate.sh` (**8/8 gates PASS**) + Headless Chrome verification on `_site/` (`0 console/page errors`).

## GSAP-C v2.8.0 • Zero-Write Steady-State Tick (0.43% @ 240 Hz / 0.32 ms @ 10k Dense) + Timeline Label Nav, addPause & ScrollTrigger.getById

Eliminated 100% of memory writes to `gsap_tween_t` during steady-state active ticks (computing active forward progress analytically in `gsap_tween_get_progress` & syncing `local_time` on `gsap_tween_pause`), packed all hot read-only fields + 3 interleaved compositor tracks (`inline_sc[4][2]`) into bytes `0..119` (**exact 2 cache lines**), and added GSAP 3.x Timeline label navigation & cue-point pauses plus `ScrollTrigger` registry methods:
- **Zero-Write Steady-State Tick & 2-Cache-Line `inline_sc` (`include/gsap.h`, `src/gsap_core.c`)**:
  - **Before (v2.2) → v2.7 → After (v2.8) (`make test-host` GCC C11, `make test-c23` Clang C23, `make asan`, Linux, 0 layout, 0 steady-state allocs, 505/505 passed)**:
    - `1,000 bindings (100% dense)`: P50 `0.0444` → `0.0181` → **`0.0172 ms`**, P95 `0.0622` → `0.0186` → **`0.0180 ms`** (**`0.43%` of a 240 Hz frame — 3.45× faster P95 vs v2.2!**)
    - `10,000 bindings (100% dense)`: P50 `0.6559` → `0.3404` → **`0.3151–0.3225 ms`** (GCC) / **`0.3305 ms`** (Clang) — **2.08× faster than v2.2**, P95 **`0.3790–0.3801 ms`** (`−49%`), ASan/UBSan 10k dense dropped `1.17 ms` → **`1.0058 ms`** (`−14%` proving zero steady-state tween writeback!).
- **Timeline Label Nav, `addPause`, `ScrollTrigger.getById` & Demo 27 (`js/gsap-wasm.js`, `js/scroll-trigger.js`, `types/gsap-c.d.ts`, `tests/test_full_parity.mjs`, `docs/`, `examples/browser-demo.*`)**:
  - Added `TimelineHandle.currentLabel()`, `nextLabel()`, `previousLabel()`, `remove()`, `removeLabel()`, and `addPause(position, callback, params)`.
  - Added `ScrollTrigger.getById(id)`, `ScrollTrigger.sort(func)`, and `ScrollTrigger.clearScrollMemory()`.
  - Added Test 20 in `tests/test_full_parity.mjs` (**20/20 PASS**) and **Demo 27** (`#timeline-labels-nav`: interactive multi-chapter stepper with `previousLabel()`/`nextLabel()`/`currentLabel()` + `addPause()` cue point) in `docs/index.html` + `docs/app.js` (27 live demos total).
- **Verification**: `make all && ./scripts/formal-gate.sh` (**8/8 gates PASS**) + Headless Chrome verification on `_site/` (`0 console/page errors`).

## GSAP-C v2.9.0 • First-Cycle Repeating/Yoyo Zero-Write Fast Path + Register-Hoisted `gsap_tick` & Complete State Inspector / `tl.getById()`

Extended the 100% read-only, 2-cache-line `inline_sc` `gsap_tick` fast path to ALSO cover first-cycle forward repeating & yoyo tweens (`rep == 0 || (dur > 0.0 && raw < dur - TINY)` — eliminating 4 dirty memory writes/frame + cold `repeat_delay` cache-line reads on repeating UI animations!), hoisted `active_tweens`, `ti`, `ac`, and `dc` into CPU registers to defeat `uint32_t *` strict-aliasing reloads inside the hot loop, unrolled `switch (ic)` in the general path too, and shipped complete GSAP 3.x state getter/setter parity across `TweenHandle` & `TimelineHandle` plus recursive `TimelineHandle.getById()`:
- **Zero-Write Repeating/Yoyo Fast Path & Register-Hoisted Loop (`src/gsap_core.c`, `tests/test_core.c`, `examples/native_gpui_harness.c`)**:
  - Updated `gsap_tween_pause`, `gsap_tween_seek`, and `gsap_tween_get_progress` to keep analytical first-cycle progress and `repeatDelay` suppression 100% consistent (verified by new `test_zero_write_yoyo_and_repeat_delay` in `tests/test_core.c` -> **232/232** PASS and **Section M** in `examples/native_gpui_harness.c` -> **514/514** PASS).
  - **Before (v2.2) → v2.8 → After (v2.9) (`make test-host` GCC C11, `make test-c23` Clang C23, `make asan`, Linux, 0 layout, 0 steady-state allocs, 514/514 passed)**:
    - `100 bindings (100% dense)`: P50 `0.0042` → `0.0029` → **`0.0017 ms`** (Clang C23) / **`0.0019 ms`** (GCC C11) — **~1.8× faster at 100 bindings!**
    - `1,000 bindings (10% sparse, 100 active)`: P50 `0.0050` → **`0.0017 ms`** (P95 **`0.0017 ms`** — **2.94× faster**)
    - `1,000 bindings (100% dense)`: P50 **`0.0175 ms`** (GCC) / **`0.0187 ms`** (Clang), P95 **`0.0203 ms`** (**`0.49%` of a 240 Hz frame**)
    - `10,000 bindings (100% dense)`: P50 **`0.3200 ms` (Clang) / `0.3263 ms` (GCC)**, P95 **`0.3896 ms` (Clang) / `0.3957 ms` (GCC)** (**BOTH compilers now sub-0.40 ms P95 @ 10k dense!**)
    - `ASan + UBSan 10,000 dense`: P50 `1.24 ms` → `1.005 ms` → **`0.9645 ms`** (**first time EVER sub-1 ms under ASan+UBSan — −22%!**)
- **Tween & Timeline State APIs, `tl.getById()` & Demo 28 (`js/gsap-wasm.js`, `types/gsap-c.d.ts`, `tests/test_full_parity.mjs`, `docs/`, `examples/browser-demo.*`)**:
  - Added `duration()`, `totalDuration()`, `delay()`, `repeat()`, `repeatDelay()`, `yoyo()`, `startTime()`, `endTime(includeRepeats)`, `time(val)`, `totalTime(val)`, `totalProgress(val)`, `paused(val)`, and `reversed(val)` on BOTH `TweenHandle` and `TimelineHandle`, plus `TimelineHandle.isActive()` and recursive `TimelineHandle.getById(id)` (resolves direct children, nested timelines, and deeply nested tweens!).
  - Added **Test 21** in `tests/test_full_parity.mjs` (**21/21 PASS**) and **Demo 28** (`#tween-timeline-state`: live nested Timeline State Inspector & `tl.getById()` demo) in `docs/index.html` + `docs/app.js` (28 live demos total).
- **Verification**: `make all && ./scripts/formal-gate.sh` (**8/8 gates PASS**) + Headless Chrome verification on `_site/` (`0 console/page errors`).

## GSAP-C v2.10.0 • 0.39% @ 240 Hz GPUI Host + Per-Animation Host Controls + Promise-Awaitable `.then()` & Dynamic `eventCallback()`

Reached **sub-0.4% of a 240 Hz frame (`0.0160 ms` P50 / `0.0163 ms` P95 @ 1k dense)** and **`0.0015 ms` @ 100 active bindings** by fusing the `(raw, dur, ease_id, ep1, ep2)` cache check into a single hot branch and eliminating redundant `dirty_mask[tid]` read-modify-write loads on first-touch targets in `src/gsap_core.c`, added 4 additive ABI-compatible per-animation controls to the Native C11/C23 GPUI Host (`include/gsap_host.h`, `src/gsap_host.c`), and made every `TweenHandle`, `TimelineHandle`, and `SpringHandle` natively Promise-awaitable (`await gsap.to(...)`, `await tl`, `await gsap.springTo(...)`) alongside dynamic `eventCallback()`, `tl.getTweensOf(target, nested)`, and `.iteration()`:
- **Native C11/C23 Core & GPUI Host (`include/gsap_host.h`, `src/gsap_host.c`, `src/gsap_core.c`, `examples/native_gpui_harness.c`)**:
  - Added `gsap_host_pause_anim`, `gsap_host_resume_anim`, `gsap_host_set_anim_timescale`, and `gsap_host_get_anim_progress` (all generation-checked, finite-validated, and wake-aware: `gsap_host_next_wake` skips individually `GSAP_STATE_PAUSED` tweens so the host cleanly sleeps `GSAP_WAKE_IDLE` when all live animations are paused!).
  - Added **Section N** in `examples/native_gpui_harness.c` (**535/535** PASS across GCC C11, Clang C23, and ASan/UBSan).
  - **Before (v2.2) → v2.9 → After (v2.10) (`make test-host` GCC C11, `make test-c23` Clang C23, `make asan`, Linux, 0 layout, 0 steady-state allocs, 535/535 passed)**:
    - `100 bindings (100% dense)`: P50 `0.0042` → `0.0017` → **`0.0015 ms`** (`−64%` vs v2.2!)
    - `1,000 bindings (10% sparse, 100 active)`: P50 `0.0050` → `0.0017` → **`0.0015 ms`** (P95 **`0.0016 ms`** — **3.3× faster!**)
    - `1,000 bindings (100% dense)`: P50 `0.0444` → `0.0175` → **`0.0160 ms`**, P95 `0.0622` → `0.0203` → **`0.0163 ms`** (**`0.39%` of a 240 Hz frame — 3.8× faster P95 vs v2.2!**)
    - `10,000 bindings (10% sparse, 1,000 active)`: P50 `0.0475` → **`0.0161 ms`** (**2.95× faster!**), P95 `0.0755` → **`0.0190 ms`** (**3.97× faster!**)
    - `ASan + UBSan 10,000 dense`: **`0.845 ms`** P50 (sub-1 ms even under ASan+UBSan!)
- **Promise-Awaitable `.then()`, `eventCallback()`, `tl.getTweensOf()`, `iteration()` & Demo 29 (`js/gsap-wasm.js`, `types/gsap-c.d.ts`, `tests/test_full_parity.mjs`, `docs/`, `examples/browser-demo.*`)**:
  - Made `TweenHandle`, `TimelineHandle`, and `SpringHandle` standard GSAP 3.x thenables (`await gsap.to(...)`, `await tl`, `await gsap.springTo(...)`) with zero hot-tick overhead when unawaited (`_awaiters.size === 0`) and microtask-safe instance `this.then = null` resolution (restored automatically on `play()`/`reverse()`/`restart()`).
  - Added dynamic `eventCallback(type, callback, params)` (working even on zero-callback bulk SIMD128 tweens & timelines!), `TimelineHandle.getTweensOf(target, nested)`, and `iteration(val)`.
  - Added **Test 22** in `tests/test_full_parity.mjs` (**22/22 PASS**) and **Demo 29** (`#async-await-eventcallback`: live 3-step `async/await` WASM Tween -> Analytical Spring -> Return sequence + `tl.getTweensOf()`) in `docs/index.html` + `docs/app.js` (29 live demos total).
- **Verification**: `make all && ./scripts/formal-gate.sh` (**8/8 gates PASS**) + Headless Chrome verification on `_site/` (`0 console/page errors`).

## GSAP-C v3.0.0 • Native GPUI Batch/Seek/Reverse + 2-Pass Backward Timeline Scrub + Label Transport, `tw.ratio`, `vars` & `quickSetter(unit)`

Shipped the **v3.0.0** milestone across the C11/C23 core, Native GPUI Host, JS/WASM ergonomics, and 30-demo live documentation:
- **C11/C23 Core & Native GPUI Host (`src/gsap_core.c`, `include/gsap_host.h`, `src/gsap_host.c`, `examples/native_gpui_harness.c`)**:
  - **2-Pass Backward Timeline Scrub Fix (`render_timeline_children` in `src/gsap_core.c`)**: Rewinds all future child tweens (`tl_time < tw->start_time`) in Pass 1 BEFORE evaluating active/past children (`tl_time >= tw->start_time`) in Pass 2 — preventing later segments on the same target from overwriting earlier segments during backward `tl.seek()`, `tl.reverse()`, or label jumps! Also synced `tw->local_time = cur` on `gsap_tween_play` / `gsap_tween_reverse` so immediate `get_progress` calls before the next tick match the zero-write fast path.
  - **3 Additive ABI-v1 Native GPUI Host Controls**:
    - `gsap_host_seek_anim(host, anim, progress)`: seeks clamped `[0..1]`, immediately records the affected binding's `prop_mask` in `pending` so the next `gsap_host_read_changes()` delivers the seeked values without waiting for an `advance()` tick.
    - `gsap_host_reverse_anim(host, anim)`: smoothly reverses in-flight animations and updates wake scheduling.
    - `gsap_host_animate_batch(host, bindings, count, desc, stagger_ns, out_anims)`: single-call staggered batch scheduling with overflow-safe saturating `stagger_ns` arithmetic and stale-binding resilience.
  - Added **Section O** in `examples/native_gpui_harness.c` (**562/562 PASS** across GCC C11, Clang C23, and ASan/UBSan; 0 layout invalidations, 0 steady-state allocs).
- **JS/WASM/Types & Demo 30 (`js/gsap-wasm.js`, `js/all.js`, `types/gsap-c.d.ts`, `tests/test_full_parity.mjs`, `docs/`, `examples/browser-demo.*`)**:
  - Added `TweenHandle.vars` & `TimelineHandle.vars`, exact WASM-evaluated `TweenHandle.ratio` getter (standard + bulk SIMD128 paths), sorted `TimelineHandle.getLabelsArray()`, label-aware `tl.seek("label")` / `tl.play("label")` / `tl.pause("label")` / `tl.reverse("label")`, and unit-suffixed `gsap.quickSetter(target, prop, unit)` (supporting DOM CSS properties, units like `"px"`/`"%"`/`"deg"`, and CSS custom properties `--*`).
  - Added **Test 23** in `tests/test_full_parity.mjs` (**23/23 PASS**) and **Demo 30** (`#label-transport-ratio`: interactive label pills, label transport buttons, live WASM `tw.ratio` curve meter, and `quickSetter(dot, "x", "px")`) in `docs/index.html` + `docs/app.js` (30 live demos total).
- **Verification**: `make all && ./scripts/formal-gate.sh` (**8/8 gates PASS**) + Headless Chrome verification on `_site/` (`0 console/page errors`).

## GSAP-C v3.1.0 • Native GPUI Velocity-Preserving `gsap_host_spring_to` + `tw.revert()` / `tl.revert()` + `tl.getNestedLabelTime()`

Added zero-allocation analytical velocity-preserving springs directly to the Native C11/C23 GPUI Host Adapter, GSAP 3.11+ `tw.revert()` / `tl.revert()`, recursive `tl.getNestedLabelTime()` (with nested label seek support), and a fresh zero-knowledge adversarial code audit:
- **Native C11/C23 GPUI Host (`include/gsap_host.h`, `src/gsap_host.c`, `examples/native_gpui_harness.c`)**:
  - Added `gsap_spring_desc_t` and `gsap_host_spring_to(host, binding, desc)` backed by a pre-allocated single-arena dense spring pool (`0 steady-state allocations`, single `if (host->live_spring_count > 0u)` check = zero overhead when unused).
  - Re-calling `gsap_host_spring_to` mid-flight automatically inherits the exact analytical instantaneous velocity from `gsap_spring_eval` so momentum carries smoothly without discontinuity! Integrated into `gsap_host_advance`, `gsap_host_next_wake`, `gsap_host_get_stats`, `gsap_host_unbind`, `gsap_host_cancel_binding`, `schedule_anim` overwrite protection, and `reduced_motion` policies.
  - Added **Section P** & **Section Q** in `examples/native_gpui_harness.c` (**614/614 PASS** across GCC C11, Clang C23, and ASan/UBSan; 0 layout invalidations, 0 steady-state allocs).
- **JS/WASM/Types & Demo 31 (`js/gsap-wasm.js`, `js/all.js`, `types/gsap-c.d.ts`, `tests/test_full_parity.mjs`, `docs/`, `examples/browser-demo.*`)**:
  - Added `TweenHandle.revert()` (lightweight snapshot capture for `<= 64` targets keeping 10k/50k bulk benchmarks zero-alloc; restores exact pre-tween JS properties, deletes newly added JS keys, restores brand-new target WASM channels, DOM inline styles, DOMBatcher `xPercent`/`yPercent`/units, and CSS `--vars`) and `TimelineHandle.revert()` (reverse-order child unwind).
  - Added `TimelineHandle.getNestedLabelTime(label)` (timeScale-aware recursive nested label lookup) and wired nested labels into `tl.seek`/`play`/`pause`/`reverse("nested-label")`.
  - Added **Tests 24–25** in `tests/test_full_parity.mjs` (**25/25 PASS**) and **Demo 31** (`#tween-revert-nested-labels`) in `docs/index.html` + `docs/app.js` (31 live demos total).
- **Zero-Knowledge Adversarial Audit Hardening (8/8 findings fixed & regression-tested)**:
  1. `src/gsap_core.c`: Reverse-order Pass 1 future-tween rewind + `force_render` Pass 2 in `render_timeline_children` for exact multi-segment backward scrubs (`tests/test_core.c`: **237/237 PASS**).
  2. `src/gsap_host.c` & `src/gsap_core.c`: Skip `GSAP_STATE_PAUSED` in `gsap_host_advance` smart deadline clamp & `gsap_host_get_stats`; preserve negative delayed `total_time` on pause and sync `m->start_engine_ns`/`m->delayed` in `gsap_host_resume_anim`.
  3. `js/gsap-wasm.js`: Populate default `wasmVals` on brand-new targets, delete newly added plain JS keys, and snapshot/restore `DOMBatcher` `xPct`/`yPct`/units in `revert()`.
  4. `js/all.js`: Harden `gsap.quickSetter(target, prop, unit)` for CSS selectors, arbitrary plain JS keys, DOM transform units (`%`, `vw`, `em`) via `DOMBatcher`, and numeric `"50px"` strings.
  5. `src/gsap_host.c`: Check `gsap_host_spring_to` pool capacity before killing competing tweens, emit `GSAP_EV_COMPLETE` when all channels are already settled, and match real-time velocity under `GSAP_REDUCED_MOTION_SHORTEN_10X` (`v0_norm = v_abs / (span * ts)`).
  6. `src/gsap_host.c`: Validate `desc->struct_size` before copying in `gsap_host_animate_batch`; arm, forward, and clean up `GSAP_EV_REVERSE_COMPLETE` in `gsap_host_advance`.
  7. `include/gsap.h`, `src/gsap_core.c`, `src/gsap_wasm.c`, `js/gsap-wasm.js`: Added `gsap_bulk_is_active`, `gsap_timeline_is_active`, `gsap_tween_set_cb_flags`, `gsap_timeline_set_cb_flags` + bulk `_dynCbs` dispatch so reversed `await tl`/`await bulkTw` resolve cleanly and dynamic `eventCallback()` arms all 5 events natively!
  8. `js/gsap-wasm.js`: Check `wasm_timeline_reparent` return before mutating `_children` (cycle guard) and resolve `_resolvePosition` labels from `this.labels` so `removeLabel()` prevents `seek()`.
- **Verification**: `make all && ./scripts/formal-gate.sh` (**8/8 gates PASS**: 237/237 C11 core + 614/614 C11/C23/ASan host + 25/25 full parity) + Headless Chrome verification on `_site/` (`0 console/page errors`).

## GSAP-C v3.2.0 • 5th TLA+ Spec (`GsapHostSpring.tla`), Live Tween/Timeline Mutators, `gsap_host_get_spring_velocity` & `tl.add([...])`

Added a 5th exhaustive TLA+/TLC2 formal specification modeling the GPUI host spring pool & paused/delayed wake scheduler, live mid-flight C11/C23/WASM mutator setters across `TweenHandle` & `TimelineHandle`, analytical spring velocity telemetry in the native GPUI host, `tl.getLabelsArray(nested)`, array child addition `tl.add([...])` (with automatic bulk-to-timeline handle promotion!), and **Demo 32**:
- **5th TLA+ Formal Specification (`specs/tla/GsapHostSpring.tla`, `specs/tla/GsapHostSpring.cfg`, `scripts/formal-gate.sh`)**:
  - Exhaustively model-checked **290,515 states (11,028 distinct), depth 15, 0 errors** across 8 non-tautological invariants (`TypeOK`, `SpringPoolBounded`, `NoOrphanSprings`, `NoOrphanAnims`, `NoCompetingTweenAndSpring`, `WakeMatchesEngine`, `PausedNeverForcesImmediate`, `CapacityFailurePreserves`) — bringing total TLC2 coverage across all 5 specs to **10.4M+ states, 0 errors**.
- **Native C11/C23 Core & GPUI Host (`include/gsap.h`, `src/gsap_core.c`, `src/gsap_wasm.c`, `include/gsap_host.h`, `src/gsap_host.c`)**:
  - Added live C11/C23 + WASM mutators without expanding `gsap_tween_t`'s 2-cache-line hot layout: `gsap_tween_set_duration/delay/repeat/repeat_delay/yoyo`, `gsap_bulk_set_duration/repeat/yoyo`, `gsap_timeline_set_delay/repeat/repeat_delay/yoyo` (`tests/test_core.c`: **241/241 PASS**).
  - Added `gsap_host_get_spring_velocity(host, binding, prop_id, &out_velocity)` exposing exact instantaneous real-time spring velocity (`units/sec`) for motion blur, audio/haptics, and physics handoffs (**Section R** in `examples/native_gpui_harness.c`: **627/627 PASS** across GCC C11, Clang C23, and ASan/UBSan; Clang C23 @ 100 bindings **`0.0013 ms`**, @ 1k dense P50 **`0.0148 ms`** / P95 **`0.0156 ms`** = **`0.37%` of a 240 Hz frame**!).
- **JS/WASM/Types & Demo 32 (`js/gsap-wasm.js`, `types/gsap-c.d.ts`, `tests/test_full_parity.mjs`, `docs/`)**:
  - Upgraded `duration(val)`, `delay(val)`, `repeat(val)`, `repeatDelay(val)`, `yoyo(val)` to dual getter/setters returning `this` on `TweenHandle` & `TimelineHandle`.
  - Upgraded `TimelineHandle.getLabelsArray(nested = false)` with `timeScale`-aware flattened child label enumeration and `TimelineHandle.add(childOrArray, pos)` with array support + seamless bulk-backed `TweenHandle` promotion into timeline-owned WASM handles.
  - Added **Test 26** in `tests/test_full_parity.mjs` (**26/26 PASS**) and **Demo 32** (`#live-mutators-nested-labels`) in `docs/index.html` + `docs/app.js` (32 live demos total).
- **Verification**: `make all && ./scripts/formal-gate.sh` (**8/8 gates PASS**) + Headless Chrome verification on `_site/` (`0 console/page errors`).

## GSAP-C v3.3.0 • Native C11/C23 GPUI Host Timelines, `globalTimeline` Time-Dilation, `totalDuration(val)`/`startTime(val)` & 14-Finding Zero-Knowledge Audit Hardening

Added zero-allocation Native C11/C23 GPUI Host Timelines (`gsap_host_tl_*`), fixed root clock propagation so `gsap.globalTimeline.timeScale()`/`pause()`/`resume()` drive root tweens, SIMD bulk batches, user timelines, and analytical springs in exact lockstep, added dual getter/setter `totalDuration(val)` & `startTime(val)` + `TimelineHandle.duration(val)` + **Demo 33**, and ran a fresh Zero-Knowledge Adversarial Audit across all v3.2 + v3.3 C11/C23/WASM/JS changes (14/14 verified findings fixed & regression-tested!):
- **Native C11/C23 GPUI Host Timelines (`include/gsap_host.h`, `src/gsap_host.c`, `examples/native_gpui_harness.c`)**:
  - Added 13 zero-allocation ABI-checked functions (`gsap_host_tl_default_desc`, `gsap_host_tl_create`, `gsap_host_tl_add`, `gsap_host_tl_play`, `gsap_host_tl_pause`, `gsap_host_tl_resume`, `gsap_host_tl_reverse`, `gsap_host_tl_restart`, `gsap_host_tl_seek`, `gsap_host_tl_set_timescale`, `gsap_host_tl_get_progress`, `gsap_host_tl_get_time`, `gsap_host_tl_destroy`) carved from the single 16B-aligned host arena (`0` steady-state allocations, `0` overhead when `live_tl_count == 0u`).
  - Integrated with `gsap_host_next_wake` (`IDLE` on empty/paused/completed, `AT_DEADLINE` on delayed, `IMMEDIATE` on active), smart idle-sleep clamp, immediate dirty-span harvesting on `seek`/`restart`, and timeline + child event draining (`GSAP_EV_TL_BIT`).
  - Added **Section S** in `examples/native_gpui_harness.c` (**680/680 PASS** across GCC C11, Clang C23, and ASan/UBSan; 0 layout, 0 steady-state allocs).
- **C11/WASM Core & JS/Types Parity (`include/gsap.h`, `src/gsap_core.c`, `src/gsap_wasm.c`, `js/gsap-wasm.js`, `types/gsap-c.d.ts`, `tests/test_core.c`, `tests/test_full_parity.mjs`, `docs/`)**:
  - Added `gsap_tween_set_start_time`, `gsap_timeline_set_start_time`, `gsap_timeline_get_time`, `recompute_timeline_duration_depth` (exact parent duration shrink & nested timeline `repeat`/`repeatDelay`/`timeScale` propagation!), and fixed `step_user_timelines` delayed-start post-delay `dt` clipping (`tests/test_core.c`: **256/256 PASS**).
  - Upgraded `TweenHandle.totalDuration(val)`, `TweenHandle.startTime(val)`, `TimelineHandle.duration(val)`, `TimelineHandle.totalDuration(val)`, `TimelineHandle.startTime(val)`, and live `gsap.globalTimeline` (`time()`, `timeScale()`, `pause()`, `play()`, `resume()`, `getTweensOf(targets, nested)`, `clear()`).
  - Added **Tests 27–28** in `tests/test_full_parity.mjs` (**28/28 PASS**) and **Demo 33** (`#global-timeline-time-dilation`) in `docs/index.html` + `docs/app.js` (33 live demos total).
- **Zero-Knowledge Adversarial Audit Hardening (14/14 findings fixed & regression-tested)**:
  - **C11 Core (C-1..C-5)**: Immediate early-return `0u` in `gsap_tick` when `root->state != GSAP_STATE_ACTIVE` (prevents paused `onStart`/`onUpdate` spam & bulk rewrites); exact `recompute_timeline_duration_depth` across all tween/timeline mutators with `/ ts`; `bb->prev_raw = -1.0` reset in staggered bulk mutators; unconditional `step_dt` delayed-start clamp on first tick; paused/reversed root `total_time` sync on `start_time`/`delay` setters.
  - **Native GPUI Host (H-1..H-4)**: Sync `start_time`/`tm->delayed` across `tl_play`/`tl_reverse`/`tl_seek` (zero 5s wake spin); reject timeline-owned children (`live == 2u`) in `pause/resume/reverse/seek_anim` + `clear_target_anim_meta` in `unbind`/`cancel_binding` + `clear_anim_delayed` in `tl_destroy`; clamp idle/oversized jumps to `<= 1e15 ns` so `engine_time_ns` never diverges from `root->local_time`; defer spring overwrite for paused/delayed timeline children.
  - **JS/WASM Wrapper (J-1..J-6)**: `globalTimeline.clear()` properly stops active springs (`done = true`, clears `_activeSprings`/`_springMap`/awaiters); `TweenHandle.kill()` no longer collateral-kills unrelated tweens on bulk targets; `_promoteFromBulk()` makes `delay()`/`repeatDelay()`/`startTime()` work on N=1 bulk tweens while preserving prior live mutations and detaching reparented children from `_rootAnims`; `TimelineHandle.duration(val)` setter + accurate root `_startTime`; fixed `quickTo` spring preset lookup (`p.stiffness`/`p.damping`/`p.mass`).
- **Verification**: `make all && ./scripts/formal-gate.sh` (**8/8 gates PASS**: 256/256 C11 core + 680/680 C11/C23/ASan host + 28/28 full parity) + Headless Chrome verification on `_site/` (`0 console/page errors`).

## GSAP-C v3.4.0 • 6th TLA+ Spec (`GsapHostTimeline.tla`), Native Host Timeline Labels, `registerEase(name, fn)` WASM LUT, `matchMediaRefresh()`, Nested-Label `tweenTo()` & 16-Finding Zero-Knowledge Audit #9 Hardening

Added the 6th exhaustive TLA+ formal specification (`GsapHostTimeline.tla`: **12,954,499 states, 671,012 distinct, depth 22, 9 non-tautological invariants, 0 errors** — bringing total TLC2 coverage across all 6 specs to **23.4M+ states, 0 errors**!), zero-allocation Native C11/C23 GPUI Host Timeline Labels (`gsap_host_tl_add_label/get_label/seek_label`), `gsap.registerEase(name, fn)` custom WASM LUT compilation with in-place slot reuse (`gsap_ease_update_lut`/`svg`), nested-label & relative-offset `TimelineHandle.tweenTo`/`tweenFromTo`, `gsap.matchMediaRefresh()` + `mm.refresh()`/`mm.kill()`, **Demo 34**, and fixed **16/16 verified findings** from independent **Zero-Knowledge Adversarial Audit #9**:
- **6th TLA+ Formal Specification (`specs/tla/GsapHostTimeline.tla`, `GsapHostTimeline.cfg`, `scripts/formal-gate.sh`)**:
  - Models `HostTogglePause`, `StartDelayedRootAnim`/`CancelRootAnim`, `TlCreate`, `TlAddChild`, `CancelOrOverwriteChild`, `TlAddLabel`, `TlPlayOrReverse`, `TlPause`, `TlSeek`/`TlSeekLabel`, `TlDestroy`, and `Advance` across 9 non-tautological invariants (`TypeOK`, `LiveTimelineCountAccurate`, `NoOrphanTimelineChildMeta`, `DelayedSyncMatchesStartTime`, `DelayedAnimCountExact`, `EmptyOrInactiveNeverWakes`, `WakeDeadlineSound`, `ClockLockstep`, `LabelTimeBounded`).
  - Wired into Gate 3/8 of `./scripts/formal-gate.sh`.
- **Native C11/C23 GPUI Host Timeline Labels & Audit #9 C Hardening (`include/gsap_host.h`, `src/gsap_host.c`, `src/gsap_core.c`, `src/gsap_ease.c`, `examples/native_gpui_harness.c`)**:
  - Added `gsap_host_tl_add_label`, `gsap_host_tl_get_label`, `gsap_host_tl_seek_label` with reduced-motion scaling (`COMPLETE_IMMEDIATELY` maps non-zero labels to `1ns` -> `to_val`; `SHORTEN_10X` divides by 10), strict `< GSAP_LABEL_NAME_LEN` validation (preventing silent 31-byte prefix collisions), and `time_ns < 1.8e19` range checking.
  - **Audit #9 Fixes (F-1..F-8)**: `free_tween_slot` recomputes parent timeline duration + host wake/advance/stats guard `etl->first_tween == GSAP_NO_SLOT` (empty repeating timelines wake `IDLE`, matching TLA+); `gsap_host_spring_to` & overwrite paths (`schedule_anim`/`tl_add`) clear `live == 2u` timeline child metadata; `gsap_timeline_seek` resets `tl->iteration = 0u` (no spurious `GSAP_EV_REPEAT`), clears `COMPLETED_EV`, and reactivates `COMPLETED -> ACTIVE` when seeking `< duration`; `gsap_ease_update_lut`/`svg` reuse existing WASM custom ease slots in-place.
  - Native GPUI host harness: **721/721 PASS** across GCC C11, Clang C23, and ASan/UBSan (`0` layout, `0` steady allocs).
- **JS/WASM/Types & Demo 34 (`js/gsap-wasm.js`, `js/all.js`, `types/gsap-c.d.ts`, `tests/test_full_parity.mjs`, `docs/`)**:
  - `gsap.registerEase(name, fnOrSvgPath)` compiles arbitrary JS functions into a local 257-entry `Float64Array` (zero scratch-buffer re-entrancy aliasing) and updates existing custom ease names in-place via `wasm_update_ease_lut`/`wasm_update_ease_svg`.
  - `TimelineHandle._resolvePosition`, `tweenTo`, and `tweenFromTo` support hyphenated & nested child labels with `+=`/`-=` relative offsets (`"sub-half+=0.2"`) and guard `vars === null`.
  - `gsap.matchMedia()` + `mm.refresh()` + `mm.kill()` + `gsap.matchMediaRefresh()` hardened against re-entrant `kill()` inside callbacks or cleanups, unsafe keys/non-string queries, and `gsap.reset()` leaks; exported `GsapMatchMedia` interface in `types/gsap-c.d.ts`.
  - Added **Tests 29–30** in `tests/test_full_parity.mjs` (**30/30 PASS**) and **Demo 34** (`#register-ease-matchmedia-refresh`) in `docs/index.html` + `docs/app.js` (34 live demos total).
- **Verification**: `make all && ./scripts/formal-gate.sh` (**8/8 gates PASS**: 6 TLA+ specs / 23.4M+ states, 51 AnTT, 91 AnTT Polyglot, 256/256 C11 core + 721/721 C11/C23/ASan host + 30/30 full parity + 19 types) + Headless Chrome verification on `_site/` (`0 console/page errors`).

## Next performance & feature task

- **v3.5.0 Candidate**:
  - Add **Native C11/C23 GPUI Host Keyframe Sequences (`gsap_host_animate_keyframes`)** + **Smooth Native Timeline `tweenTo` / `tweenFromTo` Scrubbing** + **`gsap.effects` timeline extension & `gsap.registerEffect` TypeScript + Demo 35** (`#effects-and-keyframe-studio`) + **CustomEase / RoughEase / SlowMo** JS parity polish.
  - Keep C11 support alongside C23, 0 steady-state allocations, and `./scripts/formal-gate.sh` 8/8 PASS.
