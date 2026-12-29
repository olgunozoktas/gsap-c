---
name: gsap-c
description: Build, upgrade, verify, benchmark, and integrate GSAP-C (olgunozoktas/gsap-c) — the formally verified C11/C23 + zero-runtime WebAssembly (Scalar & SIMD128) animation engine (v2.5.0, 0.63% @ 240 Hz O(active) Native GPUI Host, 17/17 Complete/Beyond GSAP parity, analytical C/WASM spring physics & spring quickTo, ScrollTrigger.batch, real ticker.lagSmoothing & globalTimeline, tl.tweenTo/tweenFromTo, gsap.getProperty/isTweening/getTweensOf, ScrollSmoother parallax, visual ScrollTrigger markers/velocity/rich snap, full Flip/Draggable/Observer, 23/23 sweep vs GSAP, sync imports, keyframes, complex CSS, MIT Bezier editor, inline plugins) verified with TLA+/TLC (4 specs), AnTT, AnTT Polyglot v2.0.0, and ASan/UBSan. Activate whenever working on gsap-c features, C11/C23/WASM kernel changes, native GPUI host integration, JS/DOM plugins, formal specs, benchmarks, or upgrades.
---
# GSAP-C Engineering, Verification & Upgrade Skill (v2.5.0)

Use this skill whenever developing, upgrading, auditing, benchmarking, or integrating **`olgunozoktas/gsap-c`** (`/home/antigravity/gsap-c`).

## 1. Repository & Architecture Map

