"""Every place in reach that sells a claim on one system, and who runs it.

Players report that a colony belongs, from its first day, to the faction that
runs the station where its claim was bought (the wiki, two guides and a thread
in Frontier's forum agree; Frontier's own guide does not say). So where several
stations are in reach it matters which one is used.

Two different facts, which are never mixed:

* ``run_by``: the faction that runs the station itself, as somebody docking
  there last saw it, with the day (``v3_observe.station_seen``, migration 055);
* ``system_run_by``: the faction in control of the station's system, from the
  nightly file, or, for a system on the member's own list, from a player who came
  by since (``factions.seen_since``). It often runs a few of the stations there
  and not the rest.

Asked for one system at a time, when somebody opens the box that says where its
claim is sold (``can_claim`` answers for a whole page, with the nearest place
alone). Read: the system's own place; the places that sell claims within
``CLAIM_REACH_LY`` of it, by the index on where they are; the stations of those,
by system; and who runs each, by its number. All SQL is parameterised.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Any, Final, NamedTuple, Optional

from edfinder_api import factions
from edfinder_api.can_claim import ANCHORS, FAR_FROM_STAR_LS, NEIGHBOURS, SELLERS, SERVICE, Seller, sellers_kept
from edfinder_api.claim_rule import CLAIM_REACH_LY

# The most stations read around one system, and the most listed.
MOST_READ: Final[int] = 400
MOST_LISTED: Final[int] = 60


@dataclass(frozen=True)
class Place:
    seller: Seller
    market_id: Optional[int]
    system_run_by: Optional[str]
    run_by: Optional[str] = None
    # When somebody last docked there and saw it.
    run_by_seen_at: Optional[datetime] = None


class Places(NamedTuple):
    listed: list[Place]
    # More that are not listed.
    more: int


PLACE_SQL: Final[str] = "SELECT x_ly, y_ly, z_ly FROM {schema}.systems WHERE id64 = $1"

# In the order can_claim names the nearest one in, so that the first here is
# the one the box has already.
IN_REACH_SQL: Final[str] = f"""
SELECT near.system_id64, place.name AS system_name, near.ly, st.market_id, st.name AS station_name,
       kind.display_name AS station_type, st.distance_from_arrival_ls, st.source_updated_at AS seen_at,
       state.controlling_faction AS system_run_by
  FROM (
      SELECT a.system_id64, a.position <-> cube(array[$2::float8, $3, $4]) AS ly
        FROM {{sellers}} a
       WHERE a.position <@ cube(array[$2 - {CLAIM_REACH_LY}, $3 - {CLAIM_REACH_LY}, $4 - {CLAIM_REACH_LY}],
                                array[$2 + {CLAIM_REACH_LY}, $3 + {CLAIM_REACH_LY}, $4 + {CLAIM_REACH_LY}])
         AND a.position <-> cube(array[$2, $3, $4]) <= {CLAIM_REACH_LY}
         AND a.system_id64 <> $1
       ORDER BY ly
       LIMIT {NEIGHBOURS}
  ) near
  JOIN {{schema}}.stations st ON st.system_id64 = near.system_id64
  LEFT JOIN {{schema}}.systems place ON place.id64 = near.system_id64
  LEFT JOIN v3_vocab.station_type kind ON kind.station_type_id = st.station_type_id
  LEFT JOIN v3_state.system_state state ON state.system_id64 = near.system_id64
 WHERE st.lifecycle_state = 'ACTIVE'
   AND NOT st.is_fleet_carrier
   AND EXISTS (SELECT 1
                 FROM {{schema}}.station_service_current offered
                WHERE offered.station_pk = st.station_pk
                  AND offered.station_service_id = (
                      SELECT station_service_id FROM v3_vocab.station_service WHERE display_name = $5))
 ORDER BY near.ly, near.system_id64, coalesce(st.distance_from_arrival_ls > $6::float8, true),
          st.source_updated_at DESC NULLS LAST, st.station_pk
 LIMIT {MOST_READ}
"""

SEEN_READY_SQL: Final[str] = "SELECT to_regclass('v3_observe.station_seen') IS NOT NULL"
RUN_BY_SQL: Final[str] = """
SELECT market_id, system_id64, faction, last_seen_at
  FROM v3_observe.station_seen
 WHERE market_id = ANY($1::bigint[]) AND faction IS NOT NULL
"""


def place_of(row: Mapping[str, Any]) -> Place:
    arrival = row["distance_from_arrival_ls"]
    return Place(
        Seller(row["station_name"], row["station_type"], int(row["system_id64"]), row["system_name"],
               float(row["ly"]), None if arrival is None else float(arrival), row["seen_at"]),
        None if row["market_id"] is None else int(row["market_id"]), row["system_run_by"])


async def seen_running(conn: Any, numbers: Iterable[int]) -> list[Mapping[str, Any]]:
    """Who runs each of these stations, as somebody docking there last saw it:
    rows with market_id, system_id64, faction and last_seen_at. Never who runs
    the system. A station nobody has docked at since migration 055 has none."""
    asked = sorted(set(numbers))
    if not asked or not await conn.fetchval(SEEN_READY_SQL):
        return []
    return list(await conn.fetch(RUN_BY_SQL, asked))


def with_who_runs_it(places: Iterable[Place], rows: Iterable[Mapping[str, Any]]) -> list[Place]:
    """Each station with its own faction, where a docking there said it. A
    number that was last seen in another system says nothing of this one."""
    seen = {(int(row["market_id"]), int(row["system_id64"])): row for row in rows}
    told = []
    for one in places:
        row = None if one.market_id is None else seen.get((one.market_id, one.seller.system_id64))
        told.append(one if row is None else replace(one, run_by=row["faction"], run_by_seen_at=row["last_seen_at"]))
    return told


def one_of_each(places: Iterable[Place], most: int = MOST_LISTED) -> Places:
    """The nearest station of each faction: another one of the same faction
    gives the same colony. In the bubble a claim can be bought at fifty
    stations, of twenty factions. Of the stations where it is not known who
    runs them, the first in each system."""
    first: dict[tuple[Optional[str], Optional[int]], Place] = {}
    for one in places:
        first.setdefault((one.run_by, None if one.run_by else one.seller.system_id64), one)
    listed = list(first.values())
    return Places(listed[:most], max(0, len(listed) - most))


def with_who_runs_the_system(places: Places, seen: Mapping[int, factions.Picture]) -> Places:
    """Each place with who runs its system now, where that is known better than
    from the night's file (``factions.seen_since``, for one member)."""
    return places._replace(listed=[
        replace(one, system_run_by=newer.controlling)
        if (newer := seen.get(one.seller.system_id64)) is not None and newer.controlling else one
        for one in places.listed])


async def load(conn: Any, schema: str, system_id64: int) -> Optional[Places]:
    """The places in reach of one system; None when the galaxy does not have
    it. ``schema`` is checked by v3_schema.current_generation_schema."""
    here = await conn.fetchrow(PLACE_SQL.format(schema=schema), system_id64)
    if here is None:
        return None
    among = SELLERS if await sellers_kept(conn) else ANCHORS
    places = [place_of(row) for row in await conn.fetch(
        IN_REACH_SQL.format(schema=schema, sellers=among), system_id64,
        *(float(here[axis]) for axis in ("x_ly", "y_ly", "z_ly")), SERVICE, FAR_FROM_STAR_LS)]
    seen = await seen_running(conn, (one.market_id for one in places if one.market_id is not None))
    return one_of_each(with_who_runs_it(places, seen))
