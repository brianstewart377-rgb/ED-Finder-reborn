"""What the stations near a place have in stock: the one place that says which
reading of a market counts.

There are two. **Spansh's file**, read once a night, has every fixed station
(``v3_state.haul_market_station`` and ``haul_market``;
spansh_delta/haul_markets.py). **The live feed** has the ones a player has
looked at since (``v3_observe.market_seen``, migration 061;
apps/eddn_v3/src/edfinder_observe/market_seen.py): one row for each station,
with everything on its shelf.

**The newer reading counts, and it counts whole.** A good that is not in it is
sold out, and the older reading does not bring it back: where the feed is newer,
none of the file's goods for that station are taken, also when the feed's shelf
is empty. A station the file has no row for is a new one, or one the file says
sells nothing: the feed's word stands there only when it is newer than the file
itself. (On 23 December 2026 the file made at 22:05 had readings up to 22:00,
hence ``FILE_TAKES``. Of 201 markets that both had from the same second, all
201 were the same, good for good.)

``sql`` gives the common tables every look-up reads: Where to buy and what comes
of it (the loads, the stops, a plan's shopping), "Sells" on the System page, and
where to buy a carrier's fuel. ``live`` says that a row is the feed's. Until
migration 061 is applied it is the file alone, as before.
"""
from __future__ import annotations

from typing import Any, Final

# How long the file takes to make: a reading may be this much older than the file and not be in it.
FILE_TAKES: Final = "1 hour"

READY_SQL: Final = "SELECT to_regclass('v3_observe.market_seen') IS NOT NULL"

_FILE = """
    SELECT s.market_id, s.system_id64, s.station_name, s.station_type, s.largest_pad, s.distance_to_arrival_ls,
           s.market_updated_at, m.buy_price, m.supply, false AS live{more}
      FROM near
      JOIN v3_state.haul_market_station s ON s.system_id64 = near.system_id64
      JOIN v3_state.haul_market m ON m.market_id = s.market_id
      JOIN wanted ON wanted.commodity_id = m.commodity_id"""

_FILE_ALONE = """, market AS (""" + _FILE + """
)"""

# ``seen`` is small (the stations looked at since the file) and is read once, by
# the systems in reach; the file's own part goes on as it does without it.
_BOTH = """, seen AS (
    SELECT f.market_id, f.system_id64, coalesce(s.station_name, f.station_name) AS station_name,
           coalesce(s.station_type, f.station_type) AS station_type,
           coalesce(s.largest_pad, f.largest_pad) AS largest_pad,
           coalesce(s.distance_to_arrival_ls, f.distance_to_arrival_ls) AS distance_to_arrival_ls,
           f.market_at, f.goods, f.buy_prices, f.stock
      FROM near
      JOIN v3_observe.market_seen f ON f.system_id64 = near.system_id64
      LEFT JOIN v3_state.haul_market_station s ON s.market_id = f.market_id
     WHERE f.market_at > coalesce(s.market_updated_at, (
               SELECT max(whole.file_modified_at) - interval '""" + FILE_TAKES + """'
                 FROM v3_state.haul_market_fill whole WHERE whole.finished_at IS NOT NULL), '-infinity')
), market AS (""" + _FILE + """
     WHERE NOT EXISTS (SELECT 1 FROM seen WHERE seen.market_id = s.market_id)
    UNION ALL
    SELECT seen.market_id, seen.system_id64, seen.station_name, seen.station_type, seen.largest_pad,
           seen.distance_to_arrival_ls, seen.market_at, shelf.buy_price, shelf.supply, true{more}
      FROM seen
      JOIN near ON near.system_id64 = seen.system_id64
     CROSS JOIN LATERAL unnest(seen.goods, seen.buy_prices, seen.stock) AS shelf(commodity_id, buy_price, supply)
      JOIN wanted ON wanted.commodity_id = shelf.commodity_id
)"""


async def ready(conn: Any) -> bool:
    """Whether the live feed's markets are there (migration 061)."""
    return bool(await conn.fetchval(READY_SQL))


def sql(live: bool, *more: str) -> str:
    """The common table ``market``, to follow two of the look-up's own: ``near``
    (``system_id64``, each once) and ``wanted`` (``commodity_id``). One row for
    each wanted good a station in ``near`` has in stock. ``more`` is what else of
    ``near`` and ``wanted`` each row is to have. All of it is this program's own
    text, never a member's."""
    return (_BOTH if live else _FILE_ALONE).replace("{more}", "".join(", " + one for one in more))
