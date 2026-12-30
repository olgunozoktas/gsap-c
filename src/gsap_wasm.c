#include "../include/gsap.h"
#include "../include/gsap_verified.h"
#include "../include/gsap_extended.h"

/*
 * Zero-Runtime WebAssembly32 ABI & Hardened Bump Allocator
 * Compiled with `clang --target=wasm32 -nostdlib -O3 -flto -mnontrapping-fptoint -Wl,--stack-first`
 */

#define GSAP_WASM_MAX_ALLOC 268435440u /* 256 MiB - 16 */

#ifdef __wasm__
extern unsigned char __heap_base;
static size_t g_heap_ptr = 0;

static void ensure_heap_init(void) {
    if (g_heap_ptr == 0) {
        g_heap_ptr = ((size_t)(&__heap_base) + 15u) & ~((size_t)15u);
    }
}

GSAP_EXPORT void *wasm_alloc(uint32_t bytes) {
    ensure_heap_init();
    /* Reject oversized allocations cleanly instead of truncating! */
    if (bytes > GSAP_WASM_MAX_ALLOC) return NULL;
    uint32_t aligned = gsap_v_align16(bytes);
    if ((size_t)aligned > ((size_t)-1) - g_heap_ptr) return NULL;
    size_t needed = g_heap_ptr + (size_t)aligned;
    if (needed > (size_t)GSAP_WASM_MAX_ALLOC + 65536u) return NULL;
    size_t cur_mem_bytes = (size_t)__builtin_wasm_memory_size(0) * 65536u;
    if (needed > cur_mem_bytes) {
        size_t extra_pages = (needed - cur_mem_bytes + 65535u) / 65536u;
        if (__builtin_wasm_memory_grow(0, extra_pages) == (size_t)-1) {
            return NULL;
        }
    }
    void *ptr = (void *)g_heap_ptr;
    g_heap_ptr += (size_t)aligned;
    return ptr;
}

GSAP_EXPORT void wasm_heap_reset(void) {
    g_heap_ptr = ((size_t)(&__heap_base) + 15u) & ~((size_t)15u);
}
#endif

static gsap_engine_t *g_engine = NULL;

GSAP_EXPORT uint32_t wasm_init(
    uint32_t max_targets,
    uint32_t max_tweens,
    uint32_t max_timelines,
    uint32_t max_events
) {
#ifdef __wasm__
    wasm_heap_reset();
    size_t req = gsap_engine_required_bytes(max_targets, max_tweens, max_timelines, max_events);
    if (req == 0u || req > (size_t)GSAP_WASM_MAX_ALLOC) {
        g_engine = NULL;
        return 0u;
    }
    void *mem = wasm_alloc((uint32_t)req);
    if (!mem) {
        g_engine = NULL;
        return 0u;
    }
    g_engine = gsap_engine_init(mem, req, max_targets, max_tweens, max_timelines, max_events);
    return g_engine ? 1u : 0u;
#else
    (void)max_targets; (void)max_tweens; (void)max_timelines; (void)max_events;
    return 0u;
#endif
}

GSAP_EXPORT void wasm_reset(void) {
    gsap_engine_reset(g_engine);
}

GSAP_EXPORT uint32_t wasm_target_create(void) {
    return gsap_target_create(g_engine);
}

GSAP_EXPORT uint32_t wasm_targets_create_bulk(uint32_t count) {
    return gsap_targets_create_bulk(g_engine, count);
}

GSAP_EXPORT void wasm_target_set(uint32_t tid, uint32_t prop_id, double value) {
    gsap_target_set(g_engine, tid, prop_id, value);
}

GSAP_EXPORT double wasm_target_get(uint32_t tid, uint32_t prop_id) {
    return gsap_target_get(g_engine, tid, prop_id);
}

GSAP_EXPORT double *wasm_channels_ptr(void) {
    return g_engine ? g_engine->channels : NULL;
}

GSAP_EXPORT uint32_t wasm_max_targets(void) {
    return g_engine ? g_engine->max_targets : 0u;
}

GSAP_EXPORT uint32_t wasm_active_count(void) {
    return gsap_active_total_count(g_engine);
}

