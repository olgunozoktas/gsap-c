#include "../include/gsap_plugins.h"
#include "../include/gsap_math.h"
#include "../include/gsap_verified.h"

/* ---- Physics2D (Official GSAP 30Hz friction model + precomputed damping) ---- */

void gsap_physics2d_init(
    gsap_physics2d_t *p,
    double start_x, double start_y,
    double velocity, double angle_deg,
    double acceleration, double accel_angle_deg,
    double gravity, double friction
) {
    if (!p) return;
    start_x         = gsap_safe_f64(start_x, 0.0);
    start_y         = gsap_safe_f64(start_y, 0.0);
    velocity        = gsap_safe_f64(velocity, 0.0);
    angle_deg       = gsap_safe_f64(angle_deg, 0.0);
    acceleration    = gsap_safe_f64(acceleration, 0.0);
    accel_angle_deg = gsap_safe_f64(accel_angle_deg, angle_deg);
    gravity         = gsap_safe_f64(gravity, 0.0);
    friction        = gsap_safe_f64(friction, 0.0);

    double rad = angle_deg * GSAP_DEG2RAD;
    double arad = accel_angle_deg * GSAP_DEG2RAD;
    p->velocity = velocity;
    p->angle_deg = angle_deg;
    p->acceleration = acceleration;
    p->accel_angle_deg = accel_angle_deg;
    p->gravity = gravity;
    p->friction = friction;
    p->start_x = start_x;
    p->start_y = start_y;
    p->vx = gsap_cos(rad) * velocity;
    p->vy = gsap_sin(rad) * velocity;
    p->ax = gsap_cos(arad) * acceleration;
    p->ay = gsap_sin(arad) * acceleration + gravity;

    /* Precompute exact 30Hz geometric damping matching Official GSAP Physics2DPlugin (sps=30) */
    if (friction > 0.0 && friction < 1.0) {
        double k = -gsap_log(1.0 - friction) * 30.0;
        if (k > 1e-12 && gsap_is_finite(k)) {
            p->damp_k = k;
            p->inv_damp_k = (1.0 - friction) / (friction * 30.0);
        } else {
            p->damp_k = 0.0;
            p->inv_damp_k = 0.0;
        }
    } else {
        p->damp_k = 0.0;
        p->inv_damp_k = 0.0;
    }
}

void gsap_physics2d_eval(const gsap_physics2d_t *p, double t, double *out_x, double *out_y) {
    if (!p || !out_x || !out_y) return;
    if (!gsap_is_finite(t) || t <= 0.0) {
        *out_x = p->start_x;
        *out_y = p->start_y;
        return;
    }
    if (p->damp_k > 0.0) {
        double e = gsap_exp(-p->damp_k * t);
        double damp = (1.0 - e) * p->inv_damp_k;
        double adamp = (t - damp) * p->inv_damp_k;
        *out_x = p->start_x + p->vx * damp + p->ax * adamp;
        *out_y = p->start_y + p->vy * damp + p->ay * adamp;
    } else {
        double half_t2 = 0.5 * t * t;
        *out_x = p->start_x + p->vx * t + p->ax * half_t2;
        *out_y = p->start_y + p->vy * t + p->ay * half_t2;
    }
}

/* ---- MotionPath (O(1) Uniform-Progress Arc-Length LUT + AutoRotate) ---- */

static inline double mp_cubic(double a, double b, double c, double d, double t) {
    double u = 1.0 - t;
    return u * u * u * a + 3.0 * u * u * t * b + 3.0 * u * t * t * c + t * t * t * d;
}

static inline double mp_cubic_d(double a, double b, double c, double d, double t) {
    double u = 1.0 - t;
    return 3.0 * u * u * (b - a) + 6.0 * u * t * (c - b) + 3.0 * t * t * (d - c);
}

void gsap_motionpath_registry_init(gsap_motionpath_registry_t *reg) {
    if (!reg) return;
    reg->count = 0;
    for (uint32_t i = 0; i < GSAP_MAX_MOTION_PATHS; i++) {
        reg->paths[i].used = 0;
        reg->paths[i].seg_count = 0;
        reg->paths[i].total_length = 0.0;
    }
}

static void mp_sample_raw(const gsap_motionpath_t *mp, double u, double *ox, double *oy, double *dx, double *dy) {
    double cu = gsap_clamp01(u);
    double scaled = cu * (double)mp->seg_count;
    uint32_t seg = gsap_v_path_seg_index((uint32_t)scaled, mp->seg_count);
    double lt = scaled - (double)seg;
    if (cu >= 1.0) lt = 1.0;
    const gsap_cubic_seg_t *s = &mp->segs[seg];
    *ox = mp_cubic(s->x0, s->x1, s->x2, s->x3, lt);
    *oy = mp_cubic(s->y0, s->y1, s->y2, s->y3, lt);
    if (dx && dy) {
        *dx = mp_cubic_d(s->x0, s->x1, s->x2, s->x3, lt);
        *dy = mp_cubic_d(s->y0, s->y1, s->y2, s->y3, lt);
    }
}

