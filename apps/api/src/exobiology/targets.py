"""The targets near a system: what is read, within what limits, and the list.

This is worked out when it is asked, for wherever the pilot is, which is
mostly far outside the 500 ly band Find keeps facts for (CLAUDE.md, "The
scale", has the exception). So it is bounded at every step:

  * the radius is at most ``RADIUS_MAX_LY``;
  * at most ``SYSTEMS_MAX`` systems are looked at, the nearest first;
  * at most ``PLANETS_MAX`` planets of the right kind are taken from them, the
    nearest first, and at most ``TARGETS_MAX`` targets are answered;
  * each statement is ended after ``STATEMENT_TIMEOUT_MS``.

Where a limit cuts the search short, the answer says how far out everything
was looked at. The lookups that make 10,000 systems affordable were timed on
the Pi on 13 November 2026: one look into ``bodies`` for each of 55,775
systems took about 3 of 4.5 seconds (routers/map.py).

How it is read, by indexes the database already has:

  1. The systems, by the 10 ly cells the sphere touches
     (``systems_macro_grid_idx``). Systems that are inhabited, have a station
     or a building site, or are the member's own claims are left out: there is
     no first-time bonus in a populated system.
  2. Their planets of the right kind, one system at a time
     (``bodies_system_idx``). Written as a lookup for each system, so that
     PostgreSQL never reads the table of 599 million bodies whole.
  3. For the planets found only: their signals, the genera a surface map
     listed, and the other bodies of their systems, for the star.
"""
from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
import hashlib
import math
from typing import Any, Final
import uuid

import asyncpg

from edfinder_api.exobiology import ranking, rules
from edfinder_api.fake_systems import not_fake_sql
from shared_contracts.surface_pressure import true_atmospheres

RADIUS_DEFAULT_LY: Final = 50
RADIUS_MAX_LY: Final = 100
SYSTEMS_MAX: Final = 10_000
PLANETS_MAX: Final = 600
TARGETS_MAX: Final = 50
STATEMENT_TIMEOUT_MS: Final = 5_000
JUMP_RANGE_MIN_LY: Final = 5
JUMP_RANGE_MAX_LY: Final = 500

GRID_LY: Final = 10


def grid_key(x: int, y: int, z: int) -> int:
    """The number of a 10 ly cell, as the import writes it in
    ``systems.macro_grid_key`` (apps/importer/src/v3_spansh/contracts.py).
    tests/test_exobiology.py holds the two together."""
    raw = "\x1f".join(("macro-grid-v1", str(x), str(y), str(z))).encode("utf-8")
    return int.from_bytes(hashlib.sha256(raw).digest()[:8], "big") & ((1 << 63) - 1) or 1


def grid_keys_within(centre: Sequence[float], radius_ly: float) -> list[int]:
    """Every 10 ly cell a sphere touches: about 5,300 for 100 ly."""
    spans = [range(math.floor((value - radius_ly) / GRID_LY), math.floor((value + radius_ly) / GRID_LY) + 1)
             for value in centre]

    def gap(value: float, index: int) -> float:
        return max(index * GRID_LY - value, 0.0, value - (index + 1) * GRID_LY) ** 2

    reach = radius_ly * radius_ly
    return [grid_key(x, y, z)
            for x in spans[0] for y in spans[1] for z in spans[2]
            if gap(centre[0], x) + gap(centre[1], y) + gap(centre[2], z) <= reach]


@dataclass(frozen=True)
class System:
    id64: int
    name: str
    distance_ly: float


@dataclass(frozen=True)
class Found:
    """What was read for one search."""

    systems_looked_at: int
    # Every system out to here was looked at, and every planet in them.
    searched_ly: float
    systems: Mapping[int, System]
    planets: Sequence[rules.Planet]
    neighbours: Mapping[int, Mapping[int, rules.Neighbour]]


@dataclass(frozen=True)
class Target:
    planet: rules.Planet
    system: System
    planets_known: int
    also_here: int
    likely: rules.Likely
    walked: ranking.Walked
    bonus: ranking.Bonus
    jumps: int
    worth: ranking.Worth

    @property
    def pressure_atm(self) -> float | None:
        return true_atmospheres(self.planet.stored_pressure)


