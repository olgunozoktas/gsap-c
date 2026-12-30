// Complete GSAP-C Plugin Suite (Zero external dependencies, XSS-safe, Prototype-Pollution hardened)
// Backed by our formally verified C11 + WASM32 SIMD128 kernel.

import { ScrollTriggerManager } from "./scroll-trigger.js";

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
export function isSafeKey(k) {
    return typeof k === "string" && !UNSAFE_KEYS.has(k);
}

const EASE_STEPS = 31;
const EASE_SLOW = 32;
const EASE_ROUGH = 33;
const EASE_SLOW_YOYO = 34;
const EASE_EXPO_SCALE = 35;
const EASE_CUSTOM_BOUNCE = 36;
const EASE_CUSTOM_WIGGLE = 37;
const EASE_CUSTOM_BOUNCE_SQUASH = 38;

const COLOR_PRESETS = Object.assign(Object.create(null), {
    red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255],
    white: [255, 255, 255], black: [0, 0, 0], yellow: [255, 255, 0],
    cyan: [0, 255, 255], magenta: [255, 0, 255], orange: [255, 165, 0],
    purple: [128, 0, 128], gray: [128, 128, 128], grey: [128, 128, 128],
    transparent: [0, 0, 0, 0],
});

const NUM_VAL_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const PCT_VAL_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)%$/;
const HEX_COL_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/;

function parseAlphaTok(tok) {
    if (PCT_VAL_RE.test(tok)) {
        const v = parseFloat(tok.slice(0, -1)) / 100;
        return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : NaN;
    }
    if (NUM_VAL_RE.test(tok)) {
        const v = +tok;
        return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : NaN;
    }
    return NaN;
}

function parseFuncArgs(inner) {
    const trimmed = inner.trim();
    if (!trimmed) return null;
    if (trimmed.includes(",")) {
        if (trimmed.includes("/")) return null;
        const parts = trimmed.split(",").map((p) => p.trim());
        if (parts.length !== 3 && parts.length !== 4) return null;
        if (parts.some((p) => !p || /\s/.test(p))) return null;
        return parts;
    }
    const slashParts = trimmed.split("/");
    if (slashParts.length > 2) return null;
    const main = slashParts[0].trim().split(/\s+/).filter(Boolean);
    if (main.length !== 3) return null;
    if (slashParts.length === 2) {
        const al = slashParts[1].trim();
        if (!al || /\s/.test(al)) return null;
        main.push(al);
    }
    return main;
}

function splitColorHelper(v, returnHSL = false) {
    if (Array.isArray(v)) return v.slice();
    if (typeof v !== "string") return null;
    const s = v.trim().toLowerCase();
    if (s.length === 0 || s.length > 96) return null;
    let r = NaN, g = NaN, b = NaN, a;
    if (Object.hasOwn(COLOR_PRESETS, s)) {
        const c = COLOR_PRESETS[s];
        r = c[0]; g = c[1]; b = c[2]; a = c[3];
    } else if (s[0] === "#") {
        if (!HEX_COL_RE.test(s)) return null;
        if (s.length === 4 || s.length === 5) {
            r = parseInt(s[1] + s[1], 16);
            g = parseInt(s[2] + s[2], 16);
            b = parseInt(s[3] + s[3], 16);
            if (s.length === 5) a = parseInt(s[4] + s[4], 16) / 255;
        } else {
            r = parseInt(s.slice(1, 3), 16);
            g = parseInt(s.slice(3, 5), 16);
            b = parseInt(s.slice(5, 7), 16);
            if (s.length === 9) a = parseInt(s.slice(7, 9), 16) / 255;
        }
    } else if ((s.startsWith("rgb(") || s.startsWith("rgba(")) && s.endsWith(")")) {
        const open = s.indexOf("(");
        const parts = parseFuncArgs(s.slice(open + 1, -1));
        if (!parts) return null;
        const parseCh = (tok) => {
            if (PCT_VAL_RE.test(tok)) {
                const v0 = (parseFloat(tok.slice(0, -1)) * 255) / 100;
                return Number.isFinite(v0) ? Math.max(0, Math.min(255, Math.round(v0))) : NaN;
            }
            if (NUM_VAL_RE.test(tok)) {
                const v0 = +tok;
                return Number.isFinite(v0) ? Math.max(0, Math.min(255, v0)) : NaN;
            }
            return NaN;
        };
        r = parseCh(parts[0]);
        g = parseCh(parts[1]);
        b = parseCh(parts[2]);
        if (parts.length === 4) {
            a = parseAlphaTok(parts[3]);
            if (!Number.isFinite(a)) return null;
        }
    } else if ((s.startsWith("hsl(") || s.startsWith("hsla(")) && s.endsWith(")")) {
        const open = s.indexOf("(");
        const parts = parseFuncArgs(s.slice(open + 1, -1));
        if (!parts) return null;
        const hTok = parts[0].endsWith("deg") ? parts[0].slice(0, -3) : parts[0];
        if (!NUM_VAL_RE.test(hTok) || !PCT_VAL_RE.test(parts[1]) || !PCT_VAL_RE.test(parts[2])) return null;
        const h = (((+hTok) % 360) + 360) % 360;
        const sat = Math.max(0, Math.min(100, parseFloat(parts[1].slice(0, -1)))) / 100;
        const lig = Math.max(0, Math.min(100, parseFloat(parts[2].slice(0, -1)))) / 100;
        if (parts.length === 4) {
            a = parseAlphaTok(parts[3]);
            if (!Number.isFinite(a)) return null;
        }
        const c = (1 - Math.abs(2 * lig - 1)) * sat;
        const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
        const m0 = lig - c * 0.5;
        let r1 = 0, g1 = 0, b1 = 0;
        if (h < 60) { r1 = c; g1 = x; }
        else if (h < 120) { r1 = x; g1 = c; }
        else if (h < 180) { g1 = c; b1 = x; }
        else if (h < 240) { g1 = x; b1 = c; }
        else if (h < 300) { r1 = x; b1 = c; }
        else { r1 = c; b1 = x; }
        r = Math.round((r1 + m0) * 255);
        g = Math.round((g1 + m0) * 255);
        b = Math.round((b1 + m0) * 255);
    } else {
        return null;
    }
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b) || (a !== undefined && !Number.isFinite(a))) return null;
    if (returnHSL) {
        const rn = r / 255, gn = g / 255, bn = b / 255;
        const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
        const l = (max + min) * 0.5;
        let h = 0, sat = 0;
        if (max !== min) {
            const d = max - min;
            sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
            if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
            else if (max === gn) h = ((bn - rn) / d + 2) / 6;
            else h = ((rn - gn) / d + 4) / 6;
        }
        const hsl = [Math.round(h * 360), Math.round(sat * 100), Math.round(l * 100)];
        if (a !== undefined) hsl.push(a);
        return hsl;
    }
    return a !== undefined ? [r, g, b, a] : [r, g, b];
}

function getUnitHelper(v) {
    if (typeof v !== "string") return "";
    const m = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?(.*)$/i.exec(v.trim());
    return m ? m[1] : "";
}

