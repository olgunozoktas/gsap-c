import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { createFullGsap, Observer, ScrollSmoother, Draggable } from "../js/all.js";

const require = createRequire(import.meta.url);
const { gsap: officialGsap } = require("../ref/gsap/dist/gsap.js");

let passed = 0;
function check(cond, msg) {
    assert.ok(cond, msg);
    passed++;
}
function checkNear(a, b, eps, msg) {
    assert.ok(Math.abs(a - b) <= eps, `${msg}: got ${a}, expected ${b} (diff=${Math.abs(a - b)})`);
    passed++;
}

async function runSuiteOnWasm(wasmPath, expectSimd) {
    const wasmBytes = fs.readFileSync(path.resolve(wasmPath));
    const gw = await createFullGsap(wasmBytes, {
        maxTargets: 16384,
        maxTweens: 16384,
        maxTimelines: 128,
        maxEvents: 4096,
    });
    check(gw.hasSimd === expectSimd, `${wasmPath} SIMD flag == ${expectSimd}`);

    // 1. Exact Ease Parity against Official GSAP 3.15.1 across ALL 31 built-in eases
    const easeNames = [
        "none",
        "power1.in", "power1.out", "power1.inOut",
        "power2.in", "power2.out", "power2.inOut",
        "power3.in", "power3.out", "power3.inOut",
        "power4.in", "power4.out", "power4.inOut",
        "sine.in", "sine.out", "sine.inOut",
        "expo.in", "expo.out", "expo.inOut",
        "circ.in", "circ.out", "circ.inOut",
        "back.in", "back.out", "back.inOut",
        "elastic.in", "elastic.out", "elastic.inOut",
        "bounce.in", "bounce.out", "bounce.inOut",
    ];
    const samplePoints = [0.0, 0.1, 0.25, 0.37, 0.5, 0.63, 0.75, 0.9, 1.0];
    for (const name of easeNames) {
        const offFn = officialGsap.parseEase(name);
        for (const p of samplePoints) {
            checkNear(gw.evalEase(name, p), offFn(p), 1e-6, `Ease parity ${name}(${p})`);
        }
    }

    // 2. Plain JS Object Tween + Callbacks + Timeline + Labels + Position Params
    {
        const obj = { x: 10, y: 20, opacity: 1 };
        let started = 0, completed = 0;
        gw.to(obj, {
            x: 210, y: 120, opacity: 0.2,
            duration: 1.0, ease: "power2.out",
            onStart: () => { started++; },
            onComplete: () => { completed++; },
        });
        gw.tick(0.5);
        const e5 = officialGsap.parseEase("power2.out")(0.5);
        checkNear(obj.x, 10 + 200 * e5, 1e-6, "JS object x at t=0.5");
        check(started === 1 && completed === 0, "onStart fired once");
        gw.tick(0.5);
        checkNear(obj.x, 210, 1e-6, "JS object x at t=1.0");
        check(completed === 1, "onComplete fired once");

        gw.reset();
        const box = { x: 0, y: 0, rotation: 0 };
        const tl = gw.timeline();
        tl.to(box, { x: 100, duration: 1.0, ease: "none" })
          .addLabel("mid")
          .to(box, { y: 50, duration: 1.0, ease: "none" }, "mid")
          .to(box, { rotation: 180, duration: 1.0, ease: "none" }, "<");
        checkNear(tl.duration(), 2.0, 1e-9, "Timeline duration == 2.0");
        gw.tick(1.5);
        checkNear(box.x, 100, 1e-6, "Timeline step 1 done");
        checkNear(box.y, 25, 1e-6, "Timeline step 2 halfway");
        checkNear(box.rotation, 90, 1e-6, "Timeline '<' concurrent tween halfway");
    }

    // 3. MorphSVG (Triangle -> Star subdivision, autoAlign, SIMD128 eval, SVG output)
    {
        gw.reset();
        const morph = gw.morphSVG.create(
            "M0,0 L100,0 L50,100 Z",
            "M50,0 L65,35 L100,40 L75,65 L80,100 L50,82 L20,100 L25,65 L0,40 L35,35 Z"
        );
        check(morph.segCount === 10, "MorphSVG subdivided 3-seg triangle to 10-seg star");
        const path0 = morph.toPathString(0);
        const pathMid = morph.toPathString(0.5);
        const path1 = morph.toPathString(1);
        check(path0.startsWith("M") && path0.endsWith("Z"), "MorphSVG t=0 valid SVG path");
        check(pathMid.includes("C") && pathMid !== path0 && pathMid !== path1, "MorphSVG midpoint interpolated");
    }

    // 4. ScrollTrigger (Scrub, Pin Exclusivity, 4-Way Transitions, Snap)
    {
        gw.reset();
        const card = { x: 0 };
        const tw = gw.to(card, { x: 500, duration: 1, ease: "none" }).pause();
        let entered = 0, left = 0, enteredBack = 0, leftBack = 0;
        const mockPin = { style: { position: "relative", top: "" } };
        const st = gw.scrollTrigger.create({
            animation: tw,
            start: 100,
            end: 600,
            scrub: true,
            pin: mockPin,
            onEnter: () => { entered++; },
            onLeave: () => { left++; },
            onEnterBack: () => { enteredBack++; },
            onLeaveBack: () => { leftBack++; },
        });
        gw.scrollTrigger.update(50, 1 / 60);
        check(!st.isActive && !st.pinActive && mockPin.style.position === "relative", "ST before zone");
        gw.scrollTrigger.update(350, 1 / 60);
        check(st.isActive && st.pinActive && mockPin.style.position === "fixed", "ST active + pinned");
        checkNear(card.x, 250, 1e-4, "ST scrub drove card.x to 250");
        gw.scrollTrigger.update(700, 1 / 60);
        check(!st.isActive && !st.pinActive && mockPin.style.position === "relative", "ST after + unpinned");
        gw.scrollTrigger.update(350, 1 / 60);
        gw.scrollTrigger.update(0, 1 / 60);
        check(entered === 1 && left === 1 && enteredBack === 1 && leftBack === 1, "All 4 ScrollTrigger events fired");
        st.kill();
    }

    // 5. DrawSVG, PhysicsProps, Inertia, ScrollSmoother, Flip, Observer, ScrambleText, TextPlugin, Pixi, Easel
    {
        const svgMock = { style: {}, getTotalLength: () => 400 };
        const ds = gw.drawSVG.apply(svgMock, "25% 75%");
        checkNear(ds.dashLength, 200, 1e-5, "DrawSVG 50% of 400 == 200");
        checkNear(ds.dashOffset, -100, 1e-5, "DrawSVG offset -25% == -100");

        checkNear(gw.physicsProps.eval(0, 100, 50, 0, 2), 300, 1e-6, "PhysicsProps 1D");

        const plan = gw.inertia.plan({ start: 10, velocity: 800, resistance: 1000, min: 0, max: 300, hasBounds: true, snap: 25 });
        check(plan.endValue <= 300 && plan.endValue % 25 === 0, "Inertia bounded and snapped to 25");

        const smoother = ScrollSmoother.create(gw, { smooth: 1.0 });
        const sy = smoother.step(500, 1 / 60);
        check(sy > 0 && sy < 500, "ScrollSmoother exponential convergence");

        // Flip mock rect transition
        let rect = { left: 0, top: 0, width: 100, height: 100 };
        const el = { nodeType: 1, style: {}, getBoundingClientRect: () => rect };
        const state = gw.flip.getState(el);
        rect = { left: 200, top: 100, width: 200, height: 100 };
        const flipTl = gw.flip.from(state, { duration: 1, ease: "none" });
        check(flipTl && typeof flipTl.duration === "function" && flipTl.duration() === 1, "Flip returned TimelineHandle with inverse transition");

        // Observer gesture check
        let downCount = 0;
        const obs = Observer.create({ tolerance: 5, onDown: () => { downCount++; } });
        obs._onWheel({ deltaX: 0, deltaY: 20 });
        check(downCount === 1, "Observer fired onDown");
        obs.kill();

        // ScrambleText & TextPlugin XSS safety (textContent only, script tags stay inert)
        const textEl = { textContent: "hello" };
        const xssPayload = "<img src=x onerror=alert(1)>";
        gw.scrambleText.to(textEl, xssPayload, { duration: 1 });
        gw.tick(1.0);
        check(textEl.textContent === xssPayload, "ScrambleText sets exact inert textContent");
        check(gw.scrambleText.compute("HELLO", 0, { chars: "upperCase" }).match(/^[A-Z]+$/), "ScrambleText upperCase preset");

        // CustomBounce, CustomWiggle, ExpoScaleEase — directly usable as `ease:` in gsap.to!
        const cb = gw.customBounce.create(0.7, 2.0);
        check(cb.ease(0.5) > 0 && cb.squashEase(0.95) >= 0, "CustomBounce + squash");
        const cw = gw.customWiggle.create(6, "easeOut");
        check(Math.abs(cw(0.25)) <= 1.0, "CustomWiggle bounded");
        const es = gw.expoScale.config(1, 4);
        checkNear(es(0.5), 1 / 3, 1e-5, "ExpoScaleEase exact");
        const esObj = { x: 0 };
        gw.to(esObj, { x: 300, duration: 1, ease: es });
        gw.tick(0.5);
        checkNear(esObj.x, 100, 1e-4, "ExpoScaleEase works directly as ease: in gsap.to()");

        // Pixi & Easel adapters (including Easel alpha)
        const pixiObj = { x: 0, y: 0, scale: { x: 1, y: 1 }, rotation: 0, alpha: 1 };
        gw.pixi.to(pixiObj, { x: 100, alpha: 0.5, duration: 1, ease: "none" });
        const easelObj = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, alpha: 1 };
        gw.easel.to(easelObj, { alpha: 0.25, duration: 1, ease: "none" });
        gw.tick(1.0);
        checkNear(pixiObj.x, 100, 1e-5, "PixiPlugin x");
        checkNear(pixiObj.alpha, 0.5, 1e-5, "PixiPlugin alpha");
        checkNear(easelObj.alpha, 0.25, 1e-5, "EaselPlugin alpha");

        // Utils + Context + QuickSetter + RegisterEffect + ScrollTo (Node-safe)
        checkNear(gw.utils.mapRange(0, 100, 0, 1, 50), 0.5, 1e-9, "gsap.utils.mapRange");
        checkNear(gw.utils.wrap(0, 10, 23), 3, 1e-9, "gsap.utils.wrap");
        checkNear(gw.utils.wrapYoyo(0, 10, 12), 8, 1e-9, "gsap.utils.wrapYoyo");
        check(gw.utils.wrapYoyo(["a", "b", "c"], 3) === "b", "gsap.utils.wrapYoyo array");

        const target = { x: 0 };
        gw.set(target, { x: 42 });
        checkNear(target.x, 42, 1e-9, "gsap.set updates JS object immediately");
        const setX = gw.quickSetter(target, "x");
        setX(77);
        checkNear(target.x, 77, 1e-9, "gsap.quickSetter updates immediately without manual _syncDirty");

        const scroller = { scrollX: 150, scrollY: 0, scrollTo(x, y) { this.scrollX = x; this.scrollY = y; } };
        gw.scrollTo.to(scroller, { y: 500, duration: 1, ease: "none" });
        gw.tick(1.0);
        checkNear(scroller.scrollY, 500, 1e-4, "ScrollTo works in Node/SSR");
        checkNear(scroller.scrollX, 150, 1e-4, "ScrollTo preserves scrollX");

        // Pooled InertiaPlugin: 2 concurrent plans do NOT clobber each other
        const p1 = gw.inertia.plan({ start: 0, velocity: 1000, resistance: 500 });
        const p2 = gw.inertia.plan({ start: 500, velocity: -200, resistance: 500 });
        checkNear(p1.eval(0), 0, 1e-6, "Inertia plan 1 preserved after plan 2 created");
        checkNear(p2.eval(0), 500, 1e-6, "Inertia plan 2 intact");

        const ctx = gw.context(() => {
            gw.to(target, { x: 999, duration: 10 });
        });
        gw.tick(1);
        ctx.revert();
        gw.tick(5);
        checkNear(target.x, 77, 1e-9, "gsap.context.revert killed tween AND restored pre-context value");

        gw.registerEffect({
            name: "fadeSlide",
            defaults: { duration: 1, x: 50 },
            effect: (t, cfg) => gw.to(t, { x: cfg.x, duration: cfg.duration, ease: "none" }),
        });
        gw.effects.fadeSlide(target, { x: 120 });
        gw.tick(1.0);
        checkNear(target.x, 120, 1e-5, "gsap.registerEffect");
    }

    // 6. Bulk SIMD128 SoA Batch + Staggered Bulk + Kill/Overwrite Parity
    {
        gw.reset();
        const grp = gw.createTargetGroup(1024);
        grp.to({ x: 500, y: 300, rotation: 360, duration: 1.0, ease: "power2.out" });
        check(gw.activeCount === 1024, "activeCount includes active bulk batch targets");
        gw.killTweensOf(0, "x");
        gw.tick(1.0, { syncObjects: false, syncDOM: false });
        checkNear(grp.x[0], 0, 1e-6, "killTweensOf(0, 'x') masked target 0 x inside bulk batch");
        checkNear(grp.y[0], 300, 1e-6, "killTweensOf(0, 'x') kept target 0 y active");
        checkNear(grp.x[1023], 500, 1e-6, "SIMD/Scalar bulk batch x[1023] == 500");
        checkNear(grp.rotation[511], 360, 1e-6, "SIMD/Scalar bulk batch rotation[511] == 360");
        check(gw.activeCount === 0, "activeCount == 0 after bulk batch completes");
    }

    // 7. Audit Parity Regressions (smooth reverse, timeScale, nested tl.add, DOMBatcher color/transform)
    {
        gw.reset();
        const rObj = { x: 0 };
        const rTw = gw.to(rObj, { x: 100, duration: 1, ease: "none" });
        gw.tick(0.3);
        rTw.reverse();
        rTw.reverse(); // idempotent
        gw.tick(0.1);
        checkNear(rObj.x, 20, 1e-6, "Mid-flight smooth reverse (no jump, idempotent)");

        const tsObj = { x: 0 };
        const tsTw = gw.to(tsObj, { x: 100, duration: 2, ease: "none" });
        gw.tick(0.5); // x = 25
        tsTw.timeScale(2);
        checkNear(tsTw.timeScale(), 2, 1e-9, "timeScale getter works");
        gw.tick(0.25); // +0.5s effective -> x = 50 (no jump to 75!)
        checkNear(tsObj.x, 50, 1e-6, "Mid-flight timeScale change preserves position");

        // Nested timeline via tl.add()
        const nObj = { x: 0 };
        const child = gw.timeline().to(nObj, { x: 100, duration: 1, ease: "none" });
        const master = gw.timeline().add(child, 0.5);
        gw.tick(1.0);
        checkNear(nObj.x, 50, 1e-5, "Nested timeline added via master.add(child, 0.5)");

        // DOMBatcher preserves prior rotation when animating x, and separates color vs backgroundColor
        const mockDom = { nodeType: 1, style: {} };
        gw.to(mockDom, { rotation: 45, duration: 0.5, ease: "none" });
        gw.tick(0.5);
        gw.to(mockDom, { x: 100, color: "#ff0000", duration: 0.5, ease: "none" });
        gw.tick(0.5);
        check(mockDom.style.transform.includes("rotate(45deg)"), "DOMBatcher preserves prior rotation");
        check(mockDom.style.color === "rgb(255,0,0)", "DOMBatcher writes style.color for color prop");
    }

    // 8. Security Tests (Prototype Pollution, NaN/Inf, Oversized SVG DoS, quickTo __proto__, wasm_alloc >256MB)
    {
        const victim = { x: 1 };
        const malicious = JSON.parse('{"__proto__":{"polluted":true},"x":50,"y":null}');
        gw.to(victim, { ...malicious, duration: 1, ease: "none" });
        gw.tick(NaN);
        gw.tick(Infinity);
        gw.tick(-10);
        check(({}).polluted === undefined, "No prototype pollution");
        gw.tick(1.0);
        checkNear(victim.x, 50, 1e-6, "Valid property still animated safely after NaN/Inf/proto attack");

        let blockedProto = false;
        try { gw.quickTo(victim, "__proto__"); } catch { blockedProto = true; }
        check(blockedProto, "quickTo('__proto__') blocked");
        check(gw._w.wasm_alloc(300_000_000) === 0, "wasm_alloc > 256MB returns NULL safely");

        // Oversized SVG DoS (500 segments capped safely to 128 without OOB crash)
        let hugeSvg = "M0,0";
        for (let i = 1; i <= 500; i++) hugeSvg += ` L${i},${i}`;
        const mBig = gw.morphSVG.create(hugeSvg, "M0,0 L10,10 Z");
        check(mBig.segCount <= 128, "Oversized SVG DoS safely bounded <= 128 segs");

        // CodePlugin O(N) tokenizer, animated reveal, and XSS/prototype safety
        const jsLines = gw.code.constructor.tokenize('const x = gsap.to(el, { x: 100 }); // ok\nreturn "<script>alert(1)</script>";', "js");
        check(jsLines.length === 2, "CodePlugin tokenizes 2 JS lines");
        check(jsLines[0][0].type === "keyword" && jsLines[0][0].value === "const", "CodePlugin identifies JS keyword");
        check(jsLines[0].some((t) => t.type === "comment"), "CodePlugin identifies JS line comment");
        check(jsLines[1].some((t) => t.type === "string" && t.value.includes("<script>")), "CodePlugin keeps HTML tags inside string token without injection");

        const cLines = gw.code.constructor.tokenize('#include "gsap.h"\nstatic inline double f(int n) { return n * 2.5; }', "c");
        check(cLines.length === 2 && cLines[0][0].type === "keyword" && cLines[0][0].value === "#include", "CodePlugin tokenizes C preprocessor & keywords");

        const codeTarget = { textContent: "" };
        let revealDone = false;
        const snippet = "const g = await createFullGsap('./dist/gsap-simd.wasm');";
        gw.code.reveal(codeTarget, snippet, { duration: 1.0, ease: "none", onComplete: () => { revealDone = true; } });
        gw.tick(0.5);
        check(codeTarget.textContent.length > 10 && codeTarget.textContent.length < snippet.length, "CodePlugin.reveal animates partial code at 0.5s");
        gw.tick(0.5);
        check(codeTarget.textContent === snippet && revealDone, "CodePlugin.reveal completes with exact source text");
    }

    // Ensure Draggable symbol is wired cleanly
    check(typeof Draggable.create === "function", "Draggable API exported");
}

await runSuiteOnWasm("dist/gsap.wasm", false);
await runSuiteOnWasm("dist/gsap-simd.wasm", true);

console.log(`ALL ${passed} FULL-SUITE SCALAR + SIMD128 WASM + PARITY + SECURITY TESTS PASSED!`);
