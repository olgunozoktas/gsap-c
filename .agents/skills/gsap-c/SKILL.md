---
name: gsap-c
description: Build, upgrade, verify, benchmark, and integrate GSAP-C (olgunozoktas/gsap-c) — the formally verified C11/C23 + zero-runtime WebAssembly (Scalar & SIMD128) animation engine and renderer-independent Native GPUI Host Adapter verified with TLA+/TLC (3 specs), AnTT, AnTT Polyglot v2.0.0, and ASan/UBSan. Activate whenever working on gsap-c features, C11/C23/WASM kernel changes, native GPUI host integration, JS/DOM plugins, formal specs, benchmarks, or upgrades.
---

# GSAP-C Engineering, Verification & Upgrade Skill (v2.0.0)

Use this skill whenever developing, upgrading, auditing, benchmarking, or integrating **`olgunozoktas/gsap-c`** (`/home/antigravity/gsap-c`).

## 1. Repository & Architecture Map

- **Headers (`include/`)**: `gsap_types.h` (`GSAP_ALIGN16`, `GSAP_EV_TL_BIT`, `GSAP_EV_REVERSE_COMPLETE`), `gsap_math.h`, `gsap_verified.h`, `gsap_ease.h`, `gsap_plugins.h`, `gsap_morphsvg.h`, `gsap_scrolltrigger.h`, `gsap_extended.h`, `gsap.h`, `gsap_host.h` (ABI v1 Native C11/C23 GPUI Host Adapter).
- **C11/C23 + Zero-Runtime WASM32 Sources (`src/`)**:
  - `src/gsap_verified.c` — 26 `@antt`-verified linear-arithmetic kernel helpers.
  - `src/gsap_math.c` — Hardened freestanding IEEE-754 double math for `wasm32`.
  - `src/gsap_ease.c` — 38 built-in eases + `CustomEase` SVG & 257-entry LUT registration.
  - `src/gsap_plugins.c` — `Physics2D` (30Hz geometric damping), `MotionPath` (`u_lut`), 2D/3D matrices, `Snap`, RGB lerp, 1D/2D `Stagger`.
  - `src/gsap_morphsvg.c` — SVG parser (`M/L/H/V/C/S/Q/T/A/Z`, O(1) exponent DoS guard), de Casteljau subdivision, closed cyclic alignment, SIMD128 `f64x2` morph eval, and 2-digit-LUT zero-libc ASCII `gsap_morph_to_svg` (small-`cap` safe).
  - `src/gsap_scrolltrigger.c` — Generational handles, zone state machine, dual-event `event_mask`, pin exclusivity, instant & smooth exponential scrub, snap.
  - `src/gsap_extended.c` — `PhysicsProps`, `DrawSVG`, `VelocityTracker`, `Inertia`, `ExpoScaleEase`, `CustomBounce` (+ squash), `CustomWiggle`, `ScrollSmoother`, `ScrambleText`, `gsap.utils`.
  - `src/gsap_core.c` — 16-byte aligned SoA 16-channel engine, `gsap_tween_is_active()`, `gsap_timeline_resume()`, exact uniform-start zero-read SIMD128 bulk kernel, dedicated strict-aliasing-clean 4096-entry bit-keyed stagger ease cache, `GSAP_EV_TL_BIT` timeline tagging, `GSAP_EV_REVERSE_COMPLETE`, `GSAP_TW_FLAG_NO_IMMEDIATE_RENDER`, `repeatDelay` hold, nested timeline pre-start skip & `tl.call` rewind reset.
  - `src/gsap_host.c` — Renderer-independent Native C11/C23 GPUI Host Adapter (`gsap_host_create/destroy/bind/unbind/set_prop/animate/cancel_binding/advance/dirty_changes/acknowledge/next_wake/drain_events/get_stats`), O(1) `pending_pos` swap-removal, per-slot `pending_write_gen` selective `acknowledge`, engine-time-anchored deadlines (`engine_time_ns`), `gsap_tween_is_active()` overflow sweep, reentrant-safe `drain_events`, damage classification (`COMPOSITE`/`PAINT`/`LAYOUT`).
  - `src/gsap_wasm.c` — Hardened `wasm_alloc` (rejects `> 256 MiB`), `wasm_init`, `wasm_tween_is_active`, `wasm_timeline_resume`, full WASM32 ABI exports.
- **Native Packaging**:
  - `dist/libgsap.a`, `dist/libgsap.so` (SONAME `libgsap.so.2`), `CMakeLists.txt` (`GSAP_C_ENABLE_C23`, `EXPORT_NAME gsap`, `gsap_cConfig.cmake`), `cmake/gsap_cConfig.cmake.in`, `gsap-c.pc.in` (multiarch `@CMAKE_INSTALL_FULL_LIBDIR@`).