// ============================================================================
// 1. gsap.utils (backed by WASM math + full GSAP 3.15.1 combinator parity)
// ============================================================================
export function createUtils(gsap) {
    const w = gsap._w;
    const clamp = (lo, hi, v) => (v === undefined ? (x) => w.wasm_util_clamp(lo, hi, x) : w.wasm_util_clamp(lo, hi, v));
    const normalize = (lo, hi, v) => (v === undefined ? (x) => w.wasm_util_normalize(lo, hi, x) : w.wasm_util_normalize(lo, hi, v));
    const mapRange = (inLo, inHi, outLo, outHi, v) =>
        v === undefined
            ? (x) => w.wasm_util_map_range(inLo, inHi, outLo, outHi, x)
            : w.wasm_util_map_range(inLo, inHi, outLo, outHi, v);

    const wrap = (lo, hi, v) => {
        if (Array.isArray(lo)) {
            const arr = lo;
            const fn = (i) => arr.length ? arr[((i % arr.length) + arr.length) % arr.length] : undefined;
            return hi === undefined ? fn : fn(hi);
        }
        return v === undefined ? (x) => w.wasm_util_wrap(lo, hi, x) : w.wasm_util_wrap(lo, hi, v);
    };

    const wrapYoyo = (lo, hi, v) => {
        if (Array.isArray(lo)) {
            const arr = lo;
            const fn = (i) => {
                if (arr.length <= 1) return arr[0];
                const span = arr.length - 1;
                const two = span * 2;
                let m = i % two;
                if (m < 0) m += two;
                const idx = m <= span ? m : two - m;
                return arr[idx];
            };
            return hi === undefined ? fn : fn(hi);
        }
        return v === undefined ? (x) => w.wasm_util_wrap_yoyo(lo, hi, x) : w.wasm_util_wrap_yoyo(lo, hi, v);
    };

    const SINGLE_NUM_RE = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)([a-z%]*)\s*$/i;
    const COMPLEX_LEX_RE = /rgba?\([^)]{1,64}\)|hsla?\([^)]{1,64}\)|#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})(?![0-9a-f])|--[a-z0-9_-]+|[a-z_][a-z0-9_-]*|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

    const fmtNum = (n) => {
        if (Math.abs(n) > 0 && Math.abs(n) < 1e-6) {
            return String(+n.toPrecision(6));
        }
        const r = Math.round(n * 1e6) / 1e6;
        return Object.is(r, -0) ? "0" : String(r);
    };

    const makeColorInterp = (c1, c2) => {
        const a1 = c1[3] !== undefined ? c1[3] : 1;
        const a2 = c2[3] !== undefined ? c2[3] : 1;
        const hasAlpha = a1 !== 1 || a2 !== 1;
        return (t) => {
            const p = Number.isFinite(t) ? t : 0;
            const r = Math.max(0, Math.min(255, Math.round(w.wasm_util_interpolate(c1[0], c2[0], p))));
            const g = Math.max(0, Math.min(255, Math.round(w.wasm_util_interpolate(c1[1], c2[1], p))));
            const bl = Math.max(0, Math.min(255, Math.round(w.wasm_util_interpolate(c1[2], c2[2], p))));
            if (!hasAlpha) return `rgb(${r},${g},${bl})`;
            const al = Math.max(0, Math.min(1, +(w.wasm_util_interpolate(a1, a2, p)).toFixed(4)));
            return `rgba(${r},${g},${bl},${al})`;
        };
    };

    const tokenizeComplex = (str) => {
        const lits = [""];
        const toks = [];
        COMPLEX_LEX_RE.lastIndex = 0;
        let last = 0;
        let m;
        while ((m = COMPLEX_LEX_RE.exec(str)) !== null) {
            const gap = str.slice(last, m.index);
            const raw = m[0];
            last = m.index + raw.length;
            const c0 = raw.charCodeAt(0);
            if (c0 === 35) {
                const col = splitColorHelper(raw);
                if (col) {
                    lits[lits.length - 1] += gap;
                    toks.push({ kind: "color", val: col });
                    lits.push("");
                    continue;
                }
            } else if ((c0 >= 65 && c0 <= 90) || (c0 >= 97 && c0 <= 122) || c0 === 95) {
                if (raw.includes("(")) {
                    const col = splitColorHelper(raw);
                    if (col) {
                        lits[lits.length - 1] += gap;
                        toks.push({ kind: "color", val: col });
                        lits.push("");
                        continue;
                    }
                } else {
                    const lower = raw.toLowerCase();
                    const nextCh = str.charCodeAt(last);
                    if (nextCh !== 40 && Object.hasOwn(COLOR_PRESETS, lower)) {
                        lits[lits.length - 1] += gap;
                        toks.push({ kind: "color", val: COLOR_PRESETS[lower] });
                        lits.push("");
                        continue;
                    }
                }
                lits[lits.length - 1] += gap + raw;
                continue;
            } else if (c0 === 45 && raw.charCodeAt(1) === 45) {
                lits[lits.length - 1] += gap + raw;
                continue;
            } else {
                const n = +raw;
                if (Number.isFinite(n)) {
                    lits[lits.length - 1] += gap;
                    toks.push({ kind: "num", val: n });
                    lits.push("");
                    continue;
                }
            }
            lits[lits.length - 1] += gap + raw;
        }
        lits[lits.length - 1] += str.slice(last);
        return { lits, toks };
    };

    const interpolate = (a, b, p) => {
        const makeFn = (start, end) => {
            if (typeof start === "number" && typeof end === "number") {
                return (t) => w.wasm_util_interpolate(start, end, Number.isFinite(t) ? t : 0);
            }
            if ((typeof start === "number" && typeof end === "string") || (typeof start === "string" && typeof end === "number")) {
                const ms = typeof start === "string" ? SINGLE_NUM_RE.exec(start) : null;
                const me = typeof end === "string" ? SINGLE_NUM_RE.exec(end) : null;
                const n1 = typeof start === "number" ? start : (ms ? +ms[1] : NaN);
                const n2 = typeof end === "number" ? end : (me ? +me[1] : NaN);
                const u = (me && me[2]) || (ms && ms[2]) || "";
                if (Number.isFinite(n1) && Number.isFinite(n2)) {
                    return (t) => `${fmtNum(w.wasm_util_interpolate(n1, n2, Number.isFinite(t) ? t : 0))}${u}`;
                }
                return (t) => ((Number.isFinite(t) ? t : 0) < 0.5 ? start : end);
            }
            if (typeof start === "string" && typeof end === "string") {
                const c1 = splitColorHelper(start);
                const c2 = splitColorHelper(end);
                if (c1 && c2) return makeColorInterp(c1, c2);

                const ms = SINGLE_NUM_RE.exec(start);
                const me = SINGLE_NUM_RE.exec(end);
                if (ms && me) {
                    const n1 = +ms[1], n2 = +me[1];
                    const u = me[2] || ms[2] || "";
                    return (t) => `${fmtNum(w.wasm_util_interpolate(n1, n2, Number.isFinite(t) ? t : 0))}${u}`;
                }

                const ts = tokenizeComplex(start);
                const te = tokenizeComplex(end);
                if (ts.toks.length > 0 && te.toks.length > 0) {
                    const tokFns = te.toks.map((et, idx) => {
                        const st = ts.toks[idx];
                        if (st && st.kind === "color" && et.kind === "color") {
                            return makeColorInterp(st.val, et.val);
                        }
                        if (st && st.kind === "num" && et.kind === "num") {
                            const v1 = st.val, v2 = et.val;
                            return (t) => fmtNum(w.wasm_util_interpolate(v1, v2, Number.isFinite(t) ? t : 0));
                        }
                        if (et.kind === "color") {
                            const aE = et.val[3] !== undefined ? et.val[3] : 1;
                            const lit = aE === 1
                                ? `rgb(${et.val[0]},${et.val[1]},${et.val[2]})`
                                : `rgba(${et.val[0]},${et.val[1]},${et.val[2]},${aE})`;
                            return () => lit;
                        }
                        const lit = String(et.val);
                        return () => lit;
                    });
                    const lits = te.lits;
                    return (t) => {
                        const pr = Number.isFinite(t) ? t : 0;
                        let out = lits[0];
                        for (let k = 0; k < tokFns.length; k++) {
                            out += tokFns[k](pr) + lits[k + 1];
                        }
                        return out;
                    };
                }
                return (t) => ((Number.isFinite(t) ? t : 0) < 0.5 ? start : end);
            }
            if (Array.isArray(start) && Array.isArray(end)) {
                const len = Math.max(start.length, end.length);
                const fns = new Array(len);
                for (let idx = 0; idx < len; idx++) {
                    const hasS = idx < start.length;
                    const hasE = idx < end.length;
                    const sv = hasS ? start[idx] : end[idx];
                    const ev = hasE ? end[idx] : start[idx];
                    fns[idx] = makeFn(sv, ev);
                }
                return (t) => fns.map((f) => f(t));
            }
            if (start && end && typeof start === "object" && typeof end === "object") {
                const keySet = new Set();
                for (const k of Object.keys(start)) { if (isSafeKey(k)) keySet.add(k); }
                for (const k of Object.keys(end)) { if (isSafeKey(k)) keySet.add(k); }
                const fns = Array.from(keySet).map((k) => {
                    const hasS = Object.hasOwn(start, k);
                    const hasE = Object.hasOwn(end, k);
                    const sv = hasS ? start[k] : end[k];
                    const ev = hasE ? end[k] : start[k];
                    return [k, makeFn(sv, ev)];
                });
                return (t) => {
                    const out = {};
                    for (const [k, f] of fns) out[k] = f(t);
                    return out;
                };
            }
            return (t) => ((Number.isFinite(t) ? t : 0) < 0.5 ? start : end);
        };
        if (Array.isArray(a) && (typeof b === "number" || b === undefined)) {
            const len = a.length;
            let fn;
            if (len === 0) {
                fn = () => undefined;
            } else if (len === 1) {
                const only = a[0];
                fn = () => only;
            } else {
                const segs = new Array(len - 1);
                for (let i = 0; i < len - 1; i++) {
                    segs[i] = makeFn(a[i], a[i + 1]);
                }
                const lastIdx = len - 2;
                fn = (t) => {
                    const pr = Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : 0;
                    const scaled = pr * (len - 1);
                    const i = Math.min(lastIdx, Math.floor(scaled));
                    return segs[i](scaled - i);
                };
            }
            return b === undefined ? fn : fn(b);
        }
        const fn = makeFn(a, b);
        return p === undefined ? fn : fn(p);
    };

    const snap = (incOrCfg, v) => {
        let fn;
        if (Array.isArray(incOrCfg)) {
            fn = (x) => {
                let best = incOrCfg[0], bd = Math.abs(x - best);
                for (let i = 1; i < incOrCfg.length; i++) {
                    const d = Math.abs(x - incOrCfg[i]);
                    if (d < bd) { bd = d; best = incOrCfg[i]; }
                }
                return best;
            };
        } else if (incOrCfg && typeof incOrCfg === "object") {
            const radius = Number.isFinite(incOrCfg.radius) ? incOrCfg.radius : Infinity;
            if (Array.isArray(incOrCfg.values)) {
                const vals = incOrCfg.values;
                fn = (x) => {
                    let best = x, bd = radius;
                    for (let i = 0; i < vals.length; i++) {
                        const d = Math.abs(x - vals[i]);
                        if (d <= bd) { bd = d; best = vals[i]; }
                    }
                    return best;
                };
            } else {
                const inc = incOrCfg.increment || 1;
                fn = (x) => {
                    const snapped = Math.round(x / inc) * inc;
                    return Math.abs(x - snapped) <= radius ? snapped : x;
                };
            }
        } else {
            fn = (x) => (incOrCfg > 0 ? Math.round(x / incOrCfg) * incOrCfg : x);
        }
        return v === undefined ? fn : fn(v);
    };

    const random = (min, max, snapInc, returnFunction) => {
        if (Array.isArray(min)) {
            const fn = () => min[(Math.random() * min.length) | 0];
            return max === true ? fn : fn();
        }
        const isFnOnly = typeof snapInc === "boolean";
        const effSnap = isFnOnly ? 0 : snapInc;
        const wantFn = returnFunction === true || (isFnOnly && snapInc === true);
        const gen = () => {
            const r = min + Math.random() * (max - min);
            return effSnap ? snap(effSnap, r) : r;
        };
        return wantFn ? gen : gen();
    };

    const shuffle = (arr) => {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = (Math.random() * (i + 1)) | 0;
            const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
        }
        return arr;
    };

    const pipe = (...fns) => (v) => fns.reduce((acc, fn) => fn(acc), v);

    const unitize = (fn, unit) => (v) => {
        const u = unit !== undefined ? unit : getUnitHelper(v);
        return `${fn(parseFloat(v))}${u}`;
    };

    const safeQSA = (root, q) => {
        if (typeof q !== "string" || !q.trim() || !root || typeof root.querySelectorAll !== "function") return [];
        try {
            return Array.from(root.querySelectorAll(q));
        } catch {
            return [];
        }
    };

    const toArray = (targets, scope) => {
        if (targets === null || targets === undefined) return [];
        if (typeof targets === "string") {
            let root = scope;
            if (typeof window !== "undefined" && root === window) root = root.document;
            if (typeof root === "string" && typeof document !== "undefined") {
                try { root = document.querySelector(root); } catch { root = null; }
            } else if (root === undefined || root === null) {
                root = typeof document !== "undefined" ? document : null;
            }
            return safeQSA(root, targets);
        }
        if (
            Array.isArray(targets) ||
            (typeof targets === "object" && !targets.nodeType &&
             (typeof window === "undefined" || targets !== window) &&
             typeof targets[Symbol.iterator] === "function")
        ) {
            const out = [];
            for (const item of targets) {
                if (item === null || item === undefined) continue;
                if (typeof item === "string" || Array.isArray(item) ||
                    (typeof item === "object" && !item.nodeType && (typeof window === "undefined" || item !== window) && typeof item[Symbol.iterator] === "function")) {
                    out.push(...toArray(item, scope));
                } else {
                    out.push(item);
                }
            }
            return out;
        }
        return [targets];
    };

    const selector = (scope) => (q) => {
        if (q === null || q === undefined) return [];
        if (typeof q === "string" && !q.trim()) return [];
        if (scope === undefined) {
            const res = toArray(q, typeof document !== "undefined" ? document : null);
            return res.length > 1 ? Array.from(new Set(res)) : res;
        }
        let root = scope;
        if (root && typeof root === "object" && (typeof window === "undefined" || root !== window) && "current" in root) {
            root = root.current;
            if (!root) return [];
        }
        if (typeof window !== "undefined" && root === window) {
            root = root.document;
        }
        if (root === null || root === undefined) return [];

        let roots = null;
        if (typeof root === "string") {
            if (typeof document === "undefined") return [];
            roots = safeQSA(document, root);
            if (roots.length === 0) return [];
        } else if (typeof root.querySelectorAll === "function") {
            roots = [root];
        } else if (
            Array.isArray(root) ||
            (typeof root === "object" && (typeof root[Symbol.iterator] === "function" || (typeof root.length === "number" && root.length >= 0)))
        ) {
            roots = [];
            for (const item of Array.from(root)) {
                if (!item) continue;
                let unwrapped = (typeof window !== "undefined" && item === window) ? item.document : item;
                if (unwrapped && typeof unwrapped === "object" && (typeof window === "undefined" || unwrapped !== window) && "current" in unwrapped) {
                    unwrapped = unwrapped.current;
                }
                if (unwrapped && typeof unwrapped.querySelectorAll === "function") {
                    roots.push(unwrapped);
                } else if (typeof unwrapped === "string" && typeof document !== "undefined") {
                    roots.push(...safeQSA(document, unwrapped));
                }
            }
            if (roots.length === 0) return [];
        } else {
            return [];
        }

        const seen = new Set();
        const out = [];
        if (typeof q !== "string") {
            for (const r of roots) {
                for (const el of toArray(q, r)) {
                    if (el !== null && el !== undefined && !seen.has(el)) {
                        seen.add(el);
                        out.push(el);
                    }
                }
            }
            return out;
        }

        for (const r of roots) {
            const matched = safeQSA(r, q);
            for (let i = 0; i < matched.length; i++) {
                const el = matched[i];
                if (!seen.has(el)) {
                    seen.add(el);
                    out.push(el);
                }
            }
        }
        return out;
    };

    const distribute = (cfg = {}) => {
        const c = (cfg && typeof cfg === "object") ? cfg : {};
        const cache = new Map();
        const autoGridCache = new WeakMap();
        const easeFn = c.ease ? (typeof c.ease === "function" ? c.ease : gsap.parseEase(c.ease)) : null;
        return (index, target, list) => {
            const n = list && typeof list.length === "number" ? list.length : 1;
            const base = Number.isFinite(+c.base) ? +c.base : 0;
            if (n <= 1) return base;

            const isAutoGrid = c.grid === "auto";
            let gRows = Array.isArray(c.grid) ? Math.max(0, c.grid[0] | 0) : 0;
            let gCols = Array.isArray(c.grid) ? Math.max(0, c.grid[1] | 0) : 0;
            if (isAutoGrid && list && typeof list === "object" && n > 1) {
                let cachedGrid = autoGridCache.get(list);
                if (!cachedGrid || cachedGrid.n !== n) {
                    let cols = 0;
                    const first = list[0];
                    const top0 = first && typeof first.getBoundingClientRect === "function"
                        ? first.getBoundingClientRect().top
                        : (first && typeof first.offsetTop === "number" ? first.offsetTop : NaN);
                    if (Number.isFinite(top0)) {
                        for (let i = 0; i < n; i++) {
                            const it = list[i];
                            const ti = it && typeof it.getBoundingClientRect === "function"
                                ? it.getBoundingClientRect().top
                                : (it && typeof it.offsetTop === "number" ? it.offsetTop : NaN);
                            if (!Number.isFinite(ti) || Math.abs(ti - top0) > 1) break;
                            cols++;
                        }
                    }
                    const detCols = (cols > 0 && cols < n) ? cols : 0;
                    const detRows = detCols > 0 ? Math.ceil(n / detCols) : 0;
                    cachedGrid = { n, rows: detRows, cols: detCols };
                    autoGridCache.set(list, cachedGrid);
                }
                gRows = cachedGrid.rows;
                gCols = cachedGrid.cols;
            }
            const cacheKey = isAutoGrid ? `${n}:${gRows}x${gCols}` : n;
            let delays = cache.get(cacheKey);
            if (!delays) {
                const hasEach = c.each !== undefined && Number.isFinite(+c.each) && +c.each !== 0;
                const hasAmount = c.amount !== undefined && Number.isFinite(+c.amount) && +c.amount !== 0;
                const rawEach = hasEach ? +c.each : 0;
                const rawAmount = hasAmount ? +c.amount : 0;
                const useNeg = (hasAmount ? rawAmount < 0 : (hasEach ? rawEach < 0 : false));
                const absEach = Math.abs(rawEach);
                const absAmount = Math.abs(rawAmount);
                const axis = c.axis === "x" ? 1 : (c.axis === "y" ? 2 : 0);
                const isGrid = (gRows > 0 && gCols > 0);
                const cols = isGrid ? gCols : n;
                const rows = isGrid ? gRows : 1;
                const computeEachSpan = () => {
                    if (!isGrid) return absEach * (n - 1);
                    if (axis === 1) return absEach * cols;
                    if (axis === 2) return absEach * (n / cols);
                    return absEach * Math.max(cols, n / cols);
                };

                const dists = new Float64Array(n);
                let minD = Infinity;
                let maxD = -Infinity;
                if (Array.isArray(c.from) && c.from.length >= 2) {
                    const fx = Number.isFinite(+c.from[0]) ? +c.from[0] : 0;
                    const fy = Number.isFinite(+c.from[1]) ? +c.from[1] : 0;
                    const ox = fx * Math.max(0, cols - 1);
                    const oy = fy * Math.max(0, rows - 1);
                    for (let i = 0; i < n; i++) {
                        const col = i % cols;
                        const row = (i / cols) | 0;
                        const dx = col - ox;
                        const dy = row - oy;
                        const d = axis === 1 ? Math.abs(dx) : (axis === 2 ? Math.abs(dy) : Math.hypot(dx, dy));
                        dists[i] = d;
                        if (d < minD) minD = d;
                        if (d > maxD) maxD = d;
                    }
                    delays = new Float64Array(n);
                    const range = maxD - minD;
                    const span = absAmount > 0 ? absAmount : (absEach > 0 ? computeEachSpan() : 1);
                    for (let i = 0; i < n; i++) {
                        const ratio = range > 1e-12 ? (dists[i] - minD) / range : 0;
                        const eased = easeFn ? easeFn(ratio) : ratio;
                        delays[i] = base + (useNeg ? -eased : eased) * span;
                    }
                } else {
                    gsap._ensureViews();
                    const fromMap = Object.assign(Object.create(null), { start: 0, end: 1, center: 2, edges: 3, random: 4 });
                    let fromMode = 0, fromIdx = 0;
                    if (typeof c.from === "number" && Number.isFinite(c.from)) {
                        fromMode = 5;
                        fromIdx = Math.max(0, Math.floor(c.from));
                    } else if (typeof c.from === "string" && Object.hasOwn(fromMap, c.from)) {
                        fromMode = fromMap[c.from];
                    }
                    const ptr = w.wasm_stagger_compute(
                        n, absEach, absAmount || (absEach === 0 ? 1 : 0),
                        fromMode, fromIdx, gRows, gCols, axis, 0, 0, 0
                    );
                    delays = new Float64Array(n);
                    if (ptr) {
                        const raw = new Float64Array(gsap._memory.buffer, ptr, n);
                        let rawMax = 0;
                        for (let i = 0; i < n; i++) {
                            if (raw[i] > rawMax) rawMax = raw[i];
                        }
                        const invMax = rawMax > 0 ? 1 / rawMax : 0;
                        for (let i = 0; i < n; i++) {
                            let v = raw[i];
                            if (easeFn && rawMax > 0) {
                                v = easeFn(v * invMax) * rawMax;
                            }
                            delays[i] = base + (useNeg ? -v : v);
                        }
                    } else {
                        // Exact O(N) fallback when n > engine._maxTargets (matches WASM/GSAP edges & each scaling!)
                        let ox = 0, oy = 0;
                        if (fromMode === 1) { ox = cols - 1; oy = rows - 1; }
                        else if (fromMode === 2 || fromMode === 3) { ox = (cols - 1) * 0.5; oy = (rows - 1) * 0.5; }
                        else if (fromMode === 5) {
                            const clamped = Math.min(n - 1, Math.max(0, fromIdx));
                            ox = clamped % cols;
                            oy = (clamped / cols) | 0;
                        }
                        let seed = (n * 2654435761) >>> 0;
                        for (let i = 0; i < n; i++) {
                            let d;
                            if (fromMode === 4) {
                                seed = (seed * 1664525 + 1013904223) >>> 0;
                                d = seed / 4294967296;
                            } else {
                                const col = i % cols;
                                const row = (i / cols) | 0;
                                const dx = col - ox;
                                const dy = row - oy;
                                d = axis === 1 ? Math.abs(dx) : (axis === 2 ? Math.abs(dy) : Math.hypot(dx, dy));
                            }
                            dists[i] = d;
                            if (d < minD) minD = d;
                            if (d > maxD) maxD = d;
                        }
                        const range = maxD - minD;
                        const span = absAmount > 0 ? absAmount : (absEach > 0 ? computeEachSpan() : 1);
                        for (let i = 0; i < n; i++) {
                            let ratio = range > 1e-12 ? (dists[i] - minD) / range : 0;
                            if (fromMode === 3) ratio = 1 - ratio;
                            const eased = easeFn ? easeFn(ratio) : ratio;
                            delays[i] = base + (useNeg ? -eased : eased) * span;
                        }
                    }
                }
                cache.set(cacheKey, delays);
            }
            return delays[Math.min(n - 1, Math.max(0, index | 0))];
        };
    };

    const checkPrefix = (prop) => {
        if (typeof document === "undefined") return prop;
        const s = document.documentElement?.style;
        if (!s || prop in s) return prop;
        const cap = prop[0].toUpperCase() + prop.slice(1);
        for (const pfx of ["webkit", "Moz", "ms", "O"]) {
            if ((pfx + cap) in s) return pfx + cap;
        }
        return prop;
    };

    return {
        clamp, normalize, mapRange, wrap, wrapYoyo, snap, interpolate,
        random, shuffle, pipe, unitize, toArray, selector, distribute,
        getUnit: getUnitHelper,
        splitColor: splitColorHelper,
        checkPrefix,
    };
}

// ============================================================================
// 2. MorphSVGPlugin (C11 + WASM SIMD128 Bezier subdivision, alignment & fast ASCII formatter!)
// ============================================================================
export class MorphSVGPlugin {
    constructor(gsap) {
        this._gsap = gsap;
    }