GSAP_EXPORT uint32_t wasm_tween_begin(
    uint32_t target_id,
    uint32_t timeline_handle,
    double duration,
    double delay,
    uint32_t ease_id,
    double ease_p1,
    double ease_p2,
    int32_t repeat,
    double repeat_delay,
    uint32_t yoyo,
    uint32_t overwrite,
    uint32_t cb_flags,
    uint32_t mode_flags
) {
    return gsap_tween_begin(
        g_engine, target_id, timeline_handle, duration, delay,
        ease_id, ease_p1, ease_p2, repeat, repeat_delay, yoyo, overwrite, cb_flags, mode_flags
    );
}

GSAP_EXPORT int wasm_tween_add_prop(uint32_t h, uint32_t prop_id, double from_val, double to_val) {
    return gsap_tween_add_prop(g_engine, h, prop_id, from_val, to_val);
}

GSAP_EXPORT void wasm_tween_set_snap(uint32_t h, double snap_inc) {
    gsap_tween_set_snap(g_engine, h, snap_inc);
}

GSAP_EXPORT int wasm_tween_attach_physics2d(
    uint32_t h,
    double velocity, double angle_deg,
    double acceleration, double accel_angle_deg,
    double gravity, double friction
) {
    return gsap_tween_attach_physics2d(
        g_engine, h, velocity, angle_deg, acceleration, accel_angle_deg, gravity, friction
    );
}

GSAP_EXPORT int wasm_tween_attach_motionpath(uint32_t h, uint32_t path_id, uint32_t auto_rotate) {
    return gsap_tween_attach_motionpath(g_engine, h, path_id, auto_rotate);
}

GSAP_EXPORT int wasm_tween_attach_motionpath_ex(
    uint32_t h, uint32_t path_id, uint32_t auto_rotate, double auto_rotate_offset
) {
    return gsap_tween_attach_motionpath_ex(g_engine, h, path_id, auto_rotate, auto_rotate_offset);
}

GSAP_EXPORT void wasm_tween_commit(uint32_t h, double pos_override, int has_pos) {
    gsap_tween_commit(g_engine, h, pos_override, has_pos);
}

GSAP_EXPORT uint32_t wasm_to_bulk(
    uint32_t first_target,
    uint32_t count,
    const uint32_t *prop_ids,
    const double *to_vals,
    uint32_t prop_count,
    double duration,
    double base_delay,
    uint32_t ease_id,
    double ease_p1,
    double ease_p2,
    int32_t repeat,
    uint32_t yoyo,
    uint32_t overwrite,
    double stagger_each,
    double stagger_amount,
    uint32_t stagger_from,
    uint32_t grid_rows,
    uint32_t grid_cols,
    uint32_t axis,
    uint32_t stagger_ease
) {
    gsap_stagger_t st;
    st.each = stagger_each;
    st.amount = stagger_amount;
    st.from_mode = stagger_from;
    st.from_index = 0;
    st.grid_rows = grid_rows;
    st.grid_cols = grid_cols;
    st.axis = axis;
    st.ease_id = stagger_ease;
    st.ease_p1 = 0.0;
    st.ease_p2 = 0.0;
    st.seed = 1337u;
    return gsap_to_bulk(
        g_engine, first_target, count, prop_ids, to_vals, prop_count,
        duration, base_delay, ease_id, ease_p1, ease_p2, repeat, yoyo, overwrite,
        (stagger_each != 0.0 || stagger_amount != 0.0) ? &st : NULL
    );
}

GSAP_EXPORT uint32_t wasm_to_bulk_ex(
    uint32_t first_target,
    uint32_t count,
    const uint32_t *prop_ids,
    const double *to_vals,
    uint32_t prop_count,
    double duration,
    double base_delay,
    uint32_t ease_id,
    double ease_p1,
    double ease_p2,
    int32_t repeat,
    uint32_t yoyo,
    uint32_t overwrite,
    double stagger_each,
    double stagger_amount,
    uint32_t stagger_from,
    uint32_t stagger_from_index,
    uint32_t grid_rows,
    uint32_t grid_cols,
    uint32_t axis,
    uint32_t stagger_ease,
    double stagger_ease_p1,
    double stagger_ease_p2
) {
    gsap_stagger_t st;
    st.each = stagger_each;
    st.amount = stagger_amount;
    st.from_mode = stagger_from;
    st.from_index = stagger_from_index;
    st.grid_rows = grid_rows;
    st.grid_cols = grid_cols;
    st.axis = axis;
    st.ease_id = stagger_ease;
    st.ease_p1 = stagger_ease_p1;
    st.ease_p2 = stagger_ease_p2;
    st.seed = 1337u;
    return gsap_to_bulk(
        g_engine, first_target, count, prop_ids, to_vals, prop_count,
        duration, base_delay, ease_id, ease_p1, ease_p2, repeat, yoyo, overwrite,
        (stagger_each != 0.0 || stagger_amount != 0.0) ? &st : NULL
    );
}

