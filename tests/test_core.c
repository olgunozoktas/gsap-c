#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <assert.h>
#include "gsap.h"
#include "gsap_verified.h"

static int g_pass = 0;

#define CHECK(cond, msg) do { \
    if (!(cond)) { \
        fprintf(stderr, "FAIL [%s:%d]: %s\n", __FILE__, __LINE__, msg); \
        exit(1); \
    } \
    g_pass++; \
} while (0)

#define CHECK_NEAR(a, b, eps, msg) do { \
    double _a = (a), _b = (b); \
    if (fabs(_a - _b) > (eps)) { \
        fprintf(stderr, "FAIL [%s:%d]: %s (got %.9f, expected %.9f)\n", __FILE__, __LINE__, msg, _a, _b); \
        exit(1); \
    } \
    g_pass++; \
} while (0)

static void test_verified_helpers(void) {
    gsap_handle_t h = gsap_v_pack_handle(42u, 7u);
    CHECK(gsap_v_handle_slot(h) == 42u, "handle slot decode");
    CHECK(gsap_v_handle_gen(h) == 7u, "handle gen decode");
    CHECK(gsap_v_next_gen(1u) == 2u, "next gen increment");
    CHECK(gsap_v_next_gen(4095u) == 1u, "next gen wrap");
    CHECK(gsap_v_bitset_word(65u) == 2u, "bitset word");
    CHECK(gsap_v_bitset_bit(65u) == 1u, "bitset bit");
    CHECK(gsap_v_yoyo_is_odd(0u) == 0u, "yoyo even");
    CHECK(gsap_v_yoyo_is_odd(1u) == 1u, "yoyo odd");
    CHECK(gsap_v_align16(17u) == 32u, "align16");
    CHECK(gsap_v_align16(32u) == 32u, "align16 exact");
}

static void test_eases(gsap_engine_t *e) {
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_NONE, 0.5, 0, 0), 0.5, 1e-9, "linear 0.5");
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_POWER1_IN, 0.5, 0, 0), 0.25, 1e-9, "power1.in 0.5");
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_POWER1_OUT, 0.5, 0, 0), 0.75, 1e-9, "power1.out 0.5");
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_POWER2_IN, 0.5, 0, 0), 0.125, 1e-9, "power2.in 0.5");
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_POWER2_OUT, 0.5, 0, 0), 0.875, 1e-9, "power2.out 0.5");
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_POWER3_IN, 0.5, 0, 0), 0.0625, 1e-9, "power3.in 0.5");
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_POWER4_IN, 0.5, 0, 0), 0.03125, 1e-9, "power4.in 0.5");
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_SINE_INOUT, 0.5, 0, 0), 0.5, 1e-6, "sine.inOut 0.5");
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_CIRC_IN, 0.0, 0, 0), 0.0, 1e-9, "circ.in 0");
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_CIRC_OUT, 1.0, 0, 0), 1.0, 1e-9, "circ.out 1");
    CHECK(gsap_ease_eval(&e->eases, GSAP_EASE_BACK_OUT, 0.5, 1.70158, 0) > 0.9, "back.out overshoots");
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_BOUNCE_OUT, 1.0, 0, 0), 1.0, 1e-9, "bounce.out 1");
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_STEPS, 0.5, 4.0, 0.0), 0.5, 1e-9, "steps(4)");

    /* CustomEase SVG parsing */
    uint32_t cid = gsap_ease_register_svg(&e->eases, "M0,0 C0.25,0.1 0.25,1 1,1");
    CHECK(cid >= GSAP_EASE_CUSTOM_BASE, "CustomEase SVG registered");
    double cy = gsap_ease_eval(&e->eases, cid, 0.5, 0, 0);
    CHECK(cy > 0.7 && cy < 0.9, "CustomEase CSS ease curve at 0.5");
}

static void test_tween_lifecycle_and_overwrite(gsap_engine_t *e) {
    gsap_engine_reset(e);
    uint32_t t0 = gsap_target_create(e);
    gsap_target_set(e, t0, GSAP_PROP_X, 10.0);
    gsap_target_set(e, t0, GSAP_PROP_Y, 20.0);

    /* Tween 1: animates X -> 110 and Y -> 220 over 1s linear */
    gsap_handle_t h1 = gsap_tween_begin(
        e, t0, GSAP_INVALID_HANDLE, 1.0, 0.0, GSAP_EASE_NONE, 0, 0,
        0, 0.0, 0, GSAP_OVERWRITE_AUTO, GSAP_CB_START | GSAP_CB_COMPLETE, 0
    );
    gsap_tween_add_prop(e, h1, GSAP_PROP_X, 0.0, 110.0);
    gsap_tween_add_prop(e, h1, GSAP_PROP_Y, 0.0, 220.0);
    gsap_tween_commit(e, h1, 0.0, 0);

    gsap_tick(e, 0.5);
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_X), 60.0, 1e-6, "t=0.5 X=60");
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_Y), 120.0, 1e-6, "t=0.5 Y=120");
    CHECK(gsap_dirty_count(e) == 1u, "dirty list unique count == 1");
    CHECK(gsap_event_count(e) == 1u && gsap_events_ptr(e)[0].type == GSAP_EV_START, "onStart emitted");

    /* Tween 2 with OVERWRITE_AUTO on X ONLY: strips X from h1, keeps Y on h1! */
    gsap_handle_t h2 = gsap_tween_begin(
        e, t0, GSAP_INVALID_HANDLE, 1.0, 0.0, GSAP_EASE_NONE, 0, 0,
        0, 0.0, 0, GSAP_OVERWRITE_AUTO, 0, 0
    );
    gsap_tween_add_prop(e, h2, GSAP_PROP_X, 0.0, 260.0);
    gsap_tween_commit(e, h2, 0.0, 0);

    gsap_tick(e, 0.5);
    /* h1 finishes Y at 220; h2 moves X halfway from 60 -> 260 = 160 */
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_X), 160.0, 1e-6, "overwrite-auto X owned by h2");
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_Y), 220.0, 1e-6, "overwrite-auto Y still completed by h1");

    /* Kill h2 and verify generational handle invalidation */
    gsap_tween_kill(e, h2);
    CHECK(!gsap_tween_is_valid(e, h2), "killed handle invalidated");
}