- **Headers (`include/`)**: `gsap_types.h` (`GSAP_ALIGN16`, `GSAP_EV_TL_BIT`, `GSAP_EV_REVERSE_COMPLETE`, `GSAP_EASE_SPRING = 39`), `gsap_math.h`, `gsap_verified.h`, `gsap_ease.h`, `gsap_plugins.h`, `gsap_morphsvg.h`, `gsap_scrolltrigger.h` (`custom_axis`, `last_custom_pos`), `gsap_extended.h` (`gsap_spring_eval`, `gsap_spring_settle_time`, `gsap_ease_spring`), `gsap.h` (generational `gsap_bulk_batch_t` controls & `last_bulk_handle`), `gsap_host.h` (ABI v1 Native C11/C23 GPUI Host Adapter).
- **C11/C23 + Zero-Runtime WASM32 Sources (`src/`)**:
  - `src/gsap_verified.c` — 26 `@antt`-verified linear-arithmetic kernel helpers.
  - `src/gsap_math.c` — Hardened freestanding IEEE-754 double math for `wasm32`.
  - `src/gsap_ease.c` — 39 built-in eases (incl. analytical `GSAP_EASE_SPRING`) + `CustomEase` SVG & 257-entry LUT registration.
  - `src/gsap_plugins.c` — `Physics2D` (30Hz geometric damping), `MotionPath` (`u_lut`), 2D/3D matrices, `Snap`, RGB lerp, 1D/2D `Stagger`.
  - `src/gsap_morphsvg.c` — SVG parser (`M/L/H/V/C/S/Q/T/A/Z`, O(1) exponent DoS guard), de Casteljau subdivision, closed cyclic alignment, SIMD128 `f64x2` morph eval, and 2-digit-LUT zero-libc ASCII `gsap_morph_to_svg` (small-`cap` safe).
  - `src/gsap_scrolltrigger.c` — Generational handles, zone state machine, dual-event `event_mask`, pin exclusivity, instant & smooth exponential scrub, snap, plus `gsap_scrolltrigger_set_custom_axis` and `gsap_scrolltrigger_update_one` (for `containerAnimation`, custom `scroller`, `horizontal`).
  - `src/gsap_extended.c` — Analytical damped harmonic spring physics (`gsap_spring_eval`, O(1) envelope `gsap_spring_settle_time`, `gsap_ease_spring` for underdamped/critically damped/overdamped regimes), `PhysicsProps`, `DrawSVG`, `VelocityTracker`, `Inertia`, `ExpoScaleEase`, `CustomBounce` (+ squash), `CustomWiggle`, `ScrollSmoother`, `ScrambleText`, `gsap.utils`.
  - `src/gsap_core.c` — 16-byte aligned SoA 16-channel engine, hoisted dirty-array pointers + inlined verified bitset mark inside `gsap_tick`, `GSAP_CB_COMPLETE`-enabled non-repeating forward tween fast path with `(last_raw, last_dur)` division+ease cache + first-cycle fast path and inline ease-cached track rendering inside the general path, `gsap_tween_is_active()`, `gsap_timeline_resume()`, exact uniform-start zero-read SIMD128 bulk kernel, generational bulk batch handles (`eval_one_bulk_batch`, `paused`/`reversed`/`time_scale`/`local_time`/`gen`), dedicated strict-aliasing-clean 4096-entry bit-keyed stagger ease cache (`BulkCycle.tla`), `GSAP_EV_TL_BIT` timeline tagging, `GSAP_EV_REVERSE_COMPLETE`, `GSAP_TW_FLAG_NO_IMMEDIATE_RENDER`, `repeatDelay` hold, nested timeline pre-start skip & `tl.call` rewind reset.
  - `src/gsap_host.c` — 0.63%-at-240Hz O(active) Renderer-independent Native C11/C23 GPUI Host Adapter: single-arena O(1) swap-remove `live_anims[]` + `live_anim_pos[]` + `delayed_anim_count` (0 steady-state allocs, O(1) steady-state sweep/wake/ack fast-paths), clean-frame `pcount == 0` dirty path + batch `frame_gen = host->change_gen + 1u` dirty recording, **bit-exact incremental `prev_mask` stale-channel zeroing** + `__builtin_ctz` bit-iterated direct-channel `gsap_host_read_changes` (zero per-binding `memset`), native `GSAP_EASE_SPRING` auto-settle duration when `duration_ns == 0`, O(1) `pending_pos` swap-removal, per-slot `pending_write_gen` selective `acknowledge`, engine-time-anchored deadlines (`engine_time_ns`), reentrant-safe `drain_events`, damage classification (`COMPOSITE`/`PAINT`/`LAYOUT`).
  - `src/gsap_wasm.c` — Hardened `wasm_alloc` (rejects `> 256 MiB`), `wasm_init`, `wasm_tween_is_active`, `wasm_timeline_resume`, `wasm_last_bulk_handle`, `wasm_bulk_{pause,play,resume,reverse,restart,seek,progress,get_progress,set_timescale,get_timescale,kill}`, `wasm_scrolltrigger_set_custom_axis`, `wasm_scrolltrigger_update_one`, `wasm_spring_eval`, `wasm_spring_settle_time`, full WASM32 ABI exports.
- **Native Packaging**:
  - `dist/libgsap.a`, `dist/libgsap.so` (SONAME `libgsap.so.2`), `CMakeLists.txt` (`GSAP_C_ENABLE_C23`, `EXPORT_NAME gsap`, `gsap_cConfig.cmake`), `cmake/gsap_cConfig.cmake.in`, `gsap-c.pc.in` (multiarch `@CMAKE_INSTALL_FULL_LIBDIR@`).
