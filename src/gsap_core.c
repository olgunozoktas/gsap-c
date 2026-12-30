#include "../include/gsap.h"
#include "../include/gsap_math.h"
#include "../include/gsap_verified.h"

#ifdef __wasm_simd128__
#include <wasm_simd128.h>
#endif

/* Freestanding string & memory helpers (zero libc dependency for wasm32) */
static int str_eq(const char *a, const char *b) {
    while (*a && *b) {
        if (*a != *b) return 0;
        a++; b++;
    }
    return *a == *b;
}

static void str_copy(char *dst, const char *src, size_t max_len) {
    if (max_len == 0) return;
    size_t i = 0;
    while (i + 1 < max_len && src[i]) {
        dst[i] = src[i];
        i++;
    }
    dst[i] = '\0';
}

static void mem_zero(void *ptr, size_t n) {
    uint8_t *p = (uint8_t *)ptr;
    for (size_t i = 0; i < n; i++) p[i] = 0;
}

/* ---- Checked Arena Sizing & Allocation ---- */

#define GSAP_MAX_SAFE_TARGETS   1048575u
#define GSAP_MAX_SAFE_TWEENS    1048575u
#define GSAP_MAX_SAFE_TIMELINES 65536u
#define GSAP_MAX_SAFE_EVENTS    262144u

static int checked_add_sz(size_t a, size_t b, size_t *out) {
    if (b > ((size_t)-1) - a) return 0;
    *out = a + b;
    return 1;
}

static int checked_mul_sz(size_t a, size_t b, size_t *out) {
    if (a != 0 && b > ((size_t)-1) / a) return 0;
    *out = a * b;
    return 1;
}

static int checked_align16_sz(size_t v, size_t *out) {
    if (v > ((size_t)-1) - 15u) return 0;
    *out = (v + 15u) & ~((size_t)15u);
    return 1;
}

static int add_aligned_chunk(size_t *total, size_t count, size_t elem_sz) {
    size_t bytes = 0, aligned = 0;
    if (!checked_mul_sz(count, elem_sz, &bytes)) return 0;
    if (!checked_align16_sz(bytes, &aligned)) return 0;
    return checked_add_sz(*total, aligned, total);
}

static size_t align16_sz(size_t v) {
    return (v + 15u) & ~((size_t)15u);
}

static inline size_t channel_idx(uint32_t prop_id, uint32_t max_targets, uint32_t tid) {
    if (max_targets == 65536u && prop_id < 16u && tid < 65536u) {
        return (size_t)gsap_v_channel_offset_64k(prop_id, tid);
    }
    return gsap_v_channel_offset(prop_id, max_targets, tid);
}

size_t gsap_engine_required_bytes(
    uint32_t max_targets,
    uint32_t max_tweens,
    uint32_t max_timelines,
    uint32_t max_events
) {
    if (max_targets > GSAP_MAX_SAFE_TARGETS || max_tweens > GSAP_MAX_SAFE_TWEENS ||
        max_timelines > GSAP_MAX_SAFE_TIMELINES || max_events > GSAP_MAX_SAFE_EVENTS) {
        return 0u;
    }
    if (max_targets < 1u) max_targets = 1u;
    if (max_tweens < 1u) max_tweens = 1u;
    if (max_timelines < 2u) max_timelines = 2u;
    if (max_events < 16u) max_events = 16u;

    uint32_t max_tracks = gsap_v_track_pool_cap(max_tweens);
    uint32_t max_physics = max_tweens; /* full capacity: 0 particle drops at N=max_tweens! */
    uint32_t max_bulk_doubles = max_targets * 8u; /* starts + stagger delays (bulk_changes eliminated!) */
    uint32_t max_bulk_kills = max_targets * 2u;
    uint32_t bitset_words = gsap_v_bitset_words_needed(max_targets);

    size_t total = 0;
    if (!add_aligned_chunk(&total, 1u, sizeof(gsap_engine_t))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)GSAP_PROP_COUNT * (size_t)max_targets, sizeof(double))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_bulk_doubles, sizeof(double))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_bulk_kills, sizeof(uint16_t))) return 0u;
    if (!add_aligned_chunk(&total, 16u, sizeof(double))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)bitset_words, sizeof(uint32_t))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_targets, sizeof(uint32_t))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_targets, sizeof(uint16_t))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_targets, sizeof(uint32_t))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_tweens, sizeof(gsap_tween_t))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_tweens, sizeof(uint32_t))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_tweens, sizeof(uint32_t))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_tracks, sizeof(gsap_track_t))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_timelines, sizeof(gsap_timeline_t))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_physics, sizeof(gsap_physics2d_t))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_physics, sizeof(uint32_t))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_events, sizeof(gsap_event_t))) return 0u;
    if (!add_aligned_chunk(&total, (size_t)max_targets, sizeof(double))) return 0u;
    uint32_t ec_cap = (max_targets >= 8192u) ? 4096u : ((max_targets >= 2048u) ? 1024u : 0u);
    if (ec_cap > 0u) {
        if (!add_aligned_chunk(&total, (size_t)ec_cap, sizeof(uint64_t))) return 0u;
        if (!add_aligned_chunk(&total, (size_t)ec_cap, sizeof(double))) return 0u;
    }
    if (!checked_add_sz(total, 64u, &total)) return 0u;
    return total;
}

static void *arena_alloc(uint8_t **cursor, size_t bytes) {
    void *ptr = *cursor;
    *cursor += align16_sz(bytes);
    return ptr;
}

gsap_engine_t *gsap_engine_init(
    void *memory,
    size_t memory_bytes,
    uint32_t max_targets,
    uint32_t max_tweens,
    uint32_t max_timelines,
    uint32_t max_events
) {
    if (!memory) return NULL;
    if (max_targets > GSAP_MAX_SAFE_TARGETS || max_tweens > GSAP_MAX_SAFE_TWEENS ||
        max_timelines > GSAP_MAX_SAFE_TIMELINES || max_events > GSAP_MAX_SAFE_EVENTS) {
        return NULL;
    }
    if (max_targets < 1u) max_targets = 1u;
    if (max_tweens < 1u) max_tweens = 1u;
    if (max_timelines < 2u) max_timelines = 2u;
    if (max_events < 16u) max_events = 16u;

    size_t req = gsap_engine_required_bytes(max_targets, max_tweens, max_timelines, max_events);
    if (req == 0u || memory_bytes < req) return NULL;

    uintptr_t raw_addr = (uintptr_t)memory;
    uintptr_t aligned_addr = (raw_addr + 15u) & ~(uintptr_t)15u;
    size_t pad = (size_t)(aligned_addr - raw_addr);
    if (pad >= 64u || memory_bytes < req) return NULL;

    mem_zero(memory, req);
    uint8_t *cur = (uint8_t *)aligned_addr;

    gsap_engine_t *e = (gsap_engine_t *)arena_alloc(&cur, sizeof(gsap_engine_t));
    e->max_targets      = max_targets;
    e->max_tweens       = max_tweens;
    e->max_tracks       = gsap_v_track_pool_cap(max_tweens);
    e->max_timelines    = max_timelines;
    e->max_events       = max_events;
    e->max_physics      = max_tweens;
    e->max_bulk_doubles = max_targets * 8u;
    e->max_bulk_kills   = max_targets * 2u;

    uint32_t bitset_words = gsap_v_bitset_words_needed(max_targets);

    e->channels          = (double *)arena_alloc(&cur, (size_t)GSAP_PROP_COUNT * max_targets * sizeof(double));
    e->bulk_starts       = (double *)arena_alloc(&cur, (size_t)e->max_bulk_doubles * sizeof(double));
    e->bulk_kill_masks   = (uint16_t *)arena_alloc(&cur, (size_t)e->max_bulk_kills * sizeof(uint16_t));
    e->matrix_scratch    = (double *)arena_alloc(&cur, 16u * sizeof(double));
    e->dirty_bits        = (uint32_t *)arena_alloc(&cur, (size_t)bitset_words * sizeof(uint32_t));
    e->dirty_list        = (uint32_t *)arena_alloc(&cur, (size_t)max_targets * sizeof(uint32_t));
    e->dirty_mask        = (uint16_t *)arena_alloc(&cur, (size_t)max_targets * sizeof(uint16_t));
    e->target_tween_head = (uint32_t *)arena_alloc(&cur, (size_t)max_targets * sizeof(uint32_t));
    e->tweens            = (gsap_tween_t *)arena_alloc(&cur, (size_t)max_tweens * sizeof(gsap_tween_t));
    e->active_tweens     = (uint32_t *)arena_alloc(&cur, (size_t)max_tweens * sizeof(uint32_t));
    e->free_tweens       = (uint32_t *)arena_alloc(&cur, (size_t)max_tweens * sizeof(uint32_t));
    e->tracks            = (gsap_track_t *)arena_alloc(&cur, (size_t)e->max_tracks * sizeof(gsap_track_t));
    e->timelines         = (gsap_timeline_t *)arena_alloc(&cur, (size_t)max_timelines * sizeof(gsap_timeline_t));
    e->physics           = (gsap_physics2d_t *)arena_alloc(&cur, (size_t)e->max_physics * sizeof(gsap_physics2d_t));
    e->free_physics      = (uint32_t *)arena_alloc(&cur, (size_t)e->max_physics * sizeof(uint32_t));
    e->events            = (gsap_event_t *)arena_alloc(&cur, (size_t)max_events * sizeof(gsap_event_t));
    e->stagger_scratch   = (double *)arena_alloc(&cur, (size_t)max_targets * sizeof(double));
    uint32_t ec_cap      = (max_targets >= 8192u) ? 4096u : ((max_targets >= 2048u) ? 1024u : 0u);
    e->ease_cache_cap    = ec_cap;
    e->ease_cache_keys   = ec_cap ? (uint64_t *)arena_alloc(&cur, (size_t)ec_cap * sizeof(uint64_t)) : NULL;
    e->ease_cache_vals   = ec_cap ? (double *)arena_alloc(&cur, (size_t)ec_cap * sizeof(double)) : NULL;

    gsap_engine_reset(e);
    return e;
}

void gsap_engine_reset(gsap_engine_t *e) {
    if (!e) return;
    e->target_count       = 0;
    e->active_count       = 0;
    e->dirty_count        = 0;
    e->track_dirty        = 1u;
    e->event_count        = 0;
    e->event_dropped      = 0;
    e->bulk_batch_count   = 0;
    e->bulk_double_cursor = 0;
    e->bulk_kill_cursor   = 0;
    e->last_bulk_handle   = 0;
    e->in_tick            = 0;
    e->tick_i             = 0;

    /* Clear all channels so reset + createTargetGroup never leaks stale values */
    mem_zero(e->channels, (size_t)GSAP_PROP_COUNT * (size_t)e->max_targets * sizeof(double));

    for (uint32_t i = 0; i < GSAP_MAX_BULK_BATCHES; i++) {
        e->bulk_batches[i].active = 0u;
        e->bulk_batches[i].paused = 0u;
        e->bulk_batches[i].reversed = 0u;
        e->bulk_batches[i].gen = 0u;
        e->bulk_batches[i].time_scale = 1.0;
        e->bulk_batches[i].local_time = 0.0;
    }

    uint32_t bitset_words = gsap_v_bitset_words_needed(e->max_targets);
    for (uint32_t i = 0; i < bitset_words; i++) e->dirty_bits[i] = 0;
    for (uint32_t i = 0; i < e->max_targets; i++) {
        e->dirty_mask[i] = 0;
        e->target_tween_head[i] = GSAP_NO_SLOT;
    }

    /* Initialize free tween stack & generations (start gen = 1 per TLA+ Init) */
    e->free_tween_top = e->max_tweens;
    for (uint32_t i = 0; i < e->max_tweens; i++) {
        e->tweens[i].state = GSAP_STATE_FREE;
        e->tweens[i].gen = 1u;
        e->tweens[i].prop_mask = 0;
        e->tweens[i].flags = 0;
        e->tweens[i].track_head = GSAP_NO_SLOT;
        e->tweens[i].track_count = 0;
        e->tweens[i].tl_next = GSAP_NO_SLOT;
        e->tweens[i].next_on_target = GSAP_NO_SLOT;
        e->tweens[i].prev_on_target = GSAP_NO_SLOT;
        e->tweens[i].active_pos = GSAP_NO_SLOT;
        e->free_tweens[i] = e->max_tweens - 1u - i;
    }

    /* Initialize O(1) track freelist (zero leaks, zero interleaving aliasing!) */
    e->free_track_head = (e->max_tracks > 0u) ? 0u : GSAP_NO_SLOT;
    for (uint32_t i = 0; i < e->max_tracks; i++) {
        e->tracks[i].active = 0;
        e->tracks[i].next_track = (i + 1u < e->max_tracks) ? (i + 1u) : GSAP_NO_SLOT;
    }

    /* Initialize O(1) physics freelist */
    e->free_physics_top = e->max_physics;
    for (uint32_t i = 0; i < e->max_physics; i++) {
        e->free_physics[i] = e->max_physics - 1u - i;
    }

    /* Initialize timelines; slot 0 is the global root timeline */
    for (uint32_t i = 0; i < e->max_timelines; i++) {
        e->timelines[i].state = GSAP_STATE_FREE;
        e->timelines[i].gen = 1u;
        e->timelines[i].parent_slot = GSAP_NO_SLOT;
        e->timelines[i].parent_gen = 0u;
        e->timelines[i].first_tween = GSAP_NO_SLOT;
        e->timelines[i].label_count = 0;
    }
    gsap_timeline_t *root = &e->timelines[0];
    root->state = GSAP_STATE_ACTIVE;
    root->gen = 1u;
    root->parent_slot = GSAP_NO_SLOT;
    root->parent_gen = 0u;
    root->first_tween = GSAP_NO_SLOT;
    root->time_scale = 1.0;
    root->raw_time = 0.0;
    root->local_time = 0.0;
    root->duration = 0.0;
    root->repeat = 0;
    root->iteration = 0;
    e->timeline_count = 1u;

    gsap_ease_registry_init(&e->eases);
    gsap_motionpath_registry_init(&e->paths);
    gsap_morph_registry_init(&e->morphs);
    gsap_scroll_registry_init(&e->scrolls);
}

/* ---- Internal Helpers (calling AnTT-verified arithmetic) ---- */

static inline void mark_dirty(gsap_engine_t *e, uint32_t tid, uint16_t mask) {
    if (!e->track_dirty || tid >= e->max_targets) return;
    e->dirty_mask[tid] |= mask;
    uint32_t w = gsap_v_bitset_word(tid);
    uint32_t b = 1u << gsap_v_bitset_bit(tid);
    if ((e->dirty_bits[w] & b) == 0u) {
        e->dirty_bits[w] |= b;
        uint32_t next_c = gsap_v_dirty_push_count(e->dirty_count, e->max_targets);
        if (next_c > e->dirty_count) {
            e->dirty_list[e->dirty_count] = tid;
            e->dirty_count = next_c;
        }
    }
}

/* Contiguous bulk dirty marking (avoids per-element bitset check overhead when clean) */
static void mark_dirty_bulk(gsap_engine_t *e, uint32_t first, uint32_t count, uint16_t mask) {
    if (!e->track_dirty || !mask || count == 0u) return;
    if (first >= e->max_targets || count > e->max_targets - first) return;
    if (e->dirty_count == 0u) {
        uint16_t *dm = e->dirty_mask + first;
        uint32_t *dl = e->dirty_list;
        uint32_t *db = e->dirty_bits;
        for (uint32_t j = 0; j < count; j++) {
            uint32_t tid = first + j;
            dm[j] = mask;
            dl[j] = tid;
            db[tid >> 5] |= (1u << (tid & 31u));
        }
        e->dirty_count = count;
        return;
    }
    for (uint32_t j = 0; j < count; j++) {
        mark_dirty(e, first + j, mask);
    }
}

void gsap_set_track_dirty(gsap_engine_t *e, uint32_t enabled) {
    if (e) e->track_dirty = enabled ? 1u : 0u;
}

static inline void push_event(gsap_engine_t *e, gsap_handle_t handle, uint32_t type) {
    uint32_t next_c = gsap_v_event_push_count(e->event_count, e->max_events);
    if (next_c > e->event_count) {
        e->events[e->event_count].handle = handle;
        e->events[e->event_count].type = type;
        e->event_count = next_c;
    } else {
        e->event_dropped++;
    }
}

static inline double *chan_base(gsap_engine_t *e, uint32_t prop_id) {
    return e->channels + ((size_t)prop_id * (size_t)e->max_targets);
}

static inline void active_list_add(gsap_engine_t *e, uint32_t slot) {
    gsap_tween_t *tw = &e->tweens[slot];
    if (tw->active_pos != GSAP_NO_SLOT) return;
    if (e->active_count >= e->max_tweens) return;
    uint32_t pos = e->active_count++;
    e->active_tweens[pos] = slot;
    tw->active_pos = pos;
}

static inline void active_list_remove(gsap_engine_t *e, uint32_t slot) {
    gsap_tween_t *tw = &e->tweens[slot];
    uint32_t pos = tw->active_pos;
    if (pos == GSAP_NO_SLOT || e->active_count == 0u) return;
    uint32_t last_pos = gsap_v_active_last_index(e->active_count);

    /* O(1) swap-safe removal during gsap_tick when pos < tick_i:
     * ensures unticked last_pos is NEVER moved behind tick_i! */
    if (e->in_tick && pos < e->tick_i && e->tick_i <= last_pos) {
        uint32_t cur_i = e->tick_i;
        uint32_t prev_ticked = cur_i - 1u;
        if (pos != prev_ticked) {
            uint32_t s_prev = e->active_tweens[prev_ticked];
            e->active_tweens[pos] = s_prev;
            e->tweens[s_prev].active_pos = pos;
        }
        uint32_t s_cur = e->active_tweens[cur_i];
        e->active_tweens[prev_ticked] = s_cur;
        e->tweens[s_cur].active_pos = prev_ticked;

        if (cur_i != last_pos) {
            uint32_t s_last = e->active_tweens[last_pos];
            e->active_tweens[cur_i] = s_last;
            e->tweens[s_last].active_pos = cur_i;
        }
        e->active_count = last_pos;
        e->tick_i = prev_ticked;
        tw->active_pos = GSAP_NO_SLOT;
        return;
    }

    e->active_count = last_pos;
    if (pos != last_pos) {
        uint32_t moved_slot = e->active_tweens[last_pos];
        e->active_tweens[pos] = moved_slot;
        e->tweens[moved_slot].active_pos = pos;
    }
    tw->active_pos = GSAP_NO_SLOT;
}

static inline void target_list_link(gsap_engine_t *e, uint32_t slot) {
    gsap_tween_t *tw = &e->tweens[slot];
    if (tw->target_id >= e->max_targets) return;
    if (tw->flags & GSAP_TW_FLAG_LINKED_TARGET) return; /* prevent self-loop! */
    uint32_t head = e->target_tween_head[tw->target_id];
    tw->prev_on_target = GSAP_NO_SLOT;
    tw->next_on_target = head;
    if (head != GSAP_NO_SLOT) {
        e->tweens[head].prev_on_target = slot;
    }
    e->target_tween_head[tw->target_id] = slot;
    tw->flags |= GSAP_TW_FLAG_LINKED_TARGET;
}

static inline void target_list_unlink(gsap_engine_t *e, uint32_t slot) {
    gsap_tween_t *tw = &e->tweens[slot];
    if (!(tw->flags & GSAP_TW_FLAG_LINKED_TARGET)) return;
    if (tw->target_id < e->max_targets) {
        uint32_t prev = tw->prev_on_target;
        uint32_t next = tw->next_on_target;
        if (prev != GSAP_NO_SLOT) {
            e->tweens[prev].next_on_target = next;
        } else if (e->target_tween_head[tw->target_id] == slot) {
            e->target_tween_head[tw->target_id] = next;
        }
        if (next != GSAP_NO_SLOT) {
            e->tweens[next].prev_on_target = prev;
        }
    }
    tw->prev_on_target = GSAP_NO_SLOT;
    tw->next_on_target = GSAP_NO_SLOT;
    tw->flags &= ~GSAP_TW_FLAG_LINKED_TARGET;
}

static void tl_list_link(gsap_engine_t *e, uint32_t tl_slot, uint32_t tw_slot) {
    if (tl_slot == 0u || tl_slot >= e->max_timelines) return;
    gsap_timeline_t *tl = &e->timelines[tl_slot];
    /* Append to tail so render order matches insertion order (GSAP parity!) */
    e->tweens[tw_slot].tl_next = GSAP_NO_SLOT;
    if (tl->first_tween == GSAP_NO_SLOT) {
        tl->first_tween = tw_slot;
    } else {
        uint32_t cur = tl->first_tween;
        while (e->tweens[cur].tl_next != GSAP_NO_SLOT) {
            cur = e->tweens[cur].tl_next;
        }
        e->tweens[cur].tl_next = tw_slot;
    }
}

static void tl_list_unlink(gsap_engine_t *e, uint32_t tl_slot, uint32_t tw_slot) {
    if (tl_slot == 0u || tl_slot >= e->max_timelines) return;
    gsap_timeline_t *tl = &e->timelines[tl_slot];
    uint32_t prev = GSAP_NO_SLOT;
    uint32_t cur = tl->first_tween;
    while (cur != GSAP_NO_SLOT) {
        if (cur == tw_slot) {
            if (prev == GSAP_NO_SLOT) tl->first_tween = e->tweens[cur].tl_next;
            else e->tweens[prev].tl_next = e->tweens[cur].tl_next;
            e->tweens[cur].tl_next = GSAP_NO_SLOT;
            return;
        }
        prev = cur;
        cur = e->tweens[cur].tl_next;
    }
}

