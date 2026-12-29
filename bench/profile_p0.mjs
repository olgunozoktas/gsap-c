// P0 Stage-by-Stage Micro-Profiler (Section 5: measure BEFORE changing production code!)
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createFullGsap } from "../js/all.js";

const simdMod = new WebAssembly.Module(fs.readFileSync(path.resolve("dist/gsap-simd.wasm")));
const scalarMod = new WebAssembly.Module(fs.readFileSync(path.resolve("dist/gsap.wasm")));

async function profileJsSync10k() {
    const N = 10000, frames = 120, dt = 1 / 60;
    const g = await createFullGsap(simdMod, { maxTargets: N + 32, maxTweens: N + 32 });

    // Warmup
    for (let w = 0; w < 3; w++) {
        g.reset();
        const arr = Array.from({ length: N }, () => ({ x: 0, y: 0, rotation: 0, scaleX: 1 }));
        g.to(arr, { x: 800, y: 600, rotation: 360, scaleX: 2, duration: 2, ease: "power2.out" });
        for (let f = 0; f < frames; f++) g.tick(dt, { syncObjects: true, syncDOM: false });
    }

    // Profile instrumented vs uninstrumented
    g.reset();
    const arr0 = Array.from({ length: N }, () => ({ x: 0, y: 0, rotation: 0, scaleX: 1 }));
    const tC0 = performance.now();
    g.to(arr0, { x: 800, y: 600, rotation: 360, scaleX: 2, duration: 2, ease: "power2.out" });
    const rawCreate = performance.now() - tC0;
    const tT0 = performance.now();
    for (let f = 0; f < frames; f++) g.tick(dt, { syncObjects: true, syncDOM: false });
    const rawTick = performance.now() - tT0;

    // Detailed stage breakdown
    g.reset();
    const arr = Array.from({ length: N }, () => ({ x: 0, y: 0, rotation: 0, scaleX: 1 }));
    const tCreate0 = performance.now();
    g.to(arr, { x: 800, y: 600, rotation: 360, scaleX: 2, duration: 2, ease: "power2.out" });
    const createMs = performance.now() - tCreate0;

    let msEnsure = 0, msSetTrack = 0, msWasmTick = 0, msSyncDirty = 0, msDrivers = 0, msEvents = 0;
    let totalDirty = 0;
    for (let f = 0; f < frames; f++) {
        let a = performance.now();
        g._ensureViews();
        let b = performance.now();
        g._w.wasm_set_track_dirty(1);
        let c = performance.now();
        const dc = g._w.wasm_tick(dt);
        totalDirty += dc;
        let d = performance.now();
        if (dc > 0) g._syncDirty(true, false, false);
        let e = performance.now();
        if (g._jsPropDrivers.size > 0) g._syncJsPropDrivers();
        let h = performance.now();
        if (g._callbacks.size > 0) g._dispatchEvents();
        let z = performance.now();
        msEnsure += b - a;
        msSetTrack += c - b;
        msWasmTick += d - c;
        msSyncDirty += e - d;
        msDrivers += h - e;
        msEvents += z - h;
    }

    console.log("=== [PROFILE 1] 10,000 JS Objects x 120f (power2.out) ===");
    console.log(`  Uninstrumented : create=${rawCreate.toFixed(2)}ms | tick=${rawTick.toFixed(2)}ms | total=${(rawCreate + rawTick).toFixed(2)}ms`);
    console.log(`  Create         : ${createMs.toFixed(2)}ms`);
    console.log(`  _ensureViews   : ${msEnsure.toFixed(3)}ms`);
    console.log(`  set_track_dirty: ${msSetTrack.toFixed(3)}ms (120 boundary calls)`);
    console.log(`  wasm_tick      : ${msWasmTick.toFixed(2)}ms (dirty targets written=${totalDirty.toLocaleString()})`);
    console.log(`  _syncDirty (JS): ${msSyncDirty.toFixed(2)}ms (${(msSyncDirty / (msWasmTick + msSyncDirty) * 100).toFixed(1)}% of tick!)`);
    console.log(`  drivers+events : ${(msDrivers + msEvents).toFixed(3)}ms\n`);
}