GSAP_EXPORT uint32_t wasm_last_bulk_handle(void) { return gsap_last_bulk_handle(g_engine); }
GSAP_EXPORT void     wasm_bulk_pause(uint32_t bh) { gsap_bulk_pause(g_engine, bh); }
GSAP_EXPORT void     wasm_bulk_play(uint32_t bh) { gsap_bulk_play(g_engine, bh); }
GSAP_EXPORT void     wasm_bulk_resume(uint32_t bh) { gsap_bulk_resume(g_engine, bh); }
GSAP_EXPORT void     wasm_bulk_reverse(uint32_t bh) { gsap_bulk_reverse(g_engine, bh); }
GSAP_EXPORT void     wasm_bulk_restart(uint32_t bh) { gsap_bulk_restart(g_engine, bh); }
GSAP_EXPORT void     wasm_bulk_seek(uint32_t bh, double t) { gsap_bulk_seek(g_engine, bh, t); }
GSAP_EXPORT void     wasm_bulk_progress(uint32_t bh, double p) { gsap_bulk_progress(g_engine, bh, p); }
GSAP_EXPORT double   wasm_bulk_get_progress(uint32_t bh) { return gsap_bulk_get_progress(g_engine, bh); }
GSAP_EXPORT int      wasm_bulk_is_active(uint32_t bh) { return gsap_bulk_is_active(g_engine, bh); }
GSAP_EXPORT void     wasm_bulk_set_timescale(uint32_t bh, double ts) { gsap_bulk_set_timescale(g_engine, bh, ts); }
GSAP_EXPORT double   wasm_bulk_get_timescale(uint32_t bh) { return gsap_bulk_get_timescale(g_engine, bh); }
GSAP_EXPORT void     wasm_bulk_set_duration(uint32_t bh, double dur) { gsap_bulk_set_duration(g_engine, bh, dur); }
GSAP_EXPORT void     wasm_bulk_set_repeat(uint32_t bh, int32_t rep) { gsap_bulk_set_repeat(g_engine, bh, rep); }
GSAP_EXPORT void     wasm_bulk_set_yoyo(uint32_t bh, uint32_t yoyo) { gsap_bulk_set_yoyo(g_engine, bh, yoyo); }
GSAP_EXPORT void     wasm_bulk_kill(uint32_t bh) { gsap_bulk_kill(g_engine, bh); }

/* Compute stagger delays directly into g_engine->stagger_scratch for JS multi-target tweens */
GSAP_EXPORT double *wasm_stagger_compute(
    uint32_t count,
    double each, double amount,
    uint32_t from_mode, uint32_t from_index,
    uint32_t grid_rows, uint32_t grid_cols,
    uint32_t axis,
    uint32_t ease_id, double ease_p1, double ease_p2
) {
    if (!g_engine || count == 0u || count > g_engine->max_targets) return NULL;
    gsap_stagger_t st;
    st.each = each;
    st.amount = amount;
    st.from_mode = from_mode;
    st.from_index = from_index;
    st.grid_rows = grid_rows;
    st.grid_cols = grid_cols;
    st.axis = axis;
    st.ease_id = ease_id;
    st.ease_p1 = ease_p1;
    st.ease_p2 = ease_p2;
    st.seed = 1337u;
    gsap_stagger_compute(&g_engine->eases, &st, count, g_engine->stagger_scratch);
    return g_engine->stagger_scratch;
}

GSAP_EXPORT uint32_t wasm_delayed_call(double delay) {
    return gsap_delayed_call(g_engine, delay);
}