    create(fromSvg, toSvg, { autoAlign = true } = {}) {
        const g = this._gsap;
        g._ensureViews();
        const w = g._w;
        const s1Ptr = g._scratchBytesPtr;
        const s2Ptr = g._scratchBytesPtr + 4096;
        const bytes = g._scratchBytes;

        const enc1 = TEXT_ENCODER.encode(String(fromSvg ?? ""));
        const len1 = Math.min(enc1.length, 4095);
        bytes.set(enc1.subarray(0, len1), 0);
        bytes[len1] = 0;

        const enc2 = TEXT_ENCODER.encode(String(toSvg ?? ""));
        const len2 = Math.min(enc2.length, 4095);
        bytes.set(enc2.subarray(0, len2), 4096);
        bytes[4096 + len2] = 0;

        const id = w.wasm_morph_create(s1Ptr, s2Ptr, autoAlign ? 1 : 0);
        if (!id) throw new Error("MorphSVG: failed to parse or register SVG shapes");

        const segCount = w.wasm_morph_seg_count(id);
        const closed = w.wasm_morph_is_closed(id) === 1;
        const outPtr = w.wasm_morph_out_ptr(id);

        return {
            id,
            segCount,
            closed,
            eval(ratio) {
                g._ensureViews();
                w.wasm_morph_eval(id, ratio);
                return new Float64Array(g._memory.buffer, outPtr, segCount * 8);
            },
            toPathString(ratio) {
                g._ensureViews();
                const r = ratio !== undefined ? ratio : Number.NaN;
                const nbytes = w.wasm_morph_to_svg(id, r, g._scratchBytesPtr, 8192);
                if (nbytes === 0) return "";
                return TEXT_DECODER.decode(g._scratchBytes.subarray(0, nbytes));
            },
        };
    }
}

// ============================================================================
// 3. DrawSVGPlugin (C11/WASM stroke-dasharray + stroke-dashoffset)
// ============================================================================
export class DrawSVGPlugin {
    constructor(gsap) {
        this._gsap = gsap;
    }

    static parseRange(spec, totalLength = 1) {
        if (typeof spec === "boolean") return spec ? [0, 1] : [0, 0];
        const parts = String(spec).trim().split(/\s+/);
        const L = totalLength > 0 ? totalLength : 1;
        const parseVal = (s) => {
            if (s.endsWith("%")) return parseFloat(s) / 100;
            const n = parseFloat(s);
            return Number.isFinite(n) ? (n / L) : 0;
        };
        if (parts.length === 1) return [0, parseVal(parts[0])];
        return [parseVal(parts[0]), parseVal(parts[1])];
    }

    compute(totalLength, startFrac, endFrac) {
        this._gsap._ensureViews();
        const w = this._gsap._w;
        w.wasm_drawsvg_compute(totalLength, startFrac, endFrac);
        const ext = new Float64Array(this._gsap._memory.buffer, w.wasm_ext_scratch_ptr(), 3);
        return { dashLength: ext[0], gapLength: ext[1], dashOffset: ext[2] };
    }

    apply(svgEl, rangeSpec, totalLength) {
        if (!svgEl && totalLength === undefined) {
            return { dashLength: 0, gapLength: 1, dashOffset: 0 };
        }
        const len = totalLength ?? (svgEl && typeof svgEl.getTotalLength === "function" ? svgEl.getTotalLength() : 100);
        const [s, e] = DrawSVGPlugin.parseRange(rangeSpec, len);
        const { dashLength, gapLength, dashOffset } = this.compute(len, s, e);
        if (svgEl && svgEl.style) {
            svgEl.style.strokeDasharray = `${dashLength.toFixed(2)}px ${gapLength.toFixed(2)}px`;
            svgEl.style.strokeDashoffset = `${dashOffset.toFixed(2)}px`;
        }
        return { dashLength, gapLength, dashOffset };
    }
}

// ============================================================================
// 4. InertiaPlugin (Handle-Pooled!) + VelocityTracker + Draggable
// ============================================================================
export class VelocityTracker {
    constructor() {
        this._samples = [];
    }
    push(value, timeSec = performance.now() / 1000) {
        if (!Number.isFinite(value) || !Number.isFinite(timeSec)) return;
        this._samples.push([timeSec, value]);
        if (this._samples.length > 16) this._samples.shift();
    }
    getVelocity() {
        const n = this._samples.length;
        if (n < 2) return 0;
        const [tNow, vNow] = this._samples[n - 1];
        let old = this._samples[0];
        for (let i = n - 2; i >= 0; i--) {
            old = this._samples[i];
            if (tNow - old[0] >= 0.08) break;
        }
        const dt = tNow - old[0];
        return dt > 1e-5 ? (vNow - old[1]) / dt : 0;
    }
}

export class InertiaPlugin {
    constructor(gsap) {
        this._gsap = gsap;
    }

    plan({ start = 0, velocity = 0, resistance = 1000, min = 0, max = 0, hasBounds = false, minDuration = 0.2, maxDuration = 2.0, snap = 0 } = {}) {
        this._gsap._ensureViews();
        const w = this._gsap._w;
        const handle = w.wasm_inertia_create(
            start, velocity, resistance, min, max, hasBounds ? 1 : 0, minDuration, maxDuration, snap
        );
        const ext = new Float64Array(this._gsap._memory.buffer, w.wasm_ext_scratch_ptr(), 2);
        const duration = ext[0];
        const endValue = ext[1];
        return {
            handle,
            duration,
            endValue,
            eval: (t) => w.wasm_inertia_eval_handle(handle, t),
        };
    }
}

function applySnapRule(rule, val) {
    if (rule === undefined || rule === null) return val;
    if (typeof rule === "function") {
        const res = rule(val);
        return Number.isFinite(res) ? res : val;
    }
    if (typeof rule === "number" && Number.isFinite(rule) && rule > 0) {
        return Math.round(val / rule) * rule;
    }
    if (Array.isArray(rule) && rule.length > 0) {
        let best = rule[0];
        let bestDist = Math.abs(val - best);
        for (let i = 1; i < rule.length; i++) {
            const d = Math.abs(val - rule[i]);
            if (d < bestDist) { bestDist = d; best = rule[i]; }
        }
        return best;
    }
    return val;
}

export class Draggable {
    constructor(gsap, target, vars = {}) {
        this._gsap = gsap;
        this.target = typeof target === "string" && typeof document !== "undefined" ? document.querySelector(target) : target;
        this.vars = vars;
        this.x = 0;
        this.y = 0;
        this.rotation = 0;
        this.deltaX = 0;
        this.deltaY = 0;
        this.isDragging = false;
        this.isPressed = false;
        this._enabled = true;
        this._lockedAxis = null;
        this._movedPastMin = false;
        this._throwTween = null;
        this._vx = new VelocityTracker();
        this._vy = new VelocityTracker();
        this._inertia = new InertiaPlugin(gsap);
        this._startX = 0;
        this._startY = 0;
        this._origX = 0;
        this._origY = 0;
        this._origRot = 0;
        this._startAngle = 0;

        this._onDown = (e) => this._handleDown(e);
        this._onMove = (e) => this._handleMove(e);
        this._onUp = (e) => this._handleUp(e);

        if (this.target && typeof this.target.addEventListener === "function") {
            this.target.addEventListener("pointerdown", this._onDown);
        }
        this.update();
    }

    get lockedAxis() { return this._lockedAxis; }

    static create(gsap, target, vars = {}) {
        const list = (typeof target === "string" && typeof document !== "undefined")
            ? Array.from(document.querySelectorAll(target))
            : (Array.isArray(target) ? target : [target]);
        return list.map((el) => new Draggable(gsap, el, vars));
    }

    _resolveBounds() {
        const b = this.vars.bounds;
        if (!b) return null;
        if (typeof b === "string" && typeof document !== "undefined") {
            const el = document.querySelector(b);
            return el ? this._boundsFromElement(el) : null;
        }
        if (typeof b === "object" && typeof b.getBoundingClientRect === "function") {
            return this._boundsFromElement(b);
        }
        if (typeof b === "object") {
            const out = {};
            if (typeof b.minX === "number") out.minX = b.minX;
            if (typeof b.maxX === "number") out.maxX = b.maxX;
            if (typeof b.minY === "number") out.minY = b.minY;
            if (typeof b.maxY === "number") out.maxY = b.maxY;
            if (typeof b.left === "number" && typeof b.width === "number") {
                out.minX = b.left;
                out.maxX = b.left + b.width;
            }
            if (typeof b.top === "number" && typeof b.height === "number") {
                out.minY = b.top;
                out.maxY = b.top + b.height;
            }
            if (typeof b.minRotation === "number") out.minRotation = b.minRotation;
            if (typeof b.maxRotation === "number") out.maxRotation = b.maxRotation;
            return out;
        }
        return null;
    }

    _boundsFromElement(container) {
        if (!this.target || typeof this.target.getBoundingClientRect !== "function") return null;
        const cr = container.getBoundingClientRect();
        const tr = this.target.getBoundingClientRect();
        const baseLeft = tr.left - this.x;
        const baseTop = tr.top - this.y;
        return {
            minX: cr.left - baseLeft,
            maxX: cr.right - tr.width - baseLeft,
            minY: cr.top - baseTop,
            maxY: cr.bottom - tr.height - baseTop,
        };
    }

    _clampPos(nx, ny, boundsObj = null) {
        const b = boundsObj || this._resolveBounds();
        if (b) {
            if (typeof b.minX === "number") nx = Math.max(b.minX, nx);
            if (typeof b.maxX === "number") nx = Math.min(b.maxX, nx);
            if (typeof b.minY === "number") ny = Math.max(b.minY, ny);
            if (typeof b.maxY === "number") ny = Math.min(b.maxY, ny);
        }
        return [nx, ny];
    }

    _applySnap(snapCfg, nx, ny, rot) {
        if (!snapCfg) return [nx, ny, rot];
        if (typeof snapCfg === "function" || Array.isArray(snapCfg) || typeof snapCfg === "number") {
            return [applySnapRule(snapCfg, nx), applySnapRule(snapCfg, ny), applySnapRule(snapCfg, rot)];
        }
        if (typeof snapCfg === "object") {
            const sx = snapCfg.x !== undefined ? applySnapRule(snapCfg.x, nx) : nx;
            const sy = snapCfg.y !== undefined ? applySnapRule(snapCfg.y, ny) : ny;
            const sr = snapCfg.rotation !== undefined ? applySnapRule(snapCfg.rotation, rot) : rot;
            return [sx, sy, sr];
        }
        return [nx, ny, rot];
    }

    _centerPoint() {
        if (this.target && typeof this.target.getBoundingClientRect === "function") {
            const r = this.target.getBoundingClientRect();
            return [r.left + r.width * 0.5, r.top + r.height * 0.5];
        }
        return [0, 0];
    }

    update() {
        if (!this.target) return this;
        const tid = this._gsap._targetMap.get(this.target);
        if (tid !== undefined) {
            this.x = this._gsap._ch[0][tid];
            this.y = this._gsap._ch[1][tid];
            this.rotation = this._gsap._ch[5][tid];
        }
        return this;
    }

    enable() { this._enabled = true; return this; }
    disable() { this._enabled = false; this.endDrag(); return this; }
    enabled(v) { if (v === undefined) return this._enabled; return v ? this.enable() : this.disable(); }
    startDrag(e) { this._handleDown(e || { clientX: 0, clientY: 0 }); return this; }
    endDrag(e) { this._handleUp(e || { clientX: this._startX, clientY: this._startY }); return this; }

    _handleDown(e) {
        if (!this._enabled) return;
        if (this._throwTween) { this._throwTween.kill(); this._throwTween = null; }
        this.update();
        this.isPressed = true;
        this.isDragging = true;
        this._movedPastMin = false;
        this._lockedAxis = null;
        this._startX = e.clientX || 0;
        this._startY = e.clientY || 0;
        this._origX = this.x;
        this._origY = this.y;
        this._origRot = this.rotation;
        this._activeBounds = this._resolveBounds();
        if (this.vars.type === "rotation") {
            const [cx, cy] = this._centerPoint();
            this._startAngle = Math.atan2((e.clientY || 0) - cy, (e.clientX || 0) - cx) * (180 / Math.PI);
        }
        this._vx = new VelocityTracker();
        this._vy = new VelocityTracker();
        const t = performance.now() / 1000;
        this._vx.push(this.x, t);
        this._vy.push(this.y, t);
        if (typeof window !== "undefined") {
            window.addEventListener("pointermove", this._onMove);
            window.addEventListener("pointerup", this._onUp);
        }
        if (this.vars.onPress) this.vars.onPress.call(this, e);
    }

    _handleMove(e) {
        if (!this.isDragging || !this._enabled) return;
        const type = this.vars.type || "x,y";
        const rawDx = (e.clientX || 0) - this._startX;
        const rawDy = (e.clientY || 0) - this._startY;
        const minMove = this.vars.minimumMovement ?? 2;
        if (!this._movedPastMin) {
            if (Math.hypot(rawDx, rawDy) < minMove) return;
            this._movedPastMin = true;
            if (this.vars.lockAxis && type === "x,y") {
                this._lockedAxis = Math.abs(rawDx) >= Math.abs(rawDy) ? "x" : "y";
            }
            if (this.vars.onDragStart) this.vars.onDragStart.call(this, e);
        }

        if (type === "rotation") {
            const [cx, cy] = this._centerPoint();
            const ang = Math.atan2((e.clientY || 0) - cy, (e.clientX || 0) - cx) * (180 / Math.PI);
            let rot = this._origRot + (ang - this._startAngle);
            const b = this._activeBounds || this._resolveBounds();
            if (b) {
                if (typeof b.minRotation === "number") rot = Math.max(b.minRotation, rot);
                if (typeof b.maxRotation === "number") rot = Math.min(b.maxRotation, rot);
            }
            if (this.vars.liveSnap) {
                [, , rot] = this._applySnap(this.vars.liveSnap, this.x, this.y, rot);
            }
            this.rotation = rot;
            this._gsap.set(this.target, { rotation: rot });
            if (this.vars.onDrag) this.vars.onDrag.call(this, e);
            return;
        }

        let nx = (type.includes("x") && this._lockedAxis !== "y") ? this._origX + rawDx : this.x;
        let ny = (type.includes("y") && this._lockedAxis !== "x") ? this._origY + rawDy : this.y;
        [nx, ny] = this._clampPos(nx, ny, this._activeBounds);
        if (this.vars.liveSnap) {
            [nx, ny] = this._applySnap(this.vars.liveSnap, nx, ny, this.rotation);
            [nx, ny] = this._clampPos(nx, ny, this._activeBounds);
        }
        this.deltaX = nx - this.x;
        this.deltaY = ny - this.y;
        this.x = nx;
        this.y = ny;
        const t = performance.now() / 1000;
        this._vx.push(nx, t);
        this._vy.push(ny, t);
        this._gsap.set(this.target, { x: nx, y: ny });
        if (this.vars.onDrag) this.vars.onDrag.call(this, e);
    }

