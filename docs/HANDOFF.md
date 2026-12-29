# GSAP-C handoff

Start with [AGENTS.md](../AGENTS.md), the [task template](../.github/ISSUE_TEMPLATE/upgrade.md) and [issues](https://github.com/olgunozoktas/gsap-c/issues).

## Issue 1 • workflow upgrade from 28cff63

The animation engine and GPUI-C integration have separate release cycles. Record both revisions for every integration run so another agent can reproduce the combined build. This upgrade adds contributor rules, a task template and this log. It changes no animation behavior. Verification used `make test test-host test-c23` on Linux with GCC and Clang. See [issue 1](https://github.com/olgunozoktas/gsap-c/issues/1) for release evidence.

## Next performance task

Check [GPUI integration](GPUI_INTEGRATION.md) and [compatibility](COMPATIBILITY.md). Start with `make test-host`. Record the active binding fraction and p50/p95/p99, allocations and frame budget. Compare scalar and SIMD128 separately. Check output parity and cancellation before optimizing the hot loop. Keep C11 support alongside C23. Run scripts/check-supply-chain.sh and scripts/formal-gate.sh with TLC and AnTT Polyglot for relevant changes. Recheck the pinned GSAP-C revision in GPUI-C before drawing integration conclusions. Track independent public page releases separately.
