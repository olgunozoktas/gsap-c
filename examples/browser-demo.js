import { createFullGsap } from "../js/all.js";

// Theme toggle
const themeBtn = document.getElementById("theme-btn");
themeBtn.addEventListener("click", () => {
  const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  themeBtn.textContent = next === "dark" ? "Light" : "Dark";
});

const badge = document.getElementById("engine-badge");
const perfBadge = document.getElementById("perf-badge");
let gsap;
let mode = "SIMD128";
try {
  gsap = await createFullGsap("../dist/gsap-simd.wasm", { maxTargets: 30000, maxTweens: 1024 });
} catch {
  mode = "Scalar";
  gsap = await createFullGsap("../dist/gsap.wasm", { maxTargets: 30000, maxTweens: 1024 });
}
badge.textContent = `WASM ${mode} · 23/23 Sweep`;

// --- 1. 25,000-Particle Zero-Copy SoA Canvas ---
const canvas = document.getElementById("soa-canvas");
const ctx = canvas.getContext("2d");
const W = canvas.width;
const H = canvas.height;
const N = 25000;
const grp = gsap.createTargetGroup(N);
const imgData = ctx.createImageData(W, H);
const pix32 = new Uint32Array(imgData.data.buffer);
const BG32 = 0xFF0D0806;
const EM32 = 0xFF99E218;
const CY32 = 0xFFF8BD38;
const PU32 = 0xFFFA8BA7;
const WH32 = 0xFFFFFFFF;

const baseU = new Float32Array(N);
const baseV = new Float32Array(N);
for (let i = 0; i < N; i++) {
  baseU[i] = ((i % 250) / 250) * Math.PI * 2;
  baseV[i] = (((i / 250) | 0) / 100) * Math.PI * 2;
  grp.x[i] = 0;
  grp.z[i] = 0;
}

let pMode = "vortex";
let mouseNx = 0, mouseNy = 0, mouseActive = false;
canvas.addEventListener("pointermove", (e) => {
  const r = canvas.getBoundingClientRect();
  mouseNx = ((e.clientX - r.left) / r.width) * 2 - 1;
  mouseNy = ((e.clientY - r.top) / r.height) * 2 - 1;
  mouseActive = true;
});
canvas.addEventListener("pointerleave", () => { mouseActive = false; });

function triggerParticles(nextMode, ease, from) {
  pMode = nextMode;
  grp.to({ x: 0, z: 0, duration: 0.001 });
  grp.to({
    x: 1, z: 6.283, duration: 1.8, ease,
    repeat: -1, yoyo: true,
    stagger: { amount: 0.9, from, grid: [100, 250], ease: "power2.out" },
  });
}
document.getElementById("btn-vortex").addEventListener("click", () => triggerParticles("vortex", "sine.inOut", "center"));
document.getElementById("btn-ring").addEventListener("click", () => triggerParticles("ring", "elastic.out(1, 0.45)", "center"));
document.getElementById("btn-grid").addEventListener("click", () => triggerParticles("grid", "back.out(1.4)", "edges"));
document.getElementById("btn-spring").addEventListener("click", () => triggerParticles("vortex", "spring.bouncy", "random"));
triggerParticles("vortex", "sine.inOut", "center");

// --- 2. Analytical C/WASM Spring Physics Fling Arena ---
const spArena = document.getElementById("spring-arena");
const spPuck = document.getElementById("spring-puck");
const spG1 = document.getElementById("spring-g1");
const spG2 = document.getElementById("spring-g2");
const spCross = document.getElementById("spring-cross");
const spStat = document.getElementById("spring-stat");
let spCfg = { stiffness: 220, damping: 14, mass: 1 };

