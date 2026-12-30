--------------------------- MODULE GsapHostShift ---------------------------
EXTENDS Naturals, Integers, FiniteSets

(*
 * 10th Formal Specification for GSAP-C (v3.11.0, Audit #16 Hardened):
 * Exhaustively verifies Native GPUI Host Timeline Batch Shifting
 * (gsap_host_tl_shift_children), Label Removal/Clearing
 * (gsap_host_tl_remove_label / clear_labels), In-Place Zero-Alloc Clearing
 * (gsap_host_tl_clear), Nested Repeat/RepeatDelay Duration Propagation
 * (zero-duration sub-timeline repeat_delay guard), Active Scrub Target Bounds
 * & Ancestor Scrub Cancellation, Raw/Completed State Resync, and Wake Soundness.
 *
 * All 9 invariants are strictly non-tautological: incrementally maintained
 * engine/host state (tlDur, tlRaw, tlCompleted, tlScrubEnd, activeScrubCount)
 * is checked against independent global oracles over the child/label/sub graph.
 *)

CONSTANTS MaxTime, ChildIds, LabelIds

TlIds == {1, 2}

VARIABLES
    childAlive,       \* [ChildIds -> BOOLEAN]
    childOwner,       \* [ChildIds -> TlIds]
    childStart,       \* [ChildIds -> 0..MaxTime]
    childDur,         \* [ChildIds -> 1..2]
    labelAlive,       \* [LabelIds -> BOOLEAN]
    labelOwner,       \* [LabelIds -> TlIds]
    labelTime,        \* [LabelIds -> 0..MaxTime]
    subAlive,         \* BOOLEAN (whether timeline 2 is live)
    subAttached,      \* BOOLEAN (whether timeline 2 is nested inside timeline 1)
    subStart,         \* 0..MaxTime
    subRepeat,        \* 0..1 (nested sub-timeline repeat count)
    subRepeatDelay,   \* 0..1 (nested sub-timeline repeat_delay)
    tlDur,            \* [TlIds -> 0..MaxTime] incrementally maintained duration
    tlRaw,            \* [TlIds -> 0..MaxTime] incrementally maintained raw_time
    tlPaused,         \* [TlIds -> BOOLEAN]
    tlCompleted,      \* [TlIds -> BOOLEAN] explicit completion state
    tlScrub,          \* [TlIds -> BOOLEAN]
    tlScrubEnd,       \* [TlIds -> 0..MaxTime] active scrub target (0 when inactive)
    activeScrubCount  \* 0..2 incrementally maintained active scrub counter

vars == <<childAlive, childOwner, childStart, childDur,
          labelAlive, labelOwner, labelTime,
          subAlive, subAttached, subStart, subRepeat, subRepeatDelay,
          tlDur, tlRaw, tlPaused, tlCompleted, tlScrub, tlScrubEnd, activeScrubCount>>

MaxSet(S) == IF S = {} THEN 0 ELSE CHOOSE x \in S : \A y \in S : x >= y

Clamp0(v) == IF v < 0 THEN 0 ELSE v

\* Total nested contribution of sub-timeline 2 (mirrors C-2 guard: dur = 0 => total = 0 even with repeat_delay > 0!)
SubTotal(d2, rep, rdel) ==
    IF d2 > 0 THEN d2 * (rep + 1) + rdel * rep ELSE 0

\* Independent global oracle for timeline duration
DirectChildEnds(t, ca, co, cs, cd) ==
    { cs[c] + cd[c] : c \in { k \in ChildIds : ca[k] /\ co[k] = t } }

TrueDurSub(ca, co, cs, cd, sa) ==
    IF ~sa THEN 0 ELSE MaxSet(DirectChildEnds(2, ca, co, cs, cd))

TrueDurRoot(ca, co, cs, cd, sa, satt, ss, srep, srdel) ==
    LET ownEnds == DirectChildEnds(1, ca, co, cs, cd)
        subEnd  == IF sa /\ satt THEN { ss + SubTotal(TrueDurSub(ca, co, cs, cd, sa), srep, srdel) } ELSE {}
    IN MaxSet(ownEnds \union subEnd)

TrueDur(t) ==
    IF t = 2 THEN TrueDurSub(childAlive, childOwner, childStart, childDur, subAlive)
    ELSE TrueDurRoot(childAlive, childOwner, childStart, childDur, subAlive, subAttached, subStart, subRepeat, subRepeatDelay)

\* Incremental local recomputation mirroring C recompute_timeline_duration_depth (Audit #16 C-2)
RecomputeOne(t, ca, co, cs, cd, durMap, satt, ss, srep, srdel) ==
    LET ownEnds == DirectChildEnds(t, ca, co, cs, cd)
        subEnd  == IF t = 1 /\ satt THEN { ss + SubTotal(durMap[2], srep, srdel) } ELSE {}
    IN MaxSet(ownEnds \union subEnd)

PropagateDur(t, ca, co, cs, cd, durMap, satt, ss, srep, srdel) ==
    LET d1 == [durMap EXCEPT ![t] = RecomputeOne(t, ca, co, cs, cd, durMap, satt, ss, srep, srdel)]
    IN IF t = 2 /\ satt
       THEN [d1 EXCEPT ![1] = RecomputeOne(1, ca, co, cs, cd, d1, satt, ss, srep, srdel)]
       ELSE d1

ClampRawToDur(rawMap, durMap) ==
    [t \in TlIds |-> IF rawMap[t] > durMap[t] THEN durMap[t] ELSE rawMap[t]]

ResyncCompleted(compMap, rawMap, durMap) ==
    [t \in TlIds |-> IF compMap[t] /\ (durMap[t] = 0 \/ rawMap[t] < durMap[t]) THEN FALSE ELSE compMap[t]]

Init ==
    /\ childAlive     = [c \in ChildIds |-> FALSE]
    /\ childOwner     = [c \in ChildIds |-> 1]
    /\ childStart     = [c \in ChildIds |-> 0]
    /\ childDur       = [c \in ChildIds |-> 1]
    /\ labelAlive     = [l \in LabelIds |-> FALSE]
    /\ labelOwner     = [l \in LabelIds |-> 1]
    /\ labelTime      = [l \in LabelIds |-> 0]
    /\ subAlive       = TRUE
    /\ subAttached    = FALSE
    /\ subStart       = 0
    /\ subRepeat      = 0
    /\ subRepeatDelay = 0
    /\ tlDur          = [t \in TlIds |-> 0]
    /\ tlRaw          = [t \in TlIds |-> 0]
    /\ tlPaused       = [t \in TlIds |-> FALSE]
    /\ tlCompleted    = [t \in TlIds |-> FALSE]
    /\ tlScrub        = [t \in TlIds |-> FALSE]
    /\ tlScrubEnd     = [t \in TlIds |-> 0]
    /\ activeScrubCount = 0

\* 1. Add a child tween to a live timeline (with full nested repeat/repeatDelay parent overflow pre-check)
AddChild(t, c, st, dur) ==
    /\ (t = 1 \/ subAlive)
    /\ ~childAlive[c]
    /\ st \in 0..MaxTime
    /\ dur \in {1, 2}
    /\ st + dur <= MaxTime
    /\ (t = 2 /\ subAttached) => (subStart + SubTotal(st + dur, subRepeat, subRepeatDelay) <= MaxTime)
    /\ LET ca1 == [childAlive EXCEPT ![c] = TRUE]
           co1 == [childOwner EXCEPT ![c] = t]
           cs1 == [childStart EXCEPT ![c] = st]
           cd1 == [childDur   EXCEPT ![c] = dur]
           d1  == PropagateDur(t, ca1, co1, cs1, cd1, tlDur, subAttached, subStart, subRepeat, subRepeatDelay)
           r1  == ClampRawToDur(tlRaw, d1)
       IN /\ childAlive'  = ca1
          /\ childOwner'  = co1
          /\ childStart'  = cs1
          /\ childDur'    = cd1
          /\ tlDur'       = d1
          /\ tlRaw'       = r1
          /\ tlCompleted' = ResyncCompleted(tlCompleted, r1, d1)
          /\ UNCHANGED <<labelAlive, labelOwner, labelTime, subAlive, subAttached, subStart,
                         subRepeat, subRepeatDelay, tlPaused, tlScrub, tlScrubEnd, activeScrubCount>>

\* 2. Attach live standalone sub-timeline 2 into root 1 (Audit #16 T-2: cancels child scrub & zeroes tlRaw[2]!)
AttachSub(st) ==
    /\ subAlive
    /\ ~subAttached
    /\ st \in 0..MaxTime
    /\ st + SubTotal(tlDur[2], subRepeat, subRepeatDelay) <= MaxTime
    /\ LET d1  == [tlDur EXCEPT ![1] = RecomputeOne(1, childAlive, childOwner, childStart, childDur, tlDur, TRUE, st, subRepeat, subRepeatDelay)]
           r1  == ClampRawToDur([tlRaw EXCEPT ![2] = 0], d1)
           sc1 == [tlScrub EXCEPT ![2] = FALSE]
           se1 == [tlScrubEnd EXCEPT ![2] = 0]
           cnt1 == IF tlScrub[2] THEN activeScrubCount - 1 ELSE activeScrubCount
       IN /\ subAttached'      = TRUE
          /\ subStart'         = st
          /\ tlDur'            = d1
          /\ tlRaw'            = r1
          /\ tlCompleted'      = ResyncCompleted([tlCompleted EXCEPT ![2] = FALSE], r1, d1)
          /\ tlScrub'          = sc1
          /\ tlScrubEnd'       = se1
          /\ activeScrubCount' = cnt1
          /\ UNCHANGED <<childAlive, childOwner, childStart, childDur,
                         labelAlive, labelOwner, labelTime, subAlive,
                         subRepeat, subRepeatDelay, tlPaused>>

\* 3. Configure sub-timeline repeat/repeatDelay (when within parent bound)
SetSubRepeat(rep, rdel) ==
    /\ subAlive
    /\ rep \in {0, 1}
    /\ rdel \in {0, 1}
    /\ (rep /= subRepeat \/ rdel /= subRepeatDelay)
    /\ subAttached => (subStart + SubTotal(tlDur[2], rep, rdel) <= MaxTime)
    /\ LET d1 == IF subAttached
                 THEN [tlDur EXCEPT ![1] = RecomputeOne(1, childAlive, childOwner, childStart, childDur, tlDur, TRUE, subStart, rep, rdel)]
                 ELSE tlDur
           r1 == ClampRawToDur(tlRaw, d1)
           \* Shrinking parent duration via repeat change cancels parent scrub if active
           cancelP == (subAttached /\ tlScrub[1])
           sc1  == IF cancelP THEN [tlScrub EXCEPT ![1] = FALSE] ELSE tlScrub
           se1  == IF cancelP THEN [tlScrubEnd EXCEPT ![1] = 0] ELSE tlScrubEnd
           cnt1 == IF cancelP THEN activeScrubCount - 1 ELSE activeScrubCount
       IN /\ subRepeat'        = rep
          /\ subRepeatDelay'   = rdel
          /\ tlDur'            = d1
          /\ tlRaw'            = r1
          /\ tlCompleted'      = ResyncCompleted(tlCompleted, r1, d1)
          /\ tlScrub'          = sc1
          /\ tlScrubEnd'       = se1
          /\ activeScrubCount' = cnt1
          /\ UNCHANGED <<childAlive, childOwner, childStart, childDur,
                         labelAlive, labelOwner, labelTime, subAlive, subAttached, subStart, tlPaused>>

\* 4. Add/Remove/Clear labels
AddLabel(t, l, tm) ==
    /\ (t = 1 \/ subAlive)
    /\ ~labelAlive[l]
    /\ tm \in 0..MaxTime
    /\ labelAlive' = [labelAlive EXCEPT ![l] = TRUE]
    /\ labelOwner' = [labelOwner EXCEPT ![l] = t]
    /\ labelTime'  = [labelTime  EXCEPT ![l] = tm]
    /\ UNCHANGED <<childAlive, childOwner, childStart, childDur,
                   subAlive, subAttached, subStart, subRepeat, subRepeatDelay,
                   tlDur, tlRaw, tlPaused, tlCompleted, tlScrub, tlScrubEnd, activeScrubCount>>

RemoveLabel(t, l) ==
    /\ (t = 1 \/ subAlive)
    /\ labelAlive[l]
    /\ labelOwner[l] = t
    /\ labelAlive' = [labelAlive EXCEPT ![l] = FALSE]
    /\ labelOwner' = [labelOwner EXCEPT ![l] = 1]
    /\ labelTime'  = [labelTime  EXCEPT ![l] = 0]
    /\ UNCHANGED <<childAlive, childOwner, childStart, childDur,
                   subAlive, subAttached, subStart, subRepeat, subRepeatDelay,
                   tlDur, tlRaw, tlPaused, tlCompleted, tlScrub, tlScrubEnd, activeScrubCount>>

ClearLabels(t) ==
    /\ (t = 1 \/ subAlive)
    /\ \E l \in LabelIds : labelAlive[l] /\ labelOwner[l] = t
    /\ labelAlive' = [l \in LabelIds |-> IF labelOwner[l] = t THEN FALSE ELSE labelAlive[l]]
    /\ labelOwner' = [l \in LabelIds |-> IF labelOwner[l] = t THEN 1 ELSE labelOwner[l]]
    /\ labelTime'  = [l \in LabelIds |-> IF labelOwner[l] = t THEN 0 ELSE labelTime[l]]
    /\ UNCHANGED <<childAlive, childOwner, childStart, childDur,
                   subAlive, subAttached, subStart, subRepeat, subRepeatDelay,
                   tlDur, tlRaw, tlPaused, tlCompleted, tlScrub, tlScrubEnd, activeScrubCount>>

\* 5. Shift children & optionally labels (Audit #16 T-1 & C-3: checks SubTotal ancestor bound & cancels parent scrub!)
ShiftChildren(t, delta, adjustLabels, ignoreBefore) ==
    /\ (t = 1 \/ subAlive)
    /\ delta \in {-2, -1, 1, 2}
    /\ adjustLabels \in BOOLEAN
    /\ ignoreBefore \in {0, 1}
    /\ LET childFits ==
               \A c \in ChildIds :
                   (childAlive[c] /\ childOwner[c] = t /\ childStart[c] >= ignoreBefore) =>
                       LET ns == Clamp0(childStart[c] + delta)
                       IN /\ ns + childDur[c] <= MaxTime
                          /\ (t = 2 /\ subAttached) =>
                                 (subStart + SubTotal(ns + childDur[c], subRepeat, subRepeatDelay) <= MaxTime)
           subFits ==
               (t = 1 /\ subAttached /\ subStart >= ignoreBefore) =>
                   (Clamp0(subStart + delta) + SubTotal(tlDur[2], subRepeat, subRepeatDelay) <= MaxTime)
           labelFits ==
               adjustLabels =>
                   \A l \in LabelIds :
                       (labelAlive[l] /\ labelOwner[l] = t /\ labelTime[l] >= ignoreBefore) =>
                           (Clamp0(labelTime[l] + delta) <= MaxTime)
       IN IF ~(childFits /\ subFits /\ labelFits)
          THEN UNCHANGED vars
          ELSE LET cs1 == [c \in ChildIds |->
                              IF childAlive[c] /\ childOwner[c] = t /\ childStart[c] >= ignoreBefore
                              THEN Clamp0(childStart[c] + delta)
                              ELSE childStart[c]]
                   ss1 == IF t = 1 /\ subAttached /\ subStart >= ignoreBefore
                          THEN Clamp0(subStart + delta)
                          ELSE subStart
                   lt1 == [l \in LabelIds |->
                              IF adjustLabels /\ labelAlive[l] /\ labelOwner[l] = t /\ labelTime[l] >= ignoreBefore
                              THEN Clamp0(labelTime[l] + delta)
                              ELSE labelTime[l]]
                   cancelP == (t = 2 /\ subAttached)
                   sc1  == [k \in TlIds |-> IF k = t \/ (cancelP /\ k = 1) THEN FALSE ELSE tlScrub[k]]
                   se1  == [k \in TlIds |-> IF sc1[k] THEN tlScrubEnd[k] ELSE 0]
                   decT == IF tlScrub[t] THEN 1 ELSE 0
                   decP == IF cancelP /\ tlScrub[1] THEN 1 ELSE 0
                   cnt1 == activeScrubCount - decT - decP
                   d1   == PropagateDur(t, childAlive, childOwner, cs1, childDur, tlDur, subAttached, ss1, subRepeat, subRepeatDelay)
                   r1   == ClampRawToDur(tlRaw, d1)
               IN /\ childStart'       = cs1
                  /\ subStart'         = ss1
                  /\ labelTime'        = lt1
                  /\ tlScrub'          = sc1
                  /\ tlScrubEnd'       = se1
                  /\ activeScrubCount' = cnt1
                  /\ tlDur'            = d1
                  /\ tlRaw'            = r1
                  /\ tlCompleted'      = ResyncCompleted(tlCompleted, r1, d1)
                  /\ UNCHANGED <<childAlive, childOwner, childDur,
                                 labelAlive, labelOwner, subAlive, subAttached,
                                 subRepeat, subRepeatDelay, tlPaused>>

\* 6. In-place zero-alloc clear (gsap_host_tl_clear — Audit #16 C-1 & C-2)
ClearTimeline(t, clearLabels) ==
    /\ (t = 1 \/ subAlive)
    /\ clearLabels \in BOOLEAN
    /\ LET killSub == (t = 1 /\ subAttached)
           ca1 == [c \in ChildIds |->
                      IF childAlive[c] /\ (childOwner[c] = t \/ (killSub /\ childOwner[c] = 2))
                      THEN FALSE ELSE childAlive[c]]
           co1 == [c \in ChildIds |-> IF ca1[c] THEN childOwner[c] ELSE 1]
           cs1 == [c \in ChildIds |-> IF ca1[c] THEN childStart[c] ELSE 0]
           cd1 == [c \in ChildIds |-> IF ca1[c] THEN childDur[c]   ELSE 1]
           la1 == [l \in LabelIds |->
                      IF labelAlive[l] /\ ((clearLabels /\ labelOwner[l] = t) \/ (killSub /\ labelOwner[l] = 2))
                      THEN FALSE ELSE labelAlive[l]]
           lo1 == [l \in LabelIds |-> IF la1[l] THEN labelOwner[l] ELSE 1]
           lt1 == [l \in LabelIds |-> IF la1[l] THEN labelTime[l]  ELSE 0]
           sa1   == IF killSub THEN FALSE ELSE subAlive
           satt1 == IF killSub THEN FALSE ELSE subAttached
           ss1   == IF killSub THEN 0 ELSE subStart
           srep1 == IF killSub THEN 0 ELSE subRepeat
           srdel1 == IF killSub THEN 0 ELSE subRepeatDelay
           sc1   == [k \in TlIds |-> IF k = t \/ (killSub /\ k = 2) \/ (t = 2 /\ satt1 /\ k = 1) THEN FALSE ELSE tlScrub[k]]
           se1   == [k \in TlIds |-> IF sc1[k] THEN tlScrubEnd[k] ELSE 0]
           decT  == IF tlScrub[t] THEN 1 ELSE 0
           decS  == IF killSub /\ tlScrub[2] THEN 1 ELSE 0
           decP  == IF t = 2 /\ satt1 /\ tlScrub[1] THEN 1 ELSE 0
           cnt1  == activeScrubCount - decT - decS - decP
           dBase == [k \in TlIds |-> IF k = t \/ (killSub /\ k = 2) THEN 0 ELSE tlDur[k]]
           d1    == IF t = 2 /\ satt1
                    THEN [dBase EXCEPT ![1] = RecomputeOne(1, ca1, co1, cs1, cd1, dBase, satt1, ss1, srep1, srdel1)]
                    ELSE dBase
           rBase == [k \in TlIds |-> IF k = t \/ (killSub /\ k = 2) THEN 0 ELSE tlRaw[k]]
           r1    == ClampRawToDur(rBase, d1)
           cBase == [k \in TlIds |-> IF k = t \/ (killSub /\ k = 2) THEN FALSE ELSE tlCompleted[k]]
       IN /\ childAlive'       = ca1
          /\ childOwner'       = co1
          /\ childStart'       = cs1
          /\ childDur'         = cd1
          /\ labelAlive'       = la1
          /\ labelOwner'       = lo1
          /\ labelTime'        = lt1
          /\ subAlive'         = sa1
          /\ subAttached'      = satt1
          /\ subStart'         = ss1
          /\ subRepeat'        = srep1
          /\ subRepeatDelay'   = srdel1
          /\ tlScrub'          = sc1
          /\ tlScrubEnd'       = se1
          /\ activeScrubCount' = cnt1
          /\ tlDur'            = d1
          /\ tlRaw'            = r1
          /\ tlCompleted'      = ResyncCompleted(cBase, r1, d1)
          /\ UNCHANGED <<tlPaused>>

\* 7. Recreate sub-timeline 2 after ClearTimeline(1) destroyed the attached nested sub-timeline
RecreateSub ==
    /\ ~subAlive
    /\ subAlive'       = TRUE
    /\ subAttached'    = FALSE
    /\ subStart'       = 0
    /\ subRepeat'      = 0
    /\ subRepeatDelay' = 0
    /\ tlDur'          = [tlDur EXCEPT ![2] = 0]
    /\ tlRaw'          = [tlRaw EXCEPT ![2] = 0]
    /\ tlPaused'       = [tlPaused EXCEPT ![2] = FALSE]
    /\ tlCompleted'    = [tlCompleted EXCEPT ![2] = FALSE]
    /\ tlScrub'        = [tlScrub EXCEPT ![2] = FALSE]
    /\ tlScrubEnd'     = [tlScrubEnd EXCEPT ![2] = 0]
    /\ UNCHANGED <<childAlive, childOwner, childStart, childDur,
                   labelAlive, labelOwner, labelTime, activeScrubCount>>

\* 8. Scrubbing with explicit target (Audit #16 T-1), pausing, and advancing root clock
StartScrub(t, target) ==
    /\ (t = 1 \/ subAlive)
    /\ tlDur[t] > 0
    /\ target \in 0..tlDur[t]
    /\ ~tlScrub[t]
    /\ tlScrub'    = [tlScrub EXCEPT ![t] = TRUE]
    /\ tlScrubEnd' = [tlScrubEnd EXCEPT ![t] = target]
    /\ activeScrubCount' = activeScrubCount + 1
    /\ UNCHANGED <<childAlive, childOwner, childStart, childDur,
                   labelAlive, labelOwner, labelTime,
                   subAlive, subAttached, subStart, subRepeat, subRepeatDelay,
                   tlDur, tlRaw, tlPaused, tlCompleted>>

FinishScrub(t) ==
    /\ tlScrub[t]
    /\ tlScrub'     = [tlScrub EXCEPT ![t] = FALSE]
    /\ tlScrubEnd'  = [tlScrubEnd EXCEPT ![t] = 0]
    /\ activeScrubCount' = activeScrubCount - 1
    /\ tlRaw'       = [tlRaw EXCEPT ![t] = tlScrubEnd[t]]
    /\ tlCompleted' = [tlCompleted EXCEPT ![t] = (tlScrubEnd[t] = tlDur[t] /\ tlDur[t] > 0)]
    /\ UNCHANGED <<childAlive, childOwner, childStart, childDur,
                   labelAlive, labelOwner, labelTime,
                   subAlive, subAttached, subStart, subRepeat, subRepeatDelay,
                   tlDur, tlPaused>>

TogglePause(t) ==
    /\ (t = 1 \/ subAlive)
    /\ tlPaused' = [tlPaused EXCEPT ![t] = ~tlPaused[t]]
    /\ UNCHANGED <<childAlive, childOwner, childStart, childDur,
                   labelAlive, labelOwner, labelTime,
                   subAlive, subAttached, subStart, subRepeat, subRepeatDelay,
                   tlDur, tlRaw, tlCompleted, tlScrub, tlScrubEnd, activeScrubCount>>

AdvanceRoot ==
    /\ ~tlPaused[1]
    /\ ~tlCompleted[1]
    /\ tlDur[1] > 0
    /\ tlRaw[1] < tlDur[1]
    /\ LET nextRaw == tlRaw[1] + 1
       IN /\ tlRaw'       = [tlRaw EXCEPT ![1] = nextRaw]
          /\ tlCompleted' = [tlCompleted EXCEPT ![1] = (nextRaw = tlDur[1])]
    /\ UNCHANGED <<childAlive, childOwner, childStart, childDur,
                   labelAlive, labelOwner, labelTime,
                   subAlive, subAttached, subStart, subRepeat, subRepeatDelay,
                   tlDur, tlPaused, tlScrub, tlScrubEnd, activeScrubCount>>

Next ==
    \/ \E t \in TlIds, c \in ChildIds, st \in 0..MaxTime, d \in {1, 2} : AddChild(t, c, st, d)
    \/ \E st \in 0..MaxTime : AttachSub(st)
    \/ \E rep \in {0, 1}, rdel \in {0, 1} : SetSubRepeat(rep, rdel)
    \/ \E t \in TlIds, l \in LabelIds, tm \in 0..MaxTime : AddLabel(t, l, tm)
    \/ \E t \in TlIds, l \in LabelIds : RemoveLabel(t, l)
    \/ \E t \in TlIds : ClearLabels(t)
    \/ \E t \in TlIds, delta \in {-2, -1, 1, 2}, adj \in BOOLEAN, ign \in {0, 1} :
           ShiftChildren(t, delta, adj, ign)
    \/ \E t \in TlIds, cl \in BOOLEAN : ClearTimeline(t, cl)
    \/ RecreateSub
    \/ \E t \in TlIds, tgt \in 0..MaxTime : StartScrub(t, tgt)
    \/ \E t \in TlIds : FinishScrub(t)
    \/ \E t \in TlIds : TogglePause(t)
    \/ AdvanceRoot

Spec == Init /\ [][Next]_vars

(* =========================================================================
 * 9 Non-Tautological Invariants (Audit #16 Hardened)
 * ========================================================================= *)

TypeOK ==
    /\ childAlive     \in [ChildIds -> BOOLEAN]
    /\ childOwner     \in [ChildIds -> TlIds]
    /\ childStart     \in [ChildIds -> 0..MaxTime]
    /\ childDur       \in [ChildIds -> 1..2]
    /\ labelAlive     \in [LabelIds -> BOOLEAN]
    /\ labelOwner     \in [LabelIds -> TlIds]
    /\ labelTime      \in [LabelIds -> 0..MaxTime]
    /\ subAlive       \in BOOLEAN
    /\ subAttached    \in BOOLEAN
    /\ subStart       \in 0..MaxTime
    /\ subRepeat      \in {0, 1}
    /\ subRepeatDelay \in {0, 1}
    /\ tlDur          \in [TlIds -> 0..MaxTime]
    /\ tlRaw          \in [TlIds -> 0..MaxTime]
    /\ tlPaused       \in [TlIds -> BOOLEAN]
    /\ tlCompleted    \in [TlIds -> BOOLEAN]
    /\ tlScrub        \in [TlIds -> BOOLEAN]
    /\ tlScrubEnd     \in [TlIds -> 0..MaxTime]
    /\ activeScrubCount \in 0..2

DurationMatchesOracle ==
    /\ tlDur[1] = TrueDur(1)
    /\ tlDur[2] = TrueDur(2)

RawTimeBounded ==
    /\ tlRaw[1] <= tlDur[1]
    /\ tlRaw[2] <= tlDur[2]

ActiveScrubCountExact ==
    activeScrubCount = Cardinality({ t \in TlIds : tlScrub[t] })

EmptyTimelineHasZeroState ==
    \A t \in TlIds :
        (DirectChildEnds(t, childAlive, childOwner, childStart, childDur) = {}
         /\ ~(t = 1 /\ subAttached /\ (subStart > 0 \/ TrueDur(2) > 0)))
            => (tlDur[t] = 0 /\ tlRaw[t] = 0 /\ ~tlCompleted[t])

NoOrphanDeadSubMeta ==
    ~subAlive =>
        /\ ~subAttached
        /\ ~tlScrub[2]
        /\ tlScrubEnd[2] = 0
        /\ tlDur[2] = 0
        /\ tlRaw[2] = 0
        /\ ~tlCompleted[2]
        /\ \A c \in ChildIds : ~(childAlive[c] /\ childOwner[c] = 2)
        /\ \A l \in LabelIds : ~(labelAlive[l] /\ labelOwner[l] = 2)

ChildEndBounded ==
    /\ \A c \in ChildIds : childAlive[c] => (childStart[c] + childDur[c] <= MaxTime)
    /\ (subAlive /\ subAttached) => (subStart + SubTotal(tlDur[2], subRepeat, subRepeatDelay) <= MaxTime)

LabelTimeBounded ==
    \A l \in LabelIds : labelAlive[l] => (labelTime[l] <= MaxTime)

\* Non-tautological wake & scrub target soundness (Audit #16 T-1):
\* - Active scrubs ALWAYS have in-bounds target tlScrubEnd[t] <= tlDur[t] & tlDur[t] > 0
\* - Completed timelines ALWAYS have tlDur[t] > 0 /\ tlRaw[t] = tlDur[t] (never stale completed!)
\* - Empty cleared root with repeat_delay sub-timeline at start=0 never has phantom duration or spurious wake!
WakeAndStateSound ==
    /\ (tlScrub[1] => (tlDur[1] > 0 /\ tlScrubEnd[1] <= tlDur[1]))
    /\ (tlScrub[2] => (subAlive /\ tlDur[2] > 0 /\ tlScrubEnd[2] <= tlDur[2]))
    /\ (~tlScrub[1] => tlScrubEnd[1] = 0)
    /\ (~tlScrub[2] => tlScrubEnd[2] = 0)
    /\ (tlCompleted[1] => (tlDur[1] > 0 /\ tlRaw[1] = tlDur[1]))
    /\ (tlCompleted[2] => (subAlive /\ tlDur[2] > 0 /\ tlRaw[2] = tlDur[2]))
    /\ (subAttached /\ TrueDur(2) = 0 => SubTotal(tlDur[2], subRepeat, subRepeatDelay) = 0)

=============================================================================
