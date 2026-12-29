// GSAP-C High-Speed Complex CSS String, Unit, Color, and Custom-Property (--var) Compiler.
// Pre-compiles start/end CSS strings ONCE into flat Float64Array slots + static literal templates.
// Per-frame evaluation runs with ZERO regexes, ZERO string splits, and ZERO GC churn.

import { clampRgbByte } from "./gsap-verified.js";

const UNSAFE_CSS_VALUE_RE = /(?:expression\s*\(|javascript\s*:|vbscript\s*:|behavior\s*:)/i;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype", "cssText"]);

const r4 = (v) => (Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : 0);
const clampByte = (v) => {
    const n = Number.isFinite(v) ? Math.round(v) : 0;
    return clampRgbByte(n < 0 ? 0 : (n > 255 ? 255 : n));
};
const clampAlpha = (v) => {
    if (!Number.isFinite(v)) return 0;
    return v <= 0 ? 0 : (v >= 1 ? 1 : Math.round(v * 1e4) / 1e4);
};

// Identity defaults for CSS filter functions when animating from empty / "none"
const FILTER_IDENTITY = Object.assign(Object.create(null), {
    brightness: 1,
    contrast: 1,
    saturate: 1,
    opacity: 1,
    blur: 0,
    grayscale: 0,
    sepia: 0,
    invert: 0,
    "hue-rotate": 0,
});

function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360;
    s = Math.max(0, Math.min(100, s)) / 100;
    l = Math.max(0, Math.min(100, l)) / 100;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

/**
 * Normalize #hex, rgb(...), rgba(...), hsl(...), hsla(...), and `transparent` tokens
 * inside any CSS string into canonical `rgba(r,g,b,a)` so every color interpolates smoothly.
 */
export function normalizeCssColors(str) {
    if (typeof str !== "string") return String(str ?? "");
    let out = str;
    // transparent -> rgba(0,0,0,0)
    out = out.replace(/\btransparent\b/gi, "rgba(0,0,0,0)");
    // #rgba / #rrggbbaa / #rgb / #rrggbb
    out = out.replace(/#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})\b/gi, (_, hex) => {
        let r, g, b, a = 1;
        if (hex.length === 3 || hex.length === 4) {
            r = parseInt(hex[0] + hex[0], 16);
            g = parseInt(hex[1] + hex[1], 16);
            b = parseInt(hex[2] + hex[2], 16);
            if (hex.length === 4) a = Math.round((parseInt(hex[3] + hex[3], 16) / 255) * 1e4) / 1e4;
        } else {
            r = parseInt(hex.slice(0, 2), 16);
            g = parseInt(hex.slice(2, 4), 16);
            b = parseInt(hex.slice(4, 6), 16);
            if (hex.length === 8) a = Math.round((parseInt(hex.slice(6, 8), 16) / 255) * 1e4) / 1e4;
        }
        return `rgba(${r},${g},${b},${a})`;
    });
    // rgb(r, g, b) -> rgba(r,g,b,1)
    out = out.replace(/rgb\(\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*\)/gi,
        (_, r, g, b) => `rgba(${r},${g},${b},1)`);
    // rgba(r, g, b, a) -> canonical spacing
    out = out.replace(/rgba\(\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)\s*\)/gi,
        (_, r, g, b, a) => `rgba(${r},${g},${b},${a})`);
    // hsl(...) / hsla(...) -> rgba(r,g,b,a)
    out = out.replace(/hsla?\(\s*(-?\d*\.?\d+)(?:deg)?\s*,\s*(-?\d*\.?\d+)%\s*,\s*(-?\d*\.?\d+)%(?:\s*[,/]\s*(-?\d*\.?\d+)(%?)?)?\s*\)/gi,
        (_, h, s, l, a, aPct) => {
            const [r, g, b] = hslToRgb(+h, +s, +l);
            let av = 1;
            if (a !== undefined) av = aPct === "%" ? (+a) / 100 : +a;
            return `rgba(${r},${g},${b},${clampAlpha(av)})`;
        });
    return out;
}

const NUM_TOKEN_RE = /-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi;

/**
 * Tokenize a normalized CSS string into alternating literal strings and numeric values,
 * tagging RGB byte slots (kind=1) and alpha slots (kind=2) inside `rgba(...)`.
 */
