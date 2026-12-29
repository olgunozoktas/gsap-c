#ifndef GSAP_SCROLLTRIGGER_H
#define GSAP_SCROLLTRIGGER_H

#include "gsap_types.h"

#define GSAP_MAX_SCROLL_TRIGGERS 256

/* Scroll zones (aligned with specs/tla/ScrollTrigger.tla & specs/antt/src/Lib.antt) */
typedef enum {
    GSAP_SCROLL_BEFORE = 0,
    GSAP_SCROLL_ACTIVE = 1,
    GSAP_SCROLL_AFTER  = 2
} gsap_scroll_zone_t;

/* Scroll boundary events */
typedef enum {
    GSAP_SCROLL_EV_NONE       = 0,
    GSAP_SCROLL_EV_ENTER      = 1,
    GSAP_SCROLL_EV_LEAVE      = 2,
    GSAP_SCROLL_EV_ENTER_BACK = 3,
    GSAP_SCROLL_EV_LEAVE_BACK = 4
} gsap_scroll_event_t;

/* Toggle actions for [onEnter, onLeave, onEnterBack, onLeaveBack] */
typedef enum {
    GSAP_TOGGLE_NONE     = 0,
    GSAP_TOGGLE_PLAY     = 1,
    GSAP_TOGGLE_PAUSE    = 2,
    GSAP_TOGGLE_RESUME   = 3,
    GSAP_TOGGLE_RESET    = 4,
    GSAP_TOGGLE_RESTART  = 5,
    GSAP_TOGGLE_COMPLETE = 6,
    GSAP_TOGGLE_REVERSE  = 7
} gsap_toggle_action_t;

typedef struct {
    uint8_t  used;
    uint8_t  zone;           /* gsap_scroll_zone_t */
    uint8_t  pin_enabled;
    uint8_t  pin_active;     /* pin_enabled && zone == ACTIVE */
    uint8_t  is_timeline;    /* 0 = tween handle, 1 = timeline handle */
    uint8_t  last_event;     /* gsap_scroll_event_t from most recent update */
    int8_t   direction;      /* 1 = down, -1 = up */
    uint8_t  event_mask;     /* bitmask of events fired on last update (bit 0=ENTER..bit 3=LEAVE_BACK) */
    uint8_t  custom_axis;    /* 0 = window scroll_y batch, 1 = custom scroller / containerAnimation */
    uint16_t gen;            /* generational tag 1..4095 to prevent ABA handle aliasing */
    uint8_t  actions[4];     /* [onEnter, onLeave, onEnterBack, onLeaveBack] */

    gsap_handle_t anim_handle;
    double   start_px;
    double   end_px;
    double   scrub;          /* <0 = off, 0 = instant scrub, >0 = smooth scrub seconds */
    double   snap_inc;       /* >0 = snap progress to increment */
    double   progress;       /* raw clamped scroll progress [0..1] */
    double   smooth_progress;/* damped scrub progress [0..1] */
    double   last_custom_pos;/* previous coordinate for custom_axis direction tracking */
} gsap_scrolltrigger_t;

typedef struct {
    gsap_scrolltrigger_t triggers[GSAP_MAX_SCROLL_TRIGGERS];
    uint32_t count;
    double   last_scroll_y;
    double   velocity;
} gsap_scroll_registry_t;

/* Forward declaration of gsap_engine_t */
struct gsap_engine_s;

void gsap_scroll_registry_init(gsap_scroll_registry_t *reg);

uint32_t gsap_scrolltrigger_create(
    gsap_scroll_registry_t *reg,
    gsap_handle_t anim_handle,
    uint8_t is_timeline,
    double start_px,
    double end_px,
    double scrub,
    double snap_inc,
    uint8_t pin_enabled,
    const uint8_t actions[4]
);

void gsap_scrolltrigger_set_bounds(
    gsap_scroll_registry_t *reg,
    uint32_t trigger_id,
    double start_px,
    double end_px
);

void gsap_scrolltrigger_set_custom_axis(
    gsap_scroll_registry_t *reg,
    uint32_t trigger_id,
    uint8_t enabled
);

void gsap_scrolltrigger_kill(gsap_scroll_registry_t *reg, uint32_t trigger_id);

/* Validated ScrollTrigger accessors (reject killed/stale handles) */
const gsap_scrolltrigger_t *gsap_scrolltrigger_resolve(const gsap_scroll_registry_t *reg, uint32_t trigger_id);

/* Evaluate ALL window-axis ScrollTriggers in ONE C/WASM call and drive linked tweens/timelines!
 * Returns number of triggers that fired a zone transition event on this update.
 */
uint32_t gsap_scroll_update_all(
    struct gsap_engine_s *engine,
    gsap_scroll_registry_t *reg,
    double scroll_y,
    double dt
);

/* Evaluate one specific ScrollTrigger (custom scroller / horizontal / containerAnimation) */
uint32_t gsap_scrolltrigger_update_one(
    struct gsap_engine_s *engine,
    gsap_scroll_registry_t *reg,
    uint32_t trigger_id,
    double scroll_pos,
    double dt
);

#endif /* GSAP_SCROLLTRIGGER_H */
