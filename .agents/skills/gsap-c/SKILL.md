---
name: gsap-c
description: Build, upgrade, verify, benchmark, and integrate GSAP-C (olgunozoktas/gsap-c) — the formally verified C11/C23 + zero-runtime WebAssembly (Scalar & SIMD128) animation engine (v2.8.0, 0.43% @ 240 Hz O(active) Native GPUI Host with zero-write steady-state tick, 2-cache-line inline_sc, 16B pending slots & 0.32 ms @ 10k dense, 17/17 Complete/Beyond GSAP parity, analytical C/WASM spring physics & spring quickTo, ScrollTrigger.batch/getById/sort, Timeline currentLabel/nextLabel/previousLabel/addPause/remove/shiftChildren/invalidate/tweenTo, gsap.getById/defaults/parseEase, React-ref utils.selector, real ticker.lagSmoothing & globalTimeline, gsap.getProperty/isTweening/getTweensOf, ScrollSmoother parallax, visual ScrollTrigger markers/velocity/rich snap, full Flip/Draggable/Observer, 23/23 sweep vs GSAP, sync imports, keyframes, complex CSS, MIT Bezier editor, inline plugins) verified with TLA+/TLC (4 specs), AnTT, AnTT Polyglot v2.0.0, and ASan/UBSan. Activate whenever working on gsap-c features, C11/C23/WASM kernel changes, native GPUI host integration, JS/DOM plugins, formal specs, benchmarks, or upgrades.
---
# GSAP-C Engineering, Verification & Upgrade Skill (v2.8.0)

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
  - `src/gsap_core.c` — 16-byte aligned SoA 16-channel engine, **100% read-only steady-state `gsap_tick`** (zero writes to `gsap_tween_t` while active; analytical active progress in `gsap_tween_get_progress` & sync in `gsap_tween_pause`) + **2-cache-line interleaved `inline_sc[4][2]`** (`bytes 0..119`, unrolled 1–4 switch), pointer-hoisted deduplicated `gsap_clear_frame_buffers`, inlined verified bitset mark inside `gsap_tick`, `GSAP_CB_COMPLETE`-enabled non-repeating forward tween fast path with `(last_raw, last_dur)` division+ease cache, generational bulk batch handles, strict-aliasing-clean 4096-entry stagger ease cache (`BulkCycle.tla`), `GSAP_EV_TL_BIT`, `GSAP_EV_REVERSE_COMPLETE`, `GSAP_TW_FLAG_NO_IMMEDIATE_RENDER`, `repeatDelay` hold, nested timeline pre-start skip & `tl.call` rewind reset.
  - `src/gsap_host.c` — 0.43%-at-240Hz O(active) Renderer-independent Native C11/C23 GPUI Host Adapter: **16-byte `host_pending_slot_t`** (4 slots/cache line with mirrored `live` bit; zero `bindings[]` reads in `advance`/`acknowledge`), **fused engine dirty harvest & clear** (single pass over `dirty_list[]`), **branchless compositor `(x, y, opacity)` fast path** + bit-exact incremental `prev_mask` stale-channel zeroing in `gsap_host_read_changes`, single-arena O(1) swap-remove `live_anims[]` + `live_anim_pos[]` + `delayed_anim_count` (0 steady-state allocs, O(1) steady-state sweep/wake/ack fast-paths), native `GSAP_EASE_SPRING` auto-settle duration when `duration_ns == 0`, selective `acknowledge`, reentrant-safe `drain_events`, damage classification (`COMPOSITE`/`PAINT`/`LAYOUT`).
  - `src/gsap_wasm.c` — Hardened `wasm_alloc` (rejects `> 256 MiB`), full WASM32 ABI exports.
- **Native Packaging**:
  - `dist/libgsap.a`, `dist/libgsap.so` (SONAME `libgsap.so.2`), `CMakeLists.txt` (`GSAP_C_ENABLE_C23`, `EXPORT_NAME gsap`, `gsap_cConfig.cmake`), `cmake/gsap_cConfig.cmake.in`, `gsap-c.pc.in`.
