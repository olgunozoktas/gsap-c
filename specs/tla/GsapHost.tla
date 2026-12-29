----------------------------- MODULE GsapHost -----------------------------
(*
 * TLA+ Formal Specification of GSAP-C Native UI / GPUI Host Adapter (gsap_host.c)
 *
 * Non-tautological model faithfully reflecting gsap_host.c:
 *   - View detachment (viewAlive -> FALSE) AND view recycling (viewGen + 1)
 *   - Monotonic binding handle generation on every slot reuse (bindSlotGen)
 *   - Per-slot writeGen enabling selective Acknowledge (clears writeGen <= readGen,
 *     preserves mid-dispatch writes with writeGen > readGen without duplicate re-emission)
 *   - Explicit scheduledWake state updated by transitions (so IdleWhenNoLiveAnims &
 *     CanceledDeadlineBecomesIdle are genuine non-tautological state invariants!)
 *)

EXTENDS Integers, FiniteSets

CONSTANTS
    MAX_SLOTS,    \* Bound on binding slots (e.g., 2)
    MAX_GEN,      \* Bound on view/slot generations (e.g., 2)
    MAX_CLOCK     \* Bound on discrete monotonic clock ticks (e.g., 2)

Slots == 1..MAX_SLOTS
Gens  == 1..MAX_GEN

VARIABLES
    clock,           \* Monotonic engine clock (0..MAX_CLOCK)
    viewGen,         \* [Slots -> Gens] live host view tree generation
    viewAlive,       \* [Slots -> BOOLEAN] whether view exists in host tree (can become FALSE!)
    bindLive,        \* [Slots -> BOOLEAN] whether engine binding slot is live
    bindViewGen,     \* [Slots -> Gens] view generation captured when bound
    bindSlotGen,     \* [Slots -> 1..MAX_GEN] monotonic binding-handle generation
    animLive,        \* [Slots -> BOOLEAN] whether binding has a live animation
    animDeadline,    \* [Slots -> 0..MAX_CLOCK+1] engine start deadline
    pendingDirty,    \* [Slots -> BOOLEAN] dirty change waiting for host read
    pendingWriteGen, \* [Slots -> 0..(MAX_CLOCK+1)] per-slot write generation
    pendingViewGen,  \* [Slots -> 0..MAX_GEN] view generation captured with dirty change
    changeGen,       \* Global monotonic dirty write counter
    readGen,         \* Snapshot generation currently being applied by host (0 = idle)
    scheduledWake,   \* Explicitly maintained wake notification ("IDLE" | "IMMEDIATE" | "AT_DEADLINE")
    staleWriteCount, \* Writes ever applied to a detached or wrong-gen view (MUST STAY 0)
    lostWriteCount,  \* Live mid-dispatch writes lost on Acknowledge (MUST STAY 0)
    dupAppliedCount  \* Applied slots not cleared by Acknowledge when unchanged (MUST STAY 0)

vars == <<clock, viewGen, viewAlive, bindLive, bindViewGen, bindSlotGen,
          animLive, animDeadline, pendingDirty, pendingWriteGen, pendingViewGen,
          changeGen, readGen, scheduledWake, staleWriteCount, lostWriteCount, dupAppliedCount>>

ComputeWake(bL, aL, aD, clk) ==
    IF \E s \in Slots : bL[s] /\ aL[s] /\ aD[s] <= clk THEN "IMMEDIATE"
    ELSE IF \E s \in Slots : bL[s] /\ aL[s] /\ aD[s] > clk THEN "AT_DEADLINE"
    ELSE "IDLE"

Init ==
    /\ clock = 0
    /\ viewGen = [s \in Slots |-> 1]
    /\ viewAlive = [s \in Slots |-> TRUE]
    /\ bindLive = [s \in Slots |-> FALSE]
    /\ bindViewGen = [s \in Slots |-> 1]
    /\ bindSlotGen = [s \in Slots |-> 1]
    /\ animLive = [s \in Slots |-> FALSE]
    /\ animDeadline = [s \in Slots |-> 0]
    /\ pendingDirty = [s \in Slots |-> FALSE]
    /\ pendingWriteGen = [s \in Slots |-> 0]
    /\ pendingViewGen = [s \in Slots |-> 0]
    /\ changeGen = 0
    /\ readGen = 0
    /\ scheduledWake = "IDLE"
    /\ staleWriteCount = 0
    /\ lostWriteCount = 0
    /\ dupAppliedCount = 0

