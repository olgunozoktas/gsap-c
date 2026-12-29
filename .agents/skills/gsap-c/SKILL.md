---
name: gsap-c
description: Build, upgrade, verify, benchmark, and integrate GSAP-C (olgunozoktas/gsap-c) — the formally verified C11/C23 + zero-runtime WebAssembly (Scalar & SIMD128) animation engine (v2.9.0, O(active) Native GPUI Host with zero-write first-cycle repeating/yoyo 2-cache-line gsap_tick + register-hoisted hot loop + 16B pending slots, 0.0017 ms @ 100 / 0.0175 ms @ 1k / 0.320 ms P50 & 0.390 ms P95 @ 10k dense / sub-1 ms ASan 10k, 17/17 Complete/Beyond GSAP parity, complete Tween/Timeline state getters/setters + recursive tl.getById(), analytical C/WASM spring physics & spring quickTo, ScrollTrigger.batch/getById/sort, Timeline currentLabel/nextLabel/previousLabel/addPause/remove/shiftChildren/invalidate/tweenTo, gsap.getById/defaults/parseEase, React-ref utils.selector, real ticker.lagSmoothing & globalTimeline, gsap.getProperty/isTweening/getTweensOf, ScrollSmoother parallax, visual ScrollTrigger markers/velocity/rich snap, full Flip/Draggable/Observer, 23/23 sweep vs GSAP, sync imports, keyframes, complex CSS, MIT Bezier editor, inline plugins) verified with TLA+/TLC (4 specs), AnTT, AnTT Polyglot v2.0.0, and ASan/UBSan. Activate whenever working on gsap-c features, C11/C23/WASM kernel changes, native GPUI host integration, JS/DOM plugins, formal specs, benchmarks, or upgrades.
---
# GSAP-C Engineering, Verification & Upgrade Skill (v2.9.0)

Use this skill whenever developing, upgrading, auditing, benchmarking, or integrating **`olgunozoktas/gsap-c`** (`/home/antigravity/gsap-c`).

## 1. Repository & Architecture Map

- **Headers (`include/`)**: `gsap_types.h` (`GSAP_ALIGN16`, `GSAP_EV_TL_BIT`, `GSAP_EV_REVERSE_COMPLETE`, `GSAP_EASE_SPRING = 39`), `gsap_math.h`, `gsap_verified.h`, `gsap_ease.h`, `gsap_plugins.h`, `gsap_morphsvg.h`, `gsap_scrolltrigger.h` (`custom_axis`, `last_custom_pos`), `gsap_extended.h` (`gsap_spring_eval`, `gsap_spring_settle_time`, `gsap_ease_spring`), `gsap.h` (2-cache-line read-only hot `gsap_tween_t` with interleaved `inline_sc[4][2]`, generational `gsap_bulk_batch_t` controls & `last_bulk_handle`), `gsap_host.h` (ABI v1 Native C11/C23 GPUI Host Adapter).
- **C11/C23 + Zero-Runtime WASM32 Sources (`src/`)**:
  - `src/gsap_verified.c` — 26 `@antt`-verified linear-arithmetic kernel helpers.
  - `src/gsap_math.c` — Hardened freestanding IEEE-754 double math for `wasm32`.
  - `src/gsap_ease.c` — 39 built-in eases (incl. analytical `GSAP_EASE_SPRING`) + `CustomEase` SVG & 257-entry LUT registration.
  - `src/gsap_plugins.c` — `Physics2D` (30Hz geometric damping), `MotionPath` (`u_lut`), 2D/3D matrices, `Snap`, RGB lerp, 1D/2D `Stagger`.
  - `src/gsap_morphsvg.c` — SVG parser (`M/L/H/V/C/S/Q/T/A/Z`, O(1) exponent DoS guard), de Casteljau subdivision, closed cyclic alignment, SIMD128 `f64x2` morph eval, and 2-digit-LUT zero-libc ASCII `gsap_morph_to_svg` (small-`cap` safe).
  - `src/gsap_scrolltrigger.c` — Generational handles, zone state machine, dual-event `event_mask`, pin exclusivity, instant & smooth exponential scrub, snap, plus `gsap_scrolltrigger_set_custom_axis` and `gsap_scrolltrigger_update_one`.
  - `src/gsap_extended.c` — Analytical damped harmonic spring physics (`gsap_spring_eval`, O(1) envelope `gsap_spring_settle_time`, `gsap_ease_spring`), `PhysicsProps`, `DrawSVG`, `VelocityTracker`, `Inertia`, `ExpoScaleEase`, `CustomBounce`, `CustomWiggle`, `ScrollSmoother`, `ScrambleText`, `gsap.utils`.
  - `src/gsap_core.c` — 16-byte aligned SoA 16-channel engine, **100% read-only steady-state `gsap_tick` for both non-repeating AND first-cycle repeating/yoyo tweens** (`rep == 0 || (dur > 0.0 && raw < dur - TINY)`, zero writes to `gsap_tween_t` while active; analytical active progress in `gsap_tween_get_progress` & sync in `gsap_tween_pause`) + **register-hoisted `ti`/`ac`/`dc` hot loop** + **2-cache-line interleaved `inline_sc[4][2]`** (`bytes 0..119`, unrolled 1–4 switch in both fast & general paths), pointer-hoisted deduplicated `gsap_clear_frame_buffers`, inlined verified bitset mark inside `gsap_tick`, `(last_raw, last_dur)` division+ease cache, generational bulk batch handles, strict-aliasing-clean 4096-entry stagger ease cache (`BulkCycle.tla`), `GSAP_EV_TL_BIT`, `GSAP_EV_REVERSE_COMPLETE`, `GSAP_TW_FLAG_NO_IMMEDIATE_RENDER`, `repeatDelay` hold, nested timeline pre-start skip & `tl.call` rewind reset.
  - `src/gsap_host.c` — Sub-0.5%-at-240Hz O(active) Renderer-independent Native C11/C23 GPUI Host Adapter: **16-byte `host_pending_slot_t`** (4 slots/cache line with mirrored `live` bit; zero `bindings[]` reads in `advance`/`acknowledge`), **fused engine dirty harvest & clear** (single pass over `dirty_list[]`), **branchless compositor `(x, y, opacity)` fast path** + bit-exact incremental `prev_mask` stale-channel zeroing in `gsap_host_read_changes`, single-arena O(1) swap-remove `live_anims[]` + `live_anim_pos[]` + `delayed_anim_count` (0 steady-state allocs, O(1) steady-state sweep/wake/ack fast-paths), native `GSAP_EASE_SPRING` auto-settle duration when `duration_ns == 0`, selective `acknowledge`, reentrant-safe `drain_events`, damage classification (`COMPOSITE`/`PAINT`/`LAYOUT`).
  - `src/gsap_wasm.c` — Hardened `wasm_alloc` (rejects `> 256 MiB`), full WASM32 ABI exports.
