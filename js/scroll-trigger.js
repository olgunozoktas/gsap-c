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
    if (typeof target === "string" && typeof document !== "undefined") {
        return document.querySelector(target);
    }
    return typeof target === "object" ? target : null;
}

function computeBoundPx(spec, triggerOrigin, triggerSize, viewportSize, fallbackStart) {
    if (typeof spec === "function") spec = spec();
    if (typeof spec === "number") return Number.isFinite(spec) ? spec : 0;
    const s = String(spec || "top bottom").trim();
    if (s.startsWith("+=")) {
        const raw = s.slice(2).trim();
        if (raw.endsWith("%")) {
            const pct = parseFloat(raw);
            return fallbackStart + (Number.isFinite(pct) ? (pct / 100) * triggerSize : 0);
        }
        const delta = parseFloat(raw);
        return fallbackStart + (Number.isFinite(delta) ? delta : 0);
    }
    if (s.startsWith("-=")) {
        const raw = s.slice(2).trim();
        if (raw.endsWith("%")) {
            const pct = parseFloat(raw);
            return fallbackStart - (Number.isFinite(pct) ? (pct / 100) * triggerSize : 0);
        }
        const delta = parseFloat(raw);
        return fallbackStart - (Number.isFinite(delta) ? delta : 0);
    }
    const parts = s.split(/\s+/);
    const elOffset = parseAnchor(parts[0] || "top", triggerSize);
    const vpOffset = parseAnchor(parts[1] || "bottom", viewportSize);
    return triggerOrigin + elOffset - vpOffset;
}

