// GSAP-C Full Suite Entrypoint (mirrors greensock/gsap/src/all.js)
// Exports the WASM engine factory plus every plugin & utility.

import { createGsapWasm, createGsapWasmSync, GsapWasm, TimelineHandle, TweenHandle, TargetGroup, PROP, EASE } from "./gsap-wasm.js";
import { DOMBatcher } from "./dom-batcher.js";
import {
    createUtils,
    MorphSVGPlugin,
    DrawSVGPlugin,
    InertiaPlugin,
    VelocityTracker,
    Draggable,
    Flip,
    Observer,
    ScrollTriggerManager,
    ScrollSmoother,
    ScrollToPlugin,
    ScrambleTextPlugin,
    TextPlugin,
    SplitText,
    PhysicsPropsPlugin,
    CustomEase,
    CustomBounce,
    CustomWiggle,
    ExpoScaleEase,
    SlowMo,
    SteppedEase,
    RoughEase,
    PixiPlugin,
    EaselPlugin,
    CSSRulePlugin,
    MotionPathHelper,
    GSDevTools,
    CodePlugin,
    isSafeKey,
} from "./plugins.js";

const SNAPSHOT_PROPS = [
    "x", "y", "z", "scaleX", "scaleY", "rotation", "rotationX", "rotationY",
    "skewX", "skewY", "opacity", "width", "height", "colorR", "colorG", "colorB",
];

function resolveSvgPathString(spec) {
    if (!spec) return "";
    if (typeof spec === "string") {
        const s = spec.trim();
        if (/^[Mm]\s*-?\d/.test(s)) return s;
        if (typeof document !== "undefined") {
            try {
                const el = document.querySelector(s);
                if (el && typeof el.getAttribute === "function") return el.getAttribute("d") || "";
            } catch { /* ignore invalid selector */ }
        }
        return s;
    }
    if (typeof spec === "object" && typeof spec.getAttribute === "function") {
        return spec.getAttribute("d") || "";
    }
    return "";
}

function pointsToCubicSegments(pts) {
    if (!Array.isArray(pts) || pts.length < 2) return null;
    const segs = [];
    for (let i = 0; i < pts.length - 1 && segs.length < 32; i++) {
        const p0 = pts[Math.max(0, i - 1)];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[Math.min(pts.length - 1, i + 2)];
        const x1 = +p1.x || 0, y1 = +p1.y || 0;
        const x2 = +p2.x || 0, y2 = +p2.y || 0;
        const x0 = +p0.x || 0, y0 = +p0.y || 0;
        const x3 = +p3.x || 0, y3 = +p3.y || 0;
        // Catmull-Rom to cubic Bezier conversion
        const c1x = x1 + (x2 - x0) / 6;
        const c1y = y1 + (y2 - y0) / 6;
        const c2x = x2 - (x3 - x1) / 6;
        const c2y = y2 - (y3 - y1) / 6;
        segs.push([x1, y1, c1x, c1y, c2x, c2y, x2, y2]);
    }
    return segs.length > 0 ? segs : null;
}

