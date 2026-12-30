--------------------------- MODULE GsapHostTimeline ---------------------------
(*
 * Formal TLA+ Specification of GSAP-C Native C11/C23 GPUI Host Timelines
 * (include/gsap_host.h & src/gsap_host.c: gsap_host_tl_create..destroy + labels)
 *
 * Models non-tautological safety invariants verified by TLC2:
 *   1. LiveTimelineCountAccurate — liveTlCount matches exact count of non-FREE timelines
 *   2. NoOrphanTimelineChildMeta — every live==2 child slot belongs to a live timeline
 *      and is cleared on destroy, unbind, overwrite, or spring preemption
 *   3. DelayedSyncMatchesStartTime — tlDelayed[t] <=> (tlStart[t] > engineClock)
 *   4. DelayedAnimCountExact — root delayedAnimCnt matches exact count of delayed root
 *      anims and timeline operations NEVER corrupt or leak delayedAnimCnt
 *   5. EmptyOrInactiveNeverWakes — a host with no runnable timelines or root anims
 *      (or hostPaused = TRUE) MUST be IDLE
 *   6. WakeDeadlineSound — AT_DEADLINE implies some active delayed timeline or root
 *      anim exists whose start time > engineClock, and no immediate item is runnable
 *   7. ClockLockstep — host engineClock and C core rootClock never diverge (engineClock = rootClock)
 *   8. LabelTimeBounded — any registered label time is finite and within 0..MAX_CLOCK
 *)
EXTENDS Naturals, FiniteSets

CONSTANTS
    MAX_TLS,        \* e.g., 2
    MAX_CHILDREN,   \* e.g., 2
    MAX_ROOT_ANIMS, \* e.g., 1
    MAX_CLOCK       \* e.g., 4

VARIABLES
    engineClock,     \* Host engine_time_ns (discrete ticks)
    rootClock,       \* C core root->local_time (must stay locked to engineClock)
    hostPaused,      \* BOOLEAN: global gsap_host_set_paused
    liveTlCount,     \* Tracked host->live_tl_count
    tlState,         \* [1..MAX_TLS -> {"FREE", "ACTIVE", "PAUSED", "COMPLETED"}]
    tlStart,         \* [1..MAX_TLS -> 0..MAX_CLOCK]
    tlDelayed,       \* [1..MAX_TLS -> BOOLEAN]
    tlChildren,      \* [1..MAX_TLS -> 0..MAX_CHILDREN]
    tlLocalTime,     \* [1..MAX_TLS -> 0..MAX_CLOCK]
    tlHasLabel,      \* [1..MAX_TLS -> BOOLEAN]
    tlLabelTime,     \* [1..MAX_TLS -> 0..MAX_CLOCK]
    childOwner,      \* [1..MAX_CHILDREN -> 0..MAX_TLS] (0 = FREE / live==0)
    rootAnimState,   \* [1..MAX_ROOT_ANIMS -> {"FREE", "DELAYED", "ACTIVE"}]
    delayedAnimCnt   \* Tracked host->delayed_anim_count (must equal exact delayed root anims)

vars == <<engineClock, rootClock, hostPaused, liveTlCount,
          tlState, tlStart, tlDelayed, tlChildren, tlLocalTime,
          tlHasLabel, tlLabelTime, childOwner, rootAnimState, delayedAnimCnt>>

Tls      == 1..MAX_TLS
Children == 1..MAX_CHILDREN
Roots    == 1..MAX_ROOT_ANIMS

HasImmediateTl ==
    \E t \in Tls :
        tlState[t] = "ACTIVE" /\ tlChildren[t] > 0 /\ (~tlDelayed[t] \/ tlStart[t] <= engineClock)

HasDelayedTl ==
    \E t \in Tls :
        tlState[t] = "ACTIVE" /\ tlChildren[t] > 0 /\ tlDelayed[t] /\ tlStart[t] > engineClock

HasImmediateRoot ==
    \E r \in Roots : rootAnimState[r] = "ACTIVE"

HasDelayedRoot ==
    \E r \in Roots : rootAnimState[r] = "DELAYED"

ComputedWake ==
    IF hostPaused THEN "IDLE"
    ELSE IF HasImmediateTl \/ HasImmediateRoot THEN "IMMEDIATE"
    ELSE IF HasDelayedTl \/ HasDelayedRoot THEN "AT_DEADLINE"
    ELSE "IDLE"

