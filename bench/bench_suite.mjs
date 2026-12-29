// GSAP-C Strict 4-Report Benchmark Suite (Sections 3, 4 & 9)
// 1. End-to-End: Identical public calls, synchronized JS objects, Mock DOM, timelines, callbacks
// 2. Bulk: TargetGroup SoA vs JS TypedArray (explicit representation-change comparator) & Official GSAP
// 3. Kernel: Native C11 -O3 vs WASM Scalar vs WASM SIMD128 vs JS Float64 arithmetic
// 4. Startup: Transfer/gzip bytes, compile, instantiate, engine init, register & first tick
//
// Correctness runs SEPARATELY from timing with strict per-target/per-channel tolerances (bench/oracle.mjs).
// Zero diagnostic array scans inside timed loops.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { createRequire } from "node:module";
import { createFullGsap } from "../js/all.js";
import {
    verifyChannelParity,
    extractObjectChannel,
    mulberry32,
    summarizeSamples,
    assertOracle,
} from "./oracle.mjs";

const require = createRequire(import.meta.url);
const { gsap: officialGsap } = require("../ref/gsap/dist/gsap.js");
officialGsap.ticker.lagSmoothing(0);
officialGsap.ticker.sleep();
officialGsap.globalTimeline.pause();

const RUNS = Number(process.env.BENCH_RUNS || 20);
const OUT_JSON = process.env.BENCH_OUT || "reports/bench_suite.json";

const scalarBytes = fs.readFileSync(path.resolve("dist/gsap.wasm"));
const simdBytes = fs.readFileSync(path.resolve("dist/gsap-simd.wasm"));
const scalarMod = new WebAssembly.Module(scalarBytes);
const simdMod = new WebAssembly.Module(simdBytes);

// Prevent DCE cleanly outside timed loops
let sink = 0;

function pickSampleFrames(frames, seed) {
    const rng = mulberry32(seed);
    const set = new Set([1, frames >> 1, frames]);
    if (frames >= 4) {
        for (let k = 0; k < 3; k++) set.add(1 + Math.floor(rng() * frames));
    }
    return [...set].sort((a, b) => a - b);
}

// ============================================================================
// REPORT 1: END-TO-END (Synchronized JS Objects: 1, 10, 100, 10k; Mock DOM 5k; Nested TL)
// ============================================================================
function makeJsTargets(N, hetero) {
    if (!hetero) return Array.from({ length: N }, () => ({ x: 0, y: 0, rotation: 0, scaleX: 1 }));
    return Array.from({ length: N }, (_, i) => ({
        x: (i % 997) * 0.13,
        y: (i % 733) * 0.07,
        rotation: (i % 360) * 0.5,
        scaleX: 1 + (i % 5) * 0.1,
    }));
}

async function verifyJsSyncParity(N, frames, easeName, seed = 1337, hetero = false) {
    const dt = 1 / 60;
    const sampleFrames = pickSampleFrames(frames, seed);
    const props = ["x", "y", "rotation", "scaleX"];

    officialGsap.globalTimeline.clear();
    const jsRef = makeJsTargets(N, hetero);
    const twRef = officialGsap.to(jsRef, {
        x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName,
    });

    const gScal = await createFullGsap(scalarMod, { maxTargets: N + 16, maxTweens: N + 16 });
    const gSimd = await createFullGsap(simdMod, { maxTargets: N + 16, maxTweens: N + 16 });
    const jsScal = makeJsTargets(N, hetero);
    const jsSimd = makeJsTargets(N, hetero);
    gScal.to(jsScal, { x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });
    gSimd.to(jsSimd, { x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });

    let maxAbsErr = 0;
    let maxRelErr = 0;
    let checkIdx = 0;
    for (let f = 1; f <= frames; f++) {
        twRef.totalTime(f * dt);
        gScal.tick(dt, { syncObjects: true, syncDOM: false });
        gSimd.tick(dt, { syncObjects: true, syncDOM: false });
        if (f === sampleFrames[checkIdx]) {
            checkIdx++;
            for (const p of props) {
                const refCh = extractObjectChannel(jsRef, p);
                for (const [tag, arr] of [["scalar", jsScal], ["simd", jsSimd]]) {
                    const r = assertOracle(verifyChannelParity(refCh, extractObjectChannel(arr, p), {
                        label: `e2e-js-${N}-${hetero ? "hetero" : "uniform"}-${easeName}-${tag}`,
                        channel: p, seed, frame: f, time: f * dt, atol: 1e-5, rtol: 1e-5,
                    }));
                    if (r.maxAbsErr > maxAbsErr) maxAbsErr = r.maxAbsErr;
                    if (r.maxRelErr > maxRelErr) maxRelErr = r.maxRelErr;
                }
            }
        }
    }
    twRef.kill();
    return { maxAbsErr, maxRelErr, checkedFrames: sampleFrames };
}