uint32_t gsap_motionpath_register(
    gsap_motionpath_registry_t *reg,
    const double *cubic_points,
    uint32_t seg_count
) {
    if (!reg || !cubic_points || seg_count == 0 || seg_count > GSAP_MAX_PATH_SEGS) return 0;
    if (reg->count >= GSAP_MAX_MOTION_PATHS) return 0;
    for (uint32_t i = 0; i < seg_count * 8u; i++) {
        if (!gsap_is_finite(cubic_points[i])) return 0;
    }

    uint32_t id = reg->count++;
    gsap_motionpath_t *mp = &reg->paths[id];
    mp->used = 1;
    mp->seg_count = seg_count;
    for (uint32_t i = 0; i < seg_count; i++) {
        const double *p = cubic_points + i * 8;
        mp->segs[i].x0 = p[0]; mp->segs[i].y0 = p[1];
        mp->segs[i].x1 = p[2]; mp->segs[i].y1 = p[3];
        mp->segs[i].x2 = p[4]; mp->segs[i].y2 = p[5];
        mp->segs[i].x3 = p[6]; mp->segs[i].y3 = p[7];
    }

    /* Build cumulative arc-length LUT */
    double prev_x = 0.0, prev_y = 0.0;
    mp_sample_raw(mp, 0.0, &prev_x, &prev_y, NULL, NULL);
    mp->arc_lut[0] = 0.0;
    double accum = 0.0;
    for (uint32_t i = 1; i <= GSAP_PATH_ARC_SAMPLES; i++) {
        double u = (double)i / (double)GSAP_PATH_ARC_SAMPLES;
        double x, y;
        mp_sample_raw(mp, u, &x, &y, NULL, NULL);
        double ddx = x - prev_x;
        double ddy = y - prev_y;
        accum += gsap_sqrt(ddx * ddx + ddy * ddy);
        mp->arc_lut[i] = accum;
        prev_x = x;
        prev_y = y;
    }
    mp->total_length = accum;

    /* Invert arc_lut into uniform-progress u_lut for O(1) runtime evaluation */
    mp->u_lut[0] = 0.0;
    mp->u_lut[GSAP_PATH_ARC_SAMPLES] = 1.0;
    if (accum > 1e-9) {
        uint32_t k = 0;
        for (uint32_t i = 1; i < GSAP_PATH_ARC_SAMPLES; i++) {
            double target = ((double)i / (double)GSAP_PATH_ARC_SAMPLES) * accum;
            while (k + 1u < GSAP_PATH_ARC_SAMPLES && mp->arc_lut[k + 1u] < target) k++;
            double seg_len = mp->arc_lut[k + 1u] - mp->arc_lut[k];
            double frac = (seg_len > 1e-12) ? (target - mp->arc_lut[k]) / seg_len : 0.0;
            mp->u_lut[i] = ((double)k + frac) / (double)GSAP_PATH_ARC_SAMPLES;
        }
    } else {
        for (uint32_t i = 1; i < GSAP_PATH_ARC_SAMPLES; i++) {
            mp->u_lut[i] = (double)i / (double)GSAP_PATH_ARC_SAMPLES;
        }
    }
    return id + 1u; /* 1-based handle */
}

void gsap_motionpath_eval(
    const gsap_motionpath_registry_t *reg,
    uint32_t path_id,
    double progress,
    double *out_x,
    double *out_y,
    double *out_angle_deg
) {
    if (!reg || path_id == 0 || path_id > reg->count || !out_x || !out_y) return;
    const gsap_motionpath_t *mp = &reg->paths[path_id - 1u];
    if (!mp->used || mp->seg_count == 0) return;

    double p = gsap_clamp01(progress);
    double u = p;
    if (mp->total_length > 1e-9) {
        double scaled = p * (double)GSAP_PATH_ARC_SAMPLES;
        uint32_t idx = gsap_v_lut_index((uint32_t)scaled, GSAP_PATH_ARC_SAMPLES);
        if (idx >= GSAP_PATH_ARC_SAMPLES) {
            u = 1.0;
        } else {
            double frac = scaled - (double)idx;
            u = mp->u_lut[idx] + (mp->u_lut[idx + 1u] - mp->u_lut[idx]) * frac;
        }
    }

    double dx = 0.0, dy = 0.0;
    mp_sample_raw(mp, u, out_x, out_y, &dx, &dy);
    if (out_angle_deg) {
        *out_angle_deg = gsap_atan2(dy, dx) * GSAP_RAD2DEG;
    }
}

