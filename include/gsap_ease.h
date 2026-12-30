#ifndef GSAP_EASE_H
#define GSAP_EASE_H

#include "gsap_types.h"

#define GSAP_MAX_CUSTOM_EASES    64
#define GSAP_MAX_BEZIER_SEGMENTS 32
#define GSAP_EASE_LUT_SIZE       256

typedef struct {
    double x0, y0;
    double x1, y1;
    double x2, y2;
    double x3, y3;
} gsap_cubic_seg_t;

typedef struct {
    uint8_t used;
    uint32_t seg_count;
    gsap_cubic_seg_t segs[GSAP_MAX_BEZIER_SEGMENTS];
    double lut_y[GSAP_EASE_LUT_SIZE + 1];
} gsap_custom_ease_t;

typedef struct {
    gsap_custom_ease_t custom[GSAP_MAX_CUSTOM_EASES];
    uint32_t custom_count;
} gsap_ease_registry_t;

void gsap_ease_registry_init(gsap_ease_registry_t *reg);

/* Register a custom cubic-bezier ease from flat segment coordinates:
 * segs[i] = (x0,y0, x1,y1, x2,y2, x3,y3) with x in [0,1].
 * Returns ease_id >= GSAP_EASE_CUSTOM_BASE, or 0 on failure.
 */
uint32_t gsap_ease_register_cubic(
    gsap_ease_registry_t *reg,
    const double *points,
    uint32_t seg_count
);

/* Parse SVG path string "M0,0 C..." directly in C and register CustomEase */
uint32_t gsap_ease_register_svg(
    gsap_ease_registry_t *reg,
    const char *svg_path
);

/* Register a pre-sampled 257-entry custom ease LUT (e.g., from a JS ease function) */
uint32_t gsap_ease_register_lut(
    gsap_ease_registry_t *reg,
    const double *lut_257
);

/* Update an existing custom ease slot in-place (or allocate new if existing_id is invalid/0) */
uint32_t gsap_ease_update_lut(
    gsap_ease_registry_t *reg,
    uint32_t existing_id,
    const double *lut_257
);

uint32_t gsap_ease_update_svg(
    gsap_ease_registry_t *reg,
    uint32_t existing_id,
    const char *svg_path
);

/* Evaluate built-in or custom ease with optional parameters p1, p2:
 * - Back:    p1 = overshoot (default 1.70158 if <= 0)
 * - Elastic: p1 = amplitude (default 1.0), p2 = period (default 0.3 / 0.45)
 * - Steps:   p1 = steps (default 1.0), p2 = immediateStart (0 or 1)
 * - Slow:    p1 = linearRatio (default 0.7), p2 = power (default 0.7)
 * - Rough:   p1 = strength (default 1.0), p2 = points (default 20.0)
 */
double gsap_ease_eval(
    const gsap_ease_registry_t *reg,
    uint32_t ease_id,
    double p,
    double p1,
    double p2
);

#endif /* GSAP_EASE_H */
