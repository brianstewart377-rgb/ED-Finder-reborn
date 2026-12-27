"""Whether a planet can be landed on: what its record says, and what is so today.

Until Odyssey (19 May 2021) nobody could land on a planet with an atmosphere, and
the old version of the game went on reporting so until Update 14 parted the two on
29 November 2022. Nobody scans a planet again because the game has changed, so a
planet last scanned before that day is still on record as one that cannot be
landed on, thin air or not. The game says otherwise now of nearly all of them.

So such a "no" is not taken as an answer. A planet counts as landable where

* its record says that it cannot be landed on, and is from before that day,
* it is of one of the five solid kinds, and
* its air is thin, by the name the game gives it.

Everything else keeps what its record says. The stored rows are left as they are:
this is where the answer is worked out, for every reader of ``bodies.is_landable``
(Plan, the System page, Find's cards and facts, Haul), so that no two can differ.
Exobiology asks it another way: it takes no old "no" as an answer and says "check
you can land", because its own limits do the rest. The day is the same one
(``exobiology/rules.json``, "landable_told_right").

How sure it is, from Spansh's records on 27 December 2026
(``docs/development/rulebook-landable-and-locks.md``): all 25 such planets that had
been scanned again can be landed on. Of the same kinds scanned since that day, 99.5
in 100 can. About 1 in 185 of those this takes for landable is not.

What was left out on purpose: a limit on pressure ("Thin" is the game's own word for
up to a tenth of an atmosphere), one on gravity (the slot rule has its own), and
"Hot thin" air, where two in three of the planets scanned since cannot be landed on.
A planet without air needs nothing: the old "no" was right about those.
"""
from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime, timezone
from typing import Any, Final

# From when on a record's "cannot be landed on" is believed.
LANDABLE_TOLD_RIGHT: Final = datetime(2022, 11, 29, tzinfo=timezone.utc)
# Spansh's names for the kinds of planet one can land on (bodies.body_class).
SOLID_CLASSES: Final = frozenset((
    "High metal content world", "Icy body", "Metal-rich body", "Rocky body", "Rocky Ice world",
))
THIN: Final = "Thin "


def landable_by_todays_rules(body: Mapping[str, Any]) -> bool:
    """Whether its record says that a planet cannot be landed on, and today it can.

    ``body``: is_landable, source_updated_at (when it was last scanned), body_class
    and atmosphere (its name in words), as the galaxy tables have them."""
    scanned = body["source_updated_at"]
    return (body["is_landable"] is False and scanned is not None and scanned < LANDABLE_TOLD_RIGHT
            and body["body_class"] in SOLID_CLASSES and (body["atmosphere"] or "").startswith(THIN))


def as_of_today(body: Mapping[str, Any]) -> dict[str, Any]:
    """The same row with ``is_landable`` as it is today, and with
    ``landable_by_todays_rules`` beside it, so that a page can say so."""
    today = landable_by_todays_rules(body)
    return {**body, "is_landable": True if today else body["is_landable"], "landable_by_todays_rules": today}