/* ---- 2D & 3D Transform Matrix Builders ---- */

void gsap_build_matrix2d(
    double x, double y,
    double scale_x, double scale_y,
    double rotation_deg,
    double skew_x_deg, double skew_y_deg,
    double out6[6]
) {
    if (!out6) return;
    double rad = rotation_deg * GSAP_DEG2RAD;
    double cr = gsap_cos(rad);
    double sr = gsap_sin(rad);
    double tx = (skew_x_deg != 0.0) ? gsap_tan(skew_x_deg * GSAP_DEG2RAD) : 0.0;
    double ty = (skew_y_deg != 0.0) ? gsap_tan(skew_y_deg * GSAP_DEG2RAD) : 0.0;

    /* T(x,y) * R(rot) * Skew(sx,sy) * S(scaleX,scaleY) — consistent with CSS & matrix3d */
    double m00 = (cr - sr * ty) * scale_x;
    double m10 = (sr + cr * ty) * scale_x;
    double m01 = (cr * tx - sr) * scale_y;
    double m11 = (sr * tx + cr) * scale_y;

    out6[0] = m00;
    out6[1] = m10;
    out6[2] = m01;
    out6[3] = m11;
    out6[4] = x;
    out6[5] = y;
}

void gsap_build_matrix3d(
    double x, double y, double z,
    double scale_x, double scale_y,
    double rot_z_deg, double rot_x_deg, double rot_y_deg,
    double skew_x_deg, double skew_y_deg,
    double out16[16]
) {
    if (!out16) return;
    double cz = gsap_cos(rot_z_deg * GSAP_DEG2RAD), sz = gsap_sin(rot_z_deg * GSAP_DEG2RAD);
    double cx = gsap_cos(rot_x_deg * GSAP_DEG2RAD), sx = gsap_sin(rot_x_deg * GSAP_DEG2RAD);
    double cy = gsap_cos(rot_y_deg * GSAP_DEG2RAD), sy = gsap_sin(rot_y_deg * GSAP_DEG2RAD);
    double skx = (skew_x_deg != 0.0) ? gsap_tan(skew_x_deg * GSAP_DEG2RAD) : 0.0;
    double sky = (skew_y_deg != 0.0) ? gsap_tan(skew_y_deg * GSAP_DEG2RAD) : 0.0;

    /* Rotation R = Rz * Ry * Rx */
    double r00 = cz * cy;
    double r01 = cz * sy * sx - sz * cx;
    double r02 = cz * sy * cx + sz * sx;
    double r10 = sz * cy;
    double r11 = sz * sy * sx + cz * cx;
    double r12 = sz * sy * cx - cz * sx;
    double r20 = -sy;
    double r21 = cy * sx;
    double r22 = cy * cx;

    /* Apply skew and scale on X/Y basis vectors (column-major CSS matrix3d) */
    out16[0]  = (r00 + r01 * sky) * scale_x;
    out16[1]  = (r10 + r11 * sky) * scale_x;
    out16[2]  = (r20 + r21 * sky) * scale_x;
    out16[3]  = 0.0;

    out16[4]  = (r01 + r00 * skx) * scale_y;
    out16[5]  = (r11 + r10 * skx) * scale_y;
    out16[6]  = (r21 + r20 * skx) * scale_y;
    out16[7]  = 0.0;

    out16[8]  = r02;
    out16[9]  = r12;
    out16[10] = r22;
    out16[11] = 0.0;

    out16[12] = x;
    out16[13] = y;
    out16[14] = z;
    out16[15] = 1.0;
}

/* ---- Snap ---- */

double gsap_snap_increment(double value, double inc) {
    if (!gsap_is_finite(value) || !gsap_is_finite(inc) || inc <= 0.0) return value;
    return gsap_floor((value / inc) + 0.5) * inc;
}

/* ---- Color ---- */

void gsap_color_lerp_rgb(
    double r0, double g0, double b0,
    double r1, double g1, double b1,
    double t,
    double *or_, double *og, double *ob
) {
    *or_ = r0 + (r1 - r0) * t;
    *og  = g0 + (g1 - g0) * t;
    *ob  = b0 + (b1 - b0) * t;
}

/* ---- Stagger Calculator (Exact Official GSAP 3.15.1 distribute parity) ---- */

static uint32_t xorshift32(uint32_t *state) {
    uint32_t x = *state;
    if (x == 0u) x = 2463534242u;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    *state = x;
    return x;
}