static void test_repeat_yoyo_and_timeline(gsap_engine_t *e) {
    gsap_engine_reset(e);
    uint32_t t0 = gsap_target_create(e);

    /* Repeat = 1, yoyo = 1: 0->100 in 1s, then 100->0 in 1s */
    gsap_handle_t h = gsap_tween_begin(
        e, t0, GSAP_INVALID_HANDLE, 1.0, 0.0, GSAP_EASE_NONE, 0, 0,
        1, 0.0, 1, GSAP_OVERWRITE_NONE, GSAP_CB_REPEAT | GSAP_CB_COMPLETE, 0
    );
    gsap_tween_add_prop(e, h, GSAP_PROP_X, 0.0, 100.0);
    gsap_tween_commit(e, h, 0.0, 0);

    gsap_tick(e, 0.5);
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_X), 50.0, 1e-6, "yoyo iter0 mid");
    gsap_tick(e, 1.0); /* t = 1.5 -> iter1 (odd, reversed!) at 0.5 -> X = 50 */
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_X), 50.0, 1e-6, "yoyo iter1 mid");
    gsap_tick(e, 0.5); /* t = 2.0 -> complete at X = 0 */
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_X), 0.0, 1e-6, "yoyo iter1 end == 0");

    /* Timeline with labels & sequential tweens */
    gsap_handle_t tl = gsap_timeline_create(e, GSAP_INVALID_HANDLE, 0.0, 0, 0.0, 0, 0, GSAP_CB_COMPLETE);
    gsap_timeline_add_label(e, tl, "intro", 0.0);

    gsap_handle_t a = gsap_tween_begin(e, t0, tl, 1.0, 0.0, GSAP_EASE_NONE, 0, 0, 0, 0, 0, 0, 0, 0);
    gsap_tween_add_prop(e, a, GSAP_PROP_Y, 0.0, 100.0);
    gsap_tween_commit(e, a, 0.0, 1);

    gsap_timeline_add_label(e, tl, "part2", 1.0);
    CHECK_NEAR(gsap_timeline_get_label(e, tl, "part2"), 1.0, 1e-9, "timeline label lookup");

    gsap_handle_t b = gsap_tween_begin(e, t0, tl, 1.0, 0.0, GSAP_EASE_NONE, 0, 0, 0, 0, 0, 0, 0, 0);
    gsap_tween_add_prop(e, b, GSAP_PROP_ROTATION, 0.0, 90.0);
    gsap_tween_commit(e, b, 1.0, 1);

    CHECK_NEAR(gsap_timeline_duration(e, tl), 2.0, 1e-9, "timeline auto duration == 2.0");

    gsap_tick(e, 1.5);
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_Y), 100.0, 1e-6, "tl tween1 finished");
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_ROTATION), 45.0, 1e-6, "tl tween2 halfway");
}

static void test_plugins_and_bulk_stagger(gsap_engine_t *e) {
    gsap_engine_reset(e);
    uint32_t t0 = gsap_target_create(e);

    /* Physics2D: velocity=100 at 0 deg, gravity=200 => at t=1: x=100, y=100 */
    gsap_handle_t hp = gsap_tween_begin(e, t0, GSAP_INVALID_HANDLE, 2.0, 0.0, GSAP_EASE_NONE, 0, 0, 0, 0, 0, 0, 0, 0);
    gsap_tween_attach_physics2d(e, hp, 100.0, 0.0, 0.0, 0.0, 200.0, 0.0);
    gsap_tween_commit(e, hp, 0.0, 0);
    gsap_tick(e, 1.0);
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_X), 100.0, 1e-5, "physics2d x");
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_Y), 100.0, 1e-5, "physics2d y with gravity");

    /* MotionPath straight diagonal (0,0) -> (100,100), autoRotate => 45 deg */
    uint32_t t1 = gsap_target_create(e);
    double seg[8] = { 0, 0, 33.3333, 33.3333, 66.6667, 66.6667, 100, 100 };
    uint32_t pid = gsap_motionpath_register(&e->paths, seg, 1);
    CHECK(pid > 0, "motionpath registered");
    gsap_handle_t hm = gsap_tween_begin(e, t1, GSAP_INVALID_HANDLE, 1.0, 0.0, GSAP_EASE_NONE, 0, 0, 0, 0, 0, 0, 0, 0);
    gsap_tween_attach_motionpath(e, hm, pid, 1);
    gsap_tween_commit(e, hm, 0.0, 0);
    gsap_tick(e, 0.5);
    CHECK_NEAR(gsap_target_get(e, t1, GSAP_PROP_X), 50.0, 0.5, "motionpath x mid");
    CHECK_NEAR(gsap_target_get(e, t1, GSAP_PROP_Y), 50.0, 0.5, "motionpath y mid");
    CHECK_NEAR(gsap_target_get(e, t1, GSAP_PROP_ROTATION), 45.0, 0.5, "motionpath autoRotate 45deg");

    /* Bulk 1000 targets with stagger */
    gsap_engine_reset(e);
    uint32_t first = gsap_targets_create_bulk(e, 1000u);
    CHECK(first == 0u, "bulk targets created");
    uint32_t prop_ids[2] = { GSAP_PROP_X, GSAP_PROP_OPACITY };
    double to_vals[2] = { 500.0, 0.0 };
    gsap_stagger_t st = { .each = 0.001, .amount = 0.0, .from_mode = GSAP_STAGGER_START, .ease_id = GSAP_EASE_NONE };
    uint32_t created = gsap_to_bulk(
        e, first, 1000u, prop_ids, to_vals, 2u, 1.0, 0.0,
        GSAP_EASE_POWER2_OUT, 0.0, 0.0, 0, 0, GSAP_OVERWRITE_NONE, &st
    );
    CHECK(created == 1000u, "bulk 1000 tweens created");
    gsap_tick(e, 0.5);
    CHECK(gsap_target_get(e, 0, GSAP_PROP_X) > gsap_target_get(e, 400, GSAP_PROP_X), "stagger ordering preserved");
    CHECK_NEAR(gsap_target_get(e, 999, GSAP_PROP_X), 0.0, 1e-9, "delayed last target not started yet at t=0.5");
}

static void test_bulk_cycle_progress(gsap_engine_t *e) {
    uint32_t prop = GSAP_PROP_X;
    double end = 100.0;
    gsap_stagger_t st = { .each = 0.5, .from_mode = GSAP_STAGGER_START, .ease_id = GSAP_EASE_NONE };
    for (uint32_t yoyo = 0; yoyo <= 1; yoyo++) {
        gsap_engine_reset(e);
        uint32_t first = gsap_targets_create_bulk(e, 2u);
        CHECK(gsap_to_bulk(e, first, 2, &prop, &end, 1, 1.0, 0.0, GSAP_EASE_NONE,
                           0.0, 0.0, 1, yoyo, GSAP_OVERWRITE_NONE, &st) == 2u, "bulk repeat created");
        uint32_t handle = gsap_last_bulk_handle(e);
        CHECK(handle != 0, "repeat uses bulk path");
        gsap_bulk_seek(e, handle, 1.0);
        CHECK(gsap_target_get(e, first, prop) == (yoyo ? 100.0 : 0.0), "exact repeat boundary");
        CHECK(gsap_target_get(e, first + 1, prop) == 50.0, "stagger still in first cycle");
        gsap_bulk_seek(e, handle, 1.25);
        CHECK(gsap_target_get(e, first, prop) == (yoyo ? 75.0 : 25.0), "second cycle direction");
        CHECK(gsap_target_get(e, first + 1, prop) == 75.0, "stagger first cycle direction");
        gsap_bulk_seek(e, handle, 2.5);
        CHECK(gsap_target_get(e, first + 1, prop) == (yoyo ? 0.0 : 100.0), "repeat endpoint");
    }
}