static gsap_tween_t *resolve_tween(gsap_engine_t *e, gsap_handle_t h, uint32_t *out_slot) {
    if (!e || h == GSAP_INVALID_HANDLE) return NULL;
    uint32_t slot = gsap_v_handle_slot(h);
    uint32_t gen  = gsap_v_handle_gen(h);
    if (gen == 0u || slot >= e->max_tweens) return NULL;
    gsap_tween_t *tw = &e->tweens[slot];
    if (tw->state == GSAP_STATE_FREE || tw->gen != gen) return NULL;
    if (out_slot) *out_slot = slot;
    return tw;
}

static gsap_timeline_t *resolve_timeline(gsap_engine_t *e, gsap_handle_t h, uint32_t *out_slot) {
    if (!e) return NULL;
    if (h == GSAP_INVALID_HANDLE) {
        if (out_slot) *out_slot = 0u;
        return &e->timelines[0];
    }
    uint32_t slot = gsap_v_handle_slot(h);
    uint32_t gen  = gsap_v_handle_gen(h);
    if (gen == 0u || slot >= e->max_timelines) return NULL;
    gsap_timeline_t *tl = &e->timelines[slot];
    if (tl->state == GSAP_STATE_FREE || tl->gen != gen) return NULL;
    if (out_slot) *out_slot = slot;
    return tl;
}

static const gsap_timeline_t *resolve_timeline_const(const gsap_engine_t *e, gsap_handle_t h, uint32_t *out_slot) {
    if (!e) return NULL;
    if (h == GSAP_INVALID_HANDLE) {
        if (out_slot) *out_slot = 0u;
        return &e->timelines[0];
    }
    uint32_t slot = gsap_v_handle_slot(h);
    uint32_t gen  = gsap_v_handle_gen(h);
    if (gen == 0u || slot >= e->max_timelines) return NULL;
    const gsap_timeline_t *tl = &e->timelines[slot];
    if (tl->state == GSAP_STATE_FREE || tl->gen != gen) return NULL;
    if (out_slot) *out_slot = slot;
    return tl;
}

static void free_tween_tracks(gsap_engine_t *e, gsap_tween_t *tw) {
    uint32_t tidx = tw->track_head;
    while (tidx != GSAP_NO_SLOT) {
        uint32_t next = e->tracks[tidx].next_track;
        e->tracks[tidx].active = 0;
        e->tracks[tidx].next_track = e->free_track_head;
        e->free_track_head = tidx;
        tidx = next;
    }
    tw->track_head = GSAP_NO_SLOT;
    tw->track_count = 0;
}

static void recompute_timeline_duration_depth(gsap_engine_t *e, uint32_t tl_slot, uint32_t depth);

static void free_tween_slot(gsap_engine_t *e, uint32_t slot) {
    gsap_tween_t *tw = &e->tweens[slot];
    if (tw->state == GSAP_STATE_FREE) return;
    uint32_t tl_slot = tw->timeline_slot;
    active_list_remove(e, slot);
    target_list_unlink(e, slot);
    if (tl_slot != 0u) {
        tl_list_unlink(e, tl_slot, slot);
    }
    free_tween_tracks(e, tw);
    if (tw->plugin_kind == GSAP_PLUGIN_PHYSICS2D && e->free_physics_top < e->max_physics) {
        e->free_physics[e->free_physics_top++] = tw->plugin_idx;
    }
    tw->plugin_kind = GSAP_PLUGIN_NONE;
    tw->state = GSAP_STATE_FREE;
    tw->timeline_slot = 0u;
    tw->prop_mask = 0;
    tw->flags = 0;
    tw->gen = (uint16_t)gsap_v_next_gen(tw->gen);
    if (e->free_tween_top < e->max_tweens) {
        e->free_tweens[e->free_tween_top++] = slot;
    }
    if (tl_slot != 0u && tl_slot < e->max_timelines && e->timelines[tl_slot].state != GSAP_STATE_FREE) {
        recompute_timeline_duration_depth(e, tl_slot, 0u);
    }
}

/* Automatic reclamation of COMPLETED root-timeline tweens when pool pressure occurs */
static uint32_t reclaim_completed_root_tweens(gsap_engine_t *e) {
    uint32_t freed = 0;
    for (uint32_t i = 0; i < e->max_tweens; i++) {
        if (e->tweens[i].state == GSAP_STATE_COMPLETED && e->tweens[i].timeline_slot == 0u) {
            free_tween_slot(e, i);
            freed++;
        }
    }
    return freed;
}

static uint32_t alloc_track(gsap_engine_t *e) {
    if (e->free_track_head == GSAP_NO_SLOT) {
        reclaim_completed_root_tweens(e);
        if (e->free_track_head == GSAP_NO_SLOT) return GSAP_NO_SLOT;
    }
    uint32_t idx = e->free_track_head;
    e->free_track_head = e->tracks[idx].next_track;
    e->tracks[idx].next_track = GSAP_NO_SLOT;
    return idx;
}

static uint32_t alloc_physics(gsap_engine_t *e) {
    if (e->free_physics_top == 0u) {
        reclaim_completed_root_tweens(e);
        if (e->free_physics_top == 0u) return GSAP_NO_SLOT;
    }
    return e->free_physics[--e->free_physics_top];
}

/* Kill or mask a target inside active bulk batches (ensures OverwriteExclusivity + killTweensOf parity!) */
static void bulk_kill_target_props(gsap_engine_t *e, uint32_t tid, uint16_t mask) {
    if (e->bulk_batch_count == 0u || mask == 0u) return;
    for (uint32_t b = 0; b < e->bulk_batch_count; b++) {
        gsap_bulk_batch_t *bb = &e->bulk_batches[b];
        if (!bb->active) continue;
        if (tid < bb->first_target || tid >= bb->first_target + bb->count) continue;
        if ((bb->prop_mask & mask) == 0u) continue;

        /* Lazy-initialize per-target kill mask array for this batch if needed */
        if (!bb->has_kills) {
            if (bb->count > e->max_bulk_kills - e->bulk_kill_cursor) {
                /* If kill mask arena full, conservatively kill whole overlapping batch if mask hits */
                bb->active = 0u;
                bb->active_targets = 0u;
                continue;
            }
            bb->kill_offset = e->bulk_kill_cursor;
            e->bulk_kill_cursor += bb->count;
            uint16_t *km = e->bulk_kill_masks + bb->kill_offset;
            for (uint32_t j = 0; j < bb->count; j++) km[j] = bb->prop_mask;
            bb->has_kills = 1u;
        }
        uint32_t j = tid - bb->first_target;
        uint16_t prev = e->bulk_kill_masks[bb->kill_offset + j];
        uint16_t next = (uint16_t)(prev & (uint16_t)(~mask));
        if (prev != 0u && next == 0u && bb->active_targets > 0u) {
            bb->active_targets--;
            if (bb->active_targets == 0u) bb->active = 0u;
        }
        e->bulk_kill_masks[bb->kill_offset + j] = next;
    }
}

/* Rebuild inline 4-track hot cache (0 => fall back to linked list for > 4 active tracks) */
static inline void rebuild_inline_tracks(const gsap_engine_t *e, gsap_tween_t *tw) {
    uint8_t n = 0u;
    uint32_t tidx = tw->track_head;
    while (tidx != GSAP_NO_SLOT) {
        const gsap_track_t *tr = &e->tracks[tidx];
        if (tr->active) {
            if (n >= 4u) {
                tw->inline_count = 0u;
                return;
            }
            tw->inline_prop[n] = tr->prop_id;
            tw->inline_sc[n][0] = tr->start_val;
            tw->inline_sc[n][1] = tr->change_val;
            n++;
        }
        tidx = tr->next_track;
    }
    tw->inline_count = n;
}

/* Enforce Overwrite-Auto / Overwrite-All on a target (TLA+ OverwriteExclusivity) */
static void apply_overwrite(gsap_engine_t *e, uint32_t new_slot, uint32_t tid, uint16_t new_mask, uint8_t mode) {
    if (mode == GSAP_OVERWRITE_NONE || tid >= e->max_targets) return;

    /* 1. Overwrite any overlapping active bulk batches */
    bulk_kill_target_props(e, tid, (mode == GSAP_OVERWRITE_ALL) ? 0xFFFFu : new_mask);

    /* 2. Overwrite individual tweens linked on this target */
    uint32_t cur = e->target_tween_head[tid];
    while (cur != GSAP_NO_SLOT) {
        uint32_t next = e->tweens[cur].next_on_target;
        if (cur != new_slot && e->tweens[cur].state == GSAP_STATE_ACTIVE) {
            if (mode == GSAP_OVERWRITE_ALL) {
                free_tween_slot(e, cur);
            } else if (mode == GSAP_OVERWRITE_AUTO && (e->tweens[cur].prop_mask & new_mask)) {
                gsap_tween_t *otw = &e->tweens[cur];
                /* Do not prematurely kill future un-started timeline children */
                if (otw->timeline_slot != 0u && !(otw->flags & GSAP_TW_FLAG_STARTED_EV)) {
                    cur = next;
                    continue;
                }
                otw->prop_mask = (uint16_t)(otw->prop_mask & (uint16_t)(~new_mask));
                uint32_t tidx = otw->track_head;
                while (tidx != GSAP_NO_SLOT) {
                    gsap_track_t *tr = &e->tracks[tidx];
                    if (tr->active && (new_mask & (1u << tr->prop_id))) {
                        tr->active = 0;
                    }
                    tidx = tr->next_track;
                }
                if (otw->prop_mask == 0u) {
                    free_tween_slot(e, cur);
                } else if (otw->flags & GSAP_TW_FLAG_INITED) {
                    rebuild_inline_tracks(e, otw);
                } else {
                    otw->inline_count = 0u;
                }
            }
        }
        cur = next;
    }
}

/* ---- Targets ---- */

static void init_target_defaults(gsap_engine_t *e, uint32_t tid) {
    for (uint32_t p = 0; p < GSAP_PROP_COUNT; p++) {
        e->channels[channel_idx(p, e->max_targets, tid)] = 0.0;
    }
    e->channels[channel_idx(GSAP_PROP_SCALE_X, e->max_targets, tid)] = 1.0;
    e->channels[channel_idx(GSAP_PROP_SCALE_Y, e->max_targets, tid)] = 1.0;
    e->channels[channel_idx(GSAP_PROP_OPACITY, e->max_targets, tid)] = 1.0;
    e->target_tween_head[tid] = GSAP_NO_SLOT;
}

uint32_t gsap_target_create(gsap_engine_t *e) {
    if (!e || e->target_count >= e->max_targets) return GSAP_NO_SLOT;
    uint32_t tid = e->target_count++;
    init_target_defaults(e, tid);
    return tid;
}

uint32_t gsap_targets_create_bulk(gsap_engine_t *e, uint32_t count) {
    if (!e || count == 0u || count > gsap_v_remaining_slots(e->max_targets, e->target_count)) {
        return GSAP_NO_SLOT;
    }
    uint32_t first = e->target_count;
    e->target_count += count;
    /* Initialize ALL 16 channels cleanly so reset/reuse never leaves stale data */
    for (uint32_t p = 0; p < GSAP_PROP_COUNT; p++) {
        double *ch = chan_base(e, p) + first;
        double def = (p == GSAP_PROP_SCALE_X || p == GSAP_PROP_SCALE_Y || p == GSAP_PROP_OPACITY) ? 1.0 : 0.0;
        for (uint32_t j = 0; j < count; j++) ch[j] = def;
    }
    for (uint32_t i = first; i < first + count; i++) {
        e->target_tween_head[i] = GSAP_NO_SLOT;
    }
    return first;
}

void gsap_target_set(gsap_engine_t *e, uint32_t target_id, uint32_t prop_id, double value) {
    if (!e || target_id >= e->max_targets || prop_id >= GSAP_PROP_COUNT) return;
    if (!gsap_is_finite(value)) return;
    e->channels[channel_idx(prop_id, e->max_targets, target_id)] = value;
    mark_dirty(e, target_id, (uint16_t)(1u << prop_id));
}

double gsap_target_get(const gsap_engine_t *e, uint32_t target_id, uint32_t prop_id) {
    if (!e || target_id >= e->max_targets || prop_id >= GSAP_PROP_COUNT) return 0.0;
    return e->channels[channel_idx(prop_id, e->max_targets, target_id)];
}

double *gsap_channel_ptr(gsap_engine_t *e, uint32_t prop_id) {
    if (!e || prop_id >= GSAP_PROP_COUNT) return NULL;
    return chan_base(e, prop_id);
}

/* ---- Tweens ---- */

static uint32_t alloc_tween_slot(gsap_engine_t *e) {
    if (e->free_tween_top == 0u) {
        reclaim_completed_root_tweens(e);
        if (e->free_tween_top == 0u) return GSAP_NO_SLOT;
    }
    return e->free_tweens[--e->free_tween_top];
}

static double tween_total_duration(const gsap_tween_t *tw) {
    if (tw->repeat < 0) return 1e18;
    double rep_d = (double)tw->repeat;
    return tw->duration * (rep_d + 1.0) + tw->repeat_delay * rep_d;
}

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
    uint32_t mode_flags
) {
    if (!e) return GSAP_INVALID_HANDLE;
    if (!(mode_flags & GSAP_TW_FLAG_DELAYED_CALL) && target_id >= e->max_targets) {
        return GSAP_INVALID_HANDLE;
    }
    uint32_t tl_slot = 0;
    gsap_timeline_t *tl = resolve_timeline(e, timeline_handle, &tl_slot);
    if (!tl) return GSAP_INVALID_HANDLE;

    uint32_t slot = alloc_tween_slot(e);
    if (slot == GSAP_NO_SLOT) return GSAP_INVALID_HANDLE;

    duration     = gsap_safe_f64(duration, 0.0);
    delay        = gsap_safe_f64(delay, 0.0);
    repeat_delay = gsap_safe_f64(repeat_delay, 0.0);
    ease_p1      = gsap_safe_f64(ease_p1, 0.0);
    ease_p2      = gsap_safe_f64(ease_p2, 0.0);

    gsap_tween_t *tw = &e->tweens[slot];
    tw->state = GSAP_STATE_PAUSED; /* activated on commit unless START_PAUSED */
    tw->overwrite = (uint8_t)overwrite;
    tw->plugin_kind = GSAP_PLUGIN_NONE;
    tw->cb_flags = (uint8_t)cb_flags;
    tw->prop_mask = 0;
    tw->target_id = target_id;
    tw->timeline_slot = tl_slot;
    tw->track_head = GSAP_NO_SLOT;
    tw->track_count = 0;
    tw->tl_next = GSAP_NO_SLOT;
    tw->next_on_target = GSAP_NO_SLOT;
    tw->prev_on_target = GSAP_NO_SLOT;
    tw->active_pos = GSAP_NO_SLOT;
    tw->flags = (mode_flags & ~GSAP_TW_FLAG_COMMITTED & ~GSAP_TW_FLAG_LINKED_TARGET)
              | (yoyo ? GSAP_TW_FLAG_YOYO : 0u);
    tw->ease_id = ease_id;
    tw->ease_p1 = ease_p1;
    tw->ease_p2 = ease_p2;
    tw->duration = (duration < 0.0) ? 0.0 : duration;
    tw->repeat_delay = (repeat_delay < 0.0) ? 0.0 : repeat_delay;
    tw->time_scale = 1.0;
    tw->local_time = 0.0;
    tw->total_time = 0.0;
    tw->prev_total_time = -1e-9;
    tw->repeat = repeat;
    tw->iteration = 0;
    tw->snap_inc = 0.0;
    tw->auto_rotate_offset = 0.0;
    tw->plugin_idx = 0;
    tw->inline_count = 0u;

    if (tl_slot == 0u) {
        tw->start_time = tl->local_time + delay;
    } else {
        tw->start_time = tl->duration + delay;
    }

    return gsap_v_pack_handle(slot, tw->gen);
}

int gsap_tween_add_prop(
    gsap_engine_t *e,
    gsap_handle_t tween_handle,
    uint32_t prop_id,
    double from_val,
    double to_val
) {
    uint32_t slot = 0;
    gsap_tween_t *tw = resolve_tween(e, tween_handle, &slot);
    if (!tw || prop_id >= GSAP_PROP_COUNT) return 0;
    if (!gsap_is_finite(from_val) || !gsap_is_finite(to_val)) return 0;

    uint32_t tidx = alloc_track(e);
    if (tidx == GSAP_NO_SLOT) return 0;

    gsap_track_t *tr = &e->tracks[tidx];
    tr->prop_id = (uint8_t)prop_id;
    tr->active = 1u;
    tr->_pad = 0;
    tr->from_val = from_val;
    tr->to_val = to_val;
    tr->start_val = from_val;
    tr->change_val = to_val - from_val;
    tr->next_track = tw->track_head;
    tw->track_head = tidx;

    tw->track_count++;
    tw->prop_mask |= (uint16_t)(1u << prop_id);
    return 1;
}

void gsap_tween_set_snap(gsap_engine_t *e, gsap_handle_t tween_handle, double snap_inc) {
    gsap_tween_t *tw = resolve_tween(e, tween_handle, NULL);
    if (!tw || !gsap_is_finite(snap_inc) || snap_inc <= 0.0) return;
    tw->snap_inc = snap_inc;
    tw->flags |= GSAP_TW_FLAG_HAS_SNAP;
}

int gsap_tween_attach_physics2d(
    gsap_engine_t *e,
    gsap_handle_t tween_handle,
    double velocity, double angle_deg,
    double acceleration, double accel_angle_deg,
    double gravity, double friction
) {
    gsap_tween_t *tw = resolve_tween(e, tween_handle, NULL);
    if (!tw || tw->target_id >= e->max_targets) return 0;
    uint32_t pidx = alloc_physics(e);
    if (pidx == GSAP_NO_SLOT) return 0;

    double sx = gsap_target_get(e, tw->target_id, GSAP_PROP_X);
    double sy = gsap_target_get(e, tw->target_id, GSAP_PROP_Y);
    gsap_physics2d_init(&e->physics[pidx], sx, sy, velocity, angle_deg, acceleration, accel_angle_deg, gravity, friction);
    tw->plugin_kind = GSAP_PLUGIN_PHYSICS2D;
    tw->plugin_idx = pidx;
    tw->prop_mask |= (uint16_t)((1u << GSAP_PROP_X) | (1u << GSAP_PROP_Y));
    return 1;
}

int gsap_tween_attach_motionpath_ex(
    gsap_engine_t *e,
    gsap_handle_t tween_handle,
    uint32_t path_id,
    uint32_t auto_rotate,
    double auto_rotate_offset
) {
    gsap_tween_t *tw = resolve_tween(e, tween_handle, NULL);
    if (!tw || path_id == 0u || path_id > e->paths.count) return 0;
    tw->plugin_kind = GSAP_PLUGIN_MOTIONPATH;
    tw->plugin_idx = path_id;
    tw->prop_mask |= (uint16_t)((1u << GSAP_PROP_X) | (1u << GSAP_PROP_Y));
    if (auto_rotate) {
        tw->flags |= GSAP_TW_FLAG_AUTO_ROTATE;
        tw->auto_rotate_offset = gsap_safe_f64(auto_rotate_offset, 0.0);
        tw->prop_mask |= (uint16_t)(1u << GSAP_PROP_ROTATION);
    }
    return 1;
}

int gsap_tween_attach_motionpath(
    gsap_engine_t *e,
    gsap_handle_t tween_handle,
    uint32_t path_id,
    uint32_t auto_rotate
) {
    return gsap_tween_attach_motionpath_ex(e, tween_handle, path_id, auto_rotate, 0.0);
}

int gsap_tween_attach_morphsvg(
    gsap_engine_t *e,
    gsap_handle_t tween_handle,
    uint32_t morph_id
) {
    gsap_tween_t *tw = resolve_tween(e, tween_handle, NULL);
    if (!tw || morph_id == 0u || morph_id > e->morphs.count) return 0;
    tw->plugin_kind = GSAP_PLUGIN_MORPHSVG;
    tw->plugin_idx = morph_id;
    return 1;
}

static void capture_tween_starts(gsap_engine_t *e, gsap_tween_t *tw) {
    if (tw->flags & GSAP_TW_FLAG_INITED) return;
    tw->flags |= GSAP_TW_FLAG_INITED;
    if (tw->target_id >= e->max_targets) return;

    uint32_t tid = tw->target_id;
    uint32_t tidx = tw->track_head;
    while (tidx != GSAP_NO_SLOT) {
        gsap_track_t *tr = &e->tracks[tidx];
        double cur = e->channels[channel_idx(tr->prop_id, e->max_targets, tid)];
        if (tw->flags & GSAP_TW_FLAG_FROM_TO) {
            tr->start_val = tr->from_val;
            tr->change_val = tr->to_val - tr->from_val;
        } else if (tw->flags & GSAP_TW_FLAG_FROM) {
            tr->start_val = tr->from_val;
            tr->change_val = cur - tr->from_val;
        } else {
            tr->start_val = cur;
            tr->change_val = tr->to_val - cur;
        }
        tidx = tr->next_track;
    }
    rebuild_inline_tracks(e, tw);
    if (tw->plugin_kind == GSAP_PLUGIN_PHYSICS2D) {
        gsap_physics2d_t *p = &e->physics[tw->plugin_idx];
        p->start_x = e->channels[channel_idx(GSAP_PROP_X, e->max_targets, tid)];
        p->start_y = e->channels[channel_idx(GSAP_PROP_Y, e->max_targets, tid)];
    }
}

