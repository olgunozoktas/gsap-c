--------------------------- MODULE GsapHostNested ---------------------------
(*
 * Formal TLA+ Specification #9 for GSAP-C Native GPUI Host Nested Timelines,
 * Cycle Rejection, Runtime Repeat/Yoyo, Start Delay, Total Progress Seek,
 * Recursive Subtree Destroy, and Non-Tautological Duration/Wake Soundness.
 *
 * Models include/gsap_host.h + src/gsap_host.c + src/gsap_core.c:
 *   - gsap_host_tl_create / gsap_host_tl_add / gsap_host_tl_add_tl
 *   - gsap_host_tl_set_repeat / gsap_host_tl_set_delay / gsap_host_tl_seek_total_progress
 *   - gsap_host_tl_play / pause / restart / destroy
 *   - gsap_timeline_reparent (cycle check + incremental bottom-up duration & raw_time clamp)
 *   - clear_tl_subtree_meta + kill_timeline_recursive (subtree reclamation)
 *   - gsap_host_next_wake (IDLE / AT_DEADLINE / IMMEDIATE via incremental root counts)
 *
 * Non-tautology guarantees (Audit #14 T-1 / T-2):
 *   - Actions NEVER call the global TrueDur oracle; they execute incremental bottom-up
 *     PropagateDurUp mirroring C's recompute_timeline_duration_depth(), and invariant
 *     ParentDurationExact verifies dur[t] = TrueDur(...) independently.
 *   - Actions NEVER call a global scan for wakeKind; they maintain incremental
 *     activeRootCount / delayedRootCount by per-node delta, and WakeSoundness verifies
 *     wakeKind against independent quantifiers over TLS.
 *)
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS
    TLS,        \* Model values for timeline slots, e.g. {t1, t2, t3}
    ROOT,       \* Model value for root slot 0
    MAX_OFF,    \* Max parent-relative child offset (e.g. 1)
    MAX_REP     \* Max repeat count (e.g. 1)

VARIABLES
    live,             \* [TLS -> BOOLEAN]
    parent,           \* [TLS -> TLS \cup {ROOT}]
    tlState,          \* [TLS -> {"FREE", "ACTIVE", "PAUSED", "COMPLETED"}]
    hasTween,         \* [TLS -> BOOLEAN] (direct tween of duration 1 at offset 0)
    offset,           \* [TLS -> 0..MAX_OFF] (parent-relative start_time)
    rep,              \* [TLS -> 0..MAX_REP]
    delayed,          \* [TLS -> BOOLEAN] (unstarted root timeline with future start_time)
    dur,              \* [TLS -> Nat] (materialized single-cycle duration via PropagateDurUp)
    rawTime,          \* [TLS -> Nat] (root-clock elapsed raw time)
    liveCount,        \* 0..Cardinality(TLS)
    activeRootCount,  \* Incremental count of immediately runnable root timelines
    delayedRootCount, \* Incremental count of delayed active root timelines
    wakeKind          \* {"IDLE", "AT_DEADLINE", "IMMEDIATE"}

vars == <<live, parent, tlState, hasTween, offset, rep, delayed, dur, rawTime,
          liveCount, activeRootCount, delayedRootCount, wakeKind>>

PermSym == Permutations(TLS)

Max2(a, b) == IF a >= b THEN a ELSE b

RECURSIVE MaxSet(_)
MaxSet(S) ==
    IF S = {} THEN 0
    ELSE LET x == CHOOSE y \in S : TRUE
         IN Max2(x, MaxSet(S \ {x}))

\* Bounded ancestor walk up to depth |TLS| (mirrors C cycle check loop)
RECURSIVE AncestorAt(_, _, _)
AncestorAt(pMap, node, steps) ==
    IF node = ROOT \/ steps = 0 THEN node
    ELSE AncestorAt(pMap, pMap[node], steps - 1)

ReachesIn(pMap, start, target, maxSteps) ==
    \E k \in 1..maxSteps : AncestorAt(pMap, start, k) = target

IsSelfOrAncestor(pMap, anc, node) ==
    anc = node \/ ReachesIn(pMap, node, anc, Cardinality(TLS))

TotalDurOf(dVal, rVal) == dVal * (rVal + 1)

\* Ground-truth single-cycle duration computed purely from tree structure (used ONLY by invariant!)
RECURSIVE TrueDurAt(_, _, _, _, _, _, _)
TrueDurAt(liveM, pMap, twM, offM, repM, node, depth) ==
    IF ~liveM[node] \/ depth = 0 THEN 0
    ELSE LET base == IF twM[node] THEN 1 ELSE 0
             children == { c \in TLS : liveM[c] /\ pMap[c] = node }
             childEnds == { offM[c] + TrueDurAt(liveM, pMap, twM, offM, repM, c, depth - 1) * (repM[c] + 1) : c \in children }
         IN Max2(base, MaxSet(childEnds))

TrueDur(liveM, pMap, twM, offM, repM, node) ==
    TrueDurAt(liveM, pMap, twM, offM, repM, node, Cardinality(TLS) + 1)

\* Incremental bottom-up duration propagation (mirrors C recompute_timeline_duration_depth)
\* Reads ONLY immediate children's cached durM[c], then walks up to pMap[node].
RECURSIVE PropagateDurUp(_, _, _, _, _, _, _, _)
PropagateDurUp(liveM, pMap, twM, offM, repM, durM, node, depth) ==
    IF node = ROOT \/ depth = 0 \/ ~liveM[node] THEN durM
    ELSE LET base == IF twM[node] THEN 1 ELSE 0
             children == { c \in TLS : liveM[c] /\ pMap[c] = node }
             childEnds == { offM[c] + TotalDurOf(durM[c], repM[c]) : c \in children }
             newDur == Max2(base, MaxSet(childEnds))
             durNext == [durM EXCEPT ![node] = newDur]
         IN PropagateDurUp(liveM, pMap, twM, offM, repM, durNext, pMap[node], depth - 1)

\* Incremental bottom-up raw_time clamping (mirrors C clamp_timeline_raw_time)
RECURSIVE ClampRawUp(_, _, _, _, _, _, _)
ClampRawUp(liveM, pMap, durM, repM, rtM, node, depth) ==
    IF node = ROOT \/ depth = 0 \/ ~liveM[node] THEN rtM
    ELSE LET rtNext ==
                 IF pMap[node] = ROOT /\ rtM[node] > TotalDurOf(durM[node], repM[node])
                 THEN [rtM EXCEPT ![node] = TotalDurOf(durM[node], repM[node])]
                 ELSE rtM
         IN ClampRawUp(liveM, pMap, durM, repM, rtNext, pMap[node], depth - 1)

\* Per-node contribution to incremental root wake counters
IsActiveRoot(liveM, pMap, stM, delM, durM, x) ==
    liveM[x] /\ pMap[x] = ROOT /\ stM[x] = "ACTIVE" /\ durM[x] > 0 /\ ~delM[x]

IsDelayedRoot(liveM, pMap, stM, delM, durM, x) ==
    liveM[x] /\ pMap[x] = ROOT /\ stM[x] = "ACTIVE" /\ durM[x] > 0 /\ delM[x]

ActiveBit(liveM, pMap, stM, delM, durM, x) ==
    IF IsActiveRoot(liveM, pMap, stM, delM, durM, x) THEN 1 ELSE 0

DelayedBit(liveM, pMap, stM, delM, durM, x) ==
    IF IsDelayedRoot(liveM, pMap, stM, delM, durM, x) THEN 1 ELSE 0

\* Sum of per-node bit deltas over the affected set S (incremental O(|S|) update)
RECURSIVE SumActiveDelta(_, _, _, _, _, _, _, _, _, _, _)
SumActiveDelta(S, l0, p0, s0, d0, u0, l1, p1, s1, d1, u1) ==
    IF S = {} THEN 0
    ELSE LET x == CHOOSE y \in S : TRUE
         IN (ActiveBit(l1, p1, s1, d1, u1, x) - ActiveBit(l0, p0, s0, d0, u0, x))
            + SumActiveDelta(S \ {x}, l0, p0, s0, d0, u0, l1, p1, s1, d1, u1)

RECURSIVE SumDelayedDelta(_, _, _, _, _, _, _, _, _, _, _)
SumDelayedDelta(S, l0, p0, s0, d0, u0, l1, p1, s1, d1, u1) ==
    IF S = {} THEN 0
    ELSE LET x == CHOOSE y \in S : TRUE
         IN (DelayedBit(l1, p1, s1, d1, u1, x) - DelayedBit(l0, p0, s0, d0, u0, x))
            + SumDelayedDelta(S \ {x}, l0, p0, s0, d0, u0, l1, p1, s1, d1, u1)

WakeFromCounts(actC, delC) ==
    IF actC > 0 THEN "IMMEDIATE"
    ELSE IF delC > 0 THEN "AT_DEADLINE"
    ELSE "IDLE"

\* Ancestor root of a live node (or node itself if root)
RootOf(pMap, node) ==
    IF node = ROOT THEN ROOT
    ELSE LET r == CHOOSE x \in TLS : (x = node \/ ReachesIn(pMap, node, x, Cardinality(TLS))) /\ pMap[x] = ROOT
         IN r

Init ==
    /\ live             = [t \in TLS |-> FALSE]
    /\ parent           = [t \in TLS |-> ROOT]
    /\ tlState          = [t \in TLS |-> "FREE"]
    /\ hasTween         = [t \in TLS |-> FALSE]
    /\ offset           = [t \in TLS |-> 0]
    /\ rep              = [t \in TLS |-> 0]
    /\ delayed          = [t \in TLS |-> FALSE]
    /\ dur              = [t \in TLS |-> 0]
    /\ rawTime          = [t \in TLS |-> 0]
    /\ liveCount        = 0
    /\ activeRootCount  = 0
    /\ delayedRootCount = 0
    /\ wakeKind         = "IDLE"

CreateTl(t, paused) ==
    /\ ~live[t]
    /\ LET live1 == [live EXCEPT ![t] = TRUE]
           st1   == [tlState EXCEPT ![t] = IF paused THEN "PAUSED" ELSE "ACTIVE"]
           p1    == [parent EXCEPT ![t] = ROOT]
           del1  == [delayed EXCEPT ![t] = FALSE]
           dur1  == [dur EXCEPT ![t] = 0]
       IN /\ live'             = live1
          /\ parent'           = p1
          /\ tlState'          = st1
          /\ hasTween'         = [hasTween EXCEPT ![t] = FALSE]
          /\ offset'           = [offset EXCEPT ![t] = 0]
          /\ rep'              = [rep EXCEPT ![t] = 0]
          /\ delayed'          = del1
          /\ dur'              = dur1
          /\ rawTime'          = [rawTime EXCEPT ![t] = 0]
          /\ liveCount'        = liveCount + 1
          /\ activeRootCount'  = activeRootCount
          /\ delayedRootCount' = delayedRootCount
          /\ wakeKind'         = WakeFromCounts(activeRootCount, delayedRootCount)

AddTween(t) ==
    /\ live[t]
    /\ ~hasTween[t]
    /\ LET tw1  == [hasTween EXCEPT ![t] = TRUE]
           dur1 == PropagateDurUp(live, parent, tw1, offset, rep, dur, t, Cardinality(TLS) + 1)
           r    == RootOf(parent, t)
           ac1  == activeRootCount + SumActiveDelta({r}, live, parent, tlState, delayed, dur, live, parent, tlState, delayed, dur1)
           dc1  == delayedRootCount + SumDelayedDelta({r}, live, parent, tlState, delayed, dur, live, parent, tlState, delayed, dur1)
       IN /\ hasTween'         = tw1
          /\ dur'              = dur1
          /\ activeRootCount'  = ac1
          /\ delayedRootCount' = dc1
          /\ wakeKind'         = WakeFromCounts(ac1, dc1)
          /\ UNCHANGED <<live, parent, tlState, offset, rep, delayed, rawTime, liveCount>>

ReparentTl(child, newParent, atPos) ==
    /\ live[child]
    /\ live[newParent]
    /\ child # newParent
    /\ atPos \in 0..MAX_OFF
    /\ ~IsSelfOrAncestor(parent, child, newParent)  \* Cycle check!
    /\ LET oldParent == parent[child]
           oldRoot   == IF oldParent = ROOT THEN child ELSE RootOf(parent, oldParent)
           newRoot   == RootOf(parent, newParent)
           p1        == [parent EXCEPT ![child] = newParent]
           off1      == [offset EXCEPT ![child] = atPos]
           rt1       == [rawTime EXCEPT ![child] = 0]
           del1      == [delayed EXCEPT ![child] = FALSE]
           st1       == [tlState EXCEPT ![child] = IF tlState[child] = "COMPLETED" THEN "ACTIVE" ELSE tlState[child]]
           durA      == IF oldParent # ROOT /\ oldParent # newParent
                        THEN PropagateDurUp(live, p1, hasTween, off1, rep, dur, oldParent, Cardinality(TLS) + 1)
                        ELSE dur
           dur1      == PropagateDurUp(live, p1, hasTween, off1, rep, durA, newParent, Cardinality(TLS) + 1)
           rtA       == IF oldParent # ROOT /\ oldParent # newParent
                        THEN ClampRawUp(live, p1, dur1, rep, rt1, oldParent, Cardinality(TLS) + 1)
                        ELSE rt1
           rt2       == ClampRawUp(live, p1, dur1, rep, rtA, newParent, Cardinality(TLS) + 1)
           affected  == {child, oldRoot, newRoot}
           ac1       == activeRootCount + SumActiveDelta(affected, live, parent, tlState, delayed, dur, live, p1, st1, del1, dur1)
           dc1       == delayedRootCount + SumDelayedDelta(affected, live, parent, tlState, delayed, dur, live, p1, st1, del1, dur1)
       IN /\ parent'           = p1
          /\ offset'           = off1
          /\ rawTime'          = rt2
          /\ delayed'          = del1
          /\ tlState'          = st1
          /\ dur'              = dur1
          /\ activeRootCount'  = ac1
          /\ delayedRootCount' = dc1
          /\ wakeKind'         = WakeFromCounts(ac1, dc1)
          /\ UNCHANGED <<live, hasTween, rep, liveCount>>

SetRepeat(t, newRep) ==
    /\ live[t]
    /\ newRep \in 0..MAX_REP
    /\ newRep # rep[t]
    /\ LET rep1 == [rep EXCEPT ![t] = newRep]
           dur1 == IF parent[t] # ROOT
                   THEN PropagateDurUp(live, parent, hasTween, offset, rep1, dur, parent[t], Cardinality(TLS) + 1)
                   ELSE dur
           rt1  == ClampRawUp(live, parent, dur1, rep1, rawTime, t, Cardinality(TLS) + 1)
           r    == RootOf(parent, t)
           ac1  == activeRootCount + SumActiveDelta({r}, live, parent, tlState, delayed, dur, live, parent, tlState, delayed, dur1)
           dc1  == delayedRootCount + SumDelayedDelta({r}, live, parent, tlState, delayed, dur, live, parent, tlState, delayed, dur1)
       IN /\ rep'              = rep1
          /\ dur'              = dur1
          /\ rawTime'          = rt1
          /\ activeRootCount'  = ac1
          /\ delayedRootCount' = dc1
          /\ wakeKind'         = WakeFromCounts(ac1, dc1)
          /\ UNCHANGED <<live, parent, tlState, hasTween, offset, delayed, liveCount>>

SetDelay(t) ==
    /\ live[t]
    /\ parent[t] = ROOT
    /\ rawTime[t] = 0
    /\ ~delayed[t]
    /\ LET del1 == [delayed EXCEPT ![t] = TRUE]
           ac1  == activeRootCount + SumActiveDelta({t}, live, parent, tlState, delayed, dur, live, parent, tlState, del1, dur)
           dc1  == delayedRootCount + SumDelayedDelta({t}, live, parent, tlState, delayed, dur, live, parent, tlState, del1, dur)
       IN /\ delayed'          = del1
          /\ activeRootCount'  = ac1
          /\ delayedRootCount' = dc1
          /\ wakeKind'         = WakeFromCounts(ac1, dc1)
          /\ UNCHANGED <<live, parent, tlState, hasTween, offset, rep, dur, rawTime, liveCount>>

FireDelay(t) ==
    /\ live[t]
    /\ parent[t] = ROOT
    /\ delayed[t]
    /\ LET del1 == [delayed EXCEPT ![t] = FALSE]
           ac1  == activeRootCount + SumActiveDelta({t}, live, parent, tlState, delayed, dur, live, parent, tlState, del1, dur)
           dc1  == delayedRootCount + SumDelayedDelta({t}, live, parent, tlState, delayed, dur, live, parent, tlState, del1, dur)
       IN /\ delayed'          = del1
          /\ activeRootCount'  = ac1
          /\ delayedRootCount' = dc1
          /\ wakeKind'         = WakeFromCounts(ac1, dc1)
          /\ UNCHANGED <<live, parent, tlState, hasTween, offset, rep, dur, rawTime, liveCount>>

SeekTotalProgress(t, toEnd) ==
    /\ live[t]
    /\ parent[t] = ROOT
    /\ dur[t] > 0
    /\ LET tot  == TotalDurOf(dur[t], rep[t])
           newR == IF toEnd THEN tot ELSE 0
           rt1  == [rawTime EXCEPT ![t] = newR]
           del1 == [delayed EXCEPT ![t] = FALSE]
           st1  == IF toEnd /\ tlState[t] = "ACTIVE"
                   THEN [tlState EXCEPT ![t] = "COMPLETED"]
                   ELSE IF ~toEnd /\ tlState[t] = "COMPLETED"
                   THEN [tlState EXCEPT ![t] = "ACTIVE"]
                   ELSE tlState
           ac1  == activeRootCount + SumActiveDelta({t}, live, parent, tlState, delayed, dur, live, parent, st1, del1, dur)
           dc1  == delayedRootCount + SumDelayedDelta({t}, live, parent, tlState, delayed, dur, live, parent, st1, del1, dur)
       IN /\ rawTime'          = rt1
          /\ delayed'          = del1
          /\ tlState'          = st1
          /\ activeRootCount'  = ac1
          /\ delayedRootCount' = dc1
          /\ wakeKind'         = WakeFromCounts(ac1, dc1)
          /\ UNCHANGED <<live, parent, hasTween, offset, rep, dur, liveCount>>

PlayTl(t) ==
    /\ live[t]
    /\ tlState[t] \in {"PAUSED", "COMPLETED"}
    /\ LET tot == TotalDurOf(dur[t], rep[t])
           alreadyDone == (parent[t] = ROOT /\ tlState[t] = "COMPLETED" /\ dur[t] > 0 /\ rawTime[t] >= tot)
           st1 == IF alreadyDone THEN tlState ELSE [tlState EXCEPT ![t] = "ACTIVE"]
           ac1 == activeRootCount + SumActiveDelta({t}, live, parent, tlState, delayed, dur, live, parent, st1, delayed, dur)
           dc1 == delayedRootCount + SumDelayedDelta({t}, live, parent, tlState, delayed, dur, live, parent, st1, delayed, dur)
       IN /\ tlState'          = st1
          /\ activeRootCount'  = ac1
          /\ delayedRootCount' = dc1
          /\ wakeKind'         = WakeFromCounts(ac1, dc1)
          /\ UNCHANGED <<live, parent, hasTween, offset, rep, delayed, dur, rawTime, liveCount>>

PauseTl(t) ==
    /\ live[t]
    /\ tlState[t] = "ACTIVE"
    /\ LET st1 == [tlState EXCEPT ![t] = "PAUSED"]
           ac1 == activeRootCount + SumActiveDelta({t}, live, parent, tlState, delayed, dur, live, parent, st1, delayed, dur)
           dc1 == delayedRootCount + SumDelayedDelta({t}, live, parent, tlState, delayed, dur, live, parent, st1, delayed, dur)
       IN /\ tlState'          = st1
          /\ activeRootCount'  = ac1
          /\ delayedRootCount' = dc1
          /\ wakeKind'         = WakeFromCounts(ac1, dc1)
          /\ UNCHANGED <<live, parent, hasTween, offset, rep, delayed, dur, rawTime, liveCount>>

RestartTl(t) ==
    /\ live[t]
    /\ LET rt1  == [rawTime EXCEPT ![t] = 0]
           del1 == [delayed EXCEPT ![t] = FALSE]
           st1  == [tlState EXCEPT ![t] = "ACTIVE"]
           ac1  == activeRootCount + SumActiveDelta({t}, live, parent, tlState, delayed, dur, live, parent, st1, del1, dur)
           dc1  == delayedRootCount + SumDelayedDelta({t}, live, parent, tlState, delayed, dur, live, parent, st1, del1, dur)
       IN /\ rawTime'          = rt1
          /\ delayed'          = del1
          /\ tlState'          = st1
          /\ activeRootCount'  = ac1
          /\ delayedRootCount' = dc1
          /\ wakeKind'         = WakeFromCounts(ac1, dc1)
          /\ UNCHANGED <<live, parent, hasTween, offset, rep, dur, liveCount>>

AdvanceRoot ==
    /\ wakeKind = "IMMEDIATE"
    /\ LET rt1 == [t \in TLS |->
                      IF IsActiveRoot(live, parent, tlState, delayed, dur, t)
                      THEN LET nextT == rawTime[t] + 1
                               tot   == TotalDurOf(dur[t], rep[t])
                           IN IF nextT >= tot THEN tot ELSE nextT
                      ELSE rawTime[t]]
           st1 == [t \in TLS |->
                      IF IsActiveRoot(live, parent, tlState, delayed, dur, t) /\ rt1[t] >= TotalDurOf(dur[t], rep[t])
                      THEN "COMPLETED"
                      ELSE tlState[t]]
           ac1 == activeRootCount + SumActiveDelta(TLS, live, parent, tlState, delayed, dur, live, parent, st1, delayed, dur)
           dc1 == delayedRootCount + SumDelayedDelta(TLS, live, parent, tlState, delayed, dur, live, parent, st1, delayed, dur)
       IN /\ rawTime'          = rt1
          /\ tlState'          = st1
          /\ activeRootCount'  = ac1
          /\ delayedRootCount' = dc1
          /\ wakeKind'         = WakeFromCounts(ac1, dc1)
          /\ UNCHANGED <<live, parent, hasTween, offset, rep, delayed, dur, liveCount>>

DestroyTl(t) ==
    /\ live[t]
    /\ LET oldParent == parent[t]
           oldRoot   == IF oldParent = ROOT THEN t ELSE RootOf(parent, oldParent)
           killed    == { x \in TLS : live[x] /\ IsSelfOrAncestor(parent, t, x) }
           live1     == [x \in TLS |-> IF x \in killed THEN FALSE ELSE live[x]]
           p1        == [x \in TLS |-> IF x \in killed THEN ROOT ELSE parent[x]]
           st1       == [x \in TLS |-> IF x \in killed THEN "FREE" ELSE tlState[x]]
           tw1       == [x \in TLS |-> IF x \in killed THEN FALSE ELSE hasTween[x]]
           off1      == [x \in TLS |-> IF x \in killed THEN 0 ELSE offset[x]]
           rep1      == [x \in TLS |-> IF x \in killed THEN 0 ELSE rep[x]]
           del1      == [x \in TLS |-> IF x \in killed THEN FALSE ELSE delayed[x]]
           rt1       == [x \in TLS |-> IF x \in killed THEN 0 ELSE rawTime[x]]
           dur0      == [x \in TLS |-> IF x \in killed THEN 0 ELSE dur[x]]
           dur1      == IF oldParent # ROOT
                        THEN PropagateDurUp(live1, p1, tw1, off1, rep1, dur0, oldParent, Cardinality(TLS) + 1)
                        ELSE dur0
           rt2       == IF oldParent # ROOT
                        THEN ClampRawUp(live1, p1, dur1, rep1, rt1, oldParent, Cardinality(TLS) + 1)
                        ELSE rt1
           affected  == killed \cup {oldRoot}
           ac1       == activeRootCount + SumActiveDelta(affected, live, parent, tlState, delayed, dur, live1, p1, st1, del1, dur1)
           dc1       == delayedRootCount + SumDelayedDelta(affected, live, parent, tlState, delayed, dur, live1, p1, st1, del1, dur1)
       IN /\ live'             = live1
          /\ parent'           = p1
          /\ tlState'          = st1
          /\ hasTween'         = tw1
          /\ offset'           = off1
          /\ rep'              = rep1
          /\ delayed'          = del1
          /\ dur'              = dur1
          /\ rawTime'          = rt2
          /\ liveCount'        = liveCount - Cardinality(killed)
          /\ activeRootCount'  = ac1
          /\ delayedRootCount' = dc1
          /\ wakeKind'         = WakeFromCounts(ac1, dc1)

Next ==
    \/ \E t \in TLS, p \in BOOLEAN : CreateTl(t, p)
    \/ \E t \in TLS : AddTween(t)
    \/ \E c \in TLS, p \in TLS, at \in 0..MAX_OFF : ReparentTl(c, p, at)
    \/ \E t \in TLS, r \in 0..MAX_REP : SetRepeat(t, r)
    \/ \E t \in TLS : SetDelay(t)
    \/ \E t \in TLS : FireDelay(t)
    \/ \E t \in TLS, e \in BOOLEAN : SeekTotalProgress(t, e)
    \/ \E t \in TLS : PlayTl(t)
    \/ \E t \in TLS : PauseTl(t)
    \/ \E t \in TLS : RestartTl(t)
    \/ AdvanceRoot
    \/ \E t \in TLS : DestroyTl(t)

Spec == Init /\ [][Next]_vars

\* ======================== NON-TAUTOLOGICAL INVARIANTS ========================

TypeOK ==
    /\ live \in [TLS -> BOOLEAN]
    /\ parent \in [TLS -> TLS \cup {ROOT}]
    /\ tlState \in [TLS -> {"FREE", "ACTIVE", "PAUSED", "COMPLETED"}]
    /\ hasTween \in [TLS -> BOOLEAN]
    /\ offset \in [TLS -> 0..MAX_OFF]
    /\ rep \in [TLS -> 0..MAX_REP]
    /\ delayed \in [TLS -> BOOLEAN]
    /\ liveCount \in 0..Cardinality(TLS)
    /\ activeRootCount \in 0..Cardinality(TLS)
    /\ delayedRootCount \in 0..Cardinality(TLS)
    /\ wakeKind \in {"IDLE", "AT_DEADLINE", "IMMEDIATE"}

TreeAcyclic ==
    \A t \in TLS : live[t] => ~ReachesIn(parent, t, t, Cardinality(TLS))

NoOrphanChildren ==
    \A t \in TLS : (live[t] /\ parent[t] # ROOT) => live[parent[t]]

LiveCountExact ==
    liveCount = Cardinality({ t \in TLS : live[t] })

DeadCanonical ==
    \A t \in TLS : ~live[t] =>
        /\ tlState[t] = "FREE"
        /\ parent[t] = ROOT
        /\ hasTween[t] = FALSE
        /\ offset[t] = 0
        /\ rep[t] = 0
        /\ delayed[t] = FALSE
        /\ dur[t] = 0
        /\ rawTime[t] = 0

\* Non-tautological: compares incremental bottom-up PropagateDurUp cache vs global TrueDur tree oracle
ParentDurationExact ==
    \A t \in TLS : dur[t] = TrueDur(live, parent, hasTween, offset, rep, t)

\* Root raw_time never exceeds total duration even after shrinking child repeat, reparent, or destroy
RawTimeBounded ==
    \A t \in TLS : (live[t] /\ parent[t] = ROOT) => rawTime[t] <= TotalDurOf(dur[t], rep[t])

NestedChildNeverDrivesOwnRootClock ==
    \A t \in TLS : (live[t] /\ parent[t] # ROOT) => (rawTime[t] = 0 /\ ~delayed[t])

\* Non-tautological: verifies incremental root counts & 3-way wakeKind against independent scans
WakeSoundness ==
    /\ activeRootCount = Cardinality({ t \in TLS : IsActiveRoot(live, parent, tlState, delayed, dur, t) })
    /\ delayedRootCount = Cardinality({ t \in TLS : IsDelayedRoot(live, parent, tlState, delayed, dur, t) })
    /\ (wakeKind = "IMMEDIATE") <=> (\E t \in TLS : IsActiveRoot(live, parent, tlState, delayed, dur, t))
    /\ (wakeKind = "AT_DEADLINE") <=>
           (~(\E t \in TLS : IsActiveRoot(live, parent, tlState, delayed, dur, t))
            /\ (\E t \in TLS : IsDelayedRoot(live, parent, tlState, delayed, dur, t)))
    /\ (wakeKind = "IDLE") <=>
           (~(\E t \in TLS : IsActiveRoot(live, parent, tlState, delayed, dur, t))
            /\ ~(\E t \in TLS : IsDelayedRoot(live, parent, tlState, delayed, dur, t)))

=============================================================================
