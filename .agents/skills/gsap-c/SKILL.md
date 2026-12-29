---
name: gsap-c
description: Build, upgrade, verify, benchmark, and integrate GSAP-C (olgunozoktas/gsap-c) — the formally verified C11/C23 + zero-runtime WebAssembly (Scalar & SIMD128) animation engine (v2.2, analytical C/WASM spring physics, 23/23 sweep vs GSAP, sync imports, keyframes, complex CSS, responsive ScrollTrigger, MIT Bezier editor, inline plugins) and renderer-independent Native GPUI Host Adapter verified with TLA+/TLC (3 specs), AnTT, AnTT Polyglot v2.0.0, and ASan/UBSan. Activate whenever working on gsap-c features, C11/C23/WASM kernel changes, native GPUI host integration, JS/DOM plugins, formal specs, benchmarks, or upgrades.
---
# GSAP-C Engineering, Verification & Upgrade Skill (v2.2.0)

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
  - `src/gsap_core.c` — 16-byte aligned SoA 16-channel engine, `gsap_tween_is_active()`, `gsap_timeline_resume()`, exact uniform-start zero-read SIMD128 bulk kernel, generational bulk batch handles (`eval_one_bulk_batch`, `paused`/`reversed`/`time_scale`/`local_time`/`gen`), dedicated strict-aliasing-clean 4096-entry bit-keyed stagger ease cache, `GSAP_EV_TL_BIT` timeline tagging, `GSAP_EV_REVERSE_COMPLETE`, `GSAP_TW_FLAG_NO_IMMEDIATE_RENDER`, `repeatDelay` hold, nested timeline pre-start skip & `tl.call` rewind reset.
  - `src/gsap_host.c` — Renderer-independent Native C11/C23 GPUI Host Adapter (`gsap_host_create/destroy/bind/unbind/set_prop/animate/cancel_binding/advance/dirty_changes/acknowledge/next_wake/drain_events/get_stats`), O(1) `pending_pos` swap-removal, per-slot `pending_write_gen` selective `acknowledge`, engine-time-anchored deadlines (`engine_time_ns`), `gsap_tween_is_active()` overflow sweep, reentrant-safe `drain_events`, damage classification (`COMPOSITE`/`PAINT`/`LAYOUT`).
  - `src/gsap_wasm.c` — Hardened `wasm_alloc` (rejects `> 256 MiB`), `wasm_init`, `wasm_tween_is_active`, `wasm_timeline_resume`, `wasm_last_bulk_handle`, `wasm_bulk_{pause,play,resume,reverse,restart,seek,progress,get_progress,set_timescale,get_timescale,kill}`, `wasm_scrolltrigger_set_custom_axis`, `wasm_scrolltrigger_update_one`, `wasm_spring_eval`, `wasm_spring_settle_time`, full WASM32 ABI exports.
- **Native Packaging**:
  - `dist/libgsap.a`, `dist/libgsap.so` (SONAME `libgsap.so.2`), `CMakeLists.txt` (`GSAP_C_ENABLE_C23`, `EXPORT_NAME gsap`, `gsap_cConfig.cmake`), `cmake/gsap_cConfig.cmake.in`, `gsap-c.pc.in` (multiarch `@CMAKE_INSTALL_FULL_LIBDIR@`).
