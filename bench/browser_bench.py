#!/usr/bin/env python3
"""
GSAP-C Real Headless Chromium (Google Chrome) DOM Responsiveness Benchmark (Section 5 P0)
Measures Official GSAP 3.15.1 vs GSAP-C SIMD128 + DOMBatcher on real visible DOM elements:
  - Element counts: 1, 10, 100, 1000
  - Modes: compositor (transform + opacity) vs layout (width + height)
  - Verifies zero console errors on examples/migration-dashboard.html & examples/compare-gsap.html
  - Reports P50, P95, P99 main-thread animation time and speedup honestly labeled as Headless Chromium.
"""
import functools
import http.server
import json
import os
import socketserver
import threading
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT_PATH = os.path.join(ROOT, "reports", "browser_bench.json")


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # Enable crossOriginIsolated for microsecond performance.now() resolution
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

    def log_message(self, format, *args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=ROOT)
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


def med_of(vals):
    s = sorted(vals)
    return s[len(s) // 2]


def main():
    httpd, port = start_server()
    base = f"http://127.0.0.1:{port}"
    results = {"environment": "Headless Google Chrome (Linux x86_64, Playwright, COOP/COEP)", "cases": [], "smoke": {}}

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True, args=["--no-sandbox"])
            context = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
            page = context.new_page()

            # 1. Smoke test migration-dashboard.html (both GSAP-C and Official GSAP toggle!)
            dash_errors = []
            page.on("pageerror", lambda e: dash_errors.append(str(e)))
            page.goto(f"{base}/examples/migration-dashboard.html", wait_until="networkidle")
            page.wait_for_timeout(300)
            badge_c = page.locator("#engineBadge").text_content()
            page.click("#btnOfficial")
            page.wait_for_timeout(300)
            badge_off = page.locator("#engineBadge").text_content()
            results["smoke"]["migrationDashboard"] = {
                "gsapCBadge": badge_c,
                "officialBadge": badge_off,
                "pageErrors": dash_errors,
            }

            # 2. Real DOM responsiveness matrix on compare-gsap.html (uniform compositor, staggered heterogeneous, layout)
            cmp_errors = []
            page2 = context.new_page()
            page2.on("pageerror", lambda e: cmp_errors.append(str(e)))
            page2.goto(f"{base}/examples/compare-gsap.html", wait_until="networkidle")
            page2.wait_for_function("() => window.__COMPARE_RESULT__ != null")

            for mode in ["compositor", "staggered", "layout", "complex_css"]:
                for count in [1, 10, 100, 1000]:
                    runs = []
                    for _ in range(5):
                        res = page2.evaluate(
                            """async ({count, mode}) => {
                                const selC = document.getElementById("selCount");
                                if (![...selC.options].some(o => Number(o.value) === count)) {
                                    const opt = document.createElement("option");
                                    opt.value = String(count); opt.textContent = String(count);
                                    selC.appendChild(opt);
                                }
                                selC.value = String(count);
                                document.getElementById("selMode").value = mode;
                                window.__COMPARE_RESULT__ = null;
                                document.getElementById("btnRun").click();
                                while (!window.__COMPARE_RESULT__) await new Promise(r => setTimeout(r, 10));
                                return window.__COMPARE_RESULT__;
                            }""",
                            {"count": count, "mode": mode},
                        )
                        runs.append(res)
                    # Independent per-engine medians (never bias pairing by sorting on one engine!)
                    p50A = med_of([r["p50A"] for r in runs])
                    p95A = med_of([r["p95A"] for r in runs])
                    p99A = med_of([r["p99A"] for r in runs])
                    f1A = med_of([r["f1A"] for r in runs])
                    stP50A = med_of([r["steadyP50A"] for r in runs])
                    totA = med_of([r["totalA"] for r in runs])

                    p50B = med_of([r["p50B"] for r in runs])
                    p95B = med_of([r["p95B"] for r in runs])
                    p99B = med_of([r["p99B"] for r in runs])
                    f1B = med_of([r["f1B"] for r in runs])
                    stP50B = med_of([r["steadyP50B"] for r in runs])
                    totB = med_of([r["totalB"] for r in runs])

                    parity = "PASS" if all(r["parity"] == "PASS" for r in runs) else runs[0]["parity"]
                    p95_red = (1.0 - p95B / p95A) * 100.0 if p95A > 0 else 0.0
                    speedup = (totA / totB) if totB > 0 else 0.0
                    row = {
                        "mode": mode,
                        "count": count,
                        "crossOriginIsolated": runs[0].get("crossOriginIsolated", False),
                        "officialF1Ms": f1A,
                        "officialSteadyP50Ms": stP50A,
                        "officialP50Ms": p50A,
                        "officialP95Ms": p95A,
                        "officialP99Ms": p99A,
                        "officialTotalMs": totA,
                        "gsapCF1Ms": f1B,
                        "gsapCSteadyP50Ms": stP50B,
                        "gsapCP50Ms": p50B,
                        "gsapCP95Ms": p95B,
                        "gsapCP99Ms": p99B,
                        "gsapCTotalMs": totB,
                        "p95ReductionPct": p95_red,
                        "totalSpeedup": speedup,
                        "parity": parity,
                    }
                    results["cases"].append(row)
                    print(
                        f"  DOM {mode:10s} {count:4d} els | "
                        f"GSAP P95={p95A:.3f}ms P99={p99A:.3f}ms (F1={f1A:.2f}, tot={totA:.2f}ms) | "
                        f"GSAP-C P95={p95B:.3f}ms P99={p99B:.3f}ms (F1={f1B:.2f}, tot={totB:.2f}ms) | "
                        f"total={speedup:.2f}x | {parity}"
                    )

            results["smoke"]["comparePageErrors"] = cmp_errors
            browser.close()
    finally:
        httpd.shutdown()

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)
    print(f"\nMigration dashboard smoke: C='{results['smoke']['migrationDashboard']['gsapCBadge']}' | Off='{results['smoke']['migrationDashboard']['officialBadge']}' | errs={len(dash_errors)}")
    print(f"Saved real Chromium benchmark to {OUT_PATH}")
    if dash_errors or cmp_errors:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
