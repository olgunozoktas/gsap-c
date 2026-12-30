// Verify subpath TypeScript declarations match actual ESM exports and package.json exclusions
import fs from "node:fs";
import * as allMod from "../js/all.js";
import * as replayMod from "../js/replay.js";
import * as inspectorMod from "../js/inspector.js";

const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const checks = [
    {
        dtsPath: "types/gsap-c.d.ts",
        modName: "js/all.js",
        mod: allMod,
        symbols: ["createGsapWasm", "createFullGsap", "GsapEngine", "TweenHandle", "TimelineHandle", "TargetGroup", "springTo", "exportRoot", "SpringOptions"],
        runtimeFns: ["createFullGsap", "createGsapWasm", "createFullGsapSync"],
        forbidden: ["attachDevInspector", "runPortableScene"],
    },
    {
        dtsPath: "types/sync.d.ts",
        modName: "js/sync.js",
        mod: await import("../js/sync.js"),
        symbols: ["gsap", "ScrollTrigger", "createGsapSync"],
        runtimeFns: ["createGsapSync"],
        forbidden: [],
    },
    {
        dtsPath: "types/replay.d.ts",
        modName: "js/replay.js",
        mod: replayMod,
        symbols: ["PortableSceneV1", "ReplayTraceV1", "validatePortableScene", "runPortableScene", "diffReplayTraces"],
        runtimeFns: ["validatePortableScene", "runPortableScene", "diffReplayTraces"],
        forbidden: [],
    },
    {
        dtsPath: "types/inspector.d.ts",
        modName: "js/inspector.js",
        mod: inspectorMod,
        symbols: ["InspectorSnapshot", "attachDevInspector"],
        runtimeFns: ["attachDevInspector"],
        forbidden: [],
    },
];

let ok = true;
let verifiedCount = 0;

for (const c of checks) {
    const dts = fs.readFileSync(c.dtsPath, "utf8");
    for (const sym of c.symbols) {
        if (!dts.includes(sym)) {
            console.error(`Missing declaration ${sym} in ${c.dtsPath}`);
            ok = false;
        } else {
            verifiedCount++;
        }
    }
    for (const bad of c.forbidden) {
        if (dts.includes(bad)) {
            console.error(`Phantom top-level declaration ${bad} must NOT appear in ${c.dtsPath}`);
            ok = false;
        }
    }
    for (const fn of c.runtimeFns) {
        if (typeof c.mod[fn] !== "function") {
            console.error(`Missing runtime export ${fn} in ${c.modName}`);
            ok = false;
        }
    }
}

if (pkg.files.includes("js/") || pkg.files.includes("js/inspector.js")) {
    console.error("Dev-only js/inspector.js must be excluded from package.json files!");
    ok = false;
}
if (!/^[23]\.\d+\.\d+$/.test(pkg.version) || pkg.types !== "./types/gsap-c.d.ts") {
    console.error("package.json version/types mismatch!");
    ok = false;
}

if (!ok) process.exit(1);
console.log(`Type declaration & package boundary check PASSED (${verifiedCount} subpath types/APIs verified).`);
