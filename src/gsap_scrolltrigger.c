#include "../include/gsap.h"
#include "../include/gsap_scrolltrigger.h"
#include "../include/gsap_math.h"
#include "../include/gsap_verified.h"

void gsap_scroll_registry_init(gsap_scroll_registry_t *reg) {
    if (!reg) return;
    reg->count = 0;
    reg->last_scroll_y = 0.0;
    reg->velocity = 0.0;
    for (uint32_t i = 0; i < GSAP_MAX_SCROLL_TRIGGERS; i++) {
        reg->triggers[i].used = 0;
        reg->triggers[i].gen = 1u;
        reg->triggers[i].zone = GSAP_SCROLL_BEFORE;
        reg->triggers[i].pin_active = 0;
        reg->triggers[i].last_event = GSAP_SCROLL_EV_NONE;
        reg->triggers[i].event_mask = 0;
    }
}

static inline gsap_scrolltrigger_t *resolve_mut(gsap_scroll_registry_t *reg, uint32_t h) {
    if (!reg || h == 0u) return NULL;
    uint32_t slot = gsap_v_handle_slot(h);
    uint32_t gen  = gsap_v_handle_gen(h);
    if (gen == 0u || !gsap_v_scroll_slot_valid(slot, GSAP_MAX_SCROLL_TRIGGERS)) return NULL;
    gsap_scrolltrigger_t *st = &reg->triggers[slot];
    if (!st->used || st->gen != gen) return NULL;
    return st;
}

const gsap_scrolltrigger_t *gsap_scrolltrigger_resolve(const gsap_scroll_registry_t *reg, uint32_t h) {
    if (!reg || h == 0u) return NULL;
    uint32_t slot = gsap_v_handle_slot(h);
    uint32_t gen  = gsap_v_handle_gen(h);
    if (gen == 0u || !gsap_v_scroll_slot_valid(slot, GSAP_MAX_SCROLL_TRIGGERS)) return NULL;
    const gsap_scrolltrigger_t *st = &reg->triggers[slot];
    if (!st->used || st->gen != gen) return NULL;
    return st;
}

static uint8_t zone_of(double y, double start_px, double end_px) {
    if (y < start_px) return GSAP_SCROLL_BEFORE;
    if (y > end_px) return GSAP_SCROLL_AFTER;
    return GSAP_SCROLL_ACTIVE;
}

static double safe_progress(double y, double start_px, double end_px, uint8_t zone) {
    if (zone == GSAP_SCROLL_BEFORE) return 0.0;
    if (zone == GSAP_SCROLL_AFTER) return 1.0;
    double span = end_px - start_px;
    if (span <= 0.0 || !gsap_is_finite(span)) return 1.0;
    return gsap_clamp01((y - start_px) / span);
}

