---
name: gsap-c
description: Build, upgrade, verify, benchmark, and integrate GSAP-C (olgunozoktas/gsap-c) — the formally verified C11/C23 + zero-runtime WebAssembly (Scalar & SIMD128) animation engine (v3.3.0, 0.37% @ 240 Hz O(active) Native GPUI Host with zero-alloc Native Host Timelines gsap_host_tl_* + velocity-preserving gsap_host_spring_to + gsap_host_get_spring_velocity + animate_batch/seek_anim/reverse_anim/pause_anim/resume_anim/set_anim_timescale/get_anim_progress + lockstep globalTimeline timeScale/pause/resume/clear across root tweens/bulk/timelines/springs + live core duration/totalDuration/delay/repeat/repeatDelay/yoyo/startTime mutators + exact parent duration recomputation + 2-pass backward timeline scrub + zero-write repeating/yoyo 2-CL gsap_tick + fused ease cache + direct dirty store + 16B pending slots, 0.0013 ms @ 100 / 0.0148 ms P50 & 0.0156 ms P95 @ 1k / 0.320 ms @ 10k dense / 0.85 ms ASan 10k, 17/17 Complete/Beyond GSAP parity, tl.getLabelsArray(nested), tl.add([...]) with bulk auto-promotion, tw.revert()/tl.revert(), tl.getNestedLabelTime(), label-aware tl.seek/play/pause/reverse("label"), exact WASM tw.ratio & tw.vars/tl.vars, unit-aware quickSetter(el, prop, unit), Promise-awaitable .then() on tweens/timelines/springs, dynamic eventCallback(), tl.getTweensOf(), iteration(), recursive tl.getById(), analytical C/WASM spring physics & spring quickTo, ScrollTrigger.batch/getById/sort, Timeline currentLabel/nextLabel/previousLabel/addPause/remove/shiftChildren/invalidate/tweenTo, gsap.getById/defaults/parseEase, React-ref utils.selector, real ticker.lagSmoothing, gsap.getProperty/isTweening/getTweensOf, ScrollSmoother parallax, visual ScrollTrigger markers/velocity/rich snap, full Flip/Draggable/Observer, 23/23 sweep vs GSAP, sync imports, keyframes, complex CSS, MIT Bezier editor, inline plugins) verified with TLA+/TLC (5 specs incl. GsapHostSpring.tla), AnTT, AnTT Polyglot v2.0.0, ASan/UBSan, and 8 independent Zero-Knowledge audits. Activate whenever working on gsap-c features, C11/C23/WASM kernel changes, native GPUI host integration, JS/DOM plugins, formal specs, benchmarks, or upgrades.
---
# GSAP-C Engineering, Verification & Upgrade Skill (v3.3.0)

Use this skill whenever developing, upgrading, auditing, benchmarking, or integrating **`olgunozoktas/gsap-c`** (`/home/antigravity/gsap-c`).

## 1. Repository & Architecture Map

