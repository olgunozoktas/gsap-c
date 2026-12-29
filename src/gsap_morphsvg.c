#include "../include/gsap_morphsvg.h"
#include "../include/gsap_math.h"
#include "../include/gsap_verified.h"

#ifdef __wasm_simd128__
#include <wasm_simd128.h>
#endif

void gsap_morph_registry_init(gsap_morph_registry_t *reg) {
    if (!reg) return;
    reg->count = 0;
    for (uint32_t i = 0; i < GSAP_MORPH_MAX_SHAPES; i++) {
        reg->pairs[i].used = 0;
        reg->pairs[i].closed = 0;
        reg->pairs[i].seg_count = 0;
        reg->pairs[i].move_mask[0] = 0;
        reg->pairs[i].move_mask[1] = 0;
    }
}

/* Hardened O(1)-exponent freestanding SVG number parser:
 * - Rejects bare '.' with no digits
 * - Saturates exponent at 400 (no signed int overflow UB, no CPU DoS loop)
 * - Uses O(log exp) binary exponentiation
 * - Handles 0e400 == 0.0 without 0*Inf=NaN
 * - Rejects non-finite or absurdly huge (>1e100) coordinates
 */
static int morph_parse_num(const char **s, double *out) {
    const char *p = *s;
    while (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r' || *p == ',') p++;
    if (!*p) return 0;
    int sign = 1;
    if (*p == '-') { sign = -1; p++; }
    else if (*p == '+') { p++; }

    int has_digit = 0;
    double val = 0.0;
    while (*p >= '0' && *p <= '9') {
        has_digit = 1;
        val = val * 10.0 + (double)(*p - '0');
        p++;
    }
    if (*p == '.') {
        p++;
        double frac = 0.1;
        while (*p >= '0' && *p <= '9') {
            has_digit = 1;
            val += (double)(*p - '0') * frac;
            frac *= 0.1;
            p++;
        }
    }
    if (!has_digit) return 0;

    if (*p == 'e' || *p == 'E') {
        p++;
        int esign = 1;
        if (*p == '-') { esign = -1; p++; }
        else if (*p == '+') { p++; }
        int exp = 0;
        int has_exp_digit = 0;
        while (*p >= '0' && *p <= '9') {
            has_exp_digit = 1;
            if (exp < 400) {
                exp = exp * 10 + (*p - '0');
            }
            p++;
        }
        if (!has_exp_digit) return 0;
        if (val == 0.0) {
            val = 0.0;
        } else if (exp > 308) {
            if (esign < 0) val = 0.0;
            else return 0; /* overflow -> reject */
        } else if (exp > 0) {
            double pow10 = 1.0;
            double base = 10.0;
            int e = exp;
            while (e > 0) {
                if (e & 1) pow10 *= base;
                base *= base;
                e >>= 1;
            }
            val = (esign < 0) ? (val / pow10) : (val * pow10);
        }
    }

    double res = val * (double)sign;
    if (!gsap_is_finite(res) || gsap_fabs(res) > 1e100) return 0;
    *out = res;
    *s = p;
    return 1;
}

static int morph_parse_flag(const char **s, int *out) {
    const char *p = *s;
    while (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r' || *p == ',') p++;
    if (*p == '0' || *p == '1') {
        *out = (*p - '0');
        *s = p + 1;
        return 1;
    }
    return 0;
}

static void push_cubic(
    double *out, uint32_t *n, uint32_t max_segs,
    uint64_t move_mask[2], int *pending_move,
    double x0, double y0, double x1, double y1,
    double x2, double y2, double x3, double y3
) {
    if (*n >= max_segs) return;
    if (move_mask && pending_move && *pending_move) {
        uint32_t idx = *n;
        if (idx < 128u) move_mask[idx >> 6] |= (1ULL << (idx & 63u));
        *pending_move = 0;
    }
    double *dst = out + (*n) * 8u;
    dst[0] = x0; dst[1] = y0;
    dst[2] = x1; dst[3] = y1;
    dst[4] = x2; dst[5] = y2;
    dst[6] = x3; dst[7] = y3;
    (*n)++;
}

static void push_line(
    double *out, uint32_t *n, uint32_t max_segs,
    uint64_t move_mask[2], int *pending_move,
    double x0, double y0, double x3, double y3
) {
    push_cubic(
        out, n, max_segs, move_mask, pending_move,
        x0, y0,
        x0 + (x3 - x0) / 3.0, y0 + (y3 - y0) / 3.0,
        x0 + 2.0 * (x3 - x0) / 3.0, y0 + 2.0 * (y3 - y0) / 3.0,
        x3, y3
    );
}

/* W3C SVG 1.1 F.6.5-F.6.6 elliptical arc to cubic Bezier segments (up to 4 cubics) */
static void push_arc(
    double *out, uint32_t *n, uint32_t max_segs,
    uint64_t move_mask[2], int *pending_move,
    double x1, double y1,
    double rx, double ry, double x_axis_rot_deg,
    int large_arc, int sweep,
    double x2, double y2
) {
    if (gsap_fabs(x1 - x2) < 1e-9 && gsap_fabs(y1 - y2) < 1e-9) return;
    rx = gsap_fabs(rx);
    ry = gsap_fabs(ry);
    if (rx < 1e-9 || ry < 1e-9) {
        push_line(out, n, max_segs, move_mask, pending_move, x1, y1, x2, y2);
        return;
    }

    double phi = x_axis_rot_deg * GSAP_DEG2RAD;
    double cphi = gsap_cos(phi);
    double sphi = gsap_sin(phi);

    double dx2 = (x1 - x2) * 0.5;
    double dy2 = (y1 - y2) * 0.5;
    double x1p = cphi * dx2 + sphi * dy2;
    double y1p = -sphi * dx2 + cphi * dy2;

    double rx2 = rx * rx;
    double ry2 = ry * ry;
    double x1p2 = x1p * x1p;
    double y1p2 = y1p * y1p;

    double lambda = x1p2 / rx2 + y1p2 / ry2;
    if (lambda > 1.0) {
        double sl = gsap_sqrt(lambda);
        rx *= sl;
        ry *= sl;
        rx2 = rx * rx;
        ry2 = ry * ry;
    }

    double num = rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2;
    double den = rx2 * y1p2 + ry2 * x1p2;
    double sq = (den > 1e-18 && num > 0.0) ? gsap_sqrt(num / den) : 0.0;
    if (large_arc == sweep) sq = -sq;

    double cxp = sq * (rx * y1p / ry);
    double cyp = sq * (-ry * x1p / rx);

    double cx = cphi * cxp - sphi * cyp + (x1 + x2) * 0.5;
    double cy = sphi * cxp + cphi * cyp + (y1 + y2) * 0.5;

    double ux = (x1p - cxp) / rx;
    double uy = (y1p - cyp) / ry;
    double vx = (-x1p - cxp) / rx;
    double vy = (-y1p - cyp) / ry;

    double theta1 = gsap_atan2(uy, ux);
    double dtheta = gsap_atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    if (!sweep && dtheta > 0.0) dtheta -= GSAP_TWO_PI;
    else if (sweep && dtheta < 0.0) dtheta += GSAP_TWO_PI;

    int segs = (int)gsap_ceil(gsap_fabs(dtheta) / (GSAP_HALF_PI + 1e-6));
    if (segs < 1) segs = 1;
    if (segs > 4) segs = 4;
    double delta = dtheta / (double)segs;
    double alpha = (4.0 / 3.0) * gsap_tan(delta * 0.25);

    double cur_x = x1, cur_y = y1;
    for (int i = 0; i < segs; i++) {
        double a1 = theta1 + (double)i * delta;
        double a2 = a1 + delta;
        double ca1 = gsap_cos(a1), sa1 = gsap_sin(a1);
        double ca2 = gsap_cos(a2), sa2 = gsap_sin(a2);

        double p1x = ca1 - alpha * sa1;
        double p1y = sa1 + alpha * ca1;
        double p2x = ca2 + alpha * sa2;
        double p2y = sa2 - alpha * ca2;

        double cp1x = cx + cphi * (rx * p1x) - sphi * (ry * p1y);
        double cp1y = cy + sphi * (rx * p1x) + cphi * (ry * p1y);
        double cp2x = cx + cphi * (rx * p2x) - sphi * (ry * p2y);
        double cp2y = cy + sphi * (rx * p2x) + cphi * (ry * p2y);
        double ex = (i == segs - 1) ? x2 : (cx + cphi * (rx * ca2) - sphi * (ry * sa2));
        double ey = (i == segs - 1) ? y2 : (cy + sphi * (rx * ca2) + cphi * (ry * sa2));

        push_cubic(out, n, max_segs, move_mask, pending_move, cur_x, cur_y, cp1x, cp1y, cp2x, cp2y, ex, ey);
        cur_x = ex;
        cur_y = ey;
    }
}

static uint32_t morph_parse_svg_ex(
    const char *d,
    double *out_coords,
    uint32_t max_segs,
    uint8_t *out_closed,
    uint64_t out_move_mask[2]
) {
    if (!d || !out_coords || max_segs == 0u) return 0u;
    if (out_move_mask) { out_move_mask[0] = 0; out_move_mask[1] = 0; }
    uint32_t n = 0;
    double cx = 0.0, cy = 0.0;
    double sx = 0.0, sy = 0.0;
    double last_cpx = 0.0, last_cpy = 0.0;
    double last_qpx = 0.0, last_qpy = 0.0;
    char cmd = 0, prev_cmd = 0;
    uint8_t closed = 0;
    int pending_move = 1;
    const char *p = d;

    while (*p && n < max_segs) {
        while (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r' || *p == ',') p++;
        if (!*p) break;
        if ((*p >= 'A' && *p <= 'Z') || (*p >= 'a' && *p <= 'z')) {
            cmd = *p++;
        }
        switch (cmd) {
            case 'M': case 'm': {
                double x, y;
                if (!morph_parse_num(&p, &x) || !morph_parse_num(&p, &y)) goto done;
                if (cmd == 'm') { cx += x; cy += y; } else { cx = x; cy = y; }
                sx = cx; sy = cy;
                pending_move = 1;
                prev_cmd = cmd;
                cmd = (cmd == 'm') ? 'l' : 'L';
                break;
            }
            case 'L': case 'l': {
                double x, y;
                if (!morph_parse_num(&p, &x) || !morph_parse_num(&p, &y)) goto done;
                if (cmd == 'l') { x += cx; y += cy; }
                push_line(out_coords, &n, max_segs, out_move_mask, &pending_move, cx, cy, x, y);
                cx = x; cy = y;
                prev_cmd = cmd;
                break;
            }
            case 'H': case 'h': {
                double x;
                if (!morph_parse_num(&p, &x)) goto done;
                if (cmd == 'h') x += cx;
                push_line(out_coords, &n, max_segs, out_move_mask, &pending_move, cx, cy, x, cy);
                cx = x;
                prev_cmd = cmd;
                break;
            }
            case 'V': case 'v': {
                double y;
                if (!morph_parse_num(&p, &y)) goto done;
                if (cmd == 'v') y += cy;
                push_line(out_coords, &n, max_segs, out_move_mask, &pending_move, cx, cy, cx, y);
                cy = y;
                prev_cmd = cmd;
                break;
            }
            case 'C': case 'c': {
                double x1, y1, x2, y2, x3, y3;
                if (!morph_parse_num(&p, &x1) || !morph_parse_num(&p, &y1) ||
                    !morph_parse_num(&p, &x2) || !morph_parse_num(&p, &y2) ||
                    !morph_parse_num(&p, &x3) || !morph_parse_num(&p, &y3)) goto done;
                if (cmd == 'c') {
                    x1 += cx; y1 += cy; x2 += cx; y2 += cy; x3 += cx; y3 += cy;
                }
                push_cubic(out_coords, &n, max_segs, out_move_mask, &pending_move, cx, cy, x1, y1, x2, y2, x3, y3);
                last_cpx = x2; last_cpy = y2;
                cx = x3; cy = y3;
                prev_cmd = cmd;
                break;
            }
            case 'S': case 's': {
                double x2, y2, x3, y3;
                if (!morph_parse_num(&p, &x2) || !morph_parse_num(&p, &y2) ||
                    !morph_parse_num(&p, &x3) || !morph_parse_num(&p, &y3)) goto done;
                if (cmd == 's') { x2 += cx; y2 += cy; x3 += cx; y3 += cy; }
                double x1 = cx, y1 = cy;
                if (prev_cmd == 'C' || prev_cmd == 'c' || prev_cmd == 'S' || prev_cmd == 's') {
                    x1 = 2.0 * cx - last_cpx;
                    y1 = 2.0 * cy - last_cpy;
                }
                push_cubic(out_coords, &n, max_segs, out_move_mask, &pending_move, cx, cy, x1, y1, x2, y2, x3, y3);
                last_cpx = x2; last_cpy = y2;
                cx = x3; cy = y3;
                prev_cmd = cmd;
                break;
            }
            case 'Q': case 'q': {
                double qx, qy, x3, y3;
                if (!morph_parse_num(&p, &qx) || !morph_parse_num(&p, &qy) ||
                    !morph_parse_num(&p, &x3) || !morph_parse_num(&p, &y3)) goto done;
                if (cmd == 'q') { qx += cx; qy += cy; x3 += cx; y3 += cy; }
                double x1 = cx + (2.0 / 3.0) * (qx - cx);
                double y1 = cy + (2.0 / 3.0) * (qy - cy);
                double x2 = x3 + (2.0 / 3.0) * (qx - x3);
                double y2 = y3 + (2.0 / 3.0) * (qy - y3);
                push_cubic(out_coords, &n, max_segs, out_move_mask, &pending_move, cx, cy, x1, y1, x2, y2, x3, y3);
                last_qpx = qx; last_qpy = qy;
                cx = x3; cy = y3;
                prev_cmd = cmd;
                break;
            }
            case 'T': case 't': {
                double x3, y3;
                if (!morph_parse_num(&p, &x3) || !morph_parse_num(&p, &y3)) goto done;
                if (cmd == 't') { x3 += cx; y3 += cy; }
                double qx = cx, qy = cy;
                if (prev_cmd == 'Q' || prev_cmd == 'q' || prev_cmd == 'T' || prev_cmd == 't') {
                    qx = 2.0 * cx - last_qpx;
                    qy = 2.0 * cy - last_qpy;
                }
                double x1 = cx + (2.0 / 3.0) * (qx - cx);
                double y1 = cy + (2.0 / 3.0) * (qy - cy);
                double x2 = x3 + (2.0 / 3.0) * (qx - x3);
                double y2 = y3 + (2.0 / 3.0) * (qy - y3);
                push_cubic(out_coords, &n, max_segs, out_move_mask, &pending_move, cx, cy, x1, y1, x2, y2, x3, y3);
                last_qpx = qx; last_qpy = qy;
                cx = x3; cy = y3;
                prev_cmd = cmd;
                break;
            }
            case 'A': case 'a': {
                double rx, ry, rot, x, y;
                int la = 0, sw = 0;
                if (!morph_parse_num(&p, &rx) || !morph_parse_num(&p, &ry) ||
                    !morph_parse_num(&p, &rot) || !morph_parse_flag(&p, &la) ||
                    !morph_parse_flag(&p, &sw) || !morph_parse_num(&p, &x) ||
                    !morph_parse_num(&p, &y)) goto done;
                if (cmd == 'a') { x += cx; y += cy; }
                push_arc(out_coords, &n, max_segs, out_move_mask, &pending_move, cx, cy, rx, ry, rot, la, sw, x, y);
                cx = x; cy = y;
                prev_cmd = cmd;
                break;
            }
            case 'Z': case 'z': {
                closed = 1;
                if (gsap_fabs(cx - sx) > 1e-6 || gsap_fabs(cy - sy) > 1e-6) {
                    push_line(out_coords, &n, max_segs, out_move_mask, &pending_move, cx, cy, sx, sy);
                    cx = sx; cy = sy;
                }
                pending_move = 1;
                prev_cmd = cmd;
                cmd = 0;
                break;
            }
            default:
                goto done;
        }
    }

    /* If we hit max_segs before end of string, check whether path has trailing Z/z */
    if (!closed && *p) {
        for (const char *q = p; *q; q++) {
            if (*q == 'Z' || *q == 'z') { closed = 1; break; }
        }
    }

done:
    if (out_closed) *out_closed = closed;
    return n;
}

uint32_t gsap_morph_parse_svg(
    const char *d,
    double *out_coords,
    uint32_t max_segs,
    uint8_t *out_closed
) {
    return morph_parse_svg_ex(d, out_coords, max_segs, out_closed, NULL);
}

static double seg_approx_len2(const double *s) {
    double dx0 = s[2] - s[0], dy0 = s[3] - s[1];
    double dx1 = s[4] - s[2], dy1 = s[5] - s[3];
    double dx2 = s[6] - s[4], dy2 = s[7] - s[5];
    return (dx0 * dx0 + dy0 * dy0) + (dx1 * dx1 + dy1 * dy1) + (dx2 * dx2 + dy2 * dy2);
}

static inline double safe_mid(double a, double b) {
    return a + 0.5 * (b - a);
}

static inline int mask_get(const uint64_t m[2], uint32_t idx) {
    if (idx >= 128u) return 0;
    return (int)((m[idx >> 6] >> (idx & 63u)) & 1ULL);
}

static inline void mask_set(uint64_t m[2], uint32_t idx, int val) {
    if (idx >= 128u) return;
    if (val) m[idx >> 6] |= (1ULL << (idx & 63u));
    else     m[idx >> 6] &= ~(1ULL << (idx & 63u));
}

/* Exact de Casteljau subdivision at t = 0.5, inserting 1 segment in-place */
static void subdivide_longest(double *coords, uint32_t *seg_count, uint64_t move_mask[2]) {
    uint32_t n = *seg_count;
    if (n == 0u || n >= GSAP_MORPH_MAX_SEGS) return;
    uint32_t best = 0u;
    double best_len = -1.0;
    for (uint32_t i = 0; i < n; i++) {
        double l = seg_approx_len2(coords + i * 8u);
        if (l > best_len) { best_len = l; best = i; }
    }
    /* Shift segments [best+1..n-1] right by 1 */
    for (uint32_t i = n; i > best + 1u; i--) {
        double *dst = coords + i * 8u;
        const double *src = coords + (i - 1u) * 8u;
        for (int k = 0; k < 8; k++) dst[k] = src[k];
        if (move_mask) mask_set(move_mask, i, mask_get(move_mask, i - 1u));
    }
    if (move_mask) mask_set(move_mask, best + 1u, 0);

    double *s = coords + best * 8u;
    double x0 = s[0], y0 = s[1], x1 = s[2], y1 = s[3];
    double x2 = s[4], y2 = s[5], x3 = s[6], y3 = s[7];

    double x01 = safe_mid(x0, x1), y01 = safe_mid(y0, y1);
    double x12 = safe_mid(x1, x2), y12 = safe_mid(y1, y2);
    double x23 = safe_mid(x2, x3), y23 = safe_mid(y2, y3);
    double x012 = safe_mid(x01, x12), y012 = safe_mid(y01, y12);
    double x123 = safe_mid(x12, x23), y123 = safe_mid(y12, y23);
    double xm = safe_mid(x012, x123), ym = safe_mid(y012, y123);

    s[0] = x0;   s[1] = y0;
    s[2] = x01;  s[3] = y01;
    s[4] = x012; s[5] = y012;
    s[6] = xm;   s[7] = ym;

    double *r = coords + (best + 1u) * 8u;
    r[0] = xm;   r[1] = ym;
    r[2] = x123; r[3] = y123;
    r[4] = x23;  r[5] = y23;
    r[6] = x3;   r[7] = y3;

    *seg_count = n + 1u;
}

static void reverse_cubic_path(const double *src, double *dst, uint32_t n) {
    for (uint32_t i = 0; i < n; i++) {
        const double *s = src + (n - 1u - i) * 8u;
        double *d = dst + i * 8u;
        d[0] = s[6]; d[1] = s[7];
        d[2] = s[4]; d[3] = s[5];
        d[4] = s[2]; d[5] = s[3];
        d[6] = s[0]; d[7] = s[1];
    }
}

uint32_t gsap_morph_create(
    gsap_morph_registry_t *reg,
    const char *from_svg,
    const char *to_svg,
    int auto_align
) {
    if (!reg || !from_svg || !to_svg || reg->count >= GSAP_MORPH_MAX_SHAPES) return 0u;

    double a[GSAP_MORPH_MAX_COORDS];
    double b[GSAP_MORPH_MAX_COORDS];
    double b_rev[GSAP_MORPH_MAX_COORDS];
    uint64_t ma[2] = { 0, 0 }, mb[2] = { 0, 0 };
    uint8_t ca = 0, cb = 0;
    uint32_t na = morph_parse_svg_ex(from_svg, a, GSAP_MORPH_MAX_SEGS, &ca, ma);
    uint32_t nb = morph_parse_svg_ex(to_svg, b, GSAP_MORPH_MAX_SEGS, &cb, mb);
    if (na == 0u || nb == 0u) return 0u;

    /* Formally verified segment count equalization */
    uint32_t target_n = gsap_v_morph_target_segs(na, nb);
    while (na < target_n) subdivide_longest(a, &na, ma);
    while (nb < target_n) subdivide_longest(b, &nb, mb);

    /* Count subpaths: only cyclically align single-subpath CLOSED shapes */
    int multi_subpath = 0;
    for (uint32_t i = 1u; i < target_n; i++) {
        if (mask_get(ma, i) || mask_get(mb, i)) { multi_subpath = 1; break; }
    }

    uint32_t best_off = 0u;
    int best_rev = 0;
    const double *b_use = b;

    if (auto_align && ca && cb && !multi_subpath && target_n > 1u) {
        reverse_cubic_path(b, b_rev, target_n);
        double best_dist = -1.0;

        for (int rev = 0; rev < 2; rev++) {
            const double *cand = rev ? b_rev : b;
            for (uint32_t off = 0; off < target_n; off++) {
                double dist = 0.0;
                for (uint32_t i = 0; i < target_n; i++) {
                    uint32_t j = gsap_v_morph_rot_index(i, off, target_n);
                    double dx = a[i * 8u] - cand[j * 8u];
                    double dy = a[i * 8u + 1u] - cand[j * 8u + 1u];
                    dist += dx * dx + dy * dy;
                }
                if (best_dist < 0.0 || dist < best_dist) {
                    best_dist = dist;
                    best_off = off;
                    best_rev = rev;
                }
            }
        }
        if (best_rev) b_use = b_rev;
    }

    uint32_t id = reg->count++;
    gsap_morph_pair_t *mp = &reg->pairs[id];
    mp->used = 1u;
    mp->closed = (ca && cb) ? 1u : ((ca || cb) ? 1u : 0u);
    mp->seg_count = target_n;
    mp->move_mask[0] = ma[0] | mb[0] | 1ULL;
    mp->move_mask[1] = ma[1] | mb[1];

    uint32_t total_coords = gsap_v_morph_coord_count(target_n);
    for (uint32_t i = 0; i < target_n; i++) {
        uint32_t j = gsap_v_morph_rot_index(i, best_off, target_n);
        for (uint32_t k = 0; k < 8u; k++) {
            uint32_t dst_idx = i * 8u + k;
            double va = a[dst_idx];
            double vb = b_use[j * 8u + k];
            mp->start_coords[dst_idx] = va;
            mp->diff_coords[dst_idx] = vb - va;
            mp->out_coords[dst_idx] = va;
        }
    }
    (void)total_coords;
    return id + 1u; /* 1-based handle */
}

uint32_t gsap_morph_eval(gsap_morph_registry_t *reg, uint32_t morph_id, double ratio) {
    if (!reg || morph_id == 0u || morph_id > reg->count) return 0u;
    if (!gsap_is_finite(ratio)) ratio = 0.0;
    gsap_morph_pair_t *mp = &reg->pairs[morph_id - 1u];
    if (!mp->used) return 0u;

    uint32_t total = gsap_v_morph_coord_count(mp->seg_count);
    const double *s = mp->start_coords;
    const double *d = mp->diff_coords;
    double *o = mp->out_coords;

#ifdef __wasm_simd128__
    v128_t vr = wasm_f64x2_splat(ratio);
    for (uint32_t i = 0; i < total; i += 2u) {
        v128_t vs = wasm_v128_load(s + i);
        v128_t vd = wasm_v128_load(d + i);
        wasm_v128_store(o + i, wasm_f64x2_add(vs, wasm_f64x2_mul(vd, vr)));
    }
#else
    for (uint32_t i = 0; i < total; i++) {
        o[i] = s[i] + d[i] * ratio;
    }
#endif
    return mp->seg_count;
}

static const char DIGITS2[201] =
    "0001020304050607080910111213141516171819"
    "2021222324252627282930313233343536373839"
    "4041424344454647484950515253545556575859"
    "6061626364656667686970717273747576777879"
    "8081828384858687888990919293949596979899";

/* Fast fixed-point hundredths decimal writer (zero printf/libc dependency, 2-digit LUT) */
static inline uint32_t fmt_fixed2(char *dst, uint32_t cap, double v) {
    if (!gsap_is_finite(v)) v = 0.0;
    if (v > 1e12) v = 1e12;
    if (v < -1e12) v = -1e12;

    uint32_t pos = 0;
    int neg = 0;
    if (v < 0.0) { neg = 1; v = -v; }

    int64_t hundredths = (int64_t)(v * 100.0 + 0.5);
    if (hundredths == 0) neg = 0;
    if (neg && pos < cap) dst[pos++] = '-';

    uint64_t u = (uint64_t)hundredths;
    uint64_t whole = u / 100u;
    uint32_t frac = (uint32_t)(u - whole * 100u);

    if (whole < 100u) {
        if (whole < 10u) {
            if (pos < cap) dst[pos++] = (char)('0' + whole);
        } else {
            uint32_t i2 = (uint32_t)whole * 2u;
            if (pos < cap) dst[pos++] = DIGITS2[i2];
            if (pos < cap) dst[pos++] = DIGITS2[i2 + 1u];
        }
    } else if (whole < 10000u && pos + 4u <= cap) {
        uint32_t hi = (uint32_t)(whole / 100u);
        uint32_t lo = (uint32_t)(whole - (uint64_t)hi * 100u);
        if (hi < 10u) {
            dst[pos++] = (char)('0' + hi);
        } else {
            uint32_t h2 = hi * 2u;
            dst[pos++] = DIGITS2[h2];
            dst[pos++] = DIGITS2[h2 + 1u];
        }
        uint32_t l2 = lo * 2u;
        dst[pos++] = DIGITS2[l2];
        dst[pos++] = DIGITS2[l2 + 1u];
    } else {
        char tmp[24];
        int tlen = 0;
        while (whole >= 100u && tlen < 18) {
            uint32_t rem = (uint32_t)(whole % 100u) * 2u;
            whole /= 100u;
            tmp[tlen++] = DIGITS2[rem + 1u];
            tmp[tlen++] = DIGITS2[rem];
        }
        if (whole >= 10u) {
            uint32_t rem = (uint32_t)whole * 2u;
            tmp[tlen++] = DIGITS2[rem + 1u];
            tmp[tlen++] = DIGITS2[rem];
        } else {
            tmp[tlen++] = (char)('0' + whole);
        }
        while (tlen > 0 && pos < cap) dst[pos++] = tmp[--tlen];
    }

    if (pos + 3u <= cap) {
        uint32_t f2 = frac * 2u;
        dst[pos++] = '.';
        dst[pos++] = DIGITS2[f2];
        dst[pos++] = DIGITS2[f2 + 1u];
    }
    return pos;
}

static inline void push_ch(char *dst, uint32_t *pos, uint32_t cap, char c) {
    if (*pos < cap) dst[(*pos)++] = c;
}

uint32_t gsap_morph_to_svg(
    gsap_morph_registry_t *reg,
    uint32_t morph_id,
    double ratio,
    char *out_buf,
    uint32_t buf_cap
) {
    if (!reg || !out_buf || buf_cap < 2u || morph_id == 0u || morph_id > reg->count) return 0u;
    if (gsap_is_finite(ratio)) {
        if (gsap_morph_eval(reg, morph_id, ratio) == 0u) return 0u;
    }
    const gsap_morph_pair_t *mp = &reg->pairs[morph_id - 1u];
    if (!mp->used || mp->seg_count == 0u) return 0u;

    const double *c = mp->out_coords;
    uint32_t cap = buf_cap - 1u;
    uint32_t pos = 0;

    for (uint32_t i = 0; i < mp->seg_count; i++) {
        const double *s = c + i * 8u;
        int is_move = (i == 0u) || mask_get(mp->move_mask, i);
        if (is_move) {
            if (i > 0u) {
                if (mp->closed) { push_ch(out_buf, &pos, cap, ' '); push_ch(out_buf, &pos, cap, 'Z'); }
                push_ch(out_buf, &pos, cap, ' ');
            }
            push_ch(out_buf, &pos, cap, 'M');
            pos += fmt_fixed2(out_buf + pos, cap - pos, s[0]);
            push_ch(out_buf, &pos, cap, ',');
            pos += fmt_fixed2(out_buf + pos, cap - pos, s[1]);
        }
        push_ch(out_buf, &pos, cap, ' ');
        push_ch(out_buf, &pos, cap, 'C');
        pos += fmt_fixed2(out_buf + pos, cap - pos, s[2]);
        push_ch(out_buf, &pos, cap, ',');
        pos += fmt_fixed2(out_buf + pos, cap - pos, s[3]);
        push_ch(out_buf, &pos, cap, ' ');
        pos += fmt_fixed2(out_buf + pos, cap - pos, s[4]);
        push_ch(out_buf, &pos, cap, ',');
        pos += fmt_fixed2(out_buf + pos, cap - pos, s[5]);
        push_ch(out_buf, &pos, cap, ' ');
        pos += fmt_fixed2(out_buf + pos, cap - pos, s[6]);
        push_ch(out_buf, &pos, cap, ',');
        pos += fmt_fixed2(out_buf + pos, cap - pos, s[7]);
    }
    if (mp->closed) {
        push_ch(out_buf, &pos, cap, ' ');
        push_ch(out_buf, &pos, cap, 'Z');
    }
    out_buf[pos] = '\0';
    return pos;
}

const double *gsap_morph_out_ptr(const gsap_morph_registry_t *reg, uint32_t morph_id) {
    if (!reg || morph_id == 0u || morph_id > reg->count) return NULL;
    return reg->pairs[morph_id - 1u].out_coords;
}

uint32_t gsap_morph_seg_count(const gsap_morph_registry_t *reg, uint32_t morph_id) {
    if (!reg || morph_id == 0u || morph_id > reg->count) return 0u;
    return reg->pairs[morph_id - 1u].seg_count;
}

uint8_t gsap_morph_is_closed(const gsap_morph_registry_t *reg, uint32_t morph_id) {
    if (!reg || morph_id == 0u || morph_id > reg->count) return 0u;
    return reg->pairs[morph_id - 1u].closed;
}
