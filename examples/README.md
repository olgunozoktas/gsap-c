# GSAP-C Examples

Runnable examples using the real `dist/gsap-simd.wasm` + `js/all.js` engine.

## Node.js Examples (Run Directly)

```bash
node examples/01-basic-tweens-and-eases.mjs
node examples/02-timeline-choreography.mjs
node examples/03-bulk-soa-2d-stagger.mjs
node examples/04-morphsvg-and-motionpath.mjs
node examples/05-scrolltrigger-and-text.mjs
node examples/06-code-plugin.mjs
```

| File | Topics Covered |
| :--- | :--- |
| `01-basic-tweens-and-eases.mjs` | `gsap.to()`, function values, `repeat`/`yoyo`, `overwrite: "auto"`, `CustomEase`, `CustomBounce`, `CustomWiggle`, `ExpoScaleEase` |
| `02-timeline-choreography.mjs` | `gsap.timeline()`, labels, position syntax (`<0.15`, `-=0.2`), `call()`, `reverse()`, `seek()`, `registerEffect({ extendTimeline: true })`, `gsap.context().revert()` |
| `03-bulk-soa-2d-stagger.mjs` | Zero-copy `TargetGroup` SoA engine driving **20,000 targets** on a `100×200` 2D grid with `elastic.out` + Euclidean center stagger |
| `04-morphsvg-and-motionpath.mjs` | `MorphSVGPlugin` (`autoAlign` + C/WASM `toPathString()`), `DrawSVGPlugin`, `MotionPath` uniform-speed LUT + `autoRotate`, `Physics2D`, `InertiaPlugin` |
| `05-scrolltrigger-and-text.mjs` | `ScrollTrigger` (scrub + zone callbacks), `ScrambleTextPlugin`, `TextPlugin`, `gsap.utils` (`pipe`, `clamp`, `mapRange`, `snap`, `wrap`, `interpolate`) |
| `06-code-plugin.mjs` | `CodePlugin` zero-`innerHTML` O(N) syntax tokenizer (`js`/`c`/`bash`/`json`), animated `reveal()` (`chars`/`lines`), and `focusLines()` |

## Browser Demo (Real WASM SIMD128)

Serve the repository root with any static file server (needed for ES modules + WASM fetch) and open `examples/browser-demo.html`:

```bash
python3 -m http.server 8080
# Open http://localhost:8080/examples/browser-demo.html
```