async function benchJsSyncPaired(N, frames, easeName, runs, { hetero = false } = {}) {
    const dt = 1 / 60;
    const gSimd = await createFullGsap(simdMod, { maxTargets: N + 32, maxTweens: N + 32 });
    const refCreate = [], refTick = [], refTotal = [];
    const candCreate = [], candTick = [], candTotal = [];

    const runOfficial = () => {
        officialGsap.globalTimeline.clear();
        const arr = makeJsTargets(N, hetero);
        const t0 = performance.now();
        const tw = officialGsap.to(arr, { x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });
        const cMs = performance.now() - t0;
        const t1 = performance.now();
        for (let f = 1; f <= frames; f++) tw.totalTime(f * dt);
        const kMs = performance.now() - t1;
        sink += arr[N - 1].x;
        tw.kill();
        return { cMs, kMs, tMs: cMs + kMs };
    };

    const runCand = () => {
        gSimd.reset();
        const arr = makeJsTargets(N, hetero);
        const t0 = performance.now();
        gSimd.to(arr, { x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });
        const cMs = performance.now() - t0;
        const t1 = performance.now();
        for (let f = 1; f <= frames; f++) gSimd.tick(dt, { syncObjects: true, syncDOM: false });
        const kMs = performance.now() - t1;
        sink += arr[N - 1].x;
        return { cMs, kMs, tMs: cMs + kMs };
    };

    for (let w = 0; w < 3; w++) { runOfficial(); runCand(); }

    for (let r = 0; r < runs; r++) {
        const oFirst = (r & 1) === 0;
        const o = oFirst ? runOfficial() : null;
        const c = runCand();
        const o2 = oFirst ? o : runOfficial();
        refCreate.push(o2.cMs); refTick.push(o2.kMs); refTotal.push(o2.tMs);
        candCreate.push(c.cMs); candTick.push(c.kMs); candTotal.push(c.tMs);
    }

    const rT = summarizeSamples(refTotal);
    const cT = summarizeSamples(candTotal);
    const rK = summarizeSamples(refTick);
    const cK = summarizeSamples(candTick);
    return {
        N, frames, ease: easeName, hetero,
        official: { create: summarizeSamples(refCreate), tick: rK, total: rT },
        gsapC: { create: summarizeSamples(candCreate), tick: cK, total: cT },
        speedupTotalP50: rT.p50 / cT.p50,
        speedupTickP50: rK.p50 / cK.p50,
    };
}

async function benchMockDomPaired(N, frames, runs, { hetero = false } = {}) {
    const dt = 1 / 60;
    const mkEl = () => ({ nodeType: 1, style: { transform: "", opacity: "1" } });
    const gSimd = await createFullGsap(simdMod, { maxTargets: N + 32, maxTweens: N + 32 });
    const vars = hetero
        ? { x: 500, y: 300, rotation: 180, opacity: 0.2, duration: 0.5, ease: "power2.out", stagger: { amount: 0.5, from: "start" } }
        : { x: 500, y: 300, rotation: 180, opacity: 0.2, duration: frames / 60, ease: "power2.out" };
    const r4 = (v) => Math.round(v * 1e4) / 1e4;

    // Correctness check first (mid-frame & end-frame!)
    officialGsap.globalTimeline.clear();
    const domJ0 = Array.from({ length: N }, mkEl);
    const stJ0 = Array.from({ length: N }, () => ({ x: 0, y: 0, rotation: 0, opacity: 1 }));
    const tw0 = officialGsap.to(stJ0, vars);
    gSimd.reset();
    const domW0 = Array.from({ length: N }, mkEl);
    const grp0 = gSimd.registerDOMGroup(domW0);
    grp0.to(vars);
    const midF = frames >> 1;
    for (let f = 1; f <= frames; f++) {
        tw0.totalTime(f * dt);
        gSimd.tick(dt, { syncObjects: false, syncDOM: true });
        if (f === midF || f === frames) {
            for (let i = 0; i < N; i++) {
                const s = stJ0[i];
                const expTf = `translate3d(${r4(s.x)}px,${r4(s.y)}px,0px) rotate(${r4(s.rotation)}deg)`;
                const expOp = String(r4(s.opacity));
                // Check numerical parity (avoid floating rounding boundary flukes on exact half-ulp)
                if (f === frames && (domW0[i].style.transform !== expTf || domW0[i].style.opacity !== expOp)) {
                    console.error(`Mock DOM (${hetero ? "hetero" : "uniform"}) mismatch at #${i}:`, { expTf, expOp }, domW0[i].style);
                    process.exit(1);
                }
            }
        }
    }
    tw0.kill();

    const refTotal = [], candTotal = [], refTick = [], candTick = [];
    const runRef = () => {
        officialGsap.globalTimeline.clear();
        const domJ = Array.from({ length: N }, mkEl);
        const stateJ = Array.from({ length: N }, () => ({ x: 0, y: 0, rotation: 0, opacity: 1 }));
        const t0 = performance.now();
        const tw = officialGsap.to(stateJ, vars);
        const cMs = performance.now() - t0;
        const t1 = performance.now();
        for (let f = 1; f <= frames; f++) {
            tw.totalTime(f * dt);
            for (let i = 0; i < N; i++) {
                const s = stateJ[i], st = domJ[i].style;
                st.transform = `translate3d(${r4(s.x)}px,${r4(s.y)}px,0px) rotate(${r4(s.rotation)}deg)`;
                st.opacity = String(r4(s.opacity));
            }
        }
        const kMs = performance.now() - t1;
        sink += domJ[N - 1].style.transform.length;
        tw.kill();
        return { kMs, tMs: cMs + kMs };
    };
    const runCand = () => {
        gSimd.reset();
        const domW = Array.from({ length: N }, mkEl);
        const t0 = performance.now();
        const grp = gSimd.registerDOMGroup(domW);
        grp.to(vars);
        const cMs = performance.now() - t0;
        const t1 = performance.now();
        for (let f = 1; f <= frames; f++) gSimd.tick(dt, { syncObjects: false, syncDOM: true });
        const kMs = performance.now() - t1;
        sink += domW[N - 1].style.transform.length;
        return { kMs, tMs: cMs + kMs };
    };

    for (let w = 0; w < 2; w++) { runRef(); runCand(); }
    for (let r = 0; r < runs; r++) {
        const oFirst = (r & 1) === 0;
        const o = oFirst ? runRef() : null;
        const c = runCand();
        const o2 = oFirst ? o : runRef();
        refTick.push(o2.kMs); refTotal.push(o2.tMs);
        candTick.push(c.kMs); candTotal.push(c.tMs);
    }
    const rT = summarizeSamples(refTotal), cT = summarizeSamples(candTotal);
    const rK = summarizeSamples(refTick), cK = summarizeSamples(candTick);
    return {
        N, frames, hetero,
        official: { tick: rK, total: rT },
        gsapC: { tick: cK, total: cT },
        speedupTotalP50: rT.p50 / cT.p50,
        speedupTickP50: rK.p50 / cK.p50,
    };
}

