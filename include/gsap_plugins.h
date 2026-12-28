#ifndef GSAP_PLUGINS_H
#define GSAP_PLUGINS_H

#include "gsap_types.h"
#include "gsap_ease.h"

#define GSAP_MAX_MOTION_PATHS 64
#define GSAP_MAX_PATH_SEGS    32
#define GSAP_PATH_ARC_SAMPLES 128

typedef struct {
    double velocity;
    double angle_deg;
    double acceleration;
    double accel_angle_deg;
    double gravity;
    double friction;
    /* Precomputed kinematics & damping */
    double vx;
    double vy;
    double ax;
    double ay;
    double damp_k;
    double inv_damp_k;
    double start_x;
    double start_y;
} gsap_physics2d_t;

typedef struct {
    uint8_t used;
    uint32_t seg_count;
    gsap_cubic_seg_t segs[GSAP_MAX_PATH_SEGS];
    double arc_lut[GSAP_PATH_ARC_SAMPLES + 1];
    double u_lut[GSAP_PATH_ARC_SAMPLES + 1]; /* O(1) uniform-progress -> curve parameter u */
    double total_length;
} gsap_motionpath_t;

typedef struct {
    gsap_motionpath_t paths[GSAP_MAX_MOTION_PATHS];
    uint32_t count;
} gsap_motionpath_registry_t;

typedef struct {
    double each;
    double amount;
    uint32_t from_mode;   /* gsap_stagger_from_t */
    uint32_t from_index;  /* optional explicit index if from_mode == 5 */
    uint32_t grid_rows;   /* 0 = 1D list */
    uint32_t grid_cols;
    uint32_t axis;        /* gsap_stagger_axis_t */
    uint32_t ease_id;
    double ease_p1;
    double ease_p2;
    uint32_t seed;
} gsap_stagger_t;

/* Physics2D */
void gsap_physics2d_init(
    gsap_physics2d_t *p,
    double start_x, double start_y,
    double velocity, double angle_deg,
    double acceleration, double accel_angle_deg,
    double gravity, double friction
);
void gsap_physics2d_eval(const gsap_physics2d_t *p, double t, double *out_x, double *out_y);

/* MotionPath */
void gsap_motionpath_registry_init(gsap_motionpath_registry_t *reg);
uint32_t gsap_motionpath_register(
    gsap_motionpath_registry_t *reg,
    const double *cubic_points,
    uint32_t seg_count
);
void gsap_motionpath_eval(
    const gsap_motionpath_registry_t *reg,
    uint32_t path_id,
    double progress,
    double *out_x,
    double *out_y,
    double *out_angle_deg
);

/* 2D & 3D Transform Matrices */
void gsap_build_matrix2d(
    double x, double y,
    double scale_x, double scale_y,
    double rotation_deg,
    double skew_x_deg, double skew_y_deg,
    double out6[6]
);
void gsap_build_matrix3d(
    double x, double y, double z,
    double scale_x, double scale_y,
    double rot_z_deg, double rot_x_deg, double rot_y_deg,
    double skew_x_deg, double skew_y_deg,
    double out16[16]
);

/* Snap */
double gsap_snap_increment(double value, double inc);

/* Color */
void gsap_color_lerp_rgb(
    double r0, double g0, double b0,
    double r1, double g1, double b1,
    double t,
    double *or_, double *og, double *ob
);

/* Stagger */
void gsap_stagger_compute(
    const gsap_ease_registry_t *ease_reg,
    const gsap_stagger_t *cfg,
    uint32_t count,
    double *out_delays
);

#endif /* GSAP_PLUGINS_H */
