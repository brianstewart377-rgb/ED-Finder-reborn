"""Where a member can mine and sell for a power's merits (``GET /api/v1/mining/places``): the Mining page's one question.

For a place, a reach, a power and a goal, which systems have a ring to mine in and a station that pays for what comes out.
It gives facts and works no merits out; the page does.

**The goals**, by the rules players agree on. (Frontier has not written down where goods must be mined: the players' list of
what gives merits says so itself, forums.frontier.co.uk, thread 629227.)

* ``ours``: systems the power holds, mined and sold in the SAME system. And free systems it is working on, where goods are sold
  that were mined in a system of its own: one it has as Fortified, within 20 ly of the free one, or as a Stronghold, within 30.
* ``weaken``: systems another power holds, mined and sold in the same system. Players say that it gives nothing where that power
  has a Stronghold Carrier: when one was last seen in a system is given with it, and those come last.

**What is read.** Only rows that are there already, in one read-only picture that is over after ``SECONDS``. Nothing is worked
out on request about the galaxy, and nothing is kept:

1. the inhabited systems within the reach, by the index of their positions (``reach_anchor_position``), with who holds each
   by its number: the nearest ``SYSTEMS_MAX`` that fit the goal;
2. who buys mined goods in those, by system: the night's file (``v3_state.mining_market``) or what a player saw since
   (``v3_observe.market_seen``), whichever is newer, and that one whole, as in ``haul/markets.py``. The best ``PORTS`` ports of
   the best ``HELD_LOOKED`` and ``FREE_LOOKED`` systems;
3. for the free ones, the power's own Fortified systems and Strongholds near enough, by the power's name, at most
   ``MINES_LOOKED`` of them;
4. the rings of those systems only, by their number, with what hotspots are on record.

The best are given: ``HELD_SHOWN`` and ``FREE_SHOWN``. ``more`` says that one of these limits was met.
"""
from __future__ import annotations

import asyncio
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
import math
from typing import Any, Final, Literal

import asyncpg

from edfinder_api.haul.markets import FILE_TAKES
from edfinder_api.haul.sellers import PADS
from shared_contracts.mined_goods import CORE, LASER, MINED, SIGNAL_TYPES

Goal = Literal["ours", "weaken"]
How = Literal["laser", "core", "all"]
Row = Mapping[str, Any]
Here = tuple[float, float, float]

# The goods that decide which ports, rings and mines are the best, by how the member mines. A port that wants none of them is left out.
COUNTED: Final[Mapping[How, Sequence[str]]] = {"laser": LASER, "core": CORE, "all": MINED}

HELD_STATES: Final = ("Stronghold", "Fortified", "Exploited")
FREE: Final = "Unoccupied"
# How far from a system of its own a power can take a free one, in light years.
REACH_OF: Final[Mapping[str, float]] = {"Fortified": 20.0, "Stronghold": 30.0}

SYSTEMS_MAX: Final = 3_000
HELD_LOOKED: Final = 400
FREE_LOOKED: Final = 200
MINES_LOOKED: Final = 400
HELD_SHOWN: Final = 50
FREE_SHOWN: Final = 20
PORTS: Final = 4
RINGS: Final = 8
MINES: Final = 3
SECONDS: Final = 5.0
# A port behind the others: so far from its star, or a settlement.
FAR_LS: Final = 100_000
FRESH: Final = "7 days"

READY_SQL: Final = """
SELECT to_regclass('v3_state.mining_market') IS NOT NULL AND to_regclass('v3_state.reach_anchor') IS NOT NULL
"""
# When the nightly work last began to go over the stations; nothing while it has kept none yet. A night that failed on the
# way has a start too: how old a price is, is said at each port.
FILLED_SQL: Final = """
SELECT CASE WHEN EXISTS (SELECT 1 FROM v3_state.mining_market)
            THEN (SELECT max(started_at) FROM v3_state.haul_market_fill) END
"""
NEAR_SQL: Final = "SELECT system.name, system.x_ly, system.y_ly, system.z_ly FROM {schema}.systems system WHERE system.id64 = $1"
GOODS_SQL: Final = "SELECT commodity_id, symbol, display_name FROM v3_vocab.commodity WHERE symbol = ANY($1::text[])"