static void test_controls_and_matrices(gsap_engine_t *e) {
    gsap_engine_reset(e);
    uint32_t t0 = gsap_target_create(e);
    gsap_target_set(e, t0, GSAP_PROP_X, 50.0);

    /* fromTo + snap(10) */
    gsap_handle_t h = gsap_tween_begin(
        e, t0, GSAP_INVALID_HANDLE, 1.0, 0.0, GSAP_EASE_NONE, 0, 0,
        0, 0.0, 0, GSAP_OVERWRITE_NONE, 0, GSAP_TW_FLAG_FROM_TO
    );
    gsap_tween_add_prop(e, h, GSAP_PROP_X, 0.0, 100.0);
    gsap_tween_set_snap(e, h, 10.0);
    gsap_tween_commit(e, h, 0.0, 0);

    gsap_tick(e, 0.34); /* 34 -> snapped to 30 */
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_X), 30.0, 1e-6, "fromTo + snap(10) at 0.34 -> 30");

    /* pause / resume / seek / killTweensOf */
    gsap_tween_pause(e, h);
    gsap_tick(e, 0.5);
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_X), 30.0, 1e-6, "paused tween frozen");
    gsap_tween_seek(e, h, 0.76); /* 76 -> snapped to 80 */
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_X), 80.0, 1e-6, "seek updates target immediately");
    gsap_kill_tweens_of(e, t0, 0xFFFFu);
    CHECK(!gsap_tween_is_valid(e, h), "killTweensOf invalidates handle");

    /* delayedCall */
    gsap_handle_t dc = gsap_delayed_call(e, 0.5);
    gsap_tick(e, 0.25);
    CHECK(gsap_event_count(e) == 0u, "delayedCall not fired early");
    gsap_tick(e, 0.3);
    CHECK(gsap_event_count(e) == 1u && gsap_events_ptr(e)[0].type == GSAP_EV_CALL, "delayedCall fired on time");
    (void)dc;

    /* 2D & 3D Transform Matrices */
    gsap_target_set(e, t0, GSAP_PROP_X, 10.0);
    gsap_target_set(e, t0, GSAP_PROP_Y, 20.0);
    gsap_target_set(e, t0, GSAP_PROP_SCALE_X, 2.0);
    gsap_target_set(e, t0, GSAP_PROP_SCALE_Y, 3.0);
    gsap_target_set(e, t0, GSAP_PROP_ROTATION, 90.0);
    double m2[6], m3[16];
    gsap_target_matrix2d(e, t0, m2);
    CHECK_NEAR(m2[0], 0.0, 1e-6, "m2d cos(90)*2 == 0");
    CHECK_NEAR(m2[1], 2.0, 1e-6, "m2d sin(90)*2 == 2");
    CHECK_NEAR(m2[2], -3.0, 1e-6, "m2d -sin(90)*3 == -3");
    CHECK_NEAR(m2[4], 10.0, 1e-6, "m2d tx == 10");
    CHECK_NEAR(m2[5], 20.0, 1e-6, "m2d ty == 20");
    gsap_target_matrix3d(e, t0, m3);
    CHECK_NEAR(m3[12], 10.0, 1e-6, "m3d tx == 10");
    CHECK_NEAR(m3[13], 20.0, 1e-6, "m3d ty == 20");
    CHECK_NEAR(m3[15], 1.0, 1e-6, "m3d w == 1");
}

#include "gsap_extended.h"

static void test_morph_scroll_extended_and_security(gsap_engine_t *e) {
    gsap_engine_reset(e);

    /* 1. MorphSVG: triangle (3 segs) -> square (4 segs) subdivision + alignment + eval */
    const char *tri = "M0,0 L100,0 L50,100 Z";
    const char *sq  = "M0,0 L100,0 L100,100 L0,100 Z";
    uint32_t mid = gsap_morph_create(&e->morphs, tri, sq, 1);
    CHECK(mid > 0u, "MorphSVG pair created");
    CHECK(gsap_morph_seg_count(&e->morphs, mid) == 4u, "MorphSVG equalized 3 vs 4 -> 4 segs");
    CHECK(gsap_morph_is_closed(&e->morphs, mid) == 1u, "MorphSVG closed flag preserved");
    gsap_morph_eval(&e->morphs, mid, 0.5);
    const double *coords = gsap_morph_out_ptr(&e->morphs, mid);
    CHECK(coords != NULL, "MorphSVG out ptr valid");

    /* 2. ScrollTrigger: BEFORE -> ACTIVE -> AFTER -> ACTIVE -> BEFORE + pin_active + scrub */
    uint32_t t0 = gsap_target_create(e);
    gsap_handle_t tw = gsap_tween_begin(e, t0, GSAP_INVALID_HANDLE, 1.0, 0.0, GSAP_EASE_NONE, 0, 0, 0, 0, 0, 0, 0, 0);
    gsap_tween_add_prop(e, tw, GSAP_PROP_X, 0.0, 200.0);
    gsap_tween_commit(e, tw, 0.0, 0);
    gsap_tween_pause(e, tw);

    uint32_t st_id = gsap_scrolltrigger_create(&e->scrolls, tw, 0, 100.0, 300.0, 0.0, 0.0, 1u, NULL);
    CHECK(st_id > 0u, "ScrollTrigger created");
    gsap_scroll_update_all(e, &e->scrolls, 50.0, 1.0 / 60.0);
    const gsap_scrolltrigger_t *st = gsap_scrolltrigger_resolve(&e->scrolls, st_id);
    CHECK(st != NULL, "ScrollTrigger resolved");
    CHECK(st->zone == GSAP_SCROLL_BEFORE, "ST zone BEFORE");
    CHECK(st->pin_active == 0u, "ST not pinned before");

    gsap_scroll_update_all(e, &e->scrolls, 200.0, 1.0 / 60.0);
    CHECK(st->zone == GSAP_SCROLL_ACTIVE, "ST zone ACTIVE");
    CHECK(st->pin_active == 1u, "ST pinned when ACTIVE");
    CHECK(st->last_event == GSAP_SCROLL_EV_ENTER, "ST onEnter fired");
    CHECK_NEAR(gsap_target_get(e, t0, GSAP_PROP_X), 100.0, 1e-5, "ST scrub drove target X to 50% (100)");

    gsap_scroll_update_all(e, &e->scrolls, 400.0, 1.0 / 60.0);
    CHECK(st->zone == GSAP_SCROLL_AFTER, "ST zone AFTER");
    CHECK(st->pin_active == 0u, "ST unpinned after");
    CHECK(st->last_event == GSAP_SCROLL_EV_LEAVE, "ST onLeave fired");

    gsap_scroll_update_all(e, &e->scrolls, 200.0, 1.0 / 60.0);
    CHECK(st->last_event == GSAP_SCROLL_EV_ENTER_BACK, "ST onEnterBack fired");
    CHECK(st->direction == -1, "ST direction -1 going up");

    /* 3. DrawSVG */
    double dl = 0, gl = 0, dof = 0;
    gsap_drawsvg_compute(200.0, 0.2, 0.8, &dl, &gl, &dof);
    CHECK_NEAR(dl, 120.0, 1e-6, "DrawSVG dash len 60% of 200");
    CHECK_NEAR(dof, -40.0, 1e-6, "DrawSVG dash offset -20% of 200");

    /* 4. PhysicsProps + Inertia + VelocityTracker */
    CHECK_NEAR(gsap_physics_prop_eval(10.0, 50.0, 20.0, 0.0, 2.0), 150.0, 1e-6, "PhysicsProps 1D");
    gsap_vel_tracker_t vt;
    gsap_vel_init(&vt);
    gsap_vel_push(&vt, 0.0, 0.0);
    gsap_vel_push(&vt, 0.1, 50.0);
    CHECK_NEAR(gsap_vel_get(&vt), 500.0, 1e-3, "VelocityTracker 500 px/s");

    gsap_inertia_plan_t plan;
    gsap_inertia_plan(0.0, 1000.0, 1000.0, 0.0, 400.0, 1, 0.2, 2.0, 50.0, &plan);
    CHECK(plan.end_val <= 400.0 && plan.end_val >= 0.0, "Inertia respects bounds");
    CHECK_NEAR(gsap_inertia_eval(&plan, 0.0), 0.0, 1e-6, "Inertia start == 0");
    CHECK_NEAR(gsap_inertia_eval(&plan, plan.duration), plan.end_val, 1e-6, "Inertia end exact");

    /* 5. Extended eases & Utils */
    CHECK_NEAR(gsap_ease_expo_scale(1.0, 4.0, 0.5), 1.0 / 3.0, 1e-5, "ExpoScaleEase(1->4, 0.5) == (2-1)/3");
    CHECK(gsap_ease_custom_bounce(0.7, 0.5) > 0.0, "CustomBounce eval > 0");
    CHECK(fabs(gsap_ease_custom_wiggle(8.0, 0u, 0.1)) <= 1.0, "CustomWiggle bounded");
    CHECK_NEAR(gsap_util_map_range(0, 10, 100, 200, 5), 150.0, 1e-9, "mapRange");
    CHECK_NEAR(gsap_util_wrap(0, 10, 13), 3.0, 1e-9, "wrap");
    CHECK_NEAR(gsap_util_wrap_yoyo(0, 10, 13), 7.0, 1e-9, "wrapYoyo");

    /* 6. Security: NaN / Inf / negative dt rejection */
    double before_t = e->timelines[0].local_time;
    CHECK(gsap_tick(e, -5.0) == 0u, "Negative dt rejected");
    CHECK(gsap_tick(e, NAN) == 0u, "NaN dt rejected");
    CHECK(gsap_tick(e, INFINITY) == 0u, "Infinity dt rejected");
    CHECK_NEAR(e->timelines[0].local_time, before_t, 1e-12, "Clock untouched after malicious dt");
}