    _handleUp(e) {
        if (!this.isDragging) return;
        this.isDragging = false;
        this.isPressed = false;
        if (typeof window !== "undefined") {
            window.removeEventListener("pointermove", this._onMove);
            window.removeEventListener("pointerup", this._onUp);
        }
        const wasDragged = this._movedPastMin;
        if (wasDragged && this.vars.onDragEnd) this.vars.onDragEnd.call(this, e);
        if (!wasDragged && this.vars.onClick) this.vars.onClick.call(this, e);

        const b = this._activeBounds || this._resolveBounds() || {};
        if (this.vars.type === "rotation") {
            if (this.vars.snap) {
                const [, , sr] = this._applySnap(this.vars.snap, this.x, this.y, this.rotation);
                if (Math.abs(sr - this.rotation) > 1e-4) {
                    this._throwTween = this._gsap.to(this.target, {
                        rotation: sr, duration: 0.3, ease: "power2.out",
                        onUpdate: () => this.update(),
                        onComplete: () => { if (this.vars.onThrowComplete) this.vars.onThrowComplete.call(this); },
                    });
                }
            }
        } else if (this.vars.inertia) {
            const px = this._inertia.plan({
                start: this.x, velocity: this._vx.getVelocity(),
                resistance: this.vars.resistance || 1000,
                min: b.minX ?? -1e6, max: b.maxX ?? 1e6,
                hasBounds: b.minX !== undefined || b.maxX !== undefined,
            });
            const py = this._inertia.plan({
                start: this.y, velocity: this._vy.getVelocity(),
                resistance: this.vars.resistance || 1000,
                min: b.minY ?? -1e6, max: b.maxY ?? 1e6,
                hasBounds: b.minY !== undefined || b.maxY !== undefined,
            });
            let endX = px.endValue;
            let endY = py.endValue;
            if (this.vars.snap) {
                [endX, endY] = this._applySnap(this.vars.snap, endX, endY, this.rotation);
                [endX, endY] = this._clampPos(endX, endY, b);
            }
            const dur = Math.max(0.15, px.duration, py.duration);
            this._throwTween = this._gsap.to(this.target, {
                x: endX, y: endY, duration: dur, ease: "power3.out",
                onUpdate: () => {
                    this.update();
                    if (this.vars.onThrowUpdate) this.vars.onThrowUpdate.call(this);
                },
                onComplete: () => {
                    this.update();
                    if (this.vars.onThrowComplete) this.vars.onThrowComplete.call(this);
                },
            });
        } else if (this.vars.snap) {
            let [endX, endY] = this._applySnap(this.vars.snap, this.x, this.y, this.rotation);
            [endX, endY] = this._clampPos(endX, endY, b);
            if (Math.abs(endX - this.x) > 1e-4 || Math.abs(endY - this.y) > 1e-4) {
                this._throwTween = this._gsap.to(this.target, {
                    x: endX, y: endY, duration: 0.28, ease: "power2.out",
                    onUpdate: () => this.update(),
                    onComplete: () => {
                        this.update();
                        if (this.vars.onThrowComplete) this.vars.onThrowComplete.call(this);
                    },
                });
            }
        }
        if (this.vars.onRelease) this.vars.onRelease.call(this, e);
    }

    hitTest(target, threshold) {
        return Draggable.hitTest(this.target, target, threshold);
    }

    static hitTest(obj1, obj2, threshold) {
        const resolveRect = (o, depth = 0) => {
            if (!o || depth > 8) return null;
            if (typeof o === "string") {
                if (typeof document === "undefined" || typeof document.querySelector !== "function") return null;
                let el = null;
                try { el = document.querySelector(o); } catch { return null; }
                return el ? resolveRect(el, depth + 1) : null;
            }
            if (typeof o !== "object") return null;
            if (o.target && typeof o.startDrag === "function") {
                return resolveRect(o.target, depth + 1);
            }
            if ("current" in o && o.current && typeof o.getBoundingClientRect !== "function") {
                return resolveRect(o.current, depth + 1);
            }
            if (Array.isArray(o) || (typeof o.length === "number" && typeof o.getBoundingClientRect !== "function")) {
                return o.length > 0 ? resolveRect(o[0], depth + 1) : null;
            }
            if (typeof o.getBoundingClientRect === "function") {
                let r = null;
                try { r = o.getBoundingClientRect(); } catch { return null; }
                if (!r || !Number.isFinite(r.left) || !Number.isFinite(r.top)) return null;
                const rawR = Number.isFinite(r.right) ? r.right : r.left + (Number.isFinite(r.width) ? r.width : 0);
                const rawB = Number.isFinite(r.bottom) ? r.bottom : r.top + (Number.isFinite(r.height) ? r.height : 0);
                return {
                    left: Math.min(r.left, rawR),
                    right: Math.max(r.left, rawR),
                    top: Math.min(r.top, rawB),
                    bottom: Math.max(r.top, rawB),
                };
            }
            if (Number.isFinite(o.left) && Number.isFinite(o.top)) {
                const rawR = Number.isFinite(o.right) ? o.right : o.left + (Number.isFinite(o.width) ? o.width : 0);
                const rawB = Number.isFinite(o.bottom) ? o.bottom : o.top + (Number.isFinite(o.height) ? o.height : 0);
                return {
                    left: Math.min(o.left, rawR),
                    right: Math.max(o.left, rawR),
                    top: Math.min(o.top, rawB),
                    bottom: Math.max(o.top, rawB),
                };
            }
            return null;
        };

        const r1 = resolveRect(obj1);
        const r2 = resolveRect(obj2);
        if (!r1 || !r2) return false;

        const overlapW = Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left);
        const overlapH = Math.min(r1.bottom, r2.bottom) - Math.max(r1.top, r2.top);
        if (!(overlapW > 0 && overlapH > 0)) return false;

        if (threshold === undefined || threshold === null || threshold === 0 || threshold === "0") {
            return true;
        }
        if (typeof threshold === "number") {
            if (Number.isNaN(threshold) || threshold === Infinity) return false;
            if (threshold <= 0) return true;
            return overlapW + 1e-9 >= threshold && overlapH + 1e-9 >= threshold;
        }
        if (typeof threshold === "string") {
            const trimmed = threshold.trim();
            if (!trimmed) return true;
            const pctMatch = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)%$/i.exec(trimmed);
            if (pctMatch) {
                const pct = Number(pctMatch[1]) / 100;
                if (!Number.isFinite(pct)) return false;
                if (pct <= 0) return true;
                if (pct > 1) return false;
                const area1 = Math.max(0, r1.right - r1.left) * Math.max(0, r1.bottom - r1.top);
                const area2 = Math.max(0, r2.right - r2.left) * Math.max(0, r2.bottom - r2.top);
                const minArea = Math.min(area1, area2);
                if (minArea <= 0) return false;
                return (overlapW * overlapH) + 1e-9 >= pct * minArea;
            }
            const pxMatch = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(?:px)?$/i.exec(trimmed);
            if (!pxMatch) return false;
            const px = Number(pxMatch[1]);
            if (!Number.isFinite(px)) return false;
            if (px <= 0) return true;
            return overlapW + 1e-9 >= px && overlapH + 1e-9 >= px;
        }
        return false;
    }

    kill() {
        this.isDragging = false;
        this.isPressed = false;
        if (this._throwTween) { this._throwTween.kill(); this._throwTween = null; }
        if (this.target && typeof this.target.removeEventListener === "function") {
            this.target.removeEventListener("pointerdown", this._onDown);
        }
        if (typeof window !== "undefined") {
            window.removeEventListener("pointermove", this._onMove);
            window.removeEventListener("pointerup", this._onUp);
        }
    }
}

// ============================================================================
// 5. Flip (Full First-Last-Invert-Play Layout Engine — nested, absoluteOnLeave, props, onEnter/onLeave, fit!)
// ============================================================================
function resolveFlipElements(targets) {
    if (!targets) return [];
    const win = typeof window !== "undefined" ? window : null;
    if (typeof targets === "string") {
        if (typeof document === "undefined") return [];
        try { return Array.from(document.querySelectorAll(targets)); } catch { return []; }
    }
    if (typeof targets === "object" && "current" in targets && !targets.nodeType && targets !== win) {
        return resolveFlipElements(targets.current);
    }
    if (Array.isArray(targets)) {
        const out = [];
        for (let i = 0; i < targets.length; i++) out.push(...resolveFlipElements(targets[i]));
        return out;
    }
    if (typeof targets === "object" && typeof targets.length === "number" && !targets.nodeType && targets !== win) {
        const out = [];
        for (let i = 0; i < targets.length; i++) out.push(...resolveFlipElements(targets[i]));
        return out;
    }
    if (typeof targets === "object" && !targets.nodeType && targets !== win && typeof targets[Symbol.iterator] === "function") {
        const out = [];
        for (const item of targets) out.push(...resolveFlipElements(item));
        return out;
    }
    return [targets];
}

function readFlipExtraProps(el, propList) {
    if (!propList || propList.length === 0) return null;
    const out = Object.create(null);
    const cs = (typeof getComputedStyle === "function" && typeof el.nodeType === "number")
        ? (() => { try { return getComputedStyle(el); } catch { return null; } })()
        : null;
    for (const p of propList) {
        if (!isSafeKey(p)) continue;
        const inlineVal = el.style ? (p.startsWith("--") ? el.style.getPropertyValue(p) : el.style[p]) : "";
        const computed = cs ? (p.startsWith("--") ? cs.getPropertyValue(p) : cs[p]) : "";
        out[p] = (inlineVal !== undefined && inlineVal !== "") ? inlineVal : (computed || "");
    }
    return out;
}

function isFlipVisible(el, rect) {
    if (!el || !rect) return false;
    if (el.style && el.style.display === "none") return false;
    return rect.width > 0 || rect.height > 0;
}

export class Flip {
    constructor(gsap) {
        this._gsap = gsap;
        this._activeFlips = new Set();
    }

    static getState(targets, vars) {
        if (!Flip._defaultInstance) throw new Error("Flip: default instance not initialized");
        return Flip._defaultInstance.getState(targets, vars);
    }

    static from(state, vars) {
        if (!Flip._defaultInstance) throw new Error("Flip: default instance not initialized");
        return Flip._defaultInstance.from(state, vars);
    }

    static fit(el, targetEl, vars) {
        if (!Flip._defaultInstance) throw new Error("Flip: default instance not initialized");
        return Flip._defaultInstance.fit(el, targetEl, vars);
    }

    static makeAbsolute(targets) {
        if (!Flip._defaultInstance) throw new Error("Flip: default instance not initialized");
        return Flip._defaultInstance.makeAbsolute(targets);
    }

    static killFlipsOf(targets, complete = true) {
        if (Flip._defaultInstance) Flip._defaultInstance.killFlipsOf(targets, complete);
    }

    getState(targets, vars = {}) {
        const list = resolveFlipElements(targets);
        const propList = typeof vars.props === "string"
            ? vars.props.split(",").map((s) => s.trim()).filter(Boolean)
            : (Array.isArray(vars.props) ? vars.props : []);
        const map = new Map();
        const idMap = new Map();
        for (const el of list) {
            if (!el || typeof el.getBoundingClientRect !== "function") continue;
            const r = el.getBoundingClientRect();
            const flipId = typeof el.getAttribute === "function" ? el.getAttribute("data-flip-id") : null;
            const entry = {
                el,
                left: r.left,
                top: r.top,
                width: r.width,
                height: r.height,
                visible: isFlipVisible(el, r),
                flipId,
                props: readFlipExtraProps(el, propList),
            };
            map.set(el, entry);
            if (flipId) idMap.set(flipId, entry);
        }
        return { elements: list, rects: map, idMap, propList };
    }

    makeAbsolute(targets) {
        const list = resolveFlipElements(targets);
        const snapshots = [];
        for (const el of list) {
            if (!el || !el.style || typeof el.getBoundingClientRect !== "function") continue;
            const r = el.getBoundingClientRect();
            const parent = el.offsetParent || el.parentNode;
            const pr = (parent && typeof parent.getBoundingClientRect === "function")
                ? parent.getBoundingClientRect()
                : { left: 0, top: 0 };
            snapshots.push({
                el,
                position: el.style.position || "",
                left: el.style.left || "",
                top: el.style.top || "",
                width: el.style.width || "",
                height: el.style.height || "",
                margin: el.style.margin || "",
            });
            el.style.position = "absolute";
            el.style.left = `${r.left - pr.left}px`;
            el.style.top = `${r.top - pr.top}px`;
            el.style.width = `${r.width}px`;
            el.style.height = `${r.height}px`;
            el.style.margin = "0px";
        }
        return snapshots;
    }

    _restoreAbsolute(snapshots) {
        for (const s of snapshots) {
            if (!s.el || !s.el.style) continue;
            s.el.style.position = s.position;
            s.el.style.left = s.left;
            s.el.style.top = s.top;
            s.el.style.width = s.width;
            s.el.style.height = s.height;
            s.el.style.margin = s.margin;
        }
    }

    from(state, vars = {}) {
        const {
            scale: useScale = false,
            absolute = false,
            absoluteOnLeave = false,
            nested = false,
            simple = false,
            fade = false,
            prune = false,
            targets: customTargets,
            onEnter,
            onLeave,
            props: extraPropsSpec,
            onComplete: userOnComplete,
            stagger,
            ...tweenVars
        } = vars;
        const duration = tweenVars.duration ?? 0.5;
        const ease = tweenVars.ease ?? "power2.out";
        const propList = typeof extraPropsSpec === "string"
            ? extraPropsSpec.split(",").map((s) => s.trim()).filter(Boolean)
            : (state.propList || []);

        const activeEls = customTargets ? resolveFlipElements(customTargets) : state.elements.slice();
        const entering = [];
        const leaving = [];
        const moving = [];
        const currentRects = new Map();

        for (const el of activeEls) {
            if (!el || typeof el.getBoundingClientRect !== "function") continue;
            const last = el.getBoundingClientRect();
            currentRects.set(el, last);
            const flipId = typeof el.getAttribute === "function" ? el.getAttribute("data-flip-id") : null;
            const first = state.rects.get(el) || (flipId && state.idMap ? state.idMap.get(flipId) : null);
            const nowVis = isFlipVisible(el, last);

            if (!first || (!first.visible && nowVis)) {
                if (nowVis) entering.push(el);
            } else if (first.visible && !nowVis) {
                leaving.push({ el, first });
            } else if (first.visible && nowVis) {
                moving.push({ el, first, last });
            }
        }
        // Also catch elements in state.rects that were removed from activeEls
        // (when customTargets selects a subset, only treat genuinely disconnected elements as leaving)
        for (const [el, first] of state.rects.entries()) {
            if (!currentRects.has(el) && first.visible && (!customTargets || el.isConnected === false)) {
                leaving.push({ el, first });
            }
        }

        // Lift requested targets to absolute positioning during transition
        const absToMake = [];
        if (absolute === true) {
            for (const m of moving) absToMake.push(m.el);
        } else if (typeof absolute === "string" || Array.isArray(absolute)) {
            absToMake.push(...resolveFlipElements(absolute));
        } else if (typeof absolute === "function") {
            for (const m of moving) if (absolute(m.el)) absToMake.push(m.el);
        }
        if (absoluteOnLeave && leaving.length > 0) {
            for (const lv of leaving) {
                if (lv.el && lv.el.style) {
                    const saved = {
                        el: lv.el,
                        display: lv.el.style.display || "",
                        position: lv.el.style.position || "",
                        left: lv.el.style.left || "",
                        top: lv.el.style.top || "",
                        width: lv.el.style.width || "",
                        height: lv.el.style.height || "",
                        margin: lv.el.style.margin || "",
                    };
                    lv._leaveSnap = saved;
                    if (lv.el.style.display === "none") lv.el.style.display = "block";
                    const parent = lv.el.offsetParent || lv.el.parentNode;
                    const pr = (parent && typeof parent.getBoundingClientRect === "function")
                        ? parent.getBoundingClientRect()
                        : { left: 0, top: 0 };
                    lv.el.style.position = "absolute";
                    lv.el.style.left = `${lv.first.left - pr.left}px`;
                    lv.el.style.top = `${lv.first.top - pr.top}px`;
                    lv.el.style.width = `${lv.first.width}px`;
                    lv.el.style.height = `${lv.first.height}px`;
                    lv.el.style.margin = "0px";
                }
            }
        }
        const absSnapshots = absToMake.length > 0 ? this.makeAbsolute(absToMake) : [];

        // Nested ancestor compensation map
        const deltaMap = new Map();
        for (const m of moving) {
            deltaMap.set(m.el, {
                dx: m.first.left - m.last.left,
                dy: m.first.top - m.last.top,
            });
        }

        const restoreMap = new Map();
        const addRestore = (el, fn) => {
            if (!el || typeof fn !== "function") return;
            const prev = restoreMap.get(el);
            let done = false;
            const onceFn = () => {
                if (done) return;
                done = true;
                fn();
            };
            restoreMap.set(el, prev ? () => { prev(); onceFn(); } : onceFn);
        };
        for (let i = 0; i < absSnapshots.length; i++) {
            const snap = absSnapshots[i];
            if (snap && snap.el) {
                addRestore(snap.el, () => this._restoreAbsolute([snap]));
            }
        }
        for (let i = 0; i < leaving.length; i++) {
            const lv = leaving[i];
            if (lv && lv._leaveSnap && lv.el && lv.el.style) {
                const snap = lv._leaveSnap;
                const el = lv.el;
                addRestore(el, () => {
                    el.style.display = snap.display;
                    el.style.position = snap.position;
                    el.style.left = snap.left;
                    el.style.top = snap.top;
                    el.style.width = snap.width;
                    el.style.height = snap.height;
                    el.style.margin = snap.margin;
                });
            }
        }
        const restoreAll = () => {
            for (const fn of restoreMap.values()) fn();
        };

        const tl = this._gsap.timeline({
            onComplete: () => {
                restoreAll();
                if (userOnComplete) userOnComplete();
            },
        });

        const staggerStep = typeof stagger === "number" ? stagger : 0;
        const animatedEls = new Set();
        let idx = 0;

        for (const m of moving) {
            const { el, first, last } = m;
            let dx = first.left - last.left;
            let dy = first.top - last.top;
            if (nested) {
                let anc = el.parentNode;
                while (anc) {
                    const ad = deltaMap.get(anc);
                    if (ad) { dx -= ad.dx; dy -= ad.dy; }
                    anc = anc.parentNode;
                }
            }
            const sx = last.width > 0 ? first.width / last.width : 1;
            const sy = last.height > 0 ? first.height / last.height : 1;
            const changedGeom = Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01 || Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001;

            const fromProps = { x: dx, y: dy };
            const toProps = { ...tweenVars, x: 0, y: 0, duration, ease };
            if (!simple) {
                if (useScale) {
                    fromProps.scaleX = sx; fromProps.scaleY = sy;
                    toProps.scaleX = 1; toProps.scaleY = 1;
                } else if (Math.abs(first.width - last.width) > 0.1 || Math.abs(first.height - last.height) > 0.1) {
                    fromProps.width = first.width; fromProps.height = first.height;
                    toProps.width = last.width; toProps.height = last.height;
                }
            }

            let changedExtra = false;
            if (propList.length > 0 && first.props) {
                const nowProps = readFlipExtraProps(el, propList);
                for (const p of propList) {
                    if (first.props[p] !== undefined && nowProps[p] !== undefined && first.props[p] !== nowProps[p]) {
                        fromProps[p] = first.props[p];
                        toProps[p] = nowProps[p];
                        changedExtra = true;
                    }
                }
            }

            if (changedGeom || changedExtra || !prune) {
                tl.fromTo(el, fromProps, toProps, idx * staggerStep);
                animatedEls.add(el);
                idx++;
            }
        }

        if (entering.length > 0) {
            if (typeof onEnter === "function") {
                const res = onEnter(entering);
                if (res && typeof res.progress === "function") {
                    tl.add(res, 0);
                    for (const el of entering) animatedEls.add(el);
                }
            } else if (fade) {
                tl.fromTo(entering, { opacity: 0 }, { opacity: 1, duration, ease }, 0);
                for (const el of entering) animatedEls.add(el);
            }
        }
        if (leaving.length > 0) {
            const leaveEls = leaving.map((l) => l.el);
            if (typeof onLeave === "function") {
                const res = onLeave(leaveEls);
                if (res && typeof res.progress === "function") {
                    tl.add(res, 0);
                    for (const el of leaveEls) animatedEls.add(el);
                }
            } else if (fade) {
                tl.fromTo(leaveEls, { opacity: 1 }, { opacity: 0, duration, ease }, 0);
                for (const el of leaveEls) animatedEls.add(el);
            }
        }

        if (animatedEls.size === 0) {
            // No animations were added (e.g. prune: true with no changes): restore any lifted styles immediately & don't leak into _activeFlips
            restoreAll();
            return tl;
        }
        this._trackFlip(tl, Array.from(animatedEls), restoreMap);
        return tl;
    }

