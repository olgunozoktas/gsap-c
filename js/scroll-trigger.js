// Hybrid Responsive ScrollTrigger Adapter backed by GSAP-C WASM ScrollTrigger Core.
// Supports:
//   - endTrigger (separate end element/selector)
//   - Automatic pinSpacer wrapper with responsive reflow on resize / ResizeObserver / refresh()
//   - pinSpacing (true/false), pinType ("fixed" | "transform"), clean AFTER-zone bottom lock
//   - containerAnimation (horizontal / tween-driven nested ScrollTriggers)
//   - Custom scroller containers & horizontal: true
//   - refreshPriority, invalidateOnRefresh, onRefresh, scrub, snap, toggleActions
// All zone transitions, smooth scrub, snap, and pin state delegate to the formally verified
// C/WASM ScrollTrigger kernel (specs/tla/ScrollTrigger.tla).

const TOGGLE_MAP = Object.assign(Object.create(null), {
    none: 0,
    play: 1,
    pause: 2,
    resume: 3,
    reset: 4,
    restart: 5,
    complete: 6,
    reverse: 7,
});

const DEFAULT_OVERLAP_GROUP = Symbol("preventOverlaps");
const WINDOW_PROXY_KEY = Symbol("windowProxy");

function parseToggleActions(str) {
    if (!str) return [1, 0, 0, 0]; // default "play none none none"
    const parts = String(str).trim().split(/\s+/);
    const lookup = (k, def) => (k && Object.hasOwn(TOGGLE_MAP, k) ? TOGGLE_MAP[k] : def);
    return [
        lookup(parts[0], 1),
        lookup(parts[1], 0),
        lookup(parts[2], 0),
        lookup(parts[3], 0),
    ];
}

function parseAnchor(token, size) {
    if (!token || token === "top" || token === "left") return 0;
    if (token === "center") return size * 0.5;
    if (token === "bottom" || token === "right") return size;
    if (token.endsWith("%")) {
        const pct = parseFloat(token);
        return Number.isFinite(pct) ? (pct / 100) * size : 0;
    }
    const n = parseFloat(token);
    return Number.isFinite(n) ? n : 0;
}

function resolveEl(target) {
    if (!target) return null;
    const win = typeof window !== "undefined" ? window : null;
    if (typeof target === "string") {
        if (typeof document === "undefined") return null;
        try { return document.querySelector(target); } catch { return null; }
    }
    if (typeof target === "object" && "current" in target && !target.nodeType && target !== win) {
        return resolveEl(target.current);
    }
    if (Array.isArray(target) || (typeof target === "object" && typeof target.length === "number" && !target.nodeType && target !== win)) {
        return resolveEl(target[0]);
    }
    if (typeof target === "object" && !target.nodeType && target !== win && typeof target[Symbol.iterator] === "function") {
        for (const item of target) {
            const el = resolveEl(item);
            if (el) return el;
        }
        return null;
    }
    return typeof target === "object" ? target : null;
}

function collectTargetList(targets) {
    if (!targets) return [];
    const win = typeof window !== "undefined" ? window : null;
    if (typeof targets === "string") {
        if (typeof document === "undefined") return [];
        try { return Array.from(document.querySelectorAll(targets)); } catch { return []; }
    }
    if (typeof targets === "object" && "current" in targets && !targets.nodeType && targets !== win) {
        return collectTargetList(targets.current);
    }
    if (Array.isArray(targets)) {
        const out = [];
        for (let i = 0; i < targets.length; i++) out.push(...collectTargetList(targets[i]));
        return out;
    }
    if (typeof targets === "object" && typeof targets.length === "number" && !targets.nodeType && targets !== win) {
        const out = [];
        for (let i = 0; i < targets.length; i++) out.push(...collectTargetList(targets[i]));
        return out;
    }
    if (typeof targets === "object" && !targets.nodeType && targets !== win && typeof targets[Symbol.iterator] === "function") {
        const out = [];
        for (const item of targets) out.push(...collectTargetList(item));
        return out;
    }
    return [targets];
}

function computeBoundDetails(spec, triggerOrigin, triggerSize, viewportSize, fallbackStart) {
    if (typeof spec === "function") spec = spec();
    if (typeof spec === "number") {
        const px = Number.isFinite(spec) ? spec : 0;
        return { px, vpOffset: 0, docPos: px };
    }
    const s = String(spec || "top bottom").trim();
    if (s.startsWith("+=")) {
        const raw = s.slice(2).trim();
        let px = fallbackStart;
        if (raw.endsWith("%")) {
            const pct = parseFloat(raw);
            px = fallbackStart + (Number.isFinite(pct) ? (pct / 100) * triggerSize : 0);
        } else {
            const delta = parseFloat(raw);
            px = fallbackStart + (Number.isFinite(delta) ? delta : 0);
        }
        return { px, vpOffset: 0, docPos: px };
    }
    if (s.startsWith("-=")) {
        const raw = s.slice(2).trim();
        let px = fallbackStart;
        if (raw.endsWith("%")) {
            const pct = parseFloat(raw);
            px = fallbackStart - (Number.isFinite(pct) ? (pct / 100) * triggerSize : 0);
        } else {
            const delta = parseFloat(raw);
            px = fallbackStart - (Number.isFinite(delta) ? delta : 0);
        }
        return { px, vpOffset: 0, docPos: px };
    }
    const parts = s.split(/\s+/);
    const elOffset = parseAnchor(parts[0] || "top", triggerSize);
    const vpOffset = parseAnchor(parts[1] || "bottom", viewportSize);
    const docPos = triggerOrigin + elOffset;
    return { px: docPos - vpOffset, vpOffset, docPos };
}

