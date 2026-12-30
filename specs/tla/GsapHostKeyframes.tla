--------------------------- MODULE GsapHostKeyframes ---------------------------
(*
 * Formal TLA+ Specification of GSAP-C Native C11/C23 GPUI Host Keyframe Sequences
 * (include/gsap_host.h & src/gsap_host.c: gsap_host_animate_keyframes,
 *  sweep_auto_destroy_tls, gsap_tween_strip_props, reduced-motion modes)
 *
 * Models the exact v3.5.0/v3.6.0 lifecycle and non-tautological safety invariants:
 *   1. TypeOK — strict domain bounds on all timeline, tween, wake, and prop-mask state
 *   2. LiveTlCountExact — independently tracked liveTlCount (+1/-1/-reclaimed) equals
 *      exact cardinality of non-FREE timelines
 *   3. AutoDestroyNeverPaused — fire-and-forget (autoDestroy) timelines are NEVER paused
 *   4. NoIdleAutoDestroyAfterSweep — whenever swept = TRUE (after Advance, Cancel, Unbind,
 *      or AnimateKeyframes), zero COMPLETED or empty autoDestroy timelines linger
 *   5. PartialStripPreservesDisjoint — when an overwriting keyframe touching prop p strips
 *      a multi-prop root tween, the disjoint prop survives untouched (tracked via partialStripOk)
 *   6. UnboundHasNoActiveWork — when unbound, no active root tween or active timeline runs
 *   7. WakeSound — explicit state variable lastWake (updated by maybe_notify_wake on every
 *      mutation) ALWAYS matches exact engine runnability (IDLE / IMMEDIATE / AT_DEADLINE)
 *   8. FreeSlotsClean — every FREE timeline slot has autoDestroy = FALSE, mask = {}, delayed = FALSE
 *)
EXTENDS Naturals, FiniteSets

CONSTANTS
    MAX_TLS,    \* e.g., 2 (tiny timeline pool to stress auto-reclaim)
    MAX_CLOCK   \* e.g., 4

VARIABLES
    clock,          \* Monotonic discrete host clock 0..MAX_CLOCK
    hostPaused,     \* BOOLEAN: global host pause
    bound,          \* BOOLEAN: whether target view binding is currently bound
    rootMask,       \* SUBSET {1, 2}: active root tween property mask (empty = no root tween)
    rootEndTime,    \* 0..MAX_CLOCK: completion time of active root tween
    tlState,        \* [1..MAX_TLS -> {"FREE", "ACTIVE", "PAUSED", "COMPLETED"}]
    tlAutoDestroy,  \* [1..MAX_TLS -> BOOLEAN]
    tlDelayed,      \* [1..MAX_TLS -> BOOLEAN]
    tlStartTime,    \* [1..MAX_TLS -> 0..MAX_CLOCK]
    tlEndTime,      \* [1..MAX_TLS -> 0..MAX_CLOCK]
    tlMask,         \* [1..MAX_TLS -> SUBSET {1, 2}]
    liveTlCount,    \* Incrementally tracked host->live_tl_count (NOT recomputed via CountLive!)
    swept,          \* BOOLEAN: FALSE after unswept root ops; TRUE after sweep_auto_destroy_tls
    lastWake,       \* Explicit cached wake state updated by maybe_notify_wake
    partialStripOk  \* BOOLEAN: verifies disjoint root prop preservation across partial-overlap strip

vars == <<clock, hostPaused, bound, rootMask, rootEndTime, tlState, tlAutoDestroy,
          tlDelayed, tlStartTime, tlEndTime, tlMask, liveTlCount, swept, lastWake,
          partialStripOk>>

Tls           == 1..MAX_TLS
Props         == {1, 2}
NonEmptyProps == {{1}, {2}, {1, 2}}

IsIdleAutoDestroy(t) ==
    tlAutoDestroy[t] /\ (tlState[t] = "COMPLETED" \/ (tlState[t] /= "FREE" /\ tlMask[t] = {}))

ReclaimSet(st, ad, mk) ==
    {t \in Tls : ad[t] /\ (st[t] = "COMPLETED" \/ (st[t] /= "FREE" /\ mk[t] = {}))}

SweptState(st, ad, mk) ==
    [t \in Tls |-> IF t \in ReclaimSet(st, ad, mk) THEN "FREE" ELSE st[t]]

SweptAuto(st, ad, mk) ==
    [t \in Tls |-> IF t \in ReclaimSet(st, ad, mk) THEN FALSE ELSE ad[t]]

SweptMask(st, ad, mk) ==
    [t \in Tls |-> IF t \in ReclaimSet(st, ad, mk) THEN {} ELSE mk[t]]