    _pruneActiveFlips() {
        for (const rec of Array.from(this._activeFlips)) {
            const a = rec.anim;
            const alive = a && ((typeof a.isActive === "function" && a.isActive()) ||
                (typeof a.paused === "function" && a.paused()));
            if (!alive) this._activeFlips.delete(rec);
        }
    }

    _trackFlip(anim, elements, restoreMap = null) {
        if (!anim || !elements || elements.length === 0) return;
        this._pruneActiveFlips();
        const rec = {
            anim,
            elements: new Set(elements),
            restoreMap: restoreMap || new Map(),
        };
        this._activeFlips.add(rec);
        const cleanup = (runRestore) => {
            this._activeFlips.delete(rec);
            if (runRestore && rec.restoreMap) {
                for (const fn of rec.restoreMap.values()) fn();
            }
        };
        if (typeof anim.eventCallback === "function") {
            const prev = anim.eventCallback("onComplete");
            anim.eventCallback("onComplete", () => {
                cleanup(false);
                if (typeof prev === "function") prev();
            });
        }
        if (typeof anim.kill === "function") {
            const origKill = anim.kill.bind(anim);
            anim.kill = (...args) => {
                cleanup(true);
                return origKill(...args);
            };
        }
    }

    killFlipsOf(targets, complete = true) {
        const list = resolveFlipElements(targets);
        this._pruneActiveFlips();
        if (list.length === 0 || this._activeFlips.size === 0) return;
        const targetSet = new Set(list);
        const snapshot = Array.from(this._activeFlips);
        for (let i = 0; i < snapshot.length; i++) {
            const rec = snapshot[i];
            const matchedEls = [];
            for (const el of rec.elements) {
                if (targetSet.has(el)) matchedEls.push(el);
            }
            if (matchedEls.length === 0) continue;

            if (matchedEls.length === rec.elements.size || typeof rec.anim.getTweensOf !== "function") {
                this._activeFlips.delete(rec);
                if (complete !== false && typeof rec.anim.progress === "function") {
                    rec.anim.progress(1);
                }
                for (const el of matchedEls) {
                    const rfn = rec.restoreMap && rec.restoreMap.get(el);
                    if (rfn) rfn();
                }
                if (typeof rec.anim.kill === "function") {
                    rec.anim.kill();
                }
            } else {
                // Audit #17 J-4: Only complete/kill the matched elements' child tweens so siblings keep animating!
                for (let j = 0; j < matchedEls.length; j++) {
                    const el = matchedEls[j];
                    const childTweens = rec.anim.getTweensOf(el, true) || [];
                    for (let k = 0; k < childTweens.length; k++) {
                        const tw = childTweens[k];
                        if (complete !== false && typeof tw.progress === "function") {
                            tw.progress(1);
                        }
                        if (typeof tw.kill === "function") {
                            tw.kill();
                        }
                    }
                    const rfn = rec.restoreMap && rec.restoreMap.get(el);
                    if (rfn) {
                        rfn();
                        rec.restoreMap.delete(el);
                    }
                    rec.elements.delete(el);
                }
                if (rec.elements.size === 0) {
                    this._activeFlips.delete(rec);
                    if (typeof rec.anim.kill === "function") rec.anim.kill();
                }
            }
        }
    }

    fit(el, targetEl, vars = {}) {
        const src = resolveFlipElements(el)[0] || null;
        const dst = resolveFlipElements(targetEl)[0] || null;
        if (!src || !dst || typeof src.getBoundingClientRect !== "function" || typeof dst.getBoundingClientRect !== "function") {
            return vars.getVars ? {} : this._gsap.timeline();
        }
        const first = src.getBoundingClientRect();
        const dest = dst.getBoundingClientRect();
        const curTid = this._gsap._targetMap.get(src);
        const curX = curTid !== undefined ? this._gsap._ch[0][curTid] : 0;
        const curY = curTid !== undefined ? this._gsap._ch[1][curTid] : 0;
        const dx = curX + (dest.left - first.left);
        const dy = curY + (dest.top - first.top);
        const useScale = vars.scale !== false;
        const outVars = {
            ...vars,
            x: dx,
            y: dy,
            duration: vars.duration ?? 0.5,
            ease: vars.ease ?? "power2.out",
        };
        delete outVars.scale;
        delete outVars.getVars;
        if (useScale) {
            outVars.scaleX = first.width > 0 ? dest.width / first.width : 1;
            outVars.scaleY = first.height > 0 ? dest.height / first.height : 1;
        } else {
            outVars.width = dest.width;
            outVars.height = dest.height;
        }
        if (vars.getVars) return outVars;
        const tw = this._gsap.to(src, outVars);
        this._trackFlip(tw, [src]);
        return tw;
    }
}

// ============================================================================
// 6. Observer (Unified Wheel / Touch / Pointer / Scroll Gesture Recognizer)
// ============================================================================
export class Observer {
    constructor(vars = {}) {
        this.vars = vars;
        this.deltaX = 0;
        this.deltaY = 0;
        this.velocityX = 0;
        this.velocityY = 0;
        this.axis = null;
        this._posX = 0;
        this._posY = 0;
        this._vx = new VelocityTracker();
        this._vy = new VelocityTracker();
        this._tolerance = vars.tolerance || 10;
        this._dragMin = vars.dragMinimum || 0;
        this._wheelSpeed = Number.isFinite(vars.wheelSpeed) ? vars.wheelSpeed : 1;
        this._enabled = true;
        this._target = typeof vars.target === "string" && typeof document !== "undefined"
            ? document.querySelector(vars.target)
            : (vars.target || (typeof window !== "undefined" ? window : null));
        this._type = String(vars.type || "wheel,touch,pointer");
        this._isDown = false;
        this._moved = false;
        this._startX = 0;
        this._startY = 0;
        this._lastX = 0;
        this._lastY = 0;

        this._onWheel = (e) => {
            if (!this._enabled) return;
            if (this.vars.preventDefault && typeof e.preventDefault === "function") e.preventDefault();
            this.deltaX = (e.deltaX || 0) * this._wheelSpeed;
            this.deltaY = (e.deltaY || 0) * this._wheelSpeed;
            this._emit(e);
        };
        this._onPointerDown = (e) => {
            if (!this._enabled) return;
            this._isDown = true;
            this._moved = false;
            this.axis = null;
            this._startX = this._lastX = e.clientX || 0;
            this._startY = this._lastY = e.clientY || 0;
            if (this.vars.onPress) this.vars.onPress(this, e);
        };
        this._onPointerMove = (e) => {
            if (!this._enabled || !this._isDown) return;
            if (this.vars.preventDefault && typeof e.preventDefault === "function" && e.cancelable !== false) {
                e.preventDefault();
            }
            const cx = e.clientX || 0, cy = e.clientY || 0;
            if (!this._moved && Math.hypot(cx - this._startX, cy - this._startY) < this._dragMin) return;
            this._moved = true;
            let dx = cx - this._lastX;
            let dy = cy - this._lastY;
            if (this.vars.lockAxis && !this.axis && (Math.abs(dx) > 0 || Math.abs(dy) > 0)) {
                this.axis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
            }
            if (this.axis === "x") dy = 0;
            if (this.axis === "y") dx = 0;
            this.deltaX = dx;
            this.deltaY = dy;
            this._lastX = cx; this._lastY = cy;
            this._emit(e);
        };
        this._onPointerUp = (e) => {
            if (!this._enabled || !this._isDown) return;
            this._isDown = false;
            if (!this._moved && this.vars.onClick) this.vars.onClick(this, e);
            if (this.vars.onRelease) this.vars.onRelease(this, e);
        };
        this._onPointerCancel = (e) => {
            if (!this._isDown) return;
            this._isDown = false;
            if (this._enabled && this.vars.onRelease) this.vars.onRelease(this, e);
        };
        this._onHover = (e) => { if (this._enabled && this.vars.onHover) this.vars.onHover(this, e); };
        this._onHoverEnd = (e) => { if (this._enabled && this.vars.onHoverEnd) this.vars.onHoverEnd(this, e); };

        this._attached = false;
        this._killed = false;
        this._attach();
    }

    static create(vars) { return new Observer(vars); }

    _attach() {
        if (this._attached || this._killed || !this._target || typeof this._target.addEventListener !== "function") return;
        const opts = { passive: !this.vars.preventDefault };
        if (this._type.includes("wheel")) this._target.addEventListener("wheel", this._onWheel, opts);
        if (this._type.includes("pointer") || this._type.includes("touch")) {
            this._target.addEventListener("pointerdown", this._onPointerDown, opts);
            this._target.addEventListener("pointermove", this._onPointerMove, opts);
            this._target.addEventListener("pointerup", this._onPointerUp, opts);
            this._target.addEventListener("pointercancel", this._onPointerCancel, opts);
            if (typeof window !== "undefined" && window !== this._target && typeof window.addEventListener === "function") {
                window.addEventListener("pointerup", this._onPointerUp);
                window.addEventListener("pointercancel", this._onPointerCancel);
            }
            if (this.vars.onHover) this._target.addEventListener("pointerenter", this._onHover, opts);
            if (this.vars.onHoverEnd) this._target.addEventListener("pointerleave", this._onHoverEnd, opts);
        }
        this._attached = true;
    }

    _detach() {
        if (!this._attached) return;
        this._attached = false;
        if (this._target && typeof this._target.removeEventListener === "function") {
            this._target.removeEventListener("wheel", this._onWheel);
            this._target.removeEventListener("pointerdown", this._onPointerDown);
            this._target.removeEventListener("pointermove", this._onPointerMove);
            this._target.removeEventListener("pointerup", this._onPointerUp);
            this._target.removeEventListener("pointercancel", this._onPointerCancel);
            this._target.removeEventListener("pointerenter", this._onHover);
            this._target.removeEventListener("pointerleave", this._onHoverEnd);
        }
        if (typeof window !== "undefined" && window !== this._target && typeof window.removeEventListener === "function") {
            window.removeEventListener("pointerup", this._onPointerUp);
            window.removeEventListener("pointercancel", this._onPointerCancel);
        }
    }

    _emit(e) {
        const t = performance.now() / 1000;
        this._posX += this.deltaX;
        this._posY += this.deltaY;
        this._vx.push(this._posX, t);
        this._vy.push(this._posY, t);
        this.velocityX = this._vx.getVelocity();
        this.velocityY = this._vy.getVelocity();
        if (this.vars.onChange) this.vars.onChange(this, e);
        if (this.deltaX !== 0 && this.vars.onChangeX) this.vars.onChangeX(this, e);
        if (this.deltaY !== 0 && this.vars.onChangeY) this.vars.onChangeY(this, e);
        if (this.deltaY > this._tolerance && this.vars.onDown) this.vars.onDown(this, e);
        if (this.deltaY < -this._tolerance && this.vars.onUp) this.vars.onUp(this, e);
        if (this.deltaX > this._tolerance && this.vars.onRight) this.vars.onRight(this, e);
        if (this.deltaX < -this._tolerance && this.vars.onLeft) this.vars.onLeft(this, e);
    }

    get isEnabled() { return this._enabled && !this._killed; }
    enable() {
        if (!this._killed) {
            this._enabled = true;
            this._attach();
        }
        return this;
    }
    disable() {
        this._enabled = false;
        this._isDown = false;
        this._moved = false;
        this._detach();
        return this;
    }
    kill() {
        this._enabled = false;
        this._isDown = false;
        this._moved = false;
        this._killed = true;
        this._detach();
    }
}

// ============================================================================
// 7. ScrollSmoother & ScrollToPlugin
// ============================================================================
export class ScrollSmoother {
    constructor(gsap, vars = {}) {
        this._gsap = gsap;
        this.smooth = vars.smooth ?? 1.0;
        this.currentY = 0;
        this.targetY = 0;
        this.velocity = 0;
        this.wrapper = (typeof vars.wrapper === "string" && typeof document !== "undefined")
            ? document.querySelector(vars.wrapper) : (vars.wrapper || null);
        this.content = (typeof vars.content === "string" && typeof document !== "undefined")
            ? document.querySelector(vars.content) : (vars.content || null);
        this._paused = false;
        this._effectsList = [];
        if (vars.effects === true) {
            const root = this.content || (typeof document !== "undefined" ? document : null);
            if (root && typeof root.querySelectorAll === "function") {
                this.effects(Array.from(root.querySelectorAll("[data-speed], [data-lag]")));
            }
        } else if (vars.effects) {
            this.effects(vars.effects);
        }
    }

