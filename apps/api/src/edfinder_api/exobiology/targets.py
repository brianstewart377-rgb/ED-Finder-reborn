"""The targets near a system: what is read, within what limits, and the list.

This is worked out when it is asked, for wherever the pilot is, which is
mostly far outside the 500 ly band Find keeps facts for (CLAUDE.md, "The
scale", has the exception). So it is bounded at every step:

  * the radius is at most ``RADIUS_MAX_LY``;
  * at most ``SYSTEMS_MAX`` systems are looked at, the nearest first;
  * at most ``PLANETS_MAX`` planets of the right kind are taken from them, the
    nearest first, and at most ``TARGETS_MAX`` targets are answered;
  * each statement is ended after ``STATEMENT_TIMEOUT_MS``.

The same is asked along the line of a planned trip (along.py), which chooses
the systems another way and leaves the rest to what is here.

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
     PostgreSQL never reads the table of 599 million bodies whole. The right
     kind is a short list of ``Window``s, made from the rules.
  3. For the planets found only: their signals, the genera a surface map
     listed, what their atmosphere is made of where a rule asks, the other
     bodies of their systems, what the listener has seen there
     (sightings.py), what the member has sampled there (my_samples.py) and
     what is there because of them (own_visits.py), and how near people live
     (people.py). And where they sampled in a system and left it, what their
     own map of its planets names (``_own_maps``).

Planets of one system share the way there, so the list is one of systems: a
``Stop`` is a system with its targets, ranked as one trip.

A system where a commander has sampled, on any PC, sold or not, and which they
have left, is not offered again for what is only a chance there (``left_behind``,
``after_a_visit``). While they are in it every planet is offered as ever. One they
only flew through is, too; and so is a planet where they died with a sample unsold.
"""
from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta, timezone
import hashlib
import math
from typing import Any, Final, NamedTuple
import uuid

import asyncpg

from edfinder_api.exobiology import (
    all_life, cells, my_samples, own_visits, people, position, ranking, regions, rules, sightings)
from edfinder_api.fake_systems import not_fake_sql
from edfinder_api.helpers import SOL_ID64
from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.journal.holes import position_of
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
    # Where it is, in light years.
    at: tuple[float, float, float]


@dataclass(frozen=True)
class Found:
    """What was read for one search."""

    # Where the search was made from.
    centre: tuple[float, float, float]

    systems_looked_at: int
    # Every system out to here was looked at, and every planet in them.
    searched_ly: float
    systems: Mapping[int, System]
    planets: Sequence[rules.Planet]
    neighbours: Mapping[int, Mapping[int, rules.Neighbour]]
    # Who has walked where, by planet; one left out is unknown.
    walked: Mapping[int, ranking.Walked] = field(default_factory=dict)
    # Whether the site keeps a record of that yet (migration 042).
    walks_recorded: bool = False
    # What the member has sampled themself, by planet: the species, and when.
    sampled: Mapping[int, Mapping[str, datetime]] = field(default_factory=dict)
    # The systems where a commander has finished a sample that they did not lose, and is no
    # longer: they have been there, and what they left they left (``left_behind``, ``after_a_visit``).
    been: Collection[int] = frozenset()
    # The planets where the member lost a sample by dying: there to be sampled again.
    lost: Collection[int] = frozenset()
    # Of the planets the member has been to, how others left them: what they
    # counted or mapped themself is no sign of somebody else.
    others: Mapping[int, rules.Planet] = field(default_factory=dict)
    # Bodies whose last report may be the member's own.
    own_reports: Collection[int] = frozenset()
    # How far it is to the nearest inhabited system, by system; one left out is
    # not known.
    people_ly: Mapping[int, float] = field(default_factory=dict)

    def main_star(self, system_id64: int) -> str | None:
        """The class of the star they arrive at, by the bodies that were read anyway. None: not on record."""
        return next((one.star_class for one in self.neighbours.get(system_id64, {}).values()
                     if one.kind == "star" and one.distance_from_arrival_ls == 0 and one.star_class), None)


@dataclass(frozen=True)
class Asked:
    """Who asks for a list, as far as that is known: it is the commander who sampled in a system
    who has been there, and not the member's other one."""

    # The commanders it is for; None: any of the member's.
    whose: Collection[uuid.UUID] | None = None
    # The system that the one who asks says they are in (the plugin does): newer than any line.
    at: int | None = None


class Window(NamedTuple):
    """One kind of planet to read: what the rules of a species come to in
    columns of ``bodies``. The rest of the rules is applied afterwards."""

    body_class: str
    atmosphere_id: int
    min_gravity_g: float
    max_gravity_g: float
    min_temperature_k: float
    max_temperature_k: float
    min_distance_ls: float
    # 1: it must have volcanism; -1: it must have none; 0: either.
    volcanism: int


def windows(species: Sequence[Mapping[str, Any]], atmospheres: Mapping[int, str]) -> list[Window]:
    """The kinds of planet any of the species is looked for on. One that is only
    named on a planet found for another (``cells.looked_for``) adds none, nor does a
    kind of planet where nobody has measured how often it is there: the many under
    carbon dioxide that are right for Recepta but for their air would take the room
    of the others."""
    thin = {number: gas for number, name in atmospheres.items() if (gas := cells.thin_gas(name)) is not None}
    found = []
    for one in filter(cells.looked_for, species):
        for cell in filter(cells.measured, one.get("grows", ())):
            volcanism = cell.get("volcanism", ())
            need = (-1 if volcanism == [cells.NO_VOLCANISM]
                    else 1 if volcanism and cells.NO_VOLCANISM not in volcanism else 0)
            found += [Window(kind, number, *cell["gravity_g"], *cell["temperature_k"],
                             cell.get("min_ls_from_its_star", 0.0), need)
                      for kind in cell["body_classes"]
                      for number, gas in thin.items() if gas in cell["atmosphere"]]
        # One too hot or too heavy is read all the same: a map can say that it is there (rules.py).
        if "grows" not in one:
            found += [Window(kind, number, 0.0, math.inf, float(one["min_temperature_k"]), math.inf, 0.0, 0)
                      for kind in one["body_classes"] for number in thin]
    return found


