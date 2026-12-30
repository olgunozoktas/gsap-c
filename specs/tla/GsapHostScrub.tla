--------------------------- MODULE GsapHostScrub ---------------------------
EXTENDS Integers, FiniteSets, TLC

(*
 * Formal TLA+ model of the GSAP-C Native GPUI Host Smooth Timeline Scrubbing,
 * Label Bounds Clamping, Runtime Reduced-Motion Policy & Wake State Machine
 * (src/gsap_host.c v3.7, hardened per Audit #12 T-1..T-4):
 *
 * Models:
 *   - gsap_host_tl_create (including 0-duration empty timelines!) / destroy
 *   - gsap_host_tl_add_label (allows out-of-bounds pos > tlDur[t], matching C)
 *   - gsap_host_tl_play / pause / seek (auto-cancel scrub, COMPLETED end guard)
 *   - gsap_host_tl_tween_to / tween_to_label / tween_from_to / tween_from_to_label
 *   - gsap_host_tl_cancel_scrub
 *   - gsap_host_set_reduced_motion (RUNTIME policy transitions completing live scrubs!)
 *   - gsap_host_set_paused (host pause gating wake)
 *   - gsap_host_advance (steps active timelines & scrubs when ~hostPaused)
 *)

CONSTANTS
    TLS,          \* e.g. {t1, t2}
    LABELS,       \* e.g. {l1, l2}
    MAX_DUR,      \* e.g. 2
    MAX_TIME      \* e.g. 3

RM_MODES == {"NORMAL", "SHORTEN_10X", "COMPLETE_IMMEDIATELY"}
TL_STATES == {"FREE", "ACTIVE", "PAUSED", "COMPLETED"}
WAKE_KINDS == {"IDLE", "IMMEDIATE"}

Clamp(v, hi) == IF v < 0 THEN 0 ELSE IF v > hi THEN hi ELSE v

VARIABLES
    now,
    hostPaused,
    reducedMotion,
    tlLive,           \* [TLS -> BOOLEAN]
    tlState,          \* [TLS -> TL_STATES]
    tlTime,           \* [TLS -> 0..MAX_DUR]
    tlDur,            \* [TLS -> 0..MAX_DUR] (0 = empty timeline)
    labelSet,         \* [TLS -> SUBSET LABELS]
    labelTime,        \* [TLS -> [LABELS -> 0..MAX_DUR]] (may exceed tlDur[t]!)
    scrubActive,      \* [TLS -> BOOLEAN]
    scrubStart,       \* [TLS -> 0..MAX_DUR]
    scrubEnd,         \* [TLS -> 0..MAX_DUR]
    scrubElapsed,     \* [TLS -> 0..MAX_DUR]
    scrubDur,         \* [TLS -> 0..MAX_DUR]
    activeScrubCount, \* 0..Cardinality(TLS) maintained incrementally (+1 / -1)
    wakeKind          \* WAKE_KINDS updated via explicit per-action host notification

vars == <<now, hostPaused, reducedMotion, tlLive, tlState, tlTime, tlDur, labelSet, labelTime,
          scrubActive, scrubStart, scrubEnd, scrubElapsed, scrubDur, activeScrubCount, wakeKind>>

HasActiveWork(paused, liveMap, stateMap, durMap, scCount) ==
    ~paused /\ (scCount > 0 \/ \E t \in TLS : liveMap[t] /\ stateMap[t] = "ACTIVE" /\ durMap[t] > 0)

Init ==
    /\ now = 0
    /\ hostPaused = FALSE
    /\ reducedMotion \in RM_MODES
    /\ tlLive = [t \in TLS |-> FALSE]
    /\ tlState = [t \in TLS |-> "FREE"]
    /\ tlTime = [t \in TLS |-> 0]
    /\ tlDur = [t \in TLS |-> 0]
    /\ labelSet = [t \in TLS |-> {}]
    /\ labelTime = [t \in TLS |-> [l \in LABELS |-> 0]]
    /\ scrubActive = [t \in TLS |-> FALSE]
    /\ scrubStart = [t \in TLS |-> 0]
    /\ scrubEnd = [t \in TLS |-> 0]
    /\ scrubElapsed = [t \in TLS |-> 0]
    /\ scrubDur = [t \in TLS |-> 0]
    /\ activeScrubCount = 0
    /\ wakeKind = "IDLE"

CreateTl(t, d, startPaused) ==
    /\ ~tlLive[t]
    /\ d \in 0..MAX_DUR
    /\ startPaused \in BOOLEAN
    /\ LET st == IF startPaused THEN "PAUSED" ELSE "ACTIVE"
           newLive == [tlLive EXCEPT ![t] = TRUE]
           newState == [tlState EXCEPT ![t] = st]
           newDur == [tlDur EXCEPT ![t] = d]
       IN
        /\ tlLive' = newLive
        /\ tlState' = newState
        /\ tlTime' = [tlTime EXCEPT ![t] = 0]
        /\ tlDur' = newDur
        /\ labelSet' = [labelSet EXCEPT ![t] = {}]
        /\ labelTime' = [labelTime EXCEPT ![t] = [l \in LABELS |-> 0]]
        /\ scrubActive' = [scrubActive EXCEPT ![t] = FALSE]
        /\ scrubStart' = [scrubStart EXCEPT ![t] = 0]
        /\ scrubEnd' = [scrubEnd EXCEPT ![t] = 0]
        /\ scrubElapsed' = [scrubElapsed EXCEPT ![t] = 0]
        /\ scrubDur' = [scrubDur EXCEPT ![t] = 0]
        /\ wakeKind' = IF ~hostPaused /\ ((st = "ACTIVE" /\ d > 0) \/ wakeKind = "IMMEDIATE") THEN "IMMEDIATE" ELSE wakeKind
        /\ UNCHANGED <<now, hostPaused, reducedMotion, activeScrubCount>>

(* C allows adding labels at any valid timestamp, even > tlDur[t] *)
AddLabel(t, l, pos) ==
    /\ tlLive[t]
    /\ pos \in 0..MAX_DUR
    /\ labelSet' = [labelSet EXCEPT ![t] = @ \cup {l}]
    /\ labelTime' = [labelTime EXCEPT ![t][l] = pos]
    /\ UNCHANGED <<now, hostPaused, reducedMotion, tlLive, tlState, tlTime, tlDur,
                   scrubActive, scrubStart, scrubEnd, scrubElapsed, scrubDur, activeScrubCount, wakeKind>>

SetHostPaused(p) ==
    /\ p \in BOOLEAN
    /\ p /= hostPaused
    /\ hostPaused' = p
    /\ wakeKind' = IF p THEN "IDLE"
                   ELSE IF activeScrubCount > 0 \/ \E t \in TLS : tlLive[t] /\ tlState[t] = "ACTIVE" /\ tlDur[t] > 0
                        THEN "IMMEDIATE" ELSE "IDLE"
    /\ UNCHANGED <<now, reducedMotion, tlLive, tlState, tlTime, tlDur, labelSet, labelTime,
                   scrubActive, scrubStart, scrubEnd, scrubElapsed, scrubDur, activeScrubCount>>

(* Audit #12 T-1 / C-1: Runtime policy switch! Switching to COMPLETE_IMMEDIATELY snap-completes all live scrubs *)
SetReducedMotion(m) ==
    /\ m \in RM_MODES
    /\ m /= reducedMotion
    /\ reducedMotion' = m
    /\ IF m = "COMPLETE_IMMEDIATELY" /\ activeScrubCount > 0 THEN
           /\ tlTime' = [t \in TLS |-> IF tlLive[t] /\ scrubActive[t] THEN scrubEnd[t] ELSE tlTime[t]]
           /\ scrubActive' = [t \in TLS |-> FALSE]
           /\ scrubStart' = [t \in TLS |-> 0]
           /\ scrubEnd' = [t \in TLS |-> 0]
           /\ scrubElapsed' = [t \in TLS |-> 0]
           /\ scrubDur' = [t \in TLS |-> 0]
           /\ activeScrubCount' = 0
           /\ wakeKind' = IF ~hostPaused /\ \E t \in TLS : tlLive[t] /\ tlState[t] = "ACTIVE" /\ tlDur[t] > 0
                          THEN "IMMEDIATE" ELSE "IDLE"
           /\ UNCHANGED <<now, hostPaused, tlLive, tlState, tlDur, labelSet, labelTime>>
       ELSE
           UNCHANGED <<now, hostPaused, tlLive, tlState, tlTime, tlDur, labelSet, labelTime,
                       scrubActive, scrubStart, scrubEnd, scrubElapsed, scrubDur, activeScrubCount, wakeKind>>

PlayTl(t) ==
    /\ tlLive[t]
    /\ tlState[t] \in {"PAUSED", "COMPLETED"}
    /\ LET dec == IF scrubActive[t] THEN 1 ELSE 0
           newCount == activeScrubCount - dec
           stayDone == (tlState[t] = "COMPLETED" /\ tlDur[t] > 0 /\ tlTime[t] >= tlDur[t])
           newState == [tlState EXCEPT ![t] = IF stayDone THEN "COMPLETED" ELSE "ACTIVE"]
       IN
        /\ tlState' = newState
        /\ scrubActive' = [scrubActive EXCEPT ![t] = FALSE]
        /\ scrubStart' = [scrubStart EXCEPT ![t] = 0]
        /\ scrubEnd' = [scrubEnd EXCEPT ![t] = 0]
        /\ scrubElapsed' = [scrubElapsed EXCEPT ![t] = 0]
        /\ scrubDur' = [scrubDur EXCEPT ![t] = 0]
        /\ activeScrubCount' = newCount
        /\ wakeKind' = IF HasActiveWork(hostPaused, tlLive, newState, tlDur, newCount) THEN "IMMEDIATE" ELSE "IDLE"
        /\ UNCHANGED <<now, hostPaused, reducedMotion, tlLive, tlTime, tlDur, labelSet, labelTime>>

PauseTl(t) ==
    /\ tlLive[t]
    /\ (tlState[t] = "ACTIVE" \/ scrubActive[t])
    /\ LET dec == IF scrubActive[t] THEN 1 ELSE 0
           newCount == activeScrubCount - dec
           newState == [tlState EXCEPT ![t] = "PAUSED"]
       IN
        /\ tlState' = newState
        /\ scrubActive' = [scrubActive EXCEPT ![t] = FALSE]
        /\ scrubStart' = [scrubStart EXCEPT ![t] = 0]
        /\ scrubEnd' = [scrubEnd EXCEPT ![t] = 0]
        /\ scrubElapsed' = [scrubElapsed EXCEPT ![t] = 0]
        /\ scrubDur' = [scrubDur EXCEPT ![t] = 0]
        /\ activeScrubCount' = newCount
        /\ wakeKind' = IF HasActiveWork(hostPaused, tlLive, newState, tlDur, newCount) THEN "IMMEDIATE" ELSE "IDLE"
        /\ UNCHANGED <<now, hostPaused, reducedMotion, tlLive, tlTime, tlDur, labelSet, labelTime>>

SeekTl(t, pos) ==
    /\ tlLive[t]
    /\ pos \in 0..MAX_DUR
    /\ LET clamped == Clamp(pos, tlDur[t])
           dec == IF scrubActive[t] THEN 1 ELSE 0
           newCount == activeScrubCount - dec
           newSt == IF tlState[t] = "COMPLETED" /\ clamped < tlDur[t] THEN "ACTIVE" ELSE tlState[t]
           newState == [tlState EXCEPT ![t] = newSt]
       IN
        /\ tlTime' = [tlTime EXCEPT ![t] = clamped]
        /\ tlState' = newState
        /\ scrubActive' = [scrubActive EXCEPT ![t] = FALSE]
        /\ scrubStart' = [scrubStart EXCEPT ![t] = 0]
        /\ scrubEnd' = [scrubEnd EXCEPT ![t] = 0]
        /\ scrubElapsed' = [scrubElapsed EXCEPT ![t] = 0]
        /\ scrubDur' = [scrubDur EXCEPT ![t] = 0]
        /\ activeScrubCount' = newCount
        /\ wakeKind' = IF HasActiveWork(hostPaused, tlLive, newState, tlDur, newCount) THEN "IMMEDIATE" ELSE "IDLE"
        /\ UNCHANGED <<now, hostPaused, reducedMotion, tlLive, tlDur, labelSet, labelTime>>

(* Unified model for tween_to / tween_to_label / tween_from_to / tween_from_to_label — clamps raw positions into 0..tlDur[t] *)
StartScrub(t, rawStart, rawTarget, reqDur) ==
    /\ tlLive[t]
    /\ reqDur \in 0..MAX_DUR
    /\ LET startPos == Clamp(rawStart, tlDur[t])
           targetPos == Clamp(rawTarget, tlDur[t])
           rawDur == IF reqDur > 0 THEN reqDur
                     ELSE IF targetPos >= startPos THEN targetPos - startPos ELSE startPos - targetPos
           effDur == IF reducedMotion = "COMPLETE_IMMEDIATELY" THEN 0
                     ELSE IF reducedMotion = "SHORTEN_10X" /\ rawDur > 0 THEN 1
                     ELSE rawDur
           newState == [tlState EXCEPT ![t] = "PAUSED"]
       IN
        IF effDur = 0 THEN
            LET dec == IF scrubActive[t] THEN 1 ELSE 0
                newCount == activeScrubCount - dec
            IN
            /\ tlTime' = [tlTime EXCEPT ![t] = targetPos]
            /\ tlState' = newState
            /\ scrubActive' = [scrubActive EXCEPT ![t] = FALSE]
            /\ scrubStart' = [scrubStart EXCEPT ![t] = 0]
            /\ scrubEnd' = [scrubEnd EXCEPT ![t] = 0]
            /\ scrubElapsed' = [scrubElapsed EXCEPT ![t] = 0]
            /\ scrubDur' = [scrubDur EXCEPT ![t] = 0]
            /\ activeScrubCount' = newCount
            /\ wakeKind' = IF HasActiveWork(hostPaused, tlLive, newState, tlDur, newCount) THEN "IMMEDIATE" ELSE "IDLE"
            /\ UNCHANGED <<now, hostPaused, reducedMotion, tlLive, tlDur, labelSet, labelTime>>
        ELSE
            LET inc == IF scrubActive[t] THEN 0 ELSE 1
                newCount == activeScrubCount + inc
            IN
            /\ tlTime' = [tlTime EXCEPT ![t] = startPos]
            /\ tlState' = newState
            /\ scrubActive' = [scrubActive EXCEPT ![t] = TRUE]
            /\ scrubStart' = [scrubStart EXCEPT ![t] = startPos]
            /\ scrubEnd' = [scrubEnd EXCEPT ![t] = targetPos]
            /\ scrubElapsed' = [scrubElapsed EXCEPT ![t] = 0]
            /\ scrubDur' = [scrubDur EXCEPT ![t] = effDur]
            /\ activeScrubCount' = newCount
            /\ wakeKind' = IF ~hostPaused THEN "IMMEDIATE" ELSE "IDLE"
            /\ UNCHANGED <<now, hostPaused, reducedMotion, tlLive, tlDur, labelSet, labelTime>>

TweenTo(t, targetPos, reqDur) ==
    /\ targetPos \in 0..MAX_DUR
    /\ StartScrub(t, tlTime[t], targetPos, reqDur)

TweenFromToLabel(t, lFrom, lTo, reqDur) ==
    /\ tlLive[t]
    /\ lFrom \in labelSet[t]
    /\ lTo \in labelSet[t]
    /\ StartScrub(t, labelTime[t][lFrom], labelTime[t][lTo], reqDur)

CancelScrub(t) ==
    /\ tlLive[t]
    /\ scrubActive[t]
    /\ LET newCount == activeScrubCount - 1
       IN
        /\ scrubActive' = [scrubActive EXCEPT ![t] = FALSE]
        /\ scrubStart' = [scrubStart EXCEPT ![t] = 0]
        /\ scrubEnd' = [scrubEnd EXCEPT ![t] = 0]
        /\ scrubElapsed' = [scrubElapsed EXCEPT ![t] = 0]
        /\ scrubDur' = [scrubDur EXCEPT ![t] = 0]
        /\ activeScrubCount' = newCount
        /\ wakeKind' = IF HasActiveWork(hostPaused, tlLive, tlState, tlDur, newCount) THEN "IMMEDIATE" ELSE "IDLE"
        /\ UNCHANGED <<now, hostPaused, reducedMotion, tlLive, tlState, tlTime, tlDur, labelSet, labelTime>>

DestroyTl(t) ==
    /\ tlLive[t]
    /\ LET dec == IF scrubActive[t] THEN 1 ELSE 0
           newCount == activeScrubCount - dec
           newLive == [tlLive EXCEPT ![t] = FALSE]
           newState == [tlState EXCEPT ![t] = "FREE"]
           newDur == [tlDur EXCEPT ![t] = 0]
       IN
        /\ tlLive' = newLive
        /\ tlState' = newState
        /\ tlTime' = [tlTime EXCEPT ![t] = 0]
        /\ tlDur' = newDur
        /\ labelSet' = [labelSet EXCEPT ![t] = {}]
        /\ labelTime' = [labelTime EXCEPT ![t] = [l \in LABELS |-> 0]]
        /\ scrubActive' = [scrubActive EXCEPT ![t] = FALSE]
        /\ scrubStart' = [scrubStart EXCEPT ![t] = 0]
        /\ scrubEnd' = [scrubEnd EXCEPT ![t] = 0]
        /\ scrubElapsed' = [scrubElapsed EXCEPT ![t] = 0]
        /\ scrubDur' = [scrubDur EXCEPT ![t] = 0]
        /\ activeScrubCount' = newCount
        /\ wakeKind' = IF HasActiveWork(hostPaused, newLive, newState, newDur, newCount) THEN "IMMEDIATE" ELSE "IDLE"
        /\ UNCHANGED <<now, hostPaused, reducedMotion>>

Advance ==
    /\ now < MAX_TIME
    /\ ~hostPaused
    /\ LET finishedScrubs == { t \in TLS : tlLive[t] /\ scrubActive[t] /\ scrubElapsed[t] + 1 >= scrubDur[t] }
           newScrubActive == [t \in TLS |-> IF t \in finishedScrubs THEN FALSE ELSE scrubActive[t]]
           newScrubStart == [t \in TLS |-> IF t \in finishedScrubs THEN 0 ELSE scrubStart[t]]
           newScrubEnd == [t \in TLS |-> IF t \in finishedScrubs THEN 0 ELSE scrubEnd[t]]
           newScrubElapsed == [t \in TLS |->
                IF tlLive[t] /\ scrubActive[t] THEN
                    IF t \in finishedScrubs THEN 0 ELSE scrubElapsed[t] + 1
                ELSE 0]
           newScrubDur == [t \in TLS |->
                IF t \in finishedScrubs THEN 0 ELSE scrubDur[t]]
           newTlTime == [t \in TLS |->
                IF ~tlLive[t] THEN 0
                ELSE IF scrubActive[t] THEN
                    IF t \in finishedScrubs THEN scrubEnd[t]
                    ELSE
                         IF scrubEnd[t] > scrubStart[t] THEN
                             IF scrubStart[t] + 1 <= scrubEnd[t] THEN scrubStart[t] + 1 ELSE scrubEnd[t]
                         ELSE IF scrubEnd[t] < scrubStart[t] THEN
                             IF scrubStart[t] > scrubEnd[t] THEN scrubStart[t] - 1 ELSE scrubEnd[t]
                         ELSE scrubStart[t]
                ELSE IF tlState[t] = "ACTIVE" /\ tlDur[t] > 0 THEN
                    IF tlTime[t] + 1 >= tlDur[t] THEN tlDur[t] ELSE tlTime[t] + 1
                ELSE tlTime[t]]
           newTlState == [t \in TLS |->
                IF ~tlLive[t] THEN "FREE"
                ELSE IF tlState[t] = "ACTIVE" /\ tlDur[t] > 0 /\ tlTime[t] + 1 >= tlDur[t] THEN "COMPLETED"
                ELSE tlState[t]]
           newCount == activeScrubCount - Cardinality(finishedScrubs)
       IN
        /\ now' = now + 1
        /\ tlTime' = newTlTime
        /\ tlState' = newTlState
        /\ scrubActive' = newScrubActive
        /\ scrubStart' = newScrubStart
        /\ scrubEnd' = newScrubEnd
        /\ scrubElapsed' = newScrubElapsed
        /\ scrubDur' = newScrubDur
        /\ activeScrubCount' = newCount
        /\ wakeKind' = IF HasActiveWork(hostPaused, tlLive, newTlState, tlDur, newCount) THEN "IMMEDIATE" ELSE "IDLE"
        /\ UNCHANGED <<hostPaused, reducedMotion, tlLive, tlDur, labelSet, labelTime>>

PermSym == Permutations(TLS)

IdleStutter ==
    /\ (now = MAX_TIME \/ hostPaused)
    /\ UNCHANGED vars

Next ==
    \/ \E t \in TLS, d \in 0..MAX_DUR, sp \in BOOLEAN : CreateTl(t, d, sp)
    \/ \E t \in TLS, l \in LABELS, p \in 0..MAX_DUR : AddLabel(t, l, p)
    \/ \E p \in BOOLEAN : SetHostPaused(p)
    \/ \E m \in RM_MODES : SetReducedMotion(m)
    \/ \E t \in TLS : PlayTl(t)
    \/ \E t \in TLS : PauseTl(t)
    \/ \E t \in TLS, p \in 0..MAX_DUR : SeekTl(t, p)
    \/ \E t \in TLS, p \in 0..MAX_DUR, d \in 0..MAX_DUR : TweenTo(t, p, d)
    \/ \E t \in TLS, l1 \in LABELS, l2 \in LABELS, d \in 0..MAX_DUR : TweenFromToLabel(t, l1, l2, d)
    \/ \E t \in TLS : CancelScrub(t)
    \/ \E t \in TLS : DestroyTl(t)
    \/ Advance
    \/ IdleStutter

Spec == Init /\ [][Next]_vars

(* --- 8 Non-Tautological Safety Invariants --- *)

TypeOK ==
    /\ now \in 0..MAX_TIME
    /\ hostPaused \in BOOLEAN
    /\ reducedMotion \in RM_MODES
    /\ tlLive \in [TLS -> BOOLEAN]
    /\ tlState \in [TLS -> TL_STATES]
    /\ tlTime \in [TLS -> 0..MAX_DUR]
    /\ tlDur \in [TLS -> 0..MAX_DUR]
    /\ labelSet \in [TLS -> SUBSET LABELS]
    /\ scrubActive \in [TLS -> BOOLEAN]
    /\ activeScrubCount \in 0..Cardinality(TLS)
    /\ wakeKind \in WAKE_KINDS

ActiveScrubCountExact ==
    activeScrubCount = Cardinality({ t \in TLS : scrubActive[t] })

ScrubRequiresLivePausedTl ==
    \A t \in TLS : scrubActive[t] => (tlLive[t] /\ tlState[t] = "PAUSED")

ScrubDurationPositive ==
    \A t \in TLS : scrubActive[t] => (scrubDur[t] > 0 /\ scrubElapsed[t] < scrubDur[t])

(* Proves StartScrub clamps even out-of-bounds labels > tlDur[t] into 0..tlDur[t] *)
ScrubBoundsClamped ==
    \A t \in TLS : scrubActive[t] => (scrubStart[t] \in 0..tlDur[t] /\ scrubEnd[t] \in 0..tlDur[t])

NoScrubUnderCompleteImmediately ==
    reducedMotion = "COMPLETE_IMMEDIATELY" => activeScrubCount = 0

TimelineTimeClamped ==
    \A t \in TLS : tlLive[t] => tlTime[t] \in 0..tlDur[t]

WakeSoundness ==
    /\ (hostPaused => wakeKind = "IDLE")
    /\ (wakeKind = "IMMEDIATE" <=> HasActiveWork(hostPaused, tlLive, tlState, tlDur, activeScrubCount))

=============================================================================