static void render_tween_at_ratio(gsap_engine_t *e, gsap_tween_t *tw, double p, double local_t) {
    double ratio = gsap_ease_eval(&e->eases, tw->ease_id, p, tw->ease_p1, tw->ease_p2);

    if (tw->plugin_kind == GSAP_PLUGIN_MORPHSVG) {
        gsap_morph_eval(&e->morphs, tw->plugin_idx, ratio);
    }

    if (tw->target_id >= e->max_targets) return;
    uint32_t tid = tw->target_id;

    if (tw->track_head != GSAP_NO_SLOT) {
        uint32_t stride = e->max_targets;
        double *chans = e->channels;
        uint32_t has_snap = (tw->flags & GSAP_TW_FLAG_HAS_SNAP);
        double snap_inc = tw->snap_inc;
        uint16_t dmask = 0;

        uint32_t tidx = tw->track_head;
        while (tidx != GSAP_NO_SLOT) {
            const gsap_track_t *tr = &e->tracks[tidx];
            if (tr->active) {
                double v = tr->start_val + tr->change_val * ratio;
                if (has_snap) v = gsap_snap_increment(v, snap_inc);
                chans[(size_t)tr->prop_id * (size_t)stride + tid] = v;
                dmask |= (uint16_t)(1u << tr->prop_id);
            }
            tidx = tr->next_track;
        }
        if (dmask) mark_dirty(e, tid, dmask);
    }

    if (tw->plugin_kind == GSAP_PLUGIN_PHYSICS2D) {
        double nx = 0.0, ny = 0.0;
        gsap_physics2d_eval(&e->physics[tw->plugin_idx], local_t, &nx, &ny);
        e->channels[channel_idx(GSAP_PROP_X, e->max_targets, tid)] = nx;
        e->channels[channel_idx(GSAP_PROP_Y, e->max_targets, tid)] = ny;
        mark_dirty(e, tid, (uint16_t)((1u << GSAP_PROP_X) | (1u << GSAP_PROP_Y)));
    } else if (tw->plugin_kind == GSAP_PLUGIN_MOTIONPATH) {
        double nx = 0.0, ny = 0.0, ang = 0.0;
        uint32_t ar = (tw->flags & GSAP_TW_FLAG_AUTO_ROTATE);
        gsap_motionpath_eval(&e->paths, tw->plugin_idx, ratio, &nx, &ny, ar ? &ang : NULL);
        e->channels[channel_idx(GSAP_PROP_X, e->max_targets, tid)] = nx;
        e->channels[channel_idx(GSAP_PROP_Y, e->max_targets, tid)] = ny;
        uint16_t dmask = (uint16_t)((1u << GSAP_PROP_X) | (1u << GSAP_PROP_Y));
        if (ar) {
            e->channels[channel_idx(GSAP_PROP_ROTATION, e->max_targets, tid)] = ang + tw->auto_rotate_offset;
            dmask |= (uint16_t)(1u << GSAP_PROP_ROTATION);
        }
        mark_dirty(e, tid, dmask);
    }
    tw->flags |= GSAP_TW_FLAG_RENDERED;
}

static void update_timeline_duration_depth(gsap_engine_t *e, uint32_t tl_slot, double child_end, uint32_t depth) {
    if (tl_slot == 0u || tl_slot >= e->max_timelines || depth >= e->max_timelines) return;
    if (!gsap_is_finite(child_end) || child_end < 0.0) return;
    gsap_timeline_t *tl = &e->timelines[tl_slot];
    if (tl->state == GSAP_STATE_FREE) return;
    if (child_end > tl->duration) {
        tl->duration = child_end;
        if (tl->parent_slot != GSAP_NO_SLOT && tl->parent_slot != 0u && tl->parent_slot < e->max_timelines) {
            gsap_timeline_t *par = &e->timelines[tl->parent_slot];
            if (par->state != GSAP_STATE_FREE && par->gen == tl->parent_gen) {
                double rep_d = (tl->repeat < 0) ? 0.0 : (double)tl->repeat;
                double tl_tot = (tl->duration > 0.0) ? (tl->duration * (rep_d + 1.0) + tl->repeat_delay * rep_d) : 0.0;
                double ts = (tl->time_scale > 0.0) ? tl->time_scale : 1.0;
                update_timeline_duration_depth(e, tl->parent_slot, tl->start_time + tl_tot / ts, depth + 1u);
            }
        }
    }
}

static void recompute_timeline_duration_depth(gsap_engine_t *e, uint32_t tl_slot, uint32_t depth) {
    if (tl_slot == 0u || tl_slot >= e->max_timelines || depth >= e->max_timelines) return;
    gsap_timeline_t *tl = &e->timelines[tl_slot];
    if (tl->state == GSAP_STATE_FREE) return;

    double max_end = 0.0;
    uint32_t cur = tl->first_tween;
    uint32_t guard = 0u;
    while (cur != GSAP_NO_SLOT && cur < e->max_tweens && guard < e->max_tweens) {
        const gsap_tween_t *tw = &e->tweens[cur];
        if (tw->state != GSAP_STATE_FREE) {
            double td = (tw->repeat < 0) ? tw->duration : tween_total_duration(tw);
            double ts = (tw->time_scale > 0.0) ? tw->time_scale : 1.0;
            double end = tw->start_time + td / ts;
            if (gsap_is_finite(end) && end > max_end) max_end = end;
        }
        cur = tw->tl_next;
        guard++;
    }
    for (uint32_t c = 1u; c < e->timeline_count; c++) {
        const gsap_timeline_t *ch = &e->timelines[c];
        if (ch->state != GSAP_STATE_FREE && ch->parent_slot == tl_slot && ch->parent_gen == tl->gen) {
            double rep_d = (ch->repeat < 0) ? 0.0 : (double)ch->repeat;
            double ch_tot = (ch->duration > 0.0) ? (ch->duration * (rep_d + 1.0) + ch->repeat_delay * rep_d) : 0.0;
            double ts = (ch->time_scale > 0.0) ? ch->time_scale : 1.0;
            double end = ch->start_time + ch_tot / ts;
            if (gsap_is_finite(end) && end > max_end) max_end = end;
        }
    }
    tl->duration = max_end;
    if (tl->parent_slot != GSAP_NO_SLOT && tl->parent_slot != 0u && tl->parent_slot < e->max_timelines) {
        gsap_timeline_t *par = &e->timelines[tl->parent_slot];
        if (par->state != GSAP_STATE_FREE && par->gen == tl->parent_gen) {
            recompute_timeline_duration_depth(e, tl->parent_slot, depth + 1u);
        }
    }
}

void gsap_tween_commit(gsap_engine_t *e, gsap_handle_t tween_handle, double position_override, int has_position) {
    uint32_t slot = 0;
    gsap_tween_t *tw = resolve_tween(e, tween_handle, &slot);
    if (!tw) return;
    if (tw->flags & GSAP_TW_FLAG_COMMITTED) return; /* guard double commit! */
    tw->flags |= GSAP_TW_FLAG_COMMITTED;

    if (has_position && gsap_is_finite(position_override)) {
        tw->start_time = (position_override < 0.0) ? 0.0 : position_override;
    }

    gsap_timeline_t *tl = &e->timelines[tw->timeline_slot];

    if (tw->timeline_slot != 0u) {
        /* Finite single-cycle duration for infinite children prevents 1e12 timeline pollution */
        double td = (tw->repeat < 0) ? tw->duration : tween_total_duration(tw);
        double ts = (tw->time_scale > 0.0) ? tw->time_scale : 1.0;
        update_timeline_duration_depth(e, tw->timeline_slot, tw->start_time + td / ts, 0u);
        tl_list_link(e, tw->timeline_slot, slot);
    }

    /* Immediate render for `from` / `fromTo` unless explicitly suppressed via NO_IMMEDIATE_RENDER */
    int want_imm = ((tw->flags & GSAP_TW_FLAG_IMMEDIATE_RENDER) ||
                    (!(tw->flags & GSAP_TW_FLAG_NO_IMMEDIATE_RENDER) &&
                     (tw->flags & (GSAP_TW_FLAG_FROM | GSAP_TW_FLAG_FROM_TO)) &&
                     tw->timeline_slot == 0u && tw->start_time <= tl->local_time));
    if (want_imm && !(tw->flags & GSAP_TW_FLAG_DELAYED_CALL)) {
        capture_tween_starts(e, tw);
        render_tween_at_ratio(e, tw, 0.0, 0.0);
    }

    /* Immediate zero-duration `set()` on root timeline */
    if (tw->timeline_slot == 0u && tw->duration == 0.0 && tw->start_time <= tl->local_time &&
        !(tw->flags & (GSAP_TW_FLAG_DELAYED_CALL | GSAP_TW_FLAG_START_PAUSED))) {
        apply_overwrite(e, slot, tw->target_id, tw->prop_mask, tw->overwrite);
        capture_tween_starts(e, tw);
        render_tween_at_ratio(e, tw, 1.0, 0.0);
        tw->state = GSAP_STATE_COMPLETED;
        tw->flags |= GSAP_TW_FLAG_COMPLETED_EV | GSAP_TW_FLAG_OVERWRITE_DONE;
        if (tw->cb_flags & GSAP_CB_COMPLETE) {
            push_event(e, tween_handle, GSAP_EV_COMPLETE);
        }
        return;
    }

    /* GSAP: overwrite: true ("all") kills existing target tweens immediately even if delay > 0 */
    if (tw->timeline_slot == 0u && !(tw->flags & GSAP_TW_FLAG_START_PAUSED)) {
        if (tw->overwrite == GSAP_OVERWRITE_ALL ||
            (tw->overwrite == GSAP_OVERWRITE_AUTO && tw->start_time <= tl->local_time)) {
            apply_overwrite(e, slot, tw->target_id, tw->prop_mask, tw->overwrite);
            tw->flags |= GSAP_TW_FLAG_OVERWRITE_DONE;
        }
    }

    if (tw->flags & GSAP_TW_FLAG_START_PAUSED) {
        tw->state = GSAP_STATE_PAUSED;
        return;
    }

    tw->state = GSAP_STATE_ACTIVE;
    target_list_link(e, slot);
    if (tw->timeline_slot == 0u) {
        active_list_add(e, slot);
    }
}

/* Ultra-fast Vectorized Bulk Tween Creator (supports BOTH non-staggered AND staggered SIMD128!) */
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
) {
    if (!e || !prop_ids || !to_vals || count == 0u || prop_count == 0u || prop_count > GSAP_PROP_COUNT) {
        if (e) e->last_bulk_handle = 0u;
        return 0u;
    }
    e->last_bulk_handle = 0u;
    if (first_target >= e->max_targets || count > e->max_targets - first_target) {
        return 0u;
    }

    /* Validate EVERY prop_id < GSAP_PROP_COUNT and finite to_val up front (fixes C-1!) */
    uint16_t pmask = 0;
    for (uint32_t p = 0; p < prop_count; p++) {
        if (prop_ids[p] >= GSAP_PROP_COUNT || !gsap_is_finite(to_vals[p])) return 0u;
        pmask |= (uint16_t)(1u << prop_ids[p]);
    }

    duration   = gsap_safe_f64(duration, 0.0);
    base_delay = gsap_safe_f64(base_delay, 0.0);
    ease_p1    = gsap_safe_f64(ease_p1, 0.0);
    ease_p2    = gsap_safe_f64(ease_p2, 0.0);

    int has_stagger = (stagger && (stagger->each != 0.0 || stagger->amount != 0.0)) ? 1 : 0;
    double root_now = e->timelines[0].local_time;
    uint32_t stride = e->max_targets;
    double *chans = e->channels;

    /* Enforce OverwriteExclusivity across [first_target, first_target + count) if requested */
    if (overwrite != GSAP_OVERWRITE_NONE) {
        for (uint32_t i = 0; i < count; i++) {
            apply_overwrite(e, GSAP_NO_SLOT, first_target + i, pmask, (uint8_t)overwrite);
        }
    }

    /* Fast Vectorized SoA Bulk Batch Path (handles BOTH un-staggered AND staggered SIMD128!) */
    size_t needed_sz = (size_t)count * (size_t)prop_count + (has_stagger ? (size_t)count : 0u);
    uint32_t bslot = GSAP_MAX_BULK_BATCHES;
    for (uint32_t b = 0; b < GSAP_MAX_BULK_BATCHES; b++) {
        if (!e->bulk_batches[b].active) { bslot = b; break; }
    }
    if (bslot < GSAP_MAX_BULK_BATCHES &&
        needed_sz <= (size_t)(e->max_bulk_doubles - e->bulk_double_cursor)) {
        gsap_bulk_batch_t *bb = &e->bulk_batches[bslot];
        bb->active = 1u;
        bb->yoyo = yoyo ? 1u : 0u;
        bb->prop_count = (uint8_t)prop_count;
        bb->has_stagger = (uint8_t)has_stagger;
        bb->has_kills = 0u;
        bb->prop_mask = pmask;
        bb->uniform_mask = 0u;
        bb->first_target = first_target;
        bb->count = count;
        bb->active_targets = count;
        bb->data_offset = e->bulk_double_cursor;
        bb->delay_offset = e->bulk_double_cursor + (uint32_t)((size_t)count * (size_t)prop_count);
        bb->kill_offset = 0u;
        bb->ease_id = ease_id;
        bb->ease_p1 = ease_p1;
        bb->ease_p2 = ease_p2;
        bb->start_time = root_now + base_delay;
        bb->duration = (duration < 0.0) ? 0.0 : duration;
        bb->repeat = repeat;
        bb->inited = (base_delay <= 0.0) ? 1u : 0u;
        bb->max_delay = 0.0;
        bb->prev_raw = -1.0;
        bb->time_scale = 1.0;
        bb->local_time = -base_delay;
        bb->paused = 0u;
        bb->reversed = 0u;
        bb->gen = (bb->gen + 1u) & 0x00FFFFFFu;
        if (bb->gen == 0u) bb->gen = 1u;
        e->last_bulk_handle = (bb->gen << 8) | (bslot + 1u);

        for (uint32_t p = 0; p < prop_count; p++) {
            uint32_t pid = prop_ids[p];
            bb->prop_ids[p] = pid;
            bb->to_vals[p] = to_vals[p];
            bb->uniform_starts[p] = 0.0;
            if (bb->inited) {
                const double *src = chans + (size_t)pid * (size_t)stride + first_target;
                double *st_dst = e->bulk_starts + bb->data_offset + (size_t)p * (size_t)count;
                double s0 = src[0];
                int is_uni = (s0 == s0) ? 1 : 0;
                for (uint32_t j = 0; j < count; j++) {
                    double sv = src[j];
                    st_dst[j] = sv;
                    if (sv != s0) is_uni = 0;
                }
                if (is_uni) {
                    bb->uniform_mask |= (uint16_t)(1u << p);
                    bb->uniform_starts[p] = s0;
                }
            }
        }
        if (has_stagger) {
            double *delays = e->bulk_starts + bb->delay_offset;
            gsap_stagger_compute(&e->eases, stagger, count, delays);
            double md = 0.0;
            for (uint32_t j = 0; j < count; j++) {
                if (delays[j] > md) md = delays[j];
            }
            bb->max_delay = md;
        }
        e->bulk_double_cursor += (uint32_t)needed_sz;
        if (bslot >= e->bulk_batch_count) {
            e->bulk_batch_count = gsap_v_bulk_batch_slot(bslot, GSAP_MAX_BULK_BATCHES);
        }
        return count;
    }

    /* Fallback: individual auto-freed tweens (reclaims completed root tweens if tight!) */
    if (count > e->free_tween_top) {
        reclaim_completed_root_tweens(e);
        if (count > e->free_tween_top) return 0u;
    }

    double *delays = e->stagger_scratch;
    if (has_stagger) {
        gsap_stagger_compute(&e->eases, stagger, count, delays);
    } else {
        for (uint32_t i = 0; i < count; i++) delays[i] = 0.0;
    }

    uint32_t created = 0;
    for (uint32_t i = 0; i < count; i++) {
        uint32_t tid = first_target + i;
        uint32_t slot = alloc_tween_slot(e);
        if (slot == GSAP_NO_SLOT) break;
        gsap_tween_t *tw = &e->tweens[slot];

        tw->state = GSAP_STATE_ACTIVE;
        tw->overwrite = (uint8_t)overwrite;
        tw->plugin_kind = GSAP_PLUGIN_NONE;
        tw->cb_flags = 0;
        tw->prop_mask = pmask;
        tw->target_id = tid;
        tw->timeline_slot = 0u;
        tw->track_head = GSAP_NO_SLOT;
        tw->track_count = 0;
        tw->tl_next = GSAP_NO_SLOT;
        tw->next_on_target = GSAP_NO_SLOT;
        tw->prev_on_target = GSAP_NO_SLOT;
        tw->active_pos = GSAP_NO_SLOT;
        tw->flags = GSAP_TW_FLAG_COMMITTED | GSAP_TW_FLAG_AUTO_FREE | (yoyo ? GSAP_TW_FLAG_YOYO : 0u);
        tw->ease_id = ease_id;
        tw->ease_p1 = ease_p1;
        tw->ease_p2 = ease_p2;
        tw->duration = (duration < 0.0) ? 0.0 : duration;
        tw->repeat_delay = 0.0;
        tw->time_scale = 1.0;
        tw->local_time = 0.0;
        tw->total_time = 0.0;
        tw->prev_total_time = -1e-9;
        tw->repeat = repeat;
        tw->iteration = 0;
        tw->snap_inc = 0.0;
        tw->auto_rotate_offset = 0.0;
        tw->plugin_idx = 0;
        tw->inline_count = 0u;
        double d = base_delay + delays[i];
        tw->start_time = root_now + d;

        int eager = (d <= 0.0);
        if (eager) tw->flags |= GSAP_TW_FLAG_INITED;
        int ok = 1;
        for (uint32_t p = 0; p < prop_count; p++) {
            uint32_t tidx = alloc_track(e);
            if (tidx == GSAP_NO_SLOT) { ok = 0; break; }
            uint32_t pid = prop_ids[p];
            gsap_track_t *tr = &e->tracks[tidx];
            tr->prop_id = (uint8_t)pid;
            tr->active = 1u;
            tr->_pad = 0;
            tr->to_val = to_vals[p];
            if (eager) {
                double cur = chans[(size_t)pid * (size_t)stride + tid];
                tr->from_val = cur;
                tr->start_val = cur;
                tr->change_val = to_vals[p] - cur;
            } else {
                tr->from_val = 0.0;
                tr->start_val = 0.0;
                tr->change_val = 0.0;
            }
            tr->next_track = tw->track_head;
            tw->track_head = tidx;
            tw->track_count++;
        }
        if (!ok) {
            free_tween_slot(e, slot);
            break;
        }
        if (eager) rebuild_inline_tracks(e, tw);
        target_list_link(e, slot);
        active_list_add(e, slot);
        created++;
    }
    return created;
}

gsap_handle_t gsap_delayed_call(gsap_engine_t *e, double delay) {
    delay = gsap_safe_f64(delay, 0.0);
    gsap_handle_t h = gsap_tween_begin(
        e, GSAP_NO_SLOT, GSAP_INVALID_HANDLE,
        (delay > 0.0 ? delay : 0.0), 0.0,
        GSAP_EASE_NONE, 0.0, 0.0,
        0, 0.0, 0, GSAP_OVERWRITE_NONE,
        GSAP_CB_COMPLETE, GSAP_TW_FLAG_DELAYED_CALL
    );
    if (h != GSAP_INVALID_HANDLE) {
        gsap_tween_commit(e, h, 0.0, 0);
    }
    return h;
}

/* ---- Tween Controls (Exact GSAP Time-Anchoring — Zero Mid-Flight Jumps!) ---- */

static double tween_current_total_time(const gsap_engine_t *e, const gsap_tween_t *tw) {
    if (tw->state == GSAP_STATE_PAUSED || tw->state == GSAP_STATE_COMPLETED) {
        return tw->total_time;
    }
    double tl_now = e->timelines[tw->timeline_slot].local_time;
    double raw = (tw->flags & GSAP_TW_FLAG_REVERSED)
        ? ((tw->start_time - tl_now) * tw->time_scale)
        : ((tl_now - tw->start_time) * tw->time_scale);
    if (raw < 0.0 && (tw->flags & GSAP_TW_FLAG_REVERSED)) raw = 0.0;
    if (tw->repeat >= 0) {
        double td = tween_total_duration(tw);
        if (raw > td) raw = td;
    }
    return raw;
}

static void tween_reanchor_start(gsap_engine_t *e, gsap_tween_t *tw, double cur_total) {
    if (tw->timeline_slot != 0u) return;
    double ts = (tw->time_scale > 0.0) ? tw->time_scale : 1.0;
    double now = e->timelines[0].local_time;
    if (tw->flags & GSAP_TW_FLAG_REVERSED) {
        tw->start_time = now + cur_total / ts;
    } else {
        tw->start_time = now - cur_total / ts;
    }
}

int gsap_tween_is_valid(const gsap_engine_t *e, gsap_handle_t h) {
    if (!e || h == GSAP_INVALID_HANDLE) return 0;
    uint32_t slot = gsap_v_handle_slot(h);
    uint32_t gen  = gsap_v_handle_gen(h);
    if (gen == 0u || slot >= e->max_tweens) return 0;
    return (e->tweens[slot].state != GSAP_STATE_FREE && e->tweens[slot].gen == gen) ? 1 : 0;
}

int gsap_tween_is_active(const gsap_engine_t *e, gsap_handle_t h) {
    if (!e || h == GSAP_INVALID_HANDLE) return 0;
    uint32_t slot = gsap_v_handle_slot(h);
    uint32_t gen  = gsap_v_handle_gen(h);
    if (gen == 0u || slot >= e->max_tweens) return 0;
    uint8_t st = e->tweens[slot].state;
    return ((st == GSAP_STATE_ACTIVE || st == GSAP_STATE_PAUSED) && e->tweens[slot].gen == gen) ? 1 : 0;
}

void gsap_tween_pause(gsap_engine_t *e, gsap_handle_t h) {
    uint32_t slot = 0;
    gsap_tween_t *tw = resolve_tween(e, h, &slot);
    if (!tw || tw->state != GSAP_STATE_ACTIVE) return;
    double cur = tween_current_total_time(e, tw);
    tw->total_time = cur;
    if (cur < 0.0) {
        tw->local_time = 0.0;
    } else if (tw->repeat == 0 || (!(tw->flags & GSAP_TW_FLAG_REVERSED) && cur < tw->duration)) {
        tw->local_time = cur;
    }
    tw->state = GSAP_STATE_PAUSED;
    active_list_remove(e, slot);
}