# -- the statements -------------------------------------------------------------------

START_SQL = "SELECT id64, name, x_ly, y_ly, z_ly FROM {schema}.systems WHERE id64 = $1"

# $1 the cells, $2 to $4 the centre, $5 the radius squared, $6 the member,
# $7 one more than the most systems looked at.
_SQUARED = "(s.x_ly - $2) ^ 2 + (s.y_ly - $3) ^ 2 + (s.z_ly - $4) ^ 2"
SYSTEMS_SQL = f"""
SELECT s.id64, s.name, sqrt({_SQUARED}) AS distance
  FROM {{schema}}.systems s
 WHERE s.macro_grid_key = ANY($1::bigint[])
   AND {_SQUARED} <= $5
   AND s.lifecycle_state <> 'RETIRED'
   AND {not_fake_sql("s.id64")}
   AND NOT EXISTS (SELECT 1 FROM v3_state.system_state lived_in WHERE lived_in.system_id64 = s.id64)
   AND NOT EXISTS (SELECT 1 FROM v3_private.haul_system_claim mine
                    WHERE mine.owner_account_id = $6::uuid AND mine.system_id64 = s.id64)
 ORDER BY distance, s.id64
 LIMIT $7
"""

ATMOSPHERES_SQL = "SELECT atmosphere_classification_id, display_name FROM v3_vocab.atmosphere_classification"

# $1 the systems, nearest first; $2 the kinds of planet; $3 the thin
# atmospheres; $4 the coldest; $5 Odyssey's release; $6 one more than the most
# planets taken. OFFSET 0 keeps the inner query a lookup made for one system.
PLANETS_SQL = """
SELECT planet.*
  FROM unnest($1::bigint[]) WITH ORDINALITY AS wanted(system_id64, place)
 CROSS JOIN LATERAL (
    SELECT b.body_pk, b.system_id64, b.name, b.body_class, b.atmosphere_classification_id, b.is_landable,
           b.surface_gravity_g, b.surface_temperature_k, b.surface_pressure_atm,
           b.distance_from_arrival_ls, b.source_updated_at
      FROM {schema}.bodies b
     WHERE b.system_id64 = wanted.system_id64
       AND b.lifecycle_state = 'ACTIVE'
       AND b.body_class = ANY($2::text[])
       AND b.atmosphere_classification_id = ANY($3::smallint[])
       AND b.surface_temperature_k >= $4
       AND (b.is_landable OR b.source_updated_at < $5)
    OFFSET 0
 ) planet
 ORDER BY wanted.place, planet.body_pk
 LIMIT $6
"""

SIGNALS_SQL = """
SELECT signal.body_pk, kind.display_name AS signal, signal.signal_count, signal.observed_at
  FROM {schema}.body_signal_current signal
  JOIN v3_vocab.signal_type kind USING (signal_type_id)
 WHERE signal.body_pk = ANY($1::bigint[])
"""

GENERA_SQL = """
SELECT listed.body_pk, genus.display_name AS genus
  FROM {schema}.body_genus_current listed
  JOIN v3_vocab.genus genus USING (genus_id)
 WHERE listed.body_pk = ANY($1::bigint[])
"""

NEIGHBOURS_SQL = """
SELECT body.*
  FROM unnest($1::bigint[]) AS wanted(system_id64)
 CROSS JOIN LATERAL (
    SELECT b.body_pk, b.system_id64, b.direct_parent_body_pk, kind.public_code AS kind,
           b.spectral_class, b.body_class, b.radius_km, b.surface_temperature_k, b.source_updated_at
      FROM {schema}.bodies b
      LEFT JOIN v3_vocab.body_type kind ON kind.body_type_id = b.body_type_id
     WHERE b.system_id64 = wanted.system_id64
       AND b.lifecycle_state = 'ACTIVE'
    OFFSET 0
 ) body
"""


async def start_system(connection: asyncpg.Connection, schema: str, id64: int) -> Mapping[str, Any] | None:
    return await connection.fetchrow(START_SQL.format(schema=schema), id64)