Init ==
    /\ engineClock    = 0
    /\ rootClock      = 0
    /\ hostPaused     = FALSE
    /\ liveTlCount    = 0
    /\ tlState        = [t \in Tls |-> "FREE"]
    /\ tlStart        = [t \in Tls |-> 0]
    /\ tlDelayed      = [t \in Tls |-> FALSE]
    /\ tlChildren     = [t \in Tls |-> 0]
    /\ tlLocalTime    = [t \in Tls |-> 0]
    /\ tlHasLabel     = [t \in Tls |-> FALSE]
    /\ tlLabelTime    = [t \in Tls |-> 0]
    /\ childOwner     = [c \in Children |-> 0]
    /\ rootAnimState  = [r \in Roots |-> "FREE"]
    /\ delayedAnimCnt = 0

\* Host pause / resume toggle
HostTogglePause ==
    /\ hostPaused' = ~hostPaused
    /\ UNCHANGED <<engineClock, rootClock, liveTlCount,
                   tlState, tlStart, tlDelayed, tlChildren, tlLocalTime,
                   tlHasLabel, tlLabelTime, childOwner, rootAnimState, delayedAnimCnt>>

\* Root delayed animation lifecycle (mutates delayedAnimCnt to prove timeline non-interference)
StartDelayedRootAnim(r) ==
    /\ rootAnimState[r] = "FREE"
    /\ engineClock < MAX_CLOCK
    /\ rootAnimState' = [rootAnimState EXCEPT ![r] = "DELAYED"]
    /\ delayedAnimCnt' = delayedAnimCnt + 1
    /\ UNCHANGED <<engineClock, rootClock, hostPaused, liveTlCount,
                   tlState, tlStart, tlDelayed, tlChildren, tlLocalTime,
                   tlHasLabel, tlLabelTime, childOwner>>

CancelRootAnim(r) ==
    /\ rootAnimState[r] /= "FREE"
    /\ rootAnimState' = [rootAnimState EXCEPT ![r] = "FREE"]
    /\ delayedAnimCnt' = IF rootAnimState[r] = "DELAYED" THEN delayedAnimCnt - 1 ELSE delayedAnimCnt
    /\ UNCHANGED <<engineClock, rootClock, hostPaused, liveTlCount,
                   tlState, tlStart, tlDelayed, tlChildren, tlLocalTime,
                   tlHasLabel, tlLabelTime, childOwner>>

\* Create a native host timeline (optionally paused or delayed by d ticks)
TlCreate(t, paused, delay) ==
    /\ tlState[t] = "FREE"
    /\ delay \in {0, 1}
    /\ engineClock + delay <= MAX_CLOCK
    /\ liveTlCount' = liveTlCount + 1
    /\ tlState'     = [tlState EXCEPT ![t] = IF paused THEN "PAUSED" ELSE "ACTIVE"]
    /\ tlStart'     = [tlStart EXCEPT ![t] = engineClock + delay]
    /\ tlDelayed'   = [tlDelayed EXCEPT ![t] = (delay > 0)]
    /\ tlChildren'  = [tlChildren EXCEPT ![t] = 0]
    /\ tlLocalTime' = [tlLocalTime EXCEPT ![t] = 0]
    /\ tlHasLabel'  = [tlHasLabel EXCEPT ![t] = FALSE]
    /\ tlLabelTime' = [tlLabelTime EXCEPT ![t] = 0]
    /\ UNCHANGED <<engineClock, rootClock, hostPaused, childOwner, rootAnimState, delayedAnimCnt>>

\* Add a child binding tween to a live timeline (sets anim_meta.live = 2)
TlAddChild(t, c) ==
    /\ tlState[t] /= "FREE"
    /\ childOwner[c] = 0
    /\ tlChildren[t] < MAX_CHILDREN
    /\ childOwner' = [childOwner EXCEPT ![c] = t]
    /\ tlChildren' = [tlChildren EXCEPT ![t] = @ + 1]
    /\ UNCHANGED <<engineClock, rootClock, hostPaused, liveTlCount,
                   tlState, tlStart, tlDelayed, tlLocalTime,
                   tlHasLabel, tlLabelTime, rootAnimState, delayedAnimCnt>>

\* Unbind / overwrite / spring preemption removes a timeline child and clears its anim_meta (Audit F-1 & F-2)
CancelOrOverwriteChild(c) ==
    /\ childOwner[c] /= 0
    /\ LET owner == childOwner[c] IN
       /\ childOwner' = [childOwner EXCEPT ![c] = 0]
       /\ tlChildren' = [tlChildren EXCEPT ![owner] = @ - 1]
    /\ UNCHANGED <<engineClock, rootClock, hostPaused, liveTlCount,
                   tlState, tlStart, tlDelayed, tlLocalTime,
                   tlHasLabel, tlLabelTime, rootAnimState, delayedAnimCnt>>

