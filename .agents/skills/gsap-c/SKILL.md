---
name: gsap-c
description: Build, upgrade, verify, benchmark, and integrate GSAP-C (olgunozoktas/gsap-c) — the formally verified C11 + zero-runtime WebAssembly (Scalar & SIMD128) animation engine verified with TLA+/TLC, AnTT, AnTT Polyglot v1.5.0, and ASan/UBSan. Activate whenever working on gsap-c features, C11/WASM kernel changes, JS/DOM plugins, formal specs, benchmarks, or upgrades.
---

# GSAP-C Engineering, Verification & Upgrade Skill

Use this skill whenever developing, upgrading, auditing, benchmarking, or integrating **`olgunozoktas/gsap-c`** (`/home/antigravity/gsap-c`).

## 1. Repository & Architecture Map

- **Headers (`include/`)**: `gsap_types.h`, `gsap_math.h`, `gsap_verified.h`, `gsap_ease.h`, `gsap_plugins.h`, `gsap_morphsvg.h`, `gsap_scrolltrigger.h`, `gsap_extended.h`, `gsap.h`
- **C11 + Zero-Runtime WASM32 Sources (`src/`)**:
  - `src/gsap_verified.c` — 26 `@antt`-verified linear-arithmetic kernel helpers (handle packing, generations, bitset indexing, stagger grid math, LUT clamping, MorphSVG & ScrollTrigger bounds).
  - `src/gsap_math.c` — Hardened freestanding IEEE-754 double math for `wasm32` (`sin`/`cos` Cody-Waite, `tan`, `atan2`, `asin`, `exp` deg-11 + `k>=1024`, `log` subnormal/Inf/NaN, `pow`, bit-exact `fmod`).
  - `src/gsap_ease.c` — 38 built-in eases (1-to-1 with GSAP 3.15.1, incl. `SlowMo` yoyoMode, `ExpoScaleEase`, `CustomBounce`, `CustomWiggle`) + `CustomEase` SVG & 257-entry LUT registration.
  - `src/gsap_plugins.c` — `Physics2D` (precomputed exact O(1) 30Hz geometric damping), `MotionPath` (O(1) uniform-progress `u_lut`), 2D/3D CSS transform matrices, `Snap`, RGB lerp, 1D/2D `Stagger` (exact GSAP `distribute` formula).
  - `src/gsap_morphsvg.c` — SVG parser (`M/L/H/V/C/S/Q/T/A/Z`, O(1) exponent DoS guard), de Casteljau subdivision, closed-only cyclic+reverse alignment, multi-subpath `move_mask`, SIMD128 `f64x2` morph eval, and C/WASM fixed-point ASCII `gsap_morph_to_svg`.
  - `src/gsap_scrolltrigger.c` — Generational handles, zone state machine, dual-event `event_mask` for `BEFORE<->AFTER` jumps, pin exclusivity, instant & smooth exponential scrub, snap in `ACTIVE`, idle early-out.
  - `src/gsap_extended.c` — `PhysicsProps` (30Hz geometric), `DrawSVG`, `VelocityTracker`, `Inertia`, `ExpoScaleEase`, `CustomBounce` (+ squash), `CustomWiggle`, `ScrollSmoother`, `ScrambleText`, `gsap.utils`.
  - `src/gsap_core.c` — SoA 16-channel engine, checked `size_t` arena math, O(1) intrusive track & physics freelists, auto-reclaimed completed root tweens, SIMD128 uniform & L1-tiled staggered bulk batches (no `bulk_changes`), O(1) swap-safe deferred overwrite in `gsap_tick`, GSAP time-anchored `reverse()`/`play()`/`timeScale()`/`seek()`, hierarchical timeline tree + `reparent`.
  - `src/gsap_wasm.c` — Hardened `wasm_alloc` (rejects `> 256 MiB`), `wasm_init`, pooled 64-slot `Inertia` handles, validated ScrollTrigger getters, and full WASM32 ABI exports.
- **Zero-Runtime WASM Binaries (`dist/`)**:
  - `dist/gsap.wasm` (Scalar, ~83.1 KB) & `dist/gsap-simd.wasm` (SIMD128, ~83.4 KB)
  - `dist/antt-polyglot.sarif` (SARIF 2.1.0 verification report)