- **Native Packaging**:
  - `dist/libgsap.a`, `dist/libgsap.so` (SONAME `libgsap.so.2`), `CMakeLists.txt` (`GSAP_C_ENABLE_C23`, `EXPORT_NAME gsap`, `gsap_cConfig.cmake`), `cmake/gsap_cConfig.cmake.in`, `gsap-c.pc.in`.
- **JS/DOM Bridge, Synchronous Bundle, Types, Replay & DevTools (`js/`, `dist/`, `types/`)**:
  - `js/gsap-verified.js` — 6 `@antt`-verified JS bounds/index guards.
  - `js/css-complex.js` — Pre-compiled flat `Float64Array` complex CSS engine (`calc`, `vw/vh/%/em/rem`, `--*`, `clipPath`, `filter`, `boxShadow`, gradients, CSS injection rejection).
  - `js/dom-batcher.js` — Cached `element.style`, finite-safe `r4`, single-entry format cache, `xPercent`/`yPercent`.
  - `js/scroll-trigger.js` — Full `ScrollTrigger` (`endTrigger`, `pinSpacer` + `ResizeObserver`, `containerAnimation`, custom `scroller`, `horizontal`, zero-`innerHTML` visual `markers`, `getVelocity()`, rich `snap`, `ScrollTrigger.batch()` + `.flush()`, `getById()`, `sort()`, `clearScrollMemory()`, `invalidateOnRefresh` calling `animation.invalidate()`).
  - `js/gsap-wasm.js` — `canBulkRoute` (`list.length >= 1`), V8 TurboFan-inlineable `_syncDirty` split, `vars.id` + `gsap.getById()`, complete `TweenHandle` & `TimelineHandle` state getters/setters (`duration()`, `totalDuration()`, `delay()`, `repeat()`, `repeatDelay()`, `yoyo()`, `startTime()`, `endTime()`, `time(v)`, `totalTime(v)`, `totalProgress(v)`, `paused(v)`, `reversed(v)`, `isActive()`), recursive `TimelineHandle.getById(id)`, `invalidate()`, `TimelineHandle.labels`/`currentLabel()`/`nextLabel()`/`previousLabel()`/`addPause()`/`remove()`/`removeLabel()`/`recent()`/`getChildren()`/`shiftChildren()`/`clear()`/`tweenTo()`/`tweenFromTo()`, `gsap.defaults()`, `gsap.parseEase()`, `gsap.getProperty()`, `gsap.isTweening()`, `gsap.getTweensOf()`, CSS-selector `killTweensOf()`, `gsap.springTo()`, velocity-preserving spring `gsap.quickTo()`, GSAP 3.9+ `keyframes`, `gsap.exportRoot()`, `gsap.globalTimeline`, `gsap.prefersReducedMotion()` / `gsap.config()`, `ticker.deltaRatio()`, real `ticker.lagSmoothing()` + `applyLagSmoothing()`.
  - `js/plugins.js` — Full parity for `Flip`, `Draggable`, `Observer`, `ScrollSmoother` (`effects: true`, `[data-speed]`/`[data-lag]`, `scrollTo()`, `getVelocity()`, `kill()`), `gsap.utils` (incl. explicit-scope `toArray()`, React/Vue ref-aware `selector({ current })`, `splitColor()`, `unitize()`, `getUnit()`, `checkPrefix()`, `shuffle()`), MIT zero-`innerHTML` **`MotionPathHelper.editPath()`**, and zero-`innerHTML` `CodePlugin`.
  - `js/all.js`, `js/sync.js`, `dist/gsap-wasm-inline.js`, `js/replay.js`, `js/inspector.js` (excluded from `_site/` & npm), `types/*.d.ts` (`package.json` v2.9.0).