void gsap_stagger_compute(
    const gsap_ease_registry_t *ease_reg,
    const gsap_stagger_t *cfg,
    uint32_t count,
    double *out_delays
) {
    if (!cfg || !out_delays || count == 0u) return;
    if (count == 1u) {
        out_delays[0] = 0.0;
        return;
    }

    uint32_t is_grid = (cfg->grid_rows > 0u && cfg->grid_cols > 0u) ? 1u : 0u;
    uint32_t cols = is_grid ? cfg->grid_cols : count;
    uint32_t rows = is_grid ? cfg->grid_rows : 1u;
    int can_use_vgrid = (is_grid && cols >= 1u && cols <= 10000u && count <= 1000000u);

    double origin_x = 0.0;
    double origin_y = 0.0;
    if (cfg->from_mode == GSAP_STAGGER_END) {
        origin_x = (double)(cols - 1u);
        origin_y = is_grid ? (double)(rows - 1u) : 0.0;
    } else if (cfg->from_mode == GSAP_STAGGER_CENTER || cfg->from_mode == GSAP_STAGGER_EDGES) {
        origin_x = 0.5 * (double)(cols - 1u);
        origin_y = is_grid ? (0.5 * (double)(rows - 1u)) : 0.0;
    } else if (cfg->from_mode == 5u && cfg->from_index < count) {
        if (can_use_vgrid) {
            origin_x = (double)gsap_v_stagger_col(cfg->from_index, cols);
            origin_y = (double)gsap_v_stagger_row(cfg->from_index, cols);
        } else if (is_grid) {
            origin_x = (double)(cfg->from_index % cols);
            origin_y = (double)(cfg->from_index / cols);
        } else {
            origin_x = (double)cfg->from_index;
            origin_y = 0.0;
        }
    }

    double max_val = 0.0;
    double min_val = 1e300;

    for (uint32_t i = 0; i < count; i++) {
        double cx, cy;
        if (can_use_vgrid) {
            cx = (double)gsap_v_stagger_col(i, cols);
            cy = (double)gsap_v_stagger_row(i, cols);
        } else if (is_grid) {
            cx = (double)(i % cols);
            cy = (double)(i / cols);
        } else {
            cx = (double)i;
            cy = 0.0;
        }
        double dx = (cfg->axis == GSAP_STAGGER_AXIS_Y) ? 0.0 : (cx - origin_x);
        double dy = (cfg->axis == GSAP_STAGGER_AXIS_X) ? 0.0 : (cy - origin_y);
        double v = (cfg->axis == GSAP_STAGGER_AXIS_X) ? gsap_fabs(dx)
                 : (cfg->axis == GSAP_STAGGER_AXIS_Y) ? gsap_fabs(dy)
                 : gsap_sqrt(dx * dx + dy * dy);
        out_delays[i] = v;
        if (v > max_val) max_val = v;
        if (v < min_val) min_val = v;
    }

    /* Official GSAP "random" shuffles the computed distance array */
    if (cfg->from_mode == GSAP_STAGGER_RANDOM) {
        uint32_t rng = cfg->seed ? cfg->seed : 1337u;
        for (uint32_t i = count - 1u; i > 0u; i--) {
            uint32_t j = xorshift32(&rng) % (i + 1u);
            double tmp = out_delays[i];
            out_delays[i] = out_delays[j];
            out_delays[j] = tmp;
        }
    }

    double range = max_val - min_val;
    double each_v = gsap_safe_f64(cfg->each, 0.0);
    double amt_v  = gsap_safe_f64(cfg->amount, 0.0);
    double scale;
    if (amt_v != 0.0) {
        scale = amt_v;
    } else if (!is_grid) {
        scale = each_v * (double)(count - 1u);
    } else if (cfg->axis == GSAP_STAGGER_AXIS_X) {
        scale = each_v * (double)cols;
    } else if (cfg->axis == GSAP_STAGGER_AXIS_Y) {
        scale = each_v * ((double)count / (double)cols);
    } else {
        double r_eff = (double)count / (double)cols;
        double c_eff = (double)cols;
        scale = each_v * (c_eff > r_eff ? c_eff : r_eff);
    }

    int invert_edges = (cfg->from_mode == GSAP_STAGGER_EDGES) ? 1 : 0;

    for (uint32_t i = 0; i < count; i++) {
        double norm = (range > 1e-12) ? (out_delays[i] - min_val) / range : 0.0;
        double eased;
        if (invert_edges) {
            /* Official GSAP inverts ease when from === "edges" */
            eased = 1.0 - gsap_ease_eval(ease_reg, cfg->ease_id, norm, cfg->ease_p1, cfg->ease_p2);
        } else {
            eased = gsap_ease_eval(ease_reg, cfg->ease_id, norm, cfg->ease_p1, cfg->ease_p2);
        }
        out_delays[i] = eased * scale;
    }
}
