import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFullGsap } from "../js/all.js";
import { DOMBatcher } from "../js/dom-batcher.js";
import { runPortableScene } from "../js/replay.js";
import { attachDevInspector } from "../js/inspector.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const wasmBytes = fs.readFileSync(path.join(__dirname, "..", "dist", "gsap-simd.wasm"));

function mockEl() {
    return {
        nodeType: 1,
        style: {
            transform: "",
            opacity: "",
            width: "",
            height: "",
            color: "",
            backgroundColor: "",
        },
    };
}

let passed = 0;
function test(name, fn) {
    return Promise.resolve().then(fn).then(() => {
        passed++;
        console.log(`  PASS: ${name}`);
    });
}

async function main() {
    console.log("=== Running Audit Regression Suite (Reviewers #1-#5 JS/WASM/DOM/Replay/Inspector) ===");

    await test("R1-C1/R3-C3: Tween & Timeline handle 1-1 callbacks stay isolated + onReverseComplete works", async () => {
        const gsap = await createFullGsap(wasmBytes);
        const objA = { x: 0 };
        const objB = { x: 0 };
        const events = [];

        // First timeline gets handle (slot=1, gen=1); first tween ALSO gets (slot=1, gen=1)
        const tl = gsap.timeline({
            onStart: () => events.push("tl:start"),
            onComplete: () => events.push("tl:complete"),
            onReverseComplete: () => events.push("tl:revComplete"),
        });
        tl.to(objA, { x: 100, duration: 0.5, ease: "none" });

        const tw = gsap.to(objB, {
            x: 50,
            duration: 0.25,
            ease: "none",
            onStart: () => events.push("tw:start"),
            onComplete: () => events.push("tw:complete"),
            onReverseComplete: () => events.push("tw:revComplete"),
        });

        for (let i = 0; i < 40; i++) gsap.tick(0.02);
        assert.ok(events.includes("tw:start"), "tween onStart missing");
        assert.ok(events.includes("tw:complete"), "tween onComplete missing");
        assert.ok(events.includes("tl:start"), "timeline onStart missing");
        assert.ok(events.includes("tl:complete"), "timeline onComplete missing");

        tw.reverse();
        tl.reverse();
        for (let i = 0; i < 40; i++) gsap.tick(0.02);
        assert.ok(events.includes("tw:revComplete"), "tween onReverseComplete missing");
        assert.ok(events.includes("tl:revComplete"), "timeline onReverseComplete missing");
    });

    await test("R1-C6: Nested child timeline does not pre-render before parent reaches offset & fires callbacks", async () => {
        const gsap = await createFullGsap(wasmBytes);
        const obj = { x: 10 };
        let childCompleted = 0;
        const child = gsap.timeline({ onComplete: () => { childCompleted++; } });
        child.to(obj, { x: 200, duration: 0.5, ease: "none" });
        const parent = gsap.timeline();
        parent.add(child, 0.5);

        gsap.tick(0.25);
        assert.equal(obj.x, 10, "child timeline must not mutate target before offset 0.5s");
        assert.equal(childCompleted, 0);

        gsap.tick(0.5); // t = 0.75 -> child at 0.25s (50%)
        assert.ok(Math.abs(obj.x - 105) < 1e-6, `expected 105, got ${obj.x}`);

        gsap.tick(0.5); // t = 1.25 -> child finished
        assert.ok(Math.abs(obj.x - 200) < 1e-6, `expected 200, got ${obj.x}`);
        assert.equal(childCompleted, 1, "nested child timeline onComplete must fire");
    });

    await test("R1-C2/R3-C1: Bulk route excludes gsap.set, deduplicates, supports tw.kill() & ctx.revert()", async () => {
        const gsap = await createFullGsap(wasmBytes);
        // 1. gsap.set on 20 targets applies immediately
        const setTargets = Array.from({ length: 20 }, () => ({ x: 0 }));
        gsap.set(setTargets, { x: 77 });
        assert.equal(setTargets[0].x, 77);
        assert.equal(setTargets[19].x, 77);

        // 2. Duplicate target in 20-target list does not corrupt mapping
        const dup = { x: 0 };
        const dupList = Array.from({ length: 20 }, (_, i) => (i === 5 ? dup : { x: 0 }));
        dupList[15] = dup;
        gsap.to(dupList, { x: 100, duration: 0.5, ease: "none" });
        gsap.tick(0.5);
        assert.equal(dup.x, 100);

        // 3. tw.kill() kills bulk-routed 20-target tween
        const killTargets = Array.from({ length: 20 }, () => ({ x: 0 }));
        const tw = gsap.to(killTargets, { x: 100, duration: 1.0, ease: "none" });
        gsap.tick(0.25);
        assert.ok(Math.abs(killTargets[0].x - 25) < 1e-6);
        tw.kill();
        gsap.tick(0.5);
        assert.ok(Math.abs(killTargets[0].x - 25) < 1e-6, "killed bulk tween must stop advancing");

        // 4. ctx.revert() kills & restores bulk-routed 20-target tween
        const revTargets = Array.from({ length: 20 }, () => ({ x: 5 }));
        const ctx = gsap.context(() => {
            gsap.to(revTargets, { x: 99, duration: 1.0, ease: "none" });
        });
        gsap.tick(0.5);
        assert.ok(Math.abs(revTargets[10].x - 52) < 1e-6);
        ctx.revert();
        assert.equal(revTargets[10].x, 5);
        gsap.tick(0.5);
        assert.equal(revTargets[10].x, 5, "reverted bulk tween must remain stopped at initial value");
    });

    await test("R1-C3/R1-C4/R3-C4: Reentrant JS setter in _syncDirty & nested tick() inside callback", async () => {
        const gsap = await createFullGsap(wasmBytes);
        const aux = { y: 0 };
        let setterCalls = 0;
        const target = {
            _x: 0,
            get x() { return this._x; },
            set x(v) {
                this._x = v;
                setterCalls++;
                if (setterCalls === 1) {
                    gsap.set(aux, { y: 123 });
                }
            },
        };
        gsap.to(target, { x: 100, duration: 0.5, ease: "none" });
        gsap.tick(0.25);
        assert.equal(target._x, 50);
        assert.equal(aux.y, 123);
        assert.equal(setterCalls, 1, "reentrant gsap.set inside setter must not recurse infinitely");

        // Nested tick inside callback must not clobber outer event snapshot
        const log = [];
        const a = { x: 0 }, b = { x: 0 }, c = { x: 0 };
        gsap.to(a, {
            x: 10, duration: 0.1,
            onComplete: () => {
                log.push("A");
                gsap.to(c, { x: 30, duration: 0.05, onComplete: () => log.push("C") });
                gsap.tick(0.1);
            },
        });
        gsap.to(b, { x: 20, duration: 0.1, onComplete: () => log.push("B") });
        gsap.tick(0.2);
        assert.deepEqual(log, ["A", "C", "B"]);
    });

    await test("R1-C5/R3-M3: gsap.set({ onComplete }) fires onComplete immediately", async () => {
        const gsap = await createFullGsap(wasmBytes);
        const obj = { x: 0 };
        let called = 0;
        gsap.set(obj, { x: 42, onComplete: () => { called++; } });
        assert.equal(obj.x, 42);
        assert.equal(called, 1);
    });

    await test("R1-H1: Arbitrary JS prop drivers retire on complete, respect delay, and sync on tl.seek", async () => {
        const gsap = await createFullGsap(wasmBytes);
        const obj = { score: 0 };
        gsap.to(obj, { score: 100, duration: 0.2, ease: "none" });
        gsap.tick(0.25);
        assert.equal(obj.score, 100);
        // External mutation after completion must not be overwritten on subsequent ticks
        obj.score = 999;
        gsap.tick(0.1);
        assert.equal(obj.score, 999);

        // Zero-duration with delay must wait until delay elapses
        const obj2 = { score: 1 };
        gsap.to(obj2, { score: 50, duration: 0, delay: 0.2 });
        assert.equal(obj2.score, 1);
        gsap.tick(0.1);
        assert.equal(obj2.score, 1);
        gsap.tick(0.15);
        assert.equal(obj2.score, 50);

        // Timeline seek updates arbitrary JS prop drivers
        const obj3 = { score: 0 };
        const tl = gsap.timeline({ paused: true });
        tl.to(obj3, { score: 200, duration: 1.0, ease: "none" });
        tl.seek(0.5);
        assert.ok(Math.abs(obj3.score - 100) < 1e-6);
    });

    await test("R1-H2: immediateRender:false defers render; tl.from renders immediately by default", async () => {
        const gsap = await createFullGsap(wasmBytes);
        const a = { x: 50 };
        gsap.from(a, { x: 200, duration: 0.5, delay: 0.2, immediateRender: false, ease: "none" });
        assert.equal(a.x, 50, "immediateRender:false must preserve initial value");
        gsap.tick(0.1);
        assert.equal(a.x, 50, "still in delay");
        gsap.tick(0.35); // t=0.45 -> 50% of 0.5s tween from 200 -> 50 => 125
        assert.ok(Math.abs(a.x - 125) < 1e-6, `expected 125, got ${a.x}`);

        const b = { x: 10 };
        const tl = gsap.timeline({ paused: true });
        tl.from(b, { x: 90, duration: 0.5, ease: "none" });
        assert.equal(b.x, 90, "tl.from with default immediateRender must flush immediately");
    });

    await test("R1-H3/R3-H2: quickTo picks up external plain JS mutations", async () => {
        const gsap = await createFullGsap(wasmBytes);
        const obj = { x: 0 };
        const qx = gsap.quickTo(obj, "x", { duration: 1.0, ease: "none" });
        obj.x = 100;
        qx(200);
        gsap.tick(0.5);
        assert.ok(Math.abs(obj.x - 150) < 1e-6, `expected 150, got ${obj.x}`);
    });

    await test("R1-H4: ctx.revert() restores DOM inline styles & arbitrary JS props; ctx.kill() preserves them", async () => {
        const gsap = await createFullGsap(wasmBytes);
        const el = mockEl();
        el.style.opacity = "0.5";
        const obj = { x: 10, customVal: 7 };

        const ctx = gsap.context(() => {
            gsap.to(el, { x: 80, opacity: 1, duration: 0.5, ease: "none" });
            gsap.to(obj, { x: 50, customVal: 77, duration: 0.5, ease: "none" });
        });
        gsap.tick(0.25);
        assert.notEqual(el.style.transform, "");
        assert.ok(obj.customVal > 7);

        ctx.revert();
        assert.equal(el.style.transform, "");
        assert.equal(el.style.opacity, "0.5");
        assert.equal(obj.x, 10);
        assert.equal(obj.customVal, 7);

        const el2 = mockEl();
        const ctx2 = gsap.context(() => {
            gsap.to(el2, { x: 100, duration: 1.0, ease: "none" });
        });
        gsap.tick(0.5);
        const midTf = el2.style.transform;
        ctx2.kill();
        gsap.tick(0.5);
        assert.equal(el2.style.transform, midTf, "ctx.kill() stops animation without reverting styles");
    });

    await test("R1-H6/R1-H7: tl.call survives tl.restart(); killed tween B does not fire queued callback", async () => {
        const gsap = await createFullGsap(wasmBytes);
        let calls = 0;
        const tl = gsap.timeline();
        tl.call(() => { calls++; }, [], 0.1);
        gsap.tick(0.2);
        assert.equal(calls, 1);
        tl.restart();
        gsap.tick(0.2);
        assert.equal(calls, 2, "tl.call must fire again after tl.restart()");

        let bFired = 0;
        const a = { x: 0 }, b = { x: 0 };
        let twB;
        gsap.to(a, { x: 10, duration: 0.1, onComplete: () => twB.kill() });
        twB = gsap.to(b, { x: 20, duration: 0.1, onComplete: () => { bFired++; } });
        gsap.tick(0.2);
        assert.equal(bFired, 0, "tween killed during same-frame callback must not fire");
    });

    await test("R1-H8/R1-H9: overwrite:true spares future timeline children; repeatDelay holds end value", async () => {
        const gsap = await createFullGsap(wasmBytes);
        const obj = { x: 0 };
        const tl = gsap.timeline();
        tl.to(obj, { x: 100, duration: 0.5, ease: "none" }, 0);
        tl.to(obj, { x: 200, duration: 0.5, ease: "none", overwrite: true }, 0.5);
        gsap.tick(0.25);
        assert.ok(Math.abs(obj.x - 50) < 1e-6);
        gsap.tick(0.5); // t=0.75 -> second child 50% (100 -> 200 => 150)
        assert.ok(Math.abs(obj.x - 150) < 1e-6, `expected 150, got ${obj.x}`);

        const rObj = { x: 0 };
        const rTl = gsap.timeline();
        rTl.to(rObj, { x: 100, duration: 0.4, repeat: 1, repeatDelay: 0.4, ease: "none" }, 0);
        gsap.tick(0.6); // in repeatDelay [0.4..0.8] -> should hold at 100
        assert.ok(Math.abs(rObj.x - 100) < 1e-6, `expected 100 during repeatDelay, got ${rObj.x}`);
    });

    await test("R1-M1/R1-M2/R1-M7: fromTo relative toVars, '>' uses previous child end, tl.resume() preserves reverse", async () => {
        const gsap = await createFullGsap(wasmBytes);
        const obj = { x: 0 };
        gsap.fromTo(obj, { x: 10 }, { x: "+=50", duration: 0.5, ease: "none" });
        gsap.tick(0.5);
        assert.ok(Math.abs(obj.x - 60) < 1e-6, `expected 60, got ${obj.x}`);

        const a = { x: 0 }, b = { x: 0 }, c = { x: 0 };
        const tl = gsap.timeline({ paused: true });
        tl.to(a, { x: 100, duration: 5.0, ease: "none" }, 0);
        tl.to(b, { x: 100, duration: 1.0, ease: "none" }, 1.0);
        tl.to(c, { x: 100, duration: 1.0, ease: "none" }, ">"); // prev child b ended at 2.0, not timeline end 5.0!
        tl.seek(2.5);
        assert.ok(Math.abs(c.x - 50) < 1e-6, `expected c.x=50 at t=2.5 (started at 2.0), got ${c.x}`);

        // tl.resume() preserves reversed direction
        const r = { x: 0 };
        const rtl = gsap.timeline();
        rtl.to(r, { x: 100, duration: 1.0, ease: "none" });
        gsap.tick(0.8);
        rtl.reverse();
        rtl.pause();
        rtl.resume();
        gsap.tick(0.3); // should move backwards from 0.8 -> 0.5 => x=50
        assert.ok(Math.abs(r.x - 50) < 1e-6, `expected 50 after reverse+pause+resume, got ${r.x}`);
    });

    await test("R3-C2/R3-H4/R3-M1: _lastTrackDirty recovery, color vs backgroundColor switch, DOMBatcher guards", async () => {
        const gsap = await createFullGsap(wasmBytes);
        gsap.tick(0.016, { syncObjects: false, syncDOM: false });
        const el = mockEl();
        gsap.set(el, { x: 25, color: "#ff0000" });
        assert.equal(el.style.transform, "translate3d(25px,0px,0px)");
        assert.equal(el.style.color, "rgb(255,0,0)");
        gsap.set(el, { backgroundColor: "#00ff00" });
        assert.equal(el.style.backgroundColor, "rgb(0,255,0)");

        // DOMBatcher edge guards: large coords, negative width clamped to 0, 3D Rz*Ry*Rx order, null el, detached buffer
        const el3d = mockEl();
        gsap.set(el3d, { x: 1e7, width: -50, rotation: 30, rotationX: 10, rotationY: 20 });
        assert.ok(el3d.style.transform.includes("10000000px"), `large coord corrupted: ${el3d.style.transform}`);
        assert.equal(el3d.style.width, "0px");
        const iZ = el3d.style.transform.indexOf("rotate(");
        const iY = el3d.style.transform.indexOf("rotateY(");
        const iX = el3d.style.transform.indexOf("rotateX(");
        assert.ok(iZ > 0 && iZ < iY && iY < iX, `wrong 3D rotation order: ${el3d.style.transform}`);

        const db = new DOMBatcher(4);
        db.register(0, null);
        assert.equal(db.count, 0);
        const ab = new ArrayBuffer(16 * 4 * 8);
        const view = new Float64Array(ab);
        if (typeof structuredClone === "function") {
            structuredClone(ab, { transfer: [ab] });
            db.register(0, mockEl());
            db.flush(view, 4, new Uint32Array([0]), new Uint16Array([1]), 1, true); // must not throw
        }
    });

    await test("R3-M2/R3-H3/R2-#2: Replay string labels & repeatDelay, Inspector frame stack, slow.yoyo endpoint", async () => {
        const gsap = await createFullGsap(wasmBytes);
        // slow.yoyo returns to start at progress=1!
        const sy = { x: 10 };
        gsap.to(sy, { x: 110, duration: 0.5, ease: "slow(0.5, 0.5, true)" });
        gsap.tick(0.5);
        assert.ok(Math.abs(sy.x - 10) < 1e-4, `slow.yoyo must return to start 10, got ${sy.x}`);

        // Replay string label (array form) + repeatDelay
        const scene = {
            schema: "gsap-c.scene/v1",
            version: 1,
            name: "label-test",
            fps: 60,
            targets: [{ id: "box", initial: { x: 0, y: 0 } }],
            labels: [{ name: "mid", at: 0.5 }],
            tracks: [
                { target: "box", at: 0, duration: 0.1, ease: "none", to: { x: 100 }, repeat: 1, repeatDelay: 0.1 },
                { target: "box", at: "mid", duration: 0.25, ease: "none", to: { y: 50 } },
            ],
        };
        const rep = runPortableScene(gsap, scene);
        assert.equal(rep.frames, 45, `expected 45 frames (0.75s @ 60fps), got ${rep.frames}`);
        const lastSnap = rep.snapshots[rep.snapshots.length - 1];
        assert.ok(Math.abs(lastSnap.state.box.y - 50) < 1e-6, `expected final y=50, got ${lastSnap.state.box.y}`);

        // Inspector zero-frame report & clean detach
        const insp = attachDevInspector(gsap);
        const r0 = insp.getReport();
        assert.equal(r0.frames, 0);
        assert.equal(r0.avgStageMs.total, 0);
        const t = { x: 0 };
        gsap.to(t, { x: 50, duration: 0.2, onUpdate: () => gsap.set({ y: 0 }, { y: 1 }) });
        gsap.tick(0.1);
        const r1 = insp.getReport();
        assert.equal(r1.frames, 1);
        assert.ok(r1.avgStageMs.total >= 0);
        insp.detach();
        assert.equal(Object.hasOwn(gsap, "tick"), false, "detach() must remove own override");
    });

    await test("R1-M5/R1-M6: gsap.utils.random(min,max,true) & multi-target ScrollTrigger scrub + toggleActions + killAll", async () => {
        const gsap = await createFullGsap(wasmBytes);
        const rng = gsap.utils.random(10, 20, true);
        assert.equal(typeof rng, "function");
        const v = rng();
        assert.ok(v >= 10 && v <= 20, `random out of range: ${v}`);

        const a = { x: 0 }, b = { x: 0 };
        const tw = gsap.to([a, b], { x: 100, duration: 1, ease: "none", paused: true });
        gsap.scrollTrigger.create({ animation: tw, start: 0, end: 1000, scrub: true });
        gsap.scrollTrigger.update(500, 1 / 60);
        assert.ok(Math.abs(a.x - 50) < 1e-6 && Math.abs(b.x - 50) < 1e-6, `multi-target scrub failed: a=${a.x}, b=${b.x}`);

        // Multi-target non-scrub toggleActions ("play none none none") must play ALL targets, not scrub hs[0]
        const c = { x: 0 }, d = { x: 0 };
        const tw2 = gsap.to([c, d], { x: 100, duration: 1, ease: "none" });
        gsap.scrollTrigger.create({ animation: tw2, start: 100, end: 500, toggleActions: "play none none none" });
        gsap.scrollTrigger.update(200, 1 / 60);
        gsap.tick(0.5);
        assert.ok(Math.abs(c.x - 50) < 1e-6 && Math.abs(d.x - 50) < 1e-6, `multi-target toggleActions failed: c=${c.x}, d=${d.x}`);

        gsap.scrollTrigger.killAll();
        assert.equal(gsap.scrollTrigger.getAll().length, 0);
    });

    console.log(`ALL ${passed} AUDIT REGRESSION TESTS PASSED!`);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
