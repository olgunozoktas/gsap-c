#include "../include/gsap_ease.h"
#include "../include/gsap_extended.h"
#include "../include/gsap_morphsvg.h"
#include "../include/gsap_math.h"
#include "../include/gsap_verified.h"

void gsap_ease_registry_init(gsap_ease_registry_t *reg) {
    if (!reg) return;
    reg->custom_count = 0;
    for (uint32_t i = 0; i < GSAP_MAX_CUSTOM_EASES; i++) {
        reg->custom[i].used = 0;
        reg->custom[i].seg_count = 0;
    }
}

static inline double cubic_eval(double a, double b, double c, double d, double t) {
    double u = 1.0 - t;
    return u * u * u * a
         + 3.0 * u * u * t * b
         + 3.0 * u * t * t * c
         + t * t * t * d;
}

static inline double cubic_deriv(double a, double b, double c, double d, double t) {
    double u = 1.0 - t;
    return 3.0 * u * u * (b - a)
         + 6.0 * u * t * (c - b)
         + 3.0 * t * t * (d - c);
}

static double custom_ease_solve_exact(const gsap_custom_ease_t *ce, double x) {
    if (x <= 0.0) return ce->segs[0].y0;
    if (x >= 1.0) return ce->segs[ce->seg_count - 1].y3;

    /* Find segment containing x */
    const gsap_cubic_seg_t *seg = &ce->segs[ce->seg_count - 1];
    for (uint32_t i = 0; i < ce->seg_count; i++) {
        if (x <= ce->segs[i].x3 || i == ce->seg_count - 1) {
            seg = &ce->segs[i];
            break;
        }
    }

    double dx = seg->x3 - seg->x0;
    double t = (dx > 1e-9) ? gsap_clamp01((x - seg->x0) / dx) : 0.5;

    /* Newton-Raphson refinement */
    for (int iter = 0; iter < 6; iter++) {
        double cx = cubic_eval(seg->x0, seg->x1, seg->x2, seg->x3, t) - x;
        if (gsap_fabs(cx) < 1e-7) break;
        double d = cubic_deriv(seg->x0, seg->x1, seg->x2, seg->x3, t);
        if (gsap_fabs(d) < 1e-7) break;
        t = gsap_clamp01(t - cx / d);
    }

    /* Bisection fallback if Newton missed */
    double err = cubic_eval(seg->x0, seg->x1, seg->x2, seg->x3, t) - x;
    if (gsap_fabs(err) > 1e-5) {
        double lo = 0.0, hi = 1.0;
        for (int iter = 0; iter < 16; iter++) {
            t = 0.5 * (lo + hi);
            double cx = cubic_eval(seg->x0, seg->x1, seg->x2, seg->x3, t);
            if (cx < x) lo = t;
            else hi = t;
        }
    }

    return cubic_eval(seg->y0, seg->y1, seg->y2, seg->y3, t);
}

uint32_t gsap_ease_register_cubic(
    gsap_ease_registry_t *reg,
    const double *points,
    uint32_t seg_count
) {
    if (!reg || !points || seg_count == 0 || seg_count > GSAP_MAX_BEZIER_SEGMENTS) {
        return 0;
    }
    if (reg->custom_count >= GSAP_MAX_CUSTOM_EASES) {
        return 0;
    }
    for (uint32_t i = 0; i < seg_count * 8u; i++) {
        if (!gsap_is_finite(points[i])) return 0;
    }
    uint32_t idx = reg->custom_count++;
    gsap_custom_ease_t *ce = &reg->custom[idx];
    ce->used = 1;
    ce->seg_count = seg_count;
    for (uint32_t i = 0; i < seg_count; i++) {
        const double *p = points + (i * 8);
        ce->segs[i].x0 = p[0]; ce->segs[i].y0 = p[1];
        ce->segs[i].x1 = p[2]; ce->segs[i].y1 = p[3];
        ce->segs[i].x2 = p[4]; ce->segs[i].y2 = p[5];
        ce->segs[i].x3 = p[6]; ce->segs[i].y3 = p[7];
    }
    /* Precompute 257-entry LUT for O(1) interpolated evaluation in hot loop */
    for (uint32_t i = 0; i <= GSAP_EASE_LUT_SIZE; i++) {
        double x = (double)i / (double)GSAP_EASE_LUT_SIZE;
        ce->lut_y[i] = custom_ease_solve_exact(ce, x);
    }
    return GSAP_EASE_CUSTOM_BASE + idx;
}

