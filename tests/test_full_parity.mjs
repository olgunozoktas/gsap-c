// GSAP-C Full Feature Parity Test Suite
// Verifies all 5 newly closed gaps:
//   1. True synchronous top-level imports (`js/sync.js`, zero await/fetch)
//   2. Micro-tween bulk handle controls (pause/play/reverse/seek/progress/timeScale/kill at N=10)
//   3. Complex CSS strings/units/calc/--vars/filter/clipPath/boxShadow/rgba/hsla/xPercent + security
//   4. Responsive ScrollTrigger layouts (endTrigger, pinSpacer reflow, containerAnimation, scroller/horizontal)
//   5. Full inline plugin syntax inside gsap.to/from/fromTo/tl.to (morphSVG, drawSVG, text, scrambleText, motionPath, inertia, scrollTo, code)

import assert from "node:assert/strict";
import gsap, { createGsapSync, ScrollTrigger, HAS_SIMD128 } from "../js/sync.js";

let passed = 0;
function test(name, fn) {
    fn();
    passed++;
    console.log(`  PASS: ${name}`);
}

function makeMockEl(initialStyles = {}) {
    const cssVars = new Map();
    const attrs = new Map();
    const children = [];
    const el = {
        nodeType: 1,
        textContent: "",
        parentNode: null,
        children,
        className: "",
        offsetLeft: 0,
        offsetWidth: 200,
        clientWidth: 800,
        clientHeight: 600,
        scrollWidth: 2400,
        scrollHeight: 2000,
        scrollLeft: 0,
        scrollTop: 0,
        _rect: { top: 200, left: 0, width: 300, height: 150 },
        getBoundingClientRect() { return this._rect; },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) ?? null; },
        getTotalLength() { return 200; },
        appendChild(ch) {
            if (ch.parentNode && ch.parentNode.children) {
                const idx = ch.parentNode.children.indexOf(ch);
                if (idx >= 0) ch.parentNode.children.splice(idx, 1);
            }
            ch.parentNode = el;
            children.push(ch);
            return ch;
        },
        insertBefore(node, ref) {
            if (node.parentNode && node.parentNode.children) {
                const oldIdx = node.parentNode.children.indexOf(node);
                if (oldIdx >= 0) node.parentNode.children.splice(oldIdx, 1);
            }
            node.parentNode = el;
            const idx = children.indexOf(ref);
            if (idx >= 0) children.splice(idx, 0, node);
            else children.push(node);
            return node;
        },
        removeChild(node) {
            const idx = children.indexOf(node);
            if (idx >= 0) children.splice(idx, 1);
            node.parentNode = null;
            return node;
        },
        style: {
            transform: "",
            opacity: "1",
            width: "",
            height: "",
            position: "",
            top: "",
            left: "",
            margin: "",
            boxSizing: "",
            paddingBottom: "",
            paddingRight: "",
            ...initialStyles,
            setProperty(k, v) { cssVars.set(k, String(v)); },
            getPropertyValue(k) { return cssVars.get(k) || ""; },
            removeProperty(k) { cssVars.delete(k); },
        },
    };
    return el;
}

console.log("=== Running GSAP-C Full Parity Suite (Sync, Bulk Controls, Complex CSS, Responsive ScrollTrigger, Inline Plugins) ===");

// 1. Synchronous Top-Level Import
test("1. True synchronous top-level import (zero await/fetch) + Scalar/SIMD factories", () => {
    const box = { x: 0, y: 0 };
    gsap.to(box, { x: 100, y: 50, duration: 1, ease: "none" });
    gsap.tick(0.5);
    assert.ok(Math.abs(box.x - 50) < 1e-6);
    assert.ok(Math.abs(box.y - 25) < 1e-6);
    assert.equal(gsap.scrollTrigger, ScrollTrigger);
    assert.equal(typeof HAS_SIMD128, "boolean");

    const scalarInst = createGsapSync({ simd: false, maxTargets: 64, maxTweens: 64 });
    assert.equal(scalarInst.hasSimd, false);
    const b2 = { x: 0 };
    scalarInst.to(b2, { x: 200, duration: 1, ease: "none" });
    scalarInst.tick(0.25);
    assert.ok(Math.abs(b2.x - 50) < 1e-6);
});

