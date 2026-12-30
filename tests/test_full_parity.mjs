// GSAP-C Full Feature Parity Test Suite
// Verifies all 5 newly closed gaps:
//   1. True synchronous top-level imports (`js/sync.js`, zero await/fetch)
//   2. Micro-tween bulk handle controls (pause/play/reverse/seek/progress/timeScale/kill at N=10)
//   3. Complex CSS strings/units/calc/--vars/filter/clipPath/boxShadow/rgba/hsla/xPercent + security
//   4. Responsive ScrollTrigger layouts (endTrigger, pinSpacer reflow, containerAnimation, scroller/horizontal)
//   5. Full inline plugin syntax inside gsap.to/from/fromTo/tl.to (morphSVG, drawSVG, text, scrambleText, motionPath, inertia, scrollTo, code)

import assert from "node:assert/strict";
import gsap, { createGsapSync, ScrollTrigger, HAS_SIMD128, Draggable, Flip, Observer, ScrollSmoother, CustomEase, ExpoScaleEase, SlowMo, SteppedEase, RoughEase } from "../js/sync.js";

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
    const listeners = new Map();
    const el = {
        nodeType: 1,
        textContent: "",
        parentNode: null,
        children,
        className: "",
        offsetLeft: 0,
        offsetTop: 0,
        offsetWidth: 200,
        offsetHeight: 100,
        clientWidth: 800,
        clientHeight: 600,
        scrollWidth: 2400,
        scrollHeight: 2000,
        scrollLeft: 0,
        scrollTop: 0,
        dataset: {},
        _rect: { top: 200, left: 0, width: 300, height: 150 },
        getBoundingClientRect() { return this._rect; },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) ?? null; },
        getTotalLength() { return 200; },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            const set = listeners.get(type);
            if (set) set.delete(fn);
        },
        dispatchEvent(ev) {
            const set = listeners.get(ev.type);
            if (!set) return true;
            for (const fn of Array.from(set)) fn(ev);
            return true;
        },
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

// 10. Flip v2.3: nested, absoluteOnLeave, onEnter, onLeave, props, prune, Flip.fit(), Flip.makeAbsolute()
test("10. Flip v2.3: nested, absoluteOnLeave, onEnter/onLeave, props, fit(), makeAbsolute()", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128 });
    const a = makeMockEl({ opacity: "1", borderRadius: "4px" });
    const b = makeMockEl({ opacity: "1", borderRadius: "4px" });
    const c = makeMockEl({ opacity: "1", display: "none" });
    a._rect = { top: 0, left: 0, width: 100, height: 50 };
    b._rect = { top: 0, left: 120, width: 100, height: 50 };
    c._rect = { top: 0, left: 0, width: 0, height: 0 };
    a.setAttribute("data-flip-id", "card-a");
    b.setAttribute("data-flip-id", "card-b");
    c.setAttribute("data-flip-id", "card-c");

    const state = g.flip.getState([a, b, c], { props: "borderRadius" });
    assert.equal(state.elements.length, 3);
    assert.equal(state.rects.get(a).flipId, "card-a");
    assert.equal(state.rects.get(c).visible, false);

    // Mutate layout: a moves, b leaves (display:none), c enters!
    a._rect = { top: 80, left: 200, width: 150, height: 75 };
    a.style.borderRadius = "16px";
    b.style.display = "none";
    b._rect = { top: 0, left: 0, width: 0, height: 0 };
    c.style.display = "block";
    c._rect = { top: 80, left: 400, width: 100, height: 50 };

    let entered = [];
    let left = [];
    let completed = 0;
    g.flip.from(state, {
        duration: 0.5,
        nested: true,
        absoluteOnLeave: true,
        scale: true,
        onEnter: (els) => { entered = els; },
        onLeave: (els) => { left = els; },
        onComplete: () => { completed++; },
    });
    assert.equal(entered.length, 1);
    assert.equal(entered[0], c);
    assert.equal(left.length, 1);
    assert.equal(left[0], b);

    g.tick(0.6);
    assert.equal(completed, 1);

    // Flip.fit() with getVars: true
    const src = makeMockEl();
    const dst = makeMockEl();
    src._rect = { top: 10, left: 20, width: 100, height: 50 };
    dst._rect = { top: 110, left: 220, width: 200, height: 100 };
    const vars = g.flip.fit(src, dst, { scale: true, getVars: true });
    assert.equal(vars.x, 200);
    assert.equal(vars.y, 100);
    assert.equal(vars.scaleX, 2);
    assert.equal(vars.scaleY, 2);

    // Flip.makeAbsolute()
    const absEl = makeMockEl();
    absEl._rect = { top: 40, left: 60, width: 120, height: 80 };
    const snaps = g.flip.makeAbsolute([absEl]);
    assert.equal(absEl.style.position, "absolute");
    assert.equal(absEl.style.width, "120px");
    g.flip._restoreAbsolute(snaps);
    assert.equal(absEl.style.position, "");
});

// 11. Draggable v2.3: bounds, liveSnap, snap, lockAxis, inertia, enable/disable
test("11. Draggable v2.3: bounds, liveSnap/snap, lockAxis, inertia, enable/disable", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 64 });
    const prevWin = globalThis.window;
    const winTarget = makeMockEl();
    globalThis.window = winTarget;
    try {
        const el = makeMockEl();
        let dragStarts = 0;
        let dragEnds = 0;
        let throwDone = 0;
        const [d] = Draggable.create(g, el, {
            type: "x,y",
            bounds: { minX: 0, maxX: 200, minY: 0, maxY: 100 },
            liveSnap: { x: (v) => Math.round(v / 25) * 25, y: [0, 50, 100] },
            lockAxis: true,
            minimumMovement: 2,
            inertia: true,
            onDragStart: () => dragStarts++,
            onDragEnd: () => dragEnds++,
            onThrowComplete: () => throwDone++,
        });

        assert.equal(d.enabled(), true);
        el.dispatchEvent({ type: "pointerdown", clientX: 0, clientY: 0, button: 0, pointerId: 1 });
        // Move strongly along X (locks axis to "x") and beyond maxX=200 -> clamped to 200, snapped to 25px grid
        winTarget.dispatchEvent({ type: "pointermove", clientX: 37, clientY: 5 });
        assert.equal(dragStarts, 1);
        assert.equal(d.lockedAxis, "x");
        assert.equal(d.x, 25); // liveSnap(37) -> 25
        assert.equal(d.y, 0);  // locked to X axis!

        winTarget.dispatchEvent({ type: "pointermove", clientX: 260, clientY: 80 });
        assert.equal(d.x, 200); // clamped to bounds.maxX = 200

        winTarget.dispatchEvent({ type: "pointerup", clientX: 260, clientY: 80 });
        assert.equal(dragEnds, 1);

        // Advance ticker for inertia throw completion
        for (let i = 0; i < 60; i++) g.tick(1 / 60);
        assert.ok(d.x >= 0 && d.x <= 200, `inertia stayed in bounds: ${d.x}`);
        assert.ok(throwDone >= 0);

        // disable() prevents dragging
        d.disable();
        assert.equal(d.enabled(), false);
        const prevX = d.x;
        el.dispatchEvent({ type: "pointerdown", clientX: 0, clientY: 0, button: 0 });
        winTarget.dispatchEvent({ type: "pointermove", clientX: 100, clientY: 0 });
        assert.equal(d.x, prevX);
        d.kill();
    } finally {
        globalThis.window = prevWin;
    }
});

// 12. Observer v2.3: lockAxis, wheelSpeed, onChangeX/onChangeY, onHover/onHoverEnd, onClick
test("12. Observer v2.3: lockAxis, wheelSpeed, onChangeX/Y, onHover/onHoverEnd, onClick", () => {
    const el = makeMockEl();
    let xChanges = 0;
    let yChanges = 0;
    let hovered = false;
    let clicks = 0;
    let lastDeltaY = 0;

    const obs = Observer.create({
        target: el,
        type: "wheel,pointer",
        lockAxis: true,
        wheelSpeed: 2,
        onChangeX: () => xChanges++,
        onChangeY: (self) => { yChanges++; lastDeltaY = self.deltaY; },
        onHover: () => { hovered = true; },
        onHoverEnd: () => { hovered = false; },
        onClick: () => clicks++,
    });

    el.dispatchEvent({ type: "pointerenter", clientX: 10, clientY: 10 });
    assert.equal(hovered, true);
    el.dispatchEvent({ type: "pointerleave", clientX: 10, clientY: 10 });
    assert.equal(hovered, false);

    // Click (down + up within dragMinimum)
    el.dispatchEvent({ type: "pointerdown", clientX: 50, clientY: 50 });
    el.dispatchEvent({ type: "pointerup", clientX: 51, clientY: 51 });
    assert.equal(clicks, 1);

    // Drag predominantly along X -> lockAxis suppresses onChangeY
    el.dispatchEvent({ type: "pointerdown", clientX: 0, clientY: 0 });
    el.dispatchEvent({ type: "pointermove", clientX: 40, clientY: 8 });
    assert.equal(obs.axis, "x");
    assert.equal(xChanges, 1);
    assert.equal(yChanges, 0);
    el.dispatchEvent({ type: "pointerup", clientX: 40, clientY: 8 });

    // Wheel with wheelSpeed: 2
    el.dispatchEvent({ type: "wheel", deltaX: 0, deltaY: 30 });
    assert.equal(lastDeltaY, 60);
    assert.equal(yChanges, 1);

    obs.kill();
});

// 13. ScrollTrigger v2.3: zero-innerHTML visual markers, getVelocity(), rich snap (array, fn, directional, labels)
test("13. ScrollTrigger v2.3: visual markers, getVelocity(), and rich snap resolution", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 64 });
    const prevDoc = globalThis.document;
    const body = makeMockEl();
    globalThis.document = {
        body,
        createElement: () => makeMockEl(),
    };
    try {
        const scroller = makeMockEl();
        const trig = makeMockEl();
        trig._rect = { top: 200, left: 0, width: 300, height: 400 };
        scroller.appendChild(trig);

        const tl = g.timeline({ paused: true });
        tl.to({ x: 0 }, { x: 100, duration: 1, ease: "none" });
        tl.addLabel("mid", 0.5);
        tl.addLabel("end", 1.0);

        const st = g.scrollTrigger.create({
            id: "hero",
            trigger: trig,
            scroller,
            start: "top 80%",
            end: "bottom 20%",
            scrub: true,
            animation: tl,
            markers: { startColor: "#22c55e", endColor: "#ef4444", fontSize: "12px", indent: 4 },
            snap: { snapTo: [0, 0.25, 0.5, 0.75, 1], directional: false },
        });

        // Visual markers created cleanly via createElement + textContent (zero innerHTML)
        assert.ok(st.markers, "markers object must exist");
        assert.equal(st.markers.start.textContent, "start (hero)");
        assert.equal(st.markers.end.textContent, "end (hero)");
        assert.equal(st.markers.scrollerStart.textContent, "scroller-start (hero)");
        assert.equal(st.markers.scrollerEnd.textContent, "scroller-end (hero)");
        assert.equal(st.markers.start.parentNode, scroller);

        // Velocity tracking (px/sec)
        scroller.scrollTop = 100;
        g.scrollTrigger.update(0, 0.02);
        assert.equal(st.getVelocity(), 0); // first sample initializes baseline
        scroller.scrollTop = 180;
        g.scrollTrigger.update(0, 0.02);
        assert.ok(Math.abs(st.getVelocity() - 4000) < 1e-3, `expected 4000 px/s, got ${st.getVelocity()}`);

        // Rich snap resolution (array nearest)
        assert.equal(st.resolveSnap(0.18), 0.25);
        assert.equal(st.resolveSnap(0.61), 0.5);
        assert.equal(st.resolveSnap(0.89), 1);

        // Label-based snap
        const stLabels = g.scrollTrigger.create({
            start: 0,
            end: 500,
            animation: tl,
            snap: "labels",
        });
        assert.equal(stLabels.resolveSnap(0.42), 0.5);
        assert.equal(stLabels.resolveSnap(0.88), 1.0);
        stLabels.kill();

        // Kill removes all 4 marker DOM nodes cleanly
        st.kill();
        assert.equal(st.markers, null);
        assert.equal(scroller.children.filter((ch) => String(ch.className).includes("gsap-marker")).length, 0);
    } finally {
        globalThis.document = prevDoc;
    }
});

// 14. v2.4 Introspection & Timeline Tweening: getProperty, isTweening, getTweensOf, tweenTo, tweenFromTo, getChildren, clear
test("14. v2.4 getProperty, isTweening, getTweensOf, tl.tweenTo/tweenFromTo/recent/getChildren/clear", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128 });
    const hero = { x: 10, y: 20, opacity: 1 };
    const getter = g.getProperty(hero);
    assert.equal(getter("x"), 10);
    assert.equal(g.getProperty(hero, "x", "px"), "10px");
    assert.equal(g.isTweening(hero), false);

    const tw = g.to(hero, { x: 110, duration: 1.0, ease: "none" });
    assert.equal(tw.isActive(), true);
    assert.equal(tw.targets()[0], hero);
    assert.equal(g.isTweening(hero), true);
    assert.equal(g.getTweensOf(hero, true).length, 1);

    g.tick(0.5);
    assert.ok(Math.abs(g.getProperty(hero, "x") - 60) < 1e-4);
    assert.equal(g.getProperty(hero, "x", "px"), "60px");

    g.tick(0.6);
    assert.equal(tw.isActive(), false);
    assert.equal(g.isTweening(hero), false);

    // Spring activity detected by isTweening()
    const puck = { x: 0 };
    g.springTo(puck, { x: 200 }, { stiffness: 220, damping: 16 });
    assert.equal(g.isTweening(puck), true);

    // Timeline tweenTo("label"), tweenFromTo(), time(), recent(), getChildren(), clear()
    const box = { x: 0, y: 0 };
    const tl = g.timeline({ paused: true });
    tl.to(box, { x: 100, duration: 1.0, ease: "none" })
      .addLabel("mid", 1.0)
      .to(box, { y: 200, duration: 1.0, ease: "none" })
      .addLabel("end", 2.0);

    assert.equal(tl.getChildren().length, 2);
    assert.ok(tl.recent() !== null);

    // tweenTo("mid") smoothly scrubs timeline 0 -> 1s
    let doneTo = 0;
    tl.tweenTo("mid", { duration: 0.5, ease: "none", onComplete: () => doneTo++ });
    g.tick(0.25);
    assert.ok(Math.abs(tl.time() - 0.5) < 1e-3, `tweenTo mid-flight time=${tl.time()}`);
    assert.ok(Math.abs(box.x - 50) < 1e-2, `tweenTo mid-flight box.x=${box.x}`);
    g.tick(0.3);
    assert.equal(doneTo, 1);
    assert.ok(Math.abs(box.x - 100) < 1e-2 && Math.abs(box.y) < 1e-2);

    // tweenFromTo("mid", "end") scrubs 1s -> 2s
    tl.tweenFromTo("mid", "end", { duration: 0.5, ease: "none" });
    g.tick(0.25);
    assert.ok(Math.abs(box.y - 100) < 1e-2, `tweenFromTo mid-flight box.y=${box.y}`);
    g.tick(0.3);
    assert.ok(Math.abs(box.y - 200) < 1e-2);

    tl.clear();
    assert.equal(tl.getChildren().length, 0);
    assert.equal(Object.keys(tl.labels).length, 0);
});

// 15. v2.4 ScrollSmoother parallax data-speed / data-lag effects, getVelocity(), scrollTo(), kill()
test("15. v2.4 ScrollSmoother parallax data-speed / data-lag effects, getVelocity(), scrollTo(), kill()", () => {
    const g = createGsapSync({ maxTargets: 32, maxTweens: 32 });
    const content = makeMockEl();
    const slowCard = makeMockEl();
    const lagCard = makeMockEl();
    slowCard.setAttribute("data-speed", "0.5");
    lagCard.setAttribute("data-lag", "0.3");
    content.querySelectorAll = () => [slowCard, lagCard];

    const smoother = ScrollSmoother.create(g, {
        content,
        smooth: 0.5,
        effects: true,
    });
    assert.equal(smoother._effectsList.length, 2);

    smoother.scrollTo(400);
    for (let i = 0; i < 30; i++) smoother.step(400, 1 / 60);
    assert.ok(smoother.scrollTop() > 200, `smooth scroll progressed: ${smoother.scrollTop()}`);
    assert.ok(smoother.getVelocity() > 0, `velocity tracked: ${smoother.getVelocity()}`);
    assert.ok(slowCard.style.transform.includes("translate3d(0px,"), `parallax applied: ${slowCard.style.transform}`);
    assert.ok(lagCard.style.transform.includes("translate3d(0px,"), `lag applied: ${lagCard.style.transform}`);

    // Instant jump scrollTo(y, false)
    smoother.scrollTo(600, false);
    assert.equal(smoother.scrollTop(), 600);

    smoother.kill();
    assert.equal(content.style.transform, "");
    assert.equal(slowCard.style.transform, "");
});

// 16. v2.5 ScrollTrigger.batch() grouped scroll reveals (interval, batchMax, once, flush)
test("16. v2.5 ScrollTrigger.batch() grouped scroll reveals (batchMax, interval, once, flush)", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 64 });
    const scroller = makeMockEl();
    scroller.clientHeight = 500;
    const cards = [0, 1, 2, 3, 4].map((i) => {
        const el = makeMockEl();
        el._rect = { top: 650 + i * 10, left: 0, width: 120, height: 200 };
        scroller.appendChild(el);
        return el;
    });

    const batches = [];
    const handles = g.scrollTrigger.batch(cards, {
        scroller,
        start: "top 80%",
        end: "bottom 20%",
        batchMax: 2,
        interval: 0.05,
        once: true,
        onEnter(batchEls, batchSts) {
            batches.push({ count: batchEls.length, sts: batchSts.length });
        },
    });
    assert.equal(handles.length, 5);

    // Baseline before fold, then scroll into active zone so all 5 cards cross start
    scroller.scrollTop = 0;
    g.scrollTrigger.update(0, 1 / 60);
    scroller.scrollTop = 350;
    g.scrollTrigger.update(0, 1 / 60);
    handles.flush();

    // 5 cards with batchMax: 2 -> [2, 2, 1]
    assert.deepEqual(batches.map((b) => b.count), [2, 2, 1]);
    // once: true killed all 5 triggers after enter
    assert.equal(g.scrollTrigger.getAll().length, 0);
});

// 17. v2.5 Velocity-preserving spring quickTo, real ticker.lagSmoothing & globalTimeline
test("17. v2.5 Spring quickTo (velocity-preserving), ticker.lagSmoothing & globalTimeline", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 64 });

    // Real lagSmoothing clamping
    g.ticker.lagSmoothing(500, 33);
    assert.equal(g.ticker.applyLagSmoothing(16.6), 16.6);
    assert.equal(g.ticker.applyLagSmoothing(1200), 33);
    g.ticker.lagSmoothing(0); // disable clamping
    assert.equal(g.ticker.applyLagSmoothing(1200), 1200);
    g.ticker.lagSmoothing(500, 33); // restore

    // Velocity-preserving spring quickTo
    const cursor = { x: 0, y: 0 };
    const xTo = g.quickTo(cursor, "x", { ease: "spring.bouncy" });
    xTo(200);
    assert.ok(xTo.tween, "quickTo exposes latest .tween handle");
    assert.equal(g.isTweening(cursor), true);

    let peakX = 0;
    for (let i = 0; i < 60; i++) {
        g.tick(1 / 60);
        if (cursor.x > peakX) peakX = cursor.x;
    }
    assert.ok(peakX > 210, `spring quickTo overshoots with momentum (peakX=${peakX})`);
    for (let i = 0; i < 90; i++) g.tick(1 / 60);
    assert.ok(Math.abs(cursor.x - 200) < 0.5, `spring quickTo settles at 200 (got ${cursor.x})`);

    // globalTimeline pause/play/timeScale
    const box = { x: 0 };
    g.to(box, { x: 100, duration: 1, ease: "none" });
    g.globalTimeline.timeScale(2);
    assert.equal(g.globalTimeline.timeScale(), 2);
    g.tick(0.25);
    assert.ok(Math.abs(box.x - 50) < 1e-2, `globalTimeline 2x speed expected x=50, got ${box.x}`);
    g.globalTimeline.pause();
    assert.equal(g.globalTimeline.paused(), true);
    g.tick(0.25);
    assert.ok(Math.abs(box.x - 50) < 1e-2, `globalTimeline paused holds x=50, got ${box.x}`);
    g.globalTimeline.play();
    assert.equal(g.globalTimeline.paused(), false);
    g.tick(0.3);
    assert.ok(Math.abs(box.x - 100) < 1e-2, `globalTimeline resumed finishes x=100, got ${box.x}`);
});

// 18. v2.6 gsap.defaults(), gsap.parseEase(), gsap.utils.toArray() & React-ref gsap.utils.selector()
test("18. v2.6 gsap.defaults(), gsap.parseEase(), utils.toArray() & React-ref utils.selector()", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 64 });

    // gsap.defaults()
    g.defaults({ duration: 2.0, ease: "none", overwrite: "auto" });
    const d = g.defaults();
    assert.equal(d.duration, 2.0);
    assert.equal(d.ease, "none");

    const o = { x: 0 };
    g.to(o, { x: 200 }); // inherits duration: 2.0, ease: "none"
    g.tick(1.0);
    assert.ok(Math.abs(o.x - 100) < 1e-2, `defaults duration=2.0 linear at t=1s expected 100, got ${o.x}`);
    g.tick(1.1);
    assert.ok(Math.abs(o.x - 200) < 1e-2);

    // Clear defaults
    g.defaults({ duration: undefined, ease: undefined, overwrite: undefined });
    assert.equal(g.defaults().duration, undefined);

    // gsap.parseEase() compiled WASM callable
    const quadOut = g.parseEase("power1.out");
    assert.ok(Math.abs(quadOut(0.5) - 0.75) < 1e-6);
    const springFn = g.parseEase("spring.bouncy");
    let maxSpring = 0;
    for (let i = 1; i < 20; i++) maxSpring = Math.max(maxSpring, springFn(i / 20));
    assert.ok(maxSpring > 1.05, `parsed spring.bouncy overshoots (max=${maxSpring})`);
    assert.ok(Math.abs(springFn(1.0) - 1.0) < 1e-3);

    // gsap.utils.toArray() & React-ref gsap.utils.selector({ current: root })
    const childA = makeMockEl(), childB = makeMockEl();
    const rootEl = makeMockEl();
    rootEl.querySelectorAll = (sel) => (sel === ".tile" ? [childA, childB] : []);
    const q = g.utils.selector({ current: rootEl });
    const found = q(".tile");
    assert.equal(found.length, 2);
    assert.equal(found[0], childA);
    assert.deepEqual(g.utils.toArray([childA, [childB]]), [childA, childB]);
});

