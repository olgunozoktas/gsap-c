import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createRequire } from "node:module";
import { createGsapWasm } from "../js/gsap-wasm.js";

const require = createRequire(import.meta.url);
const { gsap: officialGsap } = require("../ref/gsap/dist/gsap.js");

const wasmBytes = fs.readFileSync(path.resolve("dist/gsap.wasm"));

// Stop GSAP's default internal timer so we drive both engines deterministically at 60Hz (dt = 1/60)
officialGsap.ticker.lagSmoothing(0);
officialGsap.ticker.sleep();

function formatMs(ms) {
    return `${ms.toFixed(2)} ms`;
}

function fmtSpeedup(jsMs, wasmMs) {
    const ratio = jsMs / wasmMs;
    return ratio >= 1 ? `${ratio.toFixed(2)}x faster` : `${(1 / ratio).toFixed(2)}x slower`;
}

async function benchBulkSoA(N, frames, easeName = "power2.out") {
    // 1. Official GSAP 3.15.1 (plain JS objects, 4 animated properties)
    officialGsap.globalTimeline.clear();
    const jsObjs = new Array(N);
    for (let i = 0; i < N; i++) {
        jsObjs[i] = { x: 0, y: 0, rotation: 0, scaleX: 1 };
    }

    const t0CreateJs = performance.now();
    const jsTween = officialGsap.to(jsObjs, {
        x: 800,
        y: 600,
        rotation: 360,
        scaleX: 2,
        duration: frames / 60,
        ease: easeName,
    });
    const jsCreateMs = performance.now() - t0CreateJs;

    const dt = 1 / 60;
    const t0TickJs = performance.now();
    let t = 0;
    for (let f = 1; f <= frames; f++) {
        t += dt;
        jsTween.totalTime(t);
    }
    const jsTickMs = performance.now() - t0TickJs;
    const jsChecksum = jsObjs[0].x + jsObjs[N - 1].rotation;
    jsTween.kill();

    // 2. GSAP-C WASM — Zero-Copy SoA TargetGroup (Canvas / WebGL / TypedArray path)
    const gw = await createGsapWasm(wasmBytes, {
        maxTargets: N + 16,
        maxTweens: N + 16,
        maxTimelines: 16,
        maxEvents: 64,
    });
    const grp = gw.createTargetGroup(N);

    const t0CreateWasm = performance.now();
    grp.to({
        x: 800,
        y: 600,
        rotation: 360,
        scaleX: 2,
        duration: frames / 60,
        ease: easeName,
    });
    const wasmCreateMs = performance.now() - t0CreateWasm;

    const t0TickWasm = performance.now();
    for (let f = 1; f <= frames; f++) {
        gw.tick(dt, { syncObjects: false, syncDOM: false });
    }
    const wasmTickMs = performance.now() - t0TickWasm;
    const wasmChecksum = grp.x[0] + grp.rotation[N - 1];

    // 3. GSAP-C WASM — Plain JS Object Sync Path (dirty-list write-back to JS objects)
    const gwObj = await createGsapWasm(wasmBytes, {
        maxTargets: N + 16,
        maxTweens: N + 16,
        maxTimelines: 16,
        maxEvents: 64,
    });
    const syncObjs = new Array(N);
    for (let i = 0; i < N; i++) {
        syncObjs[i] = { x: 0, y: 0, rotation: 0, scaleX: 1 };
    }
    const t0CreateSync = performance.now();
    gwObj.to(syncObjs, {
        x: 800,
        y: 600,
        rotation: 360,
        scaleX: 2,
        duration: frames / 60,
        ease: easeName,
    });
    const syncCreateMs = performance.now() - t0CreateSync;

    const t0TickSync = performance.now();
    for (let f = 1; f <= frames; f++) {
        gwObj.tick(dt, { syncObjects: true, syncDOM: false });
    }
    const syncTickMs = performance.now() - t0TickSync;

    return {
        N, frames, easeName,
        jsCreateMs, jsTickMs, jsTotalMs: jsCreateMs + jsTickMs, jsChecksum,
        wasmCreateMs, wasmTickMs, wasmTotalMs: wasmCreateMs + wasmTickMs, wasmChecksum,
        syncCreateMs, syncTickMs, syncTotalMs: syncCreateMs + syncTickMs,
    };
}

