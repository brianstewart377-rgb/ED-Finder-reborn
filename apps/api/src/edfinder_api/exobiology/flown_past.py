"""Life a member flew past: planets in their own journals with biological
signals and no sample by them, best paid first.

It starts from the member's own lines and from nobody else's: each planet their
ship counted life on (``FSSBodySignals``) or they mapped (``SAASignalsFound``).
One with a finished sample of theirs is left out, unless they died with it
unsold (my_samples.sampled_in), as in the target list. What the galaxy and
the listener know of those planets then says what may live there and what it
pays, exactly as for the target list (targets.py).

Worked out when it is asked, and bounded:

  * the newest ``LINES_MAX`` such lines of the member;
  * of the planets, the ``PLANETS_MAX`` nearest to where they were last seen on
    which one of the best-paid species can be (where that is not known, the ones
    they saw last), each looked up by its own number
    (``bodies_frontier_body_uidx``);
  * each statement is ended after ``STATEMENT_TIMEOUT_MS``.

A sample taken with no journal to show for it is not known here. The page says
"not in the journals ED-Finder has".
"""
from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
import json
import math
from typing import Any, Final
import uuid

import asyncpg

from edfinder_api.exobiology import my_samples, rules, sightings, targets

LINES_MAX: Final = 20_000
PLANETS_MAX: Final = 600
# So many are listed in each order: the best paid, and the nearest.
LISTED_MAX: Final = 50
NEAR_LY: Final = (100, 1_000)
STATEMENT_TIMEOUT_MS: Final = 5_000
BIOLOGICAL: Final = "$SAA_SignalType_Biological;"
SPECIES: Final = rules.CHOICES[rules.HIGH_VALUE].species
BIGGEST_BODY: Final = (1 << 31) - 1

# $1 the member, $2 one more than the most lines.
LIFE_SQL = f"""
SELECT e.event_key->>'SystemAddress' AS system_id64, e.event_key->>'BodyID' AS body_id, e.event_type,
       e.event_timestamp AS seen_at, (e.event_payload->'Signals')::text AS signals,
       (e.event_payload->'Genuses')::text AS genuses
  FROM v3_private.journal_event e
 WHERE e.owner_account_id = $1
   AND e.event_type IN ('FSSBodySignals', 'SAASignalsFound')
   AND e.event_payload->'Signals' @> '[{{"Type": "{BIOLOGICAL}"}}]'::jsonb
 ORDER BY e.event_timestamp DESC
 LIMIT $2
"""
# The same in the systems of $3 alone (journal_event_system_idx).
LIFE_IN_SQL = LIFE_SQL.replace(" ORDER BY", "   AND e.event_key->>'SystemAddress' = ANY($3::text[])\n ORDER BY")
# There is no first-time bonus where people live, so those are left out, as in
# the target list.
HOMES_SQL = """
SELECT s.id64, s.name, s.x_ly, s.y_ly, s.z_ly
  FROM {schema}.systems s
 WHERE s.id64 = ANY($1::bigint[])
   AND NOT EXISTS (SELECT 1 FROM v3_state.system_state lived_in WHERE lived_in.system_id64 = s.id64)
"""
READ_TO_SQL = "SELECT max(event_timestamp) FROM v3_private.journal_event WHERE owner_account_id = $1"


@dataclass(frozen=True)
class Passed:
    """One planet the member's journals count life on."""

    system_id64: int
    body_id: int
    # When they last saw it.
    seen_at: datetime
    biological: int
    # The genera on their own map of it, as the game names them ("Stratum").
    genera: tuple[str, ...] | None
    mapped: bool


@dataclass(frozen=True)
class FlownPast:
    # The newest line of the member's journals.
    read_to: datetime | None = None
    # Planets with life and no finished sample of theirs.
    with_life: int = 0
    # False where there were more than were looked at.
    complete: bool = True
    found: targets.Found | None = None
    seen_at: Mapping[tuple[int, int], datetime] | None = None


def _listed(text: str | None) -> list[Mapping[str, Any]]:
    found = json.loads(text) if text else None
    return [one for one in found if isinstance(one, dict)] if isinstance(found, list) else []


def _number(text: str | None, most: int) -> int | None:
    return int(text) if text and text.isascii() and text.isdigit() and int(text) <= most else None


def passed(rows: Sequence[Mapping[str, Any]]) -> list[Passed]:
    """The planets, each once, the one seen last first. ``rows`` are the
    member's lines, newest first. A map says more than a count from afar."""
    found: dict[tuple[int, int], Passed] = {}
    for row in rows:
        system = _number(row["system_id64"], targets.BIGGEST_ID)
        body = _number(row["body_id"], BIGGEST_BODY)
        counts = [one.get("Count") for one in _listed(row["signals"]) if one.get("Type") == BIOLOGICAL]
        count = max((one for one in counts if type(one) is int and one > 0), default=0)
        if system is None or body is None or not count:
            continue
        mapped = row["event_type"] == "SAASignalsFound"
        genera = tuple(code.removesuffix("_genus") for one in _listed(row["genuses"])
                       if (code := my_samples.species_code(one.get("Genus")))) if mapped else ()
        before = found.get((system, body))
        if before is None or (mapped and not before.mapped):
            found[(system, body)] = Passed(system, body, before.seen_at if before else row["seen_at"], count,
                                           genera or None, mapped)
    return list(found.values())


