"""Holes in a commander's journals: a time of play that never reached the site.

What a member did in one is not known. They may have sold or lost what they
carried, so what was on board before it is not sure (exobiology/my_samples.py),
and the flight log says that the way is missing (journal/flight_log.py).

How one is told. Every jump the game writes has its own length. Where that does
not lead from the last place the journals name to the next, something moved the
commander that is not in them. So does a line about another system with no jump
to it. That is a hole, unless one of these did it:

  * A death. The ``Died`` line is there, and they came back wherever that was.
  * A fleet carrier or a megaship. One that jumps with the commander aboard and
    the game running leaves a ``CarrierJump``, which is a place like any other.
    One that jumps while the game is off leaves nothing. An uploaded journal has
    their dockings, so it says whether they were aboard. The plugin does not
    send dockings: there it is only a hole when the last thing they did was work
    on a planet, in a system no carrier had brought them to.
  * Another player's ship. Its jumps are in the crew's journals, and afterwards
    they set off again from where they had left their own: two places the way does
    not lead to, and the second is reached from before the first.
  * Lines the site does not keep: less than ``FEW_LY``, or ``SHORT``, is no hole.

In doubt it is no hole: a member who is told of one that is not there cannot
fill it. Only where something else proves that lines are missing, a sale of
samples that were never seen here (exobiology/my_samples.py), is a time that the
plugin's lines leave open looked at too (``doubtful``). Until December 2026 the table kept the first of two equal ``Location``
lines, so that one is missing says nothing. ``Shutdown`` is not kept at all, so a file that was cut
short cannot be told by its end.
"""
from __future__ import annotations

from collections.abc import Awaitable, Callable, Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import math
import re
from typing import Any, Final
import uuid

import asyncpg

from edfinder_api.journal.firsts import JUMPS, QUERY_TIMEOUT_SECONDS

FEW_LY: Final = 5.0
SHORT: Final = timedelta(minutes=15)
# The furthest a fleet carrier goes in one jump.
LONGEST_CARRIER_JUMP_LY: Final = 500
# A jump's length and the two positions are both rounded by the game.
SAME_LENGTH_LY: Final = 0.1
# How many jumps are looked at, the newest first, and how many times around one
# of them. Past that a hole is missed.
JUMPS_MAX: Final = (2_000, 20_000)
LOOKS_MAX: Final = 30
LINES_MAX: Final = 5_000
# So many jumps before a day are enough to know another player's ship.
JUMPS_BEFORE: Final = 40
END_OF_TIME: Final = datetime(9999, 1, 1, tzinfo=timezone.utc)

_SESSION: Final = frozenset({"Fileheader", "Commander", "LoadGame"})
# Not done from a landing pad. (The game writes some scans by itself.)
_AWAY: Final = frozenset({
    "ScanOrganic", "SAAScanComplete", "SAASignalsFound", "FSSAllBodiesFound", "FSSDiscoveryScan", "Touchdown",
    "Liftoff", "ApproachBody", "LeaveBody"})
_ON_A_PLANET: Final = frozenset({"ScanOrganic", "SAAScanComplete", "SAASignalsFound"})
_CARRIERS_NAME = re.compile(r"[A-Z0-9]{3}-[A-Z0-9]{3}")

# The jumps from the last one before $3 on, the newest first.
PLACES_SQL = """
SELECT e.event_type, e.event_timestamp, e.event_key->>'SystemAddress' AS system_id64,
       e.event_payload->'StarPos' AS star_pos, e.event_payload->'JumpDist' AS jump_dist
  FROM v3_private.journal_event e
 WHERE e.owner_account_id = $1
   AND e.owner_commander_id = $2
   AND e.event_type IN ('FSDJump', 'CarrierJump')
   AND e.event_timestamp >= coalesce((
        SELECT earlier.event_timestamp
          FROM v3_private.journal_event earlier
         WHERE earlier.owner_account_id = $1
           AND earlier.owner_commander_id = $2
           AND earlier.event_type IN ('FSDJump', 'CarrierJump')
           AND earlier.event_timestamp < $3::timestamptz
         ORDER BY earlier.event_timestamp DESC
         OFFSET $4
         LIMIT 1), '-infinity'::timestamptz)
   AND e.event_timestamp <= $5::timestamptz
 ORDER BY e.event_timestamp DESC, e.source_offset DESC
 LIMIT $6
"""
# The first jump after a time, or the end of time.
NEXT_JUMP_SQL = """
SELECT e.event_timestamp
  FROM v3_private.journal_event e
 WHERE e.owner_account_id = $1
   AND e.owner_commander_id = $2
   AND e.event_type IN ('FSDJump', 'CarrierJump')
   AND e.event_timestamp > $3::timestamptz
 ORDER BY e.event_timestamp
 LIMIT 1
"""
# Every line from one time to another. ``FSDTarget`` names a system they are not in.
AROUND_SQL = """
SELECT line.event_type, line.event_timestamp, line.system_id64, line.station_type, line.station_name, line.on_planet,
       run.importer_version NOT LIKE 'edmc-plugin-%' AS uploaded
  FROM (
    SELECT e.event_type, e.event_timestamp, e.source_offset, e.source_run_id,
           e.event_key->>'SystemAddress' AS system_id64, e.event_payload->>'StationType' AS station_type,
           e.event_payload->>'StationName' AS station_name, e.event_payload->>'OnPlanet' AS on_planet
      FROM v3_private.journal_event e
     WHERE e.owner_account_id = $1
       AND e.owner_commander_id = $2
       AND e.event_type <> 'FSDTarget'
       AND e.event_timestamp BETWEEN $3::timestamptz AND $4::timestamptz
     ORDER BY e.event_timestamp, e.source_offset
     LIMIT $5
  ) line
  LEFT JOIN v3_source.source_run run ON run.source_run_id = line.source_run_id
 ORDER BY line.event_timestamp, line.source_offset
"""