- **JS/DOM Bridge, Synchronous Bundle, Types, Replay & DevTools (`js/`, `dist/`, `types/`)**:
  - `js/gsap-verified.js` — 6 `@antt`-verified JS bounds/index guards.
  - `js/css-complex.js` — Pre-compiled flat `Float64Array` complex CSS engine (`calc`, `vw/vh/%/em/rem`, `--*`, `clipPath`, `filter`, `boxShadow`, gradients, CSS injection rejection).
  - `js/dom-batcher.js` — Cached `element.style`, finite-safe `r4`, single-entry format cache, `xPercent`/`yPercent`.
  - `js/scroll-trigger.js` — Full `ScrollTrigger` (`endTrigger`, `pinSpacer` + `ResizeObserver`, `containerAnimation`, custom `scroller`, `horizontal`, zero-`innerHTML` visual `markers`, `getVelocity()`, rich `snap`, `ScrollTrigger.batch()` + `.flush()`, `getById()`, `sort()`, `clearScrollMemory()`, `invalidateOnRefresh` calling `animation.invalidate()`).
  - `js/gsap-wasm.js` — `canBulkRoute` (`list.length >= 1`), V8 TurboFan-inlineable `_syncDirty` split, `vars.id` + `gsap.getById()`, `TweenHandle.invalidate()`/`targets()`/`isActive()`, `TimelineHandle.labels`/`currentLabel()`/`nextLabel()`/`previousLabel()`/`addPause()`/`remove()`/`removeLabel()`/`time()`/`recent()`/`getChildren()`/`invalidate()`/`shiftChildren()`/`clear()`/`tweenTo()`/`tweenFromTo()`, `gsap.defaults()`, `gsap.parseEase()`, `gsap.getProperty()`, `gsap.isTweening()`, `gsap.getTweensOf()`, CSS-selector `killTweensOf()`, `gsap.springTo()`, velocity-preserving spring `gsap.quickTo()`, GSAP 3.9+ `keyframes`, `gsap.exportRoot()`, `gsap.globalTimeline`, `gsap.prefersReducedMotion()` / `gsap.config()`, `ticker.deltaRatio()`, real `ticker.lagSmoothing()` + `applyLagSmoothing()`.
  - `js/plugins.js` — Full parity for `Flip`, `Draggable`, `Observer`, `ScrollSmoother` (`effects: true`, `[data-speed]`/`[data-lag]`, `scrollTo()`, `getVelocity()`, `kill()`), `gsap.utils` (incl. explicit-scope `toArray()`, React/Vue ref-aware `selector({ current })`, `splitColor()`, `unitize()`, `getUnit()`, `checkPrefix()`, `shuffle()`), MIT zero-`innerHTML` **`MotionPathHelper.editPath()`**, and zero-`innerHTML` `CodePlugin`.
  - `js/all.js`, `js/sync.js`, `dist/gsap-wasm-inline.js`, `js/replay.js`, `js/inspector.js` (excluded from `_site/` & npm), `types/*.d.ts` (`package.json` v2.8.0).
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
   Verifies TLC (4/4 specs), AnTT Kernel (51 admitted), AnTT Polyglot (91 proved + SARIF), WASM Scalar+SIMD128 + `sync-bundle` + C11 + C23 + ASan/UBSan (`225 core + 505 host`), Oracle (`4/4`) + WASM (`698/698`) + Capabilities (`17/17`) + Audit Regressions (`15/15`) + Full Parity (`20/20`) + Types (`19/19`), and Zero-Node Supply-Chain (`6/6`) + `_site/` staging.
