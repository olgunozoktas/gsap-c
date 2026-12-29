// TypeScript Declarations for GSAP-C Dev-Only Inspector (js/inspector.js)
// Excluded from production npm package and _site docs bundle.
import type { GsapEngine, TickOptions } from "./gsap-c.js";

export interface InspectorSnapshot {
    frame: number;
    time: number;
    activeCount: number;
    dirtyCount: number;
    jsTargets: number;
    domTargets: number;
    stageMs: { wasmTick: number; syncDirty: number; callbacks: number; total: number };
    hottestStage: string;
    recommendation: string;
}

export function attachDevInspector(
    gsap: GsapEngine,
    opts?: { maxHistory?: number }
): {
    tick(dt: number, opts?: TickOptions): number;
    getReport(): {
        frames: number;
        avgStageMs: InspectorSnapshot["stageMs"];
        hottestStage: string;
        recommendation: string;
        history: InspectorSnapshot[];
    };
    detach(): void;
};