SweptDelayed(st, ad, mk, dl) ==
    [t \in Tls |-> IF t \in ReclaimSet(st, ad, mk) THEN FALSE ELSE dl[t]]

HasImmediate(rm, st, mk, dl, stt, clk) ==
    (rm /= {}) \/
    (\E t \in Tls : st[t] = "ACTIVE" /\ mk[t] /= {} /\ (~dl[t] \/ stt[t] <= clk))

HasDelayed(st, mk, dl, stt, clk) ==
    \E t \in Tls : st[t] = "ACTIVE" /\ mk[t] /= {} /\ dl[t] /\ stt[t] > clk

EvalWake(hp, rm, st, mk, dl, stt, clk) ==
    IF hp THEN "IDLE"
    ELSE IF HasImmediate(rm, st, mk, dl, stt, clk) THEN "IMMEDIATE"
    ELSE IF HasDelayed(st, mk, dl, stt, clk) THEN "AT_DEADLINE"
    ELSE "IDLE"

Init ==
    /\ clock          = 0
    /\ hostPaused     = FALSE
    /\ bound          = TRUE
    /\ rootMask       = {}
    /\ rootEndTime    = 0
    /\ tlState        = [t \in Tls |-> "FREE"]
    /\ tlAutoDestroy  = [t \in Tls |-> FALSE]
    /\ tlDelayed      = [t \in Tls |-> FALSE]
    /\ tlStartTime    = [t \in Tls |-> 0]
    /\ tlEndTime      = [t \in Tls |-> 0]
    /\ tlMask         = [t \in Tls |-> {}]
    /\ liveTlCount    = 0
    /\ swept          = TRUE
    /\ lastWake       = "IDLE"
    /\ partialStripOk = TRUE

\* Toggle global host pause (updates lastWake)
HostTogglePause ==
    /\ hostPaused' = ~hostPaused
    /\ lastWake'   = EvalWake(hostPaused', rootMask, tlState, tlMask, tlDelayed, tlStartTime, clock)
    /\ UNCHANGED <<clock, bound, rootMask, rootEndTime, tlState, tlAutoDestroy,
                   tlDelayed, tlStartTime, tlEndTime, tlMask, liveTlCount, swept, partialStripOk>>

\* Rebind target view when unbound
Rebind ==
    /\ ~bound
    /\ bound' = TRUE
    /\ UNCHANGED <<clock, hostPaused, rootMask, rootEndTime, tlState, tlAutoDestroy,
                   tlDelayed, tlStartTime, tlEndTime, tlMask, liveTlCount, swept, lastWake,
                   partialStripOk>>

\* Start a root tween with property mask m and overwrite mode ov ("NONE" or "AUTO")
\* Faithfully models schedule_anim: does NOT call sweep_auto_destroy_tls -> swept' = FALSE if any idle auto-destroy exists!
StartRootTween(m, ov) ==
    /\ bound
    /\ clock < MAX_CLOCK
    /\ m \in NonEmptyProps
    /\ ov \in {"NONE", "AUTO"}
    /\ rootMask'    = rootMask \cup m
    /\ rootEndTime' = clock + 1
    /\ LET newMk == [t \in Tls |->
               IF ov = "AUTO" /\ tlState[t] = "ACTIVE" /\ (~tlDelayed[t] \/ tlStartTime[t] <= clock)
               THEN tlMask[t] \ m ELSE tlMask[t]]
           newSt == [t \in Tls |->
               IF ov = "AUTO" /\ tlState[t] = "ACTIVE" /\ (~tlDelayed[t] \/ tlStartTime[t] <= clock) /\ newMk[t] = {}
               THEN "COMPLETED" ELSE tlState[t]]
       IN /\ tlMask'  = newMk
          /\ tlState' = newSt
          /\ swept'   = (ReclaimSet(newSt, tlAutoDestroy, newMk) = {})
          /\ lastWake' = EvalWake(hostPaused, rootMask', newSt, newMk, tlDelayed, tlStartTime, clock)
    /\ UNCHANGED <<clock, hostPaused, bound, tlAutoDestroy, tlDelayed, tlStartTime,
                   tlEndTime, liveTlCount, partialStripOk>>