function flingSpring(tx, ty) {
  spCross.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
  gsap.springTo(spPuck, { x: tx, y: ty, rotation: (tx - 240) * 0.25 }, spCfg);
  gsap.springTo(spG1, { x: tx, y: ty }, { stiffness: spCfg.stiffness * 0.65, damping: spCfg.damping * 0.9, mass: 1.15 });
  gsap.springTo(spG2, { x: tx, y: ty }, { stiffness: spCfg.stiffness * 0.42, damping: spCfg.damping * 0.85, mass: 1.3 });
}
spArena.addEventListener("pointerdown", (e) => {
  const r = spArena.getBoundingClientRect();
  flingSpring(Math.max(24, Math.min(r.width - 24, e.clientX - r.left)), Math.max(24, Math.min(r.height - 24, e.clientY - r.top)));
});
const setSp = (k, c, label) => {
  spCfg = { stiffness: k, damping: c, mass: 1 };
  spStat.textContent = `${label} · k=${k} c=${c}`;
  const r = spArena.getBoundingClientRect();
  const w = r.width || 440;
  const curX = gsap._ch[0][gsap._ensureTarget(spPuck)] || 90;
  flingSpring(curX > w * 0.5 ? w * 0.22 : w * 0.78, (r.height || 230) * 0.5);
};
document.getElementById("sp-snappy").addEventListener("click", () => setSp(380, 28, "Snappy"));
document.getElementById("sp-bouncy").addEventListener("click", () => setSp(220, 12, "Bouncy"));
document.getElementById("sp-wobbly").addEventListener("click", () => setSp(180, 7, "Wobbly"));
document.getElementById("sp-gentle").addEventListener("click", () => setSp(120, 18, "Gentle"));
let spFollow = false;
const spQuickX = gsap.quickTo(spPuck, "x", { ease: "spring.bouncy" });
const spQuickY = gsap.quickTo(spPuck, "y", { ease: "spring.bouncy" });
const spFollowBtn = document.getElementById("sp-follow");
if (spFollowBtn) {
  spFollowBtn.addEventListener("click", () => {
    spFollow = !spFollow;
    spFollowBtn.textContent = spFollow ? "Spring quickTo: On" : "Spring quickTo: Off";
    spFollowBtn.classList.toggle("primary", spFollow);
    spStat.textContent = spFollow ? "quickTo(spring.bouncy) · Move Pointer" : `k=${spCfg.stiffness} c=${spCfg.damping} · Velocity Preserved`;
  });
}
spArena.addEventListener("pointermove", (e) => {
  if (!spFollow) return;
  const r = spArena.getBoundingClientRect();
  const tx = Math.max(24, Math.min(r.width - 24, e.clientX - r.left));
  const ty = Math.max(24, Math.min(r.height - 24, e.clientY - r.top));
  spCross.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
  spQuickX(tx);
  spQuickY(ty);
});
gsap.set([spPuck, spG1, spG2], { x: 90, y: 115 });
flingSpring(280, 115);

// --- 3. Complex CSS & Percentage Keyframes ---
const prism = document.getElementById("prism-card");
const cssStat = document.getElementById("css-stat");
let prismAnim = null;
document.getElementById("css-kf").addEventListener("click", () => {
  if (prismAnim) prismAnim.kill();
  cssStat.textContent = "0% → 40% → 75% → 100% Keyframes";
  prismAnim = gsap.to(prism, {
    duration: 2.0,
    keyframes: {
      "0%":   { x: 0, scale: 1, rotation: 0, clipPath: "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)", filter: "blur(0px) hue-rotate(0deg) saturate(1.15)" },
      "40%":  { x: 75, scale: 1.07, rotation: -6, clipPath: "polygon(14% 0%, 100% 10%, 86% 100%, 0% 90%)", filter: "blur(0px) hue-rotate(95deg) saturate(1.9)" },
      "75%":  { x: -75, scale: 0.94, rotation: 6, clipPath: "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)", filter: "blur(1.2px) hue-rotate(210deg) saturate(2.2)" },
      "100%": { x: 0, scale: 1, rotation: 0, clipPath: "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)", filter: "blur(0px) hue-rotate(0deg) saturate(1.15)" },
      easeEach: "power2.inOut",
    },
  });
});
document.getElementById("css-diamond").addEventListener("click", () => {
  if (prismAnim) prismAnim.kill();
  prismAnim = gsap.to(prism, { clipPath: "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)", scale: 1.06, duration: 0.9, ease: "spring.bouncy" });
});
document.getElementById("css-glow").addEventListener("click", () => {
  if (prismAnim) prismAnim.kill();
  prismAnim = gsap.to(prism, { filter: "blur(0px) hue-rotate(150deg) saturate(2.2)", boxShadow: "0 18px 54px rgba(56, 189, 248, 0.72)", duration: 0.8, ease: "power3.out" });
});
document.getElementById("css-reset").addEventListener("click", () => {
  if (prismAnim) prismAnim.kill();
  prismAnim = gsap.to(prism, { x: 0, scale: 1, rotation: 0, clipPath: "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)", filter: "blur(0px) hue-rotate(0deg) saturate(1.15)", boxShadow: "0 12px 34px rgba(24, 226, 153, 0.4)", duration: 0.5 });
});

