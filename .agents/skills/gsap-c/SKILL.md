---
name: gsap-c
description: Build, upgrade, verify, benchmark, and integrate GSAP-C (olgunozoktas/gsap-c) — the formally verified C11/C23 + zero-runtime WebAssembly (Scalar & SIMD128) animation engine (v3.2.0, 0.37% @ 240 Hz O(active) Native GPUI Host with velocity-preserving gsap_host_spring_to + gsap_host_get_spring_velocity + animate_batch/seek_anim/reverse_anim/pause_anim/resume_anim/set_anim_timescale/get_anim_progress + live core duration/delay/repeat/repeatDelay/yoyo mutators + 2-pass backward timeline scrub + zero-write repeating/yoyo 2-CL gsap_tick + fused ease cache + direct dirty store + 16B pending slots, 0.0013 ms @ 100 / 0.0148 ms P50 & 0.0156 ms P95 @ 1k / 0.320 ms @ 10k dense / 0.85 ms ASan 10k, 17/17 Complete/Beyond GSAP parity, dual getter/setter duration/delay/repeat/repeatDelay/yoyo, tl.getLabelsArray(nested), tl.add([...]), tw.revert()/tl.revert(), tl.getNestedLabelTime(), label-aware tl.seek/play/pause/reverse("label"), exact WASM tw.ratio & tw.vars/tl.vars, unit-aware quickSetter(el, prop, unit), Promise-awaitable .then() on tweens/timelines/springs, dynamic eventCallback(), tl.getTweensOf(), iteration(), recursive tl.getById(), analytical C/WASM spring physics & spring quickTo, ScrollTrigger.batch/getById/sort, Timeline currentLabel/nextLabel/previousLabel/addPause/remove/shiftChildren/invalidate/tweenTo, gsap.getById/defaults/parseEase, React-ref utils.selector, real ticker.lagSmoothing & globalTimeline, gsap.getProperty/isTweening/getTweensOf, ScrollSmoother parallax, visual ScrollTrigger markers/velocity/rich snap, full Flip/Draggable/Observer, 23/23 sweep vs GSAP, sync imports, keyframes, complex CSS, MIT Bezier editor, inline plugins) verified with TLA+/TLC (5 specs incl. GsapHostSpring.tla), AnTT, AnTT Polyglot v2.0.0, and ASan/UBSan. Activate whenever working on gsap-c features, C11/C23/WASM kernel changes, native GPUI host integration, JS/DOM plugins, formal specs, benchmarks, or upgrades.
---
# GSAP-C Engineering, Verification & Upgrade Skill (v3.2.0)

Use this skill whenever developing, upgrading, auditing, benchmarking, or integrating **`olgunozoktas/gsap-c`** (`/home/antigravity/gsap-c`).

## 1. Repository & Architecture Map

