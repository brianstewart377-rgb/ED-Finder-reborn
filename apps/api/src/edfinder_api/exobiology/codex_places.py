"""Where to go for a codex entry that the member has not found: a few systems in
which other players have reported it (codex.py, ``Reported``), the nearest to the
member first. The feed does not say who reported it, and neither does this.

The region that is asked for goes first. Where nobody has reported it there, the
systems are those nearest by in other regions.

It is asked for one entry, when a member opens it. The systems are in the process
already: at most ``codex.PLACES`` for each region, so 840. How far each is, its box
says well enough to choose (``codex.box``). Of the ``LOOKED_AT`` nearest the name and
the place are read by the key of the galaxy's systems, and the planet by the
listener's index, which begins with the system. Every statement is ended after
``targets.STATEMENT_TIMEOUT_MS``.
"""
from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
import math
from typing import Any, Final
import uuid

import asyncpg

from edfinder_api.exobiology import codex, targets
from edfinder_api.journal.flight_log import SOL_ID64

SHOWN: Final = 5
# More than are shown: the galaxy may not have the name of a new one yet.
LOOKED_AT: Final = 15

REPORTS_SQL = """
SELECT system_id64, species_code, body_name, latitude, longitude, source_record_ts AS seen_at
  FROM v3_observe.codex_sighting
 WHERE system_id64 = ANY($1::bigint[]) AND starts_with(lower(species_code), $2)
 ORDER BY source_record_ts DESC, body_name
"""

Position = Sequence[float]


class NotRead(Exception):
    """Nothing of the listener's table could be read."""


@dataclass(frozen=True)
class Place:
    id64: int
    name: str
    region: int
    seen_at: datetime
    # The planet, where a report named it.
    body_name: str | None
    # Where on it, latitude and longitude in degrees, where that report had it.
    spot: tuple[float, float] | None
    # None where nobody knows where the member is.
    distance_ly: float | None


@dataclass(frozen=True)
class Places:
    # The system the distances are from.
    near: str | None
    places: Sequence[Place]
    # None there so far, and the listener's table has not been read to its end since
    # the site was started. Each time it is asked for reads on a little.
    still_reading: bool = False


def _placed(id64: int, at: Position | None) -> Position | None:
    """A system whose place is not known is kept in the galaxy as Sol's."""
    return at if at and (any(at) or id64 == SOL_ID64) else None


def _told_best(reports: Sequence[Any]) -> Any:
    """Of the reports from one system, the newest first, the one to fly there by: one with the
    planet and where on it before one with the planet alone, and that before one with neither."""
    return max(reports, key=lambda one: (one["body_name"] is not None and one["latitude"] is not None,
                                         one["body_name"] is not None))


def nearest(kept: Sequence[tuple[int, int]], here: Position | None) -> list[tuple[int, int]]:
    """The ``LOOKED_AT`` nearest by their boxes. Where nobody knows where the member
    is, those of the newest reports."""
    return sorted(kept, key=lambda one: math.dist(codex.box(one[1])[0], here))[:LOOKED_AT] if here else list(kept[:LOOKED_AT])


async def read(connection: asyncpg.Connection, schema: str, account_id: uuid.UUID, species: str, colour: str | None,
               region: int | None, whose: targets.Whose | None) -> Places:
    seen = await targets.last_seen(connection, schema, account_id, whose)
    async with connection.transaction(readonly=True):
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(targets.STATEMENT_TIMEOUT_MS))
        here = seen and _placed(seen.id64, (await targets.places(connection, schema, [seen.id64])).get(seen.id64))
        near = seen.name if seen and here else None
        if await codex.REPORTED.read(connection) is None:
            raise NotRead
        kept = codex.REPORTED.places(species, colour, region)
        if not kept and not codex.REPORTED.read_through:
            return Places(near, [], still_reading=True)
        kept = kept or codex.REPORTED.places(species, colour, None)
        if not kept:
            return Places(near, [])
        chosen = {id64: where for where, id64 in nearest(kept, here)}
        systems = await connection.fetch(codex.SYSTEMS_SQL.format(schema=schema), list(chosen))
        reports = await connection.fetch(REPORTS_SQL, list(chosen), species)
    found = []
    for row in systems:
        theirs = [one for one in reports if one["system_id64"] == row["id64"]
                  and codex.told_apart(one["species_code"].casefold()) == (species, colour)]
        if not row["name"] or not theirs:
            continue
        at = _placed(row["id64"], (row["x_ly"], row["y_ly"], row["z_ly"])) or codex.box(row["id64"])[0]
        best = _told_best(theirs)
        found.append(Place(row["id64"], row["name"], chosen[row["id64"]], best["seen_at"], best["body_name"],
                           (best["latitude"], best["longitude"]) if best["body_name"] and best["latitude"] is not None else None,
                           math.dist(at, here) if here else None))
    found.sort(key=lambda one: (one.distance_ly or 0, -one.seen_at.timestamp()))
    return Places(near, found[:SHOWN])