_ABOUT: Final = """state.system_id64, state.name, state.x_ly, state.y_ly, state.z_ly, state.controlling_power, state.power_state,
           state.power_state_control_progress AS control_progress, state.power_state_reinforcement AS reinforcement,
           state.power_state_undermining AS undermining, state.field_timestamps->>'powerState' AS power_seen_at"""
_GOALS: Final[Mapping[Goal, str]] = {
    "ours": f"""(state.controlling_power = $5 AND state.power_state = ANY($6::text[]))
        OR (state.power_state = '{FREE}' AND EXISTS (SELECT 1 FROM v3_state.system_power working
                                                      WHERE working.system_id64 = state.system_id64 AND working.power_name = $5))""",
    "weaken": "state.controlling_power <> $5 AND state.power_state = ANY($6::text[])"}


def systems_sql(goal: Goal) -> str:
    """$1 to $3 the place, $4 how far, $5 the power, $6 the states of a held system, $7 how many at most. The systems in
    reach are found first, by themselves, and who holds each is looked up by its number."""
    return f"""
WITH near AS MATERIALIZED (
    SELECT anchor.system_id64, cube_distance(anchor.position, cube(array[$1, $2, $3]::float8[])) AS ly
      FROM v3_state.reach_anchor anchor
     WHERE anchor.position <@ cube(array[$1::float8 - $4::float8, $2::float8 - $4::float8, $3::float8 - $4::float8],
                                   array[$1::float8 + $4::float8, $2::float8 + $4::float8, $3::float8 + $4::float8])
       AND cube_distance(anchor.position, cube(array[$1, $2, $3]::float8[])) <= $4::float8
)
SELECT near.ly, {_ABOUT}
  FROM near
  JOIN v3_state.system_state state ON state.system_id64 = near.system_id64
 WHERE {_GOALS[goal]}
 ORDER BY near.ly, state.system_id64
 LIMIT $7::integer
"""


_FILE: Final = """
    SELECT m.market_id, m.system_id64, m.station_name, m.station_type, m.largest_pad, m.distance_to_arrival_ls,
           m.market_updated_at, m.goods, m.sell_prices, m.demand
      FROM asked
      JOIN v3_state.mining_market m ON m.system_id64 = asked.system_id64"""
# A row of the listener's that says nothing of mined goods (``wanted`` is NULL) is no reading of them.
_BOTH: Final = _FILE + f"""
     WHERE NOT EXISTS (SELECT 1 FROM v3_observe.market_seen f
                        WHERE f.market_id = m.market_id AND f.wanted IS NOT NULL AND f.market_at > m.market_updated_at)
    UNION ALL
    SELECT f.market_id, f.system_id64, coalesce(m.station_name, f.station_name), coalesce(m.station_type, f.station_type),
           coalesce(m.largest_pad, f.largest_pad), coalesce(m.distance_to_arrival_ls, f.distance_to_arrival_ls),
           f.market_at, f.wanted, f.sell_prices, f.demand
      FROM asked
      JOIN v3_observe.market_seen f ON f.system_id64 = asked.system_id64
      LEFT JOIN v3_state.mining_market m ON m.market_id = f.market_id
     WHERE cardinality(f.wanted) > 0
       AND f.market_at > coalesce(m.market_updated_at, (
               SELECT max(whole.file_modified_at) - interval '{FILE_TAKES}'
                 FROM v3_state.haul_market_fill whole WHERE whole.finished_at IS NOT NULL), '-infinity')"""


def ports_sql() -> str:
    """$1 the systems, $2 the pads that will do, $3 whether one not known will, $4 the tons, $5 how many ports of a system, $6
    how many systems, $7 the goods that count. The best port of a system says which systems are the best: no settlement and not far from its star
    first, then a price of the last days, then what the tons would bring of the good that brings the most."""
    return f"""
WITH asked AS (
    SELECT unnest($1::bigint[]) AS system_id64
), market AS ({_BOTH}
), ranked AS (
    SELECT market.*, most.worth,
           coalesce(market.station_type ILIKE '%settlement%', false) OR coalesce(market.distance_to_arrival_ls > {FAR_LS}, false) AS apart,
           market.market_updated_at < now() - interval '{FRESH}' AS old
      FROM market
     CROSS JOIN LATERAL (SELECT max(good.price::bigint * least(good.wants, $4::integer)) AS worth
                           FROM unnest(market.goods, market.sell_prices, market.demand) AS good(number, price, wants)
                          WHERE good.number = ANY($7::bigint[])) most
     WHERE most.worth IS NOT NULL
       AND (market.largest_pad = ANY($2::text[]) OR ($3::boolean AND market.largest_pad IS NULL))
), placed AS (
    SELECT ranked.*, row_number() OVER (PARTITION BY ranked.system_id64 ORDER BY apart, old, worth DESC, market_id) AS place
      FROM ranked
), best AS (
    SELECT placed.system_id64, row_number() OVER (ORDER BY apart, old, worth DESC, system_id64) AS turn,
           count(*) OVER () AS buyers
      FROM placed WHERE placed.place = 1
)
SELECT placed.*, best.turn, best.buyers
  FROM best
  JOIN placed ON placed.system_id64 = best.system_id64
 WHERE best.turn <= $6::integer AND placed.place <= $5::integer
 ORDER BY best.turn, placed.place
"""