- **Headers (`include/`)**: `gsap_types.h` (`GSAP_ALIGN16`, `GSAP_EV_TL_BIT`, `GSAP_EV_REVERSE_COMPLETE`, `GSAP_EASE_SPRING = 39`), `gsap_math.h`, `gsap_verified.h`, `gsap_ease.h`, `gsap_plugins.h`, `gsap_morphsvg.h`, `gsap_scrolltrigger.h` (`custom_axis`, `last_custom_pos`), `gsap_extended.h` (`gsap_spring_eval`, `gsap_spring_settle_time`, `gsap_ease_spring`), `gsap.h` (2-cache-line read-only hot `gsap_tween_t` with interleaved `inline_sc[4][2]`, generational `gsap_bulk_batch_t` controls & live `set_duration/delay/repeat/repeat_delay/yoyo` mutators), `gsap_host.h` (ABI v1 Native C11/C23 GPUI Host Adapter with velocity-preserving `gsap_host_spring_to` + `gsap_host_get_spring_velocity`, `animate_batch`, `seek_anim`, `reverse_anim`, `pause_anim`, `resume_anim`, `set_anim_timescale`, `get_anim_progress`).
- **C11/C23 + Zero-Runtime WASM32 Sources (`src/`)**:
  - `src/gsap_verified.c` — 26 `@antt`-verified linear-arithmetic kernel helpers.
  - `src/gsap_math.c` — Hardened freestanding IEEE-754 double math for `wasm32`.
  - `src/gsap_ease.c` — 39 built-in eases (incl. analytical `GSAP_EASE_SPRING`) + `CustomEase` SVG & 257-entry LUT registration.
  - `src/gsap_plugins.c` — `Physics2D` (30Hz geometric damping), `MotionPath` (`u_lut`), 2D/3D matrices, `Snap`, RGB lerp, 1D/2D `Stagger`.
  - `src/gsap_morphsvg.c` — SVG parser (`M/L/H/V/C/S/Q/T/A/Z`, O(1) exponent DoS guard), de Casteljau subdivision, closed cyclic alignment, SIMD128 `f64x2` morph eval, and 2-digit-LUT zero-libc ASCII `gsap_morph_to_svg` (small-`cap` safe).
  - `src/gsap_scrolltrigger.c` — Generational handles, zone state machine, dual-event `event_mask`, pin exclusivity, instant & smooth exponential scrub, snap, plus `gsap_scrolltrigger_set_custom_axis` and `gsap_scrolltrigger_update_one`.
  - `src/gsap_extended.c` — Analytical damped harmonic spring physics (`gsap_spring_eval`, O(1) envelope `gsap_spring_settle_time`, `gsap_ease_spring`), `PhysicsProps`, `DrawSVG`, `VelocityTracker`, `Inertia`, `ExpoScaleEase`, `CustomBounce`, `CustomWiggle`, `ScrollSmoother`, `ScrambleText`, `gsap.utils`.
  - `src/gsap_core.c` — 16-byte aligned SoA 16-channel engine, **2-pass backward multi-segment timeline child rendering** (Pass 1 rewinds future children `tl_time < start_time`, Pass 2 renders active/past children `tl_time >= start_time`), **100% read-only steady-state `gsap_tick` for both non-repeating AND first-cycle repeating/yoyo tweens** + **fused `(raw, dur, ease_id, ep1, ep2)` cache branch** + **direct first-touch `dirty_mask[tid] = dmask` store** + **register-hoisted `ti`/`ac`/`dc` hot loop** + **2-cache-line interleaved `inline_sc[4][2]`** (`bytes 0..119`, unrolled 1–4 switch), analytical active progress in `gsap_tween_get_progress` & `local_time` sync in `gsap_tween_pause`/`play`/`reverse`, pointer-hoisted deduplicated `gsap_clear_frame_buffers`, generational bulk batch handles, strict-aliasing-clean 4096-entry stagger ease cache (`BulkCycle.tla`), `GSAP_EV_TL_BIT`, `GSAP_EV_REVERSE_COMPLETE`, `GSAP_TW_FLAG_NO_IMMEDIATE_RENDER`, `repeatDelay` hold, nested timeline pre-start skip & `tl.call` rewind reset.
  - `src/gsap_host.c` — 0.39%-at-240Hz O(active) Renderer-independent Native C11/C23 GPUI Host Adapter: **zero-alloc velocity-preserving `gsap_host_spring_to`** (pre-allocated single-arena dense spring pool; auto-inherits analytical instantaneous velocity on mid-flight retarget; 0 ns overhead when `live_spring_count == 0u`), **`gsap_host_animate_batch`** (single-call staggered batch with overflow-safe saturating `stagger_ns` & stale-binding resilience), **`gsap_host_seek_anim`** (clamped `[0..1]` with immediate pending dirty span without waiting for a tick), **`gsap_host_reverse_anim`**, per-animation **`gsap_host_pause_anim` / `resume_anim` / `set_anim_timescale` / `get_anim_progress`** (with `gsap_host_next_wake` skipping paused tweens to sleep `IDLE`), **16-byte `host_pending_slot_t`** (4 slots/cache line; zero `bindings[]` reads in `advance`/`acknowledge`), **fused engine dirty harvest & clear**, **branchless compositor `(x, y, opacity)` fast path** + bit-exact incremental `prev_mask` stale-channel zeroing, single-arena O(1) swap-remove `live_anims[]` + `live_anim_pos[]` + `delayed_anim_count` (0 steady-state allocs), native `GSAP_EASE_SPRING` auto-settle duration, selective `acknowledge`, reentrant-safe `drain_events`, damage classification (`COMPOSITE`/`PAINT`/`LAYOUT`).
  - `src/gsap_wasm.c` — Hardened `wasm_alloc` (rejects `> 256 MiB`), full WASM32 ABI exports.