static void refresh_trigger_geometry(gsap_scrolltrigger_t *st, double scroll_y) {
    uint8_t z = zone_of(scroll_y, st->start_px, st->end_px);
    st->zone = z;
    st->pin_active = (uint8_t)gsap_v_scroll_pin_active(st->pin_enabled, z);
    double p = safe_progress(scroll_y, st->start_px, st->end_px, z);
    if (z == GSAP_SCROLL_ACTIVE && st->snap_inc > 0.0) {
        p = gsap_clamp01(gsap_snap_increment(p, st->snap_inc));
    }
    st->progress = p;
    st->smooth_progress = p;
}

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
) {
    if (!reg) return 0u;
    start_px = gsap_safe_f64(start_px, 0.0);
    end_px   = gsap_safe_f64(end_px, start_px + 1.0);
    scrub    = gsap_safe_f64(scrub, -1.0);
    snap_inc = gsap_safe_f64(snap_inc, 0.0);

    uint32_t slot = GSAP_MAX_SCROLL_TRIGGERS;
    for (uint32_t i = 0; i < GSAP_MAX_SCROLL_TRIGGERS; i++) {
        if (!reg->triggers[i].used) { slot = i; break; }
    }
    if (!gsap_v_scroll_slot_valid(slot, GSAP_MAX_SCROLL_TRIGGERS)) return 0u;

    gsap_scrolltrigger_t *st = &reg->triggers[slot];
    if (st->gen == 0u || st->gen > GSAP_GEN_MAX) st->gen = 1u;
    st->used = 1u;
    st->anim_handle = anim_handle;
    st->is_timeline = is_timeline ? 1u : 0u;
    st->start_px = start_px;
    if (end_px <= start_px) {
        double eps = gsap_fabs(start_px) * 1e-12;
        if (eps < 1.0) eps = 1.0;
        end_px = start_px + eps;
    }
    st->end_px = end_px;
    st->scrub = scrub;
    st->snap_inc = (snap_inc > 0.0) ? snap_inc : 0.0;
    st->pin_enabled = pin_enabled ? 1u : 0u;
    st->last_event = GSAP_SCROLL_EV_NONE;
    st->event_mask = 0u;
    st->direction = 1;
    st->custom_axis = 0u;
    st->last_custom_pos = 0.0;
    refresh_trigger_geometry(st, reg->last_scroll_y);

    if (actions) {
        for (int k = 0; k < 4; k++) st->actions[k] = actions[k];
    } else {
        st->actions[0] = GSAP_TOGGLE_PLAY;
        st->actions[1] = GSAP_TOGGLE_NONE;
        st->actions[2] = GSAP_TOGGLE_NONE;
        st->actions[3] = GSAP_TOGGLE_NONE;
    }
    if (slot >= reg->count) reg->count = slot + 1u;
    return gsap_v_pack_handle(slot, st->gen);
}

void gsap_scrolltrigger_set_bounds(
    gsap_scroll_registry_t *reg,
    uint32_t trigger_id,
    double start_px,
    double end_px
) {
    gsap_scrolltrigger_t *st = resolve_mut(reg, trigger_id);
    if (!st) return;
    start_px = gsap_safe_f64(start_px, 0.0);
    end_px   = gsap_safe_f64(end_px, start_px + 1.0);
    if (end_px <= start_px) {
        double eps = gsap_fabs(start_px) * 1e-12;
        if (eps < 1.0) eps = 1.0;
        end_px = start_px + eps;
    }
    st->start_px = start_px;
    st->end_px = end_px;
    refresh_trigger_geometry(st, st->custom_axis ? st->last_custom_pos : reg->last_scroll_y);
}

void gsap_scrolltrigger_kill(gsap_scroll_registry_t *reg, uint32_t trigger_id) {
    gsap_scrolltrigger_t *st = resolve_mut(reg, trigger_id);
    if (!st) return;
    st->used = 0u;
    st->zone = GSAP_SCROLL_BEFORE;
    st->pin_active = 0u;
    st->last_event = GSAP_SCROLL_EV_NONE;
    st->event_mask = 0u;
    st->gen = (uint16_t)gsap_v_next_gen(st->gen);
}

