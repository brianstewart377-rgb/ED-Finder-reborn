"""Room on Find's card: a system's orbital slots, as a range.

Nobody can say how many orbital slots one body has: no rule, formula or game
data feed gives it ("Ratings rebuild — design", the search of 23 November
2026), and players report similar moons with none and with two. A whole
system's total does follow how many bodies it has, so Find's card shows a
range for the system, labelled as an estimate, and tells the player to check
each body in the game (decision 10). It is never part of Find's order: the
order takes the body count itself.

The range was drawn on 2 December 2026 from the owner's sheet of counts read
in the game's System Architect view (``tests/fixtures/slot_counts``): 332
systems with 7 or more bodies, every orbital count known, and the same number
of bodies on the sheet as ED-Finder holds. The lower line is where about 1
system in 10 falls below and the upper where about 1 in 10 falls above, in
whole slots, the upper one rounded outwards: 282 of the 332 (85%) are inside,
and at least 8 in 10 at every size from 7 bodies to over 50. Of the 50
outside, 36 are 1 to 3 slots out.

Tried and left out, because they did not make the range any narrower: counting
stars, planets, moons, gas giants, ringed and icy bodies each on their own.
Guessing from the body count alone, the middle 8 systems in 10 span 10.4
slots; with those counted apart, 10.2 to 10.9.
"""

from __future__ import annotations

# Fewer known bodies than this and the card gives no range. Only 9 such
# systems could be checked, and they ran from 1.5 to 3 slots a body.
MIN_BODIES = 7


def orbital_range(bodies_known: int) -> tuple[int, int] | None:
    """The fewest and the most orbital slots a system with this many known
    bodies (stars, planets and moons) probably has between them: about 8
    systems in 10 fall inside. None under ``MIN_BODIES``: too uncertain.

    10 bodies: 13 to 20. 20: 24 to 34. 30: 35 to 48.
    """
    if isinstance(bodies_known, bool) or not isinstance(bodies_known, int):
        raise TypeError("bodies_known must be a whole number")
    if bodies_known < MIN_BODIES:
        return None
    # 1.1 slots a body and 2.5 more, to 1.4 slots a body and 6 more.
    return (11 * bodies_known + 25) // 10, (14 * bodies_known + 60) // 10
