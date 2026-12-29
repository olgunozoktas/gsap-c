# GSAP-C — Formally Verified C11/C23 + Zero-Runtime WebAssembly (SIMD128) Animation Engine & Native GPUI Host

**Live Documentation & Interactive WASM Demos:** [https://olgunozoktas.github.io/gsap-c/](https://olgunozoktas.github.io/gsap-c/)

A clean-room, data-oriented **C11/C23 + zero-runtime WebAssembly (`wasm32` Scalar & SIMD128)** animation engine and **renderer-independent Native C11/C23 GPUI Host Adapter** (`include/gsap_host.h`), built for **high throughput**, **strict memory/browser security**, and **machine-checked formal verification** using **TLA+/TLC**, **AnTT**, and **AnTT Polyglot v2.0.0**.

- **Zero libc / zero runtime WASM binaries** compiled with `clang --target=wasm32 -O3 -flto -mnontrapping-fptoint -Wl,--stack-first -nostdlib` (`dist/gsap.wasm` **88 KB** scalar / `31.2 KB` gzipped, `dist/gsap-simd.wasm` **89 KB** SIMD128 / `32.7 KB` gzipped; `69.3 KB` total gzipped with full JS suite).
- **Native C11/C23 GPUI Host Adapter (`include/gsap_host.h`, `src/gsap_host.c`)**: Opaque independent host instances, generational `(view_id, generation)` bindings, monotonic nanosecond clock, damage classification (`COMPOSITE` / `PAINT` / `LAYOUT`), borrowed dirty spans with per-slot selective `acknowledge`, `IDLE` / `IMMEDIATE` / `AT_DEADLINE` wake scheduler, `libgsap.a` + `libgsap.so`, CMake `find_package(gsap_c 2.0 REQUIRED)`, and `pkg-config` (`gsap-c.pc`).
- **Hardened via 5 Independent Fresh-Context Adversarial Audits** covering GSAP 3.15.1 parity, C11/C23/SIMD/UB/ASan, Browser/DOM/JS-WASM boundary, TLA+/AnTT/Native Host scheduling, and Benchmark Fairness/Packaging/Types/Docs.

---

## Verified Benchmark Results (Node.js v22.23.5 & Headless Google Chrome, 20-Run Alternating Paired Suite)

All benchmarks run strict per-target/per-channel verification (`bench/oracle.mjs`, zero legacy sum checks) **separately** from timing. Both **uniform** and **heterogeneous** workloads are reported honestly (`reports/bench_final.json`, `reports/browser_bench.json`; regenerate charts via `python3 scripts/generate-readme-charts.py`).

### 1. End-to-End (Drop-In JS Objects & Mock DOM)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/charts/bench_e2e_dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/charts/bench_e2e_light.svg">
    <img alt="GSAP-C v2.0.0 End-to-End Drop-In JS Objects and Mock DOM Benchmark (Lower ms is Better)" src="assets/charts/bench_e2e_light.svg" width="880">
  </picture>
</p>

### 2. Real Headless Google Chrome (1,000 Visible DOM Elements, COOP/COEP)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/charts/bench_chrome_dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/charts/bench_chrome_light.svg">
    <img alt="GSAP-C v2.0.0 Real Headless Chrome 1,000 Visible DOM Elements Benchmark (Lower ms is Better)" src="assets/charts/bench_chrome_light.svg" width="880">
  </picture>
</p>

<details>
<summary>Raw End-to-End &amp; Chrome Benchmark Numbers (20-Run Paired P50 &amp; 5-Run Chrome Medians)</summary>

| Workload | Official GSAP 3.15.1 (P50) | GSAP-C SIMD128 (P50) | Speedup (Total / Tick) | Honest Notes |
|---|---:|---:|---:|---|
| **JS Sync 1 × 120f** (uniform) | 0.17 ms | **0.16 ms** | **1.04×** / 1.30× | Sub-ms parity |
| **JS Sync 10 × 120f** (uniform) | **0.17 ms** | 0.41 ms | **0.42×** *(GSAP wins)* | WASM boundary/pool setup overhead dominates at N=10 |
| **JS Sync 100 × 120f** (uniform) | 1.07 ms | **0.34 ms** | **3.19×** / 3.92× | Drop-in `gsap.to(objects)` |
| **JS Sync 10,000 × 120f** (uniform) | 131.79 ms | **22.57 ms** | **5.84×** / **6.87×** | `_numBox` tagged HeapNumber reuse eliminates V8 GC churn |
| **JS Sync 10,000 × 120f** (heterogeneous) | 151.25 ms | **95.52 ms** | **1.58×** / **1.62×** | Unique per-target starts (every target differs every frame) |
| **Mock DOM 5,000 × 60f** (uniform) | 61.31 ms | **8.36 ms** | **7.33×** / **7.88×** | `DOMBatcher` single-pass write-only style flush |
| **Mock DOM 5,000 × 60f** (hetero staggered) | 222.69 ms | **108.85 ms** | **2.05×** / **2.02×** | Every element gets unique transform & opacity string |
| **Real Chrome 1,000 DOM × 60f** (uniform compositor) | 104.80 ms (P95 1.87 ms, P99 32.36 ms) | **37.41 ms** (**P95 0.78 ms**, **P99 1.27 ms**) | **2.80×** (P95 **-58.3%**) | Headless Chrome COOP/COEP; 100% element parity PASS |
| **Real Chrome 1,000 DOM × 60f** (staggered hetero) | 143.63 ms (P95 4.80 ms) | **38.44 ms** (**P95 1.07 ms**) | **3.74×** (P95 **-77.6%**) | Unique per-element DOM writes; 100% element parity PASS |
| **Real Chrome 1,000 DOM × 60f** (layout `width`/`height`) | 31.87 ms (P95 0.49 ms) | **18.95 ms** (**P95 0.34 ms**) | **1.68×** (P95 **-28.9%**) | Aligned 8px → 42px; 100% element parity PASS |

</details>

### 3. Bulk SoA (`TargetGroup`, Representation Change) & 2D Grid Stagger

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/charts/bench_bulk_dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/charts/bench_bulk_light.svg">
    <img alt="GSAP-C v2.0.0 Bulk SoA 50,000 Targets and 2D Grid Stagger Benchmark (Log Scale ms, Lower is Better)" src="assets/charts/bench_bulk_light.svg" width="880">
  </picture>
</p>

<details>
<summary>Raw Bulk SoA, MorphSVG &amp; Native Kernel Numbers</summary>

| Workload | Official GSAP (JS Objs P50) | JS `Float64Array` Comparator | GSAP-C Scalar WASM | GSAP-C SIMD128 WASM | Speedup vs GSAP |
|---|---:|---:|---:|---:|---:|
| **Bulk 1,000 × 120f** (`power2.out`, uniform) | 9.13 ms | 0.26 ms loop / 0.10 ms `.fill()` | 0.15 ms | **0.08 ms** | **103.2×** |
| **Bulk 10,000 × 120f** (`power2.out`, uniform) | 135.92 ms | 2.78 ms loop / 0.95 ms `.fill()` | 2.46 ms | **1.30 ms** | **99.6×** |
| **Bulk 50,000 × 120f** (`power2.out`, uniform) | 743.06 ms | 14.55 ms loop / **5.54 ms `.fill()`** | 12.79 ms | **6.59 ms** | **107.3×** |
| **Bulk 50,000 × 120f** (`elastic.out`, uniform) | 724.99 ms | 14.25 ms loop / **5.42 ms `.fill()`** | 12.58 ms | **6.62 ms** | **104.2×** |
| **Bulk 50,000 × 120f** (`power2.out`, heterogeneous) | 869.33 ms | 40.17 ms hetero loop | **14.35 ms** | 18.08 ms | **47.1×** (2.80× vs JS-TA) |
| **2D Grid Stagger 100×200 (20k) × 120f** (`elastic.out`) | 2,762.58 ms | — | — | **36.35 ms** | **75.99×** |
| **MorphSVG 32-Seg Eval (100k) / ASCII `toPathString` (10k)** | — | — | 23.01 ms | **16.42 ms** eval / **24.15 ms** ASCII | **1.40×** SIMD eval |
| **Native C11 `-O3` 50,000 × 120f** (`power2.out`) | 743.06 ms | — | **5.21 ms** (native) | — | `0.043 ms/frame` |
| **Native C23 GPUI Host (1,000 active bindings)** | — | — | **P95 0.0744 ms** (Clang C23) | **1.79% of 240 Hz frame** | 0 layout passes, 0 steady allocs |

</details>

---

## Native C11/C23 GPUI Host Budget & 8/8 Formal Verification Gate (`./scripts/formal-gate.sh`)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/charts/bench_gpui_formal_dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/charts/bench_gpui_formal_light.svg">
    <img alt="GSAP-C v2.0.0 Native C11/C23 GPUI Host 240 Hz Frame Budget and 8/8 Formal Verification Gate" src="assets/charts/bench_gpui_formal_light.svg" width="880">
  </picture>
</p>

<details>
<summary>Detailed 8/8 Formal Verification, Sanitizer &amp; Security Gate Breakdown</summary>

| Gate | Tool | Verified Scope | Result |
|---|---|---|---|
| **1/8** | **TLA+ / TLC2** | `specs/tla/GsapEngine.tla` (7 invariants: `TypeOK`, `OverwriteExclusivity`, `PoolStateConsistency`, `CompletionConsistency`, `ActiveNeverCompleted`, `DirtyListUnique`, `EventQueueBounded`) | **4,926,153 states, 773,844 distinct, depth 20, 0 errors** |
| **2/8** | **TLA+ / TLC2** | `specs/tla/ScrollTrigger.tla` (6 invariants) | **366 states, 58 distinct, depth 5, 0 errors** |
| **3/8** | **TLA+ / TLC2** | `specs/tla/GsapHost.tla` (8 non-tautological invariants: `TypeOK`, `NoStaleWrites`, `NoLostMidDispatchWrites`, `NoDuplicateReemitOnAck`, `IdleWhenNoLiveAnims`, `WakeMatchesEngine`, `NoOrphanAnims`, `NoOrphanDirty`) | **5,180,945 states, 749,076 distinct, depth 22, 0 errors** |
| **4/8** | **AnTT Kernel** | `specs/antt/src/Lib.antt` dependent-type proofs | **51 declarations admitted, 0 rejected, 0 holes** |
| **5/8** | **AnTT Polyglot v2.0.0** | `antt verify --min-obligations 34 src js` + SARIF 2.1.0 (`dist/antt-polyglot.sarif`) | **91 proved (34 contracts, 57 guards), 0 refused, 0 skipped, `gcc` 10/10 + `node --check` 8/8 PASS** |
| **6/8** | **Clang WASM32 + C11 + C23 + ASan/UBSan** | Scalar + SIMD128 WASM, `libgsap.a`/`.so`, C11 & Clang C23, ASan + UBSan + `float-cast-overflow` | **198/198 core + 484/484 host PASS (0 warnings, 0 UB)** |
| **7/8** | **Parity, Audit, Capabilities & Types** | `bench/oracle_test.mjs`, `tests/test_wasm.mjs`, `tests/test_capabilities.mjs`, `tests/test_audit_regressions.mjs`, `tests/test_types.mjs` | **4 oracle + 698 WASM + 17 capabilities + 15 audit regressions + 13 types PASS** |
| **8/8** | **Zero-Node Supply-Chain & Docs Build** | `scripts/check-supply-chain.sh` + `make docs` (`_site/` excludes `js/inspector.js`, `compare-gsap.html`, `ref/`) | **6/6 PASS (0 Node.js, 0 npm deps, 0 CDN, 0 `innerHTML`, strict CSP)** |

</details>

---

## Documentation & Guides

- **Compatibility Matrix (honest Complete / Partial / Custom API status):** [`docs/COMPATIBILITY.md`](docs/COMPATIBILITY.md)
- **Web Migration Guide (exact import diff & honest trade-offs):** [`docs/MIGRATION.md`](docs/MIGRATION.md)
- **Native C11/C23 GPUI Host Integration Guide:** [`docs/GPUI_INTEGRATION.md`](docs/GPUI_INTEGRATION.md)
- **Formal Verification Traceability Report:** [`reports/VERIFICATION.md`](reports/VERIFICATION.md)
- **Optimization Experiments Log (retained, rejected & deferred):** [`reports/EXPERIMENTS.md`](reports/EXPERIMENTS.md)

---

## Quick Start

### Web / Node.js (ESM + Zero-Runtime WASM)

```js
import { createFullGsap } from "./js/all.js";

const gsap = await createFullGsap("./dist/gsap-simd.wasm", { maxTargets: 65536, maxTweens: 65536 });

// 1. Drop-in GSAP API
const box = { x: 0, y: 0, rotation: 0 };
gsap.to(box, { x: 500, rotation: 360, duration: 1.0, ease: "power2.out" });
gsap.tick(0.5); // box.x === 375, box.rotation === 270

// 2. Zero-Copy Data-Oriented SIMD128 TargetGroup (WebGL / Canvas / Particles / High-Count DOM)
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
make all                  # Build Scalar + SIMD128 WASM, libgsap.a/.so, 198 core + 484 host tests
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
