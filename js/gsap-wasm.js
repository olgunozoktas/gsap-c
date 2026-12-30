import { DOMBatcher } from "./dom-batcher.js";
import { clampCapacity, boundedCStringLen, boundedEventCount, channelIndex64k } from "./gsap-verified.js";
import {
    compileCssTransition,
    applyCompiledCss,
    isSafeCssProp,
    isSafeCssValue,
    readCssProperty,
} from "./css-complex.js";

const TEXT_ENCODER = new TextEncoder();

export const PROP = Object.assign(Object.create(null), {
    x: 0,
    y: 1,
    z: 2,
    scaleX: 3,
    scaleY: 4,
    rotation: 5,
    rotationX: 6,
    rotationY: 7,
    skewX: 8,
    skewY: 9,
    opacity: 10,
    width: 11,
    height: 12,
    colorR: 13,
    colorG: 14,
    colorB: 15,
});

const PROP_NAMES = [
    "x", "y", "z", "scaleX", "scaleY", "rotation", "rotationX", "rotationY",
    "skewX", "skewY", "opacity", "width", "height", "colorR", "colorG", "colorB",
];

export const EASE = Object.assign(Object.create(null), {
    none: 0, linear: 0, "power0": 0, "power0.in": 0, "power0.out": 0, "power0.inout": 0,
    "power1.in": 1, "power1.out": 2, "power1": 2, "power1.inout": 3,
    "quad.in": 1, "quad.out": 2, "quad": 2, "quad.inout": 3,
    "power2.in": 4, "power2.out": 5, "power2": 5, "power2.inout": 6,
    "cubic.in": 4, "cubic.out": 5, "cubic": 5, "cubic.inout": 6,
    "power3.in": 7, "power3.out": 8, "power3": 8, "power3.inout": 9,
    "quart.in": 7, "quart.out": 8, "quart": 8, "quart.inout": 9,
    "power4.in": 10, "power4.out": 11, "power4": 11, "power4.inout": 12,
    "quint.in": 10, "quint.out": 11, "quint": 11, "quint.inout": 12,
    "sine.in": 13, "sine.out": 14, "sine": 14, "sine.inout": 15,
    "expo.in": 16, "expo.out": 17, "expo": 17, "expo.inout": 18,
    "circ.in": 19, "circ.out": 20, "circ": 20, "circ.inout": 21,
    "back.in": 22, "back.out": 23, "back": 23, "back.inout": 24,
    "elastic.in": 25, "elastic.out": 26, "elastic": 26, "elastic.inout": 27,
    "bounce.in": 28, "bounce.out": 29, "bounce": 29, "bounce.inout": 30,
    "steps": 31, "slow": 32, "rough": 33, "slow.yoyo": 34, "spring": 39,
});

export const SPRING_PRESETS = Object.assign(Object.create(null), {
    "spring":        { stiffness: 180, damping: 22, mass: 1 },
    "spring.snappy": { stiffness: 380, damping: 28, mass: 1 },
    "spring.bouncy": { stiffness: 220, damping: 12, mass: 1 },
    "spring.gentle": { stiffness: 120, damping: 18, mass: 1 },
    "spring.stiff":  { stiffness: 520, damping: 38, mass: 1 },
    "spring.wobbly": { stiffness: 180, damping: 8,  mass: 1 },
});

const STAGGER_FROM = Object.assign(Object.create(null), {
    start: 0,
    end: 1,
    center: 2,
    edges: 3,
    random: 4,
});

const OVERWRITE_MAP = Object.assign(Object.create(null), {
    false: 0, none: 0,
    true: 1, all: 1,
    auto: 2,
});

const RESERVED_VARS = new Set([
    "duration", "delay", "ease", "repeat", "repeatDelay", "yoyo", "overwrite",
    "stagger", "paused", "reversed", "immediateRender", "snap", "defaults",
    "onStart", "onUpdate", "onRepeat", "onComplete", "onReverseComplete",
    "physics2D", "motionPath", "morphSVG", "scrollTrigger", "drawSVG",
    "text", "scrambleText", "scrollTo", "physicsProps", "inertia", "pixi", "easel", "code",
    "id", "lazy", "runBackwards", "startAt", "keyframes", "repeatRefresh",
    "stiffness", "damping", "mass", "velocity", "preset",
    "__proto__", "constructor", "prototype",
]);

const CB_START            = 1;
const CB_UPDATE           = 2;
const CB_REPEAT           = 4;
const CB_COMPLETE         = 8;
const CB_REVERSE_COMPLETE = 16;

const EV_TL_BIT    = 0x10000;
const EV_TYPE_MASK = 0xFFFF;

const TW_FLAG_REVERSED            = 1 << 2;
const TW_FLAG_FROM                = 1 << 3;
const TW_FLAG_FROM_TO             = 1 << 4;
const TW_FLAG_IMMEDIATE_RENDER    = 1 << 13;
const TW_FLAG_START_PAUSED        = 1 << 14;
const TW_FLAG_NO_IMMEDIATE_RENDER = 1 << 16;
const TW_FLAG_HAS_JS_DRIVER       = 1 << 18;

export function channelIndex(propId, maxTargets, targetId) {
    if (maxTargets === 65536 && propId >= 0 && propId < 16 && targetId >= 0 && targetId < 65536) {
        return channelIndex64k(propId, targetId);
    }
    return propId * maxTargets + targetId;
}

function safeCap(val, def, maxAllowed) {
    const n = val === undefined || val === null ? def : Math.floor(+val);
    if (!Number.isFinite(n) || n < 0) return clampCapacity(def, maxAllowed);
    return clampCapacity(Math.min(n, 1048575), maxAllowed);
}

function parseColor(val) {
    if (typeof val !== "string") return null;
    const s = val.trim();
    if (s[0] === "#") {
        if (s.length === 4) {
            const r = parseInt(s[1] + s[1], 16);
            const g = parseInt(s[2] + s[2], 16);
            const b = parseInt(s[3] + s[3], 16);
            if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
            return null;
        }
        if (s.length >= 7) {
            const r = parseInt(s.slice(1, 3), 16);
            const g = parseInt(s.slice(3, 5), 16);
            const b = parseInt(s.slice(5, 7), 16);
            if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
            return null;
        }
    }
    const m = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i.exec(s);
    if (m) {
        const r = +m[1], g = +m[2], b = +m[3];
        if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    }
    return null;
}

function parseEase(ease, customMap, gsapInstance = null) {
    if (typeof ease === "number") {
        return { id: Number.isFinite(ease) ? (ease | 0) : 2, p1: 0, p2: 0 };
    }
    if (typeof ease === "function") {
        // Support built-in tagged eases (ExpoScale, CustomBounce, CustomWiggle, CustomEase) OR arbitrary JS ease fn!
        if (ease._gsapEaseId !== undefined) {
            const ownerOk = !ease._gsapOwner || ease._gsapOwner === gsapInstance;
            const genOk = ease._gsapResetGen === undefined ||
                          (gsapInstance && (gsapInstance._resetGen | 0) === ease._gsapResetGen);
            if (ownerOk && genOk) {
                return { id: ease._gsapEaseId, p1: ease._gsapP1 || 0, p2: ease._gsapP2 || 0 };
            }
        }
        if (gsapInstance) {
            const id = gsapInstance._registerFunctionEase(ease);
            if (id > 0) return { id, p1: 0, p2: 0 };
        }
        return { id: EASE["power1.out"], p1: 0, p2: 0 };
    }
    if (!ease) return { id: EASE["power1.out"], p1: 0, p2: 0 };
    const key = String(ease).trim();
    if (customMap.has(key)) return { id: customMap.get(key), p1: 0, p2: 0 };
    const lower = key.toLowerCase();
    if (Object.hasOwn(SPRING_PRESETS, lower)) {
        const sp = SPRING_PRESETS[lower];
        return { id: EASE.spring, p1: sp.stiffness / sp.mass, p2: sp.damping / sp.mass };
    }
    if (Object.hasOwn(EASE, lower)) return { id: EASE[lower], p1: 0, p2: 0 };

    // Parameterized eases: back.out(2.5), elastic.out(1, 0.3), steps(5), slow(0.7, 0.7, true), spring(220, 18, 1)
    const pm = /^([a-z0-9.]+)\(([^)]+)\)$/i.exec(lower);
    if (pm) {
        const base = pm[1];
        const rawArgs = pm[2].split(",").map((v) => v.trim());
        const nums = rawArgs.map((v) => parseFloat(v));
        if (base === "spring") {
            const k = Number.isFinite(nums[0]) && nums[0] > 0 ? nums[0] : 180;
            const c = Number.isFinite(nums[1]) && nums[1] > 0 ? nums[1] : 22;
            const m = Number.isFinite(nums[2]) && nums[2] > 0 ? nums[2] : 1;
            return { id: EASE.spring, p1: k / m, p2: c / m };
        }
        if (base === "slow" && rawArgs[2] === "true") {
            return {
                id: EASE["slow.yoyo"],
                p1: Number.isFinite(nums[0]) ? nums[0] : 0.7,
                p2: Number.isFinite(nums[1]) ? nums[1] : 0.7,
            };
        }
        if (Object.hasOwn(EASE, base)) {
            return {
                id: EASE[base],
                p1: Number.isFinite(nums[0]) ? nums[0] : 0,
                p2: Number.isFinite(nums[1]) ? nums[1] : 0,
            };
        }
    }
    return { id: EASE["power1.out"], p1: 0, p2: 0 };
}

function resolveNumericSpec(spec, curVal, index, target, list) {
    let raw = typeof spec === "function" ? spec(index, target, list) : spec;
    if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
    if (typeof raw === "string") {
        const s = raw.trim();
        if (s.startsWith("+=")) {
            const d = parseFloat(s.slice(2));
            return Number.isFinite(d) ? curVal + d : null;
        }
        if (s.startsWith("-=")) {
            const d = parseFloat(s.slice(2));
            return Number.isFinite(d) ? curVal - d : null;
        }
        const n = parseFloat(s);
        return Number.isFinite(n) ? n : null;
    }
    return null;
}