_GENUS_CODES: Final = {one["genus_code"].casefold(): one["genus_code"] for one in SPECIES}


def own_life(planets: Sequence[Passed]) -> list[dict[str, Any]]:
    """What the member's own lines count, as the listener's rows have it
    (sightings.py). None is said to be from a surface map, even where it is:
    that would say somebody else has been there since."""
    return [{"system_id64": one.system_id64, "body_id": one.body_id, "biological_count": one.biological,
             "origin": "system_scan",
             "genera": one.genera and [_GENUS_CODES.get(code, code.capitalize()) for code in one.genera],
             "source_record_ts": one.seen_at} for one in planets]


async def passed_in(connection: asyncpg.Connection, account_id: uuid.UUID, systems: Sequence[int]) -> list[Passed]:
    """The planets in these systems that the member's own lines count life on,
    sampled since or not."""
    return passed(await connection.fetch(LIFE_IN_SQL, account_id, LINES_MAX, [str(one) for one in systems]))


def in_reading_order(planets: Sequence[Passed], systems: Mapping[int, targets.System],
                     nearest_first: bool) -> list[Passed]:
    """Those in one of the systems, in the order they are looked up in, as only
    ``PLANETS_MAX`` are read: from where the member is outwards, or where that
    is not known, the ones they saw last."""
    kept = [one for one in planets if one.system_id64 in systems]
    return sorted(kept, key=lambda one: systems[one.system_id64].distance_ly) if nearest_first else kept


async def read(connection: asyncpg.Connection, schema: str, account_id: uuid.UUID,
               here: tuple[float, float, float] | None) -> FlownPast:
    """The member's own planets, in one read-only picture of the database.
    ``here`` is where they are, for the distances."""
    async with connection.transaction(isolation="repeatable_read", readonly=True):
        await connection.execute("SET LOCAL jit = off")
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
        read_to = await connection.fetchval(READ_TO_SQL, account_id)
        rows = await connection.fetch(LIFE_SQL, account_id, LINES_MAX + 1) if read_to else []
        planets = passed(rows[:LINES_MAX])
        done = await my_samples.sampled_in(connection, account_id, sorted({one.system_id64 for one in planets}))
        planets = [one for one in planets if (one.system_id64, one.body_id) not in done]
        if not planets:
            return FlownPast(read_to=read_to)
        systems = {}
        for row in await connection.fetch(HOMES_SQL.format(schema=schema),
                                          sorted({one.system_id64 for one in planets})):
            at = (row["x_ly"], row["y_ly"], row["z_ly"])
            systems[row["id64"]] = targets.System(row["id64"], row["name"], math.dist(here, at) if here else 0.0, at)
        wanted = in_reading_order(planets, systems, here is not None)
        atmospheres, volcanism, quiet = await targets.words(connection)
        bodies = await connection.fetch(
            targets.planets_sql(targets.PLANETS_BY_NUMBER_SQL, schema, await sightings.ready(connection)),
            [one.system_id64 for one in wanted], rules.LANDABLE_TOLD_RIGHT, PLANETS_MAX + 1, quiet,
            *map(list, zip(*targets.windows(SPECIES, atmospheres), strict=True)), account_id,
            [one.body_id for one in wanted])
        complete = len(rows) <= LINES_MAX and len(bodies) <= PLANETS_MAX
        bodies = bodies[:PLANETS_MAX]
        parts = await targets.about(connection, schema, SPECIES, bodies, systems, atmospheres, volcanism, account_id,
                                    own_life(planets))
    return FlownPast(
        read_to, len(planets), complete,
        targets.Found(centre=here or (0.0, 0.0, 0.0), systems_looked_at=len(systems), searched_ly=0.0,
                      systems=systems, **parts),
        {(one.system_id64, one.body_id): one.seen_at for one in planets})


def best_first(read_: FlownPast, now: datetime) -> list[targets.Target]:
    """The planets where one of the best-paid species may be: the surest
    first, and of those the best paid."""
    return sorted(targets.judged(SPECIES, read_.found, now), key=targets.surest_first) if read_.found else []


def either_order(best: Sequence[targets.Target], read_: FlownPast) -> list[targets.Target]:
    """Those to list: the best ``LISTED_MAX`` and the nearest ``LISTED_MAX``,
    together, in the order of ``best``. The first so many of them by either
    order are the first of all by that order."""
    near = sorted(best, key=lambda one: distance(one, read_))[:LISTED_MAX]
    listed = {one.planet.body_pk for one in (*best[:LISTED_MAX], *near)}
    return [one for one in best if one.planet.body_pk in listed]


def distance(one: targets.Target, read_: FlownPast) -> float:
    """From where the member was last seen."""
    return read_.found.systems[one.planet.system_id64].distance_ly
