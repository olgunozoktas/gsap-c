// Hybrid ScrollTrigger JS Adapter backed by GSAP-C WASM ScrollTrigger Core.
// Computes DOM start/end pixel thresholds and delegates all zone transitions,
// pin state, smooth exponential scrub, snap, and animation control to ONE WASM call.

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
    if (token === "top" || token === "left") return 0;
    if (token === "center") return size * 0.5;
    if (token === "bottom" || token === "right") return size;
    if (token.endsWith("%")) {
        const pct = parseFloat(token);
        return Number.isFinite(pct) ? (pct / 100) * size : 0;
    }
    const n = parseFloat(token);
    return Number.isFinite(n) ? n : 0;
}

function computeBoundPx(spec, triggerTop, triggerHeight, viewportHeight, fallbackStart) {
    if (typeof spec === "number") return Number.isFinite(spec) ? spec : 0;
    const s = String(spec || "top bottom").trim();
    if (s.startsWith("+=")) {
        const delta = parseFloat(s.slice(2));
        return fallbackStart + (Number.isFinite(delta) ? delta : 0);
    }
    const parts = s.split(/\s+/);
    const elOffset = parseAnchor(parts[0] || "top", triggerHeight);
    const vpOffset = parseAnchor(parts[1] || "bottom", viewportHeight);
    return triggerTop + elOffset - vpOffset;
}

export class ScrollTriggerManager {
    constructor(gsap) {
        this._gsap = gsap;
        this._entries = new Map();
        this._listening = false;
        this._lastTs = 0;
        this._onScroll = () => this.update();
        this._onResize = () => this.refresh();
    }

    create(config = {}) {
        this._gsap._ensureViews();
        const w = this._gsap._w;
        const anim = config.animation || null;
        const animHandle = anim ? anim._h : 0;
        const isTimeline = anim && typeof anim.addLabel === "function" ? 1 : 0;

        let startPx = typeof config.start === "number" && Number.isFinite(config.start) ? config.start : 0;
        let endPx = typeof config.end === "number" && Number.isFinite(config.end) ? config.end : 500;

        const triggerEl = typeof config.trigger === "string" && typeof document !== "undefined"
            ? document.querySelector(config.trigger)
            : config.trigger || null;

        if (triggerEl && typeof triggerEl.getBoundingClientRect === "function") {
            const rect = triggerEl.getBoundingClientRect();
            const scrollY = typeof window !== "undefined" ? (window.scrollY || 0) : 0;
            const vpH = typeof window !== "undefined" ? (window.innerHeight || 800) : 800;
            const topDoc = rect.top + scrollY;
            startPx = computeBoundPx(config.start ?? "top bottom", topDoc, rect.height, vpH, 0);
            endPx = computeBoundPx(config.end ?? "bottom top", topDoc, rect.height, vpH, startPx);
        }

        let scrub = -1;
        if (config.scrub === true) scrub = 0;
        else if (typeof config.scrub === "number" && Number.isFinite(config.scrub)) scrub = Math.max(0, config.scrub);

        const snapInc = typeof config.snap === "number" && Number.isFinite(config.snap) ? config.snap : 0;
        const pinEl = config.pin === true ? triggerEl : (config.pin || null);
        const pinEnabled = pinEl ? 1 : 0;
        const acts = parseToggleActions(config.toggleActions);

        const id = w.wasm_scrolltrigger_create(
            animHandle, isTimeline, startPx, endPx, scrub, snapInc, pinEnabled,
            acts[0], acts[1], acts[2], acts[3]
        );
        if (!id) throw new Error("ScrollTrigger: pool exhausted");

        // GSAP parity: pause attached animation when scrubbed or not yet entered
        if (anim && typeof anim.pause === "function") {
            if (scrub >= 0 || w.wasm_scrolltrigger_zone(id) === 0) {
                anim.pause();
            }
        }

        const self = this;
        const entry = {
            id,
            config,
            triggerEl,
            pinEl,
            startPx,
            endPx,
            scrubEnabled: scrub >= 0,
            acts,
            wasPinned: false,
            prevOrigPos: "",
            prevOrigTop: "",
            handle: null,
        };

        const handle = {
            id,
            get start() { return entry.startPx; },
            get end() { return entry.endPx; },
            get progress() { return w.wasm_scrolltrigger_progress(id); },
            get isActive() { return w.wasm_scrolltrigger_zone(id) === 1; },
            get pinActive() { return w.wasm_scrolltrigger_pin_active(id) === 1; },
            get direction() { return w.wasm_scrolltrigger_direction(id); },
            kill() {
                w.wasm_scrolltrigger_kill(id);
                if (entry.pinEl && entry.wasPinned) {
                    entry.pinEl.style.position = entry.prevOrigPos;
                    entry.pinEl.style.top = entry.prevOrigTop;
                    entry.wasPinned = false;
                }
                self._entries.delete(id);
            },
        };
        entry.handle = handle;
        this._entries.set(id, entry);
        this._attachListeners();

        return handle;
    }

