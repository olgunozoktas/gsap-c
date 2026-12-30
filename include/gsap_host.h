#ifndef GSAP_HOST_H
#define GSAP_HOST_H

/*
 * GSAP-C Native UI / GPUI Host Integration Contract (C11 & C23 Compatible)
 *
 * Renderer-independent animation host adapter:
 *   - Opaque, independent engine instances with explicit ABI versioning & status codes
 *   - Generation-checked view bindings (never retains raw pointers to movable view storage)
 *   - Monotonic host-clock advancement (nanoseconds), duplicate/decreasing timestamp safety
 *   - Bounded borrowed dirty-change spans with damage classification (composite / paint / layout)
 *   - Exact wake scheduling (IDLE / IMMEDIATE / AT_DEADLINE) + wake invalidation hook
 *   - Reentrancy-safe UI-thread event draining & reduced-motion completion policy
 *
 * Requires NO browser, JavaScript runtime, or WebAssembly runtime.
 */

#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
#include "gsap_types.h"

#ifdef __cplusplus
extern "C" {
#endif

#define GSAP_HOST_ABI_VERSION 1u

#if defined(__STDC_VERSION__) && __STDC_VERSION__ >= 202311L
#define GSAP_HOST_NODISCARD [[nodiscard]]
#elif defined(__GNUC__) || defined(__clang__)
#define GSAP_HOST_NODISCARD __attribute__((warn_unused_result))
#else
#define GSAP_HOST_NODISCARD
#endif

typedef struct gsap_host_s gsap_host_t;
typedef uint32_t gsap_binding_t;
typedef uint32_t gsap_anim_t;
typedef uint32_t gsap_host_tl_t;

typedef enum {
    GSAP_STATUS_OK                = 0,
    GSAP_STATUS_INVALID_ARG       = 1,
    GSAP_STATUS_ABI_MISMATCH      = 2,
    GSAP_STATUS_CAPACITY_EXCEEDED = 3,
    GSAP_STATUS_STALE_HANDLE      = 4,
    GSAP_STATUS_QUEUE_FULL        = 5,
    GSAP_STATUS_OUT_OF_MEMORY     = 6,
    GSAP_STATUS_INVALID_CLOCK     = 7
} gsap_status_t;

typedef enum {
    GSAP_REDUCED_MOTION_NONE                 = 0,
    GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY = 1,
    GSAP_REDUCED_MOTION_SHORTEN_10X          = 2
} gsap_reduced_motion_t;

typedef enum {
    GSAP_WAKE_IDLE        = 0,
    GSAP_WAKE_IMMEDIATE   = 1,
    GSAP_WAKE_AT_DEADLINE = 2
} gsap_wake_kind_t;

enum {
    GSAP_DAMAGE_NONE      = 0u,
    GSAP_DAMAGE_COMPOSITE = (1u << 0), /* transform / opacity: compositor-only, 0 layout */
    GSAP_DAMAGE_PAINT     = (1u << 1), /* color: repaint only */
    GSAP_DAMAGE_LAYOUT    = (1u << 2)  /* width / height: layout invalidation */
};

typedef struct {
    uint32_t kind;        /* gsap_wake_kind_t */
    uint32_t _pad;
    uint64_t deadline_ns; /* absolute host monotonic ns when kind == GSAP_WAKE_AT_DEADLINE */
} gsap_wake_t;

typedef void *(*gsap_alloc_fn)(void *user_ctx, size_t size, size_t align);
typedef void  (*gsap_free_fn)(void *user_ctx, void *ptr, size_t size);
typedef void  (*gsap_wake_notify_fn)(void *user_ctx, gsap_wake_t wake);

typedef struct {
    uint32_t struct_size;
    uint32_t abi_version;
    uint32_t max_bindings;
    uint32_t max_anims;
    uint32_t max_timelines;
    uint32_t max_events;
    uint64_t max_dt_ns;          /* 0 => default 100ms clamp */
    uint32_t reduced_motion;     /* gsap_reduced_motion_t */
    uint32_t _pad;
    void    *caller_arena;       /* optional caller-owned backing buffer */
    size_t   caller_arena_bytes;
    gsap_alloc_fn       alloc_fn;
    gsap_free_fn        free_fn;
    void               *alloc_ctx;
    gsap_wake_notify_fn wake_fn;
    void               *wake_ctx;
} gsap_host_config_t;

typedef struct {
    uint64_t view_id;
    uint32_t generation;
    uint32_t flags;
} gsap_view_ref_t;

typedef struct {
    uint32_t struct_size;
    uint32_t prop_count;
    uint32_t prop_ids[GSAP_PROP_COUNT];
    double   from_vals[GSAP_PROP_COUNT];
    double   to_vals[GSAP_PROP_COUNT];
    uint32_t has_from;     /* 1 => fromTo semantics, 0 => to semantics */
    uint32_t ease_id;      /* gsap_ease_t */
    double   ease_p1;
    double   ease_p2;
    uint64_t duration_ns;
    uint64_t delay_ns;
    int32_t  repeat;       /* 0..N or -1 infinite */
    uint32_t yoyo;
    uint32_t overwrite;    /* gsap_overwrite_t */
    uint32_t cb_flags;     /* GSAP_CB_* */
    uint64_t user_tag;     /* opaque caller identifier echoed in drained events */
} gsap_anim_desc_t;

typedef struct {
    uint64_t       view_id;
    uint32_t       view_gen;
    gsap_binding_t binding;
    uint16_t       prop_mask;
    uint16_t       damage_flags; /* GSAP_DAMAGE_* */
    double         values[GSAP_PROP_COUNT];
} gsap_host_change_t;

typedef struct {
    const gsap_host_change_t *items;
    uint32_t                  count;
    uint32_t                  _pad;
    uint64_t                  change_gen;
} gsap_change_span_t;

typedef struct {
    gsap_anim_t    anim;
    gsap_binding_t binding;
    uint64_t       view_id;
    uint32_t       view_gen;
    uint32_t       event_type; /* gsap_event_type_t */
    uint64_t       user_tag;
} gsap_host_event_t;

typedef void (*gsap_host_event_fn)(void *user_ctx, const gsap_host_event_t *ev);

typedef struct {
    uint32_t live_bindings;
    uint32_t active_anims;
    uint32_t delayed_anims;
    uint32_t pending_changes;
    uint32_t pending_events;
    uint32_t dropped_events;
    uint64_t total_frames;
    uint64_t last_clock_ns;
    size_t   arena_bytes;
} gsap_host_stats_t;

/* Default config initializer (C11 & C23 safe) */
gsap_host_config_t gsap_host_default_config(void);

/* Compute exact arena bytes required for caller-provided memory */
size_t gsap_host_required_bytes(const gsap_host_config_t *cfg);

/* Lifecycle */
GSAP_HOST_NODISCARD
gsap_status_t gsap_host_create(const gsap_host_config_t *cfg, gsap_host_t **out_host);
void          gsap_host_destroy(gsap_host_t *host);
void          gsap_host_set_reduced_motion(gsap_host_t *host, uint32_t policy);
void          gsap_host_set_paused(gsap_host_t *host, bool paused);

/* Generation-checked View Bindings (zero dangling view pointers) */
GSAP_HOST_NODISCARD
gsap_status_t gsap_host_bind(
    gsap_host_t *host,
    gsap_view_ref_t view,
    const double initial_values[GSAP_PROP_COUNT], /* nullable => GSAP defaults */
    gsap_binding_t *out_binding
);

gsap_status_t gsap_host_unbind(gsap_host_t *host, gsap_binding_t binding);
uint32_t      gsap_host_unbind_view(gsap_host_t *host, uint64_t view_id, uint32_t generation);
bool          gsap_host_binding_is_valid(const gsap_host_t *host, gsap_binding_t binding);
gsap_status_t gsap_host_set_prop(gsap_host_t *host, gsap_binding_t binding, uint32_t prop_id, double value);
gsap_status_t gsap_host_get_prop(const gsap_host_t *host, gsap_binding_t binding, uint32_t prop_id, double *out_value);

/* Animation Control */
GSAP_HOST_NODISCARD
gsap_status_t gsap_host_animate(
    gsap_host_t *host,
    gsap_binding_t binding,
    const gsap_anim_desc_t *desc,
    gsap_anim_t *out_anim
);

gsap_status_t gsap_host_retarget(
    gsap_host_t *host,
    gsap_binding_t binding,
    const gsap_anim_desc_t *desc,
    gsap_anim_t *out_anim
);

uint32_t gsap_host_animate_batch(
    gsap_host_t *host,
    const gsap_binding_t *bindings,
    uint32_t count,
    const gsap_anim_desc_t *desc,
    uint64_t stagger_ns,
    gsap_anim_t *out_anims /* nullable */
);

typedef struct {
    uint32_t struct_size;
    uint32_t prop_count;
    uint32_t prop_ids[GSAP_PROP_COUNT];
    double   to_vals[GSAP_PROP_COUNT];
    double   stiffness;                      /* <= 0 => default 220.0 */
    double   damping;                        /* <= 0 => default 18.0 */
    double   mass;                           /* <= 0 => default 1.0 */
    double   initial_vel[GSAP_PROP_COUNT];   /* optional units/sec when has_initial_vel == 1 */
    uint32_t has_initial_vel;                /* 0 => auto-inherit live velocity on retarget */
    uint32_t cb_flags;                       /* GSAP_CB_* */
    uint64_t user_tag;
} gsap_spring_desc_t;

GSAP_HOST_NODISCARD
gsap_status_t gsap_host_spring_to(
    gsap_host_t *host,
    gsap_binding_t binding,
    const gsap_spring_desc_t *desc
);

gsap_status_t gsap_host_get_spring_velocity(
    const gsap_host_t *host,
    gsap_binding_t binding,
    uint32_t prop_id,
    double *out_velocity
);

gsap_status_t gsap_host_cancel(gsap_host_t *host, gsap_anim_t anim);
gsap_status_t gsap_host_cancel_binding(gsap_host_t *host, gsap_binding_t binding, uint16_t prop_mask);
gsap_status_t gsap_host_pause_anim(gsap_host_t *host, gsap_anim_t anim);
gsap_status_t gsap_host_resume_anim(gsap_host_t *host, gsap_anim_t anim);
gsap_status_t gsap_host_reverse_anim(gsap_host_t *host, gsap_anim_t anim);
gsap_status_t gsap_host_seek_anim(gsap_host_t *host, gsap_anim_t anim, double progress);
gsap_status_t gsap_host_set_anim_timescale(gsap_host_t *host, gsap_anim_t anim, double time_scale);
gsap_status_t gsap_host_get_anim_progress(const gsap_host_t *host, gsap_anim_t anim, double *out_progress);

/* Native Host Timeline Choreography (Zero Steady-State Allocations) */
typedef struct {
    uint32_t struct_size;
    uint64_t delay_ns;
    int32_t  repeat;         /* 0..N or -1 infinite */
    uint32_t yoyo;
    uint64_t repeat_delay_ns;
    double   time_scale;     /* <= 0 => 1.0 */
    uint32_t paused;         /* 1 => created paused */
    uint32_t cb_flags;       /* GSAP_CB_* */
    uint64_t user_tag;
} gsap_host_tl_desc_t;

gsap_host_tl_desc_t gsap_host_tl_default_desc(void);

GSAP_HOST_NODISCARD
gsap_status_t gsap_host_tl_create(
    gsap_host_t *host,
    const gsap_host_tl_desc_t *desc,
    gsap_host_tl_t *out_tl
);

GSAP_HOST_NODISCARD
gsap_status_t gsap_host_tl_add(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    gsap_binding_t binding,
    const gsap_anim_desc_t *desc,
    uint64_t position_ns,
    gsap_anim_t *out_anim /* nullable */
);

gsap_status_t gsap_host_tl_play(gsap_host_t *host, gsap_host_tl_t tl);
gsap_status_t gsap_host_tl_pause(gsap_host_t *host, gsap_host_tl_t tl);
gsap_status_t gsap_host_tl_resume(gsap_host_t *host, gsap_host_tl_t tl);
gsap_status_t gsap_host_tl_reverse(gsap_host_t *host, gsap_host_tl_t tl);
gsap_status_t gsap_host_tl_restart(gsap_host_t *host, gsap_host_tl_t tl);
gsap_status_t gsap_host_tl_seek(gsap_host_t *host, gsap_host_tl_t tl, uint64_t time_ns);
gsap_status_t gsap_host_tl_set_timescale(gsap_host_t *host, gsap_host_tl_t tl, double time_scale);
gsap_status_t gsap_host_tl_set_repeat(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    int32_t repeat,
    uint32_t yoyo,
    uint64_t repeat_delay_ns
);
uint32_t      gsap_host_tl_get_iteration(const gsap_host_t *host, gsap_host_tl_t tl);
gsap_status_t gsap_host_tl_add_tl(
    gsap_host_t *host,
    gsap_host_tl_t parent_tl,
    gsap_host_tl_t child_tl,
    uint64_t at_ns
);
gsap_status_t gsap_host_tl_set_delay(gsap_host_t *host, gsap_host_tl_t tl, uint64_t delay_ns);
gsap_status_t gsap_host_tl_get_progress(const gsap_host_t *host, gsap_host_tl_t tl, double *out_progress);
gsap_status_t gsap_host_tl_get_total_progress(const gsap_host_t *host, gsap_host_tl_t tl, double *out_total_progress);
gsap_status_t gsap_host_tl_seek_total_progress(gsap_host_t *host, gsap_host_tl_t tl, double total_progress);
gsap_status_t gsap_host_tl_get_time(const gsap_host_t *host, gsap_host_tl_t tl, uint64_t *out_time_ns);
gsap_status_t gsap_host_tl_get_duration(const gsap_host_t *host, gsap_host_tl_t tl, uint64_t *out_duration_ns);
gsap_status_t gsap_host_tl_get_total_duration(const gsap_host_t *host, gsap_host_tl_t tl, uint64_t *out_total_duration_ns);
gsap_status_t gsap_host_tl_add_label(gsap_host_t *host, gsap_host_tl_t tl, const char *name, uint64_t time_ns);
gsap_status_t gsap_host_tl_get_label(const gsap_host_t *host, gsap_host_tl_t tl, const char *name, uint64_t *out_time_ns);
gsap_status_t gsap_host_tl_seek_label(gsap_host_t *host, gsap_host_tl_t tl, const char *name);
gsap_status_t gsap_host_tl_destroy(gsap_host_t *host, gsap_host_tl_t tl);

/* Native Host Smooth Eased Timeline Scrubbing (Zero Steady-State Allocations; forward & backward) */
typedef struct {
    uint32_t struct_size;
    uint32_t ease_id;        /* GSAP_EASE_* (incl. GSAP_EASE_SPRING) */
    uint64_t duration_ns;    /* 0 => auto-compute |target - current| / timeScale (or spring settle time) */
    double   ease_p1;
    double   ease_p2;
    uint32_t cb_flags;       /* GSAP_CB_START | GSAP_CB_UPDATE | GSAP_CB_COMPLETE */
    uint32_t _pad;
    uint64_t user_tag;
} gsap_host_tl_scrub_desc_t;

gsap_host_tl_scrub_desc_t gsap_host_tl_scrub_default_desc(void);

gsap_status_t gsap_host_tl_tween_to(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    uint64_t target_time_ns,
    const gsap_host_tl_scrub_desc_t *desc /* nullable => linear auto-duration */
);
gsap_status_t gsap_host_tl_tween_to_label(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    const char *name,
    const gsap_host_tl_scrub_desc_t *desc /* nullable */
);
gsap_status_t gsap_host_tl_tween_from_to(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    uint64_t from_time_ns,
    uint64_t to_time_ns,
    const gsap_host_tl_scrub_desc_t *desc /* nullable */
);
gsap_status_t gsap_host_tl_tween_from_to_label(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    const char *from_label,
    const char *to_label,
    const gsap_host_tl_scrub_desc_t *desc /* nullable */
);
gsap_status_t gsap_host_tl_cancel_scrub(gsap_host_t *host, gsap_host_tl_t tl);
bool          gsap_host_tl_is_scrubbing(const gsap_host_t *host, gsap_host_tl_t tl);
double        gsap_host_tl_get_scrub_progress(const gsap_host_t *host, gsap_host_tl_t tl);
#define GSAP_HOST_LABEL_NAME_MAX 32u

uint32_t      gsap_host_tl_label_count(const gsap_host_t *host, gsap_host_tl_t tl);
/* Returns GSAP_STATUS_CAPACITY_EXCEEDED (with NUL-terminated prefix) if name_cap is too small. */
gsap_status_t gsap_host_tl_get_label_at(
    const gsap_host_t *host,
    gsap_host_tl_t tl,
    uint32_t index,
    char *out_name,
    size_t name_cap,
    uint64_t *out_time_ns
);
gsap_status_t gsap_host_tl_remove_label(gsap_host_t *host, gsap_host_tl_t tl, const char *name);
gsap_status_t gsap_host_tl_clear_labels(gsap_host_t *host, gsap_host_tl_t tl);
gsap_status_t gsap_host_tl_shift_children(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    int64_t delta_ns,
    uint32_t adjust_labels,
    uint64_t ignore_before_ns
);

typedef struct {
    uint32_t struct_size;
    uint64_t time_ns;
    uint64_t duration_ns;
    uint64_t total_duration_ns;
    double   progress;
    double   total_progress;
    double   time_scale;
    uint32_t iteration;
    int32_t  repeat;
    uint32_t label_count;
    uint8_t  paused;
    uint8_t  reversed;
    uint8_t  yoyo;
    uint8_t  scrubbing;
    uint8_t  completed;
    uint8_t  is_nested;
    uint8_t  delayed;
    uint8_t  _pad;
} gsap_host_tl_state_t;

gsap_status_t gsap_host_tl_get_state(
    const gsap_host_t *host,
    gsap_host_tl_t tl,
    gsap_host_tl_state_t *out_state
);

/* In-place zero-alloc child & nested sub-timeline clearing (keeps timeline handle valid for reuse) */
gsap_status_t gsap_host_tl_clear(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    uint32_t clear_labels
);

/* Native Host Multi-Step Keyframe Sequences (Zero Steady-State Allocations; auto-reclaims when out_tl == NULL) */
#define GSAP_HOST_MAX_KEYFRAMES 32u

typedef struct {
    uint32_t prop_count;
    uint32_t prop_ids[GSAP_PROP_COUNT];
    double   vals[GSAP_PROP_COUNT];
    uint64_t duration_ns;    /* per-step duration in ns (> 0) */
    uint32_t ease_id;        /* GSAP_EASE_* */
    double   ease_p1;
    double   ease_p2;
} gsap_keyframe_step_t;

typedef struct {
    uint32_t                    struct_size;
    const gsap_keyframe_step_t *steps;
    uint32_t                    step_count;   /* 1..GSAP_HOST_MAX_KEYFRAMES */
    uint64_t                    delay_ns;
    int32_t                     repeat;       /* 0..N or -1 infinite */
    uint32_t                    yoyo;
    uint64_t                    repeat_delay_ns;
    double                      time_scale;   /* <= 0 => 1.0 */
    uint32_t                    overwrite;    /* GSAP_OVERWRITE_* */
    uint32_t                    paused;       /* 1 => start paused (requires out_tl != NULL) */
    uint32_t                    cb_flags;     /* GSAP_CB_* */
    uint64_t                    user_tag;
} gsap_keyframe_seq_desc_t;

gsap_keyframe_seq_desc_t gsap_keyframe_seq_default_desc(void);

GSAP_HOST_NODISCARD
gsap_status_t gsap_host_animate_keyframes(
    gsap_host_t *host,
    gsap_binding_t binding,
    const gsap_keyframe_seq_desc_t *desc,
    gsap_host_tl_t *out_tl /* nullable: when NULL, auto-reclaimed on COMPLETE/empty! */
);

/* Host Monotonic Clock Advance & Side-Effect-Free Sampling */
gsap_status_t gsap_host_advance(gsap_host_t *host, uint64_t now_ns);
gsap_status_t gsap_host_sample_binding(
    const gsap_host_t *host,
    gsap_binding_t binding,
    double out_values[GSAP_PROP_COUNT]
);

typedef struct {
    uint32_t struct_size;
    uint32_t view_gen;
    uint64_t view_id;
    double   values[GSAP_PROP_COUNT];
    double   spring_velocities[GSAP_PROP_COUNT];
    uint16_t pending_prop_mask;
    uint16_t active_spring_mask;
    uint32_t damage_flags;
    uint32_t active_anim_count;
    uint32_t active_spring_count;
    uint32_t is_animating;
} gsap_host_binding_state_t;

gsap_status_t gsap_host_get_binding_state(
    const gsap_host_t *host,
    gsap_binding_t binding,
    gsap_host_binding_state_t *out_state
);

/* Single-call batch telemetry snapshot across multiple bindings (stale entries zeroed with struct_size==0) */
gsap_status_t gsap_host_get_binding_states(
    const gsap_host_t *host,
    const gsap_binding_t *bindings,
    uint32_t count,
    gsap_host_binding_state_t *out_states,
    uint32_t *out_valid_count
);

/* Instant zero-alloc property setter (gsap.set equivalent) with overwrite & immediate dirty-span emission */
gsap_status_t gsap_host_set_binding_values(
    gsap_host_t *host,
    gsap_binding_t binding,
    const uint32_t *prop_ids,
    const double *vals,
    uint32_t prop_count,
    uint32_t overwrite
);

/* Borrowed Dirty-Change Spans & Acknowledgment */
gsap_status_t gsap_host_read_changes(gsap_host_t *host, gsap_change_span_t *out_span);
gsap_status_t gsap_host_acknowledge(gsap_host_t *host, uint64_t change_gen);

/* Wake Scheduling */
gsap_wake_t   gsap_host_next_wake(const gsap_host_t *host);

/* Reentrancy-Safe UI-Thread Event Draining */
uint32_t      gsap_host_drain_events(gsap_host_t *host, gsap_host_event_fn fn, void *user_ctx);

/* Diagnostics & Steady-State Telemetry */
void          gsap_host_get_stats(const gsap_host_t *host, gsap_host_stats_t *out_stats);

#ifdef __cplusplus
}
#endif

#endif /* GSAP_HOST_H */