# $1 the power, $2 the states that reach, $3 to $5 the place, $6 how far a system of its own can be and still matter. Its
# systems by its name, and then each by its number: the limit keeps it at one look for each, and never the whole table.
MINES_SQL: Final = f"""
SELECT {_ABOUT}, mine.ly
  FROM v3_state.system_power own
 CROSS JOIN LATERAL (SELECT * FROM v3_state.system_state one WHERE one.system_id64 = own.system_id64 LIMIT 1) state
 CROSS JOIN LATERAL (SELECT sqrt((state.x_ly - $3::float8) ^ 2 + (state.y_ly - $4::float8) ^ 2 + (state.z_ly - $5::float8) ^ 2) AS ly) mine
 WHERE own.power_name = $1 AND own.is_controlling AND state.controlling_power = $1 AND state.power_state = ANY($2::text[])
   AND mine.ly <= $6::float8
"""
# Spansh's file has every one of them by this name, among the stations of the system it stands in. The live feed may have it in
# the player's language, and then only the file says when it was seen.
CARRIERS_SQL: Final = """
SELECT seen.system_id64, max(seen.at) AS seen_at
  FROM (SELECT system_id64, station_name, market_updated_at AS at FROM v3_state.mining_market WHERE system_id64 = ANY($1::bigint[])
        UNION ALL
        SELECT system_id64, station_name, market_at FROM v3_observe.market_seen WHERE system_id64 = ANY($1::bigint[])) seen
 WHERE seen.station_name = 'Stronghold Carrier'
 GROUP BY seen.system_id64
"""
OTHERS_SQL: Final = """
SELECT system_id64, power_name, conflict_progress FROM v3_state.system_power
 WHERE system_id64 = ANY($1::bigint[]) ORDER BY conflict_progress DESC NULLS LAST, power_name
"""
# No belts: they give no such goods.
RINGS_SQL: Final = """
SELECT ring.system_id64, ring.name, body.name AS body, type.display_name AS type, reserve.display_name AS reserve,
       body.distance_from_arrival_ls AS arrival_ls, ring.signals_complete AS mapped, spot.kinds, spot.counts
  FROM unnest($1::bigint[]) AS asked(system_id64)
  JOIN {schema}.rings ring ON ring.system_id64 = asked.system_id64
  JOIN {schema}.bodies body ON body.system_id64 = ring.system_id64 AND body.body_pk = ring.body_pk
  LEFT JOIN v3_vocab.ring_type type ON type.ring_type_id = ring.ring_type_id
  LEFT JOIN v3_vocab.reserve_type reserve ON reserve.reserve_type_id = ring.reserve_type_id
 CROSS JOIN LATERAL (
    SELECT array_agg(hot.signal_type_id) AS kinds, array_agg(hot.signal_count) AS counts
      FROM {schema}.ring_signal_current hot
     WHERE hot.ring_pk = ring.ring_pk AND hot.signal_type_id = ANY($2::smallint[]) AND hot.signal_count > 0) spot
 WHERE ring.kind = 'RING' AND ring.lifecycle_state = 'ACTIVE'
"""


@dataclass(frozen=True)
class Good:
    symbol: str
    name: str
    sell_price: int
    demand: int


@dataclass(frozen=True)
class Port:
    row: Row
    goods: tuple[Good, ...]


@dataclass(frozen=True)
class Ring:
    row: Row
    # How many of each good's hotspots, by its symbol.
    hotspots: Mapping[str, int]


