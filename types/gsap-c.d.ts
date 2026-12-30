// TypeScript Declarations for GSAP-C v2.6.0 (Strict Mode, Zero Dependencies)

export type EaseSpec =
    | "none" | "linear"
    | "power1" | "power1.in" | "power1.out" | "power1.inOut"
    | "power2" | "power2.in" | "power2.out" | "power2.inOut"
    | "power3" | "power3.in" | "power3.out" | "power3.inOut"
    | "power4" | "power4.in" | "power4.out" | "power4.inOut"
    | "sine" | "sine.in" | "sine.out" | "sine.inOut"
    | "expo" | "expo.in" | "expo.out" | "expo.inOut"
    | "circ" | "circ.in" | "circ.out" | "circ.inOut"
    | "back" | "back.in" | "back.out" | "back.inOut"
    | "elastic" | "elastic.in" | "elastic.out" | "elastic.inOut"
    | "bounce" | "bounce.in" | "bounce.out" | "bounce.inOut"
    | "steps" | "rough" | "slow" | "spring"
    | (string & {})
    | ((progress: number) => number);

export type OverwriteMode = boolean | "auto" | "none" | "all";

export interface StaggerConfig {
    each?: number;
    amount?: number;
    from?: "start" | "center" | "end" | "edges" | "random" | number;
    grid?: [number, number] | "auto";
    axis?: "x" | "y" | null;
    ease?: EaseSpec;
}

export interface TweenVars {
    x?: number | string | ((i: number, target: unknown, list: unknown[]) => number);
    y?: number | string | ((i: number, target: unknown, list: unknown[]) => number);
    z?: number | string | ((i: number, target: unknown, list: unknown[]) => number);
    scale?: number | string;
    scaleX?: number | string;
    scaleY?: number | string;
    rotation?: number | string;
    rotationX?: number | string;
    rotationY?: number | string;
    skewX?: number | string;
    skewY?: number | string;
    opacity?: number | string;
    width?: number | string;
    height?: number | string;
    color?: string;
    backgroundColor?: string;
    duration?: number;
    delay?: number;
    ease?: EaseSpec;
    repeat?: number;
    repeatDelay?: number;
    yoyo?: boolean;
    paused?: boolean;
    reversed?: boolean;
    immediateRender?: boolean;
    overwrite?: OverwriteMode;
    stagger?: number | StaggerConfig | ((index: number, target?: unknown, list?: unknown[]) => number);
    snap?: number;
    keyframes?: TweenVars[] | Record<string, unknown>;
    physics2D?: {
        velocity?: number;
        angle?: number;
        acceleration?: number;
        accelerationAngle?: number;
        gravity?: number;
        friction?: number;
    };
    motionPath?: number | { pathId: number; autoRotate?: boolean | number };
    morphSVG?: number;
    id?: string;
    scrollTrigger?: string | ScrollTriggerConfig;
    onStart?: () => void;
    onUpdate?: () => void;
    onRepeat?: () => void;
    onComplete?: () => void;
    onReverseComplete?: () => void;
    [prop: string]: unknown;
}

export interface TimelineVars {
    id?: string;
    delay?: number;
    repeat?: number;
    repeatDelay?: number;
    yoyo?: boolean;
    paused?: boolean;
    reversed?: boolean;
    defaults?: TweenVars;
    scrollTrigger?: string | ScrollTriggerConfig;
    onStart?: () => void;
    onUpdate?: () => void;
    onRepeat?: () => void;
    onComplete?: () => void;
    onReverseComplete?: () => void;
}

export interface GsapConfig {
    maxTargets?: number;
    maxTweens?: number;
    maxTimelines?: number;
    maxEvents?: number;
}

export interface TickOptions {
    syncObjects?: boolean;
    syncDOM?: boolean;
}