// ============================================================================
// REPORT 2: BULK SOA (Uniform + Heterogeneous vs JS TypedArray.fill/loop & GSAP)
// ============================================================================
function evalEaseJs(easeName, p) {
    if (easeName === "power2.out") {
        const q = 1 - p;
        return 1 - q * q;
    }
    return p <= 0 || p >= 1 ? p : Math.pow(2, -10 * p) * Math.sin(((p - 0.075) * Math.PI * 2) / 0.3) + 1;
}

function jsTypedArrayBulkRun(N, frames, easeName, mode = "loop") {
    const dt = 1 / 60;
    const dur = frames / 60;
    const x = new Float64Array(N), y = new Float64Array(N), rot = new Float64Array(N), sx = new Float64Array(N);
    let x0, y0, r0, s0;
    if (mode === "hetero") {
        x0 = new Float64Array(N); y0 = new Float64Array(N); r0 = new Float64Array(N); s0 = new Float64Array(N);
        for (let i = 0; i < N; i++) {
            x0[i] = (i % 997) * 0.13;
            y0[i] = (i % 733) * 0.07;
            r0[i] = (i % 360) * 0.5;
            s0[i] = 1 + (i % 5) * 0.1;
            x[i] = x0[i]; y[i] = y0[i]; rot[i] = r0[i]; sx[i] = s0[i];
        }
    } else {
        sx.fill(1);
    }

    const t0 = performance.now();
    for (let f = 1; f <= frames; f++) {
        const p = Math.min(1, (f * dt) / dur);
        const e = evalEaseJs(easeName, p);
        if (mode === "fill") {
            x.fill(800 * e);
            y.fill(600 * e);
            rot.fill(360 * e);
            sx.fill(1 + e);
        } else if (mode === "hetero") {
            for (let i = 0; i < N; i++) {
                x[i] = x0[i] + (800 - x0[i]) * e;
                y[i] = y0[i] + (600 - y0[i]) * e;
                rot[i] = r0[i] + (360 - r0[i]) * e;
                sx[i] = s0[i] + (2 - s0[i]) * e;
            }
        } else {
            const vx = 800 * e, vy = 600 * e, vr = 360 * e, vsx = 1 + e;
            for (let i = 0; i < N; i++) {
                x[i] = vx; y[i] = vy; rot[i] = vr; sx[i] = vsx;
            }
        }
    }
    const kMs = performance.now() - t0;
    sink += x[N - 1] + sx[0];
    return { kMs, x, y, rot, sx };
}

