/*
 * GSAP-C Native C11/C23 GPUI Headless Host Harness & Conformance/Budget Suite
 *
 * Demonstrates and verifies all Section 7 native UI host requirements without
 * any browser, JavaScript runtime, or WebAssembly runtime:
 *   1. Button hover (compositor-only, 0 layout invalidations)
 *   2. Interrupted sidebar transition (smooth mid-flight retargeting)
 *   3. Virtualized list with recycled rows (view_id reuse + generation protection)
 *   4. Multi-window progress indicator (60Hz + 120Hz deduplicated monotonic clock)
 *   5. Adversarial lifecycle tests: unbind during callback, stale handle rejection,
 *      canceled deadline -> IDLE, acknowledge preserving mid-dispatch writes,
 *      reduced-motion completion, independent engines, queue exhaustion,
 *      caller-owned arena, and 10,000-cycle leak/allocation audit.
 *   6. 60 / 120 / 144 / 240 Hz frame budget report at 1, 100, 1,000, 10,000 bindings.
 *
 * NOTE: Real GPUI rendering integration is pending the C GPUI checkout; this
 * harness exercises the production gsap_host ABI against a deterministic
 * headless view-tree & scheduler simulator.
 */

#define _POSIX_C_SOURCE 200809L
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include <math.h>
#include <time.h>

#include "gsap_host.h"

#define NS_PER_MS 1000000ULL
#define NS_PER_SEC 1000000000ULL

static int g_pass = 0;
static int g_fail = 0;

#define CHECK(cond, msg) do { \
    if (cond) { g_pass++; } \
    else { g_fail++; fprintf(stderr, "FAIL [%s:%d]: %s\n", __FILE__, __LINE__, msg); } \
} while (0)

#define CHECK_NEAR(a, b, eps, msg) CHECK(fabs((double)(a) - (double)(b)) <= (eps), msg)

/* ============================================================================
 * Counting Allocator (verifies zero steady-state allocations after init)
 * ========================================================================== */
typedef struct {
    uint64_t alloc_calls;
    uint64_t free_calls;
    size_t   live_bytes;
    size_t   peak_bytes;
} alloc_tracker_t;

static void *tracked_alloc(void *ctx, size_t size, size_t align) {
    alloc_tracker_t *tr = (alloc_tracker_t *)ctx;
    size_t a = align < sizeof(void *) ? sizeof(void *) : align;
    size_t padded = (size + a - 1u) & ~(a - 1u);
    void *p = NULL;
    if (posix_memalign(&p, a, padded) != 0) return NULL;
    tr->alloc_calls++;
    tr->live_bytes += size;
    if (tr->live_bytes > tr->peak_bytes) tr->peak_bytes = tr->live_bytes;
    return p;
}

static void tracked_free(void *ctx, void *ptr, size_t size) {
    alloc_tracker_t *tr = (alloc_tracker_t *)ctx;
    if (!ptr) return;
    tr->free_calls++;
    tr->live_bytes = (tr->live_bytes >= size) ? (tr->live_bytes - size) : 0;
    free(ptr);
}

/* ============================================================================
 * Headless GPUI View Registry & Frame Scheduler Simulator
 * ========================================================================== */
typedef struct {
    uint64_t view_id;
    uint32_t generation;
    bool     alive;
    double   x, y, scale_x, scale_y, rotation, opacity, width, height;
    uint64_t composite_hits;
    uint64_t paint_hits;
    uint64_t layout_hits;
} sim_view_t;

typedef struct {
    sim_view_t *views;
    uint32_t    cap;
    uint64_t    now_ns;
    uint64_t    total_composite;
    uint64_t    total_paint;
    uint64_t    total_layout;
    uint64_t    stale_dropped;
    uint64_t    wake_notifications;
    gsap_wake_t last_wake;
    bool        has_wake;
} sim_gpui_t;

static void sim_wake_cb(void *ctx, gsap_wake_t w) {
    sim_gpui_t *ui = (sim_gpui_t *)ctx;
    ui->wake_notifications++;
    ui->last_wake = w;
    ui->has_wake = true;
}

static void sim_apply_changes(sim_gpui_t *ui, gsap_host_t *host) {
    gsap_change_span_t span;
    if (gsap_host_read_changes(host, &span) != GSAP_STATUS_OK) return;
    for (uint32_t i = 0; i < span.count; i++) {
        const gsap_host_change_t *c = &span.items[i];
        if (c->view_id >= ui->cap) { ui->stale_dropped++; continue; }
        sim_view_t *v = &ui->views[c->view_id];
        if (!v->alive || v->generation != c->view_gen) {
            ui->stale_dropped++;
            continue;
        }
        if (c->prop_mask & (1u << GSAP_PROP_X))        v->x        = c->values[GSAP_PROP_X];
        if (c->prop_mask & (1u << GSAP_PROP_Y))        v->y        = c->values[GSAP_PROP_Y];
        if (c->prop_mask & (1u << GSAP_PROP_SCALE_X))  v->scale_x  = c->values[GSAP_PROP_SCALE_X];
        if (c->prop_mask & (1u << GSAP_PROP_SCALE_Y))  v->scale_y  = c->values[GSAP_PROP_SCALE_Y];
        if (c->prop_mask & (1u << GSAP_PROP_ROTATION)) v->rotation = c->values[GSAP_PROP_ROTATION];
        if (c->prop_mask & (1u << GSAP_PROP_OPACITY))  v->opacity  = c->values[GSAP_PROP_OPACITY];
        if (c->prop_mask & (1u << GSAP_PROP_WIDTH))    v->width    = c->values[GSAP_PROP_WIDTH];
        if (c->prop_mask & (1u << GSAP_PROP_HEIGHT))   v->height   = c->values[GSAP_PROP_HEIGHT];

        if (c->damage_flags & GSAP_DAMAGE_COMPOSITE) { v->composite_hits++; ui->total_composite++; }
        if (c->damage_flags & GSAP_DAMAGE_PAINT)     { v->paint_hits++;     ui->total_paint++; }
        if (c->damage_flags & GSAP_DAMAGE_LAYOUT)    { v->layout_hits++;    ui->total_layout++; }
    }
    gsap_host_acknowledge(host, span.change_gen);
}

static gsap_anim_desc_t make_desc_1(uint32_t prop, double to_val, uint64_t dur_ms, uint32_t ease) {
    gsap_anim_desc_t d;
    memset(&d, 0, sizeof(d));
    d.struct_size = sizeof(d);
    d.prop_count = 1;
    d.prop_ids[0] = prop;
    d.to_vals[0] = to_val;
    d.ease_id = ease;
    d.duration_ns = dur_ms * NS_PER_MS;
    d.overwrite = GSAP_OVERWRITE_AUTO;
    return d;
}

/* ============================================================================
 * 1. Button Hover (compositor-only, 0 layout passes)
 * ========================================================================== */