const SIMPLE_PX_RE = /^(?:[+-]=)?\s*-?(?:\d+\.?\d*|\.\d+)(?:px)?\s*$/i;
const SIMPLE_RGB_RE = /^(?:#[0-9a-f]{3}|#[0-9a-f]{6}|rgb\(\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*,\s*\d+(?:\.\d+)?\s*\))$/i;

function isSimplePxOrNum(val) {
    if (typeof val === "number") return Number.isFinite(val);
    if (typeof val === "string") return SIMPLE_PX_RE.test(val.trim());
    return false;
}

/**
 * Extract deduplicated built-in WASM channel props (max 16) + arbitrary JS props + complex CSS props.
 */
function extractProps(vars, target = null, index = 0, list = null, curReader = null, extraCurReader = null) {
    const map = new Map();
    const extraJs = [];
    const extraCss = [];
    const extraPct = [];
    let colorKind = 0; // 0 = backgroundColor, 1 = color
    let hasColor = false;
    if (!vars || typeof vars !== "object") return { props: [], extraJs, extraCss, extraPct, colorKind, hasColor };

    const isDom = isDOMElement(target);

    for (const k of Object.keys(vars)) {
        if (RESERVED_VARS.has(k)) continue;
        const raw = vars[k];
        if (k === "scale") {
            const cur = curReader ? curReader(PROP.scaleX) : (target && typeof target.scaleX === "number" ? target.scaleX : 1);
            const v = resolveNumericSpec(raw, cur, index, target, list);
            if (v !== null) {
                map.set(PROP.scaleX, v);
                map.set(PROP.scaleY, v);
            }
        } else if (isDom && (k === "xPercent" || k === "yPercent")) {
            const v = resolveNumericSpec(raw, 0, index, target, list);
            if (v !== null) extraPct.push([k, v, false]);
        } else if (k === "backgroundColor" || k === "color") {
            const val = typeof raw === "function" ? raw(index, target, list) : raw;
            if (typeof val === "string" && SIMPLE_RGB_RE.test(val.trim())) {
                const rgb = parseColor(val);
                if (rgb) {
                    map.set(PROP.colorR, rgb[0]);
                    map.set(PROP.colorG, rgb[1]);
                    map.set(PROP.colorB, rgb[2]);
                    colorKind = (k === "color") ? 1 : 0;
                    hasColor = true;
                }
            } else if (isDom && isSafeCssValue(val)) {
                extraCss.push([k, val]);
            }
        } else if (Object.hasOwn(PROP, k)) {
            const val = typeof raw === "function" ? raw(index, target, list) : raw;
            if (isDom && (k === "width" || k === "height") && !isSimplePxOrNum(val)) {
                if (isSafeCssValue(val)) extraCss.push([k, val]);
            } else if (isDom && (k === "x" || k === "y") && !isSimplePxOrNum(val)) {
                if (isSafeCssValue(val)) extraPct.push([k, String(val).trim(), true]);
            } else {
                const pid = PROP[k];
                const cur = curReader ? curReader(pid) : (target && typeof target[k] === "number" ? target[k] : 0);
                const v = resolveNumericSpec(val, cur, index, target, list);
                if (v !== null) map.set(pid, v);
            }
        } else if (isDom) {
            const val = typeof raw === "function" ? raw(index, target, list) : raw;
            if (isSafeCssProp(k) && isSafeCssValue(val)) {
                extraCss.push([k, val]);
            }
        } else if (target && typeof target === "object") {
            // Support arbitrary numeric properties on plain JS objects (e.g. obj.val, obj.progress)
            const cur = extraCurReader
                ? extraCurReader(k)
                : (typeof target[k] === "number" && Number.isFinite(target[k]) ? target[k] : 0);
            const v = resolveNumericSpec(raw, cur, index, target, list);
            if (v !== null) extraJs.push([k, v]);
        }
    }
    return { props: Array.from(map.entries()), extraJs, extraCss, extraPct, colorKind, hasColor };
}

function parseStaggerConfig(stagger, customEases, gsapInstance) {
    let stEach = 0, stAmount = 0, stFrom = 0, stFromIdx = 0;
    let gRows = 0, gCols = 0, stAxis = 0, stEase = 0, stEaseP1 = 0, stEaseP2 = 0;

    if (typeof stagger === "number" && Number.isFinite(stagger)) {
        stEach = stagger;
    } else if (stagger && typeof stagger === "object") {
        stEach = Number.isFinite(+stagger.each) ? +stagger.each : 0;
        stAmount = Number.isFinite(+stagger.amount) ? +stagger.amount : 0;
        if (typeof stagger.from === "number" && Number.isFinite(stagger.from)) {
            stFrom = 5; // explicit numeric index
            stFromIdx = Math.max(0, Math.floor(stagger.from));
        } else if (typeof stagger.from === "string" && Object.hasOwn(STAGGER_FROM, stagger.from)) {
            stFrom = STAGGER_FROM[stagger.from];
        }
        if (Array.isArray(stagger.grid)) {
            gRows = Math.max(0, stagger.grid[0] | 0);
            gCols = Math.max(0, stagger.grid[1] | 0);
        }
        if (stagger.axis === "x") stAxis = 1;
        else if (stagger.axis === "y") stAxis = 2;
        if (stagger.ease) {
            const pe = parseEase(stagger.ease, customEases, gsapInstance);
            stEase = pe.id;
            stEaseP1 = pe.p1;
            stEaseP2 = pe.p2;
        }
    }
    return { stEach, stAmount, stFrom, stFromIdx, gRows, gCols, stAxis, stEase, stEaseP1, stEaseP2 };
}

function isDOMElement(obj) {
    return !!(obj && typeof obj === "object" && typeof obj.nodeType === "number" && obj.style !== undefined);
}

class TweenHandle {
    constructor(gsap, handles, bulkTargets = null, bulkHandle = 0, targets = null, spec = null, meta = null) {
        this._gsap = gsap;
        this._handles = Array.isArray(handles) ? handles : (handles ? [handles] : []);
        this._h = this._handles.length > 0 ? this._handles[this._handles.length - 1] : 0;
        this._bulkTargets = bulkTargets;
        this._bulkHandle = bulkHandle | 0;
        this._targets = targets || bulkTargets || null;
        this._spec = spec;
        const initDelay = meta && Number.isFinite(meta.delay) ? meta.delay : 0;
        if (spec && spec.hasPos) {
            this._startTime = spec.posOverride;
        } else if (spec && spec.tlHandle) {
            this._startTime = 0;
        } else {
            const rootNow = gsap && gsap.globalTimeline ? gsap.globalTimeline.time() : 0;
            this._startTime = rootNow + initDelay;
        }
        this._parent = null;
        this._dur = meta && Number.isFinite(meta.duration) ? meta.duration : 0.5;
        this._delay = initDelay;
        this._repeat = meta && Number.isFinite(meta.repeat) ? (meta.repeat | 0) : 0;
        this._repeatDelay = meta && Number.isFinite(meta.repeatDelay) ? meta.repeatDelay : 0;
        this._yoyo = !!(meta && meta.yoyo);
        this._paused = !!(meta && meta.paused);
        this._reversed = !!(meta && meta.reversed);
        this._easeId = meta && Number.isFinite(meta.easeId) ? (meta.easeId | 0) : 0;
        this._easeP1 = meta && Number.isFinite(meta.easeP1) ? meta.easeP1 : 0;
        this._easeP2 = meta && Number.isFinite(meta.easeP2) ? meta.easeP2 : 0;
        this.vars = meta && meta.vars && typeof meta.vars === "object"
            ? { ...meta.vars }
            : (spec && spec.toVars && typeof spec.toVars === "object" ? { ...spec.toVars } : {});
        this._id = null;
        this._killed = false;
    }
    _mergedVars() {
        const base = this._spec && this._spec.toVars && typeof this._spec.toVars === "object" ? this._spec.toVars : {};
        return {
            ...base,
            ...(this.vars || {}),
            duration: this._dur,
            delay: this._delay,
            repeat: this._repeat,
            repeatDelay: this._repeatDelay,
            yoyo: this._yoyo,
            paused: this._paused,
            reversed: this._reversed,
        };
    }
    _promoteFromBulk(tlHandle = 0, hasPos = 0, posOverride = 0) {
        if (!this._bulkHandle || !this._spec) return false;
        const w = this._gsap._w;
        const prevTs = typeof w.wasm_bulk_get_timescale === "function" ? w.wasm_bulk_get_timescale(this._bulkHandle) : 1;
        const prevProg = typeof w.wasm_bulk_get_progress === "function" ? w.wasm_bulk_get_progress(this._bulkHandle) : 0;
        w.wasm_bulk_kill(this._bulkHandle);
        this._bulkHandle = 0;
        this._bulkTargets = null;
        const spec = this._spec;
        spec.tlHandle = tlHandle;
        spec.hasPos = hasPos;
        spec.posOverride = posOverride;
        const merged = this._mergedVars();
        if (tlHandle) merged.delay = 0;
        const promoted = this._gsap._createTweens(
            spec.targets, spec.fromVars, merged,
            spec.modeFlags, tlHandle, hasPos, posOverride, true, true
        );
        this._handles = promoted._handles;
        this._h = promoted._h;
        this._targets = promoted._targets;
        if (Number.isFinite(prevTs) && prevTs > 0 && prevTs !== 1) {
            for (const h of this._handles) w.wasm_tween_set_timescale(h, prevTs);
        }
        if (!tlHandle && prevProg > 0 && prevProg < 1) {
            for (const h of this._handles) w.wasm_tween_progress(h, prevProg);
        }
        if (this._dynCbs && this._handles.length > 0) {
            const ctrlH = this._handles[this._handles.length - 1];
            const entry = this._gsap._callbacks.get(ctrlH) || {};
            let flags = 0;
            if (this._dynCbs.onStart) { entry.onStart = this._dynCbs.onStart; flags |= CB_START; }
            if (this._dynCbs.onUpdate) { entry.onUpdate = this._dynCbs.onUpdate; flags |= CB_UPDATE; }
            if (this._dynCbs.onRepeat) { entry.onRepeat = this._dynCbs.onRepeat; flags |= CB_REPEAT; }
            if (this._dynCbs.onComplete) { entry.onComplete = this._dynCbs.onComplete; flags |= CB_COMPLETE; }
            if (this._dynCbs.onReverseComplete) { entry.onReverseComplete = this._dynCbs.onReverseComplete; flags |= CB_REVERSE_COMPLETE; }
            this._gsap._callbacks.set(ctrlH, entry);
            if (typeof w.wasm_tween_set_cb_flags === "function") w.wasm_tween_set_cb_flags(ctrlH, flags);
            this._dynCbs = null;
        }
        return true;
    }
    get ratio() {
        const p = this.progress();
        const w = this._gsap._w;
        if (w && typeof w.wasm_ease_eval === "function") {
            return w.wasm_ease_eval(this._easeId, p, this._easeP1, this._easeP2);
        }
        return p;
    }
    targets() {
        return this._targets ? this._targets.slice() : [];
    }
    duration(val) {
        if (val === undefined) return this._dur;
        const d = +val;
        if (!Number.isFinite(d) || d < 0) return this;
        this._dur = d;
        if (this.vars) this.vars.duration = d;
        const w = this._gsap._w;
        if (this._bulkHandle && typeof w.wasm_bulk_set_duration === "function") {
            w.wasm_bulk_set_duration(this._bulkHandle, d);
        }
        if (typeof w.wasm_tween_set_duration === "function") {
            for (const h of this._handles) w.wasm_tween_set_duration(h, d);
        }
        return this;
    }
    totalDuration(val) {
        const cur = this._repeat < 0 ? 1e12 : (this._dur * (this._repeat + 1) + this._repeatDelay * this._repeat);
        if (val === undefined) return cur;
        const target = +val;
        if (Number.isFinite(target) && target > 0 && cur > 0 && cur < 1e11) {
            this.timeScale(cur / target);
        }
        return this;
    }
    delay(val) {
        if (val === undefined) return this._delay;
        const d = +val;
        if (!Number.isFinite(d) || d < 0) return this;
        this._delay = d;
        if (this.vars) this.vars.delay = d;
        if (this._bulkHandle) {
            this._promoteFromBulk(0, 0, 0);
        }
        const w = this._gsap._w;
        if (typeof w.wasm_tween_set_delay === "function") {
            for (const h of this._handles) w.wasm_tween_set_delay(h, d);
        }
        if (!this._parent) {
            this._startTime = this._gsap.globalTimeline.time() + d;
        }
        return this;
    }
    repeat(val) {
        if (val === undefined) return this._repeat;
        const r = Math.max(-1, (val | 0));
        this._repeat = r;
        if (this.vars) this.vars.repeat = r;
        const w = this._gsap._w;
        if (this._bulkHandle && typeof w.wasm_bulk_set_repeat === "function") {
            w.wasm_bulk_set_repeat(this._bulkHandle, r);
        }
        if (typeof w.wasm_tween_set_repeat === "function") {
            for (const h of this._handles) w.wasm_tween_set_repeat(h, r);
        }
        return this;
    }
    repeatDelay(val) {
        if (val === undefined) return this._repeatDelay;
        const d = +val;
        if (!Number.isFinite(d) || d < 0) return this;
        this._repeatDelay = d;
        if (this.vars) this.vars.repeatDelay = d;
        if (this._bulkHandle) {
            this._promoteFromBulk(0, 0, 0);
        }
        const w = this._gsap._w;
        if (typeof w.wasm_tween_set_repeat_delay === "function") {
            for (const h of this._handles) w.wasm_tween_set_repeat_delay(h, d);
        }
        return this;
    }
    yoyo(val) {
        if (val === undefined) return this._yoyo;
        const y = !!val;
        this._yoyo = y;
        if (this.vars) this.vars.yoyo = y;
        const w = this._gsap._w;
        if (this._bulkHandle && typeof w.wasm_bulk_set_yoyo === "function") {
            w.wasm_bulk_set_yoyo(this._bulkHandle, y ? 1 : 0);
        }
        if (typeof w.wasm_tween_set_yoyo === "function") {
            for (const h of this._handles) w.wasm_tween_set_yoyo(h, y ? 1 : 0);
        }
        return this;
    }
    startTime(val) {
        if (val === undefined) return this._startTime;
        const st = +val;
        if (!Number.isFinite(st) || st < 0) return this;
        this._startTime = st;
        if (this._bulkHandle) {
            this._promoteFromBulk(0, 0, 0);
        }
        const w = this._gsap._w;
        if (typeof w.wasm_tween_set_start_time === "function") {
            for (const h of this._handles) w.wasm_tween_set_start_time(h, st);
        }
        return this;
    }
    endTime(includeRepeats = true) {
        const span = includeRepeats ? this.totalDuration() : this._dur;
        return this._startTime + span / (this.timeScale() || 1);
    }
    isActive() {
        if (this._killed || this._paused) return false;
        if (this._parent) {
            let p = this._parent;
            while (p) {
                if (p._killed || p._paused || !p.isActive()) return false;
                p = p._parent;
            }
            const pt = this._parent.time();
            const st = this._startTime || 0;
            const et = this.endTime(true);
            if (pt < st - 1e-9) return false;
            if (et > st + 1e-9) {
                if (pt >= et - 1e-9) return false;
            } else {
                if (pt >= st - 1e-9) return false;
            }
        }
        const w = this._gsap._w;
        if (this._bulkHandle) {
            if (typeof w.wasm_bulk_is_active === "function") {
                return w.wasm_bulk_is_active(this._bulkHandle) === 1;
            }
            const p = w.wasm_bulk_get_progress(this._bulkHandle);
            return p >= 0 && p < 1 - 1e-9;
        }
        if (typeof w.wasm_tween_is_active === "function") {
            for (let i = 0; i < this._handles.length; i++) {
                if (w.wasm_tween_is_active(this._handles[i]) === 1) return true;
            }
            return false;
        }
        return this._h ? w.wasm_tween_get_progress(this._h) < 1 - 1e-9 : false;
    }
    pause() {
        this._paused = true;
        const w = this._gsap._w;
        if (this._bulkHandle) w.wasm_bulk_pause(this._bulkHandle);
        for (const h of this._handles) w.wasm_tween_pause(h);
        return this;
    }
    play() {
        this._paused = false;
        this._reversed = false;
        if (this.then === null) delete this.then;
        if (this._dynCbs) this._gsap._awaiters.add(this);
        const w = this._gsap._w;
        if (this._bulkHandle) w.wasm_bulk_play(this._bulkHandle);
        for (const h of this._handles) w.wasm_tween_play(h);
        return this;
    }
    resume() {
        this._paused = false;
        if (this._dynCbs) this._gsap._awaiters.add(this);
        const w = this._gsap._w;
        if (this._bulkHandle) w.wasm_bulk_resume(this._bulkHandle);
        for (const h of this._handles) w.wasm_tween_resume(h);
        return this;
    }
    reverse() {
        this._paused = false;
        this._reversed = true;
        if (this.then === null) delete this.then;
        if (this._dynCbs) this._gsap._awaiters.add(this);
        const w = this._gsap._w;
        if (this._bulkHandle) w.wasm_bulk_reverse(this._bulkHandle);
        for (const h of this._handles) w.wasm_tween_reverse(h);
        return this;
    }
    paused(val) {
        if (val === undefined) return this._paused;
        return val ? this.pause() : this.resume();
    }
    reversed(val) {
        if (val === undefined) return this._reversed;
        return val ? this.reverse() : this.play();
    }
    restart() {
        this._paused = false;
        this._reversed = false;
        this._dynStarted = false;
        if (this.then === null) delete this.then;
        if (this._dynCbs) this._gsap._awaiters.add(this);
        this._gsap._ensureTrackDirty(1);
        const w = this._gsap._w;
        if (this._bulkHandle) w.wasm_bulk_restart(this._bulkHandle);
        for (const h of this._handles) w.wasm_tween_restart(h);
        this._gsap._syncDirty(true, true, true);
        this._gsap._syncJsPropDrivers();
        return this;
    }
    invalidate() {
        if (this._killed || !this._spec) return this;
        const spec = this._spec;
        const w = this._gsap._w;
        if (this._bulkHandle) {
            w.wasm_bulk_kill(this._bulkHandle);
            this._bulkHandle = 0;
        }
        for (const h of this._handles) {
            w.wasm_tween_kill(h);
            this._gsap._callbacks.delete(h);
            this._gsap._jsPropDrivers.delete(h);
        }
        this._handles = [];
        this._h = 0;
        const fresh = this._gsap._createTweens(
            spec.targets, spec.fromVars, this._mergedVars(),
            spec.modeFlags, spec.tlHandle, spec.hasPos, spec.posOverride, true
        );
        this._handles = fresh._handles;
        this._h = fresh._h;
        this._bulkHandle = fresh._bulkHandle;
        this._bulkTargets = fresh._bulkTargets;
        this._targets = fresh._targets;
        this._dur = fresh._dur;
        this._paused = fresh._paused;
        this._reversed = fresh._reversed;
        if (this._id) this._gsap._byId.set(this._id, this);
        return this;
    }
    seek(t) {
        if (!Number.isFinite(t)) return this;
        this._gsap._ensureTrackDirty(1);
        const w = this._gsap._w;
        if (this._bulkHandle) w.wasm_bulk_seek(this._bulkHandle, t);
        for (const h of this._handles) w.wasm_tween_seek(h, t);
        this._gsap._syncDirty(true, true, true);
        this._gsap._syncJsPropDrivers();
        return this;
    }
    time(val) {
        if (val === undefined) return this.progress() * this._dur;
        return this.seek(val);
    }
    totalTime(val) {
        if (val === undefined) return this.time();
        return this.seek(val);
    }
    progress(p) {
        const w = this._gsap._w;
        if (p === undefined) {
            if (this._bulkHandle) return w.wasm_bulk_get_progress(this._bulkHandle);
            return this._h ? w.wasm_tween_get_progress(this._h) : 0;
        }
        if (!Number.isFinite(p)) return this;
        this._gsap._ensureTrackDirty(1);
        if (this._bulkHandle) w.wasm_bulk_progress(this._bulkHandle, p);
        for (const h of this._handles) w.wasm_tween_progress(h, p);
        this._gsap._syncDirty(true, true, true);
        this._gsap._syncJsPropDrivers();
        return this;
    }
    totalProgress(p) {
        if (p === undefined) return this.progress();
        return this.progress(p);
    }
    iteration(val) {
        const cycle = this._dur + this._repeatDelay;
        if (val === undefined) {
            if (cycle <= 0) return 1;
            return Math.max(1, Math.floor(this.totalTime() / cycle) + 1);
        }
        const n = Math.max(1, Math.floor(Number(val) || 1));
        return this.seek(Math.min(this.totalDuration(), (n - 1) * cycle));
    }
    _syncNativeCbFlags(entry) {
        const w = this._gsap._w;
        if (!this._h || typeof w.wasm_tween_set_cb_flags !== "function") return;
        let flags = 0;
        if (entry) {
            if (entry.onStart) flags |= CB_START;
            if (entry.onUpdate) flags |= CB_UPDATE;
            if (entry.onRepeat) flags |= CB_REPEAT;
            if (entry.onComplete) flags |= CB_COMPLETE;
            if (entry.onReverseComplete) flags |= CB_REVERSE_COMPLETE;
        }
        w.wasm_tween_set_cb_flags(this._h, flags);
    }
    eventCallback(type, callback, params = []) {
        const VALID = type === "onStart" || type === "onUpdate" || type === "onRepeat" ||
                      type === "onComplete" || type === "onReverseComplete";
        if (!VALID) return callback === undefined ? null : this;
        const map = this._gsap._callbacks;
        if (callback === undefined) {
            if (this._dynCbs && this._dynCbs[type]) return this._dynCbs[type];
            if (type === "onComplete" && this._dynOnComplete) return this._dynOnComplete;
            const entry = this._h ? map.get(this._h) : null;
            return (entry && entry[type]) || null;
        }
        const wrapped = (typeof callback === "function")
            ? (params && params.length > 0 ? () => callback(...params) : callback)
            : null;
        const w = this._gsap._w;
        if (type === "onComplete" && this._delayedCallFn !== undefined) {
            this._delayedCallFn = typeof callback === "function" ? callback : null;
            this._targets = this._delayedCallFn ? [this._delayedCallFn] : [];
        }
        const canArmNative = !!(this._h && typeof w.wasm_tween_set_cb_flags === "function");
        if (!canArmNative) {
            if (!this._dynCbs && wrapped) this._dynCbs = Object.create(null);
            if (this._dynCbs) {
                if (wrapped) this._dynCbs[type] = wrapped;
                else delete this._dynCbs[type];
                if (Object.keys(this._dynCbs).length === 0) this._dynCbs = null;
            }
            if (wrapped && !this._killed) {
                this._gsap._awaiters.add(this);
            } else if (!this._dynCbs && !this._resolve) {
                this._gsap._awaiters.delete(this);
            }
            return this;
        }
        if (this._h) {
            let entry = map.get(this._h);
            if (!entry && wrapped) {
                entry = {};
                map.set(this._h, entry);
            }
            if (entry) {
                if (wrapped) entry[type] = wrapped;
                else delete entry[type];
                if (type === "onComplete") this._dynOnComplete = null;
                this._syncNativeCbFlags(entry);
            }
        }
        return this;
    }
    _resolvePromise() {
        const dyn = this._dynOnComplete;
        this._dynOnComplete = null;
        if (dyn && !this._killed) {
            dyn();
        }
        if (!this._resolve) return;
        const r = this._resolve;
        this._resolve = null;
        this._promise = null;
        this.then = null; // Prevent infinite JS Promise unwrapping across microtasks (restored on restart/play/reverse)
        r(this);
    }
    then(onFulfilled, onRejected) {
        if (!this._promise) {
            this._promise = new Promise((resolve) => {
                this._resolve = resolve;
            });
        }
        const p = this._promise;
        if (this._killed || (!this._paused && !this.isActive())) {
            this._resolvePromise();
        } else {
            this._gsap._awaiters.add(this);
        }
        return p.then(onFulfilled, onRejected);
    }
    timeScale(ts) {
        const w = this._gsap._w;
        if (ts === undefined) {
            if (this._bulkHandle) return w.wasm_bulk_get_timescale(this._bulkHandle);
            return this._h ? w.wasm_tween_get_timescale(this._h) : 1;
        }
        if (!Number.isFinite(ts) || ts <= 0) return this;
        if (this._bulkHandle) w.wasm_bulk_set_timescale(this._bulkHandle, ts);
        for (const h of this._handles) w.wasm_tween_set_timescale(h, ts);
        return this;
    }
    kill() {
        this._killed = true;
        this._gsap._unregisterId(this);
        this._gsap._awaiters.delete(this);
        this._resolvePromise();
        const w = this._gsap._w;
        const hadBulkHandle = !!this._bulkHandle;
        if (this._bulkHandle) {
            w.wasm_bulk_kill(this._bulkHandle);
            this._bulkHandle = 0;
        }
        for (const h of this._handles) {
            w.wasm_tween_kill(h);
            this._gsap._callbacks.delete(h);
            this._gsap._jsPropDrivers.delete(h);
        }
        if (!hadBulkHandle && this._handles.length === 0 && this._bulkTargets && this._bulkTargets.length > 0) {
            this._gsap.killTweensOf(this._bulkTargets);
            this._bulkTargets = null;
        }
        return this;
    }
    revert() {
        const snap = this._revertSnap;
        if (snap && snap.length > 0) {
            this.kill();
            this._gsap._restoreRevertSnap(snap);
            return this;
        }
        this.seek(0);
        this.kill();
        return this;
    }
}

class TimelineHandle {
    constructor(gsap, handle, defaults = null, meta = null) {
        this._gsap = gsap;
        this._h = handle;
        this._defaults = defaults && typeof defaults === "object" ? { ...defaults } : null;
        this._lastStart = 0;
        this._lastDur = 0;
        this._hasLastChild = false;
        const initDelay = meta && Number.isFinite(meta.delay) ? meta.delay : 0;
        const rootNow = gsap && gsap.globalTimeline ? gsap.globalTimeline.time() : 0;
        this._startTime = rootNow + initDelay;
        this._parent = null;
        this._delay = initDelay;
        this._repeat = meta && Number.isFinite(meta.repeat) ? (meta.repeat | 0) : 0;
        this._repeatDelay = meta && Number.isFinite(meta.repeatDelay) ? meta.repeatDelay : 0;
        this._yoyo = !!(meta && meta.yoyo);
        this._paused = !!(meta && meta.paused);
        this._reversed = !!(meta && meta.reversed);
        this.vars = meta && meta.vars && typeof meta.vars === "object" ? { ...meta.vars } : {};
        this._killed = false;
        this._id = null;
        this.labels = Object.create(null);
        this._children = [];
    }
    _mergeDefaults(vars) {
        if (!this._defaults) return vars || {};
        return { ...this._defaults, ...(vars || {}) };
    }
    _resolvePosition(position) {
        if (position === undefined || position === null) return { hasPos: 0, pos: 0 };
        const dur = this._gsap._w.wasm_timeline_duration(this._h);
        const prevEnd = this._hasLastChild ? (this._lastStart + this._lastDur) : dur;
        if (typeof position === "number") {
            return Number.isFinite(position) ? { hasPos: 1, pos: Math.max(0, position) } : { hasPos: 0, pos: 0 };
        }
        const s = String(position).trim();
        if (s === "<") return { hasPos: 1, pos: this._lastStart };
        if (s === ">") return { hasPos: 1, pos: prevEnd };

        // Relative to timeline end: +=0.5, -=0.5, +=50%, -=25%
        const relEnd = /^([+-])=(\d*\.?\d+)(%)?$/.exec(s);
        if (relEnd) {
            const sign = relEnd[1] === "-" ? -1 : 1;
            const num = parseFloat(relEnd[2]);
            const off = relEnd[3] ? (num / 100) * (this._lastDur || dur) : num;
            return { hasPos: 1, pos: Math.max(0, dur + sign * off) };
        }

        // Relative to previous child start (<) or end (>): <+=0.2, <-=0.2, <0.2, <-0.2, <50%, >+=0.2, >-=0.2
        const relPrev = /^([<>])([+-]=?)?(-?\d*\.?\d+)(%)?$/.exec(s);
        if (relPrev) {
            const base = relPrev[1] === "<" ? this._lastStart : prevEnd;
            const op = relPrev[2] || "";
            const sign = op.startsWith("-") ? -1 : 1;
            const num = parseFloat(relPrev[3]);
            const off = relPrev[4] ? (num / 100) * (this._lastDur || dur) : num;
            if (Number.isFinite(off)) {
                return { hasPos: 1, pos: Math.max(0, base + sign * off) };
            }
        }

        // Label or label+=offset / label-=offset (supports hyphenated & nested child labels; honors removeLabel())
        const lm = /^(.+?)([+-]=\d*\.?\d+)?$/.exec(s);
        if (lm) {
            const lname = lm[1].trim();
            const found = Object.hasOwn(this.labels, lname) ? this.labels[lname] : this.getNestedLabelTime(lname);
            const ltime = found !== undefined ? found : -1;
            if (ltime >= 0) {
                let off = 0;
                if (lm[2]) {
                    const n = parseFloat(lm[2].slice(2));
                    off = lm[2].startsWith("-=") ? -n : n;
                }
                return { hasPos: 1, pos: Math.max(0, ltime + off) };
            }
        }
        return { hasPos: 0, pos: 0 };
    }
    to(targets, vars, position) {
        const merged = this._mergeDefaults(vars);
        const { hasPos, pos } = this._resolvePosition(position);
        const start = hasPos ? pos : this._gsap._w.wasm_timeline_duration(this._h);
        this._lastStart = start;
        this._lastDur = merged.duration !== undefined ? +merged.duration : 0.5;
        this._hasLastChild = true;
        const tw = this._gsap._createTweens(targets, null, merged, 0, this._h, 1, start);
        if (tw) this._children.push(tw);
        return this;
    }
    from(targets, vars, position) {
        const merged = this._mergeDefaults(vars);
        const { hasPos, pos } = this._resolvePosition(position);
        const start = hasPos ? pos : this._gsap._w.wasm_timeline_duration(this._h);
        this._lastStart = start;
        this._lastDur = merged.duration !== undefined ? +merged.duration : 0.5;
        this._hasLastChild = true;
        const tw = this._gsap._createTweens(targets, merged, merged, TW_FLAG_FROM, this._h, 1, start);
        if (tw) this._children.push(tw);
        return this;
    }
    fromTo(targets, fromVars, toVars, position) {
        const mergedTo = this._mergeDefaults(toVars);
        const { hasPos, pos } = this._resolvePosition(position);
        const start = hasPos ? pos : this._gsap._w.wasm_timeline_duration(this._h);
        this._lastStart = start;
        this._lastDur = mergedTo.duration !== undefined ? +mergedTo.duration : 0.5;
        this._hasLastChild = true;
        const tw = this._gsap._createTweens(targets, fromVars, mergedTo, TW_FLAG_FROM_TO, this._h, 1, start);
        if (tw) this._children.push(tw);
        return this;
    }
    set(targets, vars, position) {
        return this.to(targets, { ...vars, duration: 0 }, position);
    }
    addLabel(name, position) {
        const { hasPos, pos } = this._resolvePosition(position);
        const t = hasPos ? pos : this._gsap._w.wasm_timeline_duration(this._h);
        this._gsap._addLabel(this._h, name, t);
        if (name && name !== "__proto__" && name !== "constructor" && name !== "prototype") {
            this.labels[name] = t;
        }
        return this;
    }
    removeLabel(name) {
        if (typeof name === "string" && Object.hasOwn(this.labels, name)) {
            delete this.labels[name];
        }
        return this;
    }
    getLabelsArray(nested = false) {
        const arr = [];
        const collect = (tl, offset, scale, visited) => {
            if (!tl || visited.has(tl)) return;
            visited.add(tl);
            const names = Object.keys(tl.labels);
            for (let i = 0; i < names.length; i++) {
                const label = names[i];
                arr.push({ label, time: offset + tl.labels[label] / scale });
            }
            if (nested) {
                for (let i = 0; i < tl._children.length; i++) {
                    const ch = tl._children[i];
                    if (ch instanceof TimelineHandle) {
                        const childTs = ch.timeScale() || 1;
                        collect(ch, offset + ch._startTime / scale, scale * childTs, visited);
                    }
                }
            }
        };
        collect(this, 0, 1, new Set());
        arr.sort((a, b) => a.time - b.time);
        return arr;
    }
    getNestedLabelTime(label) {
        if (typeof label !== "string" || label.length === 0) return undefined;
        if (Object.hasOwn(this.labels, label)) return this.labels[label];
        for (let i = 0; i < this._children.length; i++) {
            const ch = this._children[i];
            if (ch instanceof TimelineHandle) {
                const sub = ch.getNestedLabelTime(label);
                if (sub !== undefined) {
                    const ts = ch.timeScale() || 1;
                    return ch._startTime + sub / ts;
                }
            }
        }
        return undefined;
    }
    remove(child) {
        if (typeof child === "string") return this.removeLabel(child);
        const idx = this._children.indexOf(child);
        if (idx !== -1) {
            this._children.splice(idx, 1);
            if (child && typeof child.kill === "function") child.kill();
        }
        return this;
    }
    currentLabel(value) {
        if (value !== undefined) {
            if (typeof value === "string" && Object.hasOwn(this.labels, value)) {
                this.seek(this.labels[value]);
            }
            return this;
        }
        const cur = this.time();
        let bestName = undefined;
        let bestTime = -Infinity;
        for (const name of Object.keys(this.labels)) {
            const t = this.labels[name];
            if (t <= cur + 1e-9 && t >= bestTime) {
                bestTime = t;
                bestName = name;
            }
        }
        return bestName;
    }
    nextLabel(afterTime) {
        const ref = (afterTime !== undefined && Number.isFinite(+afterTime)) ? +afterTime : this.time();
        let bestName = undefined;
        let bestTime = Infinity;
        for (const name of Object.keys(this.labels)) {
            const t = this.labels[name];
            if (t > ref + 1e-9 && t < bestTime) {
                bestTime = t;
                bestName = name;
            }
        }
        return bestName;
    }
    previousLabel(beforeTime) {
        const ref = (beforeTime !== undefined && Number.isFinite(+beforeTime)) ? +beforeTime : this.time();
        let bestName = undefined;
        let bestTime = -Infinity;
        for (const name of Object.keys(this.labels)) {
            const t = this.labels[name];
            if (t < ref - 1e-9 && t > bestTime) {
                bestTime = t;
                bestName = name;
            }
        }
        return bestName;
    }
    addPause(position = "+=0", callback = null, params = []) {
        return this.call(() => {
            this.pause();
            if (typeof callback === "function") callback(...params);
        }, [], position);
    }
    add(child, position) {
        const { hasPos, pos } = this._resolvePosition(position);
        const start = hasPos ? pos : this._gsap._w.wasm_timeline_duration(this._h);
        if (Array.isArray(child)) {
            for (let i = 0; i < child.length; i++) {
                this.add(child[i], start);
            }
            return this;
        }
        if (typeof child === "string") {
            this._lastStart = start;
            this._hasLastChild = true;
            this._gsap._addLabel(this._h, child, start);
            if (child && child !== "__proto__" && child !== "constructor" && child !== "prototype") {
                this.labels[child] = start;
            }
            this._lastDur = 0;
        } else if (typeof child === "function") {
            return this.call(child, [], start);
        } else if (child instanceof TimelineHandle) {
            if (!this._gsap._w.wasm_timeline_reparent(child._h, this._h, start, 1)) {
                return this;
            }
            const ri = this._gsap._rootAnims.indexOf(child);
            if (ri >= 0) this._gsap._rootAnims.splice(ri, 1);
            if (child._parent && child._parent !== this) {
                const pi = child._parent._children.indexOf(child);
                if (pi >= 0) child._parent._children.splice(pi, 1);
            }
            child._parent = this;
            this._lastStart = start;
            this._hasLastChild = true;
            this._lastDur = child.duration();
            child._startTime = start;
            if (!this._children.includes(child)) this._children.push(child);
        } else if (child instanceof TweenHandle) {
            const ri = this._gsap._rootAnims.indexOf(child);
            if (ri >= 0) this._gsap._rootAnims.splice(ri, 1);
            if (child._parent && child._parent !== this) {
                const pi = child._parent._children.indexOf(child);
                if (pi >= 0) child._parent._children.splice(pi, 1);
            }
            child._parent = this;
            this._lastStart = start;
            this._hasLastChild = true;
            this._lastDur = child._dur || 0;
            child._startTime = start;
            if (child._bulkHandle && child._handles.length === 0 && child._spec) {
                child._promoteFromBulk(this._h, 1, start);
            } else {
                child._bulkTargets = null;
                if (child._spec) {
                    child._spec.tlHandle = this._h;
                    child._spec.hasPos = 1;
                    child._spec.posOverride = start;
                }
                for (const h of child._handles) {
                    this._gsap._w.wasm_tween_reparent(h, this._h, start, 1);
                }
            }
            if (!this._children.includes(child)) this._children.push(child);
        }
        return this;
    }
    call(fn, params = [], position) {
        if (typeof fn !== "function") return this;
        const { hasPos, pos } = this._resolvePosition(position);
        const start = hasPos ? pos : this._gsap._w.wasm_timeline_duration(this._h);
        this._lastStart = start;
        this._lastDur = 0;
        this._hasLastChild = true;
        const h = this._gsap._w.wasm_tween_begin(
            0xFFFFFFFF, this._h, 0.0, 0.0, 0, 0, 0, 0, 0, 0, 0, CB_COMPLETE, (1 << 9)
        );
        if (h) {
            const pArr = Array.isArray(params) ? params : (params !== undefined && params !== null ? [params] : []);
            this._gsap._callbacks.set(h, {
                onComplete: pArr.length > 0 ? () => fn(...pArr) : fn,
                isTimelineCall: true,
            });
            this._gsap._w.wasm_tween_commit(h, start, 1);
            const ch = new TweenHandle(this._gsap, h, null, 0, [fn], null, { duration: 0, onComplete: fn, onCompleteParams: pArr });
            ch._delayedCallFn = fn;
            ch._startTime = start;
            ch._parent = this;
            this._children.push(ch);
        }
        return this;
    }
    duration(val) {
        const d = this._gsap._w.wasm_timeline_duration(this._h);
        if (val === undefined) return d;
        const target = +val;
        if (Number.isFinite(target) && target > 0 && d > 0) {
            this.timeScale(d / target);
        }
        return this;
    }
    time(val) {
        if (val === undefined) return this.progress() * this.duration();
        return this.seek(val);
    }
    recent() {
        return this._children.length > 0 ? this._children[this._children.length - 1] : null;
    }
    getChildren() {
        return this._children.slice();
    }
    invalidate() {
        for (const ch of this._children) {
            if (ch && typeof ch.invalidate === "function") ch.invalidate();
        }
        return this;
    }
    shiftChildren(amount, adjustLabels = false, ignoreBeforeTime = 0) {
        const delta = Number(amount);
        if (!Number.isFinite(delta) || delta === 0) return this;
        const minT = Number.isFinite(ignoreBeforeTime) ? ignoreBeforeTime : 0;
        const w = this._gsap._w;
        for (const ch of this._children) {
            if (!ch) continue;
            const cur = Number.isFinite(ch._startTime) ? ch._startTime : 0;
            if (cur >= minT) {
                const nextStart = Math.max(0, cur + delta);
                ch._startTime = nextStart;
                if (ch instanceof TimelineHandle) {
                    w.wasm_timeline_reparent(ch._h, this._h, nextStart, 1);
                } else if (ch instanceof TweenHandle) {
                    if (ch._spec) {
                        ch._spec.hasPos = 1;
                        ch._spec.posOverride = nextStart;
                    }
                    for (const h of ch._handles) {
                        w.wasm_tween_reparent(h, this._h, nextStart, 1);
                    }
                }
            }
        }
        if (this._hasLastChild && this._lastStart >= minT) {
            this._lastStart = Math.max(0, this._lastStart + delta);
        }
        if (adjustLabels) {
            for (const name of Object.keys(this.labels)) {
                const t = this.labels[name];
                if (t >= minT) {
                    const nextT = Math.max(0, t + delta);
                    this.labels[name] = nextT;
                    this._gsap._addLabel(this._h, name, nextT);
                }
            }
        }
        return this;
    }
    clear(clearLabels = true) {
        for (const ch of this._children) {
            if (ch && typeof ch.kill === "function") ch.kill();
        }
        this._children.length = 0;
        this._lastStart = 0;
        this._lastDur = 0;
        this._hasLastChild = false;
        if (clearLabels) this.labels = Object.create(null);
        return this;
    }
    tweenTo(position, vars = {}) {
        const dur = this.duration();
        const seekT = this._resolveSeekTarget(position);
        const resolved = seekT !== null ? { hasPos: 1, pos: seekT } : this._resolvePosition(position);
        const targetTime = Math.max(0, Math.min(dur, resolved.hasPos ? resolved.pos : dur));
        const startTime = this.time();
        this.pause();
        const ts = this.timeScale() || 1;
        const autoDur = Math.abs(targetTime - startTime) / ts;
        const proxy = { t: startTime };
        const safeVars = vars && typeof vars === "object" ? vars : {};
        const { onUpdate: userOnUpdate, ...rest } = safeVars;
        return this._gsap.to(proxy, {
            duration: autoDur,
            ease: "none",
            ...rest,
            t: targetTime,
            onUpdate: () => {
                this.seek(proxy.t);
                if (typeof userOnUpdate === "function") userOnUpdate();
            },
        });
    }
    tweenFromTo(fromPos, toPos, vars = {}) {
        const dur = this.duration();
        const s0 = this._resolveSeekTarget(fromPos);
        const s1 = this._resolveSeekTarget(toPos);
        const r0 = s0 !== null ? { hasPos: 1, pos: s0 } : this._resolvePosition(fromPos);
        const r1 = s1 !== null ? { hasPos: 1, pos: s1 } : this._resolvePosition(toPos);
        const t0 = Math.max(0, Math.min(dur, r0.hasPos ? r0.pos : 0));
        const t1 = Math.max(0, Math.min(dur, r1.hasPos ? r1.pos : dur));
        this.pause();
        this.seek(t0);
        const ts = this.timeScale() || 1;
        const autoDur = Math.abs(t1 - t0) / ts;
        const proxy = { t: t0 };
        const safeVars = vars && typeof vars === "object" ? vars : {};
        const { onUpdate: userOnUpdate, ...rest } = safeVars;
        return this._gsap.to(proxy, {
            duration: autoDur,
            ease: "none",
            ...rest,
            t: t1,
            onUpdate: () => {
                this.seek(proxy.t);
                if (typeof userOnUpdate === "function") userOnUpdate();
            },
        });
    }
    getById(id) {
        if (id === undefined || id === null || id === "") return undefined;
        const key = String(id);
        for (let i = 0; i < this._children.length; i++) {
            const ch = this._children[i];
            if (!ch) continue;
            if (ch._id === key) return ch;
            if (ch instanceof TimelineHandle) {
                const nested = ch.getById(key);
                if (nested !== undefined) return nested;
            }
        }
        return undefined;
    }
    totalDuration(val) {
        const d = this.duration();
        const cur = this._repeat < 0 ? 1e12 : (d * (this._repeat + 1) + this._repeatDelay * this._repeat);
        if (val === undefined) return cur;
        const target = +val;
        if (Number.isFinite(target) && target > 0 && cur > 0 && cur < 1e11) {
            this.timeScale(cur / target);
        }
        return this;
    }
    delay(val) {
        if (val === undefined) return this._delay;
        const d = +val;
        if (!Number.isFinite(d) || d < 0) return this;
        this._delay = d;
        if (this.vars) this.vars.delay = d;
        const w = this._gsap._w;
        if (typeof w.wasm_timeline_set_delay === "function") {
            w.wasm_timeline_set_delay(this._h, d);
        }
        return this;
    }
    repeat(val) {
        if (val === undefined) return this._repeat;
        const r = Math.max(-1, (val | 0));
        this._repeat = r;
        if (this.vars) this.vars.repeat = r;
        const w = this._gsap._w;
        if (typeof w.wasm_timeline_set_repeat === "function") {
            w.wasm_timeline_set_repeat(this._h, r);
        }
        return this;
    }
    repeatDelay(val) {
        if (val === undefined) return this._repeatDelay;
        const d = +val;
        if (!Number.isFinite(d) || d < 0) return this;
        this._repeatDelay = d;
        if (this.vars) this.vars.repeatDelay = d;
        const w = this._gsap._w;
        if (typeof w.wasm_timeline_set_repeat_delay === "function") {
            w.wasm_timeline_set_repeat_delay(this._h, d);
        }
        return this;
    }
    yoyo(val) {
        if (val === undefined) return this._yoyo;
        const y = !!val;
        this._yoyo = y;
        if (this.vars) this.vars.yoyo = y;
        const w = this._gsap._w;
        if (typeof w.wasm_timeline_set_yoyo === "function") {
            w.wasm_timeline_set_yoyo(this._h, y ? 1 : 0);
        }
        return this;
    }
    startTime(val) {
        if (val === undefined) return this._startTime;
        const st = +val;
        if (!Number.isFinite(st) || st < 0) return this;
        this._startTime = st;
        const w = this._gsap._w;
        if (typeof w.wasm_timeline_set_start_time === "function") {
            w.wasm_timeline_set_start_time(this._h, st);
        }
        return this;
    }
    endTime(includeRepeats = true) {
        const span = includeRepeats ? this.totalDuration() : this.duration();
        return this._startTime + span / (this.timeScale() || 1);
    }
    totalTime(val) {
        if (val === undefined) return this.time();
        return this.seek(val);
    }
    totalProgress(p) {
        if (p === undefined) return this.progress();
        return this.progress(p);
    }
    isActive() {
        if (this._killed || this._paused) return false;
        const w = this._gsap._w;
        if (typeof w.wasm_timeline_is_active === "function") {
            return w.wasm_timeline_is_active(this._h) === 1;
        }
        if (this._repeat < 0) return true;
        const p = this.progress();
        return p >= 0 && p < 1 - 1e-9;
    }
    _resolveSeekTarget(pos) {
        if (typeof pos === "number") return Number.isFinite(pos) ? Math.max(0, pos) : null;
        if (typeof pos === "string") {
            const s = pos.trim();
            if (Object.hasOwn(this.labels, s)) return this.labels[s];
            const nested = this.getNestedLabelTime(s);
            if (nested !== undefined) return nested;
            const res = this._resolvePosition(s);
            return res.hasPos ? res.pos : null;
        }
        return null;
    }
    play(from) {
        if (from !== undefined && from !== null) {
            const t = this._resolveSeekTarget(from);
            if (t !== null) this.seek(t);
        }
        this._paused = false;
        this._reversed = false;
        if (this.then === null) delete this.then;
        this._gsap._w.wasm_timeline_play(this._h);
        return this;
    }
    pause(atTime) {
        if (atTime !== undefined && atTime !== null) {
            const t = this._resolveSeekTarget(atTime);
            if (t !== null) this.seek(t);
        }
        this._paused = true;
        this._gsap._w.wasm_timeline_pause(this._h);
        return this;
    }
    resume() {
        this._paused = false;
        if (typeof this._gsap._w.wasm_timeline_resume === "function") {
            this._gsap._w.wasm_timeline_resume(this._h);
        } else {
            this._gsap._w.wasm_timeline_play(this._h);
        }
        return this;
    }
    reverse(from) {
        if (from !== undefined && from !== null) {
            const t = this._resolveSeekTarget(from);
            if (t !== null) this.seek(t);
        }
        this._paused = false;
        this._reversed = true;
        if (this.then === null) delete this.then;
        this._gsap._w.wasm_timeline_reverse(this._h);
        return this;
    }
    paused(val) {
        if (val === undefined) return this._paused;
        return val ? this.pause() : this.resume();
    }
    reversed(val) {
        if (val === undefined) return this._reversed;
        return val ? this.reverse() : this.play();
    }
    restart() {
        this._paused = false;
        this._reversed = false;
        if (this.then === null) delete this.then;
        this._gsap._ensureTrackDirty(1);
        this._gsap._w.wasm_timeline_restart(this._h);
        this._gsap._syncDirty(true, true, true);
        this._gsap._syncJsPropDrivers();
        return this;
    }
    seek(t) {
        const targetTime = this._resolveSeekTarget(t);
        if (targetTime === null) return this;
        this._gsap._ensureTrackDirty(1);
        this._gsap._w.wasm_timeline_seek(this._h, targetTime);
        this._gsap._syncDirty(true, true, true);
        this._gsap._syncJsPropDrivers();
        return this;
    }
    progress(p) {
        if (p === undefined) return this._gsap._w.wasm_timeline_get_progress(this._h);
        if (!Number.isFinite(p)) return this;
        this._gsap._ensureTrackDirty(1);
        this._gsap._w.wasm_timeline_progress(this._h, p);
        this._gsap._syncDirty(true, true, true);
        this._gsap._syncJsPropDrivers();
        return this;
    }
    timeScale(ts) {
        if (ts === undefined) return this._gsap._w.wasm_timeline_get_timescale(this._h);
        if (!Number.isFinite(ts) || ts <= 0) return this;
        this._gsap._w.wasm_timeline_set_timescale(this._h, ts);
        return this;
    }
    iteration(val) {
        const cycle = this.duration() + this._repeatDelay;
        if (val === undefined) {
            if (cycle <= 0) return 1;
            return Math.max(1, Math.floor(this.totalTime() / cycle) + 1);
        }
        const n = Math.max(1, Math.floor(Number(val) || 1));
        return this.seek(Math.min(this.totalDuration(), (n - 1) * cycle));
    }
    getTweensOf(target, nested = true) {
        let targets;
        if (typeof target === "string" && typeof document !== "undefined") {
            targets = Array.from(document.querySelectorAll(target));
        } else if (Array.isArray(target)) {
            targets = target;
        } else if (target !== null && target !== undefined) {
            targets = [target];
        } else {
            return [];
        }
        const set = new Set(targets);
        const out = [];
        const walk = (tl) => {
            for (let i = 0; i < tl._children.length; i++) {
                const ch = tl._children[i];
                if (!ch) continue;
                if (ch instanceof TimelineHandle) {
                    if (nested) walk(ch);
                } else if (ch._targets) {
                    for (let j = 0; j < ch._targets.length; j++) {
                        if (set.has(ch._targets[j])) {
                            out.push(ch);
                            break;
                        }
                    }
                }
            }
        };
        walk(this);
        return out;
    }
    _syncNativeCbFlags(entry) {
        const w = this._gsap._w;
        if (!this._h || typeof w.wasm_timeline_set_cb_flags !== "function") return;
        let flags = 0;
        if (entry) {
            if (entry.onStart) flags |= CB_START;
            if (entry.onUpdate) flags |= CB_UPDATE;
            if (entry.onRepeat) flags |= CB_REPEAT;
            if (entry.onComplete) flags |= CB_COMPLETE;
            if (entry.onReverseComplete) flags |= CB_REVERSE_COMPLETE;
        }
        w.wasm_timeline_set_cb_flags(this._h, flags);
    }
    eventCallback(type, callback, params = []) {
        const VALID = type === "onStart" || type === "onUpdate" || type === "onRepeat" ||
                      type === "onComplete" || type === "onReverseComplete";
        if (!VALID) return callback === undefined ? null : this;
        const map = this._gsap._tlCallbacks;
        if (callback === undefined) {
            if (type === "onComplete" && this._dynOnComplete) return this._dynOnComplete;
            const entry = map.get(this._h);
            return (entry && entry[type]) || null;
        }
        const wrapped = (typeof callback === "function")
            ? (params && params.length > 0 ? () => callback(...params) : callback)
            : null;
        const w = this._gsap._w;
        const canArmNative = !!(this._h && typeof w.wasm_timeline_set_cb_flags === "function");
        if (!canArmNative && type === "onComplete") {
            this._dynOnComplete = wrapped;
            if (wrapped) {
                if (this._killed || (!this._paused && !this.isActive())) {
                    const fn = this._dynOnComplete;
                    this._dynOnComplete = null;
                    fn();
                } else {
                    this._gsap._awaiters.add(this);
                }
            }
            return this;
        }
        let entry = map.get(this._h);
        if (!entry && wrapped) {
            entry = {};
            map.set(this._h, entry);
        }
        if (entry) {
            if (wrapped) entry[type] = wrapped;
            else delete entry[type];
            if (type === "onComplete") this._dynOnComplete = null;
            this._syncNativeCbFlags(entry);
            if (type === "onComplete" && wrapped && (this._killed || (!this._paused && !this.isActive()))) {
                wrapped();
            }
        }
        return this;
    }
    _resolvePromise() {
        const dyn = this._dynOnComplete;
        this._dynOnComplete = null;
        if (dyn && !this._killed) {
            dyn();
        }
        if (!this._resolve) return;
        const r = this._resolve;
        this._resolve = null;
        this._promise = null;
        this.then = null;
        r(this);
    }
    then(onFulfilled, onRejected) {
        if (!this._promise) {
            this._promise = new Promise((resolve) => {
                this._resolve = resolve;
            });
        }
        const p = this._promise;
        if (this._killed || (!this._paused && !this.isActive())) {
            this._resolvePromise();
        } else {
            this._gsap._awaiters.add(this);
        }
        return p.then(onFulfilled, onRejected);
    }
    kill() {
        this._killed = true;
        this._gsap._unregisterId(this);
        this._gsap._awaiters.delete(this);
        this._resolvePromise();
        this._gsap._w.wasm_timeline_kill(this._h);
        this._gsap._tlCallbacks.delete(this._h);
        return this;
    }
    revert() {
        for (let i = this._children.length - 1; i >= 0; i--) {
            const ch = this._children[i];
            if (ch && typeof ch.revert === "function") ch.revert();
            else if (ch && typeof ch.kill === "function") ch.kill();
        }
        this.kill();
        return this;
    }
}

/**
 * Zero-copy Data-Oriented Target Group backed directly by WASM SoA Float64Arrays.
 */
class TargetGroup {
    constructor(gsap, firstTarget, count) {
        this._gsap = gsap;
        this.firstTarget = firstTarget;
        this.count = count;
        this._refreshViews();
    }

    _refreshViews() {
        const g = this._gsap;
        const f = this.firstTarget;
        const c = this.count;
        const mt = g._maxTargets;
        const ch = g._channelsView;
        this.x = ch.subarray(0 * mt + f, 0 * mt + f + c);
        this.y = ch.subarray(1 * mt + f, 1 * mt + f + c);
        this.z = ch.subarray(2 * mt + f, 2 * mt + f + c);
        this.scaleX = ch.subarray(3 * mt + f, 3 * mt + f + c);
        this.scaleY = ch.subarray(4 * mt + f, 4 * mt + f + c);
        this.rotation = ch.subarray(5 * mt + f, 5 * mt + f + c);
        this.opacity = ch.subarray(10 * mt + f, 10 * mt + f + c);
        this.colorR = ch.subarray(13 * mt + f, 13 * mt + f + c);
        this.colorG = ch.subarray(14 * mt + f, 14 * mt + f + c);
        this.colorB = ch.subarray(15 * mt + f, 15 * mt + f + c);
    }

    /**
     * Animate ALL `count` targets in ONE SINGLE WASM call (SIMD128 vectorized for both uniform & staggered!).
     */
    to(vars) {
        const g = this._gsap;
        g._ensureViews();
        const { props } = extractProps(vars);
        if (props.length === 0) return 0;

        const pIds = g._scratchPropIds;
        const pVals = g._scratchPropVals;
        for (let i = 0; i < props.length; i++) {
            pIds[i] = props[i][0];
            pVals[i] = props[i][1];
        }

        const ease = parseEase(vars.ease, g._customEases, g);
        const duration = vars.duration !== undefined ? +vars.duration : 0.5;
        const delay = vars.delay !== undefined ? +vars.delay : 0;
        const repeat = vars.repeat !== undefined ? (vars.repeat | 0) : 0;
        const yoyo = vars.yoyo ? 1 : 0;
        const ovKey = vars.overwrite !== undefined ? String(vars.overwrite) : "none";
        const ov = Object.hasOwn(OVERWRITE_MAP, ovKey) ? OVERWRITE_MAP[ovKey] : 0;

        const st = parseStaggerConfig(vars.stagger, g._customEases, g);

        return g._w.wasm_to_bulk_ex(
            this.firstTarget, this.count,
            g._scratchPropIdsPtr, g._scratchPropValsPtr, props.length,
            duration, delay, ease.id, ease.p1, ease.p2,
            repeat, yoyo, ov,
            st.stEach, st.stAmount, st.stFrom, st.stFromIdx,
            st.gRows, st.gCols, st.stAxis,
            st.stEase, st.stEaseP1, st.stEaseP2
        );
    }
}

export class GsapWasm {
    constructor(instance, config = {}) {
        this._w = instance.exports;
        this._memory = instance.exports.memory;
        this._maxTargets   = safeCap(config.maxTargets, 65536, 262144);
        this._maxTweens    = safeCap(config.maxTweens, 65536, 524288);
        this._maxTimelines = safeCap(config.maxTimelines, 1024, 65536);
        this._maxEvents    = safeCap(config.maxEvents, 8192, 65536);

        const ok = this._w.wasm_init(
            this._maxTargets, this._maxTweens, this._maxTimelines, this._maxEvents
        );
        if (!ok) throw new Error("GsapWasm: wasm_init failed (out of memory)");

        // Reusable WASM scratch buffers (16 prop IDs, 16 prop vals, 8192-byte string/LUT/SVG scratch)
        this._scratchPropIdsPtr = this._w.wasm_alloc(16 * 4);
        this._scratchPropValsPtr = this._w.wasm_alloc(16 * 8);
        this._scratchBytesPtr = this._w.wasm_alloc(8192);

        this._targetMap = new WeakMap();
        this._jsTargets = new Array(this._maxTargets);
        this._jsTargetCount = 0;
        this._domBatcher = new DOMBatcher(this._maxTargets);
        this._callbacks = new Map();
        this._tlCallbacks = new Map();
        this._jsPropDrivers = new Map();
        this._customEases = new Map();
        this._fnEaseCache = new WeakMap();
        this._groups = [];
        this._rafId = null;
        this._lastTs = 0;
        this._tickerListeners = new Set();
        this._tickerTime = 0;
        this._tickerFrame = 0;
        this._tickerFps = 60;
        this._registeredPlugins = new Set();
        this._activeContext = null;
        this._lastTrackDirty = -1;
        this._dispatchDepth = 0;
        this._syncDepth = 0;
        this._viewGen = 0;
        this._resetGen = 0;
        this._dirtySnapList = null;
        this._dirtySnapMask = null;
        this._numBox = [null, 0, 0, 0, 0];
        this.scrollTrigger = null;
        this._inlinePluginHook = null;
        this._activeSprings = [];
        this._springMap = new WeakMap();
        this._rootAnims = [];
        this._respectReducedMotion = false;
        this._extScratchView = null;

        this._refreshMemoryViews();

        this._lastDt = 1 / 60;
        this._lagThreshold = 500;
        this._lagAdjusted = 33;
        this._globalPaused = false;
        this._globalTimeScale = 1;
        this._defaults = Object.create(null);
        this._byId = new Map();
        this._awaiters = new Set();

        const self = this;
        this.ticker = {
            add(fn) { if (typeof fn === "function") self._tickerListeners.add(fn); return fn; },
            remove(fn) { self._tickerListeners.delete(fn); },
            fps(val) { if (Number.isFinite(val) && val > 0) self._tickerFps = val; return self._tickerFps; },
            lagSmoothing(threshold = 500, adjustedLag = 33) {
                const th = Number(threshold);
                if (!Number.isFinite(th) || th <= 0) {
                    self._lagThreshold = 0;
                    self._lagAdjusted = 0;
                } else {
                    self._lagThreshold = th;
                    const adj = Number(adjustedLag);
                    self._lagAdjusted = (Number.isFinite(adj) && adj >= 0) ? Math.min(adj, th) : Math.min(33, th);
                }
            },
            applyLagSmoothing(rawDeltaMs) {
                if (!Number.isFinite(rawDeltaMs) || rawDeltaMs < 0) return 0;
                if (self._lagThreshold > 0 && rawDeltaMs > self._lagThreshold) {
                    return self._lagAdjusted;
                }
                return rawDeltaMs;
            },
            deltaRatio(fps = 60) { return self._lastDt > 0 ? self._lastDt * fps : 1; },
            get time() { return self._tickerTime; },
            get frame() { return self._tickerFrame; },
        };
        this.globalTimeline = {
            time() {
                if (typeof self._w.wasm_timeline_get_time === "function") {
                    return self._w.wasm_timeline_get_time(0);
                }
                return self._tickerTime;
            },
            timeScale(ts) {
                if (ts === undefined) return self._globalTimeScale;
                const v = Number(ts);
                if (Number.isFinite(v) && v >= 0) {
                    self._globalTimeScale = v;
                    if (v === 0) {
                        self._w.wasm_timeline_pause(0);
                    } else {
                        self._w.wasm_timeline_set_timescale(0, v);
                        if (!self._globalPaused) self._w.wasm_timeline_resume(0);
                    }
                }
                return self.globalTimeline;
            },
            paused(val) {
                if (val === undefined) return self._globalPaused;
                return val ? self.globalTimeline.pause() : self.globalTimeline.play();
            },
            pause() {
                self._globalPaused = true;
                self._w.wasm_timeline_pause(0);
                return self.globalTimeline;
            },
            play() {
                self._globalPaused = false;
                if (self._globalTimeScale > 0) self._w.wasm_timeline_resume(0);
                return self.globalTimeline;
            },
            resume() {
                self._globalPaused = false;
                if (self._globalTimeScale > 0) self._w.wasm_timeline_resume(0);
                return self.globalTimeline;
            },
            getChildren() { return self.exportRoot().children; },
            getTweensOf(targets, nested = true) {
                const list = self._resolveTargetList(targets);
                if (list.length === 0) return [];
                const tset = new Set(list);
                const out = [];
                const seen = new Set();
                const visit = (anim, depth) => {
                    if (!anim || anim._killed || seen.has(anim)) return;
                    seen.add(anim);
                    if (anim instanceof TimelineHandle) {
                        if (nested || depth === 0) {
                            for (const ch of anim._children) visit(ch, depth + 1);
                        }
                        return;
                    }
                    if (anim instanceof TweenHandle && anim._targets) {
                        for (let i = 0; i < anim._targets.length; i++) {
                            if (tset.has(anim._targets[i])) {
                                out.push(anim);
                                return;
                            }
                        }
                    }
                };
                for (const a of self._rootAnims) {
                    if (a instanceof TimelineHandle && !nested) continue;
                    visit(a, 0);
                }
                return out;
            },
            clear() {
                const list = self._rootAnims.slice();
                self._rootAnims.length = 0;
                for (const ch of list) {
                    if (ch && typeof ch.kill === "function") ch.kill();
                }
                for (let i = 0; i < self._activeSprings.length; i++) {
                    self._activeSprings[i].done = true;
                }
                self._activeSprings.length = 0;
                self._springMap = new WeakMap();
                if (self._awaiters.size > 0) {
                    for (const anim of Array.from(self._awaiters)) {
                        self._awaiters.delete(anim);
                        if (anim && typeof anim._resolvePromise === "function") anim._resolvePromise();
                    }
                }
                return self.globalTimeline;
            },
        };
    }

    _ensureTrackDirty(flag) {
        if (flag !== this._lastTrackDirty) {
            this._w.wasm_set_track_dirty(flag);
            this._lastTrackDirty = flag;
        }
    }

    _refreshMemoryViews() {
        this._viewGen++;
        const buf = this._memory.buffer;
        const mt = this._maxTargets;
        const chPtr = this._w.wasm_channels_ptr();
        this._channelsView = new Float64Array(buf, chPtr, 16 * mt);
        // Cache all 16 channel subarrays once (eliminates per-frame subarray allocations!)
        this._ch = new Array(16);
        for (let p = 0; p < 16; p++) {
            this._ch[p] = this._channelsView.subarray(p * mt, (p + 1) * mt);
        }
        this._dirtyListView = new Uint32Array(buf, this._w.wasm_dirty_list_ptr(), mt);
        this._dirtyMaskView = new Uint16Array(buf, this._w.wasm_dirty_mask_ptr(), mt);
        this._eventsView = new Uint32Array(buf, this._w.wasm_events_ptr(), this._maxEvents * 2);
        this._matrixScratchView = new Float64Array(buf, this._w.wasm_matrix_scratch_ptr(), 16);
        this._scratchPropIds = new Uint32Array(buf, this._scratchPropIdsPtr, 16);
        this._scratchPropVals = new Float64Array(buf, this._scratchPropValsPtr, 16);
        this._scratchBytes = new Uint8Array(buf, this._scratchBytesPtr, 8192);
        if (typeof this._w.wasm_ext_scratch_ptr === "function") {
            this._extScratchView = new Float64Array(buf, this._w.wasm_ext_scratch_ptr(), 4);
        }
        this._scratchDoubles = new Float64Array(buf, this._scratchBytesPtr, 1024);
        for (const grp of this._groups) grp._refreshViews();
    }

    _ensureViews() {
        if (this._channelsView.buffer !== this._memory.buffer) {
            this._refreshMemoryViews();
        }
    }

    _writeCString(str) {
        this._ensureViews();
        const s = typeof str === "string" ? str : String(str ?? "");
        const encoded = TEXT_ENCODER.encode(s);
        const safeLen = boundedCStringLen(Math.min(encoded.length, 1000000));
        this._scratchBytes.set(encoded.subarray(0, safeLen), 0);
        this._scratchBytes[safeLen] = 0;
        return this._scratchBytesPtr;
    }

    _sampleEaseFn(fn) {
        const localLut = new Float64Array(257);
        for (let i = 0; i <= 256; i++) {
            const p = i / 256;
            let v = p;
            try {
                const out = Number(fn(p));
                if (Number.isFinite(out)) v = out;
            } catch (_) {
                v = p;
            }
            localLut[i] = v;
        }
        return localLut;
    }

    _registerFunctionEase(fn, existingId = 0) {
        if (!existingId) {
            const cached = this._fnEaseCache.get(fn);
            if (cached !== undefined) return cached;
        }
        const localLut = this._sampleEaseFn(fn);
        this._ensureViews();
        this._scratchDoubles.set(localLut, 0);
        const id = (existingId > 0 && typeof this._w.wasm_update_ease_lut === "function")
            ? this._w.wasm_update_ease_lut(existingId, this._scratchBytesPtr)
            : this._w.wasm_register_ease_lut(this._scratchBytesPtr);
        if (id > 0 && !existingId) this._fnEaseCache.set(fn, id);
        return id;
    }

    _syncJsObjectToWasm(obj, tid) {
        const ch = this._ch;
        for (let p = 0; p < 16; p++) {
            const v = obj[PROP_NAMES[p]];
            if (typeof v === "number" && Number.isFinite(v)) {
                ch[p][tid] = v;
            }
        }
    }

    _ensureTarget(obj, syncExisting = false) {
        this._ensureViews();
        if (typeof obj === "number") {
            if (!Number.isInteger(obj) || obj < 0 || obj >= this._maxTargets) {
                throw new RangeError(`GsapWasm: target ID out of range (${obj})`);
            }
            return obj;
        }
        if (!obj || typeof obj !== "object") {
            throw new TypeError("GsapWasm: target must be an object, DOM element, or target ID");
        }
        let tid = this._targetMap.get(obj);
        if (tid !== undefined) {
            if (syncExisting && !isDOMElement(obj)) {
                this._syncJsObjectToWasm(obj, tid);
            }
            return tid;
        }

        tid = this._w.wasm_target_create();
        if (tid === 0xFFFFFFFF) throw new Error("GsapWasm: target pool exhausted");
        this._targetMap.set(obj, tid);

        if (isDOMElement(obj)) {
            this._domBatcher.register(tid, obj);
        } else {
            this._jsTargets[tid] = obj;
            this._jsTargetCount++;
            this._syncJsObjectToWasm(obj, tid);
        }
        return tid;
    }

    registerPlugin(...plugins) {
        for (const p of plugins) if (p) this._registeredPlugins.add(p);
    }

    createTargetGroup(count) {
        this._ensureViews();
        const first = this._w.wasm_targets_create_bulk(count);
        if (first === 0xFFFFFFFF) throw new Error("GsapWasm: bulk target allocation failed");
        const grp = new TargetGroup(this, first, count);
        this._groups.push(grp);
        return grp;
    }

    registerDOMGroup(elements) {
        this._ensureViews();
        const first = this._w.wasm_targets_create_bulk(elements.length);
        if (first === 0xFFFFFFFF) throw new Error("GsapWasm: DOM group allocation failed");
        for (let i = 0; i < elements.length; i++) {
            this._targetMap.set(elements[i], first + i);
            this._domBatcher.register(first + i, elements[i]);
        }
        const grp = new TargetGroup(this, first, elements.length);
        this._groups.push(grp);
        return grp;
    }

    registerEase(name, easeFnOrSvgPath) {
        if (typeof name !== "string") return 0;
        const key = name.trim();
        if (!key || key === "__proto__" || key === "constructor" || key === "prototype") {
            return 0;
        }
        const existingId = this._customEases.get(key) || 0;
        this._ensureViews();
        if (typeof easeFnOrSvgPath === "function") {
            const id = this._registerFunctionEase(easeFnOrSvgPath, existingId);
            if (id > 0) this._customEases.set(key, id);
            return id;
        }
        if (typeof easeFnOrSvgPath !== "string" || !easeFnOrSvgPath) return 0;
        const ptr = this._writeCString(easeFnOrSvgPath);
        const id = (existingId > 0 && typeof this._w.wasm_update_ease_svg === "function")
            ? this._w.wasm_update_ease_svg(existingId, ptr)
            : this._w.wasm_register_ease_svg(ptr);
        if (id > 0) this._customEases.set(key, id);
        return id;
    }

    registerMotionPath(cubicSegments) {
        this._ensureViews();
        if (!Array.isArray(cubicSegments) || cubicSegments.length === 0 || cubicSegments.length > 32) {
            return 0;
        }
        const segCount = cubicSegments.length;
        const buf = this._scratchDoubles;
        for (let i = 0; i < segCount; i++) {
            const s = cubicSegments[i];
            for (let k = 0; k < 8; k++) buf[i * 8 + k] = s[k];
        }
        return this._w.wasm_register_motionpath(this._scratchBytesPtr, segCount);
    }

    _addLabel(tlHandle, name, time) {
        const ptr = this._writeCString(name);
        return this._w.wasm_timeline_add_label(tlHandle, ptr, time);
    }

    _getLabelTime(tlHandle, name) {
        const ptr = this._writeCString(name);
        return this._w.wasm_timeline_get_label(tlHandle, ptr);
    }

    _syncJsPropDrivers() {
        const map = this._jsPropDrivers;
        if (map.size === 0) return;
        const w = this._w;
        const hasActiveCheck = typeof w.wasm_tween_is_active === "function";
        let lastEase = -1, lastP = -1, lastP1 = NaN, lastP2 = NaN, lastR = 0;
        for (const [h, drv] of map) {
            if (!w.wasm_tween_is_valid(h)) {
                map.delete(h);
                continue;
            }
            const p = w.wasm_tween_get_progress(h);
            const active = hasActiveCheck ? w.wasm_tween_is_active(h) : 1;
            if (p > 0 || !active || drv.rendered) {
                let r;
                if (drv.easeId === lastEase && p === lastP && drv.easeP1 === lastP1 && drv.easeP2 === lastP2) {
                    r = lastR;
                } else {
                    r = w.wasm_ease_eval(drv.easeId, p, drv.easeP1, drv.easeP2);
                    lastEase = drv.easeId; lastP = p; lastP1 = drv.easeP1; lastP2 = drv.easeP2; lastR = r;
                }
                const items = drv.items;
                if (items) {
                    for (let i = 0; i < items.length; i++) {
                        const item = items[i];
                        item.target[item.key] = item.start + (item.end - item.start) * r;
                    }
                }
                const cssDescs = drv.cssDescs;
                if (cssDescs) {
                    for (let i = 0; i < cssDescs.length; i++) {
                        applyCompiledCss(cssDescs[i], r);
                    }
                }
                const updaters = drv.updaters;
                if (updaters) {
                    for (let i = 0; i < updaters.length; i++) {
                        updaters[i](r, p);
                    }
                }
                drv.rendered = true;
            }
            if (!drv.isTimelineChild && hasActiveCheck && !active) {
                map.delete(h);
            }
        }
    }

    _captureRevertSnap(list, vars, fromVars) {
        const n = list.length;
        if (n === 0 || n > 64) return null;
        const propKeys = [];
        const addKeys = (src) => {
            if (!src || typeof src !== "object") return;
            for (const k in src) {
                if (!Object.hasOwn(src, k)) continue;
                if (RESERVED_VARS.has(k) || k === "__proto__" || k === "constructor" || k === "prototype") continue;
                if (propKeys.indexOf(k) === -1) propKeys.push(k);
                if (k === "scale") {
                    if (propKeys.indexOf("scaleX") === -1) propKeys.push("scaleX");
                    if (propKeys.indexOf("scaleY") === -1) propKeys.push("scaleY");
                }
            }
        };
        addKeys(vars);
        addKeys(fromVars);

        const BASE_DOM_KEYS = ["transform", "opacity", "width", "height", "color", "backgroundColor"];
        const WASM_NAMES = ["x", "y", "z", "scaleX", "scaleY", "rotation", "rotationX", "rotationY", "skewX", "skewY", "opacity", "width", "height", "r", "g", "b"];
        const snap = new Array(n);
        for (let i = 0; i < n; i++) {
            const t = list[i];
            if (!t || typeof t !== "object") { snap[i] = null; continue; }
            const isDom = isDOMElement(t);
            const tid = this._targetMap.get(t);
            const wasmVals = new Float64Array(16);
            if (tid !== undefined) {
                for (let p = 0; p < 16; p++) wasmVals[p] = this._ch[p][tid];
            } else {
                wasmVals[3] = 1;  // scaleX
                wasmVals[4] = 1;  // scaleY
                wasmVals[10] = 1; // opacity
                if (!isDom) {
                    if (typeof t.scale === "number" && Number.isFinite(t.scale)) {
                        wasmVals[3] = t.scale;
                        wasmVals[4] = t.scale;
                    }
                    for (let p = 0; p < 16; p++) {
                        const nm = WASM_NAMES[p];
                        if (Object.hasOwn(t, nm) && typeof t[nm] === "number" && Number.isFinite(t[nm])) {
                            wasmVals[p] = t[nm];
                        }
                    }
                }
            }
            if (isDom) {
                const styles = Object.create(null);
                for (let j = 0; j < BASE_DOM_KEYS.length; j++) {
                    const sk = BASE_DOM_KEYS[j];
                    styles[sk] = t.style[sk] ?? "";
                }
                for (let j = 0; j < propKeys.length; j++) {
                    const pk = propKeys[j];
                    if (pk.startsWith("--")) {
                        styles[pk] = typeof t.style.getPropertyValue === "function" ? t.style.getPropertyValue(pk) : "";
                    } else if (!Object.hasOwn(PROP, pk) && pk !== "scale" && pk !== "xPercent" && pk !== "yPercent") {
                        styles[pk] = t.style[pk] ?? "";
                    }
                }
                const b = this._domBatcher;
                const domPct = (tid !== undefined && b)
                    ? {
                        hasPct: b.hasPct[tid],
                        xPct: b.xPct[tid],
                        yPct: b.yPct[tid],
                        xUnit: b.xUnitStr ? b.xUnitStr.get(tid) : undefined,
                        yUnit: b.yUnitStr ? b.yUnitStr.get(tid) : undefined,
                        touchedMask: b.touchedMask[tid],
                    }
                    : { hasPct: 0, xPct: 0, yPct: 0, xUnit: undefined, yUnit: undefined, touchedMask: 0 };
                snap[i] = { target: t, isDom: true, styles, domPct, wasmVals };
            } else {
                const props = Object.create(null);
                const deleteKeys = [];
                for (let j = 0; j < propKeys.length; j++) {
                    const pk = propKeys[j];
                    if (Object.hasOwn(t, pk)) props[pk] = t[pk];
                    else deleteKeys.push(pk);
                }
                snap[i] = { target: t, isDom: false, props, deleteKeys, wasmVals };
            }
        }
        return snap;
    }

    _restoreRevertSnap(snap) {
        if (!snap || snap.length === 0) return;
        this._ensureViews();
        const b = this._domBatcher;
        for (let i = 0; i < snap.length; i++) {
            const s = snap[i];
            if (!s || !s.target) continue;
            const t = s.target;
            const tid = this._targetMap.get(t);
            if (tid !== undefined && s.wasmVals) {
                for (let p = 0; p < 16; p++) {
                    this._w.wasm_target_set(tid, p, s.wasmVals[p]);
                }
            }
            if (s.isDom) {
                if (tid !== undefined && s.domPct && b) {
                    b.hasPct[tid] = s.domPct.hasPct;
                    b.xPct[tid] = s.domPct.xPct;
                    b.yPct[tid] = s.domPct.yPct;
                    b.touchedMask[tid] = s.domPct.touchedMask;
                    if (s.domPct.xUnit !== undefined) {
                        if (!b.xUnitStr) b.xUnitStr = new Map();
                        b.xUnitStr.set(tid, s.domPct.xUnit);
                    } else if (b.xUnitStr) {
                        b.xUnitStr.delete(tid);
                    }
                    if (s.domPct.yUnit !== undefined) {
                        if (!b.yUnitStr) b.yUnitStr = new Map();
                        b.yUnitStr.set(tid, s.domPct.yUnit);
                    } else if (b.yUnitStr) {
                        b.yUnitStr.delete(tid);
                    }
                }
                const keys = Object.keys(s.styles);
                for (let j = 0; j < keys.length; j++) {
                    const k = keys[j];
                    const v = s.styles[k];
                    if (k.startsWith("--")) {
                        if (v === "" && typeof t.style.removeProperty === "function") t.style.removeProperty(k);
                        else if (typeof t.style.setProperty === "function") t.style.setProperty(k, v);
                    } else {
                        t.style[k] = v;
                    }
                }
            } else {
                const keys = Object.keys(s.props);
                for (let j = 0; j < keys.length; j++) {
                    const k = keys[j];
                    t[k] = s.props[k];
                }
                if (s.deleteKeys) {
                    for (let j = 0; j < s.deleteKeys.length; j++) {
                        delete t[s.deleteKeys[j]];
                    }
                }
            }
        }
        this._w.wasm_clear_frame_buffers();
    }

    _createTweens(targets, fromVars, toVars, modeFlags, tlHandle, hasPos, posOverride, _skipTrack = false, _forceNoBulk = false) {
        this._ensureViews();
        this._ensureTrackDirty(1);
        const vars = toVars || {};
        let list;
        if (typeof targets === "string" && typeof document !== "undefined") {
            list = Array.from(document.querySelectorAll(targets));
        } else if (Array.isArray(targets)) {
            list = targets;
        } else if (targets !== null && targets !== undefined) {
            list = [targets];
        } else {
            return new TweenHandle(this, []);
        }
        if (list.length === 0) return new TweenHandle(this, []);
        if (this._activeContext && this._activeContext._snapshot) {
            this._activeContext._snapshot(list);
        }
        const revertSnap = list.length <= 64 ? this._captureRevertSnap(list, vars, fromVars) : null;

        if (vars.keyframes && modeFlags === 0) {
            return this._createKeyframes(list, vars, tlHandle, hasPos, posOverride);
        }

        const defs = this._defaults;
        const easeSpec = vars.ease !== undefined ? vars.ease : defs.ease;
        const ease = parseEase(easeSpec, this._customEases, this);
        const defDur = defs.duration !== undefined ? +defs.duration : 0.5;
        let duration = vars.duration !== undefined
            ? +vars.duration
            : (ease.id === EASE.spring && typeof this._w.wasm_spring_settle_time === "function"
                ? this._w.wasm_spring_settle_time(ease.p1, ease.p2, 1.0, 0.0, 1e-3)
                : defDur);
        if (this._respectReducedMotion && duration > 0.001 && this.prefersReducedMotion()) {
            duration = 0.001;
        }
        const baseDelay = vars.delay !== undefined ? +vars.delay : (defs.delay !== undefined ? +defs.delay : 0);
        const repeat = vars.repeat !== undefined ? (vars.repeat | 0) : (defs.repeat !== undefined ? (defs.repeat | 0) : 0);
        const repeatDelay = vars.repeatDelay !== undefined ? +vars.repeatDelay : (defs.repeatDelay !== undefined ? +defs.repeatDelay : 0);
        const yoyo = (vars.yoyo !== undefined ? vars.yoyo : defs.yoyo) ? 1 : 0;
        const ovRaw = vars.overwrite !== undefined ? vars.overwrite : defs.overwrite;
        const ovKey = ovRaw !== undefined ? String(ovRaw) : "none";
        const ov = Object.hasOwn(OVERWRITE_MAP, ovKey) ? OVERWRITE_MAP[ovKey] : 0;

        let extraFlags = modeFlags;
        if (vars.paused) extraFlags |= TW_FLAG_START_PAUSED;
        if (vars.reversed) extraFlags |= TW_FLAG_REVERSED;
        const isFromLike = (modeFlags & (TW_FLAG_FROM | TW_FLAG_FROM_TO)) !== 0;
        if (vars.immediateRender === false) {
            extraFlags |= TW_FLAG_NO_IMMEDIATE_RENDER;
        } else if (vars.immediateRender === true || isFromLike) {
            extraFlags |= TW_FLAG_IMMEDIATE_RENDER;
        }

        let cbFlags = 0;
        if (vars.onStart) cbFlags |= CB_START;
        if (vars.onUpdate) cbFlags |= CB_UPDATE;
        if (vars.onRepeat) cbFlags |= CB_REPEAT;
        if (vars.onComplete) cbFlags |= CB_COMPLETE;
        if (vars.onReverseComplete) cbFlags |= CB_REVERSE_COMPLETE;

        // Fast bulk path for plain gsap.to(objOrArray, simpleVars) (N >= 1, zero-alloc prop & dup check!)
        const canBulkRoute = (
            !_forceNoBulk && tlHandle === 0 && modeFlags === 0 && duration > 0 && list.length >= 1 &&
            !vars.paused && !vars.reversed && !vars.immediateRender &&
            typeof vars.stagger !== "function" &&
            !cbFlags && !vars.snap && !vars.physics2D && !vars.motionPath && !vars.morphSVG &&
            !vars.drawSVG && !vars.text && !vars.scrambleText && !vars.inertia && !vars.scrollTo && !vars.code &&
            !vars.scrollTrigger && repeatDelay === 0
        );
        if (canBulkRoute) {
            const firstObj = list[0];
            if (firstObj && typeof firstObj === "object" && !this._targetMap.has(firstObj)) {
                const firstIsDom = isDOMElement(firstObj);
                const pIds = this._scratchPropIds;
                const pVals = this._scratchPropVals;
                let propLen = 0;
                let seenMask = 0;
                let colorKind = 0;
                let hasColor = false;
                let simpleOk = true;
                for (const k in vars) {
                    if (!Object.hasOwn(vars, k) || RESERVED_VARS.has(k)) continue;
                    const raw = vars[k];
                    if (typeof raw === "function") { simpleOk = false; break; }
                    if (k === "scale") {
                        if (typeof raw !== "number" || !Number.isFinite(raw)) { simpleOk = false; break; }
                        if (!(seenMask & (1 << PROP.scaleX))) {
                            seenMask |= (1 << PROP.scaleX); pIds[propLen] = PROP.scaleX; pVals[propLen++] = raw;
                        }
                        if (!(seenMask & (1 << PROP.scaleY))) {
                            seenMask |= (1 << PROP.scaleY); pIds[propLen] = PROP.scaleY; pVals[propLen++] = raw;
                        }
                    } else if (k === "backgroundColor" || k === "color") {
                        const rgb = parseColor(raw);
                        if (!rgb) { simpleOk = false; break; }
                        if (!(seenMask & (1 << PROP.colorR))) {
                            seenMask |= (1 << PROP.colorR) | (1 << PROP.colorG) | (1 << PROP.colorB);
                            pIds[propLen] = PROP.colorR; pVals[propLen++] = rgb[0];
                            pIds[propLen] = PROP.colorG; pVals[propLen++] = rgb[1];
                            pIds[propLen] = PROP.colorB; pVals[propLen++] = rgb[2];
                            colorKind = (k === "color") ? 1 : 0;
                            hasColor = true;
                        }
                    } else if (Object.hasOwn(PROP, k)) {
                        if (typeof raw !== "number" || !Number.isFinite(raw)) { simpleOk = false; break; }
                        const pid = PROP[k];
                        const bit = 1 << pid;
                        if (!(seenMask & bit)) {
                            seenMask |= bit;
                            pIds[propLen] = pid;
                            pVals[propLen++] = raw;
                        }
                    } else {
                        // Arbitrary JS prop or complex CSS prop -> fall through to full path
                        simpleOk = false;
                        break;
                    }
                }
                if (simpleOk && propLen > 0) {
                    const n = list.length;
                    let allNewHomogeneous = true;
                    const tmap = this._targetMap;
                    if (n <= 24) {
                        for (let i = 1; i < n; i++) {
                            const el = list[i];
                            if (!el || typeof el !== "object" || tmap.has(el) || isDOMElement(el) !== firstIsDom) {
                                allNewHomogeneous = false;
                                break;
                            }
                            for (let j = 0; j < i; j++) {
                                if (list[j] === el) { allNewHomogeneous = false; break; }
                            }
                            if (!allNewHomogeneous) break;
                        }
                    } else {
                        const seen = new Set();
                        seen.add(firstObj);
                        for (let i = 1; i < n; i++) {
                            const el = list[i];
                            if (
                                !el || typeof el !== "object" ||
                                tmap.has(el) || seen.has(el) ||
                                isDOMElement(el) !== firstIsDom
                            ) {
                                allNewHomogeneous = false;
                                break;
                            }
                            seen.add(el);
                        }
                    }
                    if (allNewHomogeneous) {
                        const firstTid = this._w.wasm_targets_create_bulk(n);
                        if (firstTid !== 0xFFFFFFFF) {
                            const ch = this._ch;
                            if (firstIsDom) {
                                const db = this._domBatcher;
                                for (let i = 0; i < n; i++) {
                                    const el = list[i];
                                    const tid = firstTid + i;
                                    tmap.set(el, tid);
                                    db.register(tid, el);
                                    if (hasColor) db.setColorProp(tid, colorKind);
                                }
                            } else {
                                const objs = this._jsTargets;
                                if (propLen === 4 && pIds[0] === 0 && pIds[1] === 1 && pIds[2] === 5 && pIds[3] === 3) {
                                    const c0 = ch[0], c1 = ch[1], c5 = ch[5], c3 = ch[3];
                                    for (let i = 0; i < n; i++) {
                                        const el = list[i];
                                        const tid = firstTid + i;
                                        tmap.set(el, tid);
                                        objs[tid] = el;
                                        const vx = el.x; if (typeof vx === "number" && Number.isFinite(vx)) c0[tid] = vx;
                                        const vy = el.y; if (typeof vy === "number" && Number.isFinite(vy)) c1[tid] = vy;
                                        const vr = el.rotation; if (typeof vr === "number" && Number.isFinite(vr)) c5[tid] = vr;
                                        const vs = el.scaleX; if (typeof vs === "number" && Number.isFinite(vs)) c3[tid] = vs;
                                    }
                                    this._jsTargetCount += n;
                                } else {
                                    for (let i = 0; i < n; i++) {
                                        const el = list[i];
                                        const tid = firstTid + i;
                                        tmap.set(el, tid);
                                        objs[tid] = el;
                                        for (let p = 0; p < propLen; p++) {
                                            const pid = pIds[p];
                                            const v = el[PROP_NAMES[pid]];
                                            if (typeof v === "number" && Number.isFinite(v)) ch[pid][tid] = v;
                                        }
                                    }
                                    this._jsTargetCount += n;
                                }
                            }
                            if (vars.stagger) {
                                const st = parseStaggerConfig(vars.stagger, this._customEases, this);
                                this._w.wasm_to_bulk_ex(
                                    firstTid, n,
                                    this._scratchPropIdsPtr, this._scratchPropValsPtr, propLen,
                                    duration, baseDelay, ease.id, ease.p1, ease.p2,
                                    repeat, yoyo, ov,
                                    st.stEach, st.stAmount, st.stFrom, st.stFromIdx,
                                    st.gRows, st.gCols, st.stAxis,
                                    st.stEase, st.stEaseP1, st.stEaseP2
                                );
                            } else {
                                this._w.wasm_to_bulk_ex(
                                    firstTid, n,
                                    this._scratchPropIdsPtr, this._scratchPropValsPtr, propLen,
                                    duration, baseDelay, ease.id, ease.p1, ease.p2,
                                    repeat, yoyo, ov,
                                    0, 0, 0, 0, 0, 0, 0, 0, 0, 0
                                );
                            }
                            const bulkH = typeof this._w.wasm_last_bulk_handle === "function"
                                ? this._w.wasm_last_bulk_handle()
                                : 0;
                            const grpSpec = { targets, fromVars, toVars, modeFlags, tlHandle, hasPos, posOverride };
                            const grpMeta = {
                                duration, delay: baseDelay, repeat, repeatDelay, yoyo,
                                paused: !!vars.paused, reversed: !!vars.reversed,
                                easeId: ease.id, easeP1: ease.p1, easeP2: ease.p2, vars
                            };
                            const grpHandle = new TweenHandle(this, [], bulkH ? null : list.slice(), bulkH, list.slice(), grpSpec, grpMeta);
                            grpHandle._revertSnap = revertSnap;
                            if (!_skipTrack) {
                                this._registerId(vars.id, grpHandle);
                                if (this._activeContext) this._activeContext._track(grpHandle, list);
                                this._trackRootAnim(grpHandle);
                            }
                            return grpHandle;
                        }
                    }
                }
            }
        }

        // Compute full WASM or function stagger delays (incl. gsap.utils.distribute()!)
        let staggerDelays = null;
        if (typeof vars.stagger === "function" && list.length > 0) {
            staggerDelays = new Float64Array(list.length);
            let minOff = 0;
            for (let i = 0; i < list.length; i++) {
                const rawOff = +vars.stagger(i, list[i], list);
                const off = Number.isFinite(rawOff) ? rawOff : 0;
                staggerDelays[i] = off;
                if (off < minOff) minOff = off;
            }
            if (minOff < 0) {
                const shift = -minOff;
                for (let i = 0; i < list.length; i++) staggerDelays[i] += shift;
            }
        } else if (list.length > 1 && vars.stagger) {
            const st = parseStaggerConfig(vars.stagger, this._customEases, this);
            if (st.stEach !== 0 || st.stAmount !== 0) {
                const ptr = this._w.wasm_stagger_compute(
                    list.length, st.stEach, st.stAmount,
                    st.stFrom, st.stFromIdx, st.gRows, st.gCols, st.stAxis,
                    st.stEase, st.stEaseP1, st.stEaseP2
                );
                if (ptr) {
                    staggerDelays = new Float64Array(this._memory.buffer, ptr, list.length).slice();
                }
            }
        }

        // Attach callbacks ONCE on the controlling target (last delay) so onStart/onUpdate/onComplete fire ONCE
        let cbTargetIdx = 0;
        if (staggerDelays) {
            let maxD = -Infinity;
            for (let i = 0; i < list.length; i++) {
                if (staggerDelays[i] >= maxD) { maxD = staggerDelays[i]; cbTargetIdx = i; }
            }
        } else {
            cbTargetIdx = list.length - 1;
        }

        const hasWasmPlugin = !!(
            vars.physics2D ||
            vars.motionPath ||
            (vars.morphSVG && typeof vars.morphSVG === "number")
        );
        const hasInlinePluginKey = typeof this._inlinePluginHook === "function" && !!(
            (vars.morphSVG && typeof vars.morphSVG !== "number") ||
            vars.drawSVG !== undefined ||
            vars.text !== undefined ||
            vars.scrambleText !== undefined ||
            (vars.inertia && typeof vars.inertia === "object") ||
            vars.scrollTo !== undefined ||
            vars.code !== undefined
        );

        const handles = [];
        for (let i = 0; i < list.length; i++) {
            const target = list[i];
            const tid = this._ensureTarget(target, true);
            const stOff = staggerDelays ? staggerDelays[i] : 0;
            const delay = baseDelay + stOff;
            const myCb = (i === cbTargetIdx) ? cbFlags : 0;

            const curReader = (pid) => this._ch[pid][tid];

            let fromPropsMap = null;
            let fromExtraMap = null;
            let fromCssMap = null;
            let fromPctMap = null;
            if (fromVars) {
                fromPropsMap = new Map();
                fromExtraMap = new Map();
                fromCssMap = new Map();
                fromPctMap = new Map();
                const fRes = extractProps(fromVars, target, i, list, curReader);
                for (const [pid, val] of fRes.props) fromPropsMap.set(pid, val);
                for (const [k, val] of fRes.extraJs) fromExtraMap.set(k, val);
                for (const [k, val] of fRes.extraCss) fromCssMap.set(k, val);
                for (const [k, val] of fRes.extraPct) fromPctMap.set(k, val);
            }

            // In fromTo(), relative toVars (e.g. "+=50") resolve against fromVars!
            const toCurReader = (modeFlags & TW_FLAG_FROM_TO) && fromPropsMap
                ? (pid) => (fromPropsMap.has(pid) ? fromPropsMap.get(pid) : this._ch[pid][tid])
                : curReader;
            const toExtraCurReader = (modeFlags & TW_FLAG_FROM_TO) && fromExtraMap
                ? (k) => (fromExtraMap.has(k) ? fromExtraMap.get(k) : (typeof target[k] === "number" && Number.isFinite(target[k]) ? target[k] : 0))
                : null;

            const { props: toProps, extraJs: toExtra, extraCss: toCss, extraPct: toPct, colorKind, hasColor } = extractProps(
                vars, target, i, list, toCurReader, toExtraCurReader
            );

            const immediateApplyZero = (duration === 0 && tlHandle === 0 && delay <= 0 && !vars.paused);
            const hasJsDrvFlag = (!immediateApplyZero && (toExtra.length > 0 || toCss.length > 0 || toPct.length > 0 || hasInlinePluginKey))
                ? TW_FLAG_HAS_JS_DRIVER
                : 0;

            const h = this._w.wasm_tween_begin(
                tid, tlHandle, duration, delay,
                ease.id, ease.p1, ease.p2,
                repeat, repeatDelay, yoyo, ov, myCb, extraFlags | hasJsDrvFlag
            );
            if (!h) continue;
            handles.push(h);

            if (hasColor && isDOMElement(target)) {
                this._domBatcher.setColorProp(tid, colorKind);
            }

            let wasmMask = 0;
            for (let p = 0; p < toProps.length; p++) {
                const pid = toProps[p][0];
                wasmMask |= (1 << pid);
                const toV = toProps[p][1];
                const fromV = fromPropsMap && fromPropsMap.has(pid) ? fromPropsMap.get(pid) : toV;
                this._w.wasm_tween_add_prop(h, pid, fromV, toV);
            }

            let drvItems = null;
            let drvCss = null;
            let drvUpdaters = null;

            // Arbitrary JS object properties driver synced with WASM tween progress
            if (toExtra.length > 0) {
                drvItems = toExtra.map(([key, toV]) => {
                    const cur = typeof target[key] === "number" ? target[key] : 0;
                    if (modeFlags & TW_FLAG_FROM_TO) {
                        const fv = fromExtraMap.has(key) ? fromExtraMap.get(key) : cur;
                        if (extraFlags & TW_FLAG_IMMEDIATE_RENDER) target[key] = fv;
                        return { target, key, start: fv, end: toV };
                    }
                    if (modeFlags & TW_FLAG_FROM) {
                        if (extraFlags & TW_FLAG_IMMEDIATE_RENDER) target[key] = toV;
                        return { target, key, start: toV, end: cur };
                    }
                    if (immediateApplyZero) target[key] = toV;
                    return { target, key, start: cur, end: toV };
                });
            }

            // Complex CSS string/unit/--var/color/filter/clipPath/boxShadow driver synced with WASM ease
            if (toCss.length > 0) {
                drvCss = [];
                for (let c = 0; c < toCss.length; c++) {
                    const [cProp, toVal] = toCss[c];
                    if (this._activeContext && this._activeContext._snapshotCssProp) {
                        this._activeContext._snapshotCssProp(target, cProp);
                    }
                    let desc = null;
                    if (modeFlags & TW_FLAG_FROM_TO) {
                        const fv = fromCssMap && fromCssMap.has(cProp) ? fromCssMap.get(cProp) : undefined;
                        desc = compileCssTransition(target, cProp, fv, toVal);
                        if (desc && (extraFlags & TW_FLAG_IMMEDIATE_RENDER)) applyCompiledCss(desc, 0);
                    } else if (modeFlags & TW_FLAG_FROM) {
                        const cur = readCssProperty(target, cProp);
                        desc = compileCssTransition(target, cProp, toVal, cur || toVal);
                        if (desc && (extraFlags & TW_FLAG_IMMEDIATE_RENDER)) applyCompiledCss(desc, 0);
                    } else {
                        desc = compileCssTransition(target, cProp, undefined, toVal);
                        if (desc && immediateApplyZero) applyCompiledCss(desc, 1);
                    }
                    if (desc) drvCss.push(desc);
                }
                if (drvCss.length === 0) drvCss = null;
            }

            // xPercent / yPercent and non-px unit x/y transforms on DOM elements
            if (toPct.length > 0) {
                drvUpdaters = drvUpdaters || [];
                const db = this._domBatcher;
                for (let q = 0; q < toPct.length; q++) {
                    const [pKey, pVal, isUnit] = toPct[q];
                    const isY = (pKey === "yPercent" || pKey === "y");
                    if (!isUnit) {
                        const cur = isY ? db.yPct[tid] : db.xPct[tid];
                        let sV = cur, eV = pVal;
                        if (modeFlags & TW_FLAG_FROM_TO) {
                            sV = fromPctMap && fromPctMap.has(pKey) ? +fromPctMap.get(pKey) : cur;
                            if (extraFlags & TW_FLAG_IMMEDIATE_RENDER) db.setPercent(tid, isY, sV);
                        } else if (modeFlags & TW_FLAG_FROM) {
                            sV = pVal; eV = cur;
                            if (extraFlags & TW_FLAG_IMMEDIATE_RENDER) db.setPercent(tid, isY, sV);
                        } else if (immediateApplyZero) {
                            db.setPercent(tid, isY, eV);
                        }
                        const delta = eV - sV;
                        const applyPct = (r) => db.setPercent(tid, isY, sV + delta * r);
                        applyPct._target = target;
                        applyPct._prop = pKey;
                        drvUpdaters.push(applyPct);
                    } else {
                        const fromRaw = (modeFlags & TW_FLAG_FROM_TO) && fromPctMap && fromPctMap.has(pKey)
                            ? fromPctMap.get(pKey)
                            : ((modeFlags & TW_FLAG_FROM) ? pVal : "0px");
                        const endRaw = (modeFlags & TW_FLAG_FROM) ? "0px" : pVal;
                        const dummy = { style: Object.create(null) };
                        const desc = compileCssTransition(dummy, "v", fromRaw, endRaw);
                        if (desc) {
                            const applyUnit = (r) => {
                                applyCompiledCss(desc, r);
                                db.setUnitTranslate(tid, isY, dummy.style.v);
                            };
                            applyUnit._target = target;
                            applyUnit._prop = pKey;
                            if (immediateApplyZero) applyUnit(1);
                            else if (extraFlags & TW_FLAG_IMMEDIATE_RENDER) applyUnit(0);
                            drvUpdaters.push(applyUnit);
                        }
                    }
                }
            }

            if (vars.snap !== undefined && typeof vars.snap === "number") {
                this._w.wasm_tween_set_snap(h, vars.snap);
            }
            if (vars.physics2D) {
                const ph = vars.physics2D;
                const ang = ph.angle ?? 0;
                const accelAng = ph.accelerationAngle !== undefined ? ph.accelerationAngle : ang;
                const accel = ph.gravity !== undefined ? 0 : (ph.acceleration ?? 0);
                this._w.wasm_tween_attach_physics2d(
                    h, ph.velocity || 0, ang, accel, accelAng, ph.gravity || 0, ph.friction || 0
                );
            }
            if (vars.motionPath && (typeof vars.motionPath === "number" || typeof vars.motionPath.pathId === "number")) {
                const mp = vars.motionPath;
                const pathId = typeof mp === "number" ? mp : mp.pathId;
                const arSpec = (typeof mp === "object") ? mp.autoRotate : false;
                const autoRotate = (arSpec === true || typeof arSpec === "number") ? 1 : 0;
                const arOffset = typeof arSpec === "number" && Number.isFinite(arSpec) ? arSpec : 0;
                this._w.wasm_tween_attach_motionpath_ex(h, pathId, autoRotate, arOffset);
            }
            if (vars.morphSVG && typeof vars.morphSVG === "number") {
                this._w.wasm_tween_attach_morphsvg(h, vars.morphSVG);
            }

            // Inline plugin hook (registered by createFullGsap for morphSVG/drawSVG/text/scrambleText/motionPath/inertia/scrollTo/code)
            if (typeof this._inlinePluginHook === "function") {
                const hookUpdaters = this._inlinePluginHook(
                    h, target, tid, fromVars, vars, modeFlags, extraFlags, immediateApplyZero
                );
                if (hookUpdaters && hookUpdaters.length > 0) {
                    drvUpdaters = drvUpdaters ? drvUpdaters.concat(hookUpdaters) : hookUpdaters;
                }
            }

            if (!immediateApplyZero && (drvItems || drvCss || drvUpdaters)) {
                this._jsPropDrivers.set(h, {
                    target,
                    wasmMask,
                    hasWasmPlugin,
                    hasWasmProps: (wasmMask !== 0) || hasWasmPlugin,
                    easeId: ease.id,
                    easeP1: ease.p1,
                    easeP2: ease.p2,
                    items: drvItems,
                    cssDescs: drvCss,
                    updaters: drvUpdaters,
                    isTimelineChild: tlHandle !== 0,
                    rendered: !!(extraFlags & TW_FLAG_IMMEDIATE_RENDER),
                });
            }

            if (myCb) {
                this._callbacks.set(h, {
                    onStart: vars.onStart,
                    onUpdate: vars.onUpdate,
                    onRepeat: vars.onRepeat,
                    onComplete: vars.onComplete,
                    onReverseComplete: vars.onReverseComplete,
                });
            }

            const pos = hasPos ? posOverride + stOff : 0;
            this._w.wasm_tween_commit(h, pos, hasPos);
        }

        // Snapshot events BEFORE _syncDirty clears frame buffers so gsap.set({ onComplete }) fires!
        const shouldFlushNow =
            (tlHandle === 0 && (duration === 0 || (extraFlags & TW_FLAG_IMMEDIATE_RENDER))) ||
            (tlHandle !== 0 && (extraFlags & TW_FLAG_IMMEDIATE_RENDER));
        if (shouldFlushNow) {
            const snap = (this._callbacks.size > 0 || this._tlCallbacks.size > 0)
                ? this._snapshotEvents()
                : { evs: null, count: 0 };
            this._syncDirty(true, true, true);
            if (snap.count > 0) this._dispatchEventRange(snap.evs, snap.count, 0);
        }

        const twSpec = { targets, fromVars, toVars, modeFlags, tlHandle, hasPos, posOverride };
        const twMeta = {
            duration, delay: baseDelay, repeat, repeatDelay, yoyo,
            paused: !!vars.paused, reversed: !!vars.reversed,
            easeId: ease.id, easeP1: ease.p1, easeP2: ease.p2, vars
        };
        const twHandle = new TweenHandle(this, handles, null, 0, list.slice(), twSpec, twMeta);
        twHandle._revertSnap = revertSnap;

        if (!_skipTrack) {
            this._registerId(vars.id, twHandle);
            // Wire inline scrollTrigger: { ... } directly on gsap.to/from/fromTo
            if (vars.scrollTrigger && this.scrollTrigger) {
                const stCfg = typeof vars.scrollTrigger === "string"
                    ? { trigger: vars.scrollTrigger, animation: twHandle }
                    : { ...vars.scrollTrigger, animation: twHandle };
                twHandle.scrollTrigger = this.scrollTrigger.create(stCfg);
            }
            if (this._activeContext) this._activeContext._track(twHandle, list);
            if (tlHandle === 0) this._trackRootAnim(twHandle);
        }
        return twHandle;
    }

    _trackRootAnim(anim) {
        if (this._rootAnims.length > 512) {
            const live = [];
            for (let i = 0; i < this._rootAnims.length; i++) {
                const a = this._rootAnims[i];
                if (a && !a._killed && (a._paused || a.isActive())) {
                    live.push(a);
                }
            }
            this._rootAnims = live;
        }
        this._rootAnims.push(anim);
    }

    /**
     * GSAP 3.9+ Keyframes support:
     *  - Array keyframes:      keyframes: [{ x: 100, duration: 0.4 }, { y: 80, ease: "bounce.out" }]
     *  - Percentage keyframes: keyframes: { "0%": { x: 0 }, "50%": { x: 200, scale: 1.2 }, "100%": { x: 0 }, easeEach: "power2.inOut" }
     *  - Property-array:       keyframes: { x: [0, 120, 60], y: [0, -40, 0], easeEach: "sine.inOut" }
     */
    _createKeyframes(list, vars, tlHandle, hasPos, posOverride) {
        const kf = vars.keyframes;
        const totalDur = vars.duration !== undefined ? Math.max(0.001, +vars.duration) : 1.0;
        const defaultEase = (kf && !Array.isArray(kf) && kf.easeEach) || vars.ease || "power1.out";
        const baseDelay = vars.delay !== undefined ? +vars.delay : 0;

        let targetTlHandle = tlHandle;
        let wrapperTl = null;
        if (targetTlHandle === 0) {
            wrapperTl = this.timeline({
                delay: baseDelay,
                repeat: vars.repeat || 0,
                repeatDelay: vars.repeatDelay || 0,
                yoyo: !!vars.yoyo,
                paused: !!vars.paused,
                reversed: !!vars.reversed,
                onStart: vars.onStart,
                onUpdate: vars.onUpdate,
                onRepeat: vars.onRepeat,
                onComplete: vars.onComplete,
                onReverseComplete: vars.onReverseComplete,
                scrollTrigger: vars.scrollTrigger,
            });
            targetTlHandle = wrapperTl._h;
        }
        const baseOffset = hasPos ? posOverride : (tlHandle !== 0 ? this._w.wasm_timeline_get_duration(tlHandle) : 0);

        if (Array.isArray(kf)) {
            let cursor = baseOffset;
            const autoSegDur = kf.length > 0 ? totalDur / kf.length : totalDur;
            for (let i = 0; i < kf.length; i++) {
                const frame = kf[i];
                if (!frame || typeof frame !== "object") continue;
                const segDur = frame.duration !== undefined ? +frame.duration : autoSegDur;
                const segDelay = frame.delay !== undefined ? +frame.delay : 0;
                const segVars = Object.assign({}, frame, {
                    duration: segDur,
                    ease: frame.ease !== undefined ? frame.ease : defaultEase,
                    delay: 0,
                    keyframes: undefined,
                });
                if (vars.stagger !== undefined && segVars.stagger === undefined) segVars.stagger = vars.stagger;
                this._createTweens(list, null, segVars, 0, targetTlHandle, 1, cursor + segDelay);
                cursor += segDelay + segDur;
            }
        } else if (kf && typeof kf === "object") {
            const pctEntries = [];
            const arrayProps = [];
            for (const k of Object.keys(kf)) {
                if (k === "easeEach" || k === "ease") continue;
                const pctMatch = /^(\d+(?:\.\d+)?)%$/.exec(k.trim());
                if (pctMatch && kf[k] && typeof kf[k] === "object") {
                    pctEntries.push({ pct: Math.max(0, Math.min(100, parseFloat(pctMatch[1]))) / 100, props: kf[k] });
                } else if (Array.isArray(kf[k])) {
                    arrayProps.push([k, kf[k]]);
                }
            }
            if (pctEntries.length > 0) {
                pctEntries.sort((a, b) => a.pct - b.pct);
                let prevPct = 0;
                for (let i = 0; i < pctEntries.length; i++) {
                    const entry = pctEntries[i];
                    const spanPct = entry.pct - prevPct;
                    const segDur = spanPct <= 1e-6 ? 0 : spanPct * totalDur;
                    const segPos = baseOffset + prevPct * totalDur;
                    const segVars = Object.assign({}, entry.props, {
                        duration: segDur,
                        ease: entry.props.ease !== undefined ? entry.props.ease : defaultEase,
                        keyframes: undefined,
                    });
                    if (vars.stagger !== undefined && segVars.stagger === undefined) segVars.stagger = vars.stagger;
                    this._createTweens(list, null, segVars, 0, targetTlHandle, 1, segPos);
                    prevPct = entry.pct;
                }
            } else if (arrayProps.length > 0) {
                let maxLen = 0;
                for (const [, arr] of arrayProps) if (arr.length > maxLen) maxLen = arr.length;
                if (maxLen > 0) {
                    const segDur = totalDur / maxLen;
                    for (let step = 0; step < maxLen; step++) {
                        const segVars = { duration: segDur, ease: defaultEase };
                        for (const [prop, arr] of arrayProps) {
                            if (step < arr.length) segVars[prop] = arr[step];
                        }
                        if (vars.stagger !== undefined) segVars.stagger = vars.stagger;
                        this._createTweens(list, null, segVars, 0, targetTlHandle, 1, baseOffset + step * segDur);
                    }
                }
            }
        }

        return wrapperTl || new TweenHandle(this, []);
    }

    /**
     * Analytical C/WASM Velocity-Preserving Spring Physics (`gsap.springTo`).
     * Interrupting an in-flight spring seamlessly inherits its exact instantaneous velocity!
     */
    springTo(targets, vars, springOpts = {}) {
        this._ensureViews();
        const list = (typeof targets === "string" && typeof document !== "undefined")
            ? Array.from(document.querySelectorAll(targets))
            : (Array.isArray(targets) ? targets : [targets]);
        if (list.length === 0 || !vars || typeof vars !== "object") {
            return { kill() {}, progress: () => 1 };
        }

        const presetKey = springOpts.preset || vars.preset;
        const preset = presetKey && Object.hasOwn(SPRING_PRESETS, `spring.${String(presetKey).toLowerCase()}`)
            ? SPRING_PRESETS[`spring.${String(presetKey).toLowerCase()}`]
            : (presetKey && Object.hasOwn(SPRING_PRESETS, String(presetKey).toLowerCase())
                ? SPRING_PRESETS[String(presetKey).toLowerCase()]
                : null);

        const stiffness = Number.isFinite(springOpts.stiffness ?? vars.stiffness)
            ? +(springOpts.stiffness ?? vars.stiffness)
            : (preset ? preset.stiffness : 220);
        const damping = Number.isFinite(springOpts.damping ?? vars.damping)
            ? +(springOpts.damping ?? vars.damping)
            : (preset ? preset.damping : 20);
        const mass = Number.isFinite(springOpts.mass ?? vars.mass)
            ? +(springOpts.mass ?? vars.mass)
            : (preset ? preset.mass : 1);
        const explicitVel = Number.isFinite(springOpts.velocity ?? vars.velocity)
            ? +(springOpts.velocity ?? vars.velocity)
            : null;
        const onUpdate = vars.onUpdate || springOpts.onUpdate || null;
        const onComplete = vars.onComplete || springOpts.onComplete || null;
        const reduced = this._respectReducedMotion && this.prefersReducedMotion();

        const created = [];
        for (let i = 0; i < list.length; i++) {
            const target = list[i];
            if (!target || typeof target !== "object") continue;
            const isDom = isDOMElement(target);
            const tid = this._ensureTarget(target, true);
            const curReader = (pid) => this._ch[pid][tid];
            const { props, extraJs } = extractProps(vars, target, i, list, curReader);

            let tMap = this._springMap.get(target);
            if (!tMap) {
                tMap = new Map();
                this._springMap.set(target, tMap);
            }

            const scheduleProp = (propKey, propId, targetVal) => {
                let startVal = propId >= 0 ? this._ch[propId][tid] : (typeof target[propKey] === "number" ? target[propKey] : 0);
                let liveVel = explicitVel !== null ? explicitVel : 0;

                const existing = tMap.get(propKey);
                if (existing && !existing.done) {
                    this._w.wasm_spring_eval(existing.elapsed, existing.stiffness, existing.damping, existing.mass, existing.v0);
                    const normPos = this._extScratchView[0];
                    const normVel = this._extScratchView[1];
                    const oldDelta = existing.end - existing.start;
                    startVal = existing.start + oldDelta * normPos;
                    if (explicitVel === null) liveVel = oldDelta * normVel;
                    existing.done = true;
                }

                const delta = targetVal - startVal;
                const normV0 = Math.abs(delta) > 1e-6 ? Math.max(-100, Math.min(100, liveVel / delta)) : 0;
                const settleDur = reduced
                    ? 0.001
                    : this._w.wasm_spring_settle_time(stiffness, damping, mass, normV0, 1e-3);

                const track = {
                    target, tid, isDom, propKey, propId,
                    start: startVal, end: targetVal,
                    stiffness, damping, mass, v0: normV0,
                    elapsed: 0, duration: settleDur,
                    done: false,
                    onUpdate: (created.length === 0) ? onUpdate : null,
                    onComplete: (created.length === 0) ? onComplete : null,
                    _group: created,
                };
                tMap.set(propKey, track);
                this._activeSprings.push(track);
                created.push(track);
            };

            for (let p = 0; p < props.length; p++) {
                scheduleProp(PROP_NAMES[props[p][0]], props[p][0], props[p][1]);
            }
            for (let e = 0; e < extraJs.length; e++) {
                scheduleProp(extraJs[e][0], -1, extraJs[e][1]);
            }
        }

        const self = this;
        const handle = {
            tracks: created,
            _killed: false,
            _paused: false,
            _promise: null,
            _resolve: null,
            isActive() {
                if (this._killed) return false;
                for (let i = 0; i < created.length; i++) {
                    if (!created[i].done) return true;
                }
                return false;
            },
            _resolvePromise() {
                if (!this._resolve) return;
                const r = this._resolve;
                this._resolve = null;
                this._promise = null;
                this.then = null;
                r(this);
            },
            then(onFulfilled, onRejected) {
                if (!this._promise) {
                    this._promise = new Promise((resolve) => { this._resolve = resolve; });
                }
                const p = this._promise;
                if (this._killed || !this.isActive()) {
                    this._resolvePromise();
                } else {
                    self._awaiters.add(this);
                }
                return p.then(onFulfilled, onRejected);
            },
            kill() {
                this._killed = true;
                for (let i = 0; i < created.length; i++) created[i].done = true;
                self._awaiters.delete(this);
                this._resolvePromise();
            },
            progress() {
                if (created.length === 0) return 1;
                let maxP = 0;
                for (let i = 0; i < created.length; i++) {
                    const p = created[i].done ? 1 : Math.min(1, created[i].elapsed / created[i].duration);
                    if (p > maxP) maxP = p;
                }
                return maxP;
            },
        };
        if (this._activeContext) this._activeContext._track(handle, list);
        return handle;
    }

    _syncSprings(dt, syncObjects, syncDOM) {
        const list = this._activeSprings;
        if (list.length === 0) return;
        const w = this._w;
        const ext = this._extScratchView;
        const ch = this._ch;
        const batcher = this._domBatcher;
        const domDirty = new Map();
        let writeIdx = 0;

        for (let i = 0; i < list.length; i++) {
            const tr = list[i];
            if (tr.done) continue;
            tr.elapsed += dt;
            let val;
            if (tr.elapsed >= tr.duration) {
                val = tr.end;
                tr.done = true;
            } else {
                w.wasm_spring_eval(tr.elapsed, tr.stiffness, tr.damping, tr.mass, tr.v0);
                val = tr.start + (tr.end - tr.start) * ext[0];
            }

            if (tr.propId >= 0) {
                ch[tr.propId][tr.tid] = val;
                if (tr.isDom && syncDOM) {
                    domDirty.set(tr.tid, (domDirty.get(tr.tid) || 0) | (1 << tr.propId));
                } else if (!tr.isDom && syncObjects) {
                    tr.target[tr.propKey] = val;
                }
            } else if (syncObjects) {
                tr.target[tr.propKey] = val;
            }

            if (tr.onUpdate) tr.onUpdate(val, tr.done ? 1 : tr.elapsed / tr.duration);
            if (tr.done) {
                if (tr.onComplete) tr.onComplete();
            } else {
                list[writeIdx++] = tr;
            }
        }
        list.length = writeIdx;

        if (domDirty.size > 0 && syncDOM) {
            const ids = [];
            const masks = [];
            for (const [tid, mask] of domDirty) {
                ids.push(tid);
                masks.push(mask);
            }
            batcher.flush(ids, masks, ids.length, this._channelsView, this._maxTargets);
        }
    }

    prefersReducedMotion() {
        if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
            return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        }
        return false;
    }

    config(opts = {}) {
        if (opts && typeof opts === "object") {
            if (opts.respectReducedMotion !== undefined) {
                this._respectReducedMotion = !!opts.respectReducedMotion;
            }
        }
        return { respectReducedMotion: this._respectReducedMotion };
    }

    /**
     * Packages active root tweens/timelines into a controllable Timeline-like group (`gsap.exportRoot()`).
     */
    exportRoot() {
        this._rootAnims = this._rootAnims.filter((a) => a && !a._killed);
        const snapshot = this._rootAnims.slice();
        return {
            children: snapshot,
            pause() { for (const a of snapshot) if (a && a.pause) a.pause(); return this; },
            play() { for (const a of snapshot) if (a && a.play) a.play(); return this; },
            resume() { for (const a of snapshot) if (a && a.resume) a.resume(); return this; },
            reverse() { for (const a of snapshot) if (a && a.reverse) a.reverse(); return this; },
            restart() { for (const a of snapshot) if (a && a.restart) a.restart(); return this; },
            timeScale(ts) {
                if (ts === undefined) return snapshot[0] && snapshot[0].timeScale ? snapshot[0].timeScale() : 1;
                for (const a of snapshot) if (a && a.timeScale) a.timeScale(ts);
                return this;
            },
            progress(p) {
                if (p === undefined) return snapshot[0] && snapshot[0].progress ? snapshot[0].progress() : 0;
                for (const a of snapshot) if (a && a.progress) a.progress(p);
                return this;
            },
            kill() { for (const a of snapshot) if (a && a.kill) a.kill(); return this; },
        };
    }

    /**
     * Read any animated WASM channel, JS property, or DOM style (`gsap.getProperty(target, prop, unit)`).
     * Calling with 1 argument returns a curried getter `(prop, unit) => value`.
     */
    getProperty(target, prop, unit) {
        const el = (typeof target === "string" && typeof document !== "undefined")
            ? document.querySelector(target)
            : target;
        if (prop === undefined) {
            return (p, u) => this.getProperty(el, p, u);
        }
        if (!el || typeof el !== "object") return undefined;
        this._ensureViews();
        const tid = this._targetMap.get(el);
        const key = prop === "scale" ? "scaleX" : prop;
        let val;
        if (tid !== undefined && Object.hasOwn(PROP, key)) {
            val = this._ch[PROP[key]][tid];
        } else if (isDOMElement(el)) {
            const raw = (prop.startsWith("--") && typeof el.style.getPropertyValue === "function")
                ? el.style.getPropertyValue(prop)
                : el.style[prop];
            let str = raw || "";
            if (!str && typeof getComputedStyle === "function") {
                try {
                    const cs = getComputedStyle(el);
                    str = prop.startsWith("--") ? cs.getPropertyValue(prop) : cs[prop];
                } catch { /* ignore */ }
            }
            if (unit === true) return str;
            const parsed = parseFloat(str);
            val = Number.isFinite(parsed) ? parsed : str;
        } else {
            val = el[prop];
        }
        if (typeof unit === "string" && unit.length > 0 && typeof val === "number") {
            return `${val}${unit}`;
        }
        return val;
    }

    _resolveTargetList(targets) {
        if (!targets) return [];
        if (typeof targets === "string") {
            return typeof document !== "undefined" ? Array.from(document.querySelectorAll(targets)) : [];
        }
        if (Array.isArray(targets)) return targets;
        if (typeof targets.length === "number" && typeof targets !== "function" && !isDOMElement(targets)) {
            return Array.from(targets);
        }
        return [targets];
    }

    /**
     * Return all TweenHandles targeting any element in `targets`.
     * When `onlyActive` is true, filters to currently active tweens.
     */
    getTweensOf(targets, onlyActive = false) {
        const list = this._resolveTargetList(targets);
        if (list.length === 0) return [];
        const tset = new Set(list);
        const out = [];
        const seen = new Set();
        const visit = (anim) => {
            if (!anim || seen.has(anim)) return;
            seen.add(anim);
            if (anim instanceof TimelineHandle) {
                for (const ch of anim._children) visit(ch);
                return;
            }
            if (anim instanceof TweenHandle) {
                if (anim._killed) return;
                if (onlyActive && !anim.isActive()) return;
                const ts = anim._targets;
                if (ts) {
                    for (let i = 0; i < ts.length; i++) {
                        if (tset.has(ts[i])) {
                            out.push(anim);
                            return;
                        }
                    }
                }
            }
        };
        for (let i = 0; i < this._rootAnims.length; i++) visit(this._rootAnims[i]);
        return out;
    }

    /**
     * Returns true if `target` has any active tween or spring animation running.
     */
    isTweening(target) {
        const list = this._resolveTargetList(target);
        if (list.length === 0) return false;
        if (this.getTweensOf(list, true).length > 0) return true;
        if (this._activeSprings.length > 0) {
            const tset = new Set(list);
            for (let i = 0; i < this._activeSprings.length; i++) {
                const tr = this._activeSprings[i];
                if (!tr.done && tset.has(tr.target)) return true;
            }
        }
        return false;
    }

    _registerId(id, anim) {
        if (typeof id === "string" && id.length > 0 && anim) {
            anim._id = id;
            this._byId.set(id, anim);
        }
    }

    _unregisterId(anim) {
        if (anim && anim._id && this._byId.get(anim._id) === anim) {
            this._byId.delete(anim._id);
        }
    }

    getById(id) {
        return typeof id === "string" ? this._byId.get(id) : undefined;
    }

    to(targets, vars) {
        return this._createTweens(targets, null, vars, 0, 0, 0, 0);
    }

    from(targets, vars) {
        return this._createTweens(targets, vars, vars, TW_FLAG_FROM, 0, 0, 0);
    }

    fromTo(targets, fromVars, toVars) {
        return this._createTweens(targets, fromVars, toVars, TW_FLAG_FROM_TO, 0, 0, 0);
    }

    set(targets, vars) {
        return this._createTweens(targets, null, { ...vars, duration: 0 }, 0, 0, 0, 0);
    }

    timeline(vars = {}) {
        this._ensureViews();
        let cbFlags = 0;
        if (vars.onStart) cbFlags |= CB_START;
        if (vars.onUpdate) cbFlags |= CB_UPDATE;
        if (vars.onRepeat) cbFlags |= CB_REPEAT;
        if (vars.onComplete) cbFlags |= CB_COMPLETE;
        if (vars.onReverseComplete) cbFlags |= CB_REVERSE_COMPLETE;

        const h = this._w.wasm_timeline_create(
            0, vars.delay || 0, vars.repeat || 0, vars.repeatDelay || 0,
            vars.yoyo ? 1 : 0, vars.paused ? 1 : 0, cbFlags
        );
        if (h && vars.reversed) {
            this._w.wasm_timeline_reverse(h);
            if (vars.paused) this._w.wasm_timeline_pause(h);
        }
        if (cbFlags && h) {
            this._tlCallbacks.set(h, {
                onStart: vars.onStart,
                onUpdate: vars.onUpdate,
                onRepeat: vars.onRepeat,
                onComplete: vars.onComplete,
                onReverseComplete: vars.onReverseComplete,
            });
        }
        const tlMeta = {
            delay: +vars.delay || 0,
            repeat: vars.repeat | 0,
            repeatDelay: +vars.repeatDelay || 0,
            yoyo: !!vars.yoyo,
            paused: !!vars.paused,
            reversed: !!vars.reversed,
            vars,
        };
        const tl = new TimelineHandle(this, h, vars.defaults || null, tlMeta);
        this._registerId(vars.id, tl);
        if (vars.scrollTrigger && this.scrollTrigger) {
            const stCfg = typeof vars.scrollTrigger === "string"
                ? { trigger: vars.scrollTrigger, animation: tl }
                : { ...vars.scrollTrigger, animation: tl };
            tl.scrollTrigger = this.scrollTrigger.create(stCfg);
        }
        if (this._activeContext) this._activeContext._track(tl, []);
        this._trackRootAnim(tl);
        return tl;
    }

    delayedCall(delay, fn, params = []) {
        this._ensureViews();
        const d = Number.isFinite(+delay) ? Math.max(0, +delay) : 0;
        const pArr = Array.isArray(params) ? params : (params !== undefined && params !== null ? [params] : []);
        const h = this._w.wasm_delayed_call(d);
        const cbFn = typeof fn === "function" ? fn : null;
        if (h && cbFn) {
            this._callbacks.set(h, {
                onComplete: pArr.length > 0 ? () => cbFn(...pArr) : cbFn,
                isTimelineCall: false,
            });
        }
        const targets = cbFn ? [cbFn] : [];
        const handle = new TweenHandle(this, h, null, 0, targets, null, {
            duration: d,
            onComplete: cbFn,
            onCompleteParams: pArr,
        });
        handle._delayedCallFn = cbFn;
        if (this._activeContext) this._activeContext._track(handle, []);
        this._trackRootAnim(handle);
        return handle;
    }

    killTweensOf(targets, propSpec) {
        this._ensureViews();
        let list;
        if (typeof targets === "string" && typeof document !== "undefined") {
            list = Array.from(document.querySelectorAll(targets));
        } else if (Array.isArray(targets)) {
            list = targets.filter((t) => t !== null && t !== undefined);
        } else if (
            targets &&
            typeof targets === "object" &&
            !targets.nodeType &&
            (typeof window === "undefined" || targets !== window) &&
            (typeof targets[Symbol.iterator] === "function" ||
                (typeof targets.length === "number" && targets.length >= 0 && Number.isInteger(targets.length)))
        ) {
            list = Array.from(targets).filter((t) => t !== null && t !== undefined);
        } else if (targets !== null && targets !== undefined) {
            list = [targets];
        } else {
            return;
        }
        if (list.length === 0) return;

        let allProps = true;
        let mask = 0xFFFF;
        let propNameSet = null;

        const addPropToken = (raw) => {
            const p = String(raw || "").trim();
            if (!p) return;
            propNameSet.add(p);
            if (p === "scale") {
                mask |= (1 << PROP.scaleX) | (1 << PROP.scaleY);
                propNameSet.add("scaleX");
                propNameSet.add("scaleY");
            } else if (p === "color" || p === "backgroundColor") {
                mask |= (1 << PROP.colorR) | (1 << PROP.colorG) | (1 << PROP.colorB);
                propNameSet.add("colorR");
                propNameSet.add("colorG");
                propNameSet.add("colorB");
            } else if (Object.hasOwn(PROP, p)) {
                mask |= (1 << PROP[p]);
            }
        };

        if (typeof propSpec === "string") {
            if (propSpec.trim().length === 0) return;
            allProps = false;
            mask = 0;
            propNameSet = new Set();
            for (const rawPart of propSpec.split(",")) addPropToken(rawPart);
            if (propNameSet.size === 0) return;
        } else if (Array.isArray(propSpec)) {
            allProps = false;
            mask = 0;
            propNameSet = new Set();
            for (let i = 0; i < propSpec.length; i++) {
                const rawPart = propSpec[i];
                if (typeof rawPart === "string") {
                    for (const sub of rawPart.split(",")) addPropToken(sub);
                }
            }
            if (propNameSet.size === 0) return;
        } else if (propSpec && typeof propSpec === "object") {
            allProps = false;
            mask = 0;
            propNameSet = new Set();
            for (const k of Object.keys(propSpec)) {
                if (propSpec[k]) addPropToken(k);
            }
            if (propNameSet.size === 0) return;
        }

        const targetSet = new Set(list);
        let hasFnTarget = false;
        for (const t of list) {
            if (typeof t === "function") {
                hasFnTarget = true;
                continue;
            }
            if (mask !== 0) {
                const tid = typeof t === "number" ? t : this._targetMap.get(t);
                if (tid !== undefined) this._w.wasm_kill_tweens_of(tid, mask);
            }
            if (t && typeof t === "object") {
                const smap = this._springMap.get(t);
                if (smap) {
                    for (const [k, tr] of Array.from(smap.entries())) {
                        if (allProps || propNameSet.has(k)) {
                            tr.done = true;
                            smap.delete(k);
                            if ((tr.onUpdate || tr.onComplete) && Array.isArray(tr._group)) {
                                for (let g = 0; g < tr._group.length; g++) {
                                    const sib = tr._group[g];
                                    if (sib && sib !== tr && !sib.done) {
                                        if (tr.onUpdate && !sib.onUpdate) sib.onUpdate = tr.onUpdate;
                                        if (tr.onComplete && !sib.onComplete) sib.onComplete = tr.onComplete;
                                        break;
                                    }
                                }
                            }
                            tr.onUpdate = null;
                            tr.onComplete = null;
                        }
                    }
                    if (smap.size === 0) this._springMap.delete(t);
                }
            }
        }

        if (this._activeSprings.length > 0) {
            this._activeSprings = this._activeSprings.filter((tr) => !tr.done);
        }

        if (this._jsPropDrivers.size > 0) {
            for (const [h, drv] of Array.from(this._jsPropDrivers.entries())) {
                let touched = false;
                if (mask !== 0 && drv.target !== undefined && targetSet.has(drv.target)) {
                    const prevMask = drv.wasmMask || 0;
                    drv.wasmMask = prevMask & ~mask;
                    if (allProps) drv.hasWasmPlugin = false;
                    drv.hasWasmProps = (drv.wasmMask !== 0) || !!drv.hasWasmPlugin;
                    if (drv.wasmMask !== prevMask || allProps) touched = true;
                }
                if (drv.items && drv.items.length > 0) {
                    const nextItems = [];
                    for (let i = 0; i < drv.items.length; i++) {
                        const it = drv.items[i];
                        if (targetSet.has(it.target) && (allProps || propNameSet.has(it.key))) {
                            touched = true;
                        } else {
                            nextItems.push(it);
                        }
                    }
                    drv.items = nextItems;
                }
                if (drv.cssDescs && drv.cssDescs.length > 0) {
                    const nextCss = [];
                    for (let i = 0; i < drv.cssDescs.length; i++) {
                        const cd = drv.cssDescs[i];
                        if (targetSet.has(cd.el) && (allProps || propNameSet.has(cd.prop))) {
                            touched = true;
                        } else {
                            nextCss.push(cd);
                        }
                    }
                    drv.cssDescs = nextCss;
                }
                if (drv.updaters && drv.updaters.length > 0) {
                    if (allProps && (drv.target === undefined || targetSet.has(drv.target))) {
                        drv.updaters = [];
                        touched = true;
                    } else if (!allProps) {
                        const nextUpd = [];
                        for (let i = 0; i < drv.updaters.length; i++) {
                            const upd = drv.updaters[i];
                            if (upd && upd._target && targetSet.has(upd._target) && upd._prop && propNameSet.has(upd._prop)) {
                                touched = true;
                            } else {
                                nextUpd.push(upd);
                            }
                        }
                        drv.updaters = nextUpd;
                    }
                }
                if (touched) {
                    const empty = (!drv.items || drv.items.length === 0) &&
                                  (!drv.cssDescs || drv.cssDescs.length === 0) &&
                                  (!drv.updaters || drv.updaters.length === 0);
                    if (empty && (allProps || !drv.hasWasmProps)) {
                        this._jsPropDrivers.delete(h);
                        this._w.wasm_tween_kill(h);
                        this._callbacks.delete(h);
                    }
                }
            }
        }

        if (hasFnTarget && allProps) {
            const seen = new Set();
            const killMatchingDelayed = (anim) => {
                if (!anim || seen.has(anim)) return;
                seen.add(anim);
                if (anim instanceof TimelineHandle) {
                    const kids = anim._children ? anim._children.slice() : [];
                    for (let i = 0; i < kids.length; i++) killMatchingDelayed(kids[i]);
                    return;
                }
                if (anim instanceof TweenHandle && anim._delayedCallFn && targetSet.has(anim._delayedCallFn)) {
                    anim.kill();
                }
            };
            const roots = this._rootAnims.slice();
            for (let i = 0; i < roots.length; i++) killMatchingDelayed(roots[i]);
        }

        if (this._awaiters.size > 0) {
            for (const anim of Array.from(this._awaiters)) {
                if (!anim || !anim.isActive()) {
                    this._awaiters.delete(anim);
                    if (anim) {
                        anim._killed = true;
                        anim._resolvePromise();
                    }
                }
            }
        }
    }

    quickTo(target, prop, vars = {}) {
        if (typeof prop !== "string" || !Object.hasOwn(PROP, prop)) {
            throw new Error(`Unknown quickTo prop: ${prop}`);
        }
        const easeStr = typeof vars.ease === "string" ? vars.ease.trim().toLowerCase() : "";
        const useSpring = Boolean(vars.spring) || vars.stiffness !== undefined || easeStr.startsWith("spring");
        if (useSpring) {
            let stiffness = vars.stiffness;
            let damping = vars.damping;
            let mass = vars.mass;
            if (easeStr && Object.hasOwn(SPRING_PRESETS, easeStr)) {
                const p = SPRING_PRESETS[easeStr];
                if (stiffness === undefined) stiffness = p.stiffness;
                if (damping === undefined) damping = p.damping;
                if (mass === undefined) mass = p.mass;
            } else if (easeStr.startsWith("spring(")) {
                const m = /^spring\(\s*([^,\s)]+)(?:\s*,\s*([^,\s)]+))?(?:\s*,\s*([^,\s)]+))?\s*\)$/.exec(easeStr);
                if (m) {
                    if (stiffness === undefined && m[1]) stiffness = parseFloat(m[1]);
                    if (damping === undefined && m[2]) damping = parseFloat(m[2]);
                    if (mass === undefined && m[3]) mass = parseFloat(m[3]);
                }
            }
            const springOpts = {
                stiffness: Number.isFinite(stiffness) && stiffness > 0 ? stiffness : 220,
                damping: Number.isFinite(damping) && damping > 0 ? damping : 18,
                mass: Number.isFinite(mass) && mass > 0 ? mass : 1,
                onUpdate: vars.onUpdate,
                onComplete: vars.onComplete,
            };
            const fn = (value) => {
                const h = this.springTo(target, { [prop]: value }, springOpts);
                fn.tween = h;
                return h;
            };
            fn.tween = null;
            return fn;
        }
        const tid = this._ensureTarget(target);
        const isPlain = typeof target === "object" && target !== null && !isDOMElement(target);
        const baseVars = Object.assign(Object.create(null), { duration: 0.5, ease: "power3.out", overwrite: "auto" }, vars);
        const fn = (value) => {
            if (isPlain) this._ensureTarget(target, true);
            baseVars[prop] = value;
            const h = this._createTweens(tid, null, baseVars, 0, 0, 0, 0);
            fn.tween = h;
            return h;
        };
        fn.tween = null;
        return fn;
    }

    defaults(vars) {
        if (vars && typeof vars === "object") {
            const keys = Object.keys(vars);
            for (let i = 0; i < keys.length; i++) {
                const k = keys[i];
                if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
                if (vars[k] === undefined) {
                    delete this._defaults[k];
                } else {
                    this._defaults[k] = vars[k];
                }
            }
        }
        return Object.assign({}, this._defaults);
    }

    parseEase(easeName) {
        if (typeof easeName === "function") return easeName;
        this._ensureViews();
        const e = parseEase(easeName, this._customEases, this);
        const w = this._w;
        const id = e.id, p1 = e.p1, p2 = e.p2;
        return (p) => w.wasm_ease_eval(id, p, p1, p2);
    }

    evalEase(easeName, p) {
        this._ensureViews();
        const e = parseEase(easeName, this._customEases, this);
        return this._w.wasm_ease_eval(e.id, p, e.p1, e.p2);
    }

    getMatrix2D(target) {
        this._ensureViews();
        const tid = typeof target === "number" ? target : this._targetMap.get(target);
        if (tid === undefined || tid < 0 || tid >= this._maxTargets) {
            return [1, 0, 0, 1, 0, 0];
        }
        this._w.wasm_compute_matrix2d(tid);
        return Array.from(this._matrixScratchView.subarray(0, 6));
    }

    getMatrix3D(target) {
        this._ensureViews();
        const tid = typeof target === "number" ? target : this._targetMap.get(target);
        if (tid === undefined || tid < 0 || tid >= this._maxTargets) {
            return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        }
        this._w.wasm_compute_matrix3d(tid);
        return Array.from(this._matrixScratchView.subarray(0, 16));
    }

    _syncMask002B(dl, dm, dirtyCount) {
        let ch = this._ch, viewGen = this._viewGen;
        let c0 = ch[0], c1 = ch[1], c3 = ch[3], c5 = ch[5];
        const objs = this._jsTargets;
        const box = this._numBox;
        let vx = c0[dl[0]], vy = c1[dl[0]], vsx = c3[dl[0]], vr = c5[dl[0]];
        box[1] = vx; box[2] = vy; box[3] = vsx; box[4] = vr;
        let bx = box[1], by = box[2], bsx = box[3], br = box[4];
        let i = 0;
        for (; i < dirtyCount; i++) {
            if (dm[i] !== 0x002B) break;
            const tid = dl[i];
            const obj = objs[tid];
            if (obj) {
                if (this._viewGen !== viewGen) {
                    ch = this._ch; viewGen = this._viewGen;
                    c0 = ch[0]; c1 = ch[1]; c3 = ch[3]; c5 = ch[5];
                }
                const nx = c0[tid]; if (nx !== vx) { vx = nx; box[1] = nx; bx = box[1]; }
                const ny = c1[tid]; if (ny !== vy) { vy = ny; box[2] = ny; by = box[2]; }
                const nsx = c3[tid]; if (nsx !== vsx) { vsx = nsx; box[3] = nsx; bsx = box[3]; }
                const nr = c5[tid]; if (nr !== vr) { vr = nr; box[4] = nr; br = box[4]; }
                obj.x = bx; obj.y = by; obj.scaleX = bsx; obj.rotation = br;
            }
        }
        return i;
    }

    _syncMaskFast(dl, dm, dirtyCount, firstMask) {
        if (firstMask === 0x002B) return this._syncMask002B(dl, dm, dirtyCount);
        let ch = this._ch, viewGen = this._viewGen;
        let c0 = ch[0], c1 = ch[1], c5 = ch[5], c10 = ch[10];
        const objs = this._jsTargets;
        const box = this._numBox;
        let i = 0;
        if (firstMask === 0x0003) {
            let vx = c0[dl[0]], vy = c1[dl[0]];
            box[1] = vx; box[2] = vy;
            let bx = box[1], by = box[2];
            for (; i < dirtyCount; i++) {
                if (dm[i] !== 0x0003) break;
                const tid = dl[i], obj = objs[tid];
                if (obj) {
                    if (this._viewGen !== viewGen) { ch = this._ch; viewGen = this._viewGen; c0 = ch[0]; c1 = ch[1]; }
                    const nx = c0[tid]; if (nx !== vx) { vx = nx; box[1] = nx; bx = box[1]; }
                    const ny = c1[tid]; if (ny !== vy) { vy = ny; box[2] = ny; by = box[2]; }
                    obj.x = bx; obj.y = by;
                }
            }
        } else if (firstMask === 0x0403) {
            let vx = c0[dl[0]], vy = c1[dl[0]], vop = c10[dl[0]];
            box[1] = vx; box[2] = vy; box[3] = vop;
            let bx = box[1], by = box[2], bop = box[3];
            for (; i < dirtyCount; i++) {
                if (dm[i] !== 0x0403) break;
                const tid = dl[i], obj = objs[tid];
                if (obj) {
                    if (this._viewGen !== viewGen) { ch = this._ch; viewGen = this._viewGen; c0 = ch[0]; c1 = ch[1]; c10 = ch[10]; }
                    const nx = c0[tid]; if (nx !== vx) { vx = nx; box[1] = nx; bx = box[1]; }
                    const ny = c1[tid]; if (ny !== vy) { vy = ny; box[2] = ny; by = box[2]; }
                    const nop = c10[tid]; if (nop !== vop) { vop = nop; box[3] = nop; bop = box[3]; }
                    obj.x = bx; obj.y = by; obj.opacity = bop;
                }
            }
        } else if (firstMask === 0x0423) {
            let vx = c0[dl[0]], vy = c1[dl[0]], vr = c5[dl[0]], vop = c10[dl[0]];
            box[1] = vx; box[2] = vy; box[3] = vr; box[4] = vop;
            let bx = box[1], by = box[2], br = box[3], bop = box[4];
            for (; i < dirtyCount; i++) {
                if (dm[i] !== 0x0423) break;
                const tid = dl[i], obj = objs[tid];
                if (obj) {
                    if (this._viewGen !== viewGen) { ch = this._ch; viewGen = this._viewGen; c0 = ch[0]; c1 = ch[1]; c5 = ch[5]; c10 = ch[10]; }
                    const nx = c0[tid]; if (nx !== vx) { vx = nx; box[1] = nx; bx = box[1]; }
                    const ny = c1[tid]; if (ny !== vy) { vy = ny; box[2] = ny; by = box[2]; }
                    const nr = c5[tid]; if (nr !== vr) { vr = nr; box[3] = nr; br = box[3]; }
                    const nop = c10[tid]; if (nop !== vop) { vop = nop; box[4] = nop; bop = box[4]; }
                    obj.x = bx; obj.y = by; obj.rotation = br; obj.opacity = bop;
                }
            }
        }
        return i;
    }

    _syncGeneral(dl, dm, startIdx, dirtyCount) {
        let ch = this._ch, viewGen = this._viewGen;
        let c0 = ch[0], c1 = ch[1], c2 = ch[2], c3 = ch[3], c4 = ch[4], c5 = ch[5], c10 = ch[10];
        const objs = this._jsTargets;
        for (let i = startIdx; i < dirtyCount; i++) {
            const tid = dl[i];
            const obj = objs[tid];
            if (!obj) continue;
            if (this._viewGen !== viewGen) {
                ch = this._ch; viewGen = this._viewGen;
                c0 = ch[0]; c1 = ch[1]; c2 = ch[2]; c3 = ch[3]; c4 = ch[4]; c5 = ch[5]; c10 = ch[10];
            }
            const mask = dm[i];
            if (mask & 1) obj.x = c0[tid];
            if (mask & 2) obj.y = c1[tid];
            if (mask & 4) obj.z = c2[tid];
            if (mask & 8) obj.scaleX = c3[tid];
            if (mask & 16) obj.scaleY = c4[tid];
            if (mask & 32) obj.rotation = c5[tid];
            if (mask & 1024) obj.opacity = c10[tid];
            if (mask & 0xFBC0) {
                let rem = mask & 0xFBC0;
                for (let p = 6; rem !== 0 && p < 16; p++) {
                    if (rem & (1 << p)) {
                        obj[PROP_NAMES[p]] = ch[p][tid];
                        rem &= ~(1 << p);
                    }
                }
            }
        }
    }

    _syncDirty(syncObjects = true, syncDOM = true, clearAfter = false, knownDirtyCount = -1) {
        if (knownDirtyCount < 0) this._ensureViews();
        const dirtyCount = knownDirtyCount >= 0 ? knownDirtyCount : this._w.wasm_dirty_count();
        if (dirtyCount === 0) return;

        let dl, dm;
        if (this._syncDepth === 0) {
            if (!this._dirtySnapList || this._dirtySnapList.length < dirtyCount) {
                const cap = Math.max(dirtyCount, 256);
                this._dirtySnapList = new Uint32Array(cap);
                this._dirtySnapMask = new Uint16Array(cap);
            }
            dl = this._dirtySnapList;
            dm = this._dirtySnapMask;
        } else {
            dl = new Uint32Array(dirtyCount);
            dm = new Uint16Array(dirtyCount);
        }
        const rawDl = this._dirtyListView;
        const rawDm = this._dirtyMaskView;
        for (let k = 0; k < dirtyCount; k++) {
            const tid = rawDl[k];
            dl[k] = tid;
            dm[k] = rawDm[tid];
        }
        this._w.wasm_clear_frame_buffers();

        this._syncDepth++;
        try {
            if (syncObjects && this._jsTargetCount > 0) {
                const done = this._syncMaskFast(dl, dm, dirtyCount, dm[0]);
                if (done < dirtyCount) this._syncGeneral(dl, dm, done, dirtyCount);
            }
            if (syncDOM && this._domBatcher.count > 0) {
                this._ensureViews();
                this._domBatcher.flush(this._channelsView, this._maxTargets, dl, dm, dirtyCount, true);
            }
        } finally {
            this._syncDepth--;
        }
        void clearAfter;
    }

    _snapshotEvents() {
        this._ensureViews();
        const rawCount = this._w.wasm_event_count();
        const evCount = boundedEventCount(Math.min(rawCount, 1000000), Math.min(this._maxEvents, 1000000));
        if (evCount === 0) return { evs: null, count: 0 };
        const needed = evCount * 2;
        let evs;
        if (this._dispatchDepth === 0) {
            if (!this._evSnap || this._evSnap.length < needed) {
                this._evSnap = new Uint32Array(Math.max(needed, 64));
            }
            evs = this._evSnap;
        } else {
            evs = new Uint32Array(needed);
        }
        evs.set(this._eventsView.subarray(0, needed));
        return { evs, count: evCount };
    }

    _dispatchEventRange(evs, evCount, phase) {
        if (!evs || evCount === 0) return;
        this._dispatchDepth++;
        try {
            for (let i = 0; i < evCount; i++) {
                const h = evs[i * 2];
                const rawType = evs[i * 2 + 1];
                const isTl = (rawType & EV_TL_BIT) !== 0;
                const type = rawType & EV_TYPE_MASK;
                if (phase === 1) {
                    if (type !== 1) continue;
                    const cb = isTl ? this._tlCallbacks.get(h) : this._callbacks.get(h);
                    if (!cb || !cb.onStart) continue;
                    if (!isTl && !this._w.wasm_tween_is_valid(h)) continue;
                    cb.onStart();
                } else {
                    if (type === 1 && phase === 2) continue;
                    const cb = isTl ? this._tlCallbacks.get(h) : this._callbacks.get(h);
                    if (!cb) continue;
                    if (!isTl && !this._w.wasm_tween_is_valid(h)) continue;
                    if (type === 1 && cb.onStart) cb.onStart();
                    else if (type === 2 && cb.onUpdate) cb.onUpdate();
                    else if (type === 3 && cb.onRepeat) cb.onRepeat();
                    else if (type === 4) {
                        if (cb.onComplete) cb.onComplete();
                    } else if (type === 5) {
                        if (cb.onComplete) cb.onComplete();
                    } else if (type === 6) {
                        if (cb.onReverseComplete) cb.onReverseComplete();
                    }
                }
            }
            if (phase !== 1 && this._callbacks.size > 64) {
                this._ensureViews();
                for (const h of this._callbacks.keys()) {
                    if (!this._w.wasm_tween_is_valid(h)) {
                        this._callbacks.delete(h);
                    }
                }
            }
        } finally {
            this._dispatchDepth--;
        }
    }

    _dispatchEvents() {
        const snap = this._snapshotEvents();
        if (snap.count > 0) this._dispatchEventRange(snap.evs, snap.count, 0);
    }

    _flushAwaiters() {
        if (this._awaiters.size === 0) return;
        for (const anim of Array.from(this._awaiters)) {
            if (!anim) {
                this._awaiters.delete(anim);
                continue;
            }
            const dc = anim._dynCbs;
            const active = !anim._killed && !anim._paused && anim.isActive();
            if (dc && !anim._killed && !anim._paused) {
                if (!anim._dynStarted && typeof dc.onStart === "function") {
                    anim._dynStarted = true;
                    dc.onStart();
                }
                if (typeof dc.onUpdate === "function") {
                    dc.onUpdate();
                }
            }
            if (anim._killed || (!anim._paused && !active)) {
                this._awaiters.delete(anim);
                if (dc && !anim._killed) {
                    if (anim._reversed && typeof dc.onReverseComplete === "function") {
                        dc.onReverseComplete();
                    } else if (!anim._reversed && typeof dc.onComplete === "function") {
                        dc.onComplete();
                    }
                }
                anim._resolvePromise();
            }
        }
    }

    _tickPostWithCallbacks(dt, dirtyCount, needDirty, syncObjects, syncDOM) {
        const snap = this._snapshotEvents();
        if (snap.count > 0) {
            this._dispatchEventRange(snap.evs, snap.count, 1);
        }
        if (dirtyCount > 0 && needDirty) {
            this._syncDirty(syncObjects, syncDOM, false, dirtyCount);
        }
        if (this._jsPropDrivers.size > 0) {
            this._syncJsPropDrivers();
        }
        if (this._activeSprings.length > 0 && !this._globalPaused && this._globalTimeScale > 0) {
            this._syncSprings(dt * this._globalTimeScale, syncObjects, syncDOM);
        }
        if (this.scrollTrigger !== null && this.scrollTrigger._entries.size > 0 && !this._globalPaused && this._globalTimeScale > 0) {
            this.scrollTrigger.updateContainerAnimations(dt * this._globalTimeScale);
        }
        if (snap.count > 0) {
            this._dispatchEventRange(snap.evs, snap.count, 2);
        }
        if (this._awaiters.size > 0) {
            this._flushAwaiters();
        }
    }

    /**
     * Advance entire animation engine by `dt` seconds in ONE WASM call.
     */
    tick(dt, opts) {
        if (!Number.isFinite(dt) || dt < 0 || dt > 1e6) return 0;
        const syncObjects = opts ? opts.syncObjects !== false : true;
        const syncDOM = opts ? opts.syncDOM !== false : true;
        if (this._channelsView.buffer !== this._memory.buffer) this._refreshMemoryViews();
        const needDirty = (syncObjects && this._jsTargetCount > 0) || (syncDOM && this._domBatcher.count > 0);
        const trackFlag = needDirty ? 1 : 0;
        if (trackFlag !== this._lastTrackDirty) {
            this._w.wasm_set_track_dirty(trackFlag);
            this._lastTrackDirty = trackFlag;
        }
        const dirtyCount = this._w.wasm_tick(dt);
        if (!needDirty) {
            this._w.wasm_set_track_dirty(1);
            this._lastTrackDirty = 1;
        }
        this._lastDt = dt;
        this._tickerTime += dt;
        this._tickerFrame++;
        if (this._callbacks.size === 0 && this._tlCallbacks.size === 0) {
            if (dirtyCount > 0 && needDirty) {
                this._syncDirty(syncObjects, syncDOM, false, dirtyCount);
            }
            if (this._jsPropDrivers.size > 0) {
                this._syncJsPropDrivers();
            }
            if (this._activeSprings.length > 0 && !this._globalPaused && this._globalTimeScale > 0) {
                this._syncSprings(dt * this._globalTimeScale, syncObjects, syncDOM);
            }
            if (this.scrollTrigger !== null && this.scrollTrigger._entries.size > 0 && !this._globalPaused && this._globalTimeScale > 0) {
                this.scrollTrigger.updateContainerAnimations(dt * this._globalTimeScale);
            }
            if (this._awaiters.size > 0) {
                this._flushAwaiters();
            }
            return dirtyCount;
        }
        this._tickPostWithCallbacks(dt, dirtyCount, needDirty, syncObjects, syncDOM);
        return dirtyCount;
    }

    reset() {
        this._ensureViews();
        this._w.wasm_reset();
        this._resetGen++;
        this._lastTrackDirty = -1;
        this._dispatchDepth = 0;
        this._syncDepth = 0;
        this._targetMap = new WeakMap();
        this._callbacks.clear();
        this._tlCallbacks.clear();
        this._jsPropDrivers.clear();
        this._activeSprings = [];
        this._springMap = new WeakMap();
        this._rootAnims = [];
        this._customEases.clear();
        this._fnEaseCache = new WeakMap();
        this._jsTargets.fill(undefined);
        this._jsTargetCount = 0;
        this._domBatcher = new DOMBatcher(this._maxTargets);
        this._groups = [];
        this._tickerTime = 0;
        this._tickerFrame = 0;
        this._lastDt = 1 / 60;
        this._globalPaused = false;
        this._globalTimeScale = 1;
        this._defaults = Object.create(null);
        this._byId.clear();
        if (this._awaiters.size > 0) {
            for (const anim of Array.from(this._awaiters)) {
                this._awaiters.delete(anim);
                if (anim) {
                    anim._killed = true;
                    anim._resolvePromise();
                }
            }
        }
    }

    get activeCount() {
        return this._w.wasm_active_count();
    }

    get hasSimd() {
        return typeof this._w.wasm_has_simd === "function" && this._w.wasm_has_simd() === 1;
    }

    startRAF() {
        if (this._rafId !== null || typeof requestAnimationFrame === "undefined") return;
        this._lastTs = performance.now();
        const loop = (now) => {
            const rawMs = Math.max(0, now - this._lastTs);
            this._lastTs = now;
            const smoothedMs = this.ticker.applyLagSmoothing(rawMs);
            const dt = smoothedMs / 1000;
            if (!this._globalPaused) {
                this.tick(dt);
            }
            for (const fn of this._tickerListeners) fn(this._tickerTime, smoothedMs, this._tickerFrame);
            this._rafId = requestAnimationFrame(loop);
        };
        this._rafId = requestAnimationFrame(loop);
    }

    stopRAF() {
        if (this._rafId !== null && typeof cancelAnimationFrame !== "undefined") {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
    }
}