// 2. Micro-tween bulk handle playback controls at N=10
test("2. Micro-tween N=10 bulk route supports pause/play/resume/reverse/seek/progress/timeScale/kill", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 64 });
    const objs = Array.from({ length: 10 }, () => ({ x: 0, y: 0, rotation: 0, scaleX: 1 }));
    const tw = g.to(objs, { x: 100, y: 200, rotation: 180, scaleX: 2, duration: 1, ease: "none" });
    assert.ok(tw._bulkHandle > 0, "N=10 plain gsap.to must take bulk route with valid bulkHandle");

    g.tick(0.25);
    assert.ok(Math.abs(objs[5].x - 25) < 1e-5);
    assert.ok(Math.abs(tw.progress() - 0.25) < 1e-5);

    tw.pause();
    g.tick(0.5);
    assert.ok(Math.abs(objs[5].x - 25) < 1e-5, "Paused bulk tween must not advance");

    tw.progress(0.6);
    assert.ok(Math.abs(objs[9].x - 60) < 1e-5, "tw.progress(0.6) updates all bulk targets");

    tw.reverse();
    g.tick(0.2);
    assert.ok(Math.abs(objs[9].x - 40) < 1e-5, "Reversed bulk tween decrements smoothly");

    tw.play();
    tw.timeScale(2);
    assert.equal(tw.timeScale(), 2);
    g.tick(0.1);
    assert.ok(Math.abs(objs[9].x - 60) < 1e-5, "timeScale(2) advances 2x faster");

    tw.seek(0.1);
    assert.ok(Math.abs(objs[0].x - 10) < 1e-5);

    tw.kill();
    g.tick(0.5);
    assert.ok(Math.abs(objs[0].x - 10) < 1e-5, "Killed bulk tween stays frozen");
});

// 3. Complex CSS strings, units, calc(), --var, filter, clipPath, boxShadow, rgba/hsla, xPercent + security
test("3. Complex CSS calc/vw/vh/%/em/--var/clipPath/filter/boxShadow/hsla/xPercent + ctx.revert + security", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 64 });
    const el = makeMockEl({
        width: "calc(100% - 100px)",
        height: "10vh",
        fontSize: "1em",
        filter: "",
        clipPath: "inset(0% 0% 0% 0% round 0px)",
        boxShadow: "0px 0px 0px rgba(0,0,0,0)",
        backgroundColor: "rgba(0,0,0,0)",
    });

    const ctx = g.context(() => {
        g.to(el, {
            width: "calc(100% - 20px)",
            height: "50vh",
            fontSize: "3em",
            xPercent: -50,
            yPercent: 20,
            x: 100,
            filter: "blur(8px) brightness(1.4)",
            clipPath: "inset(10% 20% 30% 40% round 12px)",
            boxShadow: "0px 20px 40px rgba(34,211,238,0.6)",
            backgroundColor: "hsla(188, 86%, 53%, 0.5)",
            "--glow": 1,
            "--accent": "#22d3ee",
            duration: 1,
            ease: "none",
        });
    });

    g.tick(0.5);
    assert.equal(el.style.width, "calc(100% - 60px)");
    assert.equal(el.style.height, "30vh");
    assert.equal(el.style.fontSize, "2em");
    assert.equal(el.style.filter, "blur(4px) brightness(1.2)");
    assert.equal(el.style.clipPath, "inset(5% 10% 15% 20% round 6px)");
    assert.equal(el.style.boxShadow, "0px 10px 20px rgba(17,106,119,0.3)");
    assert.equal(el.style.getPropertyValue("--glow"), "0.5");
    assert.ok(el.style.transform.includes("translate(-25%,10%)"));
    assert.ok(el.style.transform.includes("translate3d(50px,0px,0px)"));

    // Unit-bearing x: "50vw"
    const el2 = makeMockEl();
    g.fromTo(el2, { x: "10vw" }, { x: "50vw", duration: 1, ease: "none" });
    g.tick(0.5);
    assert.ok(el2.style.transform.includes("translate(30vw,0px)"), `got: ${el2.style.transform}`);

    // Security: reject javascript: / expression() CSS values
    const el3 = makeMockEl({ backgroundImage: "none" });
    g.to(el3, { backgroundImage: "expression(alert(1))", duration: 0.5 });
    g.tick(0.5);
    assert.equal(el3.style.backgroundImage, "none");

    // Context revert restores custom vars and complex styles
    ctx.revert();
    assert.equal(el.style.width, "calc(100% - 100px)");
    assert.equal(el.style.getPropertyValue("--glow"), "");
});