void gsap_tween_play(gsap_engine_t *e, gsap_handle_t h) {
    uint32_t slot = 0;
    gsap_tween_t *tw = resolve_tween(e, h, &slot);
    if (!tw) return;
    double cur = tween_current_total_time(e, tw);
    tw->flags &= ~GSAP_TW_FLAG_REVERSED;
    if (tw->state == GSAP_STATE_COMPLETED) {
        if (cur >= tween_total_duration(tw) - 1e-9 && tw->repeat >= 0) {
            return; /* already at end */
        }
        tw->flags &= ~GSAP_TW_FLAG_COMPLETED_EV;
    }
    tw->total_time = cur;
    if (cur < 0.0) {
        tw->local_time = 0.0;
    } else if (tw->repeat == 0 || cur < tw->duration) {
        tw->local_time = cur;
    }
    tween_reanchor_start(e, tw, cur);
    apply_overwrite(e, slot, tw->target_id, tw->prop_mask, tw->overwrite);
    tw->state = GSAP_STATE_ACTIVE;
    target_list_link(e, slot);
    if (tw->timeline_slot == 0u) active_list_add(e, slot);
}

void gsap_tween_resume(gsap_engine_t *e, gsap_handle_t h) {
    uint32_t slot = 0;
    gsap_tween_t *tw = resolve_tween(e, h, &slot);
    if (!tw || tw->state != GSAP_STATE_PAUSED) return;
    tween_reanchor_start(e, tw, tw->total_time);
    apply_overwrite(e, slot, tw->target_id, tw->prop_mask, tw->overwrite);
    tw->state = GSAP_STATE_ACTIVE;
    target_list_link(e, slot);
    if (tw->timeline_slot == 0u) active_list_add(e, slot);
}

void gsap_tween_reverse(gsap_engine_t *e, gsap_handle_t h) {
    uint32_t slot = 0;
    gsap_tween_t *tw = resolve_tween(e, h, &slot);
    if (!tw) return;
    /* Idempotent reverse (sets REVERSED, never toggles; unpauses; re-anchors smoothly!) */
    double cur = tween_current_total_time(e, tw);
    if (cur < 0.0) cur = 0.0;
    if (tw->state == GSAP_STATE_COMPLETED && !(tw->flags & GSAP_TW_FLAG_REVERSED) && tw->repeat >= 0) {
        cur = tween_total_duration(tw);
    }
    tw->flags |= GSAP_TW_FLAG_REVERSED;
    tw->flags &= ~GSAP_TW_FLAG_COMPLETED_EV;
    tw->total_time = cur;
    if (tw->repeat == 0 || (cur >= 0.0 && cur < tw->duration)) {
        tw->local_time = cur;
    }
    tween_reanchor_start(e, tw, cur);
    apply_overwrite(e, slot, tw->target_id, tw->prop_mask, tw->overwrite);
    tw->state = GSAP_STATE_ACTIVE;
    target_list_link(e, slot);
    if (tw->timeline_slot == 0u) active_list_add(e, slot);
}

void gsap_tween_restart(gsap_engine_t *e, gsap_handle_t h) {
    uint32_t slot = 0;
    gsap_tween_t *tw = resolve_tween(e, h, &slot);
    if (!tw) return;
    tw->iteration = 0;
    tw->local_time = 0.0;
    tw->total_time = 0.0;
    tw->prev_total_time = -1e-9;
    tw->flags &= ~(GSAP_TW_FLAG_COMPLETED_EV | GSAP_TW_FLAG_STARTED_EV | GSAP_TW_FLAG_REVERSED);
    tween_reanchor_start(e, tw, 0.0);
    apply_overwrite(e, slot, tw->target_id, tw->prop_mask, tw->overwrite);
    tw->state = GSAP_STATE_ACTIVE;
    target_list_link(e, slot);
    if (tw->timeline_slot == 0u) active_list_add(e, slot);
    if (tw->flags & GSAP_TW_FLAG_INITED) {
        render_tween_at_ratio(e, tw, 0.0, 0.0);
    }
}

void gsap_tween_seek(gsap_engine_t *e, gsap_handle_t h, double time_sec) {
    gsap_tween_t *tw = resolve_tween(e, h, NULL);
    if (!tw || !gsap_is_finite(time_sec)) return;
    double dur = tw->duration;
    double t = (time_sec < 0.0) ? 0.0 : (time_sec > dur ? dur : time_sec);
    tw->iteration = 0u;
    tw->local_time = t;
    tw->total_time = t;
    tw->prev_total_time = -1e-9;
    tween_reanchor_start(e, tw, t);
    capture_tween_starts(e, tw);
    double p = (dur > 0.0) ? (t / dur) : 1.0;
    render_tween_at_ratio(e, tw, p, t);
}

void gsap_tween_progress(gsap_engine_t *e, gsap_handle_t h, double p) {
    gsap_tween_t *tw = resolve_tween(e, h, NULL);
    if (!tw) return;
    double cp = gsap_clamp01(p);
    gsap_tween_seek(e, h, cp * tw->duration);
}

double gsap_tween_get_progress(const gsap_engine_t *e, gsap_handle_t h) {
    if (!gsap_tween_is_valid(e, h)) return 0.0;
    const gsap_tween_t *tw = &e->tweens[gsap_v_handle_slot(h)];
    if (tw->duration <= 0.0) return (tw->state == GSAP_STATE_COMPLETED) ? 1.0 : 0.0;
    if (tw->state == GSAP_STATE_ACTIVE && tw->timeline_slot == 0u &&
        !(tw->flags & GSAP_TW_FLAG_REVERSED)) {
        double raw = (e->timelines[0].local_time - tw->start_time) * tw->time_scale;
        if (tw->repeat == 0 || (raw >= 0.0 && raw < tw->duration - 1e-9)) {
            return gsap_clamp01(raw / tw->duration);
        }
    }
    return gsap_clamp01(tw->local_time / tw->duration);
}

void gsap_tween_set_timescale(gsap_engine_t *e, gsap_handle_t h, double ts) {
    gsap_tween_t *tw = resolve_tween(e, h, NULL);
    if (!tw || !gsap_is_finite(ts) || ts <= 0.0) return;
    double cur = tween_current_total_time(e, tw);
    tw->time_scale = ts;
    tw->total_time = cur;
    tween_reanchor_start(e, tw, cur);
    if (tw->timeline_slot != 0u) {
        recompute_timeline_duration_depth(e, tw->timeline_slot, 0u);
    }
}

double gsap_tween_get_timescale(const gsap_engine_t *e, gsap_handle_t h) {
    if (!gsap_tween_is_valid(e, h)) return 1.0;
    return e->tweens[gsap_v_handle_slot(h)].time_scale;
}

void gsap_tween_set_cb_flags(gsap_engine_t *e, gsap_handle_t h, uint32_t cb_flags) {
    gsap_tween_t *tw = resolve_tween(e, h, NULL);
    if (!tw) return;
    tw->cb_flags = (uint8_t)cb_flags;
}

void gsap_tween_set_duration(gsap_engine_t *e, gsap_handle_t h, double dur) {
    gsap_tween_t *tw = resolve_tween(e, h, NULL);
    if (!tw || !gsap_is_finite(dur) || dur < 0.0) return;
    double old_dur = tw->duration;
    double cur = tween_current_total_time(e, tw);
    tw->duration = dur;
    if (tw->timeline_slot == 0u && cur >= 0.0 && old_dur > 0.0 && dur > 0.0 && tw->repeat == 0) {
        double p = gsap_clamp01(cur / old_dur);
        double next_t = p * dur;
        tw->local_time = next_t;
        tw->total_time = next_t;
        tween_reanchor_start(e, tw, next_t);
    } else if (tw->timeline_slot != 0u) {
        recompute_timeline_duration_depth(e, tw->timeline_slot, 0u);
    }
}

void gsap_tween_set_delay(gsap_engine_t *e, gsap_handle_t h, double delay) {
    gsap_tween_t *tw = resolve_tween(e, h, NULL);
    if (!tw || !gsap_is_finite(delay) || delay < 0.0) return;
    if (tw->timeline_slot == 0u && !(tw->flags & GSAP_TW_FLAG_STARTED_EV)) {
        tw->start_time = e->timelines[0].local_time + delay;
        if (tw->state == GSAP_STATE_PAUSED && !(tw->flags & GSAP_TW_FLAG_REVERSED)) {
            tw->total_time = -delay * ((tw->time_scale > 0.0) ? tw->time_scale : 1.0);
        }
    }
}

void gsap_tween_set_repeat(gsap_engine_t *e, gsap_handle_t h, int32_t repeat) {
    gsap_tween_t *tw = resolve_tween(e, h, NULL);
    if (!tw) return;
    tw->repeat = (repeat < -1) ? -1 : repeat;
    if (tw->timeline_slot != 0u) {
        recompute_timeline_duration_depth(e, tw->timeline_slot, 0u);
    }
}

void gsap_tween_set_repeat_delay(gsap_engine_t *e, gsap_handle_t h, double rdelay) {
    gsap_tween_t *tw = resolve_tween(e, h, NULL);
    if (!tw || !gsap_is_finite(rdelay) || rdelay < 0.0) return;
    tw->repeat_delay = rdelay;
    if (tw->timeline_slot != 0u && tw->repeat > 0) {
        recompute_timeline_duration_depth(e, tw->timeline_slot, 0u);
    }
}

void gsap_tween_set_yoyo(gsap_engine_t *e, gsap_handle_t h, uint32_t yoyo) {
    gsap_tween_t *tw = resolve_tween(e, h, NULL);
    if (!tw) return;
    if (yoyo) tw->flags |= GSAP_TW_FLAG_YOYO;
    else tw->flags &= ~GSAP_TW_FLAG_YOYO;
}

void gsap_tween_set_start_time(gsap_engine_t *e, gsap_handle_t h, double start_time) {
    gsap_tween_t *tw = resolve_tween(e, h, NULL);
    if (!tw || !gsap_is_finite(start_time) || start_time < 0.0) return;
    tw->start_time = start_time;
    if (tw->timeline_slot != 0u) {
        recompute_timeline_duration_depth(e, tw->timeline_slot, 0u);
    } else if (tw->state == GSAP_STATE_PAUSED) {
        double ts = (tw->time_scale > 0.0) ? tw->time_scale : 1.0;
        double root_now = e->timelines[0].local_time;
        tw->total_time = (tw->flags & GSAP_TW_FLAG_REVERSED)
            ? ((tw->start_time - root_now) * ts)
            : ((root_now - tw->start_time) * ts);
    }
}

void gsap_tween_kill(gsap_engine_t *e, gsap_handle_t h) {
    uint32_t slot = 0;
    if (!resolve_tween(e, h, &slot)) return;
    free_tween_slot(e, slot);
}

void gsap_kill_tweens_of(gsap_engine_t *e, uint32_t target_id, uint16_t prop_mask) {
    if (!e || target_id >= e->max_targets) return;
    uint16_t eff_mask = (prop_mask == 0u) ? 0xFFFFu : prop_mask;

    /* 1. Kill matching props inside active bulk batches */
    bulk_kill_target_props(e, target_id, eff_mask);

    /* 2. Kill individual tweens on target */
    uint32_t cur = e->target_tween_head[target_id];
    while (cur != GSAP_NO_SLOT) {
        uint32_t next = e->tweens[cur].next_on_target;
        if (eff_mask == 0xFFFFu) {
            free_tween_slot(e, cur);
        } else {
            gsap_tween_t *tw = &e->tweens[cur];
            if (tw->prop_mask & eff_mask) {
                tw->prop_mask = (uint16_t)(tw->prop_mask & (uint16_t)(~eff_mask));
                uint32_t tidx = tw->track_head;
                while (tidx != GSAP_NO_SLOT) {
                    gsap_track_t *tr = &e->tracks[tidx];
                    if (tr->active && (eff_mask & (1u << tr->prop_id))) tr->active = 0;
                    tidx = tr->next_track;
                }
                if (tw->prop_mask == 0u && !(tw->flags & GSAP_TW_FLAG_HAS_JS_DRIVER)) {
                    free_tween_slot(e, cur);
                } else if (tw->prop_mask == 0u) {
                    tw->inline_count = 0u;
                } else if (tw->flags & GSAP_TW_FLAG_INITED) {
                    rebuild_inline_tracks(e, tw);
                } else {
                    tw->inline_count = 0u;
                }
            }
        }
        cur = next;
    }
}

int gsap_tween_strip_props(gsap_engine_t *e, gsap_handle_t tw_h, uint16_t prop_mask) {
    uint32_t slot = 0u;
    gsap_tween_t *tw = resolve_tween(e, tw_h, &slot);
    if (!tw || prop_mask == 0u) return 0;
    if (!(tw->prop_mask & prop_mask)) return 0;
    tw->prop_mask = (uint16_t)(tw->prop_mask & (uint16_t)(~prop_mask));
    uint32_t tidx = tw->track_head;
    while (tidx != GSAP_NO_SLOT) {
        gsap_track_t *tr = &e->tracks[tidx];
        if (tr->active && (prop_mask & (1u << tr->prop_id))) tr->active = 0;
        tidx = tr->next_track;
    }
    if (tw->prop_mask == 0u) {
        free_tween_slot(e, slot);
        return 1; /* tween completely killed */
    }
    if (tw->flags & GSAP_TW_FLAG_INITED) {
        rebuild_inline_tracks(e, tw);
    } else {
        tw->inline_count = 0u;
    }
    return 0; /* tween survived with remaining props */
}

int gsap_tween_reparent(gsap_engine_t *e, gsap_handle_t tw_h, gsap_handle_t parent_tl_h, double pos, int has_pos) {
    uint32_t tw_slot = 0, par_slot = 0;
    gsap_tween_t *tw = resolve_tween(e, tw_h, &tw_slot);
    gsap_timeline_t *par = resolve_timeline(e, parent_tl_h, &par_slot);
    if (!tw || !par) return 0;

    uint32_t old_par = tw->timeline_slot;
    if (old_par == 0u) {
        active_list_remove(e, tw_slot);
    } else {
        tl_list_unlink(e, old_par, tw_slot);
    }
    tw->timeline_slot = par_slot;
    if (has_pos && gsap_is_finite(pos)) {
        tw->start_time = (pos < 0.0) ? 0.0 : pos;
    } else {
        tw->start_time = (par_slot == 0u) ? par->local_time : par->duration;
    }
    if (par_slot == 0u) {
        if (tw->state == GSAP_STATE_ACTIVE) active_list_add(e, tw_slot);
    } else {
        tl_list_link(e, par_slot, tw_slot);
        double td = (tw->repeat < 0) ? tw->duration : tween_total_duration(tw);
        double ts = (tw->time_scale > 0.0) ? tw->time_scale : 1.0;
        update_timeline_duration_depth(e, par_slot, tw->start_time + td / ts, 0u);
    }
    if (old_par != 0u && old_par != par_slot) {
        recompute_timeline_duration_depth(e, old_par, 0u);
    }
    return 1;
}

/* ---- Timelines & Hierarchical Tree Rendering ---- */

static void render_timeline_children(gsap_engine_t *e, uint32_t tl_slot, double tl_time, uint32_t depth);

static int eval_timeline_child_tween(
    gsap_engine_t *e,
    uint32_t slot,
    gsap_tween_t *tw,
    double tl_time,
    int force_render
) {
    if (tw->state == GSAP_STATE_FREE) return 0;
    double raw = (tl_time - tw->start_time) * tw->time_scale;
    const double TINY = 1e-9;

    if (raw < 0.0) {
        /* Rewind previously rendered or fired child cleanly to start (fixes seek/yoyo/reverse/restart!) */
        if (tw->flags & (GSAP_TW_FLAG_RENDERED | GSAP_TW_FLAG_COMPLETED_EV | GSAP_TW_FLAG_STARTED_EV)) {
            int did_render = 0;
            if ((tw->flags & GSAP_TW_FLAG_RENDERED) && !(tw->flags & GSAP_TW_FLAG_DELAYED_CALL)) {
                render_tween_at_ratio(e, tw, 0.0, 0.0);
                did_render = 1;
            }
            tw->local_time = 0.0;
            tw->total_time = 0.0;
            tw->prev_total_time = -1.0;
            tw->iteration = 0;
            tw->flags &= ~(GSAP_TW_FLAG_RENDERED | GSAP_TW_FLAG_COMPLETED_EV | GSAP_TW_FLAG_STARTED_EV);
            return did_render;
        }
        return 0;
    }

    if (!(tw->flags & GSAP_TW_FLAG_INITED)) {
        if (tw->overwrite != GSAP_OVERWRITE_NONE) {
            apply_overwrite(e, slot, tw->target_id, tw->prop_mask, tw->overwrite);
        }
        capture_tween_starts(e, tw);
    }

    double dur = tw->duration;
    int32_t rep = tw->repeat;
    double rdelay = tw->repeat_delay;
    double cycle = dur + rdelay;
    double total_dur = tween_total_duration(tw);

    int completed = 0;
    double local_t = 0.0;
    uint32_t iter = 0;
    int in_rdelay = 0;

    if (dur <= 0.0 || (rep >= 0 && raw >= total_dur - TINY)) {
        iter = (rep >= 0) ? (uint32_t)rep : 0u;
        local_t = dur;
        completed = 1;
    } else if (cycle > 0.0) {
        double iter_f = gsap_floor(raw / cycle);
        double in_cycle = raw - iter_f * cycle;
        if (rdelay <= 0.0 && in_cycle <= TINY && iter_f > 0.0) {
            iter_f -= 1.0;
            in_cycle = dur;
        } else if (in_cycle > dur) {
            in_cycle = dur;
            in_rdelay = 1;
        }
        iter = (iter_f < 4294967295.0) ? (uint32_t)iter_f : (uint32_t)gsap_fmod(iter_f, 2.0);
        local_t = in_cycle;
    }

    if (!(tw->flags & GSAP_TW_FLAG_STARTED_EV)) {
        tw->flags |= GSAP_TW_FLAG_STARTED_EV;
        if (tw->cb_flags & GSAP_CB_START) {
            push_event(e, gsap_v_pack_handle(slot, tw->gen), GSAP_EV_START);
        }
    }

    if (iter != tw->iteration && !completed) {
        tw->iteration = iter;
        if (tw->cb_flags & GSAP_CB_REPEAT) {
            push_event(e, gsap_v_pack_handle(slot, tw->gen), GSAP_EV_REPEAT);
        }
    }

    double p = (dur > 0.0) ? gsap_clamp01(local_t / dur) : 1.0;
    if ((tw->flags & GSAP_TW_FLAG_YOYO) && gsap_v_yoyo_is_odd(iter)) {
        p = 1.0 - p;
        local_t = dur - local_t;
    }

    double prev = tw->prev_total_time;
    tw->local_time = local_t;
    tw->total_time = (rep >= 0 && raw > total_dur) ? total_dur : raw;
    tw->prev_total_time = raw;

    /* Avoid redundant re-renders when clamped past end or already idle in repeatDelay */
    int prev_in_rdelay = 0;
    if (in_rdelay && cycle > 0.0 && prev >= 0.0) {
        double p_ic = prev - gsap_floor(prev / cycle) * cycle;
        if (p_ic >= dur - TINY) prev_in_rdelay = 1;
    }
    int already_at_end = (completed && (tw->flags & GSAP_TW_FLAG_COMPLETED_EV) && prev >= total_dur - TINY);
    if (!already_at_end && !prev_in_rdelay) {
        if (!(tw->flags & GSAP_TW_FLAG_DELAYED_CALL)) {
            render_tween_at_ratio(e, tw, p, local_t);
        }
        if (tw->cb_flags & GSAP_CB_UPDATE) {
            push_event(e, gsap_v_pack_handle(slot, tw->gen), GSAP_EV_UPDATE);
        }
    } else if (force_render && !(tw->flags & GSAP_TW_FLAG_DELAYED_CALL)) {
        /* A later child tween was just rewound on this scrub; restore this earlier tween's exact value */
        render_tween_at_ratio(e, tw, p, local_t);
    }

    if (completed) {
        if (!(tw->flags & GSAP_TW_FLAG_COMPLETED_EV)) {
            tw->flags |= GSAP_TW_FLAG_COMPLETED_EV;
            if (tw->cb_flags & GSAP_CB_COMPLETE) {
                uint32_t ev = (tw->flags & GSAP_TW_FLAG_DELAYED_CALL) ? GSAP_EV_CALL : GSAP_EV_COMPLETE;
                push_event(e, gsap_v_pack_handle(slot, tw->gen), ev);
            }
        }
    } else {
        tw->flags &= ~GSAP_TW_FLAG_COMPLETED_EV;
    }
    return 0;
}