- **JS/DOM Bridge, Synchronous Bundle, Types, Replay & DevTools (`js/`, `dist/`, `types/`)**:
  - `js/gsap-verified.js` — 6 `@antt`-verified JS bounds/index guards.
  - `js/css-complex.js` — Complex CSS string/unit/var/color/filter/clipPath/boxShadow/`calc()` engine: pre-compiled flat `Float64Array` descriptors, 64-entry `SPEC_CACHE`, 1-entry `(lastR, lastVal)` dedup cache, smart filter identity starts, color normalization, CSS injection rejection.
  - `js/dom-batcher.js` — Cached `element.style`, finite-safe `r4`, single-entry format cache, `width`/`height >= 0`, `Rz*Ry*Rx` order, detached buffer check, `color` vs `backgroundColor` switching, dense mask support, `xPercent`/`yPercent` & non-px unit `x`/`y` transform prefix.
  - `js/scroll-trigger.js` — Multi-target `scrub` & `toggleActions`, `endTrigger`, automatic `<div class="pin-spacer">` + `ResizeObserver` reflow, `containerAnimation`, custom `scroller`, `horizontal: true`, zero-`innerHTML` visual `markers` (`true | { startColor, endColor, fontSize, indent }`), `st.getVelocity()` (px/s), rich `snap` (`number | number[] | fn | "labels" | "labelsDirectional" | { snapTo, duration, delay, ease, directional, onStart, onComplete }`), `st.resolveSnap()`, `ScrollTrigger.batch(targets, { interval, batchMax, once, onEnter/Leave/EnterBack/LeaveBack })` + `.flush()`, `refreshPriority`, `invalidateOnRefresh`, `onRefresh`, `getAll()`, `killAll()`.
  - `js/gsap-wasm.js` — `canBulkRoute` enabled for `list.length >= 1`, V8 TurboFan-inlineable `_syncDirty` split (`_syncMask002B`, `_syncMaskFast`, `_syncGeneral`), stabilized constructor hidden class, `TweenHandle.targets()`/`isActive()`, `TimelineHandle.labels`/`time()`/`recent()`/`getChildren()`/`clear()`/`tweenTo()`/`tweenFromTo()`, `gsap.getProperty()` (direct + curried), `gsap.isTweening()` (incl. `springTo`), `gsap.getTweensOf()`, `SPRING_PRESETS` + `ease: "spring(k, c, m)"` auto-duration + `gsap.springTo()` + **velocity-preserving spring `gsap.quickTo()`**, GSAP 3.9+ `keyframes`, `gsap.exportRoot()`, `gsap.globalTimeline`, `gsap.prefersReducedMotion()` / `gsap.config()`, `ticker.deltaRatio()`, real `ticker.lagSmoothing(threshold, adjustedLag)` + `applyLagSmoothing()`, `createGsapWasmSync()`, `_viewGen` memory-grow guard, `_numBox` reuse.
  - `js/plugins.js` — Full parity for `Flip`, `Draggable`, `Observer`, `ScrollSmoother` (`effects: true`, `[data-speed]`/`[data-lag]` real parallax layers, `scrollTo()`, `getVelocity()`, `kill()`), MIT open-source zero-`innerHTML` **`MotionPathHelper.editPath()`**, and zero-`innerHTML` `CodePlugin`.
  - `js/all.js` — `attachFullPlugins(gsap)` with inline plugin syntax (`gsap._inlinePluginHook`) for all 8 plugins (`morphSVG`, `drawSVG`, `text`, `scrambleText`, `motionPath`, `inertia`, `scrollTo`, `code`), `gsap.MotionPathHelper`, `createFullGsapSync()`, `context().revert()` / `kill()`, `quickSetter`, `matchMedia`, `registerEffect`.
  - `js/sync.js` & `dist/gsap-wasm-inline.js` — True 100% synchronous top-level ESM import (`import gsap, { ScrollTrigger, Flip, Draggable, Observer, MotionPathHelper } from 'gsap-c/sync'`); generated by zero-Node Python script `scripts/gen-sync-wasm.py`.
  - `js/replay.js` — Deterministic portable scene v1 (`gsap-c.scene/v1` + `gsap-c.replay/v1`).
  - `js/inspector.js` — Dev-only stage profiler (`attachDevInspector`), **strictly excluded** from production `_site/` and npm `package.json` `files`.
  - `types/gsap-c.d.ts`, `types/sync.d.ts`, `types/replay.d.ts`, `types/inspector.d.ts` — Subpath TypeScript declarations (`package.json` v2.5.0).