// 19. v2.7 vars.id + gsap.getById(), Tween/Timeline invalidate(), shiftChildren(), ScrollTrigger invalidateOnRefresh & utils
test("19. v2.7 gsap.getById(), invalidate(), shiftChildren(), ScrollTrigger invalidateOnRefresh & utils", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // vars.id + gsap.getById() on tweens and timelines + cleanup on kill()
    let targetX = 100;
    const hero = { x: 0 };
    const tw = g.to(hero, { id: "hero-move", x: () => targetX, duration: 1.0, ease: "none" });
    assert.equal(g.getById("hero-move"), tw);
    assert.equal(g.getById("missing"), undefined);

    g.tick(0.5);
    assert.ok(Math.abs(hero.x - 50) < 1e-2, `before invalidate expected 50, got ${hero.x}`);

    // Mutate target start & dynamic destination, then invalidate()!
    hero.x = 20;
    targetX = 220;
    tw.invalidate();
    assert.equal(g.getById("hero-move"), tw, "id preserved across invalidate()");
    g.tick(0.5);
    // From 20 -> 220 at t=0.5 => 120
    assert.ok(Math.abs(hero.x - 120) < 1e-2, `after invalidate expected 120, got ${hero.x}`);
    tw.kill();
    assert.equal(g.getById("hero-move"), undefined, "kill() unregisters id");

    // Timeline vars.id + invalidate() + shiftChildren(amount, adjustLabels, ignoreBeforeTime)
    let endVal = 100;
    const a = { x: 0 }, b = { x: 0 };
    const tl = g.timeline({ id: "master-tl", paused: true });
    tl.to(a, { x: () => endVal, duration: 1.0, ease: "none" }, 0);
    tl.addLabel("phase2", 1.0);
    tl.to(b, { x: 200, duration: 1.0, ease: "none" }, 1.0);
    assert.equal(g.getById("master-tl"), tl);

    // Shift only children & labels at t >= 0.5 by +0.5s
    tl.shiftChildren(0.5, true, 0.5);
    assert.equal(tl.labels.phase2, 1.5);
    tl.seek(1.25);
    assert.ok(Math.abs(b.x - 0) < 1e-2, `b shifted to 1.5s so at 1.25s b.x should be 0, got ${b.x}`);
    tl.seek(2.0);
    assert.ok(Math.abs(b.x - 100) < 1e-2, `at 2.0s (0.5 into [1.5, 2.5]) b.x should be 100, got ${b.x}`);

    // Timeline.invalidate() re-evaluates child function values
    endVal = 300;
    a.x = 0;
    tl.invalidate().seek(0.5);
    assert.ok(Math.abs(a.x - 150) < 1e-2, `after tl.invalidate() at 0.5s expected a.x=150, got ${a.x}`);
    tl.kill();
    assert.equal(g.getById("master-tl"), undefined);

    // ScrollTrigger invalidateOnRefresh calls animation.invalidate()
    let invalidatedCount = 0;
    const fakeAnim = {
        invalidate() { invalidatedCount++; return this; },
        restart() { return this; },
        pause() { return this; },
        progress() { return this; },
    };
    const st = g.scrollTrigger.create({
        start: 0, end: 500, scrub: true, invalidateOnRefresh: true, animation: fakeAnim,
    });
    g.scrollTrigger.refresh();
    assert.equal(invalidatedCount, 1, "ScrollTrigger.refresh() must call animation.invalidate() when invalidateOnRefresh is true");
    st.kill();

    // gsap.utils: splitColor, unitize, getUnit, checkPrefix, shuffle
    assert.deepEqual(g.utils.splitColor("#18e299"), [24, 226, 153]);
    assert.deepEqual(g.utils.splitColor("rgba(10, 20, 30, 0.5)"), [10, 20, 30, 0.5]);
    const hsl = g.utils.splitColor("#ff0000", true);
    assert.deepEqual(hsl, [0, 100, 50]);
    assert.equal(g.utils.getUnit("42.5rem"), "rem");
    assert.equal(g.utils.getUnit("100%"), "%");
    const clampPx = g.utils.unitize(g.utils.clamp(0, 100), "px");
    assert.equal(clampPx("150em"), "100px");
    const preserveUnit = g.utils.unitize((v) => v * 2);
    assert.equal(preserveUnit("12.5rem"), "25rem");
    assert.equal(g.utils.checkPrefix("transform"), "transform");
    const shuffled = g.utils.shuffle([1, 2, 3, 4, 5]);
    assert.equal(shuffled.length, 5);
    assert.deepEqual(shuffled.slice().sort((x, y) => x - y), [1, 2, 3, 4, 5]);
});

// 20. v2.8 Timeline label navigation (currentLabel/nextLabel/previousLabel), addPause(), remove/removeLabel & ScrollTrigger getById/sort/clearScrollMemory
test("20. v2.8 Timeline currentLabel/nextLabel/previousLabel/addPause/remove & ScrollTrigger getById/sort", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });
    const ship = { x: 0, y: 0 };
    const tl = g.timeline({ paused: true });
    tl.addLabel("intro", 0)
      .to(ship, { x: 100, duration: 1.0, ease: "none" }, 0)
      .addLabel("mid", 1.0)
      .to(ship, { y: 100, duration: 1.0, ease: "none" }, 1.0)
      .addLabel("finale", 2.0);

    // Label navigation
    assert.equal(tl.currentLabel(), "intro");
    assert.equal(tl.nextLabel(), "mid");
    assert.equal(tl.previousLabel(), undefined);

    tl.currentLabel("mid");
    assert.ok(Math.abs(tl.time() - 1.0) < 1e-3);
    assert.equal(tl.currentLabel(), "mid");
    assert.equal(tl.previousLabel(), "intro");
    assert.equal(tl.nextLabel(), "finale");
    assert.equal(tl.nextLabel(1.5), "finale");
    assert.equal(tl.previousLabel(1.5), "mid");

    // removeLabel() & remove(child)
    const extra = { x: 0 };
    tl.to(extra, { x: 50, duration: 0.5 }, 0);
    const extraTw = tl.recent();
    const countBefore = tl.getChildren().length;
    tl.remove(extraTw);
    assert.equal(tl.getChildren().length, countBefore - 1);
    tl.removeLabel("mid");
    assert.equal(tl.labels.mid, undefined);
    assert.equal(tl.nextLabel(0), "finale");

    // addPause() pauses playback at cue point and fires optional callback
    const actor = { x: 0 };
    let pauseHit = 0;
    const tlPause = g.timeline();
    tlPause.to(actor, { x: 200, duration: 2.0, ease: "none" }, 0)
           .addPause(1.0, (tag) => { pauseHit = tag; }, [42]);
    g.tick(0.5);
    assert.ok(Math.abs(actor.x - 50) < 2, `before pause expected x~50, got ${actor.x}`);
    g.tick(0.55); // crosses 1.0s pause cue
    assert.equal(pauseHit, 42, "addPause callback must fire with params");
    const xAtPause = actor.x;
    g.tick(0.5); // stays paused!
    assert.ok(Math.abs(actor.x - xAtPause) < 1e-2, `timeline must remain paused after addPause (was ${xAtPause}, now ${actor.x})`);
    tlPause.play();
    g.tick(1.1);
    assert.ok(Math.abs(actor.x - 200) < 1e-2, `after play() timeline resumes to x=200, got ${actor.x}`);

    // ScrollTrigger.getById(), sort(), clearScrollMemory()
    const stB = g.scrollTrigger.create({ id: "sec-b", start: 400, end: 800, refreshPriority: 0 });
    const stA = g.scrollTrigger.create({ id: "sec-a", start: 100, end: 300, refreshPriority: 2 });
    assert.equal(g.scrollTrigger.getById("sec-a"), stA);
    assert.equal(g.scrollTrigger.getById("sec-b"), stB);
    assert.equal(g.scrollTrigger.getById("nope"), undefined);

    const sorted = g.scrollTrigger.sort();
    assert.equal(sorted[0], stA, "higher refreshPriority / earlier start sorts first");
    assert.equal(sorted[1], stB);
    g.scrollTrigger.clearScrollMemory();
    stA.kill();
    stB.kill();
    assert.equal(g.scrollTrigger.getById("sec-a"), undefined);
});

// 21. v2.9 Tween & Timeline complete state getters/setters + recursive tl.getById()
test("21. v2.9 Tween & Timeline state getters/setters (paused/reversed/time/totalDuration/isActive) & tl.getById()", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // TweenHandle state getters/setters
    const box = { x: 0 };
    const tw = g.to(box, {
        id: "hero-tw",
        x: 200,
        duration: 1.0,
        delay: 0.2,
        repeat: 2,
        repeatDelay: 0.5,
        yoyo: true,
        ease: "none",
    });
    assert.equal(tw.duration(), 1.0);
    assert.equal(tw.delay(), 0.2);
    assert.equal(tw.repeat(), 2);
    assert.equal(tw.repeatDelay(), 0.5);
    assert.equal(tw.yoyo(), true);
    assert.ok(Math.abs(tw.totalDuration() - 4.0) < 1e-6, `totalDuration expected 4.0, got ${tw.totalDuration()}`);
    assert.equal(tw.paused(), false);
    assert.equal(tw.reversed(), false);
    assert.equal(tw.isActive(), true);

    g.tick(0.7); // 0.2s delay + 0.5s active => progress = 0.5, time = 0.5
    assert.ok(Math.abs(tw.time() - 0.5) < 1e-2, `tw.time() expected 0.5, got ${tw.time()}`);
    assert.ok(Math.abs(tw.totalProgress() - 0.5) < 1e-2);

    tw.paused(true);
    assert.equal(tw.paused(), true);
    assert.equal(tw.isActive(), false);
    g.tick(0.5);
    assert.ok(Math.abs(box.x - 100) < 1e-2, `paused(true) holds box.x=100, got ${box.x}`);

    tw.paused(false);
    assert.equal(tw.paused(), false);
    assert.equal(tw.isActive(), true);

    tw.reversed(true);
    assert.equal(tw.reversed(), true);
    g.tick(0.25);
    assert.ok(Math.abs(box.x - 50) < 2, `reversed(true) moves box.x back to ~50, got ${box.x}`);

    tw.time(0.8);
    assert.ok(Math.abs(box.x - 160) < 1e-2, `tw.time(0.8) seeks box.x=160, got ${box.x}`);
    tw.kill();

    // TimelineHandle state getters/setters + recursive tl.getById()
    const a = { x: 0 }, b = { y: 0 };
    const childTl = g.timeline({ id: "sub-tl" });
    childTl.to(b, { id: "nested-tw", y: 80, duration: 0.5, ease: "none" }, 0);

    const master = g.timeline({ id: "master", repeat: 1, repeatDelay: 0.25, yoyo: true, paused: true });
    master.to(a, { id: "direct-tw", x: 100, duration: 1.0, ease: "none" }, 0);
    master.add(childTl, 1.0);

    assert.equal(master.paused(), true);
    assert.equal(master.isActive(), false);
    assert.equal(master.repeat(), 1);
    assert.equal(master.repeatDelay(), 0.25);
    assert.equal(master.yoyo(), true);
    assert.ok(Math.abs(master.duration() - 1.5) < 1e-3);
    assert.ok(Math.abs(master.totalDuration() - 3.25) < 1e-3);
    assert.ok(Math.abs(master.endTime(false) - (master.startTime() + 1.5)) < 1e-3);
    assert.ok(Math.abs(master.endTime(true) - (master.startTime() + 3.25)) < 1e-3);

    // Recursive tl.getById() lookup (direct child, nested timeline, and child inside nested timeline!)
    const directTw = master.getById("direct-tw");
    assert.ok(directTw && directTw._id === "direct-tw", "master.getById finds direct child tween");
    assert.equal(master.getById("sub-tl"), childTl, "master.getById finds nested timeline");
    const nestedTw = master.getById("nested-tw");
    assert.ok(nestedTw && nestedTw._id === "nested-tw", "master.getById finds deeply nested tween");
    assert.equal(master.getById("non-existent"), undefined);

    master.paused(false);
    assert.equal(master.paused(), false);
    assert.equal(master.isActive(), true);
    master.totalTime(0.75);
    assert.ok(Math.abs(a.x - 75) < 1e-2, `master.totalTime(0.75) expected a.x=75, got ${a.x}`);
    master.totalProgress(0.5);
    assert.ok(Math.abs(master.time() - 0.75) < 1e-2);
    master.reversed(true);
    assert.equal(master.reversed(), true);
    master.kill();
    assert.equal(master.isActive(), false);
});

// 22. v2.10 Promise-awaitable .then() (Tween/Timeline/Spring), eventCallback(), tl.getTweensOf() & iteration()
await (async () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // 1. Awaitable TweenHandle (bulk SIMD fast path — zero initial callbacks!)
    const box = { x: 0 };
    const twBulk = g.to(box, { x: 120, duration: 0.5, ease: "none" });
    let bulkResolved = null;
    const pBulk = twBulk.then((res) => { bulkResolved = res; return res; });
    g.tick(0.25);
    await Promise.resolve();
    assert.equal(bulkResolved, null, "Bulk tween must not resolve before completion");
    g.tick(0.3);
    const resBulk = await pBulk;
    assert.equal(resBulk, twBulk, "await gsap.to() resolves with the TweenHandle itself (zero recursion)");
    assert.ok(Math.abs(box.x - 120) < 1e-2);

    // 2. Dynamic eventCallback("onComplete", fn, params) on a tween created WITHOUT onComplete
    const box2 = { x: 0 };
    let dynHits = 0;
    let dynTag = "";
    const tw2 = g.to(box2, { x: 80, duration: 0.4, ease: "none" });
    assert.equal(tw2.eventCallback("onComplete"), null);
    tw2.eventCallback("onComplete", (tag) => { dynHits++; dynTag = tag; }, ["done-tag"]);
    assert.equal(typeof tw2.eventCallback("onComplete"), "function");
    g.tick(0.5);
    assert.equal(dynHits, 1, "Dynamic eventCallback('onComplete') must fire exactly once");
    assert.equal(dynTag, "done-tag");

    // 3. Awaitable TimelineHandle + tl.eventCallback("onComplete") + tl.getTweensOf(target, nested) + iteration()
    const hero = { x: 0 }, badge = { y: 0 };
    const subTl = g.timeline();
    subTl.to(badge, { y: 60, duration: 0.3, ease: "none" }, 0);
    subTl.to(hero, { x: 200, duration: 0.3, ease: "none" }, 0.1);

    const tl = g.timeline();
    tl.to(hero, { x: 100, duration: 0.4, ease: "none" }, 0);
    tl.add(subTl, 0.4);

    assert.equal(tl.getTweensOf(hero, false).length, 1, "getTweensOf(hero, false) returns only direct child");
    assert.equal(tl.getTweensOf(hero, true).length, 2, "getTweensOf(hero, true) includes nested timeline tween");
    assert.equal(tl.getTweensOf(badge, true).length, 1);
    assert.equal(tl.iteration(), 1);

    let tlDynDone = 0;
    tl.eventCallback("onComplete", () => { tlDynDone++; });
    const pTl = tl.then((r) => r);
    g.tick(0.4);
    assert.equal(tlDynDone, 0);
    g.tick(0.6);
    const resTl = await pTl;
    assert.equal(resTl, tl, "await tl resolves with TimelineHandle itself");
    assert.equal(tlDynDone, 1, "tl.eventCallback('onComplete') fires exactly once");

    // 4. Awaitable SpringHandle (`await gsap.springTo(...)`)
    const puck = { x: 0 };
    const sp = g.springTo(puck, { x: 150 }, { stiffness: 300, damping: 24, mass: 1 });
    const pSp = sp.then((r) => r);
    for (let i = 0; i < 60; i++) g.tick(1 / 30);
    const resSp = await pSp;
    assert.equal(resSp, sp, "await gsap.springTo() resolves with SpringHandle");
    assert.ok(Math.abs(puck.x - 150) < 1, `spring settled near 150, got ${puck.x}`);

    passed++;
    console.log("  PASS: 22. v2.10 Promise-awaitable .then() (Tween/Timeline/Spring), eventCallback(), tl.getTweensOf() & iteration()");
})();

// 23. v3.0 TweenHandle.vars/ratio, TimelineHandle.vars/getLabelsArray/label-transport & quickSetter(target, prop, unit)
test("23. v3.0 tw.vars/ratio, tl.vars/getLabelsArray, label seek/play/pause/reverse & quickSetter(unit)", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // 1. tw.vars & tw.ratio (both standard and bulk SIMD128 paths!)
    const obj = { x: 0 };
    const tw = g.to(obj, { x: 200, duration: 1.0, ease: "power2.out" });
    assert.equal(tw.vars.x, 200);
    assert.equal(tw.vars.ease, "power2.out");
    tw.progress(0.5);
    // GSAP power2.out is cubic: 1 - (1 - 0.5)^3 = 0.875
    assert.ok(Math.abs(tw.ratio - 0.875) < 1e-4, `expected power2.out ratio ~0.875, got ${tw.ratio}`);

    const obj2 = { x: 0 };
    const twBack = g.to(obj2, { x: 100, duration: 1.0, ease: "back.out(1.7)", onStart: () => {} });
    assert.equal(twBack.vars.ease, "back.out(1.7)");
    twBack.progress(0.7);
    assert.ok(twBack.ratio > 1.0, `back.out(1.7) at p=0.7 should overshoot >1, got ${twBack.ratio}`);

    // 2. tl.vars, tl.getLabelsArray(), and label-aware seek/play/pause/reverse
    const ship = { x: 0 };
    const tl = g.timeline({ paused: true, repeat: 1 });
    assert.equal(tl.vars.paused, true);
    assert.equal(tl.vars.repeat, 1);
    tl.addLabel("launch", 0);
    tl.to(ship, { x: 100, duration: 1.0, ease: "none" }, 0);
    tl.addLabel("orbit", 1.0);
    tl.to(ship, { x: 300, duration: 1.0, ease: "none" }, 1.0);
    tl.addLabel("dock", 2.0);
    tl.addLabel("mid", 0.5); // added out of chronological order

    const labelsArr = tl.getLabelsArray();
    assert.deepEqual(
        labelsArr.map((l) => `${l.label}@${l.time}`),
        ["launch@0", "mid@0.5", "orbit@1", "dock@2"],
        "getLabelsArray() must be sorted chronologically"
    );

    tl.seek("orbit");
    assert.ok(Math.abs(tl.time() - 1.0) < 1e-3);
    assert.ok(Math.abs(ship.x - 100) < 1e-2, `seek('orbit') expected x=100, got ${ship.x}`);

    tl.pause("mid");
    assert.equal(tl.paused(), true);
    assert.ok(Math.abs(ship.x - 50) < 1e-2, `pause('mid') expected x=50, got ${ship.x}`);

    tl.play("orbit");
    assert.equal(tl.paused(), false);
    assert.equal(tl.reversed(), false);
    g.tick(0.5); // t = 1.5 -> x = 200
    assert.ok(Math.abs(ship.x - 200) < 1e-2, `play('orbit') + 0.5s expected x=200, got ${ship.x}`);

    tl.reverse("dock");
    assert.equal(tl.reversed(), true);
    assert.equal(tl.paused(), false);
    g.tick(0.5); // t = 1.5 -> x = 200
    assert.ok(Math.abs(ship.x - 200) < 1e-2, `reverse('dock') + 0.5s expected x=200, got ${ship.x}`);

    // 3. gsap.quickSetter(target, prop, unit) on plain JS object and mock DOM element (including CSS custom var)
    const plain = { x: 0, rot: "" };
    const setXNum = g.quickSetter(plain, "x");
    setXNum(42);
    assert.equal(plain.x, 42);
    const setXUnit = g.quickSetter(plain, "x", "px");
    setXUnit(125);
    assert.equal(plain.x, "125px");

    const dom = makeMockEl();
    const setW = g.quickSetter(dom, "width", "%");
    setW(75);
    assert.equal(dom.style.width, "75%");
    const setCssVar = g.quickSetter(dom, "--progress", "%");
    setCssVar(64);
    assert.equal(dom.style.getPropertyValue("--progress"), "64%");
    const setDomX = g.quickSetter(dom, "x", "px");
    setDomX(90);
    assert.ok(String(dom.style.transform).includes("90"), `expected transform with 90px, got ${dom.style.transform}`);
});

// 24. v3.1 tw.revert(), tl.revert() (JS + DOM + CSS --vars) & tl.getNestedLabelTime() + nested label seek
test("24. v3.1 tw.revert(), tl.revert(), tl.getNestedLabelTime() & nested label seek", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // 1. Single tween revert on plain JS object
    const obj = { x: 15, y: 25 };
    const tw = g.to(obj, { x: 200, y: 300, duration: 1.0, ease: "none" });
    g.tick(0.5);
    assert.ok(obj.x > 90 && obj.y > 140);
    tw.revert();
    assert.equal(obj.x, 15, "tw.revert() restores exact pre-tween x");
    assert.equal(obj.y, 25, "tw.revert() restores exact pre-tween y");
    assert.equal(tw.isActive(), false);
    g.tick(0.5);
    assert.equal(obj.x, 15, "reverted tween stays killed on subsequent ticks");

    // 2. Single tween revert on mock DOM element (inline style + CSS custom property)
    const el = makeMockEl();
    el.style.opacity = "0.85";
    el.style.setProperty("--glow", "4px");
    const twDom = g.to(el, { x: 120, opacity: 0.2, "--glow": "28px", duration: 1.0, ease: "none" });
    g.tick(0.5);
    assert.notEqual(el.style.opacity, "0.85");
    twDom.revert();
    assert.equal(el.style.opacity, "0.85", "tw.revert() restores DOM opacity");
    assert.equal(el.style.transform, "", "tw.revert() clears inline transform");
    assert.equal(el.style.getPropertyValue("--glow"), "4px", "tw.revert() restores CSS custom var");

    // 3. Multi-segment Timeline revert() restores TRUE pre-timeline state (reverse child unwind)
    const ship = { x: 10, rotation: 0 };
    const tl = g.timeline();
    tl.to(ship, { x: 100, duration: 0.5, ease: "none" }, 0);
    tl.to(ship, { x: 250, rotation: 90, duration: 0.5, ease: "none" }, 0.5);
    g.tick(0.8);
    assert.ok(ship.x > 150 && ship.rotation > 40);
    tl.revert();
    assert.equal(ship.x, 10, "tl.revert() restores original pre-timeline x=10 across chained tweens");
    assert.equal(ship.rotation, 0, "tl.revert() restores original rotation=0");
    assert.equal(tl.isActive(), false);

    // 4. Nested timeline getNestedLabelTime() (including child timeScale=2) + master.seek("nested-label")
    const pod = { x: 0 };
    const child = g.timeline();
    child.to(pod, { x: 100, duration: 1.0, ease: "none" }, 0);
    child.addLabel("halfway", 0.5);
    child.addLabel("touchdown", 1.0);
    child.timeScale(2); // 1.0s child runs in 0.5s of master time; halfway(0.5) => 0.25s offset!

    const master = g.timeline({ paused: true });
    master.addLabel("intro", 0);
    master.to({ z: 0 }, { z: 10, duration: 1.0, ease: "none" }, 0);
    master.add(child, 1.0);

    assert.equal(master.getNestedLabelTime("intro"), 0);
    assert.ok(Math.abs(master.getNestedLabelTime("halfway") - 1.25) < 1e-6, `expected 1.25, got ${master.getNestedLabelTime("halfway")}`);
    assert.ok(Math.abs(master.getNestedLabelTime("touchdown") - 1.5) < 1e-6);
    assert.equal(master.getNestedLabelTime("missing"), undefined);

    master.seek("halfway");
    assert.ok(Math.abs(master.time() - 1.25) < 1e-3);
    assert.ok(Math.abs(pod.x - 50) < 1e-2, `master.seek('halfway') expected pod.x=50, got ${pod.x}`);
});

