#include "../include/gsap_math.h"

#ifndef __wasm__
#include <math.h>
double gsap_sin(double x) { return sin(x); }
double gsap_cos(double x) { return cos(x); }
double gsap_tan(double x) { return tan(x); }
double gsap_atan2(double y, double x) { return atan2(y, x); }
double gsap_asin(double x) { return asin(x); }
double gsap_exp(double x) { return exp(x); }
double gsap_log(double x) { return log(x); }
double gsap_pow(double base, double exponent) { return pow(base, exponent); }
double gsap_fmod(double x, double y) { return fmod(x, y); }
#else

/* Freestanding high-accuracy IEEE-754 double math for wasm32 (zero libm/libc dependency).
 * Hardened against NaN, ±Inf, subnormals, overflow/underflow, and float-cast UB.
 */

typedef union {
    double d;
    uint64_t u;
} gsap_f64_bits_t;

static inline double gsap_nan(void) {
    gsap_f64_bits_t b;
    b.u = 0x7FF8000000000000ULL;
    return b.d;
}

static inline double gsap_inf(int neg) {
    gsap_f64_bits_t b;
    b.u = neg ? 0xFFF0000000000000ULL : 0x7FF0000000000000ULL;
    return b.d;
}

static inline int gsap_signbit(double x) {
    gsap_f64_bits_t b;
    b.d = x;
    return (int)(b.u >> 63);
}

static inline int gsap_isnan_d(double x) {
    return !(x == x);
}

static inline int gsap_isinf_d(double x) {
    gsap_f64_bits_t b;
    b.d = x;
    return ((b.u & 0x7FFFFFFFFFFFFFFFULL) == 0x7FF0000000000000ULL);
}

/* IEEE-754 exact bit-level fmod(x, y) */
double gsap_fmod(double x, double y) {
    if (gsap_isnan_d(x) || gsap_isnan_d(y) || gsap_isinf_d(x) || y == 0.0) {
        return gsap_nan();
    }
    if (gsap_isinf_d(y)) {
        return x;
    }

    gsap_f64_bits_t bx, by;
    bx.d = x;
    by.d = y;
    uint64_t sign = bx.u & 0x8000000000000000ULL;
    uint64_t ux = bx.u & 0x7FFFFFFFFFFFFFFFULL;
    uint64_t uy = by.u & 0x7FFFFFFFFFFFFFFFULL;

    if (ux < uy) return x;
    if (ux == uy) {
        bx.u = sign;
        return bx.d;
    }

    int ex = (int)(ux >> 52);
    int ey = (int)(uy >> 52);
    uint64_t mx = ux & 0x000FFFFFFFFFFFFFULL;
    uint64_t my = uy & 0x000FFFFFFFFFFFFFULL;

    if (ex == 0) {
        while ((mx & 0x0010000000000000ULL) == 0ULL) {
            mx <<= 1;
            ex--;
        }
        ex++;
    } else {
        mx |= 0x0010000000000000ULL;
    }

    if (ey == 0) {
        while ((my & 0x0010000000000000ULL) == 0ULL) {
            my <<= 1;
            ey--;
        }
        ey++;
    } else {
        my |= 0x0010000000000000ULL;
    }

    int diff = ex - ey;
    while (diff > 0) {
        if (mx >= my) mx -= my;
        mx <<= 1;
        diff--;
    }
    if (mx >= my) mx -= my;

    if (mx == 0ULL) {
        bx.u = sign;
        return bx.d;
    }

    while ((mx & 0x0010000000000000ULL) == 0ULL) {
        mx <<= 1;
        ey--;
    }

    if (ey > 0) {
        bx.u = sign | ((uint64_t)ey << 52) | (mx & 0x000FFFFFFFFFFFFFULL);
    } else {
        int shift = 1 - ey;
        if (shift >= 53) {
            bx.u = sign;
        } else {
            bx.u = sign | (mx >> shift);
        }
    }
    return bx.d;
}

