// Example 03: Zero-Copy Bulk SoA Engine & 20,000-Target 2D Grid Stagger (SIMD128)
// Run: node examples/03-bulk-soa-2d-stagger.mjs

import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { createFullGsap } from "../js/all.js";

const ROWS = 100;
const COLS = 200;
const COUNT = ROWS * COLS; // 20,000 simultaneous targets

const wasmBytes = await readFile(new URL("../dist/gsap-simd.wasm", import.meta.url));
const gsap = await createFullGsap(wasmBytes, { maxTargets: COUNT + 16, maxTweens: 64 });

console.log(`=== 03. Zero-Copy SoA Bulk Engine (${ROWS}x${COLS} = ${COUNT.toLocaleString()} targets) ===\n`);

// Allocate 20,000 SoA targets directly inside WASM linear memory
const group = gsap.createTargetGroup(COUNT);

const t0 = performance.now();

// Single WASM call schedules all 20,000 targets with 2D Euclidean radial stagger from center!
group.to({
    x: 500,
    y: 300,
    scaleX: 1.5,
    rotation: 360,
    duration: 1.0,
    ease: "elastic.out(1, 0.3)",
    stagger: {
        amount: 1.0,
        from: "center",
        grid: [ROWS, COLS],
        ease: "power2.out",
    },
});

const FRAMES = 120; // 2 seconds @ 60fps
const dt = 1 / 60;
const midSamples = {};

for (let f = 1; f <= FRAMES; f++) {
    gsap.tick(dt);
    if (f === 60) {
        // Direct zero-copy Float64Array views into WASM memory (no JS allocation!)
        const centerIdx = Math.floor(ROWS / 2) * COLS + Math.floor(COLS / 2);
        const cornerIdx = 0;
        midSamples.center = { x: group.x[centerIdx], rot: group.rotation[centerIdx] };
        midSamples.corner = { x: group.x[cornerIdx], rot: group.rotation[cornerIdx] };
    }
}

const elapsedMs = performance.now() - t0;
const centerIdx = Math.floor(ROWS / 2) * COLS + Math.floor(COLS / 2);

console.log(`Simulated ${COUNT.toLocaleString()} targets × 4 channels × ${FRAMES} frames in ${elapsedMs.toFixed(2)} ms`);
console.log(`Per-frame tick budget:  ${(elapsedMs / FRAMES).toFixed(3)} ms/frame (${(1000 / (elapsedMs / FRAMES)).toFixed(0)} FPS theoretical)`);
console.log(`Mid-wave @ 1.0s:        center(x=${midSamples.center.x.toFixed(1)}, rot=${midSamples.center.rot.toFixed(1)}°) vs corner(x=${midSamples.corner.x.toFixed(1)}, rot=${midSamples.corner.rot.toFixed(1)}°)`);
console.log(`End-state @ 2.0s:       center(x=${group.x[centerIdx].toFixed(2)}, scaleX=${group.scaleX[centerIdx].toFixed(2)}), corner(x=${group.x[0].toFixed(2)}, rot=${group.rotation[0].toFixed(1)}°)`);