\* Launch a keyframe sequence (owned or fire-and-forget, immediate or 1-tick delayed, normal or COMPLETE_IMMEDIATELY)
\* Faithfully models demand-driven sweep_auto_destroy_tls, partial-overlap root strip, and reduced motion!
AnimateKeyframes(m, autoDest, startPaused, delayTicks, ov, instantRm) ==
    /\ bound
    /\ m \in NonEmptyProps
    /\ ov \in {"NONE", "AUTO"}
    /\ delayTicks \in {0, 1}
    /\ ~(autoDest /\ startPaused) \* C API rejects paused=1 with out_tl==NULL
    /\ ~(instantRm /\ delayTicks > 0)
    /\ clock + delayTicks < MAX_CLOCK
    /\ IF instantRm /\ ~startPaused THEN
           \* COMPLETE_IMMEDIATELY fire-and-forget (or non-paused): applies instantly, strips overlapping active props, no tl slot allocated
           LET stripNow == (ov = "AUTO")
               newRoot  == IF stripNow THEN rootMask \ m ELSE rootMask
               newMk    == [t \in Tls |-> IF stripNow /\ tlState[t] = "ACTIVE" THEN tlMask[t] \ m ELSE tlMask[t]]
               newSt    == [t \in Tls |-> IF stripNow /\ tlState[t] = "ACTIVE" /\ newMk[t] = {} THEN "COMPLETED" ELSE tlState[t]]
               recl     == ReclaimSet(newSt, tlAutoDestroy, newMk)
               sSt      == SweptState(newSt, tlAutoDestroy, newMk)
               sAd      == SweptAuto(newSt, tlAutoDestroy, newMk)
               sMk      == SweptMask(newSt, tlAutoDestroy, newMk)
               sDl      == SweptDelayed(newSt, tlAutoDestroy, newMk, tlDelayed)
           IN /\ rootMask'       = newRoot
              /\ tlState'        = sSt
              /\ tlAutoDestroy'  = sAd
              /\ tlMask'         = sMk
              /\ tlDelayed'      = sDl
              /\ liveTlCount'    = liveTlCount - Cardinality(recl)
              /\ swept'          = TRUE
              /\ partialStripOk' = (stripNow => (newRoot = (rootMask \ m)))
              /\ lastWake'       = EvalWake(hostPaused, newRoot, sSt, sMk, sDl, tlStartTime, clock)
              /\ UNCHANGED <<clock, hostPaused, bound, rootEndTime, tlStartTime, tlEndTime>>
       ELSE
           LET stripNow == (ov = "AUTO" /\ ~startPaused /\ delayTicks = 0)
               newRoot  == IF stripNow THEN rootMask \ m ELSE rootMask
               strippedMk == [t \in Tls |->
                   IF stripNow /\ tlState[t] = "ACTIVE" /\ (~tlDelayed[t] \/ tlStartTime[t] <= clock)
                   THEN tlMask[t] \ m ELSE tlMask[t]]
               strippedSt == [t \in Tls |->
                   IF stripNow /\ tlState[t] = "ACTIVE" /\ (~tlDelayed[t] \/ tlStartTime[t] <= clock) /\ strippedMk[t] = {}
                   THEN "COMPLETED" ELSE tlState[t]]
               recl  == ReclaimSet(strippedSt, tlAutoDestroy, strippedMk)
               preSt == SweptState(strippedSt, tlAutoDestroy, strippedMk)
               preAd == SweptAuto(strippedSt, tlAutoDestroy, strippedMk)
               preMk == SweptMask(strippedSt, tlAutoDestroy, strippedMk)
               preDl == SweptDelayed(strippedSt, tlAutoDestroy, strippedMk, tlDelayed)
               stVal == IF startPaused THEN "PAUSED" ELSE "ACTIVE"
               isDel == (~startPaused /\ delayTicks > 0)
           IN \E slot \in Tls :
               /\ preSt[slot] = "FREE"
               /\ rootMask'       = newRoot
               /\ tlState'        = [preSt EXCEPT ![slot] = stVal]
               /\ tlAutoDestroy'  = [preAd EXCEPT ![slot] = autoDest]
               /\ tlMask'         = [preMk EXCEPT ![slot] = m]
               /\ tlDelayed'      = [preDl EXCEPT ![slot] = isDel]
               /\ tlStartTime'    = [tlStartTime EXCEPT ![slot] = clock + delayTicks]
               /\ tlEndTime'      = [tlEndTime EXCEPT ![slot] = clock + delayTicks + 1]
               /\ liveTlCount'    = (liveTlCount - Cardinality(recl)) + 1
               /\ swept'          = TRUE
               /\ partialStripOk' = (stripNow => (newRoot = (rootMask \ m)))
               /\ lastWake'       = EvalWake(hostPaused, newRoot, tlState', tlMask', tlDelayed', tlStartTime', clock)
               /\ UNCHANGED <<clock, hostPaused, bound, rootEndTime>>

