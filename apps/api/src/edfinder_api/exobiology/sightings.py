"""What the EDDN listener has seen of the planets found: walked on, life
signals and species (migration 042's tables in ``v3_observe``).

Until that migration is applied the tables are not there, and the page works
from the galaxy tables alone (``ready``). The API reads them with its own
login, which on the Pi owns every table (deploy/pi/postgres.yml: the
``POSTGRES_USER``), so no right has to be given to it.

What each says, and how it is used:

  * a flag that somebody walked there is final; "not walked" is kept with the
    last time it was seen, which is right to within a week;
  * a flag that somebody had mapped it is final too, and is a sign of its own
    of how likely it is that somebody walked there (ranking.sign);
  * the listener keeps only planets that can be landed on, so a row about one
    proves that, whatever the galaxy's own record says; so does the member's
    own scan, or their having been down there;
  * the newest count of life signals is used, and the newest list of genera;
  * a species logged there is there.

The feed does not say who sent a line, and the member's own are among them. What
their own journals can explain is told apart (own_visits.py): it is no sign that
somebody else has been there.
"""
from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import Any, Final

import asyncpg

from edfinder_api.exobiology import own_visits, ranking, rules

READY_SQL = """
SELECT bool_and(to_regclass(name) IS NOT NULL)
  FROM unnest(ARRAY['v3_observe.body_flags_current', 'v3_observe.body_signal_sighting',
                    'v3_observe.codex_sighting']) AS name
"""

# Each by the systems of the planets found: the column every index of these
# tables begins with.
FLAGS_SQL = """
SELECT system_id64, body_id, walked, first_seen_walked_at, last_seen_free_at, mapped
  FROM v3_observe.body_flags_current
 WHERE system_id64 = ANY($1::bigint[])
"""
LIFE_SQL = """
SELECT system_id64, body_id, biological_count, origin, genera, source_record_ts
  FROM v3_observe.body_signal_sighting
 WHERE system_id64 = ANY($1::bigint[])
"""
SEEN_SQL = """
SELECT system_id64, body_id, body_name, species_code, origin, source_record_ts
  FROM v3_observe.codex_sighting
 WHERE system_id64 = ANY($1::bigint[])
"""

_GENUS_NAMES: Final = {one["genus_code"]: one["genus"] for one in rules.SPECIES.values()}

Rows = Sequence[Mapping[str, Any]]


@dataclass(frozen=True)
class Sightings:
    """The rows about the planets' systems."""

    flags: Rows = ()
    life: Rows = ()
    seen: Rows = ()


@dataclass
class _Body:
    """What was seen of one planet."""

    flags: Mapping[str, Any] | None = None
    life: list[Mapping[str, Any]] = field(default_factory=list)
    seen: dict[str, datetime] = field(default_factory=dict)
    # Those of them that somebody took a sample of, on foot.
    sampled: set[str] = field(default_factory=set)


async def ready(connection: asyncpg.Connection) -> bool:
    """Whether the listener's tables are there. Reads the catalogue only."""
    return bool(await connection.fetchval(READY_SQL))


async def read(connection: asyncpg.Connection, systems: Sequence[int]) -> Sightings:
    return Sightings(await connection.fetch(FLAGS_SQL, systems), await connection.fetch(LIFE_SQL, systems),
                     await connection.fetch(SEEN_SQL, systems))


def _by_body(planets: Sequence[rules.Planet], sightings: Sightings) -> dict[int, _Body]:
    number = {(one.system_id64, one.frontier_body_id): one.body_pk for one in planets
              if one.frontier_body_id is not None}
    name = {(one.system_id64, one.name): one.body_pk for one in planets}
    found: dict[int, _Body] = {}
    for row in sightings.flags:
        if (pk := number.get((row["system_id64"], row["body_id"]))) is not None:
            found.setdefault(pk, _Body()).flags = row
    for row in sightings.life:
        if (pk := number.get((row["system_id64"], row["body_id"]))) is not None:
            found.setdefault(pk, _Body()).life.append(row)
    for row in sightings.seen:
        # Some apps leave out the body's number and give its name.
        pk = (name.get((row["system_id64"], row["body_name"])) if row["body_id"] is None
              else number.get((row["system_id64"], row["body_id"])))
        if pk is not None:
            body, code, when = found.setdefault(pk, _Body()), row["species_code"], row["source_record_ts"]
            body.seen[code] = min(body.seen.get(code, when), when)
            if row["origin"] == "sampled":
                body.sampled.add(code)
    return found