GSAP_EXPORT int    wasm_tween_is_valid(uint32_t h) { return gsap_tween_is_valid(g_engine, h); }
GSAP_EXPORT int    wasm_tween_is_active(uint32_t h) { return gsap_tween_is_active(g_engine, h); }
GSAP_EXPORT void   wasm_tween_play(uint32_t h) { gsap_tween_play(g_engine, h); }
GSAP_EXPORT void   wasm_tween_pause(uint32_t h) { gsap_tween_pause(g_engine, h); }
GSAP_EXPORT void   wasm_tween_resume(uint32_t h) { gsap_tween_resume(g_engine, h); }
GSAP_EXPORT void   wasm_tween_reverse(uint32_t h) { gsap_tween_reverse(g_engine, h); }
GSAP_EXPORT void   wasm_tween_restart(uint32_t h) { gsap_tween_restart(g_engine, h); }
GSAP_EXPORT void   wasm_tween_seek(uint32_t h, double t) { gsap_tween_seek(g_engine, h, t); }
GSAP_EXPORT void   wasm_tween_progress(uint32_t h, double p) { gsap_tween_progress(g_engine, h, p); }
GSAP_EXPORT double wasm_tween_get_progress(uint32_t h) { return gsap_tween_get_progress(g_engine, h); }
GSAP_EXPORT void   wasm_tween_set_timescale(uint32_t h, double ts) { gsap_tween_set_timescale(g_engine, h, ts); }
GSAP_EXPORT double wasm_tween_get_timescale(uint32_t h) { return gsap_tween_get_timescale(g_engine, h); }
GSAP_EXPORT void   wasm_tween_set_cb_flags(uint32_t h, uint32_t cb_flags) { gsap_tween_set_cb_flags(g_engine, h, cb_flags); }
GSAP_EXPORT void   wasm_tween_set_duration(uint32_t h, double dur) { gsap_tween_set_duration(g_engine, h, dur); }
GSAP_EXPORT void   wasm_tween_set_delay(uint32_t h, double delay) { gsap_tween_set_delay(g_engine, h, delay); }
GSAP_EXPORT void   wasm_tween_set_repeat(uint32_t h, int32_t rep) { gsap_tween_set_repeat(g_engine, h, rep); }
GSAP_EXPORT void   wasm_tween_set_repeat_delay(uint32_t h, double rdelay) { gsap_tween_set_repeat_delay(g_engine, h, rdelay); }
GSAP_EXPORT void   wasm_tween_set_yoyo(uint32_t h, uint32_t yoyo) { gsap_tween_set_yoyo(g_engine, h, yoyo); }
GSAP_EXPORT void   wasm_tween_set_start_time(uint32_t h, double start_time) { gsap_tween_set_start_time(g_engine, h, start_time); }
GSAP_EXPORT void   wasm_tween_kill(uint32_t h) { gsap_tween_kill(g_engine, h); }
GSAP_EXPORT void   wasm_kill_tweens_of(uint32_t tid, uint32_t prop_mask) {
    gsap_kill_tweens_of(g_engine, tid, (uint16_t)prop_mask);
}
GSAP_EXPORT int wasm_tween_reparent(uint32_t tw_h, uint32_t parent_tl_h, double pos, int has_pos) {
    return gsap_tween_reparent(g_engine, tw_h, parent_tl_h, pos, has_pos);
}

