// Example 02: Timeline Choreography, Labels, RegisterEffect & Context Revert
// Run: node examples/02-timeline-choreography.mjs

import { readFile } from "node:fs/promises";
import { createFullGsap } from "../js/all.js";

const wasmBytes = await readFile(new URL("../dist/gsap-simd.wasm", import.meta.url));
const gsap = await createFullGsap(wasmBytes, { maxTargets: 128, maxTweens: 256 });

console.log("=== 02. Timeline Choreography, RegisterEffect & Context ===\n");

// Register a reusable effect that automatically extends TimelineHandle
gsap.registerEffect({
    name: "fadeSlide",
    defaults: { y: 40, duration: 0.6, ease: "power3.out" },
    extendTimeline: true,
    effect: (targets, cfg) =>
        gsap.fromTo(
            targets,
            { y: cfg.y, opacity: 0 },
            { y: 0, opacity: 1, duration: cfg.duration, ease: cfg.ease }
        ),
});

const hero = { y: 40, opacity: 0, scaleX: 0.9 };
const badge = { y: 20, opacity: 0 };
const cta = { scaleX: 0.8, opacity: 0 };
const events = [];

// Wrap animations inside gsap.context() for clean 1-call teardown & state restore
const ctx = gsap.context(() => {
    const tl = gsap.timeline({
        defaults: { duration: 0.5, ease: "power2.out" },
        onComplete: () => events.push("timeline:complete"),
    });

    tl.addLabel("intro", 0)
        .fadeSlide(hero, { y: 60, duration: 0.6 }, "intro")
        .to(hero, { scaleX: 1.0, duration: 0.4 }, "<0.15")
        .addLabel("accent", 0.5)
        .to(badge, { y: 0, opacity: 1 }, "accent")
        .call(() => events.push("badge:ready"), [], "accent+=0.2")
        .to(cta, { scaleX: 1.0, opacity: 1, ease: "back.out(1.7)" }, "-=0.2");

    // Step forward through the timeline
    for (let i = 1; i <= 6; i++) {
        gsap.tick(0.25);
        console.log(
            `[t=${(i * 0.25).toFixed(2)}s] hero=(y:${hero.y.toFixed(1)}, op:${hero.opacity.toFixed(2)}) ` +
            `badge=(y:${badge.y.toFixed(1)}, op:${badge.opacity.toFixed(2)}) ` +
            `cta=(s:${cta.scaleX.toFixed(2)}, op:${cta.opacity.toFixed(2)})`
        );
    }

    // Time-anchored reverse & timeScale(2)
    tl.timeScale(2).reverse();
    gsap.tick(0.4);
    console.log(`\n[reversed @ 2x for 0.4s] progress=${tl.progress().toFixed(3)}, hero.opacity=${hero.opacity.toFixed(2)}`);

    // Instant seek to label/time
    tl.seek(0.5);
    console.log(`[seek(0.5s)]             progress=${tl.progress().toFixed(3)}, badge.opacity=${badge.opacity.toFixed(2)}`);
    console.log(`[callbacks fired]        ${events.join(", ")}`);
});

// Cleanly revert all animations and restore initial property snapshots
ctx.revert();
console.log(
    `\n[after ctx.revert()]     hero=(y:${hero.y}, op:${hero.opacity}), badge=(y:${badge.y}, op:${badge.opacity})`
);