// --- 4. 2D Stagger DOM Grid ---
const gridEl = document.getElementById("stagger-grid");
const gridStat = document.getElementById("grid-stat");
const tiles = [];
for (let i = 0; i < 60; i++) {
  const div = document.createElement("div");
  div.className = "tile";
  div.addEventListener("click", () => pulseGrid(i, "elastic.out(1, 0.5)"));
  gridEl.appendChild(div);
  tiles.push(div);
}
function pulseGrid(from, ease = "back.out(1.7)") {
  gridStat.textContent = `stagger from: ${from} · ${ease}`;
  gsap.fromTo(tiles,
    { scale: 0.35, opacity: 0.25, rotation: -22 },
    { scale: 1, opacity: 1, rotation: 0, duration: 0.65, ease, stagger: { amount: 0.48, from, grid: [6, 10] } }
  );
}
document.getElementById("btn-stagger-center").addEventListener("click", () => pulseGrid("center"));
document.getElementById("btn-stagger-edges").addEventListener("click", () => pulseGrid("edges"));
document.getElementById("btn-stagger-random").addEventListener("click", () => pulseGrid("random", "spring.bouncy"));
pulseGrid("center");

// --- 5. Interactive Bezier MotionPathHelper + MorphSVG ---
const bezPath = document.getElementById("bezier-path");
const bezShip = document.getElementById("bezier-ship");
const shipObj = { x: 28, y: 155, rotation: 0 };
let shipTw = null;
function flyBezier(d) {
  if (shipTw) shipTw.kill();
  shipTw = gsap.to(shipObj, { motionPath: { path: d, autoRotate: true }, duration: 3.2, repeat: -1, yoyo: true, ease: "sine.inOut" });
}
const editor = gsap.MotionPathHelper.editPath(bezPath, {
  onUpdate: (d) => {
    document.getElementById("morph-stat").textContent = "Live Bezier edited — WASM LUT updated!";
    flyBezier(d);
  },
});
flyBezier(editor.getPath());
document.getElementById("btn-path-reset").addEventListener("click", () => {
  editor.setPath("M 28,155 C 90,22 140,22 170,100 C 200,178 250,178 312,45");
});

const morphPathEl = document.getElementById("morph-path");
const SHAPES = [
  "M 50,8 L 92,86 L 8,86 Z",
  "M 50,5 L 62,36 L 95,38 L 69,58 L 78,92 L 50,72 L 22,92 L 31,58 L 5,38 L 38,36 Z",
  "M 50,8 L 88,24 L 84,66 L 50,94 L 16,66 L 12,24 Z",
];
let shapeIdx = 0;
morphPathEl.setAttribute("d", SHAPES[0]);
document.getElementById("btn-morph-next").addEventListener("click", () => {
  const next = (shapeIdx + 1) % SHAPES.length;
  const m = gsap.morphSVG.create(SHAPES[shapeIdx], SHAPES[next], { autoAlign: true });
  shapeIdx = next;
  const d = { p: 0 };
  gsap.to(d, {
    p: 1, duration: 0.9, ease: "spring.bouncy",
    onUpdate: () => { morphPathEl.setAttribute("d", m.toPathString(d.p)); },
  });
});

// --- 6. Zero-innerHTML ScrambleText & CodePlugin ---
const scramOut = document.getElementById("scramble-out");
const codeOut = document.getElementById("code-out");
const SAMPLE_CODE = `import gsap, { MotionPathHelper } from "./js/sync.js";

// 1. Velocity-preserving C11/WASM analytical spring physics
gsap.springTo("#puck", { x: 320, y: 120 }, { stiffness: 220, damping: 14 });

// 2. Complex CSS + Percentage Keyframes (1.68x faster in Real Chrome!)
gsap.to("#prism", {
  duration: 1.8,
  keyframes: { "50%": { clipPath: "polygon(50% 0%,100% 50%,50% 100%,0% 50%)" }, "100%": { scale: 1 } }
});`;

document.getElementById("btn-scramble").addEventListener("click", () => {
  gsap.to(scramOut, {
    scrambleText: { text: "GSAP-C v2.10 · 23/23 SWEEP VS GSAP 3.15.1", chars: "01ABCDEF#*", speed: 0.4 },
    duration: 1.2, ease: "none",
  });
});
let codeTw = null;
const runCode = (m) => {
  if (codeTw) codeTw.kill();
  codeTw = gsap.code.reveal(codeOut, SAMPLE_CODE, { lang: "js", mode: m, duration: m === "chars" ? 1.8 : 0.9, lineNumbers: true, highlightLines: [4, 9], cursor: true });
};
document.getElementById("btn-code-chars").addEventListener("click", () => runCode("chars"));
document.getElementById("btn-code-lines").addEventListener("click", () => runCode("lines"));
gsap.code.highlight(codeOut, SAMPLE_CODE, { lang: "js", lineNumbers: true, highlightLines: [4, 9] });