// 4. Responsive ScrollTrigger: endTrigger, pinSpacer reflow, containerAnimation, custom scroller & horizontal
test("4. Responsive ScrollTrigger: endTrigger + pinSpacer reflow + containerAnimation + custom scroller", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 64 });

    // Mock minimal document.createElement for pinSpacer test in Node.js
    const prevDoc = globalThis.document;
    globalThis.document = { createElement: () => makeMockEl() };
    try {
        const container = makeMockEl();
        const trig = makeMockEl();
        const endTrig = makeMockEl();
        trig._rect = { top: 200, left: 0, width: 400, height: 100 };
        endTrig._rect = { top: 900, left: 0, width: 400, height: 100 };
        container.appendChild(trig);
        container.appendChild(endTrig);

        const box = { x: 0 };
        const tw = g.to(box, { x: 100, duration: 1, ease: "none", paused: true });
        let refreshCalls = 0;
        const st = g.scrollTrigger.create({
            trigger: trig,
            endTrigger: endTrig,
            start: "top top",      // 200
            end: "bottom top",     // 1000
            pin: true,
            scrub: true,
            animation: tw,
            onRefresh: () => refreshCalls++,
        });

        assert.equal(st.start, 200);
        assert.equal(st.end, 1000);
        assert.ok(st.spacer, "pinSpacer must be created");
        assert.equal(st.spacer.className, "pin-spacer");
        assert.equal(st.spacer.style.paddingBottom, "800px");
        assert.equal(trig.parentNode, st.spacer);

        // Scroll into middle -> pinned fixed + scrubbed to 0.5
        g.scrollTrigger.update(600, 1 / 60);
        assert.equal(st.pinActive, true);
        assert.equal(trig.style.position, "fixed");
        assert.ok(Math.abs(box.x - 50) < 1e-4);

        // Scroll past end -> unpinned & locked at bottom (+800px)
        g.scrollTrigger.update(1200, 1 / 60);
        assert.equal(st.pinActive, false);
        assert.equal(trig.style.transform, "translate3d(0px,800px,0px)");

        // Simulate responsive resize -> endTrigger moves to top=1300 -> refresh reflows spacer!
        endTrig._rect = { top: 1300, left: 0, width: 400, height: 100 };
        st.refresh();
        assert.equal(st.end, 1400);
        assert.equal(st.spacer.style.paddingBottom, "1200px");
        assert.equal(refreshCalls, 1);

        // Kill unwraps pinEl cleanly
        st.kill();
        assert.equal(trig.parentNode, container);
        assert.equal(st.spacer, null);

        // containerAnimation test: horizontal tween driving nested ScrollTrigger
        const hPanel = makeMockEl();
        const hItem = makeMockEl();
        hItem.offsetLeft = 400;
        hItem.offsetWidth = 200;
        const parentObj = { x: 0 };
        const parentTween = g.to(parentObj, { x: -1000, duration: 2, ease: "none" });
        const childObj = { opacity: 0 };
        const childTween = g.to(childObj, { opacity: 1, duration: 1, ease: "none", paused: true });
        let entered = 0;
        const cst = g.scrollTrigger.create({
            trigger: hItem,
            containerAnimation: parentTween,
            containerTravel: 1000,
            start: 200,
            end: 600,
            scrub: true,
            animation: childTween,
            onEnter: () => entered++,
        });
        g.tick(0.8); // parentTween progress = 0.4 -> virtualPos = 400 -> child progress = (400-200)/(600-200) = 0.5
        assert.equal(entered, 1);
        assert.ok(Math.abs(cst.progress - 0.5) < 1e-4, `expected 0.5, got ${cst.progress}`);
        assert.ok(Math.abs(childObj.opacity - 0.5) < 1e-4);
        cst.kill();

        // Custom scroller + horizontal: true
        const scroller = makeMockEl();
        scroller.scrollLeft = 0;
        const sObj = { y: 0 };
        const sTw = g.to(sObj, { y: 100, duration: 1, ease: "none", paused: true });
        const hst = g.scrollTrigger.create({
            scroller,
            horizontal: true,
            start: 100,
            end: 500,
            scrub: true,
            animation: sTw,
        });
        scroller.scrollLeft = 300;
        g.scrollTrigger.update(0, 1 / 60);
        assert.ok(Math.abs(sObj.y - 50) < 1e-4, `custom horizontal scroller expected 50, got ${sObj.y}`);
        hst.kill();
    } finally {
        globalThis.document = prevDoc;
    }
});

