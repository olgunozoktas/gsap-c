// GSAP-C Full Documentation Runtime — 16 Live Real-WASM Interactive Demos
// Loads dist/gsap-simd.wasm (with automatic dist/gsap.wasm Scalar fallback)
// Strictly zero innerHTML (textContent & DOM APIs only).

// ============================================================================
// 1. Theme, Mobile Drawer, Sidebar Search, Copy Buttons, TOC & Scroll-Spy
// ============================================================================

const themeBtn = document.getElementById("theme-toggle");
const storedTheme = (() => {
  try { return localStorage.getItem("gsapc-docs-theme"); } catch { return null; }
})();
const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
let currentTheme = storedTheme || (prefersDark ? "dark" : "light");

function applyTheme(t) {
  currentTheme = t;
  document.documentElement.setAttribute("data-theme", t);
  if (themeBtn) themeBtn.textContent = t === "dark" ? "Light" : "Dark";
  try { localStorage.setItem("gsapc-docs-theme", t); } catch { /* ignore */ }
}
applyTheme(currentTheme);
if (themeBtn) {
  themeBtn.addEventListener("click", () => applyTheme(currentTheme === "dark" ? "light" : "dark"));
}

const sidebar = document.getElementById("sidebar");
const menuBtn = document.getElementById("menu-toggle");
if (menuBtn && sidebar) {
  menuBtn.addEventListener("click", () => sidebar.classList.toggle("open"));
  sidebar.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => sidebar.classList.remove("open")));
}

const searchInput = document.getElementById("nav-search");
const navLinks = Array.from(document.querySelectorAll(".sidebar .nav-link"));
if (searchInput) {
  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim().toLowerCase();
    for (const a of navLinks) {
      a.classList.toggle("hidden-by-search", Boolean(q) && !a.textContent.toLowerCase().includes(q));
    }
  });
  window.addEventListener("keydown", (ev) => {
    if (ev.key === "/" && document.activeElement !== searchInput && !ev.metaKey && !ev.ctrlKey) {
      ev.preventDefault();
      searchInput.focus();
    }
  });
}

document.querySelectorAll(".code-block .copy-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const code = btn.closest(".code-block")?.querySelector("code");
    if (!code) return;
    if (navigator.clipboard) navigator.clipboard.writeText(code.textContent).catch(() => {});
    btn.textContent = "Copied";
    setTimeout(() => { btn.textContent = "Copy"; }, 1200);
  });
});

const tocList = document.getElementById("toc-list");
const sections = Array.from(document.querySelectorAll("main section[id]"));
const tocLinks = [];
if (tocList) {
  for (const sec of sections) {
    const heading = sec.querySelector("h1, h2");
    if (!heading) continue;
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = "#" + sec.id;
    a.textContent = heading.textContent;
    li.appendChild(a);
    tocList.appendChild(li);
    tocLinks.push({ id: sec.id, el: a });
  }
}

function updateActiveNav() {
  let activeId = sections[0]?.id || "overview";
  for (const sec of sections) {
    if (sec.getBoundingClientRect().top <= 110) activeId = sec.id;
  }
  for (const a of navLinks) a.classList.toggle("active", a.getAttribute("href") === "#" + activeId);
  for (const item of tocLinks) item.el.classList.toggle("active", item.id === activeId);
}
window.addEventListener("scroll", updateActiveNav, { passive: true });
updateActiveNav();

// ============================================================================
// 2. Load REAL GSAP-C WASM Engine (GitHub Pages ./js/ & local ../js/)
// ============================================================================

const statusPill = document.getElementById("wasm-status");

async function loadGsapEngine() {
  let mod;
  let basePrefix = ".";
  try {
    mod = await import("./js/all.js");
  } catch {
    basePrefix = "..";
    mod = await import("../js/all.js");
  }

  let mode = "SIMD128";
  let wasmUrl = `${basePrefix}/dist/gsap-simd.wasm`;
  let wasmMod;
  let gsap;
  try {
    const r = await fetch(wasmUrl);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    wasmMod = await WebAssembly.compile(await r.arrayBuffer());
    gsap = await mod.createFullGsap(wasmMod, {
      maxTargets: 56000,
      maxTweens: 4096,
    });
  } catch {
    mode = "Scalar";
    wasmUrl = `${basePrefix}/dist/gsap.wasm`;
    const r = await fetch(wasmUrl);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    wasmMod = await WebAssembly.compile(await r.arrayBuffer());
    gsap = await mod.createFullGsap(wasmMod, {
      maxTargets: 56000,
      maxTweens: 4096,
    });
  }
  return { gsap, mod, mode, wasmMod };
}

try {
  const { gsap, mod, mode, wasmMod } = await loadGsapEngine();
  if (statusPill) statusPill.textContent = `WASM ${mode} · 60 FPS`;
  initAll17Demos(gsap, mod, wasmMod, mode);
} catch (err) {
  if (statusPill) statusPill.textContent = `WASM error: ${err?.message || "serve over HTTP"}`;
}

// ============================================================================
// 3. All 17 Live Real-WASM Interactive Demos + Live Benchmark Runner
// ============================================================================

