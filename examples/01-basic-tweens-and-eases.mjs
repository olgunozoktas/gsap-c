// Example 01: Core Tweens, Relative/Function Values, Repeat/Yoyo, Overwrite & Custom Eases
// Run: node examples/01-basic-tweens-and-eases.mjs

import { readFile } from "node:fs/promises";
import { createFullGsap } from "../js/all.js";

const wasmBytes = await readFile(new URL("../dist/gsap-simd.wasm", import.meta.url));
const gsap = await createFullGsap(wasmBytes, { maxTargets: 128, maxTweens: 256 });

console.log("=== 01. Core Tweens, Overwrite & Custom Eases ===\n");

// 1. gsap.to(), gsap.from(), gsap.fromTo(), gsap.set()
const card = { x: 0, y: 0, opacity: 0, rotation: 0 };
gsap.to(card, { x: 240, y: 80, opacity: 1, duration: 1.0, ease: "power2.out" });

gsap.tick(0.5);
console.log(
    `[to @ 0.5s]      x=${card.x.toFixed(2)}, y=${card.y.toFixed(2)}, opacity=${card.opacity.toFixed(3)}`
);
gsap.tick(0.5);
console.log(
    `[to @ 1.0s]      x=${card.x.toFixed(2)}, y=${card.y.toFixed(2)}, opacity=${card.opacity.toFixed(3)}`
);

// 2. Relative ("+=100") and function-based values across multiple targets
const boxes = [{ x: 10 }, { x: 20 }, { x: 30 }];
gsap.to(boxes, {
    x: (i, target) => target.x + (i + 1) * 50,
    duration: 0.5,
    ease: "back.out(1.7)",
});
gsap.tick(0.5);
console.log(
    `[fn values]      boxes.x = [${boxes.map((b) => b.x.toFixed(1)).join(", ")}]`
);

// 3. Repeat + Yoyo
const pulse = { scaleX: 1 };
gsap.to(pulse, { scaleX: 1.8, duration: 0.5, repeat: 1, yoyo: true, ease: "sine.inOut" });
gsap.tick(0.5);
const peak = pulse.scaleX;
gsap.tick(0.5);
console.log(`[yoyo]           peak=${peak.toFixed(2)}, returned=${pulse.scaleX.toFixed(2)}`);

// 4. Overwrite: "auto" safely replaces conflicting x tween while preserving y
const mover = { x: 0, y: 0 };
gsap.to(mover, { x: 100, y: 200, duration: 1.0, ease: "none" });
gsap.tick(0.5); // x=50, y=100
gsap.to(mover, { x: 500, duration: 0.5, ease: "none", overwrite: "auto" });
gsap.tick(0.5); // x=500 (overwritten), y=200 (preserved)
console.log(`[overwrite:auto] x=${mover.x.toFixed(1)} (expected 500), y=${mover.y.toFixed(1)} (expected 200)`);

// 5. CustomEase (SVG cubic path), CustomBounce (+ squash), CustomWiggle, ExpoScaleEase
gsap.registerEase("snappy", "M0,0 C0.12,0.88 0.28,1 1,1");
const bounce = gsap.customBounce.create(0.7, 2.5);
const wiggle = gsap.customWiggle.create(6, "easeOut");
const zoom = gsap.expoScale.config(1, 8);

const hero = { x: 0, y: 0, scaleX: 1, rotation: 0 };
gsap.to(hero, { x: 400, duration: 1.0, ease: "snappy" });
gsap.to(hero, { y: 300, duration: 1.0, ease: bounce.ease });
gsap.to(hero, { scaleX: 8, duration: 1.0, ease: zoom });
gsap.to(hero, { rotation: 25, duration: 1.0, ease: wiggle });

let tAcc = 0;
for (const dt of [0.10, 0.25, 0.30, 0.35]) {
    gsap.tick(dt);
    tAcc += dt;
    console.log(
        `[custom @ ${tAcc.toFixed(2)}s] x=${hero.x.toFixed(1)} y=${hero.y.toFixed(1)} scaleX=${hero.scaleX.toFixed(2)} rot=${hero.rotation.toFixed(2)}°`
    );
}