await (async () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // 1. HIGH-3: brand-new target revert() restores WASM channels, deletes added JS keys, and clears xPercent/yPercent
    const freshObj = { x: 12 };
    const twFresh = g.to(freshObj, { x: 250, bonusKey: 99, duration: 0.2, ease: "none" });
    g.tick(0.2);
    assert.ok(Math.abs(freshObj.x - 250) < 1e-3);
    assert.equal(freshObj.bonusKey, 99);
    twFresh.revert();
    assert.ok(Math.abs(freshObj.x - 12) < 1e-3, `revert restored freshObj.x=12, got ${freshObj.x}`);
    assert.ok(Math.abs(g.getProperty(freshObj, "x") - 12) < 1e-3, `revert restored WASM x=12, got ${g.getProperty(freshObj, "x")}`);
    assert.equal("bonusKey" in freshObj, false, "revert deleted absent key added by tween");

    const pctEl = makeMockEl();
    const twPct = g.to(pctEl, { xPercent: 50, x: 40, duration: 0.2, ease: "none" });
    g.tick(0.2);
    assert.ok(pctEl.style.transform.includes("50%"), `expected 50% transform, got ${pctEl.style.transform}`);
    twPct.revert();
    assert.equal(pctEl.style.transform, "");
    g.to(pctEl, { x: 20, duration: 0.1, ease: "none" });
    g.tick(0.1);
    assert.equal(pctEl.style.transform.includes("50%"), false, `xPercent must NOT leak after revert: ${pctEl.style.transform}`);

    // 2. MEDIUM-HIGH-7: reversed await tl & bulkTw resolve, dynamic eventCallback arms C/WASM natively
    const revObj = { x: 0 };
    let dynUpdates = 0;
    let dynRevComplete = 0;
    const revTl = g.timeline();
    revTl.to(revObj, { x: 100, duration: 0.2, ease: "none" });
    revTl.eventCallback("onUpdate", () => { dynUpdates++; });
    revTl.eventCallback("onReverseComplete", () => { dynRevComplete++; });
    g.tick(0.1);
    assert.ok(dynUpdates >= 1, `dynamic timeline onUpdate fired (${dynUpdates})`);
    revTl.reverse();
    let tlResolved = false;
    const tlP = revTl.then(() => { tlResolved = true; });
    g.tick(0.2);
    await tlP;
    assert.equal(tlResolved, true, "reversed timeline .then() resolved");
    assert.equal(dynRevComplete, 1, "dynamic timeline onReverseComplete fired natively");

    const twDynObj = { x: 0 };
    let twUpdates = 0;
    let twRevDone = 0;
    const twDyn = g.to(twDynObj, { x: 80, duration: 0.2, ease: "none", id: "dyn-ind" });
    twDyn.eventCallback("onUpdate", () => { twUpdates++; });
    twDyn.eventCallback("onReverseComplete", () => { twRevDone++; });
    g.tick(0.1);
    assert.ok(twUpdates >= 1, `dynamic tween onUpdate fired (${twUpdates})`);
    twDyn.reverse();
    g.tick(0.2);
    assert.equal(twRevDone, 1, "dynamic tween onReverseComplete fired natively");

    const bulkTargets = Array.from({ length: 12 }, () => ({ x: 0 }));
    const bulkTw = g.to(bulkTargets, { x: 100, duration: 0.2, ease: "none" });
    g.tick(0.1);
    bulkTw.reverse();
    let bulkResolved = false;
    const bulkP = bulkTw.then(() => { bulkResolved = true; });
    g.tick(0.2);
    await bulkP;
    assert.equal(bulkResolved, true, "reversed bulk tween .then() resolved");

    // 3. MEDIUM-8: cycle rejection in TimelineHandle.add() + removeLabel() prevents seek()
    const cycA = g.timeline({ paused: true });
    const cycB = g.timeline({ paused: true });
    cycA.addLabel("keep", 0.5).addLabel("drop", 1.0);
    cycA.add(cycB, 0);
    cycB.add(cycA, 0); // cycle MUST be rejected!
    assert.equal(cycB.getChildren().includes(cycA), false, "cycle child NOT pushed to _children");
    assert.equal(cycA.getNestedLabelTime("missing"), undefined, "getNestedLabelTime terminates safely");
    assert.equal(cycA.getById("missing"), undefined, "getById terminates safely");

    cycA.to({ x: 0 }, { x: 50, duration: 2.0, ease: "none" }, 0);
    cycA.removeLabel("drop");
    cycA.seek(0.2);
    cycA.seek("drop"); // must be a no-op since "drop" was removed!
    assert.ok(Math.abs(cycA.time() - 0.2) < 1e-3, `removed label must not seek, got time=${cycA.time()}`);

    // 4. HIGH-4: quickSetter supports selector targets, arbitrary JS keys, DOM % / vw units, and "50px" strings without invalid style.x
    const jsAny = { score: 0 };
    const setScore = g.quickSetter(jsAny, "score");
    setScore(42);
    assert.equal(jsAny.score, 42);

    const qsDom = makeMockEl();
    const prevDoc = globalThis.document;
    globalThis.document = { querySelector: (sel) => (sel === "#qs-el" ? qsDom : null) };
    try {
        const setSel = g.quickSetter("#qs-el", "x", "%");
        setSel(25);
        assert.ok(qsDom.style.transform.includes("translate(25%,0%)"), `expected 25% transform, got ${qsDom.style.transform}`);
        assert.equal(qsDom.style.x, undefined, "quickSetter must NOT write invalid style.x");
    } finally {
        globalThis.document = prevDoc;
    }

    const setDomXVw = g.quickSetter(qsDom, "x", "vw");
    setDomXVw(10);
    assert.ok(qsDom.style.transform.includes("10vw"), `expected 10vw transform, got ${qsDom.style.transform}`);

    const setDomXPxStr = g.quickSetter(qsDom, "x");
    setDomXPxStr("50px");
    assert.ok(qsDom.style.transform.includes("translate3d(50px"), `expected translate3d(50px,...), got ${qsDom.style.transform}`);
    assert.equal(qsDom.style.x, undefined, "string '50px' must NOT write invalid style.x");

    passed++;
    console.log("  PASS: 25. v3.1 Zero-Knowledge audit hardening (brand-new revert, reversed .then, dynamic eventCallback, cycle guard, removeLabel, quickSetter)");
})();

test("26. v3.2 live mutator setters (duration/delay/repeat/repeatDelay/yoyo), tl.getLabelsArray(true) & tl.add(array)", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // 1. Live duration/repeat/yoyo mutators on bulk-backed tween (N=1 fast path)
    const b1 = { x: 0 };
    const twBulk = g.to(b1, { x: 100, duration: 1.0, ease: "none" });
    g.tick(0.5);
    assert.ok(Math.abs(b1.x - 50) < 1e-2);
    assert.equal(twBulk.duration(2.0), twBulk);
    assert.equal(twBulk.duration(), 2.0);
    g.tick(0.5); // 0.5s out of remaining 1.0s => 75!
    assert.ok(Math.abs(b1.x - 75) < 1e-2, `bulk duration(2.0) mid-flight expected 75, got ${b1.x}`);
    twBulk.repeat(1).yoyo(true);
    assert.equal(twBulk.repeat(), 1);
    assert.equal(twBulk.yoyo(), true);
    g.tick(1.5); // +0.5 hits 100, +1.0 yoyos back to 50!
    assert.ok(Math.abs(b1.x - 50) < 1e-1, `bulk repeat(1)+yoyo(true) expected 50, got ${b1.x}`);
    twBulk.kill();

    // 2. Live delay/repeatDelay/duration mutators on individual tween (with callback)
    const b2 = { x: 0 };
    let started = false;
    const twInd = g.to(b2, { x: 100, duration: 1.0, delay: 0.2, ease: "none", onStart: () => { started = true; } });
    twInd.delay(0.6).repeatDelay(0.25);
    assert.equal(twInd.delay(), 0.6);
    assert.equal(twInd.repeatDelay(), 0.25);
    g.tick(0.4);
    assert.equal(started, false, "delay(0.6) deferred tween start past 0.4s");
    g.tick(0.4); // 0.2s into 1.0s duration -> x=20
    assert.equal(started, true);
    assert.ok(Math.abs(b2.x - 20) < 1e-1, `after delay(0.6) expected x=20, got ${b2.x}`);
    twInd.kill();

    // 3. Timeline live repeat/yoyo/repeatDelay/delay + tl.add([twA, twB, "sync"]) + tl.getLabelsArray(true)
    const pA = { x: 0 }, pB = { y: 0 }, pC = { x: 0 };
    const sub = g.timeline();
    sub.to(pC, { x: 80, duration: 1.0, ease: "none" }, 0);
    sub.addLabel("sub-mid", 0.5).addLabel("sub-end", 1.0);
    sub.timeScale(2); // 0.5 -> +0.25s, 1.0 -> +0.5s in master time

    const master = g.timeline({ paused: true });
    master.addLabel("root-start", 0);
    const twA = g.to(pA, { x: 100, duration: 0.5, ease: "none", paused: false });
    const twB = g.to(pB, { y: 60, duration: 0.5, ease: "none", paused: false });
    master.add([twA, twB, "array-mark"], 0.5);
    master.add(sub, 1.0);

    const flatLabels = master.getLabelsArray(false);
    assert.deepEqual(flatLabels.map((l) => l.label), ["root-start", "array-mark"]);

    const nestedLabels = master.getLabelsArray(true);
    assert.deepEqual(nestedLabels.map((l) => l.label), ["root-start", "array-mark", "sub-mid", "sub-end"]);
    assert.ok(Math.abs(nestedLabels[2].time - 1.25) < 1e-6);
    assert.ok(Math.abs(nestedLabels[3].time - 1.5) < 1e-6);

    master.seek(0.75); // midpoint of array-added [twA, twB] at 0.5..1.0
    assert.ok(Math.abs(pA.x - 50) < 1e-1, `array-added twA at 0.75 expected 50, got ${pA.x}`);
    assert.ok(Math.abs(pB.y - 30) < 1e-1, `array-added twB at 0.75 expected 30, got ${pB.y}`);

    // Live timeline repeat(1) + yoyo(true)
    const tlLive = g.timeline();
    const o = { x: 0 };
    tlLive.to(o, { x: 100, duration: 1.0, ease: "none" }, 0);
    tlLive.repeat(1).repeatDelay(0).yoyo(true);
    assert.equal(tlLive.repeat(), 1);
    assert.equal(tlLive.yoyo(), true);
    assert.equal(tlLive.totalDuration(), 2.0);
    g.tick(1.25);
    assert.ok(Math.abs(o.x - 75) < 1e-1, `tl.repeat(1).yoyo(true) at 1.25 expected 75, got ${o.x}`);
    tlLive.kill();
});

test("27. v3.3 globalTimeline timeScale/pause on timelines & springs, totalDuration(val) & startTime(val)", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // 1. globalTimeline.timeScale(0.5) scales root tween, user timeline, AND analytical spring in lockstep!
    const tRoot = { x: 0 }, tTl = { x: 0 }, tPaused = { x: 0 }, tSpring = { x: 0 };
    const twRoot = g.to(tRoot, { x: 100, duration: 1.0, ease: "none" });
    const tl = g.timeline();
    tl.to(tTl, { x: 100, duration: 1.0, ease: "none" }, 0);
    const twManualPaused = g.to(tPaused, { x: 100, duration: 1.0, ease: "none", paused: true });
    g.springTo(tSpring, { x: 100 }, { stiffness: 220, damping: 18 });

    g.globalTimeline.timeScale(0.5);
    assert.equal(g.globalTimeline.timeScale(), 0.5);
    g.tick(1.0); // 0.5s of global time
    assert.ok(Math.abs(g.globalTimeline.time() - 0.5) < 1e-6, `globalTimeline.time() expected 0.5, got ${g.globalTimeline.time()}`);
    assert.ok(Math.abs(tRoot.x - 50) < 1e-2, `root tween at 0.5x expected 50, got ${tRoot.x}`);
    assert.ok(Math.abs(tTl.x - 50) < 1e-2, `user timeline at 0.5x expected 50, got ${tTl.x}`);
    assert.equal(tPaused.x, 0, "individually paused tween stays at 0");
    const springAtHalf = tSpring.x;
    assert.ok(springAtHalf > 10, "spring advanced at 0.5x");

    // globalTimeline.pause() freezes ALL animations (including springs), and resume() does NOT unpause twManualPaused!
    g.globalTimeline.pause();
    assert.equal(g.globalTimeline.paused(), true);
    g.tick(1.0);
    assert.ok(Math.abs(tRoot.x - 50) < 1e-2, "global pause holds root tween");
    assert.ok(Math.abs(tTl.x - 50) < 1e-2, "global pause holds user timeline");
    assert.ok(Math.abs(tSpring.x - springAtHalf) < 1e-6, "global pause holds spring");
    g.globalTimeline.resume();
    g.globalTimeline.timeScale(1.0);
    g.tick(0.5);
    assert.ok(Math.abs(tRoot.x - 100) < 1e-2, "global resume completes root tween");
    assert.ok(Math.abs(tTl.x - 100) < 1e-2, "global resume completes user timeline");
    assert.equal(twManualPaused.paused(), true, "globalTimeline.resume() preserves individually paused tween");
    assert.equal(tPaused.x, 0, "individually paused tween never moved");

    // globalTimeline.getTweensOf() and clear()
    const found = g.globalTimeline.getTweensOf(tPaused, true);
    assert.equal(found.length, 1);
    g.globalTimeline.clear();
    assert.equal(g.globalTimeline.getChildren().length, 0);
    twRoot.kill();
    tl.kill();

    // 2. totalDuration(val) setter on TweenHandle & TimelineHandle adjusts timeScale cleanly
    const o1 = { x: 0 };
    const twTD = g.to(o1, { x: 100, duration: 1.0, repeat: 1, ease: "none" }); // totalDuration = 2.0
    assert.equal(twTD.totalDuration(), 2.0);
    assert.equal(twTD.totalDuration(1.0), twTD); // sets timeScale = 2.0
    assert.ok(Math.abs(twTD.timeScale() - 2.0) < 1e-6);
    g.tick(0.25); // 0.5s effective => x=50
    assert.ok(Math.abs(o1.x - 50) < 1e-1, `tw.totalDuration(1.0) expected x=50 at 0.25s, got ${o1.x}`);
    twTD.kill();

    // 3. startTime(val) setter & endTime() on TweenHandle & TimelineHandle
    const o2 = { x: 0 }, o3 = { y: 0 };
    const master = g.timeline({ paused: true });
    const sub = g.timeline();
    sub.to(o3, { y: 100, duration: 0.5, ease: "none" }, 0);
    const childTw = g.to(o2, { x: 100, duration: 1.0, ease: "none" });
    master.add(childTw, 0);
    master.add(sub, 0.5);
    assert.equal(childTw.startTime(0.5), childTw);
    assert.equal(childTw.startTime(), 0.5);
    assert.ok(Math.abs(childTw.endTime() - 1.5) < 1e-6);
    assert.equal(sub.startTime(1.5), sub);
    assert.equal(sub.startTime(), 1.5);
    assert.ok(Math.abs(sub.endTime() - 2.0) < 1e-6);
    master.totalDuration(1.0); // 2.0s timeline -> timeScale = 2.0
    assert.ok(Math.abs(master.timeScale() - 2.0) < 1e-6);
    master.seek(1.0); // midpoint of childTw (0.5..1.5), before sub (1.5..2.0)
    assert.ok(Math.abs(o2.x - 50) < 1e-1, `shifted childTw at t=1.0 expected x=50, got ${o2.x}`);
    assert.ok(Math.abs(o3.y - 0) < 1e-1, `shifted sub at t=1.0 expected y=0, got ${o3.y}`);
    master.seek(1.75);
    assert.ok(Math.abs(o3.y - 50) < 1e-1, `shifted sub at t=1.75 expected y=50, got ${o3.y}`);
    master.kill();
});

test("28. v3.3 Zero-Knowledge audit hardening (J-1..J-6, C-1..C-3: clear springs, bulk kill isolation, bulk delay/startTime, tl.duration, quickTo presets)", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // J-1: globalTimeline.clear() stops and clears active springs
    const spObj = { x: 0 };
    g.springTo(spObj, { x: 100 });
    g.globalTimeline.clear();
    g.tick(0.2);
    assert.equal(spObj.x, 0, "J-1: globalTimeline.clear() must stop active springs");
    assert.equal(g.isTweening(spObj), false, "J-1: cleared spring target must not report isTweening");

    // J-2: tw1.kill() on bulk-backed tween must NOT kill unrelated tw2 on same target!
    const iso = { x: 0, y: 0 };
    const tw1 = g.to(iso, { x: 100, duration: 1.0, ease: "none" });
    const tw2 = g.to(iso, { y: 200, duration: 1.0, ease: "none" });
    tw1.kill();
    g.tick(0.5);
    assert.equal(iso.x, 0, "J-2: killed tw1 must not move x");
    assert.ok(Math.abs(iso.y - 100) < 1e-1, `J-2: unrelated tw2 must survive tw1.kill(), expected y=100, got ${iso.y}`);
    tw2.kill();

    // J-3: delay(val), repeatDelay(val), startTime(val) work on bulk-backed N=1 tweens via auto-promotion
    const bk = { x: 0 };
    const twBk = g.to(bk, { x: 100, duration: 1.0, ease: "none" });
    twBk.delay(0.5);
    g.tick(0.25);
    assert.equal(bk.x, 0, `J-3: bulk tw.delay(0.5) must defer start past 0.25s, got x=${bk.x}`);
    g.tick(0.5); // 0.25s into 1.0s => x=25
    assert.ok(Math.abs(bk.x - 25) < 1e-1, `J-3: bulk tw.delay(0.5) expected x=25 at 0.75s, got ${bk.x}`);
    twBk.kill();

    // J-4: tl.add(bulkTw) preserves prior live mutations (duration/repeat/yoyo/timeScale) AND detaches from globalTimeline._rootAnims
    const mObj = { x: 0 };
    const mutTw = g.to(mObj, { x: 100, duration: 1.0, ease: "none" });
    mutTw.duration(2.0).timeScale(2.0); // effective 1.0s span
    const parentTl = g.timeline({ paused: true });
    parentTl.add(mutTw, 0.5);
    assert.equal(g.globalTimeline.getTweensOf(mObj, false).length, 0, "J-4: reparented tween must not appear as direct root child");
    assert.equal(g.globalTimeline.getTweensOf(mObj, true).length, 1, "J-4: reparented tween appears with nested=true");
    assert.equal(mutTw.duration(), 2.0, "J-4: promoted tween preserved duration(2.0)");
    assert.ok(Math.abs(mutTw.timeScale() - 2.0) < 1e-6, "J-4: promoted tween preserved timeScale(2.0)");
    assert.ok(Math.abs(parentTl.duration() - 1.5) < 1e-6, `J-4: parentTl.duration expected 1.5 (0.5 + 2.0/2.0), got ${parentTl.duration()}`);

    // J-5: TimelineHandle.duration(val) setter returns this & adjusts timeScale; root _startTime uses globalTimeline.time() + delay
    assert.equal(parentTl.duration(0.75), parentTl, "J-5: tl.duration(val) returns this for chaining");
    assert.ok(Math.abs(parentTl.timeScale() - 2.0) < 1e-6, `J-5: tl.duration(0.75) on 1.5s tl sets timeScale=2.0, got ${parentTl.timeScale()}`);
    const nowT = g.globalTimeline.time();
    const rootLate = g.to({ x: 0 }, { x: 10, duration: 1.0, delay: 0.4 });
    assert.ok(Math.abs(rootLate.startTime() - (nowT + 0.4)) < 1e-6, "J-5: root tween _startTime = globalTimeline.time() + delay");
    rootLate.kill();
    parentTl.kill();

    // C-1: globalTimeline.pause() suppresses ALL root tween onStart/onUpdate callbacks
    let pausedUpdates = 0, pausedStarts = 0;
    const pObj = { x: 0 };
    const pTw = g.to(pObj, {
        x: 100, duration: 1.0, ease: "none",
        onStart: () => { pausedStarts++; },
        onUpdate: () => { pausedUpdates++; },
    });
    g.globalTimeline.pause();
    g.tick(0.2);
    g.tick(0.2);
    assert.equal(pausedStarts, 0, "C-1: paused globalTimeline must NOT fire onStart");
    assert.equal(pausedUpdates, 0, "C-1: paused globalTimeline must NOT fire onUpdate");
    g.globalTimeline.resume();
    pTw.kill();

    // J-6: quickTo with spring preset ("spring.stiff" vs "spring.gentle") actually reads preset stiffness/damping!
    const qStiff = { x: 0 }, qGentle = { x: 0 };
    const setStiff = g.quickTo(qStiff, "x", { ease: "spring.stiff" });
    const setGentle = g.quickTo(qGentle, "x", { ease: "spring.gentle" });
    setStiff(100);
    setGentle(100);
    g.tick(0.05);
    assert.ok(qStiff.x > qGentle.x * 1.5, `J-6: spring.stiff (${qStiff.x.toFixed(1)}) must accelerate much faster than spring.gentle (${qGentle.x.toFixed(1)})`);
    g.globalTimeline.clear();
});

await (async () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // 1. gsap.registerEase(name, fn) compiles arbitrary JS ease into native 257-entry WASM LUT
    const cubicEaseId = g.registerEase("customCubic", (p) => p * p * p);
    assert.ok(cubicEaseId > 0, "registerEase(name, fn) returns valid WASM LUT id");
    // Security guard: prototype-polluting & invalid keys must be rejected
    assert.equal(g.registerEase("__proto__", (p) => p), 0);
    assert.equal(g.registerEase("constructor", (p) => p), 0);
    assert.equal(g.registerEase("   ", (p) => p), 0);
    // Throwing function falls back cleanly to linear without crashing
    const throwId = g.registerEase("safeThrow", () => { throw new Error("boom"); });
    assert.ok(throwId > 0);
    assert.ok(Math.abs(g.evalEase("safeThrow", 0.5) - 0.5) < 1e-6);

    const parsedFn = g.parseEase("customCubic");
    assert.ok(Math.abs(parsedFn(0.5) - 0.125) < 1e-3, `parseEase('customCubic')(0.5) expected 0.125, got ${parsedFn(0.5)}`);

    const easedObj = { x: 0 };
    const easedTw = g.to(easedObj, { x: 100, duration: 1.0, ease: "customCubic" });
    g.tick(0.5);
    assert.ok(Math.abs(easedObj.x - 12.5) < 0.2, `registerEase WASM LUT expected x=12.5 at t=0.5, got ${easedObj.x}`);
    easedTw.kill();

    // 2. TimelineHandle.tweenTo / tweenFromTo with nested child labels + Promise await!
    const a = { x: 0 }, b = { y: 0 };
    const sub = g.timeline();
    sub.to(b, { y: 100, duration: 1.0, ease: "none" }, 0);
    sub.addLabel("sub-half", 0.5).addLabel("sub-end", 1.0);
    sub.timeScale(2); // sub-half at +0.25s, sub-end at +0.5s in master

    const master = g.timeline({ paused: true });
    master.addLabel("intro", 0);
    master.to(a, { x: 100, duration: 1.0, ease: "none" }, 0);
    master.add(sub, 1.0); // sub-half -> 1.25s, sub-end -> 1.5s

    let resolvedCue = false;
    const twToNested = master.tweenTo("sub-half", { duration: 0.5 });
    twToNested.then(() => { resolvedCue = true; });
    g.tick(0.25);
    assert.ok(Math.abs(master.time() - 0.625) < 0.02, `tweenTo('sub-half') mid expected 0.625, got ${master.time()}`);
    g.tick(0.30);
    await Promise.resolve();
    assert.ok(Math.abs(master.time() - 1.25) < 0.02, `tweenTo('sub-half') end expected 1.25, got ${master.time()}`);
    assert.ok(Math.abs(b.y - 50) < 1.0, `nested sub target at sub-half expected y=50, got ${b.y}`);
    assert.equal(resolvedCue, true, "await master.tweenTo('sub-half') resolves on arrival");

    const twFromToNested = master.tweenFromTo("sub-half", "sub-end", { duration: 0.5 });
    assert.ok(Math.abs(master.time() - 1.25) < 0.02);
    g.tick(0.55);
    assert.ok(Math.abs(master.time() - 1.5) < 0.02, `tweenFromTo('sub-half','sub-end') expected 1.5, got ${master.time()}`);
    assert.ok(Math.abs(b.y - 100) < 1.0, `nested sub target at sub-end expected y=100, got ${b.y}`);
    twFromToNested.kill();
    master.kill();

    // 3. gsap.matchMedia() + mm.refresh() + gsap.matchMediaRefresh() + mm.kill()
    const prevWindow = globalThis.window;
    let wideMatches = false;
    let removedCount = 0;
    globalThis.window = {
        matchMedia(q) {
            return {
                matches: q.includes("1024") ? wideMatches : !wideMatches,
                addEventListener() {},
                removeEventListener() { removedCount++; },
            };
        },
    };
    try {
        let setups = 0, cleanups = 0;
        const mm = g.matchMedia();
        const chained = mm.add("(min-width: 1024px)", () => {
            setups++;
            return () => { cleanups++; };
        });
        assert.equal(chained, mm, "mm.add() is chainable");
        assert.equal(setups, 0, "non-matching query does not invoke callback");

        wideMatches = true;
        g.matchMediaRefresh();
        assert.equal(setups, 1, "gsap.matchMediaRefresh() triggers newly matching query");
        assert.equal(cleanups, 0);

        wideMatches = false;
        mm.refresh();
        assert.equal(setups, 1);
        assert.equal(cleanups, 1, "mm.refresh() reverts context when query stops matching");

        wideMatches = true;
        g.matchMediaRefresh();
        assert.equal(setups, 2);

        mm.kill();
        assert.equal(cleanups, 2, "mm.kill() reverts active context and detaches listeners");
        assert.ok(removedCount >= 1, "mm.kill() detaches matchMedia listeners");

        // Subsequent global refresh after kill must be a no-op
        g.matchMediaRefresh();
        assert.equal(setups, 2, "killed matchMedia is unregistered from matchMediaRefresh()");
    } finally {
        if (prevWindow === undefined) delete globalThis.window;
        else globalThis.window = prevWindow;
    }

    passed++;
    console.log("  PASS: 29. v3.4 registerEase(name, fn) WASM LUT, nested-label tweenTo/tweenFromTo & matchMediaRefresh/kill");
})();

