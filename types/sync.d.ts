// TypeScript declarations for `gsap-c/sync` (100% synchronous top-level ESM entrypoint)

import type { GsapFullInstance, GsapConfig } from "./gsap-c.js";

export * from "./gsap-c.js";

export interface GsapSyncConfig extends GsapConfig {
    /** Prefer SIMD128 WASM build when supported (default: true). */
    simd?: boolean;
}

export declare const HAS_SIMD128: boolean;
export declare function getWasmModuleSync(preferSimd?: boolean): WebAssembly.Module;
export declare function getWasmBytesSync(preferSimd?: boolean): Uint8Array;
export declare function createGsapSync(config?: GsapSyncConfig): GsapFullInstance;

export declare const gsap: GsapFullInstance;
export declare const ScrollTrigger: GsapFullInstance["scrollTrigger"];
export default gsap;
