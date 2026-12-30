// GSAP-C 100% Synchronous Top-Level ESM Entrypoint (zero await, zero fetch, zero async!)
// Usage:
//   import gsap from "gsap-c/sync";
//   gsap.to(box, { x: 200, filter: "blur(4px)", duration: 1 });

import { getWasmModuleSync, getWasmBytesSync, HAS_SIMD128 } from "../dist/gsap-wasm-inline.js";
import {
    createFullGsapSync,
    createFullGsap,
    createGsapWasm,
    createGsapWasmSync,
    GsapWasm,
    TweenHandle,
    TimelineHandle,
    TargetGroup,
    DOMBatcher,
    PROP,
    EASE,
    MorphSVGPlugin,
    DrawSVGPlugin,
    InertiaPlugin,
    VelocityTracker,
    Draggable,
    Flip,
    Observer,
    ScrollTriggerManager,
    ScrollSmoother,
    ScrollToPlugin,
    ScrambleTextPlugin,
    TextPlugin,
    SplitText,
    PhysicsPropsPlugin,
    CustomEase,
    CustomBounce,
    CustomWiggle,
    ExpoScaleEase,
    SlowMo,
    SteppedEase,
    RoughEase,
    PixiPlugin,
    EaselPlugin,
    CSSRulePlugin,
    MotionPathHelper,
    GSDevTools,
    CodePlugin,
} from "./all.js";

/**
 * Create a fresh independent GSAP-C engine instance 100% synchronously.
 */
export function createGsapSync(config = {}) {
    const preferSimd = config.simd !== false;
    return createFullGsapSync(getWasmModuleSync(preferSimd), config);
}

// Default ready-to-use synchronous singleton (mirrors `import gsap from "gsap"`)
export const gsap = createGsapSync();
export const ScrollTrigger = gsap.scrollTrigger;
CustomEase._defaultInstance = gsap.customEase;
ExpoScaleEase._defaultInstance = gsap.expoScale;
SlowMo._defaultInstance = gsap.slowMo;
SteppedEase._defaultInstance = gsap.steppedEase;
RoughEase._defaultInstance = gsap.roughEase;
Flip._defaultInstance = gsap.flip;
export default gsap;

export {
    HAS_SIMD128,
    getWasmModuleSync,
    getWasmBytesSync,
    createFullGsapSync,
    createFullGsap,
    createGsapWasm,
    createGsapWasmSync,
    GsapWasm,
    TweenHandle,
    TimelineHandle,
    TargetGroup,
    DOMBatcher,
    PROP,
    EASE,
    MorphSVGPlugin,
    DrawSVGPlugin,
    InertiaPlugin,
    VelocityTracker,
    Draggable,
    Flip,
    Observer,
    ScrollTriggerManager,
    ScrollSmoother,
    ScrollToPlugin,
    ScrambleTextPlugin,
    TextPlugin,
    SplitText,
    PhysicsPropsPlugin,
    CustomEase,
    CustomBounce,
    CustomWiggle,
    ExpoScaleEase,
    SlowMo,
    SteppedEase,
    RoughEase,
    PixiPlugin,
    EaselPlugin,
    CSSRulePlugin,
    MotionPathHelper,
    GSDevTools,
    CodePlugin,
};
