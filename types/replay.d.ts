// TypeScript Declarations for GSAP-C Portable Scene & Deterministic Replay (js/replay.js)
import type { EaseSpec, GsapEngine } from "./gsap-c.js";

export const SUPPORTED_SCENE_SCHEMA: "gsap-c.scene/v1";
export const SUPPORTED_REPLAY_SCHEMA: "gsap-c.replay/v1";
export const SUPPORTED_FEATURES: ReadonlySet<string>;

export interface PortableSceneV1 {
    schema: "gsap-c.scene/v1";
    version: 1;
    name?: string;
    requiredFeatures?: string[];
    seed?: number;
    fps?: number;
    targets: Array<{ id: string; initial?: Record<string, number> }>;
    tracks: Array<{
        target: string;
        at: number | string;
        duration: number;
        ease?: EaseSpec;
        from?: Record<string, number>;
        to: Record<string, number>;
        repeat?: number;
        repeatDelay?: number;
        yoyo?: boolean;
        callbackIds?: { onStart?: string; onUpdate?: string; onRepeat?: string; onComplete?: string };
    }>;
    labels?: Record<string, number> | Array<{ name: string; at: number }>;
}

export interface ReplayTraceV1 {
    schema: "gsap-c.replay/v1";
    version: 1;
    seed: number;
    dt: number;
    frames: number;
    scene: PortableSceneV1;
    snapshots: Array<{ frame: number; time: number; state: Record<string, Record<string, number>> }>;
    events: Array<{ frame: number; time: number; callbackId: string; target: string }>;
}

export function validatePortableScene(scene: PortableSceneV1): void;
export function runPortableScene(
    gsap: GsapEngine,
    scene: PortableSceneV1,
    opts?: {
        dt?: number;
        frames?: number;
        sampleFrames?: number[];
        callbacks?: Record<string, (target?: Record<string, number>, time?: number) => void>;
    }
): ReplayTraceV1;
export function diffReplayTraces(
    traceA: ReplayTraceV1,
    traceB: ReplayTraceV1,
    tolerances?: { atol?: number; rtol?: number }
): { ok: boolean; maxAbsErr: number; maxRelErr: number; firstMismatch: unknown };
