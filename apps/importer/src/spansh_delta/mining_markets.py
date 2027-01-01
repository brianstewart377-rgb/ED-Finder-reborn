"""What stations pay for mined goods and how much they want, kept each night (migration 070).

For "Mining for merits". Haul's markets (``haul_markets.py``) read Spansh's stations file once a night, system by
system, and keep what stations SELL. The same record says what they BUY, so this keeps that on the way: the file is not
read a second time. One row for each station (``v3_state.mining_market``): the goods of
``shared_contracts/mined_goods.py`` it wants, what it pays for each and how many tonnes it wants.

**Which stations.** Fixed ones (no fleet carrier, no megaship) in a system where some power is at work, held or free:
merits are given nowhere else. Which systems those are is read once, at the start, from ``v3_state.system_power``, which
the state refresh has just brought up to date. And only markets a player has looked at in the last 180 days.

**What counts as wanting.** A price above 0 and a demand of 2 tonnes or more. The game lists a demand of 1 for goods the
station itself sells, and 0 where it takes none.

**Little is written.** In each batch of Haul's (about 2,000 stations) the rows are written of the stations whose market is
newer than the one held, or that are not held yet, in a transaction of their own. A station leaves when the file says so:
it wants none of the goods any more, no power is at work there, or nobody has looked for 180 days; and when a run that read
the WHOLE file did not come across it. A run that is cut off takes none out for not having met them, and the next night
carries on. With no power anywhere in the database nothing is touched: that is a load gone wrong and not the galaxy.

Haul does not depend on any of it: where the table is not there this does nothing, and where something goes wrong here it
stops for the night, Haul's markets are kept all the same, and the run ends as failed so that it is heard of.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any, Sequence

import psycopg

from shared_contracts import mined_goods

from . import apply as galaxy

if TYPE_CHECKING:
    from .haul_markets import Station

TABLE = "v3_state.mining_market"
OLDEST = timedelta(days=180)
NOT_KEPT = "not kept in this database (migration 070 has not been applied)"
NO_POWERS = "the database names no power in any system, so nothing was changed"


@dataclass
class MiningMarkets:
    """One night's part of it. ``skipped`` or ``failed`` says why nothing (more) is done."""

    goods: frozenset[int] = frozenset()
    systems: frozenset[int] = frozenset()
    # A market nobody has looked at since is not kept.
    since: datetime | None = None
    skipped: str | None = None
    failed: str | None = None
    written: int = 0
    dropped: int = 0
    removed: int = 0

    @property
    def at_work(self) -> bool:
        return self.skipped is None and self.failed is None

    def goods_in(self, system_id64: Any) -> frozenset[int]:
        """The goods to look for in a system: none where no power is at work."""
        known = self.at_work and isinstance(system_id64, int) and system_id64 in self.systems
        return self.goods if known else frozenset()

    def keep(self, connection: psycopg.Connection[Any], batch: Sequence[Station]) -> None:
        if not self.at_work:
            return
        try:
            self._keep(connection, batch)
        except psycopg.Error as error:
            self.failed = galaxy._reason(error)

    def _keep(self, connection: psycopg.Connection[Any], batch: Sequence[Station]) -> None:
        assert self.since is not None
        with connection.transaction():
            held = {row[0]: (row[1], row[2]) for row in connection.execute(
                f"SELECT market_id, market_updated_at, kept_at FROM {TABLE} WHERE market_id = ANY(%s::bigint[])",
                ([station.market_id for station in batch],)).fetchall()}
            write, drop = [], []
            for station in batch:
                have = held.get(station.market_id)
                if have is not None and have[0] > station.market_updated_at:
                    continue  # an older reading says nothing
                if not station.wants or station.market_updated_at < self.since:
                    if have is not None:
                        drop.append(station.market_id)
                elif have is None or have[0] < station.market_updated_at or have[1] < mined_goods.SINCE:
                    write.append(station)
            if drop:
                connection.execute(f"DELETE FROM {TABLE} WHERE market_id = ANY(%s::bigint[])", (drop,))
            if write:
                with connection.cursor() as cursor:
                    cursor.executemany(
                        f"INSERT INTO {TABLE} (market_id, system_id64, station_name, station_type, largest_pad, "
                        "       distance_to_arrival_ls, market_updated_at, goods, sell_prices, demand, kept_at) "
                        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s::integer[], %s::integer[], %s::integer[], now()) "
                        "ON CONFLICT (market_id) DO UPDATE SET system_id64 = excluded.system_id64, "
                        "       station_name = excluded.station_name, station_type = excluded.station_type, "
                        "       largest_pad = excluded.largest_pad, "
                        "       distance_to_arrival_ls = excluded.distance_to_arrival_ls, "
                        "       market_updated_at = excluded.market_updated_at, goods = excluded.goods, "
                        "       sell_prices = excluded.sell_prices, demand = excluded.demand, kept_at = now()",
                        [(one.market_id, one.system_id64, one.name, one.station_type, one.largest_pad, one.distance_ls,
                          one.market_updated_at, *([good[part] for good in one.wants] for part in range(3)))
                         for one in write])
        self.written += len(write)
        self.dropped += len(drop)

    def as_dict(self) -> dict[str, Any]:
        said = {"written": self.written, "dropped": self.dropped, "removed": self.removed}
        return said | {name: why for name, why in (("skipped", self.skipped), ("failed", self.failed)) if why}

    def lines(self, whole_file: bool) -> list[str]:
        if self.skipped is not None:
            return ["What stations pay for mined goods: " + self.skipped]
        out = [f"{'Stations that want mined goods, newer and written again:':<56}{self.written:>12,}",
               f"{'  that want none any more, or old, dropped:':<56}{self.dropped:>12,}"]
        if self.failed is not None:
            out.append(f"What stations pay for mined goods stopped for tonight: {self.failed}. The next night carries on.")
        elif whole_file:
            out.append(f"{'  no longer in the file, removed:':<56}{self.removed:>12,}")
        return out


def start(connection: psycopg.Connection[Any], file_modified_at: datetime) -> MiningMarkets:
    """Ready for a night, or saying why not. Never raises for what the database says."""
    try:
        if not connection.execute("SELECT to_regclass(%s) IS NOT NULL", (TABLE,)).fetchone()[0]:
            return MiningMarkets(skipped=NOT_KEPT)
        goods = frozenset(row[0] for row in connection.execute(
            "SELECT commodity_id FROM v3_vocab.commodity WHERE active AND symbol = ANY(%s::text[])",
            (list(mined_goods.MINED),)).fetchall())
        systems = frozenset(row[0] for row in connection.execute(
            "SELECT DISTINCT system_id64 FROM v3_state.system_power").fetchall())
    except psycopg.Error as error:
        return MiningMarkets(failed=galaxy._reason(error))
    if len(goods) != len(mined_goods.MINED):
        # With a good missing, a station that wants only that one would lose its row.
        return MiningMarkets(failed="the list of goods has %d of the %d mined ones" % (len(goods), len(mined_goods.MINED)))
    if not systems:
        return MiningMarkets(failed=NO_POWERS)
    return MiningMarkets(goods=goods, systems=systems, since=file_modified_at - OLDEST)