/* Timelines */
GSAP_EXPORT uint32_t wasm_timeline_create(
    uint32_t parent_h, double delay, int32_t repeat, double repeat_delay,
    uint32_t yoyo, uint32_t paused, uint32_t cb_flags
) {
    return gsap_timeline_create(g_engine, parent_h, delay, repeat, repeat_delay, yoyo, paused, cb_flags);
}
GSAP_EXPORT int wasm_timeline_add_label(uint32_t tl_h, const char *name, double t) {
    return gsap_timeline_add_label(g_engine, tl_h, name, t);
}
GSAP_EXPORT double wasm_timeline_get_label(uint32_t tl_h, const char *name) {
    return gsap_timeline_get_label(g_engine, tl_h, name);
}
GSAP_EXPORT double wasm_timeline_duration(uint32_t tl_h) {
    return gsap_timeline_duration(g_engine, tl_h);
}
GSAP_EXPORT double wasm_timeline_get_time(uint32_t tl_h) {
    return gsap_timeline_get_time(g_engine, tl_h);
}
GSAP_EXPORT int    wasm_timeline_is_active(uint32_t tl_h) { return gsap_timeline_is_active(g_engine, tl_h); }
GSAP_EXPORT void   wasm_timeline_set_cb_flags(uint32_t tl_h, uint32_t cb_flags) { gsap_timeline_set_cb_flags(g_engine, tl_h, cb_flags); }
GSAP_EXPORT void   wasm_timeline_set_delay(uint32_t tl_h, double delay) { gsap_timeline_set_delay(g_engine, tl_h, delay); }
GSAP_EXPORT void   wasm_timeline_set_repeat(uint32_t tl_h, int32_t rep) { gsap_timeline_set_repeat(g_engine, tl_h, rep); }
GSAP_EXPORT void   wasm_timeline_set_repeat_delay(uint32_t tl_h, double rdelay) { gsap_timeline_set_repeat_delay(g_engine, tl_h, rdelay); }
GSAP_EXPORT void   wasm_timeline_set_yoyo(uint32_t tl_h, uint32_t yoyo) { gsap_timeline_set_yoyo(g_engine, tl_h, yoyo); }
GSAP_EXPORT void   wasm_timeline_set_start_time(uint32_t tl_h, double start_time) { gsap_timeline_set_start_time(g_engine, tl_h, start_time); }
GSAP_EXPORT void   wasm_timeline_play(uint32_t tl_h) { gsap_timeline_play(g_engine, tl_h); }
GSAP_EXPORT void   wasm_timeline_pause(uint32_t tl_h) { gsap_timeline_pause(g_engine, tl_h); }
GSAP_EXPORT void   wasm_timeline_resume(uint32_t tl_h) { gsap_timeline_resume(g_engine, tl_h); }
GSAP_EXPORT void   wasm_timeline_reverse(uint32_t tl_h) { gsap_timeline_reverse(g_engine, tl_h); }
GSAP_EXPORT void   wasm_timeline_restart(uint32_t tl_h) { gsap_timeline_restart(g_engine, tl_h); }
GSAP_EXPORT void   wasm_timeline_seek(uint32_t tl_h, double t) { gsap_timeline_seek(g_engine, tl_h, t); }
GSAP_EXPORT void   wasm_timeline_progress(uint32_t tl_h, double p) { gsap_timeline_progress(g_engine, tl_h, p); }
GSAP_EXPORT double wasm_timeline_get_progress(uint32_t tl_h) { return gsap_timeline_get_progress(g_engine, tl_h); }
GSAP_EXPORT void   wasm_timeline_set_timescale(uint32_t tl_h, double ts) { gsap_timeline_set_timescale(g_engine, tl_h, ts); }
GSAP_EXPORT double wasm_timeline_get_timescale(uint32_t tl_h) { return gsap_timeline_get_timescale(g_engine, tl_h); }
GSAP_EXPORT int    wasm_timeline_reparent(uint32_t child_h, uint32_t parent_h, double pos, int has_pos) {
    return gsap_timeline_reparent(g_engine, child_h, parent_h, pos, has_pos);
}
GSAP_EXPORT void   wasm_timeline_kill(uint32_t tl_h) { gsap_timeline_kill(g_engine, tl_h); }

/* CustomEase & MotionPath registration */
GSAP_EXPORT uint32_t wasm_register_ease_svg(const char *svg_path) {
    return g_engine ? gsap_ease_register_svg(&g_engine->eases, svg_path) : 0u;
}
GSAP_EXPORT uint32_t wasm_register_ease_cubic(const double *pts, uint32_t seg_count) {
    return g_engine ? gsap_ease_register_cubic(&g_engine->eases, pts, seg_count) : 0u;
}
GSAP_EXPORT uint32_t wasm_register_ease_lut(const double *lut_257) {
    return g_engine ? gsap_ease_register_lut(&g_engine->eases, lut_257) : 0u;
}
GSAP_EXPORT uint32_t wasm_update_ease_lut(uint32_t existing_id, const double *lut_257) {
    return g_engine ? gsap_ease_update_lut(&g_engine->eases, existing_id, lut_257) : 0u;
}
GSAP_EXPORT uint32_t wasm_update_ease_svg(uint32_t existing_id, const char *svg_path) {
    return g_engine ? gsap_ease_update_svg(&g_engine->eases, existing_id, svg_path) : 0u;
}
GSAP_EXPORT double wasm_ease_eval(uint32_t ease_id, double p, double p1, double p2) {
    return g_engine ? gsap_ease_eval(&g_engine->eases, ease_id, p, p1, p2) : p;
}
GSAP_EXPORT uint32_t wasm_register_motionpath(const double *cubic_pts, uint32_t seg_count) {
    return g_engine ? gsap_motionpath_register(&g_engine->paths, cubic_pts, seg_count) : 0u;
}

