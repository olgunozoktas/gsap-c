---
name: gsap-c
description: Build, upgrade, verify, benchmark, and integrate GSAP-C (olgunozoktas/gsap-c) — the formally verified C11/C23 + zero-runtime WebAssembly (Scalar & SIMD128) animation engine (v3.7.0, 0.37% @ 240 Hz O(active) Native GPUI Host with zero-alloc Smooth Timeline Scrubbing & Label Enumeration gsap_host_tl_tween_to/to_label/from_to/from_to_label/cancel_scrub + is_scrubbing/get_scrub_progress/label_count/get_label_at + Native Host Keyframe Sequences gsap_host_animate_keyframes + Timelines & Labels gsap_host_tl_* + velocity-preserving gsap_host_spring_to/get_spring_velocity + ScrollTrigger.observe()/normalizeScroll() + Observer.isEnabled + ShadowRoot/multi-scope/null-ref safe utils.selector() + full-parity delayedCall() with restart/await/killTweensOf(fn) + EasePack SlowMo/SteppedEase/RoughEase/ExpoScaleEase + O(N) 2D/auto-grid distribute() & function staggers + CustomEase WASM LUT + selective killTweensOf(propsObj/arrays/springs/JS/CSS) + per-instance isolated registerEffect({ extendTimeline }) + gsap.registerEase(name, fn) + gsap.matchMediaRefresh() + lockstep globalTimeline + live mutators + 2-pass backward timeline scrub + zero-write repeating/yoyo 2-CL gsap_tick, 0.0013 ms @ 100 / 0.0148 ms P50 & 0.0156 ms P95 @ 1k / 0.320 ms @ 10k dense / 0.85 ms ASan 10k, 17/17 Complete/Beyond GSAP parity, 37 live WASM demos, 23/23 sweep vs GSAP) verified with TLA+/TLC (8 specs / 37.2M+ states incl. GsapHostScrub.tla & GsapHostKeyframes.tla), AnTT, AnTT Polyglot v2.0.0, ASan/UBSan, and 12 independent Zero-Knowledge audits. Activate whenever working on gsap-c features, C11/C23/WASM kernel changes, native GPUI host integration, JS/DOM plugins, formal specs, benchmarks, or upgrades.
---
# GSAP-C Engineering, Verification & Upgrade Skill (v3.7.0)

Use this skill whenever developing, upgrading, auditing, benchmarking, or integrating **`olgunozoktas/gsap-c`** (`/home/antigravity/gsap-c`).

## 1. Repository & Architecture Map

- **Headers (`include/`)**: `gsap_types.h`, `gsap_math.h`, `gsap_verified.h`, `gsap_ease.h`, `gsap_plugins.h`, `gsap_morphsvg.h`, `gsap_scrolltrigger.h`, `gsap_extended.h`, `gsap.h` (2-CL hot `gsap_tween_t` `bytes 0..119`), `gsap_host.h` (ABI v1 Native C11/C23 GPUI Host Adapter with zero-alloc Smooth Timeline Scrubbing & Label Enumeration `gsap_host_tl_tween_to/to_label/from_to/from_to_label/cancel_scrub`, `is_scrubbing`, `get_scrub_progress`, `label_count`, `get_label_at`, `GSAP_HOST_LABEL_NAME_MAX = 32u`, Native Host Keyframe Sequences `gsap_host_animate_keyframes`, Timelines & Labels `gsap_host_tl_*`, velocity-preserving `gsap_host_spring_to` + `gsap_host_get_spring_velocity`, `animate_batch`, per-anim transport).
- **C11/C23 + Zero-Runtime WASM32 Sources (`src/`)**:
  - `src/gsap_verified.c` — 26 `@antt`-verified linear-arithmetic kernel helpers (keep untouched: 91/91 AnTT Polyglot obligations).
  - `src/gsap_math.c`, `src/gsap_ease.c` (39 built-in eases incl. `GSAP_EASE_SPRING`, `SlowMo` `linearRatio >= 1` -> `power=0`, `STEPS` `immediateStart` at `0`, CustomEase SVG & 257-entry LUT), `src/gsap_plugins.c`, `src/gsap_morphsvg.c`, `src/gsap_scrolltrigger.c`, `src/gsap_extended.c`.
  - `src/gsap_core.c` — 16-byte aligned SoA 16-channel engine, `gsap_tween_strip_props`, `GSAP_TW_FLAG_HAS_JS_DRIVER`, `gsap_timeline_play` completed-end guard, 2-pass backward timeline child rendering, 100% read-only steady-state `gsap_tick` + fused ease cache + direct dirty store + 2-cache-line `inline_sc[4][2]`.
  - `src/gsap_host.c` — 0.37%-at-240Hz O(active) Native C11/C23 GPUI Host Adapter: zero-alloc Smooth Timeline Scrubbing & Label Enumeration (`complete_all_active_scrubs` on runtime `COMPLETE_IMMEDIATELY`, unified `GSAP_HOST_MAX_TIME_NS` + `host_sec_to_ns()`, explicit `GSAP_STATUS_CAPACITY_EXCEEDED` on `get_label_at` truncation, `time_scale`-aware instant check in `tween_from_to`), Native Host Keyframe Sequences (`gsap_host_animate_keyframes`), Timelines & Labels (`gsap_host_tl_*`), velocity-preserving springs, 16-byte `host_pending_slot_t`, fused dirty harvest/clear, branchless compositor triad fast path.
  - `src/gsap_wasm.c` — Hardened `wasm_alloc` (`<= 256 MiB`), full WASM32 ABI exports.