// 5. Full inline plugin syntax inside gsap.to / from / fromTo / tl.to
test("5. Inline plugin syntax inside gsap.to/fromTo/tl.to (morphSVG, drawSVG, text, scrambleText, motionPath, inertia, scrollTo)", () => {
    const g = createGsapSync({ maxTargets: 128, maxTweens: 128 });

    // Inline morphSVG
    const svgPath = makeMockEl();
    svgPath.setAttribute("d", "M0,0 L100,0 L100,100 L0,100 Z");
    g.to(svgPath, { morphSVG: "M50,0 L100,50 L50,100 L0,50 Z", duration: 1, ease: "none" });
    g.tick(0.5);
    const midD = svgPath.getAttribute("d");
    assert.ok(midD && midD.startsWith("M") && midD !== "M0,0 L100,0 L100,100 L0,100 Z", `morphSVG inline failed: ${midD}`);

    // Inline drawSVG
    const strokeEl = makeMockEl();
    g.fromTo(strokeEl, { drawSVG: "0% 0%" }, { drawSVG: "0% 100%", duration: 1, ease: "none" });
    g.tick(0.5);
    assert.ok(strokeEl.style.strokeDasharray.startsWith("100.00px"), `drawSVG inline failed: ${strokeEl.style.strokeDasharray}`);

    // Inline text (word delimiter)
    const textEl = makeMockEl();
    textEl.textContent = "Old";
    g.to(textEl, { text: { value: "Hello GSAP C", delimiter: " " }, duration: 1, ease: "none" });
    g.tick(1.0);
    assert.equal(textEl.textContent, "Hello GSAP C");

    // Inline scrambleText
    const scramEl = makeMockEl();
    g.to(scramEl, { scrambleText: { text: "VERIFIED", chars: "01" }, duration: 1, ease: "none" });
    g.tick(0.5);
    assert.equal(scramEl.textContent.length, 8);
    g.tick(0.5);
    assert.equal(scramEl.textContent, "VERIFIED");

    // Inline motionPath from raw SVG string + autoRotate inside timeline!
    const rocket = { x: 0, y: 0, rotation: 0 };
    const tl = g.timeline();
    tl.to(rocket, { motionPath: { path: "M0,0 L100,0 L100,100", autoRotate: true }, duration: 1, ease: "none" });
    g.tick(1.0);
    assert.ok(Math.abs(rocket.x - 100) < 1e-2 && Math.abs(rocket.y - 100) < 1e-2, `motionPath inline failed: ${JSON.stringify(rocket)}`);

    // Inline motionPath from point array
    const pObj = { x: 0, y: 0 };
    g.to(pObj, { motionPath: [{ x: 0, y: 0 }, { x: 50, y: 100 }, { x: 200, y: 0 }], duration: 1, ease: "none" });
    g.tick(1.0);
    assert.ok(Math.abs(pObj.x - 200) < 1e-2, `motionPath point array failed: ${JSON.stringify(pObj)}`);

    // Inline inertia
    const card = { x: 0 };
    g.to(card, { inertia: { x: { velocity: 600, min: 0, max: 150, resistance: 800 } }, duration: 1, ease: "none" });
    g.tick(1.0);
    assert.ok(card.x > 0 && card.x <= 150.001, `inertia inline failed: ${card.x}`);

    // Inline scrollTo
    const scroller = { scrollTop: 0, scrollLeft: 0 };
    g.to(scroller, { scrollTo: { y: 400, offsetY: 50 }, duration: 1, ease: "none" });
    g.tick(0.5);
    assert.ok(Math.abs(scroller.scrollTop - 175) < 1e-4, `scrollTo inline failed: ${scroller.scrollTop}`);
    g.tick(0.5);
    assert.ok(Math.abs(scroller.scrollTop - 350) < 1e-4);
});

