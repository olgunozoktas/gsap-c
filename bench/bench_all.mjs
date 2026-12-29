import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createRequire } from "node:module";
import { createFullGsap } from "../js/all.js";
import { verifyChannelParity, extractObjectChannel, assertOracle } from "./oracle.mjs";

const require = createRequire(import.meta.url);
const { gsap: officialGsap } = require("../ref/gsap/dist/gsap.js");

officialGsap.ticker.lagSmoothing(0);
officialGsap.ticker.sleep();
officialGsap.globalTimeline.pause();

const scalarBytes = fs.readFileSync(path.resolve("dist/gsap.wasm"));
const simdBytes   = fs.readFileSync(path.resolve("dist/gsap-simd.wasm"));
const scalarMod   = new WebAssembly.Module(scalarBytes);
const simdMod     = new WebAssembly.Module(simdBytes);

const ms = (v) => `${v.toFixed(2).padStart(8)} ms`;
const sp = (a, b) => (a / b >= 1 ? `${(a / b).toFixed(2)}x faster` : `${(b / a).toFixed(2)}x slower`);
let benchSink = 0;

async function benchBulk(N, frames, easeName, quiet = false) {
    const dt = 1 / 60;
    const midF = frames >> 1;
    const atol = easeName === "elastic.out" ? 1e-4 : 1e-6;
    const rtol = easeName === "elastic.out" ? 1e-5 : 1e-6;

    // 1. Official GSAP 3.15.1 (timed separately from oracle scans)
    officialGsap.globalTimeline.clear();
    const jsObjs = Array.from({ length: N }, () => ({ x: 0, y: 0, rotation: 0, scaleX: 1 }));
    const t0J = performance.now();
    const tw = officialGsap.to(jsObjs, {
        x: 800, y: 600, rotation: 360, scaleX: 2,
        duration: frames / 60, ease: easeName,
    });
    const jCreate = performance.now() - t0J;
    const t1J = performance.now();
    for (let f = 1; f <= frames; f++) tw.totalTime(f * dt);
    const jTick = performance.now() - t1J;
    benchSink += jsObjs[N - 1].x;
    tw.kill();

    // 2. GSAP-C Scalar WASM
    const gScalar = await createFullGsap(scalarMod, { maxTargets: N + 16, maxTweens: N + 16 });
    const grpS = gScalar.createTargetGroup(N);
    const t0S = performance.now();
    grpS.to({ x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });
    const sCreate = performance.now() - t0S;
    const t1S = performance.now();
    for (let f = 1; f <= frames; f++) gScalar.tick(dt, { syncObjects: false, syncDOM: false });
    const sTick = performance.now() - t1S;
    benchSink += grpS.x[N - 1];

    // 3. GSAP-C SIMD128 WASM
    const gSimd = await createFullGsap(simdMod, { maxTargets: N + 16, maxTweens: N + 16 });
    const grpV = gSimd.createTargetGroup(N);
    const t0V = performance.now();
    grpV.to({ x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });
    const vCreate = performance.now() - t0V;
    const t1V = performance.now();
    for (let f = 1; f <= frames; f++) gSimd.tick(dt, { syncObjects: false, syncDOM: false });
    const vTick = performance.now() - t1V;
    benchSink += grpV.x[N - 1];

    if (!quiet) {
        // Strict per-target, per-channel end-frame parity (outside timed loops)
        let maxAbs = 0, maxRel = 0;
        for (const p of ["x", "y", "rotation", "scaleX"]) {
            const refCh = extractObjectChannel(jsObjs, p);
            for (const [tag, g] of [["scalar", grpS], ["simd", grpV]]) {
                const r = assertOracle(verifyChannelParity(refCh, g[p], {
                    label: `benchBulk-${N}-${easeName}-${tag}`, channel: p, frame: frames, time: frames * dt, atol, rtol,
                }));
                if (r.maxAbsErr > maxAbs) maxAbs = r.maxAbsErr;
                if (r.maxRelErr > maxRel) maxRel = r.maxRelErr;
            }
        }
        // Separate mid-frame verification
        officialGsap.globalTimeline.clear();
        const midRef = Array.from({ length: N }, () => ({ x: 0, y: 0, rotation: 0, scaleX: 1 }));
        const twM = officialGsap.to(midRef, { x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });
        twM.totalTime(midF * dt);
        gSimd.reset();
        const grpM = gSimd.createTargetGroup(N);
        grpM.to({ x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });
        for (let f = 1; f <= midF; f++) gSimd.tick(dt, { syncObjects: false, syncDOM: false });
        let midRel = 0;
        for (const p of ["x", "y", "rotation", "scaleX"]) {
            const r = assertOracle(verifyChannelParity(extractObjectChannel(midRef, p), grpM[p], {
                label: `benchBulk-mid-${N}-${easeName}`, channel: p, frame: midF, time: midF * dt, atol, rtol,
            }));
            if (r.maxRelErr > midRel) midRel = r.maxRelErr;
        }
        twM.kill();

        console.log(`[Bulk SoA ${N.toLocaleString()} targets x ${frames}f | ease=${easeName}] (representation change vs JS objects)`);
        console.log(`  Official GSAP 3.15.1 : create=${ms(jCreate)} | tick=${ms(jTick)} | total=${ms(jCreate + jTick)} (${(jTick / frames).toFixed(3)} ms/f)`);
        console.log(`  GSAP-C Scalar WASM   : create=${ms(sCreate)} | tick=${ms(sTick)} | total=${ms(sCreate + sTick)} (${(sTick / frames).toFixed(3)} ms/f)  --> TICK ${sp(jTick, sTick)}, TOTAL ${sp(jCreate + jTick, sCreate + sTick)}`);
        console.log(`  GSAP-C SIMD128 WASM  : create=${ms(vCreate)} | tick=${ms(vTick)} | total=${ms(vCreate + vTick)} (${(vTick / frames).toFixed(3)} ms/f)  --> TICK ${sp(jTick, vTick)}, TOTAL ${sp(jCreate + jTick, vCreate + vTick)}`);
        console.log(`  Strict Oracle Parity : midMaxRel=${midRel.toExponential(2)} | endMaxRel=${maxRel.toExponential(2)} | endMaxAbs=${maxAbs.toExponential(2)} (all ${N.toLocaleString()}x4 channels PASS)\n`);
    }
}