uint32_t gsap_ease_register_lut(
    gsap_ease_registry_t *reg,
    const double *lut_257
) {
    if (!reg || !lut_257 || reg->custom_count >= GSAP_MAX_CUSTOM_EASES) {
        return 0;
    }
    for (uint32_t i = 0; i <= GSAP_EASE_LUT_SIZE; i++) {
        if (!gsap_is_finite(lut_257[i])) return 0;
    }
    uint32_t idx = reg->custom_count++;
    gsap_custom_ease_t *ce = &reg->custom[idx];
    ce->used = 1;
    ce->seg_count = 0;
    for (uint32_t i = 0; i <= GSAP_EASE_LUT_SIZE; i++) {
        ce->lut_y[i] = lut_257[i];
    }
    return GSAP_EASE_CUSTOM_BASE + idx;
}

uint32_t gsap_ease_register_svg(
    gsap_ease_registry_t *reg,
    const char *svg_path
) {
    if (!reg || !svg_path) return 0;
    double pts[GSAP_MAX_BEZIER_SEGMENTS * 8];
    uint8_t closed = 0;
    uint32_t seg_count = gsap_morph_parse_svg(svg_path, pts, GSAP_MAX_BEZIER_SEGMENTS, &closed);
    if (seg_count == 0u) return 0u;
    return gsap_ease_register_cubic(reg, pts, seg_count);
}

uint32_t gsap_ease_update_lut(
    gsap_ease_registry_t *reg,
    uint32_t existing_id,
    const double *lut_257
) {
    if (!reg || !lut_257) return 0u;
    for (uint32_t i = 0; i <= GSAP_EASE_LUT_SIZE; i++) {
        if (!gsap_is_finite(lut_257[i])) return 0u;
    }
    if (existing_id >= GSAP_EASE_CUSTOM_BASE) {
        uint32_t idx = existing_id - GSAP_EASE_CUSTOM_BASE;
        if (idx < reg->custom_count && reg->custom[idx].used) {
            gsap_custom_ease_t *ce = &reg->custom[idx];
            ce->seg_count = 0u;
            for (uint32_t i = 0; i <= GSAP_EASE_LUT_SIZE; i++) {
                ce->lut_y[i] = lut_257[i];
            }
            return existing_id;
        }
    }
    return gsap_ease_register_lut(reg, lut_257);
}

uint32_t gsap_ease_update_svg(
    gsap_ease_registry_t *reg,
    uint32_t existing_id,
    const char *svg_path
) {
    if (!reg || !svg_path) return 0u;
    double pts[GSAP_MAX_BEZIER_SEGMENTS * 8];
    uint8_t closed = 0;
    uint32_t seg_count = gsap_morph_parse_svg(svg_path, pts, GSAP_MAX_BEZIER_SEGMENTS, &closed);
    if (seg_count == 0u || seg_count > GSAP_MAX_BEZIER_SEGMENTS) return 0u;
    for (uint32_t i = 0; i < seg_count * 8u; i++) {
        if (!gsap_is_finite(pts[i])) return 0u;
    }
    if (existing_id >= GSAP_EASE_CUSTOM_BASE) {
        uint32_t idx = existing_id - GSAP_EASE_CUSTOM_BASE;
        if (idx < reg->custom_count && reg->custom[idx].used) {
            gsap_custom_ease_t *ce = &reg->custom[idx];
            ce->seg_count = seg_count;
            for (uint32_t i = 0; i < seg_count; i++) {
                const double *p = pts + (i * 8u);
                ce->segs[i].x0 = p[0]; ce->segs[i].y0 = p[1];
                ce->segs[i].x1 = p[2]; ce->segs[i].y1 = p[3];
                ce->segs[i].x2 = p[4]; ce->segs[i].y2 = p[5];
                ce->segs[i].x3 = p[6]; ce->segs[i].y3 = p[7];
            }
            for (uint32_t i = 0; i <= GSAP_EASE_LUT_SIZE; i++) {
                double x = (double)i / (double)GSAP_EASE_LUT_SIZE;
                ce->lut_y[i] = custom_ease_solve_exact(ce, x);
            }
            return existing_id;
        }
    }
    return gsap_ease_register_cubic(reg, pts, seg_count);
}

/* Exact GSAP 3 ease helpers (matched 1-to-1 with ref/gsap/src/gsap-core.js) */