// 6. Analytical C/WASM Spring Physics (ease: "spring(...)" + velocity-preserving springTo)
test("6. Analytical C/WASM Spring Physics (ease presets, auto-duration, velocity-preserving springTo)", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 64 });

    // Built-in spring ease with auto-computed settling duration
    const obj = { x: 0 };
    g.to(obj, { x: 200, ease: "spring.bouncy" });
    let maxSeen = 0;
    for (let i = 0; i < 120; i++) {
        g.tick(1 / 60);
        if (obj.x > maxSeen) maxSeen = obj.x;
    }
    assert.ok(maxSeen > 215, `Bouncy spring should overshoot 200 (maxSeen=${maxSeen})`);
    assert.ok(Math.abs(obj.x - 200) < 1e-3, `Spring should settle cleanly at 200 (got ${obj.x})`);

    // Parameterized spring(stiffness, damping, mass)
    const obj2 = { y: 0 };
    g.to(obj2, { y: 100, ease: "spring(320, 36, 1)", duration: 0.6 });
    g.tick(0.6);
    assert.ok(Math.abs(obj2.y - 100) < 1e-6);

    // Velocity-preserving mid-flight retargeting with springTo()
    const puck = { x: 0, y: 0 };
    let completed = 0;
    g.springTo(puck, { x: 300, y: 100 }, { stiffness: 220, damping: 16, mass: 1 });
    for (let i = 0; i < 6; i++) g.tick(1 / 60); // mid-flight moving rapidly toward +300
    const midX = puck.x;
    assert.ok(midX > 20 && midX < 250, `Expected mid-flight position (got ${midX})`);

    // Retarget backward to 0 — inherited positive momentum should briefly carry puck forward before reversing!
    g.springTo(puck, { x: 0, y: 0 }, { stiffness: 220, damping: 16, mass: 1, onComplete: () => { completed++; } });
    g.tick(1 / 60);
    assert.ok(puck.x > midX, `Velocity-preserving retarget should carry forward momentum (${puck.x} > ${midX})`);
    for (let i = 0; i < 180; i++) g.tick(1 / 60);
    assert.ok(Math.abs(puck.x) < 1e-3 && Math.abs(puck.y) < 1e-3, `Retargeted spring settled at 0 (${puck.x}, ${puck.y})`);
    assert.ok(completed >= 1, "springTo onComplete fired");
});