static void test_audit_regressions(void) {
    /* Small arena to stress pool reclamation, bounds, UB, and edge cases under ASan+UBSan */
    size_t sz = gsap_engine_required_bytes(32, 16, 8, 64);
    void *mem = malloc(sz);
    assert(mem != NULL);
    gsap_engine_t *e = gsap_engine_init(mem, sz, 32, 16, 8, 64);
    assert(e != NULL);

    /* C-1 / C-2 / C-3: OOB target_id, NULL ptrs, invalid prop_id, uint32 wraparound */
    CHECK(gsap_tween_begin(e, 999999u, GSAP_INVALID_HANDLE, 1.0, 0.0, 0, 0, 0, 0, 0, 0, 0, 0, 0) == GSAP_INVALID_HANDLE, "OOB target_id rejected");
    CHECK(gsap_to_bulk(e, 0, 2, NULL, NULL, 1, 1.0, 0.0, 0, 0, 0, 0, 0, 0, NULL) == 0u, "NULL prop_ids/to_vals rejected");
    uint32_t bad_p[1] = { 99u };
    double ok_v[1] = { 10.0 };
    CHECK(gsap_to_bulk(e, 0, 2, bad_p, ok_v, 1, 1.0, 0.0, 0, 0, 0, 0, 0, 0, NULL) == 0u, "Invalid prop_id 99 rejected");
    uint32_t ok_p[1] = { GSAP_PROP_X };
    CHECK(gsap_to_bulk(e, 0xFFFFFFFFu, 2, ok_p, ok_v, 1, 1.0, 0.0, 0, 0, 0, 0, 0, 0, NULL) == 0u, "first_target wraparound rejected");
    CHECK(gsap_targets_create_bulk(e, 0xFFFFFFFFu) == GSAP_NO_SLOT, "targets_create_bulk wraparound rejected");

    /* C11 #6 / Parity C2: 40 sequential tweens in max_tweens=16 with 1 live background tween */
    uint32_t t_bg = gsap_target_create(e);
    uint32_t t_seq = gsap_target_create(e);
    gsap_handle_t bg = gsap_tween_begin(e, t_bg, GSAP_INVALID_HANDLE, 1.0, 0.0, 0, 0, 0, -1, 0.0, 0, 0, 0, 0);
    CHECK(gsap_tween_add_prop(e, bg, GSAP_PROP_Y, 0.0, 10.0) == 1, "BG tween prop added");
    gsap_tween_commit(e, bg, 0.0, 0);
    for (int k = 0; k < 40; k++) {
        gsap_handle_t h = gsap_tween_begin(e, t_seq, GSAP_INVALID_HANDLE, 0.1, 0.0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
        CHECK(h != GSAP_INVALID_HANDLE, "Auto-reclaimed completed root tween slot");
        CHECK(gsap_tween_add_prop(e, h, GSAP_PROP_X, 0.0, (double)(k + 1)) == 1, "Track freelist zero-leak");
        gsap_tween_commit(e, h, 0.0, 0);
        gsap_tick(e, 0.2);
    }
    CHECK_NEAR(gsap_target_get(e, t_seq, GSAP_PROP_X), 40.0, 1e-6, "40/40 sequential tweens ran");

    /* C11 #11: Interleaved tween_begin / add_prop zero track aliasing */
    gsap_engine_reset(e);
    uint32_t ta = gsap_target_create(e);
    uint32_t tb = gsap_target_create(e);
    gsap_handle_t ha = gsap_tween_begin(e, ta, GSAP_INVALID_HANDLE, 1.0, 0.0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    gsap_handle_t hb = gsap_tween_begin(e, tb, GSAP_INVALID_HANDLE, 1.0, 0.0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    gsap_tween_add_prop(e, ha, GSAP_PROP_X, 0.0, 100.0);
    gsap_tween_add_prop(e, hb, GSAP_PROP_Y, 0.0, 500.0);
    gsap_tween_commit(e, ha, 0.0, 0);
    gsap_tween_commit(e, ha, 0.0, 0); /* double commit must be harmless */
    gsap_tween_commit(e, hb, 0.0, 0);
    gsap_tick(e, 1.0);
    CHECK_NEAR(gsap_target_get(e, ta, GSAP_PROP_X), 100.0, 1e-6, "Interleaved A.x == 100");
    CHECK_NEAR(gsap_target_get(e, tb, GSAP_PROP_X), 0.0, 1e-6, "Interleaved B.x untouched");
    CHECK_NEAR(gsap_target_get(e, tb, GSAP_PROP_Y), 500.0, 1e-6, "Interleaved B.y == 500");

    /* C11 #16 / Parity C4: Smooth mid-flight reverse (idempotent, no jump!) */
    gsap_engine_reset(e);
    uint32_t tr = gsap_target_create(e);
    gsap_handle_t hr = gsap_tween_begin(e, tr, GSAP_INVALID_HANDLE, 1.0, 0.0, GSAP_EASE_NONE, 0, 0, 0, 0, 0, 0, 0, 0);
    gsap_tween_add_prop(e, hr, GSAP_PROP_X, 0.0, 100.0);
    gsap_tween_commit(e, hr, 0.0, 0);
    gsap_tick(e, 0.3);
    CHECK_NEAR(gsap_target_get(e, tr, GSAP_PROP_X), 30.0, 1e-6, "Pre-reverse x=30");
    gsap_tween_reverse(e, hr);
    gsap_tween_reverse(e, hr); /* idempotent! */
    gsap_tick(e, 0.1);
    CHECK_NEAR(gsap_target_get(e, tr, GSAP_PROP_X), 20.0, 1e-6, "Post-reverse smooth x=20 (no jump!)");

    /* C11 #3 / #12 / #13 / #19: Timeline kill, stale handles, nested & repeating timelines */
    gsap_engine_reset(e);
    uint32_t ttl = gsap_target_create(e);
    gsap_handle_t tl1 = gsap_timeline_create(e, GSAP_INVALID_HANDLE, 0.0, 1, 0.0, 1u, 0u, 0u);
    gsap_handle_t ctw = gsap_tween_begin(e, ttl, tl1, 1.0, 0.0, GSAP_EASE_NONE, 0, 0, 0, 0, 0, 0, 0, 0);
    gsap_tween_add_prop(e, ctw, GSAP_PROP_X, 0.0, 100.0);
    gsap_tween_commit(e, ctw, 0.0, 0);
    gsap_timeline_add_label(e, tl1, "mid", 0.5);
    gsap_tick(e, 1.5); /* yoyo back halfway! */
    CHECK_NEAR(gsap_target_get(e, ttl, GSAP_PROP_X), 50.0, 1e-5, "Timeline repeat+yoyo drives child back to 50");
    gsap_timeline_kill(e, tl1);
    CHECK(gsap_timeline_duration(e, tl1) == 0.0, "Stale timeline duration returns 0");
    CHECK(gsap_timeline_get_label(e, tl1, "mid") == -1.0, "Stale timeline label returns -1");
    CHECK(gsap_tween_is_valid(e, ctw) == 0, "Timeline kill frees all children");

    /* C11 #5 / #9 / #18 / #20: Malicious SVG exp DoS, bare '.', arc A, tiny friction */
    double coords[GSAP_MORPH_MAX_COORDS];
    uint8_t cl = 0;
    CHECK(gsap_morph_parse_svg("M0,0 L1e9999999999,0", coords, GSAP_MORPH_MAX_SEGS, &cl) == 0u, "Huge exp rejected without UB/DoS");
    CHECK(gsap_morph_parse_svg("M . . L . 10", coords, GSAP_MORPH_MAX_SEGS, &cl) == 0u, "Bare dot rejected");
    CHECK(gsap_morph_parse_svg("M10,80 A45,45 0 0,0 125,125", coords, GSAP_MORPH_MAX_SEGS, &cl) >= 1u, "SVG Arc A parsed");
    double px = 0.0, py = 0.0;
    gsap_physics2d_t ph;
    gsap_physics2d_init(&ph, 0, 0, 100, 0, 0, 0, 0, 1e-300);
    gsap_physics2d_eval(&ph, 1.0, &px, &py);
    CHECK(px == px && py == py, "Tiny friction 1e-300 no NaN");

    /* C11 #8: INT32_MAX repeat & infinite huge raw/dur no UB */
    gsap_engine_reset(e);
    uint32_t tinf = gsap_target_create(e);
    gsap_handle_t hinf = gsap_tween_begin(e, tinf, GSAP_INVALID_HANDLE, 1e-6, 0.0, GSAP_EASE_NONE, 0, 0, 2147483647, 0.0, 1u, 0, 0, 0);
    gsap_tween_add_prop(e, hinf, GSAP_PROP_X, 0.0, 100.0);
    gsap_tween_commit(e, hinf, 0.0, 0);
    gsap_tick(e, 10.0);
    CHECK(gsap_target_get(e, tinf, GSAP_PROP_X) >= 0.0, "INT32_MAX repeat + huge raw/dur no UB");

    free(mem);
}

static void test_spring_physics(gsap_engine_t *e) {
    double v = 0.0, vel = 0.0;
    /* t=0 boundary & initial velocity */
    gsap_spring_eval(0.0, 200.0, 18.0, 1.0, 5.0, &v, &vel);
    CHECK_NEAR(v, 0.0, 1e-12, "Spring t=0 value is 0");
    CHECK_NEAR(vel, 5.0, 1e-12, "Spring t=0 preserves initial velocity");

    /* Underdamped: overshoots 1.0 and settles near 1.0 */
    double dur_u = gsap_spring_settle_time(200.0, 10.0, 1.0, 0.0, 1e-3);
    CHECK(dur_u >= 0.3 && dur_u <= 12.0, "Underdamped settle time in valid range");
    double max_u = 0.0;
    for (int i = 1; i <= 100; i++) {
        gsap_spring_eval(dur_u * (double)i / 100.0, 200.0, 10.0, 1.0, 0.0, &v, &vel);
        if (v > max_u) max_u = v;
    }
    CHECK(max_u > 1.15, "Underdamped spring exhibits physical overshoot");
    gsap_spring_eval(dur_u, 200.0, 10.0, 1.0, 0.0, &v, &vel);
    CHECK_NEAR(v, 1.0, 5e-3, "Underdamped spring settles near 1.0 at settle_time");

    /* Critically damped: zeta = 1 => c = 2*sqrt(k*m) = 2*sqrt(100) = 20 */
    double dur_c = gsap_spring_settle_time(100.0, 20.0, 1.0, 0.0, 1e-3);
    double max_c = 0.0;
    for (int i = 1; i <= 100; i++) {
        gsap_spring_eval(dur_c * (double)i / 100.0, 100.0, 20.0, 1.0, 0.0, &v, &vel);
        if (v > max_c) max_c = v;
    }
    CHECK(max_c <= 1.0001, "Critically damped spring does not overshoot");
    gsap_spring_eval(dur_c, 100.0, 20.0, 1.0, 0.0, &v, &vel);
    CHECK_NEAR(v, 1.0, 5e-3, "Critically damped spring settles near 1.0");

    /* Overdamped: c = 40 > 20 */
    double dur_o = gsap_spring_settle_time(100.0, 40.0, 1.0, 0.0, 1e-3);
    gsap_spring_eval(dur_o * 0.5, 100.0, 40.0, 1.0, 0.0, &v, &vel);
    CHECK(v > 0.0 && v < 1.0 && vel > 0.0, "Overdamped spring monotonically approaches 1.0");
    gsap_spring_eval(dur_o, 100.0, 40.0, 1.0, 0.0, &v, &vel);
    CHECK_NEAR(v, 1.0, 5e-3, "Overdamped spring settles near 1.0");

    /* Built-in GSAP_EASE_SPRING evaluation through ease registry */
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_SPRING, 0.0, 220.0, 18.0), 0.0, 1e-12, "GSAP_EASE_SPRING(0) == 0");
    CHECK_NEAR(gsap_ease_eval(&e->eases, GSAP_EASE_SPRING, 1.0, 220.0, 18.0), 1.0, 1e-12, "GSAP_EASE_SPRING(1) == 1");
    double mid = gsap_ease_eval(&e->eases, GSAP_EASE_SPRING, 0.25, 220.0, 12.0);
    CHECK(mid > 0.5, "GSAP_EASE_SPRING mid-progress advances smoothly");

    /* NaN/Inf/negative hardening */
    double nan_val = 0.0 / 0.0;
    gsap_spring_eval(nan_val, nan_val, -5.0, 0.0, nan_val, &v, &vel);
    CHECK(v == v && vel == vel, "Spring NaN/zero/negative inputs stay finite");
}

static void test_zero_write_yoyo_and_repeat_delay(gsap_engine_t *e) {
    gsap_engine_reset(e);
    uint32_t tid = gsap_target_create(e);
    gsap_target_set(e, tid, GSAP_PROP_X, 0.0);
    gsap_handle_t h = gsap_tween_begin(
        e, tid, GSAP_INVALID_HANDLE, 1.0, 0.0,
        GSAP_EASE_NONE, 0.0, 0.0,
        -1, 0.5, 1u, GSAP_OVERWRITE_NONE, 0u, 0u
    );
    gsap_tween_add_prop(e, h, GSAP_PROP_X, 0.0, 100.0);
    gsap_tween_commit(e, h, 0.0, 0u);

    /* First cycle: zero-write fast path */
    gsap_tick(e, 0.4);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 40.0, 1e-6, "Zero-write repeat cycle 1 x=40");
    CHECK_NEAR(gsap_tween_get_progress(e, h), 0.4, 1e-6, "Zero-write repeat analytical progress=0.4");

    /* Pause mid first cycle and confirm progress & value hold */
    gsap_tween_pause(e, h);
    gsap_tick(e, 0.5);
    CHECK_NEAR(gsap_tween_get_progress(e, h), 0.4, 1e-6, "Paused repeating tween retains progress=0.4");
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 40.0, 1e-6, "Paused repeating tween holds x=40");
    gsap_tween_resume(e, h);

    /* Enter repeatDelay (t=1.1 -> clamped at 100; t=1.2 -> suppressed redundant render!) */
    gsap_tick(e, 0.7);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 100.0, 1e-6, "Entering repeatDelay clamps x=100");
    uint32_t d_idle = gsap_tick(e, 0.1);
    CHECK(d_idle == 0u, "Idle tick inside repeatDelay suppresses redundant dirty render");

    /* Cycle 2 yoyo reverse: t=1.75 (0.25 into cycle 2 -> x=75) */
    gsap_tick(e, 0.55);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 75.0, 1e-6, "Cycle 2 yoyo reverse hits x=75");
    gsap_tween_kill(e, h);
}