function attachFullPlugins(gsap) {
    gsap.utils = createUtils(gsap);
    gsap.morphSVG = new MorphSVGPlugin(gsap);
    gsap.drawSVG = new DrawSVGPlugin(gsap);
    gsap.inertia = new InertiaPlugin(gsap);
    gsap.scrollTrigger = new ScrollTriggerManager(gsap);
    gsap.Observer = Observer;
    gsap.scrollTrigger._observerCreate = (vars) => Observer.create(vars);
    gsap.scrollTo = new ScrollToPlugin(gsap);
    gsap.flip = new Flip(gsap);
    gsap.scrambleText = new ScrambleTextPlugin(gsap);
    gsap.text = new TextPlugin(gsap);
    gsap.code = new CodePlugin(gsap);
    gsap.physicsProps = new PhysicsPropsPlugin(gsap);
    gsap.customEase = new CustomEase(gsap);
    gsap.customBounce = new CustomBounce(gsap);
    gsap.customWiggle = new CustomWiggle(gsap);
    gsap.expoScale = new ExpoScaleEase(gsap);
    gsap.slowMo = new SlowMo(gsap);
    gsap.steppedEase = new SteppedEase(gsap);
    gsap.roughEase = new RoughEase(gsap);
    gsap.pixi = new PixiPlugin(gsap);
    gsap.easel = new EaselPlugin(gsap);

    // Inline GSAP plugin syntax inside gsap.to / from / fromTo / set / tl.*
    // Supports morphSVG, drawSVG, text, scrambleText, motionPath (SVG/selector/points), inertia, scrollTo, code.
    gsap._inlinePluginHook = (h, target, tid, fromVars, vars, modeFlags, extraFlags, immediateApplyZero) => {
        const updaters = [];
        const isFrom = (modeFlags & (1 << 3)) !== 0;
        const isFromTo = (modeFlags & (1 << 4)) !== 0;
        const immRender = (extraFlags & (1 << 13)) !== 0;

        // 1. Inline morphSVG: "#star" | "M..." | { shape: ..., autoAlign: true }
        if (vars.morphSVG && typeof vars.morphSVG !== "number") {
            const cfg = typeof vars.morphSVG === "object" && !("getAttribute" in vars.morphSVG)
                ? vars.morphSVG
                : { shape: vars.morphSVG };
            const fromD = (isFromTo && fromVars && fromVars.morphSVG)
                ? resolveSvgPathString(typeof fromVars.morphSVG === "object" && !("getAttribute" in fromVars.morphSVG) ? fromVars.morphSVG.shape : fromVars.morphSVG)
                : (target && typeof target.getAttribute === "function" ? (target.getAttribute("d") || "") : "");
            const toD = resolveSvgPathString(cfg.shape);
            if (fromD && toD && target && typeof target.setAttribute === "function") {
                const startPath = isFrom ? toD : fromD;
                const endPath = isFrom ? fromD : toD;
                const mh = gsap.morphSVG.create(startPath, endPath, { autoAlign: cfg.autoAlign !== false });
                const apply = (r) => target.setAttribute("d", mh.toPathString(r));
                if (immediateApplyZero) apply(1);
                else if (immRender) apply(0);
                updaters.push(apply);
            }
        }

        // 2. Inline drawSVG: "0% 100%" | "20% 80%" | true | false | 0
        if (vars.drawSVG !== undefined) {
            const len = (target && typeof target.getTotalLength === "function")
                ? target.getTotalLength()
                : (Number.isFinite(+vars.drawSVGTotalLength) ? +vars.drawSVGTotalLength : 100);
            const curRange = (isFromTo && fromVars && fromVars.drawSVG !== undefined)
                ? DrawSVGPlugin.parseRange(fromVars.drawSVG, len)
                : [0, 1];
            const toRange = DrawSVGPlugin.parseRange(vars.drawSVG, len);
            const s0 = isFrom ? toRange[0] : curRange[0];
            const e0 = isFrom ? toRange[1] : curRange[1];
            const s1 = isFrom ? curRange[0] : toRange[0];
            const e1 = isFrom ? curRange[1] : toRange[1];
            const apply = (r) => {
                const cs = s0 + (s1 - s0) * r;
                const ce = e0 + (e1 - e0) * r;
                const { dashLength, gapLength, dashOffset } = gsap.drawSVG.compute(len, cs, ce);
                if (target && target.style) {
                    target.style.strokeDasharray = `${dashLength.toFixed(2)}px ${gapLength.toFixed(2)}px`;
                    target.style.strokeDashoffset = `${dashOffset.toFixed(2)}px`;
                }
            };
            if (immediateApplyZero) apply(1);
            else if (immRender) apply(0);
            updaters.push(apply);
        }

        // 3. Inline text: "New Text" | { value: "New Text", delimiter: " " }
        if (vars.text !== undefined) {
            const cfg = typeof vars.text === "object" && vars.text !== null ? vars.text : { value: String(vars.text) };
            const delimiter = cfg.delimiter || "";
            const orig = (target && typeof target.textContent === "string") ? target.textContent : "";
            const dest = String(cfg.value ?? "");
            const fromStr = isFrom ? dest : ((isFromTo && fromVars && fromVars.text !== undefined)
                ? String(typeof fromVars.text === "object" ? fromVars.text.value : fromVars.text) : orig);
            const toStr = isFrom ? orig : dest;
            const fromParts = delimiter ? fromStr.split(delimiter) : Array.from(fromStr);
            const toParts = delimiter ? toStr.split(delimiter) : Array.from(toStr);
            const maxLen = Math.max(fromParts.length, toParts.length);
            const apply = (r) => {
                const cut = Math.max(0, Math.min(maxLen, Math.round(r * maxLen)));
                const merged = toParts.slice(0, cut).concat(fromParts.slice(cut));
                if (target && "textContent" in target) target.textContent = merged.join(delimiter);
            };
            if (immediateApplyZero) apply(1);
            else if (immRender) apply(0);
            updaters.push(apply);
        }

        // 4. Inline scrambleText: "VERIFIED" | { text: "VERIFIED", chars: "01", revealDelay: 0.2 }
        if (vars.scrambleText !== undefined) {
            const cfg = typeof vars.scrambleText === "object" && vars.scrambleText !== null
                ? vars.scrambleText
                : { text: String(vars.scrambleText) };
            const dest = String(cfg.text ?? "");
            const opts = {
                revealDelay: cfg.revealDelay || 0,
                chars: cfg.chars || "default",
                rightToLeft: !!cfg.rightToLeft,
                seed: cfg.seed ?? 42,
            };
            const apply = (r) => {
                const s = gsap.scrambleText.compute(dest, r, opts);
                if (target && "textContent" in target) target.textContent = s;
            };
            if (immediateApplyZero) apply(1);
            else if (immRender) apply(0);
            updaters.push(apply);
        }

        // 5. Inline motionPath: "M..." | "#orbit" | [{x,y}, ...] | { path: ..., autoRotate: true }
        if (vars.motionPath && typeof vars.motionPath !== "number" && typeof vars.motionPath.pathId !== "number") {
            const mp = vars.motionPath;
            const pathSpec = (typeof mp === "object" && !Array.isArray(mp) && !("getAttribute" in mp))
                ? mp.path
                : mp;
            const arSpec = (typeof mp === "object" && !Array.isArray(mp)) ? mp.autoRotate : false;
            const autoRotate = (arSpec === true || typeof arSpec === "number") ? 1 : 0;
            const arOffset = typeof arSpec === "number" && Number.isFinite(arSpec) ? arSpec : 0;

            let segs = null;
            if (Array.isArray(pathSpec)) {
                if (pathSpec.length > 0 && Array.isArray(pathSpec[0])) segs = pathSpec;
                else segs = pointsToCubicSegments(pathSpec);
            } else {
                const dStr = resolveSvgPathString(pathSpec);
                if (dStr) {
                    const mh = gsap.morphSVG.create(dStr, dStr, { autoAlign: false });
                    const flat = mh.eval(0);
                    const nSeg = Math.min(32, mh.segCount);
                    segs = [];
                    for (let si = 0; si < nSeg; si++) {
                        const base = si * 8;
                        segs.push([
                            flat[base], flat[base + 1], flat[base + 2], flat[base + 3],
                            flat[base + 4], flat[base + 5], flat[base + 6], flat[base + 7],
                        ]);
                    }
                }
            }
            if (segs && segs.length > 0) {
                const pathId = gsap.registerMotionPath(segs);
                if (pathId > 0) {
                    gsap._w.wasm_tween_attach_motionpath_ex(h, pathId, autoRotate, arOffset);
                }
            }
        }

        // 6. Inline inertia: { x: { velocity, min, max, resistance, snap }, y: { ... } }
        if (vars.inertia && typeof vars.inertia === "object") {
            const plans = [];
            for (const key of Object.keys(vars.inertia)) {
                if (!isSafeKey(key)) continue;
                const spec = vars.inertia[key];
                const isProp = Object.hasOwn(PROP, key);
                const cur = isProp
                    ? gsap._ch[PROP[key]][tid]
                    : (target && typeof target[key] === "number" ? target[key] : 0);
                const vel = typeof spec === "number" ? spec : (+spec.velocity || 0);
                const hasBounds = typeof spec === "object" && (spec.min !== undefined || spec.max !== undefined);
                const plan = gsap.inertia.plan({
                    start: cur,
                    velocity: vel,
                    resistance: (typeof spec === "object" && spec.resistance) || 1000,
                    min: (typeof spec === "object" && spec.min !== undefined) ? +spec.min : -1e9,
                    max: (typeof spec === "object" && spec.max !== undefined) ? +spec.max : 1e9,
                    hasBounds,
                    minDuration: (typeof spec === "object" && spec.minDuration) || 0.2,
                    maxDuration: (typeof spec === "object" && spec.maxDuration) || 2.0,
                    snap: (typeof spec === "object" && spec.snap) || 0,
                });
                plans.push({ key, isProp, pid: isProp ? PROP[key] : -1, plan });
            }
            if (plans.length > 0) {
                const isDom = target && typeof target.nodeType === "number" && target.style !== undefined;
                const apply = (_r, p) => {
                    for (let pi = 0; pi < plans.length; pi++) {
                        const it = plans[pi];
                        const val = it.plan.eval(p * it.plan.duration);
                        if (it.isProp) {
                            gsap._w.wasm_target_set(tid, it.pid, val);
                            if (!isDom) target[it.key] = val;
                        } else if (target && typeof target === "object") {
                            target[it.key] = val;
                        }
                    }
                    if (isDom) gsap._syncDirty(false, true, true);
                };
                if (immediateApplyZero) apply(1, 1);
                updaters.push(apply);
            }
        }

        // 7. Inline scrollTo: 400 | "#section" | { y: ..., x: ..., offsetY: 60, offsetX: 0 }
        if (vars.scrollTo !== undefined) {
            const sc = target || (typeof window !== "undefined" ? window : { scrollX: 0, scrollY: 0 });
            const curX = sc.scrollX ?? sc.scrollLeft ?? 0;
            const curY = sc.scrollY ?? sc.scrollTop ?? 0;
            const cfg = (typeof vars.scrollTo === "object" && vars.scrollTo !== null)
                ? vars.scrollTo
                : { y: vars.scrollTo };
            const resolveCoord = (val, isX) => {
                if (val === undefined) return null;
                if (typeof val === "number") return Number.isFinite(val) ? val : null;
                if (typeof val === "string") {
                    if (val === "max") {
                        if (typeof document !== "undefined" && sc === window) {
                            return isX
                                ? Math.max(0, document.documentElement.scrollWidth - window.innerWidth)
                                : Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
                        }
                        return isX ? Math.max(0, (sc.scrollWidth || 0) - (sc.clientWidth || 0))
                            : Math.max(0, (sc.scrollHeight || 0) - (sc.clientHeight || 0));
                    }
                    if (typeof document !== "undefined") {
                        try {
                            const el = document.querySelector(val);
                            if (el && typeof el.getBoundingClientRect === "function") {
                                const r = el.getBoundingClientRect();
                                return isX ? r.left + curX : r.top + curY;
                            }
                        } catch { /* ignore */ }
                    }
                    const n = parseFloat(val);
                    return Number.isFinite(n) ? n : null;
                }
                return null;
            };
            const destX = resolveCoord(cfg.x, true);
            const destY = resolveCoord(cfg.y, false);
            const offX = cfg.offsetX || 0;
            const offY = cfg.offsetY || 0;
            const apply = (r) => {
                const nx = destX !== null ? curX + (destX - offX - curX) * r : curX;
                const ny = destY !== null ? curY + (destY - offY - curY) * r : curY;
                if (typeof sc.scrollTo === "function") sc.scrollTo(nx, ny);
                else {
                    if (destX !== null) sc.scrollLeft = nx;
                    if (destY !== null) sc.scrollTop = ny;
                }
            };
            if (immediateApplyZero) apply(1);
            updaters.push(apply);
        }

        // 8. Inline code: "const x = 1;" | { text: ..., lang: "js", cursor: true }
        if (vars.code !== undefined) {
            const cfg = (typeof vars.code === "object" && vars.code !== null)
                ? vars.code
                : { text: String(vars.code) };
            const src = String(cfg.text ?? "");
            const lang = cfg.lang || "js";
            const total = src.length;
            let lastCount = -1;
            const apply = (r) => {
                const count = Math.max(0, Math.min(total, Math.round(r * total)));
                if (count !== lastCount) {
                    lastCount = count;
                    gsap.code.highlight(target, src, {
                        lang,
                        lineNumbers: cfg.lineNumbers !== false,
                        highlightLines: cfg.highlightLines || [],
                        dimOpacity: cfg.dimOpacity ?? 0.38,
                        maxChars: count,
                        showCursor: (cfg.cursor !== false) && count < total,
                    });
                }
            };
            if (immediateApplyZero) apply(1);
            else if (immRender) apply(0);
            updaters.push(apply);
        }

        return updaters;
    };

    // gsap.quickSetter(target, prop, unit?) — immediately syncs WASM + JS/DOM target (supports single prop OR multi-prop "css" mode!)
    const UNSAFE_CSS_RE = /expression\s*\(|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html/i;
    const BLOCKED_CSS_KEYS = new Set(["cssText", "behavior", "MozBinding", "-moz-binding", "webkitBinding", "parentRule", "length"]);
    const NUM_UNIT_RE = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*([a-z%]*)\s*$/i;
    gsap.quickSetter = (target, prop, unit = "") => {
        if (prop === "css") {
            let list = [];
            if (typeof target === "string") {
                if (typeof document !== "undefined") {
                    try { list = Array.from(document.querySelectorAll(target)); } catch { list = []; }
                }
            } else if (Array.isArray(target)) {
                list = target;
            } else if (target && typeof target === "object" && typeof target.length === "number" &&
                       !target.nodeType && target !== (typeof window !== "undefined" ? window : null)) {
                list = Array.from(target);
            } else if (target && typeof target === "object") {
                list = [target];
            }
            const resolved = [];
            for (let i = 0; i < list.length; i++) {
                const el = list[i];
                if (!el || typeof el !== "object") continue;
                const isDomTarget = typeof el.nodeType === "number" && el.style !== undefined;
                resolved.push({ el, isDomTarget, tid: gsap._ensureTarget(el) });
            }
            if (resolved.length === 0) return () => {};
            const UNIT_PX_KEYS = new Set(["top", "left", "right", "bottom", "borderRadius", "fontSize", "padding", "margin"]);
            const PX_WASM_KEYS = new Set(["x", "y", "z", "width", "height"]);
            const DEG_WASM_KEYS = new Set(["rotation", "rotationX", "rotationY", "skewX", "skewY"]);
            return (vars) => {
                if (!vars || typeof vars !== "object") return;
                let touchedWasm = false;
                const ensureWasm = () => {
                    if (!touchedWasm) {
                        gsap._ensureViews();
                        gsap._ensureTrackDirty(1);
                        touchedWasm = true;
                    }
                };
                const keys = Object.keys(vars);
                for (let i = 0; i < keys.length; i++) {
                    const k = keys[i];
                    const isVar = k.startsWith("--");
                    if (BLOCKED_CSS_KEYS.has(k) || (!isVar && !isSafeKey(k))) continue;
                    const v = vars[k];
                    if (v === undefined || v === null || typeof v === "symbol") continue;
                    if (typeof v === "number" && !Number.isFinite(v)) continue;
                    const strVal = typeof v === "string" ? v : String(v);
                    if (UNSAFE_CSS_RE.test(strVal)) continue;

                    const isNum = typeof v === "number";
                    const isXY = k === "x" || k === "y";
                    const isPctKey = k === "xPercent" || k === "yPercent";
                    const isScaleKey = k === "scale";
                    const isWasmKey = Object.hasOwn(PROP, k);

                    for (let j = 0; j < resolved.length; j++) {
                        const { el, isDomTarget, tid } = resolved[j];
                        if (isPctKey) {
                            const num = isNum ? v : parseFloat(strVal);
                            if (!Number.isFinite(num)) continue;
                            if (isDomTarget) {
                                gsap._ensureViews();
                                gsap._domBatcher._ensureCache(gsap._channels, gsap._maxTargets);
                                gsap._domBatcher.setPercent(tid, k === "yPercent", num);
                            } else {
                                el[k] = num;
                            }
                            continue;
                        }
                        if (isScaleKey) {
                            let num = NaN;
                            if (isNum) num = v;
                            else {
                                const m = NUM_UNIT_RE.exec(strVal);
                                if (m && m[2] === "") num = parseFloat(m[1]);
                            }
                            if (Number.isFinite(num)) {
                                ensureWasm();
                                gsap._w.wasm_target_set(tid, PROP.scaleX, num);
                                gsap._w.wasm_target_set(tid, PROP.scaleY, num);
                                if (!isDomTarget) el.scale = num;
                            }
                            continue;
                        }
                        if (isWasmKey) {
                            if (isNum) {
                                ensureWasm();
                                gsap._w.wasm_target_set(tid, PROP[k], v);
                                if (!isDomTarget) el[k] = v;
                                continue;
                            }
                            const m = NUM_UNIT_RE.exec(strVal);
                            if (m) {
                                const num = parseFloat(m[1]);
                                const u = m[2].toLowerCase();
                                if (Number.isFinite(num)) {
                                    const defU = PX_WASM_KEYS.has(k) ? "px" : (DEG_WASM_KEYS.has(k) ? "deg" : "");
                                    if (isXY && isDomTarget && u && u !== "px") {
                                        gsap._ensureViews();
                                        gsap._domBatcher._ensureCache(gsap._channels, gsap._maxTargets);
                                        if (u === "%") gsap._domBatcher.setPercent(tid, k === "y", num);
                                        else gsap._domBatcher.setUnitTranslate(tid, k === "y", strVal);
                                        continue;
                                    }
                                    if (u === "" || u === defU) {
                                        ensureWasm();
                                        gsap._w.wasm_target_set(tid, PROP[k], num);
                                        if (!isDomTarget) el[k] = num;
                                        continue;
                                    }
                                }
                            } else if (isXY && isDomTarget) {
                                gsap._ensureViews();
                                gsap._domBatcher._ensureCache(gsap._channels, gsap._maxTargets);
                                gsap._domBatcher.setUnitTranslate(tid, k === "y", strVal);
                                continue;
                            }
                        }
                        if (isDomTarget) {
                            if (isVar) {
                                el.style.setProperty(k, strVal);
                            } else if (isNum && UNIT_PX_KEYS.has(k)) {
                                el.style[k] = `${v}px`;
                            } else {
                                el.style[k] = strVal;
                            }
                        } else {
                            el[k] = v;
                        }
                    }
                }
                if (touchedWasm) {
                    gsap._syncDirty(true, true, true);
                }
            };
        }
        if (typeof target === "string" && typeof document !== "undefined") {
            try { target = document.querySelector(target); } catch { target = null; }
        }
        const isCssVar = typeof prop === "string" && prop.startsWith("--");
        const hasProp = typeof prop === "string" && Object.hasOwn(PROP, prop);
        const isScale = prop === "scale";
        if (!isCssVar && (BLOCKED_CSS_KEYS.has(prop) || !isSafeKey(prop))) {
            throw new Error(`Unknown or unsafe property: ${prop}`);
        }
        if (!target || typeof target !== "object") {
            return () => {};
        }
        const isDom = typeof target.nodeType === "number" && target.style !== undefined;
        const unitStr = typeof unit === "string" ? unit : "";
        const isObj = !isDom;
        const pid = hasProp ? PROP[prop] : -1;
        const isTransformProp = isScale || (pid >= 0 && pid <= 9);
        const isXY = prop === "x" || prop === "y";
        const defaultDomUnit = (prop === "x" || prop === "y" || prop === "z" || prop === "width" || prop === "height")
            ? "px"
            : ((prop === "rotation" || prop === "rotationX" || prop === "rotationY" || prop === "skewX" || prop === "skewY") ? "deg" : "");
        const useWasmDom = isDom && (hasProp || isScale) && (unitStr === "" || unitStr === defaultDomUnit);
        const useDomBatcherUnit = isDom && isXY && unitStr !== "" && unitStr !== "px";
        const tid = (useWasmDom || useDomBatcherUnit || (isDom && isTransformProp) || (isObj && (hasProp || isScale) && unitStr === ""))
            ? gsap._ensureTarget(target)
            : -1;

        const applyWasmNumber = (n) => {
            if (tid < 0) return;
            gsap._ensureViews();
            gsap._ensureTrackDirty(1);
            if (isScale) {
                gsap._w.wasm_target_set(tid, PROP.scaleX, n);
                gsap._w.wasm_target_set(tid, PROP.scaleY, n);
            } else if (pid >= 0) {
                gsap._w.wasm_target_set(tid, pid, n);
            }
            gsap._syncDirty(true, true, true);
        };

        const applyDomUnitTranslate = (n, u) => {
            if (tid < 0) return;
            gsap._ensureViews();
            gsap._domBatcher._ensureCache(gsap._channels, gsap._maxTargets);
            if (u === "%") {
                gsap._domBatcher.setPercent(tid, prop === "y", n);
            } else {
                gsap._domBatcher.setUnitTranslate(tid, prop === "y", `${n}${u}`);
            }
        };

        return (val) => {
            if (typeof val === "string") {
                if (isDom) {
                    if (UNSAFE_CSS_RE.test(val)) return;
                    if (isCssVar) {
                        target.style.setProperty(prop, val);
                        return;
                    }
                    if (isTransformProp) {
                        const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*([a-z%]*)\s*$/i.exec(val);
                        if (m) {
                            const num = parseFloat(m[1]);
                            const u = m[2] || unitStr;
                            if (Number.isFinite(num)) {
                                if (isXY && u && u !== "px") {
                                    applyDomUnitTranslate(num, u);
                                } else {
                                    applyWasmNumber(num);
                                }
                                return;
                            }
                        }
                        if (isXY) {
                            gsap._ensureViews();
                            gsap._domBatcher._ensureCache(gsap._channels, gsap._maxTargets);
                            gsap._domBatcher.setUnitTranslate(tid, prop === "y", val);
                            return;
                        }
                        return;
                    }
                    target.style[prop] = val;
                    return;
                }
                if (isObj) {
                    target[prop] = val;
                    return;
                }
            }
            const n = +val;
            if (!Number.isFinite(n)) return;
            if (useDomBatcherUnit) {
                applyDomUnitTranslate(n, unitStr);
                return;
            }
            if (useWasmDom || (isDom && isTransformProp)) {
                applyWasmNumber(n);
                return;
            }
            if (isDom) {
                const formatted = unitStr ? `${n}${unitStr}` : String(n);
                if (isCssVar) target.style.setProperty(prop, formatted);
                else target.style[prop] = formatted;
                return;
            }
            if (isObj) {
                if (unitStr) {
                    target[prop] = `${n}${unitStr}`;
                } else if (tid >= 0 && (pid >= 0 || isScale)) {
                    applyWasmNumber(n);
                    target[prop] = n;
                    if (isScale) { target.scaleX = n; target.scaleY = n; }
                } else {
                    target[prop] = n;
                }
            }
        };
    };

    const DOM_STYLE_KEYS = ["transform", "opacity", "width", "height", "color", "backgroundColor"];

    // gsap.context(fn, scope) — tracks ALL animations, snapshots target values & DOM inline styles, runs cleanup functions!
    gsap.context = (fn, scope) => {
        const created = [];
        const cleanups = [];
        const snapshots = new Map();

        const snapshotTargets = (list) => {
            if (!Array.isArray(list)) return;
            for (const t of list) {
                if (!t || typeof t !== "object" || snapshots.has(t)) continue;
                const isDom = typeof t.nodeType === "number" && t.style !== undefined;
                if (isDom) {
                    const styles = Object.create(null);
                    for (const sk of DOM_STYLE_KEYS) {
                        styles[sk] = t.style[sk] ?? "";
                    }
                    const tid = gsap._targetMap.get(t);
                    const wasmVals = Object.create(null);
                    if (tid !== undefined) {
                        gsap._ensureViews();
                        for (const k of SNAPSHOT_PROPS) {
                            wasmVals[k] = gsap._ch[PROP[k]][tid];
                        }
                    }
                    snapshots.set(t, { isDom: true, styles, wasmVals });
                } else {
                    const snap = Object.create(null);
                    for (const k of Object.keys(t)) {
                        if (typeof t[k] === "number" && Number.isFinite(t[k])) {
                            snap[k] = t[k];
                        }
                    }
                    for (const k of SNAPSHOT_PROPS) {
                        if (!(k in snap) && typeof t[k] === "number" && Number.isFinite(t[k])) {
                            snap[k] = t[k];
                        }
                    }
                    snapshots.set(t, { isDom: false, props: snap });
                }
            }
        };

        const killOnly = () => {
            const handles = created.splice(0, created.length);
            for (const h of handles) {
                if (h && typeof h.kill === "function") h.kill();
                if (h && h.scrollTrigger && typeof h.scrollTrigger.kill === "function") h.scrollTrigger.kill();
            }
            const fns = cleanups.splice(0, cleanups.length);
            for (const fnClean of fns) {
                try { fnClean(); } catch { /* ignore user cleanup errors */ }
            }
        };

        const ctx = {
            selector: gsap.utils.selector(scope),
            _snapshot(targets) {
                snapshotTargets(targets);
            },
            _snapshotCssProp(target, prop) {
                if (!target || typeof target !== "object" || !target.style) return;
                if (!snapshots.has(target)) snapshotTargets([target]);
                const info = snapshots.get(target);
                if (!info || !info.isDom) return;
                if (!info.extraCss) info.extraCss = Object.create(null);
                if (!(prop in info.extraCss)) {
                    info.extraCss[prop] = prop.startsWith("--") && typeof target.style.getPropertyValue === "function"
                        ? target.style.getPropertyValue(prop)
                        : (target.style[prop] ?? "");
                }
            },
            _track(handle, targets) {
                if (handle) created.push(handle);
                snapshotTargets(targets);
            },
            add(nameOrCb, maybeCb) {
                if (typeof nameOrCb === "string" && typeof maybeCb === "function") {
                    if (!isSafeKey(nameOrCb)) throw new Error("Unsafe context method name");
                    ctx[nameOrCb] = (...args) => {
                        const prev = gsap._activeContext;
                        gsap._activeContext = ctx;
                        try {
                            const ret = maybeCb(...args);
                            if (typeof ret === "function") cleanups.push(ret);
                            return ret;
                        } finally {
                            gsap._activeContext = prev;
                        }
                    };
                    return ctx[nameOrCb];
                }
                const cb = nameOrCb;
                if (typeof cb !== "function") return;
                const prev = gsap._activeContext;
                gsap._activeContext = ctx;
                try {
                    const ret = cb(ctx);
                    if (typeof ret === "function") cleanups.push(ret);
                } finally {
                    gsap._activeContext = prev;
                }
            },
            kill() {
                killOnly();
                snapshots.clear();
            },
            revert() {
                killOnly();
                gsap._ensureViews();
                gsap._ensureTrackDirty(1);
                // Restore snapshotted target properties & DOM inline styles
                for (const [target, info] of snapshots.entries()) {
                    const tid = gsap._targetMap.get(target);
                    if (info.isDom) {
                        if (tid !== undefined) {
                            for (const k of Object.keys(info.wasmVals)) {
                                gsap._w.wasm_target_set(tid, PROP[k], info.wasmVals[k]);
                            }
                            if (gsap._domBatcher && tid < gsap._domBatcher.touchedMask.length) {
                                gsap._domBatcher.touchedMask[tid] = 0;
                                gsap._domBatcher.hasPct[tid] = 0;
                                gsap._domBatcher.xPct[tid] = 0;
                                gsap._domBatcher.yPct[tid] = 0;
                            }
                        }
                        for (const sk of DOM_STYLE_KEYS) {
                            target.style[sk] = info.styles[sk];
                        }
                        if (info.extraCss) {
                            for (const ck of Object.keys(info.extraCss)) {
                                if (ck.startsWith("--") && typeof target.style.setProperty === "function") {
                                    if (info.extraCss[ck]) target.style.setProperty(ck, info.extraCss[ck]);
                                    else if (typeof target.style.removeProperty === "function") target.style.removeProperty(ck);
                                } else {
                                    target.style[ck] = info.extraCss[ck];
                                }
                            }
                        }
                    } else {
                        for (const k of Object.keys(info.props)) {
                            target[k] = info.props[k];
                            if (tid !== undefined && Object.hasOwn(PROP, k)) {
                                gsap._w.wasm_target_set(tid, PROP[k], info.props[k]);
                            }
                        }
                    }
                }
                gsap._w.wasm_clear_frame_buffers();
                snapshots.clear();
            },
        };
        if (typeof fn === "function") ctx.add(fn);
        return ctx;
    };

    // gsap.matchMedia() + gsap.matchMediaRefresh() — supports single query & conditions-object + live refresh!
    const activeMatchMedias = new Set();
    gsap.matchMedia = () => {
        const entries = [];
        let active = true;
        const mm = {
            add(queryOrConditions, cb, scope) {
                if (typeof cb !== "function") return mm;
                const isStr = typeof queryOrConditions === "string" && queryOrConditions.length > 0;
                const isObj = !isStr && queryOrConditions !== null && typeof queryOrConditions === "object" && !Array.isArray(queryOrConditions);
                if (!isStr && !isObj) return mm;
                active = true;
                activeMatchMedias.add(mm);
                const entry = { ctx: null, mqls: [], listener: null, evaluate: null };
                const evaluate = () => {
                    if (!active || !entries.includes(entry)) return;
                    const prevCtx = entry.ctx;
                    entry.ctx = null;
                    if (prevCtx) {
                        prevCtx.revert();
                        if (gsap.scrollTrigger && typeof gsap.scrollTrigger.revertSavedStyles === "function") {
                            gsap.scrollTrigger.revertSavedStyles();
                        }
                    }
                    if (!active || !entries.includes(entry)) return;
                    if (isStr) {
                        const mql = typeof window !== "undefined" && typeof window.matchMedia === "function"
                            ? window.matchMedia(queryOrConditions)
                            : null;
                        const matches = mql ? Boolean(mql.matches) : true;
                        if (matches) {
                            const nextCtx = gsap.context((c) => {
                                c.conditions = { matches };
                                return cb(c);
                            }, scope);
                            if (!active || !entries.includes(entry)) {
                                nextCtx.revert();
                                return;
                            }
                            entry.ctx = nextCtx;
                        }
                    } else {
                        const conds = Object.create(null);
                        let anyMatch = false;
                        for (const k of Object.keys(queryOrConditions)) {
                            if (!isSafeKey(k)) continue;
                            const q = queryOrConditions[k];
                            if (typeof q !== "string") continue;
                            const mql = typeof window !== "undefined" && typeof window.matchMedia === "function"
                                ? window.matchMedia(q)
                                : null;
                            const m = mql ? Boolean(mql.matches) : true;
                            conds[k] = m;
                            if (m) anyMatch = true;
                        }
                        if (anyMatch) {
                            const nextCtx = gsap.context((c) => {
                                c.conditions = conds;
                                return cb(c);
                            }, scope);
                            if (!active || !entries.includes(entry)) {
                                nextCtx.revert();
                                return;
                            }
                            entry.ctx = nextCtx;
                        }
                    }
                };
                entry.evaluate = evaluate;
                entries.push(entry);
                if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
                    const queries = [];
                    if (isStr) {
                        queries.push(queryOrConditions);
                    } else {
                        for (const k of Object.keys(queryOrConditions)) {
                            if (!isSafeKey(k)) continue;
                            const q = queryOrConditions[k];
                            if (typeof q === "string") queries.push(q);
                        }
                    }
                    entry.listener = () => evaluate();
                    for (const q of queries) {
                        const mql = window.matchMedia(q);
                        if (mql && typeof mql.addEventListener === "function") {
                            mql.addEventListener("change", entry.listener);
                            entry.mqls.push(mql);
                        }
                    }
                }
                evaluate();
                return mm;
            },
            refresh() {
                if (!active) return mm;
                for (const entry of entries.slice()) {
                    if (!active) break;
                    if (entry && typeof entry.evaluate === "function") entry.evaluate();
                }
                return mm;
            },
            revert() {
                active = false;
                activeMatchMedias.delete(mm);
                const snap = entries.splice(0, entries.length);
                for (const entry of snap) {
                    const prevCtx = entry.ctx;
                    entry.ctx = null;
                    if (prevCtx) prevCtx.revert();
                    for (const mql of entry.mqls) {
                        if (mql && typeof mql.removeEventListener === "function") {
                            mql.removeEventListener("change", entry.listener);
                        }
                    }
                    entry.mqls.length = 0;
                }
                if (snap.length > 0 && gsap.scrollTrigger && typeof gsap.scrollTrigger.revertSavedStyles === "function") {
                    gsap.scrollTrigger.revertSavedStyles();
                }
            },
            kill() {
                mm.revert();
            },
        };
        activeMatchMedias.add(mm);
        return mm;
    };
    gsap.matchMediaRefresh = () => {
        for (const mm of Array.from(activeMatchMedias)) {
            if (mm && typeof mm.refresh === "function") mm.refresh();
        }
    };
    const origReset = gsap.reset.bind(gsap);
    gsap.reset = () => {
        for (const mm of Array.from(activeMatchMedias)) {
            if (mm && typeof mm.revert === "function") mm.revert();
        }
        activeMatchMedias.clear();
        if (gsap.scrollTrigger) {
            if (typeof gsap.scrollTrigger.reset === "function") gsap.scrollTrigger.reset();
            else if (typeof gsap.scrollTrigger.killAll === "function") gsap.scrollTrigger.killAll();
        }
        if (gsap.customEase && gsap.customEase._paths) gsap.customEase._paths.clear();
        return origReset();
    };

    // gsap.registerEffect() — strictly per-instance timeline prototype + full Object.prototype protection!
    const InstTimelineProto = Object.create(TimelineHandle.prototype);
    const origTimeline = gsap.timeline.bind(gsap);
    gsap.timeline = (vars) => {
        const tl = origTimeline(vars);
        if (tl && typeof tl === "object") Object.setPrototypeOf(tl, InstTimelineProto);
        return tl;
    };
    gsap.effects = Object.create(null);
    gsap.registerEffect = (cfg) => {
        if (!cfg || typeof cfg !== "object") throw new Error("registerEffect requires a config object");
        const { name, defaults, effect, extendTimeline = false } = cfg;
        if (typeof name !== "string" || !name.trim() || !isSafeKey(name.trim())) {
            throw new Error("Unsafe effect name");
        }
        const key = name.trim();
        if (typeof effect !== "function") throw new Error("registerEffect requires an effect function");
        const baseDefaults = (defaults && typeof defaults === "object" && !Array.isArray(defaults)) ? defaults : {};
        const fn = (targets, configVars = {}) => {
            const extra = (configVars && typeof configVars === "object" && !Array.isArray(configVars)) ? configVars : {};
            return effect(targets, { ...baseDefaults, ...extra });
        };
        gsap.effects[key] = fn;
        if (extendTimeline && !(key in TimelineHandle.prototype)) {
            InstTimelineProto[key] = function (targets, configVars = {}, position) {
                const instFx = this._gsap && this._gsap.effects && this._gsap.effects[key];
                if (typeof instFx !== "function") return this;
                const res = instFx(targets, configVars);
                return res !== undefined ? this.add(res, position) : this;
            };
        }
        return fn;
    };

    gsap.MotionPathHelper = MotionPathHelper;

    return gsap;
}