- **JS/DOM Bridge, Synchronous Bundle, Types, Replay & DevTools (`js/`, `dist/`, `types/`)**:
  - `js/gsap-verified.js` — 6 `@antt`-verified JS bounds/index guards.
  - `js/css-complex.js` — Complex CSS string/unit/var/color/filter/clipPath/boxShadow/`calc()` engine: pre-compiled flat `Float64Array` descriptors, 64-entry `SPEC_CACHE`, 1-entry `(lastR, lastVal)` dedup cache, smart filter identity starts (`blur(0px)`, `brightness(1)`, etc.), color normalization (`#rgb/#rgba/#rrggbb/#rrggbbaa/rgb/rgba/hsl/hsla/transparent`), CSS injection rejection (`expression()`, `javascript:`, `vbscript:`, `behavior:`, `__proto__`, `cssText`).
  - `js/dom-batcher.js` — Cached `element.style`, finite-safe `r4`, single-entry format cache, `width`/`height >= 0`, `Rz*Ry*Rx` order, detached buffer check, `color` vs `backgroundColor` switching, dense mask support, plus `xPercent`/`yPercent` & non-px unit `x`/`y` transform prefix (`setPercent`, `setUnitTranslate`, `_buildPrefix`, `flushSingleTransform`) with zero overhead when `hasPct[tid] === 0`.
  - `js/scroll-trigger.js` — Multi-target `scrub` & `toggleActions`, `endTrigger`, automatic `<div class="pin-spacer">` wrapper (`pinSpacing`, `pinType: "fixed" | "transform"`, AFTER-zone bottom lock, `ResizeObserver` + `refresh()` unpin/remeasure/rewrap, clean `kill()` unwrap), `containerAnimation` (auto-updated in `scrollTrigger.update()` and `gsap.tick()`), custom `scroller`, `horizontal: true`, `refreshPriority`, `invalidateOnRefresh`, `onRefresh`, `getAll()`, `killAll()`.
  - `js/gsap-wasm.js` — `canBulkRoute` enabled for `list.length >= 1` (zero-alloc `for..in` prop scan, zero-`Set` dedup for `n <= 24`, generational `bulkHandle` wired into `TweenHandle`), V8 TurboFan-inlineable `_syncDirty` split (`_syncMask002B`, `_syncMaskFast`, `_syncGeneral`), stabilized constructor hidden class, `SPRING_PRESETS` + `ease: "spring(k, c, m)"` auto-duration + `gsap.springTo()` velocity-preserving retargeting, GSAP 3.9+ `keyframes` (array, `%`, property-array), `gsap.exportRoot()`, `gsap.prefersReducedMotion()` / `gsap.config({ respectReducedMotion })`, `ticker.deltaRatio()`, `createGsapWasmSync()`, `_viewGen` memory-grow guard, `_numBox` reuse.
  - `js/plugins.js` — All GSAP plugins + MIT open-source zero-`innerHTML` **`MotionPathHelper.editPath()`** interactive SVG cubic Bezier drag-handle editor (`parseCubicPath`, `formatCubicPath`) + zero-`innerHTML` `CodePlugin`.
  - `js/all.js` — `attachFullPlugins(gsap)` with full inline plugin syntax (`gsap._inlinePluginHook`) for all 8 plugins (`morphSVG`, `drawSVG`, `text`, `scrambleText`, `motionPath`, `inertia`, `scrollTo`, `code`), attaches `gsap.MotionPathHelper`, `createFullGsapSync()`, `context().revert()` (restores DOM inline styles, `--*`/complex CSS props via `_snapshotCssProp`, and own numeric JS props), `ctx.kill()`, `quickSetter`, `matchMedia`, `registerEffect`.
  - `js/sync.js` & `dist/gsap-wasm-inline.js` — True 100% synchronous top-level ESM import (`import gsap, { ScrollTrigger, MotionPathHelper } from 'gsap-c/sync'`); generated by zero-Node Python script `scripts/gen-sync-wasm.py` (embeds Scalar & SIMD128 binaries, synchronously compiles only the matching one via `new WebAssembly.Module(bytes)` in ~2.1 ms in Chrome).
  - `js/replay.js` — Deterministic portable scene v1 (`gsap-c.scene/v1` + `gsap-c.replay/v1`).
  - `js/inspector.js` — Dev-only stage profiler (`attachDevInspector`, frame stack + clean `detach()`), **strictly excluded** from production `_site/` and npm `package.json` `files`.
  - `types/gsap-c.d.ts`, `types/sync.d.ts`, `types/replay.d.ts`, `types/inspector.d.ts` — Subpath TypeScript declarations (`package.json` v2.2.0, exports `./sync`, `./css-complex`, `./replay`, `./inspector`).
- **Formal Specs, Charts & Gate (`specs/`, `scripts/`, `assets/charts/`)**:
  - `specs/tla/GsapEngine.tla` + `.cfg` (7 invariants; 4,926,153 states / 773,844 distinct, depth 20, 0 errors)
  - `specs/tla/ScrollTrigger.tla` + `.cfg` (6 invariants; 366 states / 58 distinct, depth 5, 0 errors)
  - `specs/tla/GsapHost.tla` + `.cfg` (8 non-tautological invariants; 5,180,945 states / 749,076 distinct, depth 22, 0 errors)
  - `specs/antt/src/Lib.antt` + `antt-project.json` (51 declarations admitted, 0 holes)
  - `scripts/formal-gate.sh` — Full 8/8 formal + C11/C23 + ASan/UBSan + Oracle + Parity (`test_wasm`, `test_capabilities`, `test_audit_regressions`, `test_full_parity`, `test_types`) + Supply-Chain gate.
  - `scripts/generate-readme-charts.py` — Pure Python generator for 8 zero-CDN Light+Dark SVG benchmark charts in `assets/charts/` (staged into `_site/assets/charts/` by `scripts/build-docs.sh`).