static void test_button_hover(void) {
    sim_view_t views[4] = {0};
    views[1] = (sim_view_t){ .view_id = 1, .generation = 1, .alive = true, .scale_x = 1.0, .scale_y = 1.0, .opacity = 0.85 };
    sim_gpui_t ui = { .views = views, .cap = 4, .now_ns = 10 * NS_PER_MS };

    alloc_tracker_t tr = {0};
    gsap_host_config_t cfg = gsap_host_default_config();
    cfg.max_bindings = 16; cfg.max_anims = 32;
    cfg.alloc_fn = tracked_alloc; cfg.free_fn = tracked_free; cfg.alloc_ctx = &tr;
    cfg.wake_fn = sim_wake_cb; cfg.wake_ctx = &ui;

    gsap_host_t *host = NULL;
    CHECK(gsap_host_create(&cfg, &host) == GSAP_STATUS_OK, "hover: create host");
    uint64_t allocs_after_init = tr.alloc_calls;

    gsap_binding_t btn = 0;
    double init[GSAP_PROP_COUNT] = {0};
    init[GSAP_PROP_SCALE_X] = 1.0; init[GSAP_PROP_SCALE_Y] = 1.0; init[GSAP_PROP_OPACITY] = 0.85;
    CHECK(gsap_host_bind(host, (gsap_view_ref_t){1, 1, 0}, init, &btn) == GSAP_STATUS_OK, "hover: bind button");

    gsap_anim_desc_t d = {0};
    d.struct_size = sizeof(d);
    d.prop_count = 3;
    d.prop_ids[0] = GSAP_PROP_SCALE_X; d.to_vals[0] = 1.08;
    d.prop_ids[1] = GSAP_PROP_SCALE_Y; d.to_vals[1] = 1.08;
    d.prop_ids[2] = GSAP_PROP_OPACITY; d.to_vals[2] = 1.0;
    d.ease_id = GSAP_EASE_POWER2_OUT;
    d.duration_ns = 150 * NS_PER_MS;
    d.overwrite = GSAP_OVERWRITE_AUTO;

    gsap_anim_t anim = 0;
    CHECK(gsap_host_animate(host, btn, &d, &anim) == GSAP_STATUS_OK, "hover: animate");
    CHECK(gsap_host_next_wake(host).kind == GSAP_WAKE_IMMEDIATE, "hover: immediate wake");

    for (int f = 0; f < 12; f++) {
        ui.now_ns += 16666667ULL;
        CHECK(gsap_host_advance(host, ui.now_ns) == GSAP_STATUS_OK, "hover: advance");
        sim_apply_changes(&ui, host);
    }
    CHECK_NEAR(views[1].scale_x, 1.08, 1e-6, "hover: final scale_x == 1.08");
    CHECK_NEAR(views[1].opacity, 1.0,  1e-6, "hover: final opacity == 1.0");
    CHECK(ui.total_layout == 0, "hover: zero layout invalidations for compositor props");
    CHECK(ui.total_composite > 0, "hover: composite hits recorded");
    CHECK(gsap_host_next_wake(host).kind == GSAP_WAKE_IDLE, "hover: sleeps IDLE after completion");
    CHECK(tr.alloc_calls == allocs_after_init, "hover: ZERO steady-state heap allocations");

    gsap_host_destroy(host);
    CHECK(tr.live_bytes == 0, "hover: all memory freed cleanly");
}

/* ============================================================================
 * 2. Interrupted Sidebar Transition (smooth mid-flight retargeting)
 * ========================================================================== */
static void test_interrupted_sidebar(void) {
    sim_view_t views[4] = {0};
    views[2] = (sim_view_t){ .view_id = 2, .generation = 1, .alive = true, .x = -280.0 };
    sim_gpui_t ui = { .views = views, .cap = 4, .now_ns = 0 };

    gsap_host_config_t cfg = gsap_host_default_config();
    cfg.max_bindings = 16; cfg.max_anims = 32;
    gsap_host_t *host = NULL;
    CHECK(gsap_host_create(&cfg, &host) == GSAP_STATUS_OK, "sidebar: create");

    double init[GSAP_PROP_COUNT] = {0};
    init[GSAP_PROP_X] = -280.0; init[GSAP_PROP_SCALE_X] = 1.0; init[GSAP_PROP_SCALE_Y] = 1.0; init[GSAP_PROP_OPACITY] = 1.0;
    gsap_binding_t sb = 0;
    CHECK(gsap_host_bind(host, (gsap_view_ref_t){2, 1, 0}, init, &sb) == GSAP_STATUS_OK, "sidebar: bind");

    /* Open sidebar (-280 -> 0 over 200ms) */
    gsap_anim_desc_t open_d = make_desc_1(GSAP_PROP_X, 0.0, 200, GSAP_EASE_POWER2_OUT);
    gsap_anim_t a1 = 0;
    CHECK(gsap_host_animate(host, sb, &open_d, &a1) == GSAP_STATUS_OK, "sidebar: open");

    /* Advance 100ms (halfway open) */
    gsap_host_advance(host, 100 * NS_PER_MS);
    sim_apply_changes(&ui, host);
    double mid_x = views[2].x;
    CHECK(mid_x > -200.0 && mid_x < -10.0, "sidebar: partway open at 100ms");

    /* User interrupts & closes sidebar smoothly back to -280 */
    gsap_anim_desc_t close_d = make_desc_1(GSAP_PROP_X, -280.0, 200, GSAP_EASE_POWER2_OUT);
    gsap_anim_t a2 = 0;
    CHECK(gsap_host_retarget(host, sb, &close_d, &a2) == GSAP_STATUS_OK, "sidebar: retarget close");

    /* First step after retarget must move monotonically from mid_x toward -280 (no snap to 0!) */
    gsap_host_advance(host, 116 * NS_PER_MS);
    sim_apply_changes(&ui, host);
    CHECK(views[2].x < mid_x && views[2].x > -280.0, "sidebar: continuous retarget without snap");

    /* Finish closing */
    for (int i = 0; i < 15; i++) {
        gsap_host_advance(host, (132 + (uint64_t)i * 16) * NS_PER_MS);
        sim_apply_changes(&ui, host);
    }
    CHECK_NEAR(views[2].x, -280.0, 1e-6, "sidebar: closed cleanly to -280");
    CHECK(ui.total_layout == 0, "sidebar: 0 layout passes");
    gsap_host_destroy(host);
}

/* ============================================================================
 * 3. Virtualized List with Recycled Rows (view_id reuse + generation guard)
 * ========================================================================== */
static void test_virtualized_recycled_list(void) {
    sim_view_t views[8] = {0};
    views[3] = (sim_view_t){ .view_id = 3, .generation = 1, .alive = true, .opacity = 0.0 };
    sim_gpui_t ui = { .views = views, .cap = 8, .now_ns = 0 };

    gsap_host_config_t cfg = gsap_host_default_config();
    cfg.max_bindings = 16; cfg.max_anims = 32;
    gsap_host_t *host = NULL;
    CHECK(gsap_host_create(&cfg, &host) == GSAP_STATUS_OK, "vlist: create");

    double init0[GSAP_PROP_COUNT] = {0};
    init0[GSAP_PROP_SCALE_X] = 1.0; init0[GSAP_PROP_SCALE_Y] = 1.0; init0[GSAP_PROP_OPACITY] = 0.0;
    gsap_binding_t row_gen1 = 0;
    CHECK(gsap_host_bind(host, (gsap_view_ref_t){3, 1, 0}, init0, &row_gen1) == GSAP_STATUS_OK, "vlist: bind gen1");

    gsap_anim_desc_t fade = make_desc_1(GSAP_PROP_OPACITY, 1.0, 300, GSAP_EASE_NONE);
    gsap_anim_t a1 = 0;
    CHECK(gsap_host_animate(host, row_gen1, &fade, &a1) == GSAP_STATUS_OK, "vlist: fade gen1");

    /* Step once, then recycle view_id=3 into generation=2 BEFORE applying/acknowledging */
    gsap_host_advance(host, 50 * NS_PER_MS);
    views[3].generation = 2;
    views[3].opacity = 0.5; /* fresh recycled row value */
    sim_apply_changes(&ui, host); /* gen1 change MUST be rejected by view_gen check! */
    CHECK_NEAR(views[3].opacity, 0.5, 1e-9, "vlist: gen1 change rejected after recycle");
    CHECK(ui.stale_dropped == 1, "vlist: stale write counted as dropped");

    /* Unbind old gen1, rebind same view_id=3 as gen2 */
    CHECK(gsap_host_unbind_view(host, 3, 1) == 1, "vlist: unbind old view_id=3 gen=1");
    CHECK(!gsap_host_binding_is_valid(host, row_gen1), "vlist: old binding invalid");
    CHECK(gsap_host_set_prop(host, row_gen1, GSAP_PROP_OPACITY, 0.0) == GSAP_STATUS_STALE_HANDLE,
          "vlist: stale binding returns STALE_HANDLE");

    double init1[GSAP_PROP_COUNT] = {0};
    init1[GSAP_PROP_SCALE_X] = 1.0; init1[GSAP_PROP_SCALE_Y] = 1.0; init1[GSAP_PROP_OPACITY] = 0.5;
    gsap_binding_t row_gen2 = 0;
    CHECK(gsap_host_bind(host, (gsap_view_ref_t){3, 2, 0}, init1, &row_gen2) == GSAP_STATUS_OK, "vlist: bind gen2");
    CHECK(row_gen2 != row_gen1, "vlist: reused slot got distinct generational handle");

    gsap_anim_desc_t fade2 = make_desc_1(GSAP_PROP_OPACITY, 0.9, 100, GSAP_EASE_NONE);
    gsap_anim_t a2 = 0;
    CHECK(gsap_host_animate(host, row_gen2, &fade2, &a2) == GSAP_STATUS_OK, "vlist: animate gen2");
    gsap_host_advance(host, 150 * NS_PER_MS);
    sim_apply_changes(&ui, host);
    CHECK_NEAR(views[3].opacity, 0.9, 1e-6, "vlist: recycled gen2 animated cleanly");

    gsap_host_destroy(host);
}

