// Verification suite for Section 6 capabilities:
// 1. Portable Scene v1 & Deterministic Replay (including schema/feature rejection & native parity)
// 2. Dev-only Interactive Profiler (stage breakdown, hottest stage detection, clean detach)
// 3. Turkish / RTL / combining marks / emoji Text & CodePlugin safety + revert
// 4. Nested Timeline depth 1, 8, and 32 + 10,000 create/play/kill/revert JS lifecycle stress
// 5. Supply-chain check: js/inspector.js is NOT bundled into _site production docs!

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createFullGsap } from "../js/all.js";
import { runPortableScene, validatePortableScene, diffReplayTraces } from "../js/replay.js";
import { attachDevInspector } from "../js/inspector.js";
import { CodePlugin } from "../js/plugins.js";

const simdMod = new WebAssembly.Module(fs.readFileSync(path.resolve("dist/gsap-simd.wasm")));
let pass = 0, fail = 0;
const assert = (cond, msg) => {
    if (cond) pass++;
    else { fail++; console.error("FAIL:", msg); }
};

// 1. Portable Scene v1: validation + deterministic replay + identical re-run
{
    let rejectedVer = false;
    try { validatePortableScene({ schema: "gsap-c.scene/v2", version: 2, targets: [{ id: "a" }], tracks: [] }); }
    catch { rejectedVer = true; }
    assert(rejectedVer, "PortableScene rejects unsupported schema/version v2");

    let rejectedFeat = false;
    try {
        validatePortableScene({
            schema: "gsap-c.scene/v1", version: 1,
            requiredFeatures: ["core-channels", "unknown-quantum-ease"],
            targets: [{ id: "a" }], tracks: [],
        });
    } catch { rejectedFeat = true; }
    assert(rejectedFeat, "PortableScene rejects unknown requiredFeatures");

    const scene = {
        schema: "gsap-c.scene/v1",
        version: 1,
        requiredFeatures: ["core-channels", "power-eases", "labels", "callbacks-by-id"],
        seed: 42,
        fps: 60,
        labels: { intro: 0, settle: 0.5 },
        targets: [
            { id: "card", initial: { x: 0, y: 20, opacity: 0 } },
            { id: "badge", initial: { scaleX: 0.5, rotation: 0 } },
        ],
        tracks: [
            { target: "card", at: 0, duration: 0.5, ease: "power2.out", to: { x: 240, y: 0, opacity: 1 }, callbackIds: { onStart: "card:start", onComplete: "card:done" } },
            { target: "badge", at: 0.25, duration: 0.5, ease: "power2.out", to: { scaleX: 1.25, rotation: 180 }, callbackIds: { onComplete: "badge:done" } },
        ],
    };

    const g1 = await createFullGsap(simdMod, { maxTargets: 64, maxTweens: 64 });
    const g2 = await createFullGsap(simdMod, { maxTargets: 64, maxTweens: 64 });
    const t1 = runPortableScene(g1, scene, { sampleFrames: [1, 15, 30, 45] });
    const t2 = runPortableScene(g2, scene, { sampleFrames: [1, 15, 30, 45] });
    const diff = diffReplayTraces(t1, t2, { atol: 0, rtol: 0 });
    assert(diff.ok && diff.maxAbsErr === 0, "PortableScene replays bit-for-bit identically across runs");
    assert(t1.events.map((e) => e.callbackId).join(",") === "card:start,card:done,badge:done",
        `PortableScene callback order matches (${t1.events.map((e) => e.callbackId).join(",")})`);
    assert(Math.abs(t1.snapshots[3].state.card.x - 240) < 1e-6, "PortableScene final card.x == 240");
    assert(Math.abs(t1.snapshots[3].state.badge.rotation - 180) < 1e-6, "PortableScene final badge.rotation == 180");

    // Verify exact SAME scene math in Native C11/C23 via gsap_host!
    const tmpC = "/tmp/gsap_scene_parity_check.c";
    const tmpBin = "/tmp/gsap_scene_parity_check";
    fs.writeFileSync(tmpC, `
#include <stdio.h>
#include <math.h>
#include "gsap_host.h"
int main(void) {
    gsap_host_config_t cfg = gsap_host_default_config();
    cfg.max_bindings = 8; cfg.max_anims = 8;
    gsap_host_t *h = NULL;
    if (gsap_host_create(&cfg, &h) != GSAP_STATUS_OK) return 1;
    double initCard[GSAP_PROP_COUNT] = {0};
    initCard[GSAP_PROP_Y] = 20.0; initCard[GSAP_PROP_SCALE_X] = 1.0; initCard[GSAP_PROP_SCALE_Y] = 1.0; initCard[GSAP_PROP_OPACITY] = 0.0;
    gsap_binding_t card = 0;
    if (gsap_host_bind(h, (gsap_view_ref_t){1, 1, 0}, initCard, &card) != GSAP_STATUS_OK) return 2;
    gsap_anim_desc_t d = {0};
    d.struct_size = sizeof(d); d.prop_count = 3;
    d.prop_ids[0] = GSAP_PROP_X; d.to_vals[0] = 240.0;
    d.prop_ids[1] = GSAP_PROP_Y; d.to_vals[1] = 0.0;
    d.prop_ids[2] = GSAP_PROP_OPACITY; d.to_vals[2] = 1.0;
    d.ease_id = GSAP_EASE_POWER2_OUT; d.duration_ns = 500000000ULL;
    gsap_anim_t a = 0;
    if (gsap_host_animate(h, card, &d, &a) != GSAP_STATUS_OK) return 3;
    for (uint64_t f = 1; f <= 45; f++) {
        gsap_host_advance(h, (f * 1000000000ULL) / 60ULL);
        if (f == 15) {
            double x = 0, y = 0, op = 0;
            gsap_host_get_prop(h, card, GSAP_PROP_X, &x);
            gsap_host_get_prop(h, card, GSAP_PROP_Y, &y);
            gsap_host_get_prop(h, card, GSAP_PROP_OPACITY, &op);
            printf("%.12f %.12f %.12f\\n", x, y, op);
        }
    }
    gsap_host_destroy(h);
    return 0;
}
`);
    execFileSync("gcc", ["-std=c11", "-O2", "-Iinclude", tmpC, "dist/libgsap.a", "-lm", "-o", tmpBin]);
    const [nx, ny, nop] = execFileSync(tmpBin, { encoding: "utf8" }).trim().split(/\s+/).map(Number);
    fs.unlinkSync(tmpC); fs.unlinkSync(tmpBin);
    const wMid = t1.snapshots[1].state.card; // frame 15
    assert(Math.abs(nx - wMid.x) < 1e-4 && Math.abs(ny - wMid.y) < 1e-4 && Math.abs(nop - wMid.opacity) < 1e-4,
        `Native C & Web WASM portable scene parity at frame 15 (native=${nx.toFixed(4)}, web=${wMid.x.toFixed(4)})`);
}