export interface TweenHandle {
    readonly vars: TweenVars;
    readonly ratio: number;
    targets(): unknown[];
    duration(): number;
    duration(value: number): this;
    totalDuration(): number;
    totalDuration(value: number): this;
    delay(): number;
    delay(value: number): this;
    repeat(): number;
    repeat(value: number): this;
    repeatDelay(): number;
    repeatDelay(value: number): this;
    yoyo(): boolean;
    yoyo(value: boolean): this;
    startTime(): number;
    startTime(value: number): this;
    endTime(includeRepeats?: boolean): number;
    isActive(): boolean;
    pause(): this;
    play(): this;
    resume(): this;
    reverse(): this;
    paused(): boolean;
    paused(value: boolean): this;
    reversed(): boolean;
    reversed(value: boolean): this;
    restart(): this;
    invalidate(): this;
    seek(time: number): this;
    time(): number;
    time(value: number): this;
    totalTime(): number;
    totalTime(value: number): this;
    progress(): number;
    progress(value: number): this;
    totalProgress(): number;
    totalProgress(value: number): this;
    iteration(): number;
    iteration(value: number): this;
    eventCallback(type: "onStart" | "onUpdate" | "onRepeat" | "onComplete" | "onReverseComplete"): ((...args: unknown[]) => void) | null;
    eventCallback(type: "onStart" | "onUpdate" | "onRepeat" | "onComplete" | "onReverseComplete", callback: ((...args: unknown[]) => void) | null, params?: unknown[]): this;
    then<TResult1 = TweenHandle, TResult2 = never>(
        onfulfilled?: ((value: TweenHandle) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ): Promise<TResult1 | TResult2>;
    timeScale(): number;
    timeScale(value: number): this;
    kill(): this;
    revert(): this;
    scrollTrigger?: ScrollTriggerHandle;
}

export interface TimelineHandle {
    readonly vars: TimelineVars;
    readonly labels: Record<string, number>;
    to(targets: unknown, vars: TweenVars, position?: number | string): this;
    from(targets: unknown, vars: TweenVars, position?: number | string): this;
    fromTo(targets: unknown, fromVars: TweenVars, toVars: TweenVars, position?: number | string): this;
    set(targets: unknown, vars: TweenVars, position?: number | string): this;
    addLabel(name: string, position?: number | string): this;
    removeLabel(name: string): this;
    getLabelsArray(nested?: boolean): { label: string; time: number }[];
    getNestedLabelTime(label: string): number | undefined;
    remove(child: TimelineHandle | TweenHandle | string): this;
    currentLabel(): string | undefined;
    currentLabel(value: string): this;
    nextLabel(afterTime?: number): string | undefined;
    previousLabel(beforeTime?: number): string | undefined;
    addPause(position?: number | string, callback?: (...args: unknown[]) => void, params?: unknown[]): this;
    add(
        child: TimelineHandle | TweenHandle | string | (() => void) | Array<TimelineHandle | TweenHandle | string | (() => void)>,
        position?: number | string
    ): this;
    call(fn: (...args: unknown[]) => void, params?: unknown[], position?: number | string): this;
    getById(id: string): TweenHandle | TimelineHandle | undefined;
    getTweensOf(target: unknown, nested?: boolean): TweenHandle[];
    time(): number;
    time(value: number): this;
    totalTime(): number;
    totalTime(value: number): this;
    recent(): TweenHandle | TimelineHandle | null;
    getChildren(): (TweenHandle | TimelineHandle)[];
    invalidate(): this;
    shiftChildren(amount: number, adjustLabels?: boolean, ignoreBeforeTime?: number): this;
    clear(clearLabels?: boolean): this;
    tweenTo(position: number | string, vars?: TweenVars): TweenHandle;
    tweenFromTo(fromPosition: number | string, toPosition: number | string, vars?: TweenVars): TweenHandle;
    isActive(): boolean;
    pause(atTime?: number | string): this;
    play(from?: number | string): this;
    resume(): this;
    reverse(from?: number | string): this;
    paused(): boolean;
    paused(value: boolean): this;
    reversed(): boolean;
    reversed(value: boolean): this;
    restart(): this;
    seek(time: number | string): this;
    progress(): number;
    progress(value: number): this;
    totalProgress(): number;
    totalProgress(value: number): this;
    iteration(): number;
    iteration(value: number): this;
    eventCallback(type: "onStart" | "onUpdate" | "onRepeat" | "onComplete" | "onReverseComplete"): ((...args: unknown[]) => void) | null;
    eventCallback(type: "onStart" | "onUpdate" | "onRepeat" | "onComplete" | "onReverseComplete", callback: ((...args: unknown[]) => void) | null, params?: unknown[]): this;
    then<TResult1 = TimelineHandle, TResult2 = never>(
        onfulfilled?: ((value: TimelineHandle) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
    ): Promise<TResult1 | TResult2>;
    duration(): number;
    duration(value: number): this;
    totalDuration(): number;
    totalDuration(value: number): this;
    delay(): number;
    delay(value: number): this;
    repeat(): number;
    repeat(value: number): this;
    repeatDelay(): number;
    repeatDelay(value: number): this;
    yoyo(): boolean;
    yoyo(value: boolean): this;
    startTime(): number;
    startTime(value: number): this;
    endTime(includeRepeats?: boolean): number;
    timeScale(): number;
    timeScale(value: number): this;
    kill(): this;
    revert(): this;
    scrollTrigger?: ScrollTriggerHandle;
}

export interface TargetGroup {
    readonly firstTarget: number;
    readonly count: number;
    readonly x: Float64Array;
    readonly y: Float64Array;
    readonly z: Float64Array;
    readonly scaleX: Float64Array;
    readonly scaleY: Float64Array;
    readonly rotation: Float64Array;
    readonly opacity: Float64Array;
    readonly colorR: Float64Array;
    readonly colorG: Float64Array;
    readonly colorB: Float64Array;
    to(vars: TweenVars): number;
}

export interface ScrollTriggerMarkersConfig {
    startColor?: string;
    endColor?: string;
    fontSize?: string;
    indent?: number;
}

export type ScrollTriggerSnapValue =
    | number
    | number[]
    | "labels"
    | "labelsDirectional"
    | ((value: number, self: ScrollTriggerHandle) => number);

export interface ScrollTriggerSnapConfig {
    snapTo: ScrollTriggerSnapValue;
    duration?: number;
    delay?: number;
    ease?: EaseSpec;
    directional?: boolean;
    onStart?: (self: ScrollTriggerHandle) => void;
    onComplete?: (self: ScrollTriggerHandle) => void;
}

export interface ScrollTriggerConfig {
    id?: string;
    trigger?: unknown;
    endTrigger?: unknown;
    scroller?: unknown;
    horizontal?: boolean;
    containerAnimation?: TweenHandle | TimelineHandle;
    container?: unknown;
    containerTravel?: number;
    animation?: TweenHandle | TimelineHandle;
    start?: number | string | (() => number | string);
    end?: number | string | (() => number | string);
    scrub?: boolean | number;
    snap?: ScrollTriggerSnapValue | ScrollTriggerSnapConfig;
    markers?: boolean | ScrollTriggerMarkersConfig;
    pin?: boolean | unknown;
    pinSpacing?: boolean;
    pinType?: "fixed" | "transform";
    pinReparent?: boolean;
    anticipatePin?: number;
    toggleClass?: string | { targets?: unknown; className: string };
    once?: boolean;
    refreshPriority?: number;
    invalidateOnRefresh?: boolean;
    fastScrollEnd?: boolean | number;
    preventOverlaps?: boolean | string;
    toggleActions?: string;
    onEnter?: (self: ScrollTriggerHandle) => void;
    onLeave?: (self: ScrollTriggerHandle) => void;
    onEnterBack?: (self: ScrollTriggerHandle) => void;
    onLeaveBack?: (self: ScrollTriggerHandle) => void;
    onToggle?: (self: ScrollTriggerHandle) => void;
    onScrubComplete?: (self: ScrollTriggerHandle) => void;
    onUpdate?: (self: ScrollTriggerHandle) => void;
    onRefresh?: (self: ScrollTriggerHandle) => void;
}

export interface ScrollTriggerHandle {
    readonly id: number;
    readonly start: number;
    readonly end: number;
    readonly progress: number;
    readonly isActive: boolean;
    readonly pinActive: boolean;
    readonly direction: number;
    readonly spacer: unknown;
    readonly markers: { start: HTMLElement; end: HTMLElement; scrollerStart: HTMLElement; scrollerEnd: HTMLElement } | null;
    getVelocity(): number;
    scroll(value?: number): number;
    resolveSnap(progress?: number): number;
    refresh(): void;
    kill(): void;
}

export interface MorphHandle {
    readonly id: number;
    readonly segCount: number;
    eval(ratio: number): Float64Array;
    toPathString(ratio: number): string;
}

export interface GsapContext {
    selector: (selector: string) => Element[];
    add(fn: (ctx: GsapContext) => void | (() => void)): void;
    add<T extends (...args: unknown[]) => unknown>(name: string, fn: T): T;
    revert(): void;
    kill(): void;
}

export interface SpringOptions {
    preset?: "snappy" | "bouncy" | "gentle" | "stiff" | "wobbly" | "spring";
    stiffness?: number;
    damping?: number;
    mass?: number;
    velocity?: number;
    onUpdate?: (value: number, progress: number) => void;
    onComplete?: () => void;
}

export interface SpringHandle {
    readonly tracks: unknown[];
    kill(): void;
    progress(): number;
}

export interface GsapEffectConfig {
    name: string;
    defaults?: Record<string, unknown>;
    effect: (targets: unknown, config: Record<string, unknown>) => TweenHandle | TimelineHandle | SpringHandle | void;
    extendTimeline?: boolean;
}

export type CustomEaseFn = ((progress: number) => number) & {
    id: string;
    getSVGData(): string;
};

export declare class CustomEase {
    constructor(gsap: GsapEngine);
    create(id: string, data: string | ((progress: number) => number)): CustomEaseFn;
    getSVGData(id: string): string;
    static create(id: string, data: string | ((progress: number) => number)): CustomEaseFn;
    static getSVGData(id: string): string;
}

export interface GsapMatchMedia {
    add(
        queryOrConditions: string | Record<string, string>,
        cb: (ctx: GsapContext & { conditions?: Record<string, boolean> }) => void | (() => void),
        scope?: unknown
    ): this;
    refresh(): this;
    revert(): void;
    kill(): void;
}

export interface GsapEngine {
    readonly activeCount: number;
    readonly hasSimd: boolean;
    readonly ticker: {
        add(fn: (time: number, deltaMs: number, frame: number) => void): typeof fn;
        remove(fn: (time: number, deltaMs: number, frame: number) => void): void;
        fps(val?: number): number;
        lagSmoothing(threshold?: number, adjustedLag?: number): void;
        applyLagSmoothing(rawDeltaMs: number): number;
        deltaRatio(fps?: number): number;
        readonly time: number;
        readonly frame: number;
    };
    readonly globalTimeline: {
        time(): number;
        timeScale(ts?: number): number | unknown;
        paused(val?: boolean): boolean | unknown;
        pause(): unknown;
        play(): unknown;
        resume(): unknown;
        getChildren(): (TweenHandle | TimelineHandle)[];
        getTweensOf(targets: unknown, nested?: boolean): TweenHandle[];
        clear(): unknown;
    };
    to(targets: unknown, vars: TweenVars): TweenHandle;
    from(targets: unknown, vars: TweenVars): TweenHandle;
    fromTo(targets: unknown, fromVars: TweenVars, toVars: TweenVars): TweenHandle;
    set(targets: unknown, vars: TweenVars): TweenHandle;
    springTo(targets: unknown, vars: TweenVars, springOpts?: SpringOptions): SpringHandle;
    timeline(vars?: TimelineVars): TimelineHandle;
    exportRoot(): {
        readonly children: (TweenHandle | TimelineHandle)[];
        pause(): unknown;
        play(): unknown;
        resume(): unknown;
        reverse(): unknown;
        restart(): unknown;
        timeScale(ts?: number): number | unknown;
        progress(p?: number): number | unknown;
        kill(): unknown;
    };
    prefersReducedMotion(): boolean;
    config(opts?: { respectReducedMotion?: boolean }): { respectReducedMotion: boolean };
    defaults(vars?: Partial<TweenVars>): Partial<TweenVars>;
    parseEase(ease: EaseSpec): (progress: number) => number;
    evalEase(easeName: EaseSpec, progress: number): number;
    getProperty(target: unknown): (prop: string, unit?: string | boolean) => number | string | undefined;
    getProperty(target: unknown, prop: string, unit?: string | boolean): number | string | undefined;
    getById(id: string): TweenHandle | TimelineHandle | undefined;
    getTweensOf(targets: unknown, onlyActive?: boolean): TweenHandle[];
    isTweening(target: unknown): boolean;
    delayedCall(delay: number, fn: (...args: unknown[]) => void, params?: unknown[]): TweenHandle;
    killTweensOf(targets: unknown, props?: string | string[] | Record<string, boolean>): void;
    quickTo(target: unknown, prop: string, vars?: TweenVars & SpringOptions & { spring?: boolean }): ((value: number) => TweenHandle | SpringHandle) & { tween?: TweenHandle | SpringHandle | null };
    quickSetter(target: unknown, prop: "css"): (vars: Record<string, number | string>) => void;
    quickSetter(target: unknown, prop: string, unit?: string): (value: number | string) => void;
    createTargetGroup(count: number): TargetGroup;
    registerDOMGroup(elements: ArrayLike<Element>): TargetGroup;
    registerEase(name: string, ease: string | ((progress: number) => number)): number;
    registerEffect(cfg: GsapEffectConfig): (targets: unknown, config?: Record<string, unknown>) => TweenHandle | TimelineHandle | SpringHandle | void;
    readonly effects: Record<string, (targets: unknown, config?: Record<string, unknown>) => TweenHandle | TimelineHandle | SpringHandle | void>;
    readonly customEase: {
        create(id: string, data: string | ((progress: number) => number)): CustomEaseFn;
        getSVGData(id: string): string;
    };
    registerMotionPath(cubicSegments: number[][]): number;
    registerPlugin(...plugins: unknown[]): void;
    context(fn?: (ctx: GsapContext) => void | (() => void), scope?: unknown): GsapContext;
    matchMedia(): GsapMatchMedia;
    matchMediaRefresh(): void;
    getMatrix2D(target: unknown): number[];
    getMatrix3D(target: unknown): number[];
    tick(dt: number, opts?: TickOptions): number;
    reset(): void;
    startRAF(): void;
    stopRAF(): void;
    scrollTrigger: {
        create(cfg: ScrollTriggerConfig): ScrollTriggerHandle;
        batch(targets: unknown, vars?: {
            interval?: number;
            batchMax?: number;
            start?: string | number | (() => string | number);
            end?: string | number | (() => string | number);
            once?: boolean;
            scroller?: unknown;
            horizontal?: boolean;
            markers?: boolean | Record<string, unknown>;
            onEnter?: (elements: unknown[], triggers: ScrollTriggerHandle[]) => void;
            onLeave?: (elements: unknown[], triggers: ScrollTriggerHandle[]) => void;
            onEnterBack?: (elements: unknown[], triggers: ScrollTriggerHandle[]) => void;
            onLeaveBack?: (elements: unknown[], triggers: ScrollTriggerHandle[]) => void;
            onRefresh?: (st: ScrollTriggerHandle) => void;
        }): ScrollTriggerHandle[] & { flush(): void };
        update(scrollY?: number, dt?: number): number;
        refresh(): void;
        getById(id: string): ScrollTriggerHandle | undefined;
        sort(func?: (a: ScrollTriggerHandle, b: ScrollTriggerHandle) => number): ScrollTriggerHandle[];
        observe(vars?: Record<string, unknown>): {
            enable(): unknown;
            disable(): unknown;
            kill(): void;
            isEnabled: boolean;
            deltaX: number;
            deltaY: number;
            velocityX: number;
            velocityY: number;
        };
        normalizeScroll(value?: boolean | {
            allowNestedScroll?: boolean;
            lockAxis?: boolean;
            momentum?: number;
            debounce?: boolean;
            target?: unknown;
        }): {
            readonly isEnabled: boolean;
            readonly target: unknown;
            readonly config: Record<string, unknown>;
            enable(): unknown;
            disable(): unknown;
            kill(): void;
        } | null;
        isInViewport(element: unknown, proportion?: number, horizontal?: boolean): boolean;
        positionInViewport(element: unknown, referencePoint?: "top" | "center" | "bottom" | "left" | "right" | number | string, horizontal?: boolean): number;
        saveStyles(targets: unknown): this;
        revertSavedStyles(targets?: unknown, clear?: boolean): this;
        scrollerProxy(scroller: unknown, vars?: {
            scrollTop?: (value?: number) => number | void;
            scrollLeft?: (value?: number) => number | void;
            getBoundingClientRect?: () => { top: number; left: number; width: number; height: number; right?: number; bottom?: number };
            pinType?: "fixed" | "transform";
            fixedMarkers?: boolean;
            scrollHeight?: number | (() => number);
            scrollWidth?: number | (() => number);
        } | null | false): Record<string, unknown> | null;
        config(vars?: {
            limitCallbacks?: boolean;
            ignoreMobileResize?: boolean;
            autoRefreshEvents?: string;
            syncInterval?: number;
        }): {
            limitCallbacks: boolean;
            ignoreMobileResize: boolean;
            autoRefreshEvents: string;
            syncInterval: number;
        };
        maxScroll(element?: unknown, horizontal?: boolean): number;
        clearScrollMemory(): void;
        getAll(): ScrollTriggerHandle[];
        killAll(): void;
    };
    morphSVG: {
        create(fromPath: string, toPath: string, opts?: { autoAlign?: boolean }): MorphHandle;
    };
    utils: {
        clamp(min: number, max: number, value?: number): number | ((v: number) => number);
        interpolate(start: number, end: number, progress: number): number;
        interpolate(start: number, end: number): (p: number) => number;
        interpolate(start: string | number, end: string | number, progress: number): string;
        interpolate(start: string | number, end: string | number): (p: number) => string;
        interpolate<T>(start: T[], end: T[], progress: number): T[];
        interpolate<T>(start: T[], end: T[]): (p: number) => T[];
        interpolate<T>(stops: T[], progress: number): T;
        interpolate<T>(stops: T[]): (p: number) => T;
        interpolate<T extends Record<string, unknown>>(start: T, end: T, progress: number): T;
        interpolate<T extends Record<string, unknown>>(start: T, end: T): (p: number) => T;
        interpolate(start: unknown, end?: unknown, progress?: number): unknown;
        mapRange(inMin: number, inMax: number, outMin: number, outMax: number, value?: number): number | ((v: number) => number);
        normalize(min: number, max: number, value?: number): number | ((v: number) => number);
        snap(inc: number | number[], value?: number): number | ((v: number) => number);
        wrap(min: number, max: number, value?: number): number | ((v: number) => number);
        wrapYoyo(min: number | unknown[], max?: number, value?: number): unknown;
        random(minOrArr: number | unknown[], maxOrReturnFn?: number | boolean, snapOrReturnFn?: number | boolean, returnFn?: boolean): number | unknown | (() => number | unknown);
        shuffle<T>(arr: T[]): T[];
        pipe(...fns: Array<(v: number) => number>): (v: number) => number;
        unitize(fn: (v: number) => number, unit?: string): (v: number | string) => string;
        getUnit(value: string): string;
        splitColor(color: string | number[], returnHSL?: boolean): number[] | null;
        checkPrefix(prop: string): string;
        toArray<T = unknown>(targets: unknown, scope?: unknown): T[];
        selector(scope?: unknown): (query: string) => Element[];
        distribute(cfg?: {
            base?: number;
            amount?: number;
            each?: number;
            from?: "start" | "center" | "end" | "edges" | "random" | number | [number, number];
            grid?: "auto" | [number, number];
            axis?: "x" | "y";
            ease?: EaseSpec;
        }): (index: number, target?: unknown, list?: unknown[]) => number;
    };
    expoScale: ExpoScaleEase;
    slowMo: SlowMo;
    steppedEase: SteppedEase;
    roughEase: RoughEase;
    flip: Flip;
}

export interface RoughEaseConfig {
    template?: EaseSpec;
    strength?: number;
    points?: number;
    taper?: "none" | "in" | "out" | "both";
    randomize?: boolean;
    clamp?: boolean;
}

export declare class ExpoScaleEase {
    constructor(gsap: GsapEngine);
    config(startScale?: number, endScale?: number, ease?: EaseSpec | null): (progress: number) => number;
    static config(startScale?: number, endScale?: number, ease?: EaseSpec | null): (progress: number) => number;
}

export declare class SlowMo {
    constructor(gsap: GsapEngine);
    config(linearRatio?: number, power?: number, yoyoMode?: boolean): (progress: number) => number;
    static config(linearRatio?: number, power?: number, yoyoMode?: boolean): (progress: number) => number;
}

export declare class SteppedEase {
    constructor(gsap: GsapEngine);
    config(steps?: number, immediateStart?: boolean): (progress: number) => number;
    static config(steps?: number, immediateStart?: boolean): (progress: number) => number;
}

export declare class RoughEase {
    constructor(gsap: GsapEngine);
    config(vars?: RoughEaseConfig): (progress: number) => number;
    static config(vars?: RoughEaseConfig): (progress: number) => number;
}

export interface DraggableConfig {
    type?: "x,y" | "x" | "y" | "rotation";
    bounds?: unknown;
    snap?: unknown;
    liveSnap?: unknown;
    lockAxis?: boolean;
    minimumMovement?: number;
    inertia?: boolean;
    resistance?: number;
    onPress?: (e: unknown) => void;
    onClick?: (e: unknown) => void;
    onDragStart?: (e: unknown) => void;
    onDrag?: (e: unknown) => void;
    onDragEnd?: (e: unknown) => void;
    onRelease?: (e: unknown) => void;
    onThrowUpdate?: () => void;
    onThrowComplete?: () => void;
    [key: string]: unknown;
}

export declare class Draggable {
    readonly target: unknown;
    readonly vars: DraggableConfig;
    x: number;
    y: number;
    deltaX: number;
    deltaY: number;
    rotation: number;
    isDragging: boolean;
    isPressed: boolean;
    lockedAxis: "x" | "y" | null;
    constructor(gsap: GsapEngine, target: unknown, vars?: DraggableConfig);
    static create(gsap: GsapEngine, targets: unknown, vars?: DraggableConfig): Draggable[];
    static hitTest(obj1: unknown, obj2: unknown, threshold?: number | string): boolean;
    hitTest(target: unknown, threshold?: number | string): boolean;
    enabled(): boolean;
    enabled(value: boolean): this;
    enable(): this;
    disable(): this;
    update(): this;
    startDrag(e?: unknown): this;
    endDrag(e?: unknown): this;
    kill(): void;
}

export declare class Flip {
    constructor(gsap: GsapEngine);
    getState(targets: unknown, vars?: Record<string, unknown>): Record<string, unknown>;
    from(state: Record<string, unknown>, vars?: Record<string, unknown>): TimelineHandle;
    fit(el: unknown, targetEl: unknown, vars?: Record<string, unknown>): TweenHandle | TimelineHandle | Record<string, unknown>;
    makeAbsolute(targets: unknown): Array<Record<string, unknown>>;
    killFlipsOf(targets: unknown, complete?: boolean): void;
    static getState(targets: unknown, vars?: Record<string, unknown>): Record<string, unknown>;
    static from(state: Record<string, unknown>, vars?: Record<string, unknown>): TimelineHandle;
    static fit(el: unknown, targetEl: unknown, vars?: Record<string, unknown>): TweenHandle | TimelineHandle | Record<string, unknown>;
    static makeAbsolute(targets: unknown): Array<Record<string, unknown>>;
    static killFlipsOf(targets: unknown, complete?: boolean): void;
}

export type GsapFullInstance = GsapEngine;

export function createGsapWasm(
    wasmBytesOrModuleOrUrl: WebAssembly.Module | ArrayBuffer | ArrayBufferView | string,
    config?: GsapConfig
): Promise<GsapEngine>;

export function createGsapWasmSync(
    wasmBytesOrModule: WebAssembly.Module | ArrayBuffer | ArrayBufferView,
    config?: GsapConfig
): GsapEngine;

export function createFullGsap(
    wasmBytesOrModuleOrUrl: WebAssembly.Module | ArrayBuffer | ArrayBufferView | string,
    config?: GsapConfig
): Promise<GsapEngine>;

export function createFullGsapSync(
    wasmBytesOrModule: WebAssembly.Module | ArrayBuffer | ArrayBufferView,
    config?: GsapConfig
): GsapEngine;