3. **Update `docs/HANDOFF.md` & `docs/COMPATIBILITY.md`** with before/after benchmarks, active fractions, allocations, and reproduction commands.
4. **Visually Verify Docs & Demos in Real Headless Chrome**:
   Serve `_site/`, verify 0 console errors & 0 page errors across Light/Dark docs, Showcase Studio, and Migration Dashboard, and inspect rendered screenshots.
5. **MANDATORY — Upgrade This Skill Every Time**:
   Update BOTH `.agents/skills/gsap-c/SKILL.md` AND the registered Antigravity `gsap-c` skill via `update_skill`.

## 4. Current Verified Baseline (v2.8.0 — 0.43% @ 240 Hz GPUI Host + 0.32 ms @ 10k Dense + 17/17 Complete/Beyond + 8/8 Gate PASS)

- **Compatibility Matrix (`docs/COMPATIBILITY.md`)**: **17 / 17 Complete or Complete + Beyond** (zero Partial or Missing rows).
- **WASM & Sync Sizes**: `dist/gsap.wasm` 97 KB | `dist/gsap-simd.wasm` 98 KB (`34 KB` gzipped) | `dist/gsap-wasm-inline.js` 261 KB (sync compile `~2.1 ms` in Chrome).
- **Formal Gate (8/8 PASS)**:
  - TLC (4 specs): `GsapEngine.tla` 4,926,153 states | `ScrollTrigger.tla` 366 states | `GsapHost.tla` 5,180,945 states | `BulkCycle.tla` 1,152 states — 0 errors.
  - AnTT Kernel: 51 admitted, 0 holes | AnTT Polyglot v2.0.0: 91 proved (34 contracts, 57 guards), `gcc` 10/10 + `node --check` 10/10 PASS.
  - Tests: `225` C11 core + `505` C11/C23/ASan GPUI host + `698` WASM + `17` capabilities/10k stress + `15` audit regressions + `20` full parity + `19` subpath types + `4` oracle + `6/6` supply-chain PASS.
- **Verified Native C11/C23 O(active) GPUI Host (`make test-host && make test-c23`, 0 layout, 0 steady allocs)**:
  - `100 (100%)`: P50 **`0.0016 ms`** (`−62%` vs v2.2) | `1,000 (10%)`: P50 **`0.0016–0.0017 ms`** (**3.0× faster**)
  - `1,000 (100%)`: P50 **`0.0172 ms`** (`−61%`), P95 **`0.0180 ms`** (**`0.43%` of a 240 Hz frame — 3.45× faster P95!**)
  - `10,000 (10%)`: P50 **`0.0172 ms`** (**2.76× faster**)
  - `10,000 (100%)`: GCC C11 P50 **`0.3151–0.3225 ms`** / Clang C23 **`0.3305 ms`** (**2.08× faster** than v2.2 `0.6559 ms`!), P95 **`0.3790 ms`** (`−49%`), ASan 10k `−14%` (`1.005 ms`)!
- **Verified Web Benchmarks (23/23 Clean Sweep vs Official GSAP 3.15.1)**:
  - Node E2E (`N=1` `1.04×`, `N=10` `1.91×`, `N=10k` unif `5.74×` / hetero `1.67×`, Mock DOM 5k `7.57×` / `2.16×`), Real Headless Chrome 1,000 DOM (16/16 wins: compositor `2.13×`, staggered `3.71×`, layout `1.76×`, complex CSS `1.63×`), Bulk 50k SoA (`93.9×` uniform / `54.0×` hetero), 2D Stagger 20k (`74.37×`).
- **Docs, Charts & Examples**: 27 live demos in `docs/index.html` (incl. Demo 27 `currentLabel`/`nextLabel`/`previousLabel`/`addPause`/`ScrollTrigger.getById`) + theme-aware `assets/charts/bench_{e2e,chrome,bulk,gpui_formal}_{dark,light}.svg`, 6-stage Showcase Studio `examples/browser-demo.html`, `examples/migration-dashboard.html`, `examples/07-springs-keyframes-sync.mjs`, `examples/native_gpui_harness.c`.