static void apply_toggle_action(gsap_engine_t *e, const gsap_scrolltrigger_t *st, uint8_t action) {
    if (!e || st->anim_handle == GSAP_INVALID_HANDLE || action == GSAP_TOGGLE_NONE) return;
    if (st->is_timeline) {
        switch (action) {
            case GSAP_TOGGLE_PLAY:     gsap_timeline_play(e, st->anim_handle); break;
            case GSAP_TOGGLE_PAUSE:    gsap_timeline_pause(e, st->anim_handle); break;
            case GSAP_TOGGLE_RESUME:   gsap_timeline_play(e, st->anim_handle); break;
            case GSAP_TOGGLE_RESET:    gsap_timeline_progress(e, st->anim_handle, 0.0); gsap_timeline_pause(e, st->anim_handle); break;
            case GSAP_TOGGLE_RESTART:  gsap_timeline_restart(e, st->anim_handle); break;
            case GSAP_TOGGLE_COMPLETE: gsap_timeline_progress(e, st->anim_handle, 1.0); break;
            case GSAP_TOGGLE_REVERSE:  gsap_timeline_reverse(e, st->anim_handle); break;
            default: break;
        }
    } else {
        switch (action) {
            case GSAP_TOGGLE_PLAY:     gsap_tween_play(e, st->anim_handle); break;
            case GSAP_TOGGLE_PAUSE:    gsap_tween_pause(e, st->anim_handle); break;
            case GSAP_TOGGLE_RESUME:   gsap_tween_resume(e, st->anim_handle); break;
            case GSAP_TOGGLE_RESET:    gsap_tween_progress(e, st->anim_handle, 0.0); gsap_tween_pause(e, st->anim_handle); break;
            case GSAP_TOGGLE_RESTART:  gsap_tween_restart(e, st->anim_handle); break;
            case GSAP_TOGGLE_COMPLETE: gsap_tween_progress(e, st->anim_handle, 1.0); break;
            case GSAP_TOGGLE_REVERSE:  gsap_tween_reverse(e, st->anim_handle); break;
            default: break;
        }
    }
}

void gsap_scrolltrigger_set_custom_axis(
    gsap_scroll_registry_t *reg,
    uint32_t trigger_id,
    uint8_t enabled
) {
    gsap_scrolltrigger_t *st = resolve_mut(reg, trigger_id);
    if (!st) return;
    uint8_t next = enabled ? 1u : 0u;
    if (next && !st->custom_axis) {
        st->last_custom_pos = 0.0;
    }
    st->custom_axis = next;
}

