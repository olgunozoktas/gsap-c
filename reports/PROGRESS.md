# GSAP-C Optimization & C23 GPUI Engineering Progress Log

- **Started:** 2026-12-28T23:06:29Z
- **Baseline SHA:** `f234a8d2daaf633b45c752640926923e0777d1fb`
- **Reference GSAP:** `ref/gsap` (`gsap@3.15.1`, local-only, git-ignored, never redistributed)
- **Compilers:** GCC 13.3.0 (`-std=c11`), Clang 18.1.3 (`-std=c23`, `--target=wasm32`)
- **Runtime:** Node.js `v22.23.5`, Google Chrome (Headless Playwright, COOP/COEP microsecond timer), Linux x86_64 (4× Intel Xeon Platinum 8581C @ 2.10 GHz)
- **GitHub Actions:** Disabled (`enabled: false`) per user request.
- **Publish/Push Policy:** Strict local-only until explicit user authorization.

## Stage Log

### Stage 1 — Baseline Archive (DONE)
- Archived baseline environment, WASM SHA256s, and test/benchmark logs in `reports/baseline/`.
- Captured initial 4-report baseline (`reports/baseline/bench_suite_baseline.json`, `BENCH_RUNS=20`).

### Stage 2 — Benchmark Oracle Repair (DONE)
- Built `bench/oracle.mjs` (strict per-target/per-channel tolerances, NaN/Inf rejection, ordered callback trace verifier, P50/P95/P99 + exact Student-t 95% CI).
- Built `bench/oracle_test.mjs`: proves legacy sum hides `+1/-1`, proves strict oracle catches both errors, verifies NaN rejection, and verifies reentrant callback trace parity vs Official GSAP 3.15.1.
- Upgraded `bench/bench_all.mjs` (including `benchGridStagger` & `benchPhysics2D`) to replace all legacy sum checksums with strict per-target/per-channel verification outside timed loops.

### Stage 3 — Native C11/C23 GPUI Host Contract, Harness & Packaging (DONE)
- Shipped & hardened `include/gsap_host.h` & `src/gsap_host.c` (ABI v1, opaque independent instances, generational `gsap_binding_t` & `(view_id, view_gen)`, engine-time-anchored deadlines, O(1) `pending_pos` swap-removal, per-slot `pending_write_gen` selective `acknowledge`, `gsap_tween_is_active()` overflow cleanup, reentrancy-safe `drain_events`, 16-byte aligned arena).
- Shipped `examples/native_gpui_harness.c`: **484/484 PASS** on GCC C11, Clang C23, and ASan+UBSan+`float-cast-overflow`.
- Packaged `libgsap.a`, `libgsap.so` (versioned SONAME `libgsap.so.2.0.0 -> libgsap.so.2 -> libgsap.so`), `CMakeLists.txt` + `cmake/gsap_cConfig.cmake.in` (`find_package(gsap_c 2.0 REQUIRED)` + `GSAP_C_ENABLE_C23`), and multiarch `gsap-c.pc.in` — verified standalone downstream Clang C23 consumer via BOTH CMake and `pkg-config`.
- Measured 1,000 active bindings P95 = **0.0744 ms** Clang C23 (**1.79% of a 240 Hz frame**) / **0.0801 ms** GCC C11 (**1.92% of 240 Hz**), `0` layout invalidations, `0` steady-state allocations. Live GPUI rendering integration accurately reported as pending external C GPUI checkout.

### Stage 4 — P0 Profiling & Optimization (DONE — Uniform & Heterogeneous Honestly Measured)
- **10k JS Object Sync × 120f:** Uniform **`22.57 ms`** (**`5.84×`** total / **`6.87×`** tick vs GSAP `131.79 ms`); Heterogeneous **`95.52 ms`** (**`1.58×`** total / **`1.62×`** tick vs GSAP `151.25 ms`).
- **Mock DOM 5k × 60f:** Uniform **`8.36 ms`** (**`7.33×`** vs GSAP `61.31 ms`); Heterogeneous staggered **`108.85 ms`** (**`2.05×`** vs GSAP `222.69 ms`).
- **Real Headless Chrome Visible DOM (COOP/COEP, 5 runs, independent medians, 100% element parity PASS):**
  - 1,000 uniform compositor elements: P95 **`-58.3%`** (`0.78 ms` vs `1.87 ms`), P99 **`-96.1%`** (`1.28 ms` vs `32.36 ms`), **`2.80×`** total.
  - 1,000 staggered heterogeneous elements: P95 **`-77.6%`** (`1.08 ms` vs `4.80 ms`), **`3.74×`** total.
  - 1,000 layout (`width`/`height` 8px → 42px) elements: P95 **`-28.9%`**, **`1.68×`** total.
- **Bulk SoA 50k × 120f:** Uniform SIMD **`6.59 ms`** (`107.3×` vs GSAP, `2.21×` vs JS-TA loop `14.55 ms`; idiomatic `Float64Array.fill()` is `5.54 ms`); Heterogeneous Scalar **`14.35 ms`** / SIMD `18.08 ms` (**`2.80×`** vs hetero JS-TA loop `40.17 ms`, **`47.1×`** vs GSAP).
- **2D Grid Stagger 100×200 (20k):** **`36.35 ms`** (**`75.99×`** vs GSAP `2,762.58 ms`).
- **MorphSVG Kernels (benchmark bug fixed):** 100k SIMD eval **`16.42 ms`** vs Scalar `23.01 ms`, 10k zero-libc ASCII **`24.15 ms`**.

### Stage 5 — Capabilities, Web Migration, Subpath Types, Replay, Inspector & Docs (DONE)
- Shipped subpath TypeScript declarations (`types/gsap-c.d.ts`, `types/replay.d.ts`, `types/inspector.d.ts`), `js/replay.js`, `js/inspector.js` (excluded from `_site` & npm `package.json`), `examples/migration-dashboard.html` (real nested timeline + ScrollTrigger), `examples/compare-gsap.html`, `docs/COMPATIBILITY.md`, `docs/MIGRATION.md`, `docs/GPUI_INTEGRATION.md`, and `tests/test_capabilities.mjs` (17/17 PASS).

### Stage 6 — 5 Independent Fresh-Context Reviewers + All Fixes + Full 8/8 Formal Gate (DONE)
- 5 fresh-context adversarial reviewers audited: (1) GSAP Parity, (2) C11/C23/SIMD/Numerical, (3) Browser/DOM/JS-WASM, (4) TLA+/AnTT/Native Host, (5) Benchmarks/Packaging/Types/Docs.
- Fixed ALL verified Critical, High, and Medium findings across C core, SIMD128, MorphSVG, `gsap_host.c`, `GsapHost.tla` (upgraded to non-tautological 8-invariant model: 5.18M states, 0 errors), `gsap-wasm.js`, `dom-batcher.js`, `all.js`, `scroll-trigger.js`, `plugins.js`, `replay.js`, `inspector.js`, `bench_suite.mjs`, `browser_bench.py`, `CMakeLists.txt`, `gsap-c.pc.in`, `package.json`, `types/`, and docs.
- Added `tests/test_audit_regressions.mjs` (15/15 PASS) and integrated into `scripts/formal-gate.sh` -> **ALL 8/8 GATES PASS**.
