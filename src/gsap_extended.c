#include "../include/gsap_extended.h"
#include "../include/gsap_math.h"
#include "../include/gsap_plugins.h"
#include "../include/gsap_verified.h"

/* ---- PhysicsPropsPlugin (1D kinematics, Official GSAP 30Hz friction) ---- */

double gsap_physics_prop_eval(double start, double velocity, double accel, double friction, double t) {
    start    = gsap_safe_f64(start, 0.0);
    velocity = gsap_safe_f64(velocity, 0.0);
    accel    = gsap_safe_f64(accel, 0.0);
    friction = gsap_safe_f64(friction, 0.0);
    t        = gsap_safe_f64(t, 0.0);
    if (t <= 0.0) return start;
    if (friction > 0.0 && friction < 1.0) {
        double k = -gsap_log(1.0 - friction) * 30.0;
        if (k > 1e-12 && gsap_is_finite(k)) {
            double e = gsap_exp(-k * t);
            double geom = (1.0 - friction) / (friction * 30.0);
            double damp = (1.0 - e) * geom;
            double adamp = (t - damp) * geom;
            return start + velocity * damp + accel * adamp;
        }
    }
    return start + velocity * t + 0.5 * accel * t * t;
}

/* ---- DrawSVGPlugin ---- */

void gsap_drawsvg_compute(
    double total_len,
    double start_frac, double end_frac,
    double *out_dash_len, double *out_gap_len, double *out_dash_offset
) {
    double L = gsap_safe_f64(total_len, 0.0);
    if (L < 0.0) L = 0.0;
    double s = gsap_clamp01(gsap_safe_f64(start_frac, 0.0));
    double e = gsap_clamp01(gsap_safe_f64(end_frac, 1.0));
    if (e < s) { double tmp = s; s = e; e = tmp; }
    double seg = (e - s) * L;
    double gap = (L - seg) + 1.0; /* +1 avoids browser seam artifacts */
    if (out_dash_len) *out_dash_len = seg;
    if (out_gap_len) *out_gap_len = gap;
    if (out_dash_offset) *out_dash_offset = -s * L;
}

/* ---- VelocityTracker & InertiaPlugin ---- */

void gsap_vel_init(gsap_vel_tracker_t *vt) {
    if (!vt) return;
    vt->head = 0u;
    vt->count = 0u;
    for (uint32_t i = 0; i < GSAP_VEL_SAMPLES; i++) {
        vt->times[i] = 0.0;
        vt->values[i] = 0.0;
    }
}

void gsap_vel_push(gsap_vel_tracker_t *vt, double time_sec, double value) {
    if (!vt || !gsap_is_finite(time_sec) || !gsap_is_finite(value)) return;
    uint32_t idx = vt->head % GSAP_VEL_SAMPLES;
    vt->times[idx] = time_sec;
    vt->values[idx] = value;
    vt->head = (idx + 1u) % GSAP_VEL_SAMPLES;
    if (vt->count < GSAP_VEL_SAMPLES) vt->count++;
}