/* Extended plugin scratch & pooled inertia plans (64 concurrent plans — zero clobbering!) */
#define GSAP_MAX_INERTIA_PLANS 64u
static double g_ext_scratch[16];
static gsap_inertia_plan_t g_inertia_plans[GSAP_MAX_INERTIA_PLANS];
static uint32_t g_inertia_cursor = 0;

GSAP_EXPORT double *wasm_ext_scratch_ptr(void) { return g_ext_scratch; }

GSAP_EXPORT void wasm_motionpath_eval(uint32_t path_id, double progress) {
    g_ext_scratch[0] = 0.0;
    g_ext_scratch[1] = 0.0;
    g_ext_scratch[2] = 0.0;
    if (g_engine) {
        gsap_motionpath_eval(&g_engine->paths, path_id, progress,
                             &g_ext_scratch[0], &g_ext_scratch[1], &g_ext_scratch[2]);
    }
}

/* Frame Tick & Zero-Copy Buffer Access */
GSAP_EXPORT void wasm_set_track_dirty(uint32_t enabled) {
    gsap_set_track_dirty(g_engine, enabled);
}
GSAP_EXPORT void wasm_clear_frame_buffers(void) {
    gsap_clear_frame_buffers(g_engine);
}
GSAP_EXPORT uint32_t wasm_tick(double dt) {
    return gsap_tick(g_engine, dt);
}
GSAP_EXPORT uint32_t wasm_dirty_count(void) { return gsap_dirty_count(g_engine); }
GSAP_EXPORT const uint32_t *wasm_dirty_list_ptr(void) { return gsap_dirty_list_ptr(g_engine); }
GSAP_EXPORT const uint16_t *wasm_dirty_mask_ptr(void) { return gsap_dirty_mask_ptr(g_engine); }
GSAP_EXPORT uint32_t wasm_event_count(void) { return gsap_event_count(g_engine); }
GSAP_EXPORT const gsap_event_t *wasm_events_ptr(void) { return gsap_events_ptr(g_engine); }

/* 2D/3D Matrix computation into engine scratch buffer */
GSAP_EXPORT double *wasm_matrix_scratch_ptr(void) {
    return g_engine ? g_engine->matrix_scratch : NULL;
}
GSAP_EXPORT void wasm_compute_matrix2d(uint32_t tid) {
    if (g_engine) gsap_target_matrix2d(g_engine, tid, g_engine->matrix_scratch);
}
GSAP_EXPORT void wasm_compute_matrix3d(uint32_t tid) {
    if (g_engine) gsap_target_matrix3d(g_engine, tid, g_engine->matrix_scratch);
}

/* MorphSVG exports */
GSAP_EXPORT uint32_t wasm_morph_create(const char *from_svg, const char *to_svg, int auto_align) {
    return g_engine ? gsap_morph_create(&g_engine->morphs, from_svg, to_svg, auto_align) : 0u;
}
GSAP_EXPORT int wasm_tween_attach_morphsvg(uint32_t h, uint32_t morph_id) {
    return gsap_tween_attach_morphsvg(g_engine, h, morph_id);
}
GSAP_EXPORT uint32_t wasm_morph_eval(uint32_t morph_id, double ratio) {
    return g_engine ? gsap_morph_eval(&g_engine->morphs, morph_id, ratio) : 0u;
}
GSAP_EXPORT uint32_t wasm_morph_to_svg(uint32_t morph_id, double ratio, char *out_buf, uint32_t buf_cap) {
    return g_engine ? gsap_morph_to_svg(&g_engine->morphs, morph_id, ratio, out_buf, buf_cap) : 0u;
}
GSAP_EXPORT const double *wasm_morph_out_ptr(uint32_t morph_id) {
    return g_engine ? gsap_morph_out_ptr(&g_engine->morphs, morph_id) : NULL;
}
GSAP_EXPORT uint32_t wasm_morph_seg_count(uint32_t morph_id) {
    return g_engine ? gsap_morph_seg_count(&g_engine->morphs, morph_id) : 0u;
}
GSAP_EXPORT uint32_t wasm_morph_is_closed(uint32_t morph_id) {
    return g_engine ? (uint32_t)gsap_morph_is_closed(&g_engine->morphs, morph_id) : 0u;
}

