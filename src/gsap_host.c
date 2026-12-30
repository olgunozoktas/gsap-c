/*
 * GSAP-C Native UI / GPUI Host Integration Implementation (C11 & C23 Compatible)
 *
 * Renderer-independent adapter backed directly by gsap_core.c + gsap_verified.c.
 * Zero browser, JS, or WASM dependencies. Zero steady-state heap allocations.
 * Hardened against all 5-reviewer adversarial audit findings:
 *   - O(1) pending_pos swap-removal on unbind/ack (zero pending_list/changes overflow)
 *   - Per-slot pending_write_gen selective acknowledge (clears applied slots, preserves mid-dispatch writes)
 *   - Engine-time-anchored deadlines + smart idle-sleep advance (zero AT_DEADLINE/pause/clamp desync)
 *   - gsap_tween_is_active() cleanup + engine->event_dropped propagation (zero IdleWhenNoLiveAnims leaks)
 *   - Reentrancy-guarded drain_events + live-binding check per event
 *   - 16-byte aligned arena layout & finite-value validation on all public entry points
 */

#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <stddef.h>
#include "../include/gsap_host.h"
#include "../include/gsap.h"
#include "../include/gsap_extended.h"
#include "../include/gsap_verified.h"
#include "../include/gsap_math.h"

#define GSAP_HOST_DEFAULT_MAX_DT_NS 100000000ULL /* 100 ms */
#define GSAP_HOST_PENDING_NONE      0xFFFFFFFFu

typedef struct {
    uint8_t  live;
    uint8_t  _pad0;
    uint16_t gen;          /* 1..4095 via gsap_v_next_gen */
    uint32_t target_id;    /* 1-to-1 engine target slot */
    uint64_t view_id;
    uint32_t view_gen;
    uint32_t flags;
} host_binding_slot_t;

typedef struct {
    uint16_t mask;         /* dirty channels awaiting acknowledge */
    uint16_t live;         /* mirrored binding liveness so advance never touches bindings[] */
    uint32_t pos;          /* index in pending_list or GSAP_HOST_PENDING_NONE */
    uint64_t write_gen;    /* change_gen at last dirty write */
} host_pending_slot_t;     /* 16 bytes = 4 slots per 64B cache line */

typedef struct {
    uint8_t        live;
    uint8_t        delayed;
    uint16_t       user_cb_flags;
    gsap_handle_t  tween_h;
    gsap_binding_t binding;
    uint64_t       view_id;
    uint32_t       view_gen;
    uint64_t       user_tag;
    uint64_t       start_engine_ns; /* monotonic engine_time_ns when delay finishes */
    uint64_t       end_engine_ns;
    int32_t        repeat;
} host_anim_meta_t;

typedef struct {
    gsap_binding_t binding;
    uint32_t       target_id;
    uint32_t       prop_id;
    uint16_t       cb_flags;
    uint16_t       _pad;
    uint64_t       view_id;
    uint32_t       view_gen;
    uint32_t       _pad2;
    uint64_t       user_tag;
    double         from_val;
    double         to_val;
    double         span;
    double         v0_norm;
    double         stiffness;
    double         damping;
    double         mass;
    double         elapsed;
    double         settle_dur;
    double         time_scale;
} host_spring_t;

typedef struct {
    uint8_t        live;
    uint8_t        delayed;
    uint8_t        auto_destroy;
    uint8_t        scrub_active;
    uint8_t        scrub_started;
    uint8_t        _pad;
    uint16_t       user_cb_flags;
    gsap_handle_t  tl_h;
    gsap_binding_t owner_binding;
    uint64_t       view_id;
    uint32_t       view_gen;
    uint32_t       scrub_ease_id;
    uint64_t       user_tag;
    uint64_t       start_engine_ns;
    uint16_t       scrub_cb_flags;
    uint16_t       _pad2;
    uint32_t       _pad3;
    double         scrub_start_s;
    double         scrub_end_s;
    double         scrub_elapsed_s;
    double         scrub_dur_s;
    double         scrub_p1;
    double         scrub_p2;
    uint64_t       scrub_user_tag;
} host_tl_meta_t;

struct gsap_host_s {
    gsap_host_config_t   cfg;
    gsap_engine_t       *engine;
    void                *owned_buf;
    size_t               owned_bytes;
    bool                 uses_caller_arena;

    /* Binding table (1-to-1 with target slots, generational handles) */
    host_binding_slot_t *bindings;
    uint32_t            *free_bindings;
    uint32_t             free_binding_top;
    uint32_t             live_bindings;

    /* Animation metadata table indexed by tween slot + dense O(active) live list */
    host_anim_meta_t    *anim_meta;
    uint32_t            *live_anims;
    uint32_t            *live_anim_pos;      /* tween slot -> index in live_anims or GSAP_HOST_PENDING_NONE */
    uint32_t             live_anim_count;
    uint32_t             delayed_anim_count;
    uint32_t             max_anims;

    /* Zero-alloc analytical velocity-preserving spring pool (dense array) */
    host_spring_t       *springs;
    uint32_t             live_spring_count;
    uint32_t             max_springs;

    /* Zero-alloc native host timeline pool (dense O(live_tl) list) */
    host_tl_meta_t      *tl_meta;
    uint32_t            *live_tls;
    uint32_t            *live_tl_pos;
    uint32_t             live_tl_count;
    uint32_t             active_scrub_count;
    uint32_t             max_timelines;

    /* Borrowed change span & compact 16B/slot pending dirty table */
    gsap_host_change_t  *changes;
    uint32_t             change_count;
    host_pending_slot_t *pending;
    uint32_t            *pending_list;
    uint32_t             pending_count;
    uint64_t             change_gen;
    uint64_t             acked_gen;

    /* Reentrancy-safe event snapshot buffer */
    gsap_host_event_t   *ev_queue;
    gsap_host_event_t   *ev_snap;
    uint32_t             ev_count;
    uint32_t             ev_dropped;
    uint32_t             prev_engine_dropped;
    uint32_t             max_events;
    bool                 draining;

    /* Monotonic host & engine clock state */
    bool                 clock_initialized;
    bool                 paused;
    uint64_t             last_clock_ns;
    uint64_t             engine_time_ns;
    uint64_t             total_frames;
    gsap_wake_t          last_wake;
};

static inline uint32_t host_ctz32(uint32_t x) {
#if defined(__GNUC__) || defined(__clang__)
    return (uint32_t)__builtin_ctz(x);
#else
    uint32_t n = 0u;
    while ((x & 1u) == 0u) { x >>= 1u; n++; }
    return n;
#endif
}

static inline int host_tween_is_active_fast(const gsap_engine_t *e, gsap_handle_t h) {
    if (!e || h == GSAP_INVALID_HANDLE) return 0;
    uint32_t slot = gsap_v_handle_slot(h);
    uint32_t gen  = gsap_v_handle_gen(h);
    if (gen == 0u || slot >= e->max_tweens) return 0;
    uint8_t st = e->tweens[slot].state;
    return ((st == GSAP_STATE_ACTIVE || st == GSAP_STATE_PAUSED) && e->tweens[slot].gen == gen) ? 1 : 0;
}

static inline uint64_t sat_add_u64(uint64_t a, uint64_t b) {
    return (UINT64_MAX - a < b) ? UINT64_MAX : (a + b);
}

static inline size_t align16(size_t n) {
    return (n + 15u) & ~(size_t)15u;
}

static inline int checked_mul_sz(size_t a, size_t b, size_t *out) {
    if (a != 0u && b > SIZE_MAX / a) return 0;
    *out = a * b;
    return 1;
}

static inline int checked_add_sz(size_t a, size_t b, size_t *out) {
    if (a > SIZE_MAX - b) return 0;
    *out = a + b;
    return 1;
}

static inline int add_chunk(size_t *total, size_t count, size_t elem_sz) {
    size_t prod = 0;
    if (!checked_mul_sz(count, elem_sz, &prod)) return 0;
    if (prod > SIZE_MAX - 15u) return 0;
    return checked_add_sz(*total, align16(prod), total);
}

static inline gsap_binding_t pack_binding(uint32_t slot, uint16_t gen) {
    return gsap_v_pack_handle(slot, gen);
}

static host_binding_slot_t *resolve_binding(gsap_host_t *host, gsap_binding_t h) {
    if (!host || h == GSAP_INVALID_HANDLE) return NULL;
    uint32_t slot = gsap_v_handle_slot(h);
    uint32_t gen  = gsap_v_handle_gen(h);
    if (gen == 0u || slot >= host->cfg.max_bindings) return NULL;
    host_binding_slot_t *b = &host->bindings[slot];
    if (!b->live || b->gen != gen) return NULL;
    return b;
}

static const host_binding_slot_t *resolve_binding_const(const gsap_host_t *host, gsap_binding_t h) {
    if (!host || h == GSAP_INVALID_HANDLE) return NULL;
    uint32_t slot = gsap_v_handle_slot(h);
    uint32_t gen  = gsap_v_handle_gen(h);
    if (gen == 0u || slot >= host->cfg.max_bindings) return NULL;
    const host_binding_slot_t *b = &host->bindings[slot];
    if (!b->live || b->gen != gen) return NULL;
    return b;
}

static inline uint16_t classify_damage(uint16_t mask) {
    uint16_t dmg = GSAP_DAMAGE_NONE;
    if (mask & 0x07FFu) dmg |= GSAP_DAMAGE_COMPOSITE; /* x,y,z,scale,rot,skew,opacity */
    if (mask & 0x1800u) dmg |= GSAP_DAMAGE_LAYOUT;    /* width, height */
    if (mask & 0xE000u) dmg |= GSAP_DAMAGE_PAINT;     /* colorR, colorG, colorB */
    return dmg;
}

static inline void add_live_anim(gsap_host_t *host, uint32_t slot, uint8_t delayed) {
    if (slot >= host->max_anims) return;
    host_anim_meta_t *m = &host->anim_meta[slot];
    if (host->live_anim_pos[slot] == GSAP_HOST_PENDING_NONE) {
        if (host->live_anim_count < host->max_anims) {
            uint32_t pos = host->live_anim_count++;
            host->live_anims[pos] = slot;
            host->live_anim_pos[slot] = pos;
        }
    } else if (m->delayed && host->delayed_anim_count > 0u) {
        host->delayed_anim_count--;
    }
    m->live = 1u;
    m->delayed = delayed;
    if (delayed) host->delayed_anim_count++;
}

static inline void remove_live_anim(gsap_host_t *host, uint32_t slot) {
    if (slot >= host->max_anims) return;
    host_anim_meta_t *m = &host->anim_meta[slot];
    if (m->live) {
        if (m->delayed && host->delayed_anim_count > 0u) {
            host->delayed_anim_count--;
        }
        m->live = 0u;
        m->delayed = 0u;
    }
    uint32_t pos = host->live_anim_pos[slot];
    if (pos != GSAP_HOST_PENDING_NONE && pos < host->live_anim_count) {
        uint32_t last_idx = --host->live_anim_count;
        if (pos != last_idx) {
            uint32_t moved = host->live_anims[last_idx];
            host->live_anims[pos] = moved;
            host->live_anim_pos[moved] = pos;
        }
        host->live_anim_pos[slot] = GSAP_HOST_PENDING_NONE;
    }
}

static inline void clear_anim_delayed(gsap_host_t *host, uint32_t slot) {
    if (slot >= host->max_anims) return;
    host_anim_meta_t *m = &host->anim_meta[slot];
    if (m->delayed) {
        m->delayed = 0u;
        if (host->delayed_anim_count > 0u) host->delayed_anim_count--;
    }
}

static inline int host_tl_is_live(const gsap_host_t *host, gsap_host_tl_t tl) {
    if (!host || tl == GSAP_INVALID_HANDLE) return 0;
    uint32_t slot = gsap_v_handle_slot(tl);
    uint32_t gen  = gsap_v_handle_gen(tl);
    if (gen == 0u || slot == 0u || slot >= host->max_timelines) return 0;
    const host_tl_meta_t *tm = &host->tl_meta[slot];
    if (!tm->live || tm->tl_h != tl) return 0;
    const gsap_timeline_t *etl = &host->engine->timelines[slot];
    return (etl->state != GSAP_STATE_FREE && etl->gen == gen) ? 1 : 0;
}

static inline void add_live_tl(gsap_host_t *host, uint32_t slot) {
    if (slot == 0u || slot >= host->max_timelines) return;
    if (host->live_tl_pos[slot] == GSAP_HOST_PENDING_NONE && host->live_tl_count < host->max_timelines) {
        uint32_t pos = host->live_tl_count++;
        host->live_tls[pos] = slot;
        host->live_tl_pos[slot] = pos;
    }
    host->tl_meta[slot].live = 1u;
}

static inline void cancel_tl_scrub(gsap_host_t *host, uint32_t slot) {
    if (slot == 0u || slot >= host->max_timelines) return;
    host_tl_meta_t *tm = &host->tl_meta[slot];
    if (tm->scrub_active) {
        tm->scrub_active = 0u;
        tm->scrub_started = 0u;
        if (host->active_scrub_count > 0u) host->active_scrub_count--;
    }
}

static inline void remove_live_tl(gsap_host_t *host, uint32_t slot) {
    if (slot == 0u || slot >= host->max_timelines) return;
    cancel_tl_scrub(host, slot);
    host->tl_meta[slot].live = 0u;
    host->tl_meta[slot].delayed = 0u;
    host->tl_meta[slot].auto_destroy = 0u;
    host->tl_meta[slot].tl_h = GSAP_INVALID_HANDLE;
    uint32_t pos = host->live_tl_pos[slot];
    if (pos != GSAP_HOST_PENDING_NONE && pos < host->live_tl_count) {
        uint32_t last_idx = --host->live_tl_count;
        if (pos != last_idx) {
            uint32_t moved = host->live_tls[last_idx];
            host->live_tls[pos] = moved;
            host->live_tl_pos[moved] = pos;
        }
        host->live_tl_pos[slot] = GSAP_HOST_PENDING_NONE;
    }
}

static void harvest_engine_dirty(gsap_host_t *host) {
    uint32_t dirty_n = host->engine->dirty_count;
    if (dirty_n == 0u) return;
    const uint32_t *const dl = host->engine->dirty_list;
    uint16_t *const dm = host->engine->dirty_mask;
    uint32_t *const db = host->engine->dirty_bits;
    const uint32_t max_b = host->cfg.max_bindings;
    host_pending_slot_t *const pending = host->pending;
    uint32_t *const pending_list = host->pending_list;
    uint32_t pcount = host->pending_count;
    uint64_t frame_gen = host->change_gen + 1u;
    uint32_t wrote = 0u;
    uint32_t last_w = 0xFFFFFFFFu;
    for (uint32_t i = 0; i < dirty_n; i++) {
        uint32_t slot = dl[i];
        uint16_t mask = dm[slot];
        dm[slot] = 0u;
        uint32_t w = slot >> 5u;
        if (w != last_w) { db[w] = 0u; last_w = w; }
        if (slot < max_b && mask) {
            host_pending_slot_t *p = &pending[slot];
            if (p->live) {
                if (p->pos == GSAP_HOST_PENDING_NONE) {
                    if (pcount >= max_b) continue;
                    pending_list[pcount] = slot;
                    p->pos = pcount++;
                }
                p->mask |= mask;
                p->write_gen = frame_gen;
                wrote = 1u;
            }
        }
    }
    host->engine->dirty_count = 0u;
    host->pending_count = pcount;
    if (wrote) host->change_gen = frame_gen;
}

static void remove_pending_dirty(gsap_host_t *host, uint32_t slot) {
    if (slot >= host->cfg.max_bindings) return;
    host_pending_slot_t *p = &host->pending[slot];
    p->mask = 0u;
    p->write_gen = 0u;
    uint32_t pos = p->pos;
    if (pos != GSAP_HOST_PENDING_NONE && pos < host->pending_count) {
        uint32_t last_idx = --host->pending_count;
        if (pos != last_idx) {
            uint32_t moved = host->pending_list[last_idx];
            host->pending_list[pos] = moved;
            host->pending[moved].pos = pos;
        }
        p->pos = GSAP_HOST_PENDING_NONE;
    }
}

static void record_pending_dirty(gsap_host_t *host, uint32_t slot, uint16_t mask) {
    if (!mask || slot >= host->cfg.max_bindings) return;
    host_pending_slot_t *p = &host->pending[slot];
    if (p->pos == GSAP_HOST_PENDING_NONE) {
        if (host->pending_count >= host->cfg.max_bindings) return;
        uint32_t pos = host->pending_count++;
        host->pending_list[pos] = slot;
        p->pos = pos;
    }
    p->mask |= mask;
    host->change_gen++;
    p->write_gen = host->change_gen;
}

static void push_host_event(gsap_host_t *host, const gsap_host_event_t *ev) {
    if (host->ev_count < host->max_events) {
        host->ev_queue[host->ev_count++] = *ev;
    } else {
        host->ev_dropped++;
    }
}

static void sweep_inactive_anims(gsap_host_t *host) {
    uint32_t i = 0u;
    while (i < host->live_anim_count) {
        uint32_t slot = host->live_anims[i];
        host_anim_meta_t *m = &host->anim_meta[slot];
        if (!m->live || !host_tween_is_active_fast(host->engine, m->tween_h) || !gsap_host_binding_is_valid(host, m->binding)) {
            if (gsap_tween_is_valid(host->engine, m->tween_h)) {
                gsap_tween_kill(host->engine, m->tween_h);
            }
            remove_live_anim(host, slot);
        } else {
            if (m->delayed && host->engine_time_ns >= m->start_engine_ns) {
                clear_anim_delayed(host, slot);
            }
            i++;
        }
    }
}

static void maybe_notify_wake(gsap_host_t *host) {
    gsap_wake_t w = gsap_host_next_wake(host);
    if (w.kind != host->last_wake.kind || w.deadline_ns != host->last_wake.deadline_ns) {
        host->last_wake = w;
        if (host->cfg.wake_fn) {
            host->cfg.wake_fn(host->cfg.wake_ctx, w);
        }
    }
}

static void normalize_cfg(const gsap_host_config_t *in, gsap_host_config_t *out) {
    *out = *in;
    if (out->max_bindings == 0u) out->max_bindings = 1024u;
    if (out->max_anims == 0u)    out->max_anims = 2048u;
    if (out->max_timelines < 2u) out->max_timelines = 16u;
    if (out->max_events == 0u)   out->max_events = 512u;
    if (out->max_dt_ns == 0u)    out->max_dt_ns = GSAP_HOST_DEFAULT_MAX_DT_NS;
}

gsap_host_config_t gsap_host_default_config(void) {
    gsap_host_config_t c;
    memset(&c, 0, sizeof(c));
    c.struct_size   = (uint32_t)sizeof(gsap_host_config_t);
    c.abi_version   = GSAP_HOST_ABI_VERSION;
    c.max_bindings  = 1024u;
    c.max_anims     = 2048u;
    c.max_timelines = 16u;
    c.max_events    = 512u;
    c.max_dt_ns     = GSAP_HOST_DEFAULT_MAX_DT_NS;
    c.reduced_motion = GSAP_REDUCED_MOTION_NONE;
    return c;
}

