"""Systems near a place that are known by name only: the galaxy has where they are, and no
star and no planet of them.

Most of them are known because a route led through them: an app sends the names and the places
of a plotted route, and of the next star of a jump, and nobody has to stop there for it. Near
Sol there is hardly one; far out they are about half of what is known.

"Nobody has sent a planet from there" is all that this says. Somebody may have been there
without sending anything. What is different from the systems whose number is missing
(unreported.py): the place is known exactly, so there is a distance, and a way through several
of them.

What is offered:

  * nothing with a star or a planet on record, and nothing that Targets does not look at
    either: where people live, the member's own claims (``targets.WORTH_LOOKING_AT``);
  * nothing that the game lets nobody into (``locked_places.json``, which says how it was
    counted);
  * those with a c in their name first, then d, then b, then the others, and each of these the
    nearest first. unreported.py has the count: a planet that Targets would list was in about
    1 in 12 of the systems with a c and 1 in 13 of those with a d, in 1 in 20 with a b, and in
    1 in 165 with an a.

It is worked out when it is asked, within limits (docs/ARCHITECTURE.md, "The scale"): the
systems within ``RADIUS_MAX_LY``, by the 10 ly cells as Targets finds them; at most
``COUNTED_MAX`` of them are taken, the nearest first; and only for the best ``LOOKED_AT`` it is
asked whether the listener or the member's own journals have come across them since. Where
that takes longer than ``targets.STATEMENT_TIMEOUT_MS`` there is no list, and the rest of the
page is there without it.
"""
from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
import json
from pathlib import Path
import re
from typing import Final
import uuid

import asyncpg

from edfinder_api.config import log
from edfinder_api.exobiology import sightings, targets, unreported

RADIUS_MAX_LY: Final = 50
COUNTED_MAX: Final = 3_000
LOOKED_AT: Final = 100
LISTED: Final = 50

_LOCKED: Final = json.loads(Path(__file__).with_name("locked_places.json").read_text(encoding="utf-8"))
_LOCKED_SECTORS: Final = tuple(f"{sector} " for sector in _LOCKED["sectors"])
_LOCKED_SYSTEMS: Final = frozenset(_LOCKED["systems"])

# "... IL-N c7-131": the end of a name that the game made up, with the letter for the size of
# its box.
_LETTER = re.compile(r" [A-Z]{2}-[A-Z] ([a-h])[0-9]+(?:-[0-9]+)?$")
_BEST_LETTERS: Final = ("c", "d", "b")


@dataclass(frozen=True)
class KnownByName:
    # How far was looked.
    radius_ly: float
    # All there are, as far as they were counted (``more``: there are more), less the locked ones.
    total: int
    more: bool
    locked: int
    # The best to go to first.
    systems: Sequence[targets.System]


def is_locked(system: targets.System) -> bool:
    return system.id64 in _LOCKED_SYSTEMS or system.name.startswith(_LOCKED_SECTORS)


def letter(name: str) -> str | None:
    """The letter in a name that the game made up; None for one from a catalogue."""
    found = _LETTER.search(name)
    return found.group(1) if found else None


def best_first(systems: Iterable[targets.System]) -> list[targets.System]:
    def place(system: targets.System) -> tuple[int, float, int]:
        one = letter(system.name)
        return (_BEST_LETTERS.index(one) if one in _BEST_LETTERS else len(_BEST_LETTERS),
                system.distance_ly, system.id64)
    return sorted(systems, key=place)


# The systems that Targets looks at, less those with a star or a planet. $1 to $7 are the same.
SYSTEMS_SQL: Final = targets.SYSTEMS_SQL.replace(
    " WHERE s.macro_grid_key", " WHERE s.loaded_body_count = 0 AND coalesce(s.source_body_count, 0) = 0\n   AND s.macro_grid_key")


async def read(connection: asyncpg.Connection, schema: str, start_id64: int, place: Sequence[float], radius_ly: float,
               account_id: uuid.UUID) -> KnownByName | None:
    """``start_id64``: the system that is looked from, at ``place``. It may well be one of them, or one that
    the galaxy does not have yet, and is not offered. None where it took too long."""
    radius = min(float(radius_ly), float(RADIUS_MAX_LY))
    try:
        async with connection.transaction(readonly=True):
            await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(targets.STATEMENT_TIMEOUT_MS))
            rows = await connection.fetch(
                SYSTEMS_SQL.format(schema=schema), targets.grid_keys_within(place, radius), *place, radius ** 2,
                account_id, COUNTED_MAX + 1)
            found = [one for one in targets.systems_from(rows[:COUNTED_MAX]).values() if one.id64 != start_id64]
            systems = best_first(one for one in found if not is_locked(one))
            asked = [one.id64 for one in systems[:LOOKED_AT]]
            heard: set[int] = set()
            if asked:
                been = await connection.fetch(unreported.BEEN_SQL, account_id, list(map(str, asked)), list(unreported.BEEN_THERE))
                heard = {int(row["id"]) for row in been}
                if await sightings.ready(connection):
                    heard |= {row["system_id64"] for row in await connection.fetch(unreported.HEARD_SQL, asked)}
    except asyncpg.exceptions.QueryCanceledError:
        log.warning("exobiology: the systems known by name only took more than %s ms, and were left out",
                    targets.STATEMENT_TIMEOUT_MS)
        return None
    return KnownByName(
        radius, len(systems) - len(heard), len(rows) > COUNTED_MAX, len(found) - len(systems),
        [one for one in systems[:LOOKED_AT] if one.id64 not in heard][:LISTED])