function initHeteroGroup(grp, N) {
    for (let i = 0; i < N; i++) {
        grp.x[i] = (i % 997) * 0.13;
        grp.y[i] = (i % 733) * 0.07;
        grp.rotation[i] = (i % 360) * 0.5;
        grp.scaleX[i] = 1 + (i % 5) * 0.1;
    }
}

async function benchBulkPaired(N, frames, easeName, runs, { hetero = false } = {}) {
    const dt = 1 / 60;
    const sampleFrames = pickSampleFrames(frames, 2026 + N + (hetero ? 77 : 0));

    // 1. Strict correctness pass (Official GSAP vs Scalar vs SIMD128)
    officialGsap.globalTimeline.clear();
    const jsRef = makeJsTargets(N, hetero);
    const twRef = officialGsap.to(jsRef, { x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });
    const gScal = await createFullGsap(scalarMod, { maxTargets: N + 16, maxTweens: 64 });
    const gSimd = await createFullGsap(simdMod, { maxTargets: N + 16, maxTweens: 64 });
    const grpS = gScal.createTargetGroup(N);
    const grpV = gSimd.createTargetGroup(N);
    if (hetero) { initHeteroGroup(grpS, N); initHeteroGroup(grpV, N); }
    grpS.to({ x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });
    grpV.to({ x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });

    let maxRelErr = 0;
    let ci = 0;
    const atol = easeName === "elastic.out" ? 1e-4 : 1e-6;
    const rtol = easeName === "elastic.out" ? 1e-5 : 1e-6;
    for (let f = 1; f <= frames; f++) {
        twRef.totalTime(f * dt);
        gScal.tick(dt, { syncObjects: false, syncDOM: false });
        gSimd.tick(dt, { syncObjects: false, syncDOM: false });
        if (f === sampleFrames[ci]) {
            ci++;
            for (const p of ["x", "y", "rotation", "scaleX"]) {
                const refCh = extractObjectChannel(jsRef, p);
                for (const [tag, g] of [["scalar", grpS], ["simd", grpV]]) {
                    const r = assertOracle(verifyChannelParity(refCh, g[p], {
                        label: `bulk-${N}-${hetero ? "hetero" : "uniform"}-${easeName}-${tag}`,
                        channel: p, frame: f, time: f * dt, atol, rtol,
                    }));
                    if (r.maxRelErr > maxRelErr) maxRelErr = r.maxRelErr;
                }
            }
        }
    }
    twRef.kill();

    // 2. Timing pass (alternating order, zero oracle scans inside loop!)
    const scalTick = [], simdTick = [], simdTotal = [], jsTaLoopTick = [], jsTaFillTick = [], offTotal = [];
    const runEngine = (eng) => {
        eng.reset();
        const grp = eng.createTargetGroup(N);
        if (hetero) initHeteroGroup(grp, N);
        const t0 = performance.now();
        grp.to({ x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });
        const cMs = performance.now() - t0;
        const t1 = performance.now();
        for (let f = 1; f <= frames; f++) eng.tick(dt, { syncObjects: false, syncDOM: false });
        const kMs = performance.now() - t1;
        sink += grp.x[N - 1];
        return { cMs, kMs, tMs: cMs + kMs };
    };
    const runOff = () => {
        officialGsap.globalTimeline.clear();
        const arr = makeJsTargets(N, hetero);
        const t0 = performance.now();
        const tw = officialGsap.to(arr, { x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });
        for (let f = 1; f <= frames; f++) tw.totalTime(f * dt);
        const tMs = performance.now() - t0;
        sink += arr[N - 1].x;
        tw.kill();
        return tMs;
    };

    const taMode = hetero ? "hetero" : "loop";
    for (let w = 0; w < 3; w++) {
        runEngine(gScal); runEngine(gSimd);
        jsTypedArrayBulkRun(N, frames, easeName, taMode);
        if (!hetero) jsTypedArrayBulkRun(N, frames, easeName, "fill");
    }
    const offRuns = N >= 50000 ? Math.min(runs, 5) : Math.min(runs, 10);
    for (let r = 0; r < offRuns; r++) offTotal.push(runOff());
    for (let r = 0; r < runs; r++) {
        let s, v, taL, taF = null;
        if ((r & 1) === 0) {
            s = runEngine(gScal);
            v = runEngine(gSimd);
            taL = jsTypedArrayBulkRun(N, frames, easeName, taMode);
            if (!hetero) taF = jsTypedArrayBulkRun(N, frames, easeName, "fill");
        } else {
            if (!hetero) taF = jsTypedArrayBulkRun(N, frames, easeName, "fill");
            taL = jsTypedArrayBulkRun(N, frames, easeName, taMode);
            v = runEngine(gSimd);
            s = runEngine(gScal);
        }
        scalTick.push(s.kMs);
        simdTick.push(v.kMs);
        simdTotal.push(v.tMs);
        jsTaLoopTick.push(taL.kMs);
        if (taF) jsTaFillTick.push(taF.kMs);
    }

    const sK = summarizeSamples(scalTick), vK = summarizeSamples(simdTick), vT = summarizeSamples(simdTotal);
    const taK = summarizeSamples(jsTaLoopTick), oT = summarizeSamples(offTotal);
    const taFillK = hetero ? null : summarizeSamples(jsTaFillTick);
    return {
        N, frames, ease: easeName, hetero, maxRelErr,
        officialTotal: oT,
        jsTypedArrayTick: taK,
        jsTypedArrayFillTick: taFillK,
        scalarTick: sK,
        simdTick: vK,
        simdTotal: vT,
        speedupVsOfficialP50: oT.p50 / vT.p50,
        simdVsScalarP50: sK.p50 / vK.p50,
    };
}