size_t gsap_host_required_bytes(const gsap_host_config_t *cfg_in) {
    if (!cfg_in) return 0u;
    gsap_host_config_t cfg;
    normalize_cfg(cfg_in, &cfg);
    if (cfg.max_bindings > 1048575u || cfg.max_anims > 1048575u ||
        cfg.max_timelines > 65536u || cfg.max_events > 65536u) {
        return 0u;
    }

    size_t eng_bytes = gsap_engine_required_bytes(
        cfg.max_bindings, cfg.max_anims, cfg.max_timelines, cfg.max_events
    );
    if (eng_bytes == 0u) return 0u;

    size_t total = 16u; /* 16-byte alignment slack for caller_arena / malloc */
    if (!add_chunk(&total, 1u, sizeof(gsap_host_t))) return 0u;
    if (!add_chunk(&total, 1u, eng_bytes)) return 0u;
    if (!add_chunk(&total, cfg.max_bindings, sizeof(host_binding_slot_t))) return 0u;
    if (!add_chunk(&total, cfg.max_bindings, sizeof(uint32_t))) return 0u; /* free_bindings */
    if (!add_chunk(&total, cfg.max_anims,    sizeof(host_anim_meta_t))) return 0u;
    if (!add_chunk(&total, cfg.max_anims,    sizeof(uint32_t))) return 0u; /* live_anims */
    if (!add_chunk(&total, cfg.max_anims,    sizeof(uint32_t))) return 0u; /* live_anim_pos */
    if (!add_chunk(&total, cfg.max_anims,    sizeof(host_spring_t))) return 0u; /* springs */
    if (!add_chunk(&total, cfg.max_timelines, sizeof(host_tl_meta_t))) return 0u; /* tl_meta */
    if (!add_chunk(&total, cfg.max_timelines, sizeof(uint32_t))) return 0u; /* live_tls */
    if (!add_chunk(&total, cfg.max_timelines, sizeof(uint32_t))) return 0u; /* live_tl_pos */
    if (!add_chunk(&total, cfg.max_bindings, sizeof(gsap_host_change_t))) return 0u;
    if (!add_chunk(&total, cfg.max_bindings, sizeof(host_pending_slot_t))) return 0u; /* pending */
    if (!add_chunk(&total, cfg.max_bindings, sizeof(uint32_t))) return 0u; /* pending_list */
    if (!add_chunk(&total, cfg.max_events,   sizeof(gsap_host_event_t))) return 0u; /* ev_queue */
    if (!add_chunk(&total, cfg.max_events,   sizeof(gsap_host_event_t))) return 0u; /* ev_snap */
    return total;
}

static void *carve(uint8_t **cur, size_t bytes) {
    void *p = (void *)(*cur);
    *cur += align16(bytes);
    return p;
}

gsap_status_t gsap_host_create(const gsap_host_config_t *cfg_in, gsap_host_t **out_host) {
    if (!cfg_in || !out_host) return GSAP_STATUS_INVALID_ARG;
    *out_host = NULL;
    if (cfg_in->struct_size != sizeof(gsap_host_config_t) ||
        cfg_in->abi_version != GSAP_HOST_ABI_VERSION) {
        return GSAP_STATUS_ABI_MISMATCH;
    }

    gsap_host_config_t cfg;
    normalize_cfg(cfg_in, &cfg);
    size_t req = gsap_host_required_bytes(&cfg);
    if (req == 0u) return GSAP_STATUS_CAPACITY_EXCEEDED;

    void *raw = NULL;
    bool caller_arena = false;
    if (cfg.caller_arena != NULL) {
        if (cfg.caller_arena_bytes < req) return GSAP_STATUS_CAPACITY_EXCEEDED;
        raw = cfg.caller_arena;
        caller_arena = true;
    } else if (cfg.alloc_fn != NULL) {
        raw = cfg.alloc_fn(cfg.alloc_ctx, req, 16u);
        if (!raw) return GSAP_STATUS_OUT_OF_MEMORY;
    } else {
        raw = malloc(req);
        if (!raw) return GSAP_STATUS_OUT_OF_MEMORY;
    }

    memset(raw, 0, req);
    uintptr_t raw_addr = (uintptr_t)raw;
    uintptr_t aligned_addr = (raw_addr + 15u) & ~(uintptr_t)15u;
    uint8_t *cur = (uint8_t *)aligned_addr;

    gsap_host_t *host = (gsap_host_t *)carve(&cur, sizeof(gsap_host_t));
    host->cfg = cfg;
    host->owned_buf = raw;
    host->owned_bytes = req;
    host->uses_caller_arena = caller_arena;
    host->max_anims = cfg.max_anims;
    host->max_springs = cfg.max_anims;
    host->max_timelines = cfg.max_timelines;
    host->max_events = cfg.max_events;

    size_t eng_bytes = gsap_engine_required_bytes(
        cfg.max_bindings, cfg.max_anims, cfg.max_timelines, cfg.max_events
    );
    void *eng_mem = carve(&cur, eng_bytes);
    host->engine = gsap_engine_init(
        eng_mem, eng_bytes, cfg.max_bindings, cfg.max_anims, cfg.max_timelines, cfg.max_events
    );
    if (!host->engine) {
        if (!caller_arena) {
            if (cfg.free_fn) cfg.free_fn(cfg.alloc_ctx, raw, req);
            else free(raw);
        }
        return GSAP_STATUS_OUT_OF_MEMORY;
    }

    /* Pre-create 1-to-1 engine target slots matching binding slots [0..max_bindings) */
    uint32_t first = gsap_targets_create_bulk(host->engine, cfg.max_bindings);
    if (first != 0u) {
        if (!caller_arena) {
            if (cfg.free_fn) cfg.free_fn(cfg.alloc_ctx, raw, req);
            else free(raw);
        }
        return GSAP_STATUS_CAPACITY_EXCEEDED;
    }

    host->bindings          = (host_binding_slot_t *)carve(&cur, (size_t)cfg.max_bindings * sizeof(host_binding_slot_t));
    host->free_bindings     = (uint32_t *)carve(&cur, (size_t)cfg.max_bindings * sizeof(uint32_t));
    host->anim_meta         = (host_anim_meta_t *)carve(&cur, (size_t)cfg.max_anims * sizeof(host_anim_meta_t));
    host->live_anims        = (uint32_t *)carve(&cur, (size_t)cfg.max_anims * sizeof(uint32_t));
    host->live_anim_pos     = (uint32_t *)carve(&cur, (size_t)cfg.max_anims * sizeof(uint32_t));
    host->springs           = (host_spring_t *)carve(&cur, (size_t)cfg.max_anims * sizeof(host_spring_t));
    host->tl_meta           = (host_tl_meta_t *)carve(&cur, (size_t)cfg.max_timelines * sizeof(host_tl_meta_t));
    host->live_tls          = (uint32_t *)carve(&cur, (size_t)cfg.max_timelines * sizeof(uint32_t));
    host->live_tl_pos       = (uint32_t *)carve(&cur, (size_t)cfg.max_timelines * sizeof(uint32_t));
    host->changes           = (gsap_host_change_t *)carve(&cur, (size_t)cfg.max_bindings * sizeof(gsap_host_change_t));
    host->pending           = (host_pending_slot_t *)carve(&cur, (size_t)cfg.max_bindings * sizeof(host_pending_slot_t));
    host->pending_list      = (uint32_t *)carve(&cur, (size_t)cfg.max_bindings * sizeof(uint32_t));
    host->ev_queue          = (gsap_host_event_t *)carve(&cur, (size_t)cfg.max_events * sizeof(gsap_host_event_t));
    host->ev_snap           = (gsap_host_event_t *)carve(&cur, (size_t)cfg.max_events * sizeof(gsap_host_event_t));

    host->free_binding_top = cfg.max_bindings;
    for (uint32_t i = 0; i < cfg.max_bindings; i++) {
        host->bindings[i].live = 0u;
        host->bindings[i].gen = 1u;
        host->bindings[i].target_id = i;
        host->pending[i].mask = 0u;
        host->pending[i].live = 0u;
        host->pending[i].pos = GSAP_HOST_PENDING_NONE;
        host->pending[i].write_gen = 0u;
        host->free_bindings[i] = cfg.max_bindings - 1u - i;
    }
    for (uint32_t i = 0; i < cfg.max_anims; i++) {
        host->live_anim_pos[i] = GSAP_HOST_PENDING_NONE;
    }
    for (uint32_t i = 0; i < cfg.max_timelines; i++) {
        host->live_tl_pos[i] = GSAP_HOST_PENDING_NONE;
    }
    host->live_anim_count = 0u;
    host->delayed_anim_count = 0u;
    host->live_spring_count = 0u;
    host->live_tl_count = 0u;

    host->last_wake.kind = GSAP_WAKE_IDLE;
    host->last_wake.deadline_ns = 0u;

    *out_host = host;
    return GSAP_STATUS_OK;
}

void gsap_host_destroy(gsap_host_t *host) {
    if (!host) return;
    if (host->last_wake.kind != GSAP_WAKE_IDLE) {
        host->last_wake.kind = GSAP_WAKE_IDLE;
        host->last_wake.deadline_ns = 0u;
        if (host->cfg.wake_fn) host->cfg.wake_fn(host->cfg.wake_ctx, host->last_wake);
    }
    void *buf = host->owned_buf;
    size_t sz = host->owned_bytes;
    gsap_free_fn ffn = host->cfg.free_fn;
    void *fctx = host->cfg.alloc_ctx;
    bool caller = host->uses_caller_arena;
    memset(host, 0, sizeof(*host));
    if (!caller && buf) {
        if (ffn) ffn(fctx, buf, sz);
        else free(buf);
    }
}

#define GSAP_HOST_MAX_TIME_NS 17999999999999990000ULL

static inline uint64_t host_sec_to_ns(double t) {
    if (!gsap_is_finite(t) || t <= 0.0) return 0u;
    double ns = t * 1e9;
    if (ns >= (double)GSAP_HOST_MAX_TIME_NS) return GSAP_HOST_MAX_TIME_NS;
    return (uint64_t)(ns + 0.5);
}

static void complete_all_active_scrubs(gsap_host_t *host);

void gsap_host_set_reduced_motion(gsap_host_t *host, uint32_t policy) {
    if (!host) return;
    host->cfg.reduced_motion = policy;
    if (policy == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY && host->active_scrub_count > 0u) {
        complete_all_active_scrubs(host);
    }
}

void gsap_host_set_paused(gsap_host_t *host, bool paused) {
    if (!host) return;
    host->paused = paused;
    maybe_notify_wake(host);
}

gsap_status_t gsap_host_bind(
    gsap_host_t *host,
    gsap_view_ref_t view,
    const double initial_values[GSAP_PROP_COUNT],
    gsap_binding_t *out_binding
) {
    if (!host || !out_binding) return GSAP_STATUS_INVALID_ARG;
    *out_binding = GSAP_INVALID_HANDLE;
    if (host->free_binding_top == 0u) return GSAP_STATUS_CAPACITY_EXCEEDED;

    uint32_t slot = host->free_bindings[--host->free_binding_top];
    host_binding_slot_t *b = &host->bindings[slot];
    b->live = 1u;
    host->pending[slot].live = 1u;
    b->view_id = view.view_id;
    b->view_gen = view.generation;
    b->flags = view.flags;
    host->live_bindings++;

    /* Initialize channels cleanly (never leak prior occupant's value even if initial_values has NaN/Inf!) */
    for (uint32_t p = 0; p < GSAP_PROP_COUNT; p++) {
        double def_v = (p == GSAP_PROP_SCALE_X || p == GSAP_PROP_SCALE_Y || p == GSAP_PROP_OPACITY) ? 1.0 : 0.0;
        double v = (initial_values && gsap_is_finite(initial_values[p])) ? initial_values[p] : def_v;
        gsap_target_set(host->engine, slot, p, v);
    }
    remove_pending_dirty(host, slot);
    gsap_clear_frame_buffers(host->engine);

    *out_binding = pack_binding(slot, b->gen);
    return GSAP_STATUS_OK;
}

static void remove_springs_for_binding(gsap_host_t *host, gsap_binding_t binding, uint16_t prop_mask) {
    uint32_t i = 0u;
    while (i < host->live_spring_count) {
        if (host->springs[i].binding == binding &&
            ((prop_mask == 0xFFFFu) || ((prop_mask & (uint16_t)(1u << host->springs[i].prop_id)) != 0u))) {
            host->live_spring_count--;
            if (i < host->live_spring_count) {
                host->springs[i] = host->springs[host->live_spring_count];
            }
        } else {
            i++;
        }
    }
}

static void clear_target_anim_meta(gsap_host_t *host, uint32_t target_id, uint16_t prop_mask) {
    if (!host || target_id >= host->engine->max_targets) return;
    uint16_t eff_mask = (prop_mask == 0u) ? 0xFFFFu : prop_mask;
    uint32_t cur = host->engine->target_tween_head[target_id];
    uint32_t guard = 0u;
    while (cur != GSAP_NO_SLOT && cur < host->max_anims && guard < host->max_anims) {
        const gsap_tween_t *tw = &host->engine->tweens[cur];
        uint32_t next = tw->next_on_target;
        if (eff_mask == 0xFFFFu || ((tw->prop_mask & eff_mask) == tw->prop_mask)) {
            if (host->anim_meta[cur].live == 1u) {
                remove_live_anim(host, cur);
            } else if (host->anim_meta[cur].live == 2u) {
                clear_anim_delayed(host, cur);
                host->anim_meta[cur].live = 0u;
                host->anim_meta[cur].tween_h = GSAP_INVALID_HANDLE;
            }
        }
        cur = next;
        guard++;
    }
}

static uint32_t capture_target_tl_meta(
    const gsap_host_t *host,
    uint32_t target_id,
    uint32_t *out_slots,
    uint16_t *out_gens,
    uint32_t cap
) {
    if (!host || target_id >= host->engine->max_targets || !out_slots || !out_gens || cap == 0u) return 0u;
    uint32_t n = 0u;
    uint32_t cur = host->engine->target_tween_head[target_id];
    uint32_t guard = 0u;
    while (cur != GSAP_NO_SLOT && cur < host->max_anims && guard < host->max_anims && n < cap) {
        const gsap_tween_t *tw = &host->engine->tweens[cur];
        if (host->anim_meta[cur].live == 2u) {
            out_slots[n] = cur;
            out_gens[n] = tw->gen;
            n++;
        }
        cur = tw->next_on_target;
        guard++;
    }
    return n;
}

static void clear_dead_target_tl_meta(
    gsap_host_t *host,
    const uint32_t *slots,
    const uint16_t *gens,
    uint32_t count
) {
    for (uint32_t i = 0u; i < count; i++) {
        uint32_t s = slots[i];
        if (s >= host->max_anims || host->anim_meta[s].live != 2u) continue;
        const gsap_tween_t *tw = &host->engine->tweens[s];
        if (tw->state == GSAP_STATE_FREE || tw->gen != gens[i]) {
            clear_anim_delayed(host, s);
            host->anim_meta[s].live = 0u;
            host->anim_meta[s].tween_h = GSAP_INVALID_HANDLE;
        }
    }
}

static uint32_t count_free_tracks(const gsap_engine_t *e, uint32_t need) {
    uint32_t n = 0u;
    uint32_t cur = e->free_track_head;
    while (cur != GSAP_NO_SLOT && n < need) {
        n++;
        cur = e->tracks[cur].next_track;
    }
    return n;
}

static void sweep_auto_destroy_tls(gsap_host_t *host) {
    uint32_t ti = 0u;
    while (ti < host->live_tl_count) {
        uint32_t tslot = host->live_tls[ti];
        host_tl_meta_t *tm = &host->tl_meta[tslot];
        const gsap_timeline_t *etl = &host->engine->timelines[tslot];
        if (tm->auto_destroy &&
            (etl->state == GSAP_STATE_COMPLETED ||
             etl->first_tween == GSAP_NO_SLOT ||
             !gsap_host_binding_is_valid(host, tm->owner_binding))) {
            uint32_t cur = etl->first_tween;
            while (cur != GSAP_NO_SLOT && cur < host->max_anims) {
                uint32_t next = host->engine->tweens[cur].tl_next;
                clear_anim_delayed(host, cur);
                host->anim_meta[cur].live = 0u;
                host->anim_meta[cur].tween_h = GSAP_INVALID_HANDLE;
                cur = next;
            }
            gsap_timeline_kill(host->engine, tm->tl_h);
            remove_live_tl(host, tslot);
        } else {
            ti++;
        }
    }
}

