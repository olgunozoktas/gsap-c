# Migrating from Official GSAP 3.x to GSAP-C

## 1. Exact Import & Initialization Diff

```diff
- import gsap from "gsap";
+ import { createFullGsap } from "./js/all.js";
+ const gsap = await createFullGsap("./dist/gsap-simd.wasm"); // auto-fallback to gsap.wasm if no SIMD128
+ gsap.startRAF();
```

Your downstream tween, timeline, stagger, `quickTo`, `context`, and callback code stays unchanged:

```js
const ctx = gsap.context(() => {
  const tl = gsap.timeline({ defaults: { ease: "power2.out" } });
  tl.fromTo(".card", { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, stagger: 0.08 });
});
// On unmount:
ctx.revert();
```

See the runnable single-toggle migration dashboard in [examples/migration-dashboard.html](../examples/migration-dashboard.html) and the local side-by-side runner in [examples/compare-gsap.html](../examples/compare-gsap.html).

## 2. Measured Performance Profile (Uniform & Heterogeneous)

- **1–10 plain JS targets**: Both engines are sub-millisecond (`0.16–0.41 ms` for 120 frames). Official GSAP is faster at `N=10` (`0.17 ms` vs `0.41 ms`, `0.42×`) due to WASM boundary & pool-setup overhead. Stay on Official GSAP if your app only runs tiny 1–10 target tweens and relies heavily on arbitrary CSS plugins.
- **100–10,000 plain JS objects (drop-in `gsap.to`)**:
  - **Uniform targets** (shared starting state): **3.19×** at `N=100` (`0.34 ms` vs `1.07 ms`) and **5.84× total / 6.87× tick** at `N=10,000` (`22.57 ms` vs `131.79 ms`).
  - **Heterogeneous targets** (unique per-target start values): **1.58× total / 1.62× tick** at `N=10,000` (`95.52 ms` vs `151.25 ms`).
- **Real Headless Chrome Visible DOM (`registerDOMGroup` + `DOMBatcher`)**:
  - **1,000 uniform compositor elements**: **2.80× total** (`37.41 ms` vs `104.80 ms`), P95 **`-58.3%`** (`0.78 ms` vs `1.87 ms`), P99 **`-96.1%`** (`1.27 ms` vs `32.36 ms` lazy init spike eliminated).
  - **1,000 staggered heterogeneous elements**: **3.74× total** (`38.44 ms` vs `143.63 ms`), P95 **`-77.6%`** (`1.07 ms` vs `4.80 ms`).
  - **1,000 layout-triggering (`width`/`height`) elements**: **1.68× total** (`18.95 ms` vs `31.87 ms`), P95 **`-28.9%`**.
- **10,000–50,000+ Canvas / WebGL / particle systems (`createTargetGroup`)**:
  - **Uniform 50k (`power2.out`)**: SIMD128 **`6.59 ms`** (`107.3×` vs Official GSAP JS objects, `2.21×` faster than a JS `Float64Array` `for`-loop `14.55 ms`, though raw idiomatic `Float64Array.fill()` is **`5.54 ms`** when no engine scheduling is needed).
  - **Heterogeneous 50k (`power2.out`)**: Scalar **`14.35 ms`** / SIMD `18.08 ms` (**`2.80×`** faster than a heterogeneous JS `Float64Array` loop `40.17 ms`, **`47.1×`** vs Official GSAP JS objects).
  - **2D Grid Stagger 100×200 (20k `elastic.out`)**: **`36.35 ms`** vs `2,762.58 ms` (**`75.99×`**).
  - *Note:* Allocate capacity upfront via `maxTargets` so `TargetGroup` `Float64Array` views are never invalidated by `memory.grow`.

## 3. Honest Remaining Gaps (Where Official GSAP Still Wins)

1. **Synchronous top-level import**: WASM instantiation is async (`await createFullGsap(...)`).
2. **Arbitrary CSS string/unit interpolation**: Properties like `clipPath`, `filter`, `boxShadow`, `calc()`, `vw/vh/%` unit conversions, and complex CSS custom-property strings are not yet interpolated natively in WASM.
3. **Full `ScrollTrigger` responsive layout engine**: Complex `endTrigger`, `containerAnimation`, and automatic `pinSpacer` reflow across arbitrary CSS grid/flex layouts are more battle-tested in Official GSAP.
4. **Plugin API ergonomics**: `MorphSVG`, `DrawSVG`, `TextPlugin`, `ScrambleText`, and `Inertia` use explicit GSAP-C programmatic helper handles (`gsap.morphSVG.create(...)`, etc.) rather than Official GSAP's inline string plugin syntax inside `gsap.to(el, { morphSVG: "#target" })`.
5. **Tiny 10-target micro-tweens**: WASM boundary + pool setup adds ~0.24 ms fixed overhead on 10 targets (`0.41 ms` vs Official GSAP `0.17 ms`).