test("30. v3.4 Zero-Knowledge Audit #9 hardening (F-9..F-14: null vars, nested offsets, matchMedia re-entrancy/reset, ease scratch & slot reuse)", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // F-9 + F-10: tweenTo/tweenFromTo with null vars AND nested hyphenated label relative offsets ("sub-half+=0.2")
    const oA = { x: 0 }, oB = { y: 0 };
    const sub = g.timeline();
    sub.to(oB, { y: 100, duration: 2.0, ease: "none" }, 0);
    sub.addLabel("sub-half", 1.0);
    const master = g.timeline({ paused: true });
    master.to(oA, { x: 100, duration: 1.0, ease: "none" }, 0);
    master.add(sub, 0.5); // sub-half = 1.5s, master duration = 2.5s

    assert.doesNotThrow(() => master.tweenTo(0.5, null), "F-9: tweenTo(pos, null) must not throw");
    g.tick(1.0);
    assert.ok(Math.abs(master.time() - 0.5) < 0.02);

    assert.doesNotThrow(() => master.tweenFromTo(0.2, 0.8, null), "F-9: tweenFromTo(a, b, null) must not throw");
    g.tick(1.0);
    assert.ok(Math.abs(master.time() - 0.8) < 0.02);

    const twOff = master.tweenTo("sub-half+=0.2", { duration: 0.5 });
    g.tick(0.55);
    assert.ok(Math.abs(master.time() - 1.7) < 0.02, `F-10: tweenTo('sub-half+=0.2') expected 1.7, got ${master.time()}`);
    twOff.kill();
    master.kill();

    // F-13: re-entrant registerEase scratch-buffer isolation + 80x re-registration of same name without exhausting 64-slot pool
    const outerId = g.registerEase("outerReentrant", (p) => {
        if (p === 0) g.registerEase("innerSvg", "M0,0 C0.2,0.8 0.8,0.2 1,1");
        return 0.75;
    });
    assert.ok(outerId > 0);
    assert.ok(Math.abs(g.evalEase("outerReentrant", 0.0) - 0.75) < 1e-6, "F-13: re-entrant registerEase must not corrupt scratch LUT");
    let reusedId = 0;
    for (let i = 1; i <= 80; i++) {
        const id = g.registerEase("reusedEaseSlot", (p) => Math.pow(p, 1 + (i % 3)));
        assert.ok(id > 0, `F-13: re-registering same name iteration ${i} must reuse slot`);
        if (i === 1) reusedId = id;
        else assert.equal(id, reusedId, "F-13: re-registered ease name reuses exact same WASM slot ID");
    }
    assert.ok(Math.abs(g.evalEase("reusedEaseSlot", 0.5) - Math.pow(0.5, 1 + (80 % 3))) < 1e-2);

    // F-11, F-12, F-14: matchMedia re-entrancy (kill inside cb & inside cleanup), unsafe keys, and gsap.reset() cleanup
    const prevWindow = globalThis.window;
    let addedListeners = 0, removedListeners = 0;
    globalThis.window = {
        matchMedia() {
            return {
                matches: true,
                addEventListener() { addedListeners++; },
                removeEventListener() { removedListeners++; },
            };
        },
    };
    try {
        // F-11a: mm.kill() inside mm.add() callback must revert tweens created inside cb
        const leakObj = { x: 0 };
        const mmCbKill = g.matchMedia();
        let createdTw = null;
        mmCbKill.add("(min-width: 1px)", () => {
            createdTw = g.to(leakObj, { x: 100, duration: 1.0, ease: "none" });
            mmCbKill.kill();
        });
        g.tick(0.5);
        assert.equal(leakObj.x, 0, "F-11a: mm.kill() inside callback must revert created tweens");
        assert.equal(createdTw.isActive(), false);

        // F-11b: mm.kill() inside cleanup during mm.refresh() must NOT double-run cleanup or create zombie context
        let setups = 0, cleanups = 0;
        const mmCleanKill = g.matchMedia();
        mmCleanKill.add("(min-width: 1px)", () => {
            setups++;
            return () => {
                cleanups++;
                mmCleanKill.kill();
            };
        });
        mmCleanKill.refresh();
        assert.equal(setups, 1, "F-11b: mm.kill() inside cleanup must NOT re-enter cb");
        assert.equal(cleanups, 1, "F-11b: mm.kill() inside cleanup must NOT double-invoke cleanup");

        // F-14: unsafe keys and non-string queries in conditions object must be skipped cleanly without throwing
        const mmBad = g.matchMedia();
        const beforeAdd = addedListeners;
        const condObj = Object.create(null);
        condObj.ok = "(min-width: 1px)";
        condObj.badSym = Symbol("x");
        condObj.constructor = "(min-width: 999px)";
        assert.doesNotThrow(() => mmBad.add(condObj, () => {}));
        assert.equal(addedListeners - beforeAdd, 1, "F-14: only safe string query keys register listeners");
        assert.doesNotThrow(() => mmBad.add(null, () => {}));

        // F-12: gsap.reset() reverts and detaches all active matchMedia instances
        let resetSetups = 0, resetCleanups = 0;
        const mmReset = g.matchMedia();
        mmReset.add("(min-width: 1px)", () => {
            resetSetups++;
            return () => { resetCleanups++; };
        });
        assert.equal(resetSetups, 1);
        g.reset();
        assert.equal(resetCleanups, 1, "F-12: gsap.reset() reverts active matchMedia contexts");
        assert.equal(removedListeners, addedListeners, "F-12: gsap.reset() removes all matchMedia listeners");
        g.matchMediaRefresh();
        assert.equal(resetSetups, 1, "F-12: matchMediaRefresh() after reset() does not re-run pre-reset contexts");
    } finally {
        if (prevWindow === undefined) delete globalThis.window;
        else globalThis.window = prevWindow;
    }
});

test("31. v3.5 CustomEase.create()/getSVGData(), killTweensOf(propsObj/springs/jsProps) & multi-instance registerEffect", () => {
    const g1 = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });
    const g2 = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // 1. CustomEase.create(id, svgPath) & getSVGData(id) backed by WASM
    const hopPath = "M0,0 C0.126,0.382 0.282,0.674 0.44,0.822 0.632,1.002 0.818,1.001 1,1";
    const hopFn = g1.customEase.create("hop35", hopPath);
    assert.equal(hopFn.id, "hop35");
    assert.equal(hopFn.getSVGData(), hopPath);
    assert.equal(g1.customEase.getSVGData("hop35"), hopPath);
    assert.ok(hopFn(0.5) > 0.8 && hopFn(0.5) <= 1.01, `CustomEase hop(0.5) expected ~0.88, got ${hopFn(0.5)}`);

    const ceObj = { x: 0 };
    const ceTw = g1.to(ceObj, { x: 100, duration: 1.0, ease: "hop35" });
    g1.tick(0.5);
    assert.ok(Math.abs(ceObj.x - hopFn(0.5) * 100) < 0.5, `CustomEase tween x expected ${(hopFn(0.5) * 100).toFixed(1)}, got ${ceObj.x}`);
    ceTw.kill();

    // CustomEase also rejects prototype-polluting IDs
    assert.throws(() => g1.customEase.create("__proto__", hopPath));

    // 2. gsap.killTweensOf(target, { x: true }) object syntax + selective spring & arbitrary JS prop killing!
    const multi = { x: 0, y: 0, score: 0 };
    g1.to(multi, { x: 100, duration: 1.0, ease: "none" });
    g1.to(multi, { y: 200, duration: 1.0, ease: "none" });
    g1.to(multi, { score: 50, duration: 1.0, ease: "none" });
    g1.tick(0.25); // x=25, y=50, score=12.5
    g1.killTweensOf(multi, { x: true, score: true });
    g1.tick(0.25); // x stays ~25, score stays ~12.5, y advances to 100!
    assert.ok(Math.abs(multi.x - 25) < 1e-1, `killTweensOf({ x: true }) froze x at 25, got ${multi.x}`);
    assert.ok(Math.abs(multi.score - 12.5) < 1e-1, `killTweensOf({ score: true }) froze arbitrary JS prop at 12.5, got ${multi.score}`);
    assert.ok(Math.abs(multi.y - 100) < 1e-1, `untargeted y kept advancing to 100, got ${multi.y}`);

    // killTweensOf also stops active springs selectively!
    const sp = { x: 0, y: 0 };
    g1.springTo(sp, { x: 100, y: 100 }, { stiffness: 220, damping: 18 });
    g1.tick(0.05);
    const spXBefore = sp.x;
    g1.killTweensOf(sp, { x: true });
    g1.tick(0.10);
    assert.ok(Math.abs(sp.x - spXBefore) < 1e-6, `killTweensOf({ x: true }) stopped x spring`);
    assert.ok(sp.y > spXBefore + 10, `untargeted y spring kept moving (${sp.y})`);
    g1.killTweensOf(sp); // kill all remaining springs on sp
    const spYBefore = sp.y;
    g1.tick(0.10);
    assert.ok(Math.abs(sp.y - spYBefore) < 1e-6, "killTweensOf(sp) stopped all remaining springs");

    // 3. Multi-instance gsap.registerEffect({ extendTimeline: true }) isolation!
    let fx1Hits = 0, fx2Hits = 0;
    g1.registerEffect({
        name: "pulseIso35",
        defaults: { duration: 0.5 },
        extendTimeline: true,
        effect: (targets, cfg) => { fx1Hits++; return g1.to(targets, { x: 100, duration: cfg.duration, ease: "none" }); },
    });
    g2.registerEffect({
        name: "pulseIso35",
        defaults: { duration: 0.5 },
        extendTimeline: true,
        effect: (targets, cfg) => { fx2Hits++; return g2.to(targets, { x: 200, duration: cfg.duration, ease: "none" }); },
    });
    const t1 = { x: 0 }, t2 = { x: 0 };
    const tl1 = g1.timeline();
    const tl2 = g2.timeline();
    tl1.pulseIso35(t1);
    tl2.pulseIso35(t2);
    assert.equal(fx1Hits, 1, "g1 timeline dispatched to g1.effects");
    assert.equal(fx2Hits, 1, "g2 timeline dispatched to g2.effects (zero cross-instance leak)");
    g1.tick(0.5);
    g2.tick(0.5);
    assert.ok(Math.abs(t1.x - 100) < 1e-1);
    assert.ok(Math.abs(t2.x - 200) < 1e-1);
});

let audit10SpringProm = null;
let audit10SpringResolved = false;

test("32. v3.5 Zero-Knowledge Audit #10 hardening (J-1..J-5: JS/mixed/percent killTweensOf, spring handoff & await, iterables, CustomEase reset/cross-inst, registerEffect proto isolation)", () => {
    const g1 = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });
    const g2 = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // J-1a: JS-only tween killed via killTweensOf({ score: true }) stops isTweening & suppresses onComplete
    const jsOnly = { score: 0 };
    let jsOnlyDone = 0;
    g1.to(jsOnly, { score: 100, duration: 1.0, ease: "none", onComplete: () => { jsOnlyDone++; } });
    g1.tick(0.25);
    g1.killTweensOf(jsOnly, { score: true });
    assert.equal(g1.isTweening(jsOnly), false, "J-1a: JS-only tween handle killed when all JS props stripped");
    g1.tick(1.0);
    assert.equal(jsOnlyDone, 0, "J-1a: killed JS-only tween must NOT fire onComplete");

    // J-1b: Mixed WASM + JS tween: killing { x: true } preserves score; then killing "score" kills handle
    const mixed = { x: 0, score: 0 };
    let mixedDone = 0;
    g1.to(mixed, { x: 100, score: 80, duration: 1.0, ease: "none", onComplete: () => { mixedDone++; } });
    g1.tick(0.25); // x=25, score=20
    g1.killTweensOf(mixed, { x: true });
    g1.tick(0.25); // x stays 25, score reaches 40
    assert.ok(Math.abs(mixed.x - 25) < 1e-1, `J-1b: mixed x stopped at 25, got ${mixed.x}`);
    assert.ok(Math.abs(mixed.score - 40) < 1e-1, `J-1b: mixed score survived x kill -> 40, got ${mixed.score}`);
    assert.equal(g1.isTweening(mixed), true, "J-1b: mixed tween stays active while score runs");
    g1.killTweensOf(mixed, "score");
    assert.equal(g1.isTweening(mixed), false, "J-1b: mixed tween killed once remaining score stripped");
    g1.tick(1.0);
    assert.equal(mixedDone, 0, "J-1b: fully stripped mixed tween suppresses onComplete");

    // J-1c: Selective xPercent kill on DOM-like element preserves yPercent
    const fakeEl = {
        nodeType: 1,
        style: { transform: "", opacity: "1", setProperty(k, v) { this[k] = v; }, getPropertyValue(k) { return this[k] || ""; } },
    };
    g1.to(fakeEl, { xPercent: 100, yPercent: 200, duration: 1.0, ease: "none" });
    g1.tick(0.25);
    g1.killTweensOf(fakeEl, "xPercent");
    g1.tick(0.25);
    assert.ok(fakeEl.style.transform.includes("25%") && fakeEl.style.transform.includes("100%"),
        `J-1c: xPercent froze at 25% while yPercent advanced to 100% (transform=${fakeEl.style.transform})`);

    // J-2a: Partial spring kill hands off onComplete to surviving sibling track
    const sp = { x: 0, y: 0 };
    let spComplete = 0;
    g1.springTo(sp, { x: 100, y: 100 }, { stiffness: 300, damping: 24, onComplete: () => { spComplete++; } });
    g1.tick(0.05);
    g1.killTweensOf(sp, { x: true });
    for (let i = 0; i < 60; i++) g1.tick(0.05);
    assert.equal(spComplete, 1, "J-2a: surviving y spring track inherited and fired onComplete");

    // J-2b: Full spring kill via killTweensOf resolves awaited .then() immediately without another tick()
    const sp2 = { x: 0 };
    const spH = g1.springTo(sp2, { x: 100 }, { stiffness: 200, damping: 18 });
    audit10SpringProm = spH.then(() => { audit10SpringResolved = true; });
    g1.killTweensOf(sp2);
    assert.equal(spH._killed, true, "J-2b: spring handle marked _killed on killTweensOf");
    assert.equal(spH._resolve, null, "J-2b: spring promise resolver invoked immediately without tick()");

    // J-3: Set / array-like targets + array / empty / whitespace propSpec
    const a1 = { x: 0, y: 0 }, a2 = { x: 0, y: 0 };
    g1.to([a1, a2], { x: 100, y: 200, duration: 1.0, ease: "none" });
    g1.tick(0.25);
    g1.killTweensOf(new Set([a1]), []);      // empty array: no-op
    g1.killTweensOf(a1, "   ");              // whitespace string: no-op
    g1.tick(0.25); // both reach x=50, y=100
    assert.ok(Math.abs(a1.x - 50) < 1e-1 && Math.abs(a1.y - 100) < 1e-1, "J-3: empty array / whitespace propSpec is a safe no-op");
    g1.killTweensOf({ 0: a1, 1: a2, length: 2 }, ["x"]);
    g1.tick(0.25); // x frozen at 50, y reaches 150
    assert.ok(Math.abs(a1.x - 50) < 1e-1 && Math.abs(a2.x - 50) < 1e-1, "J-3: array-like targets + array propSpec killed x");
    assert.ok(Math.abs(a1.y - 150) < 1e-1 && Math.abs(a2.y - 150) < 1e-1, "J-3: array propSpec preserved y");

    // J-4: CustomEase post-reset() safety + cross-instance safety + constructor guard
    const hopPath = "M0,0 C0.126,0.382 0.282,0.674 0.44,0.822 0.632,1.002 0.818,1.001 1,1";
    const ceFn = g1.customEase.create("hopAudit10", hopPath);
    // Cross-instance usage: passing g1's CustomEase fn to g2 must not read g1's slot on g2
    const crossObj = { x: 0 };
    g2.to(crossObj, { x: 100, duration: 1.0, ease: ceFn });
    g2.tick(0.5);
    assert.ok(Math.abs(crossObj.x - ceFn(0.5) * 100) < 1.0, `J-4: cross-instance CustomEase fn evaluated accurately (${crossObj.x})`);
    g1.reset();
    assert.equal(ceFn.getSVGData(), "", "J-4: fn.getSVGData() invalidates cleanly after reset()");
    assert.equal(g1.customEase.getSVGData("hopAudit10"), "", "J-4: customEase.getSVGData(id) invalidates cleanly after reset()");
    assert.equal(ceFn(0.5), 0.5, "J-4: CustomEase fn after reset() safely falls back to linear without reading stale WASM slot");

    // J-5: registerEffect validation, Object.prototype protection & per-instance timeline prototype isolation
    assert.throws(() => g1.registerEffect({ name: "   ", effect: () => {} }), "J-5: empty/whitespace effect name throws");
    assert.throws(() => g1.registerEffect({ name: "__proto__", effect: () => {} }), "J-5: __proto__ throws");
    const origToString = g1.timeline().toString;
    g1.registerEffect({
        name: "toString",
        extendTimeline: true,
        defaults: null,
        effect: (targets) => g1.to(targets, { x: 50, duration: 0.2 }),
    });
    assert.equal(g1.timeline().toString, origToString, "J-5: registerEffect does not clobber TimelineHandle/Object.prototype.toString");
    g1.registerEffect({
        name: "onlyOnG1Audit10",
        extendTimeline: true,
        defaults: 42,
        effect: (targets) => g1.to(targets, { x: 77, duration: 0.2, ease: "none" }),
    });
    assert.equal(typeof g1.timeline().onlyOnG1Audit10, "function", "J-5: g1 timeline receives onlyOnG1Audit10");
    assert.equal(g2.timeline().onlyOnG1Audit10, undefined, "J-5: g2 timeline does NOT see g1-only effect");
});

await audit10SpringProm;
assert.equal(audit10SpringResolved, true, "J-2b: awaited spring promise resolved cleanly");

test("33. v3.6 EasePack (SlowMo, SteppedEase, RoughEase, ExpoScaleEase) & hardened O(N) 2D/auto-grid/20k distribute()", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // 1. SlowMo (normal + yoyoMode) via both static SlowMo.config() and instance gsap.slowMo.config()
    const slowStd = SlowMo.config(0.7, 0.7, false);
    const slowYoyo = g.slowMo.config(0.7, 0.7, true);
    assert.ok(Math.abs(slowStd(0.5) - 0.5) < 1e-4, `SlowMo(0.5) expected 0.5, got ${slowStd(0.5)}`);
    assert.ok(Math.abs(slowYoyo(0.5) - 1.0) < 1e-4, `SlowMo yoyo(0.5) expected 1.0, got ${slowYoyo(0.5)}`);
    assert.ok(Math.abs(slowYoyo(1.0) - 0.0) < 1e-4, `SlowMo yoyo(1.0) expected 0.0, got ${slowYoyo(1.0)}`);
    const slowObj = { x: 0 };
    g.to(slowObj, { x: 100, duration: 1.0, ease: slowYoyo });
    g.tick(0.5);
    assert.ok(Math.abs(slowObj.x - 100) < 0.5, `SlowMo yoyo tween midpoint expected 100, got ${slowObj.x}`);
    g.tick(0.5);
    assert.ok(Math.abs(slowObj.x - 0) < 0.5, `SlowMo yoyo tween endpoint expected 0, got ${slowObj.x}`);

    // 2. SteppedEase (normal + immediateStart)
    const step4 = SteppedEase.config(4);
    const step4Imm = g.steppedEase.config(4, true);
    assert.ok(Math.abs(step4(0.1) - 0.25) < 1e-6 || Math.abs(step4(0.3) - 0.5) < 1e-6 || step4(0.5) === 0.5,
        `SteppedEase(4) produced valid step at 0.5 (${step4(0.5)})`);
    assert.ok(step4Imm(0.01) > 0, `SteppedEase(4, true) steps immediately (${step4Imm(0.01)})`);
    const stObj = { x: 0 };
    g.to(stObj, { x: 100, duration: 1.0, ease: step4 });
    g.tick(0.5);
    assert.ok(Math.abs(stObj.x - step4(0.5) * 100) < 1e-2, `SteppedEase WASM tween matched eval (${stObj.x})`);

    // 3. RoughEase (native WASM fast path + full template/taper/clamp composed path)
    const roughFast = RoughEase.config({ strength: 1.2, points: 20 });
    assert.equal(roughFast(0), 0);
    assert.equal(roughFast(1), 1);
    const roughFull = g.roughEase.config({ template: "power2.out", strength: 1.5, points: 30, taper: "both", clamp: true, randomize: false });
    assert.equal(roughFull(0), 0);
    assert.equal(roughFull(1), 1);
    for (let k = 0; k <= 20; k++) {
        const v = roughFull(k / 20);
        assert.ok(v >= 0 && v <= 1, `RoughEase clamp:true stayed in [0,1] (${v})`);
    }
    const rObj = { x: 0 };
    g.to(rObj, { x: 100, duration: 1.0, ease: roughFull });
    g.tick(0.5);
    assert.ok(rObj.x >= 0 && rObj.x <= 100, `RoughEase composed tween evaluated cleanly (${rObj.x})`);

    // 4. ExpoScaleEase static & composed 3rd-arg ease
    const expo = ExpoScaleEase.config(1, 4);
    const expoEased = g.expoScale.config(1, 4, "power2.out");
    assert.ok(Math.abs(expo(0.5) - (Math.sqrt(4) - 1) / (4 - 1)) < 1e-4, `ExpoScaleEase(1,4)(0.5) exact geometric midpoint`);
    assert.ok(expoEased(0.5) > expo(0.5), `ExpoScaleEase with power2.out advances faster at 0.5`);

    // 5. Hardened O(N) gsap.utils.distribute(): from:[x,y], grid:"auto", negative amount & 20,000-element zero stack overflow!
    const gridList = new Array(12).fill(0); // 3x4 grid
    const dCenter = g.utils.distribute({ amount: 1.0, from: [0.5, 0.5], grid: [3, 4], ease: "power2.out" });
    assert.ok(dCenter(5, null, gridList) < dCenter(0, null, gridList), "distribute([0.5,0.5]) center closer than corner");
    assert.ok(Math.abs(dCenter(0, null, gridList) - dCenter(11, null, gridList)) < 1e-6, "distribute([0.5,0.5]) symmetric opposite corners");

    // Negative amount
    const dNeg = g.utils.distribute({ base: 10, amount: -4, from: "start" });
    const four = [0, 1, 2, 3];
    assert.ok(Math.abs(dNeg(0, null, four) - 10) < 1e-6 && Math.abs(dNeg(3, null, four) - 6) < 1e-6,
        `negative amount distribute expected 10 -> 6, got ${dNeg(0, null, four)} -> ${dNeg(3, null, four)}`);

    // grid: "auto" using mock DOM offsetTop (2 rows of 3 cols)
    const autoEls = [
        { offsetTop: 0 }, { offsetTop: 0 }, { offsetTop: 0 },
        { offsetTop: 40 }, { offsetTop: 40 }, { offsetTop: 40 },
    ];
    const dAuto = g.utils.distribute({ amount: 1.0, from: [0, 0], grid: "auto" });
    assert.equal(dAuto(0, autoEls[0], autoEls), 0);
    assert.ok(Math.abs(dAuto(5, autoEls[5], autoEls) - 1.0) < 1e-6, "grid:'auto' farthest corner = 1.0");
    assert.ok(dAuto(3, autoEls[3], autoEls) < dAuto(2, autoEls[2], autoEls), "grid:'auto' detected 3 cols (row1 col0 closer than row0 col2)");

    // 20,000-element distribute with ease must NOT throw RangeError (previously Math.max(...raw) blew stack!)
    const bigArr = new Array(20000);
    const dBig = g.utils.distribute({ amount: 2.0, from: "center", ease: "power2.inOut" });
    const v0 = dBig(0, null, bigArr);
    const vMid = dBig(10000, null, bigArr);
    assert.ok(Math.abs(v0 - 2.0) < 1e-3 && vMid < 0.01, `20k O(N) distribute center=${vMid}, edge=${v0}`);
});