async function benchGridStagger(rows, cols, frames) {
    const N = rows * cols;
    const dt = 1 / 60;

    // Official GSAP
    officialGsap.globalTimeline.clear();
    const jsObjs = new Array(N);
    for (let i = 0; i < N; i++) jsObjs[i] = { x: 0, y: 0, opacity: 1 };

    const t0Js = performance.now();
    const tw = officialGsap.to(jsObjs, {
        x: 500, y: 300, opacity: 0.1,
        duration: 1.0,
        ease: "elastic.out",
        stagger: { amount: 1.0, from: "center", grid: [rows, cols] },
    });
    const jsCreateMs = performance.now() - t0Js;

    const t1Js = performance.now();
    for (let f = 1; f <= frames; f++) tw.totalTime(f * dt);
    const jsTickMs = performance.now() - t1Js;
    tw.kill();

    // GSAP-C WASM
    const gw = await createGsapWasm(wasmBytes, {
        maxTargets: N + 16,
        maxTweens: N + 16,
        maxTimelines: 16,
        maxEvents: 64,
    });
    const grp = gw.createTargetGroup(N);
    const t0W = performance.now();
    grp.to({
        x: 500, y: 300, opacity: 0.1,
        duration: 1.0,
        ease: "elastic.out",
        stagger: { amount: 1.0, from: "center", grid: [rows, cols] },
    });
    const wasmCreateMs = performance.now() - t0W;

    const t1W = performance.now();
    for (let f = 1; f <= frames; f++) gw.tick(dt, { syncObjects: false, syncDOM: false });
    const wasmTickMs = performance.now() - t1W;

    return {
        N, frames,
        jsCreateMs, jsTickMs, jsTotalMs: jsCreateMs + jsTickMs,
        wasmCreateMs, wasmTickMs, wasmTotalMs: wasmCreateMs + wasmTickMs,
    };
}

async function benchMockDOM(N, frames) {
    const dt = 1 / 60;
    // Compare batched WASM DOM writer vs manual JS per-target transform updates with GSAP
    officialGsap.globalTimeline.clear();
    const domJs = new Array(N);
    const stateJs = new Array(N);
    for (let i = 0; i < N; i++) {
        domJs[i] = { nodeType: 1, style: { transform: "", opacity: "1" } };
        stateJs[i] = { x: 0, y: 0, rotation: 0, opacity: 1 };
    }
    const t0Js = performance.now();
    const tw = officialGsap.to(stateJs, {
        x: 400, y: 200, rotation: 180, opacity: 0.2,
        duration: frames / 60, ease: "power2.out",
        onUpdate: () => {
            for (let i = 0; i < N; i++) {
                const s = stateJs[i];
                const st = domJs[i].style;
                st.transform = `translate3d(${s.x}px,${s.y}px,0px) rotate(${s.rotation}deg)`;
                st.opacity = String(s.opacity);
            }
        },
    });
    for (let f = 1; f <= frames; f++) tw.totalTime(f * dt);
    const jsMs = performance.now() - t0Js;
    tw.kill();

    const gw = await createGsapWasm(wasmBytes, { maxTargets: N + 16, maxTweens: N + 16 });
    const domWasm = new Array(N);
    for (let i = 0; i < N; i++) {
        domWasm[i] = { nodeType: 1, style: { transform: "", opacity: "1" } };
    }
    const t0W = performance.now();
    const grp = gw.registerDOMGroup(domWasm);
    grp.to({
        x: 400, y: 200, rotation: 180, opacity: 0.2,
        duration: frames / 60, ease: "power2.out",
    });
    for (let f = 1; f <= frames; f++) gw.tick(dt, { syncObjects: false, syncDOM: true });
    const wasmMs = performance.now() - t0W;

    return { N, frames, jsMs, wasmMs };
}

console.log("==========================================================================");
console.log("  GSAP-C (C11 + Zero-Runtime 35KB WASM) vs Official GSAP 3.15.1 (JS)");
console.log(`  Node.js ${process.version} | ${process.arch} | ${process.platform}`);
console.log("==========================================================================\n");

// Warmup V8 JIT & WASM Tier-Up
await benchBulkSoA(1000, 30, "power2.out");