- **Formal Specs, Charts, Handoff & Gate (`specs/`, `scripts/`, `docs/`, `assets/charts/`)**:
  - `specs/tla/{GsapEngine,ScrollTrigger,GsapHost,BulkCycle}.tla`, `specs/antt/src/Lib.antt`, `AGENTS.md`, `docs/HANDOFF.md`, `scripts/formal-gate.sh`, `scripts/generate-readme-charts.py`.

## 2. Hard Engineering & Verification Invariants

1. **Compiler & Linker Flags (`Makefile`, `CMakeLists.txt`)**:
   - WASM32 builds MUST keep: `--target=wasm32 -std=c11 -O3 -flto -fno-math-errno -fno-trapping-math -mbulk-memory -mnontrapping-fptoint -nostdlib -Wall -Wextra -Werror -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,--stack-first`.
   - Never use `-ffast-math`. Keep `chmod 0644 dist/gsap*.wasm`.
   - Native C11 (`gcc -std=c11 -O3 -Wall -Wextra -Werror`), Clang C23 (`clang -std=c23 -O3 -Wall -Wextra -Werror`), and ASan/UBSan (`-fsanitize=address,undefined,float-cast-overflow`) must all pass with 0 warnings.
2. **V8 Hot-Path Invariants (`js/gsap-wasm.js`)**:
   - Keep `_syncDirty` split into small TurboFan-inlineable helpers (`_syncMask002B`, `_syncMaskFast`, `_syncGeneral`).
   - Keep `GsapWasm` constructor hidden class stable; never check `this._memory.buffer` inside hot loops (use `_viewGen`).
3. **AnTT Polyglot v2.0.0 Rules**:
   - All `src/*.c` files MUST use relative includes (`#include "../include/..."`).
   - Inside `src/gsap_verified.c`: linear arithmetic over ℕ, plain integer literals, no `#define` macros -> 91 proved, 0 refused, 0 skipped.
4. **Security & Supply-Chain Invariants**:
   - Zero npm dependencies, zero external CDN URLs (`docs/` & `examples/`), zero `innerHTML`/`eval`/`new Function`, strict CSP in `docs/index.html` and `examples/browser-demo.html`.
   - Zero Node.js required for building WASM, `dist/gsap-wasm-inline.js`, SVG charts, or `_site/` docs.
   - Never ship `js/inspector.js`, `examples/compare-gsap.html`, or `ref/` in `_site/` or npm `package.json` `files`.
   - Keep GitHub Actions disabled (`enabled: false`) unless user explicitly re-enables them.

## 3. Standard Upgrade Workflow

1. **Implement C11/C23 / WASM / JS / Spec changes** following the invariants above.
2. **Run the Full 8/8 Formal, Sanitizer, Parity & Supply-Chain Gate**:
   ```bash
   make all && ./scripts/formal-gate.sh
   ```
   Verifies TLC (4/4 specs), AnTT Kernel (51 admitted), AnTT Polyglot (91 proved + SARIF), WASM Scalar+SIMD128 + `sync-bundle` + C11 + C23 + ASan/UBSan (`232 core + 514 host`), Oracle (`4/4`) + WASM (`698/698`) + Capabilities (`17/17`) + Audit Regressions (`15/15`) + Full Parity (`21/21`) + Types (`19/19`), and Zero-Node Supply-Chain (`6/6`) + `_site/` staging.
