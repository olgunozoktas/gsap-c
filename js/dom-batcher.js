// Zero-thrash batched DOM style writer reading directly from WASM SoA Float64Array channels.
// Optimizations & Parity:
// - Caches element.style directly (avoids repeated .style property lookup)
// - Tracks cumulative transform mask per element (never clobbers prior rotate/scale across tweens)
// - Distinguishes style.color vs style.backgroundColor cleanly
// - Guards against detached WASM ArrayBuffer views after memory.grow
// - Uses 4-decimal rounding + single template literals for hottest 2D transform masks

import { clampRgbByte, boundedFlushCount } from "./gsap-verified.js";

export const TRANSFORM_MASK = 0x03FF; // bits 0..9
export const OPACITY_MASK   = 1 << 10;
export const WIDTH_MASK     = 1 << 11;
export const HEIGHT_MASK    = 1 << 12;
export const COLOR_MASK     = (1 << 13) | (1 << 14) | (1 << 15);

const r4 = (v) => (Number.isFinite(v) ? (Math.abs(v) > 1e12 ? Math.sign(v) * 1e12 : Math.round(v * 1e4) / 1e4) : 0);

export class DOMBatcher {
    constructor(maxTargets) {
        this.maxTargets = maxTargets;
        this.elements = new Array(maxTargets);
        this.styles = new Array(maxTargets);
        this.touchedMask = new Uint16Array(maxTargets);
        this.colorProp = new Uint8Array(maxTargets); // 0 = backgroundColor, 1 = color
        this.xPct = new Float64Array(maxTargets);
        this.yPct = new Float64Array(maxTargets);
        this.hasPct = new Uint8Array(maxTargets);
        this.xUnitStr = null;
        this.yUnitStr = null;
        this.count = 0;
        this._cachedChannels = null;
        this._cachedBuf = null;
        this._ch = null;
    }

    register(tid, element) {
        if (!element || tid < 0 || tid >= this.maxTargets) return;
        if (!this.elements[tid]) this.count++;
        this.elements[tid] = element;
        this.styles[tid] = element.style;
        this.touchedMask[tid] = 0;
        this.colorProp[tid] = 0;
        this.hasPct[tid] = 0;
        this.xPct[tid] = 0;
        this.yPct[tid] = 0;
        if (this.xUnitStr) this.xUnitStr.delete(tid);
        if (this.yUnitStr) this.yUnitStr.delete(tid);
    }

    setPercent(tid, isY, val) {
        if (tid < 0 || tid >= this.maxTargets) return;
        this.hasPct[tid] = 1;
        if (isY) this.yPct[tid] = val;
        else this.xPct[tid] = val;
        this.flushSingleTransform(tid);
    }

    setUnitTranslate(tid, isY, cssStr) {
        if (tid < 0 || tid >= this.maxTargets) return;
        this.hasPct[tid] = 1;
        if (isY) {
            if (!this.yUnitStr) this.yUnitStr = new Map();
            this.yUnitStr.set(tid, cssStr);
        } else {
            if (!this.xUnitStr) this.xUnitStr = new Map();
            this.xUnitStr.set(tid, cssStr);
        }
        this.flushSingleTransform(tid);
    }

    _buildPrefix(tid) {
        const xu = this.xUnitStr ? this.xUnitStr.get(tid) : undefined;
        const yu = this.yUnitStr ? this.yUnitStr.get(tid) : undefined;
        let pre = "";
        if (this.xPct[tid] !== 0 || this.yPct[tid] !== 0) {
            pre += `translate(${r4(this.xPct[tid])}%,${r4(this.yPct[tid])}%) `;
        }
        if (xu !== undefined || yu !== undefined) {
            pre += `translate(${xu ?? "0px"},${yu ?? "0px"}) `;
        }
        return pre;
    }

    flushSingleTransform(tid) {
        const style = this.styles[tid];
        if (!style) return;
        const ch = this._ch;
        const tfMask = this.touchedMask[tid] & TRANSFORM_MASK;
        const pre = this.hasPct[tid] ? this._buildPrefix(tid) : "";
        if (!ch || tfMask === 0) {
            style.transform = pre ? pre.trim() : "";
            return;
        }
        let tf = `${pre}translate3d(${r4(ch[0][tid])}px,${r4(ch[1][tid])}px,${r4(ch[2][tid])}px)`;
        if (tfMask & 0x0020) tf += ` rotate(${r4(ch[5][tid])}deg)`;
        if (tfMask & 0x0080) tf += ` rotateY(${r4(ch[7][tid])}deg)`;
        if (tfMask & 0x0040) tf += ` rotateX(${r4(ch[6][tid])}deg)`;
        if (tfMask & 0x0300) tf += ` skew(${r4(ch[8][tid])}deg,${r4(ch[9][tid])}deg)`;
        if (tfMask & 0x0018) tf += ` scale(${r4(ch[3][tid])},${r4(ch[4][tid])})`;
        style.transform = tf;
    }