- **Native Packaging**:
  - `dist/libgsap.a`, `dist/libgsap.so` (SONAME `libgsap.so.2`), `CMakeLists.txt` (`GSAP_C_ENABLE_C23`, `EXPORT_NAME gsap`, `gsap_cConfig.cmake`), `cmake/gsap_cConfig.cmake.in`, `gsap-c.pc.in`.
- **JS/DOM Bridge, Synchronous Bundle, Types, Replay & DevTools (`js/`, `dist/`, `types/`)**:
  - `js/gsap-verified.js` — 6 `@antt`-verified JS bounds/index guards.
  - `js/css-complex.js` — Pre-compiled flat `Float64Array` complex CSS engine (`calc`, `vw/vh/%/em/rem`, `--*`, `clipPath`, `filter`, `boxShadow`, gradients, CSS injection rejection).
  - `js/dom-batcher.js` — Cached `element.style`, finite-safe `r4`, single-entry format cache, `xPercent`/`yPercent`.
  - `js/scroll-trigger.js` — Full `ScrollTrigger` (`endTrigger`, `pinSpacer` + `ResizeObserver`, `containerAnimation`, custom `scroller`, `horizontal`, zero-`innerHTML` visual `markers`, `getVelocity()`, rich `snap`, `ScrollTrigger.batch()` + `.flush()`, `getById()`, `sort()`, `clearScrollMemory()`, `invalidateOnRefresh` calling `animation.invalidate()`).
  - `js/gsap-wasm.js` — `canBulkRoute` (`list.length >= 1`), V8 TurboFan-inlineable `_syncDirty` split, **`TweenHandle.revert()` & `TimelineHandle.revert()`** (snapshot capture for `<= 64` targets keeping bulk benchmarks zero-alloc; restores exact pre-animation JS/WASM/DOM/`--var` state; reverse child unwind on timelines), **`TimelineHandle.getNestedLabelTime(label)`** (timeScale-aware recursive nested label lookup wired into label transport!), **`TweenHandle.vars` & `TimelineHandle.vars`**, exact WASM-evaluated **`TweenHandle.ratio`** getter, sorted **`TimelineHandle.getLabelsArray()`**, label-aware **`tl.seek("label")` / `play("label")` / `pause("label")` / `reverse("label")`**, **Promise-awaitable `.then()`** on `TweenHandle`/`TimelineHandle`/`SpringHandle`, dynamic **`eventCallback(type, fn, params)`** (incl. bulk tweens), **`TimelineHandle.getTweensOf(target, nested)`**, **`iteration(val)`**, `vars.id` + `gsap.getById()`, complete `TweenHandle` & `TimelineHandle` state getters/setters, recursive `TimelineHandle.getById(id)`, `invalidate()`, `TimelineHandle.labels`/`currentLabel`/`nextLabel`/`previousLabel`/`addPause`/`remove`/`removeLabel`/`recent`/`getChildren`/`shiftChildren`/`clear`/`tweenTo`/`tweenFromTo`, `gsap.defaults()`, `gsap.parseEase()`, `gsap.registerPlugin()`, `gsap.getProperty()`, `gsap.isTweening()`, `gsap.getTweensOf()`, CSS-selector `killTweensOf()`, awaitable `gsap.springTo()`, velocity-preserving spring `gsap.quickTo()`, GSAP 3.9+ `keyframes`, `gsap.exportRoot()`, `gsap.globalTimeline`, `gsap.prefersReducedMotion()` / `gsap.config()`, `ticker.deltaRatio()`, real `ticker.lagSmoothing()` + `applyLagSmoothing()`.
  - `js/plugins.js` — Full parity for `Flip`, `Draggable`, `Observer`, `ScrollSmoother` (`effects: true`, `[data-speed]`/`[data-lag]`, `scrollTo()`, `getVelocity()`, `kill()`), `gsap.utils` (incl. explicit-scope `toArray()`, React/Vue ref-aware `selector({ current })`, `splitColor()`, `unitize()`, `getUnit()`, `checkPrefix()`, `shuffle()`), MIT zero-`innerHTML` **`MotionPathHelper.editPath()`**, and zero-`innerHTML` `CodePlugin`.
  - `js/all.js` (incl. unit-aware `gsap.quickSetter(target, prop, unit)` supporting DOM CSS props & `--vars`), `js/sync.js`, `dist/gsap-wasm-inline.js`, `js/replay.js`, `js/inspector.js` (excluded from `_site/` & npm), `types/*.d.ts` (`package.json` v3.1.0).
