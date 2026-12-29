// GSAP-C Full Suite Entrypoint (mirrors greensock/gsap/src/all.js)
// Exports the WASM engine factory plus every plugin & utility.

import { createGsapWasm, GsapWasm, TimelineHandle, TweenHandle, TargetGroup, PROP, EASE } from "./gsap-wasm.js";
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
    CustomBounce,
    CustomWiggle,
    ExpoScaleEase,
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

/**
 * Instantiate GSAP-C WASM with ALL plugins, gsap.utils, gsap.context(),
 * gsap.matchMedia(), gsap.quickSetter(), and gsap.registerEffect() attached.
 */
export async function createFullGsap(wasmBytesOrModuleOrUrl, config = {}) {
    const gsap = await createGsapWasm(wasmBytesOrModuleOrUrl, config);

    gsap.utils = createUtils(gsap);
    gsap.morphSVG = new MorphSVGPlugin(gsap);
    gsap.drawSVG = new DrawSVGPlugin(gsap);
    gsap.inertia = new InertiaPlugin(gsap);
    gsap.scrollTrigger = new ScrollTriggerManager(gsap);
    gsap.scrollTo = new ScrollToPlugin(gsap);
    gsap.flip = new Flip(gsap);
    gsap.scrambleText = new ScrambleTextPlugin(gsap);
    gsap.text = new TextPlugin(gsap);
    gsap.code = new CodePlugin(gsap);
    gsap.physicsProps = new PhysicsPropsPlugin(gsap);
    gsap.customBounce = new CustomBounce(gsap);
    gsap.customWiggle = new CustomWiggle(gsap);
    gsap.expoScale = new ExpoScaleEase(gsap);
    gsap.pixi = new PixiPlugin(gsap);
    gsap.easel = new EaselPlugin(gsap);

    // gsap.quickSetter(target, prop) — immediately syncs WASM + JS/DOM target!
    gsap.quickSetter = (target, prop) => {
        if (!isSafeKey(prop) || !Object.hasOwn(PROP, prop)) {
            throw new Error(`Unknown or unsafe property: ${prop}`);
        }
        const tid = gsap._ensureTarget(target);
        const pid = PROP[prop];
        const isObj = target && typeof target === "object" && typeof target.nodeType !== "number";
        return (val) => {
            const n = +val;
            if (!Number.isFinite(n)) return;
            gsap._ensureViews();
            gsap._ensureTrackDirty(1);
            gsap._w.wasm_target_set(tid, pid, n);
            if (isObj) target[prop] = n;
            gsap._syncDirty(true, true, true);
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
            for (const h of created) {
                if (h && typeof h.kill === "function") h.kill();
                if (h && h.scrollTrigger && typeof h.scrollTrigger.kill === "function") h.scrollTrigger.kill();
            }
            created.length = 0;
            for (const fnClean of cleanups) {
                try { fnClean(); } catch { /* ignore user cleanup errors */ }
            }
            cleanups.length = 0;
        };

        const ctx = {
            selector: gsap.utils.selector(scope),
            _snapshot(targets) {
                snapshotTargets(targets);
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
                            }
                        }
                        for (const sk of DOM_STYLE_KEYS) {
                            target.style[sk] = info.styles[sk];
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

    // gsap.matchMedia() — supports both single query AND conditions-object + change listeners!
    gsap.matchMedia = () => {
        const entries = [];
        return {
            add(queryOrConditions, cb, scope) {
                const entry = { ctx: null, mqls: [], listener: null };
                const evaluate = () => {
                    if (entry.ctx) { entry.ctx.revert(); entry.ctx = null; }
                    if (typeof queryOrConditions === "string") {
                        const matches = typeof window !== "undefined" && typeof window.matchMedia === "function"
                            ? window.matchMedia(queryOrConditions).matches
                            : true;
                        if (matches) {
                            entry.ctx = gsap.context((c) => {
                                c.conditions = { matches };
                                return cb(c);
                            }, scope);
                        }
                    } else if (queryOrConditions && typeof queryOrConditions === "object") {
                        const conds = Object.create(null);
                        let anyMatch = false;
                        for (const k of Object.keys(queryOrConditions)) {
                            if (!isSafeKey(k)) continue;
                            const m = typeof window !== "undefined" && typeof window.matchMedia === "function"
                                ? window.matchMedia(queryOrConditions[k]).matches
                                : true;
                            conds[k] = m;
                            if (m) anyMatch = true;
                        }
                        if (anyMatch) {
                            entry.ctx = gsap.context((c) => {
                                c.conditions = conds;
                                return cb(c);
                            }, scope);
                        }
                    }
                };
                if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
                    const queries = typeof queryOrConditions === "string"
                        ? [queryOrConditions]
                        : Object.values(queryOrConditions || {});
                    entry.listener = () => evaluate();
                    for (const q of queries) {
                        const mql = window.matchMedia(q);
                        if (typeof mql.addEventListener === "function") {
                            mql.addEventListener("change", entry.listener);
                            entry.mqls.push(mql);
                        }
                    }
                }
                evaluate();
                entries.push(entry);
            },
            revert() {
                for (const entry of entries) {
                    if (entry.ctx) entry.ctx.revert();
                    for (const mql of entry.mqls) {
                        if (typeof mql.removeEventListener === "function") {
                            mql.removeEventListener("change", entry.listener);
                        }
                    }
                }
                entries.length = 0;
            },
        };
    };

    // gsap.registerEffect() — supports extendTimeline: true!
    gsap.effects = Object.create(null);
    gsap.registerEffect = ({ name, defaults = {}, effect, extendTimeline = false }) => {
        if (!isSafeKey(name)) throw new Error("Unsafe effect name");
        const fn = (targets, configVars = {}) => effect(targets, { ...defaults, ...configVars });
        gsap.effects[name] = fn;
        if (extendTimeline && !Object.hasOwn(TimelineHandle.prototype, name)) {
            TimelineHandle.prototype[name] = function (targets, configVars = {}, position) {
                return this.add(fn(targets, configVars), position);
            };
        }
    };

    return gsap;
}

export {
    createGsapWasm,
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
    CustomBounce,
    CustomWiggle,
    ExpoScaleEase,
    PixiPlugin,
    EaselPlugin,
    CSSRulePlugin,
    MotionPathHelper,
    GSDevTools,
    CodePlugin,
};