- **JS/DOM Bridge & Full Plugin Suite (`js/`)**:
  - `js/gsap-verified.js` — 6 `@antt`-verified JS bounds/index guards.
  - `js/dom-batcher.js` — Cached `element.style`, cumulative transform mask, `color` vs `backgroundColor`, 4-decimal single-template 2D fast-paths, detached `ArrayBuffer` check.
  - `js/scroll-trigger.js` — Null-prototype `TOGGLE_MAP`, auto-pause attached animation, dual-event callbacks with public handle.
  - `js/gsap-wasm.js` — `GsapWasm`, composite `TweenHandle`, `TimelineHandle` (`add`/`call`/labels/positions/`defaults`), `TargetGroup`, cached 16 channel subarrays, bulk auto-routing, JS ease function LUT sampling, relative/function/arbitrary JS props, `ticker`, `registerPlugin`.
  - `js/plugins.js` & `js/all.js` — Complete plugin suite (`MorphSVGPlugin`, `DrawSVGPlugin`, `InertiaPlugin`, `VelocityTracker`, `Draggable`, `Flip`, `Observer`, `ScrollSmoother`, `ScrollToPlugin`, `ScrambleTextPlugin`, `TextPlugin`, `SplitText`, `PhysicsPropsPlugin`, `CustomBounce`, `CustomWiggle`, `ExpoScaleEase`, `PixiPlugin`, `EaselPlugin`, `CSSRulePlugin`, `MotionPathHelper`, `GSDevTools`, `utils`, `quickSetter`, `context`, `matchMedia`, `registerEffect`).
- **Formal Specs & Gate (`specs/`, `scripts/`)**:
  - `specs/tla/GsapEngine.tla` + `.cfg` (7 invariants; 4.9M states, 0 errors)
  - `specs/tla/ScrollTrigger.tla` + `.cfg` (6 invariants; 366 states, 0 errors)
  - `specs/antt/src/Lib.antt` + `antt-project.json` (51 declarations admitted, 0 holes)
  - `scripts/formal-gate.sh` — 6/6 end-to-end formal + ASan/UBSan + WASM parity/security gate.

## 2. Hard Engineering & Verification Invariants

1. **Compiler & Linker Flags (`Makefile`)**:
   - WASM32 builds MUST keep: `--target=wasm32 -std=c11 -O3 -flto -fno-math-errno -fno-trapping-math -mbulk-memory -mnontrapping-fptoint -nostdlib -Wall -Wextra -Werror -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,--stack-first`.
   - Never use `-ffast-math` (strips `NaN` guards).
   - Keep `chmod 0644 dist/gsap*.wasm`.
2. **AnTT Polyglot v1.5.0 Rules**:
   - All `src/*.c` files MUST use relative includes (`#include "../include/..."`) so standalone `gcc -fsyntax-only` passes.
   - Inside `src/gsap_verified.c`: use linear arithmetic over ℕ, plain integer literals (NO `u` suffix), no `#define` macros, no variable×variable products, and flatten nested `if` statements so AnTT Polyglot discharges 100% of obligations (`0 refused, 0 skipped, 0 errors`).
   - Keep `@antt`-verified JS functions isolated in `js/gsap-verified.js`, and sanitize caller inputs (finite, bounded integers) before invoking them.
3. **Security Invariants**:
   - Every C/WASM numeric entrypoint must validate `gsap_is_finite` / bounds before float-to-int casts or indexing.
   - Never silently clamp oversized `wasm_alloc` requests — return `NULL`.
   - All JS lookup maps must use `Object.assign(Object.create(null), {...})` and `Object.hasOwn(...)`.
   - Always call `_ensureViews()` at JS↔WASM boundaries to handle `WebAssembly.Memory.grow()` buffer detachment.
   - Never use `innerHTML` anywhere in `js/` or `bench/` (strictly `textContent` and DOM node creation).
   - Never commit `ref/` (Official GSAP reference checkout) or compiled native test binaries.

## 3. Standard Upgrade Workflow

Whenever upgrading `gsap-c` (new features, optimizations, plugin additions, bug fixes, or spec changes):

1. **Implement C11 / WASM / JS / Spec changes** following the invariants above.
2. **Run the Full 6/6 Formal, Sanitizer & Parity Gate**:
   ```bash
   ./scripts/formal-gate.sh
   ```
   Verify ALL 6 steps pass:
   - `[1/6]` TLC `GsapEngine.tla` (0 errors)
   - `[2/6]` TLC `ScrollTrigger.tla` (0 errors)
   - `[3/6]` AnTT `Lib.antt` (0 rejected, 0 holes)
   - `[4/6]` AnTT Polyglot v1.5.0 (`0 refused, 0 skipped, 0 toolchain failures, 0 errors`, regenerates `dist/antt-polyglot.sarif`)
   - `[5/6]` `make all && make asan` (Scalar + SIMD128 WASM builds, Native C11 `-O3`, and ASan + UBSan + `float-cast-overflow`)
   - `[6/6]` `node tests/test_wasm.mjs` (Scalar + SIMD128 WASM + Official GSAP parity + security suite)