- **Formal Specs, Charts, Handoff & Gate (`specs/`, `scripts/`, `docs/`, `assets/charts/`)**:
  - `specs/tla/GsapEngine.tla` (7 invariants; 4,926,153 states, depth 20, 0 errors)
  - `specs/tla/ScrollTrigger.tla` (6 invariants; 366 states, depth 5, 0 errors)
  - `specs/tla/GsapHost.tla` (8 non-tautological invariants; 5,180,945 states, depth 22, 0 errors)
  - `specs/tla/BulkCycle.tla` (1,152 states, 0 errors)
  - `specs/antt/src/Lib.antt` + `antt-project.json` (51 declarations admitted, 0 holes; relative `../../../antt-polyglot/lib`)
  - `AGENTS.md` + `docs/HANDOFF.md` — Contributor workflow rules & release benchmark handoff log (always update `docs/HANDOFF.md` at every milestone!).
  - `scripts/formal-gate.sh` — Full 8/8 formal + C11/C23 + ASan/UBSan + Oracle + Parity (`test_wasm`, `test_capabilities`, `test_audit_regressions`, `test_full_parity`, `test_types`) + Supply-Chain gate.
  - `scripts/generate-readme-charts.py` — Pure Python generator for 8 zero-CDN Light+Dark SVG benchmark charts in `assets/charts/`.

## 2. Hard Engineering & Verification Invariants

1. **Compiler & Linker Flags (`Makefile`, `CMakeLists.txt`)**:
   - WASM32 builds MUST keep: `--target=wasm32 -std=c11 -O3 -flto -fno-math-errno -fno-trapping-math -mbulk-memory -mnontrapping-fptoint -nostdlib -Wall -Wextra -Werror -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,--stack-first`.
   - Never use `-ffast-math`. Keep `chmod 0644 dist/gsap*.wasm`.
   - Native C11 (`gcc -std=c11 -O3 -Wall -Wextra -Werror`) AND Clang C23 (`clang -std=c23 -O3 -Wall -Wextra -Werror`) AND ASan/UBSan (`-fsanitize=address,undefined,float-cast-overflow`) must all pass with 0 warnings.
2. **V8 Hot-Path Invariants (`js/gsap-wasm.js`)**:
   - Keep `_syncDirty` split into small TurboFan-inlineable helpers (`_syncMask002B`, `_syncMaskFast`, `_syncGeneral`).
   - Keep `GsapWasm` constructor hidden class stable; never check `this._memory.buffer` inside hot loops (use `_viewGen`).
3. **AnTT Polyglot v2.0.0 Rules**:
   - All `src/*.c` files MUST use relative includes (`#include "../include/..."`) so standalone `gcc -fsyntax-only` passes.
   - Inside `src/gsap_verified.c`: linear arithmetic over ℕ, plain integer literals (no `u` suffix), no `#define` macros, no variable×variable products -> 91 proved, 0 refused, 0 skipped.
4. **Security & Supply-Chain Invariants**:
   - Zero npm dependencies, zero external CDN URLs (`docs/` & `examples/`), zero `innerHTML`/`eval`/`new Function`, strict CSP in `docs/index.html` and `examples/browser-demo.html` (all JS in external `.js` files).
   - Zero Node.js required for building WASM, `dist/gsap-wasm-inline.js`, SVG charts, or `_site/` docs.
   - Never ship `js/inspector.js`, `examples/compare-gsap.html`, or `ref/` in `_site/` or npm `package.json` `files`.
   - Keep GitHub Actions disabled (`enabled: false`) unless user explicitly re-enables them.

## 3. Standard Upgrade Workflow

1. **Implement C11/C23 / WASM / JS / Spec changes** following the invariants above.
2. **Run the Full 8/8 Formal, Sanitizer, Parity & Supply-Chain Gate**:
   ```bash
   make all && ./scripts/formal-gate.sh
   ```
   Verifies TLC (4/4 specs), AnTT Kernel (51 admitted), AnTT Polyglot (91 proved + SARIF), WASM Scalar+SIMD128 + `sync-bundle` + C11 + C23 + ASan/UBSan (`225 core + 505 host`), Oracle (`4/4`) + WASM (`698/698`) + Capabilities (`17/17`) + Audit Regressions (`15/15`) + Full Parity (`17/17`) + Types (`19/19`), and Zero-Node Supply-Chain (`6/6`) + `_site/` staging.