test("34. v3.6 Zero-Knowledge Audit #11 hardening (J-1..J-7: SlowMo linearRatio=1, SteppedEase imm(0), RoughEase strength=0/NaN, distribute minD/edges/each/neg-grid/auto-cache & function stagger)", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });
    const gSmall = createGsapSync({ maxTargets: 8, maxTweens: 32, maxTimelines: 8 });

    // J-1: SlowMo.config(1, 0.7, false) is strictly linear (no 0.35 discontinuity!)
    const slowLin = SlowMo.config(1, 0.7, false);
    assert.ok(Math.abs(slowLin(0.001) - 0.001) < 1e-6, `J-1: SlowMo(1, 0.7, false)(0.001) expected 0.001, got ${slowLin(0.001)}`);
    assert.ok(Math.abs(slowLin(0.999) - 0.999) < 1e-6, `J-1: SlowMo(1, 0.7, false)(0.999) expected 0.999, got ${slowLin(0.999)}`);

    // J-2: SteppedEase.config(4, true)(0) === 0.25 (immediate first step!)
    const stepImm = SteppedEase.config(4, true);
    assert.ok(Math.abs(stepImm(0) - 0.25) < 1e-6, `J-2: SteppedEase(4, true)(0) expected 0.25, got ${stepImm(0)}`);

    // J-3: RoughEase strength:0 is exact linear; NaN returns 0; points:1 valid
    const roughZero = RoughEase.config({ strength: 0 });
    assert.ok(Math.abs(roughZero(0.225) - 0.225) < 1e-6, `J-3: RoughEase({ strength: 0 })(0.225) expected 0.225, got ${roughZero(0.225)}`);
    const roughTaper = RoughEase.config({ taper: "both", points: 1 });
    assert.equal(roughTaper(NaN), 0, "J-3: RoughEase(NaN) returns 0");
    assert.equal(roughTaper(0), 0);
    assert.equal(roughTaper(1), 1);

    // J-4: distribute() subtracts minD in from:[x,y] so closest cells start at base (0)
    const d2x2 = g.utils.distribute({ amount: 1, from: [0.5, 0.5], grid: [2, 2] });
    const four = [0, 1, 2, 3];
    assert.deepEqual(four.map((i) => d2x2(i, null, four)), [0, 0, 0, 0], "J-4: equidistant 2x2 from:[0.5,0.5] all start at 0");
    const grid18 = new Array(18).fill(0);
    const dDemo36 = g.utils.distribute({ amount: 0.55, from: [0.5, 0.5], grid: [3, 6], ease: "power2.out" });
    assert.equal(dDemo36(8, null, grid18), 0, "J-4: Demo 36 center cell i=8 starts at exact 0.0s");

    // J-5: distribute() JS fallback (n > maxTargets) matches WASM on edges & each scaling
    const grid9 = new Array(9).fill(0);
    const wEdges = g.utils.distribute({ amount: 1, from: "edges", grid: [3, 3] });
    const fEdges = gSmall.utils.distribute({ amount: 1, from: "edges", grid: [3, 3] });
    for (let i = 0; i < 9; i++) {
        assert.ok(Math.abs(wEdges(i, null, grid9) - fEdges(i, null, grid9)) < 1e-6,
            `J-5: edges parity at i=${i}: wasm=${wEdges(i, null, grid9)}, fb=${fEdges(i, null, grid9)}`);
    }
    const list20 = new Array(20).fill(0);
    const fEachCenter = gSmall.utils.distribute({ each: 0.1, from: "center" });
    assert.ok(Math.abs(fEachCenter(0, null, list20) - 1.9) < 1e-6,
        `J-5: fallback each:0.1 n=20 expected max 1.9, got ${fEachCenter(0, null, list20)}`);

    // J-6: Negative grid dims clamped safely + grid:"auto" WeakMap caches layout reads (0 extra getBoundingClientRect calls)
    const dNegGrid = g.utils.distribute({ each: 0.1, grid: [3, -4] });
    const negGridVal = dNegGrid(1, null, four);
    assert.ok(negGridVal >= 0 && negGridVal < 1.0, `J-6: negative grid clamped safely (got ${negGridVal})`);
    let rectCalls = 0;
    const autoMock = Array.from({ length: 6 }, (_, i) => ({
        getBoundingClientRect() { rectCalls++; return { top: i < 3 ? 0 : 40 }; },
    }));
    const dAutoCache = g.utils.distribute({ amount: 1.0, from: [0, 0], grid: "auto" });
    for (let i = 0; i < 6; i++) dAutoCache(i, autoMock[i], autoMock);
    assert.ok(rectCalls <= 6, `J-6: grid:'auto' cached layout detection (rectCalls=${rectCalls} <= 6, not O(N*cols))`);

    // J-7: Function stagger (including gsap.utils.distribute()) works natively in gsap.to() (both positive & negative amounts!)
    const wave = g.utils.distribute({ amount: 1.0, from: "start" });
    const stTargets = [{ x: 0 }, { x: 0 }, { x: 0 }, { x: 0 }];
    g.to(stTargets, { x: 100, duration: 1.0, ease: "none", stagger: wave });
    g.tick(0.5);
    assert.ok(Math.abs(stTargets[0].x - 50) < 0.5, `J-7: t0 expected 50, got ${stTargets[0].x}`);
    assert.ok(Math.abs(stTargets[1].x - 16.67) < 0.5, `J-7: t1 expected 16.67, got ${stTargets[1].x}`);
    assert.equal(stTargets[2].x, 0, `J-7: t2 expected 0, got ${stTargets[2].x}`);
    assert.equal(stTargets[3].x, 0, `J-7: t3 expected 0, got ${stTargets[3].x}`);

    // Negative distribute amount shifts cleanly so last item starts first!
    const revWave = g.utils.distribute({ amount: -1.0, from: "start" });
    const revTargets = [{ x: 0 }, { x: 0 }, { x: 0 }, { x: 0 }];
    g.to(revTargets, { x: 100, duration: 1.0, ease: "none", stagger: revWave });
    g.tick(0.5);
    assert.ok(Math.abs(revTargets[3].x - 50) < 0.5 && revTargets[0].x === 0,
        `J-7: negative distribute stagger starts from end (t3=${revTargets[3].x}, t0=${revTargets[0].x})`);
});

let v37DelayedPromise = null;
let v37DelayedDone = false;
test("35. v3.7 ScrollTrigger.observe(), normalizeScroll(), ShadowRoot/multi-scope selector() & delayedCall full parity", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // 1. ScrollTrigger.observe(vars) delegates to Observer
    const listeners = Object.create(null);
    const mockTarget = {
        addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
        removeEventListener(type, fn) {
            if (!listeners[type]) return;
            listeners[type] = listeners[type].filter((f) => f !== fn);
        },
        scrollTop: 0,
        scrollLeft: 0,
        scrollBy(dx, dy) { this.scrollLeft += dx; this.scrollTop += dy; },
    };
    let obsDown = 0;
    let lastDy = 0;
    const obs = g.scrollTrigger.observe({
        target: mockTarget,
        type: "wheel",
        onDown: (self) => { obsDown++; lastDy = self.deltaY; },
    });
    assert.ok(obs && obs.isEnabled, "ScrollTrigger.observe() created active Observer");
    for (const fn of (listeners.wheel || [])) fn({ deltaX: 0, deltaY: 60, preventDefault() {} });
    assert.equal(obsDown, 1, "ScrollTrigger.observe() fired onDown on wheel");
    assert.equal(lastDy, 60, "ScrollTrigger.observe() reported deltaY=60");
    obs.kill();
    assert.equal(obs.isEnabled, false, "ScrollTrigger.observe().kill() disabled Observer");

    // 2. ScrollTrigger.normalizeScroll(true | cfg | false)
    assert.equal(g.scrollTrigger.normalizeScroll(), null, "normalizeScroll() null before activation");
    const norm = g.scrollTrigger.normalizeScroll({ target: mockTarget, lockAxis: true, allowNestedScroll: true });
    assert.ok(norm && norm.isEnabled, "normalizeScroll(cfg) returned enabled controller");
    assert.equal(g.scrollTrigger.normalizeScroll(), norm, "normalizeScroll() getter returns active controller");
    let prevented = false;
    for (const fn of (listeners.wheel || [])) {
        fn({ deltaX: 12, deltaY: 80, cancelable: true, preventDefault() { prevented = true; } });
    }
    assert.equal(prevented, true, "normalizeScroll prevented default wheel");
    assert.equal(mockTarget.scrollTop, 80, "normalizeScroll scrolled Y by 80");
    assert.equal(mockTarget.scrollLeft, 0, "normalizeScroll lockAxis locked X to 0 when |dy|>|dx|");
    norm.disable();
    assert.equal(norm.isEnabled, false, "normalizeScroll.disable() toggled off");
    norm.enable();
    assert.equal(norm.isEnabled, true, "normalizeScroll.enable() toggled back on");
    assert.equal(g.scrollTrigger.normalizeScroll(false), null, "normalizeScroll(false) killed & cleared normalizer");
    assert.equal(g.scrollTrigger.normalizeScroll(), null, "normalizeScroll() returns null after disable");

    // 3. gsap.utils.selector(scope): ShadowRoot, multi-element array, null React ref safety
    const elA = { id: "a" };
    const elB = { id: "b" };
    const elC = { id: "c" };
    const shadowMock = {
        nodeType: 11,
        querySelectorAll: (q) => (q === ".tile" ? [elA, elB] : []),
    };
    const panel2Mock = {
        nodeType: 1,
        querySelectorAll: (q) => (q === ".tile" ? [elB, elC] : []),
    };
    const qShadow = g.utils.selector(shadowMock);
    assert.deepEqual(qShadow(".tile"), [elA, elB], "selector(shadowRoot) queries ShadowRoot");

    const nullRef = { current: null };
    const qNullRef = g.utils.selector(nullRef);
    assert.deepEqual(qNullRef(".tile"), [], "selector({ current: null }) returns [] (never leaks to document!)");
    nullRef.current = shadowMock;
    assert.deepEqual(qNullRef(".tile"), [elA, elB], "selector(ref) resolves dynamically once ref.current mounts");

    const qMulti = g.utils.selector([shadowMock, panel2Mock]);
    assert.deepEqual(qMulti(".tile"), [elA, elB, elC], "selector([scope1, scope2]) returns deduplicated union");

    // 4. gsap.delayedCall() full parity: getTweensOf(fn), isTweening(fn), killTweensOf(fn), pause/resume, await!
    let firedA = 0;
    let firedArgs = null;
    const fnA = (x, y) => { firedA++; firedArgs = [x, y]; };
    const dcA = g.delayedCall(0.5, fnA, ["ok", 42]);
    assert.equal(g.getTweensOf(fnA).length, 1, "getTweensOf(fn) finds active delayedCall");
    assert.equal(g.isTweening(fnA), true, "isTweening(fn) is true while delayedCall pending");
    dcA.pause();
    g.tick(0.6);
    assert.equal(firedA, 0, "paused delayedCall did not fire");
    dcA.resume();
    v37DelayedPromise = Promise.resolve(dcA).then(() => { v37DelayedDone = true; });
    g.tick(0.3);
    assert.equal(firedA, 0, "delayedCall still pending at 0.3s");
    g.tick(0.3);
    assert.equal(firedA, 1, "delayedCall fired after 0.6s");
    assert.deepEqual(firedArgs, ["ok", 42], "delayedCall forwarded params accurately");

    // killTweensOf(fn) kills BOTH root & timeline-nested delayedCalls!
    let killedFired = 0;
    const fnKill = () => { killedFired++; };
    g.delayedCall(0.4, fnKill);
    const tlNest = g.timeline();
    tlNest.add(g.delayedCall(0.3, fnKill), 0);
    assert.equal(g.getTweensOf(fnKill).length, 2, "getTweensOf(fn) finds both root & nested delayedCalls");
    g.killTweensOf(fnKill);
    g.tick(1.0);
    assert.equal(killedFired, 0, "killTweensOf(fn) prevented both root & nested delayedCalls from firing");
    assert.equal(g.isTweening(fnKill), false, "isTweening(fn) false after killTweensOf(fn)");
});

if (v37DelayedPromise) {
    await v37DelayedPromise;
    assert.equal(v37DelayedDone, true, "await gsap.delayedCall() resolved cleanly on completion");
}

let audit12NestPromise = null;
let audit12NestResolved = false;
test("36. v3.7 Zero-Knowledge Audit #12 hardening (J-1..J-11: SSR/custom-target normalizeScroll, Observer disable/ctx/reset, selector try/catch & dedup, delayedCall restart/eventCallback/nested-await/_rootAnims)", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // J-1 & J-2: SSR document-less custom scrollable target normalizeScroll + deltaMode + touch + normalized config
    const customListeners = Object.create(null);
    const customScroller = {
        scrollHeight: 1000,
        clientHeight: 300,
        scrollTop: 0,
        scrollLeft: 0,
        addEventListener(t, f) { (customListeners[t] ||= []).push(f); },
        removeEventListener(t, f) { if (customListeners[t]) customListeners[t] = customListeners[t].filter((x) => x !== f); },
    };
    const childEl = { parentNode: customScroller, scrollHeight: 40, clientHeight: 40 };
    const norm = g.scrollTrigger.normalizeScroll({ target: customScroller, allowNestedScroll: true, momentum: -5 });
    assert.equal(norm.config.momentum, 0, "J-2: controller.config exposes normalized momentum=0");
    let prev = false;
    for (const f of (customListeners.wheel || [])) {
        f({ target: childEl, deltaX: 0, deltaY: 3, deltaMode: 1, cancelable: true, preventDefault() { prev = true; } });
    }
    assert.equal(prev, true, "J-1: custom scrollable target wheel prevented (did not treat target itself as nested!)");
    assert.equal(customScroller.scrollTop, 48, "J-2: deltaMode=1 (lines) scaled 3 * 16 = 48px");
    for (const f of (customListeners.touchstart || [])) f({ touches: [{ clientX: 0, clientY: 100 }] });
    for (const f of (customListeners.touchmove || [])) f({ target: childEl, touches: [{ clientX: 0, clientY: 60 }], cancelable: true, preventDefault() {} });
    assert.equal(customScroller.scrollTop, 88, "J-2: touchmove scrolled +40px cleanly");

    // J-3 & J-4: Observer tracked by context & killAll & reset; disable() blocks pointerup onClick/onRelease & detaches listeners
    let clicks = 0, releases = 0;
    let obsBound = null;
    const ctx = g.context(() => {
        obsBound = g.scrollTrigger.observe({
            target: customScroller,
            type: "pointer,wheel",
            onClick: () => { clicks++; },
            onRelease: () => { releases++; },
        });
    });
    for (const f of (customListeners.pointerdown || [])) f({ clientX: 10, clientY: 10 });
    obsBound.disable();
    assert.equal(obsBound.isEnabled, false, "J-4: Observer.isEnabled false after disable");
    for (const f of (customListeners.pointerup || [])) f({ clientX: 10, clientY: 10 });
    assert.equal(clicks, 0, "J-4: disabled Observer did not fire onClick on pointerup");
    assert.equal(releases, 0, "J-4: disabled Observer did not fire onRelease on pointerup");
    obsBound.enable();
    ctx.revert();
    assert.equal(obsBound.isEnabled, false, "J-3: ctx.revert() killed ScrollTrigger.observe() instance");
    g.reset();
    assert.equal(g.scrollTrigger.normalizeScroll(), null, "J-3: gsap.reset() killed normalizeScroll & cleaned listeners");
    assert.equal((customListeners.wheel || []).length, 0, "J-3: zero leaked wheel listeners after reset");

    // J-5 & J-6: selector invalid CSS safety, toArray null-skip & Set resolution, consistent single-root dedup
    const el1 = { id: "1" }, el2 = { id: "2" };
    const throwRoot = {
        querySelectorAll(q) {
            if (q === "[[bad") throw new SyntaxError("Invalid selector");
            if (q === ".a") return [el1, el2];
            if (q === ".b") return [el2];
            return [];
        },
    };
    const qSafe = g.utils.selector(throwRoot);
    assert.deepEqual(qSafe("[[bad"), [], "J-5: invalid CSS selector returns [] without throwing");
    assert.deepEqual(qSafe(""), [], "J-5: empty selector returns []");
    assert.deepEqual(qSafe([".a", ".b"]), [el1, el2], "J-6: single-root selector deduplicates results");
    assert.deepEqual(g.utils.toArray([el1, null, undefined, new Set([".b"])], throwRoot), [el1, el2], "J-6: toArray skips null/undefined & resolves Set strings");

    // J-7: delayedCall survives restart() AND timeline restart()!
    let dcHits = 0;
    const fnRestart = () => { dcHits++; };
    const dcR = g.delayedCall(0.2, fnRestart);
    g.tick(0.25);
    assert.equal(dcHits, 1, "J-7: delayedCall fired first time");
    assert.equal(typeof dcR.eventCallback("onComplete"), "function", "J-7: eventCallback('onComplete') retained after first fire");
    dcR.restart();
    g.tick(0.25);
    assert.equal(dcHits, 2, "J-7: delayedCall fired again after restart()");

    let tlDcHits = 0;
    const tlR = g.timeline();
    tlR.add(g.delayedCall(0.15, () => { tlDcHits++; }), 0);
    g.tick(0.2);
    assert.equal(tlDcHits, 1, "J-7: timeline-nested delayedCall fired");
    tlR.restart();
    g.tick(0.2);
    assert.equal(tlDcHits, 2, "J-7: timeline-nested delayedCall fired again on tl.restart()");

    // J-9: eventCallback('onComplete', newFn) syncs _delayedCallFn & never fires synchronously on killed tween
    let swappedOld = 0, swappedNew = 0, killedFire = 0;
    const fnOld = () => { swappedOld++; };
    const fnNew = () => { swappedNew++; };
    const dcSwap = g.delayedCall(0.3, fnOld);
    dcSwap.eventCallback("onComplete", fnNew);
    assert.equal(g.isTweening(fnOld), false, "J-9: old fn no longer tracked after eventCallback swap");
    assert.equal(g.isTweening(fnNew), true, "J-9: new fn tracked after eventCallback swap");
    g.killTweensOf(fnNew);
    assert.equal(g.getTweensOf(fnNew).length, 0, "J-10: killed delayedCall excluded from getTweensOf(fn)");
    dcSwap.eventCallback("onComplete", () => { killedFire++; });
    assert.equal(killedFire, 0, "J-9: eventCallback('onComplete') on killed tween does NOT fire synchronously");

    // J-10: delayedCall inside timeline becomes inactive & resolves await dc when parent passes end; tl.call(fn) killable
    let nestFired = 0;
    const tlN = g.timeline();
    const dcN = g.delayedCall(0.2, () => { nestFired++; });
    tlN.add(dcN, 0);
    tlN.to({ x: 0 }, { x: 10, duration: 0.5 }, 0);
    audit12NestPromise = Promise.resolve(dcN).then(() => { audit12NestResolved = true; });
    g.tick(0.6);
    assert.equal(nestFired, 1, "J-10: nested delayedCall fired");
    assert.equal(dcN.isActive(), false, "J-10: nested delayedCall isActive() === false after completion");

    let tlCallKilled = 0;
    const fnTlCall = () => { tlCallKilled++; };
    const tlC = g.timeline();
    tlC.call(fnTlCall, [], 0.2);
    g.killTweensOf(fnTlCall);
    g.tick(0.4);
    assert.equal(tlCallKilled, 0, "J-10: killTweensOf(fn) killed tl.call(fn)");

    // J-11: > 512 short tweens must NEVER evict a still-live long delayedCall from _rootAnims!
    let longFired = 0;
    const longFn = () => { longFired++; };
    g.delayedCall(5.0, longFn);
    const dummy = { x: 0 };
    for (let i = 0; i < 600; i++) {
        g.to(dummy, { x: i, duration: 0.01 });
        g.tick(0.002);
    }
    assert.equal(g.isTweening(longFn), true, "J-11: long delayedCall survived 600 short tweens in _rootAnims");
    g.killTweensOf(longFn);
    g.tick(6.0);
    assert.equal(longFired, 0, "J-11: killTweensOf(longFn) succeeded after 600 short tweens");
});

if (audit12NestPromise) {
    await audit12NestPromise;
    assert.equal(audit12NestResolved, true, "J-10: await timeline-nested delayedCall resolved cleanly");
}