double gsap_vel_get(const gsap_vel_tracker_t *vt) {
    if (!vt || vt->count < 2u) return 0.0;
    uint32_t newest = (vt->head + GSAP_VEL_SAMPLES - 1u) % GSAP_VEL_SAMPLES;
    double t_now = vt->times[newest];
    double v_now = vt->values[newest];
    uint32_t oldest = newest;
    for (uint32_t step = 1u; step < vt->count; step++) {
        uint32_t idx = (vt->head + GSAP_VEL_SAMPLES - 1u - step) % GSAP_VEL_SAMPLES;
        oldest = idx;
        if (t_now - vt->times[idx] >= 0.08) break;
    }
    double dt = t_now - vt->times[oldest];
    if (dt <= 1e-5) return 0.0;
    return (v_now - vt->values[oldest]) / dt;
}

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
) {
    if (!out) return;
    start_val  = gsap_safe_f64(start_val, 0.0);
    velocity   = gsap_safe_f64(velocity, 0.0);
    resistance = gsap_safe_f64(resistance, 1000.0);
    min_bound  = gsap_safe_f64(min_bound, 0.0);
    max_bound  = gsap_safe_f64(max_bound, 0.0);
    min_dur    = gsap_safe_f64(min_dur, 0.2);
    max_dur    = gsap_safe_f64(max_dur, 2.0);
    snap_inc   = gsap_safe_f64(snap_inc, 0.0);

    if (resistance < 10.0) resistance = 10.0;
    if (min_dur < 0.05) min_dur = 0.05;
    if (max_dur < min_dur) max_dur = min_dur + 1.0;

    double abs_v = gsap_fabs(velocity);
    double dur = gsap_sqrt((2.0 * abs_v) / resistance);
    if (dur < min_dur) dur = min_dur;
    if (dur > max_dur) dur = max_dur;

    double end_val = start_val + (velocity * dur) * 0.5;
    if (snap_inc > 0.0) {
        end_val = gsap_snap_increment(end_val, snap_inc);
    }
    if (has_bounds) {
        if (min_bound > max_bound) { double t = min_bound; min_bound = max_bound; max_bound = t; }
        if (end_val < min_bound) end_val = min_bound;
        if (end_val > max_bound) end_val = max_bound;
    }

    out->start_val = start_val;
    out->velocity = velocity;
    out->resistance = resistance;
    out->min_bound = min_bound;
    out->max_bound = max_bound;
    out->overshoot_tol = 0.0;
    out->snap_inc = snap_inc;
    out->duration = dur;
    out->end_val = end_val;
    out->has_bounds = has_bounds;
    out->has_snap = (snap_inc > 0.0) ? 1 : 0;
}

double gsap_inertia_eval(const gsap_inertia_plan_t *plan, double t) {
    if (!plan) return 0.0;
    if (!gsap_is_finite(t) || t <= 0.0) return plan->start_val;
    if (t >= plan->duration || plan->duration <= 1e-9) return plan->end_val;
    double u = t / plan->duration;
    double u2 = u * u;
    double u3 = u2 * u;
    double h00 = 2.0 * u3 - 3.0 * u2 + 1.0;
    double h10 = u3 - 2.0 * u2 + u;
    double h01 = -2.0 * u3 + 3.0 * u2;
    double m0 = plan->velocity * plan->duration;
    double delta = plan->end_val - plan->start_val;
    double max_m = gsap_fabs(delta) * 2.5 + 1.0;
    if (m0 > max_m) m0 = max_m;
    if (m0 < -max_m) m0 = -max_m;
    return h00 * plan->start_val + h10 * m0 + h01 * plan->end_val;
}

/* ---- Extended Eases: ExpoScaleEase, CustomBounce, CustomWiggle ---- */

double gsap_ease_expo_scale(double start_scale, double end_scale, double p) {
    p = gsap_clamp01(gsap_safe_f64(p, 0.0));
    if (p <= 0.0) return 0.0;
    if (p >= 1.0) return 1.0;
    start_scale = gsap_safe_f64(start_scale, 1.0);
    end_scale   = gsap_safe_f64(end_scale, 2.0);
    if (start_scale <= 1e-6 || end_scale <= 1e-6 || gsap_fabs(start_scale - end_scale) < 1e-9) {
        return p;
    }
    double r = end_scale / start_scale;
    double val = start_scale * gsap_exp(p * gsap_log(r));
    return (val - start_scale) / (end_scale - start_scale);
}