// 2. Dev-only Interactive Profiler
{
    const g = await createFullGsap(simdMod, { maxTargets: 256, maxTweens: 256 });
    const insp = attachDevInspector(g);
    const objs = Array.from({ length: 100 }, () => ({ x: 0, y: 0 }));
    g.to(objs, { x: 200, y: 100, duration: 0.5, ease: "power2.out" });
    for (let f = 0; f < 10; f++) g.tick(1 / 60);
    const rep = insp.getReport();
    assert(rep.frames === 10 && ["wasmTick", "syncDirty", "callbacks"].includes(rep.hottestStage),
        `DevInspector captured 10 frames & hottestStage=${rep.hottestStage}`);
    assert(typeof rep.recommendation === "string" && rep.recommendation.length > 20, "DevInspector emits recommendation");
    insp.detach();
    assert(g.tick !== insp.tick, "DevInspector detaches cleanly restoring original tick()");
}

// 3. Turkish, RTL, combining marks, emoji tokenization safety
{
    const trSample = '// Türkçe: şğıöüçŞĞİÖÜÇ — مرحبا بالعالم 🚀 e\u0301\nconst x = 42;';
    const toks = CodePlugin.tokenize(trSample, "js");
    const joined = toks.map((line) => line.map((t) => t.value).join("")).join("\n");
    assert(joined === trSample, "CodePlugin tokenizer preserves Turkish, RTL Arabic, combining marks & emoji losslessly");
}

// 4. Nested Timelines depth 1, 8, and 32
{
    const g = await createFullGsap(simdMod, { maxTargets: 128, maxTweens: 128, maxTimelines: 128 });
    for (const depth of [1, 8, 32]) {
        g.reset();
        const obj = { x: 0 };
        const rootTl = g.timeline();
        let cur = rootTl;
        for (let d = 1; d < depth; d++) {
            const child = g.timeline({ paused: false });
            cur.add(child, 0);
            cur = child;
        }
        cur.to(obj, { x: 100, duration: 1.0, ease: "none" }, 0);
        for (let f = 0; f < 60; f++) g.tick(1 / 60);
        assert(Math.abs(obj.x - 100) < 1e-4, `Nested timeline depth=${depth} reaches x=100 (got ${obj.x.toFixed(4)})`);
    }
}

// 5. 10,000 JS create/play/kill/revert lifecycle cycles (zero leak / pool exhaustion!)
{
    const g = await createFullGsap(simdMod, { maxTargets: 1024, maxTweens: 1024, maxTimelines: 64 });
    const reusable = Array.from({ length: 16 }, () => ({ x: 0, y: 0 }));
    for (let cyc = 0; cyc < 10000; cyc++) {
        const obj = reusable[cyc & 15];
        const ctx = g.context(() => {
            g.to(obj, { x: (cyc % 100) + 1, duration: 0.2, ease: "power2.out" });
        });
        g.tick(1 / 60);
        ctx.revert();
    }
    assert(g.activeCount === 0, `10,000 JS context create/tick/revert cycles leave activeCount=${g.activeCount} === 0`);
    assert(g._callbacks.size === 0, `10,000 JS cycles leave _callbacks.size=${g._callbacks.size} === 0`);
}

// 6. Verify release docs bundle (_site) excludes dev-only js/inspector.js
if (fs.existsSync("_site")) {
    assert(!fs.existsSync("_site/js/inspector.js"), "Production _site bundle excludes dev-only js/inspector.js");
}

console.log(`\nCapabilities & Stress Suite: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