function tokenizeCss(str) {
    const literals = [];
    const nums = [];
    const kinds = [];
    let lastIdx = 0;
    NUM_TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = NUM_TOKEN_RE.exec(str)) !== null) {
        const lit = str.slice(lastIdx, m.index);
        literals.push(lit);
        nums.push(parseFloat(m[0]));
        kinds.push(0);
        lastIdx = m.index + m[0].length;
    }
    literals.push(str.slice(lastIdx));

    // Tag rgba(r,g,b,a) slots so r,g,b clamp to 0..255 ints and a clamps to 0..1
    for (let i = 0; i + 3 < nums.length; i++) {
        if (literals[i].endsWith("rgba(") && literals[i + 1] === "," && literals[i + 2] === "," && literals[i + 3] === ",") {
            kinds[i] = 1;
            kinds[i + 1] = 1;
            kinds[i + 2] = 1;
            kinds[i + 3] = 2;
            i += 3;
        }
    }
    return { literals, nums, kinds };
}

/**
 * Synthesize a smart matching start string when the element has no inline/computed value yet
 * (e.g., `filter: "blur(8px) brightness(1.4)"` starts from `"blur(0px) brightness(1)"`).
 */
function synthesizeStartFromEnd(prop, endNorm, endTok) {
    const low = prop.toLowerCase();
    const isFilter = low === "filter" || low === "backdropfilter" || low === "backdrop-filter";
    const starts = new Float64Array(endTok.nums.length);
    for (let i = 0; i < endTok.nums.length; i++) {
        if (endTok.kinds[i] === 1 || endTok.kinds[i] === 2) {
            starts[i] = 0;
            continue;
        }
        if (isFilter) {
            // Check function name right before '(' in literal
            const lit = endTok.literals[i];
            const fm = /([a-z-]+)\(\s*$/i.exec(lit);
            if (fm && Object.hasOwn(FILTER_IDENTITY, fm[1].toLowerCase())) {
                starts[i] = FILTER_IDENTITY[fm[1].toLowerCase()];
                continue;
            }
        }
        // For calc(100% - 40px) -> keep percentage/base constant if the first term is 100% and prop is width/height?
        // Standard GSAP starts missing values from 0 (or 1 for scale/opacity-like), matching exact numeric count.
        starts[i] = 0;
    }
    return starts;
}

export function readCssProperty(el, prop) {
    if (!el || !el.style) return "";
    const isCustom = prop.startsWith("--");
    let raw = "";
    if (isCustom) {
        if (typeof el.style.getPropertyValue === "function") {
            raw = el.style.getPropertyValue(prop);
        }
        if (!raw && typeof getComputedStyle === "function" && typeof el.nodeType === "number") {
            try { raw = getComputedStyle(el).getPropertyValue(prop); } catch { /* ignore */ }
        }
    } else {
        raw = el.style[prop];
        if ((raw === undefined || raw === "") && typeof getComputedStyle === "function" && typeof el.nodeType === "number") {
            try {
                const cs = getComputedStyle(el);
                raw = cs ? cs[prop] : "";
            } catch { /* ignore */ }
        }
    }
    return typeof raw === "string" ? raw.trim() : (typeof raw === "number" ? String(raw) : "");
}

export function writeCssProperty(el, prop, isCustom, value) {
    if (!el || !el.style) return;
    if (isCustom) {
        if (typeof el.style.setProperty === "function") {
            el.style.setProperty(prop, value);
        } else {
            el.style[prop] = value;
        }
    } else {
        el.style[prop] = value;
    }
}

export function isSafeCssProp(prop) {
    return typeof prop === "string" && prop.length > 0 && prop.length <= 80 && !UNSAFE_KEYS.has(prop);
}

export function isSafeCssValue(val) {
    if (typeof val === "number") return Number.isFinite(val);
    if (typeof val !== "string") return false;
    return val.length <= 2048 && !UNSAFE_CSS_VALUE_RE.test(val);
}

const SPEC_CACHE = new Map();
const SPEC_CACHE_MAX = 64;

/**
 * Compile a single CSS property transition into a flat Float64Array descriptor.
 * Handles relative values ("+=20px", "-=10%"), units (vw/vh/%/em/rem/px), calc(),
 * CSS custom properties (--*), clipPath, filter, boxShadow, gradients, and RGBA/HSLA/Hex colors.
 */
export function compileCssTransition(el, prop, startRaw, endRaw) {
    if (!isSafeCssProp(prop) || !isSafeCssValue(endRaw)) return null;
    const isCustom = prop.startsWith("--");
    let endStr = typeof endRaw === "number" ? String(endRaw) : String(endRaw).trim();
    let startStr = (startRaw !== undefined && startRaw !== null)
        ? (typeof startRaw === "number" ? String(startRaw) : String(startRaw).trim())
        : readCssProperty(el, prop);

    const cacheKey = `${prop}\x00${startStr}\x00${endStr}`;
    let spec = SPEC_CACHE.get(cacheKey);
    if (!spec) {
        // Handle relative "+=20vw" / "-=15%" syntax
        let relSign = 0;
        let cleanEnd = endStr;
        if (cleanEnd.startsWith("+=")) { relSign = 1; cleanEnd = cleanEnd.slice(2).trim(); }
        else if (cleanEnd.startsWith("-=")) { relSign = -1; cleanEnd = cleanEnd.slice(2).trim(); }

        const endNorm = normalizeCssColors(cleanEnd);
        const endTok = tokenizeCss(endNorm);
        const count = endTok.nums.length;

        if (count === 0) {
            spec = {
                kind: 0,
                startStr: startStr || cleanEnd,
                endStr: cleanEnd,
                count: 0,
                lastR: NaN,
                lastVal: "",
            };
        } else {
            const startNorm = (!startStr || startStr === "none" || startStr === "auto")
                ? ""
                : normalizeCssColors(startStr);
            const startTok = startNorm ? tokenizeCss(startNorm) : null;

            let starts;
            if (startTok && startTok.nums.length === count) {
                starts = new Float64Array(startTok.nums);
            } else if (startTok && startTok.nums.length === 1 && count === 1) {
                starts = new Float64Array([startTok.nums[0]]);
            } else {
                starts = synthesizeStartFromEnd(prop, endNorm, endTok);
            }

            const deltas = new Float64Array(count);
            for (let i = 0; i < count; i++) {
                const targetVal = relSign !== 0 ? starts[i] + relSign * endTok.nums[i] : endTok.nums[i];
                deltas[i] = targetVal - starts[i];
            }

            let kind = 3;
            if (count === 1 && endTok.kinds[0] === 0) {
                kind = 1;
            } else if (
                count === 4 &&
                endTok.literals[0] === "rgba(" &&
                endTok.literals[1] === "," &&
                endTok.literals[2] === "," &&
                endTok.literals[3] === "," &&
                endTok.literals[4] === ")"
            ) {
                kind = 2;
            }

            spec = {
                kind,
                count,
                literals: endTok.literals,
                starts,
                deltas,
                kinds: new Uint8Array(endTok.kinds),
                s0: starts[0],
                d0: deltas[0],
                s1: count > 1 ? starts[1] : 0,
                d1: count > 1 ? deltas[1] : 0,
                s2: count > 2 ? starts[2] : 0,
                d2: count > 2 ? deltas[2] : 0,
                s3: count > 3 ? starts[3] : 0,
                d3: count > 3 ? deltas[3] : 0,
                lit0: endTok.literals[0],
                lit1: endTok.literals[1] || "",
                lastR: NaN,
                lastVal: "",
            };
        }
        if (SPEC_CACHE.size >= SPEC_CACHE_MAX) SPEC_CACHE.clear();
        SPEC_CACHE.set(cacheKey, spec);
    }

    return {
        el,
        style: el ? el.style : null,
        prop,
        isCustom,
        spec,
    };
}

/**
 * Evaluate a compiled CSS descriptor at eased progress `r` with zero regexes & minimal allocations.
 */
export function applyCompiledCss(desc, r) {
    const st = desc.style;
    if (!st) return;
    const spec = desc.spec;
    let val;
    if (spec.lastR === r) {
        val = spec.lastVal;
    } else {
        const k = spec.kind;
        if (k === 1) {
            const v = r4(spec.s0 + spec.d0 * r);
            val = spec.lit0.length === 0 && spec.lit1.length === 0
                ? String(v)
                : `${spec.lit0}${v}${spec.lit1}`;
        } else if (k === 2) {
            const cr = clampByte(spec.s0 + spec.d0 * r);
            const cg = clampByte(spec.s1 + spec.d1 * r);
            const cb = clampByte(spec.s2 + spec.d2 * r);
            const ca = clampAlpha(spec.s3 + spec.d3 * r);
            val = ca === 1 ? `rgb(${cr},${cg},${cb})` : `rgba(${cr},${cg},${cb},${ca})`;
        } else if (k === 0) {
            val = r >= 1 ? spec.endStr : spec.startStr;
        } else {
            const lits = spec.literals;
            const starts = spec.starts;
            const deltas = spec.deltas;
            const kinds = spec.kinds;
            const n = spec.count;
            val = lits[0];
            for (let i = 0; i < n; i++) {
                const raw = starts[i] + deltas[i] * r;
                const slotKind = kinds[i];
                if (slotKind === 1) val += clampByte(raw);
                else if (slotKind === 2) val += clampAlpha(raw);
                else val += r4(raw);
                val += lits[i + 1];
            }
        }
        spec.lastR = r;
        spec.lastVal = val;
    }
    if (desc.isCustom) {
        if (typeof st.setProperty === "function") st.setProperty(desc.prop, val);
        else st[desc.prop] = val;
    } else {
        st[desc.prop] = val;
    }
}