3. **Update `docs/HANDOFF.md` & `docs/COMPATIBILITY.md`** with before/after benchmarks, active fractions, allocations, and reproduction commands.
4. **Visually Verify Docs & Demos in Real Headless Chrome**:
   Serve `_site/`, verify 0 console errors & 0 page errors across Light/Dark docs, Showcase Studio, and Migration Dashboard, and inspect rendered screenshots.
5. **MANDATORY — Upgrade This Skill Every Time**:
   Update BOTH `.agents/skills/gsap-c/SKILL.md` AND the registered Antigravity `gsap-c` skill via `update_skill`.

## 4. Current Verified Baseline (v2.9.0 — Zero-Write Repeating/Yoyo 2-CL Tick + Register-Hoisted Loop + 17/17 Complete/Beyond + 8/8 Gate PASS)

- **Compatibility Matrix (`docs/COMPATIBILITY.md`)**: **17 / 17 Complete or Complete + Beyond** (zero Partial or Missing rows).
- **WASM & Sync Sizes**: `dist/gsap.wasm` 97 KB | `dist/gsap-simd.wasm` 98 KB (`34 KB` gzipped) | `dist/gsap-wasm-inline.js` 261 KB (sync compile `~2.1 ms` in Chrome).
- **Formal Gate (8/8 PASS)**:
  - TLC (4 specs): `GsapEngine.tla` 4,926,153 states | `ScrollTrigger.tla` 366 states | `GsapHost.tla` 5,180,945 states | `BulkCycle.tla` 1,152 states — 0 errors.
  - AnTT Kernel: 51 admitted, 0 holes | AnTT Polyglot v2.0.0: 91 proved (34 contracts, 57 guards), `gcc` 10/10 + `node --check` 10/10 PASS.
  - Tests: `232` C11 core + `514` C11/C23/ASan GPUI host + `698` WASM + `17` capabilities/10k stress + `15` audit regressions + `21` full parity + `19` subpath types + `4` oracle + `6/6` supply-chain PASS.
- **Verified Native C11/C23 O(active) GPUI Host (`make test-host && make test-c23 && make asan`, 0 layout, 0 steady allocs)**:
  - `100 (100%)`: P50 **`0.0017 ms`** (Clang C23) / **`0.0019 ms`** (GCC C11) — **1.8× faster than v2.8**!
  - `1,000 (10%)`: P50 **`0.0017 ms`**, P95 **`0.0017 ms`** (**2.94× faster** vs v2.2)
  - `1,000 (100%)`: P50 **`0.0175 ms`** (GCC) / **`0.0187 ms`** (Clang), P95 **`0.0203 ms`** (**`0.49%` of a 240 Hz frame**)
  - `10,000 (100%)`: P50 **`0.3200 ms`** (Clang) / **`0.3263 ms`** (GCC), P95 **`0.3896 ms` / `0.3957 ms`** (**BOTH compilers sub-0.40 ms P95!**)
  - `ASan + UBSan 10,000 (100%)`: P50 **`0.9645 ms`** (**first time EVER sub-1 ms under ASan+UBSan — −22%!**)
- **Verified Web Benchmarks (23/23 Clean Sweep vs Official GSAP 3.15.1)**:
  - Node E2E (`N=1` `1.04×`, `N=10` `1.91×`, `N=10k` unif `5.74×` / hetero `1.67×`, Mock DOM 5k `7.57×` / `2.16×`), Real Headless Chrome 1,000 DOM (16/16 wins: compositor `2.13×`, staggered `3.71×`, layout `1.76×`, complex CSS `1.63×`), Bulk 50k SoA (`93.9×` uniform / `54.0×` hetero), 2D Stagger 20k (`74.37×`).
- **Docs, Charts & Examples**: 28 live demos in `docs/index.html` (incl. Demo 28 nested Timeline State Inspector & recursive `tl.getById()`) + theme-aware `assets/charts/bench_{e2e,chrome,bulk,gpui_formal}_{dark,light}.svg`, 6-stage Showcase Studio `examples/browser-demo.html`, `examples/migration-dashboard.html`, `examples/07-springs-keyframes-sync.mjs`, `examples/native_gpui_harness.c`.