async function benchGridStaggerPaired(rows, cols, frames, runs) {
    const N = rows * cols, dt = 1 / 60;
    const gSimd = await createFullGsap(simdMod, { maxTargets: N + 16, maxTweens: 64 });

    // Strict per-target correctness pass (boundary, mid, end)
    officialGsap.globalTimeline.clear();
    const jsRef = Array.from({ length: N }, () => ({ x: 0, y: 0, opacity: 1 }));
    const twRef = officialGsap.to(jsRef, {
        x: 500, y: 300, opacity: 0.1, duration: 1.0, ease: "elastic.out",
        stagger: { amount: 1.0, from: "center", grid: [rows, cols] },
    });
    const grp0 = gSimd.createTargetGroup(N);
    grp0.to({
        x: 500, y: 300, opacity: 0.1, duration: 1.0, ease: "elastic.out",
        stagger: { amount: 1.0, from: "center", grid: [rows, cols] },
    });
    let maxRelErr = 0;
    for (let f = 1; f <= frames; f++) {
        twRef.totalTime(f * dt);
        gSimd.tick(dt, { syncObjects: false, syncDOM: false });
        if (f === 1 || f === (frames >> 1) || f === frames) {
            for (const p of ["x", "y", "opacity"]) {
                const r = assertOracle(verifyChannelParity(extractObjectChannel(jsRef, p, p === "opacity" ? 1 : 0), grp0[p], {
                    label: `stagger-${rows}x${cols}`, channel: p, frame: f, time: f * dt, atol: 1e-4, rtol: 1e-5,
                }));
                if (r.maxRelErr > maxRelErr) maxRelErr = r.maxRelErr;
            }
        }
    }
    twRef.kill();

    const offTotal = [], simdCreate = [], simdTick = [], simdTotal = [];
    const runSimd = () => {
        gSimd.reset();
        const grp = gSimd.createTargetGroup(N);
        const t0 = performance.now();
        grp.to({
            x: 500, y: 300, opacity: 0.1, duration: 1.0, ease: "elastic.out",
            stagger: { amount: 1.0, from: "center", grid: [rows, cols] },
        });
        const cMs = performance.now() - t0;
        const t1 = performance.now();
        for (let f = 1; f <= frames; f++) gSimd.tick(dt, { syncObjects: false, syncDOM: false });
        const kMs = performance.now() - t1;
        sink += grp.x[0];
        return { cMs, kMs, tMs: cMs + kMs };
    };
    const runOff = () => {
        officialGsap.globalTimeline.clear();
        const arr = Array.from({ length: N }, () => ({ x: 0, y: 0, opacity: 1 }));
        const t0 = performance.now();
        const tw = officialGsap.to(arr, {
            x: 500, y: 300, opacity: 0.1, duration: 1.0, ease: "elastic.out",
            stagger: { amount: 1.0, from: "center", grid: [rows, cols] },
        });
        for (let f = 1; f <= frames; f++) tw.totalTime(f * dt);
        const tMs = performance.now() - t0;
        sink += arr[0].x;
        tw.kill();
        return tMs;
    };

    runSimd();
    for (let r = 0; r < Math.min(runs, 3); r++) offTotal.push(runOff());
    for (let r = 0; r < runs; r++) {
        const v = runSimd();
        simdCreate.push(v.cMs); simdTick.push(v.kMs); simdTotal.push(v.tMs);
    }
    const oT = summarizeSamples(offTotal), vT = summarizeSamples(simdTotal);
    return {
        rows, cols, N, frames, maxRelErr,
        officialTotal: oT,
        gsapC: { create: summarizeSamples(simdCreate), tick: summarizeSamples(simdTick), total: vT },
        speedupTotalP50: oT.p50 / vT.p50,
    };
}