/* ============================================================================
 * 4. Multi-Window Progress Indicator (60Hz + 120Hz deduplicated clock)
 * ========================================================================== */
static void test_multi_window_progress(void) {
    sim_view_t views[4] = {0};
    views[0] = (sim_view_t){ .view_id = 0, .generation = 1, .alive = true, .width = 0.0 };
    views[1] = (sim_view_t){ .view_id = 1, .generation = 1, .alive = true, .width = 0.0 };
    sim_gpui_t ui = { .views = views, .cap = 4, .now_ns = 0 };

    gsap_host_config_t cfg = gsap_host_default_config();
    cfg.max_bindings = 16; cfg.max_anims = 32;
    gsap_host_t *host = NULL;
    CHECK(gsap_host_create(&cfg, &host) == GSAP_STATUS_OK, "multiwin: create");

    gsap_binding_t b0 = 0, b1 = 0;
    CHECK(gsap_host_bind(host, (gsap_view_ref_t){0, 1, 0}, NULL, &b0) == GSAP_STATUS_OK, "multiwin: bind win0");
    CHECK(gsap_host_bind(host, (gsap_view_ref_t){1, 1, 0}, NULL, &b1) == GSAP_STATUS_OK, "multiwin: bind win1");

    gsap_anim_desc_t d = make_desc_1(GSAP_PROP_WIDTH, 400.0, 1000, GSAP_EASE_NONE);
    gsap_anim_t a0 = 0, a1 = 0;
    CHECK(gsap_host_animate(host, b0, &d, &a0) == GSAP_STATUS_OK, "multiwin: anim win0");
    CHECK(gsap_host_animate(host, b1, &d, &a1) == GSAP_STATUS_OK, "multiwin: anim win1");

    /* Window 1 refreshes at 120Hz (8.33ms), Window 0 at 60Hz (16.67ms) — same timestamp & out-of-order clock! */
    for (uint64_t ms = 10; ms <= 500; ms += 10) {
        CHECK(gsap_host_advance(host, ms * NS_PER_MS) == GSAP_STATUS_OK, "multiwin: advance");
        /* Duplicate timestamp from second window MUST NOT double-advance! */
        CHECK(gsap_host_advance(host, ms * NS_PER_MS) == GSAP_STATUS_OK, "multiwin: dup timestamp no-op");
        /* Slightly older timestamp from slower window MUST return INVALID_CLOCK and NOT rewind! */
        CHECK(gsap_host_advance(host, (ms - 1) * NS_PER_MS) == GSAP_STATUS_INVALID_CLOCK, "multiwin: decreasing clock rejected");
        sim_apply_changes(&ui, host);
    }
    CHECK_NEAR(views[0].width, 200.0, 1e-4, "multiwin: win0 exact 50% (200px) with no double advance");
    CHECK_NEAR(views[1].width, 200.0, 1e-4, "multiwin: win1 exact 50% (200px) with no double advance");
    CHECK(ui.total_layout > 0, "multiwin: width change correctly tagged GSAP_DAMAGE_LAYOUT");

    /* Close window 0 & window 1 -> engine sleeps IDLE with no pending wakeups */
    gsap_host_unbind(host, b0);
    gsap_host_unbind(host, b1);
    CHECK(gsap_host_next_wake(host).kind == GSAP_WAKE_IDLE, "multiwin: window close -> IDLE");
    gsap_host_destroy(host);
}

/* ============================================================================
 * 5. Adversarial Tests: Reentrant Unbind, Acknowledge Mid-Dispatch, Deadlines,
 *    Reduced Motion, Independent Engines, Queue Exhaustion, Caller Arena,
 *    10,000-Cycle Stress
 * ========================================================================== */
typedef struct {
    gsap_host_t   *host;
    gsap_binding_t victim;
    gsap_binding_t survivor;
    int            events_seen;
    int            complete_seen;
} reentrant_ctx_t;

static void reentrant_event_cb(void *u, const gsap_host_event_t *ev) {
    reentrant_ctx_t *rc = (reentrant_ctx_t *)u;
    rc->events_seen++;
    if (ev->event_type == GSAP_EV_START && ev->user_tag == 101) {
        /* Unbind victim AND schedule a new write on survivor mid-dispatch! */
        gsap_host_unbind(rc->host, rc->victim);
        gsap_host_set_prop(rc->host, rc->survivor, GSAP_PROP_X, 777.0);
    }
    if (ev->event_type == GSAP_EV_COMPLETE) {
        rc->complete_seen++;
    }
}