export { TweenHandle, TimelineHandle, TargetGroup };

export function createGsapWasmSync(wasmBytesOrModule, config = {}) {
    let mod;
    if (wasmBytesOrModule instanceof WebAssembly.Module) {
        mod = wasmBytesOrModule;
    } else if (wasmBytesOrModule instanceof ArrayBuffer || ArrayBuffer.isView(wasmBytesOrModule)) {
        mod = new WebAssembly.Module(wasmBytesOrModule);
    } else {
        throw new Error("createGsapWasmSync expects a WebAssembly.Module, Uint8Array, or ArrayBuffer");
    }
    const instance = new WebAssembly.Instance(mod, {});
    return new GsapWasm(instance, config);
}

export async function createGsapWasm(wasmBytesOrModuleOrUrl, config = {}) {
    if (wasmBytesOrModuleOrUrl instanceof WebAssembly.Module) {
        const instance = await WebAssembly.instantiate(wasmBytesOrModuleOrUrl, {});
        return new GsapWasm(instance, config);
    }
    let bytes;
    if (wasmBytesOrModuleOrUrl instanceof ArrayBuffer || ArrayBuffer.isView(wasmBytesOrModuleOrUrl)) {
        bytes = wasmBytesOrModuleOrUrl;
    } else if (typeof wasmBytesOrModuleOrUrl === "string") {
        const res = await fetch(wasmBytesOrModuleOrUrl);
        bytes = await res.arrayBuffer();
    } else {
        throw new Error("createGsapWasm expects a WebAssembly.Module, URL, Uint8Array, or ArrayBuffer");
    }
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new GsapWasm(instance, config);
}