- **JS/DOM Bridge, Types, Replay & DevTools (`js/`, `types/`)**:
  - `js/gsap-verified.js` — 6 `@antt`-verified JS bounds/index guards.
  - `js/dom-batcher.js` — Cached `element.style`, finite-safe `r4`, single-entry format cache, `width`/`height >= 0`, `Rz*Ry*Rx` order, detached buffer check, `color` vs `backgroundColor` switching, dense mask support.
  - `js/scroll-trigger.js` — Multi-target `scrub` AND `toggleActions`, `getAll()`, `killAll()`.
  - `js/gsap-wasm.js` — Separate `_callbacks` vs `_tlCallbacks` + `EV_TL_BIT` + `onReverseComplete`, reentrancy-safe `_syncDirty` & `_evSnap`, zero-cost `_viewGen` memory-grow guard, `_numBox` tagged HeapNumber reuse, hardened `canBulkRoute` + `_bulkTargets` kill, `_lastTrackDirty` auto-restore.
  - `js/all.js` — `context().revert()` (restores DOM inline styles + arbitrary own numeric JS props) & `ctx.kill()`, `quickSetter`, `matchMedia`, `registerEffect`.
  - `js/replay.js` — Deterministic portable scene v1 (`gsap-c.scene/v1` + `gsap-c.replay/v1`, supports object & array labels, `repeatDelay`, `onRepeat`).
  - `js/inspector.js` — Dev-only stage profiler (`attachDevInspector`, frame stack + clean `detach()`), **strictly excluded** from production `_site/` and npm `package.json` `files`.
  - `types/gsap-c.d.ts`, `types/replay.d.ts`, `types/inspector.d.ts` — Subpath TypeScript declarations (`package.json` v2.0.0).
- **Formal Specs & Gate (`specs/`, `scripts/`)**:
  - `specs/tla/GsapEngine.tla` + `.cfg` (7 invariants; 4,926,153 states / 773,844 distinct, depth 20, 0 errors)
  - `specs/tla/ScrollTrigger.tla` + `.cfg` (6 invariants; 366 states / 58 distinct, depth 5, 0 errors)
  - `specs/tla/GsapHost.tla` + `.cfg` (8 non-tautological invariants; 5,180,945 states / 749,076 distinct, depth 22, 0 errors)
  - `specs/antt/src/Lib.antt` + `antt-project.json` (51 declarations admitted, 0 holes)
  - `scripts/formal-gate.sh` — Full 8/8 formal + C11/C23 + ASan/UBSan + Oracle + Parity + Audit Regressions + Types + Supply-Chain gate.

## 2. Hard Engineering & Verification Invariants

1. **Compiler & Linker Flags (`Makefile`, `CMakeLists.txt`)**:
   - WASM32 builds MUST keep: `--target=wasm32 -std=c11 -O3 -flto -fno-math-errno -fno-trapping-math -mbulk-memory -mnontrapping-fptoint -nostdlib -Wall -Wextra -Werror -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,--stack-first`.
   - Never use `-ffast-math`. Keep `chmod 0644 dist/gsap*.wasm`.
   - Native C11 (`gcc -std=c11 -O3 -Wall -Wextra -Werror`) AND Clang C23 (`clang -std=c23 -O3 -Wall -Wextra -Werror`) AND ASan/UBSan (`-fsanitize=address,undefined,float-cast-overflow`) must all pass with 0 warnings.
2. **AnTT Polyglot v2.0.0 Rules**:
   - All `src/*.c` files (including `src/gsap_host.c`) MUST use relative includes (`#include "../include/..."`) so standalone `gcc -fsyntax-only` passes.
   - Inside `src/gsap_verified.c`: linear arithmetic over ℕ, plain integer literals (no `u` suffix), no `#define` macros, no variable×variable products, flattened `if`s -> 91 proved, 0 refused, 0 skipped.
3. **Security & Supply-Chain Invariants**:
   - Zero npm dependencies, zero external CDN URLs (`docs/` & `examples/`), zero `innerHTML`/`eval`/`new Function`, strict CSP in `docs/index.html`.
   - Never ship `js/inspector.js`, `examples/compare-gsap.html`, or `ref/` in `_site/` or npm `package.json` `files`.
   - Never check `this._memory.buffer` inside 10k hot loops (use `_viewGen` Smi incremented in `_refreshMemoryViews()`).
   - Never push, publish, or deploy without explicit user authorization.

## 3. Standard Upgrade Workflow

1. **Implement C11/C23 / WASM / JS / Spec changes** following the invariants above.
2. **Run the Full 8/8 Formal, Sanitizer, Parity & Supply-Chain Gate**:
   ```bash
   ./scripts/formal-gate.sh
   ```
   Verifies TLC (3/3 specs), AnTT Kernel (51 admitted), AnTT Polyglot (91 proved + SARIF), WASM Scalar+SIMD128 + C11 + C23 + ASan/UBSan (`198 core + 484 host`), Oracle (`4/4`) + WASM (`698/698`) + Capabilities (`17/17`) + Audit Regressions (`15/15`) + Types (`13/13`), and Zero-Node Supply-Chain (`6/6`) + `_site/` staging.