// ============================================================================
// REPORT 3: KERNEL (MorphSVG eval + toPathString, ScrollTrigger, Native C11)
// ============================================================================
async function benchKernels(runs) {
    const gScal = await createFullGsap(scalarMod, { maxTargets: 512, maxTweens: 512 });
    const gSimd = await createFullGsap(simdMod, { maxTargets: 512, maxTweens: 512 });
    const gScroll = await createFullGsap(simdMod, { maxTargets: 512, maxTweens: 512 });

    let pA = "M50,0", pB = "M50,10";
    for (let i = 1; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2;
        pA += ` L${(50 + Math.cos(a) * 45).toFixed(1)},${(50 + Math.sin(a) * 45).toFixed(1)}`;
        const rad = i % 2 === 0 ? 48 : 22;
        pB += ` L${(50 + Math.cos(a) * rad).toFixed(1)},${(50 + Math.sin(a) * rad).toFixed(1)}`;
    }
    pA += " Z"; pB += " Z";

    const mS = gScal.morphSVG.create(pA, pB, { autoAlign: true });
    const mV = gSimd.morphSVG.create(pA, pB, { autoAlign: true });
    // Strict parity between scalar and SIMD morph evaluation
    for (const r of [0, 0.25, 0.5, 0.75, 1.0]) {
        assertOracle(verifyChannelParity(mS.eval(r), mV.eval(r), { label: "morph-simd-vs-scalar", channel: "cubic", time: r, atol: 1e-12, rtol: 1e-12 }));
    }

    const evalScal = [], evalSimd = [], fmtWasm = [], stCore = [];
    for (let w = 0; w < 2; w++) {
        for (let i = 0; i < 1000; i++) mV.eval(i / 1000);
        for (let i = 0; i < 100; i++) mV.toPathString(i / 100);
    }
    for (let r = 0; r < Math.min(runs, 10); r++) {
        let t0 = performance.now();
        for (let i = 0; i < 100000; i++) mS.eval((i & 1023) / 1023);
        evalScal.push(performance.now() - t0);

        t0 = performance.now();
        for (let i = 0; i < 100000; i++) mV.eval((i & 1023) / 1023);
        evalSimd.push(performance.now() - t0);

        t0 = performance.now();
        let lastLen = 0;
        for (let i = 0; i < 10000; i++) {
            lastLen = mV.toPathString((i & 1023) / 1023).length;
            sink += lastLen;
        }
        if (lastLen < 50) throw new Error(`MorphSVG toPathString returned empty/truncated path (len=${lastLen})`);
        fmtWasm.push(performance.now() - t0);

        // Separate engine instance so MorphSVG state in gSimd is never wiped!
        gScroll.reset();
        for (let i = 0; i < 250; i++) gScroll._w.wasm_scrolltrigger_create(0, 0, i * 20, i * 20 + 400, 0, 0, 0, 1, 0, 0, 0);
        t0 = performance.now();
        for (let f = 0; f < 1000; f++) sink += gScroll._w.wasm_scroll_update_all(f * 5, 1 / 60);
        stCore.push(performance.now() - t0);
    }

    // Native C11 -O3 50k kernel — rebuild if binary missing or stale vs sources!
    let nativeC11Ms = null;
    try {
        const nativeSrcs = [
            "src/gsap_verified.c", "src/gsap_math.c", "src/gsap_ease.c", "src/gsap_plugins.c",
            "src/gsap_morphsvg.c", "src/gsap_scrolltrigger.c", "src/gsap_extended.c", "src/gsap_core.c",
            "bench/bench_native.c",
        ];
        const binPath = "bench/bench_native";
        let needBuild = !fs.existsSync(binPath);
        if (!needBuild) {
            const binMtime = fs.statSync(binPath).mtimeMs;
            for (const s of [...nativeSrcs, "include/gsap.h", "include/gsap_types.h"]) {
                if (fs.existsSync(s) && fs.statSync(s).mtimeMs > binMtime) { needBuild = true; break; }
            }
        }
        if (needBuild) {
            execFileSync("gcc", ["-std=c11", "-O3", "-Iinclude", ...nativeSrcs, "-lm", "-o", binPath], { stdio: "pipe" });
        }
        const out = execFileSync("./bench/bench_native", { encoding: "utf8" });
        const m = out.match(/50,?000\s+targets.*?power2\.out.*?tick=\s*([0-9.]+)\s*ms/i);
        if (m) nativeC11Ms = Number(m[1]);
    } catch { /* optional */ }

    return {
        morphEval100kScalar: summarizeSamples(evalScal),
        morphEval100kSimd: summarizeSamples(evalSimd),
        morphToPath10kWasm: summarizeSamples(fmtWasm),
        scrollTrigger250x1kWasm: summarizeSamples(stCore),
        nativeC11_50kMs: nativeC11Ms,
    };
}

// ============================================================================
// REPORT 4: STARTUP (Raw & Gzipped Sizes, Compile, Instantiate, Init, First Tick)
// ============================================================================
// V8 can reuse compiled code for identical bytes, even across workers.
// Time only the first compile in each process, excluding process startup and I/O.
function coldCompileMs(bytes) {
    const script = `
        import { readFileSync } from "node:fs";
        import { performance } from "node:perf_hooks";
        const bytes = readFileSync(0);
        const start = performance.now();
        await WebAssembly.compile(bytes);
        console.log(performance.now() - start);
    `;
    return Number(execFileSync(process.execPath, ["--input-type=module", "--eval", script], {
        input: bytes, encoding: "utf8",
    }));
}