    static create(gsap, vars) { return new ScrollSmoother(gsap, vars); }

    scrollTo(target, smooth = true) {
        let y = 0;
        if (typeof target === "number") {
            y = target;
        } else {
            const el = (typeof target === "string" && typeof document !== "undefined")
                ? document.querySelector(target) : target;
            if (el && typeof el.getBoundingClientRect === "function") {
                y = el.getBoundingClientRect().top + this.currentY;
            }
        }
        const clamped = Math.max(0, Number.isFinite(y) ? y : 0);
        if (smooth === false) {
            this.scrollTop(clamped);
        } else {
            this.targetY = clamped;
        }
    }

    scrollTop(y) {
        if (y === undefined) return this.currentY;
        const clamped = Math.max(0, Number.isFinite(+y) ? +y : 0);
        this.currentY = clamped;
        this.targetY = clamped;
        this.velocity = 0;
        if (this.content && this.content.style) {
            this.content.style.transform = `translate3d(0px,${-this.currentY}px,0px)`;
        }
        return this.currentY;
    }

    getVelocity() { return this.velocity; }

    paused(val) {
        if (val === undefined) return this._paused;
        this._paused = !!val;
        return this;
    }

    effects(targets, config = {}) {
        const list = (typeof targets === "string" && typeof document !== "undefined")
            ? Array.from(document.querySelectorAll(targets))
            : (Array.isArray(targets) ? targets : (targets ? [targets] : []));
        for (const el of list) {
            if (!el) continue;
            const attrSpeed = typeof el.getAttribute === "function" ? parseFloat(el.getAttribute("data-speed")) : NaN;
            const attrLag = typeof el.getAttribute === "function" ? parseFloat(el.getAttribute("data-lag")) : NaN;
            const speed = config.speed !== undefined ? +config.speed : (Number.isFinite(attrSpeed) ? attrSpeed : 1);
            const lag = config.lag !== undefined ? +config.lag : (Number.isFinite(attrLag) ? attrLag : 0);
            this._effectsList.push({
                el,
                speed: Number.isFinite(speed) ? speed : 1,
                lag: Number.isFinite(lag) ? Math.max(0, lag) : 0,
                lagY: 0,
            });
        }
        return this._effectsList;
    }

    step(targetScrollY, dt = 1 / 60) {
        if (this._paused) return this.currentY;
        if (targetScrollY !== undefined && Number.isFinite(+targetScrollY)) this.targetY = +targetScrollY;
        const prevY = this.currentY;
        this.currentY = this._gsap._w.wasm_smooth_scroll_step(this.currentY, this.targetY, this.smooth, dt);
        this.velocity = dt > 1e-6 ? (this.currentY - prevY) / dt : 0;
        if (this.content && this.content.style) {
            this.content.style.transform = `translate3d(0px,${-this.currentY.toFixed(2)}px,0px)`;
        }
        for (let i = 0; i < this._effectsList.length; i++) {
            const eff = this._effectsList[i];
            if (!eff.el || !eff.el.style) continue;
            const parallaxOffset = (1 - eff.speed) * this.currentY;
            let totalOffset = parallaxOffset;
            if (eff.lag > 0) {
                eff.lagY = this._gsap._w.wasm_smooth_scroll_step(eff.lagY, this.currentY, eff.lag, dt);
                totalOffset += (this.currentY - eff.lagY);
            }
            eff.el.style.transform = `translate3d(0px,${totalOffset.toFixed(2)}px,0px)`;
        }
        return this.currentY;
    }

    kill() {
        if (this.content && this.content.style) this.content.style.transform = "";
        for (const eff of this._effectsList) {
            if (eff.el && eff.el.style) eff.el.style.transform = "";
        }
        this._effectsList.length = 0;
    }
}

export class ScrollToPlugin {
    constructor(gsap) { this._gsap = gsap; }
    to(target, cfg = {}) {
        const isWin = typeof window !== "undefined" && (target === window || !target);
        const scroller = isWin
            ? window
            : (target || { scrollX: 0, scrollY: 0 });
        const curX = scroller.scrollX ?? scroller.scrollLeft ?? 0;
        const curY = scroller.scrollY ?? scroller.scrollTop ?? 0;
        const hasX = cfg.x !== undefined;
        const hasY = cfg.y !== undefined;
        const offsetX = cfg.offsetX || 0;
        const offsetY = cfg.offsetY || 0;
        const duration = cfg.duration ?? 0.6;
        const ease = cfg.ease ?? "power2.out";

        const state = { x: curX, y: curY };
        const tweenVars = {
            duration,
            ease,
            onUpdate: () => {
                const nx = hasX ? state.x : curX;
                const ny = hasY ? state.y : curY;
                if (typeof scroller.scrollTo === "function") scroller.scrollTo(nx, ny);
                else {
                    if (hasX) scroller.scrollLeft = nx;
                    if (hasY) scroller.scrollTop = ny;
                }
                if (cfg.onUpdate) cfg.onUpdate();
            },
            onComplete: cfg.onComplete,
        };
        if (hasX) tweenVars.x = cfg.x - offsetX;
        if (hasY) tweenVars.y = cfg.y - offsetY;
        return this._gsap.to(state, tweenVars);
    }
}

// ============================================================================
// 8. TextPlugin, ScrambleTextPlugin & SplitText (100% XSS-safe!)
// ============================================================================
const SCRAMBLE_PRESETS = Object.assign(Object.create(null), {
    upperCase: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    lowerCase: "abcdefghijklmnopqrstuvwxyz",
    upperAndLowerCase: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
    XO: "XO",
    default: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%&*",
});

export class ScrambleTextPlugin {
    constructor(gsap) { this._gsap = gsap; }

    compute(targetText, progress, { revealDelay = 0, chars = "default", seed = 42, rightToLeft = false } = {}) {
        const text = String(targetText ?? "");
        const len = text.length;
        const charset = (typeof chars === "string" && Object.hasOwn(SCRAMBLE_PRESETS, chars))
            ? SCRAMBLE_PRESETS[chars]
            : (chars || SCRAMBLE_PRESETS.default);
        const revealed = this._gsap._w.wasm_scramble_reveal_count(len, progress, revealDelay, rightToLeft ? 1 : 0);
        if (revealed >= len) return text;
        const clen = charset.length || 1;
        let s = ((seed | 0) + ((progress * 1000) | 0)) >>> 0;
        const scrambleAt = (i) => {
            const ch = text[i];
            if (ch === " " || ch === "\n") return ch;
            s = (Math.imul(s ^ (i * 2654435761), 1664525) + 1013904223) >>> 0;
            return charset[s % clen];
        };
        if (rightToLeft) {
            const cut = len - revealed;
            let prefix = "";
            for (let i = 0; i < cut; i++) prefix += scrambleAt(i);
            return prefix + text.slice(cut);
        }
        let out = text.slice(0, revealed);
        for (let i = revealed; i < len; i++) out += scrambleAt(i);
        return out;
    }

    to(el, text, { duration = 1.0, ease = "none", revealDelay = 0, chars = "default", rightToLeft = false } = {}) {
        const driver = { x: 0 };
        return this._gsap.to(driver, {
            x: 1, duration, ease,
            onUpdate: () => {
                const s = this.compute(text, driver.x, { revealDelay, chars, rightToLeft });
                if (el && "textContent" in el) el.textContent = s;
            },
        });
    }
}

export class TextPlugin {
    constructor(gsap) { this._gsap = gsap; }
    to(el, newText, { duration = 1.0, delimiter = "", ease = "none" } = {}) {
        const orig = (el && el.textContent) ? el.textContent : "";
        const fromParts = delimiter ? orig.split(delimiter) : Array.from(orig);
        const toParts = delimiter ? newText.split(delimiter) : Array.from(newText);
        const maxLen = Math.max(fromParts.length, toParts.length);
        const driver = { x: 0 };
        return this._gsap.to(driver, {
            x: 1, duration, ease,
            onUpdate: () => {
                const cut = Math.round(driver.x * maxLen);
                const merged = toParts.slice(0, cut).concat(fromParts.slice(cut));
                if (el && "textContent" in el) el.textContent = merged.join(delimiter);
            },
        });
    }
}

export class SplitText {
    constructor(el, { type = "chars,words" } = {}) {
        this.element = typeof el === "string" && typeof document !== "undefined" ? document.querySelector(el) : el;
        this.originalText = this.element ? this.element.textContent : "";
        this.chars = [];
        this.words = [];
        this.lines = [];
        if (this.element && typeof document !== "undefined") {
            this._split(type);
        }
    }

    _split(type) {
        const wantLines = type.includes("lines");
        const wantWords = type.includes("words") || wantLines;
        const wantChars = type.includes("chars");
        while (this.element.firstChild) this.element.removeChild(this.element.firstChild);

        const rawLines = wantLines ? this.originalText.split(/\r?\n/) : [this.originalText];
        for (let li = 0; li < rawLines.length; li++) {
            const lineContainer = wantLines ? document.createElement("div") : this.element;
            if (wantLines) {
                lineContainer.style.display = "block";
                this.lines.push(lineContainer);
                this.element.appendChild(lineContainer);
            }
            const words = rawLines[li].split(/(\s+)/);
            for (const token of words) {
                if (!token) continue;
                if (/^\s+$/.test(token)) {
                    lineContainer.appendChild(document.createTextNode(token));
                    continue;
                }
                const wordSpan = wantWords ? document.createElement("span") : null;
                if (wordSpan) {
                    wordSpan.style.display = "inline-block";
                    this.words.push(wordSpan);
                }
                if (wantChars) {
                    for (const ch of Array.from(token)) {
                        const cs = document.createElement("span");
                        cs.style.display = "inline-block";
                        cs.textContent = ch;
                        this.chars.push(cs);
                        (wordSpan || lineContainer).appendChild(cs);
                    }
                } else if (wordSpan) {
                    wordSpan.textContent = token;
                } else {
                    lineContainer.appendChild(document.createTextNode(token));
                }
                if (wordSpan) lineContainer.appendChild(wordSpan);
            }
        }
    }

    revert() {
        if (this.element) this.element.textContent = this.originalText;
        this.chars = [];
        this.words = [];
        this.lines = [];
    }
}

// ============================================================================
// 9. PhysicsProps, CustomBounce, CustomWiggle, ExpoScaleEase, Pixi/Easel/CSSRule/MotionPathHelper/GSDevTools
// ============================================================================
export class PhysicsPropsPlugin {
    constructor(gsap) { this._gsap = gsap; }
    eval(start, velocity, acceleration, friction, t) {
        return this._gsap._w.wasm_physics_prop_eval(start, velocity, acceleration, friction, t);
    }
}

export class CustomEase {
    constructor(gsap) {
        if (!gsap || typeof gsap.registerEase !== "function") {
            throw new TypeError("CustomEase requires a valid GSAP-C instance");
        }
        this._gsap = gsap;
        this._paths = new Map();
    }
    create(id, data) {
        if (typeof id !== "string" || !id.trim() || !isSafeKey(id.trim())) {
            throw new Error("CustomEase: invalid ease id");
        }
        const key = id.trim();
        const easeId = this._gsap.registerEase(key, data);
        if (!easeId) {
            throw new Error(`CustomEase: failed to compile ease "${key}"`);
        }
        const createdGen = this._gsap._resetGen | 0;
        if (typeof data === "string") {
            this._paths.set(key, { svg: data, gen: createdGen });
        } else {
            this._paths.delete(key);
        }
        const gsapRef = this._gsap;
        const paths = this._paths;
        const fn = (p) => {
            if ((gsapRef._resetGen | 0) !== createdGen) return p;
            return gsapRef._w.wasm_ease_eval(easeId, p, 0, 0);
        };
        fn._gsapEaseId = easeId;
        fn._gsapP1 = 0;
        fn._gsapP2 = 0;
        fn._gsapOwner = gsapRef;
        fn._gsapResetGen = createdGen;
        fn.id = key;
        fn.getSVGData = () => {
            if ((gsapRef._resetGen | 0) !== createdGen) return "";
            const entry = paths.get(key);
            return entry && entry.gen === createdGen ? entry.svg : "";
        };
        return fn;
    }
    getSVGData(id) {
        if (typeof id !== "string") return "";
        const entry = this._paths.get(id.trim());
        return entry && entry.gen === (this._gsap._resetGen | 0) ? entry.svg : "";
    }
    static create(id, data) {
        if (!CustomEase._defaultInstance) {
            throw new Error("CustomEase: no default GSAP-C instance registered; use gsap.customEase.create()");
        }
        return CustomEase._defaultInstance.create(id, data);
    }
    static getSVGData(id) {
        return CustomEase._defaultInstance ? CustomEase._defaultInstance.getSVGData(id) : "";
    }
}
CustomEase._defaultInstance = null;

export class CustomBounce {
    constructor(gsap) { this._gsap = gsap; }
    create(strength = 0.7, squash = 2.0) {
        const w = this._gsap._w;
        const ease = (p) => w.wasm_ease_custom_bounce(strength, p);
        ease._gsapEaseId = EASE_CUSTOM_BOUNCE;
        ease._gsapP1 = strength;
        ease._gsapP2 = 0;

        const squashEase = (p) => w.wasm_ease_custom_bounce_squash(strength, squash, p);
        squashEase._gsapEaseId = EASE_CUSTOM_BOUNCE_SQUASH;
        squashEase._gsapP1 = strength;
        squashEase._gsapP2 = squash;

        return { ease, squashEase };
    }
}

const WIGGLE_TYPE_MAP = Object.assign(Object.create(null), {
    easeOut: 0,
    easeInOut: 1,
    anticipate: 2,
    uniform: 3,
});

export class CustomWiggle {
    constructor(gsap) { this._gsap = gsap; }
    create(wiggles = 10, type = "easeOut") {
        const w = this._gsap._w;
        const tid = (typeof type === "string" && Object.hasOwn(WIGGLE_TYPE_MAP, type)) ? WIGGLE_TYPE_MAP[type] : 0;
        const fn = (p) => w.wasm_ease_custom_wiggle(wiggles, tid, p);
        fn._gsapEaseId = EASE_CUSTOM_WIGGLE;
        fn._gsapP1 = wiggles;
        fn._gsapP2 = tid;
        return fn;
    }
}

export class ExpoScaleEase {
    constructor(gsap) {
        if (!gsap || !gsap._w) throw new TypeError("ExpoScaleEase requires a valid GSAP-C instance");
        this._gsap = gsap;
    }
    config(startScale = 1, endScale = 2, ease = null) {
        const s = Number.isFinite(+startScale) && +startScale > 0 ? +startScale : 1;
        const e = Number.isFinite(+endScale) && +endScale > 0 ? +endScale : 2;
        const w = this._gsap._w;
        if (!ease) {
            const fn = (p) => w.wasm_ease_expo_scale(s, e, p);
            fn._gsapEaseId = EASE_EXPO_SCALE;
            fn._gsapP1 = s;
            fn._gsapP2 = e;
            return fn;
        }
        const sub = typeof ease === "function" ? ease : this._gsap.parseEase(ease);
        return (p) => w.wasm_ease_expo_scale(s, e, sub(p));
    }
    static config(startScale = 1, endScale = 2, ease = null) {
        if (!ExpoScaleEase._defaultInstance) {
            throw new Error("ExpoScaleEase: no default GSAP-C instance registered; use gsap.expoScale.config()");
        }
        return ExpoScaleEase._defaultInstance.config(startScale, endScale, ease);
    }
}
ExpoScaleEase._defaultInstance = null;

