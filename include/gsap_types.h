#ifndef GSAP_TYPES_H
#define GSAP_TYPES_H

#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>

#ifdef __wasm__
#define GSAP_EXPORT __attribute__((visibility("default")))
#else
#define GSAP_EXPORT
#endif

/* Generational handle encoding:
 *   bits [0..19]  : slot index (up to 1,048,575 slots)
 *   bits [20..31] : generation (1..4095, 0 = invalid)
 * Aligned with specs/tla/GsapEngine.tla & specs/antt/src/Lib.antt
 */
typedef uint32_t gsap_handle_t;

enum {
    GSAP_INVALID_HANDLE = 0u,
    GSAP_SLOT_BITS      = 20u,
    GSAP_SLOT_MASK      = 0x000FFFFFu,
    GSAP_GEN_MAX        = 4095u
};

/* Built-in SoA property channels per target (16 channels) */
typedef enum {
    GSAP_PROP_X          = 0,
    GSAP_PROP_Y          = 1,
    GSAP_PROP_Z          = 2,
    GSAP_PROP_SCALE_X    = 3,
    GSAP_PROP_SCALE_Y    = 4,
    GSAP_PROP_ROTATION   = 5,
    GSAP_PROP_ROTATION_X = 6,
    GSAP_PROP_ROTATION_Y = 7,
    GSAP_PROP_SKEW_X     = 8,
    GSAP_PROP_SKEW_Y     = 9,
    GSAP_PROP_OPACITY    = 10,
    GSAP_PROP_WIDTH      = 11,
    GSAP_PROP_HEIGHT     = 12,
    GSAP_PROP_COLOR_R    = 13,
    GSAP_PROP_COLOR_G    = 14,
    GSAP_PROP_COLOR_B    = 15,
    GSAP_PROP_COUNT      = 16
} gsap_prop_t;

enum {
    GSAP_TRANSFORM_MASK = 0x03FFu, /* bits 0..9  */
    GSAP_OPACITY_MASK   = (1u << 10),
    GSAP_SIZE_MASK      = (1u << 11) | (1u << 12),
    GSAP_COLOR_MASK     = (1u << 13) | (1u << 14) | (1u << 15)
};

/* Tween lifecycle states (aligned with AnTT TweenState & TLA+ STATES) */
typedef enum {
    GSAP_STATE_FREE      = 0,
    GSAP_STATE_ACTIVE    = 1,
    GSAP_STATE_PAUSED    = 2,
    GSAP_STATE_COMPLETED = 3
} gsap_state_t;

/* Overwrite modes */
typedef enum {
    GSAP_OVERWRITE_NONE = 0,
    GSAP_OVERWRITE_ALL  = 1,
    GSAP_OVERWRITE_AUTO = 2
} gsap_overwrite_t;

