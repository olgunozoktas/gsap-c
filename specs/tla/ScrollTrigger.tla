---------------------------- MODULE ScrollTrigger ----------------------------
(*
 * Formal TLA+ Specification of GSAP-C ScrollTrigger State Machine
 *
 * Exhaustively verifies:
 *  1. Exact scroll zone partition (BEFORE / ACTIVE / AFTER) vs [start_px, end_px]
 *  2. Pin safety: pin is active IFF trigger is in ACTIVE zone (when pin_enabled)
 *  3. Progress & scrubbed smooth_progress strictly clamped in [0, MAX_P]
 *  4. 4-way toggle transitions (onEnter, onLeave, onEnterBack, onLeaveBack)
 *     only fire on genuine zone boundary crossings with consistent direction
 *)

EXTENDS Integers

CONSTANTS
    MAX_SCROLL,     \* e.g. 6
    START_PX,       \* e.g. 2
    END_PX,         \* e.g. 4 (START_PX < END_PX < MAX_SCROLL)
    MAX_P           \* e.g. 2 (discrete progress 0..MAX_P)

ZONES == {"BEFORE", "ACTIVE", "AFTER"}
EVENTS == {"NONE", "ON_ENTER", "ON_LEAVE", "ON_ENTER_BACK", "ON_LEAVE_BACK"}

VARIABLES
    scroll_y,
    zone,
    direction,      \* -1 or 1
    pin_enabled,
    pin_active,
    progress,
    smooth_progress,
    last_event,
    active_flag

vars == <<
    scroll_y, zone, direction, pin_enabled, pin_active,
    progress, smooth_progress, last_event, active_flag
>>

ZoneOf(y) ==
    IF y < START_PX THEN "BEFORE"
    ELSE IF y > END_PX THEN "AFTER"
    ELSE "ACTIVE"

ProgressOf(y) ==
    IF y <= START_PX THEN 0
    ELSE IF y >= END_PX THEN MAX_P
    ELSE ((y - START_PX) * MAX_P) \div (END_PX - START_PX)

TransitionEvent(oldZ, newZ) ==
    IF oldZ = "BEFORE" /\ newZ = "ACTIVE" THEN "ON_ENTER"
    ELSE IF oldZ = "BEFORE" /\ newZ = "AFTER" THEN "ON_LEAVE"
    ELSE IF oldZ = "ACTIVE" /\ newZ = "AFTER" THEN "ON_LEAVE"
    ELSE IF oldZ = "AFTER" /\ newZ = "ACTIVE" THEN "ON_ENTER_BACK"
    ELSE IF oldZ = "AFTER" /\ newZ = "BEFORE" THEN "ON_LEAVE_BACK"
    ELSE IF oldZ = "ACTIVE" /\ newZ = "BEFORE" THEN "ON_LEAVE_BACK"
    ELSE "NONE"

Init ==
    /\ scroll_y = 0
    /\ zone = ZoneOf(0)
    /\ direction = 1
    /\ pin_enabled \in BOOLEAN
    /\ pin_active = (pin_enabled /\ ZoneOf(0) = "ACTIVE")
    /\ progress = ProgressOf(0)
    /\ smooth_progress = ProgressOf(0)
    /\ last_event = "NONE"
    /\ active_flag = (ZoneOf(0) = "ACTIVE")

(* Action 1: Scroll to any new position y in 0..MAX_SCROLL *)
ScrollTo(y) ==
    /\ y \in 0..MAX_SCROLL
    /\ y /= scroll_y
    /\ LET newZ == ZoneOf(y)
           newP == ProgressOf(y)
           newDir == IF y > scroll_y THEN 1 ELSE -1
           ev == TransitionEvent(zone, newZ)
       IN
       /\ scroll_y' = y
       /\ zone' = newZ
       /\ direction' = newDir
       /\ pin_active' = (pin_enabled /\ newZ = "ACTIVE")
       /\ active_flag' = (newZ = "ACTIVE")
       /\ progress' = newP
       /\ \* Smooth scrub moves one step toward target progress (monotone convergence)
          smooth_progress' =
              IF smooth_progress < newP THEN smooth_progress + 1
              ELSE IF smooth_progress > newP THEN smooth_progress - 1
              ELSE smooth_progress
       /\ last_event' = ev
       /\ UNCHANGED <<pin_enabled>>

(* Action 2: Scrub settle tick without scroll movement *)
ScrubTick ==
    /\ smooth_progress /= progress
    /\ smooth_progress' =
           IF smooth_progress < progress THEN smooth_progress + 1
           ELSE smooth_progress - 1
    /\ last_event' = "NONE"
    /\ UNCHANGED <<scroll_y, zone, direction, pin_enabled, pin_active, progress, active_flag>>

Next ==
    \/ \E y \in 0..MAX_SCROLL : ScrollTo(y)
    \/ ScrubTick

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* SAFETY INVARIANTS *)

TypeOK ==
    /\ scroll_y \in 0..MAX_SCROLL
    /\ zone \in ZONES
    /\ direction \in {-1, 1}
    /\ pin_enabled \in BOOLEAN
    /\ pin_active \in BOOLEAN
    /\ active_flag \in BOOLEAN
    /\ progress \in 0..MAX_P
    /\ smooth_progress \in 0..MAX_P
    /\ last_event \in EVENTS

ZoneMatchesScroll ==
    /\ (zone = "BEFORE" <=> scroll_y < START_PX)
    /\ (zone = "ACTIVE" <=> (scroll_y >= START_PX /\ scroll_y <= END_PX))
    /\ (zone = "AFTER"  <=> scroll_y > END_PX)

PinOnlyWhenActive ==
    pin_active <=> (pin_enabled /\ zone = "ACTIVE")

ActiveFlagMatchesZone ==
    active_flag <=> (zone = "ACTIVE")

ProgressConsistentWithZone ==
    /\ (zone = "BEFORE" => progress = 0)
    /\ (zone = "AFTER"  => progress = MAX_P)

EventDirectionConsistency ==
    /\ (last_event = "ON_ENTER"      => zone = "ACTIVE" /\ direction = 1)
    /\ (last_event = "ON_LEAVE"      => zone = "AFTER"  /\ direction = 1)
    /\ (last_event = "ON_ENTER_BACK" => zone = "ACTIVE" /\ direction = -1)
    /\ (last_event = "ON_LEAVE_BACK" => zone = "BEFORE" /\ direction = -1)

=============================================================================
