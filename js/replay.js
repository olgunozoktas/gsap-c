// GSAP-C Deterministic Replay Trace & Portable Scene Format (v1)
// Supports running the exact same versioned scene in Browser, Node/WASM, and Native C headless mode.
// Explicitly rejects unsupported schema versions and unknown requiredFeatures.

export const SUPPORTED_SCENE_SCHEMA = "gsap-c.scene/v1";
export const SUPPORTED_REPLAY_SCHEMA = "gsap-c.replay/v1";
export const SUPPORTED_FEATURES = new Set([
    "core-channels",
    "power-eases",
    "elastic-ease",
    "repeat-yoyo",
    "labels",
    "callbacks-by-id",
]);

const CHANNEL_DEFAULTS = {
    x: 0, y: 0, z: 0, scaleX: 1, scaleY: 1, rotation: 0,
    rotationX: 0, rotationY: 0, skewX: 0, skewY: 0,
    opacity: 1, width: 0, height: 0, colorR: 0, colorG: 0, colorB: 0,
};

export function validatePortableScene(scene) {
    if (!scene || typeof scene !== "object") {
        throw new Error("PortableScene: scene must be an object");
    }
    if (scene.schema !== SUPPORTED_SCENE_SCHEMA || scene.version !== 1) {
        throw new Error(
            `PortableScene: unsupported schema/version (${scene.schema}@${scene.version}); expected ${SUPPORTED_SCENE_SCHEMA}@1`
        );
    }
    if (Array.isArray(scene.requiredFeatures)) {
        for (const feat of scene.requiredFeatures) {
            if (!SUPPORTED_FEATURES.has(feat)) {
                throw new Error(`PortableScene: unknown required feature "${feat}"`);
            }
        }
    }
    if (!Array.isArray(scene.targets) || scene.targets.length === 0) {
        throw new Error("PortableScene: targets array must be non-empty");
    }
    if (!Array.isArray(scene.tracks)) {
        throw new Error("PortableScene: tracks must be an array");
    }
}