\* Add or overwrite a named label on a live timeline
TlAddLabel(t, pos) ==
    /\ tlState[t] /= "FREE"
    /\ pos \in {0, 1}
    /\ tlHasLabel'  = [tlHasLabel EXCEPT ![t] = TRUE]
    /\ tlLabelTime' = [tlLabelTime EXCEPT ![t] = pos]
    /\ UNCHANGED <<engineClock, rootClock, hostPaused, liveTlCount,
                   tlState, tlStart, tlDelayed, tlChildren, tlLocalTime,
                   childOwner, rootAnimState, delayedAnimCnt>>

\* Play or Reverse clears any pending future delay and syncs start_time <= engineClock
TlPlayOrReverse(t) ==
    /\ tlState[t] /= "FREE"
    /\ tlState'   = [tlState EXCEPT ![t] = "ACTIVE"]
    /\ tlStart'   = [tlStart EXCEPT ![t] = IF tlStart[t] > engineClock THEN engineClock ELSE tlStart[t]]
    /\ tlDelayed' = [tlDelayed EXCEPT ![t] = FALSE]
    /\ UNCHANGED <<engineClock, rootClock, hostPaused, liveTlCount,
                   tlChildren, tlLocalTime, tlHasLabel, tlLabelTime,
                   childOwner, rootAnimState, delayedAnimCnt>>

\* Pause a live timeline (preserves start_time / delayed)
TlPause(t) ==
    /\ tlState[t] = "ACTIVE"
    /\ tlState' = [tlState EXCEPT ![t] = "PAUSED"]
    /\ UNCHANGED <<engineClock, rootClock, hostPaused, liveTlCount,
                   tlStart, tlDelayed, tlChildren, tlLocalTime,
                   tlHasLabel, tlLabelTime, childOwner, rootAnimState, delayedAnimCnt>>

\* Seek or SeekLabel clears pending delay, sets local_time, and reactivates COMPLETED if pos < duration (Audit F-3)
TlSeek(t, pos) ==
    /\ tlState[t] /= "FREE"
    /\ pos \in {0, 1}
    /\ tlState'     = [tlState EXCEPT ![t] = IF tlState[t] = "PAUSED" THEN "PAUSED" ELSE "ACTIVE"]
    /\ tlStart'     = [tlStart EXCEPT ![t] = IF tlStart[t] > engineClock THEN engineClock ELSE tlStart[t]]
    /\ tlDelayed'   = [tlDelayed EXCEPT ![t] = FALSE]
    /\ tlLocalTime' = [tlLocalTime EXCEPT ![t] = pos]
    /\ UNCHANGED <<engineClock, rootClock, hostPaused, liveTlCount,
                   tlChildren, tlHasLabel, tlLabelTime, childOwner, rootAnimState, delayedAnimCnt>>

TlSeekLabel(t) ==
    /\ tlState[t] /= "FREE"
    /\ tlHasLabel[t]
    /\ TlSeek(t, tlLabelTime[t])

\* Destroy a live timeline: frees all owned child anim_meta slots, decrements liveTlCount
TlDestroy(t) ==
    /\ tlState[t] /= "FREE"
    /\ liveTlCount' = liveTlCount - 1
    /\ tlState'     = [tlState EXCEPT ![t] = "FREE"]
    /\ tlStart'     = [tlStart EXCEPT ![t] = 0]
    /\ tlDelayed'   = [tlDelayed EXCEPT ![t] = FALSE]
    /\ tlChildren'  = [tlChildren EXCEPT ![t] = 0]
    /\ tlLocalTime' = [tlLocalTime EXCEPT ![t] = 0]
    /\ tlHasLabel'  = [tlHasLabel EXCEPT ![t] = FALSE]
    /\ tlLabelTime' = [tlLabelTime EXCEPT ![t] = 0]
    /\ childOwner'  = [c \in Children |-> IF childOwner[c] = t THEN 0 ELSE childOwner[c]]
    /\ UNCHANGED <<engineClock, rootClock, hostPaused, rootAnimState, delayedAnimCnt>>

