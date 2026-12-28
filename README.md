# GSAP-C — Formally Verified C11 + Zero-Runtime WebAssembly (SIMD128) Animation Engine

**Live Documentation & 16 Interactive WASM Demos:** [https://olgunozoktas.github.io/gsap-c/](https://olgunozoktas.github.io/gsap-c/)

A clean-room, data-oriented **C11 + zero-runtime WebAssembly (`wasm32` Scalar & SIMD128)** rewrite of the full GSAP animation ecosystem — built for **maximum throughput**, **memory & browser security**, and **machine-checked formal verification** using **TLA+/TLC**, **AnTT**, and **AnTT Polyglot v1.5.0**.

- **Zero libc / zero runtime WASM binaries** compiled with `clang --target=wasm32 -O3 -flto -mnontrapping-fptoint -Wl,--stack-first -nostdlib` (`dist/gsap.wasm` **83.1 KB** scalar, `dist/gsap-simd.wasm` **83.4 KB** SIMD128)
- **Full Feature & Plugin Suite**: Core `to`/`from`/`fromTo`/`set`/`quickTo`/`quickSetter`/`context`/`matchMedia`/`registerEffect`/`ticker`, Hierarchical `Timeline` (`add`, `call`, labels, relative/percentage positioning, `repeat`, `yoyo`, `reverse`, `timeScale`), all 38 built-in eases + `CustomEase` SVG/LUT, 1D/2D `stagger`, `ScrollTrigger`, `MorphSVGPlugin` (with `A/a` arcs, de Casteljau subdivision, SIMD128 eval, and C/WASM fixed-point ASCII formatter), `DrawSVGPlugin`, `Physics2DPlugin`, `PhysicsPropsPlugin`, `MotionPathPlugin` + `MotionPathHelper`, `VelocityTracker`, `InertiaPlugin`, `Draggable`, `Flip`, `Observer`, `ScrollSmoother`, `ScrollToPlugin`, `ScrambleTextPlugin`, `TextPlugin`, `SplitText`, `CustomBounce`, `CustomWiggle`, `ExpoScaleEase`, `PixiPlugin`, `EaselPlugin`, `CSSRulePlugin`, `GSDevTools`, and full `gsap.utils`
- **Hardened via 4 Independent Zero-Knowledge Adversarial Audits**: C11 ASan/UBSan fuzzing (`-fsanitize=address,undefined,float-cast-overflow`), Security & Formal Spec review, Performance & Benchmark fairness audit, and Differential Parity audit against Official GSAP 3.15.1.

---

## Verified Benchmark Results (Node.js v22.23.5 x64, Full-Array Parity Checked)

All benchmarks run post-warmup with shared precompiled `WebAssembly.Module` instances and verify full-array mid-frame and end-frame numerical parity (`relErr <= 1e-16` on bulk, `relErr = 1.6e-9` on 2D grid stagger, `relErr = 0.00` on 10k/10k Physics2D).

| Benchmark Scenario | Official GSAP 3.15.1 | GSAP-C Scalar WASM | GSAP-C SIMD128 WASM | Speedup (SIMD128 vs GSAP) |
|---|---:|---:|---:|---:|
| **Bulk SoA 1,000 × 120f** (`power2.out`) | 13.62 ms | 0.29 ms | **0.21 ms** (`0.001 ms/f`) | **66.00× total** (**82.14× tick**) |
| **Bulk SoA 10,000 × 120f** (`power2.out`) | 121.44 ms | 2.03 ms | **1.51 ms** (`0.011 ms/f`) | **80.29× total** (**89.30× tick**) |
| **Bulk SoA 50,000 × 120f** (`power2.out`) | 568.79 ms | 17.48 ms | **17.62 ms** (`0.143 ms/f`) | **32.28× total** (**32.91× tick**) |
| **Bulk SoA 50,000 × 120f** (`elastic.out`) | 521.98 ms | 18.13 ms | **17.81 ms** (`0.144 ms/f`) | **29.31× total** (**29.99× tick**) |
| **Drop-In `gsap.to(jsObjs)` 10k × 120f** (full JS sync) | 135.89 ms | — | **52.76 ms** | **2.58× total** (**2.97× tick**) |
| **Mock DOM Batcher 5,000 × 60f** (`translate3d+rot+op`) | 88.52 ms | — | **31.22 ms** | **2.84× total** (**2.91× flush**) |
| **2D Grid Stagger 100×200 (20k) × 120f** (`elastic.out`) | 3,951.57 ms | — | **53.44 ms** | **73.95× total** (**10.96× tick**) |
| **MorphSVG 32-Seg Eval (100,000 evals)** | 46.58 ms (JS F64) | 15.04 ms | **8.55 ms** | **5.45× faster** (1.76× vs Scalar) |
| **MorphSVG `toPathString()` (10,000 SVGs)** | 192.38 ms (JS) | — | **27.03 ms** (WASM ASCII) | **7.12× faster** |
| **ScrollTrigger (250 smooth-scrub+pin × 1,000f)** | — | — | **8.65 ms** WASM / **19.60 ms** E2E | `0.0087 ms/f` core (`0.0196 ms/f` E2E) |
| **Physics2D (10,000/10,000 particles × 120f)** | 23.24 ms (hand loop) | — | **52.48 ms** (`0.437 ms/f`) | Full 10k/10k parity (`relErr=0`) |
| **Native C11 `-O3` (50,000 × 120f `elastic.out`)** | 521.98 ms | — | **14.66 ms** (`0.120 ms/f`) | **35.61× faster** (WASM within 1.2× of native!) |

---

## 6/6 Formal Verification, Sanitizer & Security Gate (`./scripts/formal-gate.sh`)

| Gate | Tool | Verified Scope | Result |
|---|---|---|---|
| **1/6** | **TLA+ / TLC v1.8.0** | `specs/tla/GsapEngine.tla` (7 safety invariants: HandleIntegrity, NoZombieActive, OverwriteExclusivity, DirtyListUnique, EventQueueBounded, SlotStateValid, ActiveSlotsInRange) | **4,926,153 states generated, 773,844 distinct, 0 errors** |
| **2/6** | **TLA+ / TLC v1.8.0** | `specs/tla/ScrollTrigger.tla` (6 invariants: ZoneBounds, PinExclusivity, ProgressConsistentWithZone, ScrubClamped, HandleValidity, MonotonicBounds) | **366 states, 58 distinct, 0 errors** |
| **3/6** | **AnTT Kernel** | `specs/antt/src/Lib.antt` dependent-type proofs (handle round-trip, generation wrap, yoyo parity, MorphSVG equalization, ScrollTrigger pin exclusivity) | **51 declarations admitted, 0 rejected, 0 holes** |
| **4/6** | **AnTT Polyglot v1.5.0** | `antt verify --min-obligations 34 src js` + SARIF 2.1.0 (`dist/antt-polyglot.sarif`) | **91 proved (34 contracts, 57 guards), 0 refused, 0 skipped, `gcc` 9/9 + `node --check` 6/6 PASS** |
| **5/6** | **Clang WASM32 + GCC ASan/UBSan** | Scalar + SIMD128 `-flto` WASM builds, 198 Native C11 tests (`-O3`), **198 ASan + UBSan + `float-cast-overflow` tests** | **PASS (0 warnings, 0 UB, 0 memory errors)** |
| **6/6** | **Differential & Security Suite** | `tests/test_wasm.mjs` (Scalar + SIMD128 WASM + Official GSAP 3.15.1 numerical parity + Prototype Pollution / NaN / Inf / Oversized SVG DoS / `wasm_alloc` >256MB tests) | **684/684 PASS** |

---

## Security & Hardening Highlights

- **Memory Safety**: Checked `size_t` arena math, hard pool caps (`<= 1,048,575`), O(1) intrusive track & physics freelists (zero leaks, zero interleaving aliasing), generational handles on tweens/timelines/ScrollTriggers, `-Wl,--stack-first`, `-mnontrapping-fptoint`, and strict rejection of `wasm_alloc > 256 MiB`.
- **Numerical & Parser Hardening**: Freestanding IEEE-754 `gsap_math.c` handles `NaN`, `±Inf`, subnormals, Cody-Waite trig reduction, and bit-exact `fmod`; SVG float parser caps exponents in O(1) preventing `1e2000000000` CPU DoS and signed integer overflow UB.
- **JS / Web Security**: Null-prototype lookup tables (`Object.create(null)` + `Object.hasOwn`) blocking `__proto__`/`constructor` pollution, `TextEncoder`/`TextDecoder` C-string handling, detached `ArrayBuffer` view recovery (`_ensureViews()`), and zero `innerHTML` usage (`textContent` / DOM nodes only across `SplitText`, `ScrambleText`, `TextPlugin`, and `GSDevTools`).

---

## Quick Start

```js
import fs from "node:fs";
import { createFullGsap } from "./js/all.js";

const wasmBytes = fs.readFileSync("./dist/gsap-simd.wasm");
const gsap = await createFullGsap(wasmBytes, { maxTargets: 65536, maxTweens: 65536 });

// 1. Drop-in GSAP API
const box = { x: 0, y: 0, rotation: 0 };
const tw = gsap.to(box, { x: 500, rotation: 360, duration: 1.0, ease: "power2.out" });
gsap.tick(0.5); // box.x === 375, box.rotation === 270

// 2. Zero-Copy Data-Oriented SIMD128 TargetGroup (for WebGL / Canvas / Particles / High-Count DOM)
const particles = gsap.createTargetGroup(20000);
particles.to({
    x: 500, y: 300, opacity: 0.1, duration: 1.0, ease: "elastic.out",
    stagger: { amount: 1.0, from: "center", grid: [100, 200] },
});
gsap.tick(1 / 60, { syncObjects: false, syncDOM: false });
// Read Float64Array channels directly from WASM linear memory: particles.x[i], particles.y[i]
```

## Build, Verify & Benchmark (Zero Node.js Required for Build & Deploy)

```bash
make all                  # Build dist/gsap.wasm, dist/gsap-simd.wasm, and run 198 C11 tests (pure C/clang)
make asan                 # Run native C11 tests under ASan + UBSan + float-cast-overflow
make check-supply-chain   # Zero-Node.js supply-chain gate (0 npm, 0 CDN, 0 innerHTML, strict CSP)
make docs                 # Assemble self-contained static docs site in _site/ (0 Node.js)
make deploy-pages         # Publish GitHub Pages cleanly via orphan gh-pages branch (0 Node.js)
node tests/test_wasm.mjs  # Run 698 Scalar + SIMD128 WASM + parity + security tests
./scripts/formal-gate.sh  # Run full 6/6 TLA+/TLC + AnTT + AnTT Polyglot + ASan/UBSan + WASM gate
node bench/bench_all.mjs  # Run fair full-suite benchmark vs Official GSAP 3.15.1
```

## Examples

Live interactive documentation with **17 real-WASM demos** (including a **50,000-particle 3D Torus Vortex**, **CodePlugin**, and a **Live In-Browser WASM Benchmark Runner**): [https://olgunozoktas.github.io/gsap-c/](https://olgunozoktas.github.io/gsap-c/)

Runnable Node.js examples using `dist/gsap-simd.wasm` + `js/all.js` live in [`examples/`](examples/README.md):

```bash
node examples/01-basic-tweens-and-eases.mjs   # Core tweens, yoyo, overwrite:auto, CustomEase/Bounce/Wiggle/ExpoScale
node examples/02-timeline-choreography.mjs    # Timeline labels, registerEffect, reverse/seek, gsap.context().revert()
node examples/03-bulk-soa-2d-stagger.mjs      # 20,000-target zero-copy SoA 2D grid stagger (SIMD128)
node examples/04-morphsvg-and-motionpath.mjs  # MorphSVG ASCII, DrawSVG, MotionPath autoRotate, Physics2D, Inertia
node examples/05-scrolltrigger-and-text.mjs   # ScrollTrigger scrub/callbacks, ScrambleText, TextPlugin, gsap.utils
node examples/06-code-plugin.mjs              # CodePlugin zero-innerHTML O(N) tokenizer & animated code reveal
```

## License

MIT — see [LICENSE](LICENSE).


