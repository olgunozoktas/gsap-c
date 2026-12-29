# GSAP-C Formal Verification & Traceability Report (Section 8)

Run log archived at [`reports/formal_gate.log`](formal_gate.log).

## Tool Versions & Scope Boundaries

| Tool | Version / Build | Result | Scope Boundary (Honest Distinction) |
|---|---|---|---|
| **TLC2 (TLA+)** | `TLC2 Version 2026.12.27.014309` | **3/3 specs PASS, 0 errors** | Bounded exhaustive model checking over finite slot/gen/clock constants (not unbounded whole-program proof of C binaries) |
| **AnTT Kernel** | `antt` (`specs/antt/src/Lib.antt`) | **51 admitted, 0 rejected, 0 holes** | Machine-checked dependent-type kernel proofs for arithmetic/handle/mask lemmas |
| **AnTT Polyglot** | `antt verify --min-obligations 34 src js` | **91 proved (34 contracts, 57 guards), 0 refused, 0 skipped, 32 preconditions assumed; gcc 10/10 + node --check 8/8 PASS** | Proves annotated `@antt` contract functions in `src/gsap_verified.c` and `js/gsap-verified.js`; SARIF 2.1.0 written to `dist/antt-polyglot.sarif` |
| **GCC 13.3 + Clang 18.1** | C11 (`-std=c11`), C23 (`-std=c23`), ASan + UBSan + `float-cast-overflow` | **198/198 core + 484/484 host PASS** | Runtime sanitizer verification across all core, host, adversarial lifecycle, and 10,000-cycle stress tests |
| **JS/WASM/Types/Oracle** | Node.js `v22.23.5` | **698 WASM + 17 capabilities + 15 audit regressions + 13 types + 4 oracle PASS** | Differential parity vs Official GSAP 3.15.1, reentrancy, security, subpath `.d.ts`, and 10k revert stress |
| **Supply-Chain Gate** | `scripts/check-supply-chain.sh` (zero Node.js) | **6/6 PASS** | Static audit verifying 0 npm deps, 0 external CDNs (in `docs/` & `examples/`), 0 `innerHTML`/`eval`/`new Function`, strict CSP, `_site` & npm exclude `js/inspector.js`, `compare-gsap.html`, and `ref/` |

## Contract-to-Verification Traceability Table

| Contract / Invariant | Formal Model / Spec | Implementation Path | Regression Test | Latest Run Result |
|---|---|---|---|---|
| Generational handle integrity, pool consistency & completion state | `specs/tla/GsapEngine.tla` (`TypeOK`, `PoolStateConsistency`, `CompletionConsistency`, `ActiveNeverCompleted`) + `specs/antt/src/Lib.antt` | `src/gsap_verified.c`, `src/gsap_core.c` | `tests/test_core.c`, `tests/test_wasm.mjs` | **4,926,153 states / 773,844 distinct, depth 20, 0 errors** |
| Granular property overwrite exclusivity, dirty-list uniqueness & event bounds | `specs/tla/GsapEngine.tla` (`OverwriteExclusivity`, `DirtyListUnique`, `EventQueueBounded`) | `src/gsap_core.c` (`apply_overwrite`, `mark_dirty`, `push_event`) | `tests/test_core.c`, `bench/oracle_test.mjs`, `tests/test_audit_regressions.mjs` | **0 errors** |
| ScrollTrigger zone, pin exclusivity & scrub bounds | `specs/tla/ScrollTrigger.tla` (6 invariants) + `gsap_v_scroll_pin_active` | `src/gsap_scrolltrigger.c`, `js/scroll-trigger.js` | `tests/test_wasm.mjs`, `tests/test_audit_regressions.mjs` | **366 states / 58 distinct, depth 5, 0 errors** |
| Native GPUI host view detach/recycle, stale-write rejection, selective per-slot `acknowledge` (no lost mid-dispatch writes & no duplicate re-emit), explicit `scheduledWake` state | `specs/tla/GsapHost.tla` (8 non-tautological invariants: `TypeOK`, `NoStaleWrites`, `NoLostMidDispatchWrites`, `NoDuplicateReemitOnAck`, `IdleWhenNoLiveAnims`, `WakeMatchesEngine`, `NoOrphanAnims`, `NoOrphanDirty`) | `include/gsap_host.h`, `src/gsap_host.c` | `examples/native_gpui_harness.c` (C11, C23, ASan/UBSan + 10k cycles + audit regressions) | **5,180,945 states / 749,076 distinct, depth 22, 0 errors**; **484/484 PASS** |
| `onStart` pre-frame visibility, exact cycle-boundary `onRepeat`, tween/timeline handle callback isolation & reentrancy | Behavioral contract vs Official GSAP 3.15.1 | `js/gsap-wasm.js` (`_dispatchEventRange`, `_syncDirty`), `src/gsap_core.c` | `bench/oracle_test.mjs`, `tests/test_audit_regressions.mjs` | **4/4 oracle + 15/15 audit regressions PASS** |
| Bulk SoA uniform-start zero-read SIMD128 & staggered bit-keyed ease cache equivalence | Observational equivalence (strict per-target/per-channel tolerances) | `src/gsap_core.c` (`step_bulk_batches`) | `bench/bench_suite.mjs` (`verifyChannelParity` scalar vs SIMD vs GSAP, uniform & hetero) | **698/698 WASM + Oracle PASS (bulk uniform/hetero `maxRelErr <= 3.25e-7`; 20k stagger passes `atol=1e-4, rtol=1e-5`)** |
| Portable Scene v1 & Native C ↔ Web WASM parity + 10k JS lifecycle cycles + CMake/pkg-config C23 packaging | Schema validation + deterministic replay + downstream consumer build | `js/replay.js`, `js/inspector.js`, `CMakeLists.txt`, `cmake/gsap_cConfig.cmake.in`, `gsap-c.pc.in` | `tests/test_capabilities.mjs`, `tests/test_types.mjs`, downstream `find_package(gsap_c 2.0 REQUIRED)` & `pkg-config` C23 smoke | **17/17 capabilities + 13/13 types + CMake/pkg-config C23 PASS** |