## 2. Hard Engineering & Verification Invariants

1. **Compiler & Linker Flags (`Makefile`, `CMakeLists.txt`)**:
   - WASM32 builds MUST keep: `--target=wasm32 -std=c11 -O3 -flto -fno-math-errno -fno-trapping-math -mbulk-memory -mnontrapping-fptoint -nostdlib -Wall -Wextra -Werror -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,--stack-first`.
   - Never use `-ffast-math`. Keep `chmod 0644 dist/gsap*.wasm`.
   - `make all` builds Scalar WASM, SIMD128 WASM, and `dist/gsap-wasm-inline.js` (`sync-bundle` target via `python3 scripts/gen-sync-wasm.py`).
   - Native C11 (`gcc -std=c11 -O3 -Wall -Wextra -Werror`) AND Clang C23 (`clang -std=c23 -O3 -Wall -Wextra -Werror`) AND ASan/UBSan (`-fsanitize=address,undefined,float-cast-overflow`) must all pass with 0 warnings.
2. **V8 Hot-Path Invariants (`js/gsap-wasm.js`)**:
   - Keep `_syncDirty` split into small TurboFan-inlineable helpers (`_syncMask002B`, `_syncMaskFast`, `_syncGeneral`) so V8 optimizes within ~2 runs (never bloat `_syncDirty` past ~40 lines).
   - Keep `GsapWasm` constructor hidden class stable (initialize all fields including `_activeSprings`, `_springMap`, `_rootAnims`, `_respectReducedMotion`, `_extScratchView`, `scrollTrigger`, `_inlinePluginHook` in the constructor).
   - Never check `this._memory.buffer` inside hot loops (use `_viewGen` Smi incremented in `_refreshMemoryViews()`).
3. **AnTT Polyglot v2.0.0 Rules**:
   - All `src/*.c` files (including `src/gsap_host.c`) MUST use relative includes (`#include "../include/..."`) so standalone `gcc -fsyntax-only` passes.
   - Inside `src/gsap_verified.c`: linear arithmetic over ℕ, plain integer literals (no `u` suffix), no `#define` macros, no variable×variable products, flattened `if`s -> 91 proved, 0 refused, 0 skipped.
4. **Security & Supply-Chain Invariants**:
   - Zero npm dependencies, zero external CDN URLs (`docs/` & `examples/`), zero `innerHTML`/`eval`/`new Function`, strict CSP in `docs/index.html` and `examples/browser-demo.html`.
   - Zero Node.js required for building WASM, `dist/gsap-wasm-inline.js`, SVG charts, or `_site/` docs (`Makefile`, `scripts/gen-sync-wasm.py`, `scripts/generate-readme-charts.py`, `scripts/build-docs.sh`, `scripts/deploy-pages.sh`).
   - Never ship `js/inspector.js`, `examples/compare-gsap.html`, or `ref/` in `_site/` or npm `package.json` `files`.
   - Keep GitHub Actions disabled (`enabled: false`) unless user explicitly re-enables them.
   - Never push, publish, or deploy without explicit user authorization.

## 3. Standard Upgrade Workflow

1. **Implement C11/C23 / WASM / JS / Spec changes** following the invariants above.
2. **Run the Full 8/8 Formal, Sanitizer, Parity & Supply-Chain Gate**:
   ```bash
   ./scripts/formal-gate.sh
   ```
   Verifies TLC (3/3 specs), AnTT Kernel (51 admitted), AnTT Polyglot (91 proved + SARIF), WASM Scalar+SIMD128 + `sync-bundle` + C11 + C23 + ASan/UBSan (`211 core + 484 host`), Oracle (`4/4`) + WASM (`698/698`) + Capabilities (`17/17`) + Audit Regressions (`15/15`) + Full Parity (`9/9`) + Types (`19/19`), and Zero-Node Supply-Chain (`6/6`) + `_site/` staging.