function clamp01(v) {
    if (!Number.isFinite(v)) return 0;
    return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function resolveRichSnapProgress(snapCfg, progress, direction, handle, anim) {
    if (snapCfg == null || snapCfg === false) return progress;
    const isObj = typeof snapCfg === "object" && !Array.isArray(snapCfg);
    const snapTo = isObj ? snapCfg.snapTo : snapCfg;
    const directional = isObj && snapCfg.directional !== undefined ? !!snapCfg.directional : false;

    if (typeof snapTo === "function") {
        const out = snapTo(progress, handle);
        return clamp01(typeof out === "number" ? out : progress);
    }
    if (typeof snapTo === "number" && Number.isFinite(snapTo) && snapTo > 0) {
        const raw = progress / snapTo;
        const step = directional
            ? (direction >= 0 ? Math.ceil(raw - 1e-6) : Math.floor(raw + 1e-6))
            : Math.round(raw);
        return clamp01(step * snapTo);
    }
    if (Array.isArray(snapTo) && snapTo.length > 0) {
        const pts = snapTo.filter((v) => typeof v === "number" && Number.isFinite(v)).slice().sort((a, b) => a - b);
        if (pts.length === 0) return progress;
        if (directional) {
            if (direction >= 0) {
                for (let i = 0; i < pts.length; i++) {
                    if (pts[i] >= progress - 1e-6) return clamp01(pts[i]);
                }
                return clamp01(pts[pts.length - 1]);
            }
            for (let i = pts.length - 1; i >= 0; i--) {
                if (pts[i] <= progress + 1e-6) return clamp01(pts[i]);
            }
            return clamp01(pts[0]);
        }
        let best = pts[0];
        let bestDist = Math.abs(progress - best);
        for (let i = 1; i < pts.length; i++) {
            const d = Math.abs(progress - pts[i]);
            if (d < bestDist) {
                bestDist = d;
                best = pts[i];
            }
        }
        return clamp01(best);
    }
    const labelMap = anim && (anim.labels || anim._labels);
    if ((snapTo === "labels" || snapTo === "labelsDirectional") && labelMap) {
        const dur = typeof anim.duration === "function" ? anim.duration() : 0;
        if (dur > 0) {
            const pts = Object.values(labelMap)
                .filter((t) => typeof t === "number" && Number.isFinite(t))
                .map((t) => clamp01(t / dur));
            if (pts.length > 0) {
                return resolveRichSnapProgress(
                    { snapTo: pts, directional: snapTo === "labelsDirectional" || directional },
                    progress, direction, handle, anim
                );
            }
        }
    }
    return clamp01(progress);
}

function getScrollerMetrics(scroller, horizontal, proxy = null) {
    const win = typeof window !== "undefined" ? window : null;
    if (proxy) {
        const rect = proxy.getBoundingClientRect
            ? proxy.getBoundingClientRect()
            : (scroller && typeof scroller.getBoundingClientRect === "function"
                ? scroller.getBoundingClientRect()
                : { top: 0, left: 0, width: (scroller && scroller.clientWidth) || (win && win.innerWidth) || 800, height: (scroller && scroller.clientHeight) || (win && win.innerHeight) || 800 });
        let rawPos = 0;
        if (horizontal) {
            if (proxy.scrollLeft) rawPos = +proxy.scrollLeft();
            else if (scroller && scroller !== win) rawPos = scroller.scrollLeft || 0;
            else rawPos = win ? (win.scrollX || 0) : 0;
        } else {
            if (proxy.scrollTop) rawPos = +proxy.scrollTop();
            else if (scroller && scroller !== win) rawPos = scroller.scrollTop || 0;
            else rawPos = win ? (win.scrollY || 0) : 0;
        }
        const scrollPos = Number.isFinite(rawPos) ? rawPos : 0;
        const rWidth = rect && Number.isFinite(rect.width) && rect.width > 0 ? rect.width : 0;
        const rHeight = rect && Number.isFinite(rect.height) && rect.height > 0 ? rect.height : 0;
        const vpSize = horizontal
            ? (rWidth || (scroller && scroller.clientWidth) || (win && win.innerWidth) || 800)
            : (rHeight || (scroller && scroller.clientHeight) || (win && win.innerHeight) || 800);
        const originOffset = horizontal
            ? (rect && Number.isFinite(rect.left) ? rect.left : 0)
            : (rect && Number.isFinite(rect.top) ? rect.top : 0);
        return { scrollPos, vpSize, originOffset };
    }
    if (scroller && scroller !== win) {
        const rect = typeof scroller.getBoundingClientRect === "function"
            ? scroller.getBoundingClientRect()
            : { top: 0, left: 0, width: scroller.clientWidth || 800, height: scroller.clientHeight || 800 };
        return {
            scrollPos: horizontal ? (scroller.scrollLeft || 0) : (scroller.scrollTop || 0),
            vpSize: horizontal ? (scroller.clientWidth || rect.width || 800) : (scroller.clientHeight || rect.height || 800),
            originOffset: horizontal ? rect.left : rect.top,
        };
    }
    return {
        scrollPos: win ? (horizontal ? (win.scrollX || 0) : (win.scrollY || 0)) : 0,
        vpSize: win ? (horizontal ? (win.innerWidth || 1200) : (win.innerHeight || 800)) : 800,
        originOffset: 0,
    };
}

function savePinStyles(el) {
    const st = el.style;
    return {
        position: st.position || "",
        top: st.top || "",
        left: st.left || "",
        width: st.width || "",
        height: st.height || "",
        margin: st.margin || "",
        transform: st.transform || "",
        boxSizing: st.boxSizing || "",
    };
}

function restorePinStyles(el, saved) {
    if (!el || !el.style || !saved) return;
    const st = el.style;
    st.position = saved.position;
    st.top = saved.top;
    st.left = saved.left;
    st.width = saved.width;
    st.height = saved.height;
    st.margin = saved.margin;
    st.transform = saved.transform;
    st.boxSizing = saved.boxSizing;
}

export class ScrollTriggerManager {
    constructor(gsap) {
        this._gsap = gsap;
        this._entries = new Map();
        this._scrollerListeners = new Map();
        this._proxies = new Map();
        this._config = {
            limitCallbacks: false,
            ignoreMobileResize: false,
            autoRefreshEvents: "visibilitychange,DOMContentLoaded,load,resize",
            syncInterval: 40,
        };
        this._lastWinW = typeof window !== "undefined" ? (window.innerWidth || 0) : 0;
        this._lastWinH = typeof window !== "undefined" ? (window.innerHeight || 0) : 0;
        this._listeningScroll = false;
        this._hasDomLayoutEntries = false;
        this._autoRefreshBound = new Map();
        this._syncTimer = null;
        this._lastScrollEventMs = -Infinity;
        this._resizeObserver = null;
        this._lastTs = 0;
        this._onScroll = () => {
            const interval = this._config.syncInterval;
            const now = typeof performance !== "undefined" ? performance.now() : Date.now();
            if (!(interval > 0) || (now - this._lastScrollEventMs) >= interval) {
                if (this._syncTimer !== null) {
                    clearTimeout(this._syncTimer);
                    this._syncTimer = null;
                }
                this._lastScrollEventMs = now;
                this.update();
            } else if (this._syncTimer === null && typeof setTimeout === "function") {
                const delay = Math.max(1, Math.ceil(interval - (now - this._lastScrollEventMs)));
                this._syncTimer = setTimeout(() => {
                    this._syncTimer = null;
                    this._lastScrollEventMs = typeof performance !== "undefined" ? performance.now() : Date.now();
                    this.update();
                }, delay);
            }
        };
        this._onResize = () => {
            if (this._config.ignoreMobileResize && typeof window !== "undefined") {
                const nw = window.innerWidth || 0;
                const nh = window.innerHeight || 0;
                if (nw === this._lastWinW && this._lastWinH > 0 && Math.abs(nh - this._lastWinH) <= this._lastWinH * 0.25) {
                    return;
                }
                this._lastWinW = nw;
                this._lastWinH = nh;
            } else if (typeof window !== "undefined") {
                this._lastWinW = window.innerWidth || 0;
                this._lastWinH = window.innerHeight || 0;
            }
            this.refresh();
        };
        this._onLoadRefresh = () => this.refresh();
        this._onVisibilityRefresh = () => {
            if (typeof document === "undefined" || document.visibilityState === "visible") {
                this.refresh();
            }
        };
    }

    _detachAutoRefreshListeners() {
        for (const rec of this._autoRefreshBound.values()) {
            if (rec.target && typeof rec.target.removeEventListener === "function") {
                rec.target.removeEventListener(rec.event, rec.fn);
            }
        }
        this._autoRefreshBound.clear();
    }

    _syncAutoRefreshListeners() {
        this._detachAutoRefreshListeners();
        if (!this._hasDomLayoutEntries) return;
        const raw = String(this._config.autoRefreshEvents || "").trim();
        if (!raw || raw.toLowerCase() === "none") return;
        const win = typeof window !== "undefined" ? window : null;
        const doc = typeof document !== "undefined" ? document : null;
        const tokens = raw.split(/[\s,]+/).filter(Boolean);
        for (let i = 0; i < tokens.length; i++) {
            const tok = tokens[i].toLowerCase();
            if (tok === "none") continue;
            if (tok === "resize" && win && typeof win.addEventListener === "function" && !this._autoRefreshBound.has("resize")) {
                win.addEventListener("resize", this._onResize, { passive: true });
                this._autoRefreshBound.set("resize", { target: win, event: "resize", fn: this._onResize });
            } else if (tok === "load" && win && typeof win.addEventListener === "function" && !this._autoRefreshBound.has("load")) {
                win.addEventListener("load", this._onLoadRefresh, { passive: true });
                this._autoRefreshBound.set("load", { target: win, event: "load", fn: this._onLoadRefresh });
            } else if (tok === "domcontentloaded" && doc && typeof doc.addEventListener === "function" && !this._autoRefreshBound.has("domcontentloaded")) {
                doc.addEventListener("DOMContentLoaded", this._onLoadRefresh, { passive: true });
                this._autoRefreshBound.set("domcontentloaded", { target: doc, event: "DOMContentLoaded", fn: this._onLoadRefresh });
            } else if (tok === "visibilitychange" && doc && typeof doc.addEventListener === "function" && !this._autoRefreshBound.has("visibilitychange")) {
                doc.addEventListener("visibilitychange", this._onVisibilityRefresh, { passive: true });
                this._autoRefreshBound.set("visibilitychange", { target: doc, event: "visibilitychange", fn: this._onVisibilityRefresh });
            }
        }
    }

    _normalizeScrollerKey(scroller) {
        const win = typeof window !== "undefined" ? window : null;
        const doc = typeof document !== "undefined" ? document : null;
        if (!scroller || scroller === win || scroller === doc ||
            (doc && (scroller === doc.documentElement || scroller === doc.body))) {
            return WINDOW_PROXY_KEY;
        }
        const el = typeof scroller === "string" ? resolveEl(scroller) : scroller;
        if (!el) return null;
        if (el === win || el === doc || (doc && (el === doc.documentElement || el === doc.body))) {
            return WINDOW_PROXY_KEY;
        }
        return el;
    }

    _getProxy(scrollerEl) {
        if (!this._proxies || this._proxies.size === 0) return null;
        const key = this._normalizeScrollerKey(scrollerEl);
        if (!key) return null;
        return this._proxies.get(key) || null;
    }

    _ensurePinSpacer(entry) {
        const pinEl = entry.pinEl;
        if (!pinEl || entry.pinSpacer) return;
        const parent = pinEl.parentNode;
        if (!parent || typeof parent.insertBefore !== "function") return;
        if (typeof document === "undefined" || typeof document.createElement !== "function") return;

        const spacer = document.createElement("div");
        spacer.className = "pin-spacer";
        const cs = typeof getComputedStyle === "function" && typeof pinEl.nodeType === "number"
            ? (() => { try { return getComputedStyle(pinEl); } catch { return null; } })()
            : null;
        const rect = typeof pinEl.getBoundingClientRect === "function"
            ? pinEl.getBoundingClientRect()
            : { width: 0, height: 0, top: 0, left: 0 };

        spacer.style.boxSizing = "border-box";
        spacer.style.display = (cs && cs.display && cs.display !== "inline") ? cs.display : "block";
        spacer.style.position = (cs && cs.position && cs.position !== "static") ? cs.position : "relative";
        spacer.style.flexShrink = "0";
        if (cs) {
            if (cs.marginTop) spacer.style.marginTop = cs.marginTop;
            if (cs.marginRight) spacer.style.marginRight = cs.marginRight;
            if (cs.marginBottom) spacer.style.marginBottom = cs.marginBottom;
            if (cs.marginLeft) spacer.style.marginLeft = cs.marginLeft;
        }
        if (rect.width > 0) spacer.style.width = `${rect.width}px`;
        if (rect.height > 0) spacer.style.height = `${rect.height}px`;

        parent.insertBefore(spacer, pinEl);
        spacer.appendChild(pinEl);
        entry.pinSpacer = spacer;
    }

    _updatePinSpacerPadding(entry) {
        if (!entry.pinSpacer) return;
        const dist = Math.max(0, entry.endPx - entry.startPx);
        const pinSpacing = entry.config.pinSpacing !== false;
        if (entry.horizontal) {
            entry.pinSpacer.style.paddingRight = pinSpacing ? `${dist}px` : "0px";
        } else {
            entry.pinSpacer.style.paddingBottom = pinSpacing ? `${dist}px` : "0px";
        }
        if (entry.pinRect) {
            if (entry.pinRect.width > 0) entry.pinSpacer.style.width = `${entry.pinRect.width + (entry.horizontal && pinSpacing ? dist : 0)}px`;
            if (entry.pinRect.height > 0) entry.pinSpacer.style.height = `${entry.pinRect.height + (!entry.horizontal && pinSpacing ? dist : 0)}px`;
        }
    }

    _reparentPin(entry) {
        if (!entry.pinReparent || !entry.pinEl || entry._reparentOrigin) return;
        if (typeof document === "undefined" || !document.body || typeof document.body.appendChild !== "function") return;
        const parent = entry.pinEl.parentNode;
        if (!parent || parent === document.body) return;
        entry._reparentOrigin = { parent, nextSibling: entry.pinEl.nextSibling || null };
        document.body.appendChild(entry.pinEl);
    }

    _restorePinReparent(entry) {
        if (!entry._reparentOrigin || !entry.pinEl) return;
        const { parent, nextSibling } = entry._reparentOrigin;
        entry._reparentOrigin = null;
        if (!parent) return;
        try {
            if (nextSibling && nextSibling.parentNode === parent && typeof parent.insertBefore === "function") {
                parent.insertBefore(entry.pinEl, nextSibling);
            } else if (typeof parent.appendChild === "function") {
                parent.appendChild(entry.pinEl);
            }
        } catch {
            // ignore detached DOM parent
        }
    }

    _removePinSpacer(entry) {
        this._restorePinReparent(entry);
        if (!entry.pinSpacer) return;
        const spacer = entry.pinSpacer;
        const parent = spacer.parentNode;
        if (parent && entry.pinEl) {
            parent.insertBefore(entry.pinEl, spacer);
            parent.removeChild(spacer);
        }
        entry.pinSpacer = null;
    }

    _measureEntryBounds(entry) {
        const cfg = entry.config;
        const horiz = entry.horizontal;

        if (entry.containerAnimation) {
            // Virtual coordinate space along containerAnimation progress [0 .. containerTravel]
            const travel = Number.isFinite(+cfg.containerTravel) && +cfg.containerTravel > 0
                ? +cfg.containerTravel
                : (entry.containerEl && (entry.containerEl.scrollWidth || entry.containerEl.offsetWidth)
                    ? (entry.containerEl.scrollWidth || entry.containerEl.offsetWidth)
                    : 1000);
            entry.containerTravel = travel;
            if (typeof cfg.start === "number" && Number.isFinite(cfg.start)) {
                entry.startPx = cfg.start;
                entry.startVpOffset = 0;
                entry.startDocPos = cfg.start;
            } else if (entry.triggerEl && typeof entry.triggerEl.offsetLeft === "number") {
                const elOrigin = entry.triggerEl.offsetLeft;
                const elSize = entry.triggerEl.offsetWidth || 100;
                const vpSize = (entry.containerEl && entry.containerEl.clientWidth) ||
                    (typeof window !== "undefined" ? (window.innerWidth || 1000) : 1000);
                const d = computeBoundDetails(cfg.start ?? "left right", elOrigin, elSize, vpSize, 0);
                entry.startPx = d.px;
                entry.startVpOffset = d.vpOffset;
                entry.startDocPos = d.docPos;
            } else {
                entry.startPx = 0;
                entry.startVpOffset = 0;
                entry.startDocPos = 0;
            }
            if (typeof cfg.end === "number" && Number.isFinite(cfg.end)) {
                entry.endPx = cfg.end;
                entry.endVpOffset = 0;
                entry.endDocPos = cfg.end;
            } else if (entry.endTriggerEl && typeof entry.endTriggerEl.offsetLeft === "number") {
                const endOrigin = entry.endTriggerEl.offsetLeft;
                const endSize = entry.endTriggerEl.offsetWidth || 100;
                const vpSize = (entry.containerEl && entry.containerEl.clientWidth) ||
                    (typeof window !== "undefined" ? (window.innerWidth || 1000) : 1000);
                const d = computeBoundDetails(cfg.end ?? "right left", endOrigin, endSize, vpSize, entry.startPx);
                entry.endPx = d.px;
                entry.endVpOffset = d.vpOffset;
                entry.endDocPos = d.docPos;
            } else if (entry.triggerEl && typeof entry.triggerEl.offsetLeft === "number") {
                const elOrigin = entry.triggerEl.offsetLeft;
                const elSize = entry.triggerEl.offsetWidth || 100;
                const vpSize = (entry.containerEl && entry.containerEl.clientWidth) ||
                    (typeof window !== "undefined" ? (window.innerWidth || 1000) : 1000);
                const d = computeBoundDetails(cfg.end ?? "right left", elOrigin, elSize, vpSize, entry.startPx);
                entry.endPx = d.px;
                entry.endVpOffset = d.vpOffset;
                entry.endDocPos = d.docPos;
            } else {
                entry.endPx = entry.startPx + 500;
                entry.endVpOffset = 0;
                entry.endDocPos = entry.endPx;
            }
            return;
        }

        const { scrollPos, vpSize, originOffset } = getScrollerMetrics(entry.scrollerEl, horiz, this._getProxy(entry.scrollerEl));

        let startDet = {
            px: typeof cfg.start === "number" && Number.isFinite(cfg.start) ? cfg.start : 0,
            vpOffset: 0,
            docPos: typeof cfg.start === "number" && Number.isFinite(cfg.start) ? cfg.start : 0,
        };
        let endDet = {
            px: typeof cfg.end === "number" && Number.isFinite(cfg.end) ? cfg.end : 500,
            vpOffset: 0,
            docPos: typeof cfg.end === "number" && Number.isFinite(cfg.end) ? cfg.end : 500,
        };

        if (entry.triggerEl && typeof entry.triggerEl.getBoundingClientRect === "function") {
            const rect = entry.triggerEl.getBoundingClientRect();
            const origin = (horiz ? rect.left : rect.top) - originOffset + scrollPos;
            const size = horiz ? rect.width : rect.height;
            startDet = computeBoundDetails(cfg.start ?? (horiz ? "left right" : "top bottom"), origin, size, vpSize, 0);

            if (entry.endTriggerEl && typeof entry.endTriggerEl.getBoundingClientRect === "function") {
                const er = entry.endTriggerEl.getBoundingClientRect();
                const eOrigin = (horiz ? er.left : er.top) - originOffset + scrollPos;
                const eSize = horiz ? er.width : er.height;
                endDet = computeBoundDetails(cfg.end ?? (horiz ? "right left" : "bottom top"), eOrigin, eSize, vpSize, startDet.px);
            } else {
                endDet = computeBoundDetails(cfg.end ?? (horiz ? "right left" : "bottom top"), origin, size, vpSize, startDet.px);
            }
        } else if (entry.endTriggerEl && typeof entry.endTriggerEl.getBoundingClientRect === "function") {
            const er = entry.endTriggerEl.getBoundingClientRect();
            const eOrigin = (horiz ? er.left : er.top) - originOffset + scrollPos;
            const eSize = horiz ? er.width : er.height;
            endDet = computeBoundDetails(cfg.end ?? (horiz ? "right left" : "bottom top"), eOrigin, eSize, vpSize, startDet.px);
        }

        if (entry.pinEl && typeof entry.pinEl.getBoundingClientRect === "function") {
            const pr = entry.pinEl.getBoundingClientRect();
            entry.pinRect = { top: pr.top, left: pr.left, width: pr.width, height: pr.height };
        }
        entry.startPx = startDet.px;
        entry.endPx = endDet.px;
        entry.startVpOffset = startDet.vpOffset;
        entry.endVpOffset = endDet.vpOffset;
        entry.startDocPos = startDet.docPos;
        entry.endDocPos = endDet.docPos;
    }

    _createMarkers(entry) {
        if (!entry.config.markers) return;
        if (typeof document === "undefined" || typeof document.createElement !== "function") return;
        this._removeMarkers(entry);

        const mCfg = typeof entry.config.markers === "object" ? entry.config.markers : {};
        const startColor = String(mCfg.startColor || "#22c55e");
        const endColor = String(mCfg.endColor || "#ef4444");
        const fontSize = String(mCfg.fontSize || "11px");
        const indent = Number.isFinite(+mCfg.indent) ? +mCfg.indent : 0;
        const labelSuffix = entry.config.id ? ` (${entry.config.id})` : "";

        const host = entry.scrollerEl || document.body;
        if (!host || typeof host.appendChild !== "function") return;

        const proxy = this._getProxy(entry.scrollerEl);
        const isFixedMarkers = Boolean(proxy && proxy.fixedMarkers);
        const isCustomScroller = !!entry.scrollerEl && !isFixedMarkers;
        const horiz = entry.horizontal;
        const fixedHost = (typeof document !== "undefined" && document.body && typeof document.body.appendChild === "function")
            ? document.body
            : host;

        const makeEl = (text, color, isScrollerMarker, cls) => {
            const el = document.createElement("div");
            el.className = `gsap-marker gsap-marker-${cls}`;
            el.textContent = text;
            const st = el.style;
            st.position = (isScrollerMarker && !isCustomScroller) ? "fixed" : "absolute";
            st.pointerEvents = "none";
            st.zIndex = "99999";
            st.fontSize = fontSize;
            st.fontFamily = "ui-monospace, SFMono-Regular, Menlo, monospace";
            st.fontWeight = "700";
            st.lineHeight = "1";
            st.whiteSpace = "nowrap";
            st.color = color;
            st.background = "rgba(15, 23, 42, 0.86)";
            st.padding = "2px 6px";
            st.borderRadius = "3px";
            if (horiz) {
                st.top = `${isScrollerMarker ? 6 + indent : 28 + indent}px`;
                st.borderLeft = `2px solid ${color}`;
            } else {
                st.right = `${isScrollerMarker ? 8 + indent : 112 + indent}px`;
                st.borderTop = `2px solid ${color}`;
            }
            const mountTarget = (isScrollerMarker && isFixedMarkers) ? fixedHost : host;
            mountTarget.appendChild(el);
            return el;
        };

        entry.markers = {
            start: makeEl(`start${labelSuffix}`, startColor, false, "start"),
            end: makeEl(`end${labelSuffix}`, endColor, false, "end"),
            scrollerStart: makeEl(`scroller-start${labelSuffix}`, startColor, true, "scroller-start"),
            scrollerEnd: makeEl(`scroller-end${labelSuffix}`, endColor, true, "scroller-end"),
        };
        const { scrollPos } = getScrollerMetrics(entry.scrollerEl, horiz, proxy);
        this._positionMarkers(entry, scrollPos);
    }

    _positionMarkers(entry, scrollPos) {
        if (!entry.markers) return;
        const { start, end, scrollerStart, scrollerEnd } = entry.markers;
        const horiz = entry.horizontal;
        const proxy = this._getProxy(entry.scrollerEl);
        const isFixedMarkers = Boolean(proxy && proxy.fixedMarkers);
        const isCustom = !!entry.scrollerEl && !isFixedMarkers;
        const startDoc = Number.isFinite(entry.startDocPos) ? entry.startDocPos : entry.startPx;
        const endDoc = Number.isFinite(entry.endDocPos) ? entry.endDocPos : entry.endPx;
        const startVp = Number.isFinite(entry.startVpOffset) ? entry.startVpOffset : 0;
        const endVp = Number.isFinite(entry.endVpOffset) ? entry.endVpOffset : 0;
        let fixedOrigin = 0;
        if (isFixedMarkers && proxy && proxy.getBoundingClientRect) {
            const r = proxy.getBoundingClientRect();
            const o = horiz ? r.left : r.top;
            if (Number.isFinite(o)) fixedOrigin = o;
        }
        const vpBase = isCustom ? scrollPos : fixedOrigin;

        if (horiz) {
            start.style.left = `${Math.round(startDoc)}px`;
            end.style.left = `${Math.round(endDoc)}px`;
            scrollerStart.style.left = `${Math.round(vpBase + startVp)}px`;
            scrollerEnd.style.left = `${Math.round(vpBase + endVp)}px`;
        } else {
            start.style.top = `${Math.round(startDoc)}px`;
            end.style.top = `${Math.round(endDoc)}px`;
            scrollerStart.style.top = `${Math.round(vpBase + startVp)}px`;
            scrollerEnd.style.top = `${Math.round(vpBase + endVp)}px`;
        }
    }

    _removeMarkers(entry) {
        if (!entry.markers) return;
        for (const el of Object.values(entry.markers)) {
            if (el && el.parentNode && typeof el.parentNode.removeChild === "function") {
                el.parentNode.removeChild(el);
            }
        }
        entry.markers = null;
    }

    _cancelSnap(entry) {
        if (entry._snapTimer) {
            clearTimeout(entry._snapTimer);
            entry._snapTimer = null;
        }
        if (entry._snapTween && typeof entry._snapTween.kill === "function") {
            entry._snapTween.kill();
            entry._snapTween = null;
        }
    }

    _scheduleRichSnap(entry, scrollPos) {
        const snapCfg = entry.config.snap;
        if (!snapCfg || typeof snapCfg === "number") return;
        if (entry._snapping) return;

        const range = entry.endPx - entry.startPx;
        if (!(range > 0)) return;
        if (scrollPos < entry.startPx || scrollPos > entry.endPx) return;

        this._cancelSnap(entry);
        const isObj = typeof snapCfg === "object" && !Array.isArray(snapCfg);
        const delaySec = isObj && Number.isFinite(+snapCfg.delay) ? Math.max(0, +snapCfg.delay) : 0.14;
        const durationSec = isObj && Number.isFinite(+snapCfg.duration) ? Math.max(0.05, +snapCfg.duration) : 0.35;
        const ease = isObj && snapCfg.ease ? snapCfg.ease : "power2.out";

        if (typeof setTimeout !== "function") return;
        entry._snapTimer = setTimeout(() => {
            entry._snapTimer = null;
            if (!this._entries.has(entry.id)) return;
            const curProg = clamp01((entry.lastScrollPos - entry.startPx) / range);
            const dir = this._gsap._w.wasm_scrolltrigger_direction(entry.id) || 1;
            const targetProg = resolveRichSnapProgress(snapCfg, curProg, dir, entry.handle, entry.config.animation);
            const targetScroll = entry.startPx + targetProg * range;
            if (Math.abs(targetScroll - entry.lastScrollPos) < 0.75) return;

            if (isObj && typeof snapCfg.onStart === "function") snapCfg.onStart(entry.handle);
            entry._snapping = true;
            const proxy = { pos: entry.lastScrollPos };
            const applyScroll = (val) => {
                const pxy = this._getProxy(entry.scrollerEl);
                if (entry.horizontal) {
                    if (pxy && pxy.scrollLeft) { pxy.scrollLeft(val); this.update(); return; }
                    if (entry.scrollerEl) { entry.scrollerEl.scrollLeft = val; return; }
                    if (typeof window !== "undefined" && typeof window.scrollTo === "function") window.scrollTo(val, window.scrollY || 0);
                } else {
                    if (pxy && pxy.scrollTop) { pxy.scrollTop(val); this.update(); return; }
                    if (entry.scrollerEl) { entry.scrollerEl.scrollTop = val; return; }
                    if (typeof window !== "undefined" && typeof window.scrollTo === "function") window.scrollTo(window.scrollX || 0, val);
                }
            };
            entry._snapTween = this._gsap.to(proxy, {
                pos: targetScroll,
                duration: durationSec,
                ease,
                onUpdate: () => applyScroll(proxy.pos),
                onComplete: () => {
                    entry._snapping = false;
                    entry._snapTween = null;
                    if (isObj && typeof snapCfg.onComplete === "function") snapCfg.onComplete(entry.handle);
                },
            });
        }, Math.round(delaySec * 1000));
    }

    _clearAnticipateTimer(entry) {
        if (entry._antTimer) {
            clearTimeout(entry._antTimer);
            entry._antTimer = null;
        }
    }

    _applyPinVisual(entry, zone, scrollPos) {
        if (!entry.pinEl || !entry.pinEl.style) return;
        const dist = Math.max(0, entry.endPx - entry.startPx);
        const st = entry.pinEl.style;
        const pinType = entry.pinType;

        // anticipatePin (Audit #16 J-2): forward (zone 0 -> 1) & reverse (zone 2 -> 1) with hysteresis & idle settle
        let effectiveZone = zone;
        let nextAnt = 0;
        if (entry.anticipatePin > 0 && pinType === "fixed" && dist > 0) {
            if (zone === 0 && entry.velocity > 0 && scrollPos < entry.startPx) {
                const leadPx = Math.min(dist, Math.min(120, entry.velocity * 0.05 * entry.anticipatePin));
                const withinLead = scrollPos + leadPx >= entry.startPx;
                const holdDecel = entry._pinAnticipated === 1 && scrollPos >= entry._antAnchorPos && (entry.startPx - scrollPos) <= 120;
                if (withinLead || holdDecel) {
                    effectiveZone = 1;
                    nextAnt = 1;
                    entry._antAnchorPos = scrollPos;
                }
            } else if (zone === 2 && entry.velocity < 0 && scrollPos > entry.endPx) {
                const leadPx = Math.min(dist, Math.min(120, Math.abs(entry.velocity) * 0.05 * entry.anticipatePin));
                const withinLead = scrollPos - leadPx <= entry.endPx;
                const holdDecel = entry._pinAnticipated === 2 && scrollPos <= entry._antAnchorPos && (scrollPos - entry.endPx) <= 120;
                if (withinLead || holdDecel) {
                    effectiveZone = 1;
                    nextAnt = 2;
                    entry._antAnchorPos = scrollPos;
                }
            }
        }
        entry._pinAnticipated = nextAnt;
        this._clearAnticipateTimer(entry);
        if (nextAnt !== 0 && typeof setTimeout === "function") {
            const settleZone = zone;
            const settlePos = scrollPos;
            entry._antTimer = setTimeout(() => {
                entry._antTimer = null;
                if (!this._entries.has(entry.id) || !entry._pinAnticipated) return;
                entry.velocity = 0;
                entry._pinAnticipated = 0;
                this._applyPinVisual(entry, settleZone, settlePos);
            }, 180);
        }

        if (effectiveZone === 1) {
            if (entry.pinState !== 1) {
                if (!entry.savedPinStyles) entry.savedPinStyles = savePinStyles(entry.pinEl);
                if (pinType === "fixed") {
                    this._reparentPin(entry);
                    const pr = entry.pinRect || { top: 0, left: 0, width: 0, height: 0 };
                    st.position = "fixed";
                    st.top = `${entry.horizontal ? pr.top : 0}px`;
                    st.left = `${entry.horizontal ? 0 : pr.left}px`;
                    if (pr.width > 0) st.width = `${pr.width}px`;
                    if (pr.height > 0) st.height = `${pr.height}px`;
                    st.margin = "0px";
                    st.transform = "";
                }
                entry.pinState = 1;
                entry.wasPinned = true;
            }
            if (pinType === "transform") {
                const offset = Math.max(0, Math.min(dist, scrollPos - entry.startPx));
                st.transform = entry.horizontal
                    ? `translate3d(${offset}px,0px,0px)`
                    : `translate3d(0px,${offset}px,0px)`;
            }
        } else if (effectiveZone === 2) {
            if (entry.pinState !== 2) {
                this._restorePinReparent(entry);
                if (entry.savedPinStyles) restorePinStyles(entry.pinEl, entry.savedPinStyles);
                if (dist > 0) {
                    st.transform = entry.horizontal
                        ? `translate3d(${dist}px,0px,0px)`
                        : `translate3d(0px,${dist}px,0px)`;
                }
                entry.pinState = 2;
                entry.wasPinned = false;
            }
        } else {
            if (entry.pinState !== 0) {
                this._restorePinReparent(entry);
                if (entry.savedPinStyles) restorePinStyles(entry.pinEl, entry.savedPinStyles);
                entry.pinState = 0;
                entry.wasPinned = false;
            }
        }
    }

    create(config = {}) {
        this._gsap._ensureViews();
        const w = this._gsap._w;
        const anim = config.animation || null;
        const animHandle = anim ? (anim._h || 0) : 0;
        const isTimeline = anim && typeof anim.addLabel === "function" ? 1 : 0;

        const triggerEl = resolveEl(config.trigger);
        const endTriggerEl = resolveEl(config.endTrigger);
        const scrollerEl = resolveEl(config.scroller);
        const pinEl = config.pin === true ? triggerEl : resolveEl(config.pin);
        const horizontal = !!config.horizontal;
        const containerAnimation = config.containerAnimation || null;
        const containerEl = resolveEl(config.container);
        const proxy = this._getProxy(scrollerEl);
        const pinType = config.pinType || (proxy && proxy.pinType) || (scrollerEl ? "transform" : "fixed");
        const isCustomAxis = !!(containerAnimation || scrollerEl || horizontal || proxy);

        let scrub = -1;
        if (config.scrub === true) scrub = 0;
        else if (typeof config.scrub === "number" && Number.isFinite(config.scrub)) scrub = Math.max(0, config.scrub);

        const snapInc = typeof config.snap === "number" && Number.isFinite(config.snap) ? config.snap : 0;
        const pinEnabled = pinEl ? 1 : 0;
        const acts = parseToggleActions(config.toggleActions);

        const entry = {
            id: 0,
            config,
            triggerEl,
            endTriggerEl,
            scrollerEl,
            pinEl,
            pinSpacer: null,
            pinRect: null,
            pinType,
            pinReparent: !!config.pinReparent,
            _reparentOrigin: null,
            anticipatePin: (typeof config.anticipatePin === "number" && Number.isFinite(config.anticipatePin) && config.anticipatePin > 0)
                ? config.anticipatePin
                : 0,
            _pinAnticipated: 0,
            _antAnchorPos: 0,
            _antTimer: null,
            pinState: 0,
            savedPinStyles: null,
            horizontal,
            containerAnimation,
            containerEl,
            containerTravel: 1000,
            isCustomAxis,
            startPx: 0,
            endPx: 500,
            startVpOffset: 0,
            endVpOffset: 0,
            startDocPos: 0,
            endDocPos: 500,
            markers: null,
            velocity: 0,
            lastScrollPos: null,
            _snapTimer: null,
            _snapTween: null,
            _snapping: false,
            scrubEnabled: scrub >= 0,
            scrubSmooth: scrub > 0 ? scrub : 0,
            snapInc: snapInc > 0 ? snapInc : 0,
            _scrubActive: false,
            _lastSmoothProg: null,
            _wasActive: false,
            _toggleClassActive: false,
            once: !!config.once,
            acts,
            wasPinned: false,
            fastScrollEndThreshold: config.fastScrollEnd === true
                ? 2500
                : (typeof config.fastScrollEnd === "number" && Number.isFinite(config.fastScrollEnd) && config.fastScrollEnd > 0
                    ? config.fastScrollEnd
                    : 0),
            overlapGroup: config.preventOverlaps === true
                ? DEFAULT_OVERLAP_GROUP
                : (typeof config.preventOverlaps === "string" && config.preventOverlaps.length > 0
                    ? config.preventOverlaps
                    : null),
            refreshPriority: Number.isFinite(+config.refreshPriority) ? +config.refreshPriority : 0,
            order: this._entries.size,
            handle: null,
        };

        this._measureEntryBounds(entry);
        if (pinEl) {
            this._ensurePinSpacer(entry);
            this._updatePinSpacerPadding(entry);
        }

        const id = w.wasm_scrolltrigger_create(
            animHandle, isTimeline, entry.startPx, entry.endPx, scrub, snapInc, pinEnabled,
            acts[0], acts[1], acts[2], acts[3]
        );
        if (!id) {
            this._removePinSpacer(entry);
            throw new Error("ScrollTrigger: pool exhausted");
        }
        entry.id = id;

        if (isCustomAxis && typeof w.wasm_scrolltrigger_set_custom_axis === "function") {
            w.wasm_scrolltrigger_set_custom_axis(id, 1);
        }

        // Audit #17 J-1: Sync initial active state & toggleClass on create() so triggers created inside
        // their active zone immediately get toggleClass and never spuriously fire onToggle on refresh()
        const initProxy = this._getProxy(entry.scrollerEl);
        if ((isCustomAxis || initProxy) && !entry.containerAnimation && typeof w.wasm_scrolltrigger_update_one === "function") {
            const { scrollPos: initPos } = getScrollerMetrics(entry.scrollerEl, entry.horizontal, initProxy);
            w.wasm_scrolltrigger_update_one(id, initPos, 0);
        }
        const initZone = w.wasm_scrolltrigger_zone(id);
        entry._wasActive = (initZone === 1);
        entry._lastSmoothProg = w.wasm_scrolltrigger_progress(id);
        if (entry._wasActive) {
            this._applyToggleClass(entry, true);
        }

        // GSAP parity: pause attached animation when scrubbed or not yet entered
        if (anim && typeof anim.pause === "function") {
            if (scrub >= 0 || initZone === 0) {
                anim.pause();
            }
        }

        const self = this;
        const handle = {
            id,
            get start() { return entry.startPx; },
            get end() { return entry.endPx; },
            get progress() { return w.wasm_scrolltrigger_progress(id); },
            get isActive() { return w.wasm_scrolltrigger_zone(id) === 1; },
            get pinActive() { return w.wasm_scrolltrigger_pin_active(id) === 1 || !!entry._pinAnticipated; },
            get direction() { return w.wasm_scrolltrigger_direction(id); },
            get spacer() { return entry.pinSpacer; },
            get markers() { return entry.markers; },
            getVelocity() { return entry.velocity; },
            scroll(value) {
                const pxy = self._getProxy(entry.scrollerEl);
                if (value === undefined) {
                    if (entry.containerAnimation && typeof entry.containerAnimation.progress === "function") {
                        return entry.containerAnimation.progress() * entry.containerTravel;
                    }
                    return getScrollerMetrics(entry.scrollerEl, entry.horizontal, pxy).scrollPos;
                }
                const num = +value;
                if (!Number.isFinite(num)) return handle.scroll();
                const clamped = Math.max(0, num);
                if (entry.containerAnimation && typeof entry.containerAnimation.progress === "function") {
                    const travel = Math.max(1e-6, entry.containerTravel || 1000);
                    entry.containerAnimation.progress(clamp01(clamped / travel));
                    self.updateContainerAnimations(0, [entry]);
                    return clamped;
                }
                if (entry.horizontal) {
                    if (pxy && pxy.scrollLeft) pxy.scrollLeft(clamped);
                    else if (entry.scrollerEl && typeof entry.scrollerEl.scrollLeft === "number") entry.scrollerEl.scrollLeft = clamped;
                    else if (typeof window !== "undefined" && typeof window.scrollTo === "function") window.scrollTo(clamped, window.scrollY || 0);
                } else {
                    if (pxy && pxy.scrollTop) pxy.scrollTop(clamped);
                    else if (entry.scrollerEl && typeof entry.scrollerEl.scrollTop === "number") entry.scrollerEl.scrollTop = clamped;
                    else if (typeof window !== "undefined" && typeof window.scrollTo === "function") window.scrollTo(window.scrollX || 0, clamped);
                }
                self.update();
                return clamped;
            },
            resolveSnap(prog) {
                const p = prog !== undefined ? prog : w.wasm_scrolltrigger_progress(id);
                const dir = w.wasm_scrolltrigger_direction(id) || 1;
                return resolveRichSnapProgress(entry.config.snap, p, dir, handle, entry.config.animation);
            },
            refresh() { self.refresh(); },
            kill() {
                self._cancelSnap(entry);
                self._clearAnticipateTimer(entry);
                self._applyToggleClass(entry, false);
                self._removeMarkers(entry);
                w.wasm_scrolltrigger_kill(id);
                entry._pinAnticipated = 0;
                if (entry.pinEl) {
                    if (entry.savedPinStyles) restorePinStyles(entry.pinEl, entry.savedPinStyles);
                    self._removePinSpacer(entry);
                    entry.wasPinned = false;
                    entry.pinState = 0;
                }
                self._entries.delete(id);
            },
        };
        entry.handle = handle;
        this._entries.set(id, entry);
        if (config.markers) this._createMarkers(entry);
        this._attachListeners(entry);

        return handle;
    }

    _attachListeners(entry) {
        if (typeof window !== "undefined") {
            const usesWindowScroll = !entry || !entry.scrollerEl;
            const usesDomLayout = !entry || !entry.scrollerEl || typeof entry.scrollerEl.nodeType === "number";
            if (usesWindowScroll && !this._listeningScroll) {
                this._listeningScroll = true;
                window.addEventListener("scroll", this._onScroll, { passive: true });
            }
            if (usesDomLayout && !this._hasDomLayoutEntries) {
                this._hasDomLayoutEntries = true;
                this._syncAutoRefreshListeners();
            }
        }
        if (entry && entry.scrollerEl && typeof entry.scrollerEl.addEventListener === "function") {
            if (!this._scrollerListeners.has(entry.scrollerEl)) {
                const fn = () => this.update();
                entry.scrollerEl.addEventListener("scroll", fn, { passive: true });
                this._scrollerListeners.set(entry.scrollerEl, fn);
            }
        }
        if (typeof ResizeObserver !== "undefined" && entry) {
            if (!this._resizeObserver) {
                this._resizeObserver = new ResizeObserver(() => this.refresh());
            }
            if (entry.triggerEl && typeof entry.triggerEl.nodeType === "number") {
                try { this._resizeObserver.observe(entry.triggerEl); } catch { /* ignore */ }
            }
            if (entry.endTriggerEl && typeof entry.endTriggerEl.nodeType === "number") {
                try { this._resizeObserver.observe(entry.endTriggerEl); } catch { /* ignore */ }
            }
        }
    }

    refresh() {
        this._gsap._ensureViews();
        const ordered = Array.from(this._entries.values()).sort((a, b) =>
            (b.refreshPriority - a.refreshPriority) || (a.order - b.order)
        );

        // 1. Temporarily clear active pin transforms/positions, reparenting, spacer paddings & savedStyles so layout measures cleanly
        if (this._savedStyles && this._savedStyles.size > 0) {
            this.revertSavedStyles();
        }
        for (const entry of ordered) {
            this._clearAnticipateTimer(entry);
            this._restorePinReparent(entry);
            entry._pinAnticipated = 0;
            if (entry.pinEl && entry.savedPinStyles) {
                restorePinStyles(entry.pinEl, entry.savedPinStyles);
                entry.pinState = 0;
                entry.wasPinned = false;
            }
            if (entry.pinSpacer) {
                entry.pinSpacer.style.paddingBottom = "0px";
                entry.pinSpacer.style.paddingRight = "0px";
            }
        }

        // 2. Re-measure bounds in priority/DOM order and re-apply spacer padding before downstream measures
        for (const entry of ordered) {
            this._measureEntryBounds(entry);
            if (entry.pinEl) {
                this._ensurePinSpacer(entry);
                this._updatePinSpacerPadding(entry);
            }
            this._gsap._w.wasm_scrolltrigger_set_bounds(entry.id, entry.startPx, entry.endPx);
            if (entry.markers) {
                const { scrollPos } = getScrollerMetrics(entry.scrollerEl, entry.horizontal, this._getProxy(entry.scrollerEl));
                this._positionMarkers(entry, scrollPos);
            }
            if (entry.config.invalidateOnRefresh && entry.config.animation) {
                if (typeof entry.config.animation.invalidate === "function") {
                    entry.config.animation.invalidate();
                }
                if (typeof entry.config.animation.restart === "function") {
                    entry.config.animation.restart();
                }
                if (entry.scrubEnabled && typeof entry.config.animation.pause === "function") {
                    entry.config.animation.pause();
                }
            }
            if (typeof entry.config.onRefresh === "function") {
                entry.config.onRefresh(entry.handle);
            }
        }

        // 3. Re-sync current scroll state immediately
        this.update(undefined, 0);
    }

    _forceAnimProgress(anim, prog) {
        if (!anim) return;
        const p = prog >= 1 ? 1 : 0;
        if (typeof anim.progress === "function") {
            anim.progress(p);
        }
        if (typeof anim.pause === "function") {
            anim.pause();
        }
        this._gsap._syncDirty(true, true, true);
        this._gsap._syncJsPropDrivers();
    }

    _isAnimRunning(anim) {
        if (!anim) return false;
        if (typeof anim.isActive === "function" && anim.isActive()) return true;
        const w = this._gsap._w;
        const h = anim._h || 0;
        if (h) {
            if (typeof anim.addLabel === "function") {
                if (typeof w.wasm_timeline_is_active === "function" && w.wasm_timeline_is_active(h)) return true;
            } else if (typeof w.wasm_tween_is_active === "function" && w.wasm_tween_is_active(h)) {
                return true;
            }
        }
        if (Array.isArray(anim._handles) && typeof w.wasm_tween_is_active === "function") {
            for (let i = 0; i < anim._handles.length; i++) {
                if (w.wasm_tween_is_active(anim._handles[i])) return true;
            }
        }
        return false;
    }

    _applyToggleClass(entry, active) {
        const tc = entry.config && entry.config.toggleClass;
        if (!tc) return;
        const want = !!active;
        if (entry._toggleClassActive === want) return;
        entry._toggleClassActive = want;
        let targetSpec = null;
        let classStr = "";
        if (typeof tc === "string") {
            targetSpec = entry.triggerEl;
            classStr = tc;
        } else if (typeof tc === "object") {
            targetSpec = tc.targets !== undefined ? tc.targets : entry.triggerEl;
            classStr = typeof tc.className === "string" ? tc.className : "";
        }
        const classes = classStr.trim().split(/\s+/).filter(Boolean);
        if (classes.length === 0 || !targetSpec) return;
        const els = collectTargetList(targetSpec);
        for (let i = 0; i < els.length; i++) {
            const el = els[i];
            if (!el || !el.classList) continue;
            for (let j = 0; j < classes.length; j++) {
                try {
                    if (want && typeof el.classList.add === "function") el.classList.add(classes[j]);
                    else if (!want && typeof el.classList.remove === "function") el.classList.remove(classes[j]);
                } catch {
                    // ignore invalid token
                }
            }
        }
    }

    _applyEntryState(entry, scrollPos, stepDt) {
        const w = this._gsap._w;
        const id = entry.id;
        const prevPos = entry.lastScrollPos;
        if (prevPos === null || stepDt <= 1e-6) {
            entry.velocity = 0;
        } else {
            entry.velocity = (scrollPos - prevPos) / stepDt;
        }
        entry.lastScrollPos = scrollPos;

        const zone = w.wasm_scrolltrigger_zone(id);
        this._applyPinVisual(entry, zone, scrollPos);
        if (entry.markers) this._positionMarkers(entry, scrollPos);
        if (prevPos !== null && scrollPos !== prevPos && entry.config.snap && typeof entry.config.snap !== "number") {
            this._scheduleRichSnap(entry, scrollPos);
        }

        const emask = w.wasm_scrolltrigger_event_mask(id);
        let cbMask = emask;
        if (this._config.limitCallbacks && cbMask) {
            // Suppress callbacks when jumping completely over a trigger without stopping inside it,
            // or during initial out-of-view sync (prevPos === null && zone !== 1).
            if ((prevPos === null && zone !== 1) ||
                ((cbMask & 1) && (cbMask & 2)) ||
                ((cbMask & 4) && (cbMask & 8))) {
                cbMask = 0;
            }
        }

        const isActiveNow = (zone === 1);
        const toggled = isActiveNow !== entry._wasActive;
        entry._wasActive = isActiveNow;
        this._applyToggleClass(entry, isActiveNow);

        let scrubCompleted = false;
        const cfg = entry.config;

        if (entry.scrubSmooth > 0) {
            const smoothProg = w.wasm_scrolltrigger_progress(id);
            let effEnd = entry.endPx;
            if (effEnd <= entry.startPx) {
                const eps = Math.max(1.0, Math.abs(entry.startPx) * 1e-12);
                effEnd = entry.startPx + eps;
            }
            let rawProg = zone === 0
                ? 0
                : (zone === 2 ? 1 : Math.max(0, Math.min(1, (scrollPos - entry.startPx) / (effEnd - entry.startPx))));
            if (zone === 1 && entry.snapInc > 0) {
                rawProg = Math.max(0, Math.min(1, Math.round(rawProg / entry.snapInc) * entry.snapInc));
            }
            const moved = entry._lastSmoothProg !== null && Math.abs(smoothProg - entry._lastSmoothProg) > 1e-7;
            if (Math.abs(smoothProg - rawProg) > 1e-5) {
                entry._scrubActive = true;
            } else if (entry._scrubActive || (moved && stepDt > 0)) {
                entry._scrubActive = false;
                scrubCompleted = true;
            }
            entry._lastSmoothProg = smoothProg;
        }

        if (cfg.animation) {
            const hs = Array.isArray(cfg.animation._handles) ? cfg.animation._handles : null;
            const bulkH = cfg.animation._bulkHandle || 0;
            if (entry.scrubEnabled) {
                const prog = w.wasm_scrolltrigger_progress(id);
                if (bulkH) {
                    w.wasm_bulk_progress(bulkH, prog);
                    this._gsap._syncDirty(true, true, true);
                } else if (hs && hs.length > 1) {
                    for (let k = 0; k < hs.length - 1; k++) {
                        w.wasm_tween_progress(hs[k], prog);
                    }
                    this._gsap._syncDirty(true, true, true);
                }
                this._gsap._syncJsPropDrivers();
            } else if (emask) {
                const applyAct = (act) => {
                    if (bulkH) {
                        if (act === 1) w.wasm_bulk_play(bulkH);
                        else if (act === 2) w.wasm_bulk_pause(bulkH);
                        else if (act === 3) w.wasm_bulk_resume(bulkH);
                        else if (act === 4) { w.wasm_bulk_progress(bulkH, 0); w.wasm_bulk_pause(bulkH); }
                        else if (act === 5) w.wasm_bulk_restart(bulkH);
                        else if (act === 6) { w.wasm_bulk_progress(bulkH, 1); w.wasm_bulk_pause(bulkH); }
                        else if (act === 7) w.wasm_bulk_reverse(bulkH);
                    } else if (hs && hs.length > 1) {
                        for (let k = 0; k < hs.length - 1; k++) {
                            const h = hs[k];
                            if (act === 1) w.wasm_tween_play(h);
                            else if (act === 2) w.wasm_tween_pause(h);
                            else if (act === 3) w.wasm_tween_resume(h);
                            else if (act === 4) { w.wasm_tween_progress(h, 0); w.wasm_tween_pause(h); }
                            else if (act === 5) w.wasm_tween_restart(h);
                            else if (act === 6) w.wasm_tween_progress(h, 1);
                            else if (act === 7) w.wasm_tween_reverse(h);
                        }
                    }
                };
                if (emask & 1) applyAct(entry.acts[0]);
                if (emask & 2) applyAct(entry.acts[1]);
                if (emask & 4) applyAct(entry.acts[2]);
                if (emask & 8) applyAct(entry.acts[3]);
                this._gsap._syncDirty(true, true, true);
                this._gsap._syncJsPropDrivers();

                // fastScrollEnd: when leaving fast past threshold, force animation to the end matching toggleActions
                if (entry.fastScrollEndThreshold > 0 && Math.abs(entry.velocity) >= entry.fastScrollEndThreshold) {
                    if (emask & 2) {
                        const leaveAct = entry.acts[1];
                        if (leaveAct === 7 || leaveAct === 4) {
                            this._forceAnimProgress(cfg.animation, 0);
                        } else if (leaveAct === 6 || leaveAct === 1 || leaveAct === 3 || leaveAct === 5 ||
                                   (leaveAct === 0 && (entry.acts[0] === 1 || entry.acts[0] === 3 || entry.acts[0] === 5))) {
                            this._forceAnimProgress(cfg.animation, 1);
                        }
                    } else if (emask & 8) {
                        const leaveBackAct = entry.acts[3];
                        if (leaveBackAct === 7 || leaveBackAct === 4) {
                            this._forceAnimProgress(cfg.animation, 0);
                        } else if (leaveBackAct === 6 || leaveBackAct === 1 || leaveBackAct === 3 || leaveBackAct === 5) {
                            this._forceAnimProgress(cfg.animation, 1);
                        }
                    }
                }
            }
        }
        return { entry, emask, cbMask, zone, toggled, scrubCompleted };
    }

    _enforcePreventOverlaps(results) {
        for (let i = 0; i < results.length; i++) {
            const { entry, emask } = results[i];
            if (!entry.overlapGroup || !((emask & 1) || (emask & 4))) continue;
            const forward = Boolean(emask & 1);
            for (const other of this._entries.values()) {
                if (other === entry || other.overlapGroup !== entry.overlapGroup || other.scrubEnabled) continue;
                if (other.scrollerEl !== entry.scrollerEl || other.horizontal !== entry.horizontal ||
                    other.containerAnimation !== entry.containerAnimation) continue;
                const otherAnim = other.config && other.config.animation;
                if (!otherAnim) continue;
                const isBefore = (other.startPx < entry.startPx) || (other.startPx === entry.startPx && other.order < entry.order);
                const isAfter = (other.startPx > entry.startPx) || (other.startPx === entry.startPx && other.order > entry.order);
                const running = this._isAnimRunning(otherAnim);
                const curP = typeof otherAnim.progress === "function" ? otherAnim.progress() : 0;
                if (forward && isBefore) {
                    const leaveAct = other.acts[1];
                    if (leaveAct === 7 || leaveAct === 4) {
                        if (running || curP > 0) this._forceAnimProgress(otherAnim, 0);
                    } else if (leaveAct === 2) {
                        if (running && typeof otherAnim.pause === "function") otherAnim.pause();
                    } else {
                        if (running || curP < 1) this._forceAnimProgress(otherAnim, 1);
                    }
                } else if (!forward && isAfter) {
                    const leaveBackAct = other.acts[3];
                    if (leaveBackAct === 7 || leaveBackAct === 4) {
                        if (running || curP > 0) this._forceAnimProgress(otherAnim, 0);
                    } else if (leaveBackAct === 6) {
                        if (running || curP < 1) this._forceAnimProgress(otherAnim, 1);
                    } else if (leaveBackAct === 2) {
                        if (running && typeof otherAnim.pause === "function") otherAnim.pause();
                    } else if (leaveBackAct === 0) {
                        if (running) this._forceAnimProgress(otherAnim, 1);
                    }
                }
            }
        }
    }

    _fireEntryCallbacks(results) {
        const w = this._gsap._w;
        for (let i = 0; i < results.length; i++) {
            const { entry, emask, cbMask, zone, toggled, scrubCompleted } = results[i];
            if (!this._entries.has(entry.id)) continue;
            const cfg = entry.config;
            const handle = entry.handle;
            if (cbMask & 1 && cfg.onEnter) cfg.onEnter(handle);
            if (!this._entries.has(entry.id)) continue;
            if (cbMask & 2 && cfg.onLeave) cfg.onLeave(handle);
            if (!this._entries.has(entry.id)) continue;
            if (cbMask & 4 && cfg.onEnterBack) cfg.onEnterBack(handle);
            if (!this._entries.has(entry.id)) continue;
            if (cbMask & 8 && cfg.onLeaveBack) cfg.onLeaveBack(handle);
            if (!this._entries.has(entry.id)) continue;
            if (toggled && cfg.onToggle) cfg.onToggle(handle);
            if (!this._entries.has(entry.id)) continue;
            if (scrubCompleted && cfg.onScrubComplete) cfg.onScrubComplete(handle);
            if (!this._entries.has(entry.id)) continue;
            if (cfg.onUpdate) cfg.onUpdate(handle);
            if (!this._entries.has(entry.id)) continue;
            if (entry.once && (zone === 2 || (emask & 2))) {
                if (entry.scrubSmooth > 0) {
                    const sp = w.wasm_scrolltrigger_progress(entry.id);
                    if (entry._scrubActive || sp < 1 - 1e-5) continue;
                }
                if (cfg.animation && !entry.scrubEnabled) {
                    this._forceAnimProgress(cfg.animation, 1);
                }
                handle.kill();
            }
        }
    }

    /**
     * Advance all window-vertical ScrollTriggers in ONE WASM call,
     * plus any custom-scroller, horizontal, or containerAnimation triggers.
     */
    update(scrollY, dt) {
        this._gsap._ensureViews();
        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        const y = scrollY !== undefined
            ? scrollY
            : (typeof window !== "undefined" ? (window.scrollY || 0) : 0);
        const stepDt = dt !== undefined
            ? dt
            : (this._lastTs ? Math.min(0.1, (now - this._lastTs) / 1000) : 1 / 60);
        this._lastTs = now;

        const w = this._gsap._w;
        let fired = w.wasm_scroll_update_all(y, stepDt);
        this._gsap._syncDirty(true, true, true);

        // Pass 1: Standard window-vertical triggers + custom scroller/horizontal/proxied triggers
        const containerEntries = [];
        const pass1Results = [];
        for (const entry of this._entries.values()) {
            if (entry.containerAnimation) {
                containerEntries.push(entry);
                continue;
            }
            const proxy = this._getProxy(entry.scrollerEl);
            if (entry.isCustomAxis || proxy) {
                const { scrollPos } = getScrollerMetrics(entry.scrollerEl, entry.horizontal, proxy);
                const pos = (scrollY !== undefined && !entry.scrollerEl && !proxy) ? scrollY : scrollPos;
                if (typeof w.wasm_scrolltrigger_update_one === "function") {
                    fired += w.wasm_scrolltrigger_update_one(entry.id, pos, stepDt);
                    this._gsap._syncDirty(true, true, true);
                }
                pass1Results.push(this._applyEntryState(entry, pos, stepDt));
            } else {
                pass1Results.push(this._applyEntryState(entry, y, stepDt));
            }
        }
        this._enforcePreventOverlaps(pass1Results);
        this._fireEntryCallbacks(pass1Results);

        // Pass 2: containerAnimation triggers (after parent scroll-scrubbed animations have updated!)
        if (containerEntries.length > 0) {
            fired += this.updateContainerAnimations(stepDt, containerEntries);
        }
        return fired;
    }

    updateContainerAnimations(dt = 1 / 60, list = null) {
        const w = this._gsap._w;
        if (typeof w.wasm_scrolltrigger_update_one !== "function") return 0;
        let fired = 0;
        const entries = list || this._entries.values();
        const pass2Results = [];
        for (const entry of entries) {
            if (!entry.containerAnimation) continue;
            const ca = entry.containerAnimation;
            const p = typeof ca.progress === "function" ? ca.progress() : 0;
            const virtualPos = p * entry.containerTravel;
            fired += w.wasm_scrolltrigger_update_one(entry.id, virtualPos, dt);
            this._gsap._syncDirty(true, true, true);
            pass2Results.push(this._applyEntryState(entry, virtualPos, dt));
        }
        this._enforcePreventOverlaps(pass2Results);
        this._fireEntryCallbacks(pass2Results);
        return fired;
    }

    /**
     * GSAP ScrollTrigger.batch(targets, vars)
     * Groups elements entering/leaving the viewport within `interval` seconds (or `batchMax`)
     * into batched callbacks (`onEnter`, `onLeave`, `onEnterBack`, `onLeaveBack`), backed by
     * the TLA+-verified C/WASM ScrollTrigger kernel.
     */
    batch(targets, vars = {}) {
        let list = [];
        if (typeof targets === "string" && typeof document !== "undefined") {
            list = Array.from(document.querySelectorAll(targets));
        } else if (Array.isArray(targets)) {
            list = targets.filter(Boolean);
        } else if (targets && typeof targets.length === "number" && typeof targets !== "string") {
            list = Array.from(targets).filter(Boolean);
        } else if (targets) {
            list = [targets];
        }

        const intervalMs = vars.interval !== undefined ? Math.max(0, Number(vars.interval) * 1000) : 100;
        const batchMax = vars.batchMax !== undefined && Number(vars.batchMax) > 0
            ? Math.floor(Number(vars.batchMax))
            : Infinity;
        const once = Boolean(vars.once);

        const queues = {
            enter: { els: [], sts: [], timer: null, cb: vars.onEnter },
            leave: { els: [], sts: [], timer: null, cb: vars.onLeave },
            enterBack: { els: [], sts: [], timer: null, cb: vars.onEnterBack },
            leaveBack: { els: [], sts: [], timer: null, cb: vars.onLeaveBack },
        };

        const flushQueue = (key) => {
            const q = queues[key];
            if (q.timer !== null) {
                clearTimeout(q.timer);
                q.timer = null;
            }
            if (q.els.length === 0) return;
            const batchEls = q.els.slice();
            const batchSts = q.sts.slice();
            q.els.length = 0;
            q.sts.length = 0;
            if (typeof q.cb === "function") {
                q.cb(batchEls, batchSts);
            }
        };

        const enqueue = (key, el, st) => {
            const q = queues[key];
            if (typeof q.cb !== "function") return;
            q.els.push(el);
            q.sts.push(st);
            if (q.els.length >= batchMax || intervalMs <= 0) {
                flushQueue(key);
            } else if (q.timer === null) {
                q.timer = setTimeout(() => flushQueue(key), intervalMs);
            }
        };

        const handles = [];
        for (let i = 0; i < list.length; i++) {
            const el = list[i];
            const stCfg = {
                trigger: el,
                start: vars.start !== undefined ? vars.start : "top bottom",
                end: vars.end !== undefined ? vars.end : "bottom top",
                scroller: vars.scroller,
                horizontal: vars.horizontal,
                markers: vars.markers,
                onRefresh: vars.onRefresh,
                onEnter: (st) => {
                    enqueue("enter", el, st);
                    if (once) st.kill();
                },
                onLeave: (st) => enqueue("leave", el, st),
                onEnterBack: (st) => enqueue("enterBack", el, st),
                onLeaveBack: (st) => enqueue("leaveBack", el, st),
            };
            handles.push(this.create(stCfg));
        }

        handles.flush = () => {
            flushQueue("enter");
            flushQueue("leave");
            flushQueue("enterBack");
            flushQueue("leaveBack");
        };
        return handles;
    }

    getById(id) {
        if (typeof id !== "string" || !id) return undefined;
        for (const entry of this._entries.values()) {
            if (entry.config && entry.config.id === id) return entry.handle;
        }
        return undefined;
    }

    sort(func) {
        const arr = Array.from(this._entries.values());
        if (typeof func === "function") {
            arr.sort((a, b) => func(a.handle, b.handle));
        } else {
            arr.sort((a, b) =>
                (b.refreshPriority - a.refreshPriority) ||
                (a.startPx - b.startPx) ||
                (a.order - b.order)
            );
        }
        this._entries.clear();
        for (let i = 0; i < arr.length; i++) {
            arr[i].order = i;
            this._entries.set(arr[i].id, arr[i]);
        }
        return arr.map((e) => e.handle);
    }

    /**
     * GSAP ScrollTrigger.observe(vars) — creates an Observer instance tracked by ScrollTrigger & active gsap.context().
     */
    observe(vars = {}) {
        let obs = null;
        if (typeof this._observerCreate === "function") {
            obs = this._observerCreate(vars);
        } else if (this._gsap && this._gsap.Observer && typeof this._gsap.Observer.create === "function") {
            obs = this._gsap.Observer.create(vars);
        } else {
            throw new Error("ScrollTrigger.observe() requires Observer plugin attached");
        }
        if (obs) {
            if (!this._observers) this._observers = new Set();
            this._observers.add(obs);
            const origKill = typeof obs.kill === "function" ? obs.kill.bind(obs) : null;
            if (origKill) {
                obs.kill = () => {
                    if (this._observers) this._observers.delete(obs);
                    return origKill();
                };
            }
            if (this._gsap && this._gsap._activeContext && typeof this._gsap._activeContext._track === "function") {
                this._gsap._activeContext._track(obs, []);
            }
        }
        return obs;
    }

    /**
     * GSAP ScrollTrigger.normalizeScroll(value)
     * - normalizeScroll()           -> returns active normalizer controller (or null)
     * - normalizeScroll(false)      -> disables & kills active normalizer, returns null
     * - normalizeScroll(true | cfg) -> enables/updates smooth wheel & touch scroll normalizer
     */
    normalizeScroll(value) {
        if (value === undefined) {
            return this._normalizer || null;
        }
        if (!value) {
            if (this._normalizer && typeof this._normalizer.kill === "function") {
                this._normalizer.kill();
            }
            this._normalizer = null;
            return null;
        }
        const cfg = (typeof value === "object" && value !== null) ? { ...value } : {};
        if (this._normalizer && typeof this._normalizer.kill === "function") {
            this._normalizer.kill();
        }
        const target = resolveEl(cfg.target) || (typeof window !== "undefined" ? window : null);
        const allowNested = Boolean(cfg.allowNestedScroll);
        const lockAxis = Boolean(cfg.lockAxis);
        const momentum = Number.isFinite(+cfg.momentum) ? Math.max(0, +cfg.momentum) : 0.92;
        const manager = this;
        let enabled = false;
        let dead = false;
        let lastTouchX = 0;
        let lastTouchY = 0;
        let touchActive = false;

        const isNestedScrollable = (el, dx, dy) => {
            const docBody = typeof document !== "undefined" ? document.body : null;
            const docEl = typeof document !== "undefined" ? document.documentElement : null;
            if (!allowNested || !el || el === target || el === docBody || el === docEl) {
                return false;
            }
            const checkHoriz = Math.abs(dx) > Math.abs(dy);
            let cur = el;
            while (cur && cur !== target && cur !== docBody && cur !== docEl) {
                const cs = typeof getComputedStyle === "function"
                    ? (() => { try { return getComputedStyle(cur); } catch { return null; } })()
                    : null;
                if (checkHoriz) {
                    if (typeof cur.scrollWidth === "number" && typeof cur.clientWidth === "number" && cur.scrollWidth > cur.clientWidth + 1) {
                        const ov = cs ? (cs.overflowX || cs.overflow || "") : "";
                        if (ov === "auto" || ov === "scroll") return true;
                    }
                } else {
                    if (typeof cur.scrollHeight === "number" && typeof cur.clientHeight === "number" && cur.scrollHeight > cur.clientHeight + 1) {
                        const ov = cs ? (cs.overflowY || cs.overflow || "") : "";
                        if (ov === "auto" || ov === "scroll") return true;
                    }
                }
                cur = cur.parentNode;
            }
            return false;
        };

        const applyDelta = (rawDx, rawDy, e) => {
            if (allowNested && isNestedScrollable(e.target, rawDx, rawDy)) return;
            const useX = lockAxis && Math.abs(rawDx) > Math.abs(rawDy);
            const deltaY = useX ? 0 : rawDy;
            const deltaX = (lockAxis && !useX) ? 0 : rawDx;
            if (typeof e.preventDefault === "function" && e.cancelable !== false) {
                e.preventDefault();
            }
            if (target && typeof target.scrollBy === "function") {
                target.scrollBy(deltaX, deltaY);
            } else if (target && typeof target.scrollTop === "number") {
                target.scrollTop = Math.max(0, target.scrollTop + deltaY);
                if (typeof target.scrollLeft === "number") {
                    target.scrollLeft = Math.max(0, target.scrollLeft + deltaX);
                }
            }
            manager.update();
        };

        const onWheel = (e) => {
            if (!enabled || dead) return;
            let scale = 1;
            if (e.deltaMode === 1) scale = 16;
            else if (e.deltaMode === 2) scale = (typeof window !== "undefined" && window.innerHeight) ? window.innerHeight : 800;
            const dx = (Number.isFinite(e.deltaX) ? e.deltaX : 0) * scale;
            const dy = (Number.isFinite(e.deltaY) ? e.deltaY : 0) * scale;
            applyDelta(dx, dy, e);
        };

        const onTouchStart = (e) => {
            if (!enabled || dead || !e.touches || e.touches.length === 0) return;
            touchActive = true;
            lastTouchX = e.touches[0].clientX || 0;
            lastTouchY = e.touches[0].clientY || 0;
        };
        const onTouchMove = (e) => {
            if (!enabled || dead || !touchActive || !e.touches || e.touches.length === 0) return;
            const cx = e.touches[0].clientX || 0;
            const cy = e.touches[0].clientY || 0;
            const dx = lastTouchX - cx;
            const dy = lastTouchY - cy;
            lastTouchX = cx;
            lastTouchY = cy;
            applyDelta(dx, dy, e);
        };
        const onTouchEnd = () => { touchActive = false; };

        const controller = {
            target,
            config: { ...cfg, allowNestedScroll: allowNested, lockAxis, momentum },
            get isEnabled() { return enabled && !dead; },
            enable() {
                if (dead || enabled) return controller;
                enabled = true;
                if (target && typeof target.addEventListener === "function") {
                    target.addEventListener("wheel", onWheel, { passive: false });
                    target.addEventListener("touchstart", onTouchStart, { passive: true });
                    target.addEventListener("touchmove", onTouchMove, { passive: false });
                    target.addEventListener("touchend", onTouchEnd, { passive: true });
                    target.addEventListener("touchcancel", onTouchEnd, { passive: true });
                }
                return controller;
            },
            disable() {
                if (!enabled) return controller;
                enabled = false;
                touchActive = false;
                if (target && typeof target.removeEventListener === "function") {
                    target.removeEventListener("wheel", onWheel);
                    target.removeEventListener("touchstart", onTouchStart);
                    target.removeEventListener("touchmove", onTouchMove);
                    target.removeEventListener("touchend", onTouchEnd);
                    target.removeEventListener("touchcancel", onTouchEnd);
                }
                return controller;
            },
            kill() {
                controller.disable();
                dead = true;
                if (manager._normalizer === controller) {
                    manager._normalizer = null;
                }
            },
        };
        controller.enable();
        this._normalizer = controller;
        return controller;
    }

    /**
     * GSAP ScrollTrigger.isInViewport(element, proportion = 0, horizontal = false)
     * Returns true if the element is within BOTH viewport axes and at least `proportion` (0..1)
     * along the primary axis (clamped to viewport size) is visible.
     */
    isInViewport(element, proportion = 0, horizontal = false) {
        const el = resolveEl(element);
        if (!el || typeof el.getBoundingClientRect !== "function") return false;
        const winW = (typeof window !== "undefined" && window.innerWidth) || (typeof document !== "undefined" && document.documentElement && document.documentElement.clientWidth) || 0;
        const winH = (typeof window !== "undefined" && window.innerHeight) || (typeof document !== "undefined" && document.documentElement && document.documentElement.clientHeight) || 0;
        const size = horizontal ? winW : winH;
        const perpSize = horizontal ? winH : winW;
        if (size <= 0) return false;
        const rect = el.getBoundingClientRect();
        const start = horizontal ? rect.left : rect.top;
        const end = horizontal ? rect.right : rect.bottom;
        if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
        if (perpSize > 0) {
            const pStart = horizontal ? rect.top : rect.left;
            const pEnd = horizontal ? rect.bottom : rect.right;
            if (Number.isFinite(pStart) && Number.isFinite(pEnd)) {
                const pSize = Math.max(0, pEnd - pStart);
                if (pSize > 0 ? (pEnd <= 0 || pStart >= perpSize) : (pStart < 0 || pStart > perpSize)) {
                    return false;
                }
            }
        }
        const elSize = Math.max(0, end - start);
        const prop = Number.isFinite(+proportion) ? Math.max(0, Math.min(1, +proportion)) : 0;
        if (elSize <= 0) {
            return start >= 0 && start <= size;
        }
        if (prop <= 0) {
            return end > 0 && start < size;
        }
        const visible = Math.min(end, size) - Math.max(start, 0);
        const required = Math.min(elSize, size) * prop;
        return visible > 0 && visible >= required - 1e-6;
    }

    /**
     * GSAP ScrollTrigger.positionInViewport(element, referencePoint = "center", horizontal = false)
     * Returns where `referencePoint` of `element` sits inside the viewport (0 = top/left, 0.5 = center, 1 = bottom/right).
     */
    positionInViewport(element, referencePoint = "center", horizontal = false) {
        const el = resolveEl(element);
        if (!el || typeof el.getBoundingClientRect !== "function") return NaN;
        const size = horizontal
            ? ((typeof window !== "undefined" && window.innerWidth) || (typeof document !== "undefined" && document.documentElement && document.documentElement.clientWidth) || 0)
            : ((typeof window !== "undefined" && window.innerHeight) || (typeof document !== "undefined" && document.documentElement && document.documentElement.clientHeight) || 0);
        if (size <= 0) return NaN;
        const rect = el.getBoundingClientRect();
        const start = horizontal ? rect.left : rect.top;
        const end = horizontal ? rect.right : rect.bottom;
        if (!Number.isFinite(start) || !Number.isFinite(end)) return NaN;
        const elSize = end - start;
        let frac = 0.5;
        if (typeof referencePoint === "number") {
            frac = Number.isFinite(referencePoint) ? referencePoint : 0.5;
        } else if (typeof referencePoint === "string") {
            const r = referencePoint.trim().toLowerCase();
            if (r === "top" || r === "left") frac = 0;
            else if (r === "bottom" || r === "right") frac = 1;
            else if (r === "center" || r === "") frac = 0.5;
            else if (r.endsWith("%")) {
                const pct = parseFloat(r);
                frac = Number.isFinite(pct) ? pct / 100 : 0.5;
            } else {
                const n = parseFloat(r);
                frac = Number.isFinite(n) ? n : 0.5;
            }
        }
        return (start + elSize * frac) / size;
    }

    /**
     * GSAP ScrollTrigger.saveStyles(targets)
     * Records baseline inline styles for elements before ScrollTrigger/matchMedia modifies them.
     */
    saveStyles(targets) {
        if (!this._savedStyles) this._savedStyles = new Map();
        const els = collectTargetList(targets);
        for (let i = 0; i < els.length; i++) {
            const el = els[i];
            if (!el || typeof el !== "object" || !el.style || this._savedStyles.has(el)) continue;
            if (typeof el.style.cssText === "string") {
                this._savedStyles.set(el, { hasCssText: true, cssText: el.style.cssText, styleSnap: null });
            } else {
                this._savedStyles.set(el, { hasCssText: false, cssText: "", styleSnap: { ...el.style } });
            }
        }
        return this;
    }

    /**
     * Restores inline styles previously captured by ScrollTrigger.saveStyles().
     */
    revertSavedStyles(targets, clear = false) {
        if (!this._savedStyles || this._savedStyles.size === 0) return this;
        const restoreOne = (el, rec) => {
            if (!el || !el.style || !rec) return;
            if (rec.hasCssText) {
                el.style.cssText = rec.cssText;
            } else if (rec.styleSnap) {
                for (const k of Object.keys(el.style)) {
                    if (!Object.hasOwn(rec.styleSnap, k)) delete el.style[k];
                }
                for (const k of Object.keys(rec.styleSnap)) {
                    el.style[k] = rec.styleSnap[k];
                }
            }
        };
        if (targets === undefined) {
            for (const [el, rec] of this._savedStyles.entries()) {
                restoreOne(el, rec);
            }
            if (clear) this._savedStyles.clear();
        } else {
            const list = collectTargetList(targets);
            for (let i = 0; i < list.length; i++) {
                const el = list[i];
                if (this._savedStyles.has(el)) {
                    restoreOne(el, this._savedStyles.get(el));
                    if (clear) this._savedStyles.delete(el);
                }
            }
        }
        return this;
    }

    /**
     * GSAP ScrollTrigger.scrollerProxy(scroller, vars)
     * Hijacks scrollTop/scrollLeft/getBoundingClientRect/pinType/fixedMarkers for virtual/smooth scrollers.
     */
    scrollerProxy(scroller, vars) {
        const key = this._normalizeScrollerKey(scroller);
        if (!key) return null;
        if (vars === undefined) {
            return this._proxies.get(key) || null;
        }
        const w = this._gsap._w;
        if (vars === null || vars === false) {
            this._proxies.delete(key);
            for (const entry of this._entries.values()) {
                if (entry.containerAnimation) continue;
                if (this._normalizeScrollerKey(entry.scrollerEl) === key) {
                    const nextCustom = !!(entry.scrollerEl || entry.horizontal);
                    if (nextCustom !== entry.isCustomAxis) {
                        entry.isCustomAxis = nextCustom;
                        if (typeof w.wasm_scrolltrigger_set_custom_axis === "function") {
                            w.wasm_scrolltrigger_set_custom_axis(entry.id, nextCustom ? 1 : 0);
                        }
                    }
                    entry.pinType = entry.config.pinType || (entry.scrollerEl ? "transform" : "fixed");
                }
            }
            return null;
        }
        if (typeof vars !== "object") return null;
        const proxy = {
            scrollTop: typeof vars.scrollTop === "function" ? vars.scrollTop : null,
            scrollLeft: typeof vars.scrollLeft === "function" ? vars.scrollLeft : null,
            getBoundingClientRect: typeof vars.getBoundingClientRect === "function" ? vars.getBoundingClientRect : null,
            pinType: (vars.pinType === "fixed" || vars.pinType === "transform") ? vars.pinType : null,
            fixedMarkers: Boolean(vars.fixedMarkers),
            scrollHeight: typeof vars.scrollHeight === "function"
                ? vars.scrollHeight
                : (vars.scrollHeight !== undefined && Number.isFinite(+vars.scrollHeight) ? +vars.scrollHeight : null),
            scrollWidth: typeof vars.scrollWidth === "function"
                ? vars.scrollWidth
                : (vars.scrollWidth !== undefined && Number.isFinite(+vars.scrollWidth) ? +vars.scrollWidth : null),
        };
        this._proxies.set(key, proxy);
        for (const entry of this._entries.values()) {
            if (entry.containerAnimation) continue;
            if (this._normalizeScrollerKey(entry.scrollerEl) === key) {
                if (!entry.isCustomAxis) {
                    entry.isCustomAxis = true;
                    if (typeof w.wasm_scrolltrigger_set_custom_axis === "function") {
                        w.wasm_scrolltrigger_set_custom_axis(entry.id, 1);
                    }
                }
                entry.pinType = entry.config.pinType || proxy.pinType || (entry.scrollerEl ? "transform" : "fixed");
            }
        }
        return proxy;
    }

    /**
     * GSAP ScrollTrigger.config(vars)
     * Configures limitCallbacks, ignoreMobileResize, autoRefreshEvents, and syncInterval.
     */
    config(vars) {
        if (vars && typeof vars === "object") {
            let rebindAuto = false;
            if (vars.limitCallbacks !== undefined) this._config.limitCallbacks = Boolean(vars.limitCallbacks);
            if (vars.ignoreMobileResize !== undefined) this._config.ignoreMobileResize = Boolean(vars.ignoreMobileResize);
            if (typeof vars.autoRefreshEvents === "string") {
                this._config.autoRefreshEvents = vars.autoRefreshEvents;
                rebindAuto = true;
            }
            if (vars.syncInterval !== undefined && Number.isFinite(+vars.syncInterval) && +vars.syncInterval >= 0) {
                this._config.syncInterval = +vars.syncInterval;
            }
            if (rebindAuto && this._hasDomLayoutEntries) {
                this._syncAutoRefreshListeners();
            }
        }
        return { ...this._config };
    }

    /**
     * GSAP ScrollTrigger.maxScroll(element, horizontal?)
     * Returns the maximum scroll distance (in pixels) for the window, element, or registered scrollerProxy.
     */
    maxScroll(element, horizontal = false) {
        const horiz = Boolean(horizontal);
        const win = typeof window !== "undefined" ? window : null;
        const doc = typeof document !== "undefined" ? document : null;
        const el = (element === undefined || element === null) ? null : resolveEl(element);
        if (element !== undefined && element !== null && !el) return 0;
        const proxy = this._getProxy(el);
        const { vpSize } = getScrollerMetrics(el, horiz, proxy);
        if (proxy) {
            const extProp = horiz ? proxy.scrollWidth : proxy.scrollHeight;
            if (extProp !== null) {
                const ext = typeof extProp === "function" ? +extProp() : +extProp;
                if (Number.isFinite(ext)) return Math.max(0, ext - vpSize);
            }
        }
        if (el && el !== win && el !== doc && (!doc || (el !== doc.documentElement && el !== doc.body))) {
            const total = horiz ? (el.scrollWidth || 0) : (el.scrollHeight || 0);
            const client = (proxy && proxy.getBoundingClientRect)
                ? vpSize
                : (horiz ? (el.clientWidth || vpSize || 0) : (el.clientHeight || vpSize || 0));
            return Math.max(0, total - client);
        }
        const docEl = doc ? doc.documentElement : null;
        const body = doc ? doc.body : null;
        const total = horiz
            ? Math.max((docEl && docEl.scrollWidth) || 0, (body && body.scrollWidth) || 0)
            : Math.max((docEl && docEl.scrollHeight) || 0, (body && body.scrollHeight) || 0);
        return Math.max(0, total - vpSize);
    }

    clearScrollMemory() {
        for (const entry of this._entries.values()) {
            const wasAnt = entry._pinAnticipated;
            entry.lastScrollPos = null;
            entry.velocity = 0;
            this._clearAnticipateTimer(entry);
            if (wasAnt) {
                entry._pinAnticipated = 0;
                const zone = this._gsap._w.wasm_scrolltrigger_zone(entry.id);
                this._applyPinVisual(entry, zone, entry.startPx);
            }
        }
    }

    getAll() {
        return Array.from(this._entries.values(), (entry) => entry.handle);
    }

    killAll() {
        if (this._syncTimer !== null) {
            clearTimeout(this._syncTimer);
            this._syncTimer = null;
        }
        if (this._savedStyles) {
            this._savedStyles.clear();
        }
        if (this._normalizer && typeof this._normalizer.kill === "function") {
            this._normalizer.kill();
            this._normalizer = null;
        }
        if (this._observers) {
            for (const obs of Array.from(this._observers)) {
                if (obs && typeof obs.kill === "function") obs.kill();
            }
            this._observers.clear();
        }
        for (const entry of Array.from(this._entries.values())) {
            entry.handle.kill();
        }
        for (const [el, fn] of this._scrollerListeners.entries()) {
            if (typeof el.removeEventListener === "function") el.removeEventListener("scroll", fn);
        }
        this._scrollerListeners.clear();
        if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
            if (this._listeningScroll) window.removeEventListener("scroll", this._onScroll);
        }
        this._listeningScroll = false;
        this._hasDomLayoutEntries = false;
        this._detachAutoRefreshListeners();
        if (this._resizeObserver) {
            this._resizeObserver.disconnect();
            this._resizeObserver = null;
        }
    }

    reset() {
        this.killAll();
        if (this._proxies) this._proxies.clear();
        this._config = {
            limitCallbacks: false,
            ignoreMobileResize: false,
            autoRefreshEvents: "visibilitychange,DOMContentLoaded,load,resize",
            syncInterval: 40,
        };
        this._lastWinW = typeof window !== "undefined" ? (window.innerWidth || 0) : 0;
        this._lastWinH = typeof window !== "undefined" ? (window.innerHeight || 0) : 0;
        this._lastScrollEventMs = -Infinity;
    }
}