    setColorProp(tid, isTextColor) {
        if (tid < this.maxTargets) {
            this.colorProp[tid] = isTextColor ? 1 : 0;
        }
    }

    unregister(tid) {
        if (this.elements[tid]) {
            this.elements[tid] = undefined;
            this.styles[tid] = undefined;
            this.touchedMask[tid] = 0;
            this.hasPct[tid] = 0;
            this.xPct[tid] = 0;
            this.yPct[tid] = 0;
            if (this.xUnitStr) this.xUnitStr.delete(tid);
            if (this.yUnitStr) this.yUnitStr.delete(tid);
            this.count--;
        }
    }

    _ensureCache(channels, maxTargets) {
        if (!channels || !channels.buffer || channels.buffer.byteLength === 0) {
            this._cachedChannels = null;
            this._cachedBuf = null;
            this._ch = null;
            return null;
        }
        if (this._cachedChannels === channels && this._cachedBuf === channels.buffer) {
            return this._ch;
        }
        this._cachedChannels = channels;
        this._cachedBuf = channels.buffer;
        this._ch = [
            channels.subarray(0 * maxTargets, 1 * maxTargets),
            channels.subarray(1 * maxTargets, 2 * maxTargets),
            channels.subarray(2 * maxTargets, 3 * maxTargets),
            channels.subarray(3 * maxTargets, 4 * maxTargets),
            channels.subarray(4 * maxTargets, 5 * maxTargets),
            channels.subarray(5 * maxTargets, 6 * maxTargets),
            channels.subarray(6 * maxTargets, 7 * maxTargets),
            channels.subarray(7 * maxTargets, 8 * maxTargets),
            channels.subarray(8 * maxTargets, 9 * maxTargets),
            channels.subarray(9 * maxTargets, 10 * maxTargets),
            channels.subarray(10 * maxTargets, 11 * maxTargets),
            channels.subarray(11 * maxTargets, 12 * maxTargets),
            channels.subarray(12 * maxTargets, 13 * maxTargets),
            channels.subarray(13 * maxTargets, 14 * maxTargets),
            channels.subarray(14 * maxTargets, 15 * maxTargets),
            channels.subarray(15 * maxTargets, 16 * maxTargets),
        ];
        return this._ch;
    }

