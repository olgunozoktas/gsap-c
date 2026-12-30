# Native C11 / C23 GPUI Host Integration Guide

GSAP-C provides a renderer-independent C11/C23 animation host contract (`include/gsap_host.h` + `src/gsap_host.c`) requiring **no browser, no JavaScript engine, and no WebAssembly runtime**.

> **Integration Status (Honest Scope):** Real C GPUI rendering integration is **pending** the external C GPUI repository checkout. Everything below — public ABI, static/shared libraries, CMake/pkg-config packaging, standalone C23 downstream build, TLA+ formal model (`specs/tla/GsapHost.tla`), ASan/UBSan checks, and 4 UI workflows — is built and verified against our deterministic headless GPUI host simulator (`examples/native_gpui_harness.c`).

## 1. Install & Link from an Empty C23 Project

Build and install locally (zero Node.js required):

```sh
make native-lib
make install PREFIX=/tmp/gsap-prefix
```

Or via CMake:

```sh
cmake -S . -B build -DCMAKE_INSTALL_PREFIX=/tmp/gsap-prefix
cmake --build build -j
cmake --install build
```

Compile a standalone downstream C23 app using ONLY public installed headers (zero private includes):

```sh
# Static link
clang -std=c23 -O2 -Wall -Wextra -Werror main.c \
  -I/tmp/gsap-prefix/include/gsap-c /tmp/gsap-prefix/lib/libgsap.a -lm -o app

# Shared link via pkg-config
PKG_CONFIG_PATH=/tmp/gsap-prefix/lib/pkgconfig \
clang -std=c23 -O2 -Wall -Wextra -Werror main.c \
  $(PKG_CONFIG_PATH=/tmp/gsap-prefix/lib/pkgconfig pkg-config --cflags --libs gsap-c) \
  -Wl,-rpath,/tmp/gsap-prefix/lib -o app
```

## 2. Minimal Compilable C23 Quickstart

```c
#include <stdio.h>
#include <gsap_host.h>

int main(void) {
    gsap_host_config_t cfg = gsap_host_default_config();
    cfg.max_bindings = 1024;
    cfg.max_anims    = 1024;

    gsap_host_t *host = nullptr;
    if (gsap_host_create(&cfg, &host) != GSAP_STATUS_OK) return 1;

    gsap_binding_t btn = 0;
    gsap_view_ref_t view = { .view_id = 42, .generation = 1, .flags = 0 };
    if (gsap_host_bind(host, view, nullptr, &btn) != GSAP_STATUS_OK) return 2;

    gsap_anim_desc_t hover = {
        .struct_size = sizeof(gsap_anim_desc_t),
        .prop_count  = 2,
        .prop_ids    = { GSAP_PROP_SCALE_X, GSAP_PROP_OPACITY },
        .to_vals     = { 1.08, 1.0 },
        .ease_id     = GSAP_EASE_POWER2_OUT,
        .duration_ns = 150'000'000ULL,
        .overwrite   = GSAP_OVERWRITE_AUTO,
    };
    gsap_anim_t anim = 0;
    if (gsap_host_animate(host, btn, &hover, &anim) != GSAP_STATUS_OK) return 3;

    /* Host UI-thread frame loop (monotonic ns clock) */
    for (uint64_t t = 16'666'667ULL; t <= 166'666'667ULL; t += 16'666'667ULL) {
        gsap_host_advance(host, t);
        gsap_change_span_t span = {0};
        if (gsap_host_read_changes(host, &span) == GSAP_STATUS_OK) {
            for (uint32_t i = 0; i < span.count; i++) {
                /* Apply only if view generation still matches GPUI view tree */
                printf("view=%llu damage=0x%x scaleX=%.4f\n",
                       (unsigned long long)span.items[i].view_id,
                       span.items[i].damage_flags,
                       span.items[i].values[GSAP_PROP_SCALE_X]);
            }
            gsap_host_acknowledge(host, span.change_gen);
        }
        if (gsap_host_next_wake(host).kind == GSAP_WAKE_IDLE) break;
    }

    gsap_host_destroy(host);
    return 0;
}
```

## 3. Contract Mapping Table

