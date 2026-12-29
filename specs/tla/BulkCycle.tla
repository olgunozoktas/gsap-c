---------------------------- MODULE BulkCycle ----------------------------
EXTENDS Naturals
\* Integer ticks, before the terminal clamp. Compare the local time numerator
\* against a per-tick reference that changes direction on each repeat.
VARIABLES duration, elapsed, local, reversed, yoyo
vars == <<duration, elapsed, local, reversed, yoyo>>
Init == /\ duration \in 1..16 /\ elapsed = 0 /\ local = 0
        /\ reversed = FALSE /\ yoyo \in BOOLEAN
Next == IF elapsed = 4 * duration THEN UNCHANGED vars
        ELSE /\ UNCHANGED <<duration, yoyo>>
             /\ elapsed' = elapsed + 1
             /\ local' = (IF local + 1 = duration THEN 0 ELSE local + 1)
             /\ reversed' = (IF local + 1 = duration /\ yoyo THEN ~reversed ELSE reversed)
Fast == IF elapsed < duration THEN elapsed
        ELSE IF yoyo /\ (elapsed \div duration) % 2 = 1
             THEN duration - (elapsed % duration) ELSE elapsed % duration
SameProgress == Fast = (IF reversed THEN duration - local ELSE local)
=============================================================================