    _attachListeners() {
        if (this._listening || typeof window === "undefined") return;
        this._listening = true;
        window.addEventListener("scroll", this._onScroll, { passive: true });
        window.addEventListener("resize", this._onResize, { passive: true });
    }

    refresh() {
        if (typeof window === "undefined") return;
        this._gsap._ensureViews();
        const scrollY = window.scrollY || 0;
        const vpH = window.innerHeight || 800;
        for (const entry of this._entries.values()) {
            if (entry.triggerEl && typeof entry.triggerEl.getBoundingClientRect === "function") {
                const rect = entry.triggerEl.getBoundingClientRect();
                const topDoc = rect.top + scrollY;
                entry.startPx = computeBoundPx(entry.config.start ?? "top bottom", topDoc, rect.height, vpH, 0);
                entry.endPx = computeBoundPx(entry.config.end ?? "bottom top", topDoc, rect.height, vpH, entry.startPx);
                this._gsap._w.wasm_scrolltrigger_set_bounds(entry.id, entry.startPx, entry.endPx);
            }
        }
    }

    /**
     * Advance all ScrollTriggers at `scrollY` and delta-time `dt` in ONE WASM call.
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
        const fired = w.wasm_scroll_update_all(y, stepDt);
        this._gsap._syncDirty(true, true, true);

        for (const entry of this._entries.values()) {
            const id = entry.id;
            const handle = entry.handle;
            const pinned = w.wasm_scrolltrigger_pin_active(id) === 1;
            if (entry.pinEl && pinned !== entry.wasPinned) {
                if (pinned) {
                    entry.prevOrigPos = entry.pinEl.style.position || "";
                    entry.prevOrigTop = entry.pinEl.style.top || "";
                    entry.pinEl.style.position = "fixed";
                    entry.pinEl.style.top = "0px";
                } else {
                    entry.pinEl.style.position = entry.prevOrigPos;
                    entry.pinEl.style.top = entry.prevOrigTop;
                }
                entry.wasPinned = pinned;
            }

            const emask = w.wasm_scrolltrigger_event_mask(id);
            const cfg = entry.config;
            if (cfg.animation && Array.isArray(cfg.animation._handles) && cfg.animation._handles.length > 1) {
                const hs = cfg.animation._handles;
                if (entry.scrubEnabled) {
                    const prog = w.wasm_scrolltrigger_progress(id);
                    for (let k = 0; k < hs.length - 1; k++) {
                        w.wasm_tween_progress(hs[k], prog);
                    }
                    this._gsap._syncDirty(true, true, true);
                } else if (emask) {
                    const applyAct = (act) => {
                        for (let k = 0; k < hs.length - 1; k++) {
                            const h = hs[k];
                            if (act === 1) w.wasm_tween_play(h);
                            else if (act === 2) w.wasm_tween_pause(h);
                            else if (act === 3) w.wasm_tween_resume(h);
                            else if (act === 4) { w.wasm_tween_progress(h, 0); w.wasm_tween_pause(h); }
                            else if (act === 5) w.wasm_tween_restart(h);
                            else if (act === 6) { w.wasm_tween_progress(h, 1); w.wasm_tween_pause(h); }
                            else if (act === 7) w.wasm_tween_reverse(h);
                        }
                    };
                    if (emask & 1) applyAct(entry.acts[0]);
                    if (emask & 2) applyAct(entry.acts[1]);
                    if (emask & 4) applyAct(entry.acts[2]);
                    if (emask & 8) applyAct(entry.acts[3]);
                    this._gsap._syncDirty(true, true, true);
                }
            }
            if (emask & 1 && cfg.onEnter) cfg.onEnter(handle);
            if (emask & 2 && cfg.onLeave) cfg.onLeave(handle);
            if (emask & 4 && cfg.onEnterBack) cfg.onEnterBack(handle);
            if (emask & 8 && cfg.onLeaveBack) cfg.onLeaveBack(handle);

            if (cfg.onUpdate) {
                cfg.onUpdate(handle);
            }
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
    }
}