static inline double ease_bounce_out(double p) {
    const double n = 7.5625;
    const double c = 2.75;
    const double n1 = 1.0 / c;
    const double n2 = 2.0 * n1;
    const double n3 = 2.5 * n1;
    if (p < n1) {
        return n * p * p;
    } else if (p < n2) {
        double q = p - 1.5 / c;
        return n * q * q + 0.75;
    } else if (p < n3) {
        double q = p - 2.25 / c;
        return n * q * q + 0.9375;
    } else {
        double q = p - 2.625 / c;
        return n * q * q + 0.984375;
    }
}

static inline double ease_expo_in(double p) {
    double p2 = p * p;
    double p6 = p2 * p2 * p2;
    return gsap_exp(6.93147180559945309417 * (p - 1.0)) * p + p6 * (1.0 - p);
}

static inline double ease_circ_in(double p) {
    return -(gsap_sqrt(1.0 - p * p) - 1.0);
}

static inline double ease_sine_in(double p) {
    return (p == 1.0) ? 1.0 : -gsap_cos(p * GSAP_HALF_PI) + 1.0;
}

static inline double ease_back_out(double p, double overshoot) {
    if (p == 0.0) return 0.0;
    double q = p - 1.0;
    return q * q * ((overshoot + 1.0) * q + overshoot) + 1.0;
}

static inline double ease_elastic_out(double p, double amp, double period) {
    if (p >= 1.0) return 1.0;
    if (p <= 0.0) return 0.0;
    double p1 = (amp >= 1.0) ? amp : 1.0;
    double p2 = period / ((amp < 1.0 && amp > 0.0) ? amp : 1.0);
    double inv_p2 = GSAP_TWO_PI / p2;
    double p3 = (p1 > 1.0) ? ((p2 / GSAP_TWO_PI) * gsap_asin(1.0 / p1)) : (0.25 * p2);
    return p1 * gsap_exp(-6.93147180559945309417 * p) * gsap_sin((p - p3) * inv_p2) + 1.0;
}

static inline double ease_slow_eval(double p, double p1, double p2, int yoyo_mode) {
    double ratio = (gsap_is_finite(p1) && p1 > 0.0 && p1 <= 1.0) ? p1 : 0.7;
    double power = (ratio >= 1.0) ? 0.0 : ((gsap_is_finite(p2) && p2 >= 0.0) ? p2 : 0.7);
    if (power == 0.0 && !yoyo_mode) return p;
    double p1_edge = (1.0 - ratio) * 0.5;
    double p3_edge = 1.0 - p1_edge;
    double r = p + (0.5 - p) * power;
    if (p < p1_edge) {
        double q = 1.0 - (p / p1_edge);
        return yoyo_mode ? (1.0 - q * q) : (r - q * q * q * q * r);
    } else if (p > p3_edge) {
        double q = (p - p3_edge) / p1_edge;
        return yoyo_mode ? (p >= 1.0 ? 0.0 : (1.0 - q * q)) : (r + (p - r) * q * q * q * q);
    }
    return yoyo_mode ? 1.0 : r;
}