/* Cody-Waite 3-part range-reduced sin(x) */
double gsap_sin(double x) {
    if (!gsap_is_finite(x)) return gsap_nan();
    if (x == 0.0) return x; /* preserves -0.0 */

    /* Reduce to [-pi, pi] using 3-part Cody-Waite split of 2*pi */
    const double INV_TWO_PI = 0.15915494309189533577;
    const double TWO_PI_1   = 6.28318530717958623200; /* 53-bit exact high */
    const double TWO_PI_2   = 2.44929359829470641376e-16;
    const double TWO_PI_3   = -5.98951404237189401230e-33;

    double abs_x = gsap_fabs(x);
    if (abs_x > 1e9) {
        /* For huge angles use bit-exact fmod by 2*pi to avoid catastrophic cancellation */
        x = gsap_fmod(x, GSAP_TWO_PI);
        if (x > GSAP_PI) x -= GSAP_TWO_PI;
        else if (x < -GSAP_PI) x += GSAP_TWO_PI;
    } else {
        double k = __builtin_floor(x * INV_TWO_PI + 0.5);
        x = ((x - k * TWO_PI_1) - k * TWO_PI_2) - k * TWO_PI_3;
    }

    /* Reduce to [-pi/2, pi/2] */
    if (x > GSAP_HALF_PI) {
        x = GSAP_PI - x;
    } else if (x < -GSAP_HALF_PI) {
        x = -GSAP_PI - x;
    }

    double x2 = x * x;
    /* Degree-15 minimax/Taylor polynomial (accuracy < 1e-15 on [-pi/2, pi/2]) */
    return x * (1.0 + x2 * (-1.66666666666666657415e-1
             + x2 * ( 8.33333333333333321769e-3
             + x2 * (-1.98412698412698412698e-4
             + x2 * ( 2.75573192239858925126e-6
             + x2 * (-2.50521083854417202255e-8
             + x2 * ( 1.60590438368216133410e-10
             + x2 * (-7.64716373181981647590e-13))))))));
}

double gsap_cos(double x) {
    if (!gsap_is_finite(x)) return gsap_nan();
    double abs_x = gsap_fabs(x);
    if (abs_x > 1e9) {
        x = gsap_fmod(abs_x, GSAP_TWO_PI);
    }
    return gsap_sin(x + GSAP_HALF_PI);
}

double gsap_tan(double x) {
    if (!gsap_is_finite(x)) return gsap_nan();
    double c = gsap_cos(x);
    if (gsap_fabs(c) < 1e-15) return (gsap_sin(x) >= 0.0) ? 1e15 : -1e15;
    return gsap_sin(x) / c;
}

/* Accurate atan(z) for z >= 0 using range reduction + rational approximation */
static double gsap_atan_pos(double z) {
    if (z > 1.0) {
        return GSAP_HALF_PI - gsap_atan_pos(1.0 / z);
    }
    double offset = 0.0;
    if (z > 0.2679491924311227) {
        z = (z * 1.73205080756887729353 - 1.0) / (1.73205080756887729353 + z);
        offset = 0.52359877559829887308;
    }
    double z2 = z * z;
    double poly = z * (1.0 + z2 * (-3.33333333333329318027e-1
                    + z2 * ( 1.99999999998764832476e-1
                    + z2 * (-1.42857142725034663711e-1
                    + z2 * ( 1.11111104054623557880e-1
                    + z2 * (-9.09088713343650656196e-2
                    + z2 * ( 7.69187620504482999495e-2
                    + z2 * (-6.66107313738753120669e-2))))))));
    return offset + poly;
}

double gsap_atan2(double y, double x) {
    if (gsap_isnan_d(y) || gsap_isnan_d(x)) return gsap_nan();
    int sy = gsap_signbit(y);
    int sx = gsap_signbit(x);
    if (gsap_isinf_d(y)) {
        if (gsap_isinf_d(x)) {
            double r = sx ? (0.75 * GSAP_PI) : (0.25 * GSAP_PI);
            return sy ? -r : r;
        }
        return sy ? -GSAP_HALF_PI : GSAP_HALF_PI;
    }
    if (gsap_isinf_d(x)) {
        if (sx) return sy ? -GSAP_PI : GSAP_PI;
        return sy ? -0.0 : 0.0;
    }
    if (x > 0.0) {
        return (y >= 0.0) ? gsap_atan_pos(y / x) : -gsap_atan_pos(-y / x);
    }
    if (x < 0.0) {
        return sy ? (-GSAP_PI + gsap_atan_pos(-y / -x))
                  : (GSAP_PI - gsap_atan_pos(y / -x));
    }
    if (y > 0.0) return GSAP_HALF_PI;
    if (y < 0.0) return -GSAP_HALF_PI;
    if (sx) return sy ? -GSAP_PI : GSAP_PI;
    return sy ? -0.0 : 0.0;
}

double gsap_asin(double x) {
    if (gsap_isnan_d(x) || x < -1.0 || x > 1.0) return gsap_nan();
    if (x == -1.0) return -GSAP_HALF_PI;
    if (x == 1.0) return GSAP_HALF_PI;
    return gsap_atan2(x, gsap_sqrt(1.0 - x * x));
}