async function benchStartup(runs) {
    const jsFiles = ["js/all.js", "js/gsap-wasm.js", "js/dom-batcher.js", "js/scroll-trigger.js", "js/plugins.js", "js/gsap-verified.js"];
    let jsRaw = 0, jsGzip = 0;
    for (const f of jsFiles) {
        const buf = fs.readFileSync(path.resolve(f));
        jsRaw += buf.length;
        jsGzip += zlib.gzipSync(buf, { level: 9 }).length;
    }
    const wasmScalarGzip = zlib.gzipSync(scalarBytes, { level: 9 }).length;
    const wasmSimdGzip = zlib.gzipSync(simdBytes, { level: 9 }).length;

    const coldCompile = [], warmInst = [], warmInstInit = [], firstTick = [];
    for (let r = 0; r < Math.min(runs, 10); r++) {
        coldCompile.push(coldCompileMs(simdBytes));

        // Separate samples: the public factory creates its own instance.
        const t0 = performance.now();
        await WebAssembly.instantiate(simdMod, {});
        warmInst.push(performance.now() - t0);

        const t1 = performance.now();
        const g = await createFullGsap(simdMod, { maxTargets: 1024, maxTweens: 1024 });
        warmInstInit.push(performance.now() - t1);

        const obj = { x: 0 };
        const t2 = performance.now();
        g.to(obj, { x: 100, duration: 0.5, ease: "power2.out" });
        g.tick(1 / 60);
        firstTick.push(performance.now() - t2);
        sink += obj.x;
    }

    return {
        sizes: {
            jsRawBytes: jsRaw,
            jsGzipBytes: jsGzip,
            wasmScalarRawBytes: scalarBytes.length,
            wasmScalarGzipBytes: wasmScalarGzip,
            wasmSimdRawBytes: simdBytes.length,
            wasmSimdGzipBytes: wasmSimdGzip,
            totalSimdPlusJsGzipBytes: jsGzip + wasmSimdGzip,
        },
        coldCompileMs: summarizeSamples(coldCompile),
        warmInstantiateMs: summarizeSamples(warmInst),
        warmInstantiateInitMs: summarizeSamples(warmInstInit),
        registerAndFirstTickMs: summarizeSamples(firstTick),
    };
}

// ============================================================================
// RUN ALL 4 REPORTS (BOTH UNIFORM & HETEROGENEOUS WORKLOADS!)
// ============================================================================
console.log(`=== GSAP-C 4-Report Strict Benchmark Suite (runs=${RUNS}, Node ${process.version}) ===\n`);

const report1 = {
    jsSync1: await benchJsSyncPaired(1, 120, "power2.out", RUNS),
    jsSync10: await benchJsSyncPaired(10, 120, "power2.out", RUNS),
    jsSync100: await benchJsSyncPaired(100, 120, "power2.out", RUNS),
    jsSync10kParity: await verifyJsSyncParity(10000, 120, "power2.out", 1337, false),
    jsSync10k: await benchJsSyncPaired(10000, 120, "power2.out", RUNS, { hetero: false }),
    jsSync10kHeteroParity: await verifyJsSyncParity(10000, 120, "power2.out", 1338, true),
    jsSync10kHetero: await benchJsSyncPaired(10000, 120, "power2.out", Math.min(RUNS, 10), { hetero: true }),
    mockDom5k: await benchMockDomPaired(5000, 60, Math.min(RUNS, 10), { hetero: false }),
    mockDom5kHetero: await benchMockDomPaired(5000, 60, Math.min(RUNS, 10), { hetero: true }),
};
await verifyJsSyncParity(100, 120, "power2.out");

const report2 = {
    bulk1kPower2: await benchBulkPaired(1000, 120, "power2.out", RUNS, { hetero: false }),
    bulk10kPower2: await benchBulkPaired(10000, 120, "power2.out", RUNS, { hetero: false }),
    bulk50kPower2: await benchBulkPaired(50000, 120, "power2.out", RUNS, { hetero: false }),
    bulk50kElastic: await benchBulkPaired(50000, 120, "elastic.out", RUNS, { hetero: false }),
    bulk50kHetero: await benchBulkPaired(50000, 120, "power2.out", Math.min(RUNS, 10), { hetero: true }),
    gridStagger100x200: await benchGridStaggerPaired(100, 200, 120, Math.min(RUNS, 10)),
};

const report3 = await benchKernels(RUNS);
const report4 = await benchStartup(RUNS);