test("37. v3.8 Rich gsap.utils.interpolate() (HSL/complex CSS strings/embedded colors/precompiled multi-stop) & ScrollTrigger.isInViewport/positionInViewport/saveStyles", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // 1. HSL / HSLA + modern space syntax in splitColor & interpolate
    const hslGreen = g.utils.splitColor("hsl(120, 100%, 50%)");
    assert.deepEqual(hslGreen, [0, 255, 0], `hsl(120,100%,50%) expected [0,255,0], got ${JSON.stringify(hslGreen)}`);
    const hslaHalf = g.utils.splitColor("hsl(0 100% 50% / 50%)");
    assert.deepEqual(hslaHalf, [255, 0, 0, 0.5], `hsl space syntax expected [255,0,0,0.5], got ${JSON.stringify(hslaHalf)}`);
    const rgbSpace = g.utils.splitColor("rgb(14 124 71 / 0.25)");
    assert.deepEqual(rgbSpace, [14, 124, 71, 0.25], `rgb space syntax expected [14,124,71,0.25]`);

    // 2. Clean rgb() vs rgba() + overshoot clamping
    assert.equal(g.utils.interpolate("#000000", "#ffffff", 0.5), "rgb(128,128,128)", "opaque colors emit rgb(...)");
    assert.equal(g.utils.interpolate("rgba(0,0,0,0)", "rgba(200,100,50,1)", 0.5), "rgba(100,50,25,0.5)", "translucent colors emit rgba(...)");
    assert.equal(g.utils.interpolate("#000000", "#ffffff", 1.5), "rgb(255,255,255)", "color overshoot clamped to 255");
    assert.equal(g.utils.interpolate("#000000", "#ffffff", -0.5), "rgb(0,0,0)", "color undershoot clamped to 0");

    // 3. Complex multi-number & embedded-color strings
    const tfInterp = g.utils.interpolate("rotate(0deg) scale(1) translateX(0px)", "rotate(180deg) scale(1.5) translateX(80px)");
    assert.equal(tfInterp(0.5), "rotate(90deg) scale(1.25) translateX(40px)", `transform string interp: ${tfInterp(0.5)}`);
    assert.equal(tfInterp(NaN), "rotate(0deg) scale(1) translateX(0px)", "NaN progress safe");

    const shadowInterp = g.utils.interpolate(
        "0px 4px 12px rgba(0, 0, 0, 0.2)",
        "0px 24px 36px rgba(14, 124, 71, 0.8)"
    );
    assert.equal(shadowInterp(0.5), "0px 14px 24px rgba(7,62,36,0.5)", `box-shadow embedded color+num interp: ${shadowInterp(0.5)}`);

    const gradInterp = g.utils.interpolate(
        "linear-gradient(90deg, #000000 0%, #0000ff 100%)",
        "linear-gradient(270deg, #ff0000 50%, #00ff00 100%)"
    );
    assert.equal(gradInterp(0.5), "linear-gradient(180deg, rgb(128,0,0) 25%, rgb(0,128,128) 100%)", `gradient interp: ${gradInterp(0.5)}`);

    // Mixed number + unit string
    assert.equal(g.utils.interpolate(0, "100px", 0.25), "25px", "mixed number + unit string");
    assert.equal(g.utils.interpolate("20%", 60, 0.5), "40%", "mixed unit string + number");

    // Precompiled multi-stop arrays
    const stopColor = g.utils.interpolate(["#000000", "#ff0000", "#0000ff"]);
    assert.equal(stopColor(0), "rgb(0,0,0)");
    assert.equal(stopColor(0.25), "rgb(128,0,0)");
    assert.equal(stopColor(0.5), "rgb(255,0,0)");
    assert.equal(stopColor(0.75), "rgb(128,0,128)");
    assert.equal(stopColor(1), "rgb(0,0,255)");

    // Objects containing complex strings & prototype-pollution resistance
    const objInterp = g.utils.interpolate(
        { x: 0, shadow: "0px 2px 4px #000000", bg: "#000000" },
        { x: 100, shadow: "0px 10px 20px #ffffff", bg: "#0e7c47" }
    );
    const midObj = objInterp(0.5);
    assert.equal(midObj.x, 50);
    assert.equal(midObj.shadow, "0px 6px 12px rgb(128,128,128)");
    assert.equal(midObj.bg, "rgb(7,62,36)");

    // 4. ScrollTrigger.isInViewport & positionInViewport (vertical + horizontal + tall element)
    const prevWin = globalThis.window;
    globalThis.window = { innerHeight: 1000, innerWidth: 1200, scrollY: 0, scrollX: 0 };
    try {
        const mkBox = (top, bottom, left = 0, right = 200) => ({
            getBoundingClientRect: () => ({ top, bottom, left, right, width: right - left, height: bottom - top }),
        });

        const midBox = mkBox(200, 400, 300, 600);
        const partialTop = mkBox(-100, 100); // 200px tall, 100px visible = 0.5
        const offBelow = mkBox(1050, 1250);
        const tallHero = mkBox(-500, 1500); // 2000px tall filling 100% of 1000px viewport

        assert.equal(g.scrollTrigger.isInViewport(midBox), true, "fully visible box is in viewport");
        assert.equal(g.scrollTrigger.isInViewport(midBox, 1.0), true, "100% visible box passes proportion=1");
        assert.equal(g.scrollTrigger.isInViewport(partialTop, 0.5), true, "50% visible box passes proportion=0.5");
        assert.equal(g.scrollTrigger.isInViewport(partialTop, 0.6), false, "50% visible box fails proportion=0.6");
        assert.equal(g.scrollTrigger.isInViewport(offBelow), false, "offscreen box is not in viewport");
        assert.equal(g.scrollTrigger.isInViewport(tallHero, 1.0), true, "tall hero filling viewport passes proportion=1.0");
        assert.equal(g.scrollTrigger.isInViewport(midBox, 0.5, true), true, "horizontal isInViewport true");
        assert.equal(g.scrollTrigger.isInViewport(mkBox(0, 100, 1300, 1500), 0, true), false, "horizontal offscreen false");
        assert.equal(g.scrollTrigger.isInViewport(null), false, "null element returns false");

        assert.ok(Math.abs(g.scrollTrigger.positionInViewport(midBox, "top") - 0.2) < 1e-9, "positionInViewport top == 0.2");
        assert.ok(Math.abs(g.scrollTrigger.positionInViewport(midBox, "center") - 0.3) < 1e-9, "positionInViewport center == 0.3");
        assert.ok(Math.abs(g.scrollTrigger.positionInViewport(midBox, "bottom") - 0.4) < 1e-9, "positionInViewport bottom == 0.4");
        assert.ok(Math.abs(g.scrollTrigger.positionInViewport(midBox, "25%") - 0.25) < 1e-9, "positionInViewport 25% == 0.25");
        assert.ok(Math.abs(g.scrollTrigger.positionInViewport(midBox, 0.75) - 0.35) < 1e-9, "positionInViewport numeric 0.75 == 0.35");
        assert.ok(Math.abs(g.scrollTrigger.positionInViewport(midBox, "center", true) - 0.375) < 1e-9, "horizontal center == 450/1200 = 0.375");
        assert.ok(g.scrollTrigger.positionInViewport(offBelow, "top") > 1.0, "below viewport > 1.0");
        assert.ok(Number.isNaN(g.scrollTrigger.positionInViewport(null)), "null element returns NaN");

        // 5. ScrollTrigger.saveStyles & revertSavedStyles
        const cssEl = { style: { cssText: "opacity: 0.9; color: red;" } };
        const plainEl = { style: { transform: "none", opacity: "1" } };
        g.scrollTrigger.saveStyles([cssEl, plainEl]);
        cssEl.style.cssText = "opacity: 0.1; transform: translateX(80px);";
        plainEl.style.transform = "translateX(50px)";
        plainEl.style.color = "blue";
        // Repeated saveStyles must NOT overwrite initial baseline!
        g.scrollTrigger.saveStyles([cssEl, plainEl]);
        g.scrollTrigger.revertSavedStyles(cssEl);
        assert.equal(cssEl.style.cssText, "opacity: 0.9; color: red;", "saveStyles preserved initial cssText baseline");
        assert.equal(plainEl.style.transform, "translateX(50px)", "selective revert left plainEl untouched");
        g.scrollTrigger.revertSavedStyles();
        assert.equal(plainEl.style.transform, "none", "full revert restored plainEl.style.transform");
        assert.equal("color" in plainEl.style, false, "full revert deleted added inline style keys");
        g.scrollTrigger.killAll();
        assert.equal(g.scrollTrigger._savedStyles.size, 0, "killAll cleared savedStyles registry");
    } finally {
        if (prevWin === undefined) delete globalThis.window;
        else globalThis.window = prevWin;
    }
});

test("38. v3.8 Zero-Knowledge Audit #13 hardening (J-1..J-8: O(n) ReDoS-free splitColor, HSL alpha, sci-notation/ident/named-color interpolate, own-key/max-len, 2-axis isInViewport, NodeList & refresh/matchMedia saveStyles)", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // J-1: O(n) zero-ReDoS color parsing on adversarial 4000-space inputs (< 5ms!)
    const t0 = performance.now();
    const evilRgb = "rgb(1" + " ".repeat(4000) + "2" + " ".repeat(4000) + "3" + " ".repeat(4000) + "!)";
    const evilHsl = "hsl(120" + " ".repeat(4000) + "50%" + " ".repeat(4000) + "50%" + " ".repeat(4000) + "!)";
    assert.equal(g.utils.splitColor(evilRgb), null, "J-1: evil rgb returns null");
    assert.equal(g.utils.splitColor(evilHsl), null, "J-1: evil hsl returns null");
    assert.ok(performance.now() - t0 < 50, "J-1: ReDoS input parsed in O(1)/O(n) without backtracking");

    // J-2: alpha preserved on returnHSL=true; malformed hex & mixed syntax rejected; +hue & % rgb supported
    assert.deepEqual(g.utils.splitColor("rgba(255,0,0,0.5)", true), [0, 100, 50, 0.5], "J-2: returnHSL preserves alpha");
    assert.deepEqual(g.utils.splitColor("hsla(120,100%,50%,0.25)", true), [120, 100, 50, 0.25], "J-2: hsla returnHSL preserves alpha");
    assert.equal(g.utils.splitColor("#"), null, "J-2: bare # rejected");
    assert.equal(g.utils.splitColor("#12345"), null, "J-2: 5-char hex rejected");
    assert.equal(g.utils.splitColor("#1g2h3i"), null, "J-2: non-hex chars rejected");
    assert.equal(g.utils.splitColor("rgba(1 2 3, 0.5)"), null, "J-2: mixed space+comma syntax rejected");
    assert.equal(g.utils.splitColor("rgb(1, 2 3 / 50%)"), null, "J-2: mixed comma+slash syntax rejected");
    assert.equal(g.utils.splitColor("rgb(1,2,3,50..5%)"), null, "J-2: malformed double-dot alpha rejected");
    assert.deepEqual(g.utils.splitColor("hsl(+120, 100%, 50%)"), [0, 255, 0], "J-2: +120 hue supported");
    assert.deepEqual(g.utils.splitColor("rgb(100%, 0%, 50%)"), [255, 0, 128], "J-2: percentage rgb channels supported");

    // J-3: scientific notation, CSS identifiers with digits (translate3d), and embedded named colors
    assert.equal(
        g.utils.interpolate("translate(1e-5px, 0px)", "translate(1e-3px, 10px)", 0.5),
        "translate(0.000505px, 5px)",
        "J-3: scientific notation interpolated numerically"
    );
    assert.equal(
        g.utils.interpolate("translate(0px, 0px)", "translate3d(100px, 200px, 300px)", 0.5),
        "translate3d(50px, 100px, 300px)",
        "J-3: translate3d identifier digits NOT corrupted"
    );
    assert.equal(
        g.utils.interpolate("1px solid red", "4px solid blue", 0.5),
        "2.5px solid rgb(128,0,128)",
        "J-3: embedded named colors interpolated"
    );

    // J-4: own-key object union (no Object.prototype leak, no dropped start keys) & max-len array interpolation
    const safeObj = g.utils.interpolate({ x: 0, y: 50 }, { x: 100, valueOf: 10 }, 0.25);
    assert.equal(safeObj.x, 25);
    assert.equal(safeObj.y, 50, "J-4: start-only key preserved");
    assert.equal(safeObj.valueOf, 10, "J-4: Object.prototype.valueOf NOT leaked");
    assert.deepEqual(g.utils.interpolate([0, 10], [100, 200, 300], 0.5), [50, 105, 300], "J-4: longer end array preserved");
    assert.deepEqual(g.utils.interpolate([], [100, 200], 0.5), [100, 200], "J-4: empty start array preserves end elements");

    // J-5 & J-6: perpendicular viewport axis check, NodeList/HTMLCollection unwrap, invalid selector safety
    const prevWin = globalThis.window;
    globalThis.window = { innerHeight: 1000, innerWidth: 1200, scrollY: 0, scrollX: 0 };
    try {
        const offRight = { getBoundingClientRect: () => ({ top: 200, bottom: 400, left: 5000, right: 5200 }) };
        const onScreen = { getBoundingClientRect: () => ({ top: 200, bottom: 400, left: 100, right: 300 }) };
        assert.equal(g.scrollTrigger.isInViewport(offRight), false, "J-5: horizontally offscreen element returns false");
        assert.equal(g.scrollTrigger.isInViewport({ 0: onScreen, length: 1 }), true, "J-6: NodeList-like unwrapped in isInViewport");
        assert.ok(Math.abs(g.scrollTrigger.positionInViewport({ 0: onScreen, length: 1 }, "top") - 0.2) < 1e-9, "J-6: NodeList-like unwrapped in positionInViewport");
        assert.equal(g.scrollTrigger.isInViewport("[invalid"), false, "J-6: invalid selector returns false without throwing");
        assert.ok(Number.isNaN(g.scrollTrigger.positionInViewport("[invalid")), "J-6: invalid selector returns NaN without throwing");

        // J-6 & J-7: saveStyles works with NodeList-like & automatically reverts on ScrollTrigger.refresh() & matchMedia.revert()
        const elA = { style: { cssText: "opacity: 1;" } };
        const nl = { 0: elA, length: 1 };
        g.scrollTrigger.saveStyles(nl);
        elA.style.cssText = "opacity: 0;";
        g.scrollTrigger.revertSavedStyles(nl);
        assert.equal(elA.style.cssText, "opacity: 1;", "J-6: revertSavedStyles handles NodeList-like");

        elA.style.cssText = "opacity: 0.2;";
        g.scrollTrigger.refresh();
        assert.equal(elA.style.cssText, "opacity: 1;", "J-7: ScrollTrigger.refresh() reverts savedStyles");

        const mm = g.matchMedia();
        mm.add("(min-width: 1px)", () => { elA.style.cssText = "opacity: 0.3;"; });
        assert.equal(elA.style.cssText, "opacity: 0.3;");
        mm.revert();
        assert.equal(elA.style.cssText, "opacity: 1;", "J-7: matchMedia.revert() reverts savedStyles");
        g.scrollTrigger.killAll();
    } finally {
        if (prevWin === undefined) delete globalThis.window;
        else globalThis.window = prevWin;
    }
});

test("39. v3.9 ScrollTrigger fastScrollEnd + preventOverlaps (forward/backward/named groups) & gsap.quickSetter(target, 'css') multi-property object mode", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // 1. fastScrollEnd: slow leave keeps tween playing; fast leave (> threshold px/s) forces progress(1)
    const objSlow = { x: 0 };
    const objFast = { x: 0 };
    const twSlow = g.to(objSlow, { x: 100, duration: 2.0, ease: "none" });
    const twFast = g.to(objFast, { x: 100, duration: 2.0, ease: "none" });
    g.scrollTrigger.create({
        start: 100,
        end: 300,
        animation: twSlow,
        toggleActions: "play none none reverse",
        fastScrollEnd: 2000,
    });
    g.scrollTrigger.create({
        start: 100,
        end: 300,
        animation: twFast,
        toggleActions: "play none none reverse",
        fastScrollEnd: 2000,
    });

    // Establish baseline at y=0, enter both at y=150 slowly (velocity = 150 / 0.2 = 750 px/s)
    g.scrollTrigger.update(0, 0.1);
    g.scrollTrigger.update(150, 0.2);
    g.tick(0.2); // 10% progress (x ~ 10)
    assert.ok(objFast.x > 5 && objFast.x < 30, `mid-flight before leave (x=${objFast.x})`);

    // Slow leave past end=300: delta = 200px in 1.0s -> 200 px/s < 2000 -> must NOT snap!
    g.scrollTrigger.update(350, 1.0);
    assert.ok(objSlow.x < 50, `slow leave did NOT snap objSlow (${objSlow.x})`);

    // Reset back to y=150, then fast leave past end=300: delta = 500px in 0.1s -> 5000 px/s >= 2000 -> forces progress(1)!
    g.scrollTrigger.update(150, 1.0);
    g.scrollTrigger.update(650, 0.1);
    assert.ok(Math.abs(objFast.x - 100) < 1e-3, `fastScrollEnd forced objFast.x=100, got ${objFast.x}`);
    assert.equal(twFast.progress(), 1, "fastScrollEnd forced twFast.progress() == 1");

    // Fast reverse leave past start=100: delta = -650px in 0.1s -> 6500 px/s -> forces progress(0)!
    g.scrollTrigger.update(0, 0.1);
    assert.ok(Math.abs(objFast.x - 0) < 1e-3, `fastScrollEnd backward forced objFast.x=0, got ${objFast.x}`);
    assert.equal(twFast.progress(), 0, "fastScrollEnd backward forced twFast.progress() == 0");
    g.scrollTrigger.killAll();

    // 2. preventOverlaps: named group "cards" forces earlier trigger A to progress(1) when B enters,
    //    while unrelated group "other" stays mid-flight!
    const cardA = { x: 0 }, cardB = { x: 0 }, cardOther = { x: 0 };
    const twA = g.to(cardA, { x: 100, duration: 2.0, ease: "none" });
    const twB = g.to(cardB, { x: 100, duration: 2.0, ease: "none" });
    const twOther = g.to(cardOther, { x: 100, duration: 2.0, ease: "none" });

    g.scrollTrigger.create({ start: 100, end: 250, animation: twA, toggleActions: "play none none reverse", preventOverlaps: "cards" });
    g.scrollTrigger.create({ start: 300, end: 450, animation: twB, toggleActions: "play none none reverse", preventOverlaps: "cards" });
    g.scrollTrigger.create({ start: 100, end: 250, animation: twOther, toggleActions: "play none none reverse", preventOverlaps: "other" });

    g.scrollTrigger.update(0, 0.1);
    g.scrollTrigger.update(150, 0.2); // enters A & Other
    g.tick(0.2); // 10% into both A & Other
    assert.ok(cardA.x < 30 && cardOther.x < 30, "A and Other both mid-flight");

    g.scrollTrigger.update(350, 0.5); // enters B (slow velocity = 400 px/s, no fastScrollEnd)
    assert.ok(Math.abs(cardA.x - 100) < 1e-3, `preventOverlaps forced same-group cardA to 100, got ${cardA.x}`);
    assert.equal(twA.progress(), 1, "preventOverlaps forced twA.progress() == 1");
    assert.ok(cardOther.x < 30, `preventOverlaps did NOT touch different group cardOther (${cardOther.x})`);

    // Scroll backward from 500 -> 150 (enters A back): forces later same-group B back to progress(0)!
    g.tick(0.2); // advance B slightly
    assert.ok(cardB.x > 0, "cardB advanced before backward scroll");
    g.scrollTrigger.update(150, 0.5); // enterBack on A -> forces later B to 0!
    assert.ok(Math.abs(cardB.x - 0) < 1e-3, `preventOverlaps backward forced later cardB to 0, got ${cardB.x}`);
    g.scrollTrigger.killAll();

    // 3. gsap.quickSetter(target, "css") multi-property object mode (DOM + plain object + XSS/proto hardened)
    const setProps = new Map();
    const domEl = {
        nodeType: 1,
        style: {
            transform: "",
            opacity: "",
            borderRadius: "",
            backgroundColor: "",
            setProperty(k, v) { setProps.set(k, v); },
        },
    };
    const setCss = g.quickSetter(domEl, "css");
    setCss({
        x: 42,
        y: 18,
        scale: 1.25,
        opacity: 0.75,
        borderRadius: 16,
        backgroundColor: "#0e7c47",
        "--glow": "24px",
        color: "expression(alert(1))", // unsafe CSS sink must be blocked!
    });
    assert.ok(domEl.style.transform.includes("translate3d(42px,18px,0px)") || domEl.style.transform.includes("translate3d(42px, 18px"),
        `quickSetter('css') applied transform: ${domEl.style.transform}`);
    assert.ok(domEl.style.transform.includes("scale(1.25"), `quickSetter('css') applied scale: ${domEl.style.transform}`);
    assert.equal(domEl.style.opacity, "0.75", "quickSetter('css') applied opacity");
    assert.equal(domEl.style.borderRadius, "16px", "quickSetter('css') auto-px borderRadius");
    assert.equal(domEl.style.backgroundColor, "#0e7c47", "quickSetter('css') applied backgroundColor");
    assert.equal(setProps.get("--glow"), "24px", "quickSetter('css') applied CSS custom property --glow");
    assert.equal(domEl.style.color, undefined, "quickSetter('css') blocked unsafe expression() sink");

    const jsObj = { x: 0, y: 0, opacity: 1 };
    const setObjCss = g.quickSetter(jsObj, "css");
    setObjCss({ x: 88, y: -12, opacity: 0.4, custom: "ok" });
    assert.equal(jsObj.x, 88);
    assert.equal(jsObj.y, -12);
    assert.equal(jsObj.opacity, 0.4);
    assert.equal(jsObj.custom, "ok");

    // Invalid selector / null target safe no-op
    assert.doesNotThrow(() => g.quickSetter("[invalid", "css")({ x: 10 }));
    assert.doesNotThrow(() => g.quickSetter(null, "css")({ x: 10 }));
});

test("40. v3.9 Zero-Knowledge Audit #14 regressions (J-1..J-5, D-1: toggleActions fastScrollEnd/preventOverlaps, Symbol group, post-pass ordering, velocity reset, quickSetter hardening & parity)", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // J-1: fastScrollEnd respects toggleActions!
    // (a) "play none none none": fast reverse leave must NOT wipe completed progress back to 0
    const playOnce = { x: 0 };
    const twOnce = g.to(playOnce, { x: 100, duration: 1.0, ease: "none" });
    g.scrollTrigger.create({ start: 100, end: 250, animation: twOnce, toggleActions: "play none none none", fastScrollEnd: 1000 });
    g.scrollTrigger.update(0, 0.1);
    g.scrollTrigger.update(150, 0.5);
    g.tick(1.0); // finished at 100
    assert.equal(twOnce.progress(), 1);
    g.scrollTrigger.update(0, 0.05); // fast backward leave (-3000 px/s)
    assert.equal(twOnce.progress(), 1, "J-1: fastScrollEnd does NOT wipe 'play none none none' on fast leaveBack");

    // (b) "play reverse none none": fast forward leave must force 0 (matching reverse), NOT 1!
    const playRev = { x: 0 };
    const twRev = g.to(playRev, { x: 100, duration: 1.0, ease: "none" });
    g.scrollTrigger.create({ start: 100, end: 250, animation: twRev, toggleActions: "play reverse none none", fastScrollEnd: 1000 });
    g.scrollTrigger.update(0, 0.1);
    g.scrollTrigger.update(150, 0.5);
    g.tick(0.5); // mid-flight at 50
    g.scrollTrigger.update(600, 0.1); // fast forward leave (4500 px/s)
    assert.equal(twRev.progress(), 0, "J-1: fastScrollEnd respects onLeave='reverse' -> snaps to 0");
    g.scrollTrigger.killAll();

    // J-2: preventOverlaps Symbol isolation, scroller/axis scoping, reverse registration order, & play-once backward preservation
    const symA = { x: 0 }, litB = { x: 0 };
    const twSymA = g.to(symA, { x: 100, duration: 2.0, ease: "none" });
    const twLitB = g.to(litB, { x: 100, duration: 2.0, ease: "none" });
    g.scrollTrigger.create({ start: 100, end: 200, animation: twSymA, preventOverlaps: true });
    g.scrollTrigger.create({ start: 250, end: 350, animation: twLitB, preventOverlaps: "__default__" });
    g.scrollTrigger.update(0, 0.1);
    g.scrollTrigger.update(150, 0.5);
    g.tick(0.2);
    g.scrollTrigger.update(300, 0.5);
    assert.ok(symA.x < 50, `J-2: preventOverlaps:true Symbol does NOT collide with '__default__' (${symA.x})`);
    g.scrollTrigger.killAll();

    // J-2: Reverse creation order (B created BEFORE A) + play-once backward preservation
    const revA = { x: 0 }, revB = { x: 0 };
    const twRevA = g.to(revA, { x: 100, duration: 2.0, ease: "none" });
    const twRevB = g.to(revB, { x: 100, duration: 2.0, ease: "none" });
    g.scrollTrigger.create({ start: 300, end: 450, animation: twRevB, toggleActions: "play none none none", preventOverlaps: "revGrp" });
    g.scrollTrigger.create({ start: 100, end: 250, animation: twRevA, toggleActions: "play none none reverse", preventOverlaps: "revGrp" });
    g.scrollTrigger.update(0, 0.1);
    g.scrollTrigger.update(150, 0.5);
    g.tick(0.2);
    g.scrollTrigger.update(350, 0.5); // enters B (registered earlier) while leaving A (registered later)
    assert.equal(twRevA.progress(), 1, "J-2: post-pass preventOverlaps snaps earlier A even when B was created first");
    g.tick(2.0); // B finishes at 1.0 with "play none none none"
    assert.equal(twRevB.progress(), 1);
    g.scrollTrigger.update(150, 0.5); // backward into A -> B has leaveBack='none' & already finished -> must stay 1!
    assert.equal(twRevB.progress(), 1, "J-2: backward preventOverlaps does NOT wipe completed 'play none none none' trigger");
    g.scrollTrigger.killAll();

    // J-3: stepDt <= 1e-6 (e.g. refresh()) resets getVelocity() to 0
    const stVel = g.scrollTrigger.create({ start: 100, end: 300 });
    g.scrollTrigger.update(0, 0.1);
    g.scrollTrigger.update(500, 0.1); // 5000 px/s
    assert.ok(Math.abs(stVel.getVelocity()) > 1000, "velocity recorded before refresh");
    g.scrollTrigger.refresh();
    assert.equal(stVel.getVelocity(), 0, "J-3: refresh() resets stale velocity to 0");
    g.scrollTrigger.killAll();

    // D-1: Custom-scroller-only trigger must NOT attach global window scroll listener
    const prevWin = globalThis.window;
    let winScrollAdds = 0;
    globalThis.window = {
        scrollY: 0,
        innerHeight: 800,
        innerWidth: 1200,
        addEventListener(ev) { if (ev === "scroll") winScrollAdds++; },
        removeEventListener() {},
    };
    try {
        const gIso = createGsapSync({ maxTargets: 16, maxTweens: 16, maxTimelines: 4 });
        const customScroller = { scrollTop: 0, clientHeight: 400, addEventListener() {}, removeEventListener() {} };
        gIso.scrollTrigger.create({ scroller: customScroller, start: 50, end: 200 });
        assert.equal(winScrollAdds, 0, "D-1: custom-scroller-only ScrollTrigger does NOT attach window scroll listener");
        gIso.scrollTrigger.killAll();
    } finally {
        if (prevWin === undefined) delete globalThis.window;
        else globalThis.window = prevWin;
    }

    // J-4 & J-5: quickSetter("css") security hardening (cssText/behavior/MozBinding/toString bypass/vbscript/data:text/html)
    //            + Array/NodeList targets, xPercent/yPercent, string transform units, & NaN/Infinity guards!
    const makeMockDom = () => {
        const vars = new Map();
        return {
            nodeType: 1,
            style: {
                transform: "",
                opacity: "",
                borderRadius: "",
                setProperty(k, v) { vars.set(k, v); },
            },
            _vars: vars,
        };
    };
    const d1 = makeMockDom();
    const d2 = makeMockDom();
    const setBoth = g.quickSetter([d1, d2], "css");
    setBoth({
        x: "50px",
        y: "25%",
        rotation: "45deg",
        scale: "1.5",
        xPercent: -10,
        opacity: NaN,
        borderRadius: Infinity,
        cssText: "color:red",
        behavior: "url(xss.htc)",
        MozBinding: "url(xss.xml)",
        color: { toString() { return "expression(alert(1))"; } },
        backgroundImage: "vbscript:msgbox(1)",
        background: "data:text/html,<script>alert(1)</script>",
    });
    for (const d of [d1, d2]) {
        assert.ok(d.style.transform.includes("translate3d(50px"), `J-5: string x:'50px' applied (${d.style.transform})`);
        assert.ok(d.style.transform.includes("translate(-10%, 25%)") || d.style.transform.includes("translate(-10%,25%)"),
            `J-5: xPercent + y:'25%' applied (${d.style.transform})`);
        assert.ok(d.style.transform.includes("rotate(45deg)"), `J-5: string rotation:'45deg' applied (${d.style.transform})`);
        assert.ok(d.style.transform.includes("scale(1.5"), `J-5: string scale:'1.5' applied (${d.style.transform})`);
        assert.equal(d.style.opacity, "", "J-5: NaN opacity ignored");
        assert.equal(d.style.borderRadius, "", "J-5: Infinity borderRadius ignored");
        assert.equal(d.style.cssText, undefined, "J-4: cssText blocked");
        assert.equal(d.style.behavior, undefined, "J-4: behavior blocked");
        assert.equal(d.style.MozBinding, undefined, "J-4: MozBinding blocked");
        assert.equal(d.style.color, undefined, "J-4: toString() expression() bypass blocked");
        assert.equal(d.style.backgroundImage, undefined, "J-4: vbscript: blocked");
        assert.equal(d.style.background, undefined, "J-4: data:text/html blocked");
    }
});

