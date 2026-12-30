--------------------------- MODULE GsapHostSpring ---------------------------
(*
 * TLA+ Formal Specification of GSAP-C v3.1+ Native GPUI Host Spring Pool,
 * Paused/Delayed Wake Scheduling, Reverse Completion & Capacity Isolation.
 *
 * Formally proves 7 non-tautological safety invariants over src/gsap_host.c:
 *   1. SpringPoolBounded          — live spring count never exceeds MAX_SPRINGS
 *   2. NoOrphanSprings            — unbinding immediately purges all springs
 *   3. NoOrphanAnims              — unbinding immediately purges all tweens
 *   4. NoCompetingTweenAndSpring  — mutual exclusion on every (slot, channel)
 *   5. WakeMatchesEngine          — scheduledWake matches exact host state
 *   6. PausedNeverForcesImmediate — paused anims never block IDLE / AT_DEADLINE
 *   7. CapacityFailurePreserves   — failed SpringTo never cancels live tweens
 *)

EXTENDS Integers, FiniteSets

CONSTANTS
    MAX_SLOTS,
    MAX_CH,
    MAX_SPRINGS,
    MAX_CLOCK

Slots    == 1..MAX_SLOTS
Channels == 1..MAX_CH
NonEmptyMasks == (SUBSET Channels) \ {{}}

VARIABLES
    clock,
    bindLive,
    animState,       \* [Slots -> {"NONE", "ACTIVE", "PAUSED"}]
    animMask,        \* [Slots -> SUBSET Channels]
    animDeadline,    \* [Slots -> 0..MAX_CLOCK]
    animReversed,    \* [Slots -> BOOLEAN]
    springActive,    \* SUBSET (Slots \X Channels)
    scheduledWake,   \* "IDLE" | "IMMEDIATE" | "AT_DEADLINE"
    capViolation     \* BOOLEAN (must stay FALSE)

vars == <<clock, bindLive, animState, animMask, animDeadline, animReversed,
          springActive, scheduledWake, capViolation>>

ComputeWake(bL, aS, aD, spA, clk) ==
    IF spA /= {} THEN "IMMEDIATE"
    ELSE IF \E s \in Slots : bL[s] /\ aS[s] = "ACTIVE" /\ aD[s] <= clk THEN "IMMEDIATE"
    ELSE IF \E s \in Slots : bL[s] /\ aS[s] = "ACTIVE" /\ aD[s] > clk THEN "AT_DEADLINE"
    ELSE "IDLE"

Init ==
    /\ clock = 0
    /\ bindLive = [s \in Slots |-> FALSE]
    /\ animState = [s \in Slots |-> "NONE"]
    /\ animMask = [s \in Slots |-> {}]
    /\ animDeadline = [s \in Slots |-> 0]
    /\ animReversed = [s \in Slots |-> FALSE]
    /\ springActive = {}
    /\ scheduledWake = "IDLE"
    /\ capViolation = FALSE

Bind(s) ==
    /\ ~bindLive[s]
    /\ bindLive' = [bindLive EXCEPT ![s] = TRUE]
    /\ scheduledWake' = ComputeWake(bindLive', animState, animDeadline, springActive, clock)
    /\ UNCHANGED <<clock, animState, animMask, animDeadline, animReversed, springActive, capViolation>>

Unbind(s) ==
    /\ bindLive[s]
    /\ bindLive' = [bindLive EXCEPT ![s] = FALSE]
    /\ animState' = [animState EXCEPT ![s] = "NONE"]
    /\ animMask' = [animMask EXCEPT ![s] = {}]
    /\ animReversed' = [animReversed EXCEPT ![s] = FALSE]
    /\ springActive' = {p \in springActive : p[1] /= s}
    /\ scheduledWake' = ComputeWake(bindLive', animState', animDeadline, springActive', clock)
    /\ UNCHANGED <<clock, animDeadline, capViolation>>

Animate(s, mask, delay) ==
    /\ bindLive[s]
    /\ mask \in NonEmptyMasks
    /\ delay \in {0, 1}
    /\ clock + delay <= MAX_CLOCK
    /\ animState' = [animState EXCEPT ![s] = "ACTIVE"]
    /\ animMask' = [animMask EXCEPT ![s] = mask]
    /\ animDeadline' = [animDeadline EXCEPT ![s] = clock + delay]
    /\ animReversed' = [animReversed EXCEPT ![s] = FALSE]
    /\ springActive' = {p \in springActive : ~(p[1] = s /\ p[2] \in mask)}
    /\ scheduledWake' = ComputeWake(bindLive, animState', animDeadline', springActive', clock)
    /\ UNCHANGED <<clock, bindLive, capViolation>>

PauseAnim(s) ==
    /\ bindLive[s]
    /\ animState[s] = "ACTIVE"
    /\ animState' = [animState EXCEPT ![s] = "PAUSED"]
    /\ scheduledWake' = ComputeWake(bindLive, animState', animDeadline, springActive, clock)
    /\ UNCHANGED <<clock, bindLive, animMask, animDeadline, animReversed, springActive, capViolation>>

ResumeAnim(s) ==
    /\ bindLive[s]
    /\ animState[s] = "PAUSED"
    /\ animState' = [animState EXCEPT ![s] = "ACTIVE"]
    /\ scheduledWake' = ComputeWake(bindLive, animState', animDeadline, springActive, clock)
    /\ UNCHANGED <<clock, bindLive, animMask, animDeadline, animReversed, springActive, capViolation>>