double gsap_ease_eval(
    const gsap_ease_registry_t *reg,
    uint32_t ease_id,
    double p,
    double p1,
    double p2
) {
    if (!gsap_is_finite(p)) return 0.0;

    /* Evaluate custom eases BEFORE clamping endpoints so y(0)!=0 / y(1)!=1 curves work! */
    if (ease_id >= GSAP_EASE_CUSTOM_BASE) {
        double cp = gsap_clamp01(p);
        if (!reg) return cp;
        uint32_t idx = ease_id - GSAP_EASE_CUSTOM_BASE;
        if (idx >= reg->custom_count || !reg->custom[idx].used) return cp;
        const gsap_custom_ease_t *ce = &reg->custom[idx];
        double scaled = cp * (double)GSAP_EASE_LUT_SIZE;
        uint32_t i = gsap_v_lut_index((uint32_t)scaled, GSAP_EASE_LUT_SIZE);
        if (i >= GSAP_EASE_LUT_SIZE) return ce->lut_y[GSAP_EASE_LUT_SIZE];
        double frac = scaled - (double)i;
        return ce->lut_y[i] + (ce->lut_y[i + 1] - ce->lut_y[i]) * frac;
    }

    if (ease_id == GSAP_EASE_SLOW_YOYO) {
        return ease_slow_eval(gsap_clamp01(p), p1, p2, 1);
    }
    if (ease_id == GSAP_EASE_CUSTOM_WIGGLE) {
        uint32_t wt = (gsap_is_finite(p2) && p2 >= 0.0 && p2 <= 3.0) ? (uint32_t)p2 : 0u;
        return gsap_ease_custom_wiggle(p1, wt, p);
    }
    if (ease_id == GSAP_EASE_CUSTOM_BOUNCE_SQUASH) {
        return gsap_ease_custom_bounce_squash(p1, p2, p);
    }
    if (ease_id == GSAP_EASE_STEPS && gsap_is_finite(p2) && p2 > 0.5) {
        double steps = (gsap_is_finite(p1) && p1 >= 1.0) ? p1 : 1.0;
        double cp = gsap_clamp01(p);
        double max_p = 1.0 - 1e-8;
        if (cp > max_p) cp = max_p;
        return (gsap_floor(steps * cp) + 1.0) / steps;
    }

    if (p <= 0.0) return 0.0;
    if (p >= 1.0) return 1.0;

    switch (ease_id) {
        case GSAP_EASE_NONE:
            return p;

        /* Power1 (Quad) */
        case GSAP_EASE_POWER1_IN:
            return p * p;
        case GSAP_EASE_POWER1_OUT: {
            double u = 1.0 - p;
            return 1.0 - u * u;
        }
        case GSAP_EASE_POWER1_INOUT:
            if (p < 0.5) { double q = p * 2.0; return 0.5 * q * q; }
            else { double u = (1.0 - p) * 2.0; return 1.0 - 0.5 * u * u; }

        /* Power2 (Cubic) */
        case GSAP_EASE_POWER2_IN:
            return p * p * p;
        case GSAP_EASE_POWER2_OUT: {
            double u = 1.0 - p;
            return 1.0 - u * u * u;
        }
        case GSAP_EASE_POWER2_INOUT:
            if (p < 0.5) { double q = p * 2.0; return 0.5 * q * q * q; }
            else { double u = (1.0 - p) * 2.0; return 1.0 - 0.5 * u * u * u; }

        /* Power3 (Quart) */
        case GSAP_EASE_POWER3_IN: {
            double p2v = p * p;
            return p2v * p2v;
        }
        case GSAP_EASE_POWER3_OUT: {
            double u = 1.0 - p; double u2 = u * u;
            return 1.0 - u2 * u2;
        }
        case GSAP_EASE_POWER3_INOUT:
            if (p < 0.5) { double q = p * 2.0; double q2 = q * q; return 0.5 * q2 * q2; }
            else { double u = (1.0 - p) * 2.0; double u2 = u * u; return 1.0 - 0.5 * u2 * u2; }

        /* Power4 (Quint) */
        case GSAP_EASE_POWER4_IN: {
            double p2v = p * p;
            return p2v * p2v * p;
        }
        case GSAP_EASE_POWER4_OUT: {
            double u = 1.0 - p; double u2 = u * u;
            return 1.0 - u2 * u2 * u;
        }
        case GSAP_EASE_POWER4_INOUT:
            if (p < 0.5) { double q = p * 2.0; double q2 = q * q; return 0.5 * q2 * q2 * q; }
            else { double u = (1.0 - p) * 2.0; double u2 = u * u; return 1.0 - 0.5 * u2 * u2 * u; }

        /* Sine */
        case GSAP_EASE_SINE_IN:
            return ease_sine_in(p);
        case GSAP_EASE_SINE_OUT:
            return 1.0 - ease_sine_in(1.0 - p);
        case GSAP_EASE_SINE_INOUT:
            return (p < 0.5) ? 0.5 * ease_sine_in(p * 2.0)
                             : 1.0 - 0.5 * ease_sine_in((1.0 - p) * 2.0);

        /* Expo */
        case GSAP_EASE_EXPO_IN:
            return ease_expo_in(p);
        case GSAP_EASE_EXPO_OUT:
            return 1.0 - ease_expo_in(1.0 - p);
        case GSAP_EASE_EXPO_INOUT:
            return (p < 0.5) ? 0.5 * ease_expo_in(p * 2.0)
                             : 1.0 - 0.5 * ease_expo_in((1.0 - p) * 2.0);

        /* Circ */
        case GSAP_EASE_CIRC_IN:
            return ease_circ_in(p);
        case GSAP_EASE_CIRC_OUT:
            return 1.0 - ease_circ_in(1.0 - p);
        case GSAP_EASE_CIRC_INOUT:
            return (p < 0.5) ? 0.5 * ease_circ_in(p * 2.0)
                             : 1.0 - 0.5 * ease_circ_in((1.0 - p) * 2.0);

        /* Back */
        case GSAP_EASE_BACK_IN: {
            double ov = (gsap_is_finite(p1) && p1 > 0.0) ? p1 : 1.70158;
            return 1.0 - ease_back_out(1.0 - p, ov);
        }
        case GSAP_EASE_BACK_OUT: {
            double ov = (gsap_is_finite(p1) && p1 > 0.0) ? p1 : 1.70158;
            return ease_back_out(p, ov);
        }
        case GSAP_EASE_BACK_INOUT: {
            double ov = (gsap_is_finite(p1) && p1 > 0.0) ? p1 : 1.70158;
            return (p < 0.5) ? 0.5 * (1.0 - ease_back_out(1.0 - p * 2.0, ov))
                             : 0.5 + 0.5 * ease_back_out((p - 0.5) * 2.0, ov);
        }

        /* Elastic */
        case GSAP_EASE_ELASTIC_IN: {
            double amp = (gsap_is_finite(p1) && p1 > 0.0) ? p1 : 1.0;
            double per = (gsap_is_finite(p2) && p2 > 0.0) ? p2 : 0.3;
            return 1.0 - ease_elastic_out(1.0 - p, amp, per);
        }
        case GSAP_EASE_ELASTIC_OUT: {
            double amp = (gsap_is_finite(p1) && p1 > 0.0) ? p1 : 1.0;
            double per = (gsap_is_finite(p2) && p2 > 0.0) ? p2 : 0.3;
            return ease_elastic_out(p, amp, per);
        }
        case GSAP_EASE_ELASTIC_INOUT: {
            double amp = (gsap_is_finite(p1) && p1 > 0.0) ? p1 : 1.0;
            double per = (gsap_is_finite(p2) && p2 > 0.0) ? p2 : 0.45;
            return (p < 0.5) ? 0.5 * (1.0 - ease_elastic_out(1.0 - p * 2.0, amp, per))
                             : 0.5 + 0.5 * ease_elastic_out((p - 0.5) * 2.0, amp, per);
        }

        /* Bounce */
        case GSAP_EASE_BOUNCE_IN:
            return 1.0 - ease_bounce_out(1.0 - p);
        case GSAP_EASE_BOUNCE_OUT:
            return ease_bounce_out(p);
        case GSAP_EASE_BOUNCE_INOUT:
            return (p < 0.5) ? 0.5 * (1.0 - ease_bounce_out(1.0 - p * 2.0))
                             : 0.5 + 0.5 * ease_bounce_out((p - 0.5) * 2.0);

        /* SteppedEase */
        case GSAP_EASE_STEPS: {
            double steps = (gsap_is_finite(p1) && p1 >= 1.0) ? p1 : 1.0;
            int immediate = (gsap_is_finite(p2) && p2 > 0.5) ? 1 : 0;
            double s2 = steps + (immediate ? 0.0 : 1.0);
            double max_p = 1.0 - 1e-8;
            double cp = (p > max_p) ? max_p : p;
            return (gsap_floor(s2 * cp) + (immediate ? 1.0 : 0.0)) / steps;
        }

        /* SlowMo */
        case GSAP_EASE_SLOW:
            return ease_slow_eval(p, p1, p2, 0);

        /* RoughEase */
        case GSAP_EASE_ROUGH: {
            double strength = (gsap_is_finite(p1) && p1 > 0.0) ? p1 : 1.0;
            double pts = (gsap_is_finite(p2) && p2 >= 2.0) ? p2 : 20.0;
            double wave = gsap_sin(p * pts * GSAP_PI) * 0.15 * strength * (1.0 - gsap_fabs(2.0 * p - 1.0));
            return gsap_clamp01(p + wave);
        }

        /* Extended Built-in Eases */
        case GSAP_EASE_EXPO_SCALE:
            return gsap_ease_expo_scale(p1, p2, p);
        case GSAP_EASE_CUSTOM_BOUNCE:
            return gsap_ease_custom_bounce(p1, p);
        case GSAP_EASE_SPRING:
            return gsap_ease_spring(p1, p2, p);

        default:
            return p;
    }
}