def whose_air_counts(species: Sequence[Mapping[str, Any]], rows: Sequence[Mapping[str, Any]]) -> list[int]:
    """The planets of which a rule looks at what the atmosphere is made of: all
    where a species needs its sulphur dioxide, and otherwise those that no record
    says can be landed on, for the water vapour in it (``never_landable``)."""
    every = any("min_sulphur_dioxide_pct" in cell for one in species for cell in one.get("grows", ()))
    return [row["body_pk"] for row in rows if every or not row["is_landable"]]


# How sure it is that something worth landing for is there: it is known (a
# measured chance, a sighting, or its genus on a map); it can grow there and
# there is life; it can grow there and nobody has counted the life.
KNOWN, POSSIBLE, NOT_COUNTED = "known", "possible", "not_counted"
_EVIDENCE: Final = (KNOWN, POSSIBLE, NOT_COUNTED)


@dataclass(frozen=True)
class Find:
    """One species on one planet."""

    species: Mapping[str, Any]
    likely: rules.Likely
    # Whether it is in the planet's worth (``_counted``).
    counted: bool
    # When the member sampled it there themself.
    sampled_at: datetime | None = None


@dataclass(frozen=True)
class Kind:
    """One kind of life (genus) of those that count on a planet. There is one species
    of it at most, so its species' chances add up, and one is sampled and paid."""

    genus: str
    # The likeliest first.
    species: Sequence[Mapping[str, Any]]
    # How likely one of them is there. Where it was not measured, as much as it counts.
    chance: float

    @property
    def name(self) -> str:
        """As the page has it (kindName in exobiology.ts)."""
        return f"a {self.genus}" if len(self.species) > 1 else self.species[0]["name"]


def kinds(finds: Sequence[Find]) -> list[Kind]:
    """The kinds of life in a planet's worth, in the order of ``finds``."""
    of: dict[str, list[Find]] = {}
    for one in finds:
        if one.counted:
            of.setdefault(one.species["genus"], []).append(one)
    return [Kind(genus, [one.species for one in sorted(each, key=lambda one: -one.likely.weight)],
                 min(1.0, sum(one.likely.weight for one in each))) for genus, each in of.items()]


@dataclass(frozen=True)
class Target:
    planet: rules.Planet
    # Those that count first.
    finds: Sequence[Find]
    evidence: str
    walked: ranking.Walked
    bonus: ranking.Bonus
    # The pay to expect where the evidence is "known"; otherwise the pay if
    # the best species that can grow there is there.
    pay_cr: float
    # The same if all that counts is there; the bonus's odds stay in it.
    pay_if_there_cr: float
    landing_minutes: float
    # When the member had sampled all that counts there: nothing is left to do.
    sampled_at: datetime | None = None
    # What all the life that is left on it pays, not only that which is looked for; None where nobody can say.
    all_life: all_life.AllLife | None = None

    @property
    def kinds(self) -> list[Kind]:
        return kinds(self.finds)

    @property
    def pays(self) -> all_life.AllLife:
        """What the page says beside it (``planetPay`` in exobiology.ts): all the life on it, and
        where nobody has counted that, what is looked for, from the surest kind alone to all of it."""
        looked_for = [max(int(one["value_cr"]) for one in kind.species)
                      for kind in sorted(self.kinds, key=lambda kind: -kind.chance)]
        least, most = self.all_life or (looked_for[0], 0)
        # What is looked for may be there, however few planets like it had it.
        return all_life.AllLife(least, max(most, sum(looked_for)))

    @property
    def chances(self) -> list[float]:
        """How likely each kind of life is that counts."""
        return [one.chance for one in self.kinds]

    @property
    def far(self) -> bool:
        return ranking.is_far(self.planet.distance_from_arrival_ls)

    @property
    def pressure_atm(self) -> float | None:
        return true_atmospheres(self.planet.stored_pressure)


@dataclass(frozen=True)
class Stop:
    """A system, and the targets in it as one trip."""

    system: System
    jumps: int
    planets_known: int
    # That of its best target; only targets as sure as that are in its worth.
    evidence: str
    targets: Sequence[Target]
    pay_cr: float
    pay_if_there_cr: float
    minutes: float

    @property
    def sampled(self) -> bool:
        """Whether the member has nothing left to sample here."""
        return all(one.sampled_at is not None for one in self.targets)

    @property
    def cr_per_hour(self) -> float:
        return self.pay_cr / self.minutes * 60


# -- the statements -------------------------------------------------------------------

START_SQL = "SELECT id64, name, x_ly, y_ly, z_ly FROM {schema}.systems WHERE id64 = $1"

# Which systems ``s`` may be looked at; $6 the member.
WORTH_LOOKING_AT = f"""s.lifecycle_state <> 'RETIRED'
   AND {not_fake_sql("s.id64")}
   AND NOT EXISTS (SELECT 1 FROM v3_state.system_state lived_in WHERE lived_in.system_id64 = s.id64)
   AND NOT EXISTS (SELECT 1 FROM v3_private.haul_system_claim mine
                    WHERE mine.owner_account_id = $6::uuid AND mine.system_id64 = s.id64
                      -- Not given up since, or claimed again after that, as haul/claims.py has it. (Asked
                      -- this way the column of migration 053 may be missing.)
                      AND (to_jsonb(mine) ->> 'released_at' IS NULL
                           OR (to_jsonb(mine) ->> 'released_at')::timestamptz < mine.claimed_at))"""

# $1 the cells, $2 to $4 the centre, $5 the radius squared, $6 the member,
# $7 one more than the most systems looked at.
_SQUARED = "(s.x_ly - $2) ^ 2 + (s.y_ly - $3) ^ 2 + (s.z_ly - $4) ^ 2"
SYSTEMS_SQL = f"""
SELECT s.id64, s.name, sqrt({_SQUARED}) AS distance, s.x_ly, s.y_ly, s.z_ly
  FROM {{schema}}.systems s
 WHERE s.macro_grid_key = ANY($1::bigint[])
   AND {_SQUARED} <= $5
   AND {WORTH_LOOKING_AT}
 ORDER BY distance, s.id64
 LIMIT $7
"""

