// Formally verified JavaScript arithmetic & bounds guards checked by AnTT Polyglot v1.5.0.

/**
 * Clamp RGB byte channel into [0, 255].
 * @antt nat: c
 * @antt requires: c >= 0 && c <= 100000
 * @antt ensures: result <= 255
 */
export function clampRgbByte(c) {
    return Math.min(c, 255);
}

/**
 * Bound DOM flush loop count by both dirtyCount and pool maxBatch.
 * @antt nat: dirtyCount, maxBatch
 * @antt requires: dirtyCount >= 0 && maxBatch >= 0 && dirtyCount <= 1000000 && maxBatch <= 1000000
 * @antt ensures: result <= dirtyCount
 * @antt ensures: result <= maxBatch
 */
export function boundedFlushCount(dirtyCount, maxBatch) {
    return Math.min(dirtyCount, maxBatch);
}

/**
 * Clamp requested pool capacity into [1, maxAllowed].
 * @antt nat: requested, maxAllowed
 * @antt requires: requested >= 0 && maxAllowed >= 1 && requested <= 1048575 && maxAllowed <= 1048575
 * @antt ensures: result >= 1
 * @antt ensures: result <= maxAllowed
 */
export function clampCapacity(requested, maxAllowed) {
    if (requested < 1) {
        return 1;
    }
    return Math.min(requested, maxAllowed);
}

/**
 * Verify 16-channel SoA index for standard 64K target pool.
 * @antt nat: propId, targetId
 * @antt requires: propId >= 0 && propId < 16 && targetId >= 0 && targetId < 65536
 * @antt ensures: result < 1048576
 */
export function channelIndex64k(propId, targetId) {
    return propId * 65536 + targetId;
}

/**
 * Verify C-string scratch buffer copy length never exceeds 4095 bytes (leaving NUL room).
 * @antt nat: len
 * @antt requires: len >= 0 && len <= 1000000
 * @antt ensures: result <= 4095
 */
export function boundedCStringLen(len) {
    return Math.min(len, 4095);
}

/**
 * Verify event ring buffer push stays within maxEvents.
 * @antt nat: evCount, maxEvents
 * @antt requires: evCount >= 0 && maxEvents >= 0 && evCount <= 1000000 && maxEvents <= 1000000
 * @antt ensures: result <= maxEvents
 */
export function boundedEventCount(evCount, maxEvents) {
    return Math.min(evCount, maxEvents);
}