Row = Mapping[str, Any]
Position = tuple[float, float, float]
Around = Callable[[datetime, datetime], Awaitable[Sequence[Row]]]


@dataclass(frozen=True)
class Hole:
    """From the last line before it to the first after it."""

    start: datetime
    end: datetime
    # False: a carrier may have moved them, and nothing be missing.
    sure: bool = True


@dataclass(frozen=True)
class Place:
    """Where one jump led."""

    at: datetime
    system_id64: str | None
    position: Position | None
    # How far the jump says it went. None for a carrier's, which does not say.
    length: float | None
    carrier: bool


def position_of(value: object) -> Position | None:
    if not isinstance(value, list) or len(value) != 3:
        return None
    if not all(type(one) in (int, float) and abs(one) <= 100_000 for one in value):
        return None
    return float(value[0]), float(value[1]), float(value[2])


def place_of(row: Row) -> Place:
    length = row["jump_dist"]
    return Place(row["event_timestamp"], row["system_id64"], position_of(row["star_pos"]),
                 float(length) if type(length) in (int, float) and 0 <= length < 100_000 else None,
                 row["event_type"] == "CarrierJump")


def _off(before: Place, place: Place) -> float:
    """By how much, at least, the jump to ``place`` did not start at ``before``;
    0 where that cannot be told."""
    if before.position is None or place.position is None:
        return 0.0
    apart = math.dist(before.position, place.position)
    if place.carrier:
        return max(0.0, apart - LONGEST_CARRIER_JUMP_LY)
    return 0.0 if place.length is None else abs(apart - place.length)


def misfits(places: Sequence[Place]) -> list[int]:
    """Which of these places, oldest first, the way does not lead to from the
    one before; less the two ends of a flight in another player's ship."""
    found: list[int] = []
    for number in range(1, len(places)):
        place = places[number]
        if _off(places[number - 1], place) <= FEW_LY:
            continue
        left = places[found[-1] - 1] if found else None
        if left is not None and left.position and place.length is not None and _off(left, place) <= SAME_LENGTH_LY:
            found.pop()
        else:
            found.append(number)
    return found


def _aboard(row: Row) -> bool:
    """Whether the station of this line can jump."""
    kind = (row["station_type"] or "").casefold()
    if kind:
        return "carrier" in kind or kind == "megaship"
    return bool(_CARRIERS_NAME.fullmatch(row["station_name"] or ""))


def between(lines: Sequence[Row], carriers_at: Collection[str] = (), doubtful: bool = False) -> Hole | None:
    """The hole in these lines, oldest first; None where something explains why
    they do not fit, or may. The first is the jump to the last place the way
    leads to. The last is the jump that does not start there, or the newest line
    there is. ``carriers_at``: systems a carrier has brought them to.
    ``doubtful``: one in which they may only have docked at a carrier counts too,
    and says that it is not sure."""
    if len(lines) < 2 or any(row["event_type"] == "Died" for row in lines):
        return None
    here, end = lines[0]["system_id64"], lines[-1]
    came = next((number for number, row in enumerate(lines) if row["system_id64"] not in (None, here)),
                len(lines) - 1 if end["event_type"] in JUMPS else None)
    if came is None:
        return None
    # The lines about where they were, and the session after them in which they
    # were somewhere else.
    left = max(number for number in range(came) if number == 0 or lines[number]["system_id64"] == here)
    loaded = [number for number in range(left + 1, came) if lines[number]["event_type"] == "LoadGame"]
    if loaded:
        came = loaded[-1]
        while came > left + 1 and lines[came - 1]["event_type"] in _SESSION:
            came -= 1
    left = came - 1
    hole = Hole(lines[left]["event_timestamp"], lines[came]["event_timestamp"])
    if hole.end - hole.start < SHORT:
        return None

    before = lines[:left + 1]
    aboard = lines[0]["event_type"] == "CarrierJump"
    for row in before[1:]:
        kind = row["event_type"]
        if kind == "Docked" or (kind == "Location" and (row["station_type"] or row["station_name"])):
            aboard = _aboard(row)
        elif kind in _AWAY or (kind == "Disembark" and row["on_planet"] == "true"):
            aboard = False
    if aboard:
        return None
    if lines[left]["uploaded"]:
        return hole
    # The plugin sent the last of it: they may have docked at a carrier since,
    # and it does not say.
    back = next((row for row in lines[came:] if row["event_type"] == "Location"), None)
    if here in carriers_at or (back is not None and _aboard(back)):
        return None
    if lines[left]["event_type"] not in _ON_A_PLANET:
        return Hole(hole.start, hole.end, sure=False) if doubtful else None
    return hole