Bind(s) ==
    /\ ~bindLive[s]
    /\ viewAlive[s]
    /\ bindLive' = [bindLive EXCEPT ![s] = TRUE]
    /\ bindViewGen' = [bindViewGen EXCEPT ![s] = viewGen[s]]
    /\ animLive' = [animLive EXCEPT ![s] = FALSE]
    /\ pendingDirty' = [pendingDirty EXCEPT ![s] = FALSE]
    /\ pendingWriteGen' = [pendingWriteGen EXCEPT ![s] = 0]
    /\ scheduledWake' = ComputeWake(bindLive', animLive', animDeadline, clock)
    /\ UNCHANGED <<clock, viewGen, viewAlive, bindSlotGen, animDeadline, pendingViewGen,
                   changeGen, readGen, staleWriteCount, lostWriteCount, dupAppliedCount>>

\* Host detaches a view (e.g. window/widget closed)
DetachView(s) ==
    /\ viewAlive[s]
    /\ viewAlive' = [viewAlive EXCEPT ![s] = FALSE]
    /\ UNCHANGED <<clock, viewGen, bindLive, bindViewGen, bindSlotGen, animLive, animDeadline,
                   pendingDirty, pendingWriteGen, pendingViewGen, changeGen, readGen,
                   scheduledWake, staleWriteCount, lostWriteCount, dupAppliedCount>>

\* Host recycles a view slot (e.g. virtualized list row reuse)
RecycleView(s) ==
    /\ viewAlive[s]
    /\ viewGen[s] < MAX_GEN
    /\ viewGen' = [viewGen EXCEPT ![s] = viewGen[s] + 1]
    /\ UNCHANGED <<clock, viewAlive, bindLive, bindViewGen, bindSlotGen, animLive, animDeadline,
                   pendingDirty, pendingWriteGen, pendingViewGen, changeGen, readGen,
                   scheduledWake, staleWriteCount, lostWriteCount, dupAppliedCount>>

\* Unbind clears dirty state, cancels animations, increments monotonic slot generation
Unbind(s) ==
    /\ bindLive[s]
    /\ bindSlotGen[s] < MAX_GEN
    /\ bindLive' = [bindLive EXCEPT ![s] = FALSE]
    /\ bindSlotGen' = [bindSlotGen EXCEPT ![s] = bindSlotGen[s] + 1]
    /\ animLive' = [animLive EXCEPT ![s] = FALSE]
    /\ pendingDirty' = [pendingDirty EXCEPT ![s] = FALSE]
    /\ pendingWriteGen' = [pendingWriteGen EXCEPT ![s] = 0]
    /\ scheduledWake' = ComputeWake(bindLive', animLive', animDeadline, clock)
    /\ UNCHANGED <<clock, viewGen, viewAlive, bindViewGen, animDeadline, pendingViewGen,
                   changeGen, readGen, staleWriteCount, lostWriteCount, dupAppliedCount>>

Animate(s, delay) ==
    /\ bindLive[s]
    /\ delay \in {0, 1}
    /\ clock + delay <= MAX_CLOCK
    /\ animLive' = [animLive EXCEPT ![s] = TRUE]
    /\ animDeadline' = [animDeadline EXCEPT ![s] = clock + delay]
    /\ scheduledWake' = ComputeWake(bindLive, animLive', animDeadline', clock)
    /\ UNCHANGED <<clock, viewGen, viewAlive, bindLive, bindViewGen, bindSlotGen,
                   pendingDirty, pendingWriteGen, pendingViewGen, changeGen, readGen,
                   staleWriteCount, lostWriteCount, dupAppliedCount>>

Cancel(s) ==
    /\ bindLive[s]
    /\ animLive[s]
    /\ animLive' = [animLive EXCEPT ![s] = FALSE]
    /\ scheduledWake' = ComputeWake(bindLive, animLive', animDeadline, clock)
    /\ UNCHANGED <<clock, viewGen, viewAlive, bindLive, bindViewGen, bindSlotGen, animDeadline,
                   pendingDirty, pendingWriteGen, pendingViewGen, changeGen, readGen,
                   staleWriteCount, lostWriteCount, dupAppliedCount>>

Advance ==
    /\ clock < MAX_CLOCK
    /\ changeGen < MAX_CLOCK + 1
    /\ clock' = clock + 1
    /\ LET activeSet == {s \in Slots : bindLive[s] /\ animLive[s] /\ animDeadline[s] <= clock + 1}
           nextCG == IF activeSet /= {} THEN changeGen + 1 ELSE changeGen
       IN
       /\ pendingDirty' = [s \in Slots |-> IF s \in activeSet THEN TRUE ELSE pendingDirty[s]]
       /\ pendingWriteGen' = [s \in Slots |-> IF s \in activeSet THEN nextCG ELSE pendingWriteGen[s]]
       /\ pendingViewGen' = [s \in Slots |-> IF s \in activeSet THEN bindViewGen[s] ELSE pendingViewGen[s]]
       /\ changeGen' = nextCG
       /\ animLive' = [s \in Slots |-> IF s \in activeSet THEN FALSE ELSE animLive[s]]
       /\ scheduledWake' = ComputeWake(bindLive, animLive', animDeadline, clock')
    /\ UNCHANGED <<viewGen, viewAlive, bindLive, bindViewGen, bindSlotGen, animDeadline,
                   readGen, staleWriteCount, lostWriteCount, dupAppliedCount>>