def planets_from(rows: Sequence[Mapping[str, Any]], atmospheres: Mapping[int, str],
                 signals: Sequence[Mapping[str, Any]], genera: Sequence[Mapping[str, Any]]) -> list[rules.Planet]:
    """The planets, with their signals and genera, in the order of ``rows``."""
    counts: dict[int, dict[str, int]] = {}
    seen: dict[int, datetime] = {}
    listed: dict[int, set[str]] = {}
    for row in signals:
        counts.setdefault(row["body_pk"], {})[row["signal"]] = row["signal_count"]
        seen[row["body_pk"]] = max(seen.get(row["body_pk"], row["observed_at"]), row["observed_at"])
    for row in genera:
        listed.setdefault(row["body_pk"], set()).add(row["genus"])
    return [rules.Planet(
        body_pk=row["body_pk"], system_id64=row["system_id64"], name=row["name"], body_class=row["body_class"],
        atmosphere=atmospheres.get(row["atmosphere_classification_id"]), is_landable=row["is_landable"],
        gravity_g=row["surface_gravity_g"], temperature_k=row["surface_temperature_k"],
        stored_pressure=row["surface_pressure_atm"], distance_from_arrival_ls=row["distance_from_arrival_ls"],
        updated_at=row["source_updated_at"], signals=counts.get(row["body_pk"], {}),
        signals_at=seen.get(row["body_pk"]), genera=frozenset(listed.get(row["body_pk"], ())),
    ) for row in rows]


def neighbours_from(rows: Sequence[Mapping[str, Any]]) -> dict[int, dict[int, rules.Neighbour]]:
    """Each system's bodies, by their keys."""
    found: dict[int, dict[int, rules.Neighbour]] = {}
    for row in rows:
        found.setdefault(row["system_id64"], {})[row["body_pk"]] = rules.Neighbour(
            body_pk=row["body_pk"], parent_pk=row["direct_parent_body_pk"], kind=row["kind"],
            # The class in words begins with the same letter, where the short
            # one is missing: "M (Red dwarf) Star".
            star_class=(row["spectral_class"] or row["body_class"]) if row["kind"] == "star" else None,
            radius_km=row["radius_km"], temperature_k=row["surface_temperature_k"],
            updated_at=row["source_updated_at"])
    return found


async def read(connection: asyncpg.Connection, schema: str, species: Mapping[str, Any],
               centre: Sequence[float], radius_ly: float, account_id: uuid.UUID) -> Found:
    """Everything one search needs, in one read-only picture of the database."""
    async with connection.transaction(isolation="repeatable_read", readonly=True):
        await connection.execute("SET LOCAL jit = off")
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
        rows = await connection.fetch(
            SYSTEMS_SQL.format(schema=schema), grid_keys_within(centre, radius_ly), *centre,
            float(radius_ly) ** 2, account_id, SYSTEMS_MAX + 1)
        searched = float(radius_ly)
        if len(rows) > SYSTEMS_MAX:
            searched, rows = float(rows[SYSTEMS_MAX]["distance"]), rows[:SYSTEMS_MAX]
        systems = {row["id64"]: System(row["id64"], row["name"], float(row["distance"])) for row in rows}
        atmospheres = {row["atmosphere_classification_id"]: row["display_name"]
                       for row in await connection.fetch(ATMOSPHERES_SQL)}
        thin = [number for number, name in atmospheres.items() if rules.is_thin(name)]
        planets = await connection.fetch(
            PLANETS_SQL.format(schema=schema), list(systems), species["body_classes"], thin,
            float(species["min_temperature_k"]), rules.ODYSSEY, PLANETS_MAX + 1)
        if len(planets) > PLANETS_MAX:
            searched = systems[planets[PLANETS_MAX]["system_id64"]].distance_ly
            planets = planets[:PLANETS_MAX]
        bodies = [row["body_pk"] for row in planets]
        homes = list(dict.fromkeys(row["system_id64"] for row in planets))
        signals = await connection.fetch(SIGNALS_SQL.format(schema=schema), bodies)
        genera = await connection.fetch(GENERA_SQL.format(schema=schema), bodies)
        neighbours = await connection.fetch(NEIGHBOURS_SQL.format(schema=schema), homes)
    return Found(systems_looked_at=len(systems), searched_ly=searched, systems=systems,
                 planets=planets_from(planets, atmospheres, signals, genera),
                 neighbours=neighbours_from(neighbours))


