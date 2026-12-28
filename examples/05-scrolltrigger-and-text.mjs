// Example 05: ScrollTrigger (Scrub, Snap, Zone Callbacks), ScrambleText, TextPlugin & gsap.utils
// Run: node examples/05-scrolltrigger-and-text.mjs

import { readFile } from "node:fs/promises";
import { createFullGsap } from "../js/all.js";

const wasmBytes = await readFile(new URL("../dist/gsap-simd.wasm", import.meta.url));
const gsap = await createFullGsap(wasmBytes, { maxTargets: 128, maxTweens: 256 });

console.log("=== 05. ScrollTrigger, ScrambleText, TextPlugin & gsap.utils ===\n");

// 1. ScrollTrigger with scrubbed animation & zone transition callbacks
const section = { x: 0, opacity: 0 };
const log = [];

const tw = gsap.to(section, {
    x: 400,
    opacity: 1,
    duration: 1.0,
    ease: "none",
    scrollTrigger: {
        start: 200,
        end: 1000,
        scrub: true,
        onEnter: () => log.push("onEnter"),
        onLeave: () => log.push("onLeave"),
        onEnterBack: () => log.push("onEnterBack"),
        onLeaveBack: () => log.push("onLeaveBack"),
    },
});

for (const scrollY of [0, 400, 600, 1100, 600, 100]) {
    gsap.scrollTrigger.update(scrollY, 1 / 60);
    console.log(
        `[scrollY=${String(scrollY).padStart(4)}] active=${String(tw.scrollTrigger.isActive).padEnd(5)} dir=${String(tw.scrollTrigger.direction).padStart(2)} progress=${tw.scrollTrigger.progress.toFixed(2)} ` +
        `section=(x:${section.x.toFixed(1)}, op:${section.opacity.toFixed(2)})`
    );
}
console.log(`[ScrollTrigger events] ${log.join(" -> ")}\n`);

// 2. ScrambleTextPlugin & TextPlugin (strictly textContent, zero innerHTML)
const titleEl = { textContent: "" };
gsap.scrambleText.to(titleEl, "GSAP-C WASM SIMD128", {
    duration: 1.0,
    chars: "upperCase",
    revealDelay: 0.15,
});

console.log("[ScrambleText]");
for (const step of [0.25, 0.5, 0.75, 1.0]) {
    gsap.tick(0.25);
    console.log(`  t=${step.toFixed(2)}s -> "${titleEl.textContent}"`);
}

const statusEl = { textContent: "Initializing..." };
gsap.text.to(statusEl, "Ready at 60 FPS!", { duration: 0.6 });
gsap.tick(0.6);
console.log(`[TextPlugin]   -> "${statusEl.textContent}"\n`);

// 3. gsap.utils functional composition (pipe, clamp, mapRange, snap, wrap, interpolate)
const transformScroll = gsap.utils.pipe(
    gsap.utils.clamp(0, 1000),
    gsap.utils.mapRange(0, 1000, 0, 100),
    gsap.utils.snap(5)
);
const palette = gsap.utils.wrap(["#22c55e", "#38bdf8", "#a78bfa"]);
const lerp = gsap.utils.interpolate(10, 90);

console.log(`[utils.pipe]   scroll 437 -> ${transformScroll(437)}% (clamped, mapped, snapped to 5)`);
console.log(`[utils.wrap]   indices 0..4 -> ${[0, 1, 2, 3, 4].map(palette).join(", ")}`);
console.log(`[utils.interp] 10 -> 90 @ 0.25 = ${lerp(0.25)}`);
