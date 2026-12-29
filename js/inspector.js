// GSAP-C Development-Only Interactive Timeline & Stage-Cost Inspector
// IMPORTANT: Explicitly excluded from production docs/release bundles & npm publish files.
// Depth-safe under nested tick()/callback reentrancy; restores prototype cleanly on detach().

const nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export function attachDevInspector(gsap, { maxHistory = 240 } = {}) {
    if (!gsap || typeof gsap.tick !== "function") {
        throw new TypeError("attachDevInspector expects a GSAP-C engine instance");
    }

    const hadOwnTick = Object.hasOwn(gsap, "tick");
    const hadOwnSync = Object.hasOwn(gsap, "_syncDirty");
    const hadOwnDisp = Object.hasOwn(gsap, "_dispatchEventRange");
    const origTick = gsap.tick;
    const origSync = gsap._syncDirty || null;
    const origDisp = gsap._dispatchEventRange || null;

    const history = [];
    const stack = [];
    let cbDepth = 0;
    let detached = false;

    if (origSync) {
        gsap._syncDirty = function inspectedSync(...args) {
            const top = stack.length > 0 ? stack[stack.length - 1] : null;
            const t0 = nowMs();
            const res = origSync.apply(this, args);
            const dt = nowMs() - t0;
            // Do not double-count reentrant _syncDirty invoked from inside a callback
            if (top && cbDepth === 0) top.syncMs += dt;
            return res;
        };
    }
    if (origDisp) {
        gsap._dispatchEventRange = function inspectedDisp(...args) {
            const top = stack.length > 0 ? stack[stack.length - 1] : null;
            const t0 = nowMs();
            cbDepth++;
            try {
                return origDisp.apply(this, args);
            } finally {
                cbDepth--;
                if (top && cbDepth === 0) top.cbMs += nowMs() - t0;
            }
        };
    }

    function pickRecommendation(avg, frames) {
        if (frames === 0) {
            return { hottestStage: "none", recommendation: "No frames recorded yet; call gsap.tick(dt) to profile." };
        }
        const stages = [
            ["wasmTick", avg.wasmTick],
            ["syncDirty", avg.syncDirty],
            ["callbacks", avg.callbacks],
        ].sort((a, b) => b[1] - a[1]);
        const hottest = stages[0][0];
        if (hottest === "syncDirty") {
            return {
                hottestStage: "syncDirty",
                recommendation: "JS/DOM writeback dominates tick(). Experiment: switch dense targets to createTargetGroup() SoA typed arrays or registerDOMGroup() to bypass JS object sync.",
            };
        }
        if (hottest === "callbacks") {
            return {
                hottestStage: "callbacks",
                recommendation: "User callbacks dominate tick(). Experiment: replace per-target onUpdate handlers with a single ticker listener reading TargetGroup typed arrays.",
            };
        }
        return {
            hottestStage: "wasmTick",
            recommendation: "WASM interpolation dominates tick(). Experiment: verify dist/gsap-simd.wasm (hasSimd=true) is loaded and batch uniform tweens via TargetGroup.to().",
        };
    }

    function inspectedTick(dt, opts) {
        const frameCtx = { syncMs: 0, cbMs: 0 };
        stack.push(frameCtx);
        const t0 = nowMs();
        let dirtyCount = 0;
        try {
            dirtyCount = origTick.call(this, dt, opts);
        } finally {
            stack.pop();
        }
        const total = nowMs() - t0;
        const wasmTick = Math.max(0, total - frameCtx.syncMs - frameCtx.cbMs);

        const stageMs = { wasmTick, syncDirty: frameCtx.syncMs, callbacks: frameCtx.cbMs, total };
        const { hottestStage, recommendation } = pickRecommendation(stageMs, 1);
        const snap = {
            frame: gsap.ticker.frame,
            time: gsap.ticker.time,
            activeCount: gsap.activeCount,
            dirtyCount,
            jsTargets: gsap._jsTargetCount || 0,
            domTargets: gsap._domBatcher ? gsap._domBatcher.count : 0,
            stageMs,
            hottestStage,
            recommendation,
        };
        history.push(snap);
        if (history.length > maxHistory) history.shift();
        return dirtyCount;
    }

    gsap.tick = inspectedTick;

    return {
        tick: inspectedTick,
        getReport() {
            const count = history.length;
            const n = Math.max(1, count);
            const sum = { wasmTick: 0, syncDirty: 0, callbacks: 0, total: 0 };
            for (const h of history) {
                sum.wasmTick += h.stageMs.wasmTick;
                sum.syncDirty += h.stageMs.syncDirty;
                sum.callbacks += h.stageMs.callbacks;
                sum.total += h.stageMs.total;
            }
            const avgStageMs = {
                wasmTick: sum.wasmTick / n,
                syncDirty: sum.syncDirty / n,
                callbacks: sum.callbacks / n,
                total: sum.total / n,
            };
            const { hottestStage, recommendation } = pickRecommendation(avgStageMs, count);
            return { frames: count, avgStageMs, hottestStage, recommendation, history };
        },
        detach() {
            if (detached) return;
            detached = true;
            if (hadOwnTick) gsap.tick = origTick; else delete gsap.tick;
            if (origSync) { if (hadOwnSync) gsap._syncDirty = origSync; else delete gsap._syncDirty; }
            if (origDisp) { if (hadOwnDisp) gsap._dispatchEventRange = origDisp; else delete gsap._dispatchEventRange; }
        },
    };
}