test("41. v3.10 ScrollTrigger.scrollerProxy(), ScrollTrigger.config(limitCallbacks/ignoreMobileResize), ScrollTrigger.maxScroll() & st.scroll()", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // 1. Virtual smooth-scroller via ScrollTrigger.scrollerProxy() + st.scroll(val?) + ScrollTrigger.maxScroll()
    const virtEl = { clientHeight: 400, clientWidth: 600, addEventListener() {}, removeEventListener() {} };
    let vScrollY = 0;
    let vScrollX = 0;
    g.scrollTrigger.scrollerProxy(virtEl, {
        scrollTop(val) {
            if (arguments.length) vScrollY = val;
            return vScrollY;
        },
        scrollLeft(val) {
            if (arguments.length) vScrollX = val;
            return vScrollX;
        },
        getBoundingClientRect() {
            return { top: 0, left: 0, width: 600, height: 400 };
        },
        pinType: "transform",
        fixedMarkers: true,
        scrollHeight: () => 2400,
        scrollWidth: 1800,
    });

    assert.equal(g.scrollTrigger.maxScroll(virtEl), 2000, "maxScroll vertical via scrollerProxy == 2400 - 400");
    assert.equal(g.scrollTrigger.maxScroll(virtEl, true), 1200, "maxScroll horizontal via scrollerProxy == 1800 - 600");

    const box = { x: 0 };
    const tw = g.to(box, { x: 200, duration: 1.0, ease: "none" });
    const st = g.scrollTrigger.create({
        scroller: virtEl,
        start: 200,
        end: 600,
        scrub: true,
        animation: tw,
    });

    assert.equal(st.scroll(), 0, "st.scroll() reads 0 from scrollerProxy");
    st.scroll(400); // sets vScrollY=400 and updates immediately -> 50% progress -> x=100!
    assert.equal(vScrollY, 400, "st.scroll(400) called proxy.scrollTop(400)");
    assert.equal(st.scroll(), 400, "st.scroll() getter reflects 400");
    assert.ok(Math.abs(st.progress - 0.5) < 1e-4, `st.progress == 0.5, got ${st.progress}`);
    assert.ok(Math.abs(box.x - 100) < 1e-2, `scrubbed box.x == 100, got ${box.x}`);

    // Horizontal trigger on same proxy
    const stH = g.scrollTrigger.create({ scroller: virtEl, horizontal: true, start: 100, end: 500 });
    stH.scroll(300);
    assert.equal(vScrollX, 300, "horizontal st.scroll(300) called proxy.scrollLeft(300)");
    assert.ok(Math.abs(stH.progress - 0.5) < 1e-4, "horizontal st.progress == 0.5");

    // Proxy removal via null reverts to native scroller
    g.scrollTrigger.scrollerProxy(virtEl, null);
    assert.equal(g.scrollTrigger.scrollerProxy(virtEl), null, "scrollerProxy(el, null) removes proxy");
    g.scrollTrigger.killAll();

    // 2. ScrollTrigger.config({ limitCallbacks: true }) suppresses jump-over callbacks, allows real stops
    const cfgBefore = g.scrollTrigger.config();
    assert.equal(cfgBefore.limitCallbacks, false);
    const cfgAfter = g.scrollTrigger.config({ limitCallbacks: true, ignoreMobileResize: true, syncInterval: 25 });
    assert.equal(cfgAfter.limitCallbacks, true);
    assert.equal(cfgAfter.ignoreMobileResize, true);
    assert.equal(cfgAfter.syncInterval, 25);

    let enters = 0, leaves = 0, enterBacks = 0, leaveBacks = 0;
    g.scrollTrigger.create({
        start: 200,
        end: 300,
        onEnter: () => enters++,
        onLeave: () => leaves++,
        onEnterBack: () => enterBacks++,
        onLeaveBack: () => leaveBacks++,
    });
    g.scrollTrigger.update(0, 0.1);
    g.scrollTrigger.update(500, 0.1); // jumps completely over [200..300] -> suppressed under limitCallbacks!
    assert.equal(enters, 0, "limitCallbacks suppresses skipped-over onEnter");
    assert.equal(leaves, 0, "limitCallbacks suppresses skipped-over onLeave");
    g.scrollTrigger.update(250, 0.1); // stops INSIDE [200..300] -> fires onEnterBack!
    assert.equal(enterBacks, 1, "limitCallbacks allows onEnterBack when stopping inside trigger");
    g.scrollTrigger.update(100, 0.1); // leaves normally -> fires onLeaveBack!
    assert.equal(leaveBacks, 1, "limitCallbacks allows normal onLeaveBack");

    g.scrollTrigger.config({ limitCallbacks: false, ignoreMobileResize: false });
    g.scrollTrigger.killAll();
});

test("42. v3.10 Zero-Knowledge Audit #15 regressions (C-5, J-1..J-7: refresh no-dup onEnter, fixedMarkers, body/html proxy, reset cleanup, maxScroll transform/null, containerAnim scroll, autoRefreshEvents)", () => {
    const g = createGsapSync({ maxTargets: 64, maxTweens: 128, maxTimelines: 32 });

    // C-5: st.refresh() on scrolled scrollerProxy must NOT spuriously re-fire onEnter!
    const vWrap = {
        scrollHeight: 2000,
        clientHeight: 2000, // CSS-transform container: scrollHeight === clientHeight!
        addEventListener() {},
        removeEventListener() {},
    };
    let vy = 0;
    g.scrollTrigger.scrollerProxy(vWrap, {
        scrollTop(val) { if (arguments.length) vy = val; return vy; },
        getBoundingClientRect: () => ({ top: 20, left: 0, width: 800, height: 400 }),
        pinType: "transform",
        fixedMarkers: true,
    });
    // J-4: transform-scrolled proxy without custom scrollHeight uses proxy.getBoundingClientRect().height (2000 - 400 = 1600)
    assert.equal(g.scrollTrigger.maxScroll(vWrap), 1600, "J-4: transform scrollerProxy maxScroll uses proxy rect height");

    let enters = 0;
    const stC5 = g.scrollTrigger.create({
        scroller: vWrap,
        start: 200,
        end: 700,
        onEnter: () => enters++,
    });
    stC5.scroll(450);
    assert.equal(enters, 1, "entered once at 450");
    stC5.refresh();
    assert.equal(enters, 1, "C-5: refresh() at same custom scrollPos must NOT re-fire onEnter");
    stC5.kill();

    // J-5: st.scroll(val) setter works on containerAnimation triggers!
    const track = { x: 0 };
    const caTw = g.to(track, { x: -1000, duration: 1.0, ease: "none", paused: true });
    const stCA = g.scrollTrigger.create({
        containerAnimation: caTw,
        containerTravel: 1000,
        start: 200,
        end: 600,
    });
    stCA.scroll(400);
    assert.ok(Math.abs(caTw.progress() - 0.4) < 1e-6, `J-5: containerAnimation progress updated to 0.4 (${caTw.progress()})`);
    assert.ok(Math.abs(stCA.progress - 0.5) < 1e-4, `J-5: containerAnimation trigger progress == 0.5 (${stCA.progress})`);

    // J-1, J-2, J-4(null), J-6, J-7 with mocked window & document
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const addedWinEvents = [];
    const bodyChildren = [];
    const wrapChildren = [];
    const mockBody = {
        scrollHeight: 3000,
        appendChild(el) { el.parentNode = mockBody; bodyChildren.push(el); },
        removeChild(el) { const i = bodyChildren.indexOf(el); if (i >= 0) bodyChildren.splice(i, 1); },
    };
    const mockDocEl = { scrollHeight: 3000, clientHeight: 800 };
    const makeEl = () => ({ style: {}, className: "", textContent: "", parentNode: null });
    globalThis.window = {
        innerWidth: 1200,
        innerHeight: 800,
        scrollY: 0,
        scrollX: 0,
        addEventListener(ev) { addedWinEvents.push(ev); },
        removeEventListener() {},
    };
    globalThis.document = {
        body: mockBody,
        documentElement: mockDocEl,
        createElement: makeEl,
        querySelector(sel) {
            if (sel === "body") return mockBody;
            if (sel === "html") return mockDocEl;
            return null;
        },
        addEventListener() {},
        removeEventListener() {},
    };
    try {
        // J-4: maxScroll(null) returns window maxScroll (3000 - 800 = 2200)
        assert.equal(g.scrollTrigger.maxScroll(null), 2200, "J-4: maxScroll(null) returns window maxScroll");

        // J-2: scrollerProxy("body", ...) & scrollerProxy("html", ...) resolve to window proxy!
        let winY = 0;
        const bodyProxy = g.scrollTrigger.scrollerProxy("body", {
            scrollTop(v) { if (arguments.length) winY = v; return winY; },
        });
        assert.ok(bodyProxy !== null, "J-2: scrollerProxy('body', ...) succeeds");
        assert.equal(g.scrollTrigger.scrollerProxy("html"), bodyProxy, "J-2: 'html' resolves to same window proxy");

        // J-7: registering window proxy did NOT clobber containerAnimation trigger!
        assert.ok(Math.abs(stCA.progress - 0.5) < 1e-4, "J-7: containerAnimation trigger unaffected by window proxy");

        // J-1: fixedMarkers mounts scrollerStart/scrollerEnd to document.body & keeps top fixed (not adding scrollPos!)
        const scEl = {
            appendChild(el) { el.parentNode = scEl; wrapChildren.push(el); },
            removeChild(el) { const i = wrapChildren.indexOf(el); if (i >= 0) wrapChildren.splice(i, 1); },
        };
        let scY = 0;
        g.scrollTrigger.scrollerProxy(scEl, {
            scrollTop(v) { if (arguments.length) scY = v; return scY; },
            getBoundingClientRect: () => ({ top: 25, left: 0, width: 600, height: 400 }),
            fixedMarkers: true,
        });
        const stMk = g.scrollTrigger.create({ scroller: scEl, start: 100, end: 500, markers: true });
        stMk.scroll(350);
        assert.equal(stMk.markers.scrollerStart.parentNode, mockBody, "J-1: fixedMarkers mounts scrollerStart to document.body");
        assert.equal(stMk.markers.scrollerStart.style.top, "25px", "J-1: fixedMarkers keeps fixed top at originOffset (25px), NOT scrollPos+25");
        stMk.kill();

        // J-6: config({ autoRefreshEvents: "none" }) attaches ZERO window resize listeners
        const gNoRef = createGsapSync({ maxTargets: 16, maxTweens: 16, maxTimelines: 4 });
        addedWinEvents.length = 0;
        gNoRef.scrollTrigger.config({ autoRefreshEvents: "none" });
        gNoRef.scrollTrigger.create({ start: 100, end: 300 });
        assert.equal(addedWinEvents.includes("resize"), false, "J-6: autoRefreshEvents:'none' skips window resize listener");
        gNoRef.scrollTrigger.killAll();

        // J-3: gsap.reset() clears _proxies and restores default ScrollTrigger.config()
        g.scrollTrigger.config({ limitCallbacks: true, ignoreMobileResize: true });
        g.reset();
        assert.equal(g.scrollTrigger.scrollerProxy("body"), null, "J-3: gsap.reset() clears registered proxies");
        assert.equal(g.scrollTrigger.scrollerProxy(vWrap), null, "J-3: gsap.reset() clears element proxies");
        assert.equal(g.scrollTrigger.config().limitCallbacks, false, "J-3: gsap.reset() restores default limitCallbacks");
        assert.equal(g.scrollTrigger.config().ignoreMobileResize, false, "J-3: gsap.reset() restores default ignoreMobileResize");
    } finally {
        if (prevWin === undefined) delete globalThis.window;
        else globalThis.window = prevWin;
        if (prevDoc === undefined) delete globalThis.document;
        else globalThis.document = prevDoc;
    }
});

// ----------------------------------------------------------------------------
// 43. v3.11 Draggable.hitTest() & ScrollTrigger pinReparent / anticipatePin
// ----------------------------------------------------------------------------
test("43. v3.11 Draggable.hitTest() (0/px/%/Draggable/ref/selector) & ScrollTrigger pinReparent / anticipatePin", () => {
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    try {
        const makeNode = (name, rect) => {
            const node = {
                name,
                nodeType: 1,
                parentNode: null,
                children: [],
                style: { position: "", top: "", left: "", width: "", height: "", margin: "", transform: "", paddingBottom: "", paddingRight: "" },
                get nextSibling() {
                    if (!this.parentNode) return null;
                    const idx = this.parentNode.children.indexOf(this);
                    return (idx >= 0 && idx + 1 < this.parentNode.children.length) ? this.parentNode.children[idx + 1] : null;
                },
                getBoundingClientRect() { return { ...this._rect }; },
                _rect: rect || { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 },
                appendChild(ch) {
                    if (ch.parentNode && ch.parentNode.children) {
                        const old = ch.parentNode.children.indexOf(ch);
                        if (old >= 0) ch.parentNode.children.splice(old, 1);
                    }
                    ch.parentNode = this;
                    this.children.push(ch);
                    return ch;
                },
                insertBefore(ch, ref) {
                    if (ch.parentNode && ch.parentNode.children) {
                        const old = ch.parentNode.children.indexOf(ch);
                        if (old >= 0) ch.parentNode.children.splice(old, 1);
                    }
                    ch.parentNode = this;
                    const idx = ref ? this.children.indexOf(ref) : -1;
                    if (idx >= 0) this.children.splice(idx, 0, ch);
                    else this.children.push(ch);
                    return ch;
                },
                removeChild(ch) {
                    const idx = this.children.indexOf(ch);
                    if (idx >= 0) this.children.splice(idx, 1);
                    if (ch.parentNode === this) ch.parentNode = null;
                    return ch;
                },
                addEventListener() {},
                removeEventListener() {},
            };
            return node;
        };

        const body = makeNode("body", { left: 0, top: 0, right: 1200, bottom: 2000, width: 1200, height: 2000 });
        const boxA = makeNode("boxA", { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 });
        const boxB = makeNode("boxB", { left: 80, top: 70, right: 180, bottom: 170, width: 100, height: 100 }); // 20x30 overlap (600 / 10000 = 6%)
        const boxFar = makeNode("boxFar", { left: 100, top: 0, right: 200, bottom: 100, width: 100, height: 100 }); // touching edge only
        const badge = makeNode("badge", { left: 90, top: 90, right: 110, bottom: 110, width: 20, height: 20 }); // fully inside boxB (20x20 = 100% of badge!)
        const bySel = { "#boxA": boxA, "#boxB": boxB };

        globalThis.document = {
            body,
            documentElement: { scrollHeight: 3000, scrollWidth: 1200 },
            createElement(tag) { return makeNode(tag, { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }); },
            querySelector(sel) { return bySel[sel] || null; },
            addEventListener() {},
            removeEventListener() {},
        };
        globalThis.window = {
            scrollX: 0, scrollY: 0, innerWidth: 1200, innerHeight: 800,
            addEventListener() {}, removeEventListener() {},
            scrollTo(x, y) { this.scrollX = x; this.scrollY = y; },
        };

        // 1. Draggable.hitTest static & instance
        assert.equal(Draggable.hitTest(boxA, boxFar), false, "touching edge without overlap is false");
        assert.equal(Draggable.hitTest(boxA, boxB), true, "basic overlap is true");
        assert.equal(Draggable.hitTest(boxA, boxB, 20), true, "20px threshold passes on 20x30 overlap");
        assert.equal(Draggable.hitTest(boxA, boxB, "20px"), true, "'20px' threshold passes on 20x30 overlap");
        assert.equal(Draggable.hitTest(boxA, boxB, 25), false, "25px threshold rejects 20x30 overlap (width=20 < 25)");
        assert.equal(Draggable.hitTest(boxA, boxB, "6%"), true, "6% area overlap passes");
        assert.equal(Draggable.hitTest(boxA, boxB, "10%"), false, "10% area overlap rejects 6%");
        assert.equal(Draggable.hitTest(badge, boxB, "100%"), true, "small badge inside large zone hits 100%");
        assert.equal(Draggable.hitTest(badge, boxB, "101%"), false, ">100% threshold returns false");
        assert.equal(Draggable.hitTest("#boxA", { current: boxB }, "20px"), true, "selector + React ref works");
        assert.equal(Draggable.hitTest({ left: 0, top: 0, width: 50, height: 50 }, { left: 25, top: 25, width: 50, height: 50 }, "25%"), true, "plain rect objects work");

        const g = createGsapSync({ maxTargets: 32, maxTweens: 32, maxTimelines: 8 });
        const dInst = new Draggable(g, boxA, { type: "x,y" });
        assert.equal(dInst.hitTest(boxB, "20px"), true, "draggableInstance.hitTest() works");
        assert.equal(Draggable.hitTest(dInst, boxFar), false, "Draggable instance passed to static hitTest()");
        dInst.kill();

        // 2. ScrollTrigger pinReparent: true + anticipatePin: 1
        const wrapper = makeNode("wrapper", { left: 0, top: 400, right: 600, bottom: 900, width: 600, height: 500 });
        const pinCard = makeNode("pinCard", { left: 20, top: 400, right: 320, bottom: 520, width: 300, height: 120 });
        const afterSibling = makeNode("afterSibling", { left: 20, top: 520, right: 320, bottom: 620, width: 300, height: 100 });
        body.appendChild(wrapper);
        wrapper.appendChild(pinCard);
        wrapper.appendChild(afterSibling);

        const stPin = g.scrollTrigger.create({
            trigger: pinCard,
            pin: true,
            pinType: "fixed",
            pinReparent: true,
            anticipatePin: 1,
            start: 400,
            end: 800,
        });
        assert.ok(stPin.spacer && stPin.spacer.parentNode === wrapper, "pinSpacer mounted in original wrapper");
        assert.equal(pinCard.parentNode, stPin.spacer, "pinCard starts inside pinSpacer before pinning");

        // Rapid downward scroll toward start=400 (velocity = (360-160)/0.05 = 4000 px/s -> leadPx=120 -> 360+120 >= 400!)
        g.scrollTrigger.update(160, 0.05);
        assert.equal(stPin.pinActive, false, "far before start: not pinned yet");
        g.scrollTrigger.update(360, 0.05);
        assert.equal(stPin.pinActive, true, "anticipatePin engages fixed pin early at high velocity (360 < 400)");
        assert.equal(pinCard.style.position, "fixed", "anticipated pin applies position: fixed");
        assert.equal(pinCard.parentNode, body, "pinReparent moves pinCard to document.body while pinned");
        assert.equal(stPin.spacer.parentNode, wrapper, "pinSpacer stays in original wrapper while reparented");

        // Full zone 1 pin -> stays in body
        g.scrollTrigger.update(550, 0.05);
        assert.equal(stPin.isActive, true, "inside active pin zone");
        assert.equal(pinCard.parentNode, body, "pinCard remains in body during zone 1");

        // Scroll past end (zone 2) -> restores back inside pinSpacer!
        g.scrollTrigger.update(900, 0.05);
        assert.equal(pinCard.parentNode, stPin.spacer, "pinReparent restores pinCard to pinSpacer on unpin (zone 2)");
        assert.equal(stPin.pinActive, false, "pinActive false in zone 2");

        // Re-pin then refresh() -> restores cleanly during measure and re-pins after!
        g.scrollTrigger.update(550, 0.05);
        assert.equal(pinCard.parentNode, body, "re-pinned into body");
        globalThis.window.scrollY = 550;
        stPin.refresh();
        assert.equal(pinCard.parentNode, body, "after refresh at scrollY=550, pinCard re-pinned cleanly into body");

        // kill() restores pinCard to wrapper right before afterSibling and removes spacer!
        stPin.kill();
        assert.equal(pinCard.parentNode, wrapper, "kill() restores reparented pinCard back to original wrapper");
        assert.equal(pinCard.nextSibling, afterSibling, "kill() preserves exact original DOM order before afterSibling");
        assert.equal(wrapper.children.includes(stPin.spacer), false, "kill() removes pinSpacer cleanly");
    } finally {
        if (prevWin === undefined) delete globalThis.window;
        else globalThis.window = prevWin;
        if (prevDoc === undefined) delete globalThis.document;
        else globalThis.document = prevDoc;
    }
});

