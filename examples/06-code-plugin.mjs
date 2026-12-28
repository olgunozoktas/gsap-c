// Example 06: CodePlugin — Zero-innerHTML Syntax Tokenization & Animated Code Reveal
// Run: node examples/06-code-plugin.mjs

import { readFile } from "node:fs/promises";
import { createFullGsap, CodePlugin } from "../js/all.js";

const wasmBytes = await readFile(new URL("../dist/gsap-simd.wasm", import.meta.url));
const gsap = await createFullGsap(wasmBytes, { maxTargets: 128, maxTweens: 256 });

console.log("=== 06. CodePlugin — Safe Syntax Highlighting & Animated Code Reveal ===\n");

const sampleJs = `import { createFullGsap } from "./js/all.js";
const gsap = await createFullGsap("./dist/gsap-simd.wasm");
gsap.to(box, { x: 400, duration: 1.0, ease: "elastic.out" });`;

// 1. Deterministic O(N) tokenization (works identically in Node.js and browsers)
const lines = CodePlugin.tokenize(sampleJs, "js");
console.log(`[tokenize] ${lines.length} lines parsed:`);
lines.forEach((toks, idx) => {
    const summary = toks.filter((t) => t.type !== "plain" || t.value.trim()).map((t) => `${t.type}:${JSON.stringify(t.value)}`).join(" ");
    console.log(`  L${idx + 1}: ${summary}`);
});

// 2. Animated character-by-character reveal driven by GSAP-C WASM
const target = { textContent: "" };
gsap.code.reveal(target, sampleJs, { duration: 1.0, ease: "none" });

console.log("\n[CodePlugin.reveal progress]");
for (const t of [0.25, 0.5, 0.75, 1.0]) {
    gsap.tick(0.25);
    const preview = target.textContent.replace(/\n/g, " ↵ ");
    console.log(`  t=${t.toFixed(2)}s (${String(target.textContent.length).padStart(3)} chars) -> ${preview.slice(0, 72)}${preview.length > 72 ? "..." : ""}`);
}