async function profileBulk50k() {
    const N = 50000, frames = 120, dt = 1 / 60;
    const gScal = await createFullGsap(scalarMod, { maxTargets: N + 32, maxTweens: 64 });
    const gSimd = await createFullGsap(simdMod, { maxTargets: N + 32, maxTweens: 64 });

    console.log("=== [PROFILE 2] 50,000 Bulk SoA x 120f (Uniform vs Heterogeneous starts) ===");
    for (const hetero of [false, true]) {
        for (const [tag, g] of [["Scalar", gScal], ["SIMD128", gSimd]]) {
            // Warmup + 5 runs median
            const times = [];
            for (let r = 0; r < 6; r++) {
                g.reset();
                const grp = g.createTargetGroup(N);
                if (hetero) {
                    for (let i = 0; i < N; i++) { grp.x[i] = i * 0.01; grp.y[i] = -i * 0.01; grp.rotation[i] = i % 360; }
                }
                grp.to({ x: 800, y: 600, rotation: 360, scaleX: 2, duration: 2, ease: "power2.out" });
                const t0 = performance.now();
                for (let f = 0; f < frames; f++) g.tick(dt, { syncObjects: false, syncDOM: false });
                const ms = performance.now() - t0;
                if (r > 0) times.push(ms);
            }
            times.sort((a, b) => a - b);
            console.log(`  ${(hetero ? "Heterogeneous" : "Uniform").padEnd(14)} ${tag.padEnd(8)}: P50=${times[2].toFixed(2)}ms (${(times[2] / frames).toFixed(4)} ms/f)`);
        }
    }
    console.log("");
}

async function profileMockDom5k() {
    const N = 5000, frames = 60, dt = 1 / 60;
    const g = await createFullGsap(simdMod, { maxTargets: N + 32, maxTweens: 64 });
    const mkEl = () => ({ nodeType: 1, style: { transform: "", opacity: "1" } });

    for (let w = 0; w < 2; w++) {
        g.reset();
        const dom = Array.from({ length: N }, mkEl);
        const grp = g.registerDOMGroup(dom);
        grp.to({ x: 500, y: 300, rotation: 180, opacity: 0.2, duration: 1, ease: "power2.out" });
        for (let f = 0; f < frames; f++) g.tick(dt, { syncObjects: false, syncDOM: true });
    }

    g.reset();
    const dom = Array.from({ length: N }, mkEl);
    const tR0 = performance.now();
    const grp = g.registerDOMGroup(dom);
    const regMs = performance.now() - tR0;
    const tTo0 = performance.now();
    grp.to({ x: 500, y: 300, rotation: 180, opacity: 0.2, duration: 1, ease: "power2.out" });
    const toMs = performance.now() - tTo0;

    let msTick = 0, msFlush = 0;
    for (let f = 0; f < frames; f++) {
        g._w.wasm_set_track_dirty(1);
        const a = performance.now();
        const dc = g._w.wasm_tick(dt);
        const b = performance.now();
        g._domBatcher.flush(g._channelsView, g._maxTargets, g._dirtyListView, g._dirtyMaskView, dc);
        const c = performance.now();
        msTick += b - a;
        msFlush += c - b;
    }
    console.log("=== [PROFILE 3] Mock DOM 5,000 x 60f ===");
    console.log(`  registerDOMGroup: ${regMs.toFixed(2)}ms | grp.to: ${toMs.toFixed(2)}ms`);
    console.log(`  wasm_tick       : ${msTick.toFixed(2)}ms | DOMBatcher.flush: ${msFlush.toFixed(2)}ms (${(msFlush / (msTick + msFlush) * 100).toFixed(1)}% of tick!)\n`);
}

async function profileStagger20k() {
    const rows = 100, cols = 200, N = rows * cols, frames = 120, dt = 1 / 60;
    const g = await createFullGsap(simdMod, { maxTargets: N + 32, maxTweens: 64 });
    g.reset();
    const grp = g.createTargetGroup(N);
    const t0 = performance.now();
    grp.to({ x: 500, y: 300, opacity: 0.1, duration: 1.0, ease: "elastic.out", stagger: { amount: 1.0, from: "center", grid: [rows, cols] } });
    const cMs = performance.now() - t0;
    const t1 = performance.now();
    for (let f = 0; f < frames; f++) g.tick(dt, { syncObjects: false, syncDOM: false });
    const kMs = performance.now() - t1;
    console.log("=== [PROFILE 4] 2D Grid Stagger 100x200 (20k) x 120f (elastic.out) ===");
    console.log(`  create=${cMs.toFixed(2)}ms | tick=${kMs.toFixed(2)}ms | total=${(cMs + kMs).toFixed(2)}ms\n`);
}

await profileJsSync10k();
await profileBulk50k();
await profileMockDom5k();
await profileStagger20k();
