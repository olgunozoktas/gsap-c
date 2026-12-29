#ifndef GSAP_EXTENDED_H
#define GSAP_EXTENDED_H

#include "gsap_types.h"
#include "gsap_ease.h"

/*
 * Extended C11/WASM Plugin Mathematics:
 *  - PhysicsPropsPlugin (1D per-property velocity, acceleration, friction)
 *  - DrawSVGPlugin (percentage/px stroke-dasharray & stroke-dashoffset solver)
 *  - InertiaPlugin + VelocityTracker (ring-buffer velocity & exponential throw projection with bounds/snap)
 *  - ExpoScaleEase, CustomBounce, CustomWiggle
 *  - GSAP Core Utils (clamp, normalize, mapRange, wrap, wrapYoyo, snap, interpolate)
 */

#define GSAP_VEL_SAMPLES 16

typedef struct {
    double times[GSAP_VEL_SAMPLES];
    double values[GSAP_VEL_SAMPLES];
    uint32_t head;
    uint32_t count;
} gsap_vel_tracker_t;

typedef struct {
    double start_val;
    double velocity;
    double resistance;     /* deceleration px/s^2 or exponential damping */
    double min_bound;
    double max_bound;
    double overshoot_tol;
    double snap_inc;
    double duration;
    double end_val;
    int    has_bounds;
    int    has_snap;
} gsap_inertia_plan_t;

typedef struct {
    double start_offset;
    double end_offset;
    double length;
} gsap_drawsvg_range_t;

/* PhysicsProps (1D kinematics) */
double gsap_physics_prop_eval(double start, double velocity, double accel, double friction, double t);

/* DrawSVG (exact stroke-dasharray / stroke-dashoffset calculation) */
void gsap_drawsvg_compute(
    double total_len,
    double start_frac, double end_frac,
    double *out_dash_len, double *out_gap_len, double *out_dash_offset
);

/* VelocityTracker & InertiaPlugin */
void   gsap_vel_init(gsap_vel_tracker_t *vt);
void   gsap_vel_push(gsap_vel_tracker_t *vt, double time_sec, double value);
double gsap_vel_get(const gsap_vel_tracker_t *vt);

void gsap_inertia_plan(
    double start_val,
    double velocity,
    double resistance,
    double min_bound,
    double max_bound,
    int has_bounds,
    double min_dur,
    double max_dur,
    double snap_inc,
    gsap_inertia_plan_t *out
);
double gsap_inertia_eval(const gsap_inertia_plan_t *plan, double t);

/* Extended Eases: ExpoScaleEase, CustomBounce (with squash), CustomWiggle */
double gsap_ease_expo_scale(double start_scale, double end_scale, double p);
double gsap_ease_custom_bounce(double strength, double p);
double gsap_ease_custom_bounce_squash(double strength, double squash, double p);
/* wiggle_type: 0=easeOut, 1=easeInOut, 2=anticipate, 3=uniform */
double gsap_ease_custom_wiggle(double wiggles, uint32_t wiggle_type, double p);

/* ScrollSmoother exponential spring step */
double gsap_smooth_scroll_step(double current, double target, double smooth_sec, double dt);

/* Deterministic ScrambleText reveal index */
uint32_t gsap_scramble_reveal_count(uint32_t text_len, double progress, double reveal_delay, int right_to_left);

/* Analytical Damped Harmonic Spring Physics (under/critically/over-damped, zero-libc) */
void gsap_spring_eval(
    double t,
    double stiffness,
    double damping,
    double mass,
    double initial_velocity,
    double *out_val,
    double *out_vel
);
double gsap_spring_settle_time(
    double stiffness,
    double damping,
    double mass,
    double initial_velocity,
    double precision
);
double gsap_ease_spring(double stiffness, double damping, double p);

/* Core GSAP Utils */
double gsap_util_clamp(double lo, double hi, double v);
double gsap_util_normalize(double lo, double hi, double v);
double gsap_util_map_range(double in_lo, double in_hi, double out_lo, double out_hi, double v);
double gsap_util_wrap(double lo, double hi, double v);
double gsap_util_wrap_yoyo(double lo, double hi, double v);
double gsap_util_interpolate(double a, double b, double p);

#endif /* GSAP_EXTENDED_H */