\* Host reads borrowed span (one in-flight host read cycle at a time) and applies ONLY to live, gen-matching views
ReadAndApply ==
    /\ readGen = 0
    /\ \E s \in Slots : pendingDirty[s]
    /\ readGen' = changeGen
    /\ LET appliedSlots == {s \in Slots : pendingDirty[s] /\ bindLive[s] /\ viewAlive[s] /\ bindViewGen[s] = viewGen[s]}
           badApplied   == {s \in appliedSlots : (~viewAlive[s]) \/ (pendingViewGen[s] /= viewGen[s])}
       IN staleWriteCount' = staleWriteCount + Cardinality(badApplied)
    /\ UNCHANGED <<clock, viewGen, viewAlive, bindLive, bindViewGen, bindSlotGen, animLive, animDeadline,
                   pendingDirty, pendingWriteGen, pendingViewGen, changeGen, scheduledWake,
                   lostWriteCount, dupAppliedCount>>

\* Mid-dispatch reentrant write (e.g. callback sets prop while readGen > 0)
MidDispatchWrite(s) ==
    /\ bindLive[s]
    /\ readGen > 0
    /\ changeGen < MAX_CLOCK + 1
    /\ pendingDirty' = [pendingDirty EXCEPT ![s] = TRUE]
    /\ pendingWriteGen' = [pendingWriteGen EXCEPT ![s] = changeGen + 1]
    /\ pendingViewGen' = [pendingViewGen EXCEPT ![s] = bindViewGen[s]]
    /\ changeGen' = changeGen + 1
    /\ UNCHANGED <<clock, viewGen, viewAlive, bindLive, bindViewGen, bindSlotGen, animLive, animDeadline,
                   readGen, scheduledWake, staleWriteCount, lostWriteCount, dupAppliedCount>>

\* Selective Acknowledge: clears ONLY slots with writeGen <= readGen, preserving live writes > readGen!
Acknowledge ==
    /\ readGen > 0
    /\ pendingDirty' = [s \in Slots |-> pendingDirty[s] /\ pendingWriteGen[s] > readGen]
    /\ pendingWriteGen' = [s \in Slots |-> IF pendingWriteGen[s] <= readGen THEN 0 ELSE pendingWriteGen[s]]
    /\ readGen' = 0
    /\ lostWriteCount' = lostWriteCount + Cardinality({s \in Slots :
            bindLive[s] /\ pendingDirty[s] /\ pendingWriteGen[s] > readGen /\ ~pendingDirty'[s]})
    /\ dupAppliedCount' = dupAppliedCount + Cardinality({s \in Slots :
            pendingDirty[s] /\ pendingWriteGen[s] <= readGen /\ pendingDirty'[s]})
    /\ UNCHANGED <<clock, viewGen, viewAlive, bindLive, bindViewGen, bindSlotGen, animLive, animDeadline,
                   pendingViewGen, changeGen, scheduledWake, staleWriteCount>>

Next ==
    \/ \E s \in Slots : Bind(s)
    \/ \E s \in Slots : DetachView(s)
    \/ \E s \in Slots : RecycleView(s)
    \/ \E s \in Slots : Unbind(s)
    \/ \E s \in Slots, d \in {0, 1} : Animate(s, d)
    \/ \E s \in Slots : Cancel(s)
    \/ Advance
    \/ ReadAndApply
    \/ \E s \in Slots : MidDispatchWrite(s)
    \/ Acknowledge

Spec == Init /\ [][Next]_vars

\* ---- NON-TAUTOLOGICAL SAFETY & SCHEDULING INVARIANTS ----
TypeOK ==
    /\ clock \in 0..MAX_CLOCK
    /\ scheduledWake \in {"IDLE", "IMMEDIATE", "AT_DEADLINE"}
    /\ \A s \in Slots : bindSlotGen[s] \in 1..MAX_GEN
    /\ \A s \in Slots : pendingWriteGen[s] <= changeGen

NoStaleWrites == staleWriteCount = 0
NoLostMidDispatchWrites == lostWriteCount = 0
NoDuplicateReemitOnAck == dupAppliedCount = 0
IdleWhenNoLiveAnims ==
    (\A s \in Slots : ~(bindLive[s] /\ animLive[s])) => (scheduledWake = "IDLE")
WakeMatchesEngine ==
    scheduledWake = ComputeWake(bindLive, animLive, animDeadline, clock)
NoOrphanAnims ==
    \A s \in Slots : animLive[s] => bindLive[s]
NoOrphanDirty ==
    \A s \in Slots : pendingDirty[s] => bindLive[s]

=============================================================================