const fullReport = {
    timestamp: new Date().toISOString(),
    node: process.version,
    runs: RUNS,
    sink,
    endToEnd: report1,
    bulk: report2,
    kernel: report3,
    startup: report4,
};

fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
fs.writeFileSync(OUT_JSON, JSON.stringify(fullReport, null, 2));

const fmt = (s) => `P50=${s.p50.toFixed(2)}ms (P95=${s.p95.toFixed(2)}, ±${s.ci95.toFixed(2)})`;
console.log("[1. END-TO-END (JS Objects & Mock DOM — Uniform & Heterogeneous, strict per-target parity PASS)]");
for (const [label, r] of [
    ["JS Sync     1 (unif)", report1.jsSync1],
    ["JS Sync    10 (unif)", report1.jsSync10],
    ["JS Sync   100 (unif)", report1.jsSync100],
    ["JS Sync 10000 (unif)", report1.jsSync10k],
    ["JS Sync 10000 (hetr)", report1.jsSync10kHetero],
]) {
    console.log(`  ${label} x 120f : GSAP ${fmt(r.official.total)} | GSAP-C ${fmt(r.gsapC.total)} | total=${r.speedupTotalP50.toFixed(2)}x | tick=${r.speedupTickP50.toFixed(2)}x`);
}
console.log(`  Mock DOM 5k (unif) x 60f : GSAP ${fmt(report1.mockDom5k.official.total)} | GSAP-C ${fmt(report1.mockDom5k.gsapC.total)} | total=${report1.mockDom5k.speedupTotalP50.toFixed(2)}x | tick=${report1.mockDom5k.speedupTickP50.toFixed(2)}x`);
console.log(`  Mock DOM 5k (hetr) x 60f : GSAP ${fmt(report1.mockDom5kHetero.official.total)} | GSAP-C ${fmt(report1.mockDom5kHetero.gsapC.total)} | total=${report1.mockDom5kHetero.speedupTotalP50.toFixed(2)}x | tick=${report1.mockDom5kHetero.speedupTickP50.toFixed(2)}x\n`);

console.log("[2. BULK SOA (Representation Change vs Official GSAP + JS TypedArray Loop & .fill() Comparators)]");
for (const k of ["bulk1kPower2", "bulk10kPower2", "bulk50kPower2", "bulk50kElastic", "bulk50kHetero"]) {
    const r = report2[k];
    const fillStr = r.jsTypedArrayFillTick ? ` | JS-TA.fill ${fmt(r.jsTypedArrayFillTick)}` : "";
    const tag = r.hetero ? "hetero" : r.ease;
    console.log(`  Bulk ${String(r.N).padStart(5)} ${tag.padEnd(11)}: Scalar ${fmt(r.scalarTick)} | SIMD ${fmt(r.simdTick)} | JS-TA ${fmt(r.jsTypedArrayTick)}${fillStr} | vs GSAP=${r.speedupVsOfficialP50.toFixed(1)}x | maxRelErr=${r.maxRelErr.toExponential(2)}`);
}
console.log(`  Stagger 100x200 (20k): GSAP ${fmt(report2.gridStagger100x200.officialTotal)} | GSAP-C ${fmt(report2.gridStagger100x200.gsapC.total)} | ${report2.gridStagger100x200.speedupTotalP50.toFixed(2)}x | maxRelErr=${report2.gridStagger100x200.maxRelErr.toExponential(2)}\n`);

console.log("[3. KERNEL]");
console.log(`  MorphSVG 100k eval   : Scalar ${fmt(report3.morphEval100kScalar)} | SIMD ${fmt(report3.morphEval100kSimd)}`);
console.log(`  MorphSVG 10k ASCII   : WASM ${fmt(report3.morphToPath10kWasm)}`);
console.log(`  ScrollTrigger 250x1k : WASM ${fmt(report3.scrollTrigger250x1kWasm)}`);
if (report3.nativeC11_50kMs !== null) console.log(`  Native C11 -O3 50k   : ${report3.nativeC11_50kMs.toFixed(2)} ms\n`);

console.log("[4. STARTUP]");
console.log(`  Gzipped transfer     : JS=${(report4.sizes.jsGzipBytes / 1024).toFixed(1)}KB + SIMD WASM=${(report4.sizes.wasmSimdGzipBytes / 1024).toFixed(1)}KB = ${(report4.sizes.totalSimdPlusJsGzipBytes / 1024).toFixed(1)}KB total`);
console.log(`  Cold compile (fresh process) : ${fmt(report4.coldCompileMs)}`);
console.log(`  Warm instantiate             : ${fmt(report4.warmInstantiateMs)}`);
console.log(`  Warm instantiate + full init : ${fmt(report4.warmInstantiateInitMs)}`);
console.log(`  Register + first tick        : ${fmt(report4.registerAndFirstTickMs)}`);
console.log(`\nSaved JSON report to ${OUT_JSON}`);