- **JS/DOM Bridge, Sync Bundle, Types & Formal Specs**:
  - `js/scroll-trigger.js` (incl. `ScrollTrigger.observe()` tracked in `gsap.context()` & `killAll()` & `gsap.reset()`, `ScrollTrigger.normalizeScroll()` with SSR guard, custom target stop, horizontal nested scroll, `deltaMode` + touch, normalized `controller.config`).
  - `js/plugins.js` (incl. `Observer` with `isEnabled`, clean listener detach/reattach on `disable()`/`enable()`, `pointercancel` + `window` `pointerup`; `gsap.utils.selector()` + `toArray()` with `safeQSA` try/catch, `window -> window.document` safety, ShadowRoot/DocumentFragment/multi-scope/null-ref `[]`, `Set` selector resolution, consistent deduplication; full `EasePack`; O(N) `distribute()`; `CustomEase`).
  - `js/gsap-wasm.js` (incl. full-parity `gsap.delayedCall()` preserving callbacks across `restart()`/`tl.restart()`, `eventCallback("onComplete", newFn)` sync without synchronous fire on killed tweens, ancestor-aware nested `TweenHandle.isActive()` unblocking `await dc`, `TimelineHandle.call()` fn tracking, `killTweensOf(fn)`/`getTweensOf(fn)`/`isTweening(fn)`, and liveness-preserving `_trackRootAnim()` compaction preventing eviction past 512 tweens).
  - `js/all.js`, `js/sync.js`, `dist/gsap-wasm-inline.js`, `types/*.d.ts` (`package.json` v3.7.0).
  - `specs/tla/{GsapEngine,ScrollTrigger,GsapHost,BulkCycle,GsapHostSpring,GsapHostTimeline,GsapHostKeyframes,GsapHostScrub}.tla`, `specs/antt/src/Lib.antt`, `scripts/formal-gate.sh`, `scripts/generate-readme-charts.py`.

## 2. Hard Engineering & Verification Invariants

1. **Compiler & Linker Flags (`Makefile`, `CMakeLists.txt`)**:
   - WASM32 flags: `--target=wasm32 -std=c11 -O3 -flto -fno-math-errno -fno-trapping-math -mbulk-memory -mnontrapping-fptoint -nostdlib -Wall -Wextra -Werror -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,--stack-first` (never `-ffast-math`, `chmod 0644 dist/gsap*.wasm`).
   - Native C11, Clang C23, and ASan/UBSan (`-fsanitize=address,undefined,float-cast-overflow`) must pass with 0 warnings / 0 UB / 0 steady allocs.
2. **Core & Polyglot Invariants**:
   - Keep `src/gsap_verified.c` untouched (91/91 AnTT Polyglot obligations); keep `gsap_tween_t` 2-CL layout (`bytes 0..119`); keep `CMakeLists.txt` at `VERSION 2.0.0`/`SOVERSION 2`.
3. **Security & Supply-Chain Invariants**:
   - Zero npm dependencies, zero external CDN URLs, zero `innerHTML`/`eval`/`new Function`, strict CSP, zero Node.js required for WASM/sync-bundle/charts/docs, exclude `js/inspector.js`/`compare-gsap.html`/`ref/` from `_site/` & npm, keep GitHub Actions disabled (`enabled: false`).

## 3. Standard Upgrade Workflow

1. Implement C11/C23 / WASM / JS / Spec changes following invariants above.
2. Run a fresh Zero-Knowledge Adversarial Audit via `research` subagent and fix 100% of verified findings.
3. Run `make all && ./scripts/formal-gate.sh` (8/8 gate: 8 TLA+ specs / 37.2M+ states, 51 AnTT, 91 Polyglot, 256 core + 918 host C11/C23/ASan, 698 WASM + 36 full parity + 19 types, 6/6 supply-chain).
4. Regenerate 8 SVG charts (`python3 scripts/generate-readme-charts.py`), update `README.md` + `docs/{index.html,COMPATIBILITY.md,GPUI_INTEGRATION.md,HANDOFF.md}`, verify Light/Dark docs + demos (incl. Demo 37) in Real Headless Chrome (0 console/page errors).
5. Update BOTH `.agents/skills/gsap-c/SKILL.md` AND the registered Antigravity `gsap-c` skill (`update_skill`), check GitHub issues/PRs/Actions, push `main` and deploy `./scripts/deploy-pages.sh` to `gh-pages`.

## 4. Current Verified Baseline (v3.7.0)

- **Compatibility**: 17/17 Complete/Beyond; **Demos**: 37 live WASM demos (Hero polished above the fold); **Benchmarks**: 23/23 sweep vs GSAP 3.15.1 (`0.0013 ms` @ 100, `0.0156 ms` P95 @ 1k = `0.37% @ 240 Hz`, `0.320 ms` @ 10k dense, `0.85 ms` ASan 10k, `93.9x` 50k SoA, `74.37x` 20k 2D stagger).
- **Verification**: 8 TLA+ specs (`37.2M+` states, 0 errors: incl. `GsapHostScrub.tla` 12,014,810 states / 264,626 distinct / depth 13 / 8 invariants), 51 AnTT, 91 Polyglot, 256 core + 918 host C11/C23/ASan, 36 full parity, 19 subpath types, 6/6 supply-chain, 12 independent Zero-Knowledge audits.