static void test_backward_timeline_scrub_audit(gsap_engine_t *e) {
    gsap_engine_reset(e);
    uint32_t tid = gsap_target_create(e);
    gsap_target_set(e, tid, GSAP_PROP_X, 10.0);

    gsap_handle_t tl = gsap_timeline_create(e, GSAP_INVALID_HANDLE, 0.0, 0, 0.0, 0u, 1u, 0u);
    /* Segment 1 [0..1]: 10 -> 50 */
    gsap_handle_t t1 = gsap_tween_begin(e, tid, tl, 1.0, 0.0, GSAP_EASE_NONE, 0.0, 0.0, 0, 0.0, 0u, GSAP_OVERWRITE_NONE, 0u, GSAP_TW_FLAG_FROM_TO);
    gsap_tween_add_prop(e, t1, GSAP_PROP_X, 10.0, 50.0);
    gsap_tween_commit(e, t1, 0.0, 1);
    /* Segment 2 [1..2]: 50 -> 100 */
    gsap_handle_t t2 = gsap_tween_begin(e, tid, tl, 1.0, 0.0, GSAP_EASE_NONE, 0.0, 0.0, 0, 0.0, 0u, GSAP_OVERWRITE_NONE, 0u, GSAP_TW_FLAG_FROM_TO);
    gsap_tween_add_prop(e, t2, GSAP_PROP_X, 50.0, 100.0);
    gsap_tween_commit(e, t2, 1.0, 1);
    /* Segment 3 [2..3]: 100 -> 200 */
    gsap_handle_t t3 = gsap_tween_begin(e, tid, tl, 1.0, 0.0, GSAP_EASE_NONE, 0.0, 0.0, 0, 0.0, 0u, GSAP_OVERWRITE_NONE, 0u, GSAP_TW_FLAG_FROM_TO);
    gsap_tween_add_prop(e, t3, GSAP_PROP_X, 100.0, 200.0);
    gsap_tween_commit(e, t3, 2.0, 1);

    /* Forward to end */
    gsap_timeline_seek(e, tl, 3.0);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 200.0, 1e-6, "Audit HIGH-1: forward seek 3.0 => 200");

    /* Backward scrub to 0.0: reverse Pass 1 MUST restore earliest segment start (10, NOT 100!) */
    gsap_timeline_seek(e, tl, 0.0);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 10.0, 1e-6, "Audit HIGH-1: backward seek 0.0 => 10");

    /* Forward to 3.0, then backward scrub to 1.0 (end of already-completed Seg 1, start of Seg 2, before Seg 3) */
    gsap_timeline_seek(e, tl, 3.0);
    gsap_timeline_seek(e, tl, 1.0);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 50.0, 1e-6, "Audit HIGH-1: backward seek 1.0 => 50");

    /* Now with a gap: Seg 1 [0..1] 10->50, Seg 2 [2..3] 100->200; scrub 3.0 -> 1.5 MUST keep 50 (Pass 2 force_render!) */
    gsap_timeline_kill(e, tl);
    gsap_target_set(e, tid, GSAP_PROP_X, 10.0);
    gsap_handle_t tl2 = gsap_timeline_create(e, GSAP_INVALID_HANDLE, 0.0, 0, 0.0, 0u, 1u, 0u);
    gsap_handle_t g1 = gsap_tween_begin(e, tid, tl2, 1.0, 0.0, GSAP_EASE_NONE, 0.0, 0.0, 0, 0.0, 0u, GSAP_OVERWRITE_NONE, 0u, GSAP_TW_FLAG_FROM_TO);
    gsap_tween_add_prop(e, g1, GSAP_PROP_X, 10.0, 50.0);
    gsap_tween_commit(e, g1, 0.0, 1);
    gsap_handle_t g2 = gsap_tween_begin(e, tid, tl2, 1.0, 0.0, GSAP_EASE_NONE, 0.0, 0.0, 0, 0.0, 0u, GSAP_OVERWRITE_NONE, 0u, GSAP_TW_FLAG_FROM_TO);
    gsap_tween_add_prop(e, g2, GSAP_PROP_X, 100.0, 200.0);
    gsap_tween_commit(e, g2, 2.0, 1);

    gsap_timeline_seek(e, tl2, 3.0);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 200.0, 1e-6, "Audit HIGH-1 gap: seek 3.0 => 200");
    gsap_timeline_seek(e, tl2, 1.5);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 50.0, 1e-6, "Audit HIGH-1 gap: backward seek 1.5 restores completed Seg 1 => 50 (not g2.start=100)");
    gsap_timeline_kill(e, tl2);
}

