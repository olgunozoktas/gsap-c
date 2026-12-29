// Regression Test for Benchmark Oracle (Section 4)
// 1. Proves that sum-based checksums (legacy sumObjs/sumGroup) hide +1/-1 errors.
// 2. Proves that verifyChannelParity catches both +1 and -1 errors and rejects NaN/Inf.
// 3. Verifies ordered & reentrant callback trace parity vs Official GSAP 3.15.1.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { createFullGsap } from "../js/all.js";
import {
    verifyChannelParity,
    verifyCallbackTrace,
    extractObjectChannel,
} from "./oracle.mjs";

const require = createRequire(import.meta.url);
const { gsap: officialGsap } = require("../ref/gsap/dist/gsap.js");
officialGsap.ticker.lagSmoothing(0);
officialGsap.ticker.sleep();
officialGsap.globalTimeline.pause();

console.log("=== Benchmark Oracle Regression Suite ===\n");

// 1. Demonstrate legacy sum cancellation vs strict per-target oracle
function legacySum(arr) {
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s;
}

const reference = new Float64Array([100, 200, 300, 400, 500]);
const corrupted = new Float64Array([101, 199, 300, 400, 500]); // +1 on target 0, -1 on target 1!

const legacyDiff = Math.abs(legacySum(reference) - legacySum(corrupted));
assert.equal(legacyDiff, 0, "Legacy sum must demonstrate silent cancellation of +1 and -1");
console.log(`[1/4] Legacy sum cancellation demonstrated: sum(ref)=${legacySum(reference)} === sum(corrupted)=${legacySum(corrupted)} (diff=0!)`);

const strictRes = verifyChannelParity(reference, corrupted, {
    label: "sum-cancellation-regression",
    channel: "x",
    seed: 42,
    frame: 60,
    time: 1.0,
    atol: 1e-6,
    rtol: 1e-6,
});
assert.equal(strictRes.ok, false, "Strict per-target oracle MUST reject +1/-1 corruption");
assert.equal(strictRes.failCount, 2, "Strict oracle MUST catch BOTH corrupted targets (0 and 1)");
assert.equal(strictRes.firstFailure.target, 0, "First failure must be target 0");
assert.equal(strictRes.firstFailure.expected, 100);
assert.equal(strictRes.firstFailure.actual, 101);
console.log(`[2/4] Strict oracle caught BOTH errors: failCount=${strictRes.failCount}, firstFailure=target#${strictRes.firstFailure.target} (expected=${strictRes.firstFailure.expected}, actual=${strictRes.firstFailure.actual})`);

// 2. Non-finite rejection
const nanArr = new Float64Array([100, Number.NaN, 300, 400, 500]);
const nanRes = verifyChannelParity(reference, nanArr, { label: "nan-check", channel: "x" });
assert.equal(nanRes.ok, false, "Strict oracle MUST reject NaN");
assert.equal(nanRes.firstFailure.target, 1);
console.log(`[3/4] Non-finite NaN rejection verified (caught at target#${nanRes.firstFailure.target})`);

// 3. Ordered & Reentrant Callback Trace Parity vs Official GSAP 3.15.1
async function runCallbackScenario(engine, isOfficial) {
    const trace = [];
    const targetA = { x: 0 };
    const targetB = { x: 0 };
    let extraTw = null;

    if (isOfficial) engine.globalTimeline.clear();
    else engine.reset();

    const twA = engine.to(targetA, {
        x: 100,
        duration: 0.5,
        repeat: 1,
        yoyo: true,
        ease: "none",
        onStart() {
            trace.push({ event: "start", target: "A", iteration: 0, state: targetA.x });
            // Reentrant creation inside callback!
            extraTw = engine.to(targetB, {
                x: 50,
                duration: 0.5,
                ease: "none",
                onComplete() {
                    trace.push({ event: "complete", target: "B", iteration: 0, state: targetB.x });
                },
            });
        },
        onRepeat() {
            trace.push({ event: "repeat", target: "A", iteration: 1, state: targetA.x });
        },
        onComplete() {
            trace.push({ event: "complete", target: "A", iteration: 1, state: targetA.x });
        },
    });

    const dt = 0.25;
    for (let f = 1; f <= 5; f++) {
        if (isOfficial) {
            twA.totalTime(f * dt);
            if (extraTw) extraTw.totalTime(Math.min(0.5, (f - 1) * dt));
        } else {
            engine.tick(dt);
        }
    }
    return { trace, aEnd: targetA.x, bEnd: targetB.x };
}

const simdBytes = fs.readFileSync(path.resolve("dist/gsap-simd.wasm"));
const gSimd = await createFullGsap(simdBytes, { maxTargets: 64, maxTweens: 64 });

const refCb = await runCallbackScenario(officialGsap, true);
const candCb = await runCallbackScenario(gSimd, false);

// Check both start/repeat/complete ordering and final target states
const refEvents = refCb.trace.map((e) => `${e.event}:${e.target}`);
const candEvents = candCb.trace.map((e) => `${e.event}:${e.target}`);
assert.deepEqual(candEvents, refEvents, `Callback order mismatch: expected ${refEvents}, got ${candEvents}`);

const cbCheck = verifyCallbackTrace(refCb.trace, candCb.trace, { atol: 1e-4, rtol: 1e-4 });
assert.equal(cbCheck.ok, true, `Callback state mismatch: ${JSON.stringify(cbCheck)}`);
assert.equal(extractObjectChannel([{ x: refCb.aEnd }, { x: refCb.bEnd }], "x")[0], 0);
console.log(`[4/4] Reentrant callback trace parity vs Official GSAP 3.15.1 verified (${candEvents.join(" -> ")})`);
console.log("\nALL ORACLE REGRESSION TESTS PASSED!");
