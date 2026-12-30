#ifndef GSAP_H
#define GSAP_H

#include "gsap_types.h"
#include "gsap_ease.h"
#include "gsap_plugins.h"
#include "gsap_morphsvg.h"
#include "gsap_scrolltrigger.h"

#define GSAP_MAX_LABELS_PER_TL 32
#define GSAP_LABEL_NAME_LEN    32
#define GSAP_NO_SLOT           0xFFFFFFFFu
#define GSAP_MAX_BULK_BATCHES  64u

#ifdef __cplusplus
extern "C" {
#endif

/* Tween internal flags */
enum {
    GSAP_TW_FLAG_INITED              = (1u << 0),
    GSAP_TW_FLAG_YOYO                = (1u << 1),
    GSAP_TW_FLAG_REVERSED            = (1u << 2),
    GSAP_TW_FLAG_FROM                = (1u << 3),
    GSAP_TW_FLAG_FROM_TO             = (1u << 4),
    GSAP_TW_FLAG_AUTO_ROTATE         = (1u << 5),
    GSAP_TW_FLAG_HAS_SNAP            = (1u << 6),
    GSAP_TW_FLAG_COMPLETED_EV        = (1u << 7),
    GSAP_TW_FLAG_STARTED_EV          = (1u << 8),
    GSAP_TW_FLAG_DELAYED_CALL        = (1u << 9),
    GSAP_TW_FLAG_COMMITTED           = (1u << 10),
    GSAP_TW_FLAG_AUTO_FREE           = (1u << 11),
    GSAP_TW_FLAG_LINKED_TARGET       = (1u << 12),
    GSAP_TW_FLAG_IMMEDIATE_RENDER    = (1u << 13),
    GSAP_TW_FLAG_START_PAUSED        = (1u << 14),
    GSAP_TW_FLAG_RENDERED            = (1u << 15),
    GSAP_TW_FLAG_NO_IMMEDIATE_RENDER = (1u << 16),
    GSAP_TW_FLAG_OVERWRITE_DONE      = (1u << 17),
    GSAP_TW_FLAG_HAS_JS_DRIVER       = (1u << 18)
};

typedef struct {
    uint8_t  prop_id;
    uint8_t  active;
    uint16_t _pad;
    uint32_t next_track; /* intrusive linked list (per-tween or free list) */
    double   from_val;
    double   to_val;
    double   start_val;
    double   change_val;
} gsap_track_t;

typedef struct {
    /* Hot read-only steady-state tick fields (bytes 0..119 = exact 2 cache lines for 1..3 props!) */
    uint8_t  state;
    uint8_t  plugin_kind;
    uint8_t  cb_flags;
    uint8_t  inline_count;
    uint16_t gen;
    uint16_t prop_mask;

    uint32_t target_id;
    uint32_t timeline_slot;
    uint32_t flags;
    uint32_t ease_id;
    int32_t  repeat;         /* -1 = infinite, 0..N */
    uint8_t  inline_prop[4];

    double   start_time;     /* start offset on parent timeline (includes delay) */
    double   duration;
    double   time_scale;
    double   ease_p1;
    double   ease_p2;

    /* Inline 4-track hot cache interleaved [start, change] (0..2 live inside bytes 72..119!) */
    double   inline_sc[4][2];

    /* Cold lifecycle, linked-list & plugin fields (untouched during steady-state active ticks!) */
    uint8_t  overwrite;
    uint8_t  _cold_pad[3];
    uint32_t track_head;
    uint32_t track_count;
    uint32_t tl_next;        /* per-timeline intrusive linked list (timeline_slot > 0) */
    uint32_t next_on_target; /* per-target O(1) intrusive doubly-linked list */
    uint32_t prev_on_target;
    uint32_t active_pos;     /* dense active list position (root timeline only) */
    uint32_t iteration;
    uint32_t plugin_idx;
    double   local_time;     /* current local iteration time [0..duration] */
    double   total_time;     /* current total time [0..total_dur] */
    double   repeat_delay;
    double   prev_total_time;
    double   snap_inc;
    double   auto_rotate_offset;
} gsap_tween_t;

typedef struct {
    char   name[GSAP_LABEL_NAME_LEN];
    double time;
} gsap_label_t;

typedef struct {
    uint8_t  state;
    uint8_t  cb_flags;
    uint16_t gen;
    uint32_t parent_slot;    /* GSAP_NO_SLOT for root */
    uint16_t parent_gen;     /* generation of parent_slot when attached */
    uint16_t _pad;
    uint32_t first_tween;    /* intrusive head of child tweens owned by this timeline */
    uint32_t flags;          /* YOYO, REVERSED, COMPLETED_EV, STARTED_EV */
    double   start_time;
    double   duration;       /* auto-computed from children */
    double   time_scale;
    double   repeat_delay;
    double   raw_time;       /* accumulated un-modulo total time */
    double   local_time;     /* effective local time seen by children */
    int32_t  repeat;
    uint32_t iteration;
    uint32_t label_count;
    gsap_label_t labels[GSAP_MAX_LABELS_PER_TL];
} gsap_timeline_t;

typedef struct {
    uint8_t  active;
    uint8_t  yoyo;
    uint8_t  prop_count;
    uint8_t  inited;
    uint8_t  has_stagger;
    uint8_t  has_kills;
    uint16_t prop_mask;
    uint16_t uniform_mask;
    uint32_t first_target;
    uint32_t count;
    uint32_t active_targets;
    uint32_t prop_ids[GSAP_PROP_COUNT];
    double   to_vals[GSAP_PROP_COUNT];
    double   uniform_starts[GSAP_PROP_COUNT];
    uint32_t data_offset;   /* offset in bulk_starts */
    uint32_t delay_offset;  /* offset in bulk_starts for staggered delays */
    uint32_t kill_offset;   /* offset in bulk_kill_masks */
    uint32_t ease_id;
    double   ease_p1;
    double   ease_p2;
    double   start_time;
    double   duration;
    double   max_delay;
    double   prev_raw;
    double   time_scale;
    double   local_time;
    int32_t  repeat;
    uint32_t gen;
    uint8_t  paused;
    uint8_t  reversed;
} gsap_bulk_batch_t;

typedef struct gsap_engine_s {
    uint32_t max_targets;
    uint32_t max_tweens;
    uint32_t max_tracks;
    uint32_t max_timelines;
    uint32_t max_events;
    uint32_t max_physics;
    uint32_t max_bulk_doubles;
    uint32_t max_bulk_kills;

    uint32_t target_count;
    uint32_t active_count;
    uint32_t free_tween_top;
    uint32_t free_track_head;
    uint32_t free_physics_top;
    uint32_t timeline_count;
    uint32_t bulk_batch_count;
    uint32_t bulk_double_cursor;
    uint32_t bulk_kill_cursor;
    uint32_t last_bulk_handle;

    /* In-tick iteration state for O(1) swap-safe overwrite removal */
    uint32_t in_tick;
    uint32_t tick_i;

    /* SoA property channels: channels[prop * max_targets + target_id] */
    double   *channels;
    /* Contiguous SIMD128-aligned bulk SoA start & delay buffer (bulk_changes eliminated!) */
    double   *bulk_starts;
    /* Per-target active prop masks for bulk batch kill/overwrite */
    uint16_t *bulk_kill_masks;
    /* Optional packed 2D/3D matrix scratch */
    double   *matrix_scratch;

    /* Dirty tracking (TLA+ DirtyListUnique) */
    uint32_t *dirty_bits;
    uint32_t *dirty_list;
    uint16_t *dirty_mask;
    uint32_t  dirty_count;
    uint32_t  track_dirty;

    /* Per-target tween list heads for O(1) overwrite/killTweensOf */
    uint32_t *target_tween_head;

    /* Pools */
    gsap_tween_t      *tweens;
    uint32_t          *active_tweens;
    uint32_t          *free_tweens;
    gsap_track_t      *tracks;
    gsap_timeline_t   *timelines;
    gsap_physics2d_t  *physics;
    uint32_t          *free_physics;
    gsap_bulk_batch_t  bulk_batches[GSAP_MAX_BULK_BATCHES];

    /* Event ring buffer (TLA+ EventQueueBounded) */
    gsap_event_t *events;
    uint32_t      event_count;
    uint32_t      event_dropped;

    /* Registries */
    gsap_ease_registry_t       eases;
    gsap_motionpath_registry_t paths;
    gsap_morph_registry_t      morphs;
    gsap_scroll_registry_t     scrolls;

    /* Scratch buffer for bulk stagger delays */
    double   *stagger_scratch;
    /* Dedicated strict-aliasing-clean ease cache for staggered bulk batches */
    uint64_t *ease_cache_keys;
    double   *ease_cache_vals;
    uint32_t  ease_cache_cap;
} gsap_engine_t;

/* Sizing & Lifecycle */
size_t gsap_engine_required_bytes(
    uint32_t max_targets,
    uint32_t max_tweens,
    uint32_t max_timelines,
    uint32_t max_events
);

gsap_engine_t *gsap_engine_init(
    void *memory,
    size_t memory_bytes,
    uint32_t max_targets,
    uint32_t max_tweens,
    uint32_t max_timelines,
    uint32_t max_events
);

void gsap_engine_reset(gsap_engine_t *e);

/* Targets */
uint32_t gsap_target_create(gsap_engine_t *e);
uint32_t gsap_targets_create_bulk(gsap_engine_t *e, uint32_t count);
void     gsap_target_set(gsap_engine_t *e, uint32_t target_id, uint32_t prop_id, double value);
double   gsap_target_get(const gsap_engine_t *e, uint32_t target_id, uint32_t prop_id);
double  *gsap_channel_ptr(gsap_engine_t *e, uint32_t prop_id);

/* Tweens */
gsap_handle_t gsap_tween_begin(
    gsap_engine_t *e,
    uint32_t target_id,
    gsap_handle_t timeline_handle,
    double duration,
    double delay,
    uint32_t ease_id,
    double ease_p1,
    double ease_p2,
    int32_t repeat,
    double repeat_delay,
    uint32_t yoyo,
    uint32_t overwrite,
    uint32_t cb_flags,
    uint32_t mode_flags /* 0=to, FROM, FROM_TO, START_PAUSED, REVERSED, IMMEDIATE_RENDER */
);

int gsap_tween_add_prop(
    gsap_engine_t *e,
    gsap_handle_t tween_handle,
    uint32_t prop_id,
    double from_val,
    double to_val
);

void gsap_tween_set_snap(gsap_engine_t *e, gsap_handle_t tween_handle, double snap_inc);

int gsap_tween_attach_physics2d(
    gsap_engine_t *e,
    gsap_handle_t tween_handle,
    double velocity, double angle_deg,
    double acceleration, double accel_angle_deg,
    double gravity, double friction
);

int gsap_tween_attach_motionpath(
    gsap_engine_t *e,
    gsap_handle_t tween_handle,
    uint32_t path_id,
    uint32_t auto_rotate
);

int gsap_tween_attach_motionpath_ex(
    gsap_engine_t *e,
    gsap_handle_t tween_handle,
    uint32_t path_id,
    uint32_t auto_rotate,
    double auto_rotate_offset
);

int gsap_tween_attach_morphsvg(
    gsap_engine_t *e,
    gsap_handle_t tween_handle,
    uint32_t morph_id
);

void gsap_tween_commit(gsap_engine_t *e, gsap_handle_t tween_handle, double position_override, int has_position);

/* Ultra-fast Bulk Tween Creator (1 WASM call for N targets + stagger + SIMD128!) */
uint32_t gsap_to_bulk(
    gsap_engine_t *e,
    uint32_t first_target,
    uint32_t count,
    const uint32_t *prop_ids,
    const double *to_vals,
    uint32_t prop_count,
    double duration,
    double base_delay,
    uint32_t ease_id,
    double ease_p1,
    double ease_p2,
    int32_t repeat,
    uint32_t yoyo,
    uint32_t overwrite,
    const gsap_stagger_t *stagger
);

uint32_t gsap_last_bulk_handle(const gsap_engine_t *e);
void     gsap_bulk_pause(gsap_engine_t *e, uint32_t bh);
void     gsap_bulk_play(gsap_engine_t *e, uint32_t bh);
void     gsap_bulk_resume(gsap_engine_t *e, uint32_t bh);
void     gsap_bulk_reverse(gsap_engine_t *e, uint32_t bh);
void     gsap_bulk_restart(gsap_engine_t *e, uint32_t bh);
void     gsap_bulk_seek(gsap_engine_t *e, uint32_t bh, double time_sec);
void     gsap_bulk_progress(gsap_engine_t *e, uint32_t bh, double p);
double   gsap_bulk_get_progress(const gsap_engine_t *e, uint32_t bh);
int      gsap_bulk_is_active(const gsap_engine_t *e, uint32_t bh);
void     gsap_bulk_set_timescale(gsap_engine_t *e, uint32_t bh, double ts);
double   gsap_bulk_get_timescale(const gsap_engine_t *e, uint32_t bh);
void     gsap_bulk_set_duration(gsap_engine_t *e, uint32_t bh, double dur);
void     gsap_bulk_set_repeat(gsap_engine_t *e, uint32_t bh, int32_t repeat);
void     gsap_bulk_set_yoyo(gsap_engine_t *e, uint32_t bh, uint32_t yoyo);
void     gsap_bulk_kill(gsap_engine_t *e, uint32_t bh);

/* Delayed Call */
gsap_handle_t gsap_delayed_call(gsap_engine_t *e, double delay);

/* Tween Controls */
int    gsap_tween_is_valid(const gsap_engine_t *e, gsap_handle_t h);
int    gsap_tween_is_active(const gsap_engine_t *e, gsap_handle_t h);
void   gsap_tween_play(gsap_engine_t *e, gsap_handle_t h);
void   gsap_tween_pause(gsap_engine_t *e, gsap_handle_t h);
void   gsap_tween_resume(gsap_engine_t *e, gsap_handle_t h);
void   gsap_tween_reverse(gsap_engine_t *e, gsap_handle_t h);
void   gsap_tween_restart(gsap_engine_t *e, gsap_handle_t h);
void   gsap_tween_seek(gsap_engine_t *e, gsap_handle_t h, double time_sec);
void   gsap_tween_progress(gsap_engine_t *e, gsap_handle_t h, double p);
double gsap_tween_get_progress(const gsap_engine_t *e, gsap_handle_t h);
void   gsap_tween_set_timescale(gsap_engine_t *e, gsap_handle_t h, double ts);
double gsap_tween_get_timescale(const gsap_engine_t *e, gsap_handle_t h);
void   gsap_tween_set_cb_flags(gsap_engine_t *e, gsap_handle_t h, uint32_t cb_flags);
void   gsap_tween_set_duration(gsap_engine_t *e, gsap_handle_t h, double dur);
void   gsap_tween_set_delay(gsap_engine_t *e, gsap_handle_t h, double delay);
void   gsap_tween_set_repeat(gsap_engine_t *e, gsap_handle_t h, int32_t repeat);
void   gsap_tween_set_repeat_delay(gsap_engine_t *e, gsap_handle_t h, double rdelay);
void   gsap_tween_set_yoyo(gsap_engine_t *e, gsap_handle_t h, uint32_t yoyo);
void   gsap_tween_set_start_time(gsap_engine_t *e, gsap_handle_t h, double start_time);
void   gsap_tween_kill(gsap_engine_t *e, gsap_handle_t h);
void   gsap_kill_tweens_of(gsap_engine_t *e, uint32_t target_id, uint16_t prop_mask);
int    gsap_tween_strip_props(gsap_engine_t *e, gsap_handle_t tw_h, uint16_t prop_mask);
int    gsap_tween_reparent(gsap_engine_t *e, gsap_handle_t tw_h, gsap_handle_t parent_tl_h, double pos, int has_pos);

/* Timelines */
gsap_handle_t gsap_timeline_create(
    gsap_engine_t *e,
    gsap_handle_t parent_handle,
    double delay,
    int32_t repeat,
    double repeat_delay,
    uint32_t yoyo,
    uint32_t paused,
    uint32_t cb_flags
);
int    gsap_timeline_add_label(gsap_engine_t *e, gsap_handle_t tl_h, const char *name, double time_sec);
double gsap_timeline_get_label(const gsap_engine_t *e, gsap_handle_t tl_h, const char *name);
int    gsap_timeline_remove_label(gsap_engine_t *e, gsap_handle_t tl_h, const char *name);
void   gsap_timeline_clear_labels(gsap_engine_t *e, gsap_handle_t tl_h);
int    gsap_timeline_shift_children(gsap_engine_t *e, gsap_handle_t tl_h, double delta_sec, uint32_t adjust_labels, double ignore_before_sec);
int    gsap_timeline_clear(gsap_engine_t *e, gsap_handle_t tl_h, uint32_t clear_labels);
double gsap_timeline_duration(const gsap_engine_t *e, gsap_handle_t tl_h);
double gsap_timeline_get_time(const gsap_engine_t *e, gsap_handle_t tl_h);
int    gsap_timeline_is_active(const gsap_engine_t *e, gsap_handle_t tl_h);
void   gsap_timeline_set_cb_flags(gsap_engine_t *e, gsap_handle_t tl_h, uint32_t cb_flags);
void   gsap_timeline_set_delay(gsap_engine_t *e, gsap_handle_t tl_h, double delay);
void   gsap_timeline_set_repeat(gsap_engine_t *e, gsap_handle_t tl_h, int32_t repeat);
void   gsap_timeline_set_repeat_delay(gsap_engine_t *e, gsap_handle_t tl_h, double rdelay);
void   gsap_timeline_set_yoyo(gsap_engine_t *e, gsap_handle_t tl_h, uint32_t yoyo);
void   gsap_timeline_set_start_time(gsap_engine_t *e, gsap_handle_t tl_h, double start_time);
void   gsap_timeline_play(gsap_engine_t *e, gsap_handle_t tl_h);
void   gsap_timeline_pause(gsap_engine_t *e, gsap_handle_t tl_h);
void   gsap_timeline_resume(gsap_engine_t *e, gsap_handle_t tl_h);
void   gsap_timeline_reverse(gsap_engine_t *e, gsap_handle_t tl_h);
void   gsap_timeline_restart(gsap_engine_t *e, gsap_handle_t tl_h);
void   gsap_timeline_seek(gsap_engine_t *e, gsap_handle_t tl_h, double time_sec);
void   gsap_timeline_progress(gsap_engine_t *e, gsap_handle_t tl_h, double p);
void   gsap_timeline_total_progress(gsap_engine_t *e, gsap_handle_t tl_h, double tp);
double gsap_timeline_get_progress(const gsap_engine_t *e, gsap_handle_t tl_h);
void   gsap_timeline_set_timescale(gsap_engine_t *e, gsap_handle_t tl_h, double ts);
double gsap_timeline_get_timescale(const gsap_engine_t *e, gsap_handle_t tl_h);
int    gsap_timeline_reparent(gsap_engine_t *e, gsap_handle_t child_tl_h, gsap_handle_t parent_tl_h, double pos, int has_pos);
void   gsap_timeline_kill(gsap_engine_t *e, gsap_handle_t tl_h);

/* Main Ticker (ONE call per frame!) */
void     gsap_set_track_dirty(gsap_engine_t *e, uint32_t enabled);
uint32_t gsap_tick(gsap_engine_t *e, double dt);
uint32_t gsap_active_total_count(const gsap_engine_t *e);

/* Zero-copy Dirty & Event Buffer Accessors */
uint32_t      gsap_dirty_count(const gsap_engine_t *e);
const uint32_t *gsap_dirty_list_ptr(const gsap_engine_t *e);
const uint16_t *gsap_dirty_mask_ptr(const gsap_engine_t *e);
uint32_t      gsap_event_count(const gsap_engine_t *e);
const gsap_event_t *gsap_events_ptr(const gsap_engine_t *e);
void          gsap_clear_frame_buffers(gsap_engine_t *e);

/* Compute 2D or 3D matrix for target directly into engine scratch or caller buffer */
void gsap_target_matrix2d(const gsap_engine_t *e, uint32_t target_id, double out6[6]);
void gsap_target_matrix3d(const gsap_engine_t *e, uint32_t target_id, double out16[16]);

#ifdef __cplusplus
}
#endif

#endif /* GSAP_H */
