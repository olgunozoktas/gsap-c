import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { createGsapWasm } from "../js/gsap-wasm.js";

const paths = process.argv.slice(2);
assert.equal(paths.length, 2, "Usage: node bench/bench_stagger.mjs before.wasm after.wasm");
const targets = 50_000;
const frames = 120;
const warmups = 2;
const trials = 8;
const engines = await Promise.all(paths.map(path => createGsapWasm(readFileSync(path), {
    maxTargets: targets, maxTweens: targets, maxTimelines: 16, maxEvents: 64,
})));

function run(engine) {
    engine.reset();
    const group = engine.createTargetGroup(targets);
    assert.equal(group.to({
        x: 800, y: 600, rotation: 360, scaleX: 2,
        duration: 2, ease: "power2.out", stagger: { amount: 0.5 },
    }), targets);
    const options = { syncObjects: false, syncDOM: false };
    const start = performance.now();
    for (let i = 0; i < frames; i++) engine.tick(1 / 60, options);
    return { ms: performance.now() - start, group };
}

const times = [[], []];
for (let i = 0; i < warmups + trials; i++) {
    const pair = [];
    for (const index of (i % 2 ? [1, 0] : [0, 1])) {
        pair[index] = run(engines[index]);
        if (i >= warmups) times[index].push(pair[index].ms);
    }
    // The last target is still moving. Detect a missing stagger or a no-op run.
    const [before, after] = pair.map(result => result.group);
    assert.ok(Math.abs(before.x[targets - 1] - 787.5) < 1e-8);
    for (const key of ["x", "y", "rotation", "scaleX"]) {
        assert.deepEqual(after[key], before[key], key + " channel mismatch");
    }
}

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = sorted.length / 2;
    return (sorted[mid - 1] + sorted[mid]) / 2;
}

const [beforeMs, afterMs] = times.map(median);
console.log(JSON.stringify({
    paths, targets, frames, warmups, trials, beforeMs, afterMs,
    speedup: beforeMs / afterMs, samplesMs: times,
}, null, 2));