@dataclass(frozen=True)
class Mine:
    system: Row
    rings: tuple[Ring, ...]
    # To the free system it is for.
    to_ly: float


@dataclass(frozen=True)
class Place:
    system: Row
    ports: tuple[Port, ...]
    # Of a held system: its own rings. Of a free one: where of the power's own to mine for it.
    rings: tuple[Ring, ...] = ()
    mines: tuple[Mine, ...] = ()
    # Of a free one: how far each power is that works on it, the furthest first.
    powers: tuple[Row, ...] = ()
    # Of one of another power's: when a Stronghold Carrier was last seen there.
    carrier_seen_at: datetime | None = None


@dataclass
class Found:
    ready: bool
    filled_at: datetime | None = None
    near: str | None = None
    counts: dict[str, int] = field(default_factory=lambda: dict.fromkeys(
        ("held", "with_buyer", "with_ring", "free", "free_with_buyer", "free_with_mine"), 0))
    more: bool = False
    held: Sequence[Place] = ()
    free: Sequence[Place] = ()


class NoSuchSystem(LookupError):
    """The galaxy has no system by that number."""


def at(row: Row) -> Here:
    return row["x_ly"], row["y_ly"], row["z_ly"]


def _ports(rows: Sequence[Row], names: Mapping[int, Row]) -> dict[int, tuple[Port, ...]]:
    """Each system's ports, the best system first."""
    found: dict[int, tuple[Port, ...]] = {}
    for row in rows:
        goods = tuple(Good(names[number]["symbol"], names[number]["display_name"], price, wants)
                      for number, price, wants in zip(row["goods"], row["sell_prices"], row["demand"], strict=True)
                      if number in names)
        if goods:
            found[row["system_id64"]] = (*found.get(row["system_id64"], ()), Port(row, goods))
    return found


def _rings(rows: Iterable[Row]) -> dict[int, list[Ring]]:
    found: dict[int, list[Ring]] = {}
    for row in rows:
        spots = {SIGNAL_TYPES[kind]: many for kind, many in zip(row["kinds"] or (), row["counts"] or (), strict=True)}
        found.setdefault(row["system_id64"], []).append(Ring(row, dict(sorted(spots.items()))))
    return found


def _wanted_here(ring: Ring, ports: Sequence[Port], how: How) -> tuple[int, int]:
    """How many kinds of its hotspots give what one of the ports wants: of the goods the member's way of mining brings, and
    of the others."""
    wanted = ring.hotspots.keys() & {good.symbol for port in ports for good in port.goods}
    counted = len(wanted & set(COUNTED[how]))
    return counted, len(wanted) - counted


def best_rings(rings: Sequence[Ring], ports: Sequence[Port], how: How) -> tuple[Ring, ...]:
    """Those with hotspots of what is wanted and the member can mine first, then of what else is wanted, then any with
    hotspots, then the nearest to the star."""
    def order(ring: Ring) -> tuple[Any, ...]:
        counted, others = _wanted_here(ring, ports, how)
        far = ring.row["arrival_ls"]
        return -counted, -others, not ring.hotspots, far is None, far or 0.0, ring.row["name"]
    return tuple(sorted(rings, key=order)[:RINGS])


def best_mines(mines: Sequence[Mine], ports: Sequence[Port], how: How) -> tuple[Mine, ...]:
    """For a free system: those with such hotspots first, in the same order, and of them the nearest to it."""
    def order(mine: Mine) -> tuple[Any, ...]:
        found = [_wanted_here(ring, ports, how) for ring in mine.rings]
        return not any(counted for counted, _ in found), not any(others for _, others in found), mine.to_ly
    return tuple(sorted(mines, key=order)[:MINES])


def in_reach(free: Row, own: Sequence[Row]) -> list[tuple[float, Row]]:
    """The power's own systems from which a free one can be taken, the nearest first."""
    found = [(math.dist(at(free), at(one)), one) for one in own]
    return sorted(((ly, one) for ly, one in found if ly <= REACH_OF[one["power_state"]]),
                  key=lambda each: (each[0], each[1]["system_id64"]))