export function runPortableScene(gsap, scene, opts = {}) {
    validatePortableScene(scene);
    const fps = scene.fps || 60;
    const dt = opts.dt || 1 / fps;
    const labelMap = Object.create(null);
    if (Array.isArray(scene.labels)) {
        for (const item of scene.labels) {
            if (item && typeof item.name === "string" && Number.isFinite(Number(item.at))) {
                labelMap[item.name] = Math.max(0, Number(item.at));
            }
        }
    } else if (scene.labels && typeof scene.labels === "object") {
        for (const [k, v] of Object.entries(scene.labels)) {
            if (Number.isFinite(Number(v))) labelMap[k] = Math.max(0, Number(v));
        }
    }
    const resolveAt = (at) => {
        if (typeof at === "number" && Number.isFinite(at)) return Math.max(0, at);
        if (typeof at === "string" && Object.hasOwn(labelMap, at)) return labelMap[at];
        return 0;
    };
    const trackEnd = (tr) => {
        const start = resolveAt(tr.at);
        const dur = Number(tr.duration) || 0;
        const rep = (typeof tr.repeat === "number" && tr.repeat > 0) ? tr.repeat : 0;
        const rdelay = Number(tr.repeatDelay) || 0;
        return start + dur * (rep + 1) + rdelay * rep;
    };
    const frames = opts.frames ?? Math.max(1, Math.ceil(
        Math.max(0.1, ...scene.tracks.map(trackEnd)) / dt
    ));
    const sampleSet = opts.sampleFrames
        ? new Set(opts.sampleFrames)
        : new Set([1, Math.max(1, frames >> 1), frames]);
    const cbRegistry = opts.callbacks || {};

    gsap.reset();
    const targetMap = new Map();
    const animatedProps = new Map();
    for (const t of scene.targets) {
        const obj = { ...CHANNEL_DEFAULTS, ...(t.initial || {}) };
        targetMap.set(t.id, obj);
        animatedProps.set(t.id, new Set(Object.keys(t.initial || {})));
    }

    const events = [];
    let currentFrame = 0;
    let currentTime = 0;

    const tl = gsap.timeline();
    for (const [name, time] of Object.entries(labelMap)) {
        tl.addLabel(name, time);
    }

    for (const tr of scene.tracks) {
        const obj = targetMap.get(tr.target);
        if (!obj) throw new Error(`PortableScene: unknown target "${tr.target}"`);
        const pset = animatedProps.get(tr.target);
        const vars = {
            ...tr.to,
            duration: tr.duration,
            ease: tr.ease || "power2.out",
            repeat: tr.repeat || 0,
            repeatDelay: tr.repeatDelay || 0,
            yoyo: Boolean(tr.yoyo),
        };
        for (const k of Object.keys(tr.to)) pset.add(k);
        if (tr.from) for (const k of Object.keys(tr.from)) pset.add(k);

        if (tr.callbackIds) {
            for (const evName of ["onStart", "onUpdate", "onRepeat", "onComplete"]) {
                const cbId = tr.callbackIds[evName];
                if (cbId) {
                    vars[evName] = () => {
                        events.push({ frame: currentFrame, time: currentTime, callbackId: cbId, target: tr.target });
                        if (typeof cbRegistry[cbId] === "function") cbRegistry[cbId](obj, currentTime);
                    };
                }
            }
        }

        const pos = tr.at ?? 0;
        if (tr.from) {
            tl.fromTo(obj, tr.from, vars, pos);
        } else {
            tl.to(obj, vars, pos);
        }
    }

    const snapshots = [];
    for (let f = 1; f <= frames; f++) {
        currentFrame = f;
        currentTime = f * dt;
        gsap.tick(dt, { syncObjects: true, syncDOM: false });
        if (sampleSet.has(f)) {
            const state = {};
            for (const [id, obj] of targetMap.entries()) {
                const snap = {};
                for (const k of animatedProps.get(id)) snap[k] = obj[k];
                state[id] = snap;
            }
            snapshots.push({ frame: f, time: currentTime, state });
        }
    }

    return {
        schema: SUPPORTED_REPLAY_SCHEMA,
        version: 1,
        seed: scene.seed || 0,
        dt,
        frames,
        scene,
        snapshots,
        events,
    };
}

export function diffReplayTraces(traceA, traceB, { atol = 1e-5, rtol = 1e-5 } = {}) {
    if (traceA.snapshots.length !== traceB.snapshots.length) {
        return { ok: false, maxAbsErr: Infinity, maxRelErr: Infinity, firstMismatch: "snapshot count mismatch" };
    }
    let maxAbsErr = 0;
    let maxRelErr = 0;
    for (let i = 0; i < traceA.snapshots.length; i++) {
        const sa = traceA.snapshots[i];
        const sb = traceB.snapshots[i];
        for (const [tid, propsA] of Object.entries(sa.state)) {
            const propsB = sb.state[tid] || {};
            for (const [k, a] of Object.entries(propsA)) {
                const b = propsB[k];
                if (!Number.isFinite(a) || !Number.isFinite(b)) {
                    return { ok: false, maxAbsErr: Infinity, maxRelErr: Infinity, firstMismatch: { frame: sa.frame, tid, k, a, b } };
                }
                const diff = Math.abs(a - b);
                const scale = Math.max(Math.abs(a), Math.abs(b));
                const rel = scale > 0 ? diff / scale : diff;
                if (diff > maxAbsErr) maxAbsErr = diff;
                if (rel > maxRelErr) maxRelErr = rel;
                if (diff > atol + rtol * scale) {
                    return { ok: false, maxAbsErr, maxRelErr, firstMismatch: { frame: sa.frame, tid, k, a, b, diff } };
                }
            }
        }
    }
    return { ok: true, maxAbsErr, maxRelErr, firstMismatch: null };
}
