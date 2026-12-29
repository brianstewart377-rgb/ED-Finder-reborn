"""What lives in one system: each of its planets with thin air that can be landed on.

For the System page, and for any name a member hears or passes. It is the target list's own
reading (targets.py) of one system, with two things that a list of targets leaves out: the
planets where none of the well paid species is likely, by what all the life on them pays
(all_life.py), and a system people live or build in, where the first-time bonus is gone or may be.
In a system where a commander has sampled and which they have left, a planet is a target only as
the list has it (``targets.after_a_visit``); what all its life pays is said as ever. While they are
there it is as for anybody.

Worked out when a member opens the page, and small: the bodies of one system
(``bodies_system_idx``), at most ``PLANETS_MAX`` of them, and what is known of those. Each
statement is ended after ``STATEMENT_TIMEOUT_MS``.
"""
from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final
import uuid

import asyncpg

from edfinder_api.exobiology import all_life, cells, flown_past, ranking, rules, targets

PLANETS_MAX: Final = 200
STATEMENT_TIMEOUT_MS: Final = 4_000
SPECIES: Final = rules.CHOICES[rules.HIGH_VALUE].species
# The kinds of planet anything lives on under thin air, in the galaxy tables' words.
CLASSES: Final = ("High metal content world", "Icy body", "Rocky body", "Rocky Ice world")

# None: nobody lives or builds there. 0: there is a station or a building site, and nobody lives there yet.
PEOPLE_SQL = "SELECT population FROM v3_state.system_state WHERE system_id64 = $1"
# $1 the system, $2 the kinds of planet, $3 the thin atmospheres, $4 the most planets.
PLANETS_SQL = """
SELECT b.body_pk, b.system_id64, b.frontier_body_id, b.name, b.body_class, b.atmosphere_classification_id,
       b.volcanism_type_id, b.is_landable, b.surface_gravity_g, b.surface_temperature_k, b.surface_pressure_atm,
       b.distance_from_arrival_ls, b.source_updated_at
  FROM {schema}.bodies b
 WHERE b.system_id64 = $1
   AND b.lifecycle_state = 'ACTIVE'
   AND b.body_class = ANY($2::text[])
   AND b.atmosphere_classification_id = ANY($3::smallint[])
 ORDER BY b.distance_from_arrival_ls NULLS LAST, b.body_pk
 LIMIT $4
"""


@dataclass(frozen=True)
class Planet:
    """One planet, and what is said of the life on it."""

    planet: rules.Planet
    # None where nobody has counted it.
    signals: int | None
    kinds: list[all_life.Kind]
    all_life: all_life.AllLife | None
    walked: ranking.Walked
    bonus: ranking.Bonus
    # The same planet as the target list has it, where a well paid species may be there.
    target: targets.Target | None
    # The species the member has sampled there, by the game's names, and whether nothing is left.
    sampled: Mapping[str, datetime]
    done: bool


async def read(connection: asyncpg.Connection, schema: str, account_id: uuid.UUID,
               start: Mapping[str, Any]) -> tuple[targets.Found, int | None]:
    """The planets, and how many people live in the system (``PEOPLE_SQL``), in one read-only picture of the
    database. ``start``: the system's own row (``targets.start_system``)."""
    id64 = start["id64"]
    at = (start["x_ly"], start["y_ly"], start["z_ly"])
    systems = {id64: targets.System(id64, start["name"], 0.0, at)}
    async with connection.transaction(isolation="repeatable_read", readonly=True):
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
        population = await connection.fetchval(PEOPLE_SQL, id64)
        atmospheres, volcanism, _ = await targets.words(connection)
        rows = await connection.fetch(PLANETS_SQL.format(schema=schema), id64, list(CLASSES),
                                      [number for number, name in atmospheres.items() if cells.thin_gas(name)], PLANETS_MAX)
        parts = await targets.about(connection, schema, SPECIES, rows, systems, atmospheres, volcanism, account_id,
                                    flown_past.own_life(await flown_past.passed_in(connection, account_id, [id64])))
    return targets.Found(centre=at, systems_looked_at=1, searched_ly=0.0, systems=systems, **parts), population


def planets(found: targets.Found, now: datetime) -> list[Planet]:
    """Those that can be landed on, less those that are known to have no life, in the order of
    ``found``. (A record of before 29 November 2022 can not say that one cannot be landed on.)"""
    likely = {one.planet.body_pk: one for one in targets.judged(SPECIES, found, now)}
    told = []
    for planet in found.planets:
        signals, target = rules.life_signals(planet), likely.get(planet.body_pk)
        if target is not None and planet.system_id64 in found.been and not targets.after_a_visit(target, found.lost):
            # They sampled in this system and have left it: what was only a chance then is no target now, as on the list.
            target = None
        if not rules.can_be_landed_on(planet) or signals == 0 and target is None and not planet.genera:
            continue
        bodies, mine = found.neighbours.get(planet.system_id64, {}), found.sampled.get(planet.body_pk, {})
        seen = {**planet.seen, **mine}
        walked, bonus = targets.nobody_yet(planet, found, now)
        genera = {code.split("_")[0].casefold() for code in mine}
        told.append(Planet(planet, signals, all_life.kinds(planet, bodies, seen), all_life.left(planet, bodies, planet.seen, mine),
                           walked, bonus, target, mine, bool(signals) and len(genera) >= signals))  # type: ignore[operator]
    return told