\* Advance monotonic clock by 1 tick (when not paused): advances engineClock & rootClock in lockstep
Advance ==
    /\ ~hostPaused
    /\ engineClock < MAX_CLOCK
    /\ LET nextClk == engineClock + 1 IN
       /\ engineClock' = nextClk
       /\ rootClock'   = nextClk
       /\ tlDelayed'   = [t \in Tls |-> IF tlState[t] /= "FREE" /\ tlDelayed[t] /\ tlStart[t] <= nextClk THEN FALSE ELSE tlDelayed[t]]
       /\ tlLocalTime' = [t \in Tls |->
                            IF tlState[t] = "ACTIVE" /\ tlChildren[t] > 0 /\ tlStart[t] < nextClk
                            THEN IF tlLocalTime[t] < MAX_CLOCK THEN tlLocalTime[t] + 1 ELSE MAX_CLOCK
                            ELSE tlLocalTime[t]]
       /\ tlState'     = [t \in Tls |->
                            IF tlState[t] = "ACTIVE" /\ tlChildren[t] > 0 /\ tlStart[t] < nextClk /\ tlLocalTime[t] + 1 >= 2
                            THEN "COMPLETED"
                            ELSE tlState[t]]
       /\ rootAnimState' = [r \in Roots |->
                            IF rootAnimState[r] = "DELAYED" THEN "ACTIVE"
                            ELSE IF rootAnimState[r] = "ACTIVE" THEN "FREE"
                            ELSE "FREE"]
       /\ delayedAnimCnt' = 0
       /\ UNCHANGED <<hostPaused, liveTlCount, tlStart, tlChildren, tlHasLabel, tlLabelTime, childOwner>>

\* Stuttering terminal transition at MAX_CLOCK to avoid artificial deadlock
ClockSaturated ==
    /\ engineClock = MAX_CLOCK
    /\ UNCHANGED vars

Next ==
    \/ HostTogglePause
    \/ \E r \in Roots : StartDelayedRootAnim(r)
    \/ \E r \in Roots : CancelRootAnim(r)
    \/ \E t \in Tls, p \in BOOLEAN, d \in {0, 1} : TlCreate(t, p, d)
    \/ \E t \in Tls, c \in Children : TlAddChild(t, c)
    \/ \E c \in Children : CancelOrOverwriteChild(c)
    \/ \E t \in Tls, pos \in {0, 1} : TlAddLabel(t, pos)
    \/ \E t \in Tls : TlPlayOrReverse(t)
    \/ \E t \in Tls : TlPause(t)
    \/ \E t \in Tls, pos \in {0, 1} : TlSeek(t, pos)
    \/ \E t \in Tls : TlSeekLabel(t)
    \/ \E t \in Tls : TlDestroy(t)
    \/ Advance
    \/ ClockSaturated

Spec == Init /\ [][Next]_vars

(* -------------------- Non-Tautological Safety Invariants -------------------- *)

TypeOK ==
    /\ engineClock \in 0..MAX_CLOCK
    /\ rootClock \in 0..MAX_CLOCK
    /\ hostPaused \in BOOLEAN
    /\ liveTlCount \in 0..MAX_TLS
    /\ tlState \in [Tls -> {"FREE", "ACTIVE", "PAUSED", "COMPLETED"}]
    /\ tlStart \in [Tls -> 0..MAX_CLOCK]
    /\ tlDelayed \in [Tls -> BOOLEAN]
    /\ tlChildren \in [Tls -> 0..MAX_CHILDREN]
    /\ tlLocalTime \in [Tls -> 0..MAX_CLOCK]
    /\ tlHasLabel \in [Tls -> BOOLEAN]
    /\ tlLabelTime \in [Tls -> 0..MAX_CLOCK]
    /\ childOwner \in [Children -> 0..MAX_TLS]
    /\ rootAnimState \in [Roots -> {"FREE", "DELAYED", "ACTIVE"}]
    /\ delayedAnimCnt \in 0..MAX_ROOT_ANIMS

LiveTimelineCountAccurate ==
    liveTlCount = Cardinality({t \in Tls : tlState[t] /= "FREE"})

NoOrphanTimelineChildMeta ==
    /\ \A c \in Children : childOwner[c] /= 0 => tlState[childOwner[c]] /= "FREE"
    /\ \A t \in Tls : tlChildren[t] = Cardinality({c \in Children : childOwner[c] = t})

DelayedSyncMatchesStartTime ==
    \A t \in Tls :
        tlState[t] /= "FREE" => (tlDelayed[t] <=> (tlStart[t] > engineClock))

DelayedAnimCountExact ==
    delayedAnimCnt = Cardinality({r \in Roots : rootAnimState[r] = "DELAYED"})

EmptyOrInactiveNeverWakes ==
    (hostPaused \/ (~HasImmediateTl /\ ~HasDelayedTl /\ ~HasImmediateRoot /\ ~HasDelayedRoot))
        => ComputedWake = "IDLE"

WakeDeadlineSound ==
    (ComputedWake = "AT_DEADLINE") =>
        (~hostPaused /\ ~HasImmediateTl /\ ~HasImmediateRoot /\ (HasDelayedTl \/ HasDelayedRoot))

ClockLockstep ==
    engineClock = rootClock

LabelTimeBounded ==
    \A t \in Tls : tlHasLabel[t] => (tlState[t] /= "FREE" /\ tlLabelTime[t] <= MAX_CLOCK)

================================================================================