// --- Global exportRoot() Playback Speed / Pause Controls ---
let rootPaused = false;
let rootScale = 1.0;
const rootToggleBtn = document.getElementById("root-toggle");
const rootSlowBtn = document.getElementById("root-slow");
const rootNormBtn = document.getElementById("root-norm");
const rootFastBtn = document.getElementById("root-fast");
const updateSpeedBtns = () => {
  [rootSlowBtn, rootNormBtn, rootFastBtn].forEach((b) => { if (b) b.style.borderColor = ""; });
  const active = rootScale < 0.5 ? rootSlowBtn : (rootScale > 1.5 ? rootFastBtn : rootNormBtn);
  if (active) active.style.borderColor = "var(--accent)";
};
if (rootToggleBtn) {
  rootToggleBtn.addEventListener("click", () => {
    rootPaused = !rootPaused;
    const root = gsap.exportRoot();
    if (rootPaused) root.pause();
    else root.play();
    rootToggleBtn.textContent = rootPaused ? "Resume All" : "Pause All";
  });
}
const setRootScale = (s) => {
  rootScale = s;
  gsap.exportRoot().timeScale(s);
  updateSpeedBtns();
};
if (rootSlowBtn) rootSlowBtn.addEventListener("click", () => setRootScale(0.25));
if (rootNormBtn) rootNormBtn.addEventListener("click", () => setRootScale(1.0));
if (rootFastBtn) rootFastBtn.addEventListener("click", () => setRootScale(2.0));
updateSpeedBtns();

// --- Master 60 FPS Loop ---
const pStat = document.getElementById("particle-stat");
let last = performance.now();
let simTime = 0;
let fpsSmooth = 60;
function frame(now) {
  const rawDt = Math.min((now - last) / 1000, 0.05);
  last = now;
  if (rawDt > 0) fpsSmooth = fpsSmooth * 0.9 + (1 / rawDt) * 0.1;
  const dt = rootPaused ? 0 : rawDt * rootScale;
  simTime += dt;

  const t0 = performance.now();
  if (dt > 0) gsap.tick(dt);
  const tickMs = performance.now() - t0;

  // Render 25,000 WASM SIMD128 particles
  pix32.fill(BG32);
  const tSec = simTime * 0.75;
  const cosT = Math.cos(tSec);
  const sinT = Math.sin(tSec);
  const gx = grp.x;
  const gz = grp.z;
  const cx = W * 0.5 + (mouseActive ? mouseNx * 70 : 0);
  const cy = H * 0.5 + (mouseActive ? mouseNy * 35 : 0);
  for (let i = 0; i < N; i++) {
    let sx, sy;
    if (pMode === "vortex") {
      const u = baseU[i] + gz[i] * 0.25;
      const v = baseV[i] + tSec * 1.5;
      const R = 210 + gx[i] * 60;
      const r = 60 + gx[i] * 24;
      const tx = (R + r * Math.cos(v)) * Math.cos(u);
      const ty = r * Math.sin(v);
      const tz = (R + r * Math.cos(v)) * Math.sin(u);
      const rx = tx * cosT - tz * sinT;
      const rz = tx * sinT + tz * cosT;
      const persp = 480 / (480 + rz + 210);
      sx = (cx + rx * persp) | 0;
      sy = (cy + ty * persp * 1.3) | 0;
    } else {
      const col = i % 250;
      const row = (i / 250) | 0;
      const nx = (col / 249) * 2 - 1;
      const ny = (row / 99) * 2 - 1;
      const wave = gx[i];
      const swirl = pMode === "ring" ? wave * 0.7 : (1 - wave) * 0.55;
      const scale = 0.45 + wave * 0.5;
      sx = (cx + (nx * Math.cos(swirl) - ny * Math.sin(swirl)) * (W * 0.44 * scale)) | 0;
      sy = (cy + (nx * Math.sin(swirl) + ny * Math.cos(swirl)) * (H * 0.42 * scale)) | 0;
    }
    if (sx >= 0 && sx < W && sy >= 0 && sy < H) {
      pix32[sy * W + sx] = (i & 15) === 0 ? WH32 : ((i & 3) === 0 ? PU32 : ((i & 1) ? EM32 : CY32));
    }
  }
  ctx.putImageData(imgData, 0, 0);

  bezShip.setAttribute("transform", `translate(${shipObj.x.toFixed(1)},${shipObj.y.toFixed(1)}) rotate(${shipObj.rotation.toFixed(1)})`);
  pStat.textContent = `${N.toLocaleString()} targets · ${tickMs.toFixed(2)} ms/tick (${mode})`;
  const speedTag = rootPaused ? "PAUSED" : (rootScale !== 1 ? `${rootScale}×` : `${Math.round(fpsSmooth)} FPS`);
  perfBadge.textContent = `${speedTag} · ${tickMs.toFixed(2)} ms`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