static void sync_nested_timeline(gsap_engine_t *e, uint32_t child_slot, double parent_local_time, uint32_t depth) {
    if (child_slot == 0u || child_slot >= e->max_timelines || depth >= e->max_timelines) return;
    gsap_timeline_t *tl = &e->timelines[child_slot];
    if (tl->state == GSAP_STATE_FREE || tl->state == GSAP_STATE_PAUSED) return;

    double raw = (parent_local_time - tl->start_time) * tl->time_scale;
    /* Do NOT initialize or render nested timeline children before start_time! */
    if (raw < 0.0) {
        if (tl->flags & GSAP_TW_FLAG_STARTED_EV) {
            tl->flags &= ~(GSAP_TW_FLAG_STARTED_EV | GSAP_TW_FLAG_COMPLETED_EV);
            tl->iteration = 0u;
            tl->raw_time = 0.0;
            tl->local_time = 0.0;
            /* Pass negative time so Pass 1 rewinds ALL children (incl. start_time==0) without Pass 2 overwriting earlier anims */
            render_timeline_children(e, child_slot, -1.0, depth + 1u);
        }
        return;
    }

    if (!(tl->flags & GSAP_TW_FLAG_STARTED_EV)) {
        tl->flags |= GSAP_TW_FLAG_STARTED_EV;
        if (tl->cb_flags & GSAP_CB_START) {
            push_event(e, gsap_v_pack_handle(child_slot, tl->gen), GSAP_EV_START | GSAP_EV_TL_BIT);
        }
    }

    double dur = tl->duration;
    if (dur <= 0.0) {
        tl->raw_time = 0.0;
        tl->local_time = 0.0;
        render_timeline_children(e, child_slot, 0.0, depth + 1u);
        if (!(tl->flags & GSAP_TW_FLAG_COMPLETED_EV)) {
            tl->flags |= GSAP_TW_FLAG_COMPLETED_EV;
            if (tl->cb_flags & GSAP_CB_COMPLETE) {
                push_event(e, gsap_v_pack_handle(child_slot, tl->gen), GSAP_EV_COMPLETE | GSAP_EV_TL_BIT);
            }
        }
        return;
    }

    double rep_d = (tl->repeat < 0) ? 0.0 : (double)tl->repeat;
    double cycle = dur + tl->repeat_delay;
    double total_dur = (tl->repeat < 0) ? 1e18 : (dur * (rep_d + 1.0) + tl->repeat_delay * rep_d);
    double eps = total_dur * 1e-12;
    if (eps < 1e-15) eps = 1e-15;
    int completed = (tl->repeat >= 0 && raw >= total_dur - eps) ? 1 : 0;
    if (completed) raw = total_dur;
    tl->raw_time = raw;

    double iter_f = (cycle > 0.0) ? gsap_floor(raw / cycle) : 0.0;
    double in_cycle = raw - iter_f * cycle;
    if (completed) {
        iter_f = (double)tl->repeat;
        in_cycle = dur;
    }
    if (in_cycle > dur) in_cycle = dur;
    uint32_t iter_u = (iter_f < 4294967295.0) ? (uint32_t)iter_f : (uint32_t)gsap_fmod(iter_f, 2.0);
    if (completed) {
        tl->iteration = iter_u;
    } else if (iter_u != tl->iteration) {
        tl->iteration = iter_u;
        if (tl->cb_flags & GSAP_CB_REPEAT) {
            push_event(e, gsap_v_pack_handle(child_slot, tl->gen), GSAP_EV_REPEAT | GSAP_EV_TL_BIT);
        }
    }
    int yoyo_flip = ((tl->flags & GSAP_TW_FLAG_YOYO) && gsap_v_yoyo_is_odd(iter_u & 1u));
    int rev_flip  = (tl->flags & GSAP_TW_FLAG_REVERSED) ? 1 : 0;
    tl->local_time = (yoyo_flip ^ rev_flip) ? (dur - in_cycle) : in_cycle;

    render_timeline_children(e, child_slot, tl->local_time, depth + 1u);
    if (tl->cb_flags & GSAP_CB_UPDATE) {
        push_event(e, gsap_v_pack_handle(child_slot, tl->gen), GSAP_EV_UPDATE | GSAP_EV_TL_BIT);
    }
    if (completed) {
        if (!(tl->flags & GSAP_TW_FLAG_COMPLETED_EV)) {
            tl->flags |= GSAP_TW_FLAG_COMPLETED_EV;
            if (tl->cb_flags & GSAP_CB_COMPLETE) {
                push_event(e, gsap_v_pack_handle(child_slot, tl->gen), GSAP_EV_COMPLETE | GSAP_EV_TL_BIT);
            }
        }
    } else {
        tl->flags &= ~GSAP_TW_FLAG_COMPLETED_EV;
    }
}

static void render_timeline_children(gsap_engine_t *e, uint32_t tl_slot, double tl_time, uint32_t depth) {
    if (tl_slot == 0u || tl_slot >= e->max_timelines || depth >= e->max_timelines) return;
    gsap_timeline_t *tl = &e->timelines[tl_slot];

    /* 1a. Pass 1: Rewind any future child tweens (tl_time < start_time) in REVERSE list order
     *     so earliest future tween's start_val wins on backward scrubs to t=0! */
    uint32_t rev_slots[256];
    uint32_t total_future = 0u;
    uint32_t cur = tl->first_tween;
    while (cur != GSAP_NO_SLOT) {
        gsap_tween_t *tw = &e->tweens[cur];
        uint32_t next = tw->tl_next;
        if (tw->state != GSAP_STATE_FREE && tl_time < tw->start_time) {
            if (total_future < 256u) rev_slots[total_future] = cur;
            total_future++;
        }
        cur = next;
    }
    int rewound_any = 0;
    if (total_future <= 256u) {
        for (uint32_t k = total_future; k > 0u; k--) {
            uint32_t s = rev_slots[k - 1u];
            if (eval_timeline_child_tween(e, s, &e->tweens[s], tl_time, 0)) rewound_any = 1;
        }
    } else {
        uint32_t remaining = total_future;
        while (remaining > 0u) {
            uint32_t chunk_start = (remaining > 256u) ? (remaining - 256u) : 0u;
            uint32_t chunk_n = remaining - chunk_start;
            uint32_t seen = 0u;
            cur = tl->first_tween;
            while (cur != GSAP_NO_SLOT && seen < remaining) {
                gsap_tween_t *tw = &e->tweens[cur];
                uint32_t next = tw->tl_next;
                if (tw->state != GSAP_STATE_FREE && tl_time < tw->start_time) {
                    if (seen >= chunk_start) rev_slots[seen - chunk_start] = cur;
                    seen++;
                }
                cur = next;
            }
            for (uint32_t k = chunk_n; k > 0u; k--) {
                uint32_t s = rev_slots[k - 1u];
                if (eval_timeline_child_tween(e, s, &e->tweens[s], tl_time, 0)) rewound_any = 1;
            }
            remaining = chunk_start;
        }
    }

    /* 1b. Pass 1b: Rewind any future nested child timelines (tl_time < child->start_time) in REVERSE slot order
     *     BEFORE Pass 2 so rewinding later child timelines cannot clobber earlier direct tweens or child timelines! */
    for (uint32_t c = e->timeline_count; c > 1u; c--) {
        uint32_t ci = c - 1u;
        gsap_timeline_t *child = &e->timelines[ci];
        if (child->state != GSAP_STATE_FREE && child->parent_slot == tl_slot && child->parent_gen == tl->gen &&
            tl_time < child->start_time) {
            if (child->flags & GSAP_TW_FLAG_STARTED_EV) rewound_any = 1;
            sync_nested_timeline(e, ci, tl_time, depth + 1u);
        }
    }

    /* 2a. Pass 2: Evaluate all active & completed direct child tweens (tl_time >= start_time).
     *     If Pass 1 rewound any later tween or child timeline, force earlier completed tweens to restore their end value! */
    cur = tl->first_tween;
    while (cur != GSAP_NO_SLOT) {
        gsap_tween_t *tw = &e->tweens[cur];
        uint32_t next = tw->tl_next;
        if (tw->state != GSAP_STATE_FREE && tl_time >= tw->start_time) {
            (void)eval_timeline_child_tween(e, cur, tw, tl_time, rewound_any);
        }
        cur = next;
    }

    /* 2b. Pass 2b: Recursively sync all active & completed nested child timelines (tl_time >= child->start_time) */
    for (uint32_t c = 1u; c < e->timeline_count; c++) {
        gsap_timeline_t *child = &e->timelines[c];
        if (child->state != GSAP_STATE_FREE && child->parent_slot == tl_slot && child->parent_gen == tl->gen &&
            tl_time >= child->start_time) {
            sync_nested_timeline(e, c, tl_time, depth + 1u);
        }
    }
}

gsap_handle_t gsap_timeline_create(
    gsap_engine_t *e,
    gsap_handle_t parent_handle,
    double delay,
    int32_t repeat,
    double repeat_delay,
    uint32_t yoyo,
    uint32_t paused,
    uint32_t cb_flags
) {
    if (!e) return GSAP_INVALID_HANDLE;
    uint32_t parent_slot = 0;
    gsap_timeline_t *parent = resolve_timeline(e, parent_handle, &parent_slot);
    if (!parent) return GSAP_INVALID_HANDLE;

    uint32_t slot = GSAP_NO_SLOT;
    for (uint32_t i = 1u; i < e->max_timelines; i++) {
        if (e->timelines[i].state == GSAP_STATE_FREE) {
            slot = i;
            break;
        }
    }
    if (slot == GSAP_NO_SLOT) return GSAP_INVALID_HANDLE;

    delay        = gsap_safe_f64(delay, 0.0);
    repeat_delay = gsap_safe_f64(repeat_delay, 0.0);

    gsap_timeline_t *tl = &e->timelines[slot];
    tl->state = paused ? GSAP_STATE_PAUSED : GSAP_STATE_ACTIVE;
    tl->cb_flags = (uint8_t)cb_flags;
    tl->parent_slot = parent_slot;
    tl->parent_gen = parent->gen;
    tl->first_tween = GSAP_NO_SLOT;
    tl->flags = yoyo ? GSAP_TW_FLAG_YOYO : 0u;
    tl->start_time = (parent_slot == 0u ? parent->local_time : parent->duration) + delay;
    tl->duration = 0.0;
    tl->time_scale = 1.0;
    tl->repeat_delay = (repeat_delay < 0.0) ? 0.0 : repeat_delay;
    tl->raw_time = 0.0;
    tl->local_time = 0.0;
    tl->repeat = repeat;
    tl->iteration = 0;
    tl->label_count = 0;
    if (slot >= e->timeline_count) e->timeline_count = slot + 1u;
    return gsap_v_pack_handle(slot, tl->gen);
}

int gsap_timeline_add_label(gsap_engine_t *e, gsap_handle_t tl_h, const char *name, double time_sec) {
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, NULL);
    if (!tl || !name || name[0] == '\0' || !gsap_is_finite(time_sec) || time_sec < 0.0) return 0;
    char trunc[GSAP_LABEL_NAME_LEN];
    str_copy(trunc, name, GSAP_LABEL_NAME_LEN);
    for (uint32_t i = 0; i < tl->label_count; i++) {
        if (str_eq(tl->labels[i].name, trunc)) {
            tl->labels[i].time = time_sec;
            return 1;
        }
    }
    if (tl->label_count >= GSAP_MAX_LABELS_PER_TL) return 0;
    str_copy(tl->labels[tl->label_count].name, trunc, GSAP_LABEL_NAME_LEN);
    tl->labels[tl->label_count].time = time_sec;
    tl->label_count++;
    return 1;
}

double gsap_timeline_get_label(const gsap_engine_t *e, gsap_handle_t tl_h, const char *name) {
    const gsap_timeline_t *tl = resolve_timeline_const(e, tl_h, NULL);
    if (!tl || !name || name[0] == '\0') return -1.0;
    char trunc[GSAP_LABEL_NAME_LEN];
    str_copy(trunc, name, GSAP_LABEL_NAME_LEN);
    for (uint32_t i = 0; i < tl->label_count; i++) {
        if (str_eq(tl->labels[i].name, trunc)) return tl->labels[i].time;
    }
    return -1.0;
}

int gsap_timeline_remove_label(gsap_engine_t *e, gsap_handle_t tl_h, const char *name) {
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, NULL);
    if (!tl || !name || name[0] == '\0') return 0;
    char trunc[GSAP_LABEL_NAME_LEN];
    str_copy(trunc, name, GSAP_LABEL_NAME_LEN);
    for (uint32_t i = 0; i < tl->label_count; i++) {
        if (str_eq(tl->labels[i].name, trunc)) {
            for (uint32_t j = i + 1u; j < tl->label_count; j++) {
                tl->labels[j - 1u] = tl->labels[j];
            }
            tl->label_count--;
            return 1;
        }
    }
    return 0;
}

void gsap_timeline_clear_labels(gsap_engine_t *e, gsap_handle_t tl_h) {
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, NULL);
    if (!tl) return;
    tl->label_count = 0u;
}

double gsap_timeline_duration(const gsap_engine_t *e, gsap_handle_t tl_h) {
    const gsap_timeline_t *tl = resolve_timeline_const(e, tl_h, NULL);
    if (!tl) return 0.0;
    return tl->duration;
}

double gsap_timeline_get_time(const gsap_engine_t *e, gsap_handle_t tl_h) {
    const gsap_timeline_t *tl = resolve_timeline_const(e, tl_h, NULL);
    if (!tl) return 0.0;
    return tl->local_time;
}

int gsap_timeline_is_active(const gsap_engine_t *e, gsap_handle_t tl_h) {
    const gsap_timeline_t *tl = resolve_timeline_const(e, tl_h, NULL);
    return (tl && tl->state == GSAP_STATE_ACTIVE) ? 1 : 0;
}

void gsap_timeline_set_cb_flags(gsap_engine_t *e, gsap_handle_t tl_h, uint32_t cb_flags) {
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, NULL);
    if (!tl) return;
    tl->cb_flags = (uint8_t)cb_flags;
}

void gsap_timeline_set_delay(gsap_engine_t *e, gsap_handle_t tl_h, double delay) {
    uint32_t slot = 0u;
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, &slot);
    if (!tl || slot == 0u || !gsap_is_finite(delay) || delay < 0.0) return;
    if (tl->parent_slot == 0u && !(tl->flags & GSAP_TW_FLAG_STARTED_EV)) {
        tl->start_time = e->timelines[0].local_time + delay;
    }
}

static void clamp_timeline_raw_time(gsap_engine_t *e, uint32_t slot, uint32_t depth) {
    if (!e || slot == 0u || slot >= e->max_timelines || depth >= e->max_timelines) return;
    gsap_timeline_t *tl = &e->timelines[slot];
    if (tl->state == GSAP_STATE_FREE) return;
    if (tl->parent_slot == 0u && tl->repeat >= 0) {
        double dur = tl->duration;
        double rep_d = (double)tl->repeat;
        double total_dur = (dur > 0.0) ? (dur * (rep_d + 1.0) + tl->repeat_delay * rep_d) : 0.0;
        if (gsap_is_finite(total_dur) && tl->raw_time > total_dur) {
            tl->raw_time = total_dur;
            uint32_t max_iter = (uint32_t)tl->repeat;
            if (tl->iteration > max_iter) tl->iteration = max_iter;
        }
    }
    if (tl->parent_slot != 0u && tl->parent_slot != GSAP_NO_SLOT &&
        tl->parent_slot < e->max_timelines &&
        e->timelines[tl->parent_slot].gen == tl->parent_gen) {
        clamp_timeline_raw_time(e, tl->parent_slot, depth + 1u);
    }
}

void gsap_timeline_set_repeat(gsap_engine_t *e, gsap_handle_t tl_h, int32_t repeat) {
    uint32_t slot = 0u;
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, &slot);
    if (!tl || slot == 0u) return;
    tl->repeat = (repeat < -1) ? -1 : repeat;
    if (tl->parent_slot != 0u && tl->parent_slot != GSAP_NO_SLOT) {
        recompute_timeline_duration_depth(e, tl->parent_slot, 0u);
    }
    clamp_timeline_raw_time(e, slot, 0u);
}

void gsap_timeline_set_repeat_delay(gsap_engine_t *e, gsap_handle_t tl_h, double rdelay) {
    uint32_t slot = 0u;
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, &slot);
    if (!tl || slot == 0u || !gsap_is_finite(rdelay) || rdelay < 0.0) return;
    tl->repeat_delay = rdelay;
    if (tl->parent_slot != 0u && tl->parent_slot != GSAP_NO_SLOT) {
        recompute_timeline_duration_depth(e, tl->parent_slot, 0u);
    }
    clamp_timeline_raw_time(e, slot, 0u);
}

void gsap_timeline_set_yoyo(gsap_engine_t *e, gsap_handle_t tl_h, uint32_t yoyo) {
    uint32_t slot = 0u;
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, &slot);
    if (!tl || slot == 0u) return;
    if (yoyo) tl->flags |= GSAP_TW_FLAG_YOYO;
    else tl->flags &= ~GSAP_TW_FLAG_YOYO;
}

void gsap_timeline_set_start_time(gsap_engine_t *e, gsap_handle_t tl_h, double start_time) {
    uint32_t slot = 0u;
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, &slot);
    if (!tl || slot == 0u || !gsap_is_finite(start_time) || start_time < 0.0) return;
    tl->start_time = start_time;
    if (tl->parent_slot != 0u && tl->parent_slot != GSAP_NO_SLOT) {
        recompute_timeline_duration_depth(e, tl->parent_slot, 0u);
        clamp_timeline_raw_time(e, tl->parent_slot, 0u);
    }
}

void gsap_timeline_play(gsap_engine_t *e, gsap_handle_t tl_h) {
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, NULL);
    if (!tl) return;
    tl->flags &= ~GSAP_TW_FLAG_REVERSED;
    double rep_d = (tl->repeat < 0) ? 0.0 : (double)tl->repeat;
    double total_dur = (tl->repeat < 0) ? 1e18 : (tl->duration * (rep_d + 1.0) + tl->repeat_delay * rep_d);
    double eps = total_dur * 1e-12;
    if (eps < 1e-15) eps = 1e-15;
    if (tl->state == GSAP_STATE_COMPLETED && tl->repeat >= 0 && tl->duration > 0.0 &&
        tl->raw_time >= total_dur - eps && (tl->flags & GSAP_TW_FLAG_COMPLETED_EV)) {
        return;
    }
    if (tl->repeat < 0 || tl->raw_time < total_dur - eps) {
        tl->flags &= ~GSAP_TW_FLAG_COMPLETED_EV;
    }
    tl->state = GSAP_STATE_ACTIVE;
}

void gsap_timeline_pause(gsap_engine_t *e, gsap_handle_t tl_h) {
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, NULL);
    if (!tl) return;
    tl->state = GSAP_STATE_PAUSED;
}

void gsap_timeline_resume(gsap_engine_t *e, gsap_handle_t tl_h) {
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, NULL);
    if (!tl) return;
    tl->state = GSAP_STATE_ACTIVE;
}

void gsap_timeline_reverse(gsap_engine_t *e, gsap_handle_t tl_h) {
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, NULL);
    if (!tl) return;
    /* Idempotent reverse (sets REVERSED, unpauses/reactivates) */
    tl->flags |= GSAP_TW_FLAG_REVERSED;
    tl->flags &= ~GSAP_TW_FLAG_COMPLETED_EV;
    tl->state = GSAP_STATE_ACTIVE;
}

void gsap_timeline_restart(gsap_engine_t *e, gsap_handle_t tl_h) {
    uint32_t slot = 0;
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, &slot);
    if (!tl) return;
    tl->raw_time = 0.0;
    tl->local_time = 0.0;
    tl->iteration = 0;
    tl->flags &= ~(GSAP_TW_FLAG_COMPLETED_EV | GSAP_TW_FLAG_STARTED_EV | GSAP_TW_FLAG_REVERSED);
    tl->state = GSAP_STATE_ACTIVE;

    /* Reset & rewind ALL children on this timeline back to t = 0 */
    if (slot != 0u) {
        render_timeline_children(e, slot, 0.0, 0u);
    }
}

void gsap_timeline_seek(gsap_engine_t *e, gsap_handle_t tl_h, double time_sec) {
    uint32_t slot = 0;
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, &slot);
    if (!tl || !gsap_is_finite(time_sec)) return;
    double t = (time_sec < 0.0) ? 0.0 : (time_sec > tl->duration ? tl->duration : time_sec);
    tl->raw_time = t;
    tl->local_time = t;
    tl->iteration = 0u;
    if (t < tl->duration) {
        tl->flags &= ~GSAP_TW_FLAG_COMPLETED_EV;
        if (tl->state == GSAP_STATE_COMPLETED) {
            tl->state = GSAP_STATE_ACTIVE;
        }
    }
    if (slot != 0u) {
        render_timeline_children(e, slot, t, 0u);
    }
}

void gsap_timeline_progress(gsap_engine_t *e, gsap_handle_t tl_h, double p) {
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, NULL);
    if (!tl) return;
    gsap_timeline_seek(e, tl_h, gsap_clamp01(p) * tl->duration);
}

void gsap_timeline_total_progress(gsap_engine_t *e, gsap_handle_t tl_h, double tp) {
    uint32_t slot = 0u;
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, &slot);
    if (!tl || !gsap_is_finite(tp)) return;
    double p = gsap_clamp01(tp);
    double dur = tl->duration;
    if (!gsap_is_finite(dur) || dur <= 0.0) {
        tl->raw_time = 0.0;
        tl->local_time = 0.0;
        tl->iteration = 0u;
        if (slot != 0u) render_timeline_children(e, slot, 0.0, 0u);
        return;
    }
    if (tl->repeat < 0) {
        gsap_timeline_seek(e, tl_h, p * dur);
        return;
    }
    double rep_d = (double)tl->repeat;
    double cycle = dur + tl->repeat_delay;
    double total_dur = dur * (rep_d + 1.0) + tl->repeat_delay * rep_d;
    if (!gsap_is_finite(total_dur) || total_dur <= 0.0) {
        gsap_timeline_seek(e, tl_h, p * dur);
        return;
    }
    double eps = total_dur * 1e-12;
    if (eps < 1e-15) eps = 1e-15;
    double raw = p * total_dur;
    int at_end = (p >= 1.0 || raw >= total_dur - eps) ? 1 : 0;
    double in_cycle;
    uint32_t iter_u;
    if (at_end) {
        raw = total_dur;
        iter_u = (uint32_t)tl->repeat;
        in_cycle = dur;
    } else {
        double iter_f = (cycle > 0.0) ? gsap_floor(raw / cycle) : 0.0;
        if (iter_f < 0.0) iter_f = 0.0;
        if (iter_f > rep_d) iter_f = rep_d;
        in_cycle = raw - iter_f * cycle;
        if (in_cycle < 0.0) in_cycle = 0.0;
        if (in_cycle > dur) in_cycle = dur;
        iter_u = (iter_f < 4294967295.0) ? (uint32_t)iter_f : (uint32_t)gsap_fmod(iter_f, 2.0);
    }
    int yoyo_flip = ((tl->flags & GSAP_TW_FLAG_YOYO) && gsap_v_yoyo_is_odd(iter_u & 1u));
    int rev_flip  = (tl->parent_slot != 0u && (tl->flags & GSAP_TW_FLAG_REVERSED)) ? 1 : 0;
    tl->raw_time = raw;
    tl->local_time = (yoyo_flip ^ rev_flip) ? (dur - in_cycle) : in_cycle;
    tl->iteration = iter_u;
    if (!at_end) {
        tl->flags &= ~GSAP_TW_FLAG_COMPLETED_EV;
        if (tl->state == GSAP_STATE_COMPLETED) {
            tl->state = GSAP_STATE_ACTIVE;
        }
    } else if (tl->parent_slot == 0u && tl->state == GSAP_STATE_ACTIVE && !(tl->flags & GSAP_TW_FLAG_REVERSED)) {
        tl->state = GSAP_STATE_COMPLETED;
        tl->flags |= GSAP_TW_FLAG_COMPLETED_EV;
    }
    if (slot != 0u) {
        render_timeline_children(e, slot, tl->local_time, 0u);
    }
}