export class SlowMo {
    constructor(gsap) {
        if (!gsap || !gsap._w) throw new TypeError("SlowMo requires a valid GSAP-C instance");
        this._gsap = gsap;
    }
    config(linearRatio = 0.7, power = 0.7, yoyoMode = false) {
        const lr = Number.isFinite(+linearRatio) ? Math.max(0, Math.min(1, +linearRatio)) : 0.7;
        const pw = lr >= 1 ? 0 : (Number.isFinite(+power) ? Math.max(0, +power) : 0.7);
        const yoyo = !!yoyoMode;
        const w = this._gsap._w;
        const easeId = yoyo ? EASE_SLOW_YOYO : EASE_SLOW;
        const fn = (p) => w.wasm_ease_eval(easeId, p, lr, pw);
        fn._gsapEaseId = easeId;
        fn._gsapP1 = lr;
        fn._gsapP2 = pw;
        return fn;
    }
    static config(linearRatio = 0.7, power = 0.7, yoyoMode = false) {
        if (!SlowMo._defaultInstance) {
            throw new Error("SlowMo: no default GSAP-C instance registered; use gsap.slowMo.config()");
        }
        return SlowMo._defaultInstance.config(linearRatio, power, yoyoMode);
    }
}
SlowMo._defaultInstance = null;

export class SteppedEase {
    constructor(gsap) {
        if (!gsap || !gsap._w) throw new TypeError("SteppedEase requires a valid GSAP-C instance");
        this._gsap = gsap;
    }
    config(steps = 1, immediateStart = false) {
        const n = Number.isFinite(+steps) && +steps >= 1 ? Math.floor(+steps) : 1;
        const imm = immediateStart ? 1 : 0;
        const w = this._gsap._w;
        const fn = (p) => w.wasm_ease_eval(EASE_STEPS, p, n, imm);
        fn._gsapEaseId = EASE_STEPS;
        fn._gsapP1 = n;
        fn._gsapP2 = imm;
        return fn;
    }
    static config(steps = 1, immediateStart = false) {
        if (!SteppedEase._defaultInstance) {
            throw new Error("SteppedEase: no default GSAP-C instance registered; use gsap.steppedEase.config()");
        }
        return SteppedEase._defaultInstance.config(steps, immediateStart);
    }
}
SteppedEase._defaultInstance = null;

export class RoughEase {
    constructor(gsap) {
        if (!gsap || !gsap._w) throw new TypeError("RoughEase requires a valid GSAP-C instance");
        this._gsap = gsap;
    }
    config(vars = {}) {
        const cfg = (vars && typeof vars === "object") ? vars : {};
        const strength = Number.isFinite(+cfg.strength) && +cfg.strength >= 0 ? +cfg.strength : 1;
        const rawPts = Number.isFinite(+cfg.points) && +cfg.points >= 1 ? Math.floor(+cfg.points) : 20;
        const points = Math.max(2, Math.min(2000, rawPts));
        const taper = typeof cfg.taper === "string" ? cfg.taper : "none";
        const clamp = !!cfg.clamp;
        const hasTemplate = cfg.template !== undefined && cfg.template !== null && cfg.template !== "none" && cfg.template !== "linear";
        const randomize = cfg.randomize !== undefined ? !!cfg.randomize : true;
        const w = this._gsap._w;

        // Zero-strength without template is pure linear ease (avoid C p1>0 default override!)
        if (strength === 0 && !hasTemplate) {
            const fn = (p) => (!Number.isFinite(p) || p <= 0 ? 0 : (p >= 1 ? 1 : p));
            fn._gsapEaseId = 0;
            fn._gsapP1 = 0;
            fn._gsapP2 = 0;
            return fn;
        }

        // Native zero-overhead WASM kernel path when default template/taper/clamp are used
        if (!hasTemplate && taper === "none" && !clamp && randomize) {
            const fn = (p) => w.wasm_ease_eval(EASE_ROUGH, p, strength, points);
            fn._gsapEaseId = EASE_ROUGH;
            fn._gsapP1 = strength;
            fn._gsapP2 = points;
            return fn;
        }

        // Full RoughEase curve composition (template + taper + clamp + optional deterministic alternating jitter)
        const tmplFn = hasTemplate
            ? (typeof cfg.template === "function" ? cfg.template : this._gsap.parseEase(cfg.template))
            : (p) => p;
        const xs = new Float64Array(points + 1);
        const ys = new Float64Array(points + 1);
        let seed = ((points * 2654435761) ^ Math.round(strength * 1000)) >>> 0;
        const nextRand = () => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 4294967296;
        };
        xs[0] = 0; ys[0] = 0;
        xs[points] = 1; ys[points] = 1;
        const amp = strength * 0.4;
        for (let i = 1; i < points; i++) {
            const baseX = i / points;
            const jitterX = randomize ? (nextRand() - 0.5) * (0.6 / points) : 0;
            const x = Math.max(xs[i - 1] + 1e-6, Math.min(1 - (points - i) * 1e-6, baseX + jitterX));
            let env = 1;
            if (taper === "in") env = x;
            else if (taper === "out") env = 1 - x;
            else if (taper === "both") env = x < 0.5 ? x * 2 : (1 - x) * 2;
            const delta = randomize ? (nextRand() - 0.5) * 2 * amp * env : ((i & 1) ? amp * env : -amp * env);
            let y = tmplFn(x) + delta;
            if (clamp) y = Math.max(0, Math.min(1, y));
            xs[i] = x;
            ys[i] = y;
        }
        return (p) => {
            if (!Number.isFinite(p) || p <= 0) return 0;
            if (p >= 1) return 1;
            let lo = 0, hi = points;
            while (lo + 1 < hi) {
                const mid = (lo + hi) >> 1;
                if (xs[mid] <= p) lo = mid;
                else hi = mid;
            }
            const span = xs[hi] - xs[lo];
            const t = span > 1e-12 ? (p - xs[lo]) / span : 0;
            return ys[lo] + (ys[hi] - ys[lo]) * t;
        };
    }
    static config(vars = {}) {
        if (!RoughEase._defaultInstance) {
            throw new Error("RoughEase: no default GSAP-C instance registered; use gsap.roughEase.config()");
        }
        return RoughEase._defaultInstance.config(vars);
    }
}
RoughEase._defaultInstance = null;

export class PixiPlugin {
    constructor(gsap) { this._gsap = gsap; }
    to(displayObj, vars = {}) {
        const proxy = {
            x: displayObj.x || 0,
            y: displayObj.y || 0,
            scaleX: displayObj.scale ? displayObj.scale.x : 1,
            scaleY: displayObj.scale ? displayObj.scale.y : 1,
            rotation: displayObj.rotation || 0,
            opacity: displayObj.alpha ?? 1,
        };
        const targetVars = { ...vars };
        if (vars.alpha !== undefined) targetVars.opacity = vars.alpha;
        return this._gsap.to(proxy, {
            ...targetVars,
            onUpdate: () => {
                displayObj.x = proxy.x;
                displayObj.y = proxy.y;
                if (displayObj.scale) { displayObj.scale.x = proxy.scaleX; displayObj.scale.y = proxy.scaleY; }
                displayObj.rotation = proxy.rotation;
                displayObj.alpha = proxy.opacity;
                if (vars.onUpdate) vars.onUpdate();
            },
        });
    }
}

export class EaselPlugin {
    constructor(gsap) { this._gsap = gsap; }
    to(displayObj, vars = {}) {
        const proxy = {
            x: displayObj.x || 0, y: displayObj.y || 0,
            scaleX: displayObj.scaleX ?? 1, scaleY: displayObj.scaleY ?? 1,
            rotation: displayObj.rotation || 0, opacity: displayObj.alpha ?? 1,
        };
        const targetVars = { ...vars };
        if (vars.alpha !== undefined) targetVars.opacity = vars.alpha;
        return this._gsap.to(proxy, {
            ...targetVars,
            onUpdate: () => {
                displayObj.x = proxy.x; displayObj.y = proxy.y;
                displayObj.scaleX = proxy.scaleX; displayObj.scaleY = proxy.scaleY;
                displayObj.rotation = proxy.rotation; displayObj.alpha = proxy.opacity;
                if (vars.onUpdate) vars.onUpdate();
            },
        });
    }
}

export class CSSRulePlugin {
    static getRule(selectorText) {
        if (typeof document === "undefined" || !document.styleSheets) return null;
        for (const sheet of document.styleSheets) {
            let rules;
            try { rules = sheet.cssRules; } catch { continue; }
            for (const rule of rules) {
                if (rule.selectorText === selectorText) return rule.style || rule;
            }
        }
        return null;
    }
}

export class MotionPathHelper {
    static samplePoints(gsap, pathId, samples = 32) {
        gsap._ensureViews();
        const w = gsap._w;
        const pts = [];
        const ext = new Float64Array(gsap._memory.buffer, w.wasm_ext_scratch_ptr(), 3);
        const n = Math.max(1, samples | 0);
        for (let i = 0; i <= n; i++) {
            const p = i / n;
            w.wasm_motionpath_eval(pathId, p);
            pts.push({ progress: p, x: ext[0], y: ext[1], angle: ext[2] });
        }
        return pts;
    }

    /**
     * Parse cubic Bezier SVG path ("M x,y C x1,y1 x2,y2 x,y ...") into editable segments.
     */
    static parseCubicPath(d) {
        const tokens = String(d || "").match(/[MLCQZmlcqz]|-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) || [];
        const segs = [];
        let closed = false;
        let i = 0;
        let cx = 0, cy = 0, sx = 0, sy = 0;
        const num = () => {
            const v = parseFloat(tokens[i++]);
            return Number.isFinite(v) ? v : 0;
        };
        while (i < tokens.length) {
            const cmd = tokens[i++];
            if (cmd === "M" || cmd === "m") {
                const nx = cmd === "m" ? cx + num() : num();
                const ny = cmd === "m" ? cy + num() : num();
                cx = sx = nx; cy = sy = ny;
            } else if (cmd === "C" || cmd === "c") {
                while (i < tokens.length && !/[A-Za-z]/.test(tokens[i])) {
                    const rel = cmd === "c";
                    const x1 = rel ? cx + num() : num();
                    const y1 = rel ? cy + num() : num();
                    const x2 = rel ? cx + num() : num();
                    const y2 = rel ? cy + num() : num();
                    const x3 = rel ? cx + num() : num();
                    const y3 = rel ? cy + num() : num();
                    segs.push({ x0: cx, y0: cy, x1, y1, x2, y2, x3, y3 });
                    cx = x3; cy = y3;
                }
            } else if (cmd === "Q" || cmd === "q") {
                while (i < tokens.length && !/[A-Za-z]/.test(tokens[i])) {
                    const rel = cmd === "q";
                    const qx = rel ? cx + num() : num();
                    const qy = rel ? cy + num() : num();
                    const x3 = rel ? cx + num() : num();
                    const y3 = rel ? cy + num() : num();
                    segs.push({
                        x0: cx, y0: cy,
                        x1: cx + (2 / 3) * (qx - cx), y1: cy + (2 / 3) * (qy - cy),
                        x2: x3 + (2 / 3) * (qx - x3), y2: y3 + (2 / 3) * (qy - y3),
                        x3, y3,
                    });
                    cx = x3; cy = y3;
                }
            } else if (cmd === "L" || cmd === "l") {
                while (i < tokens.length && !/[A-Za-z]/.test(tokens[i])) {
                    const rel = cmd === "l";
                    const x3 = rel ? cx + num() : num();
                    const y3 = rel ? cy + num() : num();
                    segs.push({
                        x0: cx, y0: cy,
                        x1: cx + (x3 - cx) / 3, y1: cy + (y3 - cy) / 3,
                        x2: cx + (2 * (x3 - cx)) / 3, y2: cy + (2 * (y3 - cy)) / 3,
                        x3, y3,
                    });
                    cx = x3; cy = y3;
                }
            } else if (cmd === "Z" || cmd === "z") {
                closed = true;
                cx = sx; cy = sy;
            }
        }
        return { segs, closed };
    }

    static formatCubicPath(segs, closed = false) {
        if (!segs || segs.length === 0) return "";
        const f = (n) => Math.round(n * 10) / 10;
        let out = `M ${f(segs[0].x0)},${f(segs[0].y0)}`;
        for (let i = 0; i < segs.length; i++) {
            const s = segs[i];
            out += ` C ${f(s.x1)},${f(s.y1)} ${f(s.x2)},${f(s.y2)} ${f(s.x3)},${f(s.y3)}`;
        }
        if (closed) out += " Z";
        return out;
    }

    /**
     * Interactive zero-innerHTML SVG Bezier Path Editor (MIT open-source alternative to Club GSAP MotionPathHelper.editPath).
     * Drag anchor points or cubic control handles directly in the SVG; invokes `onUpdate(d, segs)` live.
     */
    static editPath(pathOrSelector, options = {}) {
        const pathEl = (typeof pathOrSelector === "string" && typeof document !== "undefined")
            ? document.querySelector(pathOrSelector)
            : pathOrSelector;
        if (!pathEl) {
            return { getPath: () => "", setPath() {}, refresh() {}, kill() {} };
        }
        let parsed = MotionPathHelper.parseCubicPath(pathEl.getAttribute ? pathEl.getAttribute("d") : (pathEl.d || ""));
        const svg = pathEl.ownerSVGElement || (pathEl.closest ? pathEl.closest("svg") : null);
        const onUpdate = typeof options.onUpdate === "function" ? options.onUpdate : null;
        const anchorColor = options.anchorColor || "#18e299";
        const handleColor = options.handleColor || "#38bdf8";
        const lineColor = options.lineColor || "rgba(56, 189, 248, 0.55)";
        const handleRadius = options.handleRadius || 5.5;
        const anchorRadius = options.anchorRadius || 7;
        const NS = "http://www.w3.org/2000/svg";

        let overlay = null;
        let dragState = null;

        const toSvgCoords = (ev) => {
            if (!svg) return { x: ev.clientX || 0, y: ev.clientY || 0 };
            if (typeof svg.getScreenCTM === "function") {
                const ctm = svg.getScreenCTM();
                if (ctm) {
                    const inv = ctm.inverse();
                    return {
                        x: inv.a * ev.clientX + inv.c * ev.clientY + inv.e,
                        y: inv.b * ev.clientX + inv.d * ev.clientY + inv.f,
                    };
                }
            }
            const rect = svg.getBoundingClientRect ? svg.getBoundingClientRect() : { left: 0, top: 0 };
            return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
        };

        const emitPath = () => {
            const d = MotionPathHelper.formatCubicPath(parsed.segs, parsed.closed);
            if (typeof pathEl.setAttribute === "function") pathEl.setAttribute("d", d);
            else pathEl.d = d;
            if (onUpdate) onUpdate(d, parsed.segs);
            return d;
        };

        const renderOverlay = () => {
            if (!svg || typeof document === "undefined" || typeof document.createElementNS !== "function") return;
            if (!overlay) {
                overlay = document.createElementNS(NS, "g");
                overlay.setAttribute("data-gsap-c-editor", "1");
                svg.appendChild(overlay);
            }
            while (overlay.firstChild) overlay.removeChild(overlay.firstChild);

            const makeLine = (x1, y1, x2, y2) => {
                const ln = document.createElementNS(NS, "line");
                ln.setAttribute("x1", String(x1));
                ln.setAttribute("y1", String(y1));
                ln.setAttribute("x2", String(x2));
                ln.setAttribute("y2", String(y2));
                ln.setAttribute("stroke", lineColor);
                ln.setAttribute("stroke-width", "1.4");
                ln.setAttribute("stroke-dasharray", "3 3");
                overlay.appendChild(ln);
            };

            const makeDot = (cx, cy, r, fill, stroke, kind, segIdx) => {
                const c = document.createElementNS(NS, "circle");
                c.setAttribute("cx", String(cx));
                c.setAttribute("cy", String(cy));
                c.setAttribute("r", String(r));
                c.setAttribute("fill", fill);
                c.setAttribute("stroke", stroke);
                c.setAttribute("stroke-width", "2");
                c.style.cursor = "grab";
                c.addEventListener("pointerdown", (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    dragState = { kind, segIdx };
                    if (c.setPointerCapture && ev.pointerId !== undefined) {
                        try { c.setPointerCapture(ev.pointerId); } catch {}
                    }
                });
                overlay.appendChild(c);
            };

            for (let i = 0; i < parsed.segs.length; i++) {
                const s = parsed.segs[i];
                makeLine(s.x0, s.y0, s.x1, s.y1);
                makeLine(s.x3, s.y3, s.x2, s.y2);
            }
            for (let i = 0; i < parsed.segs.length; i++) {
                const s = parsed.segs[i];
                makeDot(s.x1, s.y1, handleRadius, "#0f172a", handleColor, "cp1", i);
                makeDot(s.x2, s.y2, handleRadius, "#0f172a", handleColor, "cp2", i);
                if (i === 0) {
                    makeDot(s.x0, s.y0, anchorRadius, anchorColor, "#0a0a0a", "start", 0);
                }
                makeDot(s.x3, s.y3, anchorRadius, anchorColor, "#0a0a0a", "end", i);
            }
        };

        const onPointerMove = (ev) => {
            if (!dragState) return;
            const pt = toSvgCoords(ev);
            const { kind, segIdx } = dragState;
            const s = parsed.segs[segIdx];
            if (!s) return;
            if (kind === "cp1") {
                s.x1 = pt.x; s.y1 = pt.y;
            } else if (kind === "cp2") {
                s.x2 = pt.x; s.y2 = pt.y;
            } else if (kind === "start") {
                const dx = pt.x - s.x0, dy = pt.y - s.y0;
                s.x0 = pt.x; s.y0 = pt.y;
                s.x1 += dx; s.y1 += dy;
            } else if (kind === "end") {
                const dx = pt.x - s.x3, dy = pt.y - s.y3;
                s.x3 = pt.x; s.y3 = pt.y;
                s.x2 += dx; s.y2 += dy;
                const next = parsed.segs[segIdx + 1];
                if (next) {
                    next.x0 = pt.x; next.y0 = pt.y;
                    next.x1 += dx; next.y1 += dy;
                }
            }
            emitPath();
            renderOverlay();
        };

        const onPointerUp = () => { dragState = null; };

        if (typeof window !== "undefined") {
            window.addEventListener("pointermove", onPointerMove);
            window.addEventListener("pointerup", onPointerUp);
        }
        renderOverlay();

        return {
            getPath: () => MotionPathHelper.formatCubicPath(parsed.segs, parsed.closed),
            setPath(newD) {
                parsed = MotionPathHelper.parseCubicPath(newD);
                emitPath();
                renderOverlay();
            },
            getSegments: () => parsed.segs,
            refresh: renderOverlay,
            kill() {
                if (typeof window !== "undefined") {
                    window.removeEventListener("pointermove", onPointerMove);
                    window.removeEventListener("pointerup", onPointerUp);
                }
                if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
                overlay = null;
            },
        };
    }
}