static void test_live_mutators(gsap_engine_t *e) {
    gsap_engine_reset(e);
    uint32_t tid = gsap_target_create(e);
    gsap_target_set(e, tid, GSAP_PROP_X, 0.0);

    /* 1. Tween live duration + repeat + yoyo mutators */
    gsap_handle_t h = gsap_tween_begin(
        e, tid, GSAP_INVALID_HANDLE, 1.0, 0.0,
        GSAP_EASE_NONE, 0.0, 0.0,
        0, 0.0, 0u, GSAP_OVERWRITE_NONE, 0u, 0u
    );
    gsap_tween_add_prop(e, h, GSAP_PROP_X, 0.0, 100.0);
    gsap_tween_commit(e, h, 0.0, 0);

    gsap_tick(e, 0.5);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 50.0, 1e-6, "live-mut: x=50 at 0.5/1.0");
    /* Stretch duration 1.0 -> 2.0 mid-flight: progress stays 0.5 (1.0s left), +0.5s reaches x=75 */
    gsap_tween_set_duration(e, h, 2.0);
    gsap_tick(e, 0.5);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 75.0, 1e-4, "live-mut: duration(2.0) keeps smooth progress -> x=75");

    /* Arm repeat=1 + yoyo=1 mid-flight: +0.5s hits end (100), +1.0s reverses back to 50 */
    gsap_tween_set_repeat(e, h, 1);
    gsap_tween_set_yoyo(e, h, 1u);
    gsap_tick(e, 1.5);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 50.0, 1e-3, "live-mut: repeat(1)+yoyo(1) reverses into cycle 2 -> x=50");
    gsap_tween_kill(e, h);

    /* 2. Timeline live repeat + yoyo mutator */
    gsap_target_set(e, tid, GSAP_PROP_X, 0.0);
    gsap_handle_t tl = gsap_timeline_create(e, GSAP_INVALID_HANDLE, 0.0, 0, 0.0, 0u, 0u, 0u);
    gsap_handle_t ct = gsap_tween_begin(e, tid, tl, 1.0, 0.0, GSAP_EASE_NONE, 0.0, 0.0, 0, 0.0, 0u, GSAP_OVERWRITE_NONE, 0u, 0u);
    gsap_tween_add_prop(e, ct, GSAP_PROP_X, 0.0, 100.0);
    gsap_tween_commit(e, ct, 0.0, 1);
    gsap_timeline_set_repeat(e, tl, 1);
    gsap_timeline_set_repeat_delay(e, tl, 0.0);
    gsap_timeline_set_yoyo(e, tl, 1u);
    gsap_tick(e, 1.25);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 75.0, 1e-3, "live-mut: timeline repeat(1)+yoyo(1) at 1.25 -> x=75");
    gsap_timeline_kill(e, tl);
}