double gsap_ease_custom_bounce(double strength, double p) {
    p = gsap_clamp01(gsap_safe_f64(p, 0.0));
    if (p <= 0.0) return 0.0;
    if (p >= 1.0) return 1.0;
    double s = gsap_util_clamp(0.1, 0.99, gsap_safe_f64(strength, 0.7));
    /* First drop + geometric decaying bounces */
    double t_first = 1.0 / (1.0 + (2.0 * s) / (1.0 - s));
    if (t_first < 0.12) t_first = 0.12;
    if (p < t_first) {
        double u = p / t_first;
        return u * u;
    }
    double t_start = t_first;
    double amp = s * s;
    double dur = t_first * 2.0 * s;
    for (int b = 0; b < 14; b++) {
        if (dur < 1e-4) break;
        if (p <= t_start + dur || b == 13) {
            double mid = t_start + 0.5 * dur;
            double u = (p - mid) / (0.5 * dur);
            return 1.0 - amp * (1.0 - u * u);
        }
        t_start += dur;
        amp *= s * s;
        dur *= s;
    }
    return 1.0;
}

double gsap_ease_custom_bounce_squash(double strength, double squash, double p) {
    double sq = gsap_util_clamp(0.0, 10.0, gsap_safe_f64(squash, 2.0));
    if (sq <= 0.0) return 0.0;
    p = gsap_clamp01(gsap_safe_f64(p, 0.0));
    if (p <= 0.0 || p >= 1.0) return 0.0;
    double y = gsap_ease_custom_bounce(strength, p);
    /* Squash parameter controls both impact threshold width and peak intensity */
    double width = 0.04 + 0.04 * sq;
    if (width > 0.45) width = 0.45;
    double thresh = 1.0 - width;
    double impact = (y > thresh) ? ((y - thresh) / width) : 0.0;
    double scale = sq / (sq + 1.0);
    return gsap_clamp01(impact * impact * (1.0 - p * 0.85) * (0.5 + scale));
}

double gsap_ease_custom_wiggle(double wiggles, uint32_t wiggle_type, double p) {
    p = gsap_clamp01(gsap_safe_f64(p, 0.0));
    if (p <= 0.0 || p >= 1.0) return 0.0;
    double w = gsap_safe_f64(wiggles, 10.0);
    if (w < 1.0) w = 1.0;
    double env = 1.0;
    if (wiggle_type == 0u) {
        env = (1.0 - p) * (1.0 - p);
    } else if (wiggle_type == 1u) {
        env = gsap_sin(p * GSAP_PI);
    } else if (wiggle_type == 2u) {
        env = (p < 0.2) ? (-p * 5.0) : ((1.0 - p) / 0.8);
    } else {
        env = 1.0;
    }
    return gsap_sin(p * w * GSAP_TWO_PI) * env;
}

/* ---- ScrollSmoother Exponential Spring ---- */

double gsap_smooth_scroll_step(double current, double target, double smooth_sec, double dt) {
    current    = gsap_safe_f64(current, 0.0);
    target     = gsap_safe_f64(target, 0.0);
    smooth_sec = gsap_safe_f64(smooth_sec, 0.0);
    dt         = gsap_safe_f64(dt, 0.0);
    if (smooth_sec <= 1e-4) return target;
    if (dt <= 0.0) return current;
    double alpha = 1.0 - gsap_exp(-dt / (smooth_sec * 0.2));
    double next = current + (target - current) * alpha;
    if (gsap_fabs(target - next) < 0.05) return target;
    return next;
}

/* ---- ScrambleText ---- */

uint32_t gsap_scramble_reveal_count(uint32_t text_len, double progress, double reveal_delay, int right_to_left) {
    (void)right_to_left;
    if (text_len == 0u) return 0u;
    double p = gsap_clamp01(gsap_safe_f64(progress, 0.0));
    double rd = gsap_clamp01(gsap_safe_f64(reveal_delay, 0.0));
    if (p <= rd) return 0u;
    double norm = (1.0 - rd > 1e-9) ? ((p - rd) / (1.0 - rd)) : 1.0;
    double raw = gsap_floor(norm * (double)text_len + 1e-9);
    if (raw <= 0.0) return 0u;
    if (raw >= (double)text_len) return text_len;
    uint32_t count = (uint32_t)raw;
    return gsap_v_clamp_u32(count, 0u, text_len);
}