/**
 * Instantiate GSAP-C WASM asynchronously with ALL plugins, complex CSS, inline plugin syntax,
 * gsap.utils, gsap.context(), gsap.matchMedia(), gsap.quickSetter(), and gsap.registerEffect().
 */
export async function createFullGsap(wasmBytesOrModuleOrUrl, config = {}) {
    const gsap = await createGsapWasm(wasmBytesOrModuleOrUrl, config);
    return attachFullPlugins(gsap);
}

/**
 * Instantiate GSAP-C WASM 100% SYNCHRONOUSLY (zero await / zero fetch) from bytes or WebAssembly.Module.
 */
export function createFullGsapSync(wasmBytesOrModule, config = {}) {
    const gsap = createGsapWasmSync(wasmBytesOrModule, config);
    return attachFullPlugins(gsap);
}

export {
    createGsapWasm,
    createGsapWasmSync,
    GsapWasm,
    TweenHandle,
    TimelineHandle,
    TargetGroup,
    DOMBatcher,
    PROP,
    EASE,
    MorphSVGPlugin,
    DrawSVGPlugin,
    InertiaPlugin,
    VelocityTracker,
    Draggable,
    Flip,
    Observer,
    ScrollTriggerManager,
    ScrollSmoother,
    ScrollToPlugin,
    ScrambleTextPlugin,
    TextPlugin,
    SplitText,
    PhysicsPropsPlugin,
    CustomEase,
    CustomBounce,
    CustomWiggle,
    ExpoScaleEase,
    SlowMo,
    SteppedEase,
    RoughEase,
    PixiPlugin,
    EaselPlugin,
    CSSRulePlugin,
    MotionPathHelper,
    GSDevTools,
    CodePlugin,
};
