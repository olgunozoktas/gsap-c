#ifndef GSAP_VERIFIED_H
#define GSAP_VERIFIED_H

#include <stdint.h>
#include <stddef.h>

/* Formally verified C11 core index, handle, pool, bitset, ring-buffer,
 * and parity helpers checked by AnTT Polyglot v1.5.0 (`antt verify`).
 */

uint32_t gsap_v_pack_handle(uint32_t slot, uint32_t gen);
uint32_t gsap_v_handle_slot(uint32_t handle);
uint32_t gsap_v_handle_gen(uint32_t handle);
uint32_t gsap_v_next_gen(uint32_t gen);
uint32_t gsap_v_event_push_count(uint32_t count, uint32_t cap);
uint32_t gsap_v_dirty_push_count(uint32_t count, uint32_t max_targets);
uint32_t gsap_v_bitset_word(uint32_t target_id);
uint32_t gsap_v_bitset_bit(uint32_t target_id);
uint32_t gsap_v_stagger_row(uint32_t index, uint32_t cols);
uint32_t gsap_v_stagger_col(uint32_t index, uint32_t cols);
uint32_t gsap_v_yoyo_is_odd(uint32_t iteration);
uint32_t gsap_v_clamp_u32(uint32_t val, uint32_t lo, uint32_t hi);
uint32_t gsap_v_track_pool_cap(uint32_t max_tweens);
uint32_t gsap_v_remaining_slots(uint32_t cap, uint32_t used);
uint32_t gsap_v_align16(uint32_t bytes);
uint32_t gsap_v_lut_index(uint32_t idx, uint32_t lut_size);
uint32_t gsap_v_path_seg_index(uint32_t seg, uint32_t seg_count);
uint32_t gsap_v_active_last_index(uint32_t active_count);
uint32_t gsap_v_bitset_words_needed(uint32_t max_targets);
uint32_t gsap_v_channel_offset_64k(uint32_t prop_id, uint32_t target_id);
uint32_t gsap_v_morph_target_segs(uint32_t na, uint32_t nb);
uint32_t gsap_v_morph_coord_count(uint32_t seg_count);
uint32_t gsap_v_morph_rot_index(uint32_t i, uint32_t offset, uint32_t seg_count);
uint32_t gsap_v_scroll_pin_active(uint32_t pin_enabled, uint32_t zone);
uint32_t gsap_v_scroll_slot_valid(uint32_t id, uint32_t max_triggers);
uint32_t gsap_v_bulk_batch_slot(uint32_t count, uint32_t max_batches);

static inline size_t gsap_v_channel_offset(uint32_t prop_id, uint32_t max_targets, uint32_t target_id) {
    return (size_t)prop_id * (size_t)max_targets + (size_t)target_id;
}

#endif /* GSAP_VERIFIED_H */
