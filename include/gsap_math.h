#ifndef GSAP_MATH_H
#define GSAP_MATH_H

#include <stdint.h>

#define GSAP_PI       3.14159265358979323846
#define GSAP_TWO_PI   6.28318530717958647692
#define GSAP_HALF_PI  1.57079632679489661923
#define GSAP_DEG2RAD  0.01745329251994329577
#define GSAP_RAD2DEG  57.2957795130823208768

static inline int gsap_is_finite(double x) {
    return (x == x) && ((x - x) == 0.0);
}

static inline double gsap_safe_f64(double x, double fallback) {
    return gsap_is_finite(x) ? x : fallback;
}

static inline double gsap_fabs(double x) {
    return __builtin_fabs(x);
}

static inline double gsap_sqrt(double x) {
    if (!(x == x) || x <= 0.0) return 0.0;
    return __builtin_sqrt(x);
}

static inline double gsap_floor(double x) {
    return __builtin_floor(x);
}

static inline double gsap_ceil(double x) {
    return __builtin_ceil(x);
}

static inline double gsap_clamp01(double x) {
    if (!(x == x) || x <= 0.0) return 0.0;
    return x >= 1.0 ? 1.0 : x;
}

static inline double gsap_min(double a, double b) {
    return a < b ? a : b;
}

static inline double gsap_max(double a, double b) {
    return a > b ? a : b;
}

double gsap_sin(double x);
double gsap_cos(double x);
double gsap_tan(double x);
double gsap_atan2(double y, double x);
double gsap_asin(double x);
double gsap_exp(double x);
double gsap_log(double x);
double gsap_pow(double base, double exponent);
double gsap_fmod(double x, double y);

#endif /* GSAP_MATH_H */