function getScrollerMetrics(scroller, horizontal) {
    if (scroller && scroller !== (typeof window !== "undefined" ? window : null)) {
        const rect = typeof scroller.getBoundingClientRect === "function"
            ? scroller.getBoundingClientRect()
            : { top: 0, left: 0, width: scroller.clientWidth || 800, height: scroller.clientHeight || 800 };
        return {
            scrollPos: horizontal ? (scroller.scrollLeft || 0) : (scroller.scrollTop || 0),
            vpSize: horizontal ? (scroller.clientWidth || rect.width || 800) : (scroller.clientHeight || rect.height || 800),
            originOffset: horizontal ? rect.left : rect.top,
        };
    }
    const win = typeof window !== "undefined" ? window : null;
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
        this._listening = false;
        this._resizeObserver = null;
        this._lastTs = 0;
        this._onScroll = () => this.update();
        this._onResize = () => this.refresh();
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

    _removePinSpacer(entry) {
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
            } else if (entry.triggerEl && typeof entry.triggerEl.offsetLeft === "number") {
                const elOrigin = entry.triggerEl.offsetLeft;
                const elSize = entry.triggerEl.offsetWidth || 100;
                const vpSize = (entry.containerEl && entry.containerEl.clientWidth) ||
                    (typeof window !== "undefined" ? (window.innerWidth || 1000) : 1000);
                entry.startPx = computeBoundPx(cfg.start ?? "left right", elOrigin, elSize, vpSize, 0);
            } else {
                entry.startPx = 0;
            }
            if (typeof cfg.end === "number" && Number.isFinite(cfg.end)) {
                entry.endPx = cfg.end;
            } else if (entry.endTriggerEl && typeof entry.endTriggerEl.offsetLeft === "number") {
                const endOrigin = entry.endTriggerEl.offsetLeft;
                const endSize = entry.endTriggerEl.offsetWidth || 100;
                const vpSize = (entry.containerEl && entry.containerEl.clientWidth) ||
                    (typeof window !== "undefined" ? (window.innerWidth || 1000) : 1000);
                entry.endPx = computeBoundPx(cfg.end ?? "right left", endOrigin, endSize, vpSize, entry.startPx);
            } else if (entry.triggerEl && typeof entry.triggerEl.offsetLeft === "number") {
                const elOrigin = entry.triggerEl.offsetLeft;
                const elSize = entry.triggerEl.offsetWidth || 100;
                const vpSize = (entry.containerEl && entry.containerEl.clientWidth) ||
                    (typeof window !== "undefined" ? (window.innerWidth || 1000) : 1000);
                entry.endPx = computeBoundPx(cfg.end ?? "right left", elOrigin, elSize, vpSize, entry.startPx);
            } else {
                entry.endPx = entry.startPx + 500;
            }
            return;
        }

        const { scrollPos, vpSize, originOffset } = getScrollerMetrics(entry.scrollerEl, horiz);

        let startPx = typeof cfg.start === "number" && Number.isFinite(cfg.start) ? cfg.start : 0;
        let endPx = typeof cfg.end === "number" && Number.isFinite(cfg.end) ? cfg.end : 500;

        if (entry.triggerEl && typeof entry.triggerEl.getBoundingClientRect === "function") {
            const rect = entry.triggerEl.getBoundingClientRect();
            const origin = (horiz ? rect.left : rect.top) - originOffset + scrollPos;
            const size = horiz ? rect.width : rect.height;
            startPx = computeBoundPx(cfg.start ?? (horiz ? "left right" : "top bottom"), origin, size, vpSize, 0);

            if (entry.endTriggerEl && typeof entry.endTriggerEl.getBoundingClientRect === "function") {
                const er = entry.endTriggerEl.getBoundingClientRect();
                const eOrigin = (horiz ? er.left : er.top) - originOffset + scrollPos;
                const eSize = horiz ? er.width : er.height;
                endPx = computeBoundPx(cfg.end ?? (horiz ? "right left" : "bottom top"), eOrigin, eSize, vpSize, startPx);
            } else {
                endPx = computeBoundPx(cfg.end ?? (horiz ? "right left" : "bottom top"), origin, size, vpSize, startPx);
            }
        } else if (entry.endTriggerEl && typeof entry.endTriggerEl.getBoundingClientRect === "function") {
            const er = entry.endTriggerEl.getBoundingClientRect();
            const eOrigin = (horiz ? er.left : er.top) - originOffset + scrollPos;
            const eSize = horiz ? er.width : er.height;
            endPx = computeBoundPx(cfg.end ?? (horiz ? "right left" : "bottom top"), eOrigin, eSize, vpSize, startPx);
        }

        if (entry.pinEl && typeof entry.pinEl.getBoundingClientRect === "function") {
            const pr = entry.pinEl.getBoundingClientRect();
            entry.pinRect = { top: pr.top, left: pr.left, width: pr.width, height: pr.height };
        }
        entry.startPx = startPx;
        entry.endPx = endPx;
    }

    _applyPinVisual(entry, zone, scrollPos) {
        if (!entry.pinEl || !entry.pinEl.style) return;
        const dist = Math.max(0, entry.endPx - entry.startPx);
        const st = entry.pinEl.style;
        const pinType = entry.pinType;

        if (zone === 1) {
            if (entry.pinState !== 1) {
                if (!entry.savedPinStyles) entry.savedPinStyles = savePinStyles(entry.pinEl);
                if (pinType === "fixed") {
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
        } else if (zone === 2) {
            if (entry.pinState !== 2) {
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
        const pinType = config.pinType || (scrollerEl ? "transform" : "fixed");
        const isCustomAxis = !!(containerAnimation || scrollerEl || horizontal);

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
            pinState: 0,
            savedPinStyles: null,
            horizontal,
            containerAnimation,
            containerEl,
            containerTravel: 1000,
            isCustomAxis,
            startPx: 0,
            endPx: 500,
            scrubEnabled: scrub >= 0,
            acts,
            wasPinned: false,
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

        // GSAP parity: pause attached animation when scrubbed or not yet entered
        if (anim && typeof anim.pause === "function") {
            if (scrub >= 0 || w.wasm_scrolltrigger_zone(id) === 0) {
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
            get pinActive() { return w.wasm_scrolltrigger_pin_active(id) === 1; },
            get direction() { return w.wasm_scrolltrigger_direction(id); },
            get spacer() { return entry.pinSpacer; },
            refresh() { self.refresh(); },
            kill() {
                w.wasm_scrolltrigger_kill(id);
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
        this._attachListeners(entry);

        return handle;
    }

    _attachListeners(entry) {
        if (typeof window !== "undefined" && !this._listening) {
            this._listening = true;
            window.addEventListener("scroll", this._onScroll, { passive: true });
            window.addEventListener("resize", this._onResize, { passive: true });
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

        // 1. Temporarily clear active pin transforms/positions & spacer paddings so layout measures cleanly
        for (const entry of ordered) {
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
            if (entry.config.invalidateOnRefresh && entry.config.animation && typeof entry.config.animation.restart === "function") {
                entry.config.animation.restart();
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

    _processEntryPostUpdate(entry, scrollPos) {
        const w = this._gsap._w;
        const id = entry.id;
        const handle = entry.handle;
        const zone = w.wasm_scrolltrigger_zone(id);
        this._applyPinVisual(entry, zone, scrollPos);

        const emask = w.wasm_scrolltrigger_event_mask(id);
        const cfg = entry.config;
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
            }
        }
        if (emask & 1 && cfg.onEnter) cfg.onEnter(handle);
        if (emask & 2 && cfg.onLeave) cfg.onLeave(handle);
        if (emask & 4 && cfg.onEnterBack) cfg.onEnterBack(handle);
        if (emask & 8 && cfg.onLeaveBack) cfg.onLeaveBack(handle);
        if (cfg.onUpdate) cfg.onUpdate(handle);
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

        // Pass 1: Standard window-vertical triggers + custom scroller/horizontal triggers
        const containerEntries = [];
        for (const entry of this._entries.values()) {
            if (entry.containerAnimation) {
                containerEntries.push(entry);
                continue;
            }
            if (entry.isCustomAxis) {
                const { scrollPos } = getScrollerMetrics(entry.scrollerEl, entry.horizontal);
                const pos = (scrollY !== undefined && !entry.scrollerEl) ? scrollY : scrollPos;
                if (typeof w.wasm_scrolltrigger_update_one === "function") {
                    fired += w.wasm_scrolltrigger_update_one(entry.id, pos, stepDt);
                    this._gsap._syncDirty(true, true, true);
                }
                this._processEntryPostUpdate(entry, pos);
            } else {
                this._processEntryPostUpdate(entry, y);
            }
        }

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
        for (const entry of entries) {
            if (!entry.containerAnimation) continue;
            const ca = entry.containerAnimation;
            const p = typeof ca.progress === "function" ? ca.progress() : 0;
            const virtualPos = p * entry.containerTravel;
            fired += w.wasm_scrolltrigger_update_one(entry.id, virtualPos, dt);
            this._gsap._syncDirty(true, true, true);
            this._processEntryPostUpdate(entry, virtualPos);
        }
        return fired;
    }

    getAll() {
        return Array.from(this._entries.values(), (entry) => entry.handle);
    }

    killAll() {
        for (const entry of Array.from(this._entries.values())) {
            entry.handle.kill();
        }
        for (const [el, fn] of this._scrollerListeners.entries()) {
            if (typeof el.removeEventListener === "function") el.removeEventListener("scroll", fn);
        }
        this._scrollerListeners.clear();
        if (this._resizeObserver) {
            this._resizeObserver.disconnect();
            this._resizeObserver = null;
        }
    }
}
