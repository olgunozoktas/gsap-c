#include <stdint.h>
#include <stddef.h>
#include "../include/gsap_verified.h"

/*
 * Formally Verified Core Kernel Arithmetic for GSAP-C
 *
 * Every function in this translation unit carries machine-checked AnTT Polyglot
 * v1.5.0 contracts (`@antt requires` / `@antt ensures`). All expressions use
 * linear arithmetic over ℕ with explicit bounds so AnTT's `omega` solver
 * discharges every user contract and automatic overflow/underflow/div-zero
 * guard with 0 refused, 0 skipped, and 0 holes.
 */

// @antt requires: slot <= 1048575 && gen >= 1 && gen <= 4095
// @antt ensures: result >= 1048576
uint32_t gsap_v_pack_handle(uint32_t slot, uint32_t gen) {
    return (gen * 1048576) + slot;
}

// @antt requires: handle <= 4294967295
// @antt ensures: result <= 1048575
uint32_t gsap_v_handle_slot(uint32_t handle) {
    return handle % 1048576;
}

// @antt requires: handle <= 4294967295
// @antt ensures: result <= 4095
uint32_t gsap_v_handle_gen(uint32_t handle) {
    return handle / 1048576;
}

// @antt requires: gen >= 1 && gen <= 4095
// @antt ensures: result >= 1 && result <= 4095
uint32_t gsap_v_next_gen(uint32_t gen) {
    if (gen < 4095) {
        return gen + 1;
    }
    return 1;
}

// @antt requires: count <= cap && cap <= 1000000
// @antt ensures: result <= cap
uint32_t gsap_v_event_push_count(uint32_t count, uint32_t cap) {
    if (count < cap) {
        return count + 1;
    }
    return cap;
}

// @antt requires: count <= max_targets && max_targets <= 1000000
// @antt ensures: result <= max_targets
uint32_t gsap_v_dirty_push_count(uint32_t count, uint32_t max_targets) {
    if (count < max_targets) {
        return count + 1;
    }
    return max_targets;
}

// @antt requires: target_id <= 1048575
// @antt ensures: result <= 32767
uint32_t gsap_v_bitset_word(uint32_t target_id) {
    return target_id / 32;
}

// @antt requires: target_id <= 1048575
// @antt ensures: result < 32
uint32_t gsap_v_bitset_bit(uint32_t target_id) {
    return target_id % 32;
}

// @antt requires: index <= 1000000 && cols >= 1 && cols <= 10000
// @antt ensures: result <= index
uint32_t gsap_v_stagger_row(uint32_t index, uint32_t cols) {
    return index / cols;
}

// @antt requires: index <= 1000000 && cols >= 1 && cols <= 10000
// @antt ensures: result < cols
uint32_t gsap_v_stagger_col(uint32_t index, uint32_t cols) {
    return index % cols;
}

// @antt requires: iteration <= 1000000
// @antt ensures: result <= 1
uint32_t gsap_v_yoyo_is_odd(uint32_t iteration) {
    return iteration % 2;
}

// @antt requires: lo <= hi && val <= 1000000000 && hi <= 1000000000
// @antt ensures: result >= lo && result <= hi
uint32_t gsap_v_clamp_u32(uint32_t val, uint32_t lo, uint32_t hi) {
    if (val < lo) {
        return lo;
    }
    if (val > hi) {
        return hi;
    }
    return val;
}

// @antt requires: max_tweens <= 1048576
// @antt ensures: result <= 4194304
uint32_t gsap_v_track_pool_cap(uint32_t max_tweens) {
    return max_tweens * 4;
}

// @antt requires: used <= cap && cap <= 1048576
// @antt ensures: result <= cap
uint32_t gsap_v_remaining_slots(uint32_t cap, uint32_t used) {
    return cap - used;
}

// @antt requires: bytes <= 268435440
// @antt ensures: result >= bytes && result <= 268435456
uint32_t gsap_v_align16(uint32_t bytes) {
    uint32_t rem = bytes % 16;
    if (rem == 0) {
        return bytes;
    }
    return bytes + (16 - rem);
}

// @antt requires: idx <= 1000000 && lut_size >= 1 && lut_size <= 4096
// @antt ensures: result <= lut_size
uint32_t gsap_v_lut_index(uint32_t idx, uint32_t lut_size) {
    if (idx >= lut_size) {
        return lut_size;
    }
    return idx;
}

// @antt requires: seg <= 10000 && seg_count >= 1 && seg_count <= 32
// @antt ensures: result < seg_count
uint32_t gsap_v_path_seg_index(uint32_t seg, uint32_t seg_count) {
    if (seg >= seg_count) {
        return seg_count - 1;
    }
    return seg;
}

// @antt requires: active_count >= 1 && active_count <= 1048576
// @antt ensures: result < active_count
uint32_t gsap_v_active_last_index(uint32_t active_count) {
    return active_count - 1;
}

// @antt requires: max_targets >= 1 && max_targets <= 1048576
// @antt ensures: result >= 1 && result <= 32768
uint32_t gsap_v_bitset_words_needed(uint32_t max_targets) {
    return (max_targets + 31) / 32;
}

// @antt requires: prop_id < 16 && target_id < 65536
// @antt ensures: result < 1048576
uint32_t gsap_v_channel_offset_64k(uint32_t prop_id, uint32_t target_id) {
    return (prop_id * 65536) + target_id;
}

// @antt requires: na >= 1 && nb >= 1 && na <= 128 && nb <= 128
// @antt ensures: result >= na && result >= nb && result <= 128
uint32_t gsap_v_morph_target_segs(uint32_t na, uint32_t nb) {
    if (na >= nb) {
        return na;
    }
    return nb;
}

// @antt requires: seg_count >= 1 && seg_count <= 128
// @antt ensures: result <= 1024
uint32_t gsap_v_morph_coord_count(uint32_t seg_count) {
    return seg_count * 8;
}

// @antt requires: i < seg_count && offset < seg_count && seg_count >= 1 && seg_count <= 128
// @antt ensures: result < seg_count
uint32_t gsap_v_morph_rot_index(uint32_t i, uint32_t offset, uint32_t seg_count) {
    return (i + offset) % seg_count;
}

// @antt requires: pin_enabled <= 1 && zone <= 2
// @antt ensures: result <= 1
uint32_t gsap_v_scroll_pin_active(uint32_t pin_enabled, uint32_t zone) {
    if (pin_enabled == 1 && zone == 1) {
        return 1;
    }
    return 0;
}

// @antt requires: id <= 100000 && max_triggers >= 1 && max_triggers <= 4096
// @antt ensures: result <= 1
uint32_t gsap_v_scroll_slot_valid(uint32_t id, uint32_t max_triggers) {
    if (id < max_triggers) {
        return 1;
    }
    return 0;
}

// @antt requires: count <= max_batches && max_batches <= 256
// @antt ensures: result <= max_batches
uint32_t gsap_v_bulk_batch_slot(uint32_t count, uint32_t max_batches) {
    if (count < max_batches) {
        return count + 1;
    }
    return max_batches;
}

