#define _POSIX_C_SOURCE 199309L
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include "gsap.h"

static double now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec * 1e-6;
}

static void run_bulk(uint32_t N, uint32_t frames, uint32_t ease_id, const char *ease_name) {
    size_t bytes = gsap_engine_required_bytes(N + 16, N + 16, 16, 64);
    void *mem = malloc(bytes);
    gsap_engine_t *e = gsap_engine_init(mem, bytes, N + 16, N + 16, 16, 64);

    uint32_t first = gsap_targets_create_bulk(e, N);
    uint32_t pids[4] = { GSAP_PROP_X, GSAP_PROP_Y, GSAP_PROP_ROTATION, GSAP_PROP_SCALE_X };
    double vals[4]   = { 800.0, 600.0, 360.0, 2.0 };

    double t0 = now_ms();
    gsap_to_bulk(e, first, N, pids, vals, 4, (double)frames / 60.0, 0.0, ease_id, 0, 0, 0, 0, 0, NULL);
    double create_ms = now_ms() - t0;

    double dt = 1.0 / 60.0;
    gsap_set_track_dirty(e, 0);
    double t1 = now_ms();
    for (uint32_t f = 0; f < frames; f++) {
        gsap_tick(e, dt);
    }
    double tick_ms = now_ms() - t1;
    double checksum = gsap_target_get(e, 0, GSAP_PROP_X) + gsap_target_get(e, N - 1, GSAP_PROP_ROTATION);

    printf("[Native C11 -O3 | %6u targets x %u frames | %-11s] create=%6.2f ms | tick=%6.2f ms | total=%6.2f ms (%.3f ms/f) | chk=%.4f\n",
           N, frames, ease_name, create_ms, tick_ms, create_ms + tick_ms, tick_ms / frames, checksum);
    free(mem);
}

int main(void) {
    run_bulk(1000, 120, GSAP_EASE_POWER2_OUT, "power2.out");
    run_bulk(10000, 120, GSAP_EASE_POWER2_OUT, "power2.out");
    run_bulk(50000, 120, GSAP_EASE_POWER2_OUT, "power2.out");
    run_bulk(50000, 120, GSAP_EASE_ELASTIC_OUT, "elastic.out");
    return 0;
}