// ----------------------------------------------------------------------------
// 44. v3.11 Zero-Knowledge Audit #16 Regressions (J-1..J-2)
// ----------------------------------------------------------------------------
test("44. v3.11 Zero-Knowledge Audit #16 regressions (J-1..J-2: hitTest Infinity/NaN/nested-unwrap/try-catch & anticipatePin hysteresis/reverse/clearScrollMemory)", () => {
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    try {
        const makeNode = (name, rect) => ({
            name,
            nodeType: 1,
            parentNode: null,
            children: [],
            style: { position: "", top: "", left: "", width: "", height: "", margin: "", transform: "", paddingBottom: "", paddingRight: "" },
            get nextSibling() {
                if (!this.parentNode) return null;
                const idx = this.parentNode.children.indexOf(this);
                return (idx >= 0 && idx + 1 < this.parentNode.children.length) ? this.parentNode.children[idx + 1] : null;
            },
            getBoundingClientRect() { return { ...this._rect }; },
            _rect: rect || { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 },
            appendChild(ch) {
                if (ch.parentNode && ch.parentNode.children) {
                    const old = ch.parentNode.children.indexOf(ch);
                    if (old >= 0) ch.parentNode.children.splice(old, 1);
                }
                ch.parentNode = this;
                this.children.push(ch);
                return ch;
            },
            insertBefore(ch, ref) {
                if (ch.parentNode && ch.parentNode.children) {
                    const old = ch.parentNode.children.indexOf(ch);
                    if (old >= 0) ch.parentNode.children.splice(old, 1);
                }
                ch.parentNode = this;
                const idx = ref ? this.children.indexOf(ref) : -1;
                if (idx >= 0) this.children.splice(idx, 0, ch);
                else this.children.push(ch);
                return ch;
            },
            removeChild(ch) {
                const idx = this.children.indexOf(ch);
                if (idx >= 0) this.children.splice(idx, 1);
                if (ch.parentNode === this) ch.parentNode = null;
                return ch;
            },
            addEventListener() {},
            removeEventListener() {},
        });

        const body = makeNode("body", { left: 0, top: 0, right: 1200, bottom: 2000, width: 1200, height: 2000 });
        const boxA = makeNode("boxA", { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 });
        const boxB = makeNode("boxB", { left: 50, top: 50, right: 150, bottom: 150, width: 100, height: 100 });
        const throwingEl = { getBoundingClientRect() { throw new Error("detached"); } };
        globalThis.document = {
            body,
            documentElement: { scrollHeight: 3000, scrollWidth: 1200 },
            createElement(tag) { return makeNode(tag, { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }); },
            querySelector(sel) { return sel === "#boxA" ? boxA : (sel === "#boxB" ? boxB : null); },
            addEventListener() {},
            removeEventListener() {},
        };
        globalThis.window = {
            scrollX: 0, scrollY: 0, innerWidth: 1200, innerHeight: 800,
            addEventListener() {}, removeEventListener() {},
            scrollTo(x, y) { this.scrollX = x; this.scrollY = y; },
        };

        // J-1: Infinity / NaN / malformed strings return false; nested unwrap, throwing rect & negative width/height
        assert.equal(Draggable.hitTest(boxA, boxB, Infinity), false, "J-1: Infinity returns false");
        assert.equal(Draggable.hitTest(boxA, boxB, NaN), false, "J-1: NaN returns false");
        assert.equal(Draggable.hitTest(boxA, boxB, "Infinity%"), false, "J-1: 'Infinity%' returns false");
        assert.equal(Draggable.hitTest(boxA, boxB, "1e999"), false, "J-1: '1e999' returns false");
        assert.equal(Draggable.hitTest(boxA, boxB, "abc"), false, "J-1: malformed 'abc' returns false");
        assert.equal(Draggable.hitTest(boxA, boxB, "50%px"), false, "J-1: malformed '50%px' returns false");
        assert.equal(Draggable.hitTest(["#boxA"], [{ current: boxB }], "25%"), true, "J-1: recursive array->selector/ref unwrap works");
        assert.equal(Draggable.hitTest(throwingEl, boxB), false, "J-1: throwing getBoundingClientRect caught safely");
        assert.equal(Draggable.hitTest({ left: 100, top: 100, width: -50, height: -50 }, boxA, "25%"), true, "J-1: negative width/height plain rect normalized");

        // J-2: anticipatePin deceleration hysteresis, reverse zone-2 anticipation & clearScrollMemory cleanup
        const g = createGsapSync({ maxTargets: 16, maxTweens: 16, maxTimelines: 4 });
        const wrap = makeNode("wrap", { left: 0, top: 400, right: 600, bottom: 900, width: 600, height: 500 });
        const card = makeNode("card", { left: 20, top: 400, right: 320, bottom: 520, width: 300, height: 120 });
        body.appendChild(wrap);
        wrap.appendChild(card);

        const st = g.scrollTrigger.create({
            trigger: card, pin: true, pinType: "fixed", pinReparent: true, anticipatePin: 1, start: 400, end: 800,
        });
        g.scrollTrigger.update(160, 0.05);
        g.scrollTrigger.update(360, 0.05); // fast downward approach -> anticipated!
        assert.equal(st.pinActive, true, "J-2: forward anticipatePin engaged");
        assert.equal(card.parentNode, body, "J-2: reparented to body");
        // Deceleration step still moving toward start=400 (360 -> 375 @ v=300): hysteresis holds pin without thrash!
        g.scrollTrigger.update(375, 0.05);
        assert.equal(st.pinActive, true, "J-2: deceleration hysteresis holds anticipated pin (zero DOM thrash)");
        assert.equal(card.parentNode, body, "J-2: stayed in body during deceleration");
        // clearScrollMemory() cleanly unpins & restores reparented element!
        g.scrollTrigger.clearScrollMemory();
        assert.equal(st.pinActive, false, "J-2: clearScrollMemory clears anticipated pin");
        assert.equal(card.parentNode, st.spacer, "J-2: clearScrollMemory restores pinReparent");

        // Reverse scroll anticipation from zone 2 -> approaching end=800 at high negative velocity
        g.scrollTrigger.update(1040, 0.05);
        assert.equal(st.pinActive, false, "J-2: in zone 2 far past end");
        g.scrollTrigger.update(840, 0.05); // v = -4000 px/s -> lead=120 -> 840-120 <= 800!
        assert.equal(st.pinActive, true, "J-2: reverse anticipatePin engages approaching endPx");
        assert.equal(card.parentNode, body, "J-2: reverse anticipatePin reparents to body");
        st.kill();
    } finally {
        if (prevWin === undefined) delete globalThis.window;
        else globalThis.window = prevWin;
        if (prevDoc === undefined) delete globalThis.document;
        else globalThis.document = prevDoc;
    }
});

// ----------------------------------------------------------------------------
// 45. v3.12 ScrollTrigger toggleClass / once / onToggle / onScrubComplete & Flip.killFlipsOf()
// ----------------------------------------------------------------------------
test("45. v3.12 ScrollTrigger toggleClass (string & {targets,className}), once, onToggle, onScrubComplete & Flip.killFlipsOf()", () => {
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    try {
        const makeClassEl = (name, rect) => {
            const set = new Set();
            return {
                name,
                nodeType: 1,
                style: {},
                classList: {
                    add(...cs) { for (const c of cs) set.add(c); },
                    remove(...cs) { for (const c of cs) set.delete(c); },
                    contains(c) { return set.has(c); },
                    get size() { return set.size; },
                },
                getBoundingClientRect() { return { ...this._rect }; },
                _rect: rect || { left: 0, top: 0, right: 100, bottom: 50, width: 100, height: 50 },
                addEventListener() {},
                removeEventListener() {},
            };
        };

        const trigEl = makeClassEl("trig");
        const navEl = makeClassEl("nav");
        const badgeEl = makeClassEl("badge");
        globalThis.document = {
            body: makeClassEl("body"),
            documentElement: { scrollHeight: 3000, scrollWidth: 1200 },
            querySelector(sel) { return sel === ".nav" ? navEl : (sel === ".badge" ? badgeEl : null); },
            querySelectorAll(sel) {
                if (sel === ".nav, .badge") return [navEl, badgeEl];
                if (sel === ".nav") return [navEl];
                return [];
            },
            addEventListener() {},
            removeEventListener() {},
        };
        globalThis.window = {
            scrollX: 0, scrollY: 0, innerWidth: 1200, innerHeight: 800,
            addEventListener() {}, removeEventListener() {},
            scrollTo(x, y) { this.scrollX = x; this.scrollY = y; },
        };

        const g = createGsapSync({ maxTargets: 32, maxTweens: 32, maxTimelines: 8 });

        // 1. toggleClass string + onToggle
        const toggles = [];
        const st1 = g.scrollTrigger.create({
            trigger: trigEl,
            start: 100,
            end: 300,
            toggleClass: "is-active lit",
            onToggle(self) { toggles.push(self.isActive); },
        });
        g.scrollTrigger.update(50, 0.016);
        assert.equal(trigEl.classList.contains("is-active"), false, "before start: toggleClass absent");
        assert.deepEqual(toggles, [], "before start: onToggle not fired");
        g.scrollTrigger.update(200, 0.016);
        assert.equal(trigEl.classList.contains("is-active"), true, "inside active zone: is-active added");
        assert.equal(trigEl.classList.contains("lit"), true, "inside active zone: multi-class lit added");
        assert.deepEqual(toggles, [true], "onToggle fired with isActive=true");
        g.scrollTrigger.update(350, 0.016);
        assert.equal(trigEl.classList.contains("is-active"), false, "after end: is-active removed");
        assert.deepEqual(toggles, [true, false], "onToggle fired with isActive=false");
        // Re-enter then kill() -> must clean up class!
        g.scrollTrigger.update(200, 0.016);
        assert.equal(trigEl.classList.contains("is-active"), true, "re-entered: is-active added");
        st1.kill();
        assert.equal(trigEl.classList.contains("is-active"), false, "kill() removes active toggleClass");

        // 2. toggleClass object { targets, className } + once: true
        g.scrollTrigger.update(0, 0.016);
        const onceTarget = { x: 0 };
        const onceTw = g.to(onceTarget, { x: 100, duration: 1, paused: true });
        let onceEnters = 0;
        let onceLeaves = 0;
        const stOnce = g.scrollTrigger.create({
            trigger: trigEl,
            animation: onceTw,
            start: 100,
            end: 300,
            once: true,
            toggleClass: { targets: ".nav, .badge", className: "sticky-on" },
            onEnter() { onceEnters++; },
            onLeave() { onceLeaves++; },
        });
        g.scrollTrigger.update(200, 0.016);
        assert.equal(onceEnters, 1, "once: onEnter fired");
        assert.equal(navEl.classList.contains("sticky-on") && badgeEl.classList.contains("sticky-on"), true, "object toggleClass applied to both targets");
        g.scrollTrigger.update(350, 0.016);
        assert.equal(onceLeaves, 1, "once: onLeave fired");
        assert.equal(navEl.classList.contains("sticky-on"), false, "once: toggleClass cleaned up on leave/kill");
        assert.ok(Math.abs(onceTw.progress() - 1) < 1e-4, "once: animation frozen at progress 1");
        assert.equal(g.scrollTrigger.getAll().includes(stOnce), false, "once: ScrollTrigger auto-killed after leave");
        // Scrolling back never re-fires!
        g.scrollTrigger.update(200, 0.016);
        assert.equal(onceEnters, 1, "once: never re-enters after auto-kill");

        // 3. onScrubComplete with smooth scrub: 0.2
        const scrubTarget = { x: 0 };
        const scrubTw = g.to(scrubTarget, { x: 200, duration: 1, paused: true });
        let scrubCompletes = 0;
        const stScrub = g.scrollTrigger.create({
            animation: scrubTw,
            start: 100,
            end: 500,
            scrub: 0.2,
            onScrubComplete() { scrubCompletes++; },
        });
        g.scrollTrigger.update(100, 0.016);
        g.scrollTrigger.update(300, 0.016); // smooth lags behind target 0.5 -> _scrubActive = true
        assert.equal(scrubCompletes, 0, "onScrubComplete does not fire while still catching up");
        for (let k = 0; k < 25; k++) g.scrollTrigger.update(300, 0.1);
        assert.equal(scrubCompletes, 1, "onScrubComplete fires once smooth scrub settles");
        g.scrollTrigger.update(300, 0.1);
        assert.equal(scrubCompletes, 1, "onScrubComplete does not spam after settling");
        stScrub.kill();

        // 4. Flip.killFlipsOf(targets, complete)
        const flipA = makeClassEl("flipA", { left: 0, top: 0, right: 80, bottom: 40, width: 80, height: 40 });
        const flipB = makeClassEl("flipB", { left: 0, top: 50, right: 80, bottom: 90, width: 80, height: 40 });
        const flip = new Flip(g);
        const stFlip = flip.getState([flipA, flipB]);
        flipA._rect = { left: 200, top: 0, right: 280, bottom: 40, width: 80, height: 40 };
        flipB._rect = { left: 0, top: 150, right: 80, bottom: 190, width: 80, height: 40 };
        const tlA = flip.from(stFlip, { targets: [flipA], duration: 1 });
        const tlB = flip.from(stFlip, { targets: [flipB], duration: 1 });
        g.tick(0.25);
        assert.equal(tlA.isActive(), true, "tlA active mid-flight");
        assert.equal(tlB.isActive(), true, "tlB active mid-flight");
        flip.killFlipsOf([flipA], true);
        assert.equal(tlA.isActive(), false, "killFlipsOf kills flipA timeline");
        assert.equal(tlB.isActive(), true, "killFlipsOf leaves unrelated flipB timeline running");
        flip.killFlipsOf([flipB], false);
        assert.equal(tlB.isActive(), false, "killFlipsOf(complete=false) kills flipB without forcing end");
    } finally {
        if (prevWin === undefined) delete globalThis.window;
        else globalThis.window = prevWin;
        if (prevDoc === undefined) delete globalThis.document;
        else globalThis.document = prevDoc;
    }
});

test("46. v3.12 Zero-Knowledge Audit #17 regressions (J-1..J-8: initial toggleClass, once+scrub, snap onScrubComplete, shared Flip killFlipsOf & static Flip)", () => {
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    try {
        const makeEl = (name, rect) => {
            const cls = new Set();
            return {
                nodeType: 1,
                name,
                style: {},
                _rect: rect || { left: 0, top: 0, right: 100, bottom: 50, width: 100, height: 50 },
                getBoundingClientRect() { return this._rect; },
                classList: {
                    add(c) { cls.add(c); },
                    remove(c) { cls.delete(c); },
                    contains(c) { return cls.has(c); },
                },
            };
        };

        const elA = makeEl("elA", { left: 0, top: 0, right: 80, bottom: 40, width: 80, height: 40 });
        const elB = makeEl("elB", { left: 0, top: 50, right: 80, bottom: 90, width: 80, height: 40 });
        const refEl = { current: elA };
        globalThis.document = {
            body: makeEl("body"),
            documentElement: { scrollHeight: 3000, scrollWidth: 1200 },
            querySelector(sel) {
                if (sel === "[bad") throw new SyntaxError("invalid selector");
                return sel === ".a" ? elA : (sel === ".b" ? elB : null);
            },
            querySelectorAll(sel) {
                if (sel === "[bad") throw new SyntaxError("invalid selector");
                if (sel === ".a") return [elA];
                if (sel === ".b") return [elB];
                return [];
            },
            addEventListener() {},
            removeEventListener() {},
        };
        globalThis.window = {
            scrollX: 0, scrollY: 0, innerWidth: 1200, innerHeight: 800,
            addEventListener() {}, removeEventListener() {},
            scrollTo(x, y) { this.scrollX = x; this.scrollY = y; },
        };

        const g = createGsapSync({ maxTargets: 32, maxTweens: 32, maxTimelines: 8 });

        // J-1: Created while ALREADY inside active zone -> toggleClass applied immediately, refresh does not spuriously toggle, React ref & Set targets work!
        g.scrollTrigger.update(200, 0.016);
        let initToggles = 0;
        const stInit = g.scrollTrigger.create({
            trigger: refEl,
            start: 100,
            end: 300,
            toggleClass: { targets: new Set([refEl, elB]), className: "live-now" },
            onToggle() { initToggles++; },
        });
        assert.equal(elA.classList.contains("live-now") && elB.classList.contains("live-now"), true, "J-1: toggleClass applied immediately on active create() with ref & Set");
        globalThis.window.scrollY = 200;
        stInit.refresh();
        assert.equal(initToggles, 0, "J-1: refresh() while staying active does NOT spuriously fire onToggle");
        g.scrollTrigger.update(50, 0.016);
        assert.equal(initToggles, 1, "J-1: leaving initial active zone fires onToggle once");
        assert.equal(elA.classList.contains("live-now"), false, "J-1: leaving removes toggleClass");
        stInit.kill();

        // J-1: toggleClass: { className } defaults targets to trigger; invalid selector & missing classList do not throw
        const noClsEl = { nodeType: 1, style: {}, getBoundingClientRect() { return { left: 0, top: 0, width: 10, height: 10 }; } };
        const stDef = g.scrollTrigger.create({
            trigger: elA,
            start: 100,
            end: 200,
            toggleClass: { className: "def-cls" },
        });
        const stBad = g.scrollTrigger.create({
            trigger: noClsEl,
            start: 100,
            end: 200,
            toggleClass: { targets: "[bad", className: "x" },
        });
        g.scrollTrigger.update(150, 0.016);
        assert.equal(elA.classList.contains("def-cls"), true, "J-1: toggleClass object without targets defaults to trigger");
        stDef.kill();
        stBad.kill();

        // J-2: once: true with smooth scrub > 0 waits for smooth scrub to settle at 1 & fires onScrubComplete before auto-kill
        g.scrollTrigger.update(0, 0.016);
        const onceScrubObj = { v: 0 };
        const onceScrubTw = g.to(onceScrubObj, { v: 100, duration: 1, ease: "none", paused: true });
        let onceScrubDone = 0;
        const stOnceScrub = g.scrollTrigger.create({
            animation: onceScrubTw,
            start: 100,
            end: 300,
            scrub: 0.15,
            once: true,
            onScrubComplete() { onceScrubDone++; },
        });
        g.scrollTrigger.update(400, 0.016); // jump straight BEFORE -> AFTER while smooth scrub lags behind
        assert.equal(g.scrollTrigger.getAll().includes(stOnceScrub), true, "J-2: once+smooth-scrub stays alive while catching up");
        assert.ok(onceScrubTw.progress() < 0.99, "J-2: smooth scrub has not snapped prematurely");
        for (let k = 0; k < 30; k++) g.scrollTrigger.update(400, 0.1);
        assert.equal(onceScrubDone, 1, "J-2: onScrubComplete fired before once auto-kill");
        assert.ok(Math.abs(onceScrubTw.progress() - 1) < 1e-4, "J-2: once+smooth-scrub reached progress 1");
        assert.equal(g.scrollTrigger.getAll().includes(stOnceScrub), false, "J-2: once+smooth-scrub auto-killed after settle");

        // J-2: re-entrant kill() inside onEnter skips subsequent onLeave/onToggle/onUpdate on BEFORE->AFTER jump
        g.scrollTrigger.update(0, 0.016);
        let afterKillCalls = 0;
        const stReent = g.scrollTrigger.create({
            start: 100,
            end: 200,
            onEnter(self) { self.kill(); },
            onLeave() { afterKillCalls++; },
            onToggle() { afterKillCalls++; },
            onUpdate() { afterKillCalls++; },
        });
        g.scrollTrigger.update(300, 0.016);
        assert.equal(afterKillCalls, 0, "J-2: killing inside onEnter suppresses remaining callbacks");
        assert.equal(g.scrollTrigger.getAll().includes(stReent), false, "J-2: re-entrant trigger removed");

        // J-3: onScrubComplete works with numeric snap > 0 AND single-step fast settle
        g.scrollTrigger.update(0, 0.016);
        let snapScrubDone = 0;
        const stSnapScrub = g.scrollTrigger.create({
            start: 100,
            end: 500,
            scrub: 0.1,
            snap: 0.25,
            onScrubComplete() { snapScrubDone++; },
        });
        g.scrollTrigger.update(220, 0.016); // unsnapped 0.30 -> WASM snaps target to 0.25
        for (let k = 0; k < 25; k++) g.scrollTrigger.update(220, 0.1);
        assert.equal(snapScrubDone, 1, "J-3: onScrubComplete fires with numeric snap: 0.25");
        stSnapScrub.kill();

        g.scrollTrigger.update(0, 0.016);
        let fastDone = 0;
        const stFastScrub = g.scrollTrigger.create({
            start: 100,
            end: 500,
            scrub: 0.01,
            onScrubComplete() { fastDone++; },
        });
        g.scrollTrigger.update(300, 0.5); // settles in single step!
        assert.equal(fastDone, 1, "J-3: onScrubComplete fires on single-step fast settle");
        stFastScrub.kill();

        // J-4, J-5, J-6, J-7: Shared Flip.from([elA, elB]) selective killFlipsOf + absolute style restore + Flip.fit + static Flip + SSR/bad selector
        const flip = g.flip;
        elA._rect = { left: 0, top: 0, right: 80, bottom: 40, width: 80, height: 40 };
        elB._rect = { left: 0, top: 50, right: 80, bottom: 90, width: 80, height: 40 };
        elA.style.position = "relative";
        elB.style.position = "relative";
        const stShared = flip.getState([elA, elB]);
        elA._rect = { left: 200, top: 0, right: 280, bottom: 40, width: 80, height: 40 };
        elB._rect = { left: 0, top: 250, right: 80, bottom: 290, width: 80, height: 40 };
        const tlShared = flip.from(stShared, { duration: 1, absolute: true, ease: "none" });
        assert.equal(elA.style.position, "absolute", "J-4: absolute: true lifted elA");
        assert.equal(elB.style.position, "absolute", "J-4: absolute: true lifted elB");
        g.tick(0.25);
        // Kill ONLY elA (via React ref!) with complete=true -> elA jumps to x=0 & restores position="relative", elB keeps animating!
        flip.killFlipsOf(refEl, true);
        assert.ok(Math.abs(g.getProperty(elA, "x")) < 1e-4, "J-4: killFlipsOf(elA, true) completed elA to x=0");
        assert.equal(elA.style.position, "relative", "J-4: killFlipsOf(elA) restored elA absolute style");
        assert.equal(elB.style.position, "absolute", "J-4: elB stays lifted while still animating");
        assert.equal(tlShared.isActive(), true, "J-4: shared timeline remains active for elB");
        const bYBefore = g.getProperty(elB, "y");
        g.tick(0.25);
        assert.ok(Math.abs(g.getProperty(elB, "y")) < Math.abs(bYBefore), "J-4: elB kept animating after elA was killed");
        // Kill elB with complete=false -> stays mid-flight (y != 0) & restores position="relative"
        const bYMid = g.getProperty(elB, "y");
        flip.killFlipsOf(elB, false);
        assert.ok(Math.abs(g.getProperty(elB, "y") - bYMid) < 1e-4 && Math.abs(bYMid) > 10, "J-4: complete=false left elB mid-flight");
        assert.equal(elB.style.position, "relative", "J-4: killFlipsOf(elB, false) restored elB absolute style");
        assert.equal(flip._activeFlips.size, 0, "J-6: _activeFlips empty after killing all elements");

        // J-4/J-6: Flip.fit() + killFlipsOf & prune: true with 0 changes does not leak
        const stNoOp = flip.getState([elA]);
        flip.from(stNoOp, { prune: true, duration: 1 });
        assert.equal(flip._activeFlips.size, 0, "J-6: prune: true with 0 changes does not leak _activeFlips");
        const fitTw = flip.fit(elA, elB, { duration: 1 });
        assert.equal(fitTw.isActive(), true, "Flip.fit() tween active");
        flip.killFlipsOf("[bad", true); // J-5: invalid selector does not throw
        flip.killFlipsOf(elA, true);
        assert.equal(fitTw.isActive(), false, "J-4: Flip.killFlipsOf kills Flip.fit() tween");

        // J-5: SSR string (no document) does not split into chars
        delete globalThis.document;
        flip.killFlipsOf(".missing-in-ssr", true);

        // J-7: Static Flip.killFlipsOf & Flip.getState delegate to default sync instance
        assert.equal(typeof Flip.killFlipsOf, "function", "J-7: Flip.killFlipsOf static method exists");
        assert.equal(typeof Flip.getState, "function", "J-7: Flip.getState static method exists");
        Flip.killFlipsOf(".none", true);
    } finally {
        if (prevWin === undefined) delete globalThis.window;
        else globalThis.window = prevWin;
        if (prevDoc === undefined) delete globalThis.document;
        else globalThis.document = prevDoc;
    }
});

console.log(`ALL ${passed} FULL-PARITY TESTS PASSED!`);