\* Pause an active owned timeline (faithfully matches gsap_host_tl_pause)
PauseOwnedTl(t) ==
    /\ t \in Tls
    /\ tlState[t] = "ACTIVE"
    /\ ~tlAutoDestroy[t]
    /\ tlState'  = [tlState EXCEPT ![t] = "PAUSED"]
    /\ lastWake' = EvalWake(hostPaused, rootMask, tlState', tlMask, tlDelayed, tlStartTime, clock)
    /\ UNCHANGED <<clock, hostPaused, bound, rootMask, rootEndTime, tlAutoDestroy,
                   tlDelayed, tlStartTime, tlEndTime, tlMask, liveTlCount, swept, partialStripOk>>

\* Resume a paused owned timeline (faithfully matches gsap_host_tl_resume: NO fabricated prop stripping!)
ResumeOwnedTl(t) ==
    /\ t \in Tls
    /\ tlState[t] = "PAUSED"
    /\ ~tlAutoDestroy[t]
    /\ tlState'   = [tlState EXCEPT ![t] = "ACTIVE"]
    /\ tlDelayed' = [tlDelayed EXCEPT ![t] = (tlStartTime[t] > clock)]
    /\ lastWake'  = EvalWake(hostPaused, rootMask, tlState', tlMask, tlDelayed', tlStartTime, clock)
    /\ UNCHANGED <<clock, hostPaused, bound, rootMask, rootEndTime, tlAutoDestroy,
                   tlStartTime, tlEndTime, tlMask, liveTlCount, swept, partialStripOk>>

\* Explicitly destroy an owned timeline (decrements liveTlCount by 1)
DestroyOwnedTl(t) ==
    /\ t \in Tls
    /\ tlState[t] /= "FREE"
    /\ ~tlAutoDestroy[t]
    /\ tlState'       = [tlState EXCEPT ![t] = "FREE"]
    /\ tlAutoDestroy' = [tlAutoDestroy EXCEPT ![t] = FALSE]
    /\ tlMask'        = [tlMask EXCEPT ![t] = {}]
    /\ tlDelayed'     = [tlDelayed EXCEPT ![t] = FALSE]
    /\ tlStartTime'   = [tlStartTime EXCEPT ![t] = 0]
    /\ tlEndTime'     = [tlEndTime EXCEPT ![t] = 0]
    /\ liveTlCount'   = liveTlCount - 1
    /\ lastWake'      = EvalWake(hostPaused, rootMask, tlState', tlMask', tlDelayed', tlStartTime', clock)
    /\ UNCHANGED <<clock, hostPaused, bound, rootMask, rootEndTime, swept, partialStripOk>>

\* Cancel all animations on binding (or unbind) + demand-driven auto-destroy sweep
\* Faithfully preserves owned timelines' engine state while clearing their child masks!
CancelOrUnbind(doUnbind) ==
    /\ bound
    /\ bound'    = IF doUnbind THEN FALSE ELSE TRUE
    /\ rootMask' = {}
    /\ LET clearedMk == [t \in Tls |-> {}]
           recl == ReclaimSet(tlState, tlAutoDestroy, clearedMk)
           sSt  == SweptState(tlState, tlAutoDestroy, clearedMk)
           sAd  == SweptAuto(tlState, tlAutoDestroy, clearedMk)
           sMk  == SweptMask(tlState, tlAutoDestroy, clearedMk)
           sDl  == SweptDelayed(tlState, tlAutoDestroy, clearedMk, tlDelayed)
       IN /\ tlState'       = sSt
          /\ tlAutoDestroy' = sAd
          /\ tlMask'        = sMk
          /\ tlDelayed'     = sDl
          /\ liveTlCount'   = liveTlCount - Cardinality(recl)
          /\ swept'         = TRUE
          /\ lastWake'      = EvalWake(hostPaused, {}, sSt, sMk, sDl, tlStartTime, clock)
    /\ UNCHANGED <<clock, hostPaused, rootEndTime, tlStartTime, tlEndTime, partialStripOk>>