# -- the list -------------------------------------------------------------------------


def ranked(species: Mapping[str, Any], found: Found, jump_range_ly: float, now: datetime,
           walked: Mapping[int, ranking.Walked] | None = None) -> list[Target]:
    """The targets, best credits an hour first. ``walked`` is what is known of
    who has walked where, by planet; one left out is unknown."""
    walked = walked or {}
    kept = []
    for planet in found.planets:
        bodies = found.neighbours.get(planet.system_id64, {})
        likely = rules.likely(species, planet, bodies)
        if likely is not None:
            kept.append((planet, bodies, likely))
    in_system: dict[int, int] = {}
    for planet, _, _ in kept:
        in_system[planet.system_id64] = in_system.get(planet.system_id64, 0) + 1
    targets = []
    for planet, bodies, likely in kept:
        system = found.systems[planet.system_id64]
        known = sum(1 for body in bodies.values() if body.kind == "planet")
        step = walked.get(planet.body_pk, ranking.Walked())
        still_there = ranking.bonus(step, ranking.sign(planet, bodies.values(), now))
        count = ranking.jumps(system.distance_ly, jump_range_ly)
        targets.append(Target(
            planet=planet, system=system, planets_known=known, also_here=in_system[planet.system_id64] - 1,
            likely=likely, walked=step, bonus=still_there, jumps=count,
            worth=ranking.worth(species["value_cr"], likely.chance, still_there, count, known)))
    targets.sort(key=lambda one: (-one.worth.cr_per_hour, one.system.distance_ly, one.planet.body_pk))
    return targets


# -- where the pilot was last seen ----------------------------------------------------

# The member's own journals, uploaded on the Account page: each jump, and where
# each session began.
_TRAVELLED = ("FSDJump", "CarrierJump", "Location")
JOURNAL_SQL = """
SELECT event_key->>'SystemAddress' AS system_id64, event_timestamp AS seen_at
  FROM v3_private.journal_event
 WHERE owner_account_id = $1 AND event_type = ANY($2::text[])
 ORDER BY event_timestamp DESC
 LIMIT 1
"""
# What the plugin sends keeps a system only for a construction site docked at.
DOCKED_SQL = """
SELECT system_id64::text AS system_id64, read_at AS seen_at
  FROM v3_private.haul_site_reading
 WHERE owner_account_id = $1 AND system_id64 IS NOT NULL
 ORDER BY read_at DESC
 LIMIT 1
"""
NAME_SQL = "SELECT name FROM {schema}.systems WHERE id64 = $1"
BIGGEST_ID: Final = (1 << 63) - 1


@dataclass(frozen=True)
class LastSeen:
    id64: int
    name: str
    seen_at: datetime
    source: str


async def last_seen(connection: asyncpg.Connection, schema: str, account_id: uuid.UUID) -> LastSeen | None:
    """The newest system the member's own journals or plugin put them in, or
    None. Only the member's own rows are read."""
    async with connection.transaction(readonly=True):
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
        journal = await connection.fetchrow(JOURNAL_SQL, account_id, list(_TRAVELLED))
        docked = await connection.fetchrow(DOCKED_SQL, account_id)
        seen = [(row, source) for row, source in ((journal, "journal"), (docked, "construction_site")) if row]
        for row, source in sorted(seen, key=lambda one: one[0]["seen_at"], reverse=True):
            text = row["system_id64"] or ""
            if not (text.isascii() and text.isdigit()) or int(text) > BIGGEST_ID:
                continue
            name = await connection.fetchval(NAME_SQL.format(schema=schema), int(text))
            if name is not None:
                return LastSeen(int(text), name, row["seen_at"], source)
    return None