double gsap_timeline_get_progress(const gsap_engine_t *e, gsap_handle_t tl_h) {
    const gsap_timeline_t *tl = resolve_timeline_const(e, tl_h, NULL);
    if (!tl || tl->duration <= 0.0) return 0.0;
    return gsap_clamp01(tl->local_time / tl->duration);
}

void gsap_timeline_set_timescale(gsap_engine_t *e, gsap_handle_t tl_h, double ts) {
    uint32_t slot = 0u;
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, &slot);
    if (!tl || !gsap_is_finite(ts) || ts <= 0.0) return;
    tl->time_scale = ts;
    if (slot != 0u && tl->parent_slot != 0u && tl->parent_slot != GSAP_NO_SLOT) {
        recompute_timeline_duration_depth(e, tl->parent_slot, 0u);
        clamp_timeline_raw_time(e, tl->parent_slot, 0u);
    }
}

double gsap_timeline_get_timescale(const gsap_engine_t *e, gsap_handle_t tl_h) {
    const gsap_timeline_t *tl = resolve_timeline_const(e, tl_h, NULL);
    if (!tl) return 1.0;
    return tl->time_scale;
}

int gsap_timeline_reparent(gsap_engine_t *e, gsap_handle_t child_tl_h, gsap_handle_t parent_tl_h, double pos, int has_pos) {
    uint32_t child_slot = 0, parent_slot = 0;
    gsap_timeline_t *child = resolve_timeline(e, child_tl_h, &child_slot);
    gsap_timeline_t *parent = resolve_timeline(e, parent_tl_h, &parent_slot);
    if (!child || !parent || child_slot == 0u || child_slot == parent_slot) return 0;

    /* Cycle check: walk ancestors of parent_slot up to root */
    uint32_t anc = parent_slot;
    uint32_t steps = 0;
    while (anc != 0u && anc != GSAP_NO_SLOT && steps < e->max_timelines) {
        if (anc == child_slot) return 0; /* would create cycle! */
        anc = e->timelines[anc].parent_slot;
        steps++;
    }

    uint32_t old_parent = child->parent_slot;
    uint16_t old_parent_gen = child->parent_gen;
    child->parent_slot = parent_slot;
    child->parent_gen = parent->gen;
    if (has_pos && gsap_is_finite(pos)) {
        child->start_time = (pos < 0.0) ? 0.0 : pos;
    } else {
        child->start_time = (parent_slot == 0u) ? parent->local_time : parent->duration;
    }
    if (parent_slot != 0u) {
        child->raw_time = 0.0;
        child->local_time = 0.0;
        child->iteration = 0u;
        child->flags &= ~(GSAP_TW_FLAG_STARTED_EV | GSAP_TW_FLAG_COMPLETED_EV);
        if (child->state == GSAP_STATE_COMPLETED) {
            child->state = GSAP_STATE_ACTIVE;
        }
    }
    if (old_parent != 0u && old_parent != GSAP_NO_SLOT && old_parent != parent_slot &&
        old_parent < e->max_timelines && e->timelines[old_parent].gen == old_parent_gen) {
        recompute_timeline_duration_depth(e, old_parent, 0u);
        clamp_timeline_raw_time(e, old_parent, 0u);
    }
    if (parent_slot != 0u) {
        recompute_timeline_duration_depth(e, parent_slot, 0u);
        clamp_timeline_raw_time(e, parent_slot, 0u);
    }
    return 1;
}

static void kill_timeline_recursive(gsap_engine_t *e, uint32_t slot, uint32_t depth) {
    if (slot == 0u || slot >= e->max_timelines || depth >= e->max_timelines) return;
    gsap_timeline_t *tl = &e->timelines[slot];
    if (tl->state == GSAP_STATE_FREE) return;
    uint16_t my_gen = tl->gen;
    uint32_t old_parent = tl->parent_slot;
    uint16_t old_parent_gen = tl->parent_gen;

    /* 1. Kill ALL child tweens (ACTIVE, PAUSED, and COMPLETED!) */
    uint32_t cur = tl->first_tween;
    tl->first_tween = GSAP_NO_SLOT;
    while (cur != GSAP_NO_SLOT) {
        uint32_t next = e->tweens[cur].tl_next;
        e->tweens[cur].tl_next = GSAP_NO_SLOT;
        e->tweens[cur].timeline_slot = 0u; /* already detached from tl */
        free_tween_slot(e, cur);
        cur = next;
    }

    /* 2. Recursively kill descendant timelines (prevents cycle stack-overflow on slot reuse!) */
    for (uint32_t c = 1u; c < e->timeline_count; c++) {
        if (c != slot && e->timelines[c].state != GSAP_STATE_FREE &&
            e->timelines[c].parent_slot == slot && e->timelines[c].parent_gen == my_gen) {
            kill_timeline_recursive(e, c, depth + 1u);
        }
    }

    tl->state = GSAP_STATE_FREE;
    tl->parent_slot = GSAP_NO_SLOT;
    tl->parent_gen = 0u;
    tl->label_count = 0;
    tl->gen = (uint16_t)gsap_v_next_gen(tl->gen);
    if (depth == 0u && old_parent != 0u && old_parent != GSAP_NO_SLOT &&
        old_parent < e->max_timelines && e->timelines[old_parent].gen == old_parent_gen) {
        recompute_timeline_duration_depth(e, old_parent, 0u);
        clamp_timeline_raw_time(e, old_parent, 0u);
    }
}

void gsap_timeline_kill(gsap_engine_t *e, gsap_handle_t tl_h) {
    uint32_t slot = 0;
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, &slot);
    if (!tl || slot == 0u) return;
    kill_timeline_recursive(e, slot, 0u);
}

static void resync_timeline_ancestor_after_mutation(gsap_engine_t *e, uint32_t slot) {
    /* Walk up to root user timeline ancestor and resync iteration/local_time/completed consistently */
    uint32_t root = slot;
    uint32_t steps = 0u;
    while (e->timelines[root].parent_slot != 0u &&
           e->timelines[root].parent_slot != GSAP_NO_SLOT &&
           e->timelines[root].parent_slot < e->max_timelines &&
           steps < e->max_timelines) {
        uint32_t p = e->timelines[root].parent_slot;
        if (e->timelines[p].gen != e->timelines[root].parent_gen || e->timelines[p].state == GSAP_STATE_FREE) break;
        root = p;
        steps++;
    }

    gsap_timeline_t *rtl = &e->timelines[root];
    int has_started = ((rtl->flags & GSAP_TW_FLAG_STARTED_EV) != 0u || rtl->raw_time > 0.0 || rtl->local_time > 0.0) ? 1 : 0;
    double dur = rtl->duration;
    if (!gsap_is_finite(dur) || dur <= 0.0) {
        rtl->raw_time = 0.0;
        rtl->local_time = 0.0;
        rtl->iteration = 0u;
        rtl->flags &= ~GSAP_TW_FLAG_COMPLETED_EV;
        if (rtl->state == GSAP_STATE_COMPLETED) {
            rtl->state = GSAP_STATE_ACTIVE;
        }
    } else if (rtl->repeat < 0) {
        double cycle = dur + rtl->repeat_delay;
        double raw = (rtl->raw_time < 0.0) ? 0.0 : rtl->raw_time;
        double iter_f = (cycle > 0.0) ? gsap_floor(raw / cycle) : 0.0;
        if (iter_f < 0.0) iter_f = 0.0;
        double in_cycle = raw - iter_f * cycle;
        if (in_cycle < 0.0) in_cycle = 0.0;
        if (in_cycle > dur) in_cycle = dur;
        uint32_t iter_u = (iter_f < 4294967295.0) ? (uint32_t)iter_f : (uint32_t)gsap_fmod(iter_f, 2.0);
        int yoyo_flip = ((rtl->flags & GSAP_TW_FLAG_YOYO) && gsap_v_yoyo_is_odd(iter_u & 1u));
        rtl->raw_time = raw;
        rtl->iteration = iter_u;
        rtl->local_time = yoyo_flip ? (dur - in_cycle) : in_cycle;
        if (rtl->state == GSAP_STATE_COMPLETED) {
            rtl->state = GSAP_STATE_ACTIVE;
            rtl->flags &= ~GSAP_TW_FLAG_COMPLETED_EV;
        }
    } else {
        double rep_d = (double)rtl->repeat;
        double cycle = dur + rtl->repeat_delay;
        double total_dur = dur * (rep_d + 1.0) + rtl->repeat_delay * rep_d;
        double eps = total_dur * 1e-12;
        if (eps < 1e-15) eps = 1e-15;
        double raw = rtl->raw_time;
        if (!gsap_is_finite(raw) || raw < 0.0) raw = 0.0;
        if (gsap_is_finite(total_dur) && raw > total_dur) raw = total_dur;
        int at_end = (gsap_is_finite(total_dur) && raw >= total_dur - eps) ? 1 : 0;
        double in_cycle;
        uint32_t iter_u;
        if (at_end) {
            raw = total_dur;
            iter_u = (uint32_t)rtl->repeat;
            in_cycle = dur;
        } else {
            double iter_f = (cycle > 0.0) ? gsap_floor(raw / cycle) : 0.0;
            if (iter_f < 0.0) iter_f = 0.0;
            if (iter_f > rep_d) iter_f = rep_d;
            in_cycle = raw - iter_f * cycle;
            if (in_cycle < 0.0) in_cycle = 0.0;
            if (in_cycle > dur) in_cycle = dur;
            iter_u = (iter_f < 4294967295.0) ? (uint32_t)iter_f : (uint32_t)gsap_fmod(iter_f, 2.0);
        }
        int yoyo_flip = ((rtl->flags & GSAP_TW_FLAG_YOYO) && gsap_v_yoyo_is_odd(iter_u & 1u));
        rtl->raw_time = raw;
        rtl->iteration = iter_u;
        rtl->local_time = yoyo_flip ? (dur - in_cycle) : in_cycle;
        int rev_done = ((rtl->flags & GSAP_TW_FLAG_REVERSED) && raw <= eps) ? 1 : 0;
        if (!at_end && !rev_done) {
            rtl->flags &= ~GSAP_TW_FLAG_COMPLETED_EV;
            if (rtl->state == GSAP_STATE_COMPLETED) {
                rtl->state = GSAP_STATE_ACTIVE;
            }
        }
    }

    if (has_started) {
        render_timeline_children(e, root, rtl->local_time, 0u);
    }
}

int gsap_timeline_clear(gsap_engine_t *e, gsap_handle_t tl_h, uint32_t clear_labels) {
    uint32_t slot = 0u;
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, &slot);
    if (!tl || slot == 0u) return 0;

    uint16_t my_gen = tl->gen;
    /* Detach child tween list BEFORE freeing slots so free_tween_slot does O(1) per tween (Audit #16 C-1) */
    uint32_t cur = tl->first_tween;
    tl->first_tween = GSAP_NO_SLOT;
    uint32_t guard = 0u;
    while (cur != GSAP_NO_SLOT && cur < e->max_tweens && guard < e->max_tweens) {
        uint32_t next = e->tweens[cur].tl_next;
        e->tweens[cur].timeline_slot = 0u;
        e->tweens[cur].tl_next = GSAP_NO_SLOT;
        free_tween_slot(e, cur);
        cur = next;
        guard++;
    }

    for (uint32_t c = 1u; c < e->timeline_count; c++) {
        if (c != slot && e->timelines[c].state != GSAP_STATE_FREE &&
            e->timelines[c].parent_slot == slot && e->timelines[c].parent_gen == my_gen) {
            kill_timeline_recursive(e, c, 1u);
        }
    }

    if (clear_labels) {
        tl->label_count = 0u;
    }

    tl->duration = 0.0;
    tl->local_time = 0.0;
    tl->raw_time = 0.0;
    tl->iteration = 0u;
    tl->flags &= ~(GSAP_TW_FLAG_STARTED_EV | GSAP_TW_FLAG_COMPLETED_EV);
    if (tl->state == GSAP_STATE_COMPLETED) {
        tl->state = GSAP_STATE_ACTIVE;
    }

    if (tl->parent_slot != 0u && tl->parent_slot != GSAP_NO_SLOT && tl->parent_slot < e->max_timelines) {
        gsap_timeline_t *par = &e->timelines[tl->parent_slot];
        if (par->state != GSAP_STATE_FREE && par->gen == tl->parent_gen) {
            recompute_timeline_duration_depth(e, tl->parent_slot, 0u);
            clamp_timeline_raw_time(e, tl->parent_slot, 0u);
            resync_timeline_ancestor_after_mutation(e, tl->parent_slot);
        }
    }
    return 1;
}

int gsap_timeline_shift_children(
    gsap_engine_t *e,
    gsap_handle_t tl_h,
    double delta_sec,
    uint32_t adjust_labels,
    double ignore_before_sec
) {
    uint32_t slot = 0u;
    gsap_timeline_t *tl = resolve_timeline(e, tl_h, &slot);
    if (!tl || slot == 0u || !gsap_is_finite(delta_sec) || !gsap_is_finite(ignore_before_sec)) {
        return 0;
    }
    uint16_t my_gen = tl->gen;
    uint32_t cur = tl->first_tween;
    uint32_t guard = 0u;
    while (cur != GSAP_NO_SLOT && cur < e->max_tweens && guard < e->max_tweens) {
        gsap_tween_t *tw = &e->tweens[cur];
        if (tw->state != GSAP_STATE_FREE && tw->start_time >= ignore_before_sec) {
            double ns = tw->start_time + delta_sec;
            if (gsap_is_finite(ns)) {
                tw->start_time = (ns < 0.0) ? 0.0 : ns;
            }
        }
        cur = tw->tl_next;
        guard++;
    }
    for (uint32_t c = 1u; c < e->timeline_count; c++) {
        if (c != slot && e->timelines[c].state != GSAP_STATE_FREE &&
            e->timelines[c].parent_slot == slot && e->timelines[c].parent_gen == my_gen) {
            if (e->timelines[c].start_time >= ignore_before_sec) {
                double ns = e->timelines[c].start_time + delta_sec;
                if (gsap_is_finite(ns)) {
                    e->timelines[c].start_time = (ns < 0.0) ? 0.0 : ns;
                }
            }
        }
    }
    if (adjust_labels) {
        for (uint32_t i = 0u; i < tl->label_count; i++) {
            if (tl->labels[i].time >= ignore_before_sec) {
                double ns = tl->labels[i].time + delta_sec;
                if (gsap_is_finite(ns)) {
                    tl->labels[i].time = (ns < 0.0) ? 0.0 : ns;
                }
            }
        }
    }
    recompute_timeline_duration_depth(e, slot, 0u);
    clamp_timeline_raw_time(e, slot, 0u);
    resync_timeline_ancestor_after_mutation(e, slot);
    return 1;
}

/* ---- Main Single-Call Frame Ticker ---- */

void gsap_clear_frame_buffers(gsap_engine_t *e) {
    if (!e) return;
    uint32_t n = e->dirty_count;
    if (n > 0u) {
        const uint32_t *const dl = e->dirty_list;
        uint16_t *const dm = e->dirty_mask;
        uint32_t *const db = e->dirty_bits;
        uint32_t last_w = 0xFFFFFFFFu;
        for (uint32_t i = 0; i < n; i++) {
            uint32_t tid = dl[i];
            dm[tid] = 0u;
            uint32_t w = tid >> 5u;
            if (w != last_w) {
                db[w] = 0u;
                last_w = w;
            }
        }
        e->dirty_count = 0u;
    }
    e->event_count = 0u;
}

static void step_user_timelines(gsap_engine_t *e, double dt) {
    const double root_time = e->timelines[0].local_time;
    const uint16_t root_gen = e->timelines[0].gen;

    /* Step root-parented user timelines; each recursively drives its own nested subtree */
    for (uint32_t i = 1u; i < e->timeline_count; i++) {
        gsap_timeline_t *tl = &e->timelines[i];
        if (tl->state != GSAP_STATE_ACTIVE) continue;
        if (tl->parent_slot != 0u || tl->parent_gen != root_gen) continue;
        if (root_time < tl->start_time) continue;

        double dir = (tl->flags & GSAP_TW_FLAG_REVERSED) ? -1.0 : 1.0;
        double step_dt = dt;
        if (!(tl->flags & GSAP_TW_FLAG_STARTED_EV)) {
            double post_delay = root_time - tl->start_time;
            if (post_delay < step_dt) step_dt = post_delay;
        }
        double scaled_dt = step_dt * tl->time_scale * dir;
        tl->raw_time += scaled_dt;

        double dur = tl->duration;
        if (dur <= 0.0) {
            tl->local_time = 0.0;
            render_timeline_children(e, i, 0.0, 0u);
            continue;
        }

        if (!(tl->flags & GSAP_TW_FLAG_STARTED_EV)) {
            tl->flags |= GSAP_TW_FLAG_STARTED_EV;
            if (tl->cb_flags & GSAP_CB_START) {
                push_event(e, gsap_v_pack_handle(i, tl->gen), GSAP_EV_START | GSAP_EV_TL_BIT);
            }
        }

        double rep_d = (tl->repeat < 0) ? 0.0 : (double)tl->repeat;
        double cycle = dur + tl->repeat_delay;
        double total_dur = (tl->repeat < 0) ? 1e18 : (dur * (rep_d + 1.0) + tl->repeat_delay * rep_d);
        double eps = total_dur * 1e-12;
        if (eps < 1e-15) eps = 1e-15;

        if (tl->raw_time <= 0.0) {
            tl->raw_time = 0.0;
            tl->local_time = 0.0;
            render_timeline_children(e, i, 0.0, 0u);
            if (tl->cb_flags & GSAP_CB_UPDATE) {
                push_event(e, gsap_v_pack_handle(i, tl->gen), GSAP_EV_UPDATE | GSAP_EV_TL_BIT);
            }
            if (dir < 0.0) {
                tl->state = GSAP_STATE_COMPLETED;
                if (tl->cb_flags & GSAP_CB_REVERSE_COMPLETE) {
                    push_event(e, gsap_v_pack_handle(i, tl->gen), GSAP_EV_REVERSE_COMPLETE | GSAP_EV_TL_BIT);
                }
            }
        } else if (dir > 0.0 && tl->repeat >= 0 && tl->raw_time >= total_dur - eps) {
            tl->raw_time = total_dur;
            uint32_t final_iter = (uint32_t)tl->repeat;
            int yoyo_flip = ((tl->flags & GSAP_TW_FLAG_YOYO) && gsap_v_yoyo_is_odd(final_iter & 1u));
            tl->iteration = final_iter;
            tl->local_time = yoyo_flip ? 0.0 : dur;
            render_timeline_children(e, i, tl->local_time, 0u);
            /* GSAP emits onUpdate before onComplete on the final tick */
            if (tl->cb_flags & GSAP_CB_UPDATE) {
                push_event(e, gsap_v_pack_handle(i, tl->gen), GSAP_EV_UPDATE | GSAP_EV_TL_BIT);
            }
            tl->state = GSAP_STATE_COMPLETED;
            if (!(tl->flags & GSAP_TW_FLAG_COMPLETED_EV)) {
                tl->flags |= GSAP_TW_FLAG_COMPLETED_EV;
                if (tl->cb_flags & GSAP_CB_COMPLETE) {
                    push_event(e, gsap_v_pack_handle(i, tl->gen), GSAP_EV_COMPLETE | GSAP_EV_TL_BIT);
                }
            }
        } else {
            double iter_f = (cycle > 0.0) ? gsap_floor(tl->raw_time / cycle) : 0.0;
            double in_cycle = tl->raw_time - iter_f * cycle;
            if (in_cycle > dur) in_cycle = dur;
            uint32_t iter_u = (iter_f < 4294967295.0) ? (uint32_t)iter_f : (uint32_t)gsap_fmod(iter_f, 2.0);
            if (iter_u != tl->iteration) {
                tl->iteration = iter_u;
                if (tl->cb_flags & GSAP_CB_REPEAT) {
                    push_event(e, gsap_v_pack_handle(i, tl->gen), GSAP_EV_REPEAT | GSAP_EV_TL_BIT);
                }
            }
            int yoyo_flip = ((tl->flags & GSAP_TW_FLAG_YOYO) && gsap_v_yoyo_is_odd(iter_u & 1u));
            tl->local_time = yoyo_flip ? (dur - in_cycle) : in_cycle;
            render_timeline_children(e, i, tl->local_time, 0u);
            if (tl->cb_flags & GSAP_CB_UPDATE) {
                push_event(e, gsap_v_pack_handle(i, tl->gen), GSAP_EV_UPDATE | GSAP_EV_TL_BIT);
            }
        }
    }
}

/* Active targets in their first cycle need no repeat or parity arithmetic.
 * Keep the exact boundary in the repeat path so a new cycle starts at zero. */
