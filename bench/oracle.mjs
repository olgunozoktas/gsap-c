// Strict Per-Target, Per-Channel Verification Oracle & Statistical Helpers
// Replaces legacy sum-based checks that can hide canceling +1 / -1 errors.

export const DEFAULT_TOLERANCES = Object.freeze({
    x: { atol: 1e-6, rtol: 1e-6 },
    y: { atol: 1e-6, rtol: 1e-6 },
    z: { atol: 1e-6, rtol: 1e-6 },
    scaleX: { atol: 1e-6, rtol: 1e-6 },
    scaleY: { atol: 1e-6, rtol: 1e-6 },
    rotation: { atol: 1e-5, rtol: 1e-6 },
    opacity: { atol: 1e-6, rtol: 1e-6 },
    elastic: { atol: 1e-4, rtol: 1e-5 },
});

/**
 * Compare every target across a single numeric channel using:
 *   abs(a - b) <= atol + rtol * max(abs(a), abs(b))
 * Rejects any unexpected non-finite value (NaN, +/-Infinity).
 */
export function verifyChannelParity(refArr, candArr, {
    label = "channel",
    channel = "x",
    seed = 0,
    frame = 0,
    time = 0,
    atol = 1e-6,
    rtol = 1e-6,
    length = undefined,
} = {}) {
    const n = length !== undefined ? length : Math.min(refArr.length, candArr.length);
    if (length === undefined && refArr.length !== candArr.length) {
        return {
            ok: false,
            label,
            channel,
            reason: `Length mismatch: expected ${refArr.length}, got ${candArr.length}`,
            firstFailure: { seed, frame, time, target: -1, channel, expected: refArr.length, actual: candArr.length },
            maxAbsErr: Infinity,
            maxRelErr: Infinity,
            checked: 0,
        };
    }

    let maxAbsErr = 0;
    let maxRelErr = 0;
    let firstFailure = null;
    let failCount = 0;

    for (let i = 0; i < n; i++) {
        const a = refArr[i];
        const b = candArr[i];
        if (!Number.isFinite(a) || !Number.isFinite(b)) {
            failCount++;
            if (!firstFailure) {
                firstFailure = {
                    seed, frame, time, target: i, channel,
                    expected: a, actual: b,
                    absErr: Infinity, relErr: Infinity,
                    reason: "Non-finite value encountered",
                };
            }
            maxAbsErr = Infinity;
            maxRelErr = Infinity;
            continue;
        }
        const absErr = Math.abs(a - b);
        const scale = Math.max(Math.abs(a), Math.abs(b));
        const relErr = scale > 0 ? absErr / scale : absErr;
        if (absErr > maxAbsErr) maxAbsErr = absErr;
        if (relErr > maxRelErr) maxRelErr = relErr;

        const limit = atol + rtol * scale;
        if (absErr > limit) {
            failCount++;
            if (!firstFailure) {
                firstFailure = {
                    seed, frame, time, target: i, channel,
                    expected: a, actual: b,
                    absErr, relErr, limit,
                    reason: `Exceeded tolerance (${absErr.toExponential(3)} > ${limit.toExponential(3)})`,
                };
            }
        }
    }

    return {
        ok: failCount === 0,
        label,
        channel,
        checked: n,
        failCount,
        firstFailure,
        maxAbsErr,
        maxRelErr,
    };
}

/**
 * Extract numeric channel values from an array of JS objects into a Float64Array.
 */
export function extractObjectChannel(objs, prop, fallback = 0) {
    const out = new Float64Array(objs.length);
    for (let i = 0; i < objs.length; i++) {
        const v = objs[i][prop];
        out[i] = v === undefined ? fallback : v;
    }
    return out;
}

/**
 * Verify ordered callback traces between reference and candidate runs.
 */
export function verifyCallbackTrace(refTrace, candTrace, { atol = 1e-5, rtol = 1e-5 } = {}) {
    if (refTrace.length !== candTrace.length) {
        return {
            ok: false,
            reason: `Trace length mismatch: expected ${refTrace.length}, got ${candTrace.length}`,
            firstMismatchIndex: Math.min(refTrace.length, candTrace.length),
            expected: refTrace,
            actual: candTrace,
        };
    }
    for (let i = 0; i < refTrace.length; i++) {
        const a = refTrace[i];
        const b = candTrace[i];
        if (a.event !== b.event || a.target !== b.target || a.iteration !== b.iteration) {
            return {
                ok: false,
                reason: `Event mismatch at #${i}: expected ${JSON.stringify(a)}, got ${JSON.stringify(b)}`,
                firstMismatchIndex: i,
                expected: a,
                actual: b,
            };
        }
        if (a.state !== undefined && b.state !== undefined) {
            const err = Math.abs(a.state - b.state);
            const lim = atol + rtol * Math.max(Math.abs(a.state), Math.abs(b.state));
            if (!Number.isFinite(a.state) || !Number.isFinite(b.state) || err > lim) {
                return {
                    ok: false,
                    reason: `Callback state mismatch at #${i}: expected ${a.state}, got ${b.state}`,
                    firstMismatchIndex: i,
                    expected: a,
                    actual: b,
                };
            }
        }
    }
    return { ok: true, count: refTrace.length };
}

/**
 * Deterministic PRNG (Mulberry32) for seeded frame selection & test workloads.
 */
export function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * Compute P50, P95, P99, mean, stddev, and 95% confidence interval (t-approx 1.96 for N>=20).
 */
export function summarizeSamples(samples) {
    if (!samples.length) return { n: 0, mean: 0, p50: 0, p95: 0, p99: 0, min: 0, max: 0, ci95: 0 };
    const sorted = [...samples].sort((a, b) => a - b);
    const n = sorted.length;
    const mean = sorted.reduce((acc, v) => acc + v, 0) / n;
    let variance = 0;
    for (const v of sorted) variance += (v - mean) * (v - mean);
    const std = n > 1 ? Math.sqrt(variance / (n - 1)) : 0;
    // Exact two-sided 95% Student-t critical values for df = n - 1 (df = 1..29), 1.96 for df >= 30
    const T_CRIT_95 = [
        0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262,
        2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093,
        2.086, 2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045,
    ];
    const df = n - 1;
    const tCrit = df <= 0 ? 0 : (df < T_CRIT_95.length ? T_CRIT_95[df] : 1.96);
    const ci95 = n > 1 ? tCrit * (std / Math.sqrt(n)) : 0;
    const pct = (p) => {
        const idx = Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1));
        return sorted[idx];
    };
    return {
        n,
        mean,
        std,
        ci95,
        min: sorted[0],
        p50: pct(0.50),
        p95: pct(0.95),
        p99: pct(0.99),
        max: sorted[n - 1],
    };
}

/**
 * Assert an oracle result or exit non-zero with complete diagnostic output.
 */
export function assertOracle(res) {
    if (!res.ok) {
        console.error("ORACLE VERIFICATION FAILURE:", JSON.stringify(res, null, 2));
        process.exit(1);
    }
    return res;
}