3. **Run Fair Benchmarks** (when performance-relevant code changed):
   ```bash
   node bench/bench_all.mjs
   ```
   Confirm shared `WebAssembly.Module`, post-warmup timing, and full-array mid-frame + end-frame parity checksums (`relErr`). Update `README.md` if verified numbers or binary sizes changed.
4. **Adversarial Verification** (for major upgrades):
   Spawn zero-knowledge subagents (ASan/UBSan fuzzing, Security & Formal Spec, Performance fairness, GSAP differential parity) writing harnesses only in `/tmp/audit_*`, fix every finding, and re-run `./scripts/formal-gate.sh`.
5. **MANDATORY — Upgrade This Skill Every Time**:
   On **every upgrade** to `gsap-c`, update BOTH:
   - The workspace skill file `.agents/skills/gsap-c/SKILL.md` (and commit it to `olgunozoktas/gsap-c`), AND
   - The registered Antigravity skill via `update_skill` (name: `gsap-c`) or `save_skill` (`overwrite: true`),
   recording any new modules, ABI exports, formal obligations, binary sizes, security invariants, or benchmark baselines so future sessions always stay synchronized.

## 4. Current Verified Baseline (v1.0.0)

- **WASM Sizes**: `dist/gsap.wasm` 83.1 KB (Scalar) | `dist/gsap-simd.wasm` 83.4 KB (SIMD128, `-flto`)
- **Formal Gate**: TLC 4,926,153 + 366 states (0 errors) | AnTT 51 admitted (0 holes) | AnTT Polyglot 91 proved (34 contracts + 57 guards, 0 refused, 0 skipped)
- **Test Gate**: 198/198 Native C11 `-O3` | 198/198 ASan+UBSan | 684/684 Scalar+SIMD128 WASM Parity & Security
- **Benchmarks (Node v22.23.5 x64 vs Official GSAP 3.15.1)**:
  - Bulk SoA 10k × 120f (`power2.out`): **80.29× total / 89.30× tick** (`1.51 ms` vs `121.44 ms`)
  - Bulk SoA 50k × 120f (`power2.out`): **32.28× total** (`17.62 ms` vs `568.79 ms`; Native C11 `14.66 ms`)
  - 2D Grid Stagger 100×200 (20k × 120f, `elastic.out`): **73.95× total / 10.96× tick** (`53.44 ms` vs `3,951.57 ms`)
  - Drop-In `gsap.to(jsObjs)` 10k × 120f: **2.58× total / 2.97× tick** (`52.76 ms` vs `135.89 ms`)
  - Mock DOM Batcher 5k × 60f: **2.84× total / 2.91× flush** (`31.22 ms` vs `88.52 ms`)
  - MorphSVG 32-seg: **5.45×** eval (`8.55 ms`) & **7.12×** `toPathString()` (`27.03 ms` vs `192.38 ms`)
  - ScrollTrigger 250 × 1,000f: `8.65 ms` WASM core (`0.0087 ms/f`) / `19.60 ms` JS E2E
- **Showcase Video (`video/gsap_c_showcase.json`)**:
  - Bilingual (`tr` default / `en`) 1080p 30fps Framewright (`olgunozoktas/rust-video-engine`) showcase scene (`23.2 s`, 5 scenes: 3D `GSAP-C` hero, animated KPI counters, benchmark bar chart, 6/6 formal verification badges + live-typed JS code card, GitHub CTA + QR + audio spectrum).
  - Validate & render with: `framewright check video/gsap_c_showcase.json`, `framewright sheet video/gsap_c_showcase.json -o video/sheet.png`, and `framewright render video/gsap_c_showcase.json -o video/gsap_c_showcase.mp4 --locale tr` (or `--locale en`). Keep `video/*.mp4` and `video/*.png` git-ignored.
- **Runnable Examples (`examples/`)**:
  - 5 verified Node.js scripts (`01-basic-tweens-and-eases.mjs` .. `05-scrolltrigger-and-text.mjs`) + zero-dependency `examples/browser-demo.html` (real `dist/gsap-simd.wasm` + `js/all.js`, zero `innerHTML`). Verify all Node examples with `for f in examples/0*.mjs; do node "$f" || exit 1; done`.
- **Public Documentation Site (`docs/`, `scripts/build-docs.sh`, `gh-pages`)**:
  - Full Vanilla CSS + ES module documentation website at **`https://olgunozoktas.github.io/gsap-c/`** featuring **16 live interactive demos** powered by the real `dist/gsap-simd.wasm` binary (with Scalar fallback and zero `innerHTML`).
  - After upgrading `gsap-c` or `docs/`, rebuild and re-publish the orphan `gh-pages` branch via `./scripts/build-docs.sh /tmp/gsap-gh-pages` (keeps `main` free of duplicated binaries while keeping live GitHub Pages demos in sync with `dist/gsap-simd.wasm`).