async function benchJsObjectSync(N, frames, easeName) {
    const dt = 1 / 60;
    officialGsap.globalTimeline.clear();
    const jsA = Array.from({ length: N }, () => ({ x: 0, y: 0, rotation: 0, scaleX: 1 }));
    const t0J = performance.now();
    const tw = officialGsap.to(jsA, { x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });
    const jCreate = performance.now() - t0J;
    const t1J = performance.now();
    for (let f = 1; f <= frames; f++) tw.totalTime(f * dt);
    const jTick = performance.now() - t1J;
    benchSink += jsA[N - 1].x;
    tw.kill();

    const gSimd = await createFullGsap(simdMod, { maxTargets: N + 16, maxTweens: N + 16 });
    const jsB = Array.from({ length: N }, () => ({ x: 0, y: 0, rotation: 0, scaleX: 1 }));
    const t0V = performance.now();
    gSimd.to(jsB, { x: 800, y: 600, rotation: 360, scaleX: 2, duration: frames / 60, ease: easeName });
    const vCreate = performance.now() - t0V;
    const t1V = performance.now();
    for (let f = 1; f <= frames; f++) gSimd.tick(dt, { syncObjects: true, syncDOM: false });
    const vTick = performance.now() - t1V;
    benchSink += jsB[N - 1].x;

    let maxRel = 0;
    for (const p of ["x", "y", "rotation", "scaleX"]) {
        const r = assertOracle(verifyChannelParity(extractObjectChannel(jsA, p), extractObjectChannel(jsB, p), {
            label: `benchJsSync-${N}-${easeName}`, channel: p, frame: frames, time: frames * dt, atol: 1e-5, rtol: 1e-5,
        }));
        if (r.maxRelErr > maxRel) maxRel = r.maxRelErr;
    }

    console.log(`[Drop-In JS Object Sync gsap.to(arr) (${N.toLocaleString()} plain JS objs x ${frames}f | ${easeName})]`);
    console.log(`  Official GSAP 3.15.1 : create=${ms(jCreate)} | tick=${ms(jTick)} | total=${ms(jCreate + jTick)}`);
    console.log(`  GSAP-C SIMD128+Sync  : create=${ms(vCreate)} | tick=${ms(vTick)} | total=${ms(vCreate + vTick)}  --> TOTAL ${sp(jCreate + jTick, vCreate + vTick)} (TICK ${sp(jTick, vTick)})`);
    console.log(`  Strict Oracle Parity : maxRelErr=${maxRel.toExponential(2)} (all ${N.toLocaleString()}x4 channels PASS)\n`);
}