static void test_adversarial_contracts(void) {
    /* A. ABI mismatch & caller-provided arena sizing */
    gsap_host_config_t bad = gsap_host_default_config();
    bad.abi_version = 999;
    gsap_host_t *h = NULL;
    CHECK(gsap_host_create(&bad, &h) == GSAP_STATUS_ABI_MISMATCH && h == NULL, "adv: ABI mismatch rejected");

    gsap_host_config_t acfg = gsap_host_default_config();
    acfg.max_bindings = 32; acfg.max_anims = 64; acfg.max_events = 8;
    size_t req = gsap_host_required_bytes(&acfg);
    CHECK(req > 0, "adv: required_bytes > 0");
    uint8_t *arena = (uint8_t *)malloc(req);
    acfg.caller_arena = arena;
    acfg.caller_arena_bytes = req - 1;
    CHECK(gsap_host_create(&acfg, &h) == GSAP_STATUS_CAPACITY_EXCEEDED, "adv: undersized arena rejected");
    acfg.caller_arena_bytes = req;
    CHECK(gsap_host_create(&acfg, &h) == GSAP_STATUS_OK, "adv: exact caller arena accepted");

    /* B. Unbind during callback + mid-dispatch write preservation across acknowledge */
    gsap_binding_t b_vic = 0, b_surv = 0;
    CHECK(gsap_host_bind(h, (gsap_view_ref_t){10, 1, 0}, NULL, &b_vic) == GSAP_STATUS_OK, "adv: bind victim");
    CHECK(gsap_host_bind(h, (gsap_view_ref_t){11, 1, 0}, NULL, &b_surv) == GSAP_STATUS_OK, "adv: bind survivor");

    gsap_anim_desc_t d = make_desc_1(GSAP_PROP_X, 100.0, 50, GSAP_EASE_NONE);
    d.cb_flags = GSAP_CB_START | GSAP_CB_COMPLETE;
    d.user_tag = 101;
    gsap_anim_t a = 0;
    CHECK(gsap_host_animate(h, b_vic, &d, &a) == GSAP_STATUS_OK, "adv: animate victim");
    gsap_host_advance(h, 25 * NS_PER_MS);

    gsap_change_span_t span1;
    CHECK(gsap_host_read_changes(h, &span1) == GSAP_STATUS_OK && span1.count == 1, "adv: read span1");

    reentrant_ctx_t rc = { .host = h, .victim = b_vic, .survivor = b_surv };
    uint32_t drained = gsap_host_drain_events(h, reentrant_event_cb, &rc);
    CHECK(drained >= 1 && rc.events_seen >= 1, "adv: drained start event");
    CHECK(!gsap_host_binding_is_valid(h, b_vic), "adv: victim unbound inside callback");

    /* Acknowledge span1 — MUST NOT wipe survivor's mid-dispatch write (x=777)! */
    CHECK(gsap_host_acknowledge(h, span1.change_gen) == GSAP_STATUS_OK, "adv: ack span1");
    gsap_change_span_t span2;
    CHECK(gsap_host_read_changes(h, &span2) == GSAP_STATUS_OK && span2.count == 1 &&
          span2.items[0].view_id == 11 && fabs(span2.items[0].values[GSAP_PROP_X] - 777.0) < 1e-9,
          "adv: mid-dispatch write preserved after acknowledging prior generation");
    gsap_host_acknowledge(h, span2.change_gen);

    /* C. Delayed deadline -> AT_DEADLINE -> cancel -> IDLE */
    gsap_anim_desc_t delayed = make_desc_1(GSAP_PROP_Y, 50.0, 100, GSAP_EASE_NONE);
    delayed.delay_ns = 500 * NS_PER_MS;
    gsap_anim_t a_del = 0;
    CHECK(gsap_host_animate(h, b_surv, &delayed, &a_del) == GSAP_STATUS_OK, "adv: schedule delayed");
    gsap_wake_t w_del = gsap_host_next_wake(h);
    CHECK(w_del.kind == GSAP_WAKE_AT_DEADLINE && w_del.deadline_ns == (25 + 500) * NS_PER_MS,
          "adv: AT_DEADLINE scheduled accurately");
    CHECK(gsap_host_cancel(h, a_del) == GSAP_STATUS_OK, "adv: cancel delayed");
    CHECK(gsap_host_next_wake(h).kind == GSAP_WAKE_IDLE, "adv: canceled deadline returns IDLE");

    /* D. Reduced-motion COMPLETE_IMMEDIATELY */
    gsap_host_set_reduced_motion(h, GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY);
    gsap_anim_desc_t rm = make_desc_1(GSAP_PROP_Y, 333.0, 800, GSAP_EASE_POWER2_OUT);
    rm.cb_flags = GSAP_CB_COMPLETE;
    gsap_anim_t a_rm = 0;
    CHECK(gsap_host_animate(h, b_surv, &rm, &a_rm) == GSAP_STATUS_OK, "adv: reduced-motion animate");
    gsap_host_advance(h, 26 * NS_PER_MS);
    double sv_y = 0;
    gsap_host_get_prop(h, b_surv, GSAP_PROP_Y, &sv_y);
    CHECK_NEAR(sv_y, 333.0, 1e-6, "adv: reduced-motion jumps straight to final value");
    CHECK(gsap_host_next_wake(h).kind == GSAP_WAKE_IDLE, "adv: reduced-motion finishes immediately");
    gsap_host_set_reduced_motion(h, GSAP_REDUCED_MOTION_NONE);

    /* E. Queue exhaustion safety (max_events = 8, fire 12 completions) */
    for (int i = 0; i < 12; i++) {
        gsap_anim_desc_t qd = make_desc_1(GSAP_PROP_ROTATION, (double)(i + 1), 10, GSAP_EASE_NONE);
        qd.cb_flags = GSAP_CB_START | GSAP_CB_COMPLETE;
        qd.overwrite = GSAP_OVERWRITE_NONE;
        gsap_anim_t qa = 0;
        gsap_status_t qs = gsap_host_animate(h, b_surv, &qd, &qa);
        if (qs != GSAP_STATUS_OK) { CHECK(0, "adv: queue test animate failed"); break; }
    }
    gsap_host_advance(h, 100 * NS_PER_MS);
    gsap_host_stats_t st;
    gsap_host_get_stats(h, &st);
    CHECK(st.pending_events <= 8 && st.dropped_events > 0, "adv: bounded queue safely tracks dropped_events");
    gsap_host_drain_events(h, reentrant_event_cb, &rc);

    /* F. Independent engine isolation */
    gsap_host_config_t cfg2 = gsap_host_default_config();
    cfg2.max_bindings = 8; cfg2.max_anims = 8;
    gsap_host_t *h2 = NULL;
    CHECK(gsap_host_create(&cfg2, &h2) == GSAP_STATUS_OK, "adv: create independent host2");
    gsap_binding_t b2 = 0;
    CHECK(gsap_host_bind(h2, (gsap_view_ref_t){1, 1, 0}, NULL, &b2) == GSAP_STATUS_OK, "adv: bind host2");
    gsap_host_destroy(h2);

    gsap_host_destroy(h);
    free(arena);

    /* G. 10,000 create/animate/advance/unbind lifecycle cycles (0 steady-state allocs, 0 leaks) */
    alloc_tracker_t tr = {0};
    gsap_host_config_t scfg = gsap_host_default_config();
    scfg.max_bindings = 64; scfg.max_anims = 64;
    scfg.alloc_fn = tracked_alloc; scfg.free_fn = tracked_free; scfg.alloc_ctx = &tr;
    gsap_host_t *sh = NULL;
    CHECK(gsap_host_create(&scfg, &sh) == GSAP_STATUS_OK, "stress: create host");
    uint64_t base_allocs = tr.alloc_calls;
    uint64_t clk = 0;
    for (int cyc = 0; cyc < 10000; cyc++) {
        gsap_binding_t b = 0;
        gsap_status_t s = gsap_host_bind(sh, (gsap_view_ref_t){(uint64_t)(cyc & 31), (uint32_t)(cyc + 1), 0}, NULL, &b);
        if (s != GSAP_STATUS_OK) { CHECK(0, "stress: bind failed"); break; }
        gsap_anim_desc_t sd = make_desc_1(GSAP_PROP_X, (double)(cyc & 255), 32, GSAP_EASE_POWER2_OUT);
        gsap_anim_t sa = 0;
        if (gsap_host_animate(sh, b, &sd, &sa) != GSAP_STATUS_OK) { CHECK(0, "stress: animate failed"); break; }
        clk += 16 * NS_PER_MS;
        gsap_host_advance(sh, clk);
        gsap_change_span_t sp;
        if (gsap_host_read_changes(sh, &sp) == GSAP_STATUS_OK) gsap_host_acknowledge(sh, sp.change_gen);
        gsap_host_unbind(sh, b);
    }
    gsap_host_stats_t sst;
    gsap_host_get_stats(sh, &sst);
    CHECK(sst.live_bindings == 0, "stress: 0 live bindings after 10,000 cycles");
    CHECK(tr.alloc_calls == base_allocs, "stress: 0 steady-state allocations over 10,000 cycles");
    CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IDLE, "stress: IDLE after 10,000 cycles");
    gsap_host_destroy(sh);
    CHECK(tr.live_bytes == 0, "stress: 0 leaked bytes after teardown");

    /* H. Regression R4-C1/R2-1: unbind-without-acknowledge repeated > max_bindings times (0 overflow, 0 dups) */
    {
        gsap_host_config_t c = gsap_host_default_config();
        c.max_bindings = 4; c.max_anims = 8; c.max_events = 8;
        gsap_host_t *rh = NULL;
        CHECK(gsap_host_create(&c, &rh) == GSAP_STATUS_OK, "reg-C1: create");
        for (uint32_t i = 0; i < 64; i++) {
            gsap_binding_t rb = 0;
            CHECK(gsap_host_bind(rh, (gsap_view_ref_t){i + 1, 1, 0}, NULL, &rb) == GSAP_STATUS_OK, "reg-C1: bind");
            CHECK(gsap_host_set_prop(rh, rb, GSAP_PROP_X, (double)i) == GSAP_STATUS_OK, "reg-C1: set_prop");
            CHECK(gsap_host_unbind(rh, rb) == GSAP_STATUS_OK, "reg-C1: unbind without ack");
        }
        gsap_binding_t last_b = 0;
        CHECK(gsap_host_bind(rh, (gsap_view_ref_t){99, 1, 0}, NULL, &last_b) == GSAP_STATUS_OK, "reg-C1: final bind");
        CHECK(gsap_host_set_prop(rh, last_b, GSAP_PROP_X, 42.0) == GSAP_STATUS_OK, "reg-C1: final set");
        gsap_change_span_t sp = {0};
        CHECK(gsap_host_read_changes(rh, &sp) == GSAP_STATUS_OK && sp.count == 1 && sp.items[0].view_id == 99,
              "reg-C1: exactly 1 dirty change, 0 duplicates, 0 overflow");
        gsap_host_destroy(rh);
    }

    /* I. Regression R4-C2: AT_DEADLINE sleep > max_dt_ns (500ms delay -> wake at 650ms) + pause/resume */
    {
        gsap_host_config_t c = gsap_host_default_config();
        c.max_bindings = 8; c.max_anims = 8;
        gsap_host_t *rh = NULL;
        CHECK(gsap_host_create(&c, &rh) == GSAP_STATUS_OK, "reg-C2: create");
        gsap_host_advance(rh, 100 * NS_PER_MS); /* establish epoch at 100ms */
        gsap_binding_t rb = 0;
        CHECK(gsap_host_bind(rh, (gsap_view_ref_t){1, 1, 0}, NULL, &rb) == GSAP_STATUS_OK, "reg-C2: bind");
        gsap_anim_desc_t dd = make_desc_1(GSAP_PROP_X, 100.0, 100, GSAP_EASE_NONE);
        dd.delay_ns = 500 * NS_PER_MS;
        gsap_anim_t ra = 0;
        CHECK(gsap_host_animate(rh, rb, &dd, &ra) == GSAP_STATUS_OK, "reg-C2: animate delayed 500ms");
        gsap_wake_t w = gsap_host_next_wake(rh);
        CHECK(w.kind == GSAP_WAKE_AT_DEADLINE && w.deadline_ns == 600 * NS_PER_MS, "reg-C2: AT_DEADLINE == 600ms");
        /* Host sleeps until 650ms (50ms into active duration!) */
        CHECK(gsap_host_advance(rh, 650 * NS_PER_MS) == GSAP_STATUS_OK, "reg-C2: advance after 550ms sleep");
        double xv = 0;
        gsap_host_get_prop(rh, rb, GSAP_PROP_X, &xv);
        CHECK_NEAR(xv, 50.0, 1e-4, "reg-C2: delayed anim reaches x=50 at 650ms despite 100ms max_dt_ns clamp");
        /* Pause freezes progress cleanly */
        gsap_host_set_paused(rh, true);
        CHECK(gsap_host_next_wake(rh).kind == GSAP_WAKE_IDLE, "reg-C2: paused returns IDLE");
        gsap_host_advance(rh, 800 * NS_PER_MS);
        gsap_host_get_prop(rh, rb, GSAP_PROP_X, &xv);
        CHECK_NEAR(xv, 50.0, 1e-4, "reg-C2: paused advance does not move x");
        gsap_host_set_paused(rh, false);
        gsap_host_advance(rh, 850 * NS_PER_MS);
        gsap_host_get_prop(rh, rb, GSAP_PROP_X, &xv);
        CHECK_NEAR(xv, 100.0, 1e-4, "reg-C2: resumed anim completes cleanly");
        gsap_host_destroy(rh);
    }

    /* J. Regression R4-H1/H4/M1/M3 & R2-5: event overflow -> IDLE, selective ack, NaN non-leak, misaligned arena, cancel_binding(0) */
    {
        gsap_host_config_t c = gsap_host_default_config();
        c.max_bindings = 8; c.max_anims = 32; c.max_events = 8;
        size_t req2 = gsap_host_required_bytes(&c);
        uint8_t *raw2 = (uint8_t *)malloc(req2 + 16);
        c.caller_arena = raw2 + 1; /* intentionally misaligned by +1 byte! */
        c.caller_arena_bytes = req2;
        gsap_host_t *rh = NULL;
        CHECK(gsap_host_create(&c, &rh) == GSAP_STATUS_OK, "reg-R2-5: misaligned caller_arena aligned safely");

        gsap_binding_t b1 = 0, b2 = 0;
        CHECK(gsap_host_bind(rh, (gsap_view_ref_t){1, 1, 0}, NULL, &b1) == GSAP_STATUS_OK, "reg-H4: bind b1");
        CHECK(gsap_host_bind(rh, (gsap_view_ref_t){2, 1, 0}, NULL, &b2) == GSAP_STATUS_OK, "reg-H4: bind b2");
        CHECK(gsap_host_set_prop(rh, b1, GSAP_PROP_X, 10.0) == GSAP_STATUS_OK, "reg-H4: dirty b1");
        gsap_change_span_t s1 = {0};
        CHECK(gsap_host_read_changes(rh, &s1) == GSAP_STATUS_OK && s1.count == 1, "reg-H4: read s1");
        CHECK(gsap_host_set_prop(rh, b2, GSAP_PROP_X, 20.0) == GSAP_STATUS_OK, "reg-H4: mid-dispatch dirty b2");
        CHECK(gsap_host_acknowledge(rh, s1.change_gen + 99) == GSAP_STATUS_INVALID_ARG, "reg-H4: future gen rejected");
        CHECK(gsap_host_acknowledge(rh, s1.change_gen) == GSAP_STATUS_OK, "reg-H4: selective ack s1");
        gsap_change_span_t s2 = {0};
        CHECK(gsap_host_read_changes(rh, &s2) == GSAP_STATUS_OK && s2.count == 1 && s2.items[0].view_id == 2,
              "reg-H4: b1 cleared (no dup), mid-dispatch b2 preserved");
        gsap_host_acknowledge(rh, s2.change_gen);

        /* Event overflow must still retire all completed anims & return IDLE */
        for (int i = 0; i < 20; i++) {
            gsap_anim_desc_t qd = make_desc_1(GSAP_PROP_ROTATION, (double)(i + 1), 10, GSAP_EASE_NONE);
            qd.cb_flags = GSAP_CB_START | GSAP_CB_COMPLETE;
            qd.overwrite = GSAP_OVERWRITE_NONE;
            gsap_anim_t qa = 0;
            CHECK(gsap_host_animate(rh, b1, &qd, &qa) == GSAP_STATUS_OK, "reg-H1: queue anim");
        }
        gsap_host_advance(rh, 50 * NS_PER_MS);
        gsap_host_stats_t qst = {0};
        gsap_host_get_stats(rh, &qst);
        CHECK(qst.active_anims == 0 && gsap_host_next_wake(rh).kind == GSAP_WAKE_IDLE,
              "reg-H1: 0 zombie active_anims & IDLE after event queue overflow");
        CHECK(qst.dropped_events > 0, "reg-H1: dropped_events reflects engine drops");

        /* NaN in initial_values must NOT leak old slot value */
        CHECK(gsap_host_set_prop(rh, b1, GSAP_PROP_X, 12345.0) == GSAP_STATUS_OK, "reg-M3: set 12345");
        CHECK(gsap_host_set_prop(rh, b1, GSAP_PROP_X, NAN) == GSAP_STATUS_INVALID_ARG, "reg-M3: NaN rejected");
        gsap_host_unbind(rh, b1);
        double nan_init[GSAP_PROP_COUNT] = {0};
        nan_init[GSAP_PROP_X] = NAN;
        CHECK(gsap_host_bind(rh, (gsap_view_ref_t){1, 2, 0}, nan_init, &b1) == GSAP_STATUS_OK, "reg-M3: rebind with NaN");
        double sample[GSAP_PROP_COUNT] = {0};
        CHECK(gsap_host_sample_binding(rh, b1, sample) == GSAP_STATUS_OK && fabs(sample[GSAP_PROP_X]) < 1e-9,
              "reg-M3: NaN initial_values falls back to 0.0, never leaks 12345.0");

        /* cancel_binding(0) & partial mask clear anim_meta immediately */
        gsap_anim_desc_t cd = make_desc_1(GSAP_PROP_X, 50.0, 200, GSAP_EASE_NONE);
        gsap_anim_t ca = 0;
        CHECK(gsap_host_animate(rh, b1, &cd, &ca) == GSAP_STATUS_OK, "reg-M1: anim for cancel_binding");
        CHECK(gsap_host_cancel_binding(rh, b1, (uint16_t)(1u << GSAP_PROP_X)) == GSAP_STATUS_OK, "reg-M1: partial cancel");
        gsap_host_get_stats(rh, &qst);
        CHECK(qst.active_anims == 0 && gsap_host_next_wake(rh).kind == GSAP_WAKE_IDLE, "reg-M1: 0 active after partial cancel");

        gsap_host_destroy(rh);
        free(raw2);
    }

    /* K. v2.3 Native GPUI GSAP_EASE_SPRING auto-duration, overshoot & reduced-motion */
    {
        gsap_host_config_t c = gsap_host_default_config();
        c.max_bindings = 8; c.max_anims = 8;
        gsap_host_t *rh = NULL;
        CHECK(gsap_host_create(&c, &rh) == GSAP_STATUS_OK, "spring-host: create");
        gsap_binding_t sb = 0;
        CHECK(gsap_host_bind(rh, (gsap_view_ref_t){42, 1, 0}, NULL, &sb) == GSAP_STATUS_OK, "spring-host: bind");

        /* duration_ns = 0 with GSAP_EASE_SPRING auto-computes settle time from stiffness/damping */
        gsap_anim_desc_t sd = make_desc_1(GSAP_PROP_X, 100.0, 0, GSAP_EASE_SPRING);
        sd.ease_p1 = 220.0; /* bouncy stiffness */
        sd.ease_p2 = 10.0;  /* low damping -> visible overshoot */
        gsap_anim_t sa = 0;
        CHECK(gsap_host_animate(rh, sb, &sd, &sa) == GSAP_STATUS_OK && sa != GSAP_INVALID_HANDLE,
              "spring-host: duration_ns=0 auto-computes analytical settle time");
        CHECK(gsap_host_next_wake(rh).kind == GSAP_WAKE_IMMEDIATE, "spring-host: wakes IMMEDIATELY");

        double max_x = 0.0;
        uint64_t t = 0;
        for (int f = 0; f < 120; f++) {
            t += 16 * NS_PER_MS;
            gsap_host_advance(rh, t);
            double xv = 0.0;
            gsap_host_get_prop(rh, sb, GSAP_PROP_X, &xv);
            if (xv > max_x) max_x = xv;
        }
        double end_x = 0.0;
        gsap_host_get_prop(rh, sb, GSAP_PROP_X, &end_x);
        CHECK(max_x > 105.0, "spring-host: underdamped spring overshoots target (>105)");
        CHECK_NEAR(end_x, 100.0, 0.5, "spring-host: settles cleanly at 100.0");
        CHECK(gsap_host_next_wake(rh).kind == GSAP_WAKE_IDLE, "spring-host: returns IDLE after settling");

        /* Reduced motion COMPLETE_IMMEDIATELY still snaps spring immediately in 0 frames */
        gsap_host_set_reduced_motion(rh, GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY);
        gsap_anim_desc_t sd2 = make_desc_1(GSAP_PROP_Y, 250.0, 0, GSAP_EASE_SPRING);
        sd2.ease_p1 = 180.0; sd2.ease_p2 = 12.0;
        gsap_anim_t sa2 = 0;
        CHECK(gsap_host_animate(rh, sb, &sd2, &sa2) == GSAP_STATUS_OK && sa2 == GSAP_INVALID_HANDLE,
              "spring-host: reduced-motion completes immediately");
        double yv = 0.0;
        gsap_host_get_prop(rh, sb, GSAP_PROP_Y, &yv);
        CHECK_NEAR(yv, 250.0, 1e-6, "spring-host: reduced-motion snapped y=250");

        gsap_host_destroy(rh);
    }

    /* L. v2.5 Bit-exact incremental stale-channel zeroing in gsap_host_read_changes */
    {
        gsap_host_config_t c = gsap_host_default_config();
        c.max_bindings = 4; c.max_anims = 8;
        gsap_host_t *rh = NULL;
        CHECK(gsap_host_create(&c, &rh) == GSAP_STATUS_OK, "stale-zero: create");
        gsap_binding_t b = 0;
        CHECK(gsap_host_bind(rh, (gsap_view_ref_t){99, 1, 0}, NULL, &b) == GSAP_STATUS_OK, "stale-zero: bind");

        /* Frame 1: animate x, y, opacity */
        gsap_anim_desc_t d3;
        memset(&d3, 0, sizeof(d3));
        d3.struct_size = sizeof(d3);
        d3.prop_count = 3;
        d3.prop_ids[0] = GSAP_PROP_X;       d3.to_vals[0] = 100.0;
        d3.prop_ids[1] = GSAP_PROP_Y;       d3.to_vals[1] = 200.0;
        d3.prop_ids[2] = GSAP_PROP_OPACITY; d3.to_vals[2] = 0.5;
        d3.duration_ns = 100 * NS_PER_MS;
        d3.ease_id = GSAP_EASE_NONE;
        gsap_anim_t a1 = 0;
        CHECK(gsap_host_animate(rh, b, &d3, &a1) == GSAP_STATUS_OK, "stale-zero: animate 3 props");
        gsap_host_advance(rh, 100 * NS_PER_MS);
        gsap_change_span_t sp1 = {0};
        CHECK(gsap_host_read_changes(rh, &sp1) == GSAP_STATUS_OK && sp1.count == 1, "stale-zero: read frame 1");
        CHECK_NEAR(sp1.items[0].values[GSAP_PROP_X], 100.0, 1e-6, "stale-zero: frame 1 x=100");
        CHECK_NEAR(sp1.items[0].values[GSAP_PROP_Y], 200.0, 1e-6, "stale-zero: frame 1 y=200");
        gsap_host_acknowledge(rh, sp1.change_gen);

        /* Frame 2: animate ONLY opacity -> x & y must be cleared to 0.0 in change slot! */
        gsap_anim_desc_t d1 = make_desc_1(GSAP_PROP_OPACITY, 0.25, 100, GSAP_EASE_NONE);
        gsap_anim_t a2 = 0;
        CHECK(gsap_host_animate(rh, b, &d1, &a2) == GSAP_STATUS_OK, "stale-zero: animate opacity only");
        gsap_host_advance(rh, 200 * NS_PER_MS);
        gsap_change_span_t sp2 = {0};
        CHECK(gsap_host_read_changes(rh, &sp2) == GSAP_STATUS_OK && sp2.count == 1, "stale-zero: read frame 2");
        CHECK(sp2.items[0].prop_mask == (uint16_t)(1u << GSAP_PROP_OPACITY), "stale-zero: frame 2 mask is opacity only");
        CHECK_NEAR(sp2.items[0].values[GSAP_PROP_OPACITY], 0.25, 1e-6, "stale-zero: frame 2 opacity=0.25");
        CHECK(sp2.items[0].values[GSAP_PROP_X] == 0.0, "stale-zero: unmasked x cleared to 0.0");
        CHECK(sp2.items[0].values[GSAP_PROP_Y] == 0.0, "stale-zero: unmasked y cleared to 0.0");

        gsap_host_destroy(rh);
    }

    /* M. First-cycle repeating/yoyo zero-write fast path: progress, pause/resume, and cycle-2 yoyo parity */
    {
        gsap_host_config_t cfg = gsap_host_default_config();
        cfg.max_bindings = 16; cfg.max_anims = 16;
        gsap_host_t *yh = NULL;
        CHECK(gsap_host_create(&cfg, &yh) == GSAP_STATUS_OK, "yoyo-ro: create");
        gsap_binding_t b = 0;
        CHECK(gsap_host_bind(yh, (gsap_view_ref_t){990, 1, 0}, NULL, &b) == GSAP_STATUS_OK, "yoyo-ro: bind");

        gsap_anim_desc_t d = make_desc_1(GSAP_PROP_X, 200.0, 200, GSAP_EASE_NONE);
        d.repeat = -1;
        d.yoyo = 1;
        gsap_anim_t a = 0;
        CHECK(gsap_host_animate(yh, b, &d, &a) == GSAP_STATUS_OK, "yoyo-ro: animate");

        /* Mid-first-cycle (t = 100ms of 200ms -> x = 100) */
        gsap_host_advance(yh, 100 * NS_PER_MS);
        double vx = 0.0;
        CHECK(gsap_host_get_prop(yh, b, GSAP_PROP_X, &vx) == GSAP_STATUS_OK, "yoyo-ro: get_prop mid cycle 1");
        CHECK_NEAR(vx, 100.0, 1e-6, "yoyo-ro: x=100 at 50% of cycle 1");
        gsap_host_set_paused(yh, true);
        gsap_host_advance(yh, 200 * NS_PER_MS); /* 100ms while paused */
        CHECK(gsap_host_get_prop(yh, b, GSAP_PROP_X, &vx) == GSAP_STATUS_OK, "yoyo-ro: get_prop while paused");
        CHECK_NEAR(vx, 100.0, 1e-6, "yoyo-ro: paused holds x=100");
        gsap_host_set_paused(yh, false);

        /* Advance 150ms more in two 75ms steps (within default 100ms max_dt_ns clamp) -> total active time = 250ms -> 50ms into cycle 2 (yoyo reverse -> x = 150) */
        gsap_host_advance(yh, 275 * NS_PER_MS);
        gsap_host_advance(yh, 350 * NS_PER_MS);
        CHECK(gsap_host_get_prop(yh, b, GSAP_PROP_X, &vx) == GSAP_STATUS_OK, "yoyo-ro: get_prop cycle 2");
        CHECK_NEAR(vx, 150.0, 1e-6, "yoyo-ro: yoyo cycle 2 x=150 at 250ms");

        gsap_host_destroy(yh);
    }

    /* N. Per-animation host controls: pause_anim, resume_anim, set_anim_timescale, get_anim_progress + wake IDLE */
    {
        gsap_host_config_t cfg = gsap_host_default_config();
        cfg.max_bindings = 16; cfg.max_anims = 16;
        gsap_host_t *ph = NULL;
        CHECK(gsap_host_create(&cfg, &ph) == GSAP_STATUS_OK, "per-anim: create");
        gsap_binding_t b = 0;
        CHECK(gsap_host_bind(ph, (gsap_view_ref_t){991, 1, 0}, NULL, &b) == GSAP_STATUS_OK, "per-anim: bind");

        gsap_anim_desc_t d = make_desc_1(GSAP_PROP_X, 200.0, 400, GSAP_EASE_NONE);
        gsap_anim_t a = 0;
        CHECK(gsap_host_animate(ph, b, &d, &a) == GSAP_STATUS_OK, "per-anim: animate");
        gsap_host_advance(ph, 100 * NS_PER_MS);
        double prog = -1.0;
        CHECK(gsap_host_get_anim_progress(ph, a, &prog) == GSAP_STATUS_OK, "per-anim: get_anim_progress");
        CHECK_NEAR(prog, 0.25, 1e-6, "per-anim: progress == 0.25 at 100ms/400ms");

        /* Pause individual animation -> host wake must go IDLE and value must freeze */
        CHECK(gsap_host_pause_anim(ph, a) == GSAP_STATUS_OK, "per-anim: pause_anim");
        gsap_wake_t w_paused = gsap_host_next_wake(ph);
        CHECK(w_paused.kind == GSAP_WAKE_IDLE, "per-anim: wake IDLE when only anim is paused");
        gsap_host_advance(ph, 200 * NS_PER_MS);
        double vx = 0.0;
        CHECK(gsap_host_get_prop(ph, b, GSAP_PROP_X, &vx) == GSAP_STATUS_OK, "per-anim: get_prop paused");
        CHECK_NEAR(vx, 50.0, 1e-6, "per-anim: paused anim stays at x=50");

        /* Resume at 2x speed -> 100ms advances 200ms of progress -> progress = 0.75, x = 150 */
        CHECK(gsap_host_set_anim_timescale(ph, a, 2.0) == GSAP_STATUS_OK, "per-anim: set_anim_timescale 2x");
        CHECK(gsap_host_resume_anim(ph, a) == GSAP_STATUS_OK, "per-anim: resume_anim");
        gsap_wake_t w_resumed = gsap_host_next_wake(ph);
        CHECK(w_resumed.kind == GSAP_WAKE_IMMEDIATE, "per-anim: wake IMMEDIATE after resume");
        gsap_host_advance(ph, 300 * NS_PER_MS);
        CHECK(gsap_host_get_anim_progress(ph, a, &prog) == GSAP_STATUS_OK, "per-anim: progress after 2x");
        CHECK_NEAR(prog, 0.75, 1e-6, "per-anim: progress == 0.75 after 100ms @ 2x");
        CHECK(gsap_host_get_prop(ph, b, GSAP_PROP_X, &vx) == GSAP_STATUS_OK && fabs(vx - 150.0) < 1e-6, "per-anim: x == 150 after 2x");

        /* Invalid args & stale handle rejection */
        CHECK(gsap_host_set_anim_timescale(ph, a, 0.0) == GSAP_STATUS_INVALID_ARG, "per-anim: reject zero timescale");
        CHECK(gsap_host_set_anim_timescale(ph, a, -1.0) == GSAP_STATUS_INVALID_ARG, "per-anim: reject negative timescale");
        CHECK(gsap_host_cancel(ph, a) == GSAP_STATUS_OK, "per-anim: cancel");
        CHECK(gsap_host_pause_anim(ph, a) == GSAP_STATUS_STALE_HANDLE, "per-anim: stale pause rejected");
        CHECK(gsap_host_resume_anim(ph, a) == GSAP_STATUS_STALE_HANDLE, "per-anim: stale resume rejected");
        CHECK(gsap_host_get_anim_progress(ph, a, &prog) == GSAP_STATUS_STALE_HANDLE, "per-anim: stale progress rejected");

        gsap_host_destroy(ph);
    }

    /* O. v3.0 Host APIs: gsap_host_seek_anim (immediate dirty), gsap_host_reverse_anim, gsap_host_animate_batch */
    {
        gsap_host_config_t cfg = gsap_host_default_config();
        cfg.max_bindings = 16; cfg.max_anims = 32;
        gsap_host_t *sh = NULL;
        CHECK(gsap_host_create(&cfg, &sh) == GSAP_STATUS_OK, "v3-host: create");
        gsap_binding_t bs[5] = {0};
        for (uint32_t i = 0; i < 5; i++) {
            CHECK(gsap_host_bind(sh, (gsap_view_ref_t){1000u + i, 1u, 0u}, NULL, &bs[i]) == GSAP_STATUS_OK, "v3-host: bind");
        }

        /* 1. seek_anim updates target & emits immediate dirty change without waiting for advance */
        gsap_anim_desc_t d = make_desc_1(GSAP_PROP_X, 400.0, 400, GSAP_EASE_NONE);
        gsap_anim_t a = 0;
        CHECK(gsap_host_animate(sh, bs[0], &d, &a) == GSAP_STATUS_OK, "v3-host: animate");
        CHECK(gsap_host_seek_anim(sh, a, 0.75) == GSAP_STATUS_OK, "v3-host: seek_anim(0.75)");
        gsap_change_span_t span = {0};
        CHECK(gsap_host_read_changes(sh, &span) == GSAP_STATUS_OK && span.count == 1u, "v3-host: seek produced immediate dirty span");
        CHECK_NEAR(span.items[0].values[GSAP_PROP_X], 300.0, 1e-6, "v3-host: seek x == 300 immediately");
        CHECK(gsap_host_acknowledge(sh, span.change_gen) == GSAP_STATUS_OK, "v3-host: ack seek span");
        double prog = -1.0;
        CHECK(gsap_host_get_anim_progress(sh, a, &prog) == GSAP_STATUS_OK && fabs(prog - 0.75) < 1e-6, "v3-host: progress == 0.75");

        /* 2. reverse_anim mid-flight smoothly reverses back toward 0 */
        CHECK(gsap_host_reverse_anim(sh, a) == GSAP_STATUS_OK, "v3-host: reverse_anim");
        CHECK(gsap_host_get_anim_progress(sh, a, &prog) == GSAP_STATUS_OK && fabs(prog - 0.75) < 1e-6, "v3-host: progress preserved on reverse");
        gsap_host_advance(sh, 100 * NS_PER_MS); /* 100ms backwards from 300ms -> 200ms (x=200) */
        double vx = 0.0;
        CHECK(gsap_host_get_prop(sh, bs[0], GSAP_PROP_X, &vx) == GSAP_STATUS_OK, "v3-host: get_prop after reverse");
        CHECK_NEAR(vx, 200.0, 1e-6, "v3-host: reversed x == 200 at -100ms");
        /* Invalid args / NaN rejection */
        CHECK(gsap_host_seek_anim(sh, a, NAN) == GSAP_STATUS_INVALID_ARG, "v3-host: reject NaN seek");
        CHECK(gsap_host_cancel(sh, a) == GSAP_STATUS_OK, "v3-host: cancel a");
        CHECK(gsap_host_seek_anim(sh, a, 0.5) == GSAP_STATUS_STALE_HANDLE, "v3-host: stale seek rejected");
        CHECK(gsap_host_reverse_anim(sh, a) == GSAP_STATUS_STALE_HANDLE, "v3-host: stale reverse rejected");

        /* 3. animate_batch with 50ms stagger across 4 bindings (incl. 1 stale binding resilience) */
        gsap_binding_t stale_b = bs[4];
        CHECK(gsap_host_unbind(sh, stale_b) == GSAP_STATUS_OK, "v3-host: unbind bs[4]");
        gsap_binding_t batch_in[4] = { bs[1], bs[2], stale_b, bs[3] };
        gsap_anim_t batch_out[4] = {0};
        gsap_anim_desc_t bd = make_desc_1(GSAP_PROP_Y, 100.0, 200, GSAP_EASE_NONE);
        uint32_t started = gsap_host_animate_batch(sh, batch_in, 4u, &bd, 50 * NS_PER_MS, batch_out);
        CHECK(started == 3u, "v3-host: animate_batch started 3 of 4 (skipped 1 stale)");
        CHECK(batch_out[0] != GSAP_INVALID_HANDLE && batch_out[1] != GSAP_INVALID_HANDLE &&
              batch_out[2] == GSAP_INVALID_HANDLE && batch_out[3] != GSAP_INVALID_HANDLE,
              "v3-host: animate_batch out_anims exact");
        /* Advance 100ms (now=200ms): bs[1] @ 100ms (y=50), bs[2] @ 50ms (y=25), bs[3] @ delay 150ms (still y=0!) */
        gsap_host_advance(sh, 200 * NS_PER_MS);
        double vy1 = -1.0, vy2 = -1.0, vy3 = -1.0;
        CHECK(gsap_host_get_prop(sh, bs[1], GSAP_PROP_Y, &vy1) == GSAP_STATUS_OK && fabs(vy1 - 50.0) < 1e-6, "v3-host: batch[0] y==50");
        CHECK(gsap_host_get_prop(sh, bs[2], GSAP_PROP_Y, &vy2) == GSAP_STATUS_OK && fabs(vy2 - 25.0) < 1e-6, "v3-host: batch[1] y==25 (50ms stagger)");
        CHECK(gsap_host_get_prop(sh, bs[3], GSAP_PROP_Y, &vy3) == GSAP_STATUS_OK && fabs(vy3 - 0.0) < 1e-6, "v3-host: batch[3] y==0 (150ms stagger pending)");
        CHECK(gsap_host_animate_batch(sh, NULL, 4u, &bd, 0u, NULL) == 0u, "v3-host: batch NULL rejected");

        gsap_host_destroy(sh);
    }
}