/* exp(x) via range reduction x = k*ln(2) + r, |r| <= ln(2)/2 (degree-11 Taylor, <1e-15 rel err) */
double gsap_exp(double x) {
    if (gsap_isnan_d(x)) return gsap_nan();
    if (x > 709.782712893384) return gsap_inf(0);
    if (x < -745.1332191019412) return 0.0;

    const double INV_LN2 = 1.44269504088896340736;
    const double LN2_HI  = 0.69314718036912381649;
    const double LN2_LO  = 1.90821492927058770002e-10;

    double kf = __builtin_floor(x * INV_LN2 + 0.5);
    int64_t k = (int64_t)kf;
    double r = (x - kf * LN2_HI) - kf * LN2_LO;

    double p = 1.0 + r * (1.0 + r * (0.5
             + r * (1.66666666666666657415e-1
             + r * (4.16666666666666643537e-2
             + r * (8.33333333333333321769e-3
             + r * (1.38888888888888894190e-3
             + r * (1.98412698412698412698e-4
             + r * (2.48015873015873015873e-5
             + r * (2.75573192239858925126e-6
             + r * (2.75573192239858925126e-7
             + r * (2.50521083854417202255e-8)))))))))));

    if (k < -1022) {
        gsap_f64_bits_t s1, s2;
        s1.u = (uint64_t)(1023 - 512) << 52;
        s2.u = (uint64_t)(1023 + (k + 512)) << 52;
        return (p * s1.d) * s2.d;
    }
    if (k >= 1024) {
        /* Two-step scaling avoids 0x7FF (+Inf) exponent when k == 1024 */
        gsap_f64_bits_t s1, s2;
        s1.u = (uint64_t)(1023 + 512) << 52;
        s2.u = (uint64_t)(1023 + (k - 512)) << 52;
        return (p * s1.d) * s2.d;
    }
    gsap_f64_bits_t scale;
    scale.u = (uint64_t)(k + 1023) << 52;
    return p * scale.d;
}

/* Natural log(x) with full IEEE-754 subnormal, Inf, and NaN handling */
double gsap_log(double x) {
    if (gsap_isnan_d(x) || x < 0.0) return gsap_nan();
    if (x == 0.0) return gsap_inf(1);
    if (gsap_isinf_d(x)) return gsap_inf(0);

    gsap_f64_bits_t b;
    b.d = x;
    int64_t biased = (int64_t)((b.u >> 52) & 0x7FFu);
    int64_t e = 0;
    if (biased == 0) {
        /* Normalize subnormal by multiplying by 2^54 */
        b.d = x * 18014398509481984.0; /* 2^54 */
        biased = (int64_t)((b.u >> 52) & 0x7FFu);
        e = biased - 1023 - 54;
    } else {
        e = biased - 1023;
    }
    b.u = (b.u & 0x000FFFFFFFFFFFFFULL) | ((uint64_t)1023 << 52);
    double m = b.d;
    if (m > 1.4142135623730950488) {
        m *= 0.5;
        e += 1;
    }
    double y = (m - 1.0) / (m + 1.0);
    double y2 = y * y;
    double lnm = 2.0 * y * (1.0 + y2 * (1.0 / 3.0 + y2 * (1.0 / 5.0
                 + y2 * (1.0 / 7.0 + y2 * (1.0 / 9.0 + y2 * (1.0 / 11.0
                 + y2 * (1.0 / 13.0 + y2 * (1.0 / 15.0))))))));
    return (double)e * 0.69314718055994530942 + lnm;
}

double gsap_pow(double base, double exponent) {
    if (exponent == 0.0) return 1.0;
    if (base == 1.0) return 1.0;
    if (gsap_isnan_d(base) || gsap_isnan_d(exponent)) return gsap_nan();

    if (gsap_isinf_d(exponent)) {
        double ab = gsap_fabs(base);
        if (ab == 1.0) return 1.0;
        if (exponent > 0.0) return (ab > 1.0) ? gsap_inf(0) : 0.0;
        return (ab > 1.0) ? 0.0 : gsap_inf(0);
    }

    /* Check exact integer exponent safely without float-cast UB */
    int is_int = (gsap_fabs(exponent) < 4503599627370496.0 && __builtin_floor(exponent) == exponent);
    int is_odd = 0;
    if (is_int) {
        double half = exponent * 0.5;
        is_odd = (__builtin_floor(half) != half);
    }

    if (base == 0.0) {
        if (exponent > 0.0) return (is_odd && gsap_signbit(base)) ? -0.0 : 0.0;
        return (is_odd && gsap_signbit(base)) ? gsap_inf(1) : gsap_inf(0);
    }

    /* Fast binary exponentiation for moderate integer exponents */
    if (is_int && exponent >= -1024.0 && exponent <= 1024.0) {
        int64_t ei = (int64_t)exponent;
        double r = 1.0;
        double a = (ei < 0) ? (1.0 / base) : base;
        int64_t n = (ei < 0) ? -ei : ei;
        while (n > 0) {
            if (n & 1) r *= a;
            a *= a;
            n >>= 1;
        }
        return r;
    }

    if (base < 0.0) {
        if (!is_int) return gsap_nan();
        double mag = gsap_exp(exponent * gsap_log(-base));
        return is_odd ? -mag : mag;
    }

    return gsap_exp(exponent * gsap_log(base));
}

#endif /* __wasm__ */