- **Headers (`include/`)**: `gsap_types.h` (`GSAP_ALIGN16`, `GSAP_EV_TL_BIT`, `GSAP_EV_REVERSE_COMPLETE`, `GSAP_EASE_SPRING = 39`), `gsap_math.h`, `gsap_verified.h`, `gsap_ease.h`, `gsap_plugins.h`, `gsap_morphsvg.h`, `gsap_scrolltrigger.h` (`custom_axis`, `last_custom_pos`), `gsap_extended.h` (`gsap_spring_eval`, `gsap_spring_settle_time`, `gsap_ease_spring`), `gsap.h` (2-cache-line read-only hot `gsap_tween_t` with interleaved `inline_sc[4][2]`, generational `gsap_bulk_batch_t` controls, live `set_duration/delay/repeat/repeat_delay/yoyo/start_time` mutators, `gsap_timeline_get_time`), `gsap_host.h` (ABI v1 Native C11/C23 GPUI Host Adapter with zero-alloc Native Host Timelines `gsap_host_tl_create/add/play/pause/resume/reverse/restart/seek/set_timescale/get_progress/get_time/destroy`, velocity-preserving `gsap_host_spring_to` + `gsap_host_get_spring_velocity`, `animate_batch`, `seek_anim`, `reverse_anim`, `pause_anim`, `resume_anim`, `set_anim_timescale`, `get_anim_progress`).
- **C11/C23 + Zero-Runtime WASM32 Sources (`src/`)**:
  - `src/gsap_verified.c` — 26 `@antt`-verified linear-arithmetic kernel helpers (keep untouched: 91/91 AnTT Polyglot obligations).
  - `src/gsap_math.c` — Hardened freestanding IEEE-754 double math for `wasm32`.
  - `src/gsap_ease.c` — 39 built-in eases (incl. analytical `GSAP_EASE_SPRING`) + `CustomEase` SVG & 257-entry LUT registration.
  - `src/gsap_plugins.c` — `Physics2D` (30Hz geometric damping), `MotionPath` (`u_lut`), 2D/3D matrices, `Snap`, RGB lerp, 1D/2D `Stagger`.
  - `src/gsap_morphsvg.c` — SVG parser (`M/L/H/V/C/S/Q/T/A/Z`, O(1) exponent DoS guard), de Casteljau subdivision, closed cyclic alignment, SIMD128 `f64x2` morph eval, and 2-digit-LUT zero-libc ASCII `gsap_morph_to_svg` (small-`cap` safe).
  - `src/gsap_scrolltrigger.c` — Generational handles, zone state machine, dual-event `event_mask`, pin exclusivity, instant & smooth exponential scrub, snap, plus `gsap_scrolltrigger_set_custom_axis` and `gsap_scrolltrigger_update_one`.
  - `src/gsap_extended.c` — Analytical damped harmonic spring physics (`gsap_spring_eval`, O(1) envelope `gsap_spring_settle_time`, `gsap_ease_spring`), `PhysicsProps`, `DrawSVG`, `VelocityTracker`, `Inertia`, `ExpoScaleEase`, `CustomBounce`, `CustomWiggle`, `ScrollSmoother`, `ScrambleText`, `gsap.utils`.
  - `src/gsap_core.c` — 16-byte aligned SoA 16-channel engine, immediate early-return `0u` when `root->state != GSAP_STATE_ACTIVE` (zero paused event/dirty spam), `step_user_timelines(e, root_dt)` root timeScale lockstep + unconditional first-tick delayed-start `post_delay` clipping, exact `recompute_timeline_duration_depth` across all tween & nested timeline mutators (with `/ ts`), **2-pass backward multi-segment timeline child rendering**, **100% read-only steady-state `gsap_tick`** + **fused `(raw, dur, ease_id, ep1, ep2)` cache** + **direct first-touch `dirty_mask[tid] = dmask` store** + **register-hoisted `ti`/`ac`/`dc` hot loop** + **2-cache-line interleaved `inline_sc[4][2]`** (`bytes 0..119`), `bb->prev_raw = -1.0` reset in bulk mutators, strict-aliasing-clean 4096-entry stagger ease cache (`BulkCycle.tla`), `GSAP_EV_TL_BIT`, `GSAP_EV_REVERSE_COMPLETE`.
  - `src/gsap_host.c` — 0.37%-at-240Hz O(active) Renderer-independent Native C11/C23 GPUI Host Adapter: **zero-alloc Native Host Timelines (`gsap_host_tl_*`)** in the single 16B-aligned arena (`live_tls[]`, `tl_meta[]`, `m->live == 2u` timeline-owned children guarded against anim-level controls & cleaned up by `clear_target_anim_meta`/`tl_destroy`, `AT_DEADLINE`/`IDLE`/`IMMEDIATE` wake integration, immediate `harvest_engine_dirty` on `seek`/`restart`, `GSAP_EV_TL_BIT` event forwarding), **zero-alloc velocity-preserving `gsap_host_spring_to`** + **`gsap_host_get_spring_velocity`**, **`gsap_host_animate_batch`**, per-anim transport, **16-byte `host_pending_slot_t`**, fused dirty harvest/clear, branchless compositor `(x, y, opacity)` fast path, `<= 1e15 ns` tick clamp locking `engine_time_ns` to `root->local_time`, selective `acknowledge`, reentrant-safe `drain_events`, damage classification (`COMPOSITE`/`PAINT`/`LAYOUT`).
  - `src/gsap_wasm.c` — Hardened `wasm_alloc` (rejects `> 256 MiB`), full WASM32 ABI exports incl. `wasm_tween_set_start_time`, `wasm_timeline_set_start_time`, `wasm_timeline_get_time`.
- **Native Packaging**:
  - `dist/libgsap.a`, `dist/libgsap.so` (SONAME `libgsap.so.2`), `CMakeLists.txt` (`VERSION 2.0.0`, `GSAP_C_ENABLE_C23`, `EXPORT_NAME gsap`, `gsap_cConfig.cmake`), `cmake/gsap_cConfig.cmake.in`, `gsap-c.pc.in`.
