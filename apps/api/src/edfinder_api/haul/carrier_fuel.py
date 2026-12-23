"""A fleet carrier's fuel, for Haul's line about its jumps to a build: what is in
its tank and in its hold, how full it is, and the nearest place to buy more.

- **The tank** is what the game last wrote on the carrier's status line, when the
  owner opened Carrier Management (``v3_private.haul_carrier.fuel_t``,
  migration 058). Frontier's own answer has it too, but members agreed to that
  being asked for the goods aboard and nothing else, so it is not read there.
- **The hold**: tritium carried as cargo is a good like the others
  (``v3_private.haul_carrier_stock``), and counts where Haul counts them
  (``builds.COUNTS``).
- **How full it is** decides what a jump costs: everything that takes up some of
  its 25,000 t, its cargo, crew, services and packs. The sum itself is the
  page's (apps/web/src/lib/features/haul/carrier-fuel.ts): there the load a
  member is planning comes on top.
- **Who sells it** is in the nightly markets, one row for each station that has
  it (spansh_delta/haul_markets.py). It is looked for outwards from the carrier,
  one inhabited system at a time, by the indexes that find the nearest systems
  and a system's stations: at most ``SYSTEMS_MAX`` systems. A fleet carrier that
  sells it is not known, because carriers move.

A squadron's carrier is none of the member's (haul/carrier.py), so nothing here
is about one. All SQL is parameterised.
"""
from __future__ import annotations

import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Final, Optional

import asyncpg

from . import builds, carrier
from .sellers import is_old

TRITIUM: Final = "tritium"
# Less than half a tank is not worth sending anybody to.
LEAST_T: Final = 500
SYSTEMS_MAX: Final = 500
STATIONS_MAX: Final = 40
STATEMENT_TIMEOUT_MS: Final = 3_000


@dataclass(frozen=True)
class Fuel:
    # In the tank, and when the game said so.
    tank_t: Optional[int] = None
    tank_at: Optional[datetime] = None
    # In the hold, where the goods aboard are known.
    hold_t: Optional[int] = None
    # Of the carrier's 25,000 t, what is taken: cargo, crew, services, packs.
    used_t: Optional[int] = None


@dataclass(frozen=True)
class Seller:
    market_id: int
    station_name: str
    system_id64: int
    distance_ly: float
    distance_to_arrival_ls: Optional[float]
    # "S", "M" or "L"; None where it is not known.
    largest_pad: Optional[str]
    supply: int
    market_updated_at: datetime
    # Not reported for over 30 days.
    old: bool


async def load(conn: Any, account_id: uuid.UUID) -> dict[int, Fuel]:
    """What is known of the fuel of each carrier the member has now."""
    now = await carrier.mine_now(conn, account_id)
    stock = await builds.stock_of(conn, account_id, [one.carrier_id for one in now])
    tanks = {row["carrier_id"]: (row["fuel_t"], row["fuel_at"]) for row in await conn.fetch(
        "SELECT carrier_id, fuel_t, fuel_at FROM v3_private.haul_carrier WHERE owner_account_id = $1",
        account_id)} if await carrier.has_fuel(conn) else {}
    found = {}
    for one in now:
        goods = stock.get(one.carrier_id)
        filled = one.total_t if goods is None else builds.aboard(one, sum(goods.values()))
        used = None if filled is None or one.capacity_t is None else (
            carrier.CARRIER_CAPACITY_T - one.capacity_t + filled)
        found[one.carrier_id] = Fuel(*tanks.get(one.carrier_id, (None, None)),
                                     None if goods is None else goods.get(TRITIUM, 0), used)
    return found


# $1 to $3 where the carrier is, $4 the good, $5 the least in stock. "<->" is the
# distance between two points, which the index gives in order; OFFSET 0 keeps the
# inner query a lookup made for one system at a time. The limits are written in,
# so that PostgreSQL knows how few are wanted.
NEAREST_SQL = f"""
SELECT near.system_id64, near.distance, station.*
  FROM (SELECT anchor.system_id64, anchor.position <-> cube(array[$1, $2, $3]::float8[]) AS distance
          FROM v3_state.reach_anchor anchor
         ORDER BY anchor.position <-> cube(array[$1, $2, $3]::float8[])
         LIMIT {SYSTEMS_MAX}) near
 CROSS JOIN LATERAL (
    SELECT s.market_id, s.station_name, s.largest_pad, s.distance_to_arrival_ls, s.market_updated_at, stock.supply
      FROM v3_state.haul_market_station s
      JOIN v3_state.haul_market stock
        ON stock.market_id = s.market_id
       AND stock.commodity_id = (SELECT good.commodity_id FROM v3_vocab.commodity good WHERE good.symbol = $4)
     WHERE s.system_id64 = near.system_id64 AND stock.supply >= $5
    OFFSET 0
 ) station
 ORDER BY near.distance
 LIMIT {STATIONS_MAX}
"""


def best(rows: Sequence[Mapping[str, Any]], now: datetime) -> Optional[Seller]:
    """The nearest a large ship can fill up at, by a market read lately; where
    there is none among those found, the nearest of all."""
    found = [Seller(row["market_id"], row["station_name"], row["system_id64"], float(row["distance"]),
                    row["distance_to_arrival_ls"], row["largest_pad"], row["supply"], row["market_updated_at"],
                    is_old(row["market_updated_at"], now)) for row in rows]

    def order(one: Seller) -> tuple:
        far = one.distance_to_arrival_ls
        return (one.largest_pad != "L" or one.old, one.distance_ly, far is None, far or 0.0, one.market_id)
    return min(found, key=order, default=None)


async def nearest(conn: asyncpg.Connection, where: Sequence[float]) -> Optional[Seller]:
    """Where to buy tritium nearest to a place. None where nobody near sells it,
    where the nightly work has not kept who does yet, or when it takes too long:
    the rest of the line stands without it."""
    if not await conn.fetchval("SELECT to_regclass('v3_state.reach_anchor') IS NOT NULL "
                               "AND to_regclass('v3_state.haul_market') IS NOT NULL"):
        return None
    try:
        async with conn.transaction(readonly=True):
            await conn.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
            rows = await conn.fetch(NEAREST_SQL, *where, TRITIUM, LEAST_T)
    except asyncpg.exceptions.QueryCanceledError:
        return None
    return best(rows, datetime.now(timezone.utc))