3. **Update `docs/HANDOFF.md` & `docs/COMPATIBILITY.md`** with before/after benchmarks, active fractions, allocations, and reproduction commands.
4. **Visually Verify Docs & Demos in Real Headless Chrome**:
   Serve `_site/`, verify 0 console errors & 0 page errors across Light/Dark docs, Showcase Studio, and Migration Dashboard, and inspect rendered screenshots.
5. **MANDATORY — Upgrade This Skill Every Time**:
   Update BOTH `.agents/skills/gsap-c/SKILL.md` AND the registered Antigravity `gsap-c` skill via `update_skill`.

## 4. Current Verified Baseline (v2.5.0 — 0.63% @ 240 Hz GPUI Host + 17/17 Complete/Beyond + 8/8 Formal Gate PASS)

- **Compatibility Matrix (`docs/COMPATIBILITY.md`)**: **17 / 17 Complete or Complete + Beyond** (zero Partial or Missing rows).
- **WASM & Sync Sizes**: `dist/gsap.wasm` 96 KB | `dist/gsap-simd.wasm` 96 KB (`34 KB` gzipped) | `dist/gsap-wasm-inline.js` 257 KB (sync compile `~2.1 ms` in Chrome).
- **Formal Gate (8/8 PASS)**:
  - TLC (4 specs): `GsapEngine.tla` 4,926,153 states | `ScrollTrigger.tla` 366 states | `GsapHost.tla` 5,180,945 states | `BulkCycle.tla` 1,152 states — 0 errors.
  - AnTT Kernel: 51 admitted, 0 holes | AnTT Polyglot v2.0.0: 91 proved (34 contracts, 57 guards), `gcc` 10/10 + `node --check` 10/10 PASS.
  - Tests: `225` C11 core + `505` C11/C23/ASan GPUI host + `698` WASM + `17` capabilities/10k stress + `15` audit regressions + `17` full parity + `19` subpath types + `4` oracle + `6/6` supply-chain PASS.
- **Verified Native C23 O(active) GPUI Host (`make test-c23`, 0 layout, 0 steady allocs)**:
  - `100 (100%)`: P50 **`0.0022 ms`** (`−48%` vs v2.2) | `1,000 (10%)`: P50 **`0.0022 ms`** / P95 **`0.0023 ms`** / P99 **`0.0023 ms`** (**5.1× faster**)
  - `1,000 (100%)`: P50 **`0.0225 ms`** (`−49%`) / P95 **`0.0261 ms`** (**`0.63%` of a 240 Hz frame — 2.38× faster!**)
  - `10,000 (10%)`: P50 **`0.0226 ms`** (**2.10× faster**) / P95 **`0.0271 ms`** (**2.79× faster**)
  - `10,000 (100%)`: P50 **`0.4107 ms`** (`−37%`) / P95 **`0.4576 ms`** (**1.61× faster**)
- **Verified Web Benchmarks (23/23 Clean Sweep vs Official GSAP 3.15.1)**:
  - Node E2E (`N=1` `1.04×`, `N=10` `1.91×`, `N=10k` unif `5.74×` / hetero `1.67×`, Mock DOM 5k `7.57×` / `2.16×`), Real Headless Chrome 1,000 DOM (16/16 wins: compositor `2.13×`, staggered `3.71×`, layout `1.76×`, complex CSS `1.63×`), Bulk 50k SoA (`93.9×` uniform / `54.0×` hetero), 2D Stagger 20k (`74.37×`).
- **Docs, Charts & Examples**: 24 live demos in `docs/index.html` (incl. Demo 24 `ScrollTrigger.batch` + spring `quickTo`) + theme-aware `assets/charts/bench_{e2e,chrome,bulk,gpui_formal}_{dark,light}.svg`, 6-stage Showcase Studio `examples/browser-demo.html` (with `exportRoot()` global playback controls), `examples/migration-dashboard.html`, `examples/07-springs-keyframes-sync.mjs`, `examples/native_gpui_harness.c`.