const results = [];
for (const [N, frames, ease] of [
    [1000, 120, "power2.out"],
    [10000, 120, "power2.out"],
    [50000, 120, "power2.out"],
    [50000, 120, "elastic.out"],
]) {
    const r = await benchBulkSoA(N, frames, ease);
    results.push(r);
    console.log(`[Bulk ${N.toLocaleString()} targets x ${frames} frames | ease=${ease}]`);
    console.log(`  Official GSAP 3.15.1   : create=${formatMs(r.jsCreateMs).padStart(9)} | tick=${formatMs(r.jsTickMs).padStart(9)} | total=${formatMs(r.jsTotalMs).padStart(9)}  (per-frame ${(r.jsTickMs / frames).toFixed(3)} ms)`);
    console.log(`  GSAP-C WASM (SoA)      : create=${formatMs(r.wasmCreateMs).padStart(9)} | tick=${formatMs(r.wasmTickMs).padStart(9)} | total=${formatMs(r.wasmTotalMs).padStart(9)}  (per-frame ${(r.wasmTickMs / frames).toFixed(3)} ms)  --> TICK ${fmtSpeedup(r.jsTickMs, r.wasmTickMs)}, TOTAL ${fmtSpeedup(r.jsTotalMs, r.wasmTotalMs)}`);
    console.log(`  GSAP-C WASM (JS Sync)  : create=${formatMs(r.syncCreateMs).padStart(9)} | tick=${formatMs(r.syncTickMs).padStart(9)} | total=${formatMs(r.syncTotalMs).padStart(9)}  (per-frame ${(r.syncTickMs / frames).toFixed(3)} ms)  --> TICK ${fmtSpeedup(r.jsTickMs, r.syncTickMs)}`);
    console.log(`  Parity Checksum        : GSAP=${r.jsChecksum.toFixed(4)} vs WASM=${r.wasmChecksum.toFixed(4)}\n`);
}

const st = await benchGridStagger(100, 200, 120);
console.log(`[2D Grid Stagger 100x200 (${st.N.toLocaleString()} targets) x ${st.frames} frames | elastic.out | from:"center"]`);
console.log(`  Official GSAP 3.15.1   : create=${formatMs(st.jsCreateMs).padStart(9)} | tick=${formatMs(st.jsTickMs).padStart(9)} | total=${formatMs(st.jsTotalMs).padStart(9)}`);
console.log(`  GSAP-C WASM (SoA)      : create=${formatMs(st.wasmCreateMs).padStart(9)} | tick=${formatMs(st.wasmTickMs).padStart(9)} | total=${formatMs(st.wasmTotalMs).padStart(9)}  --> TOTAL ${fmtSpeedup(st.jsTotalMs, st.wasmTotalMs)}\n`);

const dm = await benchMockDOM(5000, 120);
console.log(`[Batched DOM Style Flush (${dm.N.toLocaleString()} mock elements x ${dm.frames} frames | 4 props)]`);
console.log(`  Official GSAP + JS loop: ${formatMs(dm.jsMs)}`);
console.log(`  GSAP-C WASM + Batcher  : ${formatMs(dm.wasmMs)}  --> ${fmtSpeedup(dm.jsMs, dm.wasmMs)}\n`);

// Physics2D + MotionPath WASM throughput (10,000 particles x 120 frames)
{
    const N = 10000, frames = 120, dt = 1 / 60;
    const gw = await createGsapWasm(wasmBytes, { maxTargets: N + 16, maxTweens: N + 16 });
    const grp = gw.createTargetGroup(N);
    const mpId = gw.registerMotionPath([[0, 0, 100, 0, 200, 200, 400, 100]]);
    const t0 = performance.now();
    for (let i = 0; i < N; i++) {
        const h = gw._w.wasm_tween_begin(i, 0, 2.0, 0.0, 5, 0, 0, 0, 0, 0, 0, 0, 0);
        gw._w.wasm_tween_attach_motionpath(h, mpId, 1);
        gw._w.wasm_tween_commit(h, 0, 0);
    }
    const mpCreate = performance.now() - t0;
    const t1 = performance.now();
    for (let f = 0; f < frames; f++) gw.tick(dt, { syncObjects: false, syncDOM: false });
    const mpTick = performance.now() - t1;
    console.log(`[WASM MotionPath + autoRotate (${N.toLocaleString()} targets x ${frames} frames)]`);
    console.log(`  GSAP-C WASM (SoA)      : create=${formatMs(mpCreate).padStart(9)} | tick=${formatMs(mpTick).padStart(9)}  (per-frame ${(mpTick / frames).toFixed(3)} ms, end=(${grp.x[0].toFixed(1)},${grp.y[0].toFixed(1)}))\n`);
}

