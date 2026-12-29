# Migrating from Official GSAP 3.x to GSAP-C

## 1. Exact Import & Initialization Diff

### Option A: 100% Synchronous Top-Level Drop-In Import (Zero `await`, Zero `fetch`)

```diff
- import gsap from "gsap";
+ import gsap from "gsap-c/sync"; // or "./js/sync.js" (~2.1 ms cold compile in Chrome & Node.js)
```

### Option B: Minimal Streaming Async WASM (`~33 KB` gzipped WASM)

```diff
- import gsap from "gsap";
+ import { createFullGsap } from "./js/all.js";
+ const gsap = await createFullGsap("./dist/gsap-simd.wasm"); // auto-fallback to gsap.wasm if no SIMD128
+ gsap.startRAF();
```

Your downstream tween, timeline, stagger, complex CSS (`calc()`, `vw/vh/%/em`, `--var`, `clipPath`, `filter`, `boxShadow`, `hsla`, `xPercent`), inline plugins (`morphSVG`, `drawSVG`, `text`, `scrambleText`, `motionPath`, `inertia`, `scrollTo`, `code`), responsive `ScrollTrigger` (`endTrigger`, `pinSpacer`, `containerAnimation`), `quickTo`, `context`, and callback code stays unchanged:

```js
const ctx = gsap.context(() => {
  const tl = gsap.timeline({ defaults: { ease: "power2.out" } });
  tl.fromTo(".card", { y: 24, opacity: 0, filter: "blur(6px)" }, { y: 0, opacity: 1, filter: "blur(0px)", duration: 0.5, stagger: 0.08 });
  tl.to("#emblem", { morphSVG: "#star", duration: 1.0 }, "<");
});
// On unmount (restores DOM styles, custom --vars, and complex CSS):
ctx.revert();
```

See the runnable migration dashboard in [examples/migration-dashboard.html](../examples/migration-dashboard.html) and the local side-by-side runner in [examples/compare-gsap.html](../examples/compare-gsap.html).

## 2. Measured Performance Profile — 23/23 Clean Sweep vs Official GSAP 3.15.1

- **1–10 plain JS targets (micro-tweens)**:
  - `N=1`: **`0.15 ms`** (`1.04×` total / `1.14×` tick; P95 `0.51 ms` vs `1.04 ms`).
  - `N=10`: **`0.08 ms`** vs `0.16 ms` (**`1.91×` total / `2.36×` tick**) via bulk SIMD128 routing + V8 TurboFan-split sync helpers + full generational bulk handle controls (`pause`/`play`/`reverse`/`seek`/`progress`/`timeScale`/`kill`).
- **100–10,000 plain JS objects (drop-in `gsap.to`)**:
  - **Uniform targets**: **`3.47×`** at `N=100` (`0.33 ms` vs `1.14 ms`) and **`5.74×` total / `6.30×` tick** at `N=10,000` (`21.00 ms` vs `120.43 ms`).
  - **Heterogeneous targets**: **`1.67×` total / `1.70×` tick** at `N=10,000` (`91.63 ms` vs `153.15 ms`).
- **Real Headless Chrome Visible DOM (16/16 wins across 1, 10, 100, 1,000 elements)**:
  - **1,000 uniform compositor elements**: **`2.13×` total** (`42.91 ms` vs `91.27 ms`), P95 **`−52.8%`**, P99 **`−90.8%`** (`2.34 ms` vs `25.40 ms`).
  - **1,000 staggered heterogeneous elements**: **`3.71×` total** (`35.64 ms` vs `132.30 ms`), P95 **`−76.2%`**.
  - **1,000 layout-triggering (`width`/`height`) elements**: **`1.76×` total** (`18.51 ms` vs `32.59 ms`), P95 **`−18.8%`**, P99 **`−96.4%`**.
  - **1,000 Complex CSS elements (`filter` + `clipPath` + `boxShadow` + `--glow`)**: **`1.63×` total** (`204.40 ms` vs `332.68 ms`), P95 **`−43.8%`** (`4.04 ms` vs `7.19 ms`), P99 **`−87.5%`** (`7.85 ms` vs `62.66 ms`).
- **10,000–50,000+ Canvas / WebGL / particle systems (`createTargetGroup`)**:
  - **Uniform 50k (`power2.out`)**: SIMD128 **`6.32 ms`** (`93.9×` vs Official GSAP JS objects, `2.12×` faster than a JS `Float64Array` `for`-loop `13.42 ms`; raw idiomatic `Float64Array.fill()` without an engine is `5.06 ms`).
  - **Heterogeneous 50k (`power2.out`)**: Scalar **`13.50 ms`** / SIMD `13.69 ms` (**`2.87×`** faster than a heterogeneous JS `Float64Array` loop `38.76 ms`, **`54.0×`** vs Official GSAP JS objects).
  - **2D Grid Stagger 100×200 (20k `elastic.out`)**: **`35.95 ms`** vs `2,673.43 ms` (**`74.37×`**).

## 3. Beyond-GSAP v2.2 Capabilities & Practical Considerations

1. **Capabilities Official GSAP Doesn't Ship**:
   - **Analytical C11/WASM Spring Physics**: `ease: "spring(stiffness, damping, mass)"`, presets (`spring.snappy`, `spring.bouncy`, `spring.gentle`, `spring.stiff`, `spring.wobbly`) with automatic settling duration, and interruptible velocity-preserving `gsap.springTo()`.
   - **MIT Open-Source Interactive Bezier Editor**: Zero-`innerHTML` `MotionPathHelper.editPath(svgPathEl, { onUpdate })` with live draggable anchors & cubic control handles.
   - **Full Keyframes, `exportRoot()` & Accessibility**: Array, `%`, and property-array `keyframes`, `gsap.exportRoot()`, and `gsap.prefersReducedMotion()` / `gsap.config({ respectReducedMotion: true })`.
2. **Sync vs Streaming Transfer Size**: `gsap-c/sync` embeds both WASM binaries (~241 KB raw / ~89 KB gzipped) for zero-`await` top-level imports; use `createFullGsap("./dist/gsap-simd.wasm")` if you prefer ~33 KB gzipped streaming WASM.
3. **Modern WebAssembly Requirement**: Requires WebAssembly (Chrome 57+, Firefox 52+, Safari 11+, Node.js 16+); legacy IE11 is not supported.