3. **Run Fair Uniform + Heterogeneous Benchmarks** (when performance-relevant code changed):
   ```bash
   BENCH_RUNS=20 BENCH_OUT=reports/bench_final.json node bench/bench_suite.mjs
   python3 bench/browser_bench.py
   ```
   Always report **both uniform and heterogeneous** workloads honestly (including `Float64Array.fill()` and tiny `N=10` comparisons) using strict per-target/per-channel `bench/oracle.mjs` outside timed loops.
4. **Adversarial Cross-Verification** (for major upgrades):
   Spawn independent fresh-context reviewers and have a *different* reviewer verify every fix.
5. **MANDATORY — Upgrade This Skill Every Time**:
   Update BOTH `.agents/skills/gsap-c/SKILL.md` AND the registered Antigravity `gsap-c` skill via `update_skill`.

## 4. Current Verified Baseline (v2.0.0)

- **WASM Sizes**: `dist/gsap.wasm` 88 KB (`31.2 KB` gzipped) | `dist/gsap-simd.wasm` 89 KB (`32.7 KB` gzipped) | Total SIMD + JS suite `69.3 KB` gzipped.
- **Formal Gate (8/8 PASS)**:
  - TLC: `GsapEngine.tla` 4,926,153 states (depth 20) | `ScrollTrigger.tla` 366 states (depth 5) | `GsapHost.tla` 5,180,945 states (depth 22, 8 non-tautological invariants) — 0 errors.
  - AnTT Kernel: 51 admitted, 0 holes | AnTT Polyglot v2.0.0: 91 proved (34 contracts, 57 guards), `gcc` 10/10 + `node --check` 8/8 PASS.
  - C/Sanitizer/JS Tests: `198` C11 core + `484` C11/C23/ASan host + `698` WASM + `17` capabilities/10k stress + `15` audit regressions + `13` subpath types + `4` oracle + `6/6` supply-chain PASS.
  - Downstream CMake `find_package(gsap_c 2.0 REQUIRED)` + `pkg-config` Clang C23 consumer: PASS.
- **Verified Benchmarks (Node v22.23.5 & Headless Chrome COOP/COEP, 20-run alternating paired suite)**:
  - **10k JS Sync × 120f**: Uniform **`22.57 ms`** (`5.84×` total / `6.87×` tick vs GSAP `131.79 ms`); Heterogeneous **`95.52 ms`** (`1.58×` vs `151.25 ms`); tiny `N=10` GSAP wins (`0.17 ms` vs `0.41 ms`).
  - **5k Mock DOM × 60f**: Uniform **`8.36 ms`** (`7.33×` vs `61.31 ms`); Heterogeneous staggered **`108.85 ms`** (`2.05×` vs `222.69 ms`).
  - **Real Chrome 1,000 DOM × 60f**: Uniform compositor **`37.41 ms`** (`2.80×`, P95 `-58.3%`, P99 `1.27 ms` vs `32.36 ms`); Staggered hetero **`38.44 ms`** (`3.74×`, P95 `-77.6%`); Layout `8→42px` **`18.95 ms`** (`1.68×`, P95 `-28.9%`).
  - **Bulk 50k SoA × 120f**: Uniform SIMD **`6.59 ms`** (`107.3×` vs GSAP `743.06 ms`, `2.21×` vs JS-TA loop `14.55 ms`; idiomatic `Float64Array.fill()` `5.54 ms`); Hetero Scalar **`14.35 ms`** / SIMD `18.08 ms` (`47.1×` vs GSAP `869.33 ms`, `2.80×` vs hetero JS-TA `40.17 ms`).
  - **2D Grid Stagger 100×200 (20k)**: **`36.35 ms`** (`75.99×` vs `2,762.58 ms`).
  - **MorphSVG**: 100k SIMD eval **`16.42 ms`** vs Scalar `23.01 ms`; 10k ASCII `toPathString` **`24.15 ms`**.
  - **Native C11 `-O3` 50k**: **`5.21 ms`** (`0.043 ms/frame`).
  - **Native C23 GPUI Host (1,000 active bindings)**: P95 **`0.0744 ms`** (`1.79%` of 240 Hz frame, 0 layout passes, 0 steady allocs).
- **Docs & Examples**: `docs/COMPATIBILITY.md`, `docs/MIGRATION.md`, `docs/GPUI_INTEGRATION.md`, `examples/migration-dashboard.html`, `examples/compare-gsap.html` (local-only), `examples/native_gpui_harness.c`, `reports/{VERIFICATION,EXPERIMENTS,PROGRESS}.md`.