    /**
     * Flush all dirty DOM elements in a single write-only pass (zero forced layout reads).
     */
    flush(channels, maxTargets, dirtyList, dirtyMask, dirtyCount, isDenseMask = false) {
        if (this.count === 0 || dirtyCount === 0) return;

        const ch = this._ensureCache(channels, maxTargets);
        if (!ch) return;
        const chX   = ch[0], chY   = ch[1], chZ   = ch[2];
        const chSX  = ch[3], chSY  = ch[4], chRot = ch[5];
        const chRX  = ch[6], chRY  = ch[7], chSkX = ch[8], chSkY = ch[9];
        const chOp  = ch[10], chW  = ch[11], chH  = ch[12];
        const chR   = ch[13], chG  = ch[14], chB  = ch[15];

        const styles = this.styles;
        const touched = this.touchedMask;
        const cProp = this.colorProp;
        const hasPct = this.hasPct;
        const safeCount = Math.min(1000000, Math.max(0, dirtyCount | 0));
        const safeMax = Math.min(1000000, Math.max(0, maxTargets | 0));
        const limit = boundedFlushCount(safeCount, safeMax);

        let lastTfKind = -1;
        let lastX = NaN, lastY = NaN, lastRot = NaN, lastSX = NaN, lastSY = NaN;
        let lastTfStr = "";
        let lastOp = NaN, lastOpStr = "";

        for (let i = 0; i < limit; i++) {
            const tid = dirtyList[i];
            const style = styles[tid];
            if (!style) continue;

            const mask = isDenseMask ? dirtyMask[i] : dirtyMask[tid];

            if (mask & TRANSFORM_MASK) {
                const tfMask = (touched[tid] | mask) & TRANSFORM_MASK;
                touched[tid] = tfMask;

                if (hasPct[tid] === 0 && (tfMask & 0x03C4) === 0) {
                    const x = chX[tid], y = chY[tid];
                    if (tfMask === 0x0003 || tfMask === 0x0001 || tfMask === 0x0002) {
                        if (lastTfKind !== 1 || x !== lastX || y !== lastY) {
                            lastTfKind = 1; lastX = x; lastY = y;
                            lastTfStr = `translate3d(${r4(x)}px,${r4(y)}px,0px)`;
                        }
                        style.transform = lastTfStr;
                    } else if ((tfMask & 0x0018) === 0) {
                        const rot = chRot[tid];
                        if (lastTfKind !== 2 || x !== lastX || y !== lastY || rot !== lastRot) {
                            lastTfKind = 2; lastX = x; lastY = y; lastRot = rot;
                            lastTfStr = `translate3d(${r4(x)}px,${r4(y)}px,0px) rotate(${r4(rot)}deg)`;
                        }
                        style.transform = lastTfStr;
                    } else if ((tfMask & 0x0020) === 0) {
                        const sx = chSX[tid], sy = chSY[tid];
                        if (lastTfKind !== 3 || x !== lastX || y !== lastY || sx !== lastSX || sy !== lastSY) {
                            lastTfKind = 3; lastX = x; lastY = y; lastSX = sx; lastSY = sy;
                            lastTfStr = `translate3d(${r4(x)}px,${r4(y)}px,0px) scale(${r4(sx)},${r4(sy)})`;
                        }
                        style.transform = lastTfStr;
                    } else {
                        const rot = chRot[tid], sx = chSX[tid], sy = chSY[tid];
                        if (lastTfKind !== 4 || x !== lastX || y !== lastY || rot !== lastRot || sx !== lastSX || sy !== lastSY) {
                            lastTfKind = 4; lastX = x; lastY = y; lastRot = rot; lastSX = sx; lastSY = sy;
                            lastTfStr = `translate3d(${r4(x)}px,${r4(y)}px,0px) rotate(${r4(rot)}deg) scale(${r4(sx)},${r4(sy)})`;
                        }
                        style.transform = lastTfStr;
                    }
                } else {
                    // Rz * Ry * Rx order matches gsap_build_matrix3d & Official GSAP
                    const pre = hasPct[tid] ? this._buildPrefix(tid) : "";
                    let tf = `${pre}translate3d(${r4(chX[tid])}px,${r4(chY[tid])}px,${r4(chZ[tid])}px)`;
                    if (tfMask & 0x0020) tf += ` rotate(${r4(chRot[tid])}deg)`;
                    if (tfMask & 0x0080) tf += ` rotateY(${r4(chRY[tid])}deg)`;
                    if (tfMask & 0x0040) tf += ` rotateX(${r4(chRX[tid])}deg)`;
                    if (tfMask & 0x0300) tf += ` skew(${r4(chSkX[tid])}deg,${r4(chSkY[tid])}deg)`;
                    if (tfMask & 0x0018) tf += ` scale(${r4(chSX[tid])},${r4(chSY[tid])})`;
                    style.transform = tf;
                }
            }

            if (mask & OPACITY_MASK) {
                const op = chOp[tid];
                if (op !== lastOp) {
                    lastOp = op;
                    lastOpStr = String(r4(op));
                }
                style.opacity = lastOpStr;
            }
            if (mask & WIDTH_MASK) {
                style.width = `${Math.max(0, r4(chW[tid]))}px`;
            }
            if (mask & HEIGHT_MASK) {
                style.height = `${Math.max(0, r4(chH[tid]))}px`;
            }
            if (mask & COLOR_MASK) {
                const rawR = Number.isFinite(chR[tid]) ? Math.round(chR[tid]) : 0;
                const rawG = Number.isFinite(chG[tid]) ? Math.round(chG[tid]) : 0;
                const rawB = Number.isFinite(chB[tid]) ? Math.round(chB[tid]) : 0;
                const r = clampRgbByte(Math.min(100000, Math.max(0, rawR)));
                const g = clampRgbByte(Math.min(100000, Math.max(0, rawG)));
                const b = clampRgbByte(Math.min(100000, Math.max(0, rawB)));
                const rgb = `rgb(${r},${g},${b})`;
                if (cProp[tid] === 1) style.color = rgb;
                else style.backgroundColor = rgb;
            }
        }
    }
}
