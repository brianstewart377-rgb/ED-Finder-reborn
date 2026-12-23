"""The nearest places to sell what a member carries: samples at Vista Genomics,
scans at Universal Cartographics.

From the station services the nightly galaxy update keeps from Spansh, and from
nothing else. Both are looked for outwards from where the member was last seen,
one inhabited system at a time:

  1. The inhabited systems, nearest first, by the index ``reach_anchor_position``
     (``v3_state.reach_anchor``, made afresh once a week). At most
     ``SYSTEMS_MAX`` of them are looked in. In December 2026 no fixed station
     with either service was in a system with nobody living in it.
  2. The stations of each (``stations_system_idx``) that have the service
     (``station_service_current_pk``), at most ``STATIONS_MAX`` in all.

There is no limit in light years: a member can be 3,000 ly from the nearest
one, and that is what they need to know. Where none of the systems looked in
has the service, the answer says how far out that was, and names no station.

What it does not know:

  * Fleet carriers and megaships move, and their rows say where they were. They
    are left out, as Haul leaves them out (spansh_delta/haul_markets.py).
  * A service is as somebody last reported it: the day is given.
  * The largest pad is known for stations with a market that sells building
    goods (``v3_state.haul_market_station``), and for the kinds of station that
    are all alike. For the others it is not known, and said so.
"""
from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Final

import asyncpg

from edfinder_api.haul.sellers import LONG_FLIGHT_LS

SAMPLES, SCANS = "Vista Genomics", "Universal Cartographics"
SYSTEMS_MAX: Final = 500
STATIONS_MAX: Final = 40
STATEMENT_TIMEOUT_MS: Final = 3_000

# The kinds of station whose largest pad is the same everywhere.
PAD_OF_KIND: Final = {
    "Coriolis Starport": "L", "Orbis Starport": "L", "Ocellus Starport": "L", "Dodec Starport": "L",
    "Asteroid Base": "L", "Outpost": "M"}

READY_SQL = """
SELECT to_regclass('v3_state.reach_anchor') IS NOT NULL AS systems,
       to_regclass('v3_state.haul_market_station') IS NOT NULL AS pads
"""

# $1 to $3 where the member is. "<->" is the distance between two points, which
# the index gives in order. The limits are written into the statements, so that
# PostgreSQL knows how few are wanted.
_NEAR = """
    SELECT anchor.system_id64, anchor.position <-> cube(array[$1, $2, $3]::float8[]) AS distance
      FROM v3_state.reach_anchor anchor
     ORDER BY anchor.position <-> cube(array[$1, $2, $3]::float8[])
     LIMIT {systems}"""

# How far out everything was looked at.
LOOKED_SQL = f"SELECT max(near.distance) AS distance, count(*) AS systems FROM ({_NEAR}\n) near"

# $4 the service. OFFSET 0 keeps the inner query a lookup
# made for one system at a time, so that it stops once there are enough.
STATIONS_SQL = f"""
SELECT near.system_id64, near.distance, station.*
  FROM ({_NEAR}
  ) near
 CROSS JOIN LATERAL (
    SELECT s.station_pk, s.market_id, s.name, s.station_type_id, s.distance_from_arrival_ls,
           greatest(s.source_updated_at, offers.observed_at) AS seen_at
      FROM {{schema}}.stations s
      JOIN {{schema}}.station_service_current offers
        ON offers.station_pk = s.station_pk
       AND offers.station_service_id = (SELECT kind.station_service_id FROM v3_vocab.station_service kind
                                         WHERE kind.display_name = $4)
     WHERE s.system_id64 = near.system_id64
       AND s.lifecycle_state = 'ACTIVE'
       AND NOT s.is_fleet_carrier
       AND s.station_type_id IS DISTINCT FROM (SELECT kind.station_type_id FROM v3_vocab.station_type kind
                                                WHERE kind.display_name = 'Megaship')
    OFFSET 0
 ) station
 ORDER BY near.distance
 LIMIT {{stations}}
"""


def statement(text: str, schema: str) -> str:
    return text.format(schema=schema, systems=SYSTEMS_MAX, stations=STATIONS_MAX)