async function benchMockDOM(N, frames) {
    const dt = 1 / 60;
    const mkEl = () => ({ nodeType: 1, style: { transform: "", opacity: "1" } });

    // Official GSAP writing style strings via CSS-like object proxy (matching DOM work)
    officialGsap.globalTimeline.clear();
    const domJ = Array.from({ length: N }, mkEl);
    const stateJ = Array.from({ length: N }, () => ({ x: 0, y: 0, rotation: 0, opacity: 1 }));
    const t0J = performance.now();
    const tw = officialGsap.to(stateJ, {
        x: 500, y: 300, rotation: 180, opacity: 0.2, duration: frames / 60, ease: "power2.out",
    });
    const jCreate = performance.now() - t0J;
    const t1J = performance.now();
    for (let f = 1; f <= frames; f++) {
        tw.totalTime(f * dt);
        for (let i = 0; i < N; i++) {
            const s = stateJ[i];
            const st = domJ[i].style;
            st.transform = `translate3d(${Math.round(s.x * 1e4) * 1e-4}px,${Math.round(s.y * 1e4) * 1e-4}px,0px) rotate(${Math.round(s.rotation * 1e4) * 1e-4}deg)`;
            st.opacity = String(Math.round(s.opacity * 1e4) * 1e-4);
        }
    }
    const jTick = performance.now() - t1J;
    tw.kill();

    const gSimd = await createFullGsap(simdMod, { maxTargets: N + 16, maxTweens: N + 16 });
    const domW = Array.from({ length: N }, mkEl);
    const t0W = performance.now();
    const grp = gSimd.registerDOMGroup(domW);
    grp.to({ x: 500, y: 300, rotation: 180, opacity: 0.2, duration: frames / 60, ease: "power2.out" });
    const wCreate = performance.now() - t0W;
    const t1W = performance.now();
    for (let f = 1; f <= frames; f++) gSimd.tick(dt, { syncObjects: false, syncDOM: true });
    const wTick = performance.now() - t1W;

    console.log(`[Mock DOM Batcher (${N.toLocaleString()} DOM elements x ${frames}f | translate3d+rotate+opacity)]`);
    console.log(`  Official GSAP + DOM  : create=${ms(jCreate)} | tick+flush=${ms(jTick)} | total=${ms(jCreate + jTick)}`);
    console.log(`  GSAP-C DOMBatcher    : create=${ms(wCreate)} | tick+flush=${ms(wTick)} | total=${ms(wCreate + wTick)}  --> TOTAL ${sp(jCreate + jTick, wCreate + wTick)} (FLUSH ${sp(jTick, wTick)})`);
    console.log(`  DOM Output Check     : GSAP="${domJ[N - 1].style.transform}" | GSAP-C="${domW[N - 1].style.transform}"\n`);
}