VOLCANISM_SQL = "SELECT volcanism_type_id, display_name FROM v3_vocab.volcanism_type"
ATMOSPHERES_SQL = "SELECT atmosphere_classification_id, display_name FROM v3_vocab.atmosphere_classification"

# Where the galaxy's record says "cannot be landed on" and is to be believed: the
# feed (which keeps only planets that can be), or the member's own journals, may
# have shown that it can. Looked up for such planets alone, which are few; OFFSET 0
# keeps it a lookup, and never one reading of the whole table.
_SHOWN_BY_THE_FEED = """
            OR EXISTS (SELECT 1 FROM v3_observe.body_flag_sighting shown
                        WHERE shown.system_id64 = b.system_id64 AND shown.body_id = b.frontier_body_id
                       OFFSET 0)"""
_SHOWN_BY_THEMSELF = """
            OR EXISTS (SELECT 1 FROM v3_private.journal_event own
                        WHERE own.owner_account_id = $13::uuid
                          AND own.event_type IN ('Scan', 'ScanOrganic', 'Touchdown')
                          AND own.event_key->>'SystemAddress' = b.system_id64::text
                          AND own.event_key->>'BodyID' = b.frontier_body_id::text
                          AND (own.event_type <> 'Scan' OR own.event_payload->>'Landable' = 'true')
                       OFFSET 0)"""

# $1 the systems, nearest first; $2 from when on "cannot be landed on" is
# believed; $3 one more than the most planets taken; $4 the number of "No
# volcanism"; $5 to $12 the windows, column by column (``Window``); $13 the
# member. OFFSET 0 keeps the inner query a lookup made for one system.
PLANETS_SQL = f"""
SELECT planet.*
  FROM unnest($1::bigint[]) WITH ORDINALITY AS wanted(system_id64, place)
 CROSS JOIN LATERAL (
    SELECT b.body_pk, b.system_id64, b.frontier_body_id, b.name, b.body_class, b.atmosphere_classification_id,
           b.volcanism_type_id, b.is_landable, b.surface_gravity_g, b.surface_temperature_k, b.surface_pressure_atm,
           b.distance_from_arrival_ls, b.source_updated_at
      FROM {{schema}}.bodies b
     WHERE b.system_id64 = wanted.system_id64
       AND b.lifecycle_state = 'ACTIVE'
       AND b.body_class = ANY($5::text[])
       AND b.atmosphere_classification_id = ANY($6::smallint[])
       AND (b.is_landable OR b.source_updated_at < $2{_SHOWN_BY_THE_FEED}{_SHOWN_BY_THEMSELF})
       AND EXISTS (
           SELECT 1
             FROM unnest($5::text[], $6::smallint[], $7::float8[], $8::float8[], $9::float8[], $10::float8[],
                         $11::float8[], $12::smallint[])
                  AS fits(body_class, atmosphere, min_g, max_g, min_k, max_k, min_ls, volcanism)
            WHERE fits.body_class = b.body_class
              AND fits.atmosphere = b.atmosphere_classification_id
              AND b.surface_gravity_g BETWEEN fits.min_g AND fits.max_g
              AND b.surface_temperature_k BETWEEN fits.min_k AND fits.max_k
              AND coalesce(b.distance_from_arrival_ls, 0) >= fits.min_ls
              AND (fits.volcanism = 0
                   OR (fits.volcanism = 1) = (b.volcanism_type_id IS NOT NULL AND b.volcanism_type_id <> $4)))
    OFFSET 0
 ) planet
 ORDER BY wanted.place, planet.body_pk
 LIMIT $3
"""

# The same for planets that are known by their own numbers: $14, the game's
# number for each in its system, beside $1.
PLANETS_BY_NUMBER_SQL = PLANETS_SQL.replace(
    "unnest($1::bigint[]) WITH ORDINALITY AS wanted(system_id64, place)",
    "unnest($1::bigint[], $14::bigint[]) WITH ORDINALITY AS wanted(system_id64, body_id, place)").replace(
    "WHERE b.system_id64 = wanted.system_id64",
    "WHERE b.system_id64 = wanted.system_id64\n       AND b.frontier_body_id = wanted.body_id")


def planets_sql(statement: str, schema: str, recorded: bool) -> str:
    """``PLANETS_SQL`` or the one by number, for this galaxy. Until the
    listener's tables are there (``recorded``) they are not asked."""
    return (statement if recorded else statement.replace(_SHOWN_BY_THE_FEED, "")).format(schema=schema)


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

# Read only for ``whose_air_counts``.
AIR_SQL = """
SELECT made_of.body_pk, (made_of.atmosphere->>'Sulphur dioxide')::float8 AS sulphur_dioxide,
       (made_of.atmosphere->>'Water')::float8 AS water
  FROM {schema}.body_composition made_of
 WHERE made_of.body_pk = ANY($1::bigint[])
"""

NEIGHBOURS_SQL = """
SELECT body.*
  FROM unnest($1::bigint[]) AS wanted(system_id64)
 CROSS JOIN LATERAL (
    SELECT b.body_pk, b.system_id64, b.direct_parent_body_pk, kind.public_code AS kind,
           b.spectral_class, b.body_class, b.radius_km, b.surface_temperature_k, b.source_updated_at,
           b.distance_from_arrival_ls,
           b.frontier_body_id
      FROM {schema}.bodies b
      LEFT JOIN v3_vocab.body_type kind ON kind.body_type_id = b.body_type_id
     WHERE b.system_id64 = wanted.system_id64
       AND b.lifecycle_state = 'ACTIVE'
    OFFSET 0
 ) body
"""


PLACES_SQL = "SELECT id64, x_ly, y_ly, z_ly FROM {schema}.systems WHERE id64 = ANY($1::bigint[])"