function initAll17Demos(gsap, mod, wasmMod, wasmMode) {
  const { Draggable, Observer, SplitText, createFullGsap } = mod;

  // Highlight every static .code-block on the docs page using GSAP-C's own CodePlugin!
  document.querySelectorAll(".code-block").forEach((block) => {
    const label = (block.querySelector(".code-head span")?.textContent || "").toLowerCase();
    const codeEl = block.querySelector("pre code");
    if (!codeEl) return;
    const lang = label.includes("build") || label.includes("bash") || label.includes("makefile")
      ? "bash"
      : label.includes(".c") || label.includes(".h")
        ? "c"
        : "js";
    gsap.code.highlight(codeEl, codeEl.textContent, { lang, lineNumbers: false });
  });
  // --------------------------------------------------------------------------
  // DEMO 1: Core Tweens (to / from / fromTo / yoyo / relative / overwrite / set)
  // --------------------------------------------------------------------------
  const d1Boxes = ["d1-b0", "d1-b1", "d1-b2"].map((id) => document.getElementById(id));
  const d1Stat = document.getElementById("d1-stat");

  const d1Reset = () => {
    gsap.killTweensOf(d1Boxes);
    gsap.set(d1Boxes, { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 });
    d1Stat.textContent = "gsap.set() reset";
  };

  document.getElementById("d1-to").addEventListener("click", () => {
    d1Reset();
    gsap.to(d1Boxes, { x: 240, rotation: 360, duration: 0.9, ease: "power2.out", stagger: 0.08 });
    d1Stat.textContent = "gsap.to({ x: 240, rotation: 360 })";
  });
  document.getElementById("d1-from").addEventListener("click", () => {
    d1Reset();
    gsap.from(d1Boxes, { y: -42, opacity: 0, duration: 0.75, ease: "bounce.out", stagger: 0.09 });
    d1Stat.textContent = "gsap.from({ y: -42, opacity: 0 })";
  });
  document.getElementById("d1-fromto").addEventListener("click", () => {
    d1Reset();
    gsap.fromTo(
      d1Boxes,
      { scaleX: 0.25, scaleY: 0.25, rotation: -90 },
      { scaleX: 1, scaleY: 1, rotation: 0, duration: 0.85, ease: "elastic.out(1, 0.45)", stagger: 0.08 }
    );
    d1Stat.textContent = "gsap.fromTo(0.25 -> 1.0)";
  });
  document.getElementById("d1-yoyo").addEventListener("click", () => {
    d1Reset();
    gsap.to(d1Boxes, { x: 220, duration: 0.6, repeat: 1, yoyo: true, ease: "sine.inOut", stagger: 0.07 });
    d1Stat.textContent = "repeat: 1, yoyo: true";
  });
  document.getElementById("d1-rel").addEventListener("click", () => {
    gsap.to(d1Boxes, { x: "+=55", duration: 0.4, ease: "back.out(1.7)", overwrite: "auto" });
    d1Stat.textContent = 'relative x: "+=55"';
  });
  document.getElementById("d1-ov").addEventListener("click", () => {
    d1Reset();
    gsap.to(d1Boxes[0], { x: 100, y: -22, duration: 1.4, ease: "none" });
    setTimeout(() => {
      gsap.to(d1Boxes[0], { x: 320, duration: 0.6, ease: "power2.out", overwrite: "auto" });
      d1Stat.textContent = 'overwrite: "auto" replaced x, kept y!';
    }, 280);
  });
  document.getElementById("d1-reset").addEventListener("click", d1Reset);

  // --------------------------------------------------------------------------
  // DEMO 2: All 38 Built-In Eases + CustomEase + CustomBounce/Squash + Wiggle + ExpoScale
  // --------------------------------------------------------------------------
  const d2Base = document.getElementById("d2-base");
  const d2Dir = document.getElementById("d2-dir");
  const d2Curve = document.getElementById("d2-curve");
  const d2Dot = document.getElementById("d2-dot");
  const d2Track = document.getElementById("d2-track");
  const d2Puck = document.getElementById("d2-puck");
  const d2Ball = document.getElementById("d2-ball");
  const d2Stat = document.getElementById("d2-stat");

  gsap.registerEase("docsSnappy", "M0,0 C0.12,0.88 0.28,1 1,1");
  const customBounce = gsap.customBounce.create(0.7, 2.5);
  const customWiggle = gsap.customWiggle.create(6, "easeOut");
  const expoScale = gsap.expoScale.config(1, 6);

  const d2Driver = { x: 0 };
  let d2Tw = null;
  let d2BallTw = null;
  let d2Elapsed = 0;
  const D2_DUR = 1.25;

  function resolveD2Ease() {
    const b = d2Base.value;
    const d = d2Dir.value;
    const noDir = b === "none" || b.startsWith("steps") || b.startsWith("slow") || b.startsWith("custom") || b === "expoScale";
    d2Dir.disabled = noDir;
    if (b === "customEase") return { label: 'CustomEase("M0,0 C0.12,0.88 0.28,1 1,1")', ease: "docsSnappy", squash: false };
    if (b === "customBounce") return { label: "CustomBounce(0.7, 2.5) + squash", ease: customBounce.ease, squash: true };
    if (b === "customWiggle") return { label: 'CustomWiggle(6, "easeOut")', ease: customWiggle, squash: false };
    if (b === "expoScale") return { label: "ExpoScaleEase(1, 6)", ease: expoScale, squash: false };
    const name = noDir ? b : `${b}.${d}`;
    return { label: name, ease: name, squash: false };
  }

  function playD2() {
    if (d2Tw) d2Tw.kill();
    if (d2BallTw) d2BallTw.kill();
    const { label, ease, squash } = resolveD2Ease();
    d2Stat.textContent = label;

    // Sample curve directly from WASM!
    const probe = { x: 0 };
    const pTw = gsap.fromTo(probe, { x: 0 }, { x: 1, duration: 1.0, ease });
    let dPath = "";
    for (let i = 0; i <= 64; i++) {
      const p = i / 64;
      pTw.progress(p);
      dPath += (i === 0 ? "M" : " L") + (16 + p * 228).toFixed(1) + "," + (98 - probe.x * 76).toFixed(1);
    }
    pTw.kill();
    d2Curve.setAttribute("d", dPath);

    d2Driver.x = 0;
    d2Elapsed = 0;
    d2Tw = gsap.fromTo(d2Driver, { x: 0 }, { x: 1, duration: D2_DUR, ease, repeat: -1, yoyo: true });

    gsap.set(d2Ball, { y: -64, scaleX: 1, scaleY: 1 });
    if (squash) {
      d2BallTw = gsap.timeline({ repeat: -1, repeatDelay: 0.4 })
        .to(d2Ball, { y: 0, duration: 1.25, ease: customBounce.ease }, 0)
        .to(d2Ball, { scaleX: 1.45, scaleY: 0.62, duration: 1.25, ease: customBounce.squashEase }, 0);
    } else {
      d2BallTw = gsap.fromTo(d2Ball, { y: -64 }, { y: 0, duration: D2_DUR, ease, repeat: -1, yoyo: true });
    }
  }
  d2Base.addEventListener("change", playD2);
  d2Dir.addEventListener("change", playD2);
  document.getElementById("d2-replay").addEventListener("click", playD2);
  playD2();

  // --------------------------------------------------------------------------
  // DEMO 3: Timeline Choreography, Labels & Scrubber
  // --------------------------------------------------------------------------
  const d3Els = ["d3-a", "d3-b", "d3-c"].map((id) => document.getElementById(id));
  const d3Stat = document.getElementById("d3-stat");
  const d3Scrub = document.getElementById("d3-scrub");
  const d3Tl = gsap.timeline({ defaults: { duration: 0.55, ease: "back.out(1.6)" } });
  d3Tl
    .addLabel("intro", 0)
    .fromTo(d3Els[0], { y: 28, opacity: 0.15, scaleX: 0.82 }, { y: 0, opacity: 1, scaleX: 1 }, "intro")
    .addLabel("cards", 0.35)
    .fromTo(d3Els[1], { y: 28, opacity: 0.15, scaleX: 0.82 }, { y: 0, opacity: 1, scaleX: 1 }, "cards")
    .addLabel("finish", 0.7)
    .fromTo(d3Els[2], { y: 28, opacity: 0.15, scaleX: 0.82 }, { y: 0, opacity: 1, scaleX: 1 }, "finish");

  document.getElementById("d3-play").addEventListener("click", () => {
    if (d3Tl.progress() >= 0.99) d3Tl.seek(0);
    d3Tl.play();
  });
  document.getElementById("d3-pause").addEventListener("click", () => d3Tl.pause());
  document.getElementById("d3-rev").addEventListener("click", () => d3Tl.reverse());
  document.getElementById("d3-s05").addEventListener("click", () => d3Tl.timeScale(0.5));
  document.getElementById("d3-s1").addEventListener("click", () => d3Tl.timeScale(1));
  document.getElementById("d3-s2").addEventListener("click", () => d3Tl.timeScale(2));
  document.getElementById("d3-l1").addEventListener("click", () => d3Tl.pause().seek(0));
  document.getElementById("d3-l2").addEventListener("click", () => d3Tl.pause().seek(0.35));
  document.getElementById("d3-l3").addEventListener("click", () => d3Tl.pause().seek(0.7));
  d3Scrub.addEventListener("input", () => {
    d3Tl.pause().progress(parseFloat(d3Scrub.value));
  });

  // --------------------------------------------------------------------------
  // DEMO 4: gsap.context(), registerEffect() & quickSetter()
  // --------------------------------------------------------------------------
  const d4Card = document.getElementById("d4-card");
  const d4CtxState = document.getElementById("d4-ctx-state");
  const d4Pad = document.getElementById("d4-pad");
  const d4Dot = document.getElementById("d4-dot");
  const d4Stat = document.getElementById("d4-stat");

  gsap.registerEffect({
    name: "popSpin",
    defaults: { duration: 0.75 },
    extendTimeline: true,
    effect: (targets, cfg) =>
      gsap.to(targets, { rotation: 360, scaleX: 1.15, scaleY: 1.15, duration: cfg.duration, ease: "back.out(2)" }),
  });

  let d4Ctx = null;
  document.getElementById("d4-effect").addEventListener("click", () => {
    if (d4Ctx) d4Ctx.revert();
    d4Ctx = gsap.context(() => {
      gsap.timeline().popSpin(d4Card, { duration: 0.8 });
    });
    d4CtxState.textContent = "context: active (snapshot saved)";
  });
  document.getElementById("d4-revert").addEventListener("click", () => {
    if (d4Ctx) {
      d4Ctx.revert();
      d4Ctx = null;
    }
    gsap.set(d4Card, { rotation: 0, scaleX: 1, scaleY: 1 });
    d4CtxState.textContent = "context: reverted cleanly";
  });

  const setDotX = gsap.quickSetter(d4Dot, "x");
  const setDotY = gsap.quickSetter(d4Dot, "y");
  setDotX(140);
  setDotY(75);
  d4Pad.addEventListener("pointermove", (e) => {
    const r = d4Pad.getBoundingClientRect();
    const x = Math.max(12, Math.min(r.width - 12, e.clientX - r.left));
    const y = Math.max(12, Math.min(r.height - 12, e.clientY - r.top));
    setDotX(x);
    setDotY(y);
    d4Stat.textContent = `quickSetter -> x:${x.toFixed(0)} y:${y.toFixed(0)}`;
  });

  // --------------------------------------------------------------------------
  // DEMO 5: 50,000-Target Bulk SoA Stress Canvas (TargetGroup SIMD128 + Uint32Array)
  // --------------------------------------------------------------------------
  const d5Canvas = document.getElementById("d5-canvas");
  const d5Ctx = d5Canvas.getContext("2d");
  const d5Stat = document.getElementById("d5-stat");
  const d5CountSel = document.getElementById("d5-count");
  const MAX_N = 50000;
  let activeN = 50000;
  let d5Mode = "center";
  const grp = gsap.createTargetGroup(MAX_N);
  const W5 = d5Canvas.width;
  const H5 = d5Canvas.height;
  const imgData = d5Ctx.createImageData(W5, H5);
  const pix32 = new Uint32Array(imgData.data.buffer);
  const BG_COL = 0xff0d0d0d; // ABGR little-endian #0d0d0d
  const COL_EMERALD = 0xff99e218; // #18e299
  const COL_CYAN = 0xfff8bd38;    // #38bdf8
  const COL_WHITE = 0xfff0f0f0;

  // Precompute deterministic 3D torus + scatter base coordinates
  const baseU = new Float32Array(MAX_N);
  const baseV = new Float32Array(MAX_N);
  for (let i = 0; i < MAX_N; i++) {
    grp.x[i] = 0;
    grp.y[i] = 0;
    grp.z[i] = 0;
    baseU[i] = ((i % 250) / 249) * Math.PI * 2;
    baseV[i] = (((i / 250) | 0) / 199) * Math.PI * 2;
  }

  function triggerSoa(mode) {
    d5Mode = mode;
    const cols = 250;
    const rows = Math.max(1, Math.floor(activeN / cols));
    const from = mode === "edges" ? "edges" : mode === "random" ? "random" : "center";
    const ease = mode === "edges"
      ? "back.out(1.4)"
      : mode === "vortex"
        ? "sine.inOut"
        : mode === "random"
          ? "expo.out"
          : "elastic.out(1, 0.45)";
    const targetVal = (grp.x[0] > 0.5) ? 0.0 : 1.0;
    grp.to({
      x: targetVal,
      y: 1.0 - targetVal,
      z: mode === "vortex" ? 6.283185 : (targetVal ? 1.0 : 0.0),
      duration: mode === "vortex" ? 1.8 : 1.35,
      ease,
      overwrite: "auto",
      stagger: { amount: 0.85, from, grid: [rows, cols], ease: "power2.out" },
    });
  }

  d5CountSel.addEventListener("change", () => {
    activeN = parseInt(d5CountSel.value, 10) || 50000;
    triggerSoa(d5Mode);
  });
  document.getElementById("d5-center").addEventListener("click", () => triggerSoa("center"));
  document.getElementById("d5-edges").addEventListener("click", () => triggerSoa("edges"));
  document.getElementById("d5-vortex").addEventListener("click", () => triggerSoa("vortex"));
  document.getElementById("d5-random").addEventListener("click", () => triggerSoa("random"));
  triggerSoa("vortex");

  // --------------------------------------------------------------------------
  // DEMO 6: 2D Stagger DOM Grid (10x6 + Axis Lock)
  // --------------------------------------------------------------------------
  const d6Grid = document.getElementById("d6-grid");
  const d6Stat = document.getElementById("d6-stat");
  const d6Axis = document.getElementById("d6-axis");
  const d6Tiles = [];
  for (let i = 0; i < 60; i++) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = i % 2 === 0 ? "stagger-tile" : "stagger-tile alt";
    b.setAttribute("aria-label", `Grid tile ${i}`);
    b.addEventListener("click", () => pulseD6(i));
    d6Grid.appendChild(b);
    d6Tiles.push(b);
  }
  function pulseD6(from) {
    const axis = d6Axis.value || undefined;
    d6Stat.textContent = `from: ${typeof from === "number" ? from : `"${from}"`}${axis ? ` · axis: "${axis}"` : ""}`;
    gsap.fromTo(
      d6Tiles,
      { scaleX: 0.28, scaleY: 0.28, rotation: -35, opacity: 0.28 },
      {
        scaleX: 1, scaleY: 1, rotation: 0, opacity: 1,
        duration: 0.72, ease: "elastic.out(1, 0.5)", overwrite: "auto",
        stagger: { amount: 0.48, from, grid: [6, 10], axis },
      }
    );
  }
  ["center", "edges", "start", "end", "random"].forEach((k) => {
    document.getElementById(`d6-${k}`).addEventListener("click", () => pulseD6(k));
  });

  // --------------------------------------------------------------------------
  // DEMO 7: Multi-Shape MorphSVG + Real C/WASM ASCII d="..." Preview
  // --------------------------------------------------------------------------
  const MORPH_SHAPES = [
    { name: "Triangle", d: "M50,10 L90,88 L10,88 Z" },
    { name: "Star", d: "M50,5 L61,36 L95,36 L68,57 L78,91 L50,70 L22,91 L32,57 L5,36 L39,36 Z" },
    { name: "Hexagon", d: "M50,8 L86,29 L86,71 L50,92 L14,71 L14,29 Z" },
    { name: "Shield", d: "M50,8 L86,22 L82,62 C78,80 64,90 50,94 C36,90 22,80 18,62 L14,22 Z" },
    { name: "Bolt", d: "M58,6 L22,54 L47,54 L38,94 L78,44 L52,44 Z" },
  ];
  const d7Path = document.getElementById("d7-path");
  const d7Stat = document.getElementById("d7-stat");
  const d7Dstr = document.getElementById("d7-dstr");
  const d7Scrub = document.getElementById("d7-scrub");
  let d7From = 0;
  let d7To = 1;
  let d7Morph = gsap.morphSVG.create(MORPH_SHAPES[0].d, MORPH_SHAPES[1].d, { autoAlign: true });
  const d7Driver = { x: 0 };
  let d7Tw = null;

  function renderD7(ratio) {
    const s = d7Morph.toPathString(ratio);
    d7Path.setAttribute("d", s);
    d7Dstr.textContent = `d="${s.slice(0, 110)}..." (${s.length} chars)`;
    d7Stat.textContent = `${MORPH_SHAPES[d7From].name} -> ${MORPH_SHAPES[d7To].name} (${Math.round(ratio * 100)}%)`;
    d7Scrub.value = ratio.toFixed(2);
  }
  renderD7(0);

  document.querySelectorAll(".d7-shape").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = parseInt(btn.dataset.morphTarget, 10);
      if (d7Tw) d7Tw.kill();
      const currentD = d7Morph.toPathString(d7Driver.x) || MORPH_SHAPES[d7From].d;
      d7From = d7Driver.x > 0.5 ? d7To : d7From;
      d7To = idx;
      d7Morph = gsap.morphSVG.create(currentD, MORPH_SHAPES[idx].d, { autoAlign: true });
      d7Driver.x = 0;
      document.querySelectorAll(".d7-shape").forEach((b) => b.classList.toggle("btn-primary", b === btn));
      d7Tw = gsap.to(d7Driver, {
        x: 1, duration: 0.85, ease: "elastic.out(1, 0.55)",
        onUpdate: () => renderD7(d7Driver.x),
      });
    });
  });
  d7Scrub.addEventListener("input", () => {
    if (d7Tw) d7Tw.kill();
    d7Driver.x = parseFloat(d7Scrub.value);
    renderD7(d7Driver.x);
  });

  // --------------------------------------------------------------------------
  // DEMO 8: DrawSVGPlugin
  // --------------------------------------------------------------------------
  const d8Path = document.getElementById("d8-path");
  const d8Stat = document.getElementById("d8-stat");
  const d8Len = typeof d8Path.getTotalLength === "function" ? d8Path.getTotalLength() : 420;
  const d8Driver = { x: 0, y: 100 };
  let d8Tw = null;
  gsap.drawSVG.apply(d8Path, "0% 100%", d8Len);

  function runDraw(fromS, fromE, toS, toE, label) {
    if (d8Tw) d8Tw.kill();
    d8Driver.x = fromS;
    d8Driver.y = fromE;
    d8Tw = gsap.to(d8Driver, {
      x: toS, y: toE, duration: 1.2, ease: "power2.inOut",
      onUpdate: () => {
        const spec = `${d8Driver.x.toFixed(1)}% ${d8Driver.y.toFixed(1)}%`;
        const r = gsap.drawSVG.apply(d8Path, spec, d8Len);
        d8Stat.textContent = `${label} · dash:${r.dashLength.toFixed(0)} off:${r.dashOffset.toFixed(0)}`;
      },
    });
  }
  document.getElementById("d8-full").addEventListener("click", () => runDraw(0, 0, 0, 100, "0%->100%"));
  document.getElementById("d8-center").addEventListener("click", () => runDraw(50, 50, 0, 100, "Center-Out"));
  document.getElementById("d8-snake").addEventListener("click", () => runDraw(0, 25, 75, 100, "Travelling"));

  // --------------------------------------------------------------------------
  // DEMO 9: MotionPath + autoRotate
  // --------------------------------------------------------------------------
  const d9PathId = gsap.registerMotionPath([
    [24, 105, 85, 10, 155, 10, 190, 75],
    [190, 75, 225, 140, 295, 140, 356, 45],
  ]);
  const d9RocketEl = document.getElementById("d9-rocket");
  const d9Stat = document.getElementById("d9-stat");
  const d9Auto = document.getElementById("d9-auto");
  const d9Offset = document.getElementById("d9-offset");
  const d9Obj = { x: 24, y: 105, rotation: 0 };
  let d9Tw = null;

  function startD9() {
    if (d9Tw) d9Tw.kill();
    d9Obj.x = 24; d9Obj.y = 105; d9Obj.rotation = 0;
    const ar = d9Auto.checked ? parseFloat(d9Offset.value) : false;
    d9Tw = gsap.to(d9Obj, {
      duration: 2.8, ease: "sine.inOut", repeat: -1, yoyo: true,
      motionPath: { pathId: d9PathId, autoRotate: ar === 0 ? true : ar },
    });
  }
  document.getElementById("d9-restart").addEventListener("click", startD9);
  d9Auto.addEventListener("change", startD9);
  d9Offset.addEventListener("change", startD9);
  startD9();

  // --------------------------------------------------------------------------
  // DEMO 10: Real WASM Physics2D Particle Launcher
  // --------------------------------------------------------------------------
  const d10Canvas = document.getElementById("d10-canvas");
  const d10Ctx = d10Canvas.getContext("2d");
  const d10Stat = document.getElementById("d10-stat");
  const d10Vel = document.getElementById("d10-vel");
  const d10Grav = document.getElementById("d10-grav");
  const d10Fric = document.getElementById("d10-fric");
  const physPool = [];
  const PHYS_COLS = ["#22c55e", "#38bdf8", "#fbbf24", "#f472b6"];

  function fireWasmPhysicsBurst(cx, cy) {
    const vBase = parseFloat(d10Vel.value);
    const grav = parseFloat(d10Grav.value);
    const fric = parseFloat(d10Fric.value);
    for (let i = 0; i < 28; i++) {
      const p = { x: cx, y: cy, opacity: 1, color: PHYS_COLS[i % PHYS_COLS.length], alive: true };
      const angle = -150 + (i / 27) * 120 + (Math.random() - 0.5) * 14;
      const velocity = vBase * (0.55 + Math.random() * 0.65);
      const dur = 1.4 + Math.random() * 0.5;
      gsap.to(p, {
        duration: dur,
        opacity: 0,
        physics2D: { velocity, angle, gravity: grav, friction: fric },
        onComplete: () => { p.alive = false; },
      });
      physPool.push(p);
    }
    if (physPool.length > 160) physPool.splice(0, physPool.length - 160);
    d10Stat.textContent = `WASM physics2D active: ${physPool.filter((p) => p.alive).length} particles`;
  }
  document.getElementById("d10-burst").addEventListener("click", () => fireWasmPhysicsBurst(410, 175));
  d10Canvas.addEventListener("click", (ev) => {
    const r = d10Canvas.getBoundingClientRect();
    fireWasmPhysicsBurst(((ev.clientX - r.left) / r.width) * d10Canvas.width, ((ev.clientY - r.top) / r.height) * d10Canvas.height);
  });
  fireWasmPhysicsBurst(410, 175);

  // --------------------------------------------------------------------------
  // DEMO 11: Draggable + InertiaPlugin + Live Snap + Lock Axis + Rotary Dial
  // --------------------------------------------------------------------------
  const d11Arena = document.getElementById("d11-arena");
  const d11Puck = document.getElementById("d11-puck");
  const d11Dial = document.getElementById("d11-dial");
  const d11Stat = document.getElementById("d11-stat");
  const d11Rot = document.getElementById("d11-rot");
  const d11SnapBtn = document.getElementById("d11-snap-toggle");
  const d11AxisBtn = document.getElementById("d11-axis-toggle");
  const d11ResetBtn = document.getElementById("d11-reset");

  let d11SnapOn = false;
  let d11AxisOn = false;
  let d11Inst = null;

  function mountD11Draggable() {
    if (d11Inst) d11Inst.kill();
    const maxDragX = Math.max(120, (d11Arena.clientWidth || 320) - 96);
    [d11Inst] = Draggable.create(gsap, d11Puck, {
      type: "x,y",
      bounds: { minX: 0, maxX: maxDragX, minY: -50, maxY: 50 },
      liveSnap: d11SnapOn ? { x: (v) => Math.round(v / 40) * 40, y: [-40, 0, 40] } : null,
      lockAxis: d11AxisOn,
      inertia: true,
      resistance: 700,
      onDrag() {
        const ax = this.lockedAxis ? ` · axis:${this.lockedAxis}` : "";
        d11Stat.textContent = `dragging -> x:${this.x.toFixed(0)} y:${this.y.toFixed(0)}${ax}`;
      },
      onThrowUpdate() {
        d11Stat.textContent = `inertia throw -> x:${this.x.toFixed(0)} y:${this.y.toFixed(0)}`;
      },
      onThrowComplete() {
        d11Stat.textContent = `settled -> x:${this.x.toFixed(0)} y:${this.y.toFixed(0)}`;
      },
    });
  }
  mountD11Draggable();
  if (d11SnapBtn) {
    d11SnapBtn.addEventListener("click", () => {
      d11SnapOn = !d11SnapOn;
      d11SnapBtn.textContent = `Live 40px Snap: ${d11SnapOn ? "ON" : "OFF"}`;
      mountD11Draggable();
    });
  }
  if (d11AxisBtn) {
    d11AxisBtn.addEventListener("click", () => {
      d11AxisOn = !d11AxisOn;
      d11AxisBtn.textContent = `Lock Axis: ${d11AxisOn ? "ON" : "OFF"}`;
      mountD11Draggable();
    });
  }
  if (d11ResetBtn) {
    d11ResetBtn.addEventListener("click", () => {
      gsap.to(d11Puck, { x: 0, y: 0, duration: 0.4, ease: "spring.snappy" });
      if (d11Inst) { d11Inst.x = 0; d11Inst.y = 0; }
      d11Stat.textContent = "reset -> x:0 y:0";
    });
  }
  Draggable.create(gsap, d11Dial, {
    type: "rotation",
    onDrag() { d11Rot.textContent = `rotation: ${this.rotation.toFixed(0)}°`; },
  });

  // --------------------------------------------------------------------------
  // DEMO 12: ScrollTrigger Embedded Viewport
  // --------------------------------------------------------------------------
  const d12Vp = document.getElementById("d12-viewport");
  const d12Stat = document.getElementById("d12-stat");
  const d12Zone = document.getElementById("d12-zone");
  const d12Bar = document.getElementById("d12-bar");
  const d12Pill = document.getElementById("d12-pill");
  const d12Log = document.getElementById("d12-log");
  const d12Events = [];
  const d12Driver = { x: 0, rotation: 0 };

  const logSt = (name) => {
    d12Events.push(name);
    if (d12Events.length > 5) d12Events.shift();
    d12Log.textContent = `Events: ${d12Events.join(" -> ")}`;
  };

  const d12Tw = gsap.to(d12Driver, {
    x: 240, rotation: 360, duration: 1.0, ease: "none",
    scrollTrigger: {
      start: 60,
      end: 400,
      scrub: true,
      onEnter: () => logSt("onEnter"),
      onLeave: () => logSt("onLeave"),
      onEnterBack: () => logSt("onEnterBack"),
      onLeaveBack: () => logSt("onLeaveBack"),
    },
  });

  function syncD12Scroll() {
    const sy = d12Vp.scrollTop;
    gsap.scrollTrigger.update(sy, 1 / 60);
    const st = d12Tw.scrollTrigger;
    d12Bar.style.width = `${(st.progress * 100).toFixed(1)}%`;
    d12Pill.style.transform = `translateX(${d12Driver.x.toFixed(1)}px)`;
    d12Zone.textContent = st.isActive ? "ACTIVE" : (st.progress >= 1 ? "AFTER" : "BEFORE");
    d12Stat.textContent = `scrollTop:${sy.toFixed(0)} · progress:${st.progress.toFixed(2)} · dir:${st.direction}`;
  }
  d12Vp.addEventListener("scroll", syncD12Scroll, { passive: true });
  syncD12Scroll();

  // --------------------------------------------------------------------------
  // DEMO 13: Flip Layout Transitions (nested, absoluteOnLeave, onEnter/onLeave, fit)
  // --------------------------------------------------------------------------
  const d13Container = document.getElementById("d13-container");
  const d13Stat = document.getElementById("d13-stat");
  let d13Filtered = false;

  document.getElementById("d13-toggle").addEventListener("click", () => {
    const items = Array.from(d13Container.children);
    const state = gsap.flip.getState(items);
    const listMode = d13Container.classList.toggle("list-mode");
    d13Stat.textContent = listMode ? "1-column list (Flip)" : "4-column grid (Flip)";
    gsap.flip.from(state, { scale: true, nested: true, duration: 0.55, ease: "power2.inOut" });
  });

  document.getElementById("d13-shuffle").addEventListener("click", () => {
    const items = Array.from(d13Container.children);
    const state = gsap.flip.getState(items);
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    for (const el of items) d13Container.appendChild(el);
    d13Stat.textContent = "DOM order shuffled (Flip)";
    gsap.flip.from(state, { scale: true, duration: 0.55, ease: "back.out(1.2)" });
  });

  const d13FilterBtn = document.getElementById("d13-filter");
  if (d13FilterBtn) {
    d13FilterBtn.addEventListener("click", () => {
      const items = Array.from(d13Container.children);
      const state = gsap.flip.getState(items);
      d13Filtered = !d13Filtered;
      if (items[2]) items[2].style.display = d13Filtered ? "none" : "";
      gsap.flip.from(state, {
        scale: true,
        absoluteOnLeave: true,
        duration: 0.5,
        ease: "power2.inOut",
        onEnter: (els) => gsap.fromTo(els, { opacity: 0, scale: 0.72 }, { opacity: 1, scale: 1, duration: 0.4 }),
        onLeave: (els) => gsap.to(els, { opacity: 0, scale: 0.72, duration: 0.3 }),
      });
      d13Stat.textContent = d13Filtered ? "Filtered (onLeave + absoluteOnLeave)" : "Restored (onEnter · 4 visible)";
    });
  }

  const d13FitBtn = document.getElementById("d13-fit");
  if (d13FitBtn) {
    d13FitBtn.addEventListener("click", () => {
      const items = Array.from(d13Container.children).filter((el) => el.style.display !== "none");
      if (items.length >= 2) {
        const vars = gsap.flip.fit(items[0], items[items.length - 1], { scale: true, getVars: true });
        gsap.fromTo(items[0], { x: 0, y: 0, scaleX: 1, scaleY: 1 }, {
          ...vars, duration: 0.45, ease: "power2.inOut", yoyo: true, repeat: 1,
        });
        d13Stat.textContent = `Flip.fit() -> dx:${Math.round(vars.x)}px dy:${Math.round(vars.y)}px`;
      }
    });
  }

  // --------------------------------------------------------------------------
  // DEMO 14: Observer Gestures
  // --------------------------------------------------------------------------
  const d14Pad = document.getElementById("d14-pad");
  const d14Slide = document.getElementById("d14-slide");
  const d14Stat = document.getElementById("d14-stat");
  const d14Hint = document.getElementById("d14-hint");
  const SLIDES = [
    "01 · Zero-Runtime WASM",
    "02 · 107.3x Bulk SoA",
    "03 · 8/8 Formal Gate",
    "04 · Native C23 GPUI Host",
  ];
  let slideIdx = 0;
  let lastObsSwitch = 0;

  function switchSlide(delta, dirLabel) {
    const now = performance.now();
    if (now - lastObsSwitch < 220) return;
    lastObsSwitch = now;
    slideIdx = (slideIdx + delta + SLIDES.length) % SLIDES.length;
    d14Slide.textContent = SLIDES[slideIdx];
    d14Stat.textContent = `Slide ${slideIdx + 1} / ${SLIDES.length} (${dirLabel})`;
    gsap.fromTo(
      d14Slide,
      { y: delta > 0 ? 28 : -28, opacity: 0 },
      { y: 0, opacity: 1, duration: 0.42, ease: "back.out(1.5)", overwrite: "auto" }
    );
  }

  Observer.create({
    target: d14Pad,
    type: "wheel,pointer,touch",
    tolerance: 12,
    preventDefault: true,
    onDown: (self) => { d14Hint.textContent = `onDown · dY:${self.deltaY.toFixed(0)}`; switchSlide(1, "down"); },
    onUp: (self) => { d14Hint.textContent = `onUp · dY:${self.deltaY.toFixed(0)}`; switchSlide(-1, "up"); },
    onRight: () => switchSlide(1, "right"),
    onLeft: () => switchSlide(-1, "left"),
  });

  // --------------------------------------------------------------------------
  // DEMO 15: ScrambleText, TextPlugin & SplitText
  // --------------------------------------------------------------------------
  const d15Scramble = document.getElementById("d15-scramble");
  const d15SplitEl = document.getElementById("d15-split-el");
  const d15Stat = document.getElementById("d15-stat");
  const SCR_PHRASES = ["GSAP-C v2.0 WASM SIMD128", "107.3x FASTER BULK SOA", "TLA+ · ANTT · C23 · ASAN 8/8"];
  let scrIdx = 0;
  let activeSplit = null;

  document.getElementById("d15-scr-upper").addEventListener("click", () => {
    scrIdx = (scrIdx + 1) % SCR_PHRASES.length;
    gsap.scrambleText.to(d15Scramble, SCR_PHRASES[scrIdx], { duration: 1.0, chars: "upperCase", revealDelay: 0.12 });
    d15Stat.textContent = 'ScrambleText (chars: "upperCase")';
  });
  document.getElementById("d15-scr-rtl").addEventListener("click", () => {
    scrIdx = (scrIdx + 1) % SCR_PHRASES.length;
    gsap.scrambleText.to(d15Scramble, SCR_PHRASES[scrIdx], { duration: 1.0, chars: "XO", rightToLeft: true });
    d15Stat.textContent = 'ScrambleText (RTL, chars: "XO")';
  });
  document.getElementById("d15-text").addEventListener("click", () => {
    const next = d15Scramble.textContent.includes("Ready") ? "Zero-Runtime C11/C23 Engine" : "Ready at 240 Hz Everywhere!";
    gsap.text.to(d15Scramble, next, { duration: 0.85, delimiter: " " });
    d15Stat.textContent = 'TextPlugin (delimiter: " ")';
  });
  document.getElementById("d15-split").addEventListener("click", () => {
    if (activeSplit) activeSplit.revert();
    activeSplit = new SplitText(d15SplitEl, { type: "chars,words" });
    gsap.fromTo(
      activeSplit.chars,
      { y: 26, opacity: 0, rotation: -18 },
      { y: 0, opacity: 1, rotation: 0, duration: 0.65, ease: "back.out(1.7)", stagger: 0.025 }
    );
    d15Stat.textContent = `SplitText: ${activeSplit.chars.length} chars animated`;
  });
  document.getElementById("d15-revert").addEventListener("click", () => {
    if (activeSplit) { activeSplit.revert(); activeSplit = null; }
    d15Stat.textContent = "SplitText reverted cleanly";
  });

  // --------------------------------------------------------------------------
  // DEMO 16: gsap.utils Pipeline Sandbox
  // --------------------------------------------------------------------------
  const d16Input = document.getElementById("d16-input");
  const d16Stat = document.getElementById("d16-stat");
  const d16Piped = document.getElementById("d16-piped");
  const d16Interp = document.getElementById("d16-interp");
  const d16Wrap = document.getElementById("d16-wrap");

  const utilPipe = gsap.utils.pipe(
    gsap.utils.clamp(0, 1000),
    gsap.utils.mapRange(0, 1000, 0, 100),
    gsap.utils.snap(5)
  );
  const utilNorm = gsap.utils.normalize(0, 1000);
  const utilInterp = gsap.utils.interpolate(0, 100);
  const utilWrap = gsap.utils.wrap(["#22c55e", "#38bdf8", "#fbbf24", "#f472b6"]);

  function updateD16() {
    const raw = parseFloat(d16Input.value);
    const piped = utilPipe(raw);
    const n = gsap.utils.clamp(0, 1, utilNorm(raw));
    const col = utilWrap(Math.floor(Math.max(0, raw) / 100));
    d16Stat.textContent = `input: ${raw}`;
    d16Piped.textContent = `${piped}%`;
    d16Interp.textContent = utilInterp(n).toFixed(1);
    d16Wrap.textContent = col;
    d16Wrap.style.color = col;
  }
  d16Input.addEventListener("input", updateD16);
  updateD16();

  // --------------------------------------------------------------------------
  // DEMO 17: CodePlugin (Live Animated Code Reveal & Line Focus)
  // --------------------------------------------------------------------------
  const D17_SNIPPETS = {
    js: `import { createFullGsap } from "./js/all.js";

const gsap = await createFullGsap("./dist/gsap-simd.wasm");
const grp = gsap.createTargetGroup(20000);
grp.to({
  x: 500, y: 300, duration: 1.0,
  ease: "elastic.out(1, 0.3)",
  stagger: { amount: 1.0, from: "center", grid: [100, 200] },
});
gsap.tick(1 / 60); // Zero-copy SIMD128 f64x2`,
    c: `#include <gsap_host.h>

// Native C11/C23 GPUI Host Adapter (0.074ms P95 @ 1k bindings)
gsap_host_config_t cfg = gsap_host_default_config();
gsap_host_t *host = NULL;
gsap_host_create(&cfg, &host);
gsap_binding_t b = 0;
gsap_host_bind(host, (gsap_view_ref_t){ .view_id = 42, .generation = 1 }, NULL, &b);
gsap_host_advance(host, now_ns); // COMPOSITE / PAINT / LAYOUT damage span`,
    bash: `# Run full 8/8 formal verification, C23, ASan/UBSan & WASM parity gate
make all                  # 89 KB SIMD128 + 88 KB Scalar + libgsap.a/.so
make test-c23 && make asan # 198 core + 484 GPUI host tests (C11/C23/ASan)
./scripts/formal-gate.sh  # TLA+ (3 specs) + AnTT + Polyglot v2.0.0 + 6/6 CSP
BENCH_RUNS=20 node bench/bench_suite.mjs # Uniform + Heterogeneous benchmarks`,
  };
  const d17Lang = document.getElementById("d17-lang");
  const d17Out = document.getElementById("d17-out");
  const d17Stat = document.getElementById("d17-stat");
  let d17Tw = null;
  let d17Focused = false;

  function runD17(mode) {
    if (d17Tw) d17Tw.kill();
    const lang = d17Lang.value;
    const src = D17_SNIPPETS[lang] || D17_SNIPPETS.js;
    const hl = d17Focused ? [3, 4, 5] : [];
    d17Stat.textContent = `mode: ${mode} · ${lang.toUpperCase()}${d17Focused ? " · focus [3..5]" : ""}`;
    d17Tw = gsap.code.reveal(d17Out, src, {
      lang,
      mode,
      duration: mode === "chars" ? 1.8 : 0.9,
      lineNumbers: true,
      highlightLines: hl,
      cursor: true,
    });
  }
  document.getElementById("d17-chars").addEventListener("click", () => runD17("chars"));
  document.getElementById("d17-lines").addEventListener("click", () => runD17("lines"));
  document.getElementById("d17-focus").addEventListener("click", () => {
    d17Focused = !d17Focused;
    gsap.code.focusLines(d17Out, d17Focused ? [3, 4, 5] : [], { duration: 0.35, dimOpacity: 0.3 });
    d17Stat.textContent = d17Focused ? "focusLines([3, 4, 5]) active" : "focus cleared";
  });
  d17Lang.addEventListener("change", () => runD17("chars"));
  gsap.code.highlight(d17Out, D17_SNIPPETS.js, { lang: "js", lineNumbers: true });

  // --------------------------------------------------------------------------
  // 18. ANALYTICAL C/WASM SPRING PHYSICS (springTo + live SVG curve plotter)
  // --------------------------------------------------------------------------
  const d18Arena = document.getElementById("d18-arena");
  const d18Puck = document.getElementById("d18-puck");
  const d18Ring = document.getElementById("d18-ring");
  const d18Curve = document.getElementById("d18-curve");
  const d18Stat = document.getElementById("d18-stat");
  const d18Regime = document.getElementById("d18-regime");
  const d18K = document.getElementById("d18-k");
  const d18C = document.getElementById("d18-c");
  const d18M = document.getElementById("d18-m");
  const d18KVal = document.getElementById("d18-k-val");
  const d18CVal = document.getElementById("d18-c-val");
  const d18MVal = document.getElementById("d18-m-val");

  let d18Params = { stiffness: 220, damping: 16, mass: 1.0 };

  function updateD18Curve() {
    const { stiffness: k, damping: c, mass: m } = d18Params;
    d18KVal.textContent = String(Math.round(k));
    d18CVal.textContent = String(Math.round(c));
    d18MVal.textContent = m.toFixed(1);
    const zeta = c / (2 * Math.sqrt(k * m));
    const settle = gsap._w.wasm_spring_settle_time(k, c, m, 0, 1e-3);
    const regime = zeta < 0.99 ? "underdamped" : (zeta <= 1.01 ? "critically damped" : "overdamped");
    d18Stat.textContent = `k=${Math.round(k)} c=${Math.round(c)} m=${m.toFixed(1)} · settle=${settle.toFixed(2)}s`;
    d18Regime.textContent = `regime: ${regime} (ζ = ${zeta.toFixed(2)})`;

    let pathD = "";
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const p = i / steps;
      const val = gsap._w.wasm_spring_eval(p * settle, k, c, m, 0);
      const sx = 12 + p * 216;
      const sy = Math.max(8, Math.min(118, 110 - val * 66));
      pathD += (i === 0 ? "M" : " L") + `${sx.toFixed(1)},${sy.toFixed(1)}`;
    }
    d18Curve.setAttribute("d", pathD);
  }

  function flingD18(tx, ty) {
    d18Ring.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
    gsap.springTo(d18Puck, { x: tx, y: ty, rotation: (tx - 150) * 0.25 }, d18Params);
  }

  function setD18Preset(k, c, m) {
    d18Params = { stiffness: k, damping: c, mass: m };
    d18K.value = String(k);
    d18C.value = String(c);
    d18M.value = String(m);
    updateD18Curve();
    const rect = d18Arena.getBoundingClientRect();
    const w = rect.width || 320;
    const h = rect.height || 220;
    const curX = gsap._ch[0][gsap._ensureTarget(d18Puck)] || w * 0.25;
    const nextX = curX > w * 0.5 ? w * 0.22 : w * 0.78;
    flingD18(nextX, h * 0.5);
  }

  d18Arena.addEventListener("pointerdown", (ev) => {
    const rect = d18Arena.getBoundingClientRect();
    const tx = Math.max(26, Math.min(rect.width - 26, ev.clientX - rect.left));
    const ty = Math.max(26, Math.min(rect.height - 26, ev.clientY - rect.top));
    flingD18(tx, ty);
  });
  d18K.addEventListener("input", () => { d18Params.stiffness = +d18K.value; updateD18Curve(); });
  d18C.addEventListener("input", () => { d18Params.damping = +d18C.value; updateD18Curve(); });
  d18M.addEventListener("input", () => { d18Params.mass = +d18M.value; updateD18Curve(); });
  document.getElementById("d18-snappy").addEventListener("click", () => setD18Preset(380, 28, 1.0));
  document.getElementById("d18-bouncy").addEventListener("click", () => setD18Preset(220, 12, 1.0));
  document.getElementById("d18-gentle").addEventListener("click", () => setD18Preset(120, 18, 1.0));
  document.getElementById("d18-wobbly").addEventListener("click", () => setD18Preset(180, 7, 1.0));
  document.getElementById("d18-critical").addEventListener("click", () => setD18Preset(225, 30, 1.0));

  gsap.set(d18Puck, { x: 80, y: 110 });
  d18Ring.style.transform = "translate3d(220px, 110px, 0)";
  updateD18Curve();
  flingD18(220, 110);

  // --------------------------------------------------------------------------
  // 19. KEYFRAMES (%) & COMPLEX CSS ENGINE (clipPath, filter, boxShadow, --var)
  // --------------------------------------------------------------------------
  const d19Card = document.getElementById("d19-card");
  const d19Stat = document.getElementById("d19-stat");
  const d19Readout = document.getElementById("d19-readout");
  let d19Anim = null;

  function syncD19Readout() {
    const cs = d19Card.style;
    const cp = cs.clipPath || "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)";
    const fl = cs.filter || "blur(0px) hue-rotate(0deg) saturate(1.1)";
    d19Readout.textContent = `clip-path: ${cp} | filter: ${fl}`;
  }

  document.getElementById("d19-kf").addEventListener("click", () => {
    if (d19Anim) d19Anim.kill();
    d19Stat.textContent = "Running 0% → 35% → 70% → 100% keyframes";
    d19Anim = gsap.to(d19Card, {
      duration: 2.0,
      keyframes: {
        "0%":   { x: 0, scale: 1, rotation: 0, clipPath: "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)", filter: "blur(0px) hue-rotate(0deg) saturate(1.1)" },
        "35%":  { x: 95, scale: 1.08, rotation: -6, clipPath: "polygon(12% 0%, 100% 8%, 88% 100%, 0% 92%)", filter: "blur(0px) hue-rotate(85deg) saturate(1.8)" },
        "70%":  { x: -95, scale: 0.94, rotation: 6, clipPath: "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)", filter: "blur(1.5px) hue-rotate(190deg) saturate(2.1)" },
        "100%": { x: 0, scale: 1, rotation: 0, clipPath: "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)", filter: "blur(0px) hue-rotate(0deg) saturate(1.1)" },
        easeEach: "power2.inOut",
      },
      onUpdate: syncD19Readout,
      onComplete: () => { d19Stat.textContent = "Keyframes complete · 0 GC leaks"; syncD19Readout(); },
    });
  });

  document.getElementById("d19-clip").addEventListener("click", () => {
    if (d19Anim) d19Anim.kill();
    d19Stat.textContent = "Morphing clip-path: polygon(...)";
    d19Anim = gsap.to(d19Card, {
      clipPath: "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)",
      scale: 1.06,
      duration: 0.9,
      ease: "spring.bouncy",
      onUpdate: syncD19Readout,
    });
  });

  document.getElementById("d19-filter").addEventListener("click", () => {
    if (d19Anim) d19Anim.kill();
    d19Stat.textContent = "Interpolating filter + boxShadow + --glow";
    d19Anim = gsap.to(d19Card, {
      filter: "blur(0px) hue-rotate(140deg) saturate(2.2)",
      boxShadow: "0 20px 56px rgba(56, 189, 248, 0.7)",
      "--glow": "44px",
      duration: 0.85,
      ease: "power3.out",
      onUpdate: syncD19Readout,
    });
  });

  document.getElementById("d19-reset").addEventListener("click", () => {
    if (d19Anim) d19Anim.kill();
    d19Anim = gsap.to(d19Card, {
      x: 0, scale: 1, rotation: 0,
      clipPath: "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)",
      filter: "blur(0px) hue-rotate(0deg) saturate(1.1)",
      boxShadow: "0 10px 32px rgba(24, 226, 153, 0.35)",
      "--glow": "18px",
      duration: 0.55,
      ease: "power2.out",
      onUpdate: syncD19Readout,
    });
    d19Stat.textContent = "Reset complete";
  });

  // --------------------------------------------------------------------------
  // 20. INTERACTIVE MOTIONPATHHELPER.EDITPATH() BEZIER EDITOR (MIT)
  // --------------------------------------------------------------------------
  const d20PathEl = document.getElementById("d20-path");
  const d20CraftEl = document.getElementById("d20-craft");
  const d20OutEl = document.getElementById("d20-out");
  const d20Stat = document.getElementById("d20-stat");
  const d20Obj = { x: 45, y: 150, rotation: 0 };
  let d20Tw = null;

  function launchD20Flight(svgD) {
    if (d20Tw) d20Tw.kill();
    d20OutEl.textContent = svgD;
    d20Tw = gsap.to(d20Obj, {
      motionPath: { path: svgD, autoRotate: true },
      duration: 3.4,
      repeat: -1,
      yoyo: true,
      ease: "sine.inOut",
    });
  }

  const d20Editor = gsap.MotionPathHelper.editPath(d20PathEl, {
    onUpdate: (newD) => {
      d20Stat.textContent = "Live path edited — WASM arc-length LUT rebuilt!";
      launchD20Flight(newD);
    },
  });
  launchD20Flight(d20Editor.getPath());

  document.getElementById("d20-wave").addEventListener("click", () => {
    d20Editor.setPath("M 45,150 C 130,25 220,25 270,100 C 320,175 410,175 495,50");
    d20Stat.textContent = "Preset: S-Wave";
  });
  document.getElementById("d20-loop").addEventListener("click", () => {
    d20Editor.setPath("M 55,155 C 90,15 240,15 270,105 C 300,190 450,185 485,45");
    d20Stat.textContent = "Preset: Orbit Arch";
  });
  document.getElementById("d20-copy").addEventListener("click", async () => {
    const d = d20Editor.getPath();
    try { await navigator.clipboard.writeText(d); } catch {}
    d20Stat.textContent = "Copied SVG path d to clipboard!";
  });

  // --------------------------------------------------------------------------
  // 21. RESPONSIVE SCROLLTRIGGER (CONTAINERANIMATION) & INLINE PLUGINS
  // --------------------------------------------------------------------------
  const d21Scroller = document.getElementById("d21-scroller");
  const d21Track = document.getElementById("d21-track");
  const d21Bar = document.getElementById("d21-bar");
  const d21Stat = document.getElementById("d21-stat");
  const d21Scram = document.getElementById("d21-scram");
  const d21Draw = document.getElementById("d21-draw");

  const d21HorizTw = gsap.to(d21Track, { x: -340, duration: 1, ease: "none", paused: true });
  d21Scroller.addEventListener("scroll", () => {
    const maxS = Math.max(1, d21Scroller.scrollHeight - d21Scroller.clientHeight);
    const p = Math.max(0, Math.min(1, d21Scroller.scrollTop / maxS));
    d21HorizTw.progress(p);
    d21Bar.style.transform = `scaleX(${p.toFixed(4)})`;
    d21Stat.textContent = `containerAnimation progress: ${p.toFixed(2)} · x=${(-340 * p).toFixed(0)}px`;
  });

  let d21RootPaused = false;
  document.getElementById("d21-inline").addEventListener("click", () => {
    gsap.to(d21Scram, {
      scrambleText: { text: "import gsap from \"gsap-c/sync\"", chars: "01ABCDEF", speed: 0.4 },
      duration: 1.1,
      ease: "none",
    });
    gsap.fromTo(d21Draw, { drawSVG: "0% 0%" }, { drawSVG: "0% 100%", duration: 1.0, ease: "power2.out" });
    d21Stat.textContent = "Triggered inline scrambleText + drawSVG!";
  });

  document.getElementById("d21-export").addEventListener("click", () => {
    const root = gsap.exportRoot();
    d21RootPaused = !d21RootPaused;
    if (d21RootPaused) {
      root.pause();
      d21Stat.textContent = `gsap.exportRoot().pause() (${root.children.length} root anims paused)`;
    } else {
      root.play();
      d21Stat.textContent = `gsap.exportRoot().play() (${root.children.length} root anims resumed)`;
    }
  });

  // --------------------------------------------------------------------------
  // LIVE IN-BROWSER WASM BENCHMARK RUNNER (Real Isolated WASM Engine!)
  // --------------------------------------------------------------------------
  const benchBtn = document.getElementById("bench-run-btn");
  const benchStat = document.getElementById("bench-live-stat");
  let benchRunning = false;

  async function runLiveBenchmarks() {
    if (benchRunning) return;
    benchRunning = true;
    benchBtn.disabled = true;
    benchStat.textContent = `Running live ${wasmMode} WASM benchmarks on your CPU...`;

    const setCell = (id, msText, subText) => {
      document.getElementById(id).textContent = msText;
      document.getElementById(`${id}-sub`).textContent = subText;
    };

    try {
      const bg = await createFullGsap(wasmMod, { maxTargets: 52000, maxTweens: 512 });
      const yieldFrame = () => new Promise((r) => setTimeout(r, 12));

      // Helper for Bulk SoA benchmark (warmup + multi-run average for 100us browser timer precision)
      const benchBulk = (count, runs = 1) => {
        const runOnce = () => {
          bg.reset();
          const g = bg.createTargetGroup(count);
          g.to({ x: 500, duration: 1.0, ease: "power2.out" });
          for (let f = 0; f < 120; f++) bg.tick(1 / 60, { syncObjects: false, syncDOM: false });
        };
        runOnce(); // warmup
        const t0 = performance.now();
        for (let r = 0; r < runs; r++) runOnce();
        return (performance.now() - t0) / runs;
      };

      const ms1k = benchBulk(1000, 10);
      setCell("lb-1k", `${ms1k.toFixed(2)} ms`, `${(ms1k / 120).toFixed(4)} ms/f`);
      await yieldFrame();

      const ms10k = benchBulk(10000, 5);
      setCell("lb-10k", `${ms10k.toFixed(2)} ms`, `${(ms10k / 120).toFixed(3)} ms/f · ${(1000 / Math.max(0.001, ms10k / 120)).toFixed(0)} FPS`);
      await yieldFrame();

      const ms50k = benchBulk(50000, 2);
      setCell("lb-50k", `${ms50k.toFixed(2)} ms`, `${(ms50k / 120).toFixed(3)} ms/f · ${(1000 / Math.max(0.001, ms50k / 120)).toFixed(0)} FPS`);
      await yieldFrame();

      // Match bench/bench_stagger.mjs, timing only the 120 ticks.
      const tickOptions = { syncObjects: false, syncDOM: false };
      const staggerTimes = [];
      for (let round = 0; round < 4; round++) {
        bg.reset();
        const group = bg.createTargetGroup(50000);
        group.to({ x: 800, y: 600, rotation: 360, scaleX: 2,
          duration: 2, ease: "power2.out", stagger: { amount: 0.5 } });
        const start = performance.now();
        for (let frame = 0; frame < 120; frame++) bg.tick(1 / 60, tickOptions);
        const elapsed = performance.now() - start;
        if (!(Math.abs(group.x[49999] - 787.5) < 1e-8)) throw Error("Stagger endpoint mismatch");
        if (round > 0) staggerTimes.push(elapsed);
        await yieldFrame();
      }
      staggerTimes.sort((a, b) => a - b);
      setCell("lb-stagger50", staggerTimes[1].toFixed(2) + " ms", "median of 3 · ticks only");

      // 20k 2D Stagger (100x200, elastic.out)
      const runStagger = () => {
        bg.reset();
        const g = bg.createTargetGroup(20000);
        const t0 = performance.now();
        g.to({ x: 500, duration: 1.0, ease: "elastic.out", stagger: { amount: 1.0, from: "center", grid: [100, 200] } });
        for (let f = 0; f < 120; f++) bg.tick(1 / 60, { syncObjects: false, syncDOM: false });
        return performance.now() - t0;
      };
      runStagger();
      const msStag = runStagger();
      setCell("lb-stagger", `${msStag.toFixed(2)} ms`, `${(msStag / 120).toFixed(3)} ms/f (20k elastic)`);
      await yieldFrame();

      // MorphSVG 32-seg toPathString() x 1,000
      let polyA = "M50,0";
      let polyB = "M50,10";
      for (let i = 1; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2;
        polyA += ` L${(50 + Math.cos(a) * 45).toFixed(1)},${(50 + Math.sin(a) * 45).toFixed(1)}`;
        const r = i % 2 === 0 ? 48 : 22;
        polyB += ` L${(50 + Math.cos(a) * r).toFixed(1)},${(50 + Math.sin(a) * r).toFixed(1)}`;
      }
      polyA += " Z"; polyB += " Z";
      const m32 = bg.morphSVG.create(polyA, polyB, { autoAlign: true });
      for (let i = 0; i < 50; i++) m32.toPathString(i / 50); // warmup
      const tm0 = performance.now();
      let lastLen = 0;
      for (let i = 0; i < 1000; i++) lastLen = m32.toPathString((i % 100) / 100).length;
      const msMorph = performance.now() - tm0;
      setCell("lb-morph", `${msMorph.toFixed(2)} ms`, `1,000× ASCII SVG (${lastLen} B)`);
      await yieldFrame();

      // ScrollTrigger 250 triggers x 1,000 frames
      bg.reset();
      for (let i = 0; i < 250; i++) {
        bg._w.wasm_scrolltrigger_create(0, 0, i * 20, i * 20 + 400, 0, 0, 0, 1, 0, 0, 0);
      }
      const ts0 = performance.now();
      for (let f = 0; f < 1000; f++) bg._w.wasm_scroll_update_all(f * 5, 1 / 60);
      const msSt = performance.now() - ts0;
      setCell("lb-st", `${msSt.toFixed(2)} ms`, `${(msSt / 1000).toFixed(4)} ms/frame`);

      benchStat.textContent = `Completed live on your browser (${wasmMode} WASM)`;
    } catch (err) {
      benchStat.textContent = `Benchmark error: ${err?.message || err}`;
    } finally {
      benchRunning = false;
      benchBtn.disabled = false;
    }
  }
  benchBtn.addEventListener("click", runLiveBenchmarks);

  // --------------------------------------------------------------------------
  // DEMO 22: ScrollTrigger Visual Markers, getVelocity() & Rich Snap (v2.3)
  // --------------------------------------------------------------------------
  const d22Scroller = document.getElementById("d22-scroller");
  const d22Trigger = document.getElementById("d22-trigger");
  const d22Stat = document.getElementById("d22-stat");
  const d22Badge = document.getElementById("d22-badge");
  const d22VelFill = document.getElementById("d22-vel-fill");
  const d22ToggleBtn = document.getElementById("d22-markers-toggle");

  if (d22Scroller && d22Trigger) {
    let d22MarkersOn = true;
    let d22St = null;
    const d22Driver = { x: 0 };

    function mountD22() {
      if (d22St) d22St.kill();
      const tw = gsap.to(d22Driver, { x: 180, duration: 1, ease: "none", paused: true });
      d22St = gsap.scrollTrigger.create({
        id: "v23",
        trigger: d22Trigger,
        scroller: d22Scroller,
        start: "top 75%",
        end: "bottom 25%",
        scrub: true,
        animation: tw,
        markers: d22MarkersOn ? { startColor: "#22c55e", endColor: "#ef4444", fontSize: "11px" } : false,
        snap: { snapTo: [0, 0.33, 0.66, 1], duration: 0.3, delay: 0.16, ease: "power2.out" },
        onUpdate(self) {
          const vel = Math.round(self.getVelocity());
          const snapPct = Math.round(self.resolveSnap() * 100);
          if (d22Stat) d22Stat.textContent = `progress: ${self.progress.toFixed(2)} · velocity: ${vel} px/s · snap: ${snapPct}%`;
          if (d22Badge) {
            d22Badge.textContent = `SNAP TARGET: ${snapPct}% · ${Math.abs(vel)} px/s`;
            d22Badge.style.transform = `translateX(${d22Driver.x.toFixed(1)}px)`;
          }
          if (d22VelFill) {
            const pct = Math.min(100, (Math.abs(vel) / 1400) * 100);
            d22VelFill.style.width = `${pct.toFixed(1)}%`;
          }
        },
      });
    }
    mountD22();

    if (d22ToggleBtn) {
      d22ToggleBtn.addEventListener("click", () => {
        d22MarkersOn = !d22MarkersOn;
        d22ToggleBtn.textContent = `Markers: ${d22MarkersOn ? "ON" : "OFF"}`;
        mountD22();
      });
    }
    const jumpD22 = (ratio) => {
      if (!d22St) return;
      const targetY = d22St.start + ratio * Math.max(1, d22St.end - d22St.start);
      gsap.to(d22Scroller, { scrollTo: { y: targetY }, duration: 0.45, ease: "power2.inOut" });
    };
    const b0 = document.getElementById("d22-jump-0");
    const b33 = document.getElementById("d22-jump-33");
    const b66 = document.getElementById("d22-jump-66");
    const b100 = document.getElementById("d22-jump-100");
    if (b0) b0.addEventListener("click", () => jumpD22(0));
    if (b33) b33.addEventListener("click", () => jumpD22(0.33));
    if (b66) b66.addEventListener("click", () => jumpD22(0.66));
    if (b100) b100.addEventListener("click", () => jumpD22(1));
  }

  // --------------------------------------------------------------------------
  // DEMO 23: Timeline tweenTo/tweenFromTo + gsap.getProperty() + isTweening()
  // --------------------------------------------------------------------------
  const d23Ship = document.getElementById("d23-ship");
  const d23Stat = document.getElementById("d23-stat");
  if (d23Ship) {
    const d23Tl = gsap.timeline({ paused: true })
      .addLabel("launch", 0)
      .to(d23Ship, { x: 210, rotation: 180, scale: 1.18, duration: 1.0, ease: "power2.inOut" })
      .addLabel("orbit", 1.0)
      .to(d23Ship, { x: 400, rotation: 360, scale: 1.0, duration: 1.0, ease: "power2.inOut" })
      .addLabel("dock", 2.0);

    const getShip = gsap.getProperty(d23Ship);
    let d23Glider = null;
    const syncD23Stat = () => {
      if (!d23Stat) return;
      const active = (d23Glider && d23Glider.isActive()) || gsap.isTweening(d23Ship);
      const xVal = Math.round(Number(getShip("x")) || 0);
      const rotVal = Math.round(Number(getShip("rotation")) || 0);
      d23Stat.textContent = `isTweening: ${active} · x: ${xVal}px · rot: ${rotVal}deg · t: ${d23Tl.time().toFixed(2)}s`;
    };
    const runD23 = (fn) => {
      if (d23Glider) d23Glider.kill();
      d23Glider = fn();
      syncD23Stat();
    };
    const bLaunch = document.getElementById("d23-to-launch");
    const bOrbit = document.getElementById("d23-to-orbit");
    const bDock = document.getElementById("d23-to-dock");
    const bFromTo = document.getElementById("d23-from-to");
    if (bLaunch) bLaunch.addEventListener("click", () => runD23(() => d23Tl.tweenTo("launch", { duration: 0.6, ease: "power2.inOut", onUpdate: syncD23Stat, onComplete: syncD23Stat })));
    if (bOrbit) bOrbit.addEventListener("click", () => runD23(() => d23Tl.tweenTo("orbit", { duration: 0.7, ease: "power2.inOut", onUpdate: syncD23Stat, onComplete: syncD23Stat })));
    if (bDock) bDock.addEventListener("click", () => runD23(() => d23Tl.tweenTo("dock", { duration: 0.7, ease: "power2.inOut", onUpdate: syncD23Stat, onComplete: syncD23Stat })));
    if (bFromTo) bFromTo.addEventListener("click", () => runD23(() => d23Tl.tweenFromTo("launch", "dock", { duration: 1.1, ease: "power2.inOut", onUpdate: syncD23Stat, onComplete: syncD23Stat })));
    syncD23Stat();
  }

  // --------------------------------------------------------------------------
  // DEMO 24: ScrollTrigger.batch() + Velocity-Preserving Spring quickTo() (v2.5)
  // --------------------------------------------------------------------------
  const d24Arena = document.getElementById("d24-arena");
  const d24Orb = document.getElementById("d24-orb");
  const d24Grid = document.getElementById("d24-grid");
  const d24Stat = document.getElementById("d24-stat");
  if (d24Arena && d24Orb && d24Grid) {
    const d24Cards = [];
    for (let i = 0; i < 8; i++) {
      const card = document.createElement("div");
      card.textContent = `#${i + 1}`;
      card.style.cssText = "height:44px;border-radius:8px;display:grid;place-items:center;font-family:var(--font-mono);font-size:12px;font-weight:700;background:rgba(56,189,248,0.16);border:1px solid rgba(56,189,248,0.35);color:#e2e8f0;";
      d24Grid.appendChild(card);
      d24Cards.push(card);
    }

    const qx = gsap.quickTo(d24Orb, "x", { ease: "spring.bouncy" });
    const qy = gsap.quickTo(d24Orb, "y", { ease: "spring.bouncy" });
    let batchCount = 0;

    const triggerBatchReveal = () => {
      batchCount++;
      gsap.set(d24Cards, { opacity: 0.15, y: 18, scale: 0.88 });
      // Group into batchMax: 4 staggered bursts
      const b1 = d24Cards.slice(0, 4);
      const b2 = d24Cards.slice(4, 8);
      gsap.to(b1, { opacity: 1, y: 0, scale: 1, duration: 0.55, stagger: 0.06, ease: "spring.snappy" });
      gsap.delayedCall(0.18, () => {
        gsap.to(b2, { opacity: 1, y: 0, scale: 1, duration: 0.55, stagger: 0.06, ease: "spring.snappy" });
      });
      if (d24Stat) d24Stat.textContent = `batchMax: 4 · waves: ${batchCount} · quickTo: spring.bouncy`;
    };

    const moveOrb = (ev) => {
      const rect = d24Arena.getBoundingClientRect();
      const tx = Math.max(0, Math.min(rect.width - 36, ev.clientX - rect.left - 18));
      const ty = Math.max(0, Math.min(rect.height - 36, ev.clientY - rect.top - 18));
      qx(tx);
      qy(ty);
      if (d24Stat) d24Stat.textContent = `spring quickTo -> (${Math.round(tx)}, ${Math.round(ty)}) · batch waves: ${batchCount}`;
    };
    d24Arena.addEventListener("pointermove", moveOrb);
    d24Arena.addEventListener("pointerdown", moveOrb);

    const bReveal = document.getElementById("d24-reveal");
    const bBurst = document.getElementById("d24-burst");
    if (bReveal) bReveal.addEventListener("click", triggerBatchReveal);
    if (bBurst) bBurst.addEventListener("click", () => {
      const w = Math.max(80, d24Arena.clientWidth - 48);
      qx(Math.round(Math.random() * w));
      qy(Math.round(12 + Math.random() * 52));
    });
    qx(40);
    qy(26);
  }

  // --------------------------------------------------------------------------
  // DEMO 25: gsap.defaults(), gsap.parseEase() Live Curve & utils.selector() (v2.6)
  // --------------------------------------------------------------------------
  const d25Curve = document.getElementById("d25-curve");
  const d25Stage = document.getElementById("d25-stage");
  const d25Stat = document.getElementById("d25-stat");
  if (d25Curve && d25Stage) {
    const q25 = gsap.utils.selector({ current: d25Stage });
    const plotEase = (easeName, dur) => {
      const fn = gsap.parseEase(easeName);
      const pts = [];
      for (let i = 0; i <= 64; i++) {
        const p = i / 64;
        const x = 14 + p * 272;
        const y = 78 - fn(p) * 56;
        pts.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
      }
      d25Curve.setAttribute("d", pts.join(" "));
      // Temporarily apply gsap.defaults() so scoped pills inherit duration + ease, then restore
      const prev = gsap.defaults();
      gsap.defaults({ duration: dur, ease: easeName, overwrite: "auto" });
      const pills = q25(".d25-pill");
      gsap.set(pills, { x: 0 });
      gsap.to(pills, { x: 180, stagger: 0.07 });
      gsap.defaults({ duration: prev.duration, ease: prev.ease, overwrite: prev.overwrite });
      if (d25Stat) d25Stat.textContent = `parseEase("${easeName}") · defaults({ duration: ${dur}s }) · selector: ${pills.length} pills`;
    };
    const b1 = document.getElementById("d25-spring");
    const b2 = document.getElementById("d25-elastic");
    const b3 = document.getElementById("d25-back");
    if (b1) b1.addEventListener("click", () => plotEase("spring.bouncy", 0.9));
    if (b2) b2.addEventListener("click", () => plotEase("elastic.out(1, 0.4)", 1.0));
    if (b3) b3.addEventListener("click", () => plotEase("back.out(1.7)", 0.65));
    plotEase("spring.bouncy", 0.9);
  }

  // --------------------------------------------------------------------------
  // DEMO 26: gsap.getById(), invalidate(), shiftChildren() & splitColor/unitize (v2.7)
  // --------------------------------------------------------------------------
  const d26Box = document.getElementById("d26-box");
  const d26Stat = document.getElementById("d26-stat");
  const d26Swatch = document.getElementById("d26-swatch");
  if (d26Box) {
    let d26Dest = 210;
    const d26Colors = ["#18e299", "#38bdf8", "#a78bfa", "#f472b6"];
    let d26ColorIdx = 0;
    const unitPx = gsap.utils.unitize((v) => Math.round(v), "px");

    const d26Tl = gsap.timeline({ id: "d26-seq", paused: true });
    d26Tl.addLabel("launch", 0.2);
    d26Tl.to(d26Box, { id: "d26-hero", x: () => d26Dest, rotation: 180, duration: 0.75, ease: "spring.bouncy" }, "launch");

    const updateD26Swatch = () => {
      const hex = d26Colors[d26ColorIdx];
      const rgb = gsap.utils.splitColor(hex);
      const hsl = gsap.utils.splitColor(hex, true);
      if (d26Swatch && rgb && hsl) {
        d26Swatch.style.background = hex;
        d26Swatch.textContent = `${hex} · rgb(${rgb.join(",")}) · hsl(${hsl[0]}°,${hsl[1]}%,${hsl[2]}%)`;
      }
    };
    updateD26Swatch();

    const bRun = document.getElementById("d26-run");
    const bInv = document.getElementById("d26-invalidate");
    const bShift = document.getElementById("d26-shift");
    if (bRun) {
      bRun.addEventListener("click", () => {
        const found = gsap.getById("d26-seq");
        if (found) found.restart();
        if (d26Stat) d26Stat.textContent = `getById("d26-seq") · dest=${unitPx(d26Dest)} · label "launch" @ ${d26Tl.labels.launch.toFixed(2)}s`;
      });
    }
    if (bInv) {
      bInv.addEventListener("click", () => {
        d26Dest = d26Dest >= 260 ? 110 : d26Dest + 50;
        d26ColorIdx = (d26ColorIdx + 1) % d26Colors.length;
        updateD26Swatch();
        const found = gsap.getById("d26-seq");
        if (found) {
          gsap.set(d26Box, { x: 0, rotation: 0 });
          found.invalidate().restart();
        }
        if (d26Stat) d26Stat.textContent = `invalidate() re-captured x: () => ${unitPx(d26Dest)}!`;
      });
    }
    if (bShift) {
      bShift.addEventListener("click", () => {
        const delta = d26Tl.labels.launch >= 0.8 ? -0.6 : 0.2;
        d26Tl.shiftChildren(delta, true, 0);
        if (d26Stat) d26Stat.textContent = `shiftChildren(${delta > 0 ? "+" : ""}${delta.toFixed(1)}s, true) · "launch" @ ${d26Tl.labels.launch.toFixed(2)}s`;
      });
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 27: Timeline Label Nav (currentLabel/nextLabel/previousLabel) & addPause() (v2.8)
  // --------------------------------------------------------------------------
  const d27Ship = document.getElementById("d27-ship");
  const d27Stat = document.getElementById("d27-stat");
  if (d27Ship) {
    let d27PauseCount = 0;
    const d27Tl = gsap.timeline({ id: "d27-chapters", paused: true });
    d27Tl.addLabel("launch", 0)
      .to(d27Ship, { x: 110, rotation: 90, duration: 0.7, ease: "power2.inOut" }, "launch")
      .addLabel("orbit", 0.7)
      .addPause("orbit", () => {
        d27PauseCount++;
        if (d27Stat) d27Stat.textContent = `addPause @ "orbit" (cue #${d27PauseCount}) · next: "${d27Tl.nextLabel()}"`;
      })
      .to(d27Ship, { x: 240, rotation: 270, scale: 1.18, duration: 0.7, ease: "spring.bouncy" }, "orbit")
      .addLabel("dock", 1.4)
      .to(d27Ship, { x: 340, rotation: 360, scale: 1, duration: 0.6, ease: "power3.out" }, "dock")
      .addLabel("complete", 2.0);

    const updateD27Stat = (prefix) => {
      if (!d27Stat) return;
      const cur = d27Tl.currentLabel() || "none";
      const prev = d27Tl.previousLabel() || "—";
      const next = d27Tl.nextLabel() || "—";
      d27Stat.textContent = `${prefix} · current: "${cur}" · prev: "${prev}" · next: "${next}"`;
    };
    const bPrev = document.getElementById("d27-prev");
    const bPlay = document.getElementById("d27-play");
    const bNext = document.getElementById("d27-next");
    if (bPrev) {
      bPrev.addEventListener("click", () => {
        const p = d27Tl.previousLabel();
        if (p) d27Tl.tweenTo(p, { duration: 0.45, ease: "power2.out", onComplete: () => updateD27Stat("previousLabel()") });
        else updateD27Stat("At first label");
      });
    }
    if (bPlay) {
      bPlay.addEventListener("click", () => {
        if (d27Tl.progress() >= 0.99) d27Tl.restart();
        else d27Tl.play();
        updateD27Stat("Playing (pauses at orbit)");
      });
    }
    if (bNext) {
      bNext.addEventListener("click", () => {
        const n = d27Tl.nextLabel();
        if (n) d27Tl.tweenTo(n, { duration: 0.45, ease: "power2.out", onComplete: () => updateD27Stat("nextLabel()") });
        else updateD27Stat("At final label");
      });
    }
    updateD27Stat("Ready");
  }

  // --------------------------------------------------------------------------
  // DEMO 28: Tween & Timeline State Getters/Setters & Recursive tl.getById() (v2.9)
  // --------------------------------------------------------------------------
  const d28OrbA = document.getElementById("d28-orb-a");
  const d28OrbB = document.getElementById("d28-orb-b");
  const d28Stat = document.getElementById("d28-stat");
  const d28Readout = document.getElementById("d28-readout");
  let d28Master = null;
  if (d28OrbA && d28OrbB) {
    const subTl = gsap.timeline({ id: "d28-sub" });
    subTl.to(d28OrbB, { id: "d28-orb-b-tw", x: 260, rotation: 360, scale: 1.15, duration: 1.2, ease: "power2.inOut" }, 0);

    d28Master = gsap.timeline({ id: "d28-master", repeat: -1, yoyo: true });
    d28Master.to(d28OrbA, { id: "d28-orb-a-tw", x: 260, rotation: 180, duration: 1.2, ease: "power2.inOut" }, 0);
    d28Master.add(subTl, 0.35);

    const bPause = document.getElementById("d28-pause");
    const bRev = document.getElementById("d28-rev");
    const bHalf = document.getElementById("d28-half");
    const bLookup = document.getElementById("d28-lookup");

    if (bPause) {
      bPause.addEventListener("click", () => {
        d28Master.paused(!d28Master.paused());
        bPause.textContent = d28Master.paused() ? "paused(false)" : "paused(true)";
      });
    }
    if (bRev) {
      bRev.addEventListener("click", () => {
        d28Master.reversed(!d28Master.reversed());
        bRev.textContent = d28Master.reversed() ? "reversed(false)" : "reversed(true)";
      });
    }
    if (bHalf) {
      bHalf.addEventListener("click", () => {
        d28Master.totalProgress(0.5);
        if (d28Stat) d28Stat.textContent = `totalProgress(0.5) · time()=${d28Master.time().toFixed(2)}s / dur=${d28Master.duration().toFixed(2)}s`;
      });
    }
    if (bLookup) {
      bLookup.addEventListener("click", () => {
        const foundSub = d28Master.getById("d28-sub");
        const foundNested = d28Master.getById("d28-orb-b-tw");
        if (d28Stat) {
          d28Stat.textContent = `tl.getById("d28-orb-b-tw") found=${!!foundNested} (dur=${foundNested ? foundNested.duration().toFixed(1) : "—"}s) · sub=${!!foundSub}`;
        }
      });
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 29: Promise-Awaitable Tweens/Springs (.then), eventCallback & tl.getTweensOf() (v2.10)
  // --------------------------------------------------------------------------
  const d29Puck = document.getElementById("d29-puck");
  const d29Stat = document.getElementById("d29-stat");
  const d29Log = document.getElementById("d29-log");
  if (d29Puck) {
    let d29Running = false;
    const bRun = document.getElementById("d29-run");
    const bQuery = document.getElementById("d29-query");
    const setD29Log = (msg) => {
      if (d29Log) d29Log.textContent = msg;
    };
    if (bRun) {
      bRun.addEventListener("click", async () => {
        if (d29Running) return;
        d29Running = true;
        bRun.disabled = true;
        try {
          if (d29Stat) d29Stat.textContent = "Step 1/3: await gsap.to(puck, { x: 180 })";
          setD29Log("1. awaiting gsap.to(...)...");
          const t1 = gsap.to(d29Puck, { x: 180, rotation: 90, duration: 0.45, ease: "power2.out" });
          t1.eventCallback("onComplete", () => setD29Log("1. eventCallback('onComplete') fired!"));
          await t1;

          if (d29Stat) d29Stat.textContent = "Step 2/3: await gsap.springTo(puck, { x: 320, scale: 1.25 })";
          setD29Log("2. awaiting gsap.springTo(...)...");
          await gsap.springTo(d29Puck, { x: 320, scale: 1.25, rotation: 360 }, { stiffness: 260, damping: 16 });

          if (d29Stat) d29Stat.textContent = "Step 3/3: await gsap.to(puck, { x: 0, scale: 1 })";
          setD29Log("3. awaiting return gsap.to(...)...");
          await gsap.to(d29Puck, { x: 0, scale: 1, rotation: 0, duration: 0.4, ease: "power3.inOut" });

          if (d29Stat) d29Stat.textContent = "All 3 awaits resolved cleanly via WASM!";
          setD29Log("Sequence complete: 3/3 Promises resolved + eventCallback fired!");
        } finally {
          d29Running = false;
          bRun.disabled = false;
        }
      });
    }
    if (bQuery) {
      bQuery.addEventListener("click", () => {
        const sub = gsap.timeline().to(d29Puck, { y: 0, duration: 0.2 }, 0);
        const master = gsap.timeline({ paused: true }).to(d29Puck, { x: 0, duration: 0.2 }, 0).add(sub, 0.2);
        const direct = master.getTweensOf(d29Puck, false).length;
        const nested = master.getTweensOf(d29Puck, true).length;
        master.kill();
        if (d29Stat) d29Stat.textContent = `tl.getTweensOf(puck): direct=${direct}, nested=${nested}`;
        setD29Log(`Queried nested timeline -> direct=${direct}, nested=${nested} (killed cleanly)`);
      });
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 30: v3.0 Label Transport (seek/play/reverse), Live WASM tw.ratio & quickSetter(unit)
  // --------------------------------------------------------------------------
  let d30Tl = null;
  let d30RatioTw = null;
  let d30SetDotX = null;
  const d30Stat = document.getElementById("d30-stat");
  const d30Readout = document.getElementById("d30-readout");
  const d30RatioFill = document.getElementById("d30-ratio-fill");
  const d30MeterDot = document.getElementById("d30-meter-dot");
  {
    const craft = document.getElementById("d30-craft");
    const pillsWrap = document.getElementById("d30-labels");
    const btnLaunch = document.getElementById("d30-play-launch");
    const btnOrbit = document.getElementById("d30-play-orbit");
    const btnDockRev = document.getElementById("d30-rev-dock");
    const btnPauseMid = document.getElementById("d30-pause-mid");
    const scrub = document.getElementById("d30-scrub");
    if (craft && pillsWrap && d30Stat && d30Readout) {
      d30Tl = gsap.timeline({ paused: true });
      d30Tl.addLabel("launch", 0);
      d30Tl.to(craft, { x: 110, rotation: 15, duration: 0.8, ease: "power2.out" }, 0);
      d30Tl.addLabel("orbit", 0.8);
      d30Tl.to(craft, { x: 240, rotation: 180, scale: 1.18, duration: 0.8, ease: "back.out(1.7)" }, 0.8);
      d30Tl.addLabel("dock", 1.6);
      d30Tl.addLabel("boost", 0.4);

      const ratioDriver = { v: 0 };
      d30RatioTw = gsap.to(ratioDriver, { v: 100, duration: 1.6, ease: "back.out(1.5)", paused: true });
      d30SetDotX = d30MeterDot ? gsap.quickSetter(d30MeterDot, "x", "px") : null;

      // Render sorted getLabelsArray() pills safely (zero innerHTML!)
      const arr = d30Tl.getLabelsArray();
      pillsWrap.textContent = "";
      for (const item of arr) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn btn-sm";
        b.textContent = `${item.label} @ ${item.time.toFixed(1)}s`;
        b.addEventListener("click", () => {
          d30Tl.seek(item.label).pause();
          d30RatioTw.progress(d30Tl.progress());
          if (d30SetDotX) d30SetDotX(Math.max(0, Math.min(194, d30RatioTw.ratio * 160)));
          d30Stat.textContent = `tl.seek("${item.label}") -> time=${d30Tl.time().toFixed(2)}s`;
        });
        pillsWrap.appendChild(b);
      }

      if (btnLaunch) btnLaunch.addEventListener("click", () => {
        d30Tl.play("launch");
        d30Stat.textContent = 'tl.play("launch") -> playing forward from 0.0s';
      });
      if (btnOrbit) btnOrbit.addEventListener("click", () => {
        d30Tl.play("orbit");
        d30Stat.textContent = 'tl.play("orbit") -> playing forward from 0.8s';
      });
      if (btnDockRev) btnDockRev.addEventListener("click", () => {
        d30Tl.reverse("dock");
        d30Stat.textContent = 'tl.reverse("dock") -> reversing cleanly from 1.6s';
      });
      if (btnPauseMid) btnPauseMid.addEventListener("click", () => {
        d30Tl.pause("boost");
        d30Stat.textContent = 'tl.pause("boost") -> paused at 0.4s';
      });
      if (scrub) scrub.addEventListener("input", () => {
        const p = parseFloat(scrub.value);
        if (Number.isFinite(p)) {
          d30Tl.pause().progress(p);
          d30RatioTw.progress(p);
          if (d30SetDotX) d30SetDotX(Math.max(0, Math.min(194, d30RatioTw.ratio * 160)));
        }
      });
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 31: v3.1 tw.revert(), tl.revert() & tl.getNestedLabelTime()
  // --------------------------------------------------------------------------
  {
    const card = document.getElementById("d31-card");
    const stat = document.getElementById("d31-stat");
    const readout = document.getElementById("d31-readout");
    const btnPlay = document.getElementById("d31-play");
    const btnNested = document.getElementById("d31-nested");
    const btnRevert = document.getElementById("d31-revert");
    if (card && stat && readout) {
      let d31Master = null;
      const buildMaster = () => {
        if (d31Master) d31Master.revert();
        const sub = gsap.timeline();
        sub.to(card, { x: 220, rotation: 180, opacity: 0.45, duration: 0.8, ease: "power2.out" }, 0);
        sub.addLabel("deep-apex", 0.4);
        sub.timeScale(2);

        const m = gsap.timeline({ paused: true });
        m.to(card, { x: 90, duration: 0.5, ease: "power1.out" }, 0);
        m.add(sub, 0.5);
        d31Master = m;
        return m;
      };
      buildMaster();

      if (btnPlay) btnPlay.addEventListener("click", () => {
        const m = buildMaster();
        m.play(0);
        stat.textContent = "Playing multi-segment timeline (master + 2x nested child)";
        readout.textContent = `getNestedLabelTime("deep-apex") = ${m.getNestedLabelTime("deep-apex").toFixed(2)}s`;
      });
      if (btnNested) btnNested.addEventListener("click", () => {
        const m = d31Master && !d31Master._killed ? d31Master : buildMaster();
        const t = m.getNestedLabelTime("deep-apex");
        m.seek("deep-apex").pause();
        stat.textContent = `master.seek("deep-apex") -> jumped to ${t.toFixed(2)}s`;
        readout.textContent = `time()=${m.time().toFixed(2)}s · inline opacity=${card.style.opacity || "0.92"} · transform=${card.style.transform || "none"}`;
      });
      if (btnRevert) btnRevert.addEventListener("click", () => {
        if (d31Master) d31Master.revert();
        stat.textContent = "tl.revert() restored exact pre-animation inline styles & killed timeline!";
        readout.textContent = `Reverted · opacity=${card.style.opacity || "(clean)"} · transform=${card.style.transform || "(clean)"}`;
      });
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 32: v3.2 Live Mutators (duration/repeat/yoyo), tl.add(array) & tl.getLabelsArray(true)
  // --------------------------------------------------------------------------
  {
    const orbA = document.getElementById("d32-orb-a");
    const orbB = document.getElementById("d32-orb-b");
    const stat = document.getElementById("d32-stat");
    const readout = document.getElementById("d32-readout");
    const pillsWrap = document.getElementById("d32-pills");
    const btnFast = document.getElementById("d32-dur-fast");
    const btnSlow = document.getElementById("d32-dur-slow");
    const btnYoyo = document.getElementById("d32-toggle-yoyo");
    const btnRestart = document.getElementById("d32-restart");
    if (orbA && orbB && stat && readout) {
      const sub32 = gsap.timeline();
      sub32.to(orbB, { x: 210, rotation: 360, duration: 1.0, ease: "power2.inOut" }, 0)
        .addLabel("sub-half", 0.5)
        .addLabel("sub-dock", 1.0)
        .timeScale(2);

      const twA32 = gsap.to(orbA, { x: 220, duration: 1.2, ease: "power2.inOut" });
      const master32 = gsap.timeline({ repeat: -1, yoyo: true });
      master32.addLabel("intro", 0);
      master32.add([twA32, "batch-launch"], 0.2);
      master32.add(sub32, 0.8);

      const syncReadout = () => {
        readout.textContent = `tw.duration()=${twA32.duration().toFixed(2)}s · master.repeat()=${master32.repeat()} · master.yoyo()=${master32.yoyo()} · totalLabels(nested)=${master32.getLabelsArray(true).length}`;
      };

      if (pillsWrap) {
        const nested = master32.getLabelsArray(true);
        for (const item of nested) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "btn btn-sm";
          b.textContent = `${item.label} (${item.time.toFixed(2)}s)`;
          b.addEventListener("click", () => {
            master32.seek(item.label).pause();
            stat.textContent = `master.seek("${item.label}") -> ${item.time.toFixed(2)}s`;
            syncReadout();
          });
          pillsWrap.appendChild(b);
        }
      }

      if (btnFast) btnFast.addEventListener("click", () => {
        twA32.duration(0.5);
        stat.textContent = "Live mutator: tw.duration(0.5) applied mid-flight!";
        syncReadout();
      });
      if (btnSlow) btnSlow.addEventListener("click", () => {
        twA32.duration(2.2);
        stat.textContent = "Live mutator: tw.duration(2.2) stretched smoothly!";
        syncReadout();
      });
      if (btnYoyo) btnYoyo.addEventListener("click", () => {
        master32.yoyo(!master32.yoyo());
        stat.textContent = `Live mutator: master.yoyo(${master32.yoyo()}) toggled in C/WASM!`;
        syncReadout();
      });
      if (btnRestart) btnRestart.addEventListener("click", () => {
        master32.restart();
        stat.textContent = "master.restart() playing with tl.add([tw, label]) + nested 2x child";
        syncReadout();
      });
      syncReadout();
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 33: v3.3 globalTimeline Time-Dilation, totalDuration(val) & startTime(val)
  // --------------------------------------------------------------------------
  {
    const barA = document.getElementById("d33-bar-a");
    const barB = document.getElementById("d33-bar-b");
    const stat = document.getElementById("d33-stat");
    const readout = document.getElementById("d33-readout");
    const btnSlow = document.getElementById("d33-ts-slow");
    const btnNorm = document.getElementById("d33-ts-norm");
    const btnFast = document.getElementById("d33-ts-fast");
    const btnPause = document.getElementById("d33-pause");
    const btnTd = document.getElementById("d33-td");
    const btnShift = document.getElementById("d33-shift");
    if (barA && barB && stat && readout) {
      const twLead33 = gsap.to(barA, { x: 220, duration: 1.0, ease: "power2.inOut" });
      const twShift33 = gsap.to(barB, { x: 220, duration: 1.0, ease: "power2.inOut" });
      const tl33 = gsap.timeline({ repeat: -1, yoyo: true });
      tl33.add(twLead33, 0).add(twShift33, 0);
      let shifted = false;

      const sync33 = () => {
        const gts = gsap.globalTimeline.timeScale();
        const gp = gsap.globalTimeline.paused();
        const effSpan = tl33.duration() / (tl33.timeScale() || 1);
        readout.textContent = `global.timeScale()=${gts.toFixed(2)} · global.paused()=${gp} · tl.span=${effSpan.toFixed(2)}s (ts=${tl33.timeScale().toFixed(2)}x) · child.startTime()=${twShift33.startTime().toFixed(2)}s · endTime()=${twShift33.endTime().toFixed(2)}s`;
      };

      if (btnSlow) btnSlow.addEventListener("click", () => {
        gsap.globalTimeline.timeScale(0.25);
        stat.textContent = "globalTimeline.timeScale(0.25) — bullet-time across all timelines & springs!";
        sync33();
      });
      if (btnNorm) btnNorm.addEventListener("click", () => {
        gsap.globalTimeline.timeScale(1.0);
        if (gsap.globalTimeline.paused()) gsap.globalTimeline.resume();
        stat.textContent = "globalTimeline.timeScale(1.0) — real-time 60 FPS lockstep";
        sync33();
      });
      if (btnFast) btnFast.addEventListener("click", () => {
        gsap.globalTimeline.timeScale(2.5);
        stat.textContent = "globalTimeline.timeScale(2.5) — 2.5x turbo across the entire engine!";
        sync33();
      });
      if (btnPause) btnPause.addEventListener("click", () => {
        if (gsap.globalTimeline.paused()) {
          gsap.globalTimeline.resume();
          stat.textContent = "globalTimeline.resume() — root clock running (individual pauses preserved)";
        } else {
          gsap.globalTimeline.pause();
          stat.textContent = "globalTimeline.pause() — root clock frozen across all timelines & springs";
        }
        sync33();
      });
      if (btnTd) btnTd.addEventListener("click", () => {
        tl33.repeat(0);
        tl33.totalDuration(1.0);
        tl33.repeat(-1);
        stat.textContent = `tl.totalDuration(1.0) adjusted tl.timeScale() to ${tl33.timeScale().toFixed(2)}x!`;
        sync33();
      });
      if (btnShift) btnShift.addEventListener("click", () => {
        shifted = !shifted;
        twShift33.startTime(shifted ? 0.6 : 0.0);
        tl33.restart();
        stat.textContent = `child.startTime(${shifted ? "0.6" : "0.0"}) -> endTime()=${twShift33.endTime().toFixed(2)}s`;
        sync33();
      });
      sync33();
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 34: gsap.registerEase(name, fn) WASM LUT, Nested-Label tweenTo & matchMediaRefresh (v3.4)
  // --------------------------------------------------------------------------
  {
    const puck34 = document.getElementById("d34-puck");
    const cueBar34 = document.getElementById("d34-cue-bar");
    const stat34 = document.getElementById("d34-stat");
    const readout34 = document.getElementById("d34-readout");
    const btnStepWave = document.getElementById("d34-ease-step");
    const btnElasticSnap = document.getElementById("d34-ease-snap");
    const btnCueMid = document.getElementById("d34-cue-mid");
    const btnCueEnd = document.getElementById("d34-cue-end");
    const btnMmRefresh = document.getElementById("d34-mm-refresh");
    if (puck34 && cueBar34 && stat34 && readout34) {
      gsap.registerEase("stepWave34", (p) => Math.min(1, Math.floor(p * 6) / 6 + (p * 6 % 1) * 0.25 + (p >= 1 ? 0.25 : 0)));
      gsap.registerEase("snapPulse34", (p) => p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2 + Math.sin(p * Math.PI * 3) * 0.08);

      const sub34 = gsap.timeline();
      sub34.to(cueBar34, { x: 220, duration: 1.0, ease: "none" }, 0);
      sub34.addLabel("nested-mid", 0.5).addLabel("nested-fin", 1.0);
      sub34.timeScale(2); // nested-mid -> +0.25s, nested-fin -> +0.5s inside master34

      const master34 = gsap.timeline({ paused: true });
      master34.addLabel("intro", 0);
      master34.add(sub34, 0.5); // nested-mid=0.75s, nested-fin=1.0s

      let activeEase34 = "stepWave34";
      let mmRefreshHits = 0;
      const mm34 = gsap.matchMedia();
      mm34.add("(min-width: 1px)", () => {
        mmRefreshHits++;
        return () => {};
      });

      const sync34 = (note) => {
        const evalHalf = gsap.parseEase(activeEase34)(0.5).toFixed(3);
        readout34.textContent = `ease="${activeEase34}" (f(0.5)=${evalHalf}) · master.time()=${master34.time().toFixed(2)}s · nested-mid=0.75s · matchMediaRefresh hits=${mmRefreshHits}`;
        if (note) stat34.textContent = note;
      };

      const fireCustomEase = (name) => {
        activeEase34 = name;
        gsap.fromTo(puck34, { x: 0 }, { x: 220, duration: 1.1, ease: name, overwrite: "auto" });
        sync34(`Running WASM LUT ease "${name}" registered via gsap.registerEase(name, fn)`);
      };

      let activeCue34 = null;
      if (btnStepWave) btnStepWave.addEventListener("click", () => fireCustomEase("stepWave34"));
      if (btnElasticSnap) btnElasticSnap.addEventListener("click", () => fireCustomEase("snapPulse34"));
      if (btnCueMid) btnCueMid.addEventListener("click", () => {
        if (activeCue34) activeCue34.kill();
        activeCue34 = master34.tweenTo("nested-mid", {
          duration: 0.45,
          ease: "power2.out",
          onUpdate: () => sync34('master.tweenTo("nested-mid") scrubbing nested sub-timeline'),
          onComplete: () => sync34('Arrived at nested label "nested-mid" (0.75s)!'),
        });
      });
      if (btnCueEnd) btnCueEnd.addEventListener("click", () => {
        if (activeCue34) activeCue34.kill();
        activeCue34 = master34.tweenFromTo("nested-mid", "nested-fin", {
          duration: 0.45,
          ease: "power2.inOut",
          onUpdate: () => sync34('master.tweenFromTo("nested-mid", "nested-fin")'),
          onComplete: () => sync34('Arrived at nested label "nested-fin" (1.00s)!'),
        });
      });
      if (btnMmRefresh) btnMmRefresh.addEventListener("click", () => {
        gsap.matchMediaRefresh();
        sync34(`gsap.matchMediaRefresh() re-evaluated active responsive contexts (${mmRefreshHits})`);
      });
      sync34();
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 35: CustomEase.create(), extendTimeline registerEffect & Selective killTweensOf(propsObj) (v3.5)
  // --------------------------------------------------------------------------
  {
    const box35 = document.getElementById("d35-box");
    const stat35 = document.getElementById("d35-stat");
    const readout35 = document.getElementById("d35-readout");
    const btnHop = document.getElementById("d35-hop");
    const btnEffect = document.getElementById("d35-effect");
    const btnKillX = document.getElementById("d35-kill-x");
    const btnReset35 = document.getElementById("d35-reset");
    if (box35 && stat35 && readout35) {
      const hopSvg = "M0,0 C0.126,0.382 0.282,0.674 0.44,0.822 0.632,1.002 0.818,1.001 1,1";
      const hop35 = gsap.customEase.create("hop35", hopSvg);

      gsap.registerEffect({
        name: "popSlide35",
        defaults: { duration: 1.2, x: 220, y: 26 },
        extendTimeline: true,
        effect: (targets, cfg) => {
          const tl = gsap.timeline();
          tl.to(targets, { x: cfg.x, duration: cfg.duration, ease: "hop35" }, 0);
          tl.to(targets, { y: cfg.y, rotation: 180, duration: cfg.duration, ease: "power2.inOut" }, 0);
          return tl;
        },
      });

      let d35LastAction = "ready";
      let d35Tl = null;
      const killD35 = () => {
        if (d35Tl) { d35Tl.kill(); d35Tl = null; }
        gsap.killTweensOf(box35);
      };
      const sync35 = (note) => {
        const rx = Number(gsap.getProperty(box35, "x") || 0).toFixed(1);
        const ry = Number(gsap.getProperty(box35, "y") || 0).toFixed(1);
        const rrot = Number(gsap.getProperty(box35, "rotation") || 0).toFixed(0);
        readout35.textContent = `CustomEase("hop35") f(0.5)=${hop35(0.5).toFixed(3)} · x=${rx}px · y=${ry}px · rot=${rrot}° · state=${d35LastAction}`;
        if (note) stat35.textContent = note;
      };

      const launchHop = () => {
        killD35();
        gsap.set(box35, { x: 0, y: 0, rotation: 0 });
        d35LastAction = "CustomEase hop35";
        gsap.to(box35, { x: 220, duration: 1.4, ease: "hop35", onUpdate: () => sync35() });
        gsap.to(box35, { y: 32, rotation: 360, duration: 1.4, ease: "none", onUpdate: () => sync35() });
        sync35('Running CustomEase("hop35") on X + independent Y/rotation');
      };

      if (btnHop) btnHop.addEventListener("click", launchHop);
      if (btnEffect) btnEffect.addEventListener("click", () => {
        killD35();
        gsap.set(box35, { x: 0, y: 0, rotation: 0 });
        d35LastAction = "tl.popSlide35()";
        d35Tl = gsap.timeline({ onUpdate: () => sync35() });
        d35Tl.popSlide35(box35, { x: 220, y: 28, duration: 1.2 });
        sync35("Invoked tl.popSlide35() registered via extendTimeline: true!");
      });
      if (btnKillX) btnKillX.addEventListener("click", () => {
        gsap.killTweensOf(box35, { x: true });
        d35LastAction = "killed { x: true }";
        sync35("gsap.killTweensOf(box, { x: true }) froze X while Y/rotation continue!");
      });
      if (btnReset35) btnReset35.addEventListener("click", () => {
        killD35();
        gsap.set(box35, { x: 0, y: 0, rotation: 0 });
        d35LastAction = "reset";
        sync35("Reset target — click CustomEase or tl.popSlide35()");
      });
      sync35();
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 36: EasePack (SlowMo / SteppedEase / RoughEase) & O(N) 2D distribute() (v3.6)
  // --------------------------------------------------------------------------
  {
    const puck36 = document.getElementById("d36-puck");
    const grid36 = document.getElementById("d36-grid");
    const stat36 = document.getElementById("d36-stat");
    const readout36 = document.getElementById("d36-readout");
    const bSlow = document.getElementById("d36-slowmo");
    const bStep = document.getElementById("d36-stepped");
    const bRough = document.getElementById("d36-rough");
    const bWaveC = document.getElementById("d36-wave-center");
    const bWaveR = document.getElementById("d36-wave-corner");
    if (puck36 && grid36 && stat36 && readout36) {
      const cells36 = [];
      for (let i = 0; i < 18; i++) {
        const cell = document.createElement("div");
        cell.style.width = "34px";
        cell.style.height = "22px";
        cell.style.borderRadius = "6px";
        cell.style.background = "linear-gradient(135deg,#0e7c47,#10b981)";
        cell.style.opacity = "0.88";
        grid36.appendChild(cell);
        cells36.push(cell);
      }

      let d36Mode = "ready";
      const slowFn = gsap.slowMo.config(0.7, 0.7, false);
      const stepFn = gsap.steppedEase.config(8);
      const roughFn = gsap.roughEase.config({ strength: 1.2, points: 24, taper: "both", clamp: true, randomize: false });

      const sync36 = (note) => {
        const px = Number(gsap.getProperty(puck36, "x") || 0).toFixed(1);
        readout36.textContent = `mode=${d36Mode} · puck.x=${px}px · SlowMo(0.5)=${slowFn(0.5).toFixed(2)} · Stepped(0.5)=${stepFn(0.5).toFixed(3)}`;
        if (note) stat36.textContent = note;
      };

      const runEase36 = (label, easeFn) => {
        gsap.killTweensOf(puck36);
        gsap.set(puck36, { x: 0 });
        d36Mode = label;
        gsap.to(puck36, { x: 240, duration: 1.15, ease: easeFn, onUpdate: () => sync36() });
        sync36(`Running WASM ${label}`);
      };

      const runWave36 = (label, fromPair, amountVal) => {
        gsap.killTweensOf(cells36);
        gsap.set(cells36, { scale: 1, y: 0 });
        d36Mode = label;
        const dist = gsap.utils.distribute({ amount: amountVal, from: fromPair, grid: [3, 6], ease: "power2.out" });
        const d0 = dist(0, cells36[0], cells36);
        const dMid = dist(8, cells36[8], cells36);
        gsap.to(cells36, { scale: 1.28, y: -5, duration: 0.28, stagger: dist, yoyo: true, repeat: 1, ease: "power2.out" });
        readout36.textContent = `mode=${label} · dist(0)=${d0.toFixed(2)}s · dist(8)=${dMid.toFixed(2)}s · grid=[3,6]`;
        stat36.textContent = `2D distribute(${label}) ripple triggered!`;
      };

      if (bSlow) bSlow.addEventListener("click", () => runEase36("SlowMo(0.7,0.7)", slowFn));
      if (bStep) bStep.addEventListener("click", () => runEase36("SteppedEase(8)", stepFn));
      if (bRough) bRough.addEventListener("click", () => runEase36("RoughEase(taper:both)", roughFn));
      if (bWaveC) bWaveC.addEventListener("click", () => runWave36("from:[0.5,0.5]", [0.5, 0.5], 0.55));
      if (bWaveR) bWaveR.addEventListener("click", () => runWave36("from:[1,0] neg", [1, 0], -0.6));
      sync36();
    }
  }

  // --------------------------------------------------------------------------
  // 37. ScrollTrigger.observe(), delayedCall() Transport & ShadowRoot selector() (v3.7)
  // --------------------------------------------------------------------------
  let d37Dc = null;
  let d37BarFill = null;
  let d37Readout = null;
  let d37Fn = null;
  let d37Fires = 0;
  let d37Gestures = 0;
  let d37ShadowCount = 0;
  {
    const pad37 = document.getElementById("d37-pad");
    const card37 = document.getElementById("d37-card");
    const shadowHost37 = document.getElementById("d37-shadow-host");
    const stat37 = document.getElementById("d37-stat");
    d37BarFill = document.getElementById("d37-bar-fill");
    d37Readout = document.getElementById("d37-readout");
    const bStart = document.getElementById("d37-dc-start");
    const bToggle = document.getElementById("d37-dc-toggle");
    const bKillFn = document.getElementById("d37-dc-kill");
    const bShadow = document.getElementById("d37-shadow-pulse");
    const bSimWheel = document.getElementById("d37-sim-gesture");

    if (pad37 && card37 && shadowHost37 && stat37 && d37Readout) {
      // Build isolated ShadowRoot purely via DOM APIs (zero innerHTML!)
      const shadowRoot = shadowHost37.shadowRoot || shadowHost37.attachShadow({ mode: "open" });
      if (shadowRoot.childNodes.length === 0) {
        const row = document.createElement("div");
        row.style.display = "flex";
        row.style.gap = "8px";
        row.style.alignItems = "center";
        for (let i = 0; i < 6; i++) {
          const dot = document.createElement("div");
          dot.className = "shadow-dot";
          dot.textContent = String(i + 1);
          dot.style.width = "30px";
          dot.style.height = "30px";
          dot.style.borderRadius = "8px";
          dot.style.display = "flex";
          dot.style.alignItems = "center";
          dot.style.justifyContent = "center";
          dot.style.fontFamily = "monospace";
          dot.style.fontSize = "11px";
          dot.style.fontWeight = "700";
          dot.style.color = "#fff";
          dot.style.background = "linear-gradient(135deg,#0891b2,#0e7c47)";
          row.appendChild(dot);
        }
        shadowRoot.appendChild(row);
      }
      const qShadow = gsap.utils.selector(shadowRoot);

      const sync37 = (note) => {
        const pending = d37Fn ? gsap.isTweening(d37Fn) : false;
        const isPaused = Boolean(d37Dc && !d37Dc._killed && d37Dc.paused() && d37Dc.progress() < 1);
        const p = d37Dc && !d37Dc._killed ? Math.max(0, Math.min(1, d37Dc.progress())) : 0;
        if (d37BarFill) d37BarFill.style.width = `${(p * 100).toFixed(1)}%`;
        d37Readout.textContent =
          `gestures=${d37Gestures} · delayedCall(isTweening=${pending}${isPaused ? ", paused=true" : ""}, p=${p.toFixed(2)}, fires=${d37Fires}) · shadowDots=${d37ShadowCount}`;
        if (note) stat37.textContent = note;
      };

      const pulseCard = (dir, dy) => {
        d37Gestures++;
        gsap.killTweensOf(card37);
        gsap.fromTo(
          card37,
          { y: dir * 10, rotation: dir * 4, scale: 1.04 },
          { y: 0, rotation: 0, scale: 1, duration: 0.45, ease: "spring.snappy" }
        );
        sync37(`ScrollTrigger.observe(): ${dir > 0 ? "down" : "up"} (dy=${Math.round(dy)})`);
      };

      gsap.scrollTrigger.observe({
        target: pad37,
        type: "wheel,pointer,touch",
        tolerance: 8,
        preventDefault: true,
        onDown: (self) => pulseCard(1, self.deltaY),
        onUp: (self) => pulseCard(-1, self.deltaY),
      });

      d37Fn = (label) => {
        d37Fires++;
        gsap.fromTo(card37, { scale: 1.12 }, { scale: 1, duration: 0.4, ease: "elastic.out" });
        sync37(`delayedCall fired ("${label}")!`);
      };

      if (bStart) {
        bStart.addEventListener("click", () => {
          gsap.killTweensOf(d37Fn);
          d37Dc = gsap.delayedCall(1.5, d37Fn, ["countdown-done"]);
          sync37("delayedCall(1.5s, fn) armed");
        });
      }
      if (bToggle) {
        bToggle.addEventListener("click", () => {
          if (!d37Dc || d37Dc._killed || (!d37Dc.isActive() && !d37Dc.paused())) {
            sync37("No pending delayedCall to pause/resume");
            return;
          }
          if (d37Dc.paused()) {
            d37Dc.resume();
            sync37("delayedCall resumed");
          } else {
            d37Dc.pause();
            sync37("delayedCall paused");
          }
        });
      }
      if (bKillFn) {
        bKillFn.addEventListener("click", () => {
          const wasPending = Boolean(
            (d37Fn && gsap.isTweening(d37Fn)) ||
            (d37Dc && !d37Dc._killed && d37Dc.paused() && d37Dc.progress() < 1)
          );
          if (!wasPending) {
            sync37("No pending delayedCall to kill");
            return;
          }
          gsap.killTweensOf(d37Fn);
          sync37("gsap.killTweensOf(fn) canceled pending delayedCall");
        });
      }
      if (bShadow) {
        bShadow.addEventListener("click", () => {
          const dots = qShadow(".shadow-dot");
          d37ShadowCount = dots.length;
          gsap.killTweensOf(dots);
          gsap.set(dots, { y: 0, scale: 1 });
          gsap.to(dots, { y: -8, scale: 1.18, duration: 0.28, stagger: 0.05, yoyo: true, repeat: 1, ease: "power2.out" });
          sync37(`ShadowRoot selector() pulsed ${dots.length} isolated nodes`);
        });
      }
      if (bSimWheel) {
        bSimWheel.addEventListener("click", () => {
          pad37.dispatchEvent(new WheelEvent("wheel", { deltaY: 48, cancelable: true }));
        });
      }
      d37ShadowCount = qShadow(".shadow-dot").length;
      sync37();
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 38: RICH INTERPOLATE & SCROLLTRIGGER VIEWPORT / SAVESTYLES (v3.8)
  // --------------------------------------------------------------------------
  {
    const scrub38 = document.getElementById("d38-scrub");
    const card38 = document.getElementById("d38-card");
    const vpPill38 = document.getElementById("d38-vp-pill");
    const badge38 = document.getElementById("d38-style-badge");
    const stat38 = document.getElementById("d38-stat");
    const readout38 = document.getElementById("d38-readout");
    const bSweep38 = document.getElementById("d38-sweep");
    const bMeasure38 = document.getElementById("d38-measure");
    const bMutate38 = document.getElementById("d38-mutate");
    const bRevert38 = document.getElementById("d38-revert");

    if (scrub38 && card38 && vpPill38 && badge38 && stat38 && readout38) {
      const paletteInterp = gsap.utils.interpolate([
        "hsl(151, 80%, 27%)",
        "#0891b2",
        "#f59e0b",
        "#e11d48",
      ]);
      const shadowInterp = gsap.utils.interpolate(
        "0px 4px 12px rgba(14, 124, 71, 0.22)",
        "0px 20px 38px rgba(225, 29, 72, 0.55)"
      );
      const tfInterp = gsap.utils.interpolate(
        "rotate(-6deg) scale(0.95)",
        "rotate(6deg) scale(1.06)"
      );
      const shapeInterp = gsap.utils.interpolate(
        { borderRadius: "10px", letterSpacing: "0px" },
        { borderRadius: "24px", letterSpacing: "1.5px" }
      );

      gsap.scrollTrigger.saveStyles(badge38);
      let d38State = "baseline";
      let sweepTw = null;
      let d38ScrollRaf = 0;
      let d38LastP = 0.35;
      let d38LastCol = paletteInterp(0.35);
      let d38LastRadius = shapeInterp(0.35).borderRadius;
      const sweepProxy = { p: 0.35 };

      const syncViewport38 = (updateReadout = false) => {
        const inVp = gsap.scrollTrigger.isInViewport(card38, 0.5);
        const posC = gsap.scrollTrigger.positionInViewport(card38, "center");
        const posStr = Number.isFinite(posC) ? posC.toFixed(2) : "n/a";
        vpPill38.textContent = `isInViewport(0.5)=${inVp} · pos("center")=${posStr}`;
        if (updateReadout) {
          readout38.textContent =
            `p=${d38LastP.toFixed(2)} · color=${d38LastCol} · radius=${d38LastRadius} · inVp=${inVp} · pos=${posStr} · styles=${d38State}`;
        }
        return { inVp, posStr };
      };

      const applyInterp38 = (pVal, note) => {
        const p = Math.max(0, Math.min(1, Number(pVal) || 0));
        // Read viewport metrics BEFORE mutating card38.style to prevent synchronous layout thrash (Audit #13 D-1)
        const vp = syncViewport38(false);
        const col = paletteInterp(p);
        const shd = shadowInterp(p);
        const tf = tfInterp(p);
        const shp = shapeInterp(p);
        d38LastP = p;
        d38LastCol = col;
        d38LastRadius = shp.borderRadius;
        card38.style.background = col;
        card38.style.boxShadow = shd;
        card38.style.transform = tf;
        card38.style.borderRadius = shp.borderRadius;
        card38.style.letterSpacing = shp.letterSpacing;
        scrub38.value = p.toFixed(2);
        readout38.textContent =
          `p=${p.toFixed(2)} · color=${col} · radius=${shp.borderRadius} · inVp=${vp.inVp} · pos=${vp.posStr} · styles=${d38State}`;
        if (note) stat38.textContent = note;
      };

      scrub38.addEventListener("input", () => {
        if (sweepTw) { sweepTw.kill(); sweepTw = null; }
        applyInterp38(parseFloat(scrub38.value), `Scrubbed rich interpolate() to p=${parseFloat(scrub38.value).toFixed(2)}`);
      });

      if (bSweep38) {
        bSweep38.addEventListener("click", () => {
          if (sweepTw) sweepTw.kill();
          sweepProxy.p = 0;
          applyInterp38(0, "Sweeping 4-stop HSL/Hex + shadow + transform...");
          sweepTw = gsap.to(sweepProxy, {
            p: 1,
            duration: 1.4,
            ease: "power2.inOut",
            onUpdate: () => applyInterp38(sweepProxy.p),
            onComplete: () => {
              sweepTw = null;
              applyInterp38(1, "Multi-stop sweep complete (p=1.00)");
            },
          });
        });
      }

      if (bMeasure38) {
        bMeasure38.addEventListener("click", () => {
          applyInterp38(parseFloat(scrub38.value), "Queried ScrollTrigger.isInViewport & positionInViewport");
        });
      }

      if (bMutate38) {
        bMutate38.addEventListener("click", () => {
          badge38.style.background = "linear-gradient(90deg, #f59e0b, #e11d48)";
          badge38.style.color = "#fff";
          badge38.style.borderColor = "transparent";
          badge38.textContent = "Inline styles mutated (click revertSavedStyles)";
          d38State = "mutated";
          applyInterp38(parseFloat(scrub38.value), "Inline styles mutated — saved baseline preserved");
        });
      }

      if (bRevert38) {
        bRevert38.addEventListener("click", () => {
          if (d38State !== "mutated") {
            applyInterp38(parseFloat(scrub38.value), "Already at saved baseline (click Mutate Style first)");
            return;
          }
          gsap.scrollTrigger.revertSavedStyles(badge38);
          badge38.textContent = "saveStyles() baseline restored!";
          d38State = "reverted";
          applyInterp38(parseFloat(scrub38.value), "ScrollTrigger.revertSavedStyles() restored original inline CSS");
        });
      }

      window.addEventListener("scroll", () => {
        if (d38ScrollRaf) return;
        d38ScrollRaf = requestAnimationFrame(() => {
          d38ScrollRaf = 0;
          syncViewport38(true);
        });
      }, { passive: true });
      applyInterp38(0.35);
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 39: FASTSCROLLEND, PREVENTOVERLAPS & QUICKSETTER("CSS") (v3.9)
  // --------------------------------------------------------------------------
  {
    const barA = document.getElementById("d39-bar-a");
    const barB = document.getElementById("d39-bar-b");
    const pad39 = document.getElementById("d39-pad");
    const card39 = document.getElementById("d39-css-card");
    const stat39 = document.getElementById("d39-stat");
    const readout39 = document.getElementById("d39-readout");
    const bA = document.getElementById("d39-enter-a");
    const bB = document.getElementById("d39-enter-b");
    const bFast = document.getElementById("d39-fast-leave");
    const bCss = document.getElementById("d39-css-burst");
    const bReset = document.getElementById("d39-reset");

    if (barA && barB && card39 && stat39 && readout39) {
      createFullGsap(wasmMod, { maxTargets: 16, maxTweens: 32, maxTimelines: 8 }).then((d39Gsap) => {
        const d39Scroller = {
          scrollTop: 0,
          scrollLeft: 0,
          clientHeight: 400,
          clientWidth: 400,
          scrollHeight: 1600,
          addEventListener() {},
          removeEventListener() {},
          getBoundingClientRect: () => ({ top: 0, bottom: 400, left: 0, right: 400, width: 400, height: 400 }),
        };
        const laneA = { p: 0 };
        const laneB = { p: 0 };
        let cssCalls39 = 0;
        const updateReadout39 = () => {
          readout39.textContent =
            `laneA=${Math.round(laneA.p * 100)}% · laneB=${Math.round(laneB.p * 100)}% · quickSetterCalls=${cssCalls39}`;
        };
        const syncBars39 = (note) => {
          barA.style.width = `${Math.round(laneA.p * 100)}%`;
          barB.style.width = `${Math.round(laneB.p * 100)}%`;
          updateReadout39();
          if (note) stat39.textContent = note;
        };
        const twA39 = d39Gsap.to(laneA, { p: 1, duration: 2.0, ease: "none", onUpdate: () => syncBars39() });
        const twB39 = d39Gsap.to(laneB, { p: 1, duration: 2.0, ease: "none", onUpdate: () => syncBars39() });

        const stA39 = d39Gsap.scrollTrigger.create({
          scroller: d39Scroller,
          start: 100,
          end: 260,
          animation: twA39,
          toggleActions: "play none none reverse",
          preventOverlaps: "d39",
          fastScrollEnd: 2000,
        });
        const stB39 = d39Gsap.scrollTrigger.create({
          scroller: d39Scroller,
          start: 300,
          end: 460,
          animation: twB39,
          toggleActions: "play none none reverse",
          preventOverlaps: "d39",
          fastScrollEnd: 2000,
        });
        const stepScroll39 = (y, dt) => {
          d39Scroller.scrollTop = y;
          d39Gsap.scrollTrigger.update(undefined, dt);
        };
        stepScroll39(0, 0.1);

        const setCard39 = gsap.quickSetter(card39, "css");
        let cssStep39 = 0;
        const applyCssBurst39 = (idx) => {
          cssCalls39++;
          const presets = [
            { x: 24, y: -4, rotation: 5, scale: 1.07, opacity: 0.94, borderRadius: 22, backgroundColor: "#0891b2", "--glow": "20px" },
            { x: -24, y: 4, rotation: -5, scale: 1.05, opacity: 0.96, borderRadius: 14, backgroundColor: "#f59e0b", "--glow": "12px" },
            { x: 0, y: 0, rotation: 0, scale: 1, opacity: 1, borderRadius: 10, backgroundColor: "#0e7c47", "--glow": "0px" },
          ];
          setCard39(presets[idx % presets.length]);
          updateReadout39();
          stat39.textContent = `quickSetter(el, "css") batched 8 props in 1 call (#${cssCalls39})`;
        };

        if (bA) {
          bA.addEventListener("click", () => {
            const wasBeyondA = d39Scroller.scrollTop > 260;
            stepScroll39(150, 0.25);
            d39Gsap.tick(0.35);
            const pctA = Math.round(laneA.p * 100);
            syncBars39(
              wasBeyondA
                ? `Entered Lane A backward (${pctA}%) — preventOverlaps("d39") snapped Lane B to 0%`
                : `Entered Lane A (mid-flight at ${pctA}%)`
            );
          });
        }
        if (bB) {
          bB.addEventListener("click", () => {
            const prevA = laneA.p;
            stepScroll39(350, 0.25);
            d39Gsap.tick(0.35);
            syncBars39(
              prevA < 1
                ? 'Entered Lane B — preventOverlaps("d39") snapped Lane A to 100%!'
                : `Entered Lane B (Lane A already at 100%, Lane B at ${Math.round(laneB.p * 100)}%)`
            );
          });
        }
        if (bFast) {
          bFast.addEventListener("click", () => {
            const prevY = d39Scroller.scrollTop;
            const targetY = 900;
            const dt = 0.1;
            const vel = Math.round(Math.abs((targetY - prevY) / dt));
            stepScroll39(targetY, dt);
            const snapped = vel >= 2000;
            syncBars39(
              snapped
                ? `Fast flick (${vel} px/s >= 2000) — fastScrollEnd snapped Lane B to ${Math.round(laneB.p * 100)}%!`
                : `Scrolled to y=${targetY} (${vel} px/s < 2000 threshold, no fast snap)`
            );
            void stA39;
            void stB39;
          });
        }
        if (bCss) {
          bCss.addEventListener("click", () => {
            applyCssBurst39(cssStep39++);
          });
        }
        if (pad39) {
          let padRect39 = null;
          let padRaf39 = 0;
          let pendingPt39 = null;
          pad39.addEventListener("pointerenter", () => {
            padRect39 = pad39.getBoundingClientRect();
          }, { passive: true });
          pad39.addEventListener("pointerleave", () => {
            padRect39 = null;
          }, { passive: true });
          pad39.addEventListener("pointermove", (e) => {
            pendingPt39 = { x: e.clientX, y: e.clientY };
            if (padRaf39) return;
            padRaf39 = requestAnimationFrame(() => {
              padRaf39 = 0;
              if (!pendingPt39) return;
              const r = padRect39 || pad39.getBoundingClientRect();
              const nx = ((pendingPt39.x - r.left) / Math.max(1, r.width) - 0.5) * 2;
              const ny = ((pendingPt39.y - r.top) / Math.max(1, r.height) - 0.5) * 2;
              cssCalls39++;
              setCard39({
                x: +(nx * 28).toFixed(1),
                y: +(ny * 10).toFixed(1),
                rotation: +(nx * 6).toFixed(1),
                scale: 1.04,
                borderRadius: Math.round(14 + Math.abs(nx) * 10),
              });
              updateReadout39();
            });
          }, { passive: true });
        }
        if (bReset) {
          bReset.addEventListener("click", () => {
            stepScroll39(0, 0.1);
            twA39.progress(0).pause();
            twB39.progress(0).pause();
            laneA.p = 0;
            laneB.p = 0;
            cssStep39 = 0;
            cssCalls39 = 0;
            setCard39({ x: 0, y: 0, rotation: 0, scale: 1, opacity: 1, borderRadius: 10, backgroundColor: "#0e7c47", "--glow": "0px" });
            syncBars39("Reset both lanes & quickSetter target");
          });
        }
        syncBars39();
      }).catch(() => {
        stat39.textContent = "Demo 39 initialization failed";
      });
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 40: SCROLLERPROXY, CONFIG(LIMITCALLBACKS) & MAXSCROLL (v3.10)
  // --------------------------------------------------------------------------
  {
    const orb40 = document.getElementById("d40-orb");
    const stat40 = document.getElementById("d40-stat");
    const readout40 = document.getElementById("d40-readout");
    const scrub40 = document.getElementById("d40-scrub");
    const b0 = document.getElementById("d40-jump-0");
    const bMid = document.getElementById("d40-jump-mid");
    const bOver = document.getElementById("d40-jump-over");
    const bToggle = document.getElementById("d40-toggle-limit");

    if (orb40 && stat40 && readout40 && scrub40) {
      createFullGsap(wasmMod, { maxTargets: 16, maxTweens: 16, maxTimelines: 4 }).then((d40Gsap) => {
        const virtWrap40 = {
          clientWidth: 800,
          clientHeight: 400,
          addEventListener() {},
          removeEventListener() {},
        };
        let virtY40 = 0;
        let cbHits40 = 0;
        let limitOn40 = false;

        d40Gsap.scrollTrigger.scrollerProxy(virtWrap40, {
          scrollTop(val) {
            if (arguments.length) virtY40 = val;
            return virtY40;
          },
          getBoundingClientRect: () => ({ top: 0, left: 0, width: 800, height: 400 }),
          scrollHeight: () => 1600,
          pinType: "transform",
        });

        const maxY40 = d40Gsap.scrollTrigger.maxScroll(virtWrap40);
        const orbState40 = { p: 0 };
        const render40 = (note) => {
          const pct = Math.round(orbState40.p * 100);
          const trackW = orb40.parentElement ? Math.max(120, orb40.parentElement.clientWidth - 64) : 260;
          orb40.style.transform = `translate3d(${(orbState40.p * trackW).toFixed(1)}px, 0, 0) rotate(${Math.round(orbState40.p * 360)}deg)`;
          scrub40.value = String(Math.round(virtY40));
          readout40.textContent =
            `scroll=${Math.round(virtY40)}/${maxY40}px · progress=${pct}% · limitCallbacks=${limitOn40} · cbHits=${cbHits40}`;
          if (note) stat40.textContent = note;
        };

        const tw40 = d40Gsap.to(orbState40, { p: 1, duration: 1.0, ease: "none", onUpdate: () => render40() });
        const st40 = d40Gsap.scrollTrigger.create({
          scroller: virtWrap40,
          start: 200,
          end: 700,
          scrub: true,
          animation: tw40,
          onEnter: () => { cbHits40++; },
          onLeave: () => { cbHits40++; },
          onEnterBack: () => { cbHits40++; },
          onLeaveBack: () => { cbHits40++; },
        });
        st40.scroll(0);
        render40("Proxy ready (maxScroll = 1200px, active window 200..700px)");

        if (b0) {
          b0.addEventListener("click", () => {
            st40.scroll(0);
            render40("st.scroll(0) synced virtual scrollerProxy to 0px");
          });
        }
        if (bMid) {
          bMid.addEventListener("click", () => {
            st40.scroll(450);
            render40("st.scroll(450) scrubbed proxied trigger to 50%");
          });
        }
        if (bOver) {
          bOver.addEventListener("click", () => {
            const before = cbHits40;
            st40.scroll(0);
            cbHits40 = before;
            st40.scroll(1100);
            const delta = cbHits40 - before;
            render40(
              limitOn40
                ? `Jumped 0 -> 1100px with limitCallbacks=true (delta cbHits=${delta}, skipped!)`
                : `Jumped 0 -> 1100px with limitCallbacks=false (delta cbHits=${delta})`
            );
          });
        }
        if (bToggle) {
          bToggle.addEventListener("click", () => {
            limitOn40 = !limitOn40;
            d40Gsap.scrollTrigger.config({ limitCallbacks: limitOn40 });
            bToggle.textContent = `limitCallbacks: ${limitOn40 ? "ON" : "OFF"}`;
            render40(`ScrollTrigger.config({ limitCallbacks: ${limitOn40} }) applied`);
          });
        }
        scrub40.addEventListener("input", () => {
          st40.scroll(Number(scrub40.value));
          render40();
        });
      }).catch(() => {
        stat40.textContent = "Demo 40 initialization failed";
      });
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 41: DRAGGABLE.HITTEST() & SCROLLTRIGGER PINREPARENT / ANTICIPATEPIN (v3.11)
  // --------------------------------------------------------------------------
  {
    const arena41 = document.getElementById("d41-arena");
    const puck41 = document.getElementById("d41-puck");
    const zone41 = document.getElementById("d41-zone");
    const stat41 = document.getElementById("d41-stat");
    const readout41 = document.getElementById("d41-readout");
    const btnOut = document.getElementById("d41-pos-out");
    const btnEdge = document.getElementById("d41-pos-edge");
    const btnHalf = document.getElementById("d41-pos-half");
    const btnFull = document.getElementById("d41-pos-full");
    const threshBtns = document.querySelectorAll(".d41-thresh");

    if (arena41 && puck41 && zone41 && stat41 && readout41) {
      let activeThresh41 = "50%";

      const evalHit41 = (note) => {
        const hitActive = Draggable.hitTest(puck41, zone41, activeThresh41);
        const h0 = Draggable.hitTest(puck41, zone41, 0);
        const h20 = Draggable.hitTest(puck41, zone41, "20px");
        const h50 = Draggable.hitTest(puck41, zone41, "50%");
        const h100 = Draggable.hitTest(puck41, zone41, "100%");
        zone41.style.borderColor = hitActive ? "#10b981" : "rgba(148,163,184,0.45)";
        zone41.style.background = hitActive ? "rgba(16,185,129,0.20)" : "rgba(148,163,184,0.08)";
        puck41.style.boxShadow = hitActive
          ? "0 0 0 3px rgba(16,185,129,0.45), 0 6px 18px rgba(16,185,129,0.35)"
          : "0 4px 12px rgba(0,0,0,0.22)";
        if (note) {
          stat41.textContent = note;
        } else {
          stat41.textContent = hitActive
            ? `HIT! Draggable.hitTest(puck, dropZone, "${activeThresh41}") === true`
            : `Miss — Draggable.hitTest(puck, dropZone, "${activeThresh41}") === false`;
        }
        readout41.textContent =
          `threshold="${activeThresh41}" · hit(0)=${h0} · hit("20px")=${h20} · hit("50%")=${h50} · hit("100%")=${h100}`;
      };

      const [drag41] = Draggable.create(gsap, puck41, {
        type: "x,y",
        bounds: arena41,
        onPress: () => gsap.killTweensOf(puck41),
        onDrag: () => evalHit41(),
        onDragEnd: () => evalHit41(),
      });

      const computePresetX41 = (mode) => {
        const baseL = puck41.offsetLeft || 20;
        const pW = puck41.offsetWidth || 56;
        const zL = zone41.offsetLeft || 220;
        const zW = zone41.offsetWidth || 140;
        const maxX = Math.max(0, (arena41.clientWidth || 440) - baseL - pW);
        let raw = 0;
        if (mode === "out") raw = 0;
        else if (mode === "edge") raw = (zL - baseL) - pW + 14;
        else if (mode === "half") raw = (zL - baseL) - Math.round(pW * 0.25);
        else raw = (zL - baseL) + Math.round((zW - pW) * 0.5);
        return Math.max(0, Math.min(maxX, raw));
      };

      const moveToPreset41 = (mode, label) => {
        const targetX = computePresetX41(mode);
        gsap.to(puck41, {
          x: targetX,
          y: 0,
          duration: 0.35,
          ease: "power2.out",
          overwrite: true,
          onUpdate: () => {
            drag41.update();
            evalHit41();
          },
          onComplete: () => {
            drag41.update();
            evalHit41(`${label} · active="${activeThresh41}" -> ${Draggable.hitTest(puck41, zone41, activeThresh41)}`);
          },
        });
      };

      if (btnOut) btnOut.addEventListener("click", () => moveToPreset41("out", "Outside (0% overlap)"));
      if (btnEdge) btnEdge.addEventListener("click", () => moveToPreset41("edge", "Edge kiss (14px)"));
      if (btnHalf) btnHalf.addEventListener("click", () => moveToPreset41("half", "Overlap (>=50%)"));
      if (btnFull) btnFull.addEventListener("click", () => moveToPreset41("full", "Full inside (100%)"));

      for (const btn of threshBtns) {
        btn.addEventListener("click", () => {
          activeThresh41 = btn.getAttribute("data-thresh") || "0";
          for (const b of threshBtns) b.classList.toggle("btn-primary", b === btn);
          evalHit41();
        });
      }

      // Initialize at Half overlap so the initial visual demonstrates live hitTest feedback immediately
      gsap.set(puck41, { x: computePresetX41("half"), y: 0 });
      drag41.update();
      evalHit41('Ready — drag the puck or click presets ("50%" threshold active)');
    }
  }

  // --------------------------------------------------------------------------
  // DEMO 42: TOGGLECLASS, ONCE, ONTOGGLE, ONSCRUBCOMPLETE & FLIP.KILLFLIPSOF (v3.12)
  // --------------------------------------------------------------------------
  let d42Tick = null;
  {
    const stat42 = document.getElementById("d42-stat");
    const readout42 = document.getElementById("d42-readout");
    const scrub42 = document.getElementById("d42-scrub");
    const scrollVal42 = document.getElementById("d42-scroll-val");
    const card42 = document.getElementById("d42-card");
    const cardState42 = document.getElementById("d42-card-state");
    const onceBadge42 = document.getElementById("d42-once-badge");
    const slotA42 = document.getElementById("d42-slot-a");
    const slotB42 = document.getElementById("d42-slot-b");
    const tile42 = document.getElementById("d42-tile");
    const b0 = document.getElementById("d42-scroll-0");
    const bMid = document.getElementById("d42-scroll-mid");
    const bEnd = document.getElementById("d42-scroll-end");
    const bRearm = document.getElementById("d42-rearm");
    const bFlipGo = document.getElementById("d42-flip-go");
    const bFlipKill = document.getElementById("d42-flip-kill");

    if (stat42 && readout42 && scrub42 && card42 && slotA42 && slotB42 && tile42) {
      createFullGsap(wasmMod, { maxTargets: 16, maxTweens: 16, maxTimelines: 4 }).then((d42Gsap) => {
        const virtWrap42 = {
          clientWidth: 800,
          clientHeight: 400,
          addEventListener() {},
          removeEventListener() {},
        };
        let virtY42 = 0;
        let toggles42 = 0;
        let scrubCompletes42 = 0;
        let onceState42 = "armed";
        let killedFlips42 = 0;
        let flipRunning42 = false;
        let stOnce42 = null;

        d42Gsap.scrollTrigger.scrollerProxy(virtWrap42, {
          scrollTop(val) {
            if (arguments.length) virtY42 = val;
            return virtY42;
          },
          getBoundingClientRect: () => ({ top: 0, left: 0, width: 800, height: 400 }),
          scrollHeight: () => 1400,
        });

        const scrubObj42 = { p: 0 };
        const scrubTw42 = d42Gsap.to(scrubObj42, { p: 1, duration: 1, ease: "none", paused: true });

        const render42 = (note) => {
          const hasCls = card42.classList.contains("is-active") && card42.classList.contains("highlight");
          if (scrollVal42) scrollVal42.textContent = `${Math.round(virtY42)}px`;
          scrub42.value = String(Math.round(virtY42));
          if (cardState42) {
            cardState42.textContent = hasCls
              ? `ACTIVE (.is-active.highlight · scrub=${Math.round(scrubTw42.progress() * 100)}%)`
              : `Inactive (scrub=${Math.round(scrubTw42.progress() * 100)}%)`;
          }
          if (onceBadge42) onceBadge42.textContent = `once: ${onceState42}`;
          readout42.textContent =
            `toggleClass=${hasCls} · toggles=${toggles42} · scrubCompletes=${scrubCompletes42} · once=${onceState42} · flipRunning=${flipRunning42} · killedFlips=${killedFlips42}`;
          if (note) stat42.textContent = note;
        };

        const stMain42 = d42Gsap.scrollTrigger.create({
          scroller: virtWrap42,
          start: 200,
          end: 700,
          scrub: 0.12,
          animation: scrubTw42,
          toggleClass: { targets: card42, className: "is-active highlight" },
          onToggle: () => { toggles42++; render42(); },
          onScrubComplete: () => { scrubCompletes42++; render42("onScrubComplete fired (smooth scrub settled)"); },
        });

        const armOnce42 = () => {
          if (stOnce42) { stOnce42.kill(); stOnce42 = null; }
          onceState42 = "armed";
          stOnce42 = d42Gsap.scrollTrigger.create({
            scroller: virtWrap42,
            start: 200,
            end: 700,
            once: true,
            onEnter: () => { onceState42 = "active"; render42(); },
            onLeave: () => { onceState42 = "fired+killed"; render42("once: true completed & auto-killed"); },
          });
        };
        armOnce42();

        const setScroll42 = (y, note) => {
          virtY42 = y;
          stMain42.scroll(y);
          render42(note);
        };

        let lastScrubP42 = -1;
        d42Tick = (dt) => {
          d42Gsap.scrollTrigger.update(virtY42, dt);
          const curP = scrubTw42.progress();
          if (Math.abs(curP - lastScrubP42) > 1e-5) {
            lastScrubP42 = curP;
            const hasCls = card42.classList.contains("is-active") && card42.classList.contains("highlight");
            if (cardState42) {
              cardState42.textContent = hasCls
                ? `ACTIVE (.is-active.highlight · scrub=${Math.round(curP * 100)}%)`
                : `Inactive (scrub=${Math.round(curP * 100)}%)`;
            }
          }
        };

        if (b0) b0.addEventListener("click", () => setScroll42(0, "Scrolled to 0px (toggleClass removed)"));
        if (bMid) bMid.addEventListener("click", () => setScroll42(450, "Scrolled to 450px (toggleClass active, smooth scrubbing)"));
        if (bEnd) bEnd.addEventListener("click", () => setScroll42(900, "Scrolled to 900px (past end -> once auto-killed)"));
        if (bRearm) {
          bRearm.addEventListener("click", () => {
            setScroll42(0);
            armOnce42();
            render42("Re-armed once: true trigger at scroll 0px");
          });
        }
        scrub42.addEventListener("input", () => setScroll42(Number(scrub42.value)));

        if (bFlipGo) {
          bFlipGo.addEventListener("click", () => {
            if (flipRunning42) gsap.flip.killFlipsOf(tile42, true);
            const st = gsap.flip.getState(tile42);
            const targetSlot = tile42.parentNode === slotA42 ? slotB42 : slotA42;
            targetSlot.appendChild(tile42);
            flipRunning42 = true;
            gsap.flip.from(st, {
              duration: 1.8,
              ease: "power2.inOut",
              onComplete: () => {
                flipRunning42 = false;
                render42("Flip completed cleanly");
              },
            });
            render42("Flip.from() running (1.8s) — click Flip.killFlipsOf(tile) to interrupt!");
          });
        }
        if (bFlipKill) {
          bFlipKill.addEventListener("click", () => {
            const wasRunning = flipRunning42;
            gsap.flip.killFlipsOf(tile42, true);
            flipRunning42 = false;
            if (wasRunning) {
              killedFlips42++;
              render42("Flip.killFlipsOf(tile, true) completed & cleared active Flip");
            } else {
              render42("No active Flip running on tile (no-op)");
            }
          });
        }

        render42("Ready — scrub or click presets & Flip buttons");
      }).catch(() => {
        stat42.textContent = "Demo 42 initialization failed";
      });
    }
  }

  // --------------------------------------------------------------------------
  // MASTER 60 FPS WASM LOOP
  // --------------------------------------------------------------------------
  let lastTs = performance.now();
  function frame(now) {
    const dt = Math.min((now - lastTs) / 1000, 0.05);
    lastTs = now;

    const t0 = performance.now();
    gsap.tick(dt);
    const tickMs = performance.now() - t0;

    // Demo 2 ease dot & puck
    d2Elapsed = (d2Elapsed + dt) % (D2_DUR * 2);
    const pNorm = d2Elapsed <= D2_DUR ? d2Elapsed / D2_DUR : (D2_DUR * 2 - d2Elapsed) / D2_DUR;
    d2Dot.setAttribute("cx", (16 + pNorm * 228).toFixed(1));
    d2Dot.setAttribute("cy", (98 - d2Driver.x * 76).toFixed(1));
    const maxTravel = Math.max(20, d2Track.clientWidth - 60);
    d2Puck.style.transform = `translateX(${(d2Driver.x * maxTravel).toFixed(1)}px) rotate(${(d2Driver.x * 180).toFixed(1)}deg)`;

    // Demo 3 timeline progress readout
    const tp = d3Tl.progress();
    d3Scrub.value = tp.toFixed(3);
    d3Stat.textContent = `progress: ${tp.toFixed(2)}`;

    // Demo 5 — 50,000-Target Zero-Copy WASM SIMD128 Pixel Buffer Renderer
    const d5Time = now * 0.0007;
    const gx = grp.x;
    const gz = grp.z;
    pix32.fill(BG_COL);
    const cx = W5 * 0.5;
    const cy = H5 * 0.5;
    const cosT = Math.cos(d5Time);
    const sinT = Math.sin(d5Time);
    for (let i = 0; i < activeN; i++) {
      let sx, sy;
      if (d5Mode === "vortex") {
        const u = baseU[i] + gz[i] * 0.35;
        const v = baseV[i] + d5Time * 1.4;
        const R = 175 + gx[i] * 55;
        const r = 52 + gx[i] * 22;
        const tx = (R + r * Math.cos(v)) * Math.cos(u);
        const ty = r * Math.sin(v);
        const tz = (R + r * Math.cos(v)) * Math.sin(u);
        const rx = tx * cosT - tz * sinT;
        const rz = tx * sinT + tz * cosT;
        const persp = 440 / (440 + rz + 190);
        sx = (cx + rx * persp) | 0;
        sy = (cy + ty * persp * 1.35) | 0;
      } else {
        const col = i % 250;
        const row = (i / 250) | 0;
        const nx = (col / 249) * 2 - 1;
        const ny = (row / 199) * 2 - 1;
        const wave = gx[i];
        const rad = Math.hypot(nx, ny);
        const expand = d5Mode === "random" ? (0.4 + wave * 0.65) : (0.55 + wave * 0.42);
        const swirl = d5Mode === "edges" ? (1 - wave) * 0.8 : wave * 0.45 * Math.sin(rad * 6 - d5Time * 2);
        sx = (cx + (nx * Math.cos(swirl) - ny * Math.sin(swirl)) * (W5 * 0.44 * expand)) | 0;
        sy = (cy + (nx * Math.sin(swirl) + ny * Math.cos(swirl)) * (H5 * 0.42 * expand)) | 0;
      }
      if (sx >= 0 && sx < W5 && sy >= 0 && sy < H5) {
        pix32[sy * W5 + sx] = (i & 7) === 0 ? COL_WHITE : ((i & 1) ? COL_EMERALD : COL_CYAN);
      }
    }
    d5Ctx.putImageData(imgData, 0, 0);
    d5Stat.textContent = `${tickMs.toFixed(2)} ms/tick · ${activeN.toLocaleString()} WASM targets (${wasmMode})`;

    // Demo 9 MotionPath rocket
    d9RocketEl.setAttribute(
      "transform",
      `translate(${d9Obj.x.toFixed(1)},${d9Obj.y.toFixed(1)}) rotate(${d9Obj.rotation.toFixed(1)})`
    );
    d9Stat.textContent = `x:${d9Obj.x.toFixed(0)} y:${d9Obj.y.toFixed(0)} rot:${d9Obj.rotation.toFixed(0)}°`;

    // Demo 20 Interactive Bezier MotionPath craft
    if (d20CraftEl) {
      d20CraftEl.setAttribute(
        "transform",
        `translate(${d20Obj.x.toFixed(1)},${d20Obj.y.toFixed(1)}) rotate(${d20Obj.rotation.toFixed(1)})`
      );
    }

    // Demo 10 Physics2D Canvas (+ optional Continuous Fountain)
    const fountainEl = document.getElementById("d10-fountain");
    if (fountainEl && fountainEl.checked && Math.random() < 0.35) {
      fireWasmPhysicsBurst(410 + (Math.random() - 0.5) * 180, 185);
    }
    d10Ctx.fillStyle = "rgba(15, 15, 15, 0.35)";
    d10Ctx.fillRect(0, 0, d10Canvas.width, d10Canvas.height);
    for (const p of physPool) {
      if (!p.alive || p.opacity <= 0.01) continue;
      d10Ctx.globalAlpha = Math.max(0, Math.min(1, p.opacity));
      d10Ctx.fillStyle = p.color;
      d10Ctx.beginPath();
      d10Ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      d10Ctx.fill();
    }
    d10Ctx.globalAlpha = 1;

    // Demo 28 live Tween & Timeline state inspector readout
    if (d28Master && d28Readout) {
      d28Readout.textContent =
        `isActive()=${d28Master.isActive()} · paused()=${d28Master.paused()} · reversed()=${d28Master.reversed()} · time()=${d28Master.time().toFixed(2)}s / ${d28Master.duration().toFixed(2)}s · progress()=${d28Master.progress().toFixed(2)}`;
    }

    // Demo 30 live label transport & WASM tw.ratio readout
    if (d30Tl && d30RatioTw && d30Readout) {
      const p30 = d30Tl.progress();
      d30RatioTw.progress(p30);
      const r30 = d30RatioTw.ratio;
      if (d30RatioFill) d30RatioFill.style.width = `${Math.max(0, Math.min(100, r30 * 80)).toFixed(1)}%`;
      if (d30SetDotX) d30SetDotX(Math.max(0, Math.min(194, r30 * 160)));
      d30Readout.textContent =
        `currentLabel()="${d30Tl.currentLabel() || "none"}" · time()=${d30Tl.time().toFixed(2)}s · tw.ratio(back.out)=${r30.toFixed(3)} · tw.vars.ease="${d30RatioTw.vars.ease}"`;
    }

    // Demo 37 live delayedCall countdown bar
    if (d37Dc && d37BarFill && d37Readout && d37Fn && gsap.isTweening(d37Fn)) {
      const p37 = Math.max(0, Math.min(1, d37Dc.progress()));
      d37BarFill.style.width = `${(p37 * 100).toFixed(1)}%`;
      d37Readout.textContent =
        `gestures=${d37Gestures} · delayedCall(isTweening=true, p=${p37.toFixed(2)}, fires=${d37Fires}) · shadowDots=${d37ShadowCount}`;
    }

    // Demo 42 smooth scrub tick
    if (d42Tick) d42Tick(dt);

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