- **Formal Specs, Charts, Handoff & Gate (`specs/`, `scripts/`, `docs/`, `assets/charts/`)**:
  - `specs/tla/{GsapEngine,ScrollTrigger,GsapHost,BulkCycle}.tla`, `specs/antt/src/Lib.antt`, `AGENTS.md`, `docs/HANDOFF.md`, `scripts/formal-gate.sh`, `scripts/generate-readme-charts.py`.

## 2. Hard Engineering & Verification Invariants

1. **Compiler & Linker Flags (`Makefile`, `CMakeLists.txt`)**:
   - WASM32 builds MUST keep: `--target=wasm32 -std=c11 -O3 -flto -fno-math-errno -fno-trapping-math -mbulk-memory -mnontrapping-fptoint -nostdlib -Wall -Wextra -Werror -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,--stack-first`.
   - Never use `-ffast-math`. Keep `chmod 0644 dist/gsap*.wasm`.
   - Native C11 (`gcc -std=c11 -O3 -Wall -Wextra -Werror`), Clang C23 (`clang -std=c23 -O3 -Wall -Wextra -Werror`), and ASan/UBSan (`-fsanitize=address,undefined,float-cast-overflow`) must all pass with 0 warnings.
2. **V8 Hot-Path & Core Invariants (`src/gsap_core.c`, `js/gsap-wasm.js`)**:
   - Keep `_syncDirty` split into small TurboFan-inlineable helpers (`_syncMask002B`, `_syncMaskFast`, `_syncGeneral`).
   - Keep `GsapWasm` constructor hidden class stable; never check `this._memory.buffer` inside hot loops (use `_viewGen`).
   - In `_resolvePromise()`, keep `this.then = null` shadowed until `play()`/`reverse()`/`restart()` so JS Promise `[[Resolve]]` never enters an infinite microtask loop when `.then(r => r)` returns the handle itself.
   - In `render_timeline_children()`, always rewind future children (`tl_time < start_time`) BEFORE rendering active/past children (`tl_time >= start_time`) so backward seeks and label jumps never overwrite earlier segments.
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
   Verifies TLC (5/5 specs incl. `GsapHostSpring.tla`), AnTT Kernel (51 admitted), AnTT Polyglot (91 proved + SARIF), WASM Scalar+SIMD128 + `sync-bundle` + C11 + C23 + ASan/UBSan (`241 core + 627 host`), Oracle (`4/4`) + WASM (`698/698`) + Capabilities (`17/17`) + Audit Regressions (`15/15`) + Full Parity (`26/26`) + Types (`19/19`), and Zero-Node Supply-Chain (`6/6`) + `_site/` staging.
3. **Update `docs/HANDOFF.md` & `docs/COMPATIBILITY.md`** with before/after benchmarks, active fractions, allocations, and reproduction commands.
4. **Visually Verify Docs & Demos in Real Headless Chrome**:
   Serve `_site/`, verify 0 console errors & 0 page errors across Light/Dark docs, Showcase Studio, and Migration Dashboard, and inspect rendered screenshots.
