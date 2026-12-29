import gsap, { MotionPathHelper } from "../js/sync.js";

console.log("=== GSAP-C v2.2: Zero-Await Sync Import + Analytical Springs + Keyframes ===\n");

// 1. Built-in analytical C/WASM spring ease (auto-computes settling duration!)
const card = { x: 0, scale: 1 };
gsap.to(card, { x: 240, scale: 1.1, ease: "spring.bouncy" });
let peakX = 0;
for (let i = 0; i < 90; i++) {
  gsap.tick(1 / 60);
  if (card.x > peakX) peakX = card.x;
}
console.log(`1. spring.bouncy  -> peakX=${peakX.toFixed(2)} (physical overshoot), settledX=${card.x.toFixed(3)}`);

// 2. Velocity-preserving mid-flight springTo() retargeting
const puck = { x: 0, y: 0 };
gsap.springTo(puck, { x: 400, y: 120 }, { stiffness: 220, damping: 16, mass: 1 });
for (let i = 0; i < 8; i++) gsap.tick(1 / 60);
const beforeRetarget = puck.x;
gsap.springTo(puck, { x: 0, y: 0 }, { stiffness: 220, damping: 16, mass: 1 });
gsap.tick(1 / 60);
console.log(`2. springTo()     -> midFlight=${beforeRetarget.toFixed(1)}, nextFrameAfterReverse=${puck.x.toFixed(1)} (momentum preserved!)`);
for (let i = 0; i < 160; i++) gsap.tick(1 / 60);
console.log(`   settled        -> x=${puck.x.toFixed(3)}, y=${puck.y.toFixed(3)}`);

// 3. GSAP 3.9+ Percentage Keyframes
const prism = { x: 0, rotation: 0 };
gsap.to(prism, {
  duration: 1.0,
  keyframes: {
    "0%": { x: 0, rotation: 0 },
    "50%": { x: 180, rotation: 45 },
    "100%": { x: 60, rotation: 0 },
    easeEach: "none",
  },
});
gsap.tick(0.5);
console.log(`3. % Keyframes    -> @50%: x=${prism.x.toFixed(1)}, rot=${prism.rotation.toFixed(1)}°`);
gsap.tick(0.5);
console.log(`   @100%          -> x=${prism.x.toFixed(1)}, rot=${prism.rotation.toFixed(1)}°`);

// 4. MIT MotionPathHelper cubic Bezier path parser/formatter
const { segs, closed } = MotionPathHelper.parseCubicPath("M 0,50 Q 100,0 200,50");
console.log(`4. MotionPathEdit -> parsed ${segs.length} cubic segment(s): ${MotionPathHelper.formatCubicPath(segs, closed)}`);