async def _holes(places: Sequence[Place], around: Around, since: datetime, until: datetime, most: int,
                 doubtful: bool = False) -> list[Hole]:
    """The last ``most`` holes after ``since``, the newest first. ``places`` are
    the jumps from the last one before it, oldest first; ``around`` gives every
    line between two times."""
    if not places:
        return []
    found: list[Hole] = []
    carriers_at = {one.system_id64 or "" for one in places if one.carrier}
    # Each time to look into: from the place the way leads to, to the one it does
    # not. The newest: what follows the last jump.
    spans = [(places[number - 1], places[number].at) for number in misfits(places)]
    spans.append((places[-1], until))
    for place, to in reversed(spans[-LOOKS_MAX:]):
        if to < since:
            break
        lines = await around(place.at, to)
        if len(lines) > LINES_MAX:
            continue
        first = next((number for number, row in enumerate(lines)
                      if row["event_type"] in JUMPS and row["system_id64"] == place.system_id64), None)
        hole = None if first is None else between(
            _up_to_the_jump(lines[first:], to), carriers_at, doubtful)
        if hole is not None and hole.end >= since:
            found.append(hole)
            if len(found) == most:
                break
    return found


def _up_to_the_jump(lines: Sequence[Row], to: datetime) -> Sequence[Row]:
    """Without what follows the jump at ``to`` in the same second."""
    last = next((number for number, row in enumerate(lines)
                 if number and row["event_type"] in JUMPS and row["event_timestamp"] == to), None)
    return lines if last is None else lines[:last + 1]


def _reader(connection: asyncpg.Connection, account_id: uuid.UUID, commander_id: uuid.UUID) -> Around:
    async def around(first: datetime, last: datetime) -> Sequence[Row]:
        return await connection.fetch(AROUND_SQL, account_id, commander_id, first, last, LINES_MAX + 1,
                                      timeout=QUERY_TIMEOUT_SECONDS)
    return around


async def last_hole(connection: asyncpg.Connection, account_id: uuid.UUID, commander_id: uuid.UUID,
                    since: datetime, until: datetime = END_OF_TIME) -> Hole | None:
    """The last hole in one commander's journals after ``since``, and before
    ``until``. The newest jumps are read first: most often that is enough."""
    hole = None
    for most in JUMPS_MAX:
        rows = await connection.fetch(PLACES_SQL, account_id, commander_id, since, 0, until, most,
                                      timeout=QUERY_TIMEOUT_SECONDS)
        hole = next(iter(await _holes([place_of(row) for row in reversed(rows)],
                                      _reader(connection, account_id, commander_id), since, until, 1)), None)
        if hole is not None or len(rows) < most:
            break
    return hole


async def only_hole(connection: asyncpg.Connection, account_id: uuid.UUID, commander_id: uuid.UUID,
                    since: datetime, until: datetime) -> Hole | None:
    """The one time between these two that may be missing, for lines of which it
    is known that they are; None where there is no such time, or more than one."""
    rows = await connection.fetch(PLACES_SQL, account_id, commander_id, since, 0, until, JUMPS_MAX[0],
                                  timeout=QUERY_TIMEOUT_SECONDS)
    return the_only(await _holes([place_of(row) for row in reversed(rows)],
                                 _reader(connection, account_id, commander_id), since, until, 2, True), until)


def the_only(found: Sequence[Hole], until: datetime) -> Hole | None:
    return found[0] if len(found) == 1 and found[0].end <= until else None


async def holes_in(connection: asyncpg.Connection, account_id: uuid.UUID, commander_id: uuid.UUID,
                   first: datetime, last: datetime) -> list[Hole]:
    """The holes that end after ``first`` or begin before ``last``, oldest first:
    those of a day, with the one before its first line and after its last. Those
    that are not ``sure`` are among them, for the caller to prove or to leave out."""
    following = await connection.fetchval(NEXT_JUMP_SQL, account_id, commander_id, last,
                                          timeout=QUERY_TIMEOUT_SECONDS)
    rows = await connection.fetch(PLACES_SQL, account_id, commander_id, first, JUMPS_BEFORE,
                                  following or END_OF_TIME, JUMPS_MAX[-1], timeout=QUERY_TIMEOUT_SECONDS)
    if not rows:
        return []
    places = [place_of(row) for row in reversed(rows)]
    around = _reader(connection, account_id, commander_id)
    found = await _holes(places, around, first, END_OF_TIME if following is None else following,
                         LOOKS_MAX, True)
    return [hole for hole in reversed(found) if hole.start <= last]