async def _read(connection: asyncpg.Connection, schema: str, *, near: int, power: str, goal: Goal, reach: int, pad: str,
                hold: int, how: How) -> Found:
    if not await connection.fetchval(READY_SQL):
        return Found(False)
    here = await connection.fetchrow(NEAR_SQL.format(schema=schema), near)
    if here is None:
        raise NoSuchSystem
    answer = Found(True, await connection.fetchval(FILLED_SQL), here["name"])
    systems = await connection.fetch(systems_sql(goal), *at(here), float(reach), power, list(HELD_STATES), SYSTEMS_MAX + 1)
    answer.more = len(systems) > SYSTEMS_MAX
    about = {row["system_id64"]: row for row in systems[:SYSTEMS_MAX]}
    names = {row["commodity_id"]: row for row in await connection.fetch(GOODS_SQL, list(MINED))}
    counted = [number for number, row in names.items() if row["symbol"] in COUNTED[how]]

    async def who_buys(free: bool, most: int) -> tuple[int, int, dict[int, tuple[Port, ...]]]:
        """How many systems there are of the kind, how many of them have a buyer, and the best with their ports."""
        asked = [id64 for id64, row in about.items() if (row["power_state"] == FREE) is free]
        rows = await connection.fetch(
            ports_sql(), asked, list(PADS[pad]), pad == "S", hold, PORTS, most, counted) if asked else []
        buyers = rows[0]["buyers"] if rows else 0
        answer.more |= buyers > most
        return len(asked), buyers, _ports(rows, names)

    held, held_buyers, held_ports = await who_buys(False, HELD_LOOKED)
    free, free_buyers, free_ports = await who_buys(True, FREE_LOOKED)

    from_own: dict[int, list[tuple[float, Row]]] = {}
    nearest: dict[int, float] = {}
    if free_ports:
        own = await connection.fetch(MINES_SQL, power, list(REACH_OF), *at(here), reach + max(REACH_OF.values()))
        for id64 in free_ports:
            from_own[id64] = in_reach(about[id64], own)
            for ly, one in from_own[id64]:
                nearest[one["system_id64"]] = min(ly, nearest.get(one["system_id64"], math.inf))
    mines = sorted(nearest, key=lambda id64: (nearest[id64], id64))
    answer.more |= len(mines) > MINES_LOOKED
    look_in = sorted({*held_ports, *mines[:MINES_LOOKED]})
    rings = _rings(await connection.fetch(RINGS_SQL.format(schema=schema), look_in, list(SIGNAL_TYPES))) if look_in else {}

    carriers = {row["system_id64"]: row["seen_at"] for row in await connection.fetch(CARRIERS_SQL, list(held_ports))} \
        if goal == "weaken" and held_ports else {}
    places = [Place(about[id64], ports, best_rings(rings[id64], ports, how), carrier_seen_at=carriers.get(id64))
              for id64, ports in held_ports.items() if id64 in rings]
    places.sort(key=lambda place: place.carrier_seen_at is not None)
    to_take = []
    for id64, ports in free_ports.items():
        to_mine = [Mine(one, best_rings(rings[one["system_id64"]], ports, how), ly)
                   for ly, one in from_own[id64] if one["system_id64"] in rings]
        if to_mine:
            to_take.append(Place(about[id64], ports, mines=best_mines(to_mine, ports, how)))
    answer.counts = {"held": held, "with_buyer": held_buyers, "with_ring": len(places),
                     "free": free, "free_with_buyer": free_buyers, "free_with_mine": len(to_take)}
    answer.more |= len(places) > HELD_SHOWN or len(to_take) > FREE_SHOWN
    answer.held = places[:HELD_SHOWN]
    shown = to_take[:FREE_SHOWN]
    if shown:
        powers: dict[int, list[Row]] = {}
        for row in await connection.fetch(OTHERS_SQL, [place.system["system_id64"] for place in shown]):
            powers.setdefault(row["system_id64"], []).append(row)
        answer.free = [Place(place.system, place.ports, mines=place.mines,
                             powers=tuple(powers.get(place.system["system_id64"], ()))) for place in shown]
    return answer


async def read(pool: asyncpg.Pool, schema: str, **asked: Any) -> Found:
    """The answer. ``NoSuchSystem``; ``TimeoutError`` or ``QueryCanceledError`` where it took too long."""
    async with asyncio.timeout(SECONDS), pool.acquire() as connection:
        async with connection.transaction(isolation="repeatable_read", readonly=True):
            await connection.execute("SET LOCAL jit = off")
            await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(round(SECONDS * 1_000)))
            return await _read(connection, schema, **asked)