def _by_others(body: _Body, own: own_visits.Own) -> dict[str, datetime]:
    """The species logged there, less those the member logged themself."""
    since = own.been_down_at
    return {code: when for code, when in body.seen.items()
            if since is None or when < since or not own.sampled(code)}


def _walked(body: _Body, own: own_visits.Own) -> ranking.Walked:
    """Whether somebody else has walked there. "Free" goes by the last day it
    was, by the feed or by the member's own first scan."""
    flags = body.flags or {"walked": None, "first_seen_walked_at": None, "last_seen_free_at": None}
    if flags["walked"] and not own.may_have_walked(flags["first_seen_walked_at"], body.sampled):
        return ranking.Walked(ranking.YES, flags["first_seen_walked_at"])
    if own.was_walked:
        return ranking.Walked(ranking.YES, own.was_walked_at)
    free = max((when for when in (flags["last_seen_free_at"], own.was_walked_at) if when is not None), default=None)
    if free is None:
        return ranking.Walked()
    close = [*_by_others(body, own).values(),
             *(row["source_record_ts"] for row in body.life if row["origin"] == "surface_map"
               and (own.mapped_at is None or row["source_record_ts"] < own.mapped_at))]
    return ranking.Walked(ranking.NO, free, any(when > free for when in close))


def _as_others_left_it(planet: rules.Planet, body: _Body, own: own_visits.Own) -> rules.Planet:
    """The planet with no more on it than others are known to have done, for
    the signs that somebody has been there (ranking.sign)."""
    counted = own.counted_at is not None and (planet.signals_at is None or planet.signals_at >= own.counted_at)
    return replace(planet, seen=_by_others(body, own),
                   signals={kind: count for kind, count in planet.signals.items() if kind != "Biological"}
                   if counted else planet.signals,
                   mapped=planet.mapped and not own.mapped_first,
                   genera=frozenset() if own.mapped_first else planet.genera)


def _with(planet: rules.Planet, body: _Body) -> rules.Planet:
    """The planet with what was seen of it, where that is newer or was
    missing."""
    def newer(row: Mapping[str, Any]) -> bool:
        return planet.signals_at is None or row["source_record_ts"] > planet.signals_at

    changed: dict[str, Any] = {"seen": body.seen}
    if body.flags is not None:
        changed["is_landable"] = True
        changed["mapped"] = body.flags["mapped"] is True
    newest = sorted(body.life, key=lambda row: (row["source_record_ts"], row["origin"] == "surface_map"))
    if newest and (newer(newest[-1]) or not planet.signals):
        changed["signals"] = {**planet.signals, "Biological": newest[-1]["biological_count"]}
        changed["signals_at"] = newest[-1]["source_record_ts"]
    listed = [row for row in newest if row["genera"]]
    if listed and (newer(listed[-1]) or not planet.genera):
        changed["genera"] = frozenset(_GENUS_NAMES.get(code, code) for code in listed[-1]["genera"])
    return replace(planet, **changed)


def apply(planets: Sequence[rules.Planet], sightings: Sightings,
          own: Mapping[tuple[int, int], own_visits.Own] = {},  # noqa: B006 (never changed)
          ) -> tuple[list[rules.Planet], dict[int, ranking.Walked]]:
    """The planets with what was seen of them, and who has walked where: with
    the member's ``own`` visits, somebody else."""
    bodies = _by_body(planets, sightings)
    walked = {}
    for one in planets:
        body, theirs = bodies.get(one.body_pk), own.get((one.system_id64, one.frontier_body_id))
        if body is not None or theirs is not None:
            walked[one.body_pk] = _walked(body or _Body(), theirs or own_visits.NOTHING)
    known = [_with(one, bodies[one.body_pk]) if one.body_pk in bodies else one for one in planets]
    return [replace(one, is_landable=True) if not one.is_landable
            and own.get((one.system_id64, one.frontier_body_id), own_visits.NOTHING).can_be_landed_on else one
            for one in known], walked


def left_by_others(planets: Sequence[rules.Planet], sightings: Sightings,
                   own: Mapping[tuple[int, int], own_visits.Own]) -> dict[int, rules.Planet]:
    """Of the planets the member has been to, how others left them.
    ``sightings`` is what the feed said, with nothing of the member's own."""
    bodies = _by_body(planets, sightings)
    left = {}
    for one in planets:
        theirs = own.get((one.system_id64, one.frontier_body_id))
        if theirs is not None:
            body = bodies.get(one.body_pk, _Body())
            left[one.body_pk] = _as_others_left_it(_with(one, body) if one.body_pk in bodies else one, body, theirs)
    return left