/* Built-in ease IDs */
typedef enum {
    GSAP_EASE_NONE          = 0,
    GSAP_EASE_POWER1_IN     = 1,
    GSAP_EASE_POWER1_OUT    = 2,
    GSAP_EASE_POWER1_INOUT  = 3,
    GSAP_EASE_POWER2_IN     = 4,
    GSAP_EASE_POWER2_OUT    = 5,
    GSAP_EASE_POWER2_INOUT  = 6,
    GSAP_EASE_POWER3_IN     = 7,
    GSAP_EASE_POWER3_OUT    = 8,
    GSAP_EASE_POWER3_INOUT  = 9,
    GSAP_EASE_POWER4_IN     = 10,
    GSAP_EASE_POWER4_OUT    = 11,
    GSAP_EASE_POWER4_INOUT  = 12,
    GSAP_EASE_SINE_IN       = 13,
    GSAP_EASE_SINE_OUT      = 14,
    GSAP_EASE_SINE_INOUT    = 15,
    GSAP_EASE_EXPO_IN       = 16,
    GSAP_EASE_EXPO_OUT      = 17,
    GSAP_EASE_EXPO_INOUT    = 18,
    GSAP_EASE_CIRC_IN       = 19,
    GSAP_EASE_CIRC_OUT      = 20,
    GSAP_EASE_CIRC_INOUT    = 21,
    GSAP_EASE_BACK_IN       = 22,
    GSAP_EASE_BACK_OUT      = 23,
    GSAP_EASE_BACK_INOUT    = 24,
    GSAP_EASE_ELASTIC_IN    = 25,
    GSAP_EASE_ELASTIC_OUT   = 26,
    GSAP_EASE_ELASTIC_INOUT = 27,
    GSAP_EASE_BOUNCE_IN     = 28,
    GSAP_EASE_BOUNCE_OUT    = 29,
    GSAP_EASE_BOUNCE_INOUT  = 30,
    GSAP_EASE_STEPS               = 31,
    GSAP_EASE_SLOW                = 32,
    GSAP_EASE_ROUGH               = 33,
    GSAP_EASE_SLOW_YOYO           = 34,
    GSAP_EASE_EXPO_SCALE          = 35,
    GSAP_EASE_CUSTOM_BOUNCE       = 36,
    GSAP_EASE_CUSTOM_WIGGLE       = 37,
    GSAP_EASE_CUSTOM_BOUNCE_SQUASH = 38,
    GSAP_EASE_SPRING              = 39,
    GSAP_EASE_CUSTOM_BASE         = 64
} gsap_ease_t;

/* Portable C11/C23 16-byte alignment specifier */
#if defined(__STDC_VERSION__) && __STDC_VERSION__ >= 202311L
#define GSAP_ALIGN16 alignas(16)
#elif defined(__STDC_VERSION__) && __STDC_VERSION__ >= 201112L
#define GSAP_ALIGN16 _Alignas(16)
#elif defined(__GNUC__) || defined(__clang__)
#define GSAP_ALIGN16 __attribute__((aligned(16)))
#else
#define GSAP_ALIGN16
#endif

/* Callback event bitflags */
enum {
    GSAP_CB_START            = (1u << 0),
    GSAP_CB_UPDATE           = (1u << 1),
    GSAP_CB_REPEAT           = (1u << 2),
    GSAP_CB_COMPLETE         = (1u << 3),
    GSAP_CB_REVERSE_COMPLETE = (1u << 4)
};

/* Event types emitted to zero-copy JS event buffer (upper bit GSAP_EV_TL_BIT tags timeline events) */
#define GSAP_EV_TL_BIT (1u << 16)
#define GSAP_EV_TYPE_MASK 0xFFFFu

typedef enum {
    GSAP_EV_NONE             = 0,
    GSAP_EV_START            = 1,
    GSAP_EV_UPDATE           = 2,
    GSAP_EV_REPEAT           = 3,
    GSAP_EV_COMPLETE         = 4,
    GSAP_EV_CALL             = 5,
    GSAP_EV_REVERSE_COMPLETE = 6
} gsap_event_type_t;

typedef struct {
    uint32_t handle;
    uint32_t type;
} gsap_event_t;

/* Stagger origin modes */
typedef enum {
    GSAP_STAGGER_START  = 0,
    GSAP_STAGGER_END    = 1,
    GSAP_STAGGER_CENTER = 2,
    GSAP_STAGGER_EDGES  = 3,
    GSAP_STAGGER_RANDOM = 4
} gsap_stagger_from_t;

typedef enum {
    GSAP_STAGGER_AXIS_BOTH = 0,
    GSAP_STAGGER_AXIS_X    = 1,
    GSAP_STAGGER_AXIS_Y    = 2
} gsap_stagger_axis_t;

/* Tween plugin kinds */
typedef enum {
    GSAP_PLUGIN_NONE       = 0,
    GSAP_PLUGIN_PHYSICS2D  = 1,
    GSAP_PLUGIN_MOTIONPATH = 2,
    GSAP_PLUGIN_MORPHSVG   = 3
} gsap_plugin_kind_t;

#endif /* GSAP_TYPES_H */
