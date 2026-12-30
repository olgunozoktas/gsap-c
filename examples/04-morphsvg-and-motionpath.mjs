// Example 04: MorphSVG (SIMD128 + C/WASM ASCII), DrawSVG, MotionPath & Physics2D/Inertia
// Run: node examples/04-morphsvg-and-motionpath.mjs

import { readFile } from "node:fs/promises";
import { createFullGsap } from "../js/all.js";

const wasmBytes = await readFile(new URL("../dist/gsap-simd.wasm", import.meta.url));
const gsap = await createFullGsap(wasmBytes, { maxTargets: 128, maxTweens: 256 });

console.log("=== 04. MorphSVG, DrawSVG, MotionPath & Physics ===\n");

// 1. MorphSVGPlugin: morphing a Triangle into a Star with automatic point alignment
const triangle = "M50,10 L90,90 L10,90 Z";
const star = "M50,5 L61,38 L95,38 L68,59 L79,92 L50,72 L21,92 L32,59 L5,38 L39,38 Z";

const morph = gsap.morphSVG.create(triangle, star, { autoAlign: true });
console.log(`[MorphSVG] aligned segments=${morph.segCount}, closed=${morph.closed}`);
for (const ratio of [0, 0.5, 1]) {
    const d = morph.toPathString(ratio);
    console.log(`  ratio=${ratio.toFixed(1)} -> ${d.slice(0, 78)}... (${d.length} chars)`);
}

// 2. DrawSVGPlugin: compute stroke-dasharray and stroke-dashoffset in C/WASM
const strokeLen = 400;
for (const spec of ["0% 25%", "25% 75%", "0% 100%"]) {
    const res = gsap.drawSVG.apply(null, spec, strokeLen);
    console.log(
        `[DrawSVG ${spec.padEnd(8)}] dashLength=${res.dashLength.toFixed(1)}, gap=${res.gapLength.toFixed(1)}, offset=${res.dashOffset.toFixed(1)}`
    );
}

// 3. MotionPath with uniform arc-length LUT & autoRotate
const pathId = gsap.registerMotionPath([
    // Cubic Bézier segment 1: (0, 200) -> (200, 200) arching upward
    [0, 200, 60, 20, 140, 20, 200, 200],
    // Cubic Bézier segment 2: (200, 200) -> (400, 200) dipping downward
    [200, 200, 260, 380, 340, 380, 400, 200],
]);

const rocket = { x: 0, y: 200, rotation: 0 };
gsap.to(rocket, {
    duration: 1.0,
    ease: "none",
    motionPath: { pathId, autoRotate: true },
});

console.log("\n[MotionPath + autoRotate]");
for (const t of [0.25, 0.5, 0.75, 1.0]) {
    gsap.tick(0.25);
    console.log(
        `  t=${t.toFixed(2)}s -> x=${rocket.x.toFixed(1)}, y=${rocket.y.toFixed(1)}, rot=${rocket.rotation.toFixed(1)}°`
    );
}

// 4. Physics2D (exact 30Hz geometric damping + gravity) & InertiaPlugin (flick decay)
const projectile = { x: 0, y: 0 };
gsap.to(projectile, {
    duration: 1.0,
    physics2D: { velocity: 450, angle: -45, gravity: 600, friction: 0.05 },
});
gsap.tick(0.5);
const midP = { x: projectile.x, y: projectile.y };
gsap.tick(0.5);
console.log(
    `\n[Physics2D] mid=(${midP.x.toFixed(1)}, ${midP.y.toFixed(1)}), end=(${projectile.x.toFixed(1)}, ${projectile.y.toFixed(1)})`
);

const flick = gsap.inertia.plan({
    start: 0,
    velocity: 900,
    resistance: 600,
    min: 0,
    max: 1000,
    hasBounds: true,
});
console.log(
    `[Inertia]   endValue=${flick.endValue.toFixed(1)}, duration=${flick.duration.toFixed(2)}s, mid=${flick.eval(flick.duration * 0.5).toFixed(1)}`
);