/* ============================================================================
 * 6. 60 / 120 / 144 / 240 Hz Frame Budget Benchmark (1, 100, 1,000, 10,000 bindings)
 * ========================================================================== */
static double now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1e3 + (double)ts.tv_nsec * 1e-6;
}

static int cmp_dbl(const void *a, const void *b) {
    double da = *(const double *)a, db = *(const double *)b;
    return (da < db) ? -1 : (da > db) ? 1 : 0;
}

static void bench_host_scale(uint32_t n_bindings, double active_ratio, const char *label) {
    sim_view_t *views = (sim_view_t *)calloc(n_bindings, sizeof(sim_view_t));
    gsap_binding_t *binds = (gsap_binding_t *)calloc(n_bindings, sizeof(gsap_binding_t));
    sim_gpui_t ui = { .views = views, .cap = n_bindings, .now_ns = 0 };

    alloc_tracker_t tr = {0};
    gsap_host_config_t cfg = gsap_host_default_config();
    cfg.max_bindings = n_bindings + 16;
    cfg.max_anims    = n_bindings + 16;
    cfg.alloc_fn = tracked_alloc; cfg.free_fn = tracked_free; cfg.alloc_ctx = &tr;

    gsap_host_t *host = NULL;
    if (gsap_host_create(&cfg, &host) != GSAP_STATUS_OK) {
        fprintf(stderr, "bench_host_scale failed create for N=%u\n", n_bindings);
        free(views); free(binds);
        return;
    }

    uint32_t n_active = (uint32_t)((double)n_bindings * active_ratio);
    if (n_active < 1) n_active = 1;
    for (uint32_t i = 0; i < n_bindings; i++) {
        views[i] = (sim_view_t){ .view_id = i, .generation = 1, .alive = true, .scale_x = 1.0, .scale_y = 1.0, .opacity = 1.0 };
        if (gsap_host_bind(host, (gsap_view_ref_t){i, 1, 0}, NULL, &binds[i]) != GSAP_STATUS_OK) {
            fprintf(stderr, "bind failed at %u\n", i);
            break;
        }
    }

    gsap_anim_desc_t d = {0};
    d.struct_size = sizeof(d);
    d.prop_count = 3;
    d.prop_ids[0] = GSAP_PROP_X; d.to_vals[0] = 240.0;
    d.prop_ids[1] = GSAP_PROP_Y; d.to_vals[1] = 120.0;
    d.prop_ids[2] = GSAP_PROP_OPACITY; d.to_vals[2] = 0.25;
    d.ease_id = GSAP_EASE_POWER2_OUT;
    d.duration_ns = 2000 * NS_PER_MS;
    d.repeat = -1;
    d.yoyo = 1;
    for (uint32_t i = 0; i < n_active; i++) {
        gsap_anim_t a = 0;
        if (gsap_host_animate(host, binds[i], &d, &a) != GSAP_STATUS_OK) {
            fprintf(stderr, "animate failed at %u\n", i);
            break;
        }
    }

    /* Warmup */
    for (int f = 0; f < 10; f++) {
        ui.now_ns += 8333333ULL;
        gsap_host_advance(host, ui.now_ns);
        sim_apply_changes(&ui, host);
    }
    uint64_t allocs_before = tr.alloc_calls;
    ui.total_layout = 0;

    enum { SAMPLES = 120 };
    double frame_ms[SAMPLES];
    for (int f = 0; f < SAMPLES; f++) {
        ui.now_ns += 8333333ULL;
        double t0 = now_ms();
        gsap_host_advance(host, ui.now_ns);
        sim_apply_changes(&ui, host);
        frame_ms[f] = now_ms() - t0;
    }
    uint64_t steady_allocs = tr.alloc_calls - allocs_before;
    qsort(frame_ms, SAMPLES, sizeof(double), cmp_dbl);
    double p50 = frame_ms[SAMPLES / 2];
    double p95 = frame_ms[(SAMPLES * 95) / 100];
    double p99 = frame_ms[(SAMPLES * 99) / 100];

    printf("  %-24s | active=%5u/%5u | P50=%.4fms | P95=%.4fms | P99=%.4fms | layout=%llu | steadyAllocs=%llu\n",
           label, n_active, n_bindings, p50, p95, p99,
           (unsigned long long)ui.total_layout, (unsigned long long)steady_allocs);

    if (n_bindings == 1000 && active_ratio > 0.99) {
        const double hz[4] = { 60.0, 120.0, 144.0, 240.0 };
        const double frame_b[4] = { 16.67, 8.33, 6.94, 4.17 };
        printf("\n  [1,000 Active Bindings — 10%% Animation Budget Headroom Table]\n");
        for (int i = 0; i < 4; i++) {
            double budget10 = frame_b[i] * 0.10;
            double pct_of_frame = (p95 / frame_b[i]) * 100.0;
            printf("    %3.0f Hz (frame=%5.2fms, 10%% budget=%.3fms) -> P95=%.4fms (%.2f%% of frame) | %s\n",
                   hz[i], frame_b[i], budget10, p95, pct_of_frame,
                   p95 <= budget10 ? "PASS (WITHIN 10% BUDGET)" : "OVER 10% BUDGET");
        }
        printf("\n");
    }

    CHECK(steady_allocs == 0, "bench: 0 steady-state heap allocations");
    CHECK(ui.total_layout == 0, "bench: 0 layout invalidations on compositor channels");

    gsap_host_destroy(host);
    free(binds);
    free(views);
}

int main(void) {
    printf("=== GSAP-C Native C11/C23 GPUI Headless Host Harness ===\n");
    test_button_hover();
    test_interrupted_sidebar();
    test_virtualized_recycled_list();
    test_multi_window_progress();
    test_adversarial_contracts();

    printf("\n--- Native Engine + Headless GPUI Adapter Frame Latency (compositor x,y,opacity) ---\n");
    bench_host_scale(1,     1.00, "1 binding (dense)");
    bench_host_scale(100,   1.00, "100 bindings (dense)");
    bench_host_scale(1000,  0.10, "1,000 bindings (10%)");
    bench_host_scale(1000,  1.00, "1,000 bindings (100%)");
    bench_host_scale(10000, 0.10, "10,000 bindings (10%)");
    bench_host_scale(10000, 1.00, "10,000 bindings (100%)");

    printf("\nResult: %d passed, %d failed\n", g_pass, g_fail);
    return g_fail == 0 ? 0 : 1;
}