5. **MANDATORY — Upgrade This Skill Every Time**:
   Update BOTH `.agents/skills/gsap-c/SKILL.md` AND the registered Antigravity `gsap-c` skill via `update_skill`.

## 4. Current Verified Baseline (v3.2.0 — 5th TLA+ Spec `GsapHostSpring.tla` + Live Mutators + `gsap_host_get_spring_velocity` + `tl.add([...])` + `tl.getLabelsArray(true)` + 8/8 Gate PASS)

- **Compatibility Matrix (`docs/COMPATIBILITY.md`)**: **17 / 17 Complete or Complete + Beyond** (zero Partial or Missing rows).
- **WASM & Sync Sizes**: `dist/gsap.wasm` 102 KB | `dist/gsap-simd.wasm` 103 KB (`35 KB` gzipped) | `dist/gsap-wasm-inline.js` 279 KB (sync compile `~2.1 ms` in Chrome).
- **Formal Gate (8/8 PASS)**:
  - TLC (5 specs, `10.4M+` states): `GsapEngine.tla` 4,926,153 states | `ScrollTrigger.tla` 366 states | `GsapHost.tla` 5,180,945 states | `BulkCycle.tla` 1,152 states | `GsapHostSpring.tla` 290,515 states (8 invariants) — 0 errors.
  - AnTT Kernel: 51 admitted, 0 holes | AnTT Polyglot v2.0.0: 91 proved (34 contracts, 57 guards), `gcc` 10/10 + `node --check` 10/10 PASS.
  - Tests: `241` C11 core + `627` C11/C23/ASan GPUI host + `698` WASM + `17` capabilities/10k stress + `15` audit regressions + `26` full parity + `19` subpath types + `4` oracle + `6/6` supply-chain PASS.
- **Verified Native C11/C23 O(active) GPUI Host (`make test-host && make test-c23 && make asan`, 0 layout, 0 steady allocs)**:
  - `100 (100%)`: P50 **`0.0013 ms`**, P95 **`0.0013 ms`** (`−69%` vs v2.2!)
  - `1,000 (10%)`: P50 **`0.0013 ms`**, P95 **`0.0013 ms`** (**3.8× faster** vs v2.2)
  - `1,000 (100%)`: P50 **`0.0148 ms`**, P95 **`0.0156 ms`** (**`0.37%` of a 240 Hz frame — 4.0× faster P95 vs v2.2!**)
  - `10,000 (10%)`: P50 **`0.0142 ms`**, P95 **`0.0218 ms`** (**3.46× faster** P95 vs v2.2)
  - `10,000 (100%)`: P50 **`0.320 ms`**, ASan+UBSan **`0.845 ms`** (sub-1 ms even under ASan+UBSan!)
- **Verified Web Benchmarks (23/23 Clean Sweep vs Official GSAP 3.15.1)**:
  - Node E2E (`N=1` `1.04×`, `N=10` `1.91×`, `N=10k` unif `5.74×` / hetero `1.67×`, Mock DOM 5k `7.57×` / `2.16×`), Real Headless Chrome 1,000 DOM (16/16 wins: compositor `2.13×`, staggered `3.71×`, layout `1.76×`, complex CSS `1.63×`), Bulk 50k SoA (`93.9×` uniform / `54.0×` hetero), 2D Stagger 20k (`74.37×`).
- **Docs, Charts & Examples**: 32 live demos in `docs/index.html` (incl. Demo 32 live mutators + `tl.add([...])` + `tl.getLabelsArray(true)`) + theme-aware `assets/charts/bench_{e2e,chrome,bulk,gpui_formal}_{dark,light}.svg`, 6-stage Showcase Studio `examples/browser-demo.html`, `examples/migration-dashboard.html`, `examples/07-springs-keyframes-sync.mjs`, `examples/native_gpui_harness.c`.
