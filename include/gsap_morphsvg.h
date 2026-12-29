#ifndef GSAP_MORPHSVG_H
#define GSAP_MORPHSVG_H

#include "gsap_types.h"

#define GSAP_MORPH_MAX_SHAPES  64
#define GSAP_MORPH_MAX_SEGS    128
#define GSAP_MORPH_MAX_COORDS  (GSAP_MORPH_MAX_SEGS * 8)

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    uint8_t  used;
    uint8_t  closed;
    uint32_t seg_count;
    uint64_t move_mask[2]; /* bit i == 1 if segment i begins a new subpath */
    /* Flat [x0,y0, x1,y1, x2,y2, x3,y3] per segment (16-byte aligned for SIMD128!) */
    GSAP_ALIGN16 double start_coords[GSAP_MORPH_MAX_COORDS];
    GSAP_ALIGN16 double diff_coords[GSAP_MORPH_MAX_COORDS];
    GSAP_ALIGN16 double out_coords[GSAP_MORPH_MAX_COORDS];
} gsap_morph_pair_t;

typedef struct {
    gsap_morph_pair_t pairs[GSAP_MORPH_MAX_SHAPES];
    uint32_t count;
} gsap_morph_registry_t;

void gsap_morph_registry_init(gsap_morph_registry_t *reg);

/* Parse SVG path d-string (M/L/H/V/C/S/Q/T/A/Z absolute & relative) into cubic Bezier segments.
 * Returns number of parsed segments (<= max_segs).
 */
uint32_t gsap_morph_parse_svg(
    const char *d,
    double *out_coords,
    uint32_t max_segs,
    uint8_t *out_closed
);

/* Prepare a morph pair between two SVG path strings:
 *  - parses both to cubic Beziers (including A/a elliptical arcs)
 *  - equalizes segment counts via longest-segment de Casteljau subdivision
 *  - finds optimal cyclic rotation + reverse winding (for closed shapes only)
 * Returns 1-based morph_id, or 0 on failure.
 */
uint32_t gsap_morph_create(
    gsap_morph_registry_t *reg,
    const char *from_svg,
    const char *to_svg,
    int auto_align
);

/* Interpolate morph pair at eased ratio `r` (uses WASM SIMD128 f64x2 when enabled!).
 * Writes seg_count * 8 doubles into pair->out_coords.
 */
uint32_t gsap_morph_eval(gsap_morph_registry_t *reg, uint32_t morph_id, double ratio);

/* Fast C/WASM fixed-point hundredths SVG path string formatter.
 * Writes NUL-terminated ASCII SVG path into out_buf (up to buf_cap bytes).
 * Returns byte length written (excluding NUL).
 */
uint32_t gsap_morph_to_svg(
    gsap_morph_registry_t *reg,
    uint32_t morph_id,
    double ratio,
    char *out_buf,
    uint32_t buf_cap
);

/* Direct pointer to interpolated flat cubic coordinates [x0,y0, x1,y1, x2,y2, x3,y3, ...] */
const double *gsap_morph_out_ptr(const gsap_morph_registry_t *reg, uint32_t morph_id);
uint32_t      gsap_morph_seg_count(const gsap_morph_registry_t *reg, uint32_t morph_id);
uint8_t       gsap_morph_is_closed(const gsap_morph_registry_t *reg, uint32_t morph_id);

#ifdef __cplusplus
}
#endif

#endif /* GSAP_MORPHSVG_H */
