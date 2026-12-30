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

typedef struct {
    int tl_start;
    int tl_complete;
    int tl_rev_complete;
    int tl_repeat;
    int child_complete;
} tl_ev_collector_t;

static void on_tl_ev_collect(void *u, const gsap_host_event_t *ev) {
    tl_ev_collector_t *c = (tl_ev_collector_t *)u;
    if (ev->binding == GSAP_INVALID_HANDLE && ev->user_tag == 777) {
        if (ev->event_type == GSAP_EV_START) c->tl_start++;
        else if (ev->event_type == GSAP_EV_COMPLETE) c->tl_complete++;
        else if (ev->event_type == GSAP_EV_REVERSE_COMPLETE) c->tl_rev_complete++;
        else if (ev->event_type == GSAP_EV_REPEAT) c->tl_repeat++;
    } else if (ev->event_type == GSAP_EV_COMPLETE) {
        c->child_complete++;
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

    /* P. v3.1 Velocity-Preserving Native Host Springs: gsap_host_spring_to (0 steady allocs) */
    {
        alloc_tracker_t tr = {0};
        gsap_host_config_t cfg = gsap_host_default_config();
        cfg.max_bindings = 8; cfg.max_anims = 16;
        cfg.alloc_fn = tracked_alloc; cfg.free_fn = tracked_free; cfg.alloc_ctx = &tr;
        gsap_host_t *sph = NULL;
        CHECK(gsap_host_create(&cfg, &sph) == GSAP_STATUS_OK, "spring-host: create");
        uint64_t allocs_after_create = tr.alloc_calls;

        gsap_binding_t sb = 0;
        CHECK(gsap_host_bind(sph, (gsap_view_ref_t){2026u, 1u, 0u}, NULL, &sb) == GSAP_STATUS_OK, "spring-host: bind");

        gsap_spring_desc_t sd = {0};
        sd.struct_size = sizeof(gsap_spring_desc_t);
        sd.prop_count = 1u;
        sd.prop_ids[0] = GSAP_PROP_X;
        sd.to_vals[0] = 200.0;
        sd.stiffness = 220.0;
        sd.damping = 14.0;
        sd.mass = 1.0;
        sd.cb_flags = GSAP_CB_START | GSAP_CB_COMPLETE;
        sd.user_tag = 777u;

        CHECK(gsap_host_spring_to(sph, sb, &sd) == GSAP_STATUS_OK, "spring-host: spring_to(200)");
        CHECK(gsap_host_next_wake(sph).kind == GSAP_WAKE_IMMEDIATE, "spring-host: wake IMMEDIATE");

        /* Advance 100ms in 5 x 20ms steps so velocity is strongly positive */
        uint64_t t = 0;
        for (int k = 0; k < 5; k++) {
            t += 20 * NS_PER_MS;
            gsap_host_advance(sph, t);
        }
        double x_at_100 = 0.0;
        CHECK(gsap_host_get_prop(sph, sb, GSAP_PROP_X, &x_at_100) == GSAP_STATUS_OK, "spring-host: get_prop @ 100ms");
        CHECK(x_at_100 > 50.0 && x_at_100 < 220.0, "spring-host: moved smoothly toward 200");

        /* Mid-flight retarget back to 50: inherited positive velocity MUST carry x past x_at_100 on next 16ms tick! */
        sd.to_vals[0] = 50.0;
        CHECK(gsap_host_spring_to(sph, sb, &sd) == GSAP_STATUS_OK, "spring-host: mid-flight retarget to 50");
        t += 16 * NS_PER_MS;
        gsap_host_advance(sph, t);
        double x_after_retarget = 0.0;
        CHECK(gsap_host_get_prop(sph, sb, GSAP_PROP_X, &x_after_retarget) == GSAP_STATUS_OK, "spring-host: get_prop after retarget");
        CHECK(x_after_retarget > x_at_100, "spring-host: velocity continuity carries momentum past retarget point");

        /* Advance until settled -> lands exactly on 50.0 and wake goes IDLE */
        for (int k = 0; k < 120; k++) {
            t += 20 * NS_PER_MS;
            gsap_host_advance(sph, t);
        }
        double x_final = 0.0;
        CHECK(gsap_host_get_prop(sph, sb, GSAP_PROP_X, &x_final) == GSAP_STATUS_OK, "spring-host: get_prop settled");
        CHECK_NEAR(x_final, 50.0, 1e-6, "spring-host: settled exactly at 50.0");
        CHECK(gsap_host_next_wake(sph).kind == GSAP_WAKE_IDLE, "spring-host: wake IDLE after settle");

        /* Verify dirty change span & zero steady-state allocations */
        gsap_change_span_t sspan = {0};
        CHECK(gsap_host_read_changes(sph, &sspan) == GSAP_STATUS_OK && sspan.count == 1u, "spring-host: produced dirty span");
        CHECK(gsap_host_acknowledge(sph, sspan.change_gen) == GSAP_STATUS_OK, "spring-host: ack span");
        CHECK(tr.alloc_calls == allocs_after_create, "spring-host: 0 steady-state allocations");

        /* Reduced-motion complete immediately + NaN/stale rejection */
        gsap_host_set_reduced_motion(sph, GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY);
        sd.to_vals[0] = 333.0;
        CHECK(gsap_host_spring_to(sph, sb, &sd) == GSAP_STATUS_OK, "spring-host: reduced-motion complete immediately");
        CHECK(gsap_host_get_prop(sph, sb, GSAP_PROP_X, &x_final) == GSAP_STATUS_OK && fabs(x_final - 333.0) < 1e-6,
              "spring-host: reduced-motion snapped x=333");
        sd.to_vals[0] = NAN;
        CHECK(gsap_host_spring_to(sph, sb, &sd) == GSAP_STATUS_INVALID_ARG, "spring-host: reject NaN to_val");
        CHECK(gsap_host_unbind(sph, sb) == GSAP_STATUS_OK, "spring-host: unbind");
        sd.to_vals[0] = 10.0;
        CHECK(gsap_host_spring_to(sph, sb, &sd) == GSAP_STATUS_STALE_HANDLE, "spring-host: reject stale binding");

        gsap_host_destroy(sph);
    }

    /* Q. Zero-Knowledge Audit Regressions (HIGH-2 paused/delayed wake & stats, HIGH-5 spring capacity/settled/SHORTEN_10X, MEDIUM-HIGH-6 batch ABI & reverse-complete) */
    {
        gsap_host_config_t qcfg = gsap_host_default_config();
        qcfg.max_bindings = 16;
        qcfg.max_anims = 8;
        qcfg.max_dt_ns = 50 * NS_PER_MS;
        gsap_host_t *qh = NULL;
        CHECK(gsap_host_create(&qcfg, &qh) == GSAP_STATUS_OK && qh != NULL, "audit-Q: host created");

        gsap_binding_t qb1 = GSAP_INVALID_HANDLE, qb2 = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(qh, (gsap_view_ref_t){1001, 1, 0}, NULL, &qb1) == GSAP_STATUS_OK, "audit-Q: bind qb1");
        CHECK(gsap_host_bind(qh, (gsap_view_ref_t){1002, 1, 0}, NULL, &qb2) == GSAP_STATUS_OK, "audit-Q: bind qb2");

        /* Q1. Paused anim must NOT block AT_DEADLINE sleep clamp OR pollute stats */
        gsap_anim_desc_t d_imm = {0};
        d_imm.struct_size = sizeof(d_imm);
        d_imm.prop_count = 1;
        d_imm.prop_ids[0] = GSAP_PROP_X;
        d_imm.to_vals[0] = 100.0;
        d_imm.duration_ns = 500 * NS_PER_MS;
        d_imm.ease_id = GSAP_EASE_NONE;
        gsap_anim_t a_paused = 0;
        CHECK(gsap_host_animate(qh, qb1, &d_imm, &a_paused) == GSAP_STATUS_OK, "audit-Q1: start imm anim");
        CHECK(gsap_host_pause_anim(qh, a_paused) == GSAP_STATUS_OK, "audit-Q1: pause imm anim");

        gsap_anim_desc_t d_del = d_imm;
        d_del.delay_ns = 1000 * NS_PER_MS;
        gsap_anim_t a_del = 0;
        CHECK(gsap_host_animate(qh, qb2, &d_del, &a_del) == GSAP_STATUS_OK, "audit-Q1: start delayed anim");

        gsap_host_stats_t st = {0};
        gsap_host_get_stats(qh, &st);
        CHECK(st.active_anims == 0u && st.delayed_anims == 1u, "audit-Q1: stats exclude paused anim");

        gsap_wake_t wq = gsap_host_next_wake(qh);
        CHECK(wq.kind == GSAP_WAKE_AT_DEADLINE && wq.deadline_ns == 1000 * NS_PER_MS, "audit-Q1: wake AT_DEADLINE 1000ms");
        /* Sleep straight to 1050ms -> smart clamp lets 1000ms delay elapse + 50ms active (x == 10.0) */
        CHECK(gsap_host_advance(qh, 1050 * NS_PER_MS) == GSAP_STATUS_OK, "audit-Q1: advance past deadline");
        double qx2 = 0.0;
        CHECK(gsap_host_get_prop(qh, qb2, GSAP_PROP_X, &qx2) == GSAP_STATUS_OK, "audit-Q1: get_prop delayed");
        CHECK_NEAR(qx2, 10.0, 1e-3, "audit-Q1: paused anim did NOT break smart AT_DEADLINE clamp");

        /* Q2. Delayed anim paused mid-delay preserves remaining delay after resume */
        gsap_host_cancel_binding(qh, qb1, 0);
        gsap_host_cancel_binding(qh, qb2, 0);
        gsap_host_set_prop(qh, qb1, GSAP_PROP_X, 0.0);
        gsap_anim_t a_d2 = 0;
        CHECK(gsap_host_animate(qh, qb1, &d_del, &a_d2) == GSAP_STATUS_OK, "audit-Q2: start 1000ms delayed");
        CHECK(gsap_host_advance(qh, 1250 * NS_PER_MS) == GSAP_STATUS_OK, "audit-Q2: advance 200ms into delay");
        CHECK(gsap_host_pause_anim(qh, a_d2) == GSAP_STATUS_OK, "audit-Q2: pause mid-delay (800ms left)");
        CHECK(gsap_host_advance(qh, 2250 * NS_PER_MS) == GSAP_STATUS_OK, "audit-Q2: advance 1000ms while paused");
        CHECK(gsap_host_resume_anim(qh, a_d2) == GSAP_STATUS_OK, "audit-Q2: resume delayed anim");
        gsap_wake_t wq2 = gsap_host_next_wake(qh);
        CHECK(wq2.kind == GSAP_WAKE_AT_DEADLINE && wq2.deadline_ns >= 3000 * NS_PER_MS && wq2.deadline_ns <= 3100 * NS_PER_MS,
              "audit-Q2: resumed delayed anim preserves ~800ms remaining deadline");

        /* Q3. Bad struct_size in animate_batch rejected safely BEFORE copy */
        gsap_anim_desc_t bad_desc = d_imm;
        bad_desc.struct_size = 4u;
        gsap_binding_t b_arr[2] = { qb1, qb2 };
        CHECK(gsap_host_animate_batch(qh, b_arr, 2u, &bad_desc, 0u, NULL) == 0u,
              "audit-Q3: animate_batch rejects bad struct_size");

        /* Q4. Reverse completion emits GSAP_EV_REVERSE_COMPLETE and cleans up live_anim */
        gsap_host_cancel_binding(qh, qb1, 0);
        gsap_host_cancel_binding(qh, qb2, 0);
        gsap_host_set_prop(qh, qb1, GSAP_PROP_X, 0.0);
        gsap_anim_desc_t d_rev = d_imm;
        d_rev.duration_ns = 200 * NS_PER_MS;
        d_rev.cb_flags = GSAP_CB_REVERSE_COMPLETE;
        d_rev.user_tag = 4242u;
        gsap_anim_t a_rev = 0;
        CHECK(gsap_host_animate(qh, qb1, &d_rev, &a_rev) == GSAP_STATUS_OK, "audit-Q4: start anim for reverse");
        uint64_t qt = 2250 * NS_PER_MS;
        qt += 40 * NS_PER_MS; gsap_host_advance(qh, qt);
        qt += 40 * NS_PER_MS; gsap_host_advance(qh, qt);
        CHECK(gsap_host_reverse_anim(qh, a_rev) == GSAP_STATUS_OK, "audit-Q4: reverse_anim");
        for (int k = 0; k < 5; k++) { qt += 30 * NS_PER_MS; gsap_host_advance(qh, qt); }
        uint32_t rev_ev_n = gsap_host_drain_events(qh, NULL, NULL);
        CHECK(rev_ev_n == 1u, "audit-Q4: emitted GSAP_EV_REVERSE_COMPLETE");
        CHECK(gsap_host_next_wake(qh).kind == GSAP_WAKE_IDLE, "audit-Q4: reverse complete cleaned up live anim -> IDLE");

        /* Q5. All-settled spring emits COMPLETE; capacity overflow preserves competing tween; SHORTEN_10X velocity exact */
        gsap_host_set_prop(qh, qb2, GSAP_PROP_X, 50.0);
        gsap_spring_desc_t sp_settle = {0};
        sp_settle.struct_size = sizeof(sp_settle);
        sp_settle.prop_count = 1;
        sp_settle.prop_ids[0] = GSAP_PROP_X;
        sp_settle.to_vals[0] = 50.0;
        sp_settle.cb_flags = GSAP_CB_COMPLETE;
        CHECK(gsap_host_spring_to(qh, qb2, &sp_settle) == GSAP_STATUS_OK, "audit-Q5: all-settled spring_to");
        CHECK(gsap_host_drain_events(qh, NULL, NULL) == 1u, "audit-Q5: all-settled spring emitted COMPLETE");

        /* Fill spring pool (max_springs == max_anims == 8) then verify 9th fails WITHOUT killing competing tween! */
        gsap_binding_t fill_b = GSAP_INVALID_HANDLE;
        gsap_spring_desc_t sp_all = {0};
        sp_all.struct_size = sizeof(sp_all);
        sp_all.prop_count = 8u;
        for (uint32_t p = 0; p < 8u; p++) {
            sp_all.prop_ids[p] = p;
            sp_all.to_vals[p] = 100.0;
        }
        CHECK(gsap_host_bind(qh, (gsap_view_ref_t){2000u, 1u, 0u}, NULL, &fill_b) == GSAP_STATUS_OK, "audit-Q5: bind filler");
        CHECK(gsap_host_spring_to(qh, fill_b, &sp_all) == GSAP_STATUS_OK, "audit-Q5: fill 8 springs");
        gsap_host_set_prop(qh, qb1, GSAP_PROP_X, 0.0);
        gsap_anim_t a_keep = 0;
        CHECK(gsap_host_animate(qh, qb1, &d_imm, &a_keep) == GSAP_STATUS_OK, "audit-Q5: start competing tween");
        gsap_spring_desc_t sp_over = sp_settle;
        sp_over.to_vals[0] = 200.0;
        CHECK(gsap_host_spring_to(qh, qb1, &sp_over) == GSAP_STATUS_CAPACITY_EXCEEDED, "audit-Q5: 9th spring returns CAPACITY_EXCEEDED");
        double keep_prog = -1.0;
        CHECK(gsap_host_get_anim_progress(qh, a_keep, &keep_prog) == GSAP_STATUS_OK, "audit-Q5: competing tween survived failed spring_to");
        gsap_host_unbind(qh, fill_b);
        gsap_host_cancel_binding(qh, qb1, 0);

        /* SHORTEN_10X velocity check: v0 = +1000 px/s, dt = 1ms -> delta ~ +1.0 px (NOT +10.0 px!) */
        gsap_host_set_reduced_motion(qh, GSAP_REDUCED_MOTION_SHORTEN_10X);
        gsap_host_set_prop(qh, qb2, GSAP_PROP_X, 0.0);
        gsap_spring_desc_t sp10 = {0};
        sp10.struct_size = sizeof(sp10);
        sp10.prop_count = 1;
        sp10.prop_ids[0] = GSAP_PROP_X;
        sp10.to_vals[0] = 100.0;
        sp10.has_initial_vel = 1;
        sp10.initial_vel[0] = 1000.0;
        sp10.stiffness = 100.0;
        sp10.damping = 20.0;
        sp10.mass = 1.0;
        CHECK(gsap_host_spring_to(qh, qb2, &sp10) == GSAP_STATUS_OK, "audit-Q5: SHORTEN_10X spring_to");
        qt += 1 * NS_PER_MS;
        gsap_host_advance(qh, qt);
        double x10 = 0.0;
        CHECK(gsap_host_get_prop(qh, qb2, GSAP_PROP_X, &x10) == GSAP_STATUS_OK, "audit-Q5: get_prop after 1ms");
        CHECK(x10 > 0.5 && x10 < 2.5, "audit-Q5: SHORTEN_10X preserves real-time velocity (~1px/ms, no 10x spike)");

        gsap_host_destroy(qh);
    }

    /* R. v3.2 Analytical Spring Velocity Inspection (gsap_host_get_spring_velocity) */
    {
        gsap_host_config_t rcfg = gsap_host_default_config();
        rcfg.max_bindings = 8;
        rcfg.max_anims = 8;
        gsap_host_t *rh = NULL;
        CHECK(gsap_host_create(&rcfg, &rh) == GSAP_STATUS_OK && rh != NULL, "spring-vel: host created");

        gsap_binding_t rb = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(rh, (gsap_view_ref_t){3001, 1, 0}, NULL, &rb) == GSAP_STATUS_OK, "spring-vel: bind");

        double vel = -999.0;
        CHECK(gsap_host_get_spring_velocity(rh, rb, GSAP_PROP_X, &vel) == GSAP_STATUS_OK && fabs(vel) < 1e-12,
              "spring-vel: idle channel returns 0.0");

        gsap_spring_desc_t sd = {0};
        sd.struct_size = sizeof(sd);
        sd.prop_count = 1;
        sd.prop_ids[0] = GSAP_PROP_X;
        sd.to_vals[0] = 200.0;
        sd.stiffness = 220.0;
        sd.damping = 16.0;
        sd.mass = 1.0;
        CHECK(gsap_host_spring_to(rh, rb, &sd) == GSAP_STATUS_OK, "spring-vel: start spring");

        uint64_t rt = 0;
        for (int k = 0; k < 4; k++) {
            rt += 20 * NS_PER_MS;
            gsap_host_advance(rh, rt);
        }
        double vel_mid = 0.0;
        CHECK(gsap_host_get_spring_velocity(rh, rb, GSAP_PROP_X, &vel_mid) == GSAP_STATUS_OK && vel_mid > 200.0,
              "spring-vel: positive instantaneous velocity mid-flight (> 200 px/s)");
        double vel_y = -1.0;
        CHECK(gsap_host_get_spring_velocity(rh, rb, GSAP_PROP_Y, &vel_y) == GSAP_STATUS_OK && fabs(vel_y) < 1e-12,
              "spring-vel: untouched prop Y returns 0.0");

        /* Mid-flight retarget preserves exact instantaneous velocity right at elapsed=0! */
        sd.to_vals[0] = 20.0;
        CHECK(gsap_host_spring_to(rh, rb, &sd) == GSAP_STATUS_OK, "spring-vel: retarget mid-flight");
        double vel_retarget = 0.0;
        CHECK(gsap_host_get_spring_velocity(rh, rb, GSAP_PROP_X, &vel_retarget) == GSAP_STATUS_OK,
              "spring-vel: query right after retarget");
        CHECK_NEAR(vel_retarget, vel_mid, 1e-3, "spring-vel: C1 velocity continuity matches exact pre-retarget velocity");

        /* Settle -> velocity returns cleanly to 0.0 */
        for (int k = 0; k < 150; k++) {
            rt += 20 * NS_PER_MS;
            gsap_host_advance(rh, rt);
        }
        double vel_done = -1.0;
        CHECK(gsap_host_get_spring_velocity(rh, rb, GSAP_PROP_X, &vel_done) == GSAP_STATUS_OK && fabs(vel_done) < 1e-12,
              "spring-vel: settled spring velocity returns 0.0");

        /* Invalid prop / NULL / stale binding checks */
        CHECK(gsap_host_get_spring_velocity(rh, rb, GSAP_PROP_COUNT, &vel) == GSAP_STATUS_INVALID_ARG,
              "spring-vel: rejects out-of-range prop");
        CHECK(gsap_host_get_spring_velocity(rh, rb, GSAP_PROP_X, NULL) == GSAP_STATUS_INVALID_ARG,
              "spring-vel: rejects NULL out_velocity");
        gsap_host_unbind(rh, rb);
        CHECK(gsap_host_get_spring_velocity(rh, rb, GSAP_PROP_X, &vel) == GSAP_STATUS_STALE_HANDLE,
              "spring-vel: rejects stale binding");

        gsap_host_destroy(rh);
    }

    /* S. v3.3 Native Host Timeline Choreography (gsap_host_tl_*) */
    {
        alloc_tracker_t str = {0};
        gsap_host_config_t scfg = gsap_host_default_config();
        scfg.max_bindings = 16;
        scfg.max_anims = 32;
        scfg.max_timelines = 8;
        scfg.max_events = 64;
        scfg.alloc_fn = tracked_alloc;
        scfg.free_fn = tracked_free;
        scfg.alloc_ctx = &str;

        gsap_host_t *sh = NULL;
        CHECK(gsap_host_create(&scfg, &sh) == GSAP_STATUS_OK && sh != NULL, "host-tl: created");
        str.alloc_calls = 0; /* zero steady-state allocations from here on */

        gsap_binding_t b1 = GSAP_INVALID_HANDLE, b2 = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(sh, (gsap_view_ref_t){4001, 1, 0}, NULL, &b1) == GSAP_STATUS_OK, "host-tl: bind b1");
        CHECK(gsap_host_bind(sh, (gsap_view_ref_t){4002, 1, 0}, NULL, &b2) == GSAP_STATUS_OK, "host-tl: bind b2");

        /* ABI mismatch check */
        gsap_host_tl_desc_t bad_td = gsap_host_tl_default_desc();
        bad_td.struct_size = 4;
        gsap_host_tl_t bad_tl = 0;
        CHECK(gsap_host_tl_create(sh, &bad_td, &bad_tl) == GSAP_STATUS_ABI_MISMATCH, "host-tl: rejects bad struct_size");

        /* Create delayed timeline (200ms delay), check empty timeline stays IDLE */
        gsap_host_tl_desc_t td = gsap_host_tl_default_desc();
        td.delay_ns = 200 * NS_PER_MS;
        td.cb_flags = GSAP_CB_START | GSAP_CB_COMPLETE | GSAP_CB_REVERSE_COMPLETE;
        td.user_tag = 777;
        gsap_host_tl_t tl = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_tl_create(sh, &td, &tl) == GSAP_STATUS_OK && tl != GSAP_INVALID_HANDLE, "host-tl: create delayed tl");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IDLE, "host-tl: empty timeline does not spin wake");

        /* Add two sequential child tweens: b1.x 0->100 (0..500ms), b2.y 0->200 (500ms..1000ms) */
        gsap_anim_desc_t ad1 = {0};
        ad1.struct_size = sizeof(ad1);
        ad1.prop_count = 1;
        ad1.prop_ids[0] = GSAP_PROP_X;
        ad1.to_vals[0] = 100.0;
        ad1.ease_id = GSAP_EASE_NONE;
        ad1.duration_ns = 500 * NS_PER_MS;
        ad1.cb_flags = GSAP_CB_COMPLETE;
        ad1.user_tag = 101;

        gsap_anim_desc_t ad2 = {0};
        ad2.struct_size = sizeof(ad2);
        ad2.prop_count = 1;
        ad2.prop_ids[0] = GSAP_PROP_Y;
        ad2.to_vals[0] = 200.0;
        ad2.ease_id = GSAP_EASE_NONE;
        ad2.duration_ns = 500 * NS_PER_MS;
        ad2.cb_flags = GSAP_CB_COMPLETE;
        ad2.user_tag = 202;

        gsap_anim_t ch1 = 0, ch2 = 0;
        CHECK(gsap_host_tl_add(sh, tl, b1, &ad1, 0, &ch1) == GSAP_STATUS_OK && ch1 != GSAP_INVALID_HANDLE, "host-tl: add child 1");
        CHECK(gsap_host_tl_add(sh, tl, b2, &ad2, 500 * NS_PER_MS, &ch2) == GSAP_STATUS_OK && ch2 != GSAP_INVALID_HANDLE, "host-tl: add child 2");

        /* Delayed wake deadline */
        gsap_wake_t sw = gsap_host_next_wake(sh);
        CHECK(sw.kind == GSAP_WAKE_AT_DEADLINE && sw.deadline_ns == 200 * NS_PER_MS, "host-tl: delayed wake is AT_DEADLINE 200ms");

        gsap_host_stats_t sst = {0};
        gsap_host_get_stats(sh, &sst);
        CHECK(sst.delayed_anims == 1 && sst.active_anims == 0, "host-tl: stats reports 1 delayed timeline");

        /* Smart sleep past 200ms delay + 50ms active */
        uint64_t st = 250 * NS_PER_MS;
        CHECK(gsap_host_advance(sh, st) == GSAP_STATUS_OK, "host-tl: advance past delay");
        double vx = 0.0, vy = 0.0;
        gsap_host_get_prop(sh, b1, GSAP_PROP_X, &vx);
        gsap_host_get_prop(sh, b2, GSAP_PROP_Y, &vy);
        CHECK_NEAR(vx, 10.0, 0.5, "host-tl: child 1 moved to x=10 after 50ms active");
        CHECK_NEAR(vy, 0.0, 1e-6, "host-tl: child 2 still at y=0");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IMMEDIATE, "host-tl: active wake is IMMEDIATE");

        /* Verify dirty spans emitted for b1 */
        gsap_change_span_t sp = {0};
        CHECK(gsap_host_read_changes(sh, &sp) == GSAP_STATUS_OK && sp.count >= 1, "host-tl: dirty change emitted");
        CHECK(gsap_host_acknowledge(sh, sp.change_gen) == GSAP_STATUS_OK, "host-tl: ack changes");

        /* Pause -> wake becomes IDLE and clock advance holds position */
        CHECK(gsap_host_tl_pause(sh, tl) == GSAP_STATUS_OK, "host-tl: pause");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IDLE, "host-tl: paused timeline wake is IDLE");
        st += 100 * NS_PER_MS;
        gsap_host_advance(sh, st);
        gsap_host_get_prop(sh, b1, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 10.0, 0.5, "host-tl: paused holds x=10");

        /* Seek to 750ms -> b1.x=100, b2.y=100 + immediately visible in dirty span! */
        CHECK(gsap_host_tl_seek(sh, tl, 750 * NS_PER_MS) == GSAP_STATUS_OK, "host-tl: seek 750ms");
        gsap_host_get_prop(sh, b1, GSAP_PROP_X, &vx);
        gsap_host_get_prop(sh, b2, GSAP_PROP_Y, &vy);
        CHECK_NEAR(vx, 100.0, 1e-6, "host-tl: seek 750ms sets b1.x=100");
        CHECK_NEAR(vy, 100.0, 1e-6, "host-tl: seek 750ms sets b2.y=100");
        CHECK(gsap_host_read_changes(sh, &sp) == GSAP_STATUS_OK && sp.count == 2, "host-tl: seek harvested both dirty bindings");
        gsap_host_acknowledge(sh, sp.change_gen);

        double prog = 0.0;
        uint64_t t_ns = 0;
        CHECK(gsap_host_tl_get_progress(sh, tl, &prog) == GSAP_STATUS_OK && fabs(prog - 0.75) < 1e-6, "host-tl: progress=0.75");
        CHECK(gsap_host_tl_get_time(sh, tl, &t_ns) == GSAP_STATUS_OK && t_ns == 750 * NS_PER_MS, "host-tl: time=750ms");

        /* Set timeScale(2.0), resume, advance 150ms (300ms timeline time) -> completes at 1000ms! */
        CHECK(gsap_host_tl_set_timescale(sh, tl, 2.0) == GSAP_STATUS_OK, "host-tl: timescale 2.0");
        CHECK(gsap_host_tl_resume(sh, tl) == GSAP_STATUS_OK, "host-tl: resume");
        for (int k = 0; k < 3; k++) {
            st += 50 * NS_PER_MS;
            gsap_host_advance(sh, st);
        }
        gsap_host_get_prop(sh, b2, GSAP_PROP_Y, &vy);
        CHECK_NEAR(vy, 200.0, 1e-6, "host-tl: 2x resumed completes b2.y=200");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IDLE, "host-tl: completed timeline wake is IDLE");

        /* Drain events: must include timeline START + COMPLETE (user_tag=777, binding=0) + child COMPLETE */
        tl_ev_collector_t scnt = {0};
        uint32_t d_ev = gsap_host_drain_events(sh, on_tl_ev_collect, &scnt);
        CHECK(d_ev >= 2 && scnt.tl_start >= 1 && scnt.tl_complete == 1 && scnt.child_complete >= 1,
              "host-tl: drained timeline START/COMPLETE and child COMPLETE events");

        /* Reverse completed timeline back to 0 -> b1.x=0, b2.y=0 + REVERSE_COMPLETE */
        CHECK(gsap_host_tl_reverse(sh, tl) == GSAP_STATUS_OK, "host-tl: reverse");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IMMEDIATE, "host-tl: reversed wake is IMMEDIATE");
        for (int k = 0; k < 12; k++) {
            st += 50 * NS_PER_MS;
            gsap_host_advance(sh, st);
        }
        gsap_host_get_prop(sh, b1, GSAP_PROP_X, &vx);
        gsap_host_get_prop(sh, b2, GSAP_PROP_Y, &vy);
        CHECK_NEAR(vx, 0.0, 1e-6, "host-tl: reverse restores b1.x=0");
        CHECK_NEAR(vy, 0.0, 1e-6, "host-tl: reverse restores b2.y=0");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IDLE, "host-tl: reverse-completed wake is IDLE");
        tl_ev_collector_t rcnt = {0};
        gsap_host_drain_events(sh, on_tl_ev_collect, &rcnt);
        CHECK(rcnt.tl_rev_complete == 1, "host-tl: drained timeline REVERSE_COMPLETE event");

        /* Restart works cleanly */
        CHECK(gsap_host_tl_restart(sh, tl) == GSAP_STATUS_OK, "host-tl: restart");
        st += 50 * NS_PER_MS;
        gsap_host_advance(sh, st);
        gsap_host_get_prop(sh, b1, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 20.0, 0.5, "host-tl: restart @2x moves b1.x=20 after 50ms");

        /* Destroy frees timeline + children; stale handle rejected */
        CHECK(gsap_host_tl_destroy(sh, tl) == GSAP_STATUS_OK, "host-tl: destroy");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IDLE, "host-tl: wake IDLE after destroy");
        CHECK(gsap_host_tl_play(sh, tl) == GSAP_STATUS_STALE_HANDLE, "host-tl: stale handle rejected after destroy");
        /* Audit H-1/H-2/H-3/H-4 regressions */
        gsap_host_tl_desc_t td2 = gsap_host_tl_default_desc();
        td2.delay_ns = 5000 * NS_PER_MS; /* 5s delay */
        gsap_host_tl_t tl2 = GSAP_INVALID_HANDLE;
        gsap_anim_t tl2_ch = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_tl_create(sh, &td2, &tl2) == GSAP_STATUS_OK, "audit-H1: create 5s delayed tl");
        /* H-4: active spring on b1 must NOT be killed by delayed timeline child add */
        gsap_spring_desc_t h4sp = {0};
        h4sp.struct_size = sizeof(h4sp);
        h4sp.prop_count = 1;
        h4sp.prop_ids[0] = GSAP_PROP_X;
        h4sp.to_vals[0] = 50.0;
        CHECK(gsap_host_spring_to(sh, b1, &h4sp) == GSAP_STATUS_OK, "audit-H4: start host spring");
        ad1.overwrite = GSAP_OVERWRITE_AUTO;
        CHECK(gsap_host_tl_add(sh, tl2, b1, &ad1, 0, &tl2_ch) == GSAP_STATUS_OK, "audit-H4: add delayed child");
        double h4_vel = 0.0;
        st += 16 * NS_PER_MS;
        gsap_host_advance(sh, st);
        CHECK(gsap_host_get_spring_velocity(sh, b1, GSAP_PROP_X, &h4_vel) == GSAP_STATUS_OK && fabs(h4_vel) > 1.0,
              "audit-H4: delayed timeline child did NOT prematurely kill active spring");
        gsap_host_cancel_binding(sh, b1, (uint16_t)(1u << GSAP_PROP_X));
        /* Re-add child for H-1 & H-2 */
        ad1.overwrite = GSAP_OVERWRITE_NONE;
        CHECK(gsap_host_tl_add(sh, tl2, b1, &ad1, 0, &tl2_ch) == GSAP_STATUS_OK, "audit-H1/H2: re-add child");
        /* H-2: timeline-owned child rejected by gsap_host_resume_anim (prevents delayed_anim_count leak!) */
        CHECK(gsap_host_resume_anim(sh, tl2_ch) == GSAP_STATUS_INVALID_ARG, "audit-H2: resume_anim rejects timeline-owned child");
        /* H-1: seeking a 5s delayed timeline resets start_time so next advance moves immediately (no 5s spin) */
        CHECK(gsap_host_tl_seek(sh, tl2, 100 * NS_PER_MS) == GSAP_STATUS_OK, "audit-H1: seek delayed tl to 100ms");
        st += 50 * NS_PER_MS;
        gsap_host_advance(sh, st);
        uint64_t t2_ns = 0;
        CHECK(gsap_host_tl_get_time(sh, tl2, &t2_ns) == GSAP_STATUS_OK && t2_ns >= 145 * NS_PER_MS,
              "audit-H1: delayed timeline advanced immediately after seek (no 5s wake spin)");
        CHECK(gsap_host_tl_destroy(sh, tl2) == GSAP_STATUS_OK, "audit-H1: destroy tl2");

        /* H-3: huge idle clock jump (> 1e15ns) stays clamped and leaves host healthy */
        st += 2000000000000000ULL;
        CHECK(gsap_host_advance(sh, st) == GSAP_STATUS_OK, "audit-H3: huge idle clock jump handled cleanly");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IDLE, "audit-H3: idle wake preserved after huge jump");

        /* v3.4 Host Timeline Labels (add_label / get_label / seek_label) */
        gsap_host_tl_desc_t ld = gsap_host_tl_default_desc();
        ld.paused = 1u;
        gsap_host_tl_t ltl = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_tl_create(sh, &ld, &ltl) == GSAP_STATUS_OK, "host-tl-label: create");
        ad1.overwrite = GSAP_OVERWRITE_NONE;
        gsap_host_set_prop(sh, b1, GSAP_PROP_X, 0.0);
        CHECK(gsap_host_tl_add(sh, ltl, b1, &ad1, 0, NULL) == GSAP_STATUS_OK, "host-tl-label: add child");
        CHECK(gsap_host_tl_add_label(sh, ltl, "half", 250 * NS_PER_MS) == GSAP_STATUS_OK, "host-tl-label: add 'half'");
        CHECK(gsap_host_tl_add_label(sh, ltl, "", 0) == GSAP_STATUS_INVALID_ARG, "host-tl-label: rejects empty name");
        uint64_t lt_ns = 0;
        CHECK(gsap_host_tl_get_label(sh, ltl, "half", &lt_ns) == GSAP_STATUS_OK && lt_ns == 250 * NS_PER_MS,
              "host-tl-label: get_label('half') == 250ms");
        CHECK(gsap_host_tl_get_label(sh, ltl, "missing", &lt_ns) == GSAP_STATUS_INVALID_ARG,
              "host-tl-label: missing label returns INVALID_ARG");
        CHECK(gsap_host_tl_seek_label(sh, ltl, "half") == GSAP_STATUS_OK, "host-tl-label: seek_label('half')");
        gsap_host_get_prop(sh, b1, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 50.0, 1e-4, "host-tl-label: seek_label('half') sets b1.x=50");
        gsap_change_span_t lsp = {0};
        CHECK(gsap_host_read_changes(sh, &lsp) == GSAP_STATUS_OK && lsp.count >= 1,
              "host-tl-label: seek_label emits immediate dirty span");
        gsap_host_acknowledge(sh, lsp.change_gen);
        CHECK(gsap_host_tl_destroy(sh, ltl) == GSAP_STATUS_OK, "host-tl-label: destroy");
        CHECK(gsap_host_tl_seek_label(sh, ltl, "half") == GSAP_STATUS_STALE_HANDLE,
              "host-tl-label: stale timeline rejected");

        /* Audit #9 F-1..F-8 regressions */
        /* F-6 & F-7: reject >=32-byte label prefix collision & >=1.8e19 time_ns */
        gsap_host_tl_desc_t fd = gsap_host_tl_default_desc();
        fd.repeat = 2;
        fd.yoyo = 1;
        fd.cb_flags = GSAP_CB_COMPLETE | GSAP_CB_REPEAT;
        fd.user_tag = 777;
        gsap_host_tl_t ftl = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_tl_create(sh, &fd, &ftl) == GSAP_STATUS_OK, "audit9: create repeating tl");
        CHECK(gsap_host_tl_add_label(sh, ftl, "01234567890123456789012345678901_too_long", 10 * NS_PER_MS) == GSAP_STATUS_INVALID_ARG,
              "audit9-F6: rejects >=32-byte label name (no silent prefix collision)");
        CHECK(gsap_host_tl_add_label(sh, ftl, "huge", 18000000000000000000ULL) == GSAP_STATUS_INVALID_ARG,
              "audit9-F7: rejects >=1.8e19ns label timestamp");
        CHECK(gsap_host_tl_add(sh, ftl, b1, &ad1, 0, NULL) == GSAP_STATUS_OK, "audit9-F5: add child");
        CHECK(gsap_host_tl_add_label(sh, ftl, "mid", 250 * NS_PER_MS) == GSAP_STATUS_OK, "audit9-F5: add 'mid'");
        /* Advance into iteration 1 (600ms > 500ms duration), then seek_label("mid") -> no spurious repeat on next tick! */
        for (int f = 0; f < 12; f++) { st += 50 * NS_PER_MS; gsap_host_advance(sh, st); }
        gsap_host_drain_events(sh, NULL, NULL);
        CHECK(gsap_host_tl_seek_label(sh, ftl, "mid") == GSAP_STATUS_OK, "audit9-F5: seek_label('mid') from iter 1");
        tl_ev_collector_t f5_ev = {0};
        st += 50 * NS_PER_MS;
        gsap_host_advance(sh, st);
        gsap_host_drain_events(sh, on_tl_ev_collect, &f5_ev);
        CHECK(f5_ev.tl_repeat == 0, "audit9-F5: seek_label resets iteration (no spurious GSAP_EV_REPEAT)");
        /* F-1: cancelling/unbinding sole child of active repeating timeline MUST return GSAP_WAKE_IDLE! */
        CHECK(gsap_host_cancel_binding(sh, b1, 0xFFFFu) == GSAP_STATUS_OK, "audit9-F1: cancel sole child binding");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IDLE, "audit9-F1: empty repeating timeline wakes IDLE (matches TLA+)");
        CHECK(gsap_host_tl_destroy(sh, ftl) == GSAP_STATUS_OK, "audit9-F1: destroy ftl");

        /* F-3: seeking a COMPLETED timeline back to < duration reactivates it and re-emits COMPLETE */
        gsap_host_tl_desc_t c3d = gsap_host_tl_default_desc();
        c3d.cb_flags = GSAP_CB_COMPLETE;
        c3d.user_tag = 777;
        gsap_host_tl_t c3tl = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_tl_create(sh, &c3d, &c3tl) == GSAP_STATUS_OK, "audit9-F3: create tl");
        CHECK(gsap_host_tl_add(sh, c3tl, b1, &ad1, 0, NULL) == GSAP_STATUS_OK, "audit9-F3: add child");
        CHECK(gsap_host_tl_add_label(sh, c3tl, "mid", 250 * NS_PER_MS) == GSAP_STATUS_OK, "audit9-F3: add 'mid'");
        for (int f = 0; f < 12; f++) { st += 50 * NS_PER_MS; gsap_host_advance(sh, st); }
        tl_ev_collector_t f3_ev = {0};
        gsap_host_drain_events(sh, on_tl_ev_collect, &f3_ev);
        CHECK(f3_ev.tl_complete == 1, "audit9-F3: initial COMPLETE emitted");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IDLE, "audit9-F3: IDLE when completed");
        CHECK(gsap_host_tl_seek_label(sh, c3tl, "mid") == GSAP_STATUS_OK, "audit9-F3: seek_label('mid') on COMPLETED tl");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IMMEDIATE, "audit9-F3: seek on COMPLETED tl reactivates wake");
        for (int f = 0; f < 8; f++) { st += 50 * NS_PER_MS; gsap_host_advance(sh, st); }
        gsap_host_drain_events(sh, on_tl_ev_collect, &f3_ev);
        CHECK(f3_ev.tl_complete == 2, "audit9-F3: COMPLETE re-emitted after seeking back from COMPLETED");
        /* F-2: spring preemption clears timeline child metadata cleanly */
        CHECK(gsap_host_tl_restart(sh, c3tl) == GSAP_STATUS_OK, "audit9-F2: restart c3tl");
        CHECK(gsap_host_spring_to(sh, b1, &h4sp) == GSAP_STATUS_OK, "audit9-F2: spring preempts timeline child");
        gsap_host_cancel_binding(sh, b1, 0xFFFFu);
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IDLE, "audit9-F2: host IDLE after preempted child & spring cleared");
        CHECK(gsap_host_tl_destroy(sh, c3tl) == GSAP_STATUS_OK, "audit9-F2: destroy c3tl");

        CHECK(str.alloc_calls == 0, "host-tl: ZERO steady-state heap allocations across full timeline & audit lifecycle");

        gsap_host_destroy(sh);

        /* F-8: COMPLETE_IMMEDIATELY reduced motion maps non-zero label to 1ns (to_val) instead of 0ns (from_val) */
        gsap_host_config_t rmcfg = gsap_host_default_config();
        rmcfg.reduced_motion = GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY;
        gsap_host_t *rmh = NULL;
        CHECK(gsap_host_create(&rmcfg, &rmh) == GSAP_STATUS_OK, "audit9-F8: create COMPLETE_IMMEDIATELY host");
        gsap_binding_t rmb = GSAP_INVALID_HANDLE;
        gsap_view_ref_t rmv = { 77, 1, 0 };
        CHECK(gsap_host_bind(rmh, rmv, NULL, &rmb) == GSAP_STATUS_OK, "audit9-F8: bind");
        gsap_host_tl_desc_t rmd = gsap_host_tl_default_desc();
        rmd.paused = 1u;
        gsap_host_tl_t rmtl = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_tl_create(rmh, &rmd, &rmtl) == GSAP_STATUS_OK, "audit9-F8: create tl");
        CHECK(gsap_host_tl_add(rmh, rmtl, rmb, &ad1, 0, NULL) == GSAP_STATUS_OK, "audit9-F8: add child");
        CHECK(gsap_host_tl_add_label(rmh, rmtl, "end", 500 * NS_PER_MS) == GSAP_STATUS_OK, "audit9-F8: add 'end' label");
        uint64_t rmt = 0;
        CHECK(gsap_host_tl_get_label(rmh, rmtl, "end", &rmt) == GSAP_STATUS_OK && rmt == 1u, "audit9-F8: 'end' label mapped to 1ns");
        CHECK(gsap_host_tl_seek_label(rmh, rmtl, "end") == GSAP_STATUS_OK, "audit9-F8: seek_label('end')");
        double rmvx = 0.0;
        gsap_host_get_prop(rmh, rmb, GSAP_PROP_X, &rmvx);
        CHECK_NEAR(rmvx, 100.0, 1e-4, "audit9-F8: seek_label('end') under COMPLETE_IMMEDIATELY lands at to_val=100");
        gsap_host_destroy(rmh);
    }

    /* T. Native Host Multi-Step Keyframe Sequences (gsap_host_animate_keyframes + auto-reclaim + tl_get_duration) */
    {
        alloc_tracker_t ktr = {0};
        gsap_host_config_t kcfg = gsap_host_default_config();
        kcfg.max_bindings = 16;
        kcfg.max_anims = 64;
        kcfg.max_timelines = 5; /* tiny 4-user-timeline pool proves auto-reclaim never leaks! */
        kcfg.alloc_fn = tracked_alloc;
        kcfg.free_fn = tracked_free;
        kcfg.alloc_ctx = &ktr;
        gsap_host_t *kh = NULL;
        CHECK(gsap_host_create(&kcfg, &kh) == GSAP_STATUS_OK, "host-kf: create");
        ktr.alloc_calls = 0;

        gsap_binding_t kb = GSAP_INVALID_HANDLE;
        gsap_view_ref_t kv = { 901, 1, 0 };
        CHECK(gsap_host_bind(kh, kv, NULL, &kb) == GSAP_STATUS_OK, "host-kf: bind");
        gsap_host_set_prop(kh, kb, GSAP_PROP_X, 0.0);
        gsap_host_set_prop(kh, kb, GSAP_PROP_OPACITY, 1.0);

        /* 3-step chained keyframe sequence: x 0 -> 100 (200ms) -> -40 (200ms) -> 20 (100ms), total = 500ms */
        gsap_keyframe_step_t steps[3];
        memset(steps, 0, sizeof(steps));
        steps[0].prop_count = 1; steps[0].prop_ids[0] = GSAP_PROP_X; steps[0].vals[0] = 100.0;
        steps[0].duration_ns = 200 * NS_PER_MS; steps[0].ease_id = GSAP_EASE_NONE;
        steps[1].prop_count = 2; steps[1].prop_ids[0] = GSAP_PROP_X; steps[1].vals[0] = -40.0;
        steps[1].prop_ids[1] = GSAP_PROP_OPACITY; steps[1].vals[1] = 0.5;
        steps[1].duration_ns = 200 * NS_PER_MS; steps[1].ease_id = GSAP_EASE_NONE;
        steps[2].prop_count = 2; steps[2].prop_ids[0] = GSAP_PROP_X; steps[2].vals[0] = 20.0;
        steps[2].prop_ids[1] = GSAP_PROP_OPACITY; steps[2].vals[1] = 1.0;
        steps[2].duration_ns = 100 * NS_PER_MS; steps[2].ease_id = GSAP_EASE_NONE;

        gsap_keyframe_seq_desc_t kdesc = gsap_keyframe_seq_default_desc();
        kdesc.steps = steps;
        kdesc.step_count = 3;
        kdesc.cb_flags = GSAP_CB_START | GSAP_CB_COMPLETE;
        kdesc.user_tag = 888;

        /* Owned handle mode: verify tl_get_duration == 500ms, mid-step interpolation & backward seek */
        gsap_host_tl_t ktl = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_animate_keyframes(kh, kb, &kdesc, &ktl) == GSAP_STATUS_OK && ktl != GSAP_INVALID_HANDLE,
              "host-kf: create owned 3-step sequence");
        uint64_t kdur = 0;
        CHECK(gsap_host_tl_get_duration(kh, ktl, &kdur) == GSAP_STATUS_OK && kdur == 500 * NS_PER_MS,
              "host-kf: tl_get_duration == 500ms");

        double vx = 0.0, vo = 0.0;
        /* Step 0 not clobbered by step 1/2 at t=0 */
        gsap_host_get_prop(kh, kb, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 0.0, 1e-4, "host-kf: t=0 preserves initial x=0 (future steps did not immediateRender)");

        uint64_t kt = 100 * NS_PER_MS;
        gsap_host_advance(kh, kt); /* midpoint of step 0 (0..100 -> 50) */
        gsap_host_get_prop(kh, kb, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 50.0, 0.5, "host-kf: t=100ms step 0 midpoint x=50");

        for (int f = 0; f < 4; f++) { kt += 50 * NS_PER_MS; gsap_host_advance(kh, kt); } /* t=300ms: midpoint of step 1 (100 -> -40 => 30, opacity 0.75) */
        gsap_host_get_prop(kh, kb, GSAP_PROP_X, &vx);
        gsap_host_get_prop(kh, kb, GSAP_PROP_OPACITY, &vo);
        CHECK_NEAR(vx, 30.0, 0.5, "host-kf: t=300ms step 1 midpoint x=30");
        CHECK_NEAR(vo, 0.75, 0.02, "host-kf: t=300ms step 1 midpoint opacity=0.75");

        /* Backward seek to t=100ms restores step 0 value cleanly */
        CHECK(gsap_host_tl_seek(kh, ktl, 100 * NS_PER_MS) == GSAP_STATUS_OK, "host-kf: backward seek to 100ms");
        gsap_host_get_prop(kh, kb, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 50.0, 0.5, "host-kf: backward seek t=100ms x=50");
        CHECK(gsap_host_tl_destroy(kh, ktl) == GSAP_STATUS_OK, "host-kf: destroy owned ktl");

        /* Fire-and-forget auto-reclaim stress: 40 sequential bursts on a 4-timeline pool! */
        gsap_host_set_prop(kh, kb, GSAP_PROP_X, 0.0);
        int kf_completes = 0;
        for (int burst = 0; burst < 40; burst++) {
            CHECK(gsap_host_animate_keyframes(kh, kb, &kdesc, NULL) == GSAP_STATUS_OK,
                  "host-kf: fire-and-forget burst succeeds without pool leak");
            for (int f = 0; f < 12; f++) { kt += 50 * NS_PER_MS; gsap_host_advance(kh, kt); }
            tl_ev_collector_t kev = {0};
            gsap_host_drain_events(kh, on_tl_ev_collect, &kev);
            kf_completes += kev.child_complete; /* binding-tagged COMPLETE arrives cleanly even after auto-reclaim! */
        }
        CHECK(kf_completes == 40, "host-kf: all 40 fire-and-forget COMPLETE events delivered");
        CHECK(gsap_host_next_wake(kh).kind == GSAP_WAKE_IDLE, "host-kf: wake IDLE after auto-reclaim");
        gsap_host_get_prop(kh, kb, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 20.0, 1e-4, "host-kf: final step value x=20");

        /* Validation: paused=1 without out_tl rejected; NaN rejected atomically */
        kdesc.paused = 1;
        CHECK(gsap_host_animate_keyframes(kh, kb, &kdesc, NULL) == GSAP_STATUS_INVALID_ARG,
              "host-kf: rejects paused=1 with out_tl==NULL");
        kdesc.paused = 0;
        steps[2].vals[0] = NAN;
        CHECK(gsap_host_animate_keyframes(kh, kb, &kdesc, NULL) == GSAP_STATUS_INVALID_ARG,
              "host-kf: rejects NaN step value");
        steps[2].vals[0] = 20.0;

        CHECK(ktr.alloc_calls == 0, "host-kf: ZERO steady-state heap allocations across 40 keyframe bursts");
        gsap_host_destroy(kh);

        /* Reduced motion COMPLETE_IMMEDIATELY jumps straight to final keyframe values */
        gsap_host_config_t krm = gsap_host_default_config();
        krm.reduced_motion = GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY;
        gsap_host_t *krmh = NULL;
        CHECK(gsap_host_create(&krm, &krmh) == GSAP_STATUS_OK, "host-kf-rm: create");
        gsap_binding_t krmb = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(krmh, kv, NULL, &krmb) == GSAP_STATUS_OK, "host-kf-rm: bind");
        gsap_host_set_prop(krmh, krmb, GSAP_PROP_X, 0.0);
        CHECK(gsap_host_animate_keyframes(krmh, krmb, &kdesc, NULL) == GSAP_STATUS_OK, "host-kf-rm: instant complete");
        gsap_host_get_prop(krmh, krmb, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 20.0, 1e-4, "host-kf-rm: jumped directly to final step x=20");

        /* C-6: COMPLETE_IMMEDIATELY + paused=1 + out_tl honors paused state instead of jumping immediately */
        gsap_host_set_prop(krmh, krmb, GSAP_PROP_X, 0.0);
        kdesc.paused = 1;
        gsap_host_tl_t krm_tl = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_animate_keyframes(krmh, krmb, &kdesc, &krm_tl) == GSAP_STATUS_OK, "C-6: COMPLETE_IMMEDIATELY paused");
        gsap_host_get_prop(krmh, krmb, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 0.0, 1e-4, "C-6: paused COMPLETE_IMMEDIATELY holds x=0 before resume");
        uint64_t krm_dur = 0;
        CHECK(gsap_host_tl_get_duration(krmh, krm_tl, &krm_dur) == GSAP_STATUS_OK && krm_dur >= 1ULL, "C-6: paused tl has >=1ns dur");
        CHECK(gsap_host_tl_resume(krmh, krm_tl) == GSAP_STATUS_OK, "C-6: resume");
        gsap_host_advance(krmh, 10ULL * NS_PER_MS);
        gsap_host_get_prop(krmh, krmb, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 20.0, 1e-4, "C-6: reached final x=20 after resume+advance");
        gsap_host_tl_destroy(krmh, krm_tl);
        kdesc.paused = 0;
        gsap_host_destroy(krmh);

        /* C-1: Rapid fire-and-forget overwrite spam WITHOUT advance() on max_timelines=2 host reclaims slots */
        gsap_host_config_t tc1 = gsap_host_default_config();
        tc1.max_bindings = 8;
        tc1.max_anims = 32;
        tc1.max_timelines = 2;
        gsap_host_t *h1 = NULL;
        CHECK(gsap_host_create(&tc1, &h1) == GSAP_STATUS_OK, "C-1: create tiny max_timelines=2 host");
        gsap_binding_t b1 = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(h1, kv, NULL, &b1) == GSAP_STATUS_OK, "C-1: bind");
        int c1_ok = 1;
        for (int burst = 0; burst < 16; burst++) {
            if (gsap_host_animate_keyframes(h1, b1, &kdesc, NULL) != GSAP_STATUS_OK) {
                c1_ok = 0;
                break;
            }
        }
        CHECK(c1_ok, "C-1: 16 back-to-back fire-and-forget overwrites succeed with max_timelines=2");
        CHECK(gsap_host_cancel_binding(h1, b1, 0xFFFFu) == GSAP_STATUS_OK, "C-1: cancel_binding sweeps idle auto-destroy tls");
        CHECK(gsap_host_animate_keyframes(h1, b1, &kdesc, NULL) == GSAP_STATUS_OK, "C-1: post-cancel keyframe succeeds");
        CHECK(gsap_host_unbind(h1, b1) == GSAP_STATUS_OK, "C-1: unbind sweeps idle auto-destroy tls");
        gsap_binding_t b1b = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(h1, (gsap_view_ref_t){ 901, 1, 0 }, NULL, &b1b) == GSAP_STATUS_OK, "C-1: rebind");
        CHECK(gsap_host_animate_keyframes(h1, b1b, &kdesc, NULL) == GSAP_STATUS_OK, "C-1: post-unbind keyframe succeeds");
        gsap_host_destroy(h1);

        /* C-2: Partial-overlap overwrite strips only conflicting prop (X), preserving OPACITY */
        gsap_host_config_t tc2 = gsap_host_default_config();
        gsap_host_t *h2 = NULL;
        CHECK(gsap_host_create(&tc2, &h2) == GSAP_STATUS_OK, "C-2: create");
        gsap_binding_t b2 = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(h2, kv, NULL, &b2) == GSAP_STATUS_OK, "C-2: bind");
        gsap_host_set_prop(h2, b2, GSAP_PROP_X, 0.0);
        gsap_host_set_prop(h2, b2, GSAP_PROP_OPACITY, 1.0);
        gsap_anim_desc_t ad2 = {0};
        ad2.struct_size = sizeof(ad2);
        ad2.prop_count = 2;
        ad2.prop_ids[0] = GSAP_PROP_X;       ad2.to_vals[0] = 500.0;
        ad2.prop_ids[1] = GSAP_PROP_OPACITY; ad2.to_vals[1] = 0.2;
        ad2.duration_ns = 200ULL * NS_PER_MS;
        ad2.ease_id = GSAP_EASE_NONE;
        gsap_anim_t a2 = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_animate(h2, b2, &ad2, &a2) == GSAP_STATUS_OK, "C-2: start {X, OPACITY} tween");
        /* Overwrite ONLY X via X-only keyframe sequence (should strip X from ad2 while preserving OPACITY!) */
        gsap_keyframe_step_t c2_step;
        memset(&c2_step, 0, sizeof(c2_step));
        c2_step.prop_count = 1;
        c2_step.prop_ids[0] = GSAP_PROP_X;
        c2_step.vals[0] = 80.0;
        c2_step.duration_ns = 200ULL * NS_PER_MS;
        c2_step.ease_id = GSAP_EASE_NONE;
        gsap_keyframe_seq_desc_t kd2 = gsap_keyframe_seq_default_desc();
        kd2.steps = &c2_step;
        kd2.step_count = 1;
        CHECK(gsap_host_animate_keyframes(h2, b2, &kd2, NULL) == GSAP_STATUS_OK, "C-2: launch {X} keyframe seq");
        gsap_host_advance(h2, 100ULL * NS_PER_MS); /* 50% of ad2 (OPACITY=0.6), keyframe X at 100ms=40 */
        double op2 = 0.0;
        gsap_host_get_prop(h2, b2, GSAP_PROP_X, &vx);
        gsap_host_get_prop(h2, b2, GSAP_PROP_OPACITY, &op2);
        CHECK_NEAR(vx, 40.0, 1e-2, "C-2: keyframe owns X=40 at 100ms");
        CHECK_NEAR(op2, 0.6, 1e-2, "C-2: surviving OPACITY tween reached 0.6 at 100ms");
        gsap_host_destroy(h2);

        /* C-3: SHORTEN_10X keeps tiny-duration steps contiguous without overlap */
        gsap_host_config_t tc3 = gsap_host_default_config();
        tc3.reduced_motion = GSAP_REDUCED_MOTION_SHORTEN_10X;
        gsap_host_t *h3 = NULL;
        CHECK(gsap_host_create(&tc3, &h3) == GSAP_STATUS_OK, "C-3: create SHORTEN_10X host");
        gsap_binding_t b3 = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(h3, kv, NULL, &b3) == GSAP_STATUS_OK, "C-3: bind");
        gsap_keyframe_step_t tiny_steps[2];
        memset(tiny_steps, 0, sizeof(tiny_steps));
        tiny_steps[0].prop_count = 1; tiny_steps[0].prop_ids[0] = GSAP_PROP_X; tiny_steps[0].vals[0] = 10.0; tiny_steps[0].duration_ns = 5ULL;
        tiny_steps[1].prop_count = 1; tiny_steps[1].prop_ids[0] = GSAP_PROP_X; tiny_steps[1].vals[0] = 30.0; tiny_steps[1].duration_ns = 15ULL;
        gsap_keyframe_seq_desc_t kd3 = gsap_keyframe_seq_default_desc();
        kd3.steps = tiny_steps;
        kd3.step_count = 2;
        gsap_host_tl_t tl3 = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_animate_keyframes(h3, b3, &kd3, &tl3) == GSAP_STATUS_OK, "C-3: tiny SHORTEN_10X keyframes");
        uint64_t dur3 = 0;
        CHECK(gsap_host_tl_get_duration(h3, tl3, &dur3) == GSAP_STATUS_OK && dur3 == 2ULL, "C-3: contiguous duration = 1ns + 1ns = 2ns");
        gsap_host_advance(h3, 10ULL);
        gsap_host_get_prop(h3, b3, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 30.0, 1e-3, "C-3: completes cleanly at x=30");
        gsap_host_tl_destroy(h3, tl3);
        gsap_host_destroy(h3);

        /* C-4: Duplicate prop_ids inside a single step rejected */
        gsap_host_config_t tc4 = gsap_host_default_config();
        gsap_host_t *h4 = NULL;
        CHECK(gsap_host_create(&tc4, &h4) == GSAP_STATUS_OK, "C-4: create");
        gsap_binding_t b4 = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(h4, kv, NULL, &b4) == GSAP_STATUS_OK, "C-4: bind");
        gsap_keyframe_step_t dup_step;
        memset(&dup_step, 0, sizeof(dup_step));
        dup_step.prop_count = 2;
        dup_step.prop_ids[0] = GSAP_PROP_X; dup_step.vals[0] = 10.0;
        dup_step.prop_ids[1] = GSAP_PROP_X; dup_step.vals[1] = 20.0;
        dup_step.duration_ns = 50ULL * NS_PER_MS;
        gsap_keyframe_seq_desc_t kd4 = gsap_keyframe_seq_default_desc();
        kd4.steps = &dup_step;
        kd4.step_count = 1;
        CHECK(gsap_host_animate_keyframes(h4, b4, &kd4, NULL) == GSAP_STATUS_INVALID_ARG, "C-4: rejects duplicate prop_ids");
        gsap_host_destroy(h4);

        /* C-5: Track exhaustion returns CAPACITY_EXCEEDED without mutating wake or binding */
        gsap_host_config_t tc5 = gsap_host_default_config();
        tc5.max_bindings = 4;
        tc5.max_anims = 2; /* track pool = 2 * 4 = 8 tracks */
        tc5.max_timelines = 2;
        gsap_host_t *h5 = NULL;
        CHECK(gsap_host_create(&tc5, &h5) == GSAP_STATUS_OK, "C-5: create small track pool");
        gsap_binding_t b5 = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(h5, kv, NULL, &b5) == GSAP_STATUS_OK, "C-5: bind");
        gsap_keyframe_step_t big_steps[2];
        memset(big_steps, 0, sizeof(big_steps));
        for (int si = 0; si < 2; si++) {
            big_steps[si].prop_count = 5; /* 2 * 5 = 10 tracks > 8 */
            for (int pi = 0; pi < 5; pi++) {
                big_steps[si].prop_ids[pi] = (uint8_t)pi;
                big_steps[si].vals[pi] = 10.0;
            }
            big_steps[si].duration_ns = 50ULL * NS_PER_MS;
        }
        gsap_keyframe_seq_desc_t kd5 = gsap_keyframe_seq_default_desc();
        kd5.steps = big_steps;
        kd5.step_count = 2;
        gsap_host_stats_t st5_before, st5_after;
        gsap_host_get_stats(h5, &st5_before);
        CHECK(gsap_host_animate_keyframes(h5, b5, &kd5, NULL) == GSAP_STATUS_CAPACITY_EXCEEDED, "C-5: track exhaustion returns CAPACITY_EXCEEDED");
        gsap_host_get_stats(h5, &st5_after);
        CHECK(st5_after.active_anims == st5_before.active_anims, "C-5: zero leaked anims on track exhaustion");
        gsap_host_destroy(h5);
    }

    /* U. v3.6 Native Host Smooth Eased Timeline Scrubbing (tween_to, tween_to_label, tween_from_to, cancel_scrub) */
    {
        alloc_tracker_t str = {0};
        gsap_host_config_t scfg = gsap_host_default_config();
        scfg.max_bindings = 8;
        scfg.max_anims = 32;
        scfg.max_timelines = 4;
        scfg.alloc_fn = tracked_alloc; scfg.free_fn = tracked_free; scfg.alloc_ctx = &str;
        gsap_host_t *sh = NULL;
        CHECK(gsap_host_create(&scfg, &sh) == GSAP_STATUS_OK, "host-scrub: create");
        str.alloc_calls = 0;

        gsap_view_ref_t sv = { 950, 1, 0 };
        gsap_binding_t sb = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(sh, sv, NULL, &sb) == GSAP_STATUS_OK, "host-scrub: bind");
        gsap_host_set_prop(sh, sb, GSAP_PROP_X, 0.0);

        gsap_host_tl_desc_t tld = gsap_host_tl_default_desc();
        tld.paused = 1;
        gsap_host_tl_t stl = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_tl_create(sh, &tld, &stl) == GSAP_STATUS_OK, "host-scrub: tl_create");

        gsap_anim_desc_t ad = {0};
        ad.struct_size = sizeof(ad);
        ad.prop_count = 1;
        ad.prop_ids[0] = GSAP_PROP_X;
        ad.to_vals[0] = 200.0;
        ad.duration_ns = 1000ULL * NS_PER_MS;
        ad.ease_id = GSAP_EASE_NONE;
        CHECK(gsap_host_tl_add(sh, stl, sb, &ad, 0, NULL) == GSAP_STATUS_OK, "host-scrub: tl_add");
        CHECK(gsap_host_tl_add_label(sh, stl, "mid", 500ULL * NS_PER_MS) == GSAP_STATUS_OK, "host-scrub: add_label mid");
        CHECK(gsap_host_tl_add_label(sh, stl, "end", 1000ULL * NS_PER_MS) == GSAP_STATUS_OK, "host-scrub: add_label end");

        /* 1. Forward smooth eased scrub to label "mid" (500ms) over 200ms with power2.out */
        gsap_host_tl_scrub_desc_t sd = gsap_host_tl_scrub_default_desc();
        sd.duration_ns = 200ULL * NS_PER_MS;
        sd.ease_id = GSAP_EASE_POWER2_OUT;
        sd.cb_flags = GSAP_CB_START | GSAP_CB_COMPLETE;
        sd.user_tag = 777;
        CHECK(gsap_host_tl_tween_to_label(sh, stl, "mid", &sd) == GSAP_STATUS_OK, "host-scrub: tween_to_label mid");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IMMEDIATE, "host-scrub: wake IMMEDIATE while scrubbing");

        uint64_t t = 0;
        double sx = 0.0;
        for (int f = 0; f < 2; f++) { t += 50ULL * NS_PER_MS; gsap_host_advance(sh, t); } /* 100ms => p=0.5, power2.out(0.5)=0.875 => tl=437.5ms => x=87.5 */
        gsap_host_get_prop(sh, sb, GSAP_PROP_X, &sx);
        CHECK_NEAR(sx, 87.5, 0.5, "host-scrub: power2.out midpoint x=87.5");

        for (int f = 0; f < 2; f++) { t += 50ULL * NS_PER_MS; gsap_host_advance(sh, t); } /* 200ms => completes at mid (500ms) => x=100 */
        gsap_host_get_prop(sh, sb, GSAP_PROP_X, &sx);
        CHECK_NEAR(sx, 100.0, 0.2, "host-scrub: arrived cleanly at mid x=100");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IDLE, "host-scrub: wake IDLE after scrub complete");

        tl_ev_collector_t sev = {0};
        gsap_host_drain_events(sh, on_tl_ev_collect, &sev);
        CHECK(sev.tl_start == 1 && sev.tl_complete == 1, "host-scrub: START and COMPLETE events delivered");

        /* 2. Backward scrub via tween_from_to(end -> 200ms) with linear ease */
        sd.ease_id = GSAP_EASE_NONE;
        sd.duration_ns = 400ULL * NS_PER_MS;
        sd.cb_flags = 0;
        CHECK(gsap_host_tl_tween_from_to(sh, stl, 1000ULL * NS_PER_MS, 200ULL * NS_PER_MS, &sd) == GSAP_STATUS_OK,
              "host-scrub: tween_from_to backward");
        gsap_host_get_prop(sh, sb, GSAP_PROP_X, &sx);
        CHECK_NEAR(sx, 200.0, 0.2, "host-scrub: tween_from_to immediately positioned at from=1000ms (x=200)");
        for (int f = 0; f < 4; f++) { t += 50ULL * NS_PER_MS; gsap_host_advance(sh, t); } /* 200ms => halfway 1000->200 = 600ms => x=120 */
        gsap_host_get_prop(sh, sb, GSAP_PROP_X, &sx);
        CHECK_NEAR(sx, 120.0, 0.5, "host-scrub: backward scrub midpoint x=120");

        /* 3. Cancel scrub mid-flight holds position & returns wake to IDLE */
        CHECK(gsap_host_tl_cancel_scrub(sh, stl) == GSAP_STATUS_OK, "host-scrub: cancel_scrub");
        CHECK(gsap_host_next_wake(sh).kind == GSAP_WAKE_IDLE, "host-scrub: wake IDLE after cancel_scrub");
        for (int f = 0; f < 4; f++) { t += 50ULL * NS_PER_MS; gsap_host_advance(sh, t); }
        gsap_host_get_prop(sh, sb, GSAP_PROP_X, &sx);
        CHECK_NEAR(sx, 120.0, 0.5, "host-scrub: cancelled scrub holds x=120");

        /* 4. Validation: ABI mismatch, NaN ease param, unknown label, stale handle */
        gsap_host_tl_scrub_desc_t bad_sd = gsap_host_tl_scrub_default_desc();
        bad_sd.struct_size = 4;
        CHECK(gsap_host_tl_tween_to(sh, stl, 0, &bad_sd) == GSAP_STATUS_ABI_MISMATCH, "host-scrub: ABI mismatch rejected");
        bad_sd = gsap_host_tl_scrub_default_desc();
        bad_sd.ease_p1 = NAN;
        CHECK(gsap_host_tl_tween_to(sh, stl, 0, &bad_sd) == GSAP_STATUS_INVALID_ARG, "host-scrub: NaN p1 rejected");
        CHECK(gsap_host_tl_tween_to_label(sh, stl, "missing", NULL) == GSAP_STATUS_INVALID_ARG, "host-scrub: missing label rejected");

        CHECK(gsap_host_tl_destroy(sh, stl) == GSAP_STATUS_OK, "host-scrub: destroy");
        CHECK(gsap_host_tl_tween_to(sh, stl, 0, NULL) == GSAP_STATUS_STALE_HANDLE, "host-scrub: stale handle rejected");
        CHECK(str.alloc_calls == 0, "host-scrub: ZERO steady-state heap allocations");
        gsap_host_destroy(sh);

        /* 5. Reduced motion COMPLETE_IMMEDIATELY jumps directly to target_time_ns */
        gsap_host_config_t srm = gsap_host_default_config();
        srm.reduced_motion = GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY;
        gsap_host_t *srmh = NULL;
        CHECK(gsap_host_create(&srm, &srmh) == GSAP_STATUS_OK, "host-scrub-rm: create");
        gsap_binding_t srmb = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(srmh, sv, NULL, &srmb) == GSAP_STATUS_OK, "host-scrub-rm: bind");
        gsap_host_tl_t srmtl = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_tl_create(srmh, &tld, &srmtl) == GSAP_STATUS_OK, "host-scrub-rm: tl_create");
        CHECK(gsap_host_tl_add(srmh, srmtl, srmb, &ad, 0, NULL) == GSAP_STATUS_OK, "host-scrub-rm: tl_add");
        CHECK(gsap_host_tl_tween_to(srmh, srmtl, 500ULL * NS_PER_MS, &sd) == GSAP_STATUS_OK, "host-scrub-rm: instant tween_to");
        gsap_host_get_prop(srmh, srmb, GSAP_PROP_X, &sx);
        CHECK_NEAR(sx, 200.0, 0.2, "host-scrub-rm: COMPLETE_IMMEDIATELY reached x=200 (1ns timeline)");
        CHECK(gsap_host_next_wake(srmh).kind == GSAP_WAKE_IDLE, "host-scrub-rm: wake IDLE");

        /* C-5: COMPLETE_IMMEDIATELY tween_from_to does NOT spuriously render from_time_ns */
        gsap_change_span_t sp_before = {0};
        gsap_host_read_changes(srmh, &sp_before);
        uint64_t gen_before = sp_before.change_gen;
        gsap_host_acknowledge(srmh, gen_before);
        CHECK(gsap_host_tl_tween_from_to(srmh, srmtl, 1000ULL * NS_PER_MS, 0ULL, &sd) == GSAP_STATUS_OK,
              "C-5: COMPLETE_IMMEDIATELY tween_from_to");
        gsap_change_span_t sp_after = {0};
        gsap_host_read_changes(srmh, &sp_after);
        CHECK(sp_after.change_gen <= gen_before + 1ULL, "C-5: single change_gen bump (no spurious from render)");
        uint64_t c5_t = 999ULL;
        CHECK(gsap_host_tl_get_time(srmh, srmtl, &c5_t) == GSAP_STATUS_OK && c5_t == 0ULL,
              "C-5: jumped cleanly to to=0 (tl_time==0)");
        gsap_host_destroy(srmh);

        /* C-1, C-2, C-4: child event harvesting during scrub, invalid ease_id/spring guard, SLOW_YOYO endpoint */
        gsap_host_config_t acfg = gsap_host_default_config();
        gsap_host_t *ah = NULL;
        CHECK(gsap_host_create(&acfg, &ah) == GSAP_STATUS_OK, "A11: create");
        gsap_binding_t ab = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(ah, sv, NULL, &ab) == GSAP_STATUS_OK, "A11: bind");
        gsap_host_tl_t atl = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_tl_create(ah, &tld, &atl) == GSAP_STATUS_OK, "A11: tl_create");
        gsap_anim_desc_t aad = ad;
        aad.cb_flags = GSAP_CB_START | GSAP_CB_COMPLETE;
        CHECK(gsap_host_tl_add(ah, atl, ab, &aad, 0, NULL) == GSAP_STATUS_OK, "A11: tl_add with child cb_flags");

        /* C-2: reject unknown ease_id, unregistered custom ease, and negative spring params */
        gsap_host_tl_scrub_desc_t c2d = gsap_host_tl_scrub_default_desc();
        c2d.ease_id = 42u;
        CHECK(gsap_host_tl_tween_to(ah, atl, 500ULL * NS_PER_MS, &c2d) == GSAP_STATUS_INVALID_ARG, "C-2: invalid ease_id 42 rejected");
        c2d.ease_id = GSAP_EASE_CUSTOM_BASE + 5u;
        CHECK(gsap_host_tl_tween_to(ah, atl, 500ULL * NS_PER_MS, &c2d) == GSAP_STATUS_INVALID_ARG, "C-2: unregistered custom ease rejected");
        c2d.ease_id = GSAP_EASE_SPRING; c2d.ease_p1 = -10.0; c2d.ease_p2 = 20.0;
        CHECK(gsap_host_tl_tween_to(ah, atl, 500ULL * NS_PER_MS, &c2d) == GSAP_STATUS_INVALID_ARG, "C-2: negative spring stiffness rejected");

        /* C-1: child START & COMPLETE events harvested during smooth scrub */
        gsap_host_tl_scrub_desc_t c1d = gsap_host_tl_scrub_default_desc();
        c1d.duration_ns = 100ULL * NS_PER_MS;
        c1d.ease_id = GSAP_EASE_NONE;
        CHECK(gsap_host_tl_tween_to(ah, atl, 1000ULL * NS_PER_MS, &c1d) == GSAP_STATUS_OK, "C-1: start scrub");
        uint64_t at = 0;
        for (int f = 0; f < 2; f++) { at += 50ULL * NS_PER_MS; gsap_host_advance(ah, at); }
        tl_ev_collector_t aev = {0};
        gsap_host_drain_events(ah, on_tl_ev_collect, &aev);
        CHECK(aev.child_complete >= 1, "C-1: child COMPLETE event harvested during smooth scrub");

        /* C-4: SLOW_YOYO scrub returns smoothly to start (x=0) on completion instead of teleporting to end */
        CHECK(gsap_host_tl_seek(ah, atl, 0ULL) == GSAP_STATUS_OK, "C-4: seek 0");
        gsap_host_tl_scrub_desc_t c4d = gsap_host_tl_scrub_default_desc();
        c4d.duration_ns = 100ULL * NS_PER_MS;
        c4d.ease_id = GSAP_EASE_SLOW_YOYO;
        c4d.ease_p1 = 0.7; c4d.ease_p2 = 0.7;
        CHECK(gsap_host_tl_tween_to(ah, atl, 1000ULL * NS_PER_MS, &c4d) == GSAP_STATUS_OK, "C-4: start SLOW_YOYO scrub");
        at += 50ULL * NS_PER_MS; gsap_host_advance(ah, at); /* midpoint p=0.5 => SLOW_YOYO=1.0 => x=200 */
        gsap_host_get_prop(ah, ab, GSAP_PROP_X, &sx);
        CHECK_NEAR(sx, 200.0, 0.5, "C-4: SLOW_YOYO midpoint reached x=200");
        at += 50ULL * NS_PER_MS; gsap_host_advance(ah, at); /* completion p=1.0 => SLOW_YOYO=0.0 => x=0 */
        gsap_host_get_prop(ah, ab, GSAP_PROP_X, &sx);
        CHECK_NEAR(sx, 0.0, 0.5, "C-4: SLOW_YOYO completion returned cleanly to x=0 (no teleport)");
        gsap_host_destroy(ah);

        /* C-3: SHORTEN_10X auto-duration scrub does NOT double-shorten (1000ms -> 100ms tl; mid=50ms -> 25ms is 50%) */
        gsap_host_config_t c3cfg = gsap_host_default_config();
        c3cfg.reduced_motion = GSAP_REDUCED_MOTION_SHORTEN_10X;
        gsap_host_t *c3h = NULL;
        CHECK(gsap_host_create(&c3cfg, &c3h) == GSAP_STATUS_OK, "C-3: create SHORTEN_10X");
        gsap_binding_t c3b = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_bind(c3h, sv, NULL, &c3b) == GSAP_STATUS_OK, "C-3: bind");
        gsap_host_tl_t c3tl = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_tl_create(c3h, &tld, &c3tl) == GSAP_STATUS_OK, "C-3: tl_create");
        CHECK(gsap_host_tl_add(c3h, c3tl, c3b, &ad, 0, NULL) == GSAP_STATUS_OK, "C-3: tl_add (100ms)");
        CHECK(gsap_host_tl_add_label(c3h, c3tl, "mid", 500ULL * NS_PER_MS) == GSAP_STATUS_OK, "C-3: add_label mid (50ms)");
        CHECK(gsap_host_tl_tween_to_label(c3h, c3tl, "mid", NULL) == GSAP_STATUS_OK, "C-3: auto-duration scrub to mid");
        gsap_host_advance(c3h, 25ULL * NS_PER_MS); /* 25ms of 50ms = halfway => tl=25ms => x=50 (NOT already 100!) */
        gsap_host_get_prop(c3h, c3b, GSAP_PROP_X, &sx);
        CHECK_NEAR(sx, 50.0, 1.0, "C-3: SHORTEN_10X auto-duration scrub is 50ms (50% at 25ms => x=50, not double-shortened)");
        gsap_host_destroy(c3h);
    }

    /* Section V: Native Host Label Enumeration & tween_from_to_label + Scrub Introspection (v3.7) */
    {
        alloc_tracker_t trv = {0};
        gsap_host_config_t vcfg = gsap_host_default_config();
        vcfg.alloc_fn = tracked_alloc; vcfg.free_fn = tracked_free; vcfg.alloc_ctx = &trv;
        gsap_host_t *vh = NULL;
        CHECK(gsap_host_create(&vcfg, &vh) == GSAP_STATUS_OK, "V: create host");

        gsap_binding_t vb = GSAP_INVALID_HANDLE;
        gsap_view_ref_t vv = { 9701, 1, 0 };
        CHECK(gsap_host_bind(vh, vv, NULL, &vb) == GSAP_STATUS_OK, "V: bind");

        gsap_host_tl_desc_t tld = gsap_host_tl_default_desc();
        tld.paused = 1u;
        gsap_host_tl_t vtl = GSAP_INVALID_HANDLE;
        CHECK(gsap_host_tl_create(vh, &tld, &vtl) == GSAP_STATUS_OK, "V: tl_create");

        gsap_anim_desc_t ad;
        memset(&ad, 0, sizeof(ad));
        ad.struct_size = sizeof(ad);
        ad.prop_count = 1; ad.prop_ids[0] = GSAP_PROP_X; ad.to_vals[0] = 400.0;
        ad.duration_ns = 1000ULL * NS_PER_MS;
        ad.ease_id = GSAP_EASE_NONE;
        CHECK(gsap_host_tl_add(vh, vtl, vb, &ad, 0, NULL) == GSAP_STATUS_OK, "V: tl_add");

        /* Label count & enumeration */
        CHECK(gsap_host_tl_label_count(vh, vtl) == 0u, "V: initial label_count == 0");
        CHECK(gsap_host_tl_add_label(vh, vtl, "intro", 200ULL * NS_PER_MS) == GSAP_STATUS_OK, "V: add intro");
        CHECK(gsap_host_tl_add_label(vh, vtl, "middle_stage", 500ULL * NS_PER_MS) == GSAP_STATUS_OK, "V: add middle_stage");
        CHECK(gsap_host_tl_add_label(vh, vtl, "finale", 900ULL * NS_PER_MS) == GSAP_STATUS_OK, "V: add finale");
        CHECK(gsap_host_tl_label_count(vh, vtl) == 3u, "V: label_count == 3");

        uint64_t allocs_v0 = trv.alloc_calls;
        char lbuf[32];
        uint64_t lns = 0u;
        CHECK(gsap_host_tl_get_label_at(vh, vtl, 0u, lbuf, sizeof(lbuf), &lns) == GSAP_STATUS_OK, "V: get_label_at(0)");
        CHECK(strcmp(lbuf, "intro") == 0 && lns == 200ULL * NS_PER_MS, "V: label 0 matches intro @ 200ms");
        CHECK(gsap_host_tl_get_label_at(vh, vtl, 1u, lbuf, sizeof(lbuf), &lns) == GSAP_STATUS_OK, "V: get_label_at(1)");
        CHECK(strcmp(lbuf, "middle_stage") == 0 && lns == 500ULL * NS_PER_MS, "V: label 1 matches middle_stage @ 500ms");
        /* Bounded truncation test (Audit #12 C-3: explicit CAPACITY_EXCEEDED + NUL-terminated prefix) */
        char small_buf[7];
        CHECK(gsap_host_tl_get_label_at(vh, vtl, 1u, small_buf, sizeof(small_buf), NULL) == GSAP_STATUS_CAPACITY_EXCEEDED, "V: truncated name_cap=7 returns CAPACITY_EXCEEDED");
        CHECK(strcmp(small_buf, "middle") == 0, "V: truncated name is safely NUL-terminated");
        CHECK(GSAP_HOST_LABEL_NAME_MAX == 32u, "V: GSAP_HOST_LABEL_NAME_MAX exported");
        /* Out-of-bounds & invalid arg guards */
        CHECK(gsap_host_tl_get_label_at(vh, vtl, 3u, lbuf, sizeof(lbuf), &lns) == GSAP_STATUS_INVALID_ARG, "V: OOB label index rejected");
        CHECK(gsap_host_tl_get_label_at(vh, vtl, 0u, lbuf, 0u, &lns) == GSAP_STATUS_INVALID_ARG, "V: name_cap=0 with non-NULL out_name rejected");
        CHECK(gsap_host_tl_get_label_at(vh, vtl, 2u, NULL, 0u, &lns) == GSAP_STATUS_OK && lns == 900ULL * NS_PER_MS, "V: NULL out_name returns time");
        /* Audit #12 C-2: nanosecond boundary near 18e18 rejected cleanly & max valid round-trips */
        CHECK(gsap_host_tl_add_label(vh, vtl, "too_big", 17999999999999999500ULL) == GSAP_STATUS_INVALID_ARG, "C-2: near-18e18 ns rounding hazard rejected");

        /* Scrub introspection before / during / after tween_from_to_label */
        CHECK(!gsap_host_tl_is_scrubbing(vh, vtl), "V: is_scrubbing false initially");
        CHECK_NEAR(gsap_host_tl_get_scrub_progress(vh, vtl), 0.0, 1e-9, "V: get_scrub_progress 0.0 initially");

        gsap_host_tl_scrub_desc_t sd = gsap_host_tl_scrub_default_desc();
        sd.duration_ns = 200ULL * NS_PER_MS;
        sd.ease_id = GSAP_EASE_NONE;
        /* Missing label rejected without starting scrub */
        CHECK(gsap_host_tl_tween_from_to_label(vh, vtl, "intro", "missing", &sd) == GSAP_STATUS_INVALID_ARG, "V: missing to_label rejected");
        CHECK(!gsap_host_tl_is_scrubbing(vh, vtl), "V: failed tween_from_to_label keeps is_scrubbing false");

        /* Forward scrub: intro (200ms -> x=80) to finale (900ms -> x=360) over 200ms */
        CHECK(gsap_host_tl_tween_from_to_label(vh, vtl, "intro", "finale", &sd) == GSAP_STATUS_OK, "V: tween_from_to_label intro->finale");
        CHECK(gsap_host_tl_is_scrubbing(vh, vtl), "V: is_scrubbing true after start");
        CHECK_NEAR(gsap_host_tl_get_scrub_progress(vh, vtl), 0.0, 1e-9, "V: scrub_progress 0.0 right after start");
        double vx = -1.0;
        gsap_host_get_prop(vh, vb, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 80.0, 0.5, "V: immediately jumped to intro (x=80)");

        uint64_t vt = 0ULL;
        vt += 50ULL * NS_PER_MS; gsap_host_advance(vh, vt);
        vt += 50ULL * NS_PER_MS; gsap_host_advance(vh, vt); /* 100ms / 200ms = 0.5 */
        CHECK(gsap_host_tl_is_scrubbing(vh, vtl), "V: is_scrubbing true at midpoint");
        CHECK_NEAR(gsap_host_tl_get_scrub_progress(vh, vtl), 0.5, 1e-6, "V: scrub_progress == 0.5 at midpoint");
        gsap_host_get_prop(vh, vb, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 220.0, 1.0, "V: midpoint x == 220 (tl=550ms)");

        /* Finish scrub */
        vt += 50ULL * NS_PER_MS; gsap_host_advance(vh, vt);
        vt += 50ULL * NS_PER_MS; gsap_host_advance(vh, vt);
        CHECK(!gsap_host_tl_is_scrubbing(vh, vtl), "V: is_scrubbing false after completion");
        CHECK_NEAR(gsap_host_tl_get_scrub_progress(vh, vtl), 0.0, 1e-9, "V: scrub_progress 0.0 after completion");
        gsap_host_get_prop(vh, vb, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 360.0, 0.5, "V: completed at finale (x=360)");

        /* Backward label-to-label scrub + cancel mid-flight */
        CHECK(gsap_host_tl_tween_from_to_label(vh, vtl, "finale", "intro", &sd) == GSAP_STATUS_OK, "V: reverse finale->intro");
        CHECK(gsap_host_tl_is_scrubbing(vh, vtl), "V: reverse is_scrubbing true");
        vt += 50ULL * NS_PER_MS; gsap_host_advance(vh, vt); /* 25% */
        CHECK_NEAR(gsap_host_tl_get_scrub_progress(vh, vtl), 0.25, 1e-6, "V: reverse scrub_progress == 0.25");
        CHECK(gsap_host_tl_cancel_scrub(vh, vtl) == GSAP_STATUS_OK, "V: cancel_scrub");
        CHECK(!gsap_host_tl_is_scrubbing(vh, vtl), "V: is_scrubbing false after cancel");
        CHECK_NEAR(gsap_host_tl_get_scrub_progress(vh, vtl), 0.0, 1e-9, "V: scrub_progress 0.0 after cancel");

        /* Audit #12 C-1: Runtime set_reduced_motion(COMPLETE_IMMEDIATELY) snap-completes live scrub! */
        sd.cb_flags = GSAP_CB_START | GSAP_CB_COMPLETE;
        sd.user_tag = 888;
        CHECK(gsap_host_tl_tween_from_to_label(vh, vtl, "intro", "finale", &sd) == GSAP_STATUS_OK, "C-1: start live scrub");
        CHECK(gsap_host_tl_is_scrubbing(vh, vtl), "C-1: live scrub active before policy switch");
        gsap_host_set_reduced_motion(vh, GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY);
        CHECK(!gsap_host_tl_is_scrubbing(vh, vtl), "C-1: runtime COMPLETE_IMMEDIATELY snap-completed live scrub");
        CHECK(gsap_host_next_wake(vh).kind == GSAP_WAKE_IDLE, "C-1: wake IDLE after runtime snap-complete");
        gsap_host_get_prop(vh, vb, GSAP_PROP_X, &vx);
        CHECK_NEAR(vx, 360.0, 0.5, "C-1: live scrub snapped cleanly to finale (x=360)");
        gsap_host_set_reduced_motion(vh, GSAP_REDUCED_MOTION_NONE);

        CHECK(trv.alloc_calls == allocs_v0, "V: 0 steady-state heap allocations for label enum & tween_from_to_label");

        /* Stale handle guards after destroy */
        CHECK(gsap_host_tl_destroy(vh, vtl) == GSAP_STATUS_OK, "V: tl_destroy");
        CHECK(!gsap_host_tl_is_scrubbing(vh, vtl), "V: stale is_scrubbing == false");
        CHECK(gsap_host_tl_label_count(vh, vtl) == 0u, "V: stale label_count == 0");
        CHECK(gsap_host_tl_get_label_at(vh, vtl, 0u, lbuf, sizeof(lbuf), &lns) == GSAP_STATUS_STALE_HANDLE, "V: stale get_label_at");
        CHECK(gsap_host_tl_tween_from_to_label(vh, vtl, "intro", "finale", &sd) == GSAP_STATUS_STALE_HANDLE, "V: stale tween_from_to_label");
        gsap_host_destroy(vh);
    }

    /* W. Nested Host Timelines, Runtime Repeat/Yoyo Mutation & 1-Indexed Iteration (v3.8.0) */
    {
        alloc_tracker_t trw = {0};
        gsap_host_config_t wcfg = gsap_host_default_config();
        wcfg.max_bindings = 8;
        wcfg.max_anims = 32;
        wcfg.max_timelines = 8;
        wcfg.alloc_fn = tracked_alloc;
        wcfg.free_fn  = tracked_free;
        wcfg.alloc_ctx = &trw;
        gsap_host_t *wh = NULL;
        CHECK(gsap_host_create(&wcfg, &wh) == GSAP_STATUS_OK, "W: host_create");
        uint64_t allocs_w0 = trw.alloc_calls;

        gsap_binding_t wb1 = 0, wb2 = 0;
        CHECK(gsap_host_bind(wh, (gsap_view_ref_t){101, 1, 0}, NULL, &wb1) == GSAP_STATUS_OK, "W: bind wb1");
        CHECK(gsap_host_bind(wh, (gsap_view_ref_t){102, 1, 0}, NULL, &wb2) == GSAP_STATUS_OK, "W: bind wb2");

        gsap_host_tl_desc_t tld = gsap_host_tl_default_desc();
        tld.paused = 1u;
        gsap_host_tl_desc_t child_tld = gsap_host_tl_default_desc();
        child_tld.paused = 0u;
        gsap_host_tl_t parent = 0, child1 = 0, child2 = 0;
        CHECK(gsap_host_tl_create(wh, &tld, &parent) == GSAP_STATUS_OK, "W: create parent tl");
        CHECK(gsap_host_tl_create(wh, &child_tld, &child1) == GSAP_STATUS_OK, "W: create child1 tl");
        CHECK(gsap_host_tl_create(wh, &child_tld, &child2) == GSAP_STATUS_OK, "W: create child2 tl");

        gsap_anim_desc_t ad;
        memset(&ad, 0, sizeof(ad));
        ad.struct_size = (uint32_t)sizeof(ad);
        ad.prop_count = 1;
        ad.prop_ids[0] = GSAP_PROP_X;
        ad.has_from = 1;
        ad.from_vals[0] = 0.0;
        ad.to_vals[0] = 100.0;
        ad.duration_ns = 100ULL * NS_PER_MS;
        ad.ease_id = GSAP_EASE_NONE;
        CHECK(gsap_host_tl_add(wh, child1, wb1, &ad, 0ULL, NULL) == GSAP_STATUS_OK, "W: add tween to child1");

        ad.to_vals[0] = 200.0;
        CHECK(gsap_host_tl_add(wh, child2, wb2, &ad, 0ULL, NULL) == GSAP_STATUS_OK, "W: add tween to child2");

        /* Invalid arg checks on set_repeat and add_tl */
        CHECK(gsap_host_tl_set_repeat(wh, child1, -2, 0u, 0ULL) == GSAP_STATUS_INVALID_ARG, "W: repeat < -1 rejected");
        CHECK(gsap_host_tl_set_repeat(wh, child1, 1, 0u, UINT64_MAX) == GSAP_STATUS_INVALID_ARG, "W: repeat_delay overflow rejected");
        CHECK(gsap_host_tl_add_tl(wh, parent, parent, 0ULL) == GSAP_STATUS_INVALID_ARG, "W: self-nesting rejected");
        CHECK(gsap_host_tl_add_tl(wh, parent, child1, UINT64_MAX) == GSAP_STATUS_INVALID_ARG, "W: at_ns overflow rejected");

        /* Nest child1 at 0ms and child2 at 150ms into parent (parent has NO direct tweens!) */
        CHECK(gsap_host_tl_add_tl(wh, parent, child1, 0ULL) == GSAP_STATUS_OK, "W: nest child1 at 0ms");
        CHECK(gsap_host_tl_add_tl(wh, parent, child2, 150ULL * NS_PER_MS) == GSAP_STATUS_OK, "W: nest child2 at 150ms");
        /* Cycle rejection: parent cannot be nested into child1 */
        CHECK(gsap_host_tl_add_tl(wh, child1, parent, 0ULL) == GSAP_STATUS_INVALID_ARG, "W: cycle nesting rejected");

        uint64_t pdur = 0u;
        CHECK(gsap_host_tl_get_duration(wh, parent, &pdur) == GSAP_STATUS_OK, "W: get parent duration");
        CHECK(pdur == 250ULL * NS_PER_MS, "W: parent duration == 250ms (150+100)");

        /* Move child2 earlier to 50ms -> parent duration must SHRINK to 150ms */
        CHECK(gsap_host_tl_add_tl(wh, parent, child2, 50ULL * NS_PER_MS) == GSAP_STATUS_OK, "W: reparent child2 to 50ms");
        CHECK(gsap_host_tl_get_duration(wh, parent, &pdur) == GSAP_STATUS_OK, "W: get shrunk duration");
        CHECK(pdur == 150ULL * NS_PER_MS, "W: parent duration shrunk to 150ms");

        /* Set repeat=1, yoyo=1 on parent; verify single active timeline (no child double-count!) */
        CHECK(gsap_host_tl_set_repeat(wh, parent, 1, 1u, 0ULL) == GSAP_STATUS_OK, "W: set_repeat(1, yoyo=1)");
        CHECK(gsap_host_tl_get_iteration(wh, parent) == 1u, "W: iteration == 1 before play");
        CHECK(gsap_host_tl_play(wh, parent) == GSAP_STATUS_OK, "W: play nested-only parent");
        CHECK(gsap_host_next_wake(wh).kind == GSAP_WAKE_IMMEDIATE, "W: nested-only parent wakes IMMEDIATE");
        gsap_host_stats_t wst = {0};
        gsap_host_get_stats(wh, &wst);
        CHECK(wst.active_anims == 1u, "W: stats active_anims == 1 (children not double-counted)");

        /* Advance through iteration 1 (150ms) and into yoyo iteration 2 (75ms more -> t=225ms, local=75ms) */
        uint64_t wt = 0ULL;
        wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt);
        wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt);
        double wx1 = -1.0, wx2 = -1.0;
        gsap_host_get_prop(wh, wb1, GSAP_PROP_X, &wx1);
        gsap_host_get_prop(wh, wb2, GSAP_PROP_X, &wx2);
        CHECK_NEAR(wx1, 100.0, 1.0, "W: at 100ms child1 completed (x1=100)");
        CHECK_NEAR(wx2, 100.0, 1.0, "W: at 100ms child2 halfway (x2=100)");

        wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt); /* 150ms -> boundary */
        wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt); /* 200ms -> yoyo reverse at local 100ms */
        CHECK(gsap_host_tl_get_iteration(wh, parent) == 2u, "W: iteration == 2 during yoyo repeat");
        gsap_host_get_prop(wh, wb2, GSAP_PROP_X, &wx2);
        CHECK_NEAR(wx2, 100.0, 2.0, "W: yoyo reversed child2 back to ~100");

        /* Finish yoyo iteration 2 (100ms more -> total 300ms) */
        wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt);
        wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt);
        gsap_host_get_prop(wh, wb1, GSAP_PROP_X, &wx1);
        gsap_host_get_prop(wh, wb2, GSAP_PROP_X, &wx2);
        CHECK_NEAR(wx1, 0.0, 1.0, "W: yoyo completed back to x1=0");
        CHECK_NEAR(wx2, 0.0, 1.0, "W: yoyo completed back to x2=0");
        CHECK(gsap_host_next_wake(wh).kind == GSAP_WAKE_IDLE, "W: wake IDLE after nested yoyo completes");

        /* Destroy child2 alone -> parent duration shrinks back to 100ms */
        CHECK(gsap_host_tl_destroy(wh, child2) == GSAP_STATUS_OK, "W: destroy child2");
        CHECK(gsap_host_tl_get_duration(wh, parent, &pdur) == GSAP_STATUS_OK, "W: duration after child2 destroy");
        CHECK(pdur == 100ULL * NS_PER_MS, "W: parent duration shrank to 100ms after child2 destroy");

        /* Destroy parent -> recursively cleans child1 handle & timeline slot! */
        CHECK(gsap_host_tl_destroy(wh, parent) == GSAP_STATUS_OK, "W: destroy parent recursively");
        CHECK(gsap_host_tl_get_iteration(wh, parent) == 0u, "W: stale parent iteration == 0");
        CHECK(gsap_host_tl_get_iteration(wh, child1) == 0u, "W: recursively cleaned child1 iteration == 0");
        CHECK(gsap_host_tl_set_repeat(wh, child1, 2, 0u, 0ULL) == GSAP_STATUS_STALE_HANDLE, "W: stale child1 rejected");

        /* Verify timeline slots are reusable without leak (create 7 timelines == max_timelines - 1) */
        gsap_host_tl_t reuse[7];
        for (int r = 0; r < 7; r++) {
            CHECK(gsap_host_tl_create(wh, &tld, &reuse[r]) == GSAP_STATUS_OK, "W: slot reuse after recursive destroy");
        }
        for (int r = 0; r < 7; r++) {
            CHECK(gsap_host_tl_destroy(wh, reuse[r]) == GSAP_STATUS_OK, "W: destroy reused tl");
        }

        /* Audit #13 C-1..C-5 regression tests */
        {
            /* C-1: restart/seek/reverse on nested child must NOT clobber its parent-relative start_time */
            gsap_host_tl_t p13 = 0, c13a = 0, c13b = 0;
            CHECK(gsap_host_tl_create(wh, &tld, &p13) == GSAP_STATUS_OK, "C-1: create p13");
            CHECK(gsap_host_tl_create(wh, &child_tld, &c13a) == GSAP_STATUS_OK, "C-1: create c13a");
            CHECK(gsap_host_tl_create(wh, &child_tld, &c13b) == GSAP_STATUS_OK, "C-1: create c13b");

            ad.from_vals[0] = 0.0; ad.to_vals[0] = 100.0; ad.duration_ns = 100ULL * NS_PER_MS;
            CHECK(gsap_host_tl_add(wh, c13a, wb1, &ad, 0ULL, NULL) == GSAP_STATUS_OK, "C-3: add wb1 0->100 to c13a");
            ad.from_vals[0] = 100.0; ad.to_vals[0] = 200.0;
            CHECK(gsap_host_tl_add(wh, c13b, wb1, &ad, 0ULL, NULL) == GSAP_STATUS_OK, "C-3: add wb1 100->200 to c13b");
            CHECK(gsap_host_tl_add_tl(wh, p13, c13a, 0ULL) == GSAP_STATUS_OK, "C-3: nest c13a at 0ms");
            CHECK(gsap_host_tl_add_tl(wh, p13, c13b, 100ULL * NS_PER_MS) == GSAP_STATUS_OK, "C-3: nest c13b at 100ms");

            /* Advance host clock well past 100ms, then restart/seek nested child c13b -> parent dur stays 200ms */
            wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt);
            CHECK(gsap_host_tl_restart(wh, c13b) == GSAP_STATUS_OK, "C-1: restart nested child");
            CHECK(gsap_host_tl_seek(wh, c13b, 0ULL) == GSAP_STATUS_OK, "C-1: seek nested child");
            CHECK(gsap_host_tl_get_duration(wh, p13, &pdur) == GSAP_STATUS_OK && pdur == 200ULL * NS_PER_MS, "C-1: parent dur preserved");

            /* C-3: Sequential same-binding nested children with repeat=1 must NOT clobber iteration 2 at 50ms! */
            CHECK(gsap_host_tl_set_repeat(wh, p13, 1, 0u, 0ULL) == GSAP_STATUS_OK, "C-3: p13 repeat=1");
            CHECK(gsap_host_tl_play(wh, p13) == GSAP_STATUS_OK, "C-3: play p13");
            for (int k = 0; k < 4; k++) { wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt); } /* 200ms = iter 1 end */
            wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt); /* 250ms = iter 2 at 50ms */
            double cx = -1.0;
            gsap_host_get_prop(wh, wb1, GSAP_PROP_X, &cx);
            CHECK_NEAR(cx, 50.0, 1.5, "C-3: iter 2 at 50ms wb1.x == 50 (c13b did NOT clobber to 100)");

            /* C-3: restart() + 50ms also stays un-clobbered */
            CHECK(gsap_host_tl_restart(wh, p13) == GSAP_STATUS_OK, "C-3: restart p13");
            wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt);
            gsap_host_get_prop(wh, wb1, GSAP_PROP_X, &cx);
            CHECK_NEAR(cx, 50.0, 1.5, "C-3: restart + 50ms wb1.x == 50 (c13b cleanly rewound)");

            /* C-4: nested child repeat=2 reports iteration == 3 on completion */
            CHECK(gsap_host_tl_set_repeat(wh, c13a, 2, 0u, 0ULL) == GSAP_STATUS_OK, "C-4: c13a repeat=2");
            CHECK(gsap_host_tl_seek(wh, p13, 300ULL * NS_PER_MS) == GSAP_STATUS_OK, "C-4: seek p13 to 300ms");
            CHECK(gsap_host_tl_get_iteration(wh, c13a) == 3u, "C-4: completed nested child reports iteration == 3");
            CHECK(gsap_host_tl_destroy(wh, p13) == GSAP_STATUS_OK, "C-1/3/4: destroy p13");

            /* C-2: reverse from completed end by 1ns must reverse, NOT snap back to COMPLETE! */
            gsap_host_tl_t r13 = 0;
            gsap_host_tl_desc_t rtld = gsap_host_tl_default_desc();
            rtld.cb_flags = GSAP_CB_COMPLETE;
            rtld.paused = 1u;
            CHECK(gsap_host_tl_create(wh, &rtld, &r13) == GSAP_STATUS_OK, "C-2: create r13");
            ad.from_vals[0] = 0.0; ad.to_vals[0] = 100.0; ad.duration_ns = 100ULL * NS_PER_MS;
            CHECK(gsap_host_tl_add(wh, r13, wb1, &ad, 0ULL, NULL) == GSAP_STATUS_OK, "C-2: add tween to r13");
            CHECK(gsap_host_tl_play(wh, r13) == GSAP_STATUS_OK, "C-2: play r13");
            wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt);
            wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt);
            (void)gsap_host_drain_events(wh, NULL, NULL); /* drain initial COMPLETE */
            CHECK(gsap_host_tl_reverse(wh, r13) == GSAP_STATUS_OK, "C-2: reverse r13 from end");
            wt += 1ULL; gsap_host_advance(wh, wt); /* 1ns reverse step */
            CHECK(gsap_host_next_wake(wh).kind == GSAP_WAKE_IMMEDIATE, "C-2: 1ns reverse stays ACTIVE (not snapped to COMPLETE)");
            CHECK(gsap_host_drain_events(wh, NULL, NULL) == 0u, "C-2: no spurious forward COMPLETE on 1ns reverse");

            /* C-5: completed repeat=0 -> set_repeat(1) + play() reactivates cleanly */
            CHECK(gsap_host_tl_seek(wh, r13, 100ULL * NS_PER_MS) == GSAP_STATUS_OK, "C-5: seek r13 to end");
            CHECK(gsap_host_tl_play(wh, r13) == GSAP_STATUS_OK, "C-5: complete r13");
            wt += 10ULL * NS_PER_MS; gsap_host_advance(wh, wt);
            (void)gsap_host_drain_events(wh, NULL, NULL);
            CHECK(gsap_host_tl_set_repeat(wh, r13, 1, 1u, 0ULL) == GSAP_STATUS_OK, "C-5: set_repeat(1, yoyo=1) after complete");
            CHECK(gsap_host_tl_play(wh, r13) == GSAP_STATUS_OK, "C-5: play() reactivates for iter 2");
            CHECK(gsap_host_next_wake(wh).kind == GSAP_WAKE_IMMEDIATE, "C-5: wake IMMEDIATE for iter 2");
            wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt);
            wt += 50ULL * NS_PER_MS; gsap_host_advance(wh, wt);
            CHECK(gsap_host_drain_events(wh, NULL, NULL) == 1u, "C-5: yoyo iter 2 emitted 1 COMPLETE");
            CHECK(gsap_host_tl_play(wh, r13) == GSAP_STATUS_OK, "C-5: play() at completed odd-yoyo end is no-op");
            wt += 10ULL * NS_PER_MS; gsap_host_advance(wh, wt);
            CHECK(gsap_host_drain_events(wh, NULL, NULL) == 0u, "C-5: no duplicate COMPLETE on odd-yoyo play()");
            CHECK(gsap_host_tl_destroy(wh, r13) == GSAP_STATUS_OK, "C-2/5: destroy r13");
        }

        CHECK(trw.alloc_calls == allocs_w0, "W: 0 steady-state heap allocations for nested tls & repeat");
        gsap_host_destroy(wh);
    }

    /* X. Native Host Timeline Delay, Total Duration, Total Progress & Full-Cycle Seek (v3.9.0) */
    {
        alloc_tracker_t trx = {0};
        gsap_host_config_t xcfg = gsap_host_default_config();
        xcfg.max_bindings = 4;
        xcfg.max_anims = 16;
        xcfg.max_timelines = 8;
        xcfg.alloc_fn = tracked_alloc;
        xcfg.free_fn  = tracked_free;
        xcfg.alloc_ctx = &trx;
        gsap_host_t *xh = NULL;
        CHECK(gsap_host_create(&xcfg, &xh) == GSAP_STATUS_OK, "X: host_create");
        uint64_t allocs_x0 = trx.alloc_calls;

        gsap_binding_t xb = 0;
        CHECK(gsap_host_bind(xh, (gsap_view_ref_t){201, 1, 0}, NULL, &xb) == GSAP_STATUS_OK, "X: bind xb");

        gsap_host_tl_desc_t xtld = gsap_host_tl_default_desc();
        xtld.paused = 0u;
        gsap_host_tl_t xtl = 0, xchild = 0;
        CHECK(gsap_host_tl_create(xh, &xtld, &xtl) == GSAP_STATUS_OK, "X: create xtl");
        CHECK(gsap_host_tl_create(xh, &xtld, &xchild) == GSAP_STATUS_OK, "X: create xchild");

        /* Empty timeline total duration & total progress == 0 */
        uint64_t tdur = 123u;
        double tprog = -1.0;
        CHECK(gsap_host_tl_get_total_duration(xh, xtl, &tdur) == GSAP_STATUS_OK && tdur == 0u, "X: empty total_duration == 0");
        CHECK(gsap_host_tl_get_total_progress(xh, xtl, &tprog) == GSAP_STATUS_OK && tprog == 0.0, "X: empty total_progress == 0");

        gsap_anim_desc_t xad;
        memset(&xad, 0, sizeof(xad));
        xad.struct_size = (uint32_t)sizeof(xad);
        xad.prop_count = 1;
        xad.prop_ids[0] = GSAP_PROP_X;
        xad.has_from = 1;
        xad.from_vals[0] = 0.0;
        xad.to_vals[0] = 100.0;
        xad.duration_ns = 100ULL * NS_PER_MS;
        xad.ease_id = GSAP_EASE_NONE;
        CHECK(gsap_host_tl_add(xh, xtl, xb, &xad, 0ULL, NULL) == GSAP_STATUS_OK, "X: add 100ms tween");

        /* set_delay schedules AT_DEADLINE wake; rejects nested child & overflow */
        CHECK(gsap_host_tl_set_delay(xh, xtl, UINT64_MAX) == GSAP_STATUS_INVALID_ARG, "X: set_delay overflow rejected");
        CHECK(gsap_host_tl_set_delay(xh, xtl, 200ULL * NS_PER_MS) == GSAP_STATUS_OK, "X: set_delay(200ms)");
        gsap_wake_t xw = gsap_host_next_wake(xh);
        CHECK(xw.kind == GSAP_WAKE_AT_DEADLINE && xw.deadline_ns == 200ULL * NS_PER_MS, "X: wake AT_DEADLINE 200ms");

        CHECK(gsap_host_tl_add_tl(xh, xtl, xchild, 0ULL) == GSAP_STATUS_OK, "X: nest xchild");
        CHECK(gsap_host_tl_set_delay(xh, xchild, 50ULL * NS_PER_MS) == GSAP_STATUS_INVALID_ARG, "X: set_delay rejected on nested child");

        /* total_duration with repeat=1, yoyo=1, repeat_delay=100ms -> 100*2 + 100 = 300ms */
        CHECK(gsap_host_tl_set_repeat(xh, xtl, 1, 1u, 100ULL * NS_PER_MS) == GSAP_STATUS_OK, "X: set_repeat(1, yoyo=1, rdelay=100ms)");
        CHECK(gsap_host_tl_get_total_duration(xh, xtl, &tdur) == GSAP_STATUS_OK, "X: get_total_duration");
        CHECK(tdur == 300ULL * NS_PER_MS, "X: total_duration == 300ms");

        /* seek_total_progress(0.5) -> raw=150ms (inside repeat_delay -> holds end x=100) */
        CHECK(gsap_host_tl_pause(xh, xtl) == GSAP_STATUS_OK, "X: pause xtl");
        CHECK(gsap_host_tl_seek_total_progress(xh, xtl, 0.5) == GSAP_STATUS_OK, "X: seek_total_progress(0.5)");
        double xv = -1.0;
        gsap_host_get_prop(xh, xb, GSAP_PROP_X, &xv);
        CHECK_NEAR(xv, 100.0, 1e-6, "X: during repeat_delay x holds 100");
        CHECK(gsap_host_tl_get_total_progress(xh, xtl, &tprog) == GSAP_STATUS_OK, "X: get_total_progress at 0.5");
        CHECK_NEAR(tprog, 0.5, 1e-6, "X: total_progress == 0.5");

        /* Remove repeat_delay -> total_duration == 200ms; seek_total_progress(0.75) -> yoyo iter 2 halfway -> x=50 */
        CHECK(gsap_host_tl_set_repeat(xh, xtl, 1, 1u, 0ULL) == GSAP_STATUS_OK, "X: repeat_delay=0");
        CHECK(gsap_host_tl_get_total_duration(xh, xtl, &tdur) == GSAP_STATUS_OK && tdur == 200ULL * NS_PER_MS, "X: total_duration == 200ms");
        CHECK(gsap_host_tl_seek_total_progress(xh, xtl, 0.75) == GSAP_STATUS_OK, "X: seek_total_progress(0.75)");
        gsap_host_get_prop(xh, xb, GSAP_PROP_X, &xv);
        CHECK_NEAR(xv, 50.0, 1e-6, "X: yoyo iter 2 midpoint x == 50");
        CHECK(gsap_host_tl_get_iteration(xh, xtl) == 2u, "X: iteration == 2 at total_progress 0.75");
        CHECK(gsap_host_tl_get_total_progress(xh, xtl, &tprog) == GSAP_STATUS_OK && fabs(tprog - 0.75) < 1e-6, "X: total_progress == 0.75");

        /* seek_total_progress(1.0) -> yoyo end x == 0 */
        CHECK(gsap_host_tl_seek_total_progress(xh, xtl, 1.0) == GSAP_STATUS_OK, "X: seek_total_progress(1.0)");
        gsap_host_get_prop(xh, xb, GSAP_PROP_X, &xv);
        CHECK_NEAR(xv, 0.0, 1e-6, "X: yoyo end x == 0");

        /* Infinite repeat -> total_duration == UINT64_MAX; seek_total_progress delegates to single-cycle */
        CHECK(gsap_host_tl_set_repeat(xh, xtl, -1, 0u, 0ULL) == GSAP_STATUS_OK, "X: infinite repeat=-1");
        CHECK(gsap_host_tl_get_total_duration(xh, xtl, &tdur) == GSAP_STATUS_OK && tdur == UINT64_MAX, "X: infinite total_duration == UINT64_MAX");
        CHECK(gsap_host_tl_seek_total_progress(xh, xtl, 0.4) == GSAP_STATUS_OK, "X: infinite seek_total_progress(0.4)");
        gsap_host_get_prop(xh, xb, GSAP_PROP_X, &xv);
        CHECK_NEAR(xv, 40.0, 1e-6, "X: infinite total_progress(0.4) -> x == 40");

        /* NaN & stale handle checks */
        CHECK(gsap_host_tl_seek_total_progress(xh, xtl, NAN) == GSAP_STATUS_INVALID_ARG, "X: NaN total_progress rejected");
        CHECK(gsap_host_tl_destroy(xh, xtl) == GSAP_STATUS_OK, "X: destroy xtl");
        CHECK(gsap_host_tl_get_total_duration(xh, xtl, &tdur) == GSAP_STATUS_STALE_HANDLE, "X: stale get_total_duration");
        CHECK(gsap_host_tl_get_total_progress(xh, xtl, &tprog) == GSAP_STATUS_STALE_HANDLE, "X: stale get_total_progress");
        CHECK(gsap_host_tl_seek_total_progress(xh, xtl, 0.5) == GSAP_STATUS_STALE_HANDLE, "X: stale seek_total_progress");
        CHECK(gsap_host_tl_set_delay(xh, xtl, 10ULL) == GSAP_STATUS_STALE_HANDLE, "X: stale set_delay");

        /* Audit #14 T-1 & C-1: active seek_total_progress(1.0) completes & wakes IDLE; shrinking repeat clamps raw_time */
        gsap_host_tl_t r1 = 0;
        gsap_host_tl_desc_t r1d = gsap_host_tl_default_desc();
        r1d.paused = 0u;
        CHECK(gsap_host_tl_create(xh, &r1d, &r1) == GSAP_STATUS_OK, "X14: create r1");
        CHECK(gsap_host_tl_add(xh, r1, xb, &xad, 0ULL, NULL) == GSAP_STATUS_OK, "X14: add 100ms tween to r1");
        CHECK(gsap_host_tl_set_repeat(xh, r1, 2, 0u, 0ULL) == GSAP_STATUS_OK, "X14: r1 repeat=2 (300ms)");
        CHECK(gsap_host_tl_seek_total_progress(xh, r1, 1.0) == GSAP_STATUS_OK, "X14: active seek_total_progress(1.0)");
        gsap_wake_t w14 = gsap_host_next_wake(xh);
        CHECK(w14.kind == GSAP_WAKE_IDLE, "X14 C-1: active forward seek(1.0) completes -> IDLE wake");
        CHECK(gsap_host_tl_seek_total_progress(xh, r1, 0.8) == GSAP_STATUS_OK, "X14: seek(0.8) -> raw=240ms");
        CHECK(gsap_host_tl_set_repeat(xh, r1, 0, 0u, 0ULL) == GSAP_STATUS_OK, "X14 T-1: shrink repeat=0 clamps raw_time");
        CHECK(gsap_host_tl_get_total_progress(xh, r1, &tprog) == GSAP_STATUS_OK && fabs(tprog - 1.0) < 1e-6,
              "X14 T-1: clamped total_progress == 1.0");
        CHECK(gsap_host_tl_destroy(xh, r1) == GSAP_STATUS_OK, "X14: destroy r1");

        /* Audit #14 C-2: unstarted reversed root timeline with set_delay schedules AT_DEADLINE (no IMMEDIATE busy-spin) */
        gsap_host_tl_t r2 = 0;
        CHECK(gsap_host_tl_create(xh, &r1d, &r2) == GSAP_STATUS_OK, "X14 C-2: create r2");
        CHECK(gsap_host_tl_add(xh, r2, xb, &xad, 0ULL, NULL) == GSAP_STATUS_OK, "X14 C-2: add tween to r2");
        CHECK(gsap_host_tl_reverse(xh, r2) == GSAP_STATUS_OK, "X14 C-2: reverse r2");
        CHECK(gsap_host_tl_set_delay(xh, r2, 250ULL * NS_PER_MS) == GSAP_STATUS_OK, "X14 C-2: set_delay(250ms) on reversed r2");
        w14 = gsap_host_next_wake(xh);
        CHECK(w14.kind == GSAP_WAKE_AT_DEADLINE && w14.deadline_ns == 250ULL * NS_PER_MS,
              "X14 C-2: reversed delayed root sleeps AT_DEADLINE 250ms");
        CHECK(gsap_host_tl_destroy(xh, r2) == GSAP_STATUS_OK, "X14 C-2: destroy r2");

        /* Audit #14 C-3: nested reversed child seek_total_progress flips local_time */
        gsap_host_tl_t p3 = 0, c3 = 0;
        r1d.paused = 1u;
        CHECK(gsap_host_tl_create(xh, &r1d, &p3) == GSAP_STATUS_OK, "X14 C-3: create p3");
        CHECK(gsap_host_tl_create(xh, &r1d, &c3) == GSAP_STATUS_OK, "X14 C-3: create c3");
        CHECK(gsap_host_tl_add(xh, c3, xb, &xad, 0ULL, NULL) == GSAP_STATUS_OK, "X14 C-3: add tween to c3");
        CHECK(gsap_host_tl_add_tl(xh, p3, c3, 0ULL) == GSAP_STATUS_OK, "X14 C-3: nest c3 in p3");
        CHECK(gsap_host_tl_reverse(xh, c3) == GSAP_STATUS_OK, "X14 C-3: reverse nested c3");
        CHECK(gsap_host_tl_seek_total_progress(xh, c3, 0.25) == GSAP_STATUS_OK, "X14 C-3: seek nested reversed c3 to 0.25");
        gsap_host_get_prop(xh, xb, GSAP_PROP_X, &xv);
        CHECK_NEAR(xv, 75.0, 1e-6, "X14 C-3: nested reversed c3 at 0.25 renders x == 75");
        CHECK(gsap_host_tl_destroy(xh, p3) == GSAP_STATUS_OK, "X14 C-3: destroy p3 subtree");

        CHECK(trx.alloc_calls == allocs_x0, "X: 0 steady-state heap allocations");
        gsap_host_destroy(xh);
    }

    /* Section Y (v3.10): Native Host Timeline State Snapshot, Label Removal/Clear & shift_children */
    {
        alloc_tracker_t tryy = {0};
        gsap_host_config_t ycfg = gsap_host_default_config();
        ycfg.max_bindings = 16;
        ycfg.max_anims = 32;
        ycfg.max_timelines = 16;
        ycfg.alloc_fn = tracked_alloc; ycfg.free_fn = tracked_free; ycfg.alloc_ctx = &tryy;
        gsap_host_t *yh = NULL;
        CHECK(gsap_host_create(&ycfg, &yh) == GSAP_STATUS_OK, "Y: create host");
        uint64_t allocs_y0 = tryy.alloc_calls;

        gsap_binding_t yb = 0;
        CHECK(gsap_host_bind(yh, (gsap_view_ref_t){301, 1, 0}, NULL, &yb) == GSAP_STATUS_OK, "Y: bind yb");

        gsap_host_tl_desc_t ytld = gsap_host_tl_default_desc();
        ytld.paused = 1u;
        gsap_host_tl_t ytl = 0, ysub = 0;
        CHECK(gsap_host_tl_create(yh, &ytld, &ytl) == GSAP_STATUS_OK, "Y: create ytl");
        CHECK(gsap_host_tl_create(yh, &ytld, &ysub) == GSAP_STATUS_OK, "Y: create ysub");

        gsap_anim_desc_t yad;
        memset(&yad, 0, sizeof(yad));
        yad.struct_size = (uint32_t)sizeof(yad);
        yad.prop_count = 1;
        yad.prop_ids[0] = GSAP_PROP_X;
        yad.has_from = 1;
        yad.from_vals[0] = 0.0;
        yad.to_vals[0] = 100.0;
        yad.duration_ns = 100ULL * NS_PER_MS;
        yad.ease_id = GSAP_EASE_NONE;

        CHECK(gsap_host_tl_add(yh, ytl, yb, &yad, 0ULL, NULL) == GSAP_STATUS_OK, "Y: add tween at 0ms");
        CHECK(gsap_host_tl_add(yh, ysub, yb, &yad, 0ULL, NULL) == GSAP_STATUS_OK, "Y: add sub tween");
        CHECK(gsap_host_tl_add_tl(yh, ytl, ysub, 100ULL * NS_PER_MS) == GSAP_STATUS_OK, "Y: nest ysub at 100ms");
        CHECK(gsap_host_tl_add_label(yh, ytl, "intro", 50ULL * NS_PER_MS) == GSAP_STATUS_OK, "Y: label intro=50ms");
        CHECK(gsap_host_tl_add_label(yh, ytl, "mid", 100ULL * NS_PER_MS) == GSAP_STATUS_OK, "Y: label mid=100ms");
        CHECK(gsap_host_tl_add_label(yh, ytl, "end", 200ULL * NS_PER_MS) == GSAP_STATUS_OK, "Y: label end=200ms");
        CHECK(gsap_host_tl_set_repeat(yh, ytl, 1, 1u, 0ULL) == GSAP_STATUS_OK, "Y: repeat=1 yoyo=1");

        /* 1. Single-call snapshot state validation & ABI guard */
        gsap_host_tl_state_t st;
        memset(&st, 0, sizeof(st));
        st.struct_size = 4u;
        CHECK(gsap_host_tl_get_state(yh, ytl, &st) == GSAP_STATUS_ABI_MISMATCH, "Y: get_state rejects mismatched struct_size");
        st.struct_size = 0u;
        CHECK(gsap_host_tl_get_state(yh, ytl, &st) == GSAP_STATUS_OK, "Y: get_state succeeds");
        CHECK(st.struct_size == sizeof(st), "Y: struct_size populated");
        CHECK(st.duration_ns == 200ULL * NS_PER_MS, "Y: duration == 200ms");
        CHECK(st.total_duration_ns == 400ULL * NS_PER_MS, "Y: total_duration == 400ms");
        CHECK(st.repeat == 1 && st.yoyo == 1u && st.paused == 1u && st.is_nested == 0u, "Y: flags match");
        CHECK(st.label_count == 3u && st.iteration == 1u, "Y: label_count=3 iteration=1");

        gsap_host_tl_state_t subst;
        memset(&subst, 0, sizeof(subst));
        CHECK(gsap_host_tl_get_state(yh, ysub, &subst) == GSAP_STATUS_OK && subst.is_nested == 1u, "Y: nested child is_nested==1");

        /* 2. shift_children(+50ms, adjust_labels=1, ignore_before=100ms):
              tween@0ms stays at 0ms, ysub@100ms -> 150ms, intro@50ms stays 50ms, mid@100ms -> 150ms, end@200ms -> 250ms, dur -> 250ms */
        CHECK(gsap_host_tl_shift_children(yh, ytl, (int64_t)(50ULL * NS_PER_MS), 1u, 100ULL * NS_PER_MS) == GSAP_STATUS_OK,
              "Y: shift_children +50ms after 100ms");
        uint64_t lt = 0u;
        CHECK(gsap_host_tl_get_label(yh, ytl, "intro", &lt) == GSAP_STATUS_OK && lt == 50ULL * NS_PER_MS, "Y: intro unchanged at 50ms");
        CHECK(gsap_host_tl_get_label(yh, ytl, "mid", &lt) == GSAP_STATUS_OK && lt == 150ULL * NS_PER_MS, "Y: mid shifted to 150ms");
        CHECK(gsap_host_tl_get_label(yh, ytl, "end", &lt) == GSAP_STATUS_OK && lt == 250ULL * NS_PER_MS, "Y: end shifted to 250ms");
        CHECK(gsap_host_tl_get_state(yh, ytl, &st) == GSAP_STATUS_OK && st.duration_ns == 250ULL * NS_PER_MS,
              "Y: duration grew to 250ms");

        /* 3. Negative shift clamped to 0 without underflow, adjust_labels=0 keeps labels intact */
        CHECK(gsap_host_tl_shift_children(yh, ytl, -(int64_t)(100ULL * NS_PER_MS), 0u, 0ULL) == GSAP_STATUS_OK,
              "Y: negative shift -100ms (adjust_labels=0)");
        CHECK(gsap_host_tl_get_label(yh, ytl, "mid", &lt) == GSAP_STATUS_OK && lt == 150ULL * NS_PER_MS, "Y: mid unchanged when adjust_labels=0");
        CHECK(gsap_host_tl_get_state(yh, ytl, &st) == GSAP_STATUS_OK && st.duration_ns == 150ULL * NS_PER_MS,
              "Y: duration shrunk to 150ms");
        CHECK(gsap_host_tl_shift_children(yh, ytl, INT64_MIN, 1u, 0ULL) == GSAP_STATUS_INVALID_ARG,
              "Y: INT64_MIN rejected");

        /* 4. remove_label & clear_labels */
        CHECK(gsap_host_tl_remove_label(yh, ytl, "missing") == GSAP_STATUS_INVALID_ARG, "Y: missing remove_label returns INVALID_ARG");
        CHECK(gsap_host_tl_remove_label(yh, ytl, "mid") == GSAP_STATUS_OK, "Y: remove_label('mid')");
        CHECK(gsap_host_tl_label_count(yh, ytl) == 2u, "Y: label_count == 2");
        CHECK(gsap_host_tl_get_label(yh, ytl, "mid", &lt) == GSAP_STATUS_INVALID_ARG, "Y: removed label no longer found");
        CHECK(gsap_host_tl_clear_labels(yh, ytl) == GSAP_STATUS_OK && gsap_host_tl_label_count(yh, ytl) == 0u,
              "Y: clear_labels empties labels");

        /* 5. Stale handle checks */
        CHECK(gsap_host_tl_destroy(yh, ytl) == GSAP_STATUS_OK, "Y: destroy ytl");
        CHECK(gsap_host_tl_get_state(yh, ytl, &st) == GSAP_STATUS_STALE_HANDLE, "Y: stale get_state");
        CHECK(gsap_host_tl_remove_label(yh, ytl, "intro") == GSAP_STATUS_STALE_HANDLE, "Y: stale remove_label");
        CHECK(gsap_host_tl_clear_labels(yh, ytl) == GSAP_STATUS_STALE_HANDLE, "Y: stale clear_labels");
        CHECK(gsap_host_tl_shift_children(yh, ytl, 10, 1u, 0ULL) == GSAP_STATUS_STALE_HANDLE, "Y: stale shift_children");

        /* Audit #15 C-1, C-2, C-3, C-4 regressions */
        /* C-2: shifting an unstarted paused timeline must NOT overwrite an active unrelated tween on yb */
        gsap_anim_t active_a = 0;
        gsap_anim_desc_t act_d = yad;
        act_d.to_vals[0] = 500.0;
        act_d.duration_ns = 1000ULL * NS_PER_MS;
        CHECK(gsap_host_animate(yh, yb, &act_d, &active_a) == GSAP_STATUS_OK, "Y15 C-2: start active_a");
        gsap_host_tl_t unstarted = 0;
        ytld.paused = 1u;
        CHECK(gsap_host_tl_create(yh, &ytld, &unstarted) == GSAP_STATUS_OK, "Y15 C-2: create paused unstarted tl");
        CHECK(gsap_host_tl_add(yh, unstarted, yb, &yad, 0ULL, NULL) == GSAP_STATUS_OK, "Y15 C-2: add tween at 0ms");
        CHECK(gsap_host_tl_shift_children(yh, unstarted, (int64_t)(50ULL * NS_PER_MS), 1u, 0ULL) == GSAP_STATUS_OK,
              "Y15 C-2: shift unstarted paused tl");
        double p_act = -1.0;
        CHECK(gsap_host_get_anim_progress(yh, active_a, &p_act) == GSAP_STATUS_OK, "Y15 C-2: active_a still alive (not overwritten!)");
        CHECK(gsap_host_tl_destroy(yh, unstarted) == GSAP_STATUS_OK, "Y15 C-2: destroy unstarted");
        CHECK(gsap_host_cancel(yh, active_a) == GSAP_STATUS_OK, "Y15 C-2: cancel active_a");

        /* C-1 & C-4: nested child completion reports completed==1; growing completed root reactivates it;
           shrinking repeating yoyo root resyncs local_time & iteration cleanly! */
        gsap_host_tl_t r15 = 0, c15 = 0;
        ytld.paused = 0u;
        CHECK(gsap_host_tl_create(yh, &ytld, &r15) == GSAP_STATUS_OK, "Y15 C-4: create r15");
        CHECK(gsap_host_tl_create(yh, &ytld, &c15) == GSAP_STATUS_OK, "Y15 C-4: create c15");
        CHECK(gsap_host_tl_add(yh, c15, yb, &yad, 0ULL, NULL) == GSAP_STATUS_OK, "Y15 C-4: add 100ms tween to c15");
        CHECK(gsap_host_tl_add_tl(yh, r15, c15, 0ULL) == GSAP_STATUS_OK, "Y15 C-4: nest c15 in r15");
        CHECK(gsap_host_advance(yh, 200ULL * NS_PER_MS) == GSAP_STATUS_OK, "Y15 C-4: advance past 100ms");
        CHECK(gsap_host_tl_get_state(yh, c15, &subst) == GSAP_STATUS_OK && subst.completed == 1u,
              "Y15 C-4: nested completed child reports completed == 1");
        CHECK(gsap_host_tl_get_state(yh, r15, &st) == GSAP_STATUS_OK && st.completed == 1u,
              "Y15 C-1: root completed before shift");
        CHECK(gsap_host_tl_shift_children(yh, r15, (int64_t)(50ULL * NS_PER_MS), 1u, 0ULL) == GSAP_STATUS_OK,
              "Y15 C-1: grow completed root by +50ms");
        CHECK(gsap_host_tl_get_state(yh, r15, &st) == GSAP_STATUS_OK && st.completed == 0u && st.duration_ns == 150ULL * NS_PER_MS,
              "Y15 C-1: grown root reactivated (completed==0, dur==150ms)");

        /* C-1 yoyo shrink resync + C-3 max_time overflow check */
        CHECK(gsap_host_tl_pause(yh, r15) == GSAP_STATUS_OK, "Y15 C-1: pause r15");
        CHECK(gsap_host_tl_set_repeat(yh, r15, 1, 1u, 0ULL) == GSAP_STATUS_OK, "Y15 C-1: repeat=1 yoyo=1 (300ms)");
        CHECK(gsap_host_tl_seek_total_progress(yh, r15, 0.9) == GSAP_STATUS_OK, "Y15 C-1: seek to 0.9 (raw=270ms, yoyo iter 1)");
        CHECK(gsap_host_tl_shift_children(yh, r15, -(int64_t)(50ULL * NS_PER_MS), 1u, 0ULL) == GSAP_STATUS_OK,
              "Y15 C-1: shrink dur 150->100ms (total 300->200ms)");
        CHECK(gsap_host_tl_get_state(yh, r15, &st) == GSAP_STATUS_OK && st.time_ns == 0u && st.iteration == 2u,
              "Y15 C-1: shrunk odd yoyo clamped to end (local_time==0, iter==2)");
        CHECK(gsap_host_tl_add_label(yh, r15, "far", 15000000000000000000ULL) == GSAP_STATUS_OK, "Y15 C-3: add far label");
        CHECK(gsap_host_tl_shift_children(yh, r15, 5000000000000000000LL, 1u, 0ULL) == GSAP_STATUS_INVALID_ARG,
              "Y15 C-3: shift overflowing GSAP_HOST_MAX_TIME_NS rejected");
        CHECK(gsap_host_tl_destroy(yh, r15) == GSAP_STATUS_OK, "Y15: destroy r15");

        /* C-3: SHORTEN_10X scales delta_ns and ignore_before_ns by 10x */
        gsap_host_set_reduced_motion(yh, GSAP_REDUCED_MOTION_SHORTEN_10X);
        gsap_host_tl_t rm15 = 0;
        ytld.paused = 1u;
        CHECK(gsap_host_tl_create(yh, &ytld, &rm15) == GSAP_STATUS_OK, "Y15 C-3: create rm15");
        CHECK(gsap_host_tl_add_label(yh, rm15, "l500", 500ULL * NS_PER_MS) == GSAP_STATUS_OK, "Y15 C-3: add label 500ms -> 50ms");
        CHECK(gsap_host_tl_shift_children(yh, rm15, (int64_t)(200ULL * NS_PER_MS), 1u, 500ULL * NS_PER_MS) == GSAP_STATUS_OK,
              "Y15 C-3: shift +200ms after 500ms under SHORTEN_10X");
        CHECK(gsap_host_tl_get_label(yh, rm15, "l500", &lt) == GSAP_STATUS_OK && lt == 70ULL * NS_PER_MS,
              "Y15 C-3: SHORTEN_10X shifted label 50ms -> 70ms");
        CHECK(gsap_host_tl_destroy(yh, rm15) == GSAP_STATUS_OK, "Y15 C-3: destroy rm15");

        CHECK(tryy.alloc_calls == allocs_y0, "Y: 0 steady-state heap allocations");
        gsap_host_destroy(yh);
    }

    /* Section Z: v3.11.0 Native Host gsap_host_tl_clear & gsap_host_get_binding_state */
    {
        alloc_tracker_t trz = {0};
        gsap_host_config_t zcfg = gsap_host_default_config();
        zcfg.max_bindings = 16;
        zcfg.max_anims = 32;
        zcfg.alloc_fn = tracked_alloc; zcfg.free_fn = tracked_free; zcfg.alloc_ctx = &trz;
        gsap_host_t *zh = NULL;
        CHECK(gsap_host_create(&zcfg, &zh) == GSAP_STATUS_OK, "Z: create host");
        uint64_t allocs_z0 = trz.alloc_calls;

        gsap_binding_t zb1 = 0, zb2 = 0;
        gsap_view_ref_t zv1 = { .view_id = 9001, .generation = 3, .flags = 0 };
        gsap_view_ref_t zv2 = { .view_id = 9002, .generation = 7, .flags = 0 };
        double zinit[GSAP_PROP_COUNT] = {0};
        zinit[GSAP_PROP_X] = 10.0;
        zinit[GSAP_PROP_OPACITY] = 1.0;
        CHECK(gsap_host_bind(zh, zv1, zinit, &zb1) == GSAP_STATUS_OK, "Z: bind zb1");
        CHECK(gsap_host_bind(zh, zv2, zinit, &zb2) == GSAP_STATUS_OK, "Z: bind zb2");

        /* Binding state baseline + ABI/stale validation */
        gsap_host_binding_state_t bs;
        memset(&bs, 0, sizeof(bs));
        bs.struct_size = 7u;
        CHECK(gsap_host_get_binding_state(zh, zb1, &bs) == GSAP_STATUS_ABI_MISMATCH, "Z: get_binding_state rejects bad struct_size");
        bs.struct_size = 0u;
        CHECK(gsap_host_get_binding_state(zh, zb1, &bs) == GSAP_STATUS_OK, "Z: get_binding_state idle ok");
        CHECK(bs.view_id == 9001u && bs.view_gen == 3u, "Z: view_id & view_gen match");
        CHECK(fabs(bs.values[GSAP_PROP_X] - 10.0) < 1e-6 && fabs(bs.values[GSAP_PROP_OPACITY] - 1.0) < 1e-6, "Z: initial values match");
        CHECK(bs.active_anim_count == 0u && bs.active_spring_count == 0u && bs.is_animating == 0u, "Z: idle counts == 0");

        /* Standalone tween + spring simultaneously on zb1 -> single-call snapshot */
        gsap_anim_desc_t zad = {0};
        zad.struct_size = sizeof(zad);
        zad.prop_count = 1;
        zad.prop_ids[0] = GSAP_PROP_OPACITY;
        zad.to_vals[0] = 0.2;
        zad.duration_ns = 200ULL * NS_PER_MS;
        zad.ease_id = GSAP_EASE_NONE;
        gsap_anim_t za1 = 0;
        CHECK(gsap_host_animate(zh, zb1, &zad, &za1) == GSAP_STATUS_OK, "Z: start standalone opacity tween");

        gsap_spring_desc_t zsp = {0};
        zsp.struct_size = sizeof(zsp);
        zsp.prop_count = 1;
        zsp.prop_ids[0] = GSAP_PROP_X;
        zsp.to_vals[0] = 210.0;
        zsp.stiffness = 220.0;
        zsp.damping = 18.0;
        zsp.mass = 1.0;
        CHECK(gsap_host_spring_to(zh, zb1, &zsp) == GSAP_STATUS_OK, "Z: start spring on X");

        CHECK(gsap_host_advance(zh, 50ULL * NS_PER_MS) == GSAP_STATUS_OK, "Z: advance 50ms");
        double v_ref = 0.0;
        CHECK(gsap_host_get_spring_velocity(zh, zb1, GSAP_PROP_X, &v_ref) == GSAP_STATUS_OK, "Z: get spring vel ref");
        CHECK(gsap_host_get_binding_state(zh, zb1, &bs) == GSAP_STATUS_OK, "Z: get_binding_state active ok");
        CHECK(bs.active_anim_count == 1u && bs.active_spring_count == 1u && bs.is_animating == 1u,
              "Z: reports 1 active anim + 1 active spring + is_animating==1");
        CHECK(bs.active_spring_mask == (uint16_t)(1u << GSAP_PROP_X), "Z: active_spring_mask == X");
        CHECK(fabs(bs.spring_velocities[GSAP_PROP_X] - v_ref) < 1e-6 && fabs(v_ref) > 1.0,
              "Z: spring_velocities[X] matches gsap_host_get_spring_velocity");
        CHECK((bs.pending_prop_mask & (uint16_t)((1u << GSAP_PROP_X) | (1u << GSAP_PROP_OPACITY))) ==
              (uint16_t)((1u << GSAP_PROP_X) | (1u << GSAP_PROP_OPACITY)), "Z: pending_prop_mask tracks dirty X+OPACITY");
        CHECK(bs.damage_flags == GSAP_DAMAGE_COMPOSITE, "Z: damage_flags == COMPOSITE");

        /* Pause standalone tween -> active_anim_count drops to 0 while spring stays 1 */
        CHECK(gsap_host_pause_anim(zh, za1) == GSAP_STATUS_OK, "Z: pause za1");
        CHECK(gsap_host_get_binding_state(zh, zb1, &bs) == GSAP_STATUS_OK &&
              bs.active_anim_count == 0u && bs.active_spring_count == 1u && bs.is_animating == 1u,
              "Z: paused standalone tween excluded from active_anim_count");
        CHECK(gsap_host_cancel_binding(zh, zb1, 0xFFFFu) == GSAP_STATUS_OK, "Z: cancel zb1");
        CHECK(gsap_host_get_binding_state(zh, zb1, &bs) == GSAP_STATUS_OK && bs.is_animating == 0u,
              "Z: after cancel_binding is_animating == 0");

        /* gsap_host_tl_clear: direct tweens + nested sub-timeline + active scrub + labels keep/clear + reuse */
        gsap_host_tl_desc_t ztd = gsap_host_tl_default_desc();
        gsap_host_tl_t zroot = 0, zsub = 0;
        CHECK(gsap_host_tl_create(zh, &ztd, &zroot) == GSAP_STATUS_OK, "Z: create zroot");
        CHECK(gsap_host_tl_create(zh, &ztd, &zsub) == GSAP_STATUS_OK, "Z: create zsub");
        CHECK(gsap_host_tl_add(zh, zsub, zb2, &zad, 0ULL, NULL) == GSAP_STATUS_OK, "Z: add child to zsub (200ms)");
        CHECK(gsap_host_tl_add_tl(zh, zroot, zsub, 100ULL * NS_PER_MS) == GSAP_STATUS_OK, "Z: nest zsub in zroot @ 100ms");
        CHECK(gsap_host_tl_add_label(zh, zroot, "intro", 50ULL * NS_PER_MS) == GSAP_STATUS_OK, "Z: add label intro");
        CHECK(gsap_host_tl_add_label(zh, zsub, "sublbl", 10ULL * NS_PER_MS) == GSAP_STATUS_OK, "Z: add label sublbl");

        /* Active nested timeline child counts toward zb2 binding state */
        CHECK(gsap_host_get_binding_state(zh, zb2, &bs) == GSAP_STATUS_OK &&
              bs.active_anim_count == 1u && bs.is_animating == 1u,
              "Z: active nested timeline child counted in zb2 binding state");

        /* Start scrub on zroot, then clear nested zsub -> must cancel parent zroot scrub & shrink parent duration! */
        gsap_host_tl_scrub_desc_t zsc = gsap_host_tl_scrub_default_desc();
        zsc.duration_ns = 200ULL * NS_PER_MS;
        CHECK(gsap_host_tl_tween_to(zh, zroot, 250ULL * NS_PER_MS, &zsc) == GSAP_STATUS_OK, "Z: scrub zroot");
        CHECK(gsap_host_tl_is_scrubbing(zh, zroot) == 1u, "Z: zroot scrubbing == 1");

        /* Clear zsub keeping labels -> zsub stays valid, duration=0, parent scrub cancelled! */
        CHECK(gsap_host_tl_clear(zh, zsub, 0u) == GSAP_STATUS_OK, "Z: clear zsub (keep labels)");
        gsap_host_tl_state_t zst;
        memset(&zst, 0, sizeof(zst));
        CHECK(gsap_host_tl_get_state(zh, zsub, &zst) == GSAP_STATUS_OK &&
              zst.duration_ns == 0u && zst.label_count == 1u,
              "Z: zsub cleared in-place, duration==0, label kept");
        CHECK(gsap_host_tl_is_scrubbing(zh, zroot) == 0u, "Z: clearing nested zsub cancelled parent zroot scrub");

        /* Clear zroot with clear_labels=1 -> destroys nested zsub, keeps zroot alive for reuse, wake IDLE */
        CHECK(gsap_host_tl_clear(zh, zroot, 1u) == GSAP_STATUS_OK, "Z: clear zroot (clear labels)");
        CHECK(gsap_host_tl_get_state(zh, zsub, &zst) == GSAP_STATUS_STALE_HANDLE, "Z: nested zsub destroyed by parent clear");
        CHECK(gsap_host_tl_get_state(zh, zroot, &zst) == GSAP_STATUS_OK &&
              zst.duration_ns == 0u && zst.label_count == 0u && zst.time_ns == 0u,
              "Z: zroot remains live with 0 duration & 0 labels");
        CHECK(gsap_host_next_wake(zh).kind == GSAP_WAKE_IDLE, "Z: cleared empty timeline wakes IDLE");

        /* Reuse cleared zroot handle immediately */
        CHECK(gsap_host_tl_play(zh, zroot) == GSAP_STATUS_OK, "Z: play cleared zroot");
        CHECK(gsap_host_tl_add(zh, zroot, zb2, &zad, 0ULL, NULL) == GSAP_STATUS_OK, "Z: reuse zroot with new child");
        CHECK(gsap_host_tl_get_state(zh, zroot, &zst) == GSAP_STATUS_OK && zst.duration_ns == 200ULL * NS_PER_MS,
              "Z: reused zroot duration == 200ms");
        CHECK(gsap_host_next_wake(zh).kind == GSAP_WAKE_IMMEDIATE, "Z: reused zroot wakes IMMEDIATE");

        /* Stale binding & timeline checks */
        CHECK(gsap_host_unbind(zh, zb1) == GSAP_STATUS_OK, "Z: unbind zb1");
        CHECK(gsap_host_get_binding_state(zh, zb1, &bs) == GSAP_STATUS_STALE_HANDLE, "Z: stale binding state rejected");
        CHECK(gsap_host_tl_destroy(zh, zroot) == GSAP_STATUS_OK, "Z: destroy zroot");
        CHECK(gsap_host_tl_clear(zh, zroot, 1u) == GSAP_STATUS_STALE_HANDLE, "Z: clear stale timeline rejected");

        /* Audit #16 C-1..C-4 Regressions */
        /* C-1: Clearing a nested sub-timeline while parent is at t=2s rescales parent local_time <= duration_ns */
        gsap_host_tl_t r16 = 0, c16 = 0;
        ztd.paused = 0u;
        CHECK(gsap_host_tl_create(zh, &ztd, &r16) == GSAP_STATUS_OK, "Z16 C-1: create r16");
        CHECK(gsap_host_tl_create(zh, &ztd, &c16) == GSAP_STATUS_OK, "Z16 C-1: create c16");
        gsap_anim_desc_t zad1 = zad; zad1.duration_ns = 100ULL * NS_PER_MS;
        gsap_anim_desc_t zad3 = zad; zad3.duration_ns = 300ULL * NS_PER_MS;
        CHECK(gsap_host_tl_add(zh, r16, zb2, &zad1, 0ULL, NULL) == GSAP_STATUS_OK, "Z16 C-1: add 100ms tween to r16");
        CHECK(gsap_host_tl_add(zh, c16, zb2, &zad3, 0ULL, NULL) == GSAP_STATUS_OK, "Z16 C-1: add 300ms tween to c16");
        CHECK(gsap_host_tl_add_tl(zh, r16, c16, 0ULL) == GSAP_STATUS_OK, "Z16 C-1: nest c16 in r16");
        CHECK(gsap_host_tl_seek(zh, r16, 200ULL * NS_PER_MS) == GSAP_STATUS_OK, "Z16 C-1: seek r16 to 200ms");
        CHECK(gsap_host_tl_clear(zh, c16, 0u) == GSAP_STATUS_OK, "Z16 C-1: clear nested c16");
        CHECK(gsap_host_tl_get_state(zh, r16, &zst) == GSAP_STATUS_OK &&
              zst.duration_ns == 100ULL * NS_PER_MS && zst.time_ns <= zst.duration_ns,
              "Z16 C-1: parent shrunk to 100ms and time_ns clamped <= duration_ns");
        CHECK(gsap_host_tl_destroy(zh, r16) == GSAP_STATUS_OK, "Z16 C-1: destroy r16");

        /* C-2: Clearing a repeating nested sub-timeline with repeat_delay > 0 leaves parent duration == 0 (no phantom repeat_delay!) */
        gsap_host_tl_t rp16 = 0, rc16 = 0;
        CHECK(gsap_host_tl_create(zh, &ztd, &rp16) == GSAP_STATUS_OK, "Z16 C-2: create rp16");
        CHECK(gsap_host_tl_create(zh, &ztd, &rc16) == GSAP_STATUS_OK, "Z16 C-2: create rc16");
        CHECK(gsap_host_tl_set_repeat(zh, rc16, 2, 0u, 1500ULL * NS_PER_MS) == GSAP_STATUS_OK, "Z16 C-2: rc16 repeat=2 rdelay=1.5s");
        CHECK(gsap_host_tl_add(zh, rc16, zb2, &zad1, 0ULL, NULL) == GSAP_STATUS_OK, "Z16 C-2: add 100ms tween to rc16");
        CHECK(gsap_host_tl_add_tl(zh, rp16, rc16, 0ULL) == GSAP_STATUS_OK, "Z16 C-2: nest rc16 in rp16");
        CHECK(gsap_host_tl_clear(zh, rc16, 0u) == GSAP_STATUS_OK, "Z16 C-2: clear repeating rc16");
        CHECK(gsap_host_tl_get_state(zh, rp16, &zst) == GSAP_STATUS_OK && zst.duration_ns == 0u,
              "Z16 C-2: parent duration == 0 after clearing repeating nested child with repeat_delay");
        CHECK(gsap_host_next_wake(zh).kind == GSAP_WAKE_IDLE, "Z16 C-2: wake IDLE with zero phantom repeat_delay");
        CHECK(gsap_host_tl_destroy(zh, rp16) == GSAP_STATUS_OK, "Z16 C-2: destroy rp16");

        /* C-3: Nested shift_children checks ancestor timescale/repeat overflow AND cancels parent scrub */
        gsap_host_tl_t sp16 = 0, sc16 = 0;
        CHECK(gsap_host_tl_create(zh, &ztd, &sp16) == GSAP_STATUS_OK, "Z16 C-3: create sp16");
        CHECK(gsap_host_tl_create(zh, &ztd, &sc16) == GSAP_STATUS_OK, "Z16 C-3: create sc16");
        CHECK(gsap_host_tl_set_timescale(zh, sc16, 0.1) == GSAP_STATUS_OK, "Z16 C-3: sc16 timescale=0.1");
        CHECK(gsap_host_tl_add(zh, sc16, zb2, &zad3, 0ULL, NULL) == GSAP_STATUS_OK, "Z16 C-3: add 300ms tween to sc16");
        CHECK(gsap_host_tl_add_tl(zh, sp16, sc16, 0ULL) == GSAP_STATUS_OK, "Z16 C-3: nest sc16 in sp16");
        CHECK(gsap_host_tl_shift_children(zh, sc16, 5000000000000000000LL, 0u, 0ULL) == GSAP_STATUS_INVALID_ARG,
              "Z16 C-3: nested shift overflowing ancestor via timescale=0.1 rejected");
        CHECK(gsap_host_tl_tween_to(zh, sp16, 2000ULL * NS_PER_MS, &zsc) == GSAP_STATUS_OK, "Z16 C-3: scrub sp16");
        CHECK(gsap_host_tl_is_scrubbing(zh, sp16) == 1u, "Z16 C-3: sp16 scrubbing == 1");
        CHECK(gsap_host_tl_shift_children(zh, sc16, (int64_t)(50ULL * NS_PER_MS), 0u, 0ULL) == GSAP_STATUS_OK,
              "Z16 C-3: valid nested shift succeeds");
        CHECK(gsap_host_tl_is_scrubbing(zh, sp16) == 0u, "Z16 C-3: nested shift cancelled ancestor sp16 scrub");

        /* C-4: Paused nested child under scrubbing parent & zero-duration timeline NOT counted in binding state */
        CHECK(gsap_host_tl_pause(zh, sc16) == GSAP_STATUS_OK, "Z16 C-4: pause nested sc16");
        CHECK(gsap_host_tl_tween_to(zh, sp16, 2000ULL * NS_PER_MS, &zsc) == GSAP_STATUS_OK, "Z16 C-4: scrub sp16 over paused sc16");
        CHECK(gsap_host_get_binding_state(zh, zb2, &bs) == GSAP_STATUS_OK &&
              bs.active_anim_count == 0u && bs.is_animating == 0u,
              "Z16 C-4: paused nested child excluded even when parent is scrubbing");
        CHECK(gsap_host_tl_destroy(zh, sp16) == GSAP_STATUS_OK, "Z16 C-4: destroy sp16");

        gsap_host_tl_t z0tl = 0;
        CHECK(gsap_host_tl_create(zh, &ztd, &z0tl) == GSAP_STATUS_OK, "Z16 C-4: create zero-dur tl");
        gsap_anim_desc_t zad0 = zad; zad0.duration_ns = 0ULL;
        CHECK(gsap_host_tl_add(zh, z0tl, zb2, &zad0, 0ULL, NULL) == GSAP_STATUS_OK, "Z16 C-4: add 0-dur tween");
        CHECK(gsap_host_get_binding_state(zh, zb2, &bs) == GSAP_STATUS_OK &&
              bs.active_anim_count == 0u && bs.is_animating == 0u,
              "Z16 C-4: zero-duration timeline excluded from active_anim_count");
        CHECK(gsap_host_tl_destroy(zh, z0tl) == GSAP_STATUS_OK, "Z16 C-4: destroy z0tl");

        CHECK(trz.alloc_calls == allocs_z0, "Z: 0 steady-state heap allocations");
        gsap_host_destroy(zh);
    }

    /* Section AA: v3.12.0 Native Host gsap_host_set_binding_values & gsap_host_get_binding_states */
    {
        alloc_tracker_t traa = {0};
        gsap_host_config_t aacfg = gsap_host_default_config();
        aacfg.max_bindings = 16;
        aacfg.max_anims = 32;
        aacfg.alloc_fn = tracked_alloc; aacfg.free_fn = tracked_free; aacfg.alloc_ctx = &traa;
        gsap_host_t *aah = NULL;
        CHECK(gsap_host_create(&aacfg, &aah) == GSAP_STATUS_OK, "AA: create host");
        CHECK(gsap_host_advance(aah, 0ULL) == GSAP_STATUS_OK, "AA: init monotonic clock");
        uint64_t allocs_aa0 = traa.alloc_calls;

        gsap_binding_t b0 = 0, b1 = 0, b2 = 0;
        gsap_view_ref_t v0 = { .view_id = 701, .generation = 1, .flags = 0 };
        gsap_view_ref_t v1 = { .view_id = 702, .generation = 2, .flags = 0 };
        gsap_view_ref_t v2 = { .view_id = 703, .generation = 3, .flags = 0 };
        CHECK(gsap_host_bind(aah, v0, NULL, &b0) == GSAP_STATUS_OK, "AA: bind b0");
        CHECK(gsap_host_bind(aah, v1, NULL, &b1) == GSAP_STATUS_OK, "AA: bind b1");
        CHECK(gsap_host_bind(aah, v2, NULL, &b2) == GSAP_STATUS_OK, "AA: bind b2");

        /* Start 2-prop tween (X + Y) and spring (OPACITY) on b0 */
        gsap_anim_desc_t ad = {0};
        ad.struct_size = sizeof(ad);
        ad.prop_count = 2;
        ad.prop_ids[0] = GSAP_PROP_X; ad.to_vals[0] = 100.0;
        ad.prop_ids[1] = GSAP_PROP_Y; ad.to_vals[1] = 200.0;
        ad.duration_ns = 400ULL * NS_PER_MS;
        ad.ease_id = GSAP_EASE_NONE;
        gsap_anim_t a0 = 0;
        CHECK(gsap_host_animate(aah, b0, &ad, &a0) == GSAP_STATUS_OK, "AA: start X+Y tween on b0");

        gsap_spring_desc_t sp = {0};
        sp.struct_size = sizeof(sp);
        sp.prop_count = 1;
        sp.prop_ids[0] = GSAP_PROP_OPACITY; sp.to_vals[0] = 0.25;
        sp.stiffness = 200.0; sp.damping = 20.0; sp.mass = 1.0;
        CHECK(gsap_host_spring_to(aah, b0, &sp) == GSAP_STATUS_OK, "AA: start opacity spring on b0");

        /* Atomic validation errors leave running tween & spring untouched */
        uint32_t dup_ids[2] = { GSAP_PROP_X, GSAP_PROP_X };
        double dup_vals[2] = { 10.0, 20.0 };
        CHECK(gsap_host_set_binding_values(aah, b0, dup_ids, dup_vals, 2, GSAP_OVERWRITE_AUTO) == GSAP_STATUS_INVALID_ARG,
              "AA: set_binding_values rejects duplicate prop_ids");
        uint32_t bad_id[1] = { GSAP_PROP_X };
        double bad_nan[1] = { NAN };
        CHECK(gsap_host_set_binding_values(aah, b0, bad_id, bad_nan, 1, GSAP_OVERWRITE_AUTO) == GSAP_STATUS_INVALID_ARG,
              "AA: set_binding_values rejects NaN value");

        /* Partial-overlap OVERWRITE_AUTO on X only: sets X=77 immediately, emits dirty span, strips X while Y & OPACITY spring keep animating! */
        uint32_t set_x_id[1] = { GSAP_PROP_X };
        double set_x_val[1] = { 77.0 };
        CHECK(gsap_host_set_binding_values(aah, b0, set_x_id, set_x_val, 1, GSAP_OVERWRITE_AUTO) == GSAP_STATUS_OK,
              "AA: set_binding_values(X=77, OVERWRITE_AUTO) ok");
        gsap_change_span_t span = {0};
        CHECK(gsap_host_read_changes(aah, &span) == GSAP_STATUS_OK && span.count == 1u &&
              span.items[0].view_id == 701u && fabs(span.items[0].values[GSAP_PROP_X] - 77.0) < 1e-6 &&
              span.items[0].damage_flags == GSAP_DAMAGE_COMPOSITE,
              "AA: set_binding_values immediately emits dirty span with X=77 & COMPOSITE damage");
        CHECK(gsap_host_acknowledge(aah, span.change_gen) == GSAP_STATUS_OK, "AA: ack span");

        CHECK(gsap_host_advance(aah, 100ULL * NS_PER_MS) == GSAP_STATUS_OK &&
              gsap_host_advance(aah, 200ULL * NS_PER_MS) == GSAP_STATUS_OK, "AA: advance 200ms (2x100ms)");
        double vals0[GSAP_PROP_COUNT] = {0};
        CHECK(gsap_host_sample_binding(aah, b0, vals0) == GSAP_STATUS_OK, "AA: sample b0");
        CHECK(fabs(vals0[GSAP_PROP_X] - 77.0) < 1e-6, "AA: stripped X stayed at 77.0");
        CHECK(fabs(vals0[GSAP_PROP_Y] - 100.0) < 1.0, "AA: surviving Y channel animated to ~100.0");

        /* Batch gsap_host_get_binding_states across live + stale bindings */
        CHECK(gsap_host_unbind(aah, b1) == GSAP_STATUS_OK, "AA: unbind b1 (stale)");
        uint32_t set_b2_ids[2] = { GSAP_PROP_X, GSAP_PROP_WIDTH };
        double set_b2_vals[2] = { 12.0, 320.0 };
        CHECK(gsap_host_set_binding_values(aah, b2, set_b2_ids, set_b2_vals, 2, GSAP_OVERWRITE_NONE) == GSAP_STATUS_OK,
              "AA: set b2 X+WIDTH");
        gsap_binding_t blist[3] = { b0, b1, b2 };
        gsap_host_binding_state_t states[3];
        memset(states, 0, sizeof(states));
        states[2].struct_size = 5u;
        uint32_t valid_n = 99u;
        CHECK(gsap_host_get_binding_states(aah, blist, 3, states, &valid_n) == GSAP_STATUS_ABI_MISMATCH && valid_n == 0u,
              "AA: get_binding_states atomically rejects bad struct_size");
        states[2].struct_size = 0u;
        CHECK(gsap_host_get_binding_states(aah, blist, 3, states, &valid_n) == GSAP_STATUS_OK && valid_n == 2u,
              "AA: get_binding_states returns valid_count == 2 (b0, b2 live; b1 stale)");
        CHECK(states[0].struct_size == sizeof(gsap_host_binding_state_t) && states[0].view_id == 701u && states[0].is_animating == 1u,
              "AA: states[0] valid & animating");
        CHECK(states[1].struct_size == 0u && states[1].view_id == 0u, "AA: stale states[1] cleanly zeroed");
        CHECK(states[2].struct_size == sizeof(gsap_host_binding_state_t) && states[2].view_id == 703u &&
              fabs(states[2].values[GSAP_PROP_WIDTH] - 320.0) < 1e-6 &&
              (states[2].damage_flags & GSAP_DAMAGE_LAYOUT) != 0u,
              "AA: states[2] reports WIDTH=320 & LAYOUT damage");

        /* OVERWRITE_ALL clears remaining Y tween + OPACITY spring and wakes IDLE */
        CHECK(gsap_host_set_binding_values(aah, b0, set_x_id, set_x_val, 1, GSAP_OVERWRITE_ALL) == GSAP_STATUS_OK,
              "AA: set_binding_values(OVERWRITE_ALL) cancels all anims & springs");
        CHECK(gsap_host_next_wake(aah).kind == GSAP_WAKE_IDLE, "AA: wake IDLE after OVERWRITE_ALL");
        CHECK(gsap_host_set_binding_values(aah, b1, set_x_id, set_x_val, 1, GSAP_OVERWRITE_NONE) == GSAP_STATUS_STALE_HANDLE,
              "AA: stale binding rejected");

        /* Audit #17 C-2: exhaustive invalid-arg validation on set_binding_values */
        double inf_v[1] = { INFINITY };
        double ninf_v[1] = { -INFINITY };
        uint32_t oob_id[1] = { GSAP_PROP_COUNT };
        CHECK(gsap_host_set_binding_values(NULL, b0, set_x_id, set_x_val, 1, GSAP_OVERWRITE_AUTO) == GSAP_STATUS_INVALID_ARG &&
              gsap_host_set_binding_values(aah, b0, NULL, set_x_val, 1, GSAP_OVERWRITE_AUTO) == GSAP_STATUS_INVALID_ARG &&
              gsap_host_set_binding_values(aah, b0, set_x_id, NULL, 1, GSAP_OVERWRITE_AUTO) == GSAP_STATUS_INVALID_ARG &&
              gsap_host_set_binding_values(aah, b0, set_x_id, set_x_val, 0, GSAP_OVERWRITE_AUTO) == GSAP_STATUS_INVALID_ARG &&
              gsap_host_set_binding_values(aah, b0, set_x_id, set_x_val, GSAP_PROP_COUNT + 1u, GSAP_OVERWRITE_AUTO) == GSAP_STATUS_INVALID_ARG &&
              gsap_host_set_binding_values(aah, b0, oob_id, set_x_val, 1, GSAP_OVERWRITE_AUTO) == GSAP_STATUS_INVALID_ARG &&
              gsap_host_set_binding_values(aah, b0, set_x_id, inf_v, 1, GSAP_OVERWRITE_AUTO) == GSAP_STATUS_INVALID_ARG &&
              gsap_host_set_binding_values(aah, b0, set_x_id, ninf_v, 1, GSAP_OVERWRITE_AUTO) == GSAP_STATUS_INVALID_ARG &&
              gsap_host_set_binding_values(aah, b0, set_x_id, set_x_val, 1, 99u) == GSAP_STATUS_INVALID_ARG,
              "AA: set_binding_values rejects NULL/count=0/overflow/oob/+-Inf/bad-overwrite");

        /* Audit #17 C-1/C-2: Two springs on b0 (X overlapping, SCALE_X non-overlapping), plus paused
         * standalone tween & paused timeline child — OVERWRITE_AUTO strips X spring, preserves SCALE_X
         * spring AND preserves paused standalone tween & paused timeline child! */
        gsap_spring_desc_t sp_x = {0};
        sp_x.struct_size = sizeof(sp_x); sp_x.prop_count = 1u; sp_x.prop_ids[0] = GSAP_PROP_X;
        sp_x.to_vals[0] = 250.0; sp_x.stiffness = 180.0; sp_x.damping = 14.0; sp_x.mass = 1.0;
        gsap_spring_desc_t sp_sx = sp_x;
        sp_sx.prop_ids[0] = GSAP_PROP_SCALE_X; sp_sx.to_vals[0] = 2.0;
        CHECK(gsap_host_spring_to(aah, b0, &sp_x) == GSAP_STATUS_OK &&
              gsap_host_spring_to(aah, b0, &sp_sx) == GSAP_STATUS_OK, "AA: start X & SCALE_X springs");

        gsap_anim_desc_t ptw_d = {0};
        ptw_d.struct_size = sizeof(ptw_d);
        ptw_d.prop_ids[0] = GSAP_PROP_X; ptw_d.to_vals[0] = 500.0;
        ptw_d.prop_count = 1u;
        ptw_d.duration_ns = 500ULL * NS_PER_MS;
        ptw_d.ease_id = GSAP_EASE_NONE;
        ptw_d.overwrite = GSAP_OVERWRITE_NONE;
        gsap_anim_t ptw_h = 0u;
        CHECK(gsap_host_animate(aah, b0, &ptw_d, &ptw_h) == GSAP_STATUS_OK &&
              gsap_host_pause_anim(aah, ptw_h) == GSAP_STATUS_OK, "AA: create & pause standalone tween");

        gsap_host_tl_desc_t ptl_d = gsap_host_tl_default_desc();
        ptl_d.paused = 1u;
        gsap_host_tl_t ptl_h = 0u;
        CHECK(gsap_host_tl_create(aah, &ptl_d, &ptl_h) == GSAP_STATUS_OK, "AA: create paused timeline");
        gsap_anim_desc_t ptl_c = ptw_d;
        ptl_c.prop_ids[0] = GSAP_PROP_X; ptl_c.to_vals[0] = 600.0;
        CHECK(gsap_host_tl_add(aah, ptl_h, b0, &ptl_c, 0ULL, NULL) == GSAP_STATUS_OK, "AA: add X child to paused tl");

        double set_x_zero[1] = { 15.0 };
        CHECK(gsap_host_set_binding_values(aah, b0, set_x_id, set_x_zero, 1, GSAP_OVERWRITE_AUTO) == GSAP_STATUS_OK,
              "AA: OVERWRITE_AUTO on X");
        /* Paused standalone tween & paused timeline child MUST survive! */
        CHECK(gsap_host_resume_anim(aah, ptw_h) == GSAP_STATUS_OK, "AA: C-1 paused standalone tween survived OVERWRITE_AUTO");
        gsap_host_tl_state_t ptl_st = {0};
        CHECK(gsap_host_tl_get_state(aah, ptl_h, &ptl_st) == GSAP_STATUS_OK && ptl_st.duration_ns > 400ULL * NS_PER_MS,
              "AA: C-1 paused timeline child survived OVERWRITE_AUTO");
        gsap_host_binding_state_t b0_st = {0};
        CHECK(gsap_host_get_binding_state(aah, b0, &b0_st) == GSAP_STATUS_OK &&
              b0_st.active_spring_count == 1u &&
              (b0_st.active_spring_mask & (1u << GSAP_PROP_SCALE_X)) != 0u &&
              (b0_st.active_spring_mask & (1u << GSAP_PROP_X)) == 0u,
              "AA: C-2 OVERWRITE_AUTO cancelled X spring but preserved SCALE_X spring");

        /* Clean up ptw_h, ptl_h, springs; test fire-and-forget auto_destroy keyframe timeline reclaimed by OVERWRITE_AUTO */
        CHECK(gsap_host_cancel(aah, ptw_h) == GSAP_STATUS_OK &&
              gsap_host_tl_destroy(aah, ptl_h) == GSAP_STATUS_OK &&
              gsap_host_set_binding_values(aah, b0, set_x_id, set_x_zero, 1, GSAP_OVERWRITE_ALL) == GSAP_STATUS_OK,
              "AA: clear paused fixtures");
        gsap_keyframe_step_t kf_steps[2] = {0};
        kf_steps[0].prop_count = 1u; kf_steps[0].prop_ids[0] = GSAP_PROP_X; kf_steps[0].vals[0] = 50.0;
        kf_steps[0].duration_ns = 150ULL * NS_PER_MS; kf_steps[0].ease_id = GSAP_EASE_NONE;
        kf_steps[1].prop_count = 1u; kf_steps[1].prop_ids[0] = GSAP_PROP_X; kf_steps[1].vals[0] = 100.0;
        kf_steps[1].duration_ns = 150ULL * NS_PER_MS; kf_steps[1].ease_id = GSAP_EASE_NONE;
        gsap_keyframe_seq_desc_t kf_d = {0};
        kf_d.struct_size = sizeof(kf_d); kf_d.steps = kf_steps; kf_d.step_count = 2u;
        CHECK(gsap_host_animate_keyframes(aah, b0, &kf_d, NULL) == GSAP_STATUS_OK &&
              gsap_host_next_wake(aah).kind != GSAP_WAKE_IDLE,
              "AA: create fire-and-forget auto_destroy keyframe tl on X");
        CHECK(gsap_host_set_binding_values(aah, b0, set_x_id, set_x_zero, 1, GSAP_OVERWRITE_AUTO) == GSAP_STATUS_OK,
              "AA: OVERWRITE_AUTO strips active driven keyframe timeline children");
        CHECK(gsap_host_next_wake(aah).kind == GSAP_WAKE_IDLE &&
              gsap_host_get_binding_state(aah, b0, &b0_st) == GSAP_STATUS_OK && b0_st.is_animating == 0u,
              "AA: C-2 emptied auto_destroy keyframe timeline reclaimed after OVERWRITE_AUTO");

        /* Audit #17 C-2: get_binding_states edge cases (count==0, NULL out_valid_count, atomic ABI_MISMATCH, garbage stale zeroing, reuse) */
        CHECK(gsap_host_get_binding_states(aah, NULL, 0, NULL, NULL) == GSAP_STATUS_OK,
              "AA: get_binding_states(count=0, NULL, NULL) ok");
        uint32_t zero_vc = 77u;
        CHECK(gsap_host_get_binding_states(aah, NULL, 0, NULL, &zero_vc) == GSAP_STATUS_OK && zero_vc == 0u,
              "AA: get_binding_states(count=0) zeroes out_valid_count");
        /* Reuse already-populated states[] where struct_size == sizeof(...) + garbage on stale slot 1 */
        states[0].view_id = 12345u;
        states[1].view_id = 99999u;
        states[1].values[GSAP_PROP_X] = 777.0;
        states[2].struct_size = 7u; /* invalid */
        CHECK(gsap_host_get_binding_states(aah, blist, 3, states, NULL) == GSAP_STATUS_ABI_MISMATCH &&
              states[0].view_id == 12345u,
              "AA: C-2 ABI_MISMATCH leaves states[0] untouched");
        states[2].struct_size = sizeof(gsap_host_binding_state_t);
        CHECK(gsap_host_get_binding_states(aah, blist, 3, states, NULL) == GSAP_STATUS_OK &&
              states[0].view_id == 701u &&
              states[1].struct_size == 0u && states[1].view_id == 0u && states[1].values[GSAP_PROP_X] == 0.0 &&
              states[2].view_id == 703u,
              "AA: C-2 get_binding_states reuse + stale garbage zeroed + NULL out_valid_count");

        CHECK(traa.alloc_calls == allocs_aa0, "AA: 0 steady-state heap allocations");
        gsap_host_destroy(aah);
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