- **JS/DOM Bridge, Synchronous Bundle, Types, Replay & DevTools (`js/`, `dist/`, `types/`)**:
  - `js/gsap-verified.js`, `js/css-complex.js`, `js/dom-batcher.js`, `js/scroll-trigger.js`, `js/gsap-wasm.js` (incl. `_promoteFromBulk()` preserving live mutations/callbacks/timeScale when `delay`/`repeatDelay`/`startTime`/`tl.add` touch bulk tweens, `TweenHandle.kill()` bulk-target isolation, lockstep `gsap.globalTimeline` with `time()`/`timeScale()`/`pause()`/`play()`/`resume()`/`getChildren()`/`getTweensOf(targets, nested)`/`clear()` clearing active springs too, dual getter/setter `duration`/`totalDuration`/`delay`/`repeat`/`repeatDelay`/`yoyo`/`startTime`, `tl.getLabelsArray(nested)`, `tw.revert()`/`tl.revert()`, `tl.getNestedLabelTime()`, label transport, Promise `.then()`, dynamic `eventCallback()`, fixed `quickTo` spring preset keys `stiffness`/`damping`/`mass`), `js/plugins.js`, `js/all.js`, `js/sync.js`, `dist/gsap-wasm-inline.js`, `js/replay.js`, `js/inspector.js` (excluded from `_site/` & npm), `types/*.d.ts` (`package.json` v3.3.0).
- **Formal Specs, Charts, Handoff & Gate (`specs/`, `scripts/`, `docs/`, `assets/charts/`)**:
  - `specs/tla/{GsapEngine,ScrollTrigger,GsapHost,BulkCycle,GsapHostSpring}.tla`, `specs/antt/src/Lib.antt`, `AGENTS.md`, `docs/HANDOFF.md`, `scripts/formal-gate.sh`, `scripts/generate-readme-charts.py`.

## 2. Hard Engineering & Verification Invariants

1. **Compiler & Linker Flags (`Makefile`, `CMakeLists.txt`)**:
   - WASM32 builds MUST keep: `--target=wasm32 -std=c11 -O3 -flto -fno-math-errno -fno-trapping-math -mbulk-memory -mnontrapping-fptoint -nostdlib -Wall -Wextra -Werror -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,--stack-first`.
   - Never use `-ffast-math`. Keep `chmod 0644 dist/gsap*.wasm`.
   - Native C11 (`gcc -std=c11 -O3 -Wall -Wextra -Werror`), Clang C23 (`clang -std=c23 -O3 -Wall -Wextra -Werror`), and ASan/UBSan (`-fsanitize=address,undefined,float-cast-overflow`) must all pass with 0 warnings.
2. **V8 Hot-Path & Core Invariants (`src/gsap_core.c`, `js/gsap-wasm.js`)**:
   - Keep `gsap_tween_t` hot 2-cache-line layout (`bytes 0..119`) intact.
   - Keep `_syncDirty` split into small TurboFan-inlineable helpers (`_syncMask002B`, `_syncMaskFast`, `_syncGeneral`).
   - In `_resolvePromise()`, keep `this.then = null` shadowed until `play()`/`reverse()`/`restart()` so JS Promise `[[Resolve]]` never loops.
   - In `gsap_tick()`, always return `0u` immediately when `root->state != GSAP_STATE_ACTIVE`.
   - In `render_timeline_children()`, always rewind future children (`tl_time < start_time`) BEFORE rendering active/past children (`tl_time >= start_time`).
3. **AnTT Polyglot v2.0.0 Rules**:
   - All `src/*.c` files MUST use relative includes (`#include "../include/..."`).
   - Keep `src/gsap_verified.c` untouched -> 91 proved, 0 refused, 0 skipped.
4. **Security & Supply-Chain Invariants**:
   - Zero npm dependencies, zero external CDN URLs (`docs/` & `examples/`), zero `innerHTML`/`eval`/`new Function`, strict CSP in `docs/index.html` and `examples/browser-demo.html`.
   - Zero Node.js required for building WASM, `dist/gsap-wasm-inline.js`, SVG charts, or `_site/` docs.
   - Never ship `js/inspector.js`, `examples/compare-gsap.html`, or `ref/` in `_site/` or npm `package.json` `files`.
   - Keep GitHub Actions disabled (`enabled: false`) unless user explicitly re-enables them.

## 3. Standard Upgrade Workflow