gsap_status_t gsap_host_unbind(gsap_host_t *host, gsap_binding_t binding) {
    host_binding_slot_t *b = resolve_binding(host, binding);
    if (!b) return GSAP_STATUS_STALE_HANDLE;

    uint32_t slot = b->target_id;
    clear_target_anim_meta(host, slot, 0xFFFFu);
    gsap_kill_tweens_of(host->engine, slot, 0xFFFFu);
    if (host->live_spring_count > 0u) {
        remove_springs_for_binding(host, binding, 0xFFFFu);
    }

    uint32_t i = 0u;
    while (i < host->live_anim_count) {
        uint32_t aslot = host->live_anims[i];
        if (host->anim_meta[aslot].binding == binding) {
            remove_live_anim(host, aslot);
        } else {
            i++;
        }
    }

    b->live = 0u;
    host->pending[slot].live = 0u;
    b->gen = (uint16_t)gsap_v_next_gen(b->gen);
    remove_pending_dirty(host, slot);
    host->free_bindings[host->free_binding_top++] = slot;
    if (host->live_bindings > 0u) host->live_bindings--;

    if (host->live_tl_count > 0u) sweep_auto_destroy_tls(host);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

uint32_t gsap_host_unbind_view(gsap_host_t *host, uint64_t view_id, uint32_t generation) {
    if (!host) return 0u;
    uint32_t removed = 0u;
    for (uint32_t i = 0; i < host->cfg.max_bindings; i++) {
        host_binding_slot_t *b = &host->bindings[i];
        if (b->live && b->view_id == view_id && b->view_gen == generation) {
            if (gsap_host_unbind(host, pack_binding(i, b->gen)) == GSAP_STATUS_OK) {
                removed++;
            }
        }
    }
    return removed;
}

bool gsap_host_binding_is_valid(const gsap_host_t *host, gsap_binding_t binding) {
    return resolve_binding_const(host, binding) != NULL;
}

gsap_status_t gsap_host_set_prop(gsap_host_t *host, gsap_binding_t binding, uint32_t prop_id, double value) {
    host_binding_slot_t *b = resolve_binding(host, binding);
    if (!b) return GSAP_STATUS_STALE_HANDLE;
    if (prop_id >= GSAP_PROP_COUNT || !gsap_is_finite(value)) return GSAP_STATUS_INVALID_ARG;
    gsap_target_set(host->engine, b->target_id, prop_id, value);
    record_pending_dirty(host, b->target_id, (uint16_t)(1u << prop_id));
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_get_prop(const gsap_host_t *host, gsap_binding_t binding, uint32_t prop_id, double *out_value) {
    const host_binding_slot_t *b = resolve_binding_const(host, binding);
    if (!b) return GSAP_STATUS_STALE_HANDLE;
    if (!out_value || prop_id >= GSAP_PROP_COUNT) return GSAP_STATUS_INVALID_ARG;
    *out_value = gsap_target_get(host->engine, b->target_id, prop_id);
    return GSAP_STATUS_OK;
}

static gsap_status_t schedule_anim(
    gsap_host_t *host,
    gsap_binding_t binding,
    const gsap_anim_desc_t *desc,
    uint32_t overwrite_override,
    gsap_anim_t *out_anim
) {
    if (!host || !desc) return GSAP_STATUS_INVALID_ARG;
    if (out_anim) *out_anim = GSAP_INVALID_HANDLE;
    if (desc->struct_size != sizeof(gsap_anim_desc_t)) return GSAP_STATUS_ABI_MISMATCH;
    if (desc->prop_count == 0u || desc->prop_count > GSAP_PROP_COUNT) return GSAP_STATUS_INVALID_ARG;

    host_binding_slot_t *b = resolve_binding(host, binding);
    if (!b) return GSAP_STATUS_STALE_HANDLE;

    /* Validate all property IDs & finite numbers BEFORE mutating engine state */
    for (uint32_t i = 0; i < desc->prop_count; i++) {
        if (desc->prop_ids[i] >= GSAP_PROP_COUNT) return GSAP_STATUS_INVALID_ARG;
        if (!gsap_is_finite(desc->to_vals[i])) return GSAP_STATUS_INVALID_ARG;
        if (desc->has_from && !gsap_is_finite(desc->from_vals[i])) return GSAP_STATUS_INVALID_ARG;
    }

    uint64_t dur_ns = desc->duration_ns;
    uint64_t delay_ns = desc->delay_ns;
    if (desc->ease_id == GSAP_EASE_SPRING && dur_ns == 0u &&
        host->cfg.reduced_motion != GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) {
        double k = (desc->ease_p1 > 0.0) ? desc->ease_p1 : 180.0;
        double c = (desc->ease_p2 > 0.0) ? desc->ease_p2 : 12.0;
        double settle_s = gsap_spring_settle_time(k, c, 1.0, 0.0, 1e-3);
        dur_ns = (settle_s > 0.0) ? (uint64_t)(settle_s * 1e9) : 100000000ULL;
    }
    if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) {
        dur_ns = 0u;
        delay_ns = 0u;
    } else if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_SHORTEN_10X) {
        dur_ns = (dur_ns > 0u) ? ((dur_ns >= 10u) ? (dur_ns / 10u) : 1u) : 0u;
        delay_ns /= 10u;
    }

    double dur_sec = (double)dur_ns * 1e-9;
    double delay_sec = (double)delay_ns * 1e-9;
    uint32_t mode_flags = desc->has_from ? (GSAP_TW_FLAG_FROM_TO | GSAP_TW_FLAG_IMMEDIATE_RENDER) : 0u;

    gsap_handle_t h = gsap_tween_begin(
        host->engine,
        b->target_id,
        GSAP_INVALID_HANDLE,
        dur_sec,
        delay_sec,
        desc->ease_id,
        desc->ease_p1,
        desc->ease_p2,
        desc->repeat,
        0.0,
        desc->yoyo,
        overwrite_override,
        desc->cb_flags | GSAP_CB_COMPLETE | GSAP_CB_REVERSE_COMPLETE,
        mode_flags
    );
    if (h == GSAP_INVALID_HANDLE) return GSAP_STATUS_CAPACITY_EXCEEDED;

    uint16_t mask = 0u;
    for (uint32_t i = 0; i < desc->prop_count; i++) {
        uint32_t pid = desc->prop_ids[i];
        double fv = desc->has_from ? desc->from_vals[i] : gsap_target_get(host->engine, b->target_id, pid);
        if (!gsap_tween_add_prop(host->engine, h, pid, fv, desc->to_vals[i])) {
            gsap_tween_kill(host->engine, h);
            return GSAP_STATUS_CAPACITY_EXCEEDED;
        }
        mask |= (uint16_t)(1u << pid);
    }

    uint32_t ov_tl_slots[32];
    uint16_t ov_tl_gens[32];
    uint32_t ov_tl_n = (overwrite_override != GSAP_OVERWRITE_NONE)
        ? capture_target_tl_meta(host, b->target_id, ov_tl_slots, ov_tl_gens, 32u)
        : 0u;

    gsap_tween_commit(host->engine, h, 0.0, 0);

    /* Sweep any anim_meta slots overwritten by gsap_tween_commit (including live == 2u timeline children) */
    if (overwrite_override != GSAP_OVERWRITE_NONE) {
        if (ov_tl_n > 0u) {
            clear_dead_target_tl_meta(host, ov_tl_slots, ov_tl_gens, ov_tl_n);
        }
        if (host->live_spring_count > 0u) {
            remove_springs_for_binding(host, binding, (overwrite_override == GSAP_OVERWRITE_ALL) ? 0xFFFFu : mask);
        }
        sweep_inactive_anims(host);
    }

    if (dur_ns == 0u && delay_ns == 0u) {
        /* Apply immediately for reduced-motion / zero-duration animations */
        int odd_yoyo = (desc->yoyo && desc->repeat > 0 && ((uint32_t)desc->repeat & 1u)) ? 1 : 0;
        for (uint32_t i = 0; i < desc->prop_count; i++) {
            double final_v = (odd_yoyo && desc->has_from) ? desc->from_vals[i] : desc->to_vals[i];
            gsap_target_set(host->engine, b->target_id, desc->prop_ids[i], final_v);
        }
        gsap_tween_kill(host->engine, h);
        record_pending_dirty(host, b->target_id, mask);
        if (desc->cb_flags & GSAP_CB_START) {
            gsap_host_event_t ev = { GSAP_INVALID_HANDLE, binding, b->view_id, b->view_gen, GSAP_EV_START, desc->user_tag };
            push_host_event(host, &ev);
        }
        if (desc->cb_flags & GSAP_CB_COMPLETE) {
            gsap_host_event_t ev = { GSAP_INVALID_HANDLE, binding, b->view_id, b->view_gen, GSAP_EV_COMPLETE, desc->user_tag };
            push_host_event(host, &ev);
        }
        if (out_anim) *out_anim = GSAP_INVALID_HANDLE;
    } else {
        uint32_t slot = gsap_v_handle_slot(h);
        if (slot < host->max_anims) {
            host_anim_meta_t *m = &host->anim_meta[slot];
            uint8_t is_delayed = (delay_ns > 0u) ? 1u : 0u;
            m->user_cb_flags = (uint16_t)(desc->cb_flags & 0xFFFFu);
            m->tween_h = h;
            m->binding = binding;
            m->view_id = b->view_id;
            m->view_gen = b->view_gen;
            m->user_tag = desc->user_tag;
            m->start_engine_ns = sat_add_u64(host->engine_time_ns, delay_ns);
            m->end_engine_ns = sat_add_u64(m->start_engine_ns, dur_ns);
            m->repeat = desc->repeat;
            add_live_anim(host, slot, is_delayed);
        }
        if (desc->has_from) {
            record_pending_dirty(host, b->target_id, mask);
        }
        if (out_anim) *out_anim = h;
    }

    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_animate(
    gsap_host_t *host,
    gsap_binding_t binding,
    const gsap_anim_desc_t *desc,
    gsap_anim_t *out_anim
) {
    if (!desc) return GSAP_STATUS_INVALID_ARG;
    return schedule_anim(host, binding, desc, desc->overwrite, out_anim);
}

gsap_status_t gsap_host_retarget(
    gsap_host_t *host,
    gsap_binding_t binding,
    const gsap_anim_desc_t *desc,
    gsap_anim_t *out_anim
) {
    return schedule_anim(host, binding, desc, GSAP_OVERWRITE_AUTO, out_anim);
}

uint32_t gsap_host_animate_batch(
    gsap_host_t *host,
    const gsap_binding_t *bindings,
    uint32_t count,
    const gsap_anim_desc_t *desc,
    uint64_t stagger_ns,
    gsap_anim_t *out_anims
) {
    if (!host || !bindings || !desc || count == 0u) return 0u;
    if (desc->struct_size != sizeof(gsap_anim_desc_t)) return 0u;
    uint32_t started = 0u;
    for (uint32_t i = 0; i < count; i++) {
        gsap_anim_desc_t item_desc = *desc;
        if (stagger_ns > 0u && i > 0u) {
            uint64_t off = ((uint64_t)i <= (UINT64_MAX / stagger_ns))
                ? ((uint64_t)i * stagger_ns)
                : UINT64_MAX;
            item_desc.delay_ns = sat_add_u64(desc->delay_ns, off);
        }
        gsap_anim_t h = GSAP_INVALID_HANDLE;
        gsap_status_t st = schedule_anim(host, bindings[i], &item_desc, item_desc.overwrite, &h);
        if (out_anims) out_anims[i] = (st == GSAP_STATUS_OK) ? h : GSAP_INVALID_HANDLE;
        if (st == GSAP_STATUS_OK) started++;
    }
    return started;
}

gsap_status_t gsap_host_spring_to(
    gsap_host_t *host,
    gsap_binding_t binding,
    const gsap_spring_desc_t *desc
) {
    if (!host || !desc) return GSAP_STATUS_INVALID_ARG;
    if (desc->struct_size != sizeof(gsap_spring_desc_t)) return GSAP_STATUS_ABI_MISMATCH;
    if (desc->prop_count == 0u || desc->prop_count > GSAP_PROP_COUNT) return GSAP_STATUS_INVALID_ARG;

    host_binding_slot_t *b = resolve_binding(host, binding);
    if (!b) return GSAP_STATUS_STALE_HANDLE;

    double k = (desc->stiffness > 0.0) ? desc->stiffness : 220.0;
    double c = (desc->damping   > 0.0) ? desc->damping   : 18.0;
    double m = (desc->mass      > 0.0) ? desc->mass      : 1.0;
    if (!gsap_is_finite(k) || !gsap_is_finite(c) || !gsap_is_finite(m)) return GSAP_STATUS_INVALID_ARG;

    uint16_t mask = 0u;
    for (uint32_t i = 0; i < desc->prop_count; i++) {
        if (desc->prop_ids[i] >= GSAP_PROP_COUNT) return GSAP_STATUS_INVALID_ARG;
        if (!gsap_is_finite(desc->to_vals[i])) return GSAP_STATUS_INVALID_ARG;
        if (desc->has_initial_vel && !gsap_is_finite(desc->initial_vel[i])) return GSAP_STATUS_INVALID_ARG;
        mask |= (uint16_t)(1u << desc->prop_ids[i]);
    }

    if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) {
        clear_target_anim_meta(host, b->target_id, mask);
        gsap_kill_tweens_of(host->engine, b->target_id, mask);
        sweep_inactive_anims(host);
        if (host->live_spring_count > 0u) remove_springs_for_binding(host, binding, mask);
        for (uint32_t i = 0; i < desc->prop_count; i++) {
            gsap_target_set(host->engine, b->target_id, desc->prop_ids[i], desc->to_vals[i]);
        }
        record_pending_dirty(host, b->target_id, mask);
        if (desc->cb_flags & GSAP_CB_START) {
            gsap_host_event_t ev = { GSAP_INVALID_HANDLE, binding, b->view_id, b->view_gen, GSAP_EV_START, desc->user_tag };
            push_host_event(host, &ev);
        }
        if (desc->cb_flags & GSAP_CB_COMPLETE) {
            gsap_host_event_t ev = { GSAP_INVALID_HANDLE, binding, b->view_id, b->view_gen, GSAP_EV_COMPLETE, desc->user_tag };
            push_host_event(host, &ev);
        }
        maybe_notify_wake(host);
        return GSAP_STATUS_OK;
    }

    /* Verify pool capacity BEFORE cancelling competing tweens so failure leaves state intact! */
    uint32_t needed_new = 0u;
    uint16_t seen_new_mask = 0u;
    for (uint32_t i = 0; i < desc->prop_count; i++) {
        uint32_t pid = desc->prop_ids[i];
        uint16_t pbit = (uint16_t)(1u << pid);
        if (seen_new_mask & pbit) continue;
        bool found = false;
        for (uint32_t j = 0; j < host->live_spring_count; j++) {
            if (host->springs[j].binding == binding && host->springs[j].prop_id == pid) {
                found = true;
                break;
            }
        }
        if (!found) {
            seen_new_mask |= pbit;
            needed_new++;
        }
    }
    if (host->live_spring_count + needed_new > host->max_springs) {
        return GSAP_STATUS_CAPACITY_EXCEEDED;
    }

    /* Cancel any regular engine tweens (and timeline-owned children) competing on these channels */
    clear_target_anim_meta(host, b->target_id, mask);
    gsap_kill_tweens_of(host->engine, b->target_id, mask);
    sweep_inactive_anims(host);

    double ts = (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_SHORTEN_10X) ? 10.0 : 1.0;
    bool cb_assigned = false;

    for (uint32_t i = 0; i < desc->prop_count; i++) {
        uint32_t pid = desc->prop_ids[i];
        double to_v = desc->to_vals[i];

        /* Reuse existing live spring on (binding, pid) and inherit its EXACT instantaneous velocity! */
        uint32_t idx = host->live_spring_count;
        double cur_val = gsap_target_get(host->engine, b->target_id, pid);
        double cur_vel = 0.0;
        for (uint32_t j = 0; j < host->live_spring_count; j++) {
            if (host->springs[j].binding == binding && host->springs[j].prop_id == pid) {
                const host_spring_t *old = &host->springs[j];
                double nv = 0.0, ndv = 0.0;
                gsap_spring_eval(old->elapsed, old->stiffness, old->damping, old->mass, old->v0_norm, &nv, &ndv);
                cur_val = old->from_val + old->span * nv;
                cur_vel = old->span * ndv * old->time_scale;
                idx = j;
                break;
            }
        }

        double v_abs = desc->has_initial_vel ? desc->initial_vel[i] : cur_vel;
        double from_v = cur_val;
        double span = to_v - from_v;

        if (gsap_fabs(span) < 1e-9 && gsap_fabs(v_abs) < 1e-6) {
            /* Already settled at target with zero velocity */
            if (idx < host->live_spring_count) {
                host->live_spring_count--;
                if (idx < host->live_spring_count) host->springs[idx] = host->springs[host->live_spring_count];
            }
            gsap_target_set(host->engine, b->target_id, pid, to_v);
            record_pending_dirty(host, b->target_id, (uint16_t)(1u << pid));
            continue;
        }
        if (gsap_fabs(span) < 1e-6) {
            from_v = to_v - ((v_abs >= 0.0) ? 1e-3 : -1e-3);
            span = to_v - from_v;
        }
        /* Match real-time velocity d(val)/dt_real = span * v0_norm * time_scale */
        double v0_norm = v_abs / (span * ts);
        if (v0_norm > 1000.0) v0_norm = 1000.0;
        if (v0_norm < -1000.0) v0_norm = -1000.0;
        double settle = gsap_spring_settle_time(k, c, m, v0_norm, 1e-3);
        if (settle < 0.01) settle = 0.01;

        if (idx == host->live_spring_count) {
            host->live_spring_count++;
        }
        host_spring_t *sp = &host->springs[idx];
        sp->binding    = binding;
        sp->target_id  = b->target_id;
        sp->prop_id    = pid;
        sp->cb_flags   = (uint16_t)(!cb_assigned ? (desc->cb_flags & 0xFFFFu) : 0u);
        cb_assigned    = true;
        sp->_pad       = 0u;
        sp->view_id    = b->view_id;
        sp->view_gen   = b->view_gen;
        sp->_pad2      = 0u;
        sp->user_tag   = desc->user_tag;
        sp->from_val   = from_v;
        sp->to_val     = to_v;
        sp->span       = span;
        sp->v0_norm    = v0_norm;
        sp->stiffness  = k;
        sp->damping    = c;
        sp->mass       = m;
        sp->elapsed    = 0.0;
        sp->settle_dur = settle;
        sp->time_scale = ts;
    }

    if (desc->cb_flags & GSAP_CB_START) {
        gsap_host_event_t ev = { GSAP_INVALID_HANDLE, binding, b->view_id, b->view_gen, GSAP_EV_START, desc->user_tag };
        push_host_event(host, &ev);
    }
    if (!cb_assigned && (desc->cb_flags & GSAP_CB_COMPLETE)) {
        gsap_host_event_t ev = { GSAP_INVALID_HANDLE, binding, b->view_id, b->view_gen, GSAP_EV_COMPLETE, desc->user_tag };
        push_host_event(host, &ev);
    }
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_get_spring_velocity(
    const gsap_host_t *host,
    gsap_binding_t binding,
    uint32_t prop_id,
    double *out_velocity
) {
    if (!host || !out_velocity || prop_id >= GSAP_PROP_COUNT) return GSAP_STATUS_INVALID_ARG;
    const host_binding_slot_t *b = resolve_binding_const(host, binding);
    if (!b) return GSAP_STATUS_STALE_HANDLE;
    for (uint32_t j = 0; j < host->live_spring_count; j++) {
        const host_spring_t *sp = &host->springs[j];
        if (sp->binding == binding && sp->prop_id == prop_id) {
            double nv = 0.0, ndv = 0.0;
            gsap_spring_eval(sp->elapsed, sp->stiffness, sp->damping, sp->mass, sp->v0_norm, &nv, &ndv);
            *out_velocity = sp->span * ndv * sp->time_scale;
            return GSAP_STATUS_OK;
        }
    }
    *out_velocity = 0.0;
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_cancel(gsap_host_t *host, gsap_anim_t anim) {
    if (!host || anim == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tween_is_active_fast(host->engine, anim)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(anim);
    gsap_tween_kill(host->engine, anim);
    if (slot < host->max_anims && host->anim_meta[slot].tween_h == anim) {
        remove_live_anim(host, slot);
    }
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_cancel_binding(gsap_host_t *host, gsap_binding_t binding, uint16_t prop_mask) {
    host_binding_slot_t *b = resolve_binding(host, binding);
    if (!b) return GSAP_STATUS_STALE_HANDLE;
    clear_target_anim_meta(host, b->target_id, prop_mask);
    gsap_kill_tweens_of(host->engine, b->target_id, prop_mask);
    if (host->live_spring_count > 0u) {
        remove_springs_for_binding(host, binding, prop_mask);
    }
    sweep_inactive_anims(host);
    if (host->live_tl_count > 0u) sweep_auto_destroy_tls(host);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_pause_anim(gsap_host_t *host, gsap_anim_t anim) {
    if (!host || anim == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tween_is_active_fast(host->engine, anim)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(anim);
    if (slot < host->max_anims && host->anim_meta[slot].live == 2u) return GSAP_STATUS_INVALID_ARG;
    gsap_tween_pause(host->engine, anim);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_resume_anim(gsap_host_t *host, gsap_anim_t anim) {
    if (!host || anim == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tween_is_active_fast(host->engine, anim)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(anim);
    if (slot < host->max_anims && host->anim_meta[slot].live == 2u) return GSAP_STATUS_INVALID_ARG;
    gsap_tween_resume(host->engine, anim);
    if (slot < host->max_anims && host->anim_meta[slot].live == 1u && host->anim_meta[slot].tween_h == anim) {
        host_anim_meta_t *m = &host->anim_meta[slot];
        const gsap_tween_t *tw = &host->engine->tweens[slot];
        double root_now = host->engine->timelines[0].local_time;
        if (!(tw->flags & GSAP_TW_FLAG_REVERSED) && tw->start_time > root_now) {
            double rem_sec = tw->start_time - root_now;
            uint64_t rem_ns = (rem_sec > 0.0 && rem_sec < 1.8e10)
                ? (uint64_t)(rem_sec * 1e9 + 0.5)
                : 0u;
            m->start_engine_ns = sat_add_u64(host->engine_time_ns, rem_ns);
            if (!m->delayed) {
                m->delayed = 1u;
                host->delayed_anim_count++;
            }
        } else {
            clear_anim_delayed(host, slot);
        }
    }
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_reverse_anim(gsap_host_t *host, gsap_anim_t anim) {
    if (!host || anim == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tween_is_active_fast(host->engine, anim)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(anim);
    if (slot < host->max_anims && host->anim_meta[slot].live == 2u) return GSAP_STATUS_INVALID_ARG;
    gsap_tween_reverse(host->engine, anim);
    if (slot < host->max_anims && host->anim_meta[slot].live == 1u && host->anim_meta[slot].tween_h == anim) {
        clear_anim_delayed(host, slot);
    }
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_seek_anim(gsap_host_t *host, gsap_anim_t anim, double progress) {
    if (!host || anim == GSAP_INVALID_HANDLE || !gsap_is_finite(progress)) {
        return GSAP_STATUS_INVALID_ARG;
    }
    if (!host_tween_is_active_fast(host->engine, anim)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(anim);
    if (slot < host->max_anims && host->anim_meta[slot].live == 2u) return GSAP_STATUS_INVALID_ARG;
    double p = gsap_clamp01(progress);
    gsap_tween_progress(host->engine, anim, p);
    const gsap_tween_t *tw = &host->engine->tweens[slot];
    if (tw->target_id < host->cfg.max_bindings && tw->prop_mask != 0u) {
        record_pending_dirty(host, tw->target_id, tw->prop_mask);
    }
    if (host->engine->dirty_count > 0u) {
        gsap_clear_frame_buffers(host->engine);
    }
    if (slot < host->max_anims && host->anim_meta[slot].live == 1u && host->anim_meta[slot].tween_h == anim) {
        clear_anim_delayed(host, slot);
    }
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_set_anim_timescale(gsap_host_t *host, gsap_anim_t anim, double time_scale) {
    if (!host || anim == GSAP_INVALID_HANDLE || !gsap_is_finite(time_scale) || time_scale <= 0.0) {
        return GSAP_STATUS_INVALID_ARG;
    }
    if (!host_tween_is_active_fast(host->engine, anim)) return GSAP_STATUS_STALE_HANDLE;
    gsap_tween_set_timescale(host->engine, anim, time_scale);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_get_anim_progress(const gsap_host_t *host, gsap_anim_t anim, double *out_progress) {
    if (!host || anim == GSAP_INVALID_HANDLE || !out_progress) return GSAP_STATUS_INVALID_ARG;
    if (!host_tween_is_active_fast(host->engine, anim)) return GSAP_STATUS_STALE_HANDLE;
    *out_progress = gsap_tween_get_progress(host->engine, anim);
    return GSAP_STATUS_OK;
}

/* ---- Native Host Timeline Choreography (Zero Steady-State Allocations) ---- */

gsap_host_tl_desc_t gsap_host_tl_default_desc(void) {
    gsap_host_tl_desc_t d;
    memset(&d, 0, sizeof(d));
    d.struct_size = (uint32_t)sizeof(gsap_host_tl_desc_t);
    d.time_scale = 1.0;
    return d;
}

gsap_status_t gsap_host_tl_create(
    gsap_host_t *host,
    const gsap_host_tl_desc_t *desc,
    gsap_host_tl_t *out_tl
) {
    if (!host || !out_tl) return GSAP_STATUS_INVALID_ARG;
    *out_tl = GSAP_INVALID_HANDLE;

    gsap_host_tl_desc_t d;
    if (desc) {
        if (desc->struct_size != sizeof(gsap_host_tl_desc_t)) return GSAP_STATUS_ABI_MISMATCH;
        d = *desc;
    } else {
        d = gsap_host_tl_default_desc();
    }

    double ts = (d.time_scale <= 0.0) ? 1.0 : d.time_scale;
    if (!gsap_is_finite(ts) || ts <= 0.0) return GSAP_STATUS_INVALID_ARG;

    if (host->live_tl_count > 0u) sweep_auto_destroy_tls(host);

    uint64_t delay_ns = d.delay_ns;
    uint64_t rdelay_ns = d.repeat_delay_ns;
    if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) {
        delay_ns = 0u;
        rdelay_ns = 0u;
    } else if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_SHORTEN_10X) {
        delay_ns /= 10u;
        rdelay_ns /= 10u;
    }

    uint32_t eng_cb = d.cb_flags | GSAP_CB_START | GSAP_CB_COMPLETE | GSAP_CB_REVERSE_COMPLETE;
    gsap_handle_t h = gsap_timeline_create(
        host->engine,
        GSAP_INVALID_HANDLE,
        (double)delay_ns * 1e-9,
        d.repeat,
        (double)rdelay_ns * 1e-9,
        d.yoyo,
        d.paused,
        eng_cb
    );
    if (h == GSAP_INVALID_HANDLE) return GSAP_STATUS_CAPACITY_EXCEEDED;
    if (ts != 1.0) {
        gsap_timeline_set_timescale(host->engine, h, ts);
    }

    uint32_t slot = gsap_v_handle_slot(h);
    if (slot == 0u || slot >= host->max_timelines) {
        gsap_timeline_kill(host->engine, h);
        return GSAP_STATUS_CAPACITY_EXCEEDED;
    }
    host_tl_meta_t *tm = &host->tl_meta[slot];
    tm->delayed = (delay_ns > 0u) ? 1u : 0u;
    tm->auto_destroy = 0u;
    tm->user_cb_flags = (uint16_t)(d.cb_flags & 0xFFFFu);
    tm->tl_h = h;
    tm->owner_binding = GSAP_INVALID_HANDLE;
    tm->view_id = 0u;
    tm->view_gen = 0u;
    tm->user_tag = d.user_tag;
    tm->start_engine_ns = sat_add_u64(host->engine_time_ns, delay_ns);
    add_live_tl(host, slot);

    *out_tl = h;
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

static gsap_status_t host_tl_add_raw(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    gsap_binding_t binding,
    const gsap_anim_desc_t *desc,
    uint64_t pos_ns,
    uint64_t dur_ns,
    bool allow_imm_render,
    gsap_anim_t *out_anim
) {
    host_binding_slot_t *b = resolve_binding(host, binding);
    if (!b) return GSAP_STATUS_STALE_HANDLE;

    double dur_sec = (double)dur_ns * 1e-9;
    double pos_sec = (double)pos_ns * 1e-9;
    uint32_t mode_flags = desc->has_from
        ? (GSAP_TW_FLAG_FROM_TO | (allow_imm_render ? GSAP_TW_FLAG_IMMEDIATE_RENDER : GSAP_TW_FLAG_NO_IMMEDIATE_RENDER))
        : 0u;

    gsap_handle_t h = gsap_tween_begin(
        host->engine,
        b->target_id,
        tl,
        dur_sec,
        0.0,
        desc->ease_id,
        desc->ease_p1,
        desc->ease_p2,
        desc->repeat,
        0.0,
        desc->yoyo,
        desc->overwrite,
        desc->cb_flags,
        mode_flags
    );
    if (h == GSAP_INVALID_HANDLE) return GSAP_STATUS_CAPACITY_EXCEEDED;

    uint16_t mask = 0u;
    for (uint32_t i = 0; i < desc->prop_count; i++) {
        uint32_t pid = desc->prop_ids[i];
        double fv = desc->has_from ? desc->from_vals[i] : gsap_target_get(host->engine, b->target_id, pid);
        if (!gsap_tween_add_prop(host->engine, h, pid, fv, desc->to_vals[i])) {
            gsap_tween_kill(host->engine, h);
            return GSAP_STATUS_CAPACITY_EXCEEDED;
        }
        mask |= (uint16_t)(1u << pid);
    }

    uint32_t ov_tl_slots[32];
    uint16_t ov_tl_gens[32];
    uint32_t ov_tl_n = (desc->overwrite != GSAP_OVERWRITE_NONE)
        ? capture_target_tl_meta(host, b->target_id, ov_tl_slots, ov_tl_gens, 32u)
        : 0u;

    gsap_tween_commit(host->engine, h, pos_sec, 1);

    uint32_t tslot = gsap_v_handle_slot(tl);
    if (desc->overwrite != GSAP_OVERWRITE_NONE) {
        if (ov_tl_n > 0u) {
            clear_dead_target_tl_meta(host, ov_tl_slots, ov_tl_gens, ov_tl_n);
        }
        if (host->live_spring_count > 0u && pos_ns == 0u &&
            tslot < host->max_timelines &&
            host->engine->timelines[tslot].state == GSAP_STATE_ACTIVE &&
            !host->tl_meta[tslot].delayed) {
            remove_springs_for_binding(host, binding, (desc->overwrite == GSAP_OVERWRITE_ALL) ? 0xFFFFu : mask);
        }
        sweep_inactive_anims(host);
    }

    uint32_t slot = gsap_v_handle_slot(h);
    if (slot < host->max_anims) {
        host_anim_meta_t *m = &host->anim_meta[slot];
        m->live = 2u; /* timeline-owned child: NOT in live_anims, NOT auto-killed on COMPLETE */
        m->delayed = 0u;
        m->user_cb_flags = (uint16_t)(desc->cb_flags & 0xFFFFu);
        m->tween_h = h;
        m->binding = binding;
        m->view_id = b->view_id;
        m->view_gen = b->view_gen;
        m->user_tag = desc->user_tag;
        m->start_engine_ns = 0u;
        m->end_engine_ns = 0u;
        m->repeat = desc->repeat;
    }

    if (desc->has_from && allow_imm_render) {
        record_pending_dirty(host, b->target_id, mask);
    }
    if (out_anim) *out_anim = h;
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_add(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    gsap_binding_t binding,
    const gsap_anim_desc_t *desc,
    uint64_t position_ns,
    gsap_anim_t *out_anim
) {
    if (!host || !desc) return GSAP_STATUS_INVALID_ARG;
    if (out_anim) *out_anim = GSAP_INVALID_HANDLE;
    if (desc->struct_size != sizeof(gsap_anim_desc_t)) return GSAP_STATUS_ABI_MISMATCH;
    if (desc->prop_count == 0u || desc->prop_count > GSAP_PROP_COUNT) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;

    host_binding_slot_t *b = resolve_binding(host, binding);
    if (!b) return GSAP_STATUS_STALE_HANDLE;

    for (uint32_t i = 0; i < desc->prop_count; i++) {
        if (desc->prop_ids[i] >= GSAP_PROP_COUNT) return GSAP_STATUS_INVALID_ARG;
        if (!gsap_is_finite(desc->to_vals[i])) return GSAP_STATUS_INVALID_ARG;
        if (desc->has_from && !gsap_is_finite(desc->from_vals[i])) return GSAP_STATUS_INVALID_ARG;
    }

    uint64_t dur_ns = desc->duration_ns;
    uint64_t pos_ns = sat_add_u64(position_ns, desc->delay_ns);
    if (desc->ease_id == GSAP_EASE_SPRING && dur_ns == 0u &&
        host->cfg.reduced_motion != GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) {
        double k = (desc->ease_p1 > 0.0) ? desc->ease_p1 : 180.0;
        double c = (desc->ease_p2 > 0.0) ? desc->ease_p2 : 12.0;
        double settle_s = gsap_spring_settle_time(k, c, 1.0, 0.0, 1e-3);
        dur_ns = (settle_s > 0.0) ? (uint64_t)(settle_s * 1e9) : 100000000ULL;
    }
    if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) {
        dur_ns = 1u; /* 1ns: completes on first advance while preserving timeline replay/seek */
        pos_ns = 0u;
    } else if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_SHORTEN_10X) {
        dur_ns = (dur_ns > 0u) ? ((dur_ns >= 10u) ? (dur_ns / 10u) : 1u) : 0u;
        pos_ns /= 10u;
    }

    return host_tl_add_raw(host, tl, binding, desc, pos_ns, dur_ns, (desc->has_from && pos_ns == 0u), out_anim);
}

static void sync_host_tl_delay(gsap_host_t *host, uint32_t slot) {
    const gsap_timeline_t *etl = &host->engine->timelines[slot];
    host_tl_meta_t *tm = &host->tl_meta[slot];
    double root_now = host->engine->timelines[0].local_time;
    if (etl->parent_slot == 0u && etl->start_time > root_now &&
        (!(etl->flags & GSAP_TW_FLAG_REVERSED) || !(etl->flags & GSAP_TW_FLAG_STARTED_EV))) {
        double rem_sec = etl->start_time - root_now;
        uint64_t rem_ns = (rem_sec > 0.0 && rem_sec < 1.8e10)
            ? (uint64_t)(rem_sec * 1e9 + 0.5)
            : 0u;
        tm->start_engine_ns = sat_add_u64(host->engine_time_ns, rem_ns);
        tm->delayed = 1u;
    } else {
        tm->delayed = 0u;
    }
}

gsap_status_t gsap_host_tl_play(gsap_host_t *host, gsap_host_tl_t tl) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    cancel_tl_scrub(host, slot);
    gsap_timeline_play(host->engine, tl);
    sync_host_tl_delay(host, slot);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_pause(gsap_host_t *host, gsap_host_tl_t tl) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    cancel_tl_scrub(host, slot);
    gsap_timeline_pause(host->engine, tl);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_resume(gsap_host_t *host, gsap_host_tl_t tl) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    cancel_tl_scrub(host, slot);
    gsap_timeline_resume(host->engine, tl);
    sync_host_tl_delay(host, slot);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_reverse(gsap_host_t *host, gsap_host_tl_t tl) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    cancel_tl_scrub(host, slot);
    gsap_timeline_reverse(host->engine, tl);
    if (host->engine->timelines[slot].parent_slot == 0u &&
        host->engine->timelines[slot].start_time > host->engine->timelines[0].local_time) {
        host->engine->timelines[slot].start_time = host->engine->timelines[0].local_time;
    }
    host->tl_meta[slot].delayed = 0u;
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_restart(gsap_host_t *host, gsap_host_tl_t tl) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    cancel_tl_scrub(host, slot);
    gsap_timeline_restart(host->engine, tl);
    if (host->engine->timelines[slot].parent_slot == 0u) {
        host->engine->timelines[slot].start_time = host->engine->timelines[0].local_time;
    }
    host->tl_meta[slot].delayed = 0u;
    harvest_engine_dirty(host);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_seek(gsap_host_t *host, gsap_host_tl_t tl, uint64_t time_ns) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    cancel_tl_scrub(host, slot);
    gsap_timeline_seek(host->engine, tl, (double)time_ns * 1e-9);
    if (host->engine->timelines[slot].parent_slot == 0u &&
        host->engine->timelines[slot].start_time > host->engine->timelines[0].local_time) {
        host->engine->timelines[slot].start_time = host->engine->timelines[0].local_time;
    }
    host->tl_meta[slot].delayed = 0u;
    harvest_engine_dirty(host);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_set_timescale(gsap_host_t *host, gsap_host_tl_t tl, double time_scale) {
    if (!host || tl == GSAP_INVALID_HANDLE || !gsap_is_finite(time_scale) || time_scale <= 0.0) {
        return GSAP_STATUS_INVALID_ARG;
    }
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    gsap_timeline_set_timescale(host->engine, tl, time_scale);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_set_delay(gsap_host_t *host, gsap_host_tl_t tl, uint64_t delay_ns) {
    if (!host || tl == GSAP_INVALID_HANDLE || delay_ns > GSAP_HOST_MAX_TIME_NS) {
        return GSAP_STATUS_INVALID_ARG;
    }
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    const gsap_timeline_t *etl = &host->engine->timelines[slot];
    if (etl->parent_slot != 0u) return GSAP_STATUS_INVALID_ARG;
    if (etl->flags & GSAP_TW_FLAG_STARTED_EV) return GSAP_STATUS_OK;
    uint64_t eff_ns = delay_ns;
    if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) {
        eff_ns = 0u;
    } else if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_SHORTEN_10X) {
        eff_ns /= 10u;
    }
    cancel_tl_scrub(host, slot);
    gsap_timeline_set_delay(host->engine, tl, (double)eff_ns * 1e-9);
    sync_host_tl_delay(host, slot);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_get_progress(const gsap_host_t *host, gsap_host_tl_t tl, double *out_progress) {
    if (!host || tl == GSAP_INVALID_HANDLE || !out_progress) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    *out_progress = gsap_timeline_get_progress(host->engine, tl);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_get_total_progress(const gsap_host_t *host, gsap_host_tl_t tl, double *out_total_progress) {
    if (!host || tl == GSAP_INVALID_HANDLE || !out_total_progress) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    const gsap_timeline_t *etl = &host->engine->timelines[slot];
    double dur = etl->duration;
    if (!gsap_is_finite(dur) || dur <= 0.0) {
        *out_total_progress = 0.0;
        return GSAP_STATUS_OK;
    }
    if (etl->repeat < 0) {
        *out_total_progress = gsap_clamp01(etl->local_time / dur);
        return GSAP_STATUS_OK;
    }
    double rep_d = (double)etl->repeat;
    double total_dur = dur * (rep_d + 1.0) + etl->repeat_delay * rep_d;
    *out_total_progress = (gsap_is_finite(total_dur) && total_dur > 0.0)
        ? gsap_clamp01(etl->raw_time / total_dur)
        : 0.0;
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_seek_total_progress(gsap_host_t *host, gsap_host_tl_t tl, double total_progress) {
    if (!host || tl == GSAP_INVALID_HANDLE || !gsap_is_finite(total_progress)) {
        return GSAP_STATUS_INVALID_ARG;
    }
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    cancel_tl_scrub(host, slot);
    gsap_timeline_total_progress(host->engine, tl, gsap_clamp01(total_progress));
    if (host->engine->timelines[slot].parent_slot == 0u &&
        host->engine->timelines[slot].start_time > host->engine->timelines[0].local_time) {
        host->engine->timelines[slot].start_time = host->engine->timelines[0].local_time;
    }
    host->tl_meta[slot].delayed = 0u;
    harvest_engine_dirty(host);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_get_time(const gsap_host_t *host, gsap_host_tl_t tl, uint64_t *out_time_ns) {
    if (!host || tl == GSAP_INVALID_HANDLE || !out_time_ns) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    *out_time_ns = host_sec_to_ns(host->engine->timelines[slot].local_time);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_get_duration(const gsap_host_t *host, gsap_host_tl_t tl, uint64_t *out_duration_ns) {
    if (!host || tl == GSAP_INVALID_HANDLE || !out_duration_ns) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    *out_duration_ns = host_sec_to_ns(host->engine->timelines[slot].duration);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_get_total_duration(const gsap_host_t *host, gsap_host_tl_t tl, uint64_t *out_total_duration_ns) {
    if (!host || tl == GSAP_INVALID_HANDLE || !out_total_duration_ns) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    const gsap_timeline_t *etl = &host->engine->timelines[slot];
    double dur = etl->duration;
    if (!gsap_is_finite(dur) || dur <= 0.0) {
        *out_total_duration_ns = 0u;
        return GSAP_STATUS_OK;
    }
    if (etl->repeat < 0) {
        *out_total_duration_ns = UINT64_MAX;
        return GSAP_STATUS_OK;
    }
    double rep_d = (double)etl->repeat;
    double total_s = dur * (rep_d + 1.0) + etl->repeat_delay * rep_d;
    *out_total_duration_ns = host_sec_to_ns(total_s);
    return GSAP_STATUS_OK;
}

static bool host_label_name_valid(const char *name) {
    if (!name || name[0] == '\0') return false;
    for (uint32_t i = 0u; i < GSAP_LABEL_NAME_LEN; i++) {
        if (name[i] == '\0') return true;
    }
    return false;
}

gsap_status_t gsap_host_tl_add_label(gsap_host_t *host, gsap_host_tl_t tl, const char *name, uint64_t time_ns) {
    if (!host || tl == GSAP_INVALID_HANDLE || !host_label_name_valid(name)) return GSAP_STATUS_INVALID_ARG;
    if (time_ns > GSAP_HOST_MAX_TIME_NS) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint64_t t_ns = time_ns;
    if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) {
        t_ns = (time_ns > 0u) ? 1u : 0u;
    } else if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_SHORTEN_10X) {
        t_ns /= 10u;
    }
    if (!gsap_timeline_add_label(host->engine, tl, name, (double)t_ns * 1e-9)) {
        return GSAP_STATUS_CAPACITY_EXCEEDED;
    }
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_get_label(const gsap_host_t *host, gsap_host_tl_t tl, const char *name, uint64_t *out_time_ns) {
    if (!host || tl == GSAP_INVALID_HANDLE || !host_label_name_valid(name) || !out_time_ns) {
        return GSAP_STATUS_INVALID_ARG;
    }
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    double t = gsap_timeline_get_label(host->engine, tl, name);
    if (t < 0.0 || !gsap_is_finite(t)) return GSAP_STATUS_INVALID_ARG;
    *out_time_ns = host_sec_to_ns(t);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_seek_label(gsap_host_t *host, gsap_host_tl_t tl, const char *name) {
    uint64_t t_ns = 0u;
    gsap_status_t st = gsap_host_tl_get_label(host, tl, name, &t_ns);
    if (st != GSAP_STATUS_OK) return st;
    return gsap_host_tl_seek(host, tl, t_ns);
}

static void clear_tl_subtree_meta(gsap_host_t *host, uint32_t slot, uint32_t depth) {
    if (!host || slot == 0u || slot >= host->max_timelines || depth >= host->max_timelines) return;
    const gsap_timeline_t *etl = &host->engine->timelines[slot];
    uint16_t my_gen = etl->gen;
    uint32_t cur = etl->first_tween;
    while (cur != GSAP_NO_SLOT && cur < host->max_anims) {
        uint32_t next = host->engine->tweens[cur].tl_next;
        clear_anim_delayed(host, cur);
        host->anim_meta[cur].live = 0u;
        host->anim_meta[cur].tween_h = GSAP_INVALID_HANDLE;
        cur = next;
    }
    for (uint32_t c = 1u; c < host->max_timelines; c++) {
        if (c != slot && host->tl_meta[c].live &&
            host->engine->timelines[c].state != GSAP_STATE_FREE &&
            host->engine->timelines[c].parent_slot == slot &&
            host->engine->timelines[c].parent_gen == my_gen) {
            clear_tl_subtree_meta(host, c, depth + 1u);
        }
    }
    remove_live_tl(host, slot);
}

gsap_status_t gsap_host_tl_set_repeat(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    int32_t repeat,
    uint32_t yoyo,
    uint64_t repeat_delay_ns
) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (repeat < -1 || repeat_delay_ns > GSAP_HOST_MAX_TIME_NS) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint64_t rdel_ns = repeat_delay_ns;
    if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) {
        rdel_ns = 0u;
    } else if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_SHORTEN_10X) {
        rdel_ns /= 10u;
    }
    gsap_timeline_set_repeat(host->engine, tl, repeat);
    gsap_timeline_set_yoyo(host->engine, tl, yoyo ? 1 : 0);
    gsap_timeline_set_repeat_delay(host->engine, tl, (double)rdel_ns * 1e-9);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

uint32_t gsap_host_tl_get_iteration(const gsap_host_t *host, gsap_host_tl_t tl) {
    if (!host || !host_tl_is_live(host, tl)) return 0u;
    uint32_t slot = gsap_v_handle_slot(tl);
    uint32_t it = host->engine->timelines[slot].iteration;
    return (it == UINT32_MAX) ? UINT32_MAX : (it + 1u);
}

gsap_status_t gsap_host_tl_add_tl(
    gsap_host_t *host,
    gsap_host_tl_t parent_tl,
    gsap_host_tl_t child_tl,
    uint64_t at_ns
) {
    if (!host || parent_tl == GSAP_INVALID_HANDLE || child_tl == GSAP_INVALID_HANDLE) {
        return GSAP_STATUS_INVALID_ARG;
    }
    if (parent_tl == child_tl || at_ns > GSAP_HOST_MAX_TIME_NS) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, parent_tl) || !host_tl_is_live(host, child_tl)) {
        return GSAP_STATUS_STALE_HANDLE;
    }
    uint32_t pslot = gsap_v_handle_slot(parent_tl);
    uint32_t cslot = gsap_v_handle_slot(child_tl);
    if (host->tl_meta[pslot].auto_destroy || host->tl_meta[cslot].auto_destroy) {
        return GSAP_STATUS_INVALID_ARG;
    }
    uint64_t eff_at_ns = at_ns;
    if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) {
        eff_at_ns = (at_ns > 0u) ? 1u : 0u;
    } else if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_SHORTEN_10X) {
        eff_at_ns /= 10u;
    }
    if (!gsap_timeline_reparent(host->engine, child_tl, parent_tl, (double)eff_at_ns * 1e-9, 1)) {
        return GSAP_STATUS_INVALID_ARG;
    }
    cancel_tl_scrub(host, cslot);
    host->tl_meta[cslot].delayed = 0u;
    host->tl_meta[cslot].start_engine_ns = 0u;
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_destroy(gsap_host_t *host, gsap_host_tl_t tl) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    /* Recursively clear timeline & descendant child timeline/anim metadata before freeing engine slots */
    clear_tl_subtree_meta(host, slot, 0u);
    gsap_timeline_kill(host->engine, tl);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

static void harvest_engine_events(gsap_host_t *host) {
    if (!host || !host->engine) return;
    if (host->engine->event_dropped > host->prev_engine_dropped) {
        host->ev_dropped += (host->engine->event_dropped - host->prev_engine_dropped);
        host->prev_engine_dropped = host->engine->event_dropped;
    }
    uint32_t ev_n = gsap_event_count(host->engine);
    if (ev_n == 0u) return;
    const gsap_event_t *evs = gsap_events_ptr(host->engine);
    for (uint32_t i = 0u; i < ev_n; i++) {
        uint32_t h = evs[i].handle;
        uint32_t etype = evs[i].type & GSAP_EV_TYPE_MASK;
        if (evs[i].type & GSAP_EV_TL_BIT) {
            uint32_t tslot = gsap_v_handle_slot(h);
            if (tslot == 0u || tslot >= host->max_timelines) continue;
            host_tl_meta_t *tm = &host->tl_meta[tslot];
            if (!tm->live || tm->tl_h != h) continue;
            if (etype == GSAP_EV_START) tm->delayed = 0u;
            bool want = false;
            if (etype == GSAP_EV_START            && (tm->user_cb_flags & GSAP_CB_START))            want = true;
            if (etype == GSAP_EV_UPDATE           && (tm->user_cb_flags & GSAP_CB_UPDATE))           want = true;
            if (etype == GSAP_EV_REPEAT           && (tm->user_cb_flags & GSAP_CB_REPEAT))           want = true;
            if (etype == GSAP_EV_COMPLETE         && (tm->user_cb_flags & GSAP_CB_COMPLETE))         want = true;
            if (etype == GSAP_EV_REVERSE_COMPLETE && (tm->user_cb_flags & GSAP_CB_REVERSE_COMPLETE)) want = true;
            if (want) {
                gsap_host_event_t hev;
                if (tm->auto_destroy) {
                    hev.anim = GSAP_INVALID_HANDLE;
                    hev.binding = tm->owner_binding;
                    hev.view_id = tm->view_id;
                    hev.view_gen = tm->view_gen;
                } else {
                    hev.anim = h;
                    hev.binding = GSAP_INVALID_HANDLE;
                    hev.view_id = 0u;
                    hev.view_gen = 0u;
                }
                hev.event_type = etype;
                hev.user_tag = tm->user_tag;
                push_host_event(host, &hev);
            }
            continue;
        }
        uint32_t slot = gsap_v_handle_slot(h);
        if (slot >= host->max_anims) continue;
        host_anim_meta_t *m = &host->anim_meta[slot];
        if (!m->live || m->tween_h != h) continue;
        if (!gsap_host_binding_is_valid(host, m->binding)) {
            if (m->live == 1u) remove_live_anim(host, slot);
            else m->live = 0u;
            continue;
        }
        if (etype == GSAP_EV_START && m->live == 1u) clear_anim_delayed(host, slot);

        bool want = false;
        if (etype == GSAP_EV_START            && (m->user_cb_flags & GSAP_CB_START))            want = true;
        if (etype == GSAP_EV_UPDATE           && (m->user_cb_flags & GSAP_CB_UPDATE))           want = true;
        if (etype == GSAP_EV_REPEAT           && (m->user_cb_flags & GSAP_CB_REPEAT))           want = true;
        if (etype == GSAP_EV_COMPLETE         && (m->user_cb_flags & GSAP_CB_COMPLETE))         want = true;
        if (etype == GSAP_EV_REVERSE_COMPLETE && (m->user_cb_flags & GSAP_CB_REVERSE_COMPLETE)) want = true;
        if (want) {
            gsap_host_event_t hev;
            hev.anim = h;
            hev.binding = m->binding;
            hev.view_id = m->view_id;
            hev.view_gen = m->view_gen;
            hev.event_type = etype;
            hev.user_tag = m->user_tag;
            push_host_event(host, &hev);
        }
        if (m->live == 1u && (etype == GSAP_EV_COMPLETE || etype == GSAP_EV_REVERSE_COMPLETE)) {
            remove_live_anim(host, slot);
            gsap_tween_kill(host->engine, h);
        }
    }
    host->engine->event_count = 0u;
}

gsap_host_tl_scrub_desc_t gsap_host_tl_scrub_default_desc(void) {
    gsap_host_tl_scrub_desc_t d;
    memset(&d, 0, sizeof(d));
    d.struct_size = (uint32_t)sizeof(gsap_host_tl_scrub_desc_t);
    d.ease_id = GSAP_EASE_NONE;
    return d;
}

static gsap_status_t validate_scrub_desc(const gsap_host_t *host, const gsap_host_tl_scrub_desc_t *desc) {
    if (!desc) return GSAP_STATUS_OK;
    if (desc->struct_size != sizeof(gsap_host_tl_scrub_desc_t)) return GSAP_STATUS_ABI_MISMATCH;
    if (desc->duration_ns > GSAP_HOST_MAX_TIME_NS) return GSAP_STATUS_INVALID_ARG;
    if (!gsap_is_finite(desc->ease_p1) || !gsap_is_finite(desc->ease_p2)) return GSAP_STATUS_INVALID_ARG;
    if (desc->ease_id > GSAP_EASE_SPRING) {
        if (desc->ease_id < GSAP_EASE_CUSTOM_BASE || !host || !host->engine) {
            return GSAP_STATUS_INVALID_ARG;
        }
        uint32_t idx = desc->ease_id - GSAP_EASE_CUSTOM_BASE;
        if (idx >= host->engine->eases.custom_count || !host->engine->eases.custom[idx].used) {
            return GSAP_STATUS_INVALID_ARG;
        }
    }
    if (desc->ease_id == GSAP_EASE_SPRING && (desc->ease_p1 < 0.0 || desc->ease_p2 < 0.0)) {
        return GSAP_STATUS_INVALID_ARG;
    }
    return GSAP_STATUS_OK;
}

static void emit_tl_scrub_ev(gsap_host_t *host, gsap_host_tl_t tl, uint32_t etype, uint64_t user_tag) {
    gsap_host_event_t hev;
    hev.anim = tl;
    hev.binding = GSAP_INVALID_HANDLE;
    hev.view_id = 0u;
    hev.view_gen = 0u;
    hev.event_type = etype;
    hev.user_tag = user_tag;
    push_host_event(host, &hev);
}

static double eval_scrub_endpoint(
    const gsap_host_t *host,
    uint32_t ease_id,
    double p1,
    double p2,
    double start_s,
    double end_s,
    double tl_dur
) {
    double r_end = gsap_ease_eval(&host->engine->eases, ease_id, 1.0, p1, p2);
    double final_t = gsap_is_finite(r_end) ? (start_s + (end_s - start_s) * r_end) : end_s;
    if (!gsap_is_finite(final_t) || final_t < 0.0) final_t = 0.0;
    if (final_t > tl_dur) final_t = tl_dur;
    return final_t;
}

static void complete_all_active_scrubs(gsap_host_t *host) {
    if (!host || host->active_scrub_count == 0u) return;
    bool any = false;
    for (uint32_t i = 0u; i < host->live_tl_count; i++) {
        uint32_t tslot = host->live_tls[i];
        host_tl_meta_t *tm = &host->tl_meta[tslot];
        if (!tm->live || !tm->scrub_active) continue;
        gsap_handle_t tl_h = tm->tl_h;
        const gsap_timeline_t *etl = &host->engine->timelines[tslot];
        double tl_dur = (gsap_is_finite(etl->duration) && etl->duration > 0.0) ? etl->duration : 0.0;
        double final_t = eval_scrub_endpoint(
            host, tm->scrub_ease_id, tm->scrub_p1, tm->scrub_p2,
            tm->scrub_start_s, tm->scrub_end_s, tl_dur
        );
        uint16_t cb = tm->scrub_cb_flags;
        uint64_t tag = tm->scrub_user_tag;
        uint8_t started = tm->scrub_started;
        cancel_tl_scrub(host, tslot);
        gsap_timeline_seek(host->engine, tl_h, final_t);
        gsap_timeline_pause(host->engine, tl_h);
        if (!started && (cb & GSAP_CB_START)) emit_tl_scrub_ev(host, tl_h, GSAP_EV_START, tag);
        if (cb & GSAP_CB_UPDATE) emit_tl_scrub_ev(host, tl_h, GSAP_EV_UPDATE, tag);
        if (cb & GSAP_CB_COMPLETE) emit_tl_scrub_ev(host, tl_h, GSAP_EV_COMPLETE, tag);
        any = true;
    }
    if (any) {
        harvest_engine_dirty(host);
        harvest_engine_events(host);
        maybe_notify_wake(host);
    }
}

static gsap_status_t host_tl_tween_to_impl(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    bool has_explicit_start,
    double explicit_start_s,
    uint64_t target_time_ns,
    const gsap_host_tl_scrub_desc_t *desc
) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (target_time_ns > GSAP_HOST_MAX_TIME_NS) return GSAP_STATUS_INVALID_ARG;
    gsap_status_t vst = validate_scrub_desc(host, desc);
    if (vst != GSAP_STATUS_OK) return vst;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;

    uint32_t slot = gsap_v_handle_slot(tl);
    host_tl_meta_t *tm = &host->tl_meta[slot];
    gsap_timeline_t *etl = &host->engine->timelines[slot];
    double tl_dur = (gsap_is_finite(etl->duration) && etl->duration > 0.0) ? etl->duration : 0.0;
    double start_s = has_explicit_start
        ? explicit_start_s
        : ((gsap_is_finite(etl->local_time) && etl->local_time > 0.0) ? etl->local_time : 0.0);
    if (start_s < 0.0) start_s = 0.0;
    if (start_s > tl_dur) start_s = tl_dur;

    double target_s = (double)target_time_ns * 1e-9;
    if (target_s < 0.0) target_s = 0.0;
    if (target_s > tl_dur) target_s = tl_dur;

    uint32_t ease_id = desc ? desc->ease_id : GSAP_EASE_NONE;
    double p1 = desc ? desc->ease_p1 : 0.0;
    double p2 = desc ? desc->ease_p2 : 0.0;
    uint32_t cb_flags = desc ? (desc->cb_flags & 0xFFFFu) : 0u;
    uint64_t user_tag = desc ? desc->user_tag : tm->user_tag;

    double dur_s = 0.0;
    bool scale_shorten_10x = false;
    if (desc && desc->duration_ns > 0u) {
        dur_s = (double)desc->duration_ns * 1e-9;
        scale_shorten_10x = true;
    } else if (ease_id == GSAP_EASE_SPRING) {
        double k = (p1 > 0.0) ? p1 : 180.0;
        double c = (p2 > 0.0) ? p2 : 22.0;
        dur_s = gsap_spring_settle_time(k, c, 1.0, 0.0, 1e-3);
        if (!gsap_is_finite(dur_s) || dur_s <= 0.0) dur_s = 0.5;
        scale_shorten_10x = true;
    } else {
        /* Timeline local_time/duration are already 10x shortened under SHORTEN_10X — do NOT double-shorten! */
        double ts = (gsap_is_finite(etl->time_scale) && etl->time_scale > 0.0) ? etl->time_scale : 1.0;
        double diff = target_s - start_s;
        if (diff < 0.0) diff = -diff;
        dur_s = diff / ts;
    }

    if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) {
        dur_s = 0.0;
    } else if (scale_shorten_10x && host->cfg.reduced_motion == GSAP_REDUCED_MOTION_SHORTEN_10X && dur_s > 0.0) {
        dur_s *= 0.1;
        if (dur_s < 1e-9) dur_s = 1e-9;
    }

    /* Pause timeline's own free-running clock and clear pending start delay */
    gsap_timeline_pause(host->engine, tl);
    if (etl->parent_slot == 0u && etl->start_time > host->engine->timelines[0].local_time) {
        etl->start_time = host->engine->timelines[0].local_time;
    }
    tm->delayed = 0u;

    if (dur_s <= 1e-12) {
        double final_t = eval_scrub_endpoint(host, ease_id, p1, p2, start_s, target_s, tl_dur);
        cancel_tl_scrub(host, slot);
        gsap_timeline_seek(host->engine, tl, final_t);
        gsap_timeline_pause(host->engine, tl);
        harvest_engine_dirty(host);
        harvest_engine_events(host);
        if (cb_flags & GSAP_CB_START)    emit_tl_scrub_ev(host, tl, GSAP_EV_START, user_tag);
        if (cb_flags & GSAP_CB_UPDATE)   emit_tl_scrub_ev(host, tl, GSAP_EV_UPDATE, user_tag);
        if (cb_flags & GSAP_CB_COMPLETE) emit_tl_scrub_ev(host, tl, GSAP_EV_COMPLETE, user_tag);
        maybe_notify_wake(host);
        return GSAP_STATUS_OK;
    }

    if (!tm->scrub_active) {
        tm->scrub_active = 1u;
        host->active_scrub_count++;
    }
    tm->scrub_started = 0u;
    tm->scrub_ease_id = ease_id;
    tm->scrub_cb_flags = (uint16_t)cb_flags;
    tm->scrub_start_s = start_s;
    tm->scrub_end_s = target_s;
    tm->scrub_elapsed_s = 0.0;
    tm->scrub_dur_s = dur_s;
    tm->scrub_p1 = p1;
    tm->scrub_p2 = p2;
    tm->scrub_user_tag = user_tag;
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_tween_to(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    uint64_t target_time_ns,
    const gsap_host_tl_scrub_desc_t *desc
) {
    return host_tl_tween_to_impl(host, tl, false, 0.0, target_time_ns, desc);
}

gsap_status_t gsap_host_tl_tween_to_label(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    const char *name,
    const gsap_host_tl_scrub_desc_t *desc
) {
    if (!host) return GSAP_STATUS_INVALID_ARG;
    gsap_status_t vst = validate_scrub_desc(host, desc);
    if (vst != GSAP_STATUS_OK) return vst;
    uint64_t t_ns = 0u;
    gsap_status_t st = gsap_host_tl_get_label(host, tl, name, &t_ns);
    if (st != GSAP_STATUS_OK) return st;
    return host_tl_tween_to_impl(host, tl, false, 0.0, t_ns, desc);
}

gsap_status_t gsap_host_tl_tween_from_to(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    uint64_t from_time_ns,
    uint64_t to_time_ns,
    const gsap_host_tl_scrub_desc_t *desc
) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (from_time_ns > GSAP_HOST_MAX_TIME_NS || to_time_ns > GSAP_HOST_MAX_TIME_NS) {
        return GSAP_STATUS_INVALID_ARG;
    }
    gsap_status_t vst = validate_scrub_desc(host, desc);
    if (vst != GSAP_STATUS_OK) return vst;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;

    uint32_t slot = gsap_v_handle_slot(tl);
    const gsap_timeline_t *etl = &host->engine->timelines[slot];
    double tl_dur = (gsap_is_finite(etl->duration) && etl->duration > 0.0) ? etl->duration : 0.0;
    double from_s = (double)from_time_ns * 1e-9;
    if (from_s > tl_dur) from_s = tl_dur;
    double to_s = (double)to_time_ns * 1e-9;
    if (to_s > tl_dur) to_s = tl_dur;
    double ts = (gsap_is_finite(etl->time_scale) && etl->time_scale > 0.0) ? etl->time_scale : 1.0;

    bool instant = (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) ||
                   ((gsap_fabs(to_s - from_s) / ts) <= 1e-12 &&
                    (!desc || (desc->duration_ns == 0u && desc->ease_id != GSAP_EASE_SPRING)));
    if (instant) {
        return host_tl_tween_to_impl(host, tl, true, from_s, to_time_ns, desc);
    }

    cancel_tl_scrub(host, slot);
    gsap_timeline_seek(host->engine, tl, from_s);
    gsap_timeline_pause(host->engine, tl);
    if (host->engine->timelines[slot].parent_slot == 0u &&
        host->engine->timelines[slot].start_time > host->engine->timelines[0].local_time) {
        host->engine->timelines[slot].start_time = host->engine->timelines[0].local_time;
    }
    host->tl_meta[slot].delayed = 0u;
    harvest_engine_dirty(host);
    harvest_engine_events(host);
    return host_tl_tween_to_impl(host, tl, true, from_s, to_time_ns, desc);
}

gsap_status_t gsap_host_tl_tween_from_to_label(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    const char *from_label,
    const char *to_label,
    const gsap_host_tl_scrub_desc_t *desc
) {
    if (!host || !from_label || !to_label) return GSAP_STATUS_INVALID_ARG;
    gsap_status_t vst = validate_scrub_desc(host, desc);
    if (vst != GSAP_STATUS_OK) return vst;
    uint64_t from_ns = 0u;
    uint64_t to_ns = 0u;
    gsap_status_t st1 = gsap_host_tl_get_label(host, tl, from_label, &from_ns);
    if (st1 != GSAP_STATUS_OK) return st1;
    gsap_status_t st2 = gsap_host_tl_get_label(host, tl, to_label, &to_ns);
    if (st2 != GSAP_STATUS_OK) return st2;
    return gsap_host_tl_tween_from_to(host, tl, from_ns, to_ns, desc);
}

gsap_status_t gsap_host_tl_cancel_scrub(gsap_host_t *host, gsap_host_tl_t tl) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    cancel_tl_scrub(host, slot);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

bool gsap_host_tl_is_scrubbing(const gsap_host_t *host, gsap_host_tl_t tl) {
    if (!host || !host_tl_is_live(host, tl)) return false;
    uint32_t slot = gsap_v_handle_slot(tl);
    return host->tl_meta[slot].scrub_active != 0u;
}

double gsap_host_tl_get_scrub_progress(const gsap_host_t *host, gsap_host_tl_t tl) {
    if (!host || !host_tl_is_live(host, tl)) return 0.0;
    uint32_t slot = gsap_v_handle_slot(tl);
    const host_tl_meta_t *tm = &host->tl_meta[slot];
    if (!tm->scrub_active || !gsap_is_finite(tm->scrub_dur_s) || tm->scrub_dur_s <= 0.0) return 0.0;
    double p = tm->scrub_elapsed_s / tm->scrub_dur_s;
    if (!gsap_is_finite(p) || p < 0.0) return 0.0;
    if (p > 1.0) return 1.0;
    return p;
}

uint32_t gsap_host_tl_label_count(const gsap_host_t *host, gsap_host_tl_t tl) {
    if (!host || !host_tl_is_live(host, tl)) return 0u;
    uint32_t slot = gsap_v_handle_slot(tl);
    return host->engine->timelines[slot].label_count;
}

gsap_status_t gsap_host_tl_get_label_at(
    const gsap_host_t *host,
    gsap_host_tl_t tl,
    uint32_t index,
    char *out_name,
    size_t name_cap,
    uint64_t *out_time_ns
) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (out_name && name_cap == 0u) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    const gsap_timeline_t *etl = &host->engine->timelines[slot];
    if (index >= etl->label_count) return GSAP_STATUS_INVALID_ARG;
    const gsap_label_t *lbl = &etl->labels[index];
    bool truncated = false;
    if (out_name) {
        size_t i = 0u;
        while (i + 1u < name_cap && i < GSAP_LABEL_NAME_LEN && lbl->name[i] != '\0') {
            out_name[i] = lbl->name[i];
            i++;
        }
        out_name[i] = '\0';
        if (i < GSAP_LABEL_NAME_LEN && lbl->name[i] != '\0') {
            truncated = true;
        }
    }
    if (out_time_ns) {
        *out_time_ns = host_sec_to_ns(lbl->time);
    }
    return truncated ? GSAP_STATUS_CAPACITY_EXCEEDED : GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_remove_label(gsap_host_t *host, gsap_host_tl_t tl, const char *name) {
    if (!host || tl == GSAP_INVALID_HANDLE || !host_label_name_valid(name)) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    return gsap_timeline_remove_label(host->engine, tl, name) ? GSAP_STATUS_OK : GSAP_STATUS_INVALID_ARG;
}

gsap_status_t gsap_host_tl_clear_labels(gsap_host_t *host, gsap_host_tl_t tl) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    gsap_timeline_clear_labels(host->engine, tl);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_shift_children(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    int64_t delta_ns,
    uint32_t adjust_labels,
    uint64_t ignore_before_ns
) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (delta_ns == INT64_MIN || ignore_before_ns > GSAP_HOST_MAX_TIME_NS) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;

    int64_t eff_delta_ns = delta_ns;
    uint64_t eff_ignore_ns = ignore_before_ns;
    if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) {
        eff_delta_ns = 0;
        eff_ignore_ns = (ignore_before_ns > 0u) ? 1u : 0u;
    } else if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_SHORTEN_10X) {
        eff_delta_ns = delta_ns / 10;
        eff_ignore_ns = ignore_before_ns / 10u;
    }

    uint32_t slot = gsap_v_handle_slot(tl);
    double delta_s = (double)eff_delta_ns * 1e-9;
    double ignore_s = (double)eff_ignore_ns * 1e-9;
    const double max_sec = (double)GSAP_HOST_MAX_TIME_NS * 1e-9;

    /* Pre-validate that positive shift will not push any child/label or ancestor duration past GSAP_HOST_MAX_TIME_NS (Audit #16 C-3) */
    if (delta_s > 0.0) {
        const gsap_engine_t *e = host->engine;
        const gsap_timeline_t *etl = &e->timelines[slot];
        uint16_t my_gen = etl->gen;
        double cand_dur = etl->duration;

        uint32_t cur = etl->first_tween;
        uint32_t guard = 0u;
        while (cur != GSAP_NO_SLOT && cur < e->max_tweens && guard < e->max_tweens) {
            const gsap_tween_t *tw = &e->tweens[cur];
            if (tw->state != GSAP_STATE_FREE && tw->start_time >= ignore_s) {
                double ns = tw->start_time + delta_s;
                double tw_td = (tw->repeat < 0)
                    ? tw->duration
                    : (tw->duration * ((double)tw->repeat + 1.0) + tw->repeat_delay * (double)tw->repeat);
                double tw_ts = (tw->time_scale > 0.0) ? tw->time_scale : 1.0;
                double end_s = ns + tw_td / tw_ts;
                if (!gsap_is_finite(ns) || !gsap_is_finite(end_s) || ns > max_sec || end_s > max_sec) {
                    return GSAP_STATUS_INVALID_ARG;
                }
                if (end_s > cand_dur) cand_dur = end_s;
            }
            cur = tw->tl_next;
            guard++;
        }
        for (uint32_t c = 1u; c < e->timeline_count; c++) {
            if (c != slot && e->timelines[c].state != GSAP_STATE_FREE &&
                e->timelines[c].parent_slot == slot && e->timelines[c].parent_gen == my_gen) {
                if (e->timelines[c].start_time >= ignore_s) {
                    const gsap_timeline_t *ch = &e->timelines[c];
                    double ns = ch->start_time + delta_s;
                    double rep_d = (ch->repeat < 0) ? 0.0 : (double)ch->repeat;
                    double ch_tot = (ch->duration > 0.0) ? (ch->duration * (rep_d + 1.0) + ch->repeat_delay * rep_d) : 0.0;
                    double ch_ts = (ch->time_scale > 0.0) ? ch->time_scale : 1.0;
                    double end_s = ns + ch_tot / ch_ts;
                    if (!gsap_is_finite(ns) || !gsap_is_finite(end_s) || ns > max_sec || end_s > max_sec) {
                        return GSAP_STATUS_INVALID_ARG;
                    }
                    if (end_s > cand_dur) cand_dur = end_s;
                }
            }
        }
        if (adjust_labels) {
            for (uint32_t i = 0u; i < etl->label_count; i++) {
                if (etl->labels[i].time >= ignore_s) {
                    double ns = etl->labels[i].time + delta_s;
                    if (!gsap_is_finite(ns) || ns > max_sec) {
                        return GSAP_STATUS_INVALID_ARG;
                    }
                }
            }
        }

        /* Propagate candidate duration upward through every ancestor accounting for repeat/repeat_delay/time_scale */
        double cur_dur = cand_dur;
        uint32_t anc = slot;
        uint32_t asteps = 0u;
        while (e->timelines[anc].parent_slot != 0u &&
               e->timelines[anc].parent_slot != GSAP_NO_SLOT &&
               e->timelines[anc].parent_slot < e->max_timelines &&
               asteps < e->max_timelines) {
            uint32_t p = e->timelines[anc].parent_slot;
            if (e->timelines[p].state == GSAP_STATE_FREE || e->timelines[p].gen != e->timelines[anc].parent_gen) break;
            const gsap_timeline_t *at = &e->timelines[anc];
            double rep_d = (at->repeat < 0) ? 0.0 : (double)at->repeat;
            double at_tot = (cur_dur > 0.0) ? (cur_dur * (rep_d + 1.0) + at->repeat_delay * rep_d) : 0.0;
            double at_ts = (at->time_scale > 0.0) ? at->time_scale : 1.0;
            double par_end = at->start_time + at_tot / at_ts;
            if (!gsap_is_finite(par_end) || par_end > max_sec) {
                return GSAP_STATUS_INVALID_ARG;
            }
            cur_dur = (par_end > e->timelines[p].duration) ? par_end : e->timelines[p].duration;
            anc = p;
            asteps++;
        }
    }

    /* Cancel active scrub on this timeline AND any ancestor timeline (Audit #16 C-3 & GsapHostShift.tla T-1) */
    cancel_tl_scrub(host, slot);
    {
        uint32_t anc = slot;
        uint32_t asteps = 0u;
        while (host->engine->timelines[anc].parent_slot != 0u &&
               host->engine->timelines[anc].parent_slot != GSAP_NO_SLOT &&
               host->engine->timelines[anc].parent_slot < host->max_timelines &&
               asteps < host->max_timelines) {
            uint32_t p = host->engine->timelines[anc].parent_slot;
            if (host->engine->timelines[p].state == GSAP_STATE_FREE ||
                host->engine->timelines[p].gen != host->engine->timelines[anc].parent_gen) break;
            cancel_tl_scrub(host, p);
            anc = p;
            asteps++;
        }
    }
    if (!gsap_timeline_shift_children(host->engine, tl, delta_s, adjust_labels ? 1u : 0u, ignore_s)) {
        return GSAP_STATUS_INVALID_ARG;
    }
    harvest_engine_dirty(host);
    harvest_engine_events(host);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_get_state(
    const gsap_host_t *host,
    gsap_host_tl_t tl,
    gsap_host_tl_state_t *out_state
) {
    if (!host || tl == GSAP_INVALID_HANDLE || !out_state) return GSAP_STATUS_INVALID_ARG;
    if (out_state->struct_size != 0u && out_state->struct_size != (uint32_t)sizeof(gsap_host_tl_state_t)) {
        return GSAP_STATUS_ABI_MISMATCH;
    }
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    const gsap_timeline_t *etl = &host->engine->timelines[slot];

    memset(out_state, 0, sizeof(*out_state));
    out_state->struct_size = (uint32_t)sizeof(gsap_host_tl_state_t);
    out_state->time_ns = host_sec_to_ns(etl->local_time);
    out_state->duration_ns = host_sec_to_ns(etl->duration);
    (void)gsap_host_tl_get_total_duration(host, tl, &out_state->total_duration_ns);
    out_state->progress = gsap_timeline_get_progress(host->engine, tl);
    (void)gsap_host_tl_get_total_progress(host, tl, &out_state->total_progress);
    out_state->time_scale = etl->time_scale;
    out_state->iteration = gsap_host_tl_get_iteration(host, tl);
    out_state->repeat = etl->repeat;
    out_state->label_count = etl->label_count;
    out_state->paused = (etl->state == GSAP_STATE_PAUSED) ? 1u : 0u;
    out_state->reversed = (etl->flags & GSAP_TW_FLAG_REVERSED) ? 1u : 0u;
    out_state->yoyo = (etl->flags & GSAP_TW_FLAG_YOYO) ? 1u : 0u;
    out_state->scrubbing = host->tl_meta[slot].scrub_active ? 1u : 0u;
    out_state->completed = (etl->state == GSAP_STATE_COMPLETED ||
                            (etl->parent_slot != 0u && (etl->flags & GSAP_TW_FLAG_COMPLETED_EV))) ? 1u : 0u;
    out_state->is_nested = (etl->parent_slot != 0u) ? 1u : 0u;
    out_state->delayed = host->tl_meta[slot].delayed ? 1u : 0u;
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_tl_clear(
    gsap_host_t *host,
    gsap_host_tl_t tl,
    uint32_t clear_labels
) {
    if (!host || tl == GSAP_INVALID_HANDLE) return GSAP_STATUS_INVALID_ARG;
    if (!host_tl_is_live(host, tl)) return GSAP_STATUS_STALE_HANDLE;
    uint32_t slot = gsap_v_handle_slot(tl);
    const gsap_timeline_t *etl = &host->engine->timelines[slot];
    uint16_t my_gen = etl->gen;

    /* Cancel active scrub on this timeline and any ancestor timeline (GsapHostShift.tla WakeAndStateSound) */
    cancel_tl_scrub(host, slot);
    uint32_t anc = slot;
    uint32_t asteps = 0u;
    while (host->engine->timelines[anc].parent_slot != 0u &&
           host->engine->timelines[anc].parent_slot != GSAP_NO_SLOT &&
           host->engine->timelines[anc].parent_slot < host->max_timelines &&
           asteps < host->max_timelines) {
        uint32_t p = host->engine->timelines[anc].parent_slot;
        if (host->engine->timelines[p].state == GSAP_STATE_FREE ||
            host->engine->timelines[p].gen != host->engine->timelines[anc].parent_gen) break;
        cancel_tl_scrub(host, p);
        anc = p;
        asteps++;
    }

    /* Clear direct child tween metadata */
    uint32_t cur = etl->first_tween;
    uint32_t guard = 0u;
    while (cur != GSAP_NO_SLOT && cur < host->max_anims && guard < host->max_anims) {
        uint32_t next = host->engine->tweens[cur].tl_next;
        clear_anim_delayed(host, cur);
        host->anim_meta[cur].live = 0u;
        host->anim_meta[cur].tween_h = GSAP_INVALID_HANDLE;
        cur = next;
        guard++;
    }

    /* Recursively clear nested child sub-timeline metadata (keeping `slot` itself live) */
    for (uint32_t c = 1u; c < host->max_timelines; c++) {
        if (c != slot && host->tl_meta[c].live &&
            host->engine->timelines[c].state != GSAP_STATE_FREE &&
            host->engine->timelines[c].parent_slot == slot &&
            host->engine->timelines[c].parent_gen == my_gen) {
            clear_tl_subtree_meta(host, c, 1u);
        }
    }

    if (!gsap_timeline_clear(host->engine, tl, clear_labels ? 1u : 0u)) {
        return GSAP_STATUS_STALE_HANDLE;
    }

    sync_host_tl_delay(host, slot);
    if (anc != slot) {
        sync_host_tl_delay(host, anc);
    }
    harvest_engine_dirty(host);
    harvest_engine_events(host);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_keyframe_seq_desc_t gsap_keyframe_seq_default_desc(void) {
    gsap_keyframe_seq_desc_t d;
    memset(&d, 0, sizeof(d));
    d.struct_size = (uint32_t)sizeof(gsap_keyframe_seq_desc_t);
    d.time_scale = 1.0;
    d.overwrite = GSAP_OVERWRITE_AUTO;
    return d;
}

gsap_status_t gsap_host_animate_keyframes(
    gsap_host_t *host,
    gsap_binding_t binding,
    const gsap_keyframe_seq_desc_t *desc,
    gsap_host_tl_t *out_tl
) {
    if (out_tl) *out_tl = GSAP_INVALID_HANDLE;
    if (!host || !desc) return GSAP_STATUS_INVALID_ARG;
    if (desc->struct_size != sizeof(gsap_keyframe_seq_desc_t)) return GSAP_STATUS_ABI_MISMATCH;
    if (!desc->steps || desc->step_count == 0u || desc->step_count > GSAP_HOST_MAX_KEYFRAMES) {
        return GSAP_STATUS_INVALID_ARG;
    }
    if (desc->paused && !out_tl) return GSAP_STATUS_INVALID_ARG;
    if (desc->repeat < -1) return GSAP_STATUS_INVALID_ARG;
    double ts = (desc->time_scale <= 0.0) ? 1.0 : desc->time_scale;
    if (!gsap_is_finite(ts) || ts <= 0.0) return GSAP_STATUS_INVALID_ARG;
    if (desc->delay_ns >= 18000000000000000000ULL || desc->repeat_delay_ns >= 18000000000000000000ULL) {
        return GSAP_STATUS_INVALID_ARG;
    }

    host_binding_slot_t *b = resolve_binding(host, binding);
    if (!b) return GSAP_STATUS_STALE_HANDLE;

    /* Atomic pre-validation across all steps BEFORE mutating engine/host state (incl. dup prop & track count) */
    uint16_t union_mask = 0u;
    uint64_t total_dur_ns = 0u;
    uint32_t total_tracks = 0u;
    for (uint32_t s = 0u; s < desc->step_count; s++) {
        const gsap_keyframe_step_t *st = &desc->steps[s];
        if (st->prop_count == 0u || st->prop_count > GSAP_PROP_COUNT) return GSAP_STATUS_INVALID_ARG;
        if (st->duration_ns == 0u || st->duration_ns >= 18000000000000000000ULL) return GSAP_STATUS_INVALID_ARG;
        if (!gsap_is_finite(st->ease_p1) || !gsap_is_finite(st->ease_p2)) return GSAP_STATUS_INVALID_ARG;
        if (total_dur_ns > 18000000000000000000ULL - st->duration_ns) return GSAP_STATUS_INVALID_ARG;
        total_dur_ns += st->duration_ns;
        total_tracks += st->prop_count;
        uint16_t step_mask = 0u;
        for (uint32_t j = 0u; j < st->prop_count; j++) {
            if (st->prop_ids[j] >= GSAP_PROP_COUNT) return GSAP_STATUS_INVALID_ARG;
            if (!gsap_is_finite(st->vals[j])) return GSAP_STATUS_INVALID_ARG;
            uint16_t bit = (uint16_t)(1u << st->prop_ids[j]);
            if (step_mask & bit) return GSAP_STATUS_INVALID_ARG; /* reject duplicate prop_ids within same step (C-4) */
            step_mask |= bit;
            union_mask |= bit;
        }
    }

    /* Reduced-motion COMPLETE_IMMEDIATELY: jump straight to final keyframe values unless caller explicitly wants a paused handle (C-6) */
    if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY && !(desc->paused && out_tl)) {
        uint16_t ov_mask = (desc->overwrite == GSAP_OVERWRITE_ALL) ? 0xFFFFu : union_mask;
        if (desc->overwrite != GSAP_OVERWRITE_NONE) {
            uint32_t cur = host->engine->target_tween_head[b->target_id];
            uint32_t guard = 0u;
            while (cur != GSAP_NO_SLOT && cur < host->max_anims && guard < host->max_anims) {
                const gsap_tween_t *tw = &host->engine->tweens[cur];
                uint32_t next = tw->next_on_target;
                if (ov_mask == 0xFFFFu || (tw->prop_mask & ov_mask)) {
                    gsap_handle_t kh = gsap_v_pack_handle(cur, tw->gen);
                    int killed = (ov_mask == 0xFFFFu)
                        ? (gsap_tween_kill(host->engine, kh), 1)
                        : gsap_tween_strip_props(host->engine, kh, ov_mask);
                    if (killed) {
                        if (host->anim_meta[cur].live == 1u) remove_live_anim(host, cur);
                        else if (host->anim_meta[cur].live == 2u) {
                            clear_anim_delayed(host, cur);
                            host->anim_meta[cur].live = 0u;
                            host->anim_meta[cur].tween_h = GSAP_INVALID_HANDLE;
                        }
                    }
                }
                cur = next;
                guard++;
            }
            if (host->live_spring_count > 0u) remove_springs_for_binding(host, binding, ov_mask);
            sweep_inactive_anims(host);
            if (host->live_tl_count > 0u) sweep_auto_destroy_tls(host);
        }
        int odd_yoyo = (desc->yoyo && desc->repeat > 0 && ((uint32_t)desc->repeat & 1u)) ? 1 : 0;
        if (!odd_yoyo) {
            double final_vals[GSAP_PROP_COUNT];
            for (uint32_t p = 0u; p < GSAP_PROP_COUNT; p++) {
                final_vals[p] = gsap_target_get(host->engine, b->target_id, p);
            }
            for (uint32_t s = 0u; s < desc->step_count; s++) {
                const gsap_keyframe_step_t *st = &desc->steps[s];
                for (uint32_t j = 0u; j < st->prop_count; j++) {
                    final_vals[st->prop_ids[j]] = st->vals[j];
                }
            }
            for (uint32_t p = 0u; p < GSAP_PROP_COUNT; p++) {
                if (union_mask & (uint16_t)(1u << p)) {
                    gsap_target_set(host->engine, b->target_id, p, final_vals[p]);
                }
            }
        }
        record_pending_dirty(host, b->target_id, union_mask);
        if (desc->cb_flags & GSAP_CB_START) {
            gsap_host_event_t ev = { GSAP_INVALID_HANDLE, binding, b->view_id, b->view_gen, GSAP_EV_START, desc->user_tag };
            push_host_event(host, &ev);
        }
        if (desc->cb_flags & GSAP_CB_COMPLETE) {
            gsap_host_event_t ev = { GSAP_INVALID_HANDLE, binding, b->view_id, b->view_gen, GSAP_EV_COMPLETE, desc->user_tag };
            push_host_event(host, &ev);
        }
        maybe_notify_wake(host);
        return GSAP_STATUS_OK;
    }

    /* Reclaim any completed/empty/unbound fire-and-forget timelines BEFORE capacity check (C-1) */
    if (host->live_tl_count > 0u) sweep_auto_destroy_tls(host);

    /* If pool is full and we are about to overwrite an active fire-and-forget sequence on this exact binding,
     * reclaim that superseded auto_destroy timeline first so rapid hover/click spam never exhausts max_timelines (C-1) */
    bool can_overwrite_now = (desc->overwrite != GSAP_OVERWRITE_NONE && !desc->paused &&
                              (desc->overwrite == GSAP_OVERWRITE_ALL || desc->delay_ns == 0u));
    uint16_t ov_mask_pre = (desc->overwrite == GSAP_OVERWRITE_ALL) ? 0xFFFFu : union_mask;
    if (can_overwrite_now && host->live_tl_count + 1u >= host->max_timelines) {
        for (uint32_t i = 0u; i < host->live_tl_count; i++) {
            uint32_t tslot_old = host->live_tls[i];
            host_tl_meta_t *tm_old = &host->tl_meta[tslot_old];
            if (tm_old->auto_destroy && tm_old->owner_binding == binding) {
                /* Verify all children of tm_old would be completely overwritten by ov_mask_pre */
                bool all_covered = true;
                uint32_t c = host->engine->timelines[tslot_old].first_tween;
                while (c != GSAP_NO_SLOT && c < host->max_anims) {
                    if (ov_mask_pre != 0xFFFFu && (host->engine->tweens[c].prop_mask & (uint16_t)(~ov_mask_pre))) {
                        all_covered = false;
                        break;
                    }
                    c = host->engine->tweens[c].tl_next;
                }
                if (all_covered) {
                    gsap_host_tl_destroy(host, tm_old->tl_h);
                    break;
                }
            }
        }
    }

    /* Atomic pre-check of timeline, tween AND track pool capacity BEFORE mutating state (C-5) */
    if (host->live_tl_count + 1u >= host->max_timelines) return GSAP_STATUS_CAPACITY_EXCEEDED;
    if (host->engine->free_tween_top < desc->step_count) return GSAP_STATUS_CAPACITY_EXCEEDED;
    if (count_free_tracks(host->engine, total_tracks) < total_tracks) return GSAP_STATUS_CAPACITY_EXCEEDED;

    /* Snapshot running channel values BEFORE optional overwrite clears old animations */
    double cur_vals[GSAP_PROP_COUNT];
    for (uint32_t p = 0u; p < GSAP_PROP_COUNT; p++) {
        cur_vals[p] = gsap_target_get(host->engine, b->target_id, p);
    }

    gsap_host_tl_desc_t tld = gsap_host_tl_default_desc();
    tld.delay_ns = desc->delay_ns;
    tld.repeat = desc->repeat;
    tld.yoyo = desc->yoyo;
    tld.repeat_delay_ns = desc->repeat_delay_ns;
    tld.time_scale = ts;
    tld.paused = desc->paused;
    tld.cb_flags = desc->cb_flags;
    tld.user_tag = desc->user_tag;

    gsap_host_tl_t tl = GSAP_INVALID_HANDLE;
    gsap_status_t st = gsap_host_tl_create(host, &tld, &tl);
    if (st != GSAP_STATUS_OK) return st;

    /* Pre-scale step durations ONCE so SHORTEN_10X / COMPLETE_IMMEDIATELY stay 100% contiguous (C-3 & C-6) */
    uint64_t pos_ns = 0u;
    for (uint32_t s = 0u; s < desc->step_count; s++) {
        const gsap_keyframe_step_t *kf = &desc->steps[s];
        uint64_t step_dur_ns = kf->duration_ns;
        if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_COMPLETE_IMMEDIATELY) {
            step_dur_ns = 1u;
        } else if (host->cfg.reduced_motion == GSAP_REDUCED_MOTION_SHORTEN_10X) {
            step_dur_ns = (step_dur_ns >= 10u) ? (step_dur_ns / 10u) : 1u;
        }
        gsap_anim_desc_t ad;
        memset(&ad, 0, sizeof(ad));
        ad.struct_size = (uint32_t)sizeof(ad);
        ad.prop_count = kf->prop_count;
        ad.has_from = 1u;
        ad.duration_ns = step_dur_ns;
        ad.ease_id = kf->ease_id;
        ad.ease_p1 = kf->ease_p1;
        ad.ease_p2 = kf->ease_p2;
        ad.overwrite = GSAP_OVERWRITE_NONE;
        for (uint32_t j = 0u; j < kf->prop_count; j++) {
            uint32_t pid = kf->prop_ids[j];
            ad.prop_ids[j] = pid;
            ad.from_vals[j] = cur_vals[pid];
            ad.to_vals[j] = kf->vals[j];
            cur_vals[pid] = kf->vals[j];
        }
        /* Keyframes start from current binding values, so allow_imm_render=false avoids spurious paused/delayed writes! */
        st = host_tl_add_raw(host, tl, binding, &ad, pos_ns, step_dur_ns, false, NULL);
        if (st != GSAP_STATUS_OK) {
            gsap_host_tl_destroy(host, tl);
            return st;
        }
        pos_ns += step_dur_ns;
    }

    /* Apply overwrite cleanly ONCE after all steps succeeded (respecting paused/delayed guard & partial-overlap stripping C-2!) */
    uint32_t tslot = gsap_v_handle_slot(tl);
    if (desc->overwrite != GSAP_OVERWRITE_NONE && !desc->paused) {
        bool allow_tween_ov = (desc->overwrite == GSAP_OVERWRITE_ALL) || !host->tl_meta[tslot].delayed;
        if (allow_tween_ov) {
            uint16_t ov_mask = (desc->overwrite == GSAP_OVERWRITE_ALL) ? 0xFFFFu : union_mask;
            uint32_t cur = host->engine->target_tween_head[b->target_id];
            uint32_t guard = 0u;
            while (cur != GSAP_NO_SLOT && cur < host->max_anims && guard < host->max_anims) {
                const gsap_tween_t *tw = &host->engine->tweens[cur];
                uint32_t next = tw->next_on_target;
                if (tw->timeline_slot != tslot && (ov_mask == 0xFFFFu || (tw->prop_mask & ov_mask))) {
                    gsap_handle_t kh = gsap_v_pack_handle(cur, tw->gen);
                    int killed = (ov_mask == 0xFFFFu)
                        ? (gsap_tween_kill(host->engine, kh), 1)
                        : gsap_tween_strip_props(host->engine, kh, ov_mask);
                    if (killed) {
                        if (host->anim_meta[cur].live == 1u) remove_live_anim(host, cur);
                        else if (host->anim_meta[cur].live == 2u) {
                            clear_anim_delayed(host, cur);
                            host->anim_meta[cur].live = 0u;
                            host->anim_meta[cur].tween_h = GSAP_INVALID_HANDLE;
                        }
                    }
                }
                cur = next;
                guard++;
            }
            if (host->live_spring_count > 0u && !host->tl_meta[tslot].delayed) {
                remove_springs_for_binding(host, binding, ov_mask);
            }
            sweep_inactive_anims(host);
            if (host->live_tl_count > 0u) sweep_auto_destroy_tls(host);
        }
    }

    if (!out_tl && tslot < host->max_timelines) {
        host_tl_meta_t *tm = &host->tl_meta[tslot];
        tm->auto_destroy = 1u;
        tm->owner_binding = binding;
        tm->view_id = b->view_id;
        tm->view_gen = b->view_gen;
    } else if (out_tl) {
        *out_tl = tl;
    }
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_advance(gsap_host_t *host, uint64_t now_ns) {
    if (!host) return GSAP_STATUS_INVALID_ARG;

    if (!host->clock_initialized) {
        host->clock_initialized = true;
        sweep_inactive_anims(host);
        bool any_live = (host->live_anim_count > 0u || host->live_spring_count > 0u || host->live_tl_count > 0u);
        /* Establish epoch if no animations are queued OR if timestamp looks like a real wall/monotonic epoch (> 10s) */
        if (!any_live || now_ns > 10000000000ULL) {
            host->last_clock_ns = now_ns;
            maybe_notify_wake(host);
            return GSAP_STATUS_OK;
        }
    }

    if (now_ns < host->last_clock_ns) {
        return GSAP_STATUS_INVALID_CLOCK;
    }
    uint64_t delta_ns = now_ns - host->last_clock_ns;
    host->last_clock_ns = now_ns;
    if (host->paused || delta_ns == 0u) {
        maybe_notify_wake(host);
        return GSAP_STATUS_OK;
    }

    /* Smart clamp: if all live animations are delayed (host slept until AT_DEADLINE),
     * allow the idle sleep portion to advance cleanly and clamp ONLY active time past the deadline! */
    uint64_t effective_ns = delta_ns;
    if (effective_ns > host->cfg.max_dt_ns) {
        bool has_immediate = (host->live_spring_count > 0u || host->active_scrub_count > 0u);
        uint64_t earliest_rem = UINT64_MAX;
        for (uint32_t i = 0; !has_immediate && i < host->live_anim_count; i++) {
            uint32_t slot = host->live_anims[i];
            const host_anim_meta_t *m = &host->anim_meta[slot];
            if (!m->live || !host_tween_is_active_fast(host->engine, m->tween_h)) continue;
            if (host->engine->tweens[slot].state == GSAP_STATE_PAUSED) continue;
            if (!m->delayed || m->start_engine_ns <= host->engine_time_ns) {
                has_immediate = true;
                break;
            }
            uint64_t rem = m->start_engine_ns - host->engine_time_ns;
            if (rem < earliest_rem) earliest_rem = rem;
        }
        for (uint32_t i = 0; !has_immediate && i < host->live_tl_count; i++) {
            uint32_t tslot = host->live_tls[i];
            const host_tl_meta_t *tm = &host->tl_meta[tslot];
            if (!tm->live) continue;
            const gsap_timeline_t *etl = &host->engine->timelines[tslot];
            if (etl->state != GSAP_STATE_ACTIVE || etl->parent_slot != 0u || etl->duration <= 0.0) continue;
            if (!tm->delayed || tm->start_engine_ns <= host->engine_time_ns) {
                has_immediate = true;
                break;
            }
            uint64_t rem = tm->start_engine_ns - host->engine_time_ns;
            if (rem < earliest_rem) earliest_rem = rem;
        }
        if (has_immediate || earliest_rem == UINT64_MAX) {
            effective_ns = host->cfg.max_dt_ns;
        } else {
            if (delta_ns > earliest_rem) {
                uint64_t active_tail = delta_ns - earliest_rem;
                if (active_tail > host->cfg.max_dt_ns) active_tail = host->cfg.max_dt_ns;
                effective_ns = sat_add_u64(earliest_rem, active_tail);
            }
        }
    }
    /* Never exceed gsap_tick()'s 1e6s max dt so engine_time_ns and root->local_time stay 100% locked */
    if (effective_ns > 1000000000000000ULL) {
        effective_ns = 1000000000000000ULL;
    }

    host->engine_time_ns = sat_add_u64(host->engine_time_ns, effective_ns);
    double dt = (double)effective_ns * 1e-9;
    uint32_t dirty_n = gsap_tick(host->engine, dt);
    host->total_frames++;

    /* Propagate any engine-level event queue drops into host->ev_dropped */
    if (host->engine->event_dropped > host->prev_engine_dropped) {
        host->ev_dropped += (host->engine->event_dropped - host->prev_engine_dropped);
        host->prev_engine_dropped = host->engine->event_dropped;
    }

    if (dirty_n > 0u) {
        const uint32_t *const dl = host->engine->dirty_list;
        uint16_t *const dm = host->engine->dirty_mask;
        uint32_t *const db = host->engine->dirty_bits;
        const uint32_t max_b = host->cfg.max_bindings;
        host_pending_slot_t *const pending = host->pending;
        uint32_t *const pending_list = host->pending_list;
        uint32_t pcount = host->pending_count;
        uint64_t frame_gen = host->change_gen + 1u;
        uint32_t wrote = 0u;
        uint32_t last_w = 0xFFFFFFFFu;
        if (pcount == 0u) {
            /* Fused clean-frame harvest + engine dirty clear (16B/slot pending, 0 touches to bindings[]) */
            for (uint32_t i = 0; i < dirty_n; i++) {
                uint32_t slot = dl[i];
                uint16_t mask = dm[slot];
                dm[slot] = 0u;
                uint32_t w = slot >> 5u;
                if (w != last_w) { db[w] = 0u; last_w = w; }
                if (slot < max_b && mask) {
                    host_pending_slot_t *p = &pending[slot];
                    if (p->live) {
                        pending_list[pcount] = slot;
                        p->pos = pcount++;
                        p->mask = mask;
                        p->write_gen = frame_gen;
                        wrote = 1u;
                    }
                }
            }
        } else {
            for (uint32_t i = 0; i < dirty_n; i++) {
                uint32_t slot = dl[i];
                uint16_t mask = dm[slot];
                dm[slot] = 0u;
                uint32_t w = slot >> 5u;
                if (w != last_w) { db[w] = 0u; last_w = w; }
                if (slot < max_b && mask) {
                    host_pending_slot_t *p = &pending[slot];
                    if (p->live) {
                        if (p->pos == GSAP_HOST_PENDING_NONE) {
                            if (pcount >= max_b) continue;
                            pending_list[pcount] = slot;
                            p->pos = pcount++;
                        }
                        p->mask |= mask;
                        p->write_gen = frame_gen;
                        wrote = 1u;
                    }
                }
            }
        }
        host->engine->dirty_count = 0u;
        host->pending_count = pcount;
        if (wrote) host->change_gen = frame_gen;
    }

    harvest_engine_events(host);

    /* Clear timeline delay flags & reclaim completed/empty/unbound fire-and-forget keyframe timelines */
    uint32_t ti = 0u;
    while (ti < host->live_tl_count) {
        uint32_t tslot = host->live_tls[ti];
        host_tl_meta_t *tm = &host->tl_meta[tslot];
        if (tm->delayed && host->engine_time_ns >= tm->start_engine_ns) {
            tm->delayed = 0u;
        }
        const gsap_timeline_t *etl = &host->engine->timelines[tslot];
        if (tm->auto_destroy &&
            (etl->state == GSAP_STATE_COMPLETED ||
             etl->first_tween == GSAP_NO_SLOT ||
             !gsap_host_binding_is_valid(host, tm->owner_binding))) {
            uint32_t cur = etl->first_tween;
            while (cur != GSAP_NO_SLOT && cur < host->max_anims) {
                uint32_t next = host->engine->tweens[cur].tl_next;
                clear_anim_delayed(host, cur);
                host->anim_meta[cur].live = 0u;
                host->anim_meta[cur].tween_h = GSAP_INVALID_HANDLE;
                cur = next;
            }
            gsap_timeline_kill(host->engine, tm->tl_h);
            remove_live_tl(host, tslot);
        } else {
            ti++;
        }
    }

    /* Advance analytical velocity-preserving springs (single branch skipped when count == 0) */
    if (host->live_spring_count > 0u) {
        double *const chans = host->engine->channels;
        const size_t stride = (size_t)host->engine->max_targets;
        uint32_t si = 0u;
        while (si < host->live_spring_count) {
            host_spring_t *sp = &host->springs[si];
            if (!gsap_host_binding_is_valid(host, sp->binding)) {
                host->live_spring_count--;
                if (si < host->live_spring_count) host->springs[si] = host->springs[host->live_spring_count];
                continue;
            }
            sp->elapsed += dt * sp->time_scale;
            bool done = (sp->elapsed >= sp->settle_dur);
            double val;
            if (done) {
                val = sp->to_val;
            } else {
                double nv = 0.0;
                gsap_spring_eval(sp->elapsed, sp->stiffness, sp->damping, sp->mass, sp->v0_norm, &nv, NULL);
                val = sp->from_val + sp->span * nv;
            }
            chans[(size_t)sp->prop_id * stride + (size_t)sp->target_id] = val;
            record_pending_dirty(host, sp->target_id, (uint16_t)(1u << sp->prop_id));
            if (sp->cb_flags & GSAP_CB_UPDATE) {
                gsap_host_event_t hev = { GSAP_INVALID_HANDLE, sp->binding, sp->view_id, sp->view_gen, GSAP_EV_UPDATE, sp->user_tag };
                push_host_event(host, &hev);
            }
            if (done) {
                if (sp->cb_flags & GSAP_CB_COMPLETE) {
                    gsap_host_event_t hev = { GSAP_INVALID_HANDLE, sp->binding, sp->view_id, sp->view_gen, GSAP_EV_COMPLETE, sp->user_tag };
                    push_host_event(host, &hev);
                }
                host->live_spring_count--;
                if (si < host->live_spring_count) host->springs[si] = host->springs[host->live_spring_count];
            } else {
                si++;
            }
        }
    }

    /* Advance smooth eased timeline scrubs (single branch skipped when count == 0) */
    if (host->active_scrub_count > 0u) {
        bool scrub_dirty = false;
        for (uint32_t i = 0u; i < host->live_tl_count; i++) {
            uint32_t tslot = host->live_tls[i];
            host_tl_meta_t *tm = &host->tl_meta[tslot];
            if (!tm->live || !tm->scrub_active) continue;
            gsap_handle_t tl_h = tm->tl_h;
            if (!tm->scrub_started) {
                tm->scrub_started = 1u;
                if (tm->scrub_cb_flags & GSAP_CB_START) {
                    emit_tl_scrub_ev(host, tl_h, GSAP_EV_START, tm->scrub_user_tag);
                }
            }
            tm->scrub_elapsed_s += dt;
            const gsap_timeline_t *etl = &host->engine->timelines[tslot];
            double tl_dur = (gsap_is_finite(etl->duration) && etl->duration > 0.0) ? etl->duration : 0.0;
            if (tm->scrub_elapsed_s >= tm->scrub_dur_s) {
                double final_t = eval_scrub_endpoint(
                    host, tm->scrub_ease_id, tm->scrub_p1, tm->scrub_p2,
                    tm->scrub_start_s, tm->scrub_end_s, tl_dur
                );
                uint16_t cb = tm->scrub_cb_flags;
                uint64_t tag = tm->scrub_user_tag;
                cancel_tl_scrub(host, tslot);
                gsap_timeline_seek(host->engine, tl_h, final_t);
                gsap_timeline_pause(host->engine, tl_h);
                scrub_dirty = true;
                if (cb & GSAP_CB_UPDATE)   emit_tl_scrub_ev(host, tl_h, GSAP_EV_UPDATE, tag);
                if (cb & GSAP_CB_COMPLETE) emit_tl_scrub_ev(host, tl_h, GSAP_EV_COMPLETE, tag);
            } else {
                double p = tm->scrub_elapsed_s / tm->scrub_dur_s;
                double r = gsap_ease_eval(&host->engine->eases, tm->scrub_ease_id, p, tm->scrub_p1, tm->scrub_p2);
                double cur_t = tm->scrub_start_s + (tm->scrub_end_s - tm->scrub_start_s) * r;
                if (!gsap_is_finite(cur_t) || cur_t < 0.0) cur_t = 0.0;
                if (cur_t > tl_dur) cur_t = tl_dur;
                gsap_timeline_seek(host->engine, tl_h, cur_t);
                gsap_timeline_pause(host->engine, tl_h);
                scrub_dirty = true;
                if (tm->scrub_cb_flags & GSAP_CB_UPDATE) {
                    emit_tl_scrub_ev(host, tl_h, GSAP_EV_UPDATE, tm->scrub_user_tag);
                }
            }
        }
        if (scrub_dirty) harvest_engine_dirty(host);
        if (scrub_dirty || host->engine->event_count > 0u) harvest_engine_events(host);
    }

    /* O(1) skip when every tracked live anim is still active and none are delayed;
     * otherwise sweep O(live_anim_count) so event overflows & delay transitions never leak! */
    if (host->live_anim_count != host->engine->active_count || host->delayed_anim_count > 0u) {
        sweep_inactive_anims(host);
    }

    if (host->engine->dirty_count > 0u) {
        gsap_clear_frame_buffers(host->engine);
    }
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_sample_binding(
    const gsap_host_t *host,
    gsap_binding_t binding,
    double out_values[GSAP_PROP_COUNT]
) {
    const host_binding_slot_t *b = resolve_binding_const(host, binding);
    if (!b) return GSAP_STATUS_STALE_HANDLE;
    if (!out_values) return GSAP_STATUS_INVALID_ARG;
    const double *channels = host->engine->channels;
    const size_t stride = (size_t)host->engine->max_targets;
    const size_t slot = (size_t)b->target_id;
    for (uint32_t p = 0; p < GSAP_PROP_COUNT; p++) {
        out_values[p] = channels[(size_t)p * stride + slot];
    }
    return GSAP_STATUS_OK;
}

static int host_tl_is_driven(const gsap_host_t *host, uint32_t tslot) {
    if (!host || tslot == 0u || tslot >= host->max_timelines) return 0;
    uint32_t cur_anc = tslot;
    uint32_t steps = 0u;
    int paused_below = 0;
    while (steps < host->max_timelines) {
        const gsap_timeline_t *at = &host->engine->timelines[cur_anc];
        if (at->state == GSAP_STATE_FREE) return 0;
        if (host->tl_meta[cur_anc].scrub_active) {
            return (!paused_below && at->duration > 0.0) ? 1 : 0;
        }
        if (at->state == GSAP_STATE_PAUSED) {
            paused_below = 1;
        }
        if (at->parent_slot == 0u || at->parent_slot == GSAP_NO_SLOT || at->parent_slot >= host->max_timelines) {
            break;
        }
        uint32_t p = at->parent_slot;
        if (host->engine->timelines[p].state == GSAP_STATE_FREE ||
            host->engine->timelines[p].gen != at->parent_gen) {
            break;
        }
        cur_anc = p;
        steps++;
    }
    const gsap_timeline_t *rtl = &host->engine->timelines[cur_anc];
    return (!paused_below && rtl->state == GSAP_STATE_ACTIVE && rtl->duration > 0.0) ? 1 : 0;
}

gsap_status_t gsap_host_get_binding_state(
    const gsap_host_t *host,
    gsap_binding_t binding,
    gsap_host_binding_state_t *out_state
) {
    if (!host || !out_state) return GSAP_STATUS_INVALID_ARG;
    if (out_state->struct_size != 0u && out_state->struct_size != (uint32_t)sizeof(gsap_host_binding_state_t)) {
        return GSAP_STATUS_ABI_MISMATCH;
    }
    const host_binding_slot_t *b = resolve_binding_const(host, binding);
    if (!b) return GSAP_STATUS_STALE_HANDLE;

    memset(out_state, 0, sizeof(*out_state));
    out_state->struct_size = (uint32_t)sizeof(gsap_host_binding_state_t);
    out_state->view_id = b->view_id;
    out_state->view_gen = b->view_gen;

    const double *channels = host->engine->channels;
    const size_t stride = (size_t)host->engine->max_targets;
    const size_t slot = (size_t)b->target_id;
    for (uint32_t p = 0u; p < GSAP_PROP_COUNT; p++) {
        out_state->values[p] = channels[(size_t)p * stride + slot];
    }

    if (b->target_id < host->cfg.max_bindings && host->pending[b->target_id].live) {
        out_state->pending_prop_mask = host->pending[b->target_id].mask;
        out_state->damage_flags = classify_damage(out_state->pending_prop_mask);
    }

    uint32_t active_anims = 0u;
    for (uint32_t i = 0u; i < host->live_anim_count; i++) {
        uint32_t aslot = host->live_anims[i];
        if (aslot >= host->max_anims) continue;
        const host_anim_meta_t *m = &host->anim_meta[aslot];
        if (m->live == 1u && m->binding == binding &&
            host->engine->tweens[aslot].state == GSAP_STATE_ACTIVE) {
            active_anims++;
        }
    }

    for (uint32_t i = 0u; i < host->live_tl_count; i++) {
        uint32_t tslot = host->live_tls[i];
        if (tslot == 0u || tslot >= host->max_timelines) continue;
        const gsap_timeline_t *etl = &host->engine->timelines[tslot];
        if (etl->state == GSAP_STATE_FREE || etl->first_tween == GSAP_NO_SLOT) continue;
        if (!host_tl_is_driven(host, tslot)) continue;
        uint32_t cur = etl->first_tween;
        uint32_t guard = 0u;
        while (cur != GSAP_NO_SLOT && cur < host->max_anims && guard < host->max_anims) {
            const host_anim_meta_t *m = &host->anim_meta[cur];
            if (m->live == 2u && m->binding == binding &&
                host->engine->tweens[cur].state != GSAP_STATE_FREE) {
                active_anims++;
            }
            cur = host->engine->tweens[cur].tl_next;
            guard++;
        }
    }

    uint32_t active_springs = 0u;
    uint16_t spring_mask = 0u;
    for (uint32_t j = 0u; j < host->live_spring_count; j++) {
        const host_spring_t *sp = &host->springs[j];
        if (sp->binding == binding && sp->prop_id < GSAP_PROP_COUNT) {
            double nv = 0.0, ndv = 0.0;
            gsap_spring_eval(sp->elapsed, sp->stiffness, sp->damping, sp->mass, sp->v0_norm, &nv, &ndv);
            out_state->spring_velocities[sp->prop_id] = sp->span * ndv * sp->time_scale;
            spring_mask |= (uint16_t)(1u << sp->prop_id);
            active_springs++;
        }
    }

    out_state->active_anim_count = active_anims;
    out_state->active_spring_count = active_springs;
    out_state->active_spring_mask = spring_mask;
    out_state->is_animating = (active_anims > 0u || active_springs > 0u) ? 1u : 0u;
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_get_binding_states(
    const gsap_host_t *host,
    const gsap_binding_t *bindings,
    uint32_t count,
    gsap_host_binding_state_t *out_states,
    uint32_t *out_valid_count
) {
    if (out_valid_count) *out_valid_count = 0u;
    if (!host) return GSAP_STATUS_INVALID_ARG;
    if (count == 0u) return GSAP_STATUS_OK;
    if (!bindings || !out_states) return GSAP_STATUS_INVALID_ARG;

    /* Pre-validate struct_size across the entire output span atomically */
    for (uint32_t i = 0u; i < count; i++) {
        if (out_states[i].struct_size != 0u &&
            out_states[i].struct_size != (uint32_t)sizeof(gsap_host_binding_state_t)) {
            return GSAP_STATUS_ABI_MISMATCH;
        }
    }

    uint32_t valid = 0u;
    for (uint32_t i = 0u; i < count; i++) {
        gsap_status_t st = gsap_host_get_binding_state(host, bindings[i], &out_states[i]);
        if (st == GSAP_STATUS_OK) {
            valid++;
        } else {
            memset(&out_states[i], 0, sizeof(out_states[i]));
        }
    }
    if (out_valid_count) *out_valid_count = valid;
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_set_binding_values(
    gsap_host_t *host,
    gsap_binding_t binding,
    const uint32_t *prop_ids,
    const double *vals,
    uint32_t prop_count,
    uint32_t overwrite
) {
    if (!host || !prop_ids || !vals || prop_count == 0u || prop_count > GSAP_PROP_COUNT) {
        return GSAP_STATUS_INVALID_ARG;
    }
    if (overwrite != GSAP_OVERWRITE_NONE &&
        overwrite != GSAP_OVERWRITE_AUTO &&
        overwrite != GSAP_OVERWRITE_ALL) {
        return GSAP_STATUS_INVALID_ARG;
    }
    host_binding_slot_t *b = resolve_binding(host, binding);
    if (!b) return GSAP_STATUS_STALE_HANDLE;

    /* Atomic pre-validation BEFORE mutating any channel or killing competing animations */
    uint16_t mask = 0u;
    for (uint32_t i = 0u; i < prop_count; i++) {
        if (prop_ids[i] >= GSAP_PROP_COUNT) return GSAP_STATUS_INVALID_ARG;
        if (!gsap_is_finite(vals[i])) return GSAP_STATUS_INVALID_ARG;
        uint16_t bit = (uint16_t)(1u << prop_ids[i]);
        if (mask & bit) return GSAP_STATUS_INVALID_ARG;
        mask |= bit;
    }

    if (overwrite != GSAP_OVERWRITE_NONE) {
        uint16_t kill_mask = (overwrite == GSAP_OVERWRITE_ALL) ? 0xFFFFu : mask;
        uint32_t cur = host->engine->target_tween_head[b->target_id];
        uint32_t guard = 0u;
        while (cur != GSAP_NO_SLOT && cur < host->max_anims && guard < host->max_anims) {
            uint32_t next = host->engine->tweens[cur].next_on_target;
            const gsap_tween_t *tw = &host->engine->tweens[cur];
            int should_touch = 0;
            if (tw->state != GSAP_STATE_FREE) {
                if (overwrite == GSAP_OVERWRITE_ALL) {
                    should_touch = 1;
                } else if (tw->prop_mask & kill_mask) {
                    /* Audit #17 C-1: OVERWRITE_AUTO only strips active standalone tweens or driven timeline children */
                    if (tw->timeline_slot == 0u) {
                        should_touch = (tw->state == GSAP_STATE_ACTIVE);
                    } else {
                        should_touch = host_tl_is_driven(host, tw->timeline_slot);
                    }
                }
            }
            if (should_touch) {
                gsap_handle_t kh = gsap_v_pack_handle(cur, tw->gen);
                int killed = (kill_mask == 0xFFFFu)
                    ? (gsap_tween_kill(host->engine, kh), 1)
                    : gsap_tween_strip_props(host->engine, kh, kill_mask);
                if (killed) {
                    if (host->anim_meta[cur].live == 1u) remove_live_anim(host, cur);
                    else if (host->anim_meta[cur].live == 2u) {
                        clear_anim_delayed(host, cur);
                        host->anim_meta[cur].live = 0u;
                        host->anim_meta[cur].tween_h = GSAP_INVALID_HANDLE;
                    }
                }
            }
            cur = next;
            guard++;
        }
        if (host->live_spring_count > 0u) {
            remove_springs_for_binding(host, binding, kill_mask);
        }
        sweep_inactive_anims(host);
        if (host->live_tl_count > 0u) sweep_auto_destroy_tls(host);
    }

    double *channels = host->engine->channels;
    const size_t stride = (size_t)host->engine->max_targets;
    const size_t slot = (size_t)b->target_id;
    for (uint32_t i = 0u; i < prop_count; i++) {
        channels[(size_t)prop_ids[i] * stride + slot] = vals[i];
    }

    record_pending_dirty(host, b->target_id, mask);
    maybe_notify_wake(host);
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_read_changes(gsap_host_t *host, gsap_change_span_t *out_span) {
    if (!host || !out_span) return GSAP_STATUS_INVALID_ARG;
    uint32_t out_n = 0u;
    const uint32_t max_b = host->cfg.max_bindings;
    uint32_t limit = host->pending_count;
    if (limit > max_b) limit = max_b;
    const double *const channels = host->engine->channels;
    const size_t stride = (size_t)host->engine->max_targets;
    const double *const ch_x = channels + (size_t)GSAP_PROP_X * stride;
    const double *const ch_y = channels + (size_t)GSAP_PROP_Y * stride;
    const double *const ch_op = channels + (size_t)GSAP_PROP_OPACITY * stride;
    const uint32_t *const pending_list = host->pending_list;
    const host_pending_slot_t *const pending = host->pending;
    const host_binding_slot_t *const bindings = host->bindings;
    gsap_host_change_t *const changes = host->changes;
    const uint16_t COMPOSITOR_XYO = (uint16_t)((1u << GSAP_PROP_X) | (1u << GSAP_PROP_Y) | (1u << GSAP_PROP_OPACITY));

    for (uint32_t i = 0; i < limit && out_n < max_b; i++) {
        uint32_t slot = pending_list[i];
        if (slot >= max_b) continue;
        const host_pending_slot_t *ps = &pending[slot];
        uint16_t mask = ps->mask;
        if (!mask || !ps->live) continue;
        const host_binding_slot_t *b = &bindings[slot];
        gsap_host_change_t *c = &changes[out_n++];
        uint16_t prev_mask = c->prop_mask;
        if (prev_mask != mask) {
            uint32_t stale = (uint32_t)prev_mask & ~(uint32_t)mask;
            while (stale) {
                uint32_t p = host_ctz32(stale);
                stale &= (stale - 1u);
                c->values[p] = 0.0;
            }
            c->prop_mask = mask;
        }
        c->view_id = b->view_id;
        c->view_gen = b->view_gen;
        c->binding = pack_binding(slot, b->gen);
        if (mask == COMPOSITOR_XYO) {
            c->damage_flags = GSAP_DAMAGE_COMPOSITE;
            c->values[GSAP_PROP_X] = ch_x[slot];
            c->values[GSAP_PROP_Y] = ch_y[slot];
            c->values[GSAP_PROP_OPACITY] = ch_op[slot];
        } else {
            c->damage_flags = classify_damage(mask);
            uint32_t m = mask;
            while (m) {
                uint32_t p = host_ctz32(m);
                m &= (m - 1u);
                c->values[p] = channels[(size_t)p * stride + (size_t)slot];
            }
        }
    }
    host->change_count = out_n;
    out_span->items = changes;
    out_span->count = out_n;
    out_span->_pad = 0u;
    out_span->change_gen = host->change_gen;
    return GSAP_STATUS_OK;
}

gsap_status_t gsap_host_acknowledge(gsap_host_t *host, uint64_t change_gen) {
    if (!host) return GSAP_STATUS_INVALID_ARG;
    if (change_gen > host->change_gen) return GSAP_STATUS_INVALID_ARG;
    if (change_gen > host->acked_gen) host->acked_gen = change_gen;

    /* Fast path: acknowledging the latest generation clears all pending slots in 16B/slot */
    if (change_gen == host->change_gen) {
        uint32_t n = host->pending_count;
        const uint32_t *const plist = host->pending_list;
        host_pending_slot_t *const pending = host->pending;
        for (uint32_t i = 0; i < n; i++) {
            host_pending_slot_t *p = &pending[plist[i]];
            p->mask = 0u;
            p->write_gen = 0u;
            p->pos = GSAP_HOST_PENDING_NONE;
        }
        host->pending_count = 0u;
        return GSAP_STATUS_OK;
    }

    /* Selectively clear ONLY slots whose last write_gen <= change_gen;
     * preserve any slot written AFTER change_gen (mid-dispatch writes) without re-emitting applied slots! */
    uint32_t i = 0u;
    while (i < host->pending_count) {
        uint32_t slot = host->pending_list[i];
        if (host->pending[slot].write_gen <= change_gen) {
            remove_pending_dirty(host, slot);
        } else {
            i++;
        }
    }
    return GSAP_STATUS_OK;
}

gsap_wake_t gsap_host_next_wake(const gsap_host_t *host) {
    gsap_wake_t w;
    w.kind = GSAP_WAKE_IDLE;
    w._pad = 0u;
    w.deadline_ns = 0u;
    if (!host || host->paused) return w;
    if (host->live_spring_count > 0u || host->active_scrub_count > 0u) {
        w.kind = GSAP_WAKE_IMMEDIATE;
        w.deadline_ns = host->last_clock_ns;
        return w;
    }
    if (host->live_anim_count == 0u && host->live_tl_count == 0u) return w;

    /* O(1) steady-state fast path when all live anims are active and at least one is non-delayed */
    if (host->live_anim_count > 0u &&
        host->live_anim_count == host->engine->active_count &&
        host->live_anim_count > host->delayed_anim_count) {
        w.kind = GSAP_WAKE_IMMEDIATE;
        w.deadline_ns = host->last_clock_ns;
        return w;
    }

    bool has_delayed = false;
    uint64_t earliest_rem = UINT64_MAX;
    for (uint32_t i = 0; i < host->live_anim_count; i++) {
        uint32_t slot = host->live_anims[i];
        const host_anim_meta_t *m = &host->anim_meta[slot];
        if (!m->live) continue;
        if (!host_tween_is_active_fast(host->engine, m->tween_h)) continue;
        if (host->engine->tweens[slot].state == GSAP_STATE_PAUSED) continue;
        if (!m->delayed || m->start_engine_ns <= host->engine_time_ns) {
            w.kind = GSAP_WAKE_IMMEDIATE;
            w.deadline_ns = host->last_clock_ns;
            return w;
        }
        has_delayed = true;
        uint64_t rem = m->start_engine_ns - host->engine_time_ns;
        if (rem < earliest_rem) earliest_rem = rem;
    }

    for (uint32_t i = 0; i < host->live_tl_count; i++) {
        uint32_t tslot = host->live_tls[i];
        const host_tl_meta_t *tm = &host->tl_meta[tslot];
        if (!tm->live) continue;
        const gsap_timeline_t *etl = &host->engine->timelines[tslot];
        if (etl->state != GSAP_STATE_ACTIVE || etl->parent_slot != 0u || etl->duration <= 0.0) continue;
        if (!tm->delayed || tm->start_engine_ns <= host->engine_time_ns) {
            w.kind = GSAP_WAKE_IMMEDIATE;
            w.deadline_ns = host->last_clock_ns;
            return w;
        }
        has_delayed = true;
        uint64_t rem = tm->start_engine_ns - host->engine_time_ns;
        if (rem < earliest_rem) earliest_rem = rem;
    }

    if (has_delayed) {
        w.kind = GSAP_WAKE_AT_DEADLINE;
        w.deadline_ns = sat_add_u64(host->last_clock_ns, earliest_rem);
    }
    return w;
}

uint32_t gsap_host_drain_events(gsap_host_t *host, gsap_host_event_fn fn, void *user_ctx) {
    if (!host || host->draining || host->ev_count == 0u) return 0u;
    host->draining = true;
    uint32_t n = host->ev_count;
    memcpy(host->ev_snap, host->ev_queue, (size_t)n * sizeof(gsap_host_event_t));
    host->ev_count = 0u;
    uint32_t delivered = 0u;
    if (fn) {
        for (uint32_t i = 0; i < n; i++) {
            /* Do NOT deliver queued events to a binding already unbound (or timeline destroyed) by an earlier callback */
            if (host->ev_snap[i].binding != GSAP_INVALID_HANDLE) {
                if (!gsap_host_binding_is_valid(host, host->ev_snap[i].binding)) continue;
            } else {
                if (!host_tl_is_live(host, host->ev_snap[i].anim)) continue;
            }
            fn(user_ctx, &host->ev_snap[i]);
            delivered++;
        }
    } else {
        delivered = n;
    }
    host->draining = false;
    return delivered;
}

void gsap_host_get_stats(const gsap_host_t *host, gsap_host_stats_t *out_stats) {
    if (!host || !out_stats) return;
    uint32_t active = host->live_spring_count + host->active_scrub_count, delayed = 0u;
    for (uint32_t i = 0; i < host->live_anim_count; i++) {
        uint32_t slot = host->live_anims[i];
        const host_anim_meta_t *m = &host->anim_meta[slot];
        if (!m->live || !host_tween_is_active_fast(host->engine, m->tween_h)) continue;
        if (host->engine->tweens[slot].state == GSAP_STATE_PAUSED) continue;
        if (m->delayed && m->start_engine_ns > host->engine_time_ns) delayed++;
        else active++;
    }
    for (uint32_t i = 0; i < host->live_tl_count; i++) {
        uint32_t tslot = host->live_tls[i];
        const host_tl_meta_t *tm = &host->tl_meta[tslot];
        if (!tm->live) continue;
        const gsap_timeline_t *etl = &host->engine->timelines[tslot];
        if (etl->state != GSAP_STATE_ACTIVE || etl->parent_slot != 0u || etl->duration <= 0.0) continue;
        if (tm->delayed && tm->start_engine_ns > host->engine_time_ns) delayed++;
        else active++;
    }
    out_stats->live_bindings = host->live_bindings;
    out_stats->active_anims = active;
    out_stats->delayed_anims = delayed;
    out_stats->pending_changes = host->pending_count;
    out_stats->pending_events = host->ev_count;
    out_stats->dropped_events = host->ev_dropped;
    out_stats->total_frames = host->total_frames;
    out_stats->last_clock_ns = host->last_clock_ns;
    out_stats->arena_bytes = host->owned_bytes;
}