static inline double bulk_cycle_progress(double elapsed, double duration, int yoyo) {
    if (elapsed < duration) return gsap_clamp01(elapsed / duration);

    double cycle = gsap_floor(elapsed / duration);
    double progress = gsap_clamp01((elapsed - cycle * duration) / duration);
    if (yoyo && gsap_v_yoyo_is_odd((uint32_t)gsap_fmod(cycle, 2.0))) {
        return 1.0 - progress;
    }
    return progress;
}

/* Evaluate one vectorized SoA bulk batch at elapsed time `raw` >= 0. Returns 1 if completed. */
static int eval_one_bulk_batch(gsap_engine_t *e, gsap_bulk_batch_t *bb, double raw) {
    const uint32_t stride = e->max_targets;
    double *const chans = e->channels;
    const double TINY = 1e-9;

    uint32_t cnt = bb->count;
    uint32_t first = bb->first_target;

        /* Lazy start capture if delayed */
        if (!bb->inited) {
            bb->inited = 1u;
            bb->uniform_mask = 0u;
            for (uint32_t p = 0; p < bb->prop_count; p++) {
                uint32_t pid = bb->prop_ids[p];
                const double *src = chans + (size_t)pid * (size_t)stride + first;
                double *st_dst = e->bulk_starts + bb->data_offset + (size_t)p * (size_t)cnt;
                double s0 = src[0];
                int is_uni = (s0 == s0) ? 1 : 0;
                for (uint32_t j = 0; j < cnt; j++) {
                    double sv = src[j];
                    st_dst[j] = sv;
                    if (sv != s0) is_uni = 0;
                }
                if (is_uni) {
                    bb->uniform_mask |= (uint16_t)(1u << p);
                    bb->uniform_starts[p] = s0;
                }
            }
        }

        double dur = bb->duration;
        int32_t rep = bb->repeat;
        double rep_d = (rep < 0) ? 0.0 : (double)rep;
        double total_dur = (rep < 0) ? 1e18 : (dur * (rep_d + 1.0));
        int done = 0;
        const uint16_t *km = bb->has_kills ? (e->bulk_kill_masks + bb->kill_offset) : NULL;

        if (!bb->has_stagger) {
            /* Uniform-progress SIMD128 path: exact uniform-start zero-read + 4x-unrolled tiled heterogeneous */
            double p_norm = 1.0;
            if (dur <= 0.0 || (rep >= 0 && raw >= total_dur - TINY)) {
                uint32_t fiter = (rep >= 0) ? ((uint32_t)rep & 1u) : 0u;
                p_norm = (bb->yoyo && gsap_v_yoyo_is_odd(fiter)) ? 0.0 : 1.0;
                done = 1;
            } else {
                p_norm = bulk_cycle_progress(raw, dur, bb->yoyo);
            }

            double ratio = gsap_ease_eval(&e->eases, bb->ease_id, p_norm, bb->ease_p1, bb->ease_p2);
            double inv_r = 1.0 - ratio;
            uint16_t dmask = bb->prop_mask;

            if (!km) {
                /* 1. Uniform-start channels: ZERO bulk_starts reads (50% less DRAM bandwidth!) */
                uint32_t hetero_count = 0u;
                uint32_t hetero_p[GSAP_PROP_COUNT];
                for (uint32_t p = 0; p < bb->prop_count; p++) {
                    if (bb->uniform_mask & (1u << p)) {
                        uint32_t pid = bb->prop_ids[p];
                        double val = bb->uniform_starts[p] * inv_r + bb->to_vals[p] * ratio;
                        double *d_ptr = chans + (size_t)pid * (size_t)stride + first;
#ifdef __wasm_simd128__
                        v128_t vv = wasm_f64x2_splat(val);
                        uint32_t j = 0;
                        for (; j + 7u < cnt; j += 8u) {
                            wasm_v128_store(d_ptr + j,      vv);
                            wasm_v128_store(d_ptr + j + 2u, vv);
                            wasm_v128_store(d_ptr + j + 4u, vv);
                            wasm_v128_store(d_ptr + j + 6u, vv);
                        }
                        for (; j + 1u < cnt; j += 2u) {
                            wasm_v128_store(d_ptr + j, vv);
                        }
                        for (; j < cnt; j++) d_ptr[j] = val;
#else
                        uint32_t j = 0;
                        for (; j + 3u < cnt; j += 4u) {
                            d_ptr[j] = val; d_ptr[j + 1u] = val;
                            d_ptr[j + 2u] = val; d_ptr[j + 3u] = val;
                        }
                        for (; j < cnt; j++) d_ptr[j] = val;
#endif
                    } else {
                        hetero_p[hetero_count++] = p;
                    }
                }

                /* 2. Heterogeneous-start channels: L1-tiled 4x-unrolled SIMD128 (8 doubles/iter) */
                if (hetero_count > 0u) {
                    const uint32_t TILE = 512u;
                    for (uint32_t base = 0; base < cnt; base += TILE) {
                        uint32_t tlen = (cnt - base < TILE) ? (cnt - base) : TILE;
                        for (uint32_t hi = 0; hi < hetero_count; hi++) {
                            uint32_t p = hetero_p[hi];
                            uint32_t pid = bb->prop_ids[p];
                            double tv_r = bb->to_vals[p] * ratio;
                            const double *s_ptr = e->bulk_starts + bb->data_offset + (size_t)p * (size_t)cnt + base;
                            double *d_ptr = chans + (size_t)pid * (size_t)stride + first + base;
#ifdef __wasm_simd128__
                            v128_t vinv = wasm_f64x2_splat(inv_r);
                            v128_t vto  = wasm_f64x2_splat(tv_r);
                            uint32_t j = 0;
                            for (; j + 7u < tlen; j += 8u) {
                                v128_t s0 = wasm_v128_load(s_ptr + j);
                                v128_t s1 = wasm_v128_load(s_ptr + j + 2u);
                                v128_t s2 = wasm_v128_load(s_ptr + j + 4u);
                                v128_t s3 = wasm_v128_load(s_ptr + j + 6u);
                                wasm_v128_store(d_ptr + j,      wasm_f64x2_add(wasm_f64x2_mul(s0, vinv), vto));
                                wasm_v128_store(d_ptr + j + 2u, wasm_f64x2_add(wasm_f64x2_mul(s1, vinv), vto));
                                wasm_v128_store(d_ptr + j + 4u, wasm_f64x2_add(wasm_f64x2_mul(s2, vinv), vto));
                                wasm_v128_store(d_ptr + j + 6u, wasm_f64x2_add(wasm_f64x2_mul(s3, vinv), vto));
                            }
                            for (; j + 1u < tlen; j += 2u) {
                                v128_t s0 = wasm_v128_load(s_ptr + j);
                                wasm_v128_store(d_ptr + j, wasm_f64x2_add(wasm_f64x2_mul(s0, vinv), vto));
                            }
                            for (; j < tlen; j++) d_ptr[j] = s_ptr[j] * inv_r + tv_r;
#else
                            for (uint32_t j = 0; j < tlen; j++) d_ptr[j] = s_ptr[j] * inv_r + tv_r;
#endif
                        }
                    }
                }
            } else {
                for (uint32_t p = 0; p < bb->prop_count; p++) {
                    uint32_t pid = bb->prop_ids[p];
                    double tv_r = bb->to_vals[p] * ratio;
                    const double *s_ptr = e->bulk_starts + bb->data_offset + (size_t)p * (size_t)cnt;
                    double *d_ptr = chans + (size_t)pid * (size_t)stride + first;
                    uint16_t pbit = (uint16_t)(1u << pid);
                    for (uint32_t j = 0; j < cnt; j++) {
                        if (km[j] & pbit) d_ptr[j] = s_ptr[j] * inv_r + tv_r;
                    }
                }
            }

            if (e->track_dirty && dmask) {
                if (!km) {
                    mark_dirty_bulk(e, first, cnt, dmask);
                } else {
                    for (uint32_t j = 0; j < cnt; j++) {
                        if (km[j]) mark_dirty(e, first + j, km[j]);
                    }
                }
            }
        } else {
            /* Staggered Bulk SoA Tiled SIMD128 path + finished-target skip + strict-aliasing-clean ease cache */
            const double *delays = e->bulk_starts + bb->delay_offset;
            GSAP_ALIGN16 double ratio_tile[256];
            GSAP_ALIGN16 double inv_tile[256];
            uint8_t act_tile[256];

            /* Exact IEEE-754 bit-keyed ease cache (0 approximation, zero strict-aliasing UB!). */
            uint64_t stack_keys[256];
            double   stack_vals[256];
            uint32_t ec_sz = 256u;
            uint32_t ec_shift = 56u;
            uint64_t *ec_keys = stack_keys;
            double   *ec_vals = stack_vals;
            if (e->ease_cache_keys && e->ease_cache_vals && e->ease_cache_cap >= 4096u) {
                ec_sz = 4096u; ec_shift = 52u;
                ec_keys = e->ease_cache_keys;
                ec_vals = e->ease_cache_vals;
            } else if (e->ease_cache_keys && e->ease_cache_vals && e->ease_cache_cap >= 1024u) {
                ec_sz = 1024u; ec_shift = 54u;
                ec_keys = e->ease_cache_keys;
                ec_vals = e->ease_cache_vals;
            }
            const uint32_t ec_mask = ec_sz - 1u;
            for (uint32_t c = 0; c < ec_sz; c++) ec_keys[c] = UINT64_MAX;
            /* Exclude custom eases AND built-in yoyo/wiggle/squash eases where ease(1.0) != 1.0 */
            const int can_endpoint_fast = (bb->ease_id < GSAP_EASE_CUSTOM_BASE &&
                                           bb->ease_id != GSAP_EASE_SLOW_YOYO &&
                                           bb->ease_id != GSAP_EASE_CUSTOM_WIGGLE &&
                                           bb->ease_id != GSAP_EASE_CUSTOM_BOUNCE_SQUASH) ? 1 : 0;
            const double prev_raw = bb->prev_raw;

            int all_done = (rep >= 0 && raw >= bb->max_delay + total_dur - TINY) ? 1 : 0;
            uint16_t dmask = bb->prop_mask;

            for (uint32_t base = 0; base < cnt; base += 256u) {
                uint32_t tlen = (cnt - base < 256u) ? (cnt - base) : 256u;
                uint32_t any_in_tile = 0u;
                uint32_t all_in_tile = 1u;

                for (uint32_t t = 0; t < tlen; t++) {
                    double d_j = delays[base + t];
                    double r_j = raw - d_j;
                    if (r_j < 0.0) {
                        act_tile[t] = 0u;
                        all_in_tile = 0u;
                        ratio_tile[t] = 0.0;
                        inv_tile[t] = 1.0;
                        continue;
                    }
                    double p_norm;
                    int is_end = 0;
                    if (dur <= 0.0 || (rep >= 0 && r_j >= total_dur - TINY)) {
                        /* Skip target ONLY if it had already started AND finished on an earlier frame */
                        double prev_rj = prev_raw - d_j;
                        if (rep >= 0 && prev_raw >= 0.0 && prev_rj >= 0.0 &&
                            (dur <= 0.0 || prev_rj >= total_dur - TINY)) {
                            act_tile[t] = 0u;
                            all_in_tile = 0u;
                            continue;
                        }
                        uint32_t fiter = (rep >= 0) ? ((uint32_t)rep & 1u) : 0u;
                        p_norm = (bb->yoyo && gsap_v_yoyo_is_odd(fiter)) ? 0.0 : 1.0;
                        is_end = 1;
                    } else {
                        p_norm = bulk_cycle_progress(r_j, dur, bb->yoyo);
                    }
                    any_in_tile = 1u;
                    act_tile[t] = 1u;

                    double rat;
                    if (is_end && can_endpoint_fast) {
                        rat = p_norm;
                    } else {
                        union { double d; uint64_t u; } conv;
                        conv.d = p_norm;
                        uint64_t bits = conv.u;
                        uint32_t slot = (uint32_t)((bits * 0x9E3779B97F4A7C15ULL) >> ec_shift) & ec_mask;
                        if (ec_keys[slot] == bits) {
                            rat = ec_vals[slot];
                        } else {
                            rat = gsap_ease_eval(&e->eases, bb->ease_id, p_norm, bb->ease_p1, bb->ease_p2);
                            ec_keys[slot] = bits;
                            ec_vals[slot] = rat;
                        }
                    }
                    ratio_tile[t] = rat;
                    inv_tile[t] = 1.0 - rat;
                }

                if (!any_in_tile) continue;

                for (uint32_t p = 0; p < bb->prop_count; p++) {
                    uint32_t pid = bb->prop_ids[p];
                    double tv = bb->to_vals[p];
                    double *d_ptr = chans + (size_t)pid * (size_t)stride + first + base;
                    int is_uni = (bb->uniform_mask & (1u << p)) ? 1 : 0;

                    if (all_in_tile && !km) {
                        if (is_uni) {
                            double s0 = bb->uniform_starts[p];
#ifdef __wasm_simd128__
                            v128_t vs0 = wasm_f64x2_splat(s0);
                            v128_t vtv = wasm_f64x2_splat(tv);
                            uint32_t t = 0;
                            for (; t + 3u < tlen; t += 4u) {
                                v128_t vi0 = wasm_v128_load(inv_tile + t);
                                v128_t vr0 = wasm_v128_load(ratio_tile + t);
                                v128_t vi1 = wasm_v128_load(inv_tile + t + 2u);
                                v128_t vr1 = wasm_v128_load(ratio_tile + t + 2u);
                                wasm_v128_store(d_ptr + t,      wasm_f64x2_add(wasm_f64x2_mul(vs0, vi0), wasm_f64x2_mul(vtv, vr0)));
                                wasm_v128_store(d_ptr + t + 2u, wasm_f64x2_add(wasm_f64x2_mul(vs0, vi1), wasm_f64x2_mul(vtv, vr1)));
                            }
                            for (; t + 1u < tlen; t += 2u) {
                                v128_t vi0 = wasm_v128_load(inv_tile + t);
                                v128_t vr0 = wasm_v128_load(ratio_tile + t);
                                wasm_v128_store(d_ptr + t, wasm_f64x2_add(wasm_f64x2_mul(vs0, vi0), wasm_f64x2_mul(vtv, vr0)));
                            }
                            for (; t < tlen; t++) d_ptr[t] = s0 * inv_tile[t] + tv * ratio_tile[t];
#else
                            for (uint32_t t = 0; t < tlen; t++) d_ptr[t] = s0 * inv_tile[t] + tv * ratio_tile[t];
#endif
                        } else {
                            const double *s_ptr = e->bulk_starts + bb->data_offset + (size_t)p * (size_t)cnt + base;
#ifdef __wasm_simd128__
                            v128_t vtv = wasm_f64x2_splat(tv);
                            uint32_t t = 0;
                            for (; t + 1u < tlen; t += 2u) {
                                v128_t vs = wasm_v128_load(s_ptr + t);
                                v128_t vi = wasm_v128_load(inv_tile + t);
                                v128_t vr = wasm_v128_load(ratio_tile + t);
                                wasm_v128_store(d_ptr + t, wasm_f64x2_add(wasm_f64x2_mul(vs, vi), wasm_f64x2_mul(vtv, vr)));
                            }
                            for (; t < tlen; t++) d_ptr[t] = s_ptr[t] * inv_tile[t] + tv * ratio_tile[t];
#else
                            for (uint32_t t = 0; t < tlen; t++) d_ptr[t] = s_ptr[t] * inv_tile[t] + tv * ratio_tile[t];
#endif
                        }
                    } else if (!km) {
                        if (is_uni) {
                            double s0 = bb->uniform_starts[p];
                            for (uint32_t t = 0; t < tlen; t++) {
                                if (act_tile[t]) d_ptr[t] = s0 * inv_tile[t] + tv * ratio_tile[t];
                            }
                        } else {
                            const double *s_ptr = e->bulk_starts + bb->data_offset + (size_t)p * (size_t)cnt + base;
                            for (uint32_t t = 0; t < tlen; t++) {
                                if (act_tile[t]) d_ptr[t] = s_ptr[t] * inv_tile[t] + tv * ratio_tile[t];
                            }
                        }
                    } else {
                        const double *s_ptr = e->bulk_starts + bb->data_offset + (size_t)p * (size_t)cnt + base;
                        uint16_t pbit = (uint16_t)(1u << pid);
                        for (uint32_t t = 0; t < tlen; t++) {
                            if (act_tile[t] && (km[base + t] & pbit)) {
                                d_ptr[t] = s_ptr[t] * inv_tile[t] + tv * ratio_tile[t];
                            }
                        }
                    }
                }

                if (e->track_dirty && dmask) {
                    if (all_in_tile && !km) {
                        mark_dirty_bulk(e, first + base, tlen, dmask);
                    } else {
                        for (uint32_t t = 0; t < tlen; t++) {
                            if (act_tile[t]) {
                                uint16_t m = km ? km[base + t] : dmask;
                                if (m) mark_dirty(e, first + base + t, m);
                            }
                        }
                    }
                }
            }
            done = all_done;
        }
        bb->prev_raw = raw;
        return done;
}

static void step_bulk_batches(gsap_engine_t *e, double root_dt) {
    if (e->bulk_batch_count == 0u) return;
    uint32_t any_still_active = 0u;

    for (uint32_t b = 0; b < e->bulk_batch_count; b++) {
        gsap_bulk_batch_t *bb = &e->bulk_batches[b];
        if (!bb->active) continue;
        if (bb->paused) {
            any_still_active = 1u;
            continue;
        }
        double dir = bb->reversed ? -1.0 : 1.0;
        bb->local_time += root_dt * bb->time_scale * dir;
        if (bb->reversed && bb->local_time <= 0.0) {
            bb->local_time = 0.0;
            bb->prev_raw = -1.0;
            (void)eval_one_bulk_batch(e, bb, 0.0);
            bb->paused = 1u;
            any_still_active = 1u;
            continue;
        }
        if (bb->local_time < 0.0) {
            any_still_active = 1u;
            continue;
        }
        int done = eval_one_bulk_batch(e, bb, bb->local_time);
        if (done && !bb->reversed) {
            bb->active = 0u;
            bb->active_targets = 0u;
        } else {
            any_still_active = 1u;
        }
    }

    /* Immediately reclaim bulk arena on completion tick (fixes C11 Auditor #7!) */
    if (!any_still_active) {
        e->bulk_batch_count = 0u;
        e->bulk_double_cursor = 0u;
        e->bulk_kill_cursor = 0u;
    }
}

static gsap_bulk_batch_t *resolve_bulk_batch(gsap_engine_t *e, uint32_t bh) {
    if (!e || bh == 0u) return NULL;
    uint32_t slot_p1 = bh & 0xFFu;
    if (slot_p1 == 0u || slot_p1 > GSAP_MAX_BULK_BATCHES) return NULL;
    gsap_bulk_batch_t *bb = &e->bulk_batches[slot_p1 - 1u];
    if (!bb->active || bb->gen != (bh >> 8)) return NULL;
    return bb;
}

uint32_t gsap_last_bulk_handle(const gsap_engine_t *e) {
    return e ? e->last_bulk_handle : 0u;
}

void gsap_bulk_pause(gsap_engine_t *e, uint32_t bh) {
    gsap_bulk_batch_t *bb = resolve_bulk_batch(e, bh);
    if (bb) bb->paused = 1u;
}

void gsap_bulk_play(gsap_engine_t *e, uint32_t bh) {
    gsap_bulk_batch_t *bb = resolve_bulk_batch(e, bh);
    if (bb) { bb->paused = 0u; bb->reversed = 0u; }
}

void gsap_bulk_resume(gsap_engine_t *e, uint32_t bh) {
    gsap_bulk_batch_t *bb = resolve_bulk_batch(e, bh);
    if (bb) bb->paused = 0u;
}

void gsap_bulk_reverse(gsap_engine_t *e, uint32_t bh) {
    gsap_bulk_batch_t *bb = resolve_bulk_batch(e, bh);
    if (bb) { bb->reversed = 1u; bb->paused = 0u; }
}

void gsap_bulk_restart(gsap_engine_t *e, uint32_t bh) {
    gsap_bulk_batch_t *bb = resolve_bulk_batch(e, bh);
    if (!bb) return;
    bb->local_time = 0.0;
    bb->prev_raw = -1.0;
    bb->paused = 0u;
    bb->reversed = 0u;
    (void)eval_one_bulk_batch(e, bb, 0.0);
}

void gsap_bulk_seek(gsap_engine_t *e, uint32_t bh, double time_sec) {
    gsap_bulk_batch_t *bb = resolve_bulk_batch(e, bh);
    if (!bb || !gsap_is_finite(time_sec)) return;
    double t = (time_sec < 0.0) ? 0.0 : time_sec;
    bb->local_time = t;
    bb->prev_raw = -1.0;
    (void)eval_one_bulk_batch(e, bb, t);
}

void gsap_bulk_progress(gsap_engine_t *e, uint32_t bh, double p) {
    gsap_bulk_batch_t *bb = resolve_bulk_batch(e, bh);
    if (!bb || !gsap_is_finite(p)) return;
    double pc = gsap_clamp01(p);
    double total = bb->duration + (bb->has_stagger ? bb->max_delay : 0.0);
    double t = pc * total;
    bb->local_time = t;
    bb->prev_raw = -1.0;
    (void)eval_one_bulk_batch(e, bb, t);
}

double gsap_bulk_get_progress(const gsap_engine_t *e, uint32_t bh) {
    if (!e || bh == 0u) return 0.0;
    uint32_t slot_p1 = bh & 0xFFu;
    if (slot_p1 == 0u || slot_p1 > GSAP_MAX_BULK_BATCHES) return 0.0;
    const gsap_bulk_batch_t *bb = &e->bulk_batches[slot_p1 - 1u];
    if (!bb->active || bb->gen != (bh >> 8)) return 1.0;
    double total = bb->duration + (bb->has_stagger ? bb->max_delay : 0.0);
    if (total <= 0.0) return 1.0;
    return gsap_clamp01(bb->local_time / total);
}