1. **Implement C11/C23 / WASM / JS / Spec changes** following the invariants above.
2. **Run a Fresh Zero-Knowledge Adversarial Audit** via `research` subagent and fix 100% of verified findings.
3. **Run the Full 8/8 Formal, Sanitizer, Parity & Supply-Chain Gate**:
   ```bash
   make all && ./scripts/formal-gate.sh
   ```
   Verifies TLC (5/5 specs incl. `GsapHostSpring.tla`), AnTT Kernel (51 admitted), AnTT Polyglot (91 proved + SARIF), WASM Scalar+SIMD128 + `sync-bundle` + C11 + C23 + ASan/UBSan (`256 core + 680 host`), Oracle (`4/4`) + WASM (`698/698`) + Capabilities (`17/17`) + Audit Regressions (`15/15`) + Full Parity (`28/28`) + Types (`19/19`), and Zero-Node Supply-Chain (`6/6`) + `_site/` staging.
4. **Update `docs/HANDOFF.md`, `docs/COMPATIBILITY.md`, `docs/GPUI_INTEGRATION.md`, `README.md` & 8 SVG Charts** (`python3 scripts/generate-readme-charts.py`).
5. **Visually Verify Docs & Demos in Real Headless Chrome**:
   Serve `_site/`, verify 0 console errors & 0 page errors across Light/Dark docs (incl. Demo 33), Showcase Studio, and Migration Dashboard, and inspect rendered screenshots.
6. **MANDATORY — Upgrade Both Skills Every Time**:
   Update BOTH `.agents/skills/gsap-c/SKILL.md` AND the registered Antigravity `gsap-c` skill via `update_skill`.

## 4. Current Verified Baseline (v3.3.0 — Native Host Timelines `gsap_host_tl_*` + Lockstep `globalTimeline` + `totalDuration(val)`/`startTime(val)` + 14-Finding Zero-Knowledge Audit Hardening + 8/8 Gate PASS)

- **Compatibility Matrix (`docs/COMPATIBILITY.md`)**: **17 / 17 Complete or Complete + Beyond** (zero Partial or Missing rows).
- **WASM & Sync Sizes**: `dist/gsap.wasm` 103 KB | `dist/gsap-simd.wasm` 104 KB (`35 KB` gzipped) | `dist/gsap-wasm-inline.js` 283 KB (sync compile `~2.1 ms` in Chrome).
- **Formal Gate (8/8 PASS)**:
  - TLC (5 specs, `10.4M+` states): `GsapEngine.tla` 4,926,153 states | `ScrollTrigger.tla` 366 states | `GsapHost.tla` 5,180,945 states | `BulkCycle.tla` 1,152 states | `GsapHostSpring.tla` 290,515 states (8 invariants) — 0 errors.
  - AnTT Kernel: 51 admitted, 0 holes | AnTT Polyglot v2.0.0: 91 proved (34 contracts, 57 guards), `gcc` 10/10 + `node --check` 10/10 PASS.
  - Tests: `256` C11 core + `680` C11/C23/ASan GPUI host + `698` WASM + `17` capabilities/10k stress + `15` audit regressions + `28` full parity + `19` subpath types + `4` oracle + `6/6` supply-chain PASS.
- **Verified Native C11/C23 O(active) GPUI Host (`make test-host && make test-c23 && make asan`, 0 layout, 0 steady allocs)**:
  - `100 (100%)`: P50 **`0.0013 ms`**, P95 **`0.0013 ms`** (`−69%` vs v2.2!)
  - `1,000 (10%)`: P50 **`0.0013 ms`**, P95 **`0.0013 ms`** (**3.8× faster** vs v2.2)
  - `1,000 (100%)`: P50 **`0.0148 ms`**, P95 **`0.0156 ms`** (**`0.37%` of a 240 Hz frame — 4.0× faster P95 vs v2.2!**)
  - `10,000 (10%)`: P50 **`0.0142 ms`**, P95 **`0.0218 ms`** (**3.46× faster** P95 vs v2.2)
  - `10,000 (100%)`: P50 **`0.320 ms`**, ASan+UBSan **`0.845 ms`** (sub-1 ms even under ASan+UBSan!)
- **Verified Web Benchmarks (23/23 Clean Sweep vs Official GSAP 3.15.1)**:
  - Node E2E (`N=1` `1.04×`, `N=10` `1.91×`, `N=10k` unif `5.74×` / hetero `1.67×`, Mock DOM 5k `7.57×` / `2.16×`), Real Headless Chrome 1,000 DOM (16/16 wins: compositor `2.13×`, staggered `3.71×`, layout `1.76×`, complex CSS `1.63×`), Bulk 50k SoA (`93.9×` uniform / `54.0×` hetero), 2D Stagger 20k (`74.37×`).
- **Live Sites (`_site/` -> `gh-pages`, Zero Node.js)**: `https://olgunozoktas.github.io/gsap-c/` (**33 interactive WASM demos**), `/examples/browser-demo.html` (6-stage Showcase Studio), `/examples/migration-dashboard.html`.