export class GSDevTools {
    static create(timelineOrConfig, container) {
        const isConfig = timelineOrConfig && typeof timelineOrConfig === "object" && typeof timelineOrConfig.pause !== "function";
        const timeline = isConfig ? timelineOrConfig.animation : timelineOrConfig;
        const host = isConfig ? timelineOrConfig.container : container;
        if (typeof document === "undefined") return { kill() {} };
        const bar = document.createElement("div");
        bar.style.cssText = "position:fixed;bottom:12px;left:12px;right:12px;background:#111827;color:#f8fafc;padding:8px 12px;border-radius:8px;display:flex;gap:10px;align-items:center;z-index:99999;font-family:monospace;font-size:12px;";
        const btn = document.createElement("button");
        btn.textContent = "Play / Pause";
        let paused = false;
        btn.addEventListener("click", () => {
            if (!timeline) return;
            paused = !paused;
            paused ? timeline.pause() : timeline.play();
        });
        const slider = document.createElement("input");
        slider.type = "range"; slider.min = "0"; slider.max = "1000"; slider.value = "0"; slider.style.flex = "1";
        slider.addEventListener("input", () => {
            if (timeline) timeline.progress(Number(slider.value) / 1000);
        });
        bar.appendChild(btn);
        bar.appendChild(slider);
        (host || document.body).appendChild(bar);
        return { kill() { bar.remove(); } };
    }
}

// ============================================================================
// 10. CodePlugin (Zero-innerHTML O(N) Syntax Highlighting & Animated Code Reveal)
// ============================================================================
const CODE_KEYWORDS = Object.assign(Object.create(null), {
    js: Object.assign(Object.create(null), {
        import: 1, export: 1, from: 1, default: 1, const: 1, let: 1, var: 1, function: 1,
        return: 1, async: 1, await: 1, if: 1, else: 1, for: 1, while: 1, of: 1, in: 1,
        new: 1, try: 1, catch: 1, finally: 1, throw: 1, class: 1, extends: 1, true: 1,
        false: 1, null: 1, undefined: 1, this: 1, typeof: 1, switch: 1, case: 1, break: 1,
    }),
    c: Object.assign(Object.create(null), {
        int: 1, double: 1, float: 1, void: 1, char: 1, const: 1, static: 1, inline: 1,
        struct: 1, typedef: 1, enum: 1, return: 1, if: 1, else: 1, for: 1, while: 1,
        switch: 1, case: 1, break: 1, continue: 1, sizeof: 1, uint32_t: 1, int32_t: 1,
        uint64_t: 1, size_t: 1, bool: 1, true: 1, false: 1, NULL: 1,
    }),
    bash: Object.assign(Object.create(null), {
        node: 1, make: 1, git: 1, clang: 1, echo: 1, export: 1, set: 1, for: 1, do: 1,
        done: 1, if: 1, then: 1, fi: 1, python3: 1, npx: 1, npm: 1,
    }),
    json: Object.assign(Object.create(null), { true: 1, false: 1, null: 1 }),
});

function normalizeCodeLang(lang) {
    const l = String(lang || "js").toLowerCase();
    if (l === "ts" || l === "mjs" || l === "javascript" || l === "typescript") return "js";
    if (l === "c" || l === "c11" || l === "cpp" || l === "h") return "c";
    if (l === "sh" || l === "shell" || l === "zsh" || l === "bash") return "bash";
    if (l === "json") return "json";
    return "js";
}

function isIdentStart(ch) {
    const c = ch.charCodeAt(0);
    return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
}

function isIdentPart(ch) {
    const c = ch.charCodeAt(0);
    return isIdentStart(ch) || (c >= 48 && c <= 57);
}

function isDigit(ch) {
    const c = ch.charCodeAt(0);
    return c >= 48 && c <= 57;
}

export class CodePlugin {
    constructor(gsap) {
        this._gsap = gsap;
    }

    /**
     * Linear-time O(N) tokenizer returning an array of lines, each an array of { type, value }.
     * Safe against ReDoS and zero innerHTML.
     */
    static tokenize(source, lang = "js") {
        const text = String(source ?? "").replace(/\r\n/g, "\n");
        const mode = normalizeCodeLang(lang);
        const kw = CODE_KEYWORDS[mode] || CODE_KEYWORDS.js;
        const lines = [];
        let cur = [];
        let i = 0;
        const n = text.length;

        const push = (type, value) => {
            if (!value) return;
            if (cur.length > 0 && cur[cur.length - 1].type === type) {
                cur[cur.length - 1].value += value;
            } else {
                cur.push({ type, value });
            }
        };

        while (i < n) {
            const ch = text[i];
            if (ch === "\n") {
                lines.push(cur);
                cur = [];
                i++;
                continue;
            }
            // Line comments: // (js/c) or # (bash/c preprocessor)
            if ((mode === "js" || mode === "c") && ch === "/" && text[i + 1] === "/") {
                let end = i + 2;
                while (end < n && text[end] !== "\n") end++;
                push("comment", text.slice(i, end));
                i = end;
                continue;
            }
            if (mode === "bash" && ch === "#") {
                let end = i + 1;
                while (end < n && text[end] !== "\n") end++;
                push("comment", text.slice(i, end));
                i = end;
                continue;
            }
            if (mode === "c" && ch === "#") {
                let end = i + 1;
                while (end < n && isIdentPart(text[end])) end++;
                push("keyword", text.slice(i, end));
                i = end;
                continue;
            }
            // Block comments /* ... */
            if ((mode === "js" || mode === "c") && ch === "/" && text[i + 1] === "*") {
                let end = i + 2;
                while (end < n) {
                    if (text[end] === "\n") {
                        push("comment", text.slice(i, end));
                        lines.push(cur);
                        cur = [];
                        i = end + 1;
                        end = i;
                        continue;
                    }
                    if (text[end] === "*" && text[end + 1] === "/") {
                        end += 2;
                        break;
                    }
                    end++;
                }
                push("comment", text.slice(i, end));
                i = end;
                continue;
            }
            // Strings ('...', "...", `...`)
            if (ch === '"' || ch === "'" || (mode === "js" && ch === "`")) {
                const quote = ch;
                let end = i + 1;
                while (end < n && text[end] !== "\n") {
                    if (text[end] === "\\" && end + 1 < n) { end += 2; continue; }
                    if (text[end] === quote) { end++; break; }
                    end++;
                }
                const strVal = text.slice(i, end);
                if (mode === "json") {
                    let look = end;
                    while (look < n && text[look] === " ") look++;
                    push(text[look] === ":" ? "prop" : "string", strVal);
                } else {
                    push("string", strVal);
                }
                i = end;
                continue;
            }
            // Numbers
            if (isDigit(ch) || (ch === "-" && isDigit(text[i + 1] || "") && (i === 0 || !isIdentPart(text[i - 1])))) {
                let end = i + 1;
                while (end < n && (isDigit(text[end]) || text[end] === "." || text[end] === "_" || text[end] === "x" || text[end] === "e" || text[end] === "E")) {
                    end++;
                }
                push("number", text.slice(i, end));
                i = end;
                continue;
            }
            // Identifiers / keywords / function calls
            if (isIdentStart(ch)) {
                let end = i + 1;
                while (end < n && isIdentPart(text[end])) end++;
                const word = text.slice(i, end);
                if (Object.hasOwn(kw, word)) {
                    push("keyword", word);
                } else {
                    let look = end;
                    while (look < n && text[look] === " ") look++;
                    push(text[look] === "(" ? "fn" : "plain", word);
                }
                i = end;
                continue;
            }
            // Punctuation & operators
            if ("{}[]().,;:+-*/=<>!&|?:".includes(ch)) {
                push("punct", ch);
                i++;
                continue;
            }
            push("plain", ch);
            i++;
        }
        lines.push(cur);
        return lines;
    }

    /**
     * Render syntax-highlighted code into a DOM element (zero innerHTML) or mock textContent object.
     */
    highlight(el, source, {
        lang = "js",
        lineNumbers = false,
        highlightLines = [],
        dimOpacity = 0.38,
        maxChars = Infinity,
        showCursor = false,
    } = {}) {
        const tokenized = CodePlugin.tokenize(source, lang);
        const focusSet = new Set(Array.isArray(highlightLines) ? highlightLines : []);
        const hasFocus = focusSet.size > 0;

        // Headless / Node.js fallback (plain object with textContent)
        if (!el || typeof document === "undefined" || typeof el.appendChild !== "function") {
            let flat = String(source ?? "");
            if (Number.isFinite(maxChars)) flat = flat.slice(0, Math.max(0, maxChars | 0));
            if (el && "textContent" in el) el.textContent = flat;
            return { lineCount: tokenized.length, revealedChars: flat.length };
        }

        while (el.firstChild) el.removeChild(el.firstChild);
        const frag = document.createDocumentFragment();
        const padDigits = String(tokenized.length).length;
        let remaining = Number.isFinite(maxChars) ? Math.max(0, maxChars | 0) : Infinity;
        let cursorPlaced = false;

        for (let li = 0; li < tokenized.length; li++) {
            if (remaining <= 0 && li > 0) break;
            const lineNum = li + 1;
            const isFocused = !hasFocus || focusSet.has(lineNum);

            const row = document.createElement("span");
            row.className = "gsap-code-line" + (hasFocus && isFocused ? " is-highlighted" : "");
            row.dataset.line = String(lineNum);
            if (hasFocus && !isFocused) row.style.opacity = String(dimOpacity);

            if (lineNumbers) {
                const ln = document.createElement("span");
                ln.className = "gsap-tok-ln";
                ln.textContent = String(lineNum).padStart(padDigits, " ") + "  ";
                row.appendChild(ln);
            }

            const tokens = tokenized[li];
            for (const tok of tokens) {
                if (remaining <= 0) break;
                const slice = tok.value.length <= remaining ? tok.value : tok.value.slice(0, remaining);
                remaining -= slice.length;
                if (!slice) continue;
                const sp = document.createElement("span");
                sp.className = `gsap-tok-${tok.type}`;
                sp.textContent = slice;
                row.appendChild(sp);
            }

            if (showCursor && !cursorPlaced && remaining <= 0) {
                const curEl = document.createElement("span");
                curEl.className = "gsap-code-cursor";
                curEl.textContent = "▍";
                row.appendChild(curEl);
                cursorPlaced = true;
            }

            if (li < tokenized.length - 1) {
                row.appendChild(document.createTextNode("\n"));
                if (remaining > 0) remaining -= 1;
            }
            frag.appendChild(row);
        }

        el.appendChild(frag);
        return { lineCount: tokenized.length };
    }

    /**
     * Animate code reveal via GSAP-C WASM tween ("chars" typewriter or "lines" staggered entrance).
     */
    reveal(el, source, {
        lang = "js",
        duration = 1.6,
        ease = "none",
        mode = "chars",
        lineNumbers = true,
        highlightLines = [],
        dimOpacity = 0.38,
        cursor = true,
        stagger = 0.08,
        onUpdate,
        onComplete,
    } = {}) {
        const text = String(source ?? "");
        if (mode === "lines" && el && typeof document !== "undefined" && typeof el.querySelectorAll === "function") {
            this.highlight(el, text, { lang, lineNumbers, highlightLines, dimOpacity });
            const rows = Array.from(el.querySelectorAll(".gsap-code-line"));
            const focusSet = new Set(Array.isArray(highlightLines) ? highlightLines : []);
            const hasFocus = focusSet.size > 0;
            return this._gsap.fromTo(
                rows,
                { x: -16, opacity: 0 },
                {
                    x: 0,
                    opacity: (i) => (hasFocus && !focusSet.has(i + 1) ? dimOpacity : 1),
                    duration: Math.max(0.25, duration * 0.45),
                    ease: ease === "none" ? "power2.out" : ease,
                    stagger,
                    onUpdate,
                    onComplete,
                }
            );
        }

        const total = text.length;
        const driver = { x: 0 };
        let lastCount = -1;
        this.highlight(el, text, { lang, lineNumbers, highlightLines, dimOpacity, maxChars: 0, showCursor: cursor });

        return this._gsap.to(driver, {
            x: total,
            duration,
            ease,
            onUpdate: () => {
                const count = Math.round(driver.x);
                if (count !== lastCount) {
                    lastCount = count;
                    this.highlight(el, text, {
                        lang,
                        lineNumbers,
                        highlightLines,
                        dimOpacity,
                        maxChars: count,
                        showCursor: cursor && count < total,
                    });
                }
                if (onUpdate) onUpdate(count, total);
            },
            onComplete: () => {
                this.highlight(el, text, { lang, lineNumbers, highlightLines, dimOpacity });
                if (onComplete) onComplete();
            },
        });
    }

    /**
     * Smoothly animate focus/dimming across specific 1-indexed lines inside a highlighted block.
     */
    focusLines(el, lines = [], { duration = 0.35, dimOpacity = 0.3 } = {}) {
        if (!el || typeof el.querySelectorAll !== "function") return null;
        const rows = Array.from(el.querySelectorAll(".gsap-code-line"));
        const focusSet = new Set(Array.isArray(lines) ? lines : []);
        const hasFocus = focusSet.size > 0;
        for (const r of rows) {
            const ln = parseInt(r.dataset.line || "0", 10);
            r.classList.toggle("is-highlighted", hasFocus && focusSet.has(ln));
        }
        return this._gsap.to(rows, {
            opacity: (i) => (!hasFocus || focusSet.has(i + 1) ? 1 : dimOpacity),
            duration,
            ease: "power2.out",
            overwrite: "auto",
        });
    }
}

export { ScrollTriggerManager };