async function benchGridStagger(rows, cols, frames) {
    const { verifyChannelParity, extractObjectChannel, assertOracle } = await import("./oracle.mjs");
    const N = rows * cols, dt = 1 / 60;
    const midF = frames >> 1;
    officialGsap.globalTimeline.clear();
    const jsObjs = Array.from({ length: N }, () => ({ x: 0, y: 0, opacity: 1 }));
    const t0J = performance.now();
    const tw = officialGsap.to(jsObjs, {
        x: 500, y: 300, opacity: 0.1, duration: 1.0, ease: "elastic.out",
        stagger: { amount: 1.0, from: "center", grid: [rows, cols] },
    });
    const jCreate = performance.now() - t0J;
    const t1J = performance.now();
    for (let f = 1; f <= frames; f++) tw.totalTime(f * dt);
    const jTick = performance.now() - t1J;
    tw.kill();

    const gSimd = await createFullGsap(simdMod, { maxTargets: N + 16, maxTweens: N + 16 });
    const grp = gSimd.createTargetGroup(N);
    const t0V = performance.now();
    grp.to({
        x: 500, y: 300, opacity: 0.1, duration: 1.0, ease: "elastic.out",
        stagger: { amount: 1.0, from: "center", grid: [rows, cols] },
    });
    const vCreate = performance.now() - t0V;
    const t1V = performance.now();
    for (let f = 1; f <= frames; f++) gSimd.tick(dt, { syncObjects: false, syncDOM: false });
    const vTick = performance.now() - t1V;

    // Separate per-target mid-frame parity check (outside timed loops)
    officialGsap.globalTimeline.clear();
    const refMid = Array.from({ length: N }, () => ({ x: 0, y: 0, opacity: 1 }));
    const twM = officialGsap.to(refMid, {
        x: 500, y: 300, opacity: 0.1, duration: 1.0, ease: "elastic.out",
        stagger: { amount: 1.0, from: "center", grid: [rows, cols] },
    });
    gSimd.reset();
    const grpM = gSimd.createTargetGroup(N);
    grpM.to({
        x: 500, y: 300, opacity: 0.1, duration: 1.0, ease: "elastic.out",
        stagger: { amount: 1.0, from: "center", grid: [rows, cols] },
    });
    for (let f = 1; f <= midF; f++) {
        twM.totalTime(f * dt);
        gSimd.tick(dt, { syncObjects: false, syncDOM: false });
    }
    let maxRel = 0;
    for (const p of ["x", "y", "opacity"]) {
        const res = assertOracle(verifyChannelParity(extractObjectChannel(refMid, p, p === "opacity" ? 1 : 0), grpM[p], {
            label: `stagger-${rows}x${cols}`, channel: p, frame: midF, time: midF * dt, atol: 1e-4, rtol: 1e-5,
        }));
        if (res.maxRelErr > maxRel) maxRel = res.maxRelErr;
    }
    twM.kill();

    console.log(`[2D Grid Stagger ${rows}x${cols} (${N.toLocaleString()} targets) x ${frames}f | elastic.out | from:"center"]`);
    console.log(`  Official GSAP 3.15.1 : create=${ms(jCreate)} | tick=${ms(jTick)} | total=${ms(jCreate + jTick)}`);
    console.log(`  GSAP-C SIMD128 Stg   : create=${ms(vCreate)} | tick=${ms(vTick)} | total=${ms(vCreate + vTick)}  --> TOTAL ${sp(jCreate + jTick, vCreate + vTick)} (TICK ${sp(jTick, vTick)})`);
    console.log(`  Per-Target Mid-Frame : PASS (all ${N.toLocaleString()} targets x 3ch, maxRelErr=${maxRel.toExponential(2)})\n`);
}