static void test_root_timescale_and_start_time(gsap_engine_t *e) {
    gsap_engine_reset(e);
    uint32_t tid = gsap_target_create(e);
    gsap_target_set(e, tid, GSAP_PROP_X, 0.0);

    /* Root timeScale=0.5 must scale user timelines AND root tweens in lockstep! */
    gsap_handle_t tl = gsap_timeline_create(e, GSAP_INVALID_HANDLE, 0.0, 0, 0.0, 0u, 0u, 0u);
    gsap_handle_t tw = gsap_tween_begin(e, tid, tl, 1.0, 0.0, GSAP_EASE_NONE, 0.0, 0.0, 0, 0.0, 0u, GSAP_OVERWRITE_NONE, 0u, 0u);
    gsap_tween_add_prop(e, tw, GSAP_PROP_X, 0.0, 100.0);
    gsap_tween_commit(e, tw, 0.0, 1);

    gsap_timeline_set_timescale(e, GSAP_INVALID_HANDLE, 0.5);
    gsap_tick(e, 1.0);
    CHECK_NEAR(gsap_timeline_get_time(e, GSAP_INVALID_HANDLE), 0.5, 1e-6, "root-ts: root time=0.5 after 1s at 0.5x");
    CHECK_NEAR(gsap_timeline_get_time(e, tl), 0.5, 1e-6, "root-ts: user timeline scaled to 0.5s");
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 50.0, 1e-4, "root-ts: user timeline child at x=50");

    /* Pausing root pauses user timelines cleanly */
    gsap_timeline_pause(e, GSAP_INVALID_HANDLE);
    gsap_tick(e, 1.0);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 50.0, 1e-4, "root-ts: paused root freezes user timeline");
    gsap_timeline_resume(e, GSAP_INVALID_HANDLE);
    gsap_timeline_set_timescale(e, GSAP_INVALID_HANDLE, 1.0);

    /* start_time mutator shifts child inside timeline and updates timeline duration */
    gsap_tween_set_start_time(e, tw, 0.5);
    CHECK_NEAR(gsap_timeline_duration(e, tl), 1.5, 1e-6, "start-time: tween shifted to 0.5 updates tl duration to 1.5");
    gsap_timeline_seek(e, tl, 1.0);
    CHECK_NEAR(gsap_target_get(e, tid, GSAP_PROP_X), 50.0, 1e-4, "start-time: at t=1.0 shifted tween (0.5..1.5) is x=50");

    /* Nested child timeline start_time setter */
    gsap_handle_t sub = gsap_timeline_create(e, tl, 0.0, 0, 0.0, 0u, 0u, 0u);
    uint32_t tid2 = gsap_target_create(e);
    gsap_target_set(e, tid2, GSAP_PROP_Y, 0.0);
    gsap_handle_t stw = gsap_tween_begin(e, tid2, sub, 0.5, 0.0, GSAP_EASE_NONE, 0.0, 0.0, 0, 0.0, 0u, GSAP_OVERWRITE_NONE, 0u, 0u);
    gsap_tween_add_prop(e, stw, GSAP_PROP_Y, 0.0, 100.0);
    gsap_tween_commit(e, stw, 0.0, 1);
    gsap_timeline_set_start_time(e, sub, 2.0);
    CHECK_NEAR(gsap_timeline_duration(e, tl), 2.5, 1e-6, "start-time: nested sub timeline shifted to 2.0 -> parent dur=2.5");
    gsap_timeline_seek(e, tl, 2.25);
    CHECK_NEAR(gsap_target_get(e, tid2, GSAP_PROP_Y), 50.0, 1e-4, "start-time: nested sub timeline renders y=50 at t=2.25");

    /* C-2: Shrinking child duration/start_time & nested timeline timeScale/repeat updates parent duration */
    gsap_timeline_set_start_time(e, sub, 0.5);
    CHECK_NEAR(gsap_timeline_duration(e, tl), 1.5, 1e-6, "audit-C2: shrinking sub start_time shrinks parent dur to 1.5");
    gsap_tween_set_duration(e, tw, 0.25);
    CHECK_NEAR(gsap_timeline_duration(e, tl), 1.0, 1e-6, "audit-C2: shrinking child tw duration shrinks parent dur to 1.0");
    gsap_timeline_set_timescale(e, sub, 0.5); /* sub 0.5s / 0.5 = 1.0s => 0.5 + 1.0 = 1.5 */
    CHECK_NEAR(gsap_timeline_duration(e, tl), 1.5, 1e-6, "audit-C2: nested sub timeScale(0.5) expands parent dur to 1.5");
    gsap_timeline_set_repeat(e, sub, 1); /* sub total 1.0s / 0.5 = 2.0s => 0.5 + 2.0 = 2.5 */
    CHECK_NEAR(gsap_timeline_duration(e, tl), 2.5, 1e-6, "audit-C2: nested sub repeat(1) expands parent dur to 2.5");
    gsap_timeline_kill(e, tl);

    /* C-1: Paused root timeline emits 0 dirty targets and 0 events for active root tweens */
    gsap_engine_reset(e);
    uint32_t pt = gsap_target_create(e);
    gsap_target_set(e, pt, GSAP_PROP_X, 0.0);
    gsap_handle_t ptw = gsap_tween_begin(e, pt, GSAP_INVALID_HANDLE, 1.0, 0.0, GSAP_EASE_NONE, 0.0, 0.0, 0, 0.0, 0u, GSAP_OVERWRITE_NONE, GSAP_CB_START | GSAP_CB_UPDATE, 0u);
    gsap_tween_add_prop(e, ptw, GSAP_PROP_X, 0.0, 100.0);
    gsap_tween_commit(e, ptw, 0.0, 0);
    gsap_timeline_pause(e, GSAP_INVALID_HANDLE);
    uint32_t pd = gsap_tick(e, 0.5);
    CHECK(pd == 0u && gsap_event_count(e) == 0u, "audit-C1: paused root timeline produces 0 dirty and 0 events");
    gsap_timeline_resume(e, GSAP_INVALID_HANDLE);
    gsap_tween_kill(e, ptw);

    /* C-3: Staggered bulk batch duration shrink still completes targets (prev_raw reset) */
    uint32_t bstart = gsap_targets_create_bulk(e, 4u);
    uint32_t pids[1] = { GSAP_PROP_X };
    double pvals[1] = { 100.0 };
    gsap_stagger_t stg = {0};
    stg.each = 0.1;
    gsap_to_bulk(e, bstart, 4u, pids, pvals, 1u, 1.0, 0.0, GSAP_EASE_NONE, 0.0, 0.0, 0, 0u, GSAP_OVERWRITE_NONE, &stg);
    uint32_t bh = gsap_last_bulk_handle(e);
    gsap_tick(e, 0.8); /* target 0 at x=80 */
    gsap_bulk_set_duration(e, bh, 0.5); /* now target 0 is past end; must snap to 100, NOT stay stuck at 80! */
    gsap_tick(e, 0.1);
    CHECK_NEAR(gsap_target_get(e, bstart, GSAP_PROP_X), 100.0, 1e-4, "audit-C3: staggered bulk duration shrink completes target 0 to 100");
    gsap_bulk_kill(e, bh);

    /* C-4: Delayed timeline sought before delay clips first post-delay tick accurately */
    gsap_engine_reset(e);
    uint32_t d4t = gsap_target_create(e);
    gsap_target_set(e, d4t, GSAP_PROP_X, 0.0);
    gsap_handle_t d4tl = gsap_timeline_create(e, GSAP_INVALID_HANDLE, 0.5, 0, 0.0, 0u, 0u, 0u);
    gsap_handle_t d4tw = gsap_tween_begin(e, d4t, d4tl, 1.0, 0.0, GSAP_EASE_NONE, 0.0, 0.0, 0, 0.0, 0u, GSAP_OVERWRITE_NONE, 0u, 0u);
    gsap_tween_add_prop(e, d4tw, GSAP_PROP_X, 0.0, 100.0);
    gsap_tween_commit(e, d4tw, 0.0, 1);
    gsap_timeline_seek(e, d4tl, 0.2); /* pre-seek while still delayed at start_time=0.5 */
    gsap_tick(e, 0.6); /* 0.1s past 0.5s delay => 0.2 + 0.1 = 0.3 => x=30 (NOT 0.2 + 0.6 = 0.8!) */
    CHECK_NEAR(gsap_target_get(e, d4t, GSAP_PROP_X), 30.0, 1e-3, "audit-C4: pre-sought delayed timeline advances only post-delay dt (x=30)");
    gsap_timeline_kill(e, d4tl);
}

int main(void) {
    size_t bytes = gsap_engine_required_bytes(4096, 4096, 64, 1024);
    void *mem = malloc(bytes);
    assert(mem != NULL);
    gsap_engine_t *e = gsap_engine_init(mem, bytes, 4096, 4096, 64, 1024);
    assert(e != NULL);

    test_verified_helpers();
    test_eases(e);
    test_tween_lifecycle_and_overwrite(e);
    test_repeat_yoyo_and_timeline(e);
    test_plugins_and_bulk_stagger(e);
    test_bulk_cycle_progress(e);
    test_controls_and_matrices(e);
    test_morph_scroll_extended_and_security(e);
    test_audit_regressions();
    test_spring_physics(e);
    test_zero_write_yoyo_and_repeat_delay(e);
    test_backward_timeline_scrub_audit(e);
    test_live_mutators(e);
    test_root_timescale_and_start_time(e);

    printf("ALL %d NATIVE C11 TESTS PASSED!\n", g_pass);
    free(mem);
    return 0;
}