static uint32_t update_one_trigger(
    gsap_engine_t *e,
    gsap_scrolltrigger_t *st,
    double scroll_pos,
    double dy,
    int8_t dir,
    double dt
) {
    uint8_t old_z = st->zone;
    uint8_t new_z = zone_of(scroll_pos, st->start_px, st->end_px);
    st->zone = new_z;
    st->pin_active = (uint8_t)gsap_v_scroll_pin_active(st->pin_enabled, new_z);
    if (dy != 0.0) st->direction = dir;

    /* Determine 1 or 2 boundary events (BEFORE->AFTER fires ENTER then LEAVE) */
    uint8_t ev1 = GSAP_SCROLL_EV_NONE;
    uint8_t ev2 = GSAP_SCROLL_EV_NONE;
    if (old_z != new_z) {
        if (old_z == GSAP_SCROLL_BEFORE && new_z == GSAP_SCROLL_ACTIVE) {
            ev1 = GSAP_SCROLL_EV_ENTER;
        } else if (old_z == GSAP_SCROLL_BEFORE && new_z == GSAP_SCROLL_AFTER) {
            ev1 = GSAP_SCROLL_EV_ENTER;
            ev2 = GSAP_SCROLL_EV_LEAVE;
        } else if (old_z == GSAP_SCROLL_ACTIVE && new_z == GSAP_SCROLL_AFTER) {
            ev1 = GSAP_SCROLL_EV_LEAVE;
        } else if (old_z == GSAP_SCROLL_AFTER && new_z == GSAP_SCROLL_ACTIVE) {
            ev1 = GSAP_SCROLL_EV_ENTER_BACK;
        } else if (old_z == GSAP_SCROLL_AFTER && new_z == GSAP_SCROLL_BEFORE) {
            ev1 = GSAP_SCROLL_EV_ENTER_BACK;
            ev2 = GSAP_SCROLL_EV_LEAVE_BACK;
        } else if (old_z == GSAP_SCROLL_ACTIVE && new_z == GSAP_SCROLL_BEFORE) {
            ev1 = GSAP_SCROLL_EV_LEAVE_BACK;
        }
    }

    uint8_t emask = 0u;
    if (ev1 != GSAP_SCROLL_EV_NONE) emask |= (uint8_t)(1u << (ev1 - 1u));
    if (ev2 != GSAP_SCROLL_EV_NONE) emask |= (uint8_t)(1u << (ev2 - 1u));
    st->event_mask = emask;
    st->last_event = (ev2 != GSAP_SCROLL_EV_NONE) ? ev2 : ev1;

    double raw_p = safe_progress(scroll_pos, st->start_px, st->end_px, new_z);
    /* Only apply snap inside ACTIVE zone to preserve ProgressConsistentWithZone (BEFORE=0, AFTER=1) */
    if (new_z == GSAP_SCROLL_ACTIVE && st->snap_inc > 0.0) {
        raw_p = gsap_clamp01(gsap_snap_increment(raw_p, st->snap_inc));
    }

    /* Idle early-out optimization when zone & progress are completely unchanged */
    if (emask == 0u && st->progress == raw_p &&
        (st->scrub < 0.0 || st->smooth_progress == raw_p)) {
        return 0u;
    }
    st->progress = raw_p;

    if (st->scrub >= 0.0) {
        double prev_smooth = st->smooth_progress;
        if (st->scrub == 0.0) {
            st->smooth_progress = raw_p;
        } else if (dt > 0.0) {
            double alpha = 1.0 - gsap_exp(-dt / st->scrub);
            st->smooth_progress += (raw_p - st->smooth_progress) * alpha;
            if (gsap_fabs(raw_p - st->smooth_progress) < 1e-5) {
                st->smooth_progress = raw_p;
            }
        }
        /* Note: when scrub > 0 and dt == 0, smooth_progress stays unchanged (no instant snap) */
        if (e && st->anim_handle != GSAP_INVALID_HANDLE &&
            (st->smooth_progress != prev_smooth || emask != 0u)) {
            if (st->is_timeline) gsap_timeline_progress(e, st->anim_handle, st->smooth_progress);
            else gsap_tween_progress(e, st->anim_handle, st->smooth_progress);
        }
    } else if (emask != 0u) {
        if (ev1 != GSAP_SCROLL_EV_NONE) apply_toggle_action(e, st, st->actions[ev1 - 1u]);
        if (ev2 != GSAP_SCROLL_EV_NONE) apply_toggle_action(e, st, st->actions[ev2 - 1u]);
    }

    return (emask != 0u) ? 1u : 0u;
}

uint32_t gsap_scrolltrigger_update_one(
    gsap_engine_t *e,
    gsap_scroll_registry_t *reg,
    uint32_t trigger_id,
    double scroll_pos,
    double dt
) {
    gsap_scrolltrigger_t *st = resolve_mut(reg, trigger_id);
    if (!st || !gsap_is_finite(scroll_pos)) return 0u;
    if (!gsap_is_finite(dt) || dt < 0.0) dt = 0.0;
    double dy = scroll_pos - st->last_custom_pos;
    int8_t dir = (dy < 0.0) ? -1 : 1;
    st->last_custom_pos = scroll_pos;
    return update_one_trigger(e, st, scroll_pos, dy, dir, dt);
}

uint32_t gsap_scroll_update_all(
    gsap_engine_t *e,
    gsap_scroll_registry_t *reg,
    double scroll_y,
    double dt
) {
    if (!reg || !gsap_is_finite(scroll_y)) return 0u;
    if (!gsap_is_finite(dt) || dt < 0.0) dt = 0.0;

    double dy = scroll_y - reg->last_scroll_y;
    if (dt > 1e-6) reg->velocity = dy / dt;
    int8_t dir = (dy < 0.0) ? -1 : 1;
    reg->last_scroll_y = scroll_y;

    uint32_t events_fired = 0u;

    for (uint32_t i = 0; i < reg->count; i++) {
        gsap_scrolltrigger_t *st = &reg->triggers[i];
        if (!st->used || st->custom_axis) continue;
        events_fired += update_one_trigger(e, st, scroll_y, dy, dir, dt);
    }
    return events_fired;
}