# Where the member's own jumps say a system is, for one that is not in the
# galaxy: one look for each, by journal_event_system_idx.
STAR_POS_SQL = """
SELECT asked.id AS system_id64, been.star_pos, been.system_name
  FROM unnest($2::text[]) AS asked(id)
 CROSS JOIN LATERAL (
    SELECT e.event_payload->'StarPos' AS star_pos, e.event_payload->>'StarSystem' AS system_name
      FROM v3_private.journal_event e
     WHERE e.owner_account_id = $1
       AND e.event_type IN ('FSDJump', 'CarrierJump', 'Location')
       AND e.event_key->>'SystemAddress' = asked.id
       AND jsonb_typeof(e.event_payload->'StarPos') = 'array'
     LIMIT 1
 ) been
"""


def placed(row: Mapping[str, Any]) -> tuple[float, float, float] | None:
    """Where the galaxy has a system. One whose place is not known is kept there as Sol's."""
    at = (row["x_ly"], row["y_ly"], row["z_ly"])
    return at if any(at) or row["id64"] == SOL_ID64 else None


async def start_system(connection: asyncpg.Connection, schema: str, id64: int,
                       account_id: uuid.UUID | None = None) -> Mapping[str, Any] | None:
    """A system's name and place. For ``account_id`` also of one that the galaxy does not have:
    the first to fly there finds it before anybody has reported it, and their own jump says
    what it is called and where it is."""
    row = await connection.fetchrow(START_SQL.format(schema=schema), id64)
    if account_id is None or row is not None and placed(row) is not None:
        return row
    for own in await connection.fetch(STAR_POS_SQL, account_id, [str(id64)]):
        at, name = position_of(own["star_pos"]), own["system_name"] if row is None else row["name"]
        if at is not None and name:
            return {"id64": id64, "name": name, "x_ly": at[0], "y_ly": at[1], "z_ly": at[2]}
    return row


async def places(connection: asyncpg.Connection, schema: str,
                 systems: Sequence[int]) -> dict[int, tuple[float, float, float]]:
    """Where these systems are."""
    return {row["id64"]: (row["x_ly"], row["y_ly"], row["z_ly"])
            for row in await connection.fetch(PLACES_SQL.format(schema=schema), systems)}