3. **Run Fair Uniform + Heterogeneous + Complex CSS Benchmarks** (when performance-relevant code changed):
   ```bash
   BENCH_RUNS=20 BENCH_OUT=reports/bench_final.json node bench/bench_suite.mjs
   python3 bench/browser_bench.py
   python3 scripts/generate-readme-charts.py
   ```
   Always report **both uniform and heterogeneous** workloads honestly using strict per-target/per-channel `bench/oracle.mjs` outside timed loops.
4. **Visually Verify Docs & Demos in Real Headless Chrome**:
   Serve `_site/`, verify 0 console errors & 0 page errors across Light/Dark docs, Showcase Studio, and Migration Dashboard, and inspect rendered screenshots.
5. **MANDATORY — Upgrade This Skill Every Time**:
   Update BOTH `.agents/skills/gsap-c/SKILL.md` AND the registered Antigravity `gsap-c` skill via `update_skill`.

## 4. Current Verified Baseline (v2.2.0 — Beyond GSAP + 8/8 Formal Gate PASS)

- **WASM & Sync Sizes**: `dist/gsap.wasm` 95 KB | `dist/gsap-simd.wasm` 96 KB (`34.2 KB` gzipped) | `dist/gsap-wasm-inline.js` 254 KB (sync compile `~2.1 ms` in Chrome).
- **Formal Gate (8/8 PASS)**:
  - TLC: `GsapEngine.tla` 4,926,153 states (depth 20) | `ScrollTrigger.tla` 366 states (depth 5) | `GsapHost.tla` 5,180,945 states (depth 22, 8 non-tautological invariants) — 0 errors.
  - AnTT Kernel: 51 admitted, 0 holes | AnTT Polyglot v2.0.0: 91 proved (34 contracts, 57 guards), `gcc` 10/10 + `node --check` 10/10 PASS.
  - C/Sanitizer/JS Tests: `211` C11 core + `484` C11/C23/ASan host + `698` WASM + `17` capabilities/10k stress + `15` audit regressions + `9` full parity (`tests/test_full_parity.mjs`) + `19` subpath types + `4` oracle + `6/6` supply-chain PASS.
- **Verified Benchmarks (Node v22.23.5 & Real Headless Chrome COOP/COEP)**:
  - **Node E2E**: `N=1` (`1.12×` tick / P95 `0.57` vs `0.58 ms`), `N=10` (**`1.71×–1.97×` total / `1.83×–2.26×` tick**), `N=100` (`3.30×`), `N=10k` unif (`5.76×`), `N=10k` hetero (`1.55×`), Mock DOM 5k (`7.09×` unif / `2.19×` hetero).
  - **Real Headless Chrome DOM (16/16 Wins, 0 page errors, 100% parity PASS)**:
    - `compositor` (1 / 10 / 100 / 1,000): **`3.89×` / `2.08×` / `3.32×` / `2.52×`** (1k P95 `0.74` vs `2.27 ms` `−67.6%`, P99 `1.75` vs `25.21 ms` `−93.1%`)
    - `staggered` (1 / 10 / 100 / 1,000): **`3.90×` / `4.40×` / `5.27×` / `3.78×`**
    - `layout` (1 / 10 / 100 / 1,000): **`2.06×` / `2.27×` / `1.93×` / `1.67×`**
    - `complex_css` (`filter` + `clipPath` + `boxShadow` + `--glow`, 1 / 10 / 100 / 1,000): **`1.39×` / `1.77×` / `1.75×` / `1.68×`** (1k P95 `3.99` vs `6.63 ms`, P99 `9.88` vs `61.67 ms`)
  - **Bulk 50k SoA × 120f**: Uniform SIMD `power2.out` **`4.63 ms`** (`130.3×`), `elastic.out` **`3.58 ms`** (`167.5×`); Hetero SIMD **`12.37 ms`** (`59.1×`, `3.09×` vs hetero JS-TA).
  - **2D Grid Stagger 100×200 (20k)**: **`31.37 ms`** (`148.95×` vs GSAP).
  - **Native C23 GPUI Host (1k bindings)**: P95 **`0.064–0.073 ms`** (`1.53%–1.74%` of 240 Hz frame, 0 layout passes, 0 steady allocs).
- **Docs, Charts & Examples**: 21 live demos in `docs/index.html` + theme-aware `assets/charts/bench_{e2e,chrome,bulk,gpui_formal}_{dark,light}.svg`, 6-stage Showcase Studio `examples/browser-demo.html`, `examples/migration-dashboard.html`, `examples/07-springs-keyframes-sync.mjs`, `examples/native_gpui_harness.c`.