/* ScrollTrigger exports (validated generational handles!) */
GSAP_EXPORT uint32_t wasm_scrolltrigger_create(
    uint32_t anim_handle, uint32_t is_timeline,
    double start_px, double end_px,
    double scrub, double snap_inc, uint32_t pin_enabled,
    uint32_t a0, uint32_t a1, uint32_t a2, uint32_t a3
) {
    if (!g_engine) return 0u;
    uint8_t acts[4] = { (uint8_t)a0, (uint8_t)a1, (uint8_t)a2, (uint8_t)a3 };
    return gsap_scrolltrigger_create(
        &g_engine->scrolls, anim_handle, (uint8_t)is_timeline,
        start_px, end_px, scrub, snap_inc, (uint8_t)pin_enabled, acts
    );
}
GSAP_EXPORT void wasm_scrolltrigger_set_bounds(uint32_t id, double start_px, double end_px) {
    if (g_engine) gsap_scrolltrigger_set_bounds(&g_engine->scrolls, id, start_px, end_px);
}
GSAP_EXPORT void wasm_scrolltrigger_set_custom_axis(uint32_t id, uint32_t enabled) {
    if (g_engine) gsap_scrolltrigger_set_custom_axis(&g_engine->scrolls, id, enabled ? 1u : 0u);
}
GSAP_EXPORT void wasm_scrolltrigger_kill(uint32_t id) {
    if (g_engine) gsap_scrolltrigger_kill(&g_engine->scrolls, id);
}
GSAP_EXPORT uint32_t wasm_scroll_update_all(double scroll_y, double dt) {
    return g_engine ? gsap_scroll_update_all(g_engine, &g_engine->scrolls, scroll_y, dt) : 0u;
}
GSAP_EXPORT uint32_t wasm_scrolltrigger_update_one(uint32_t id, double scroll_pos, double dt) {
    return g_engine ? gsap_scrolltrigger_update_one(g_engine, &g_engine->scrolls, id, scroll_pos, dt) : 0u;
}
GSAP_EXPORT double wasm_scrolltrigger_progress(uint32_t id) {
    const gsap_scrolltrigger_t *st = g_engine ? gsap_scrolltrigger_resolve(&g_engine->scrolls, id) : NULL;
    return st ? (st->scrub >= 0.0 ? st->smooth_progress : st->progress) : 0.0;
}
GSAP_EXPORT uint32_t wasm_scrolltrigger_zone(uint32_t id) {
    const gsap_scrolltrigger_t *st = g_engine ? gsap_scrolltrigger_resolve(&g_engine->scrolls, id) : NULL;
    return st ? st->zone : 0u;
}
GSAP_EXPORT uint32_t wasm_scrolltrigger_pin_active(uint32_t id) {
    const gsap_scrolltrigger_t *st = g_engine ? gsap_scrolltrigger_resolve(&g_engine->scrolls, id) : NULL;
    return st ? st->pin_active : 0u;
}
GSAP_EXPORT uint32_t wasm_scrolltrigger_last_event(uint32_t id) {
    const gsap_scrolltrigger_t *st = g_engine ? gsap_scrolltrigger_resolve(&g_engine->scrolls, id) : NULL;
    return st ? st->last_event : 0u;
}
GSAP_EXPORT uint32_t wasm_scrolltrigger_event_mask(uint32_t id) {
    const gsap_scrolltrigger_t *st = g_engine ? gsap_scrolltrigger_resolve(&g_engine->scrolls, id) : NULL;
    return st ? st->event_mask : 0u;
}
GSAP_EXPORT int32_t wasm_scrolltrigger_direction(uint32_t id) {
    const gsap_scrolltrigger_t *st = g_engine ? gsap_scrolltrigger_resolve(&g_engine->scrolls, id) : NULL;
    return st ? (int32_t)st->direction : 1;
}
GSAP_EXPORT uint32_t wasm_has_simd(void) {
#ifdef __wasm_simd128__
    return 1u;
#else
    return 0u;
#endif
}

/* Extended plugin math exports */
GSAP_EXPORT double wasm_physics_prop_eval(double start, double velocity, double accel, double friction, double t) {
    return gsap_physics_prop_eval(start, velocity, accel, friction, t);
}

GSAP_EXPORT void wasm_drawsvg_compute(double total_len, double start_frac, double end_frac) {
    gsap_drawsvg_compute(total_len, start_frac, end_frac, &g_ext_scratch[0], &g_ext_scratch[1], &g_ext_scratch[2]);
}