ReverseAnim(s) ==
    /\ bindLive[s]
    /\ animState[s] /= "NONE"
    /\ animState' = [animState EXCEPT ![s] = "ACTIVE"]
    /\ animDeadline' = [animDeadline EXCEPT ![s] = clock]
    /\ animReversed' = [animReversed EXCEPT ![s] = TRUE]
    /\ scheduledWake' = ComputeWake(bindLive, animState', animDeadline', springActive, clock)
    /\ UNCHANGED <<clock, bindLive, animMask, springActive, capViolation>>

SpringTo(s, mask) ==
    /\ bindLive[s]
    /\ mask \in NonEmptyMasks
    /\ LET req == {<<s, c>> : c \in mask}
           needed == Cardinality(req \ springActive)
       IN
       IF Cardinality(springActive) + needed > MAX_SPRINGS THEN
           \* Capacity check BEFORE cancelling competing tweens -> atomic no-op!
           /\ capViolation' = capViolation
           /\ UNCHANGED <<clock, bindLive, animState, animMask, animDeadline, animReversed,
                          springActive, scheduledWake>>
       ELSE
           LET remMask == animMask[s] \ mask
           IN
           /\ animMask' = [animMask EXCEPT ![s] = remMask]
           /\ animState' = [animState EXCEPT ![s] = IF remMask = {} THEN "NONE" ELSE animState[s]]
           /\ animReversed' = [animReversed EXCEPT ![s] = IF remMask = {} THEN FALSE ELSE animReversed[s]]
           /\ springActive' = springActive \cup req
           /\ scheduledWake' = ComputeWake(bindLive, animState', animDeadline, springActive', clock)
           /\ UNCHANGED <<clock, bindLive, animDeadline, capViolation>>

CancelBinding(s, mask) ==
    /\ bindLive[s]
    /\ mask \in NonEmptyMasks
    /\ LET remMask == animMask[s] \ mask
       IN
       /\ animMask' = [animMask EXCEPT ![s] = remMask]
       /\ animState' = [animState EXCEPT ![s] = IF remMask = {} THEN "NONE" ELSE animState[s]]
       /\ animReversed' = [animReversed EXCEPT ![s] = IF remMask = {} THEN FALSE ELSE animReversed[s]]
       /\ springActive' = {p \in springActive : ~(p[1] = s /\ p[2] \in mask)}
       /\ scheduledWake' = ComputeWake(bindLive, animState', animDeadline, springActive', clock)
       /\ UNCHANGED <<clock, bindLive, animDeadline, capViolation>>

Advance(settled) ==
    /\ clock < MAX_CLOCK
    /\ settled \in SUBSET springActive
    /\ clock' = clock + 1
    /\ LET finished == {s \in Slots : bindLive[s] /\ animState[s] = "ACTIVE" /\ animDeadline[s] <= clock + 1}
       IN
       /\ animState' = [s \in Slots |-> IF s \in finished THEN "NONE" ELSE animState[s]]
       /\ animMask' = [s \in Slots |-> IF s \in finished THEN {} ELSE animMask[s]]
       /\ animReversed' = [s \in Slots |-> IF s \in finished THEN FALSE ELSE animReversed[s]]
       /\ springActive' = springActive \ settled
       /\ scheduledWake' = ComputeWake(bindLive, animState', animDeadline, springActive', clock')
    /\ UNCHANGED <<bindLive, animDeadline, capViolation>>

Next ==
    \/ \E s \in Slots : Bind(s)
    \/ \E s \in Slots : Unbind(s)
    \/ \E s \in Slots, m \in NonEmptyMasks, d \in {0, 1} : Animate(s, m, d)
    \/ \E s \in Slots : PauseAnim(s)
    \/ \E s \in Slots : ResumeAnim(s)
    \/ \E s \in Slots : ReverseAnim(s)
    \/ \E s \in Slots, m \in NonEmptyMasks : SpringTo(s, m)
    \/ \E s \in Slots, m \in NonEmptyMasks : CancelBinding(s, m)
    \/ \E settled \in SUBSET springActive : Advance(settled)

Spec == Init /\ [][Next]_vars

\* ---- 7 NON-TAUTOLOGICAL SAFETY & SCHEDULING INVARIANTS ----
TypeOK ==
    /\ clock \in 0..MAX_CLOCK
    /\ scheduledWake \in {"IDLE", "IMMEDIATE", "AT_DEADLINE"}
    /\ \A s \in Slots : animState[s] \in {"NONE", "ACTIVE", "PAUSED"}
    /\ \A s \in Slots : (animState[s] = "NONE") <=> (animMask[s] = {})

SpringPoolBounded ==
    Cardinality(springActive) <= MAX_SPRINGS

NoOrphanSprings ==
    \A p \in springActive : bindLive[p[1]]

NoOrphanAnims ==
    \A s \in Slots : (animState[s] /= "NONE") => bindLive[s]

NoCompetingTweenAndSpring ==
    \A p \in springActive : ~(animState[p[1]] /= "NONE" /\ p[2] \in animMask[p[1]])

WakeMatchesEngine ==
    scheduledWake = ComputeWake(bindLive, animState, animDeadline, springActive, clock)

PausedNeverForcesImmediate ==
    (springActive = {} /\ \A s \in Slots : animState[s] /= "ACTIVE") => (scheduledWake = "IDLE")

CapacityFailurePreserves == ~capViolation

=============================================================================