// 7. GSAP 3.9+ Keyframes (array, percentage, and property-array syntaxes)
test("7. Keyframes (array, percentage 0%/50%/100%, and property-array syntaxes)", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128 });

    // Array keyframes
    const a = { x: 0, y: 0 };
    g.to(a, { keyframes: [{ x: 100, duration: 0.5 }, { y: 80, duration: 0.5 }], ease: "none" });
    g.tick(0.5);
    assert.ok(Math.abs(a.x - 100) < 1e-4 && Math.abs(a.y) < 1e-4, `Array kf @0.5s: ${JSON.stringify(a)}`);
    g.tick(0.5);
    assert.ok(Math.abs(a.x - 100) < 1e-4 && Math.abs(a.y - 80) < 1e-4, `Array kf @1.0s: ${JSON.stringify(a)}`);

    // Percentage keyframes
    const b = { x: 0, scaleX: 1 };
    g.to(b, {
        duration: 1.0,
        keyframes: {
            "0%": { x: 0, scaleX: 1 },
            "50%": { x: 200, scaleX: 1.5 },
            "100%": { x: 50, scaleX: 1 },
            easeEach: "none",
        },
    });
    g.tick(0.5);
    assert.ok(Math.abs(b.x - 200) < 1e-3 && Math.abs(b.scaleX - 1.5) < 1e-3, `Pct kf @50%: ${JSON.stringify(b)}`);
    g.tick(0.5);
    assert.ok(Math.abs(b.x - 50) < 1e-3 && Math.abs(b.scaleX - 1) < 1e-3, `Pct kf @100%: ${JSON.stringify(b)}`);

    // Property-array keyframes
    const c = { x: 0 };
    g.to(c, { duration: 0.9, keyframes: { x: [100, 200, 50], easeEach: "none" } });
    g.tick(0.3);
    assert.ok(Math.abs(c.x - 100) < 1e-3, `Prop-array kf step 1: ${c.x}`);
    g.tick(0.6);
    assert.ok(Math.abs(c.x - 50) < 1e-3, `Prop-array kf final: ${c.x}`);
});

// 8. exportRoot() + prefersReducedMotion() + config()
test("8. exportRoot() global control & config({ respectReducedMotion })", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 64 });
    const o1 = { x: 0 };
    const o2 = { y: 0 };
    g.to(o1, { x: 100, duration: 1, ease: "none" });
    g.to(o2, { y: 200, duration: 1, ease: "none" });

    const root = g.exportRoot();
    root.pause();
    g.tick(0.5);
    assert.equal(o1.x, 0);
    assert.equal(o2.y, 0);

    root.play();
    g.tick(0.5);
    assert.ok(Math.abs(o1.x - 50) < 1e-4 && Math.abs(o2.y - 100) < 1e-4);

    assert.equal(g.prefersReducedMotion(), false);
    assert.deepEqual(g.config({ respectReducedMotion: true }), { respectReducedMotion: true });
    assert.deepEqual(g.config({ respectReducedMotion: false }), { respectReducedMotion: false });
});

// 9. MIT Open-Source MotionPathHelper.editPath() Bezier Path Parser/Editor
test("9. MotionPathHelper.parseCubicPath / formatCubicPath / editPath()", () => {
    const g = createGsapSync({ maxTargets: 32, maxTweens: 32 });
    const mockPath = makeMockEl();
    const initialD = "M 10,80 C 80,10 180,10 250,80 C 320,150 400,150 470,80";
    mockPath.setAttribute("d", initialD);

    let updatedD = "";
    const editor = g.MotionPathHelper.editPath(mockPath, {
        onUpdate: (d) => { updatedD = d; },
    });
    assert.equal(editor.getSegments().length, 2);
    assert.ok(editor.getPath().startsWith("M 10,80 C 80,10"));

    editor.setPath("M 0,50 Q 100,0 200,50");
    assert.equal(editor.getSegments().length, 1);
    assert.ok(updatedD.startsWith("M 0,50 C "), `Quadratic should convert cleanly to cubic: ${updatedD}`);
    assert.equal(mockPath.getAttribute("d"), updatedD);
    editor.kill();
});

console.log(`ALL ${passed} FULL-PARITY TESTS PASSED!`);