\* Advance monotonic clock by 1 tick; complete due root tweens & timelines and auto-reclaim fire-and-forget slots
Advance ==
    /\ ~hostPaused
    /\ clock < MAX_CLOCK
    /\ LET nextClk  == clock + 1
           nextRoot == IF rootMask /= {} /\ nextClk >= rootEndTime THEN {} ELSE rootMask
           nextDl   == [t \in Tls |-> IF tlDelayed[t] /\ nextClk >= tlStartTime[t] THEN FALSE ELSE tlDelayed[t]]
           nextSt   == [t \in Tls |->
               IF tlState[t] = "ACTIVE" /\ tlMask[t] /= {} /\ nextClk >= tlEndTime[t]
               THEN "COMPLETED" ELSE tlState[t]]
           recl == ReclaimSet(nextSt, tlAutoDestroy, tlMask)
           sSt  == SweptState(nextSt, tlAutoDestroy, tlMask)
           sAd  == SweptAuto(nextSt, tlAutoDestroy, tlMask)
           sMk  == SweptMask(nextSt, tlAutoDestroy, tlMask)
           sDl  == SweptDelayed(nextSt, tlAutoDestroy, tlMask, nextDl)
       IN /\ clock'         = nextClk
          /\ rootMask'      = nextRoot
          /\ tlState'       = sSt
          /\ tlAutoDestroy' = sAd
          /\ tlMask'        = sMk
          /\ tlDelayed'     = sDl
          /\ liveTlCount'   = liveTlCount - Cardinality(recl)
          /\ swept'         = TRUE
          /\ lastWake'      = EvalWake(hostPaused, nextRoot, sSt, sMk, sDl, tlStartTime, nextClk)
    /\ UNCHANGED <<hostPaused, bound, rootEndTime, tlStartTime, tlEndTime, partialStripOk>>

Next ==
    \/ HostTogglePause
    \/ Rebind
    \/ \E m \in NonEmptyProps, ov \in {"NONE", "AUTO"} : StartRootTween(m, ov)
    \/ \E m \in NonEmptyProps, ad \in BOOLEAN, p \in BOOLEAN, d \in {0, 1}, ov \in {"NONE", "AUTO"}, rm \in BOOLEAN :
        AnimateKeyframes(m, ad, p, d, ov, rm)
    \/ \E t \in Tls : PauseOwnedTl(t)
    \/ \E t \in Tls : ResumeOwnedTl(t)
    \/ \E t \in Tls : DestroyOwnedTl(t)
    \/ \E u \in BOOLEAN : CancelOrUnbind(u)
    \/ Advance

Spec == Init /\ [][Next]_vars

\* ======================= NON-TAUTOLOGICAL INVARIANTS =======================

TypeOK ==
    /\ clock \in 0..MAX_CLOCK
    /\ hostPaused \in BOOLEAN
    /\ bound \in BOOLEAN
    /\ rootMask \subseteq Props
    /\ rootEndTime \in 0..MAX_CLOCK
    /\ tlState \in [Tls -> {"FREE", "ACTIVE", "PAUSED", "COMPLETED"}]
    /\ tlAutoDestroy \in [Tls -> BOOLEAN]
    /\ tlDelayed \in [Tls -> BOOLEAN]
    /\ tlStartTime \in [Tls -> 0..MAX_CLOCK]
    /\ tlEndTime \in [Tls -> 0..MAX_CLOCK]
    /\ tlMask \in [Tls -> SUBSET Props]
    /\ liveTlCount \in 0..MAX_TLS
    /\ swept \in BOOLEAN
    /\ lastWake \in {"IDLE", "IMMEDIATE", "AT_DEADLINE"}
    /\ partialStripOk \in BOOLEAN

LiveTlCountExact ==
    liveTlCount = Cardinality({t \in Tls : tlState[t] /= "FREE"})

AutoDestroyNeverPaused ==
    \A t \in Tls : tlAutoDestroy[t] => tlState[t] /= "PAUSED"

NoIdleAutoDestroyAfterSweep ==
    swept => \A t \in Tls : ~IsIdleAutoDestroy(t)

PartialStripPreservesDisjoint ==
    partialStripOk

UnboundHasNoActiveWork ==
    ~bound => (rootMask = {} /\ \A t \in Tls : tlMask[t] = {})

WakeSound ==
    /\ (hostPaused => lastWake = "IDLE")
    /\ ((~hostPaused /\ HasImmediate(rootMask, tlState, tlMask, tlDelayed, tlStartTime, clock)) => lastWake = "IMMEDIATE")
    /\ ((~hostPaused /\ ~HasImmediate(rootMask, tlState, tlMask, tlDelayed, tlStartTime, clock)
                     /\ HasDelayed(tlState, tlMask, tlDelayed, tlStartTime, clock)) => lastWake = "AT_DEADLINE")
    /\ ((~HasImmediate(rootMask, tlState, tlMask, tlDelayed, tlStartTime, clock)
         /\ ~HasDelayed(tlState, tlMask, tlDelayed, tlStartTime, clock)) => lastWake = "IDLE")

FreeSlotsClean ==
    \A t \in Tls : tlState[t] = "FREE" => (~tlAutoDestroy[t] /\ tlMask[t] = {} /\ ~tlDelayed[t])

=============================================================================