def planets_from(rows: Sequence[Mapping[str, Any]], systems: Mapping[int, System],
                 atmospheres: Mapping[int, str], volcanism: Mapping[int, str],
                 signals: Sequence[Mapping[str, Any]], genera: Sequence[Mapping[str, Any]],
                 air: Sequence[Mapping[str, Any]] = ()) -> list[rules.Planet]:
    """The planets, with their signals and genera, in the order of ``rows``."""
    region = {id64: regions.at(systems[id64].at) for id64 in {row["system_id64"] for row in rows}}
    counts: dict[int, dict[str, int]] = {}
    seen: dict[int, datetime] = {}
    listed: dict[int, set[str]] = {}
    for row in signals:
        counts.setdefault(row["body_pk"], {})[row["signal"]] = row["signal_count"]
        seen[row["body_pk"]] = max(seen.get(row["body_pk"], row["observed_at"]), row["observed_at"])
    for row in genera:
        listed.setdefault(row["body_pk"], set()).add(row["genus"])
    made_of = {row["body_pk"]: (row["sulphur_dioxide"], (row["water"] or 0) > 0) for row in air}
    return [rules.Planet(
        body_pk=row["body_pk"], system_id64=row["system_id64"], name=row["name"], body_class=row["body_class"],
        atmosphere=atmospheres.get(row["atmosphere_classification_id"]), is_landable=row["is_landable"],
        gravity_g=row["surface_gravity_g"], temperature_k=row["surface_temperature_k"],
        stored_pressure=row["surface_pressure_atm"], distance_from_arrival_ls=row["distance_from_arrival_ls"],
        updated_at=row["source_updated_at"], signals=counts.get(row["body_pk"], {}),
        signals_at=seen.get(row["body_pk"]), genera=frozenset(listed.get(row["body_pk"], ())),
        volcanism=volcanism.get(row["volcanism_type_id"]),
        sulphur_dioxide_pct=made_of.get(row["body_pk"], (None, None))[0],
        water_in_air=made_of.get(row["body_pk"], (None, None))[1],
        frontier_body_id=row["frontier_body_id"],
        geological_signals=counts[row["body_pk"]].get("Geological", 0) if row["body_pk"] in counts else None,
        region=region[row["system_id64"]],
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
            updated_at=row["source_updated_at"], frontier_body_id=row["frontier_body_id"],
            distance_from_arrival_ls=row["distance_from_arrival_ls"])
    return found


async def read(connection: asyncpg.Connection, schema: str, species: Sequence[Mapping[str, Any]],
               centre: Sequence[float], radius_ly: float, account_id: uuid.UUID, asked: Asked = Asked()) -> Found:
    """Everything one search needs, in one read-only picture of the database. ``asked``: who asks."""
    async with connection.transaction(isolation="repeatable_read", readonly=True):
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
        rows = await connection.fetch(
            SYSTEMS_SQL.format(schema=schema), grid_keys_within(centre, radius_ly), *centre,
            float(radius_ly) ** 2, account_id, SYSTEMS_MAX + 1)
        searched = float(radius_ly)
        if len(rows) > SYSTEMS_MAX:
            searched, rows = float(rows[SYSTEMS_MAX]["distance"]), rows[:SYSTEMS_MAX]
        systems = systems_from(rows)
        atmospheres, volcanism, quiet = await words(connection)
        planets, left_out = await planets_in(connection, schema, species, systems,
                                             regions.within(centre, radius_ly), atmospheres, quiet, account_id)
        if left_out is not None:
            searched = systems[left_out].distance_ly
        parts = await about(connection, schema, species, planets, systems, atmospheres, volcanism, account_id, who=asked)
    return Found(centre=(centre[0], centre[1], centre[2]), systems_looked_at=len(systems), searched_ly=searched,
                 systems=systems, **parts)


def systems_from(rows: Sequence[Mapping[str, Any]]) -> dict[int, System]:
    """The systems, by their numbers, in the order of ``rows``."""
    return {row["id64"]: System(row["id64"], row["name"], float(row["distance"]),
                                (row["x_ly"], row["y_ly"], row["z_ly"])) for row in rows}


async def planets_in(connection: asyncpg.Connection, schema: str, species: Sequence[Mapping[str, Any]],
                     systems: Mapping[int, System], near: Collection[str], atmospheres: Mapping[int, str],
                     quiet: int, account_id: uuid.UUID) -> tuple[Sequence[Mapping[str, Any]], int | None]:
    """The planets of the right kind in these systems, in the order of the
    systems, and the system of the first there was no room for. ``near``: the
    regions of the galaxy looked in."""
    # Planets of a kind that only a species of other regions lives on are
    # not read: they would take the room of those worth a look.
    possible = cells.that_can_be_within(species, near)
    planets = await connection.fetch(
        planets_sql(PLANETS_SQL, schema, await sightings.ready(connection)), list(systems),
        rules.LANDABLE_TOLD_RIGHT, PLANETS_MAX + 1, quiet,
        *map(list, zip(*windows(possible, atmospheres), strict=True)), account_id)
    if len(planets) <= PLANETS_MAX:
        return planets, None
    return planets[:PLANETS_MAX], planets[PLANETS_MAX]["system_id64"]


async def words(connection: asyncpg.Connection) -> tuple[dict[int, str], dict[int, str], int]:
    """The database's words for atmospheres and for volcanism, by number, and
    the number of "No volcanism"."""
    atmospheres = {row["atmosphere_classification_id"]: row["display_name"]
                   for row in await connection.fetch(ATMOSPHERES_SQL)}
    volcanism = {row["volcanism_type_id"]: row["display_name"] for row in await connection.fetch(VOLCANISM_SQL)}
    return atmospheres, volcanism, next(number for number, name in volcanism.items()
                                        if cells.volcanism_kind(name) == cells.NO_VOLCANISM)


async def about(connection: asyncpg.Connection, schema: str, species: Sequence[Mapping[str, Any]],
                rows: Sequence[Mapping[str, Any]], systems: Mapping[int, System], atmospheres: Mapping[int, str],
                volcanism: Mapping[int, str], account_id: uuid.UUID, own_life: sightings.Rows | None = None,
                who: Asked = Asked()) -> dict[str, Any]:
    """All else that is read of the planets in ``rows``, as ``Found`` has it.
    ``own_life`` is what the member's own journals count there, as the
    listener's rows are; None, as the search has it, reads that for the systems
    they sampled in and left, and for no other (``_own_maps``). ``who``: who
    asks, for the systems they have left."""
    bodies = [row["body_pk"] for row in rows]
    homes = list(dict.fromkeys(row["system_id64"] for row in rows))
    signals = await connection.fetch(SIGNALS_SQL.format(schema=schema), bodies)
    genera = await connection.fetch(GENERA_SQL.format(schema=schema), bodies)
    asked = whose_air_counts(species, rows)
    air = await connection.fetch(AIR_SQL.format(schema=schema), asked) if asked else ()
    neighbours = await connection.fetch(NEIGHBOURS_SQL.format(schema=schema), homes)
    recorded = await sightings.ready(connection)
    seen = await sightings.read(connection, homes) if recorded else sightings.Sightings()
    there = await my_samples.sampled_there(connection, account_id, homes)
    mine = there.kept
    been = await _left_behind(connection, account_id, there.by, who)
    if own_life is None:
        own_life = await _own_maps(connection, account_id, been)
    own = await own_visits.read(connection, account_id, homes)
    planets = planets_from(rows, systems, atmospheres, volcanism, signals, genera, air)
    known, walked = sightings.apply(planets, replace(seen, life=[*seen.life, *own_life]), own)
    bodies_of = neighbours_from(neighbours)
    return {"planets": known, "neighbours": bodies_of, "walked": walked, "walks_recorded": recorded,
            "others": sightings.left_by_others(planets, seen, own),
            "people_ly": await people.nearest(connection, {id64: systems[id64].at for id64 in homes}),
            "own_reports": frozenset[int]().union(*(own_visits.reported_by_them(system, around, own)
                                                    for system, around in bodies_of.items())),
            "been": been,
            "lost": frozenset(one.body_pk for one in known if (one.system_id64, one.frontier_body_id) in there.lost),
            "sampled": {one.body_pk: mine[place] for one in known
                        if (place := (one.system_id64, one.frontier_body_id)) in mine}}


# -- the list -------------------------------------------------------------------------


def _counted(found: Sequence[tuple[Mapping[str, Any], rules.Likely]]) -> list[Find]:
    """The species of one planet, those in its worth first.

    What is known counts, and what only can grow there does not add to it. A
    planet has one species of a genus: with a measured chance each, both count
    for theirs; where a map lists the genus and nothing says how often it is
    which, the less well paid counts. Where nothing is known, only the best paid
    that can grow there counts: nothing says how many of them there are.
    """
    known = any(likely.known for _, likely in found)
    measured = {species["genus"] for species, likely in found if likely.chance is not None}
    best = {}
    for species, likely in sorted(found, key=lambda one: (one[0]["value_cr"], one[0]["name"])):
        if likely.known:
            best.setdefault(species["genus"], species)
        elif not known:
            best["any"] = species
    finds = [Find(species, likely, any(species is one for one in best.values()) if species["genus"] not in measured
                  else likely.chance is not None) for species, likely in found]
    return sorted(finds, key=lambda one: (not one.counted, not one.likely.known,
                                          -one.likely.weight * one.species["value_cr"], one.species["name"]))


def _still_to_sample(found: Sequence[tuple[Mapping[str, Any], rules.Likely]],
                     mine: Mapping[str, datetime]) -> tuple[list[Find], datetime | None]:
    """The species of one planet, less what the member has sampled there; and
    when they had sampled all that counts, None while something is left.

    A planet has one species of a genus, so one they sampled rules out the
    others of its genus.
    """
    done, left = {}, []
    for species, likely in found:
        of_genus, at = rules.logged(species, mine)
        if at is not None:
            done[species["id"]] = at
        elif of_genus:
            continue
        left.append((species, likely))
    finds = _counted(left)
    if not done or not finds:
        return finds, None
    if all(one.species["id"] in done for one in finds if one.counted):
        return ([replace(one, sampled_at=done.get(one.species["id"])) for one in finds], max(done.values()))
    return ([*_counted([(species, likely) for species, likely in left if species["id"] not in done]),
             *(Find(species, likely, False, done[species["id"]]) for species, likely in left
               if species["id"] in done)], None)


def _target(planet: rules.Planet, finds: Sequence[Find], walked: ranking.Walked, still_there: ranking.Bonus,
            sampled_at: datetime | None = None) -> Target:
    counting = [one for one in finds if one.counted]
    first = counting[0].likely
    evidence = KNOWN if first.known else NOT_COUNTED if first.biological_signals is None else POSSIBLE
    return Target(planet=planet, finds=finds, evidence=evidence, walked=walked, bonus=still_there,
                  pay_cr=sum(one.likely.weight * ranking.pay(one.species["value_cr"], still_there)
                             for one in counting),
                  pay_if_there_cr=sum(max(ranking.pay(one["value_cr"], still_there) for one in kind.species)
                                      for kind in kinds(finds)),
                  landing_minutes=ranking.landing_minutes(
                      (kind.chance for kind in kinds(finds)), to_map=first.basis == rules.BASIS_SIGNALS),
                  sampled_at=sampled_at)


def nobody_yet(planet: rules.Planet, found: Found, now: datetime) -> tuple[ranking.Walked, ranking.Bonus]:
    """Whether anyone has walked on the planet, and the odds that its first-time bonus is still there."""
    walked = found.walked.get(planet.body_pk, ranking.Walked())
    # What the member told of it is no sign of anybody else.
    theirs = found.others.get(planet.body_pk, planet)
    sign = ranking.sign(theirs, [one for pk, one in found.neighbours.get(planet.system_id64, {}).items()
                                 if pk not in found.own_reports], now)
    return walked, ranking.bonus(
        walked, sign, now, theirs, found.people_ly.get(planet.system_id64),
        younger=planet.body_pk not in found.own_reports and ranking.told_lately(theirs, now))


def judged(species: Sequence[Mapping[str, Any]], found: Found, now: datetime) -> list[Target]:
    """Each planet where one of the species looked for may be, with what all of
    them there are worth."""
    targets = []
    for planet in found.planets:
        bodies = found.neighbours.get(planet.system_id64, {})
        mine = found.sampled.get(planet.body_pk, {})
        logged = {**planet.seen, **mine}
        # With all its life accounted for, only what was logged is there.
        there = ([one for one in species if rules.logged(one, logged)[0]] if rules.all_logged(planet, logged)
                 else species)
        likely = [(one, seen) for one in there if (seen := rules.judge(one, planet, bodies)) is not None]
        finds, sampled_at = _still_to_sample(likely, mine)
        if finds and any(cells.looked_for(one) for one, _ in likely):
            walked, still_there = nobody_yet(planet, found, now)
            # With all that is looked for sampled the figures are of what they did, else of what is left.
            targets.append(replace(_target(planet, finds, walked, still_there, sampled_at),
                                   all_life=all_life.of(planet, bodies, logged) if sampled_at
                                   else all_life.left(planet, bodies, planet.seen, mine)))
    return targets


def surest_first(one: Target) -> tuple:
    """The order of planets: the surest first, and of those the best paid."""
    return one.sampled_at is not None, _EVIDENCE.index(one.evidence), -one.pay_cr, one.planet.body_pk


_SAID_TO_BE_THERE: Final = (rules.BASIS_GENUS, rules.BASIS_SEEN)


def after_a_visit(one: Target, lost: Collection[int] = ()) -> bool:
    """Whether a planet is still on a list, in a system where a commander sampled and which they
    have left (``left_behind``).

    They were there, counted its life and chose what to land for. So what they sampled stays, as
    sampled; and of the rest, a planet they left or a kind they left on one they landed on, only
    what a map or a sighting says is there. What is no more than a chance, by the planet's kind
    or its count of signals, is not offered again: that is what sent a member back to a system
    they had sampled and sold (29 December 2026). Such a planet is on the system's own page as
    ever, and under "Life you flew past" where their journals count life on it. One of ``lost``,
    where they died with a sample unsold, is offered: that kind is there, and to be had again.

    While they are still in the system nothing of this holds, and every planet is offered."""
    return (one.sampled_at is not None or one.planet.body_pk in lost
            or all(find.likely.basis in _SAID_TO_BE_THERE for find in one.finds if find.counted))


def left_behind(by: Mapping[uuid.UUID | None, Collection[int]], positions: Mapping[uuid.UUID | None, int | None],
                whose: Collection[uuid.UUID] | None = None) -> frozenset[int]:
    """The systems that a commander sampled in and has left. ``by``: the systems each commander has a
    sample of theirs in; ``positions``: the system each was last seen in, None where no line says;
    ``whose``: only these commanders', None for any of the member's.

    One who is still there has left nothing: during a visit every planet is offered. Where it is not
    known where they are, nothing is taken as left either."""
    return frozenset(system for commander, systems in by.items() if whose is None or commander in whose
                     for system in systems if positions.get(commander) not in (None, system))


async def _left_behind(connection: asyncpg.Connection, account_id: uuid.UUID,
                       by: Mapping[uuid.UUID | None, Collection[int]], asked: Asked) -> frozenset[int]:
    """``left_behind`` from the journals: for each commander with a sample in these systems the newest
    line that names a system, one row each (``JOURNAL_OF_ONE_SQL``). Nothing is read where nobody of
    theirs has sampled there. With more than one commander the plugin's own system says who asks only
    once their line of the jump is here; until then any of them counts, but for that system itself."""
    if not by:
        return frozenset()
    whose, everyone = asked.whose, list(by)
    if whose is None and asked.at is not None:
        # The plugin does not say who flies. With one commander it is them; with more, whoever is there.
        everyone = [one["commander_id"] for one in await verified_commanders(connection, account_id)] or everyone
    positions: dict[uuid.UUID | None, int | None] = {}
    for commander in dict.fromkeys([*by, *everyone]):
        row = await (connection.fetchrow(JOURNAL_SQL, account_id, list(_TRAVELLED)) if commander is None
                     else connection.fetchrow(JOURNAL_OF_ONE_SQL, account_id, list(_TRAVELLED), commander))
        text = (row["system_id64"] if row else None) or ""
        positions[commander] = int(text) if text.isascii() and text.isdigit() else None
    if whose is None and asked.at is not None:
        there = [commander for commander in everyone if len(everyone) == 1 or positions.get(commander) == asked.at]
        if there:
            whose = there
            positions.update(dict.fromkeys(there, asked.at))
    left = left_behind(by, positions, whose)
    # A system the plugin says it is in is never left, whoever flies and however far behind their lines are:
    # it sends a jump's line up to two minutes after it asks. Nor, where no commander is named, one that any
    # of theirs is in now.
    return left - {asked.at} - (frozenset(positions.values()) if asked.whose is None else frozenset())


async def _own_maps(connection: asyncpg.Connection, account_id: uuid.UUID, left: Collection[int]) -> sightings.Rows:
    """What the member's own lines count and map in the systems they sampled in and have left, as the
    system's own page and a planned trip read it (flown_past.py): a kind of life that their own map
    names on a planet there, and that they did not sample, is no chance, and is offered again as by
    anybody else's map (``after_a_visit``). Their own map reaches the galaxy's data only where their
    PC also sends to EDDN and the listener hears it.

    Nothing is read where they have left no such system, which is nearly every search. Otherwise one
    statement more, by ``journal_event_system_idx``: their lines that count life in those systems
    alone, a line or two for each planet with life, and at most ``flown_past.LINES_MAX``."""
    if not left:
        return ()
    from edfinder_api.exobiology import flown_past  # It is built on this module, so not at the top.
    return flown_past.own_life(await flown_past.passed_in(connection, account_id, sorted(left)))


def _stops(species: Sequence[Mapping[str, Any]], found: Found, jump_range_ly: float, now: datetime) -> list[Stop]:
    """The systems with a target, in no order."""
    in_system: dict[int, list[Target]] = {}
    for one in judged(species, found, now):
        if one.planet.system_id64 not in found.been or after_a_visit(one, found.lost):
            in_system.setdefault(one.planet.system_id64, []).append(one)
    stops = []
    for id64, targets in in_system.items():
        system = found.systems[id64]
        planets_known = sum(1 for body in found.neighbours.get(id64, {}).values() if body.kind == "planet")
        stops.append(_stop(system, ranking.jumps(system.distance_ly, jump_range_ly), planets_known, targets))
    return stops


def _stop(system: System, jumps: int, planets_known: int, targets: Sequence[Target]) -> Stop:
    """The trip to these targets of a system. The surest come first, and only
    those as sure as the first count."""
    targets = sorted(targets, key=surest_first)
    evidence = targets[0].evidence
    left = [one for one in targets if one.sampled_at is None] or targets
    counting = [one for one in left if one.evidence == evidence]
    return Stop(
        system=system, jumps=jumps, planets_known=planets_known, evidence=evidence, targets=targets,
        pay_cr=sum(one.pay_cr for one in counting),
        pay_if_there_cr=sum(one.pay_if_there_cr for one in counting),
        minutes=ranking.trip_minutes(jumps, planets_known) + sum(one.landing_minutes for one in counting)
        + ranking.flight_minutes(chance for one in counting if one.far for chance in one.chances)
        + ranking.minutes_if_nothing(planets_known) * ranking.none_there(
            chance for one in counting for chance in one.chances))


def with_only(stop: Stop, targets: Sequence[Target]) -> Stop:
    """The same trip for some of its targets: what is left once the others are
    marked. It is worth less, takes less time, and may belong elsewhere on the
    list (``in_order``)."""
    return _stop(stop.system, stop.jumps, stop.planets_known, targets)


def ranked(species: Sequence[Mapping[str, Any]], found: Found, jump_range_ly: float, now: datetime) -> list[Stop]:
    """The stops: first those where something is known to be there or its
    chance has been measured, then those where something can grow and there is
    life, then those where nobody has counted the life. Within each, the best
    credits an hour first, the trip as a whole. What the member has sampled
    adds nothing to a trip, and a system with nothing left comes last."""
    return in_order(_stops(species, found, jump_range_ly, now))


def in_order(stops: Sequence[Stop]) -> list[Stop]:
    """The order of ``ranked``."""
    return sorted(stops, key=lambda one: (
        one.sampled, _EVIDENCE.index(one.evidence), -round(one.cr_per_hour), one.system.distance_ly,
        one.system.id64))


def best_paid(species: Sequence[Mapping[str, Any]], found: Found, now: datetime) -> list[Stop]:
    """The stops where the way there is flown anyway (along.py): as sure ones
    first as in ``ranked``, and within each the best paid first. A system
    with nothing left for the member is not among them."""
    return sorted((one for one in _stops(species, found, math.inf, now) if not one.sampled),
                  key=lambda one: (_EVIDENCE.index(one.evidence), -round(one.pay_cr), one.system.id64))


def listed(stops: Sequence[Stop]) -> list[Stop]:
    """The best stops, whole, with at most ``TARGETS_MAX`` targets in all."""
    kept, targets = [], 0
    for stop in stops:
        targets += len(stop.targets)
        if kept and targets > TARGETS_MAX:
            break
        kept.append(stop)
    return kept


# -- where the pilot was last seen ----------------------------------------------------

# The member's own journals, uploaded on the Account page or sent by the plugin:
# the newest line that names a system. A scan, a sample or a landing says that they
# are there still; and where the jump before it is not known, that they are there at
# all. (A target or a route is of another system, and does not name it in its key.)
# At the same second a jump goes before what was still said of the system they left.
# The last line of a finished sample says it only where the line before has them in that system
# too: the game writes it when the tool is next in the hand, which can be in the next system,
# and it names the one of the plant.
# By journal_event_owner_time_idx, or journal_event_commander_time_idx, from the
# newest line back to the first of those: a few lines.
_TRAVELLED = ("FSDJump", "CarrierJump", "Location")
JOURNAL_SQL = """
SELECT event_key->>'SystemAddress' AS system_id64, event_timestamp AS seen_at
  FROM v3_private.journal_event
 WHERE owner_account_id = $1 AND event_key->>'SystemAddress' IS NOT NULL
   AND (event_key->>'ScanType' IS DISTINCT FROM 'Analyse'
        OR event_key->>'SystemAddress' = coalesce((
            SELECT earlier.event_key->>'SystemAddress'
              FROM v3_private.journal_event earlier
             WHERE earlier.owner_account_id = journal_event.owner_account_id
               AND earlier.owner_commander_id = journal_event.owner_commander_id
               AND earlier.event_timestamp <= journal_event.event_timestamp
               AND earlier.event_key->>'SystemAddress' IS NOT NULL
               AND earlier.event_key->>'ScanType' IS DISTINCT FROM 'Analyse'
             ORDER BY earlier.event_timestamp DESC
             LIMIT 1), event_key->>'SystemAddress'))
 ORDER BY event_timestamp DESC, event_type = ANY($2::text[]) DESC
 LIMIT 1
"""
# What the plugin sends keeps a system only for a construction site docked at. There
# is one more reading with each delivery, and the table's key is (member, site, time):
# so only those newer than the place that is known already are asked for.
DOCKED_SQL = """
SELECT system_id64::text AS system_id64, read_at AS seen_at
  FROM v3_private.haul_site_reading
 WHERE owner_account_id = $1 AND system_id64 IS NOT NULL AND read_at > coalesce($2::timestamptz, '-infinity')
 ORDER BY read_at DESC
 LIMIT 1
"""
# Where the plugin says they are, for a member who has chosen that: the newest
# of their commanders'.
PLUGIN_SQL = """
SELECT system_id64::text AS system_id64, seen_at
  FROM v3_private.commander_position
 WHERE owner_account_id = $1
 ORDER BY seen_at DESC
 LIMIT 1
"""
# What only somebody who explores does; a hauler jumps and scans stars too. By
# journal_event_commander_time_idx, the lines since then.
EXPLORED_SQL = """
SELECT max(event_timestamp)
  FROM v3_private.journal_event
 WHERE owner_account_id = $1 AND owner_commander_id = $2 AND event_timestamp > $3
   AND event_type IN ('ScanOrganic', 'SAAScanComplete', 'FSSAllBodiesFound')
"""
EXPLORED_LATELY: Final = timedelta(hours=12)
# A jump into a system that nobody has reported is told at once by its number alone, and
# its name and place come with the next lines, some two minutes later. Until then it is
# where they were before, if that was no longer ago than this. An older place is not where
# they are, and then it is not known.
LINE_BEHIND: Final = timedelta(hours=1)
BIGGEST_ID: Final = (1 << 63) - 1


class Whose(NamedTuple):
    """One of a member's commanders."""

    commander_id: uuid.UUID
    journal_fid: str


def _of_one(statement: str, column: str) -> str:
    """The same question of one commander: the last value is theirs."""
    number = statement.count("$") + 1
    return statement.replace("owner_account_id = $1", f"owner_account_id = $1 AND {column} = ${number}")


JOURNAL_OF_ONE_SQL = _of_one(JOURNAL_SQL, "owner_commander_id")
DOCKED_OF_ONE_SQL = _of_one(DOCKED_SQL, "journal_fid")
PLUGIN_OF_ONE_SQL = _of_one(PLUGIN_SQL, "journal_fid")


@dataclass(frozen=True)
class LastSeen:
    id64: int
    name: str
    seen_at: datetime
    source: str
    # Where it is; None where nobody has said it.
    at: tuple[float, float, float] | None = None


async def explored(connection: asyncpg.Connection, account_id: uuid.UUID, whose: Whose) -> datetime | None:
    """When this commander last explored, if that was lately."""
    return await connection.fetchval(EXPLORED_SQL, account_id, whose.commander_id,
                                     datetime.now(timezone.utc) - EXPLORED_LATELY)


async def last_seen(connection: asyncpg.Connection, schema: str, account_id: uuid.UUID,
                    whose: Whose | None = None) -> LastSeen | None:
    """The newest system the member's own journals or plugin put them in, or
    None; of all their commanders, or of ``whose``. Only the member's own rows
    are read."""
    async with connection.transaction(readonly=True):
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
        told = await position.ready(connection)
        if whose is None:
            journal = await connection.fetchrow(JOURNAL_SQL, account_id, list(_TRAVELLED))
            plugin = await connection.fetchrow(PLUGIN_SQL, account_id) if told else None
        else:
            journal = await connection.fetchrow(JOURNAL_OF_ONE_SQL, account_id, list(_TRAVELLED), whose.commander_id)
            plugin = await connection.fetchrow(PLUGIN_OF_ONE_SQL, account_id, whose.journal_fid) if told else None
        rows = sorted(((row, source) for row, source in ((plugin, "plugin"), (journal, "journal")) if row),
                      key=lambda one: one[0]["seen_at"], reverse=True)
        since = rows[0][0]["seen_at"] if rows else None
        docked = await (connection.fetchrow(DOCKED_SQL, account_id, since) if whose is None
                        else connection.fetchrow(DOCKED_OF_ONE_SQL, account_id, since, whose.journal_fid))
        if docked:
            rows.insert(0, (docked, "construction_site"))
        for row, source in rows:
            if rows[0][0]["seen_at"] - row["seen_at"] > LINE_BEHIND:
                break
            if here := await _place(connection, schema, account_id, row, source):
                return here
        return None


async def _place(connection: asyncpg.Connection, schema: str, account_id: uuid.UUID, row: asyncpg.Record,
                 source: str) -> LastSeen | None:
    """None for a system that neither the galaxy nor the member's own lines name, or a number that is none."""
    text = row["system_id64"] or ""
    if not (text.isascii() and text.isdigit()) or int(text) > BIGGEST_ID:
        return None
    system = await start_system(connection, schema, int(text), account_id)
    return None if system is None else LastSeen(int(text), system["name"], row["seen_at"], source, placed(system))