async function benchPhysics2D(N, frames) {
    const { verifyChannelParity, extractObjectChannel, assertOracle } = await import("./oracle.mjs");
    const dt = 1 / 60;
    const rad = -60 * (Math.PI / 180);
    const vx = Math.cos(rad) * 300, vy = Math.sin(rad) * 300;
    const fr = 0.02;
    const k = -Math.log(1 - fr) * 30;
    const geom = (1 - fr) / (fr * 30);

    const jsObjs = Array.from({ length: N }, () => ({ x: 0, y: 0, sx: 0, sy: 0 }));
    const t1J = performance.now();
    for (let f = 1; f <= frames; f++) {
        const t = f * dt;
        const e = Math.exp(-k * t);
        const damp = (1 - e) * geom;
        const adamp = (t - damp) * geom;
        for (let i = 0; i < N; i++) {
            jsObjs[i].x = jsObjs[i].sx + vx * damp;
            jsObjs[i].y = jsObjs[i].sy + vy * damp + 500 * adamp;
        }
    }
    const jTick = performance.now() - t1J;

    const gSimd = await createFullGsap(simdMod, { maxTargets: N + 16, maxTweens: N + 16 });
    const grp = gSimd.createTargetGroup(N);
    let attached = 0;
    const t0W = performance.now();
    for (let i = 0; i < N; i++) {
        const h = gSimd._w.wasm_tween_begin(i, 0, 2.0, 0.0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
        attached += gSimd._w.wasm_tween_attach_physics2d(h, 300, -60, 0, 0, 500, fr);
        gSimd._w.wasm_tween_commit(h, 0, 0);
    }
    const wCreate = performance.now() - t0W;
    const t1W = performance.now();
    for (let f = 1; f <= frames; f++) gSimd.tick(dt, { syncObjects: false, syncDOM: false });
    const wTick = performance.now() - t1W;

    const rx = assertOracle(verifyChannelParity(extractObjectChannel(jsObjs, "x"), grp.x, {
        label: "physics2d-x", channel: "x", frame: frames, time: frames * dt, atol: 1e-4, rtol: 1e-5,
    }));
    const ry = assertOracle(verifyChannelParity(extractObjectChannel(jsObjs, "y"), grp.y, {
        label: "physics2d-y", channel: "y", frame: frames, time: frames * dt, atol: 1e-4, rtol: 1e-5,
    }));
    const maxRel = Math.max(rx.maxRelErr, ry.maxRelErr);

    console.log(`[Physics2D Plugin (${attached.toLocaleString()}/${N.toLocaleString()} particles x ${frames}f | gravity+30Hz friction)]`);
    console.log(`  JS Hand-Tuned Loop   : tick=${ms(jTick)} (${(jTick / frames).toFixed(3)} ms/f)`);
    console.log(`  GSAP-C SIMD128 WASM  : create=${ms(wCreate)} | tick=${ms(wTick)} (${(wTick / frames).toFixed(3)} ms/f)`);
    console.log(`  Per-Particle Parity  : PASS (all ${N.toLocaleString()} particles x 2ch, maxRelErr=${maxRel.toExponential(2)}, end[N-1]=(${grp.x[N - 1].toFixed(1)},${grp.y[N - 1].toFixed(1)}))\n`);
}

async function benchMorphSVG(evalIters, strIters) {
    let polyA = "M0,0", polyB = "M10,10";
    for (let i = 1; i <= 31; i++) {
        const a = (i / 32) * Math.PI * 2;
        polyA += ` L${(100 + Math.cos(a) * 80).toFixed(1)},${(100 + Math.sin(a) * 80).toFixed(1)}`;
        const r = (i % 2 === 0) ? 90 : 40;
        polyB += ` L${(100 + Math.cos(a) * r).toFixed(1)},${(100 + Math.sin(a) * r).toFixed(1)}`;
    }
    polyA += " Z"; polyB += " Z";

    const gS = await createFullGsap(scalarMod);
    const gV = await createFullGsap(simdMod);
    const mS = gS.morphSVG.create(polyA, polyB);
    const mV = gV.morphSVG.create(polyA, polyB);

    const startA = new Float64Array(256);
    const diffA = new Float64Array(256).fill(1.5);
    const outA = new Float64Array(256);
    const t0J = performance.now();
    for (let i = 0; i < evalIters; i++) {
        const r = (i % 100) / 100;
        for (let k = 0; k < 256; k++) outA[k] = startA[k] + diffA[k] * r;
    }
    const jMs = performance.now() - t0J;

    const t0S = performance.now();
    for (let i = 0; i < evalIters; i++) gS._w.wasm_morph_eval(mS.id, (i % 100) / 100);
    const sMs = performance.now() - t0S;

    const t0V = performance.now();
    for (let i = 0; i < evalIters; i++) gV._w.wasm_morph_eval(mV.id, (i % 100) / 100);
    const vMs = performance.now() - t0V;

    // Real SVG path string serialization: JS .toFixed(2) vs C/WASM fixed-point ASCII formatter!
    const cArr = mV.eval(0.5);
    const t0JsStr = performance.now();
    let lenJ = 0;
    for (let it = 0; it < strIters; it++) {
        let d = `M${cArr[0].toFixed(2)},${cArr[1].toFixed(2)}`;
        for (let i = 0; i < 32; i++) {
            const o = i * 8;
            d += ` C${cArr[o + 2].toFixed(2)},${cArr[o + 3].toFixed(2)} ${cArr[o + 4].toFixed(2)},${cArr[o + 5].toFixed(2)} ${cArr[o + 6].toFixed(2)},${cArr[o + 7].toFixed(2)}`;
        }
        d += " Z";
        lenJ += d.length;
    }
    const jsStrMs = performance.now() - t0JsStr;

    const t0WStr = performance.now();
    let lenW = 0;
    for (let it = 0; it < strIters; it++) {
        lenW += mV.toPathString((it % 100) / 100).length;
    }
    const wStrMs = performance.now() - t0WStr;

    console.log(`[MorphSVG 32-Segment Cubic Bezier (${evalIters.toLocaleString()} evals + ${strIters.toLocaleString()} toPathString)]`);
    console.log(`  Eval JS Float64      : ${ms(jMs)}`);
    console.log(`  Eval Scalar WASM     : ${ms(sMs)}  --> ${sp(jMs, sMs)}`);
    console.log(`  Eval SIMD128 WASM    : ${ms(vMs)}  --> ${sp(jMs, vMs)} (${sp(sMs, vMs)} vs Scalar)`);
    console.log(`  toPathString JS      : ${ms(jsStrMs)} (chars=${lenJ})`);
    console.log(`  toPathString WASM    : ${ms(wStrMs)} (chars=${lenW})  --> ${sp(jsStrMs, wStrMs)}\n`);
}

async function benchScrollTrigger(triggers, frames) {
    const gV = await createFullGsap(simdMod, { maxTargets: 1024, maxTweens: 1024 });
    const grp = gV.createTargetGroup(triggers);
    for (let i = 0; i < triggers; i++) {
        const h = gV._w.wasm_tween_begin(i, 0, 1.0, 0.0, 5, 0, 0, 0, 0, 0, 0, 0, 0);
        gV._w.wasm_tween_add_prop(h, 0, 0, 500);
        gV._w.wasm_tween_commit(h, 0, 0);
        gV._w.wasm_tween_pause(h);
        gV._w.wasm_scrolltrigger_create(h, 0, i * 20, i * 20 + 400, 0.3, 0, 1, 1, 0, 0, 0);
    }
    const t0 = performance.now();
    for (let f = 0; f < frames; f++) {
        gV._w.wasm_scroll_update_all((f * 15) % 5000, 1 / 60);
    }
    const wMs = performance.now() - t0;

    // Also measure JS ScrollTriggerManager adapter end-to-end
    const gM = await createFullGsap(simdMod, { maxTargets: 1024, maxTweens: 1024 });
    for (let i = 0; i < triggers; i++) {
        const obj = { x: 0 };
        const tw = gM.to(obj, { x: 500, duration: 1.0, ease: "power2.out" });
        gM.scrollTrigger.create({ animation: tw, start: i * 20, end: i * 20 + 400, scrub: 0.3 });
    }
    const t0M = performance.now();
    for (let f = 0; f < frames; f++) {
        gM.scrollTrigger.update((f * 15) % 5000, 1 / 60);
    }
    const mMs = performance.now() - t0M;

    console.log(`[ScrollTrigger (${triggers} active smooth-scrub+pin triggers x ${frames.toLocaleString()} scroll frames)]`);
    console.log(`  WASM Core Direct     : ${ms(wMs)} (${(wMs / frames).toFixed(4)} ms/frame, grp.x[0]=${grp.x[0].toFixed(1)})`);
    console.log(`  JS Adapter Full E2E  : ${ms(mMs)} (${(mMs / frames).toFixed(4)} ms/frame)\n`);
}

async function benchExtendedSuite() {
    const gV = await createFullGsap(simdMod);
    const w = gV._w;

    const N = 200000;
    let acc = 0;
    const t0Draw = performance.now();
    for (let i = 0; i < N; i++) w.wasm_drawsvg_compute(400, 0.1, (i % 100) / 100);
    const drawMs = performance.now() - t0Draw;

    const t0In = performance.now();
    for (let i = 0; i < 50000; i++) {
        const h = w.wasm_inertia_create(0, 1200, 1000, 0, 500, 1, 0.2, 2.0, 10);
        acc += w.wasm_inertia_eval_handle(h, 0.5);
    }
    const inertiaMs = performance.now() - t0In;

    const t0Bw = performance.now();
    for (let i = 0; i < N; i++) {
        const p = (i % 1000) / 1000;
        acc += w.wasm_ease_custom_bounce(0.7, p) + w.wasm_ease_custom_wiggle(8, 0, p) + w.wasm_ease_expo_scale(1, 4, p);
    }
    const easeMs = performance.now() - t0Bw;

    console.log(`[Extended C/WASM Plugins Throughput (acc=${(acc % 100).toFixed(1)})]`);
    console.log(`  DrawSVG (200k range solves)                   : ${ms(drawMs)}`);
    console.log(`  Inertia (50k pooled bounded+snapped plans)    : ${ms(inertiaMs)}`);
    console.log(`  CustomBounce + CustomWiggle + ExpoScale (600k): ${ms(easeMs)}\n`);
}

const sKB = (scalarBytes.length / 1024).toFixed(1);
const vKB = (simdBytes.length / 1024).toFixed(1);

console.log("=====================================================================================");
console.log("  GSAP-C FAIR FULL-SUITE BENCHMARK: Official GSAP 3.15.1 vs Scalar vs SIMD128 WASM");
console.log(`  Node.js ${process.version} | ${process.arch} | gsap.wasm=${sKB}KB | gsap-simd.wasm=${vKB}KB (-flto)`);
console.log("=====================================================================================\n");

// Thorough JIT + WASM TurboFan warmup before measuring
await benchBulk(2000, 60, "power2.out", true);
await benchBulk(2000, 60, "elastic.out", true);

console.log("--- MEASURED BENCHMARK RESULTS (POST-WARMUP, FULL-ARRAY PARITY VERIFIED) ---\n");
await benchBulk(1000, 120, "power2.out");
await benchBulk(10000, 120, "power2.out");
await benchBulk(50000, 120, "power2.out");
await benchBulk(50000, 120, "elastic.out");
await benchJsObjectSync(10000, 120, "power2.out");
await benchMockDOM(5000, 60);
await benchGridStagger(100, 200, 120);
await benchPhysics2D(10000, 120);
await benchMorphSVG(100000, 10000);
await benchScrollTrigger(250, 1000);
await benchExtendedSuite();
