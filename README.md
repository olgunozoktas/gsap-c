# GSAP-C v3.9 — Formally Verified C11/C23 + Zero-Runtime WebAssembly (SIMD128) Animation Engine & 0.36% @ 240 Hz Native GPUI Host

**Live Documentation (39 Real-WASM Interactive Demos):** [https://olgunozoktas.github.io/gsap-c/](https://olgunozoktas.github.io/gsap-c/)  
**6-Stage Interactive Showcase Studio:** [https://olgunozoktas.github.io/gsap-c/examples/browser-demo.html](https://olgunozoktas.github.io/gsap-c/examples/browser-demo.html)  
**Live Single-Adapter Migration Dashboard:** [https://olgunozoktas.github.io/gsap-c/examples/migration-dashboard.html](https://olgunozoktas.github.io/gsap-c/examples/migration-dashboard.html)

A clean-room, data-oriented **C11/C23 + zero-runtime WebAssembly (`wasm32` Scalar & SIMD128)** animation engine and **0.36%-at-240Hz O(active) Native C11/C23 GPUI Host Adapter** (`include/gsap_host.h`), achieving a **23/23 clean benchmark sweep vs Official GSAP 3.15.1** and **17/17 Complete/Beyond compatibility across every GSAP subsystem** (zero Partial/Missing rows) while going **beyond GSAP** with analytical C/WASM spring physics (Promise-awaitable `gsap.springTo`, velocity-preserving spring `gsap.quickTo`, and zero-alloc native GPUI **`gsap_host_spring_to`** + **`gsap_host_get_spring_velocity`** + `GSAP_EASE_SPRING`), zero-alloc **Native Host Nested Timelines, Start Delay, Total Duration/Progress & Runtime Repeat/Yoyo (`gsap_host_tl_add_tl`, `gsap_host_tl_set_repeat`, `gsap_host_tl_get_iteration`, `gsap_host_tl_set_delay`, `gsap_host_tl_get_total_duration`, `gsap_host_tl_get_total_progress`, `gsap_host_tl_seek_total_progress`)**, **Smooth Timeline Scrubbing & Label Enumeration (`gsap_host_tl_tween_to/to_label/from_to/from_to_label/cancel_scrub` + `is_scrubbing`/`get_scrub_progress`/`label_count`/`get_label_at`)**, **Native Host Keyframe Sequences (`gsap_host_animate_keyframes`)** & **Timelines/Labels (`gsap_host_tl_*`)**, **`ScrollTrigger` `fastScrollEnd` & `preventOverlaps`** (toggleActions-aware velocity snapping, Symbol-isolated & named overlap groups, post-pass order independence), multi-property **`gsap.quickSetter(targets, "css")`** (WASM-batched transforms/units/CSS vars + Array/NodeList targets + strict CSS injection hardening), **O(n) zero-ReDoS rich `gsap.utils.interpolate()`** (complex multi-number/embedded-color/scientific-notation strings, HSL/HSLA/modern CSS color syntax, precompiled multi-stop arrays, own-key object union & max-len arrays), **`ScrollTrigger.isInViewport()` / `positionInViewport()` / `saveStyles()` / `revertSavedStyles()`** (hooked into `refresh()` & `matchMedia()`), **`ScrollTrigger.observe()`** & **`ScrollTrigger.normalizeScroll()`**, ShadowRoot/multi-scope/null-ref safe **`gsap.utils.selector()`**, full-parity **`gsap.delayedCall()`** (`restart`, `await`, `eventCallback`, `isTweening(fn)`, `killTweensOf(fn)`), full **`EasePack` (`SlowMo`, `SteppedEase`, `RoughEase`, `ExpoScaleEase`)**, hardened strict **O(N) 2D/auto-grid `gsap.utils.distribute()`** & **native function staggers**, WASM-backed **`CustomEase`** & **`gsap.registerEase(name, fn)`** LUT compiler, selective **`gsap.killTweensOf(targets, propsSpec)`**, per-instance isolated **`gsap.registerEffect({ extendTimeline: true })`**, full lockstep **`gsap.globalTimeline`**, `gsap.matchMediaRefresh()`, 100% synchronous top-level imports (`gsap-c/sync`), MIT open-source interactive Bezier path editing (`MotionPathHelper.editPath`), and **8/8 machine-checked formal verification** (**TLA+/TLC** **9 specs** / **38.7M+ states** incl. `GsapHostNested.tla`, `GsapHostScrub.tla` & `GsapHostKeyframes.tla`, **AnTT**, **AnTT Polyglot**, **ASan/UBSan**).

- **Zero libc / zero runtime WASM binaries** compiled with `clang --target=wasm32 -O3 -flto -mnontrapping-fptoint -Wl,--stack-first -nostdlib` (`dist/gsap.wasm` ~105 KB scalar / `34 KB` gzipped, `dist/gsap-simd.wasm` ~107 KB SIMD128 / `36 KB` gzipped, plus `gsap-c/sync` zero-`await` inline bundle).
- **100% Complete + Beyond-GSAP Exclusives (MIT Open-Source):** Exact closed-form C11/WASM **damped harmonic spring physics** (`ease: "spring(k,c,m)"`, `spring.snappy/bouncy/gentle/stiff/wobbly`, velocity-preserving & awaitable `gsap.springTo()` + spring `gsap.quickTo()` + native C **`gsap_host_spring_to()`** + **`gsap_host_get_spring_velocity()`**), **`ScrollTrigger` `fastScrollEnd` & `preventOverlaps`** (toggleActions-aware velocity snap + Symbol/named post-pass overlap groups), hardened multi-target **`gsap.quickSetter(targets, "css")`** (single-flush WASM transforms, `xPercent`/`yPercent`, CSS `--vars`, blocked `cssText`/`behavior`/`MozBinding`/`expression()`/`vbscript:`/`data:text/html`), **O(n) zero-ReDoS rich `gsap.utils.interpolate()`** (HSL/HSLA/modern space-syntax colors, complex multi-number + embedded-color + scientific-notation CSS strings, precompiled multi-stop arrays, own-key object union & max-len arrays), **`ScrollTrigger.isInViewport()`** (2-axis + proportion), **`ScrollTrigger.positionInViewport()`**, **`ScrollTrigger.saveStyles()` / `revertSavedStyles()`** (auto-reverted on `refresh()` & `matchMedia()`), **`ScrollTrigger.observe()`** & **`ScrollTrigger.normalizeScroll()`** (wheel `deltaMode` + touch + `allowNestedScroll` + `lockAxis`), ShadowRoot/DocumentFragment/multi-scope/null-ref safe **`gsap.utils.selector()`**, full-parity **`gsap.delayedCall()`** (`restart()`, `await`, `eventCallback()`, `killTweensOf(fn)`), full **`EasePack`** (`SlowMo.config()`, `SteppedEase.config()`, `RoughEase.config()`, `ExpoScaleEase.config()`), strict **O(N) 2D/auto-grid `gsap.utils.distribute()`** + **native function staggers**, **`CustomEase.create(id, data)`** / `getSVGData()` + **`gsap.registerEase(name, fn)`** WASM LUT compiler, selective **`gsap.killTweensOf(targets, { x: true } | ["x"] | "x")`** across WASM/springs/CSS/xPercent/JS drivers, per-instance **`gsap.registerEffect({ extendTimeline: true })`**, **`gsap.matchMediaRefresh()`**, **lockstep `gsap.globalTimeline`**, **live dual getter/setter mutators**, **`tw.revert()` / `tl.revert()`**, **`tl.getNestedLabelTime()`** + **label-aware `tl.seek/play/pause/reverse/tweenTo/tweenFromTo("nested-label+=0.2")`** + **2-pass backward multi-segment timeline scrub**, **Promise-awaitable `.then()`**, dynamic **`eventCallback()`**, full **`Flip`**, **`Draggable`**, **`Observer`** (`isEnabled`, clean listener detach), **`ScrollTrigger.batch()`/`getById()`/`sort()`/`clearScrollMemory()`**, **`ScrollSmoother`** parallax, zero-`innerHTML` **`ScrollTrigger` visual `markers`**, **`MotionPathHelper.editPath()`**, zero-`innerHTML` **`CodePlugin`**, deterministic **`js/replay.js`**, and built-in WCAG **`prefersReducedMotion()`** guard.
- **0.36% @ 240 Hz O(active) Native C11/C23 GPUI Host Adapter (`include/gsap_host.h`, `src/gsap_host.c`)**: Zero-alloc **Native Host Nested Timelines, Start Delay, Total Duration/Progress & Runtime Repeat/Yoyo (`gsap_host_tl_add_tl`, `gsap_host_tl_set_repeat`, `gsap_host_tl_get_iteration`, `gsap_host_tl_set_delay`, `gsap_host_tl_get_total_duration`, `gsap_host_tl_get_total_progress`, `gsap_host_tl_seek_total_progress`)** + **Smooth Timeline Scrubbing & Label Enumeration (`gsap_host_tl_tween_to/to_label/from_to/from_to_label/cancel_scrub` + `is_scrubbing`/`get_scrub_progress`/`label_count`/`get_label_at`)** with runtime `COMPLETE_IMMEDIATELY` snap-completion + **Native Host Keyframe Sequences (`gsap_host_animate_keyframes`)** + **Native Host Timelines & Labels (`gsap_host_tl_*`)** + velocity-preserving **`gsap_host_spring_to`** + **`gsap_host_get_spring_velocity`** + single-call staggered **`gsap_host_animate_batch`** + immediate-dirty **`gsap_host_seek_anim`** + **`gsap_host_reverse_anim`** + per-animation transport + **zero-write steady-state `gsap_tick`** + **fused ease cache & direct first-touch dirty store** + **exact 2-cache-line `inline_sc[4][2]`** + **16-byte `host_pending_slot_t`** (**0.0013 ms @ 100 bindings, P50 0.0148 ms / P95 0.0149 ms @ 1k dense = 0.36% @ 240 Hz, 10k dense P50 0.320 ms, ASan+UBSan 10k 0.85–1.03 ms**, 0 steady allocs), `libgsap.a` + `libgsap.so`, CMake `find_package(gsap_c 2.0 REQUIRED)`, and `pkg-config` (`gsap-c.pc`).
- **Hardened via 14 Independent Fresh-Context Adversarial Audits** & **Zero-Node.js / Zero-npm / Zero-CDN Supply-Chain Gate (6/6 PASS)**.

---

## WebAssembly medians for 50,000 staggered targets over 120 ticks

Compared with a4bfd4d on one AMD EPYC 9V74 CPU thread using Clang 19.1.7 (-O3) and Node.js 24.22.3. Eight alternating pairs after two warm-ups. Only ticks were timed. All four final channels matched for every target. The last target was still moving at the end of the sample.

| Variant | Baseline | Updated | Speedup |
|---|---:|---:|---:|
| scalar | 110.75 ms | 83.66 ms | 1.32× |
| simd128 | 97.92 ms | 68.53 ms | 1.43× |

Run `make -j4 wasm simd sync-bundle` and `node bench/bench_stagger.mjs BEFORE.wasm dist/gsap-simd.wasm`. Match the variant and compiler on both revisions. Incremental builds retain separate scalar and SIMD bitcode and relink with LTO. A change to gsap_core.c recompiles one object per variant. Use a clean build when changing compiler flags. [Samples and module hashes](reports/wasm-stagger.json)

Changing only `src/gsap_ease.c` reduced median combined compiler and build CPU time from 17.04 s to 5.69 s in four alternating pairs with the same updated sources. Both WASM outputs were byte-identical. This measures CPU consumption during a rebuild. Elapsed time depends on parallelism and machine load. [Build samples](reports/incremental-build.json)

[Six-run comparison with GSAP 3.15.1](reports/cloud-suite.json) on the same machine measured 34.73 ms versus 194.04 ms for 10,000 uniform objects. For heterogeneous objects the medians were 129.34 ms versus 235.98 ms. Cold compilation now uses a fresh Node process for each sample. Process startup and file reads are outside the timer.

## Earlier Benchmark Results (Node.js v22.23.5 & Headless Google Chrome, 20-Run Alternating Paired Suite)

All benchmarks run strict per-target/per-channel verification (`bench/oracle.mjs`, zero legacy sum checks) **separately** from timing. Both **uniform** and **heterogeneous** workloads are reported honestly (`reports/bench_final.json`, `reports/browser_bench.json`; regenerate charts via `python3 scripts/generate-readme-charts.py`).

### 1. End-to-End (Drop-In JS Objects & Mock DOM)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/charts/bench_e2e_dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/charts/bench_e2e_light.svg">
    <img alt="GSAP-C v3.9.0 End-to-End Drop-In JS Objects and Mock DOM Benchmark (Lower ms is Better)" src="assets/charts/bench_e2e_light.svg" width="880">
  </picture>
</p>

### 2. Real Headless Google Chrome (1,000 Visible DOM Elements, COOP/COEP)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/charts/bench_chrome_dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/charts/bench_chrome_light.svg">
    <img alt="GSAP-C v3.9.0 Real Headless Chrome 1,000 Visible DOM Elements Benchmark (Lower ms is Better)" src="assets/charts/bench_chrome_light.svg" width="880">
  </picture>
</p>

<details>
<summary>Raw End-to-End &amp; Chrome Benchmark Numbers (20-Run Paired P50 &amp; 5-Run Chrome Medians)</summary>

| Workload | Official GSAP 3.15.1 (P50) | GSAP-C SIMD128 (P50) | Speedup (Total / Tick) | Honest Notes |
|---|---:|---:|---:|---|
| **JS Sync 1 × 120f** (uniform) | 0.15 ms (P95 1.04) | **0.15 ms (P95 0.51)** | **1.04×** / 1.14× | Sub-ms parity + half the P95 tail latency |
| **JS Sync 10 × 120f** (micro) | 0.16 ms | **0.08 ms** | **1.91×** / **2.36×** | Bulk SIMD128 + TurboFan-split sync + full bulk handle controls |
| **JS Sync 100 × 120f** (uniform) | 1.14 ms | **0.33 ms** | **3.47×** / **3.99×** | Drop-in `gsap.to(objects)` |
| **JS Sync 10,000 × 120f** (uniform) | 120.43 ms | **21.00 ms** | **5.74×** / **6.30×** | `_numBox` tagged HeapNumber reuse eliminates V8 GC churn |
| **JS Sync 10,000 × 120f** (heterogeneous) | 153.15 ms | **91.63 ms** | **1.67×** / **1.70×** | Unique per-target starts (every target differs every frame) |
| **Mock DOM 5,000 × 60f** (uniform) | 64.16 ms | **8.47 ms** | **7.57×** / **8.11×** | `DOMBatcher` single-pass write-only style flush |
| **Mock DOM 5,000 × 60f** (hetero staggered) | 209.72 ms | **97.24 ms** | **2.16×** / **2.10×** | Every element gets unique transform & opacity string |
| **Real Chrome 1,000 DOM × 60f** (uniform compositor) | 91.27 ms (P95 1.69, P99 25.40) | **42.91 ms** (**P95 0.80**, **P99 2.34**) | **2.13×** (P95 **−52.8%**) | Headless Chrome COOP/COEP; 100% element parity PASS |
| **Real Chrome 1,000 DOM × 60f** (staggered hetero) | 132.30 ms (P95 4.48, P99 8.75) | **35.64 ms** (**P95 1.07**, **P99 2.88**) | **3.71×** (P95 **−76.2%**) | Unique per-element DOM writes; 100% element parity PASS |
| **Real Chrome 1,000 DOM × 60f** (layout `width`/`height`) | 32.59 ms (P95 0.43, P99 12.61) | **18.51 ms** (**P95 0.35**, **P99 0.45**) | **1.76×** (P95 **−18.8%**) | Aligned 8px → 42px; 100% element parity PASS |
| **Real Chrome 1,000 DOM × 60f** (Complex CSS `filter`/`clipPath`/`boxShadow`/`--var`) | 332.68 ms (P95 7.19, P99 62.66) | **204.40 ms** (**P95 4.04**, **P99 7.85**) | **1.63×** (P95 **−43.8%**, P99 **−87.5%**) | Pre-compiled `Float64Array` CSS slots + WASM ease; 100% parity PASS |

</details>

### 3. Bulk SoA (`TargetGroup`, Representation Change) & 2D Grid Stagger

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/charts/bench_bulk_dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/charts/bench_bulk_light.svg">
    <img alt="GSAP-C v3.9 Bulk SoA 50,000 Targets and 2D Grid Stagger Benchmark (Log Scale ms, Lower is Better)" src="assets/charts/bench_bulk_light.svg" width="880">
  </picture>
</p>

<details>
<summary>Raw Bulk SoA, MorphSVG &amp; Native Kernel Numbers</summary>

| Workload | Official GSAP (JS Objs P50) | JS `Float64Array` Comparator | GSAP-C Scalar WASM | GSAP-C SIMD128 WASM | Speedup vs GSAP |
|---|---:|---:|---:|---:|---:|
| **Bulk 1,000 × 120f** (`power2.out`, uniform) | 7.60 ms | 0.25 ms loop / 0.09 ms `.fill()` | 0.14 ms | **0.08 ms** | **94.9×** |
| **Bulk 10,000 × 120f** (`power2.out`, uniform) | 116.6 ms | 2.50 ms loop / 0.87 ms `.fill()` | 2.31 ms | **1.22 ms** | **95.6×** |
| **Bulk 50,000 × 120f** (`power2.out`, uniform) | 626.55 ms | 13.42 ms loop / **5.06 ms `.fill()`** | 12.10 ms | **6.32 ms** | **93.9×** |
| **Bulk 50,000 × 120f** (`elastic.out`, uniform) | 609.0 ms | 13.60 ms loop / **5.13 ms `.fill()`** | 11.97 ms | **6.31 ms** | **96.7×** |
| **Bulk 50,000 × 120f** (`power2.out`, heterogeneous) | 750.96 ms | 38.76 ms hetero loop | **13.50 ms** | 13.69 ms | **54.0×** (2.87× vs JS-TA) |
| **2D Grid Stagger 100×200 (20k) × 120f** (`elastic.out`) | 2,673.43 ms | — | — | **35.95 ms** | **74.37×** |
| **MorphSVG 32-Seg Eval (100k) / ASCII `toPathString` (10k)** | — | — | 22.48 ms | **15.01 ms** eval / **23.46 ms** ASCII | **1.50×** SIMD eval |
| **Native C11 `-O3` 50,000 × 120f** (`power2.out`) | 626.55 ms | — | **5.14 ms** (native) | — | `0.043 ms/frame` |
| **0.36% @ 240 Hz Native C11/C23 GPUI Host (100 / 1k / 10k)** | — | — | **P50 0.0013 / 0.0148 / 0.320 ms** | **P95 0.0149 ms @ 1k (0.36% @ 240 Hz)** | ASan 10k **0.85–1.03 ms**, 0 layout, 0 steady allocs |

</details>

---

## Native C11/C23 O(active) GPUI Host Budget & 8/8 Formal Verification Gate (`./scripts/formal-gate.sh`)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/charts/bench_gpui_formal_dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/charts/bench_gpui_formal_light.svg">
    <img alt="GSAP-C v3.9 Native C11/C23 O(active) GPUI Host 0.36% @ 240 Hz Frame Budget and 8/8 Formal Verification Gate" src="assets/charts/bench_gpui_formal_light.svg" width="880">
  </picture>
</p>

<details>
<summary>Detailed 8/8 Formal Verification, Sanitizer &amp; Security Gate Breakdown</summary>

| Gate | Tool | Verified Scope | Result |
|---|---|---|---|
| **1/8** | **TLA+ / TLC2** | `specs/tla/GsapEngine.tla` (7 invariants: `TypeOK`, `OverwriteExclusivity`, `PoolStateConsistency`, `CompletionConsistency`, `ActiveNeverCompleted`, `DirtyListUnique`, `EventQueueBounded`) | **4,926,153 states, 773,844 distinct, depth 20, 0 errors** |
| **2/8** | **TLA+ / TLC2** | `specs/tla/ScrollTrigger.tla` (6 invariants) | **366 states, 58 distinct, depth 5, 0 errors** |
| **3/8** | **TLA+ / TLC2** | `specs/tla/GsapHost.tla` (8 non-tautological invariants: `TypeOK`, `NoStaleWrites`, `NoLostMidDispatchWrites`, `NoDuplicateReemitOnAck`, `IdleWhenNoLiveAnims`, `WakeMatchesEngine`, `NoOrphanAnims`, `NoOrphanDirty`) | **5,180,945 states, 749,076 distinct, depth 22, 0 errors** |
| **3/8** | **TLA+ / TLC2** | `BulkCycle.tla` checks the first-cycle fast path and yoyo boundaries for 1–16 ticks per cycle | **1,152 states, 1,120 distinct, 0 errors** |
| **3/8** | **TLA+ / TLC2** | `specs/tla/GsapHostSpring.tla` (8 invariants: `SpringPoolBounded`, `NoOrphanSprings`, `NoOrphanAnims`, `NoCompetingTweenAndSpring`, `WakeMatchesEngine`, `PausedNeverForcesImmediate`, `CapacityFailurePreserves`, `TypeOK`) | **290,515 states, 11,028 distinct, depth 15, 0 errors** |
| **3/8** | **TLA+ / TLC2** | `specs/tla/GsapHostTimeline.tla` (9 non-tautological invariants: `TypeOK`, `LiveTimelineCountAccurate`, `NoOrphanTimelineChildMeta`, `DelayedSyncMatchesStartTime`, `DelayedAnimCountExact`, `EmptyOrInactiveNeverWakes`, `WakeDeadlineSound`, `ClockLockstep`, `LabelTimeBounded`) | **12,954,499 states, 671,012 distinct, depth 22, 0 errors** |
| **3/8** | **TLA+ / TLC2** | `specs/tla/GsapHostKeyframes.tla` (8 non-tautological invariants: `TypeOK`, `LiveTlCountExact`, `NoCompetingPropOnSameBinding`, `AutoDestroyEventuallyReclaimed`, `CompletedAutoDestroyNeverBlocksSlot`, `NoOrphanChildMeta`, `WakeMatchesActiveWork`, `PartialStripPreservesDisjoint`) | **1,884,059 states, 72,220 distinct, depth 11, 0 errors** |
| **3/8** | **TLA+ / TLC2** | `specs/tla/GsapHostScrub.tla` (8 non-tautological invariants: `TypeOK`, `ActiveScrubCountExact`, `ScrubRequiresLivePausedTl`, `ScrubDurationPositive`, `ScrubBoundsClamped`, `NoScrubUnderCompleteImmediately`, `TimelineTimeClamped`, `WakeSoundness`) | **12,014,810 states, 264,626 distinct, depth 13, 0 errors** |
| **3/8** | **TLA+ / TLC2** | `specs/tla/GsapHostNested.tla` (9 non-tautological invariants: `TypeOK`, `TreeAcyclic`, `NoOrphanChildren`, `LiveCountExact`, `DeadCanonical`, `ParentDurationExact`, `RawTimeBounded`, `NestedChildNeverDrivesOwnRootClock`, `WakeSoundness`) | **1,521,926 states, 59,114 distinct, depth 20, 0 errors** |
| **4/8** | **AnTT Kernel** | `specs/antt/src/Lib.antt` dependent-type proofs | **51 declarations admitted, 0 rejected, 0 holes** |
| **5/8** | **AnTT Polyglot** | `antt verify --min-obligations 34 src js` + SARIF 2.1.0 (`dist/antt-polyglot.sarif`) | **91 proved (34 contracts, 57 guards), 0 refused, 0 skipped, `gcc` 10/10 + `node --check` 10/10 PASS** |
| **6/8** | **Clang WASM32 + C11 + C23 + ASan/UBSan** | Scalar + SIMD128 WASM + Sync bundle, `libgsap.a`/`.so`, C11 & Clang C23, ASan + UBSan + `float-cast-overflow` | **256/256 core + 1,068/1,068 host PASS (0 warnings, 0 UB, ASan 10k 0.85–1.03 ms)** |
| **7/8** | **Parity, Audit, Capabilities & Types** | `bench/oracle_test.mjs`, `tests/test_wasm.mjs`, `tests/test_capabilities.mjs`, `tests/test_audit_regressions.mjs`, `tests/test_full_parity.mjs`, `tests/test_types.mjs` | **4 oracle + 698 WASM + 17 capabilities + 15 audit + 40 full parity + 19 types PASS** |
| **8/8** | **Zero-Node Supply-Chain & Docs Build** | `scripts/check-supply-chain.sh` + `make docs` (`_site/` excludes `js/inspector.js`, `compare-gsap.html`, `ref/`) | **6/6 PASS (0 Node.js, 0 npm deps, 0 CDN, 0 `innerHTML`, strict CSP)** |

</details>

---

## Documentation & Guides

- **Compatibility Matrix (Complete / Beyond GSAP status):** [`docs/COMPATIBILITY.md`](docs/COMPATIBILITY.md)
- **Web Migration Guide (sync & async import diffs + full benchmark profile):** [`docs/MIGRATION.md`](docs/MIGRATION.md)
- **Native C11/C23 GPUI Host Integration Guide:** [`docs/GPUI_INTEGRATION.md`](docs/GPUI_INTEGRATION.md)
- **Formal Verification Traceability Report:** [`reports/VERIFICATION.md`](reports/VERIFICATION.md)
- **Optimization Experiments Log (retained, rejected & deferred):** [`reports/EXPERIMENTS.md`](reports/EXPERIMENTS.md)

---

## Quick Start

### Web / Node.js — Option A: 100% Synchronous Top-Level Import (Zero `await`, Zero `fetch`)

```js
import gsap, { ScrollTrigger, MotionPathHelper } from "gsap-c/sync"; // or "./js/sync.js"

// 1. Analytical C11/WASM Spring Physics (velocity-preserving mid-flight retargeting!)
gsap.springTo("#puck", { x: 320, y: 120 }, { stiffness: 220, damping: 14, mass: 1 });
gsap.to(".card", { scale: 1.08, ease: "spring.bouncy" }); // auto-calculates exact settling duration!

// 2. GSAP 3.9+ Percentage Keyframes + Complex CSS (1.68x faster in Real Chrome!)
gsap.to(".prism", {
    duration: 1.8,
    keyframes: {
        "0%":   { clipPath: "polygon(0% 0%,100% 0%,100% 100%,0% 100%)", filter: "blur(0px) hue-rotate(0deg)" },
        "50%":  { clipPath: "polygon(50% 0%,100% 50%,50% 100%,0% 50%)", filter: "blur(2px) hue-rotate(140deg)", "--glow": "44px" },
        "100%": { clipPath: "polygon(0% 0%,100% 0%,100% 100%,0% 100%)", filter: "blur(0px) hue-rotate(0deg)" },
        easeEach: "power2.inOut",
    },
});

// 3. Inline plugin syntax + MIT interactive SVG Bezier path editor
gsap.to("#shape", { morphSVG: "#star", duration: 1.2 });
gsap.to("#headline", { scrambleText: { text: "VERIFIED", chars: "01" }, duration: 1 });
const editor = MotionPathHelper.editPath("#orbit-path", { onUpdate: (d) => console.log("Live path:", d) });

// 4. Responsive ScrollTrigger (endTrigger, automatic pinSpacer reflow, containerAnimation)
gsap.to(".panel", {
    xPercent: -100,
    scrollTrigger: { trigger: ".track", endTrigger: ".footer", pin: true, scrub: true },
});
```

### Web / Node.js — Option B: Streaming Async WASM (`createFullGsap`) & Bulk SoA `TargetGroup`

```js
import { createFullGsap } from "./js/all.js";

const gsap = await createFullGsap("./dist/gsap-simd.wasm", { maxTargets: 65536, maxTweens: 65536 });

// Zero-Copy Data-Oriented SIMD128 TargetGroup (WebGL / Canvas / Particles / High-Count DOM)
const particles = gsap.createTargetGroup(20000);
particles.to({
    x: 500, y: 300, opacity: 0.1, duration: 1.0, ease: "elastic.out",
    stagger: { amount: 1.0, from: "center", grid: [100, 200] },
});
gsap.tick(1 / 60, { syncObjects: false, syncDOM: false });
```

### Native C11 / C23 GPUI Host (`CMake` / `pkg-config`)

```cmake
find_package(gsap_c 2.0 REQUIRED)
target_link_libraries(my_gpui_app PRIVATE gsap::gsap)
```

```bash
# Or via pkg-config:
clang -std=c23 app.c $(pkg-config --cflags --libs gsap-c) -o app
```

## Build, Verify & Benchmark (Zero Node.js Required for C/WASM/Docs Build)

```bash
make all                  # Build Scalar + SIMD128 WASM, sync bundle, libgsap.a/.so, 225 core + 493 host tests
make test-c23             # Verify full Clang -std=c23 native host build & tests
make asan                 # Run core + host tests under ASan + UBSan + float-cast-overflow
make check-supply-chain   # Zero-Node.js supply-chain gate (6/6 checks)
make docs                 # Assemble self-contained static docs site in _site/ (0 Node.js)
./scripts/formal-gate.sh  # Run complete 8/8 TLA+/TLC + AnTT + Polyglot + ASan + Parity + Supply-Chain gate
BENCH_RUNS=20 node bench/bench_suite.mjs  # Run 4-report fair uniform + heterogeneous benchmark suite
python3 bench/browser_bench.py            # Run real Headless Chrome COOP/COEP DOM benchmark
```

## License

MIT — see [LICENSE](LICENSE).