int gsap_bulk_is_active(const gsap_engine_t *e, uint32_t bh) {
    if (!e || bh == 0u) return 0;
    uint32_t slot_p1 = bh & 0xFFu;
    if (slot_p1 == 0u || slot_p1 > GSAP_MAX_BULK_BATCHES) return 0;
    const gsap_bulk_batch_t *bb = &e->bulk_batches[slot_p1 - 1u];
    return (bb->active && !bb->paused && bb->gen == (bh >> 8)) ? 1 : 0;
}

void gsap_bulk_set_timescale(gsap_engine_t *e, uint32_t bh, double ts) {
    gsap_bulk_batch_t *bb = resolve_bulk_batch(e, bh);
    if (bb && gsap_is_finite(ts) && ts > 0.0) bb->time_scale = ts;
}

double gsap_bulk_get_timescale(const gsap_engine_t *e, uint32_t bh) {
    if (!e || bh == 0u) return 1.0;
    uint32_t slot_p1 = bh & 0xFFu;
    if (slot_p1 == 0u || slot_p1 > GSAP_MAX_BULK_BATCHES) return 1.0;
    const gsap_bulk_batch_t *bb = &e->bulk_batches[slot_p1 - 1u];
    if (!bb->active || bb->gen != (bh >> 8)) return 1.0;
    return bb->time_scale;
}

void gsap_bulk_set_duration(gsap_engine_t *e, uint32_t bh, double dur) {
    gsap_bulk_batch_t *bb = resolve_bulk_batch(e, bh);
    if (!bb || !gsap_is_finite(dur) || dur < 0.0) return;
    double old_dur = bb->duration;
    bb->duration = dur;
    if (!bb->has_stagger && old_dur > 0.0 && dur > 0.0 && bb->local_time >= 0.0 && bb->repeat == 0) {
        double p = gsap_clamp01(bb->local_time / old_dur);
        bb->local_time = p * dur;
    }
    bb->prev_raw = -1.0;
}

void gsap_bulk_set_repeat(gsap_engine_t *e, uint32_t bh, int32_t repeat) {
    gsap_bulk_batch_t *bb = resolve_bulk_batch(e, bh);
    if (!bb) return;
    bb->repeat = (repeat < -1) ? -1 : repeat;
    bb->prev_raw = -1.0;
}

void gsap_bulk_set_yoyo(gsap_engine_t *e, uint32_t bh, uint32_t yoyo) {
    gsap_bulk_batch_t *bb = resolve_bulk_batch(e, bh);
    if (!bb) return;
    bb->yoyo = yoyo ? 1u : 0u;
    bb->prev_raw = -1.0;
}

void gsap_bulk_kill(gsap_engine_t *e, uint32_t bh) {
    gsap_bulk_batch_t *bb = resolve_bulk_batch(e, bh);
    if (!bb) return;
    bb->active = 0u;
    bb->active_targets = 0u;
    bb->paused = 0u;
}

uint32_t gsap_tick(gsap_engine_t *e, double dt) {
    if (!e || !gsap_is_finite(dt) || dt < 0.0 || dt > 1e6) return 0u;

    /* Reset frame dirty/event buffers in O(prev_dirty) */
    gsap_clear_frame_buffers(e);

    /* Advance root timeline (when globalTimeline is paused, freeze all root tweens, bulk batches & timelines) */
    gsap_timeline_t *root = &e->timelines[0];
    if (root->state != GSAP_STATE_ACTIVE) {
        return 0u;
    }
    double root_dt = dt * root->time_scale;
    root->raw_time += root_dt;
    root->local_time = root->raw_time;

    if (e->timeline_count > 1u) {
        step_user_timelines(e, root_dt);
    }

    const double root_time = root->local_time;
    if (e->bulk_batch_count > 0u) {
        step_bulk_batches(e, root_dt);
    }
    const uint32_t stride = e->max_targets;
    double *const chans = e->channels;
    const double TINY = 1e-9;

    /* 1-entry inline progress + ease cache (avoids redundant fdiv & ease_eval across same-clock tweens) */
    double   last_raw = -1.0, last_dur = -1.0;
    double   last_p = -1.0;
    uint32_t last_ease = 0xFFFFFFFFu;
    double   last_ep1 = 0.0, last_ep2 = 0.0, last_ratio = 0.0;
    const gsap_track_t *const tracks = e->tracks;
    gsap_tween_t *const tweens = e->tweens;
    uint32_t *const dirty_bits = e->dirty_bits;
    uint32_t *const dirty_list = e->dirty_list;
    uint16_t *const dirty_mask = e->dirty_mask;
    const uint8_t track_dirty = e->track_dirty;

    /* Hot dense loop over all active root-timeline tweens (register-hoisted ti/ac/dc!) */
    const uint32_t *const active_tweens = e->active_tweens;
    uint32_t ti = 0u;
    uint32_t ac = e->active_count;
    uint32_t dc = e->dirty_count;
    e->in_tick = 1u;
    e->tick_i = 0u;
    while (ti < ac) {
        uint32_t slot = active_tweens[ti];
        gsap_tween_t *tw = &tweens[slot];

        if (tw->state != GSAP_STATE_ACTIVE || tw->timeline_slot != 0u) {
            e->tick_i = ti;
            active_list_remove(e, slot);
            ti = e->tick_i;
            ac = e->active_count;
            continue;
        }

        int is_rev = (tw->flags & GSAP_TW_FLAG_REVERSED) ? 1 : 0;
        double raw = is_rev
            ? ((tw->start_time - root_time) * tw->time_scale)
            : ((root_time - tw->start_time) * tw->time_scale);

        if (!is_rev && raw < 0.0) {
            ti++;
            continue;
        }

        /* First frame active: apply deferred overwrite (O(1) swap-safe!) + capture start values */
        if (!(tw->flags & GSAP_TW_FLAG_INITED)) {
            if (tw->overwrite != GSAP_OVERWRITE_NONE && !(tw->flags & GSAP_TW_FLAG_OVERWRITE_DONE)) {
                e->tick_i = ti;
                apply_overwrite(e, slot, tw->target_id, tw->prop_mask, tw->overwrite);
                ti = e->tick_i;
                ac = e->active_count;
                tw->flags |= GSAP_TW_FLAG_OVERWRITE_DONE;
            }
            capture_tween_starts(e, tw);
        }

        if (!(tw->flags & GSAP_TW_FLAG_STARTED_EV)) {
            tw->flags |= GSAP_TW_FLAG_STARTED_EV;
            if (tw->cb_flags & GSAP_CB_START) {
                push_event(e, gsap_v_pack_handle(slot, tw->gen), GSAP_EV_START);
            }
        }

        double dur = tw->duration;
        int32_t rep = tw->repeat;

        /* Fast-path forward tween (non-repeating OR first-cycle repeating/yoyo):
         * 100% READ-ONLY on tw during steady-state frames (fits in 2 cache lines: bytes 0..119)! */
        if (!is_rev && tw->plugin_kind == GSAP_PLUGIN_NONE &&
            !(tw->flags & (GSAP_TW_FLAG_HAS_SNAP | GSAP_TW_FLAG_DELAYED_CALL)) &&
            !(tw->cb_flags & GSAP_CB_UPDATE) &&
            (rep == 0 || (dur > 0.0 && raw < dur - TINY))) {
            double ratio;
            int done = 0;
            if (dur <= 0.0 || raw >= dur - TINY) {
                tw->local_time = dur;
                tw->total_time = dur;
                done = 1;
                if (1.0 == last_p && tw->ease_id == last_ease && tw->ease_p1 == last_ep1 && tw->ease_p2 == last_ep2) {
                    ratio = last_ratio;
                } else {
                    ratio = gsap_ease_eval(&e->eases, tw->ease_id, 1.0, tw->ease_p1, tw->ease_p2);
                    last_raw = -1.0;
                    last_dur = dur;
                    last_p = 1.0;
                    last_ease = tw->ease_id;
                    last_ep1 = tw->ease_p1;
                    last_ep2 = tw->ease_p2;
                    last_ratio = ratio;
                }
            } else if (raw == last_raw && dur == last_dur &&
                       tw->ease_id == last_ease && tw->ease_p1 == last_ep1 && tw->ease_p2 == last_ep2) {
                ratio = last_ratio;
            } else {
                double p = (raw == last_raw && dur == last_dur) ? last_p : (raw / dur);
                if (p == last_p && tw->ease_id == last_ease && tw->ease_p1 == last_ep1 && tw->ease_p2 == last_ep2) {
                    ratio = last_ratio;
                } else {
                    ratio = gsap_ease_eval(&e->eases, tw->ease_id, p, tw->ease_p1, tw->ease_p2);
                    last_raw = raw;
                    last_dur = dur;
                    last_p = p;
                    last_ease = tw->ease_id;
                    last_ep1 = tw->ease_p1;
                    last_ep2 = tw->ease_p2;
                    last_ratio = ratio;
                }
            }
            uint32_t tid = tw->target_id;
            if (tid < stride) {
                uint16_t dmask = 0;
                uint8_t ic = tw->inline_count;
                if (ic > 0u) {
                    const size_t st = (size_t)stride;
                    const size_t tsz = (size_t)tid;
                    switch (ic) {
                        case 4u:
                            chans[(size_t)tw->inline_prop[3] * st + tsz] = tw->inline_sc[3][0] + tw->inline_sc[3][1] * ratio;
                            /* fall through */
                        case 3u:
                            chans[(size_t)tw->inline_prop[2] * st + tsz] = tw->inline_sc[2][0] + tw->inline_sc[2][1] * ratio;
                            /* fall through */
                        case 2u:
                            chans[(size_t)tw->inline_prop[1] * st + tsz] = tw->inline_sc[1][0] + tw->inline_sc[1][1] * ratio;
                            /* fall through */
                        default:
                            chans[(size_t)tw->inline_prop[0] * st + tsz] = tw->inline_sc[0][0] + tw->inline_sc[0][1] * ratio;
                            break;
                    }
                    dmask = tw->prop_mask;
                } else {
                    uint32_t tidx = tw->track_head;
                    while (tidx != GSAP_NO_SLOT) {
                        const gsap_track_t *tr = &tracks[tidx];
                        if (tr->active) {
                            uint32_t pid = tr->prop_id;
                            chans[(size_t)pid * (size_t)stride + tid] = tr->start_val + tr->change_val * ratio;
                            dmask |= (uint16_t)(1u << pid);
                        }
                        tidx = tr->next_track;
                    }
                }
                if (dmask && track_dirty) {
                    uint32_t w = tid >> 5u;
                    uint32_t b = 1u << (tid & 31u);
                    if ((dirty_bits[w] & b) == 0u) {
                        dirty_bits[w] |= b;
                        dirty_mask[tid] = dmask;
                        if (dc < stride) {
                            dirty_list[dc++] = tid;
                        }
                    } else {
                        dirty_mask[tid] |= dmask;
                    }
                }
                if (!(tw->flags & GSAP_TW_FLAG_RENDERED)) {
                    tw->flags |= GSAP_TW_FLAG_RENDERED;
                }
            }
            if (done) {
                tw->state = GSAP_STATE_COMPLETED;
                if (!(tw->flags & GSAP_TW_FLAG_COMPLETED_EV)) {
                    tw->flags |= GSAP_TW_FLAG_COMPLETED_EV;
                    if (tw->cb_flags & GSAP_CB_COMPLETE) {
                        push_event(e, gsap_v_pack_handle(slot, tw->gen), GSAP_EV_COMPLETE);
                    }
                }
                target_list_unlink(e, slot);
                e->tick_i = ti;
                active_list_remove(e, slot);
                if (tw->flags & GSAP_TW_FLAG_AUTO_FREE) free_tween_slot(e, slot);
                ti = e->tick_i;
                ac = e->active_count;
                continue;
            }
            ti++;
            continue;
        }

        /* General path: multi-cycle repeat/yoyo, reversed, callbacks, plugins, snap, delayedCall */
        double rdelay = tw->repeat_delay;
        double cycle = dur + rdelay;
        int completed = 0;
        double local_t = 0.0;
        uint32_t iter = 0;
        int in_rdelay = 0;

        if (!is_rev && dur > 0.0 && raw < dur - TINY) {
            /* First-cycle hot fast path for callback/plugin/snap tweens: skips tween_total_duration & gsap_floor! */
            local_t = raw;
            iter = 0u;
        } else if (is_rev && raw <= TINY) {
            raw = 0.0;
            iter = 0u;
            local_t = 0.0;
            completed = 1;
        } else if (!is_rev && rep >= 0 && raw >= tween_total_duration(tw) - TINY) {
            raw = tween_total_duration(tw);
            iter = (uint32_t)rep;
            local_t = dur;
            completed = 1;
        } else if (cycle > 0.0) {
            double iter_f = gsap_floor(raw / cycle);
            double in_cycle = raw - iter_f * cycle;
            if (rdelay <= 0.0 && in_cycle <= TINY && iter_f > 0.0) {
                iter_f -= 1.0;
                in_cycle = dur;
            } else if (in_cycle > dur) {
                in_cycle = dur;
                in_rdelay = 1;
            }
            iter = (iter_f < 4294967295.0) ? (uint32_t)iter_f : (uint32_t)gsap_fmod(iter_f, 2.0);
            local_t = in_cycle;
            if (iter != tw->iteration) {
                tw->iteration = iter;
                if (tw->cb_flags & GSAP_CB_REPEAT) {
                    push_event(e, gsap_v_pack_handle(slot, tw->gen), GSAP_EV_REPEAT);
                }
            }
        } else {
            completed = 1;
        }

        /* Suppress redundant renders & onUpdate during repeatDelay idle gap */
        int prev_in_rdelay = 0;
        if (in_rdelay && cycle > 0.0 && tw->prev_total_time >= 0.0) {
            double p_ic = tw->prev_total_time - gsap_floor(tw->prev_total_time / cycle) * cycle;
            if (p_ic >= dur - TINY) prev_in_rdelay = 1;
        }

        double p;
        if (dur > 0.0) {
            p = (local_t == last_raw && dur == last_dur) ? last_p : gsap_clamp01(local_t / dur);
        } else {
            p = is_rev ? 0.0 : 1.0;
        }
        int yoyo_flip = ((tw->flags & GSAP_TW_FLAG_YOYO) && ((iter & 1u) != 0u)) ? 1 : 0;
        if (yoyo_flip) {
            p = 1.0 - p;
            local_t = dur - local_t;
        }

        tw->local_time = local_t;
        tw->total_time = raw;
        tw->prev_total_time = raw;

        if (!prev_in_rdelay) {
            if (!(tw->flags & GSAP_TW_FLAG_DELAYED_CALL)) {
                if (tw->plugin_kind == GSAP_PLUGIN_NONE && !(tw->flags & GSAP_TW_FLAG_HAS_SNAP)) {
                    double ratio;
                    if (p == last_p && tw->ease_id == last_ease && tw->ease_p1 == last_ep1 && tw->ease_p2 == last_ep2) {
                        ratio = last_ratio;
                    } else {
                        ratio = gsap_ease_eval(&e->eases, tw->ease_id, p, tw->ease_p1, tw->ease_p2);
                        last_raw = yoyo_flip ? -1.0 : local_t;
                        last_dur = dur;
                        last_p = p;
                        last_ease = tw->ease_id;
                        last_ep1 = tw->ease_p1;
                        last_ep2 = tw->ease_p2;
                        last_ratio = ratio;
                    }
                    uint32_t tid = tw->target_id;
                    if (tid < stride) {
                        uint16_t dmask = 0;
                        uint8_t ic = tw->inline_count;
                        if (ic > 0u) {
                            const size_t st = (size_t)stride;
                            const size_t tsz = (size_t)tid;
                            switch (ic) {
                                case 4u:
                                    chans[(size_t)tw->inline_prop[3] * st + tsz] = tw->inline_sc[3][0] + tw->inline_sc[3][1] * ratio;
                                    /* fall through */
                                case 3u:
                                    chans[(size_t)tw->inline_prop[2] * st + tsz] = tw->inline_sc[2][0] + tw->inline_sc[2][1] * ratio;
                                    /* fall through */
                                case 2u:
                                    chans[(size_t)tw->inline_prop[1] * st + tsz] = tw->inline_sc[1][0] + tw->inline_sc[1][1] * ratio;
                                    /* fall through */
                                default:
                                    chans[(size_t)tw->inline_prop[0] * st + tsz] = tw->inline_sc[0][0] + tw->inline_sc[0][1] * ratio;
                                    break;
                            }
                            dmask = tw->prop_mask;
                        } else {
                            uint32_t tidx = tw->track_head;
                            while (tidx != GSAP_NO_SLOT) {
                                const gsap_track_t *tr = &tracks[tidx];
                                if (tr->active) {
                                    uint32_t pid = tr->prop_id;
                                    chans[(size_t)pid * (size_t)stride + tid] = tr->start_val + tr->change_val * ratio;
                                    dmask |= (uint16_t)(1u << pid);
                                }
                                tidx = tr->next_track;
                            }
                        }
                        if (dmask && track_dirty) {
                            dirty_mask[tid] |= dmask;
                            uint32_t w = tid >> 5u;
                            uint32_t b = 1u << (tid & 31u);
                            if ((dirty_bits[w] & b) == 0u) {
                                dirty_bits[w] |= b;
                                if (dc < stride) {
                                    dirty_list[dc++] = tid;
                                }
                            }
                        }
                        if (!(tw->flags & GSAP_TW_FLAG_RENDERED)) {
                            tw->flags |= GSAP_TW_FLAG_RENDERED;
                        }
                    }
                } else {
                    e->dirty_count = dc;
                    render_tween_at_ratio(e, tw, p, local_t);
                    dc = e->dirty_count;
                }
            }
            if (tw->cb_flags & GSAP_CB_UPDATE) {
                push_event(e, gsap_v_pack_handle(slot, tw->gen), GSAP_EV_UPDATE);
            }
        }

        if (completed) {
            tw->iteration = (!is_rev && rep >= 0) ? (uint32_t)rep : iter;
            tw->state = GSAP_STATE_COMPLETED;
            if (!(tw->flags & GSAP_TW_FLAG_COMPLETED_EV)) {
                tw->flags |= GSAP_TW_FLAG_COMPLETED_EV;
                if (is_rev) {
                    if (tw->cb_flags & GSAP_CB_REVERSE_COMPLETE) {
                        push_event(e, gsap_v_pack_handle(slot, tw->gen), GSAP_EV_REVERSE_COMPLETE);
                    }
                } else if (tw->cb_flags & GSAP_CB_COMPLETE) {
                    uint32_t ev = (tw->flags & GSAP_TW_FLAG_DELAYED_CALL) ? GSAP_EV_CALL : GSAP_EV_COMPLETE;
                    push_event(e, gsap_v_pack_handle(slot, tw->gen), ev);
                }
            }
            target_list_unlink(e, slot);
            e->tick_i = ti;
            active_list_remove(e, slot);
            if (tw->flags & GSAP_TW_FLAG_AUTO_FREE) free_tween_slot(e, slot);
            ti = e->tick_i;
            ac = e->active_count;
            continue;
        }

        ti++;
    }
    e->tick_i = ti;
    e->dirty_count = dc;
    e->in_tick = 0u;

    return dc;
}

uint32_t gsap_active_total_count(const gsap_engine_t *e) {
    if (!e) return 0u;
    uint32_t total = e->active_count;
    for (uint32_t b = 0; b < e->bulk_batch_count; b++) {
        if (e->bulk_batches[b].active) total += e->bulk_batches[b].active_targets;
    }
    return total;
}

/* ---- Frame Buffers & Matrix Helpers ---- */

uint32_t gsap_dirty_count(const gsap_engine_t *e) {
    return e ? e->dirty_count : 0u;
}

const uint32_t *gsap_dirty_list_ptr(const gsap_engine_t *e) {
    return e ? e->dirty_list : NULL;
}

const uint16_t *gsap_dirty_mask_ptr(const gsap_engine_t *e) {
    return e ? e->dirty_mask : NULL;
}

uint32_t gsap_event_count(const gsap_engine_t *e) {
    return e ? e->event_count : 0u;
}

const gsap_event_t *gsap_events_ptr(const gsap_engine_t *e) {
    return e ? e->events : NULL;
}

void gsap_target_matrix2d(const gsap_engine_t *e, uint32_t tid, double out6[6]) {
    if (!e || !out6 || tid >= e->max_targets) return;
    uint32_t s = e->max_targets;
    const double *c = e->channels;
    gsap_build_matrix2d(
        c[(size_t)GSAP_PROP_X * s + tid],
        c[(size_t)GSAP_PROP_Y * s + tid],
        c[(size_t)GSAP_PROP_SCALE_X * s + tid],
        c[(size_t)GSAP_PROP_SCALE_Y * s + tid],
        c[(size_t)GSAP_PROP_ROTATION * s + tid],
        c[(size_t)GSAP_PROP_SKEW_X * s + tid],
        c[(size_t)GSAP_PROP_SKEW_Y * s + tid],
        out6
    );
}

void gsap_target_matrix3d(const gsap_engine_t *e, uint32_t tid, double out16[16]) {
    if (!e || !out16 || tid >= e->max_targets) return;
    uint32_t s = e->max_targets;
    const double *c = e->channels;
    gsap_build_matrix3d(
        c[(size_t)GSAP_PROP_X * s + tid],
        c[(size_t)GSAP_PROP_Y * s + tid],
        c[(size_t)GSAP_PROP_Z * s + tid],
        c[(size_t)GSAP_PROP_SCALE_X * s + tid],
        c[(size_t)GSAP_PROP_SCALE_Y * s + tid],
        c[(size_t)GSAP_PROP_ROTATION * s + tid],
        c[(size_t)GSAP_PROP_ROTATION_X * s + tid],
        c[(size_t)GSAP_PROP_ROTATION_Y * s + tid],
        c[(size_t)GSAP_PROP_SKEW_X * s + tid],
        c[(size_t)GSAP_PROP_SKEW_Y * s + tid],
        out16
    );
}