/* ---- Core GSAP Utils ---- */

double gsap_util_clamp(double lo, double hi, double v) {
    lo = gsap_safe_f64(lo, 0.0);
    hi = gsap_safe_f64(hi, 0.0);
    v  = gsap_safe_f64(v, lo);
    if (lo > hi) { double t = lo; lo = hi; hi = t; }
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

double gsap_util_normalize(double lo, double hi, double v) {
    lo = gsap_safe_f64(lo, 0.0);
    hi = gsap_safe_f64(hi, 0.0);
    v  = gsap_safe_f64(v, lo);
    double span = hi - lo;
    if (gsap_fabs(span) < 1e-12) return 0.0;
    return (v - lo) / span;
}

double gsap_util_map_range(double in_lo, double in_hi, double out_lo, double out_hi, double v) {
    out_lo = gsap_safe_f64(out_lo, 0.0);
    out_hi = gsap_safe_f64(out_hi, 0.0);
    double n = gsap_util_normalize(in_lo, in_hi, v);
    return out_lo + n * (out_hi - out_lo);
}

double gsap_util_wrap(double lo, double hi, double v) {
    lo = gsap_safe_f64(lo, 0.0);
    hi = gsap_safe_f64(hi, 0.0);
    v  = gsap_safe_f64(v, lo);
    double span = hi - lo;
    if (span <= 1e-12) return lo;
    double m = gsap_fmod(v - lo, span);
    if (m < 0.0) m += span;
    return lo + m;
}

double gsap_util_wrap_yoyo(double lo, double hi, double v) {
    lo = gsap_safe_f64(lo, 0.0);
    hi = gsap_safe_f64(hi, 0.0);
    v  = gsap_safe_f64(v, lo);
    double span = hi - lo;
    if (span <= 1e-12) return lo;
    double two = span * 2.0;
    double m = gsap_fmod(v - lo, two);
    if (m < 0.0) m += two;
    return (m <= span) ? (lo + m) : (hi - (m - span));
}

double gsap_util_interpolate(double a, double b, double p) {
    a = gsap_safe_f64(a, 0.0);
    b = gsap_safe_f64(b, 0.0);
    p = gsap_safe_f64(p, 0.0);
    return a + (b - a) * p;
}

/* ---- Analytical Damped Harmonic Spring Physics ---- */

static inline double spring_clamp_f64(double v, double lo, double hi, double fb) {
    v = gsap_safe_f64(v, fb);
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

void gsap_spring_eval(
    double t,
    double stiffness,
    double damping,
    double mass,
    double initial_velocity,
    double *out_val,
    double *out_vel
) {
    double k  = spring_clamp_f64(stiffness, 1.0, 100000.0, 180.0);
    double c  = spring_clamp_f64(damping,   0.1, 10000.0,  22.0);
    double m  = spring_clamp_f64(mass,      0.05, 1000.0,  1.0);
    double v0 = spring_clamp_f64(initial_velocity, -1000.0, 1000.0, 0.0);
    t = gsap_safe_f64(t, 0.0);

    if (t <= 0.0) {
        if (out_val) *out_val = 0.0;
        if (out_vel) *out_vel = v0;
        return;
    }

    double w0   = gsap_sqrt(k / m);
    double zeta = c / (2.0 * gsap_sqrt(k * m));
    double u, du;

    if (zeta < 1.0 - 1e-6) {
        /* Underdamped: smooth damped oscillation */
        double alpha = zeta * w0;
        double wd    = w0 * gsap_sqrt(1.0 - zeta * zeta);
        double A     = -1.0;
        double B     = (v0 - alpha) / wd;
        double env   = gsap_exp(-alpha * t);
        double cs    = gsap_cos(wd * t);
        double sn    = gsap_sin(wd * t);
        u  = env * (A * cs + B * sn);
        du = env * ((wd * B - alpha * A) * cs - (wd * A + alpha * B) * sn);
    } else if (zeta <= 1.0 + 1e-6) {
        /* Critically damped: fastest non-oscillatory settling */
        double A   = -1.0;
        double B   = v0 - w0;
        double env = gsap_exp(-w0 * t);
        u  = env * (A + B * t);
        du = env * (B - w0 * (A + B * t));
    } else {
        /* Overdamped: two real negative exponential roots */
        double s  = w0 * gsap_sqrt(zeta * zeta - 1.0);
        /* Numerically stable slower root r1 = -w0 / (zeta + sqrt(zeta^2 - 1)) */
        double r1 = -w0 / (zeta + gsap_sqrt(zeta * zeta - 1.0));
        double r2 = -zeta * w0 - s;
        double c1 = (v0 + r2) / (2.0 * s);
        double c2 = -1.0 - c1;
        double e1 = gsap_exp(r1 * t);
        double e2 = gsap_exp(r2 * t);
        u  = c1 * e1 + c2 * e2;
        du = c1 * r1 * e1 + c2 * r2 * e2;
    }

    if (out_val) *out_val = 1.0 + u;
    if (out_vel) *out_vel = du;
}

double gsap_spring_settle_time(
    double stiffness,
    double damping,
    double mass,
    double initial_velocity,
    double precision
) {
    double k   = spring_clamp_f64(stiffness, 1.0, 100000.0, 180.0);
    double c   = spring_clamp_f64(damping,   0.1, 10000.0,  22.0);
    double m   = spring_clamp_f64(mass,      0.05, 1000.0,  1.0);
    double v0  = spring_clamp_f64(initial_velocity, -1000.0, 1000.0, 0.0);
    double eps = spring_clamp_f64(precision, 1e-6, 0.1, 1e-3);

    double w0   = gsap_sqrt(k / m);
    double zeta = c / (2.0 * gsap_sqrt(k * m));
    double dur;

    if (zeta < 1.0 - 1e-6) {
        double alpha = zeta * w0;
        double wd    = w0 * gsap_sqrt(1.0 - zeta * zeta);
        double B     = (v0 - alpha) / wd;
        double amp   = gsap_sqrt(1.0 + B * B);
        if (amp < 1.0) amp = 1.0;
        dur = gsap_log(amp / eps) / (alpha > 1e-6 ? alpha : 1e-6);
    } else if (zeta <= 1.0 + 1e-6) {
        double amp = 1.0 + gsap_fabs(v0 - w0) / w0;
        dur = (gsap_log(amp / eps) + 2.5) / w0;
    } else {
        double sq = gsap_sqrt(zeta * zeta - 1.0);
        double s  = w0 * sq;
        double r1_mag = w0 / (zeta + sq);
        double r2 = -zeta * w0 - s;
        double c1 = gsap_fabs((v0 + r2) / (2.0 * s));
        double amp = (c1 > 1.0) ? c1 : 1.0;
        dur = gsap_log(amp / eps) / (r1_mag > 1e-6 ? r1_mag : 1e-6);
    }

    if (!gsap_is_finite(dur) || dur < 0.05) return 0.05;
    if (dur > 12.0) return 12.0;
    return dur;
}

double gsap_ease_spring(double stiffness, double damping, double p) {
    if (!gsap_is_finite(p) || p <= 0.0) return 0.0;
    if (p >= 1.0) return 1.0;
    double k = (gsap_is_finite(stiffness) && stiffness > 0.0) ? stiffness : 180.0;
    double c = (gsap_is_finite(damping) && damping > 0.0) ? damping : 22.0;
    double dur = gsap_spring_settle_time(k, c, 1.0, 0.0, 1e-3);
    double val = 0.0;
    gsap_spring_eval(p * dur, k, c, 1.0, 0.0, &val, NULL);
    return val;
}