KINDS_SQL = "SELECT station_type_id, display_name FROM v3_vocab.station_type"
PADS_SQL = "SELECT market_id, largest_pad FROM v3_state.haul_market_station WHERE market_id = ANY($1::bigint[])"
NAMES_SQL = "SELECT id64, name FROM {schema}.systems WHERE id64 = ANY($1::bigint[])"


@dataclass(frozen=True)
class Station:
    name: str
    # "Coriolis Starport"; None where the record does not say.
    kind: str | None
    system_id64: int
    system_name: str
    distance_ly: float
    distance_to_arrival_ls: float | None
    # "S", "M" or "L"; None where it is not known.
    largest_pad: str | None
    # When somebody last reported the station with the service.
    seen_at: datetime


@dataclass(frozen=True)
class Places:
    """Where one of the two is sold."""

    # None: none of the systems looked in has a station for it.
    nearest: Station | None = None
    # The nearest known to have a large pad, where ``nearest`` is not.
    large_pad: Station | None = None


@dataclass(frozen=True)
class Nearest:
    samples: Places = field(default_factory=Places)
    scans: Places = field(default_factory=Places)
    # Every inhabited system out to here was looked in. None where the site
    # keeps no list of them.
    looked_to_ly: float | None = None


def _order(one: Station) -> tuple:
    """The nearest system first; within it a large pad with no long flight to
    it, then the shorter flight from the star."""
    far = one.distance_to_arrival_ls
    easy = one.largest_pad == "L" and (far is None or far <= LONG_FLIGHT_LS)
    return (one.distance_ly, not easy, far is None, far or 0.0, one.name)


def best(stations: Sequence[Station]) -> Places:
    """The two to name, of the stations that were found."""
    inorder = sorted(stations, key=_order)
    if not inorder:
        return Places()
    large = None if inorder[0].largest_pad == "L" else next((one for one in inorder if one.largest_pad == "L"), None)
    return Places(inorder[0], large)


def stations_from(rows: Sequence[Mapping[str, Any]], kinds: Mapping[int, str], pads: Mapping[int, str | None],
                  names: Mapping[int, str]) -> list[Station]:
    """The rows as stations. One in a system the galaxy has no name for is
    left out: nobody could fly to it."""
    found = []
    for row in rows:
        kind = kinds.get(row["station_type_id"])
        if row["system_id64"] in names:
            found.append(Station(
                name=row["name"], kind=kind, system_id64=row["system_id64"], system_name=names[row["system_id64"]],
                distance_ly=float(row["distance"]), distance_to_arrival_ls=row["distance_from_arrival_ls"],
                largest_pad=pads.get(row["market_id"]) or PAD_OF_KIND.get(kind or ""), seen_at=row["seen_at"]))
    return found


async def nearest(connection: asyncpg.Connection, schema: str, centre: Sequence[float]) -> Nearest:
    """The nearest places to sell from ``centre``, in one read-only picture of
    the database."""
    async with connection.transaction(isolation="repeatable_read", readonly=True):
        await connection.execute("SET LOCAL jit = off")
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
        ready = await connection.fetchrow(READY_SQL)
        if not ready["systems"]:
            return Nearest()
        looked = await connection.fetchrow(statement(LOOKED_SQL, schema), *centre)
        if not looked["systems"]:
            return Nearest()
        rows = {service: await connection.fetch(statement(STATIONS_SQL, schema), *centre, service)
                for service in (SAMPLES, SCANS)}
        every = [row for some in rows.values() for row in some]
        kinds = {row["station_type_id"]: row["display_name"] for row in await connection.fetch(KINDS_SQL)}
        markets = sorted({row["market_id"] for row in every if row["market_id"] is not None})
        pads = {row["market_id"]: row["largest_pad"]
                for row in await connection.fetch(PADS_SQL, markets)} if ready["pads"] else {}
        names = {row["id64"]: row["name"]
                 for row in await connection.fetch(NAMES_SQL.format(schema=schema),
                                                   sorted({row["system_id64"] for row in every}))}
    samples, scans = (best(stations_from(rows[service], kinds, pads, names)) for service in (SAMPLES, SCANS))
    return Nearest(samples, scans, float(looked["distance"]))