| Responsibility | Public Symbol (`gsap_host.h`) | Safety & Ownership Guarantee |
|---|---|---|
| Create / Destroy | `gsap_host_create`, `gsap_host_destroy`, `gsap_host_required_bytes` | Opaque instance, ABI version + `struct_size` checked, caller-owned arena or custom allocator, zero global state |
| Bind / Unbind | `gsap_host_bind`, `gsap_host_unbind`, `gsap_host_unbind_view`, `gsap_host_binding_is_valid` | Generational `gsap_binding_t` + `(view_id, view_gen)`; zero raw pointers into movable GPUI view storage |
| Animate / Batch / Retarget / Cancel | `gsap_host_animate`, `gsap_host_animate_batch`, `gsap_host_retarget`, `gsap_host_cancel`, `gsap_host_cancel_binding` | Generation-checked `gsap_anim_t`; staggered batch with saturating `stagger_ns` & stale-binding resilience; smooth mid-flight retargeting via `GSAP_OVERWRITE_AUTO` |
| Velocity-Preserving Springs | `gsap_host_spring_to` (`gsap_spring_desc_t`), `gsap_host_get_spring_velocity` | Analytical damped harmonic spring pool in single arena (0 steady allocs); auto-inherits exact instantaneous velocity on mid-flight retarget; queries exact real-time velocity (`units/sec`); formally verified by `GsapHostSpring.tla` |
| Per-Anim Transport | `gsap_host_pause_anim`, `gsap_host_resume_anim`, `gsap_host_seek_anim`, `gsap_host_reverse_anim`, `gsap_host_set_anim_timescale`, `gsap_host_get_anim_progress` | Clamped finite seek emits immediate dirty span without waiting for a tick; pausing skips wake (`GSAP_WAKE_IDLE`) |
| Native Host Timelines, Nesting & Repeat | `gsap_host_tl_create`, `gsap_host_tl_add`, `gsap_host_tl_add_tl`, `gsap_host_tl_set_repeat`, `gsap_host_tl_get_iteration`, `gsap_host_tl_play`, `gsap_host_tl_pause`, `gsap_host_tl_resume`, `gsap_host_tl_reverse`, `gsap_host_tl_restart`, `gsap_host_tl_seek`, `gsap_host_tl_add_label`, `gsap_host_tl_get_label`, `gsap_host_tl_seek_label`, `gsap_host_tl_set_timescale`, `gsap_host_tl_get_progress`, `gsap_host_tl_get_time`, `gsap_host_tl_get_duration`, `gsap_host_tl_destroy` | Zero-alloc single-arena multi-view choreography with arbitrary nested sub-timelines (`gsap_host_tl_add_tl` with cycle rejection, parent duration grow/shrink, recursive `tl_destroy`, and 2-pass backward rewind), runtime repeat/yoyo mutation (`gsap_host_tl_set_repeat`), 1-indexed iteration queries (`gsap_host_tl_get_iteration`), reduced-motion-scaled labels, delayed `AT_DEADLINE` & paused/completed `IDLE` wake integration, immediate dirty-span harvesting on `seek`/`restart`, and timeline + child event draining |
| Nested Timelines, Delay & Total Progress | `gsap_host_tl_add_tl`, `gsap_host_tl_set_repeat`, `gsap_host_tl_get_iteration`, `gsap_host_tl_set_delay`, `gsap_host_tl_get_total_duration`, `gsap_host_tl_get_total_progress`, `gsap_host_tl_seek_total_progress` | Zero-alloc nested timeline composition with cycle rejection & parent duration grow/shrink propagation; root `AT_DEADLINE` start delay (even when reversed); exact multi-cycle `total_duration` (`UINT64_MAX` for infinite) & `seek_total_progress` across yoyo/repeat_delay; formally verified by `GsapHostNested.tla` (`1.52M+` states, 9 non-tautological invariants, 0 errors) |
| Timeline State Snapshot, Clear & Batch Shift / Label Mutation | `gsap_host_tl_get_state` (`gsap_host_tl_state_t`), `gsap_host_tl_clear`, `gsap_host_tl_shift_children`, `gsap_host_tl_remove_label`, `gsap_host_tl_clear_labels` | Single-call `struct_size`-checked snapshot; zero-alloc in-place `gsap_host_tl_clear` (destroys direct children & nested sub-timelines, cancels active scrubs on self & ancestors, keeps handle live for reuse); atomic signed `shift_children(delta_ns, adjust_labels, ignore_before_ns)` with recursive ancestor `time_scale`/`repeat`/`repeat_delay` bound pre-validation & ancestor scrub cancel; formally verified by `GsapHostShift.tla` (`18.1M+` states, 9 non-tautological invariants, 0 errors) |
| Native Keyframe Sequences | `gsap_host_animate_keyframes`, `gsap_keyframe_seq_default_desc` (`gsap_keyframe_step_t`, `gsap_keyframe_seq_desc_t`) | Atomic pre-validated multi-step single-call sequences (`GSAP_HOST_MAX_KEYFRAMES`); `out_tl == NULL` fire-and-forget auto-reclaim with binding-tagged event delivery & demand-driven slot sweeping; partial-overlap prop stripping via `gsap_tween_strip_props`; `SHORTEN_10X` contiguous step scaling & `COMPLETE_IMMEDIATELY` paused support; formally verified by `GsapHostKeyframes.tla` |
| Smooth Timeline Scrubbing & Label Enumeration | `gsap_host_tl_tween_to`, `gsap_host_tl_tween_to_label`, `gsap_host_tl_tween_from_to`, `gsap_host_tl_tween_from_to_label`, `gsap_host_tl_cancel_scrub`, `gsap_host_tl_is_scrubbing`, `gsap_host_tl_get_scrub_progress`, `gsap_host_tl_label_count`, `gsap_host_tl_get_label_at` (`GSAP_HOST_LABEL_NAME_MAX`), `gsap_host_tl_scrub_default_desc` | Zero-alloc single-arena forward & backward eased timeline scrubbing across all 39 eases + custom eases; runtime `COMPLETE_IMMEDIATELY` snap-completion; harvests child tween events during scrub; explicit `GSAP_STATUS_CAPACITY_EXCEEDED` on label truncation; formally verified by `GsapHostScrub.tla` (`12.0M+` states, 0 errors); zero cost when `active_scrub_count == 0` |
| Advance / Sample / Binding State & Atomic Set | `gsap_host_advance`, `gsap_host_sample_binding`, `gsap_host_set_binding_values`, `gsap_host_get_binding_state`, `gsap_host_get_binding_states` (`gsap_host_binding_state_t`) | Monotonic `uint64_t now_ns` clock; atomic zero-alloc multi-property set with active/driven partial-overlap `OVERWRITE_AUTO` stripping (preserving paused standalone tweens & paused timelines), immediate dirty-span emission & wake update; single-call & batch `struct_size`-checked binding telemetry snapshots (16 channel values, active standalone + nested timeline animation count, active spring mask/count & exact instantaneous velocities, pending dirty mask & damage flags) |
| Read / Acknowledge | `gsap_host_read_changes`, `gsap_host_acknowledge` | Bounded borrowed span + `GSAP_DAMAGE_COMPOSITE \| PAINT \| LAYOUT`; acknowledging older `change_gen` preserves mid-dispatch writes |
| Wake Scheduling | `gsap_host_next_wake`, `cfg.wake_fn` | Returns `IDLE`, `IMMEDIATE`, or `AT_DEADLINE`; cancels wakes on teardown/window close |
| UI-Thread Events | `gsap_host_drain_events` | Snapshotted before dispatch so callbacks can safely unbind/retarget/schedule |