GSAP_EXPORT uint32_t wasm_inertia_create(
    double start_val, double velocity, double resistance,
    double min_bound, double max_bound, int has_bounds,
    double min_dur, double max_dur, double snap_inc
) {
    uint32_t idx = g_inertia_cursor % GSAP_MAX_INERTIA_PLANS;
    g_inertia_cursor++;
    gsap_inertia_plan(start_val, velocity, resistance, min_bound, max_bound, has_bounds,
                      min_dur, max_dur, snap_inc, &g_inertia_plans[idx]);
    g_ext_scratch[0] = g_inertia_plans[idx].duration;
    g_ext_scratch[1] = g_inertia_plans[idx].end_val;
    return idx + 1u; /* 1-based plan handle */
}

GSAP_EXPORT double wasm_inertia_eval_handle(uint32_t handle, double t) {
    if (handle == 0u || handle > GSAP_MAX_INERTIA_PLANS) return 0.0;
    return gsap_inertia_eval(&g_inertia_plans[handle - 1u], t);
}

GSAP_EXPORT double wasm_inertia_plan_and_duration(
    double start_val, double velocity, double resistance,
    double min_bound, double max_bound, int has_bounds,
    double min_dur, double max_dur, double snap_inc
) {
    gsap_inertia_plan(start_val, velocity, resistance, min_bound, max_bound, has_bounds,
                      min_dur, max_dur, snap_inc, &g_inertia_plans[0]);
    g_ext_scratch[0] = g_inertia_plans[0].duration;
    g_ext_scratch[1] = g_inertia_plans[0].end_val;
    return g_inertia_plans[0].duration;
}

GSAP_EXPORT double wasm_inertia_eval(double t) {
    return gsap_inertia_eval(&g_inertia_plans[0], t);
}

GSAP_EXPORT double wasm_ease_expo_scale(double start_scale, double end_scale, double p) {
    return gsap_ease_expo_scale(start_scale, end_scale, p);
}
GSAP_EXPORT double wasm_ease_custom_bounce(double strength, double p) {
    return gsap_ease_custom_bounce(strength, p);
}
GSAP_EXPORT double wasm_ease_custom_bounce_squash(double strength, double squash, double p) {
    return gsap_ease_custom_bounce_squash(strength, squash, p);
}
GSAP_EXPORT double wasm_ease_custom_wiggle(double wiggles, uint32_t wiggle_type, double p) {
    return gsap_ease_custom_wiggle(wiggles, wiggle_type, p);
}
GSAP_EXPORT double wasm_smooth_scroll_step(double current, double target, double smooth_sec, double dt) {
    return gsap_smooth_scroll_step(current, target, smooth_sec, dt);
}
GSAP_EXPORT uint32_t wasm_scramble_reveal_count(uint32_t text_len, double progress, double reveal_delay, int rtl) {
    return gsap_scramble_reveal_count(text_len, progress, reveal_delay, rtl);
}
GSAP_EXPORT double wasm_util_clamp(double lo, double hi, double v) { return gsap_util_clamp(lo, hi, v); }
GSAP_EXPORT double wasm_util_normalize(double lo, double hi, double v) { return gsap_util_normalize(lo, hi, v); }
GSAP_EXPORT double wasm_util_map_range(double ilo, double ihi, double olo, double ohi, double v) {
    return gsap_util_map_range(ilo, ihi, olo, ohi, v);
}
GSAP_EXPORT double wasm_util_wrap(double lo, double hi, double v) { return gsap_util_wrap(lo, hi, v); }
GSAP_EXPORT double wasm_util_wrap_yoyo(double lo, double hi, double v) { return gsap_util_wrap_yoyo(lo, hi, v); }
GSAP_EXPORT double wasm_util_interpolate(double a, double b, double p) { return gsap_util_interpolate(a, b, p); }

/* Analytical Spring Physics WASM exports */
GSAP_EXPORT double wasm_spring_eval(double t, double stiffness, double damping, double mass, double v0) {
    double val = 0.0, vel = 0.0;
    gsap_spring_eval(t, stiffness, damping, mass, v0, &val, &vel);
    g_ext_scratch[0] = val;
    g_ext_scratch[1] = vel;
    return val;
}
GSAP_EXPORT double wasm_spring_settle_time(double stiffness, double damping, double mass, double v0, double precision) {
    return gsap_spring_settle_time(stiffness, damping, mass, v0, precision);
}