## 4. Measured Headless Frame Budgets (GSAP-C v3.12.0 — GCC C11 & Clang C23 `-O3`, 1,000 Active Compositor Bindings)

Measured on Linux x86_64 via `./examples/native_gpui_harness` (**1,263/1,263 assertions PASS** under GCC C11, Clang C23, and ASan/UBSan; formally verified via 7 host TLA+ specs: `GsapHost.tla`, `GsapHostSpring.tla`, `GsapHostTimeline.tla`, `GsapHostKeyframes.tla`, `GsapHostScrub.tla`, `GsapHostNested.tla`, and `GsapHostShift.tla`):

- **Steady-state heap allocations:** `0` (verified over 10,000 lifecycle cycles)
- **Layout invalidations on transform/opacity animations:** `0` (`GSAP_DAMAGE_COMPOSITE` only)
- **100 active bindings (dense) latency:** `P50 = 0.0013 ms`, `P95 = 0.0013 ms`
- **1,000 active bindings (10% sparse = 100 active):** `P50 = 0.0013 ms`, `P95 = 0.0013 ms` (true O(active) scaling)
- **1,000 active bindings (100% dense) latency:** `P50 = 0.0148 ms`, `P95 = 0.0149 ms` (**`0.36%` of a 240 Hz frame!**)
- **10,000 active bindings (100% dense) latency:** `P50 = 0.320 ms` (`0.85–1.03 ms` even under ASan + UBSan!)

| Refresh Rate | Frame Budget | 10% Anim Budget | Engine+Adapter P95 (1k active) | Share of Frame | Status |
|---|---|---|---|---|---|
| 60 Hz | 16.67 ms | 1.667 ms | **0.0149 ms** | **0.09%** | PASS (112× headroom) |
| 120 Hz | 8.33 ms | 0.833 ms | **0.0149 ms** | **0.18%** | PASS (56× headroom) |
| 144 Hz | 6.94 ms | 0.694 ms | **0.0149 ms** | **0.21%** | PASS (47× headroom) |
| 240 Hz | 4.17 ms | 0.417 ms | **0.0149 ms** | **0.36%** | PASS (28× headroom) |

*Rendering / GPU rasterization time is not included in the headless measurement above and must be budgeted separately once the C GPUI renderer is linked.*
