"""Haul's station markets, kept each night from Spansh's stations file.

"Haul — design", step 5 (part 6). The Pi's state refresh downloads Spansh's
``galaxy_stations.json.gz`` each night (deploy/state_refresh.py); straight
after it, ``python3 galaxy_update.py markets`` runs this in the API image:

    python -m spansh_delta.haul_markets apply /data/galaxy_stations.json.gz \\
        --file-modified-at 2026-11-29T02:10:00+00:00 --minutes 40

It reads the file once, system by system, and for each fixed station with a
market (fleet carriers and megaships move, so they are left out) compares the
market's own update time with the one Haul holds:

A system's stations are in two places in Spansh's records: the ones Spansh
has not placed at a body are in the system's own list, and the ones it has
are in that body's list. Every port and settlement on a surface is in a
body's list. Until 18 December 2026 only the system's own list was read, so
no surface port was kept, and the goods only they sell (CMM Composite is one)
were never found by Where to buy. Both are read now.

* the same, or older: nothing is written;
* newer, or a station Haul does not hold yet: the station's row is written,
  and its goods replaced by the ones of Haul's it has in stock, with price and
  stock;
* a station that no longer has any of them in stock loses its row.

Haul's goods are the ones construction sites ask for, and tritium, a fleet
carrier's fuel (``commodities.FUEL``; since December 2026). Tritium is one row
more for a station that sells it, and is never counted as a building good:
its row in the commodity list says that it is none. A station whose market is
as old as the one Haul holds gets that one row and nothing else is written,
so the first nights add it to the stations that are there.

Stations go to the database in batches of about 2,000, one transaction each,
and the pass's row in ``v3_state.haul_market_fill`` says after each batch how
far it has got. A run stops at its time limit (``--minutes``), at the end of a
batch, so it stays clear of the 04:30 galaxy update. The next night's run
reads the file from the start again and carries on where it matters: the
stations already written are up to date, so it only reads them. The first
pass writes every station once and may take a few nights; after that a night
writes only the markets players have reported since.

When a run reads the whole file, stations Haul holds that were not in it
(gone, or turned into something else) are removed, in batches. And so is what
players saw of a market during the day (``v3_observe.market_seen``, migration
061), once the file has a reading as new: from then on the file's counts
(edfinder_api/haul/markets.py), and the table stays at about a day's stations.

Which goods count for builds is the commodity list's ``construction`` flag
(``commodities.py``), brought up to date at the start of each run. A station
written before ``commodities.CONSTRUCTION_LIST_SINCE`` is written again when
next read, so a change to that list reaches every station.

On the way it also keeps what the stations PAY for mined goods (migration 070), from the same
records: ``mining_markets.py``. Otherwise only the tables of migration 034 are touched. Where 034 is not applied the run
says so and does nothing. All SQL is parameterised.

Before the markets, the command keeps the night's reading of the factions of
members' own systems (``faction_history``): this is the run that starts when the
state refresh has just brought them in. It takes seconds, and if it goes wrong
the markets are still kept; the command then ends as failed, so that it is
heard of.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterable, Iterator, Mapping, Sequence

import psycopg

from . import apply as galaxy
from . import commodities
from . import faction_history, mining_markets, population_history
from .stream import SpanshStream

from shared_contracts.mined_goods import NO_DEMAND

BATCH_STATIONS = 2_000
REMOVE_BATCH = 5_000
CLEAR_BATCH = 1_000
# How long Spansh's file takes to make: what players saw in the last hour before
# it was done may not be in it. As FILE_TAKES in edfinder_api/haul/markets.py.
FILE_TAKES = timedelta(hours=1)
NOT_KEPT = "not kept in this database (migration 034 has not been applied)"
MAX_PRICE = 2_000_000_000
MAX_SUPPLY = 2_000_000_000
TABLES = ("v3_state.haul_market_fill", "v3_state.haul_market_station", "v3_state.haul_market",
          "v3_vocab.commodity")


def moves(station_type: str | None) -> bool:
    """Whether the station is one that moves: a fleet carrier or a megaship."""
    kind = (station_type or "").lower()
    return "carrier" in kind or "mega ship" in kind or "megaship" in kind


def largest_pad(pads: Any) -> str | None:
    if not isinstance(pads, Mapping):
        return None
    for size, letter in (("large", "L"), ("medium", "M"), ("small", "S")):
        count = pads.get(size)
        if isinstance(count, int) and not isinstance(count, bool) and count > 0:
            return letter
    return None


def _time(text: Any) -> datetime | None:
    if not isinstance(text, str) or len(text) > 40:
        return None
    try:
        value = datetime.fromisoformat(text)
    except ValueError:
        return None
    return value if value.tzinfo is not None else None


def _whole(value: Any, top: int) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= top:
        return None
    return value


@dataclass(frozen=True)
class Station:
    market_id: int
    system_id64: int
    name: str
    station_type: str | None
    largest_pad: str | None
    distance_ls: float | None
    market_updated_at: datetime
    # (commodity_id, buy_price, supply) for each of Haul's goods in stock.
    goods: tuple[tuple[int, int, int], ...]
    # (commodity_id, sell_price, demand) for each mined good it wants.
    wants: tuple[tuple[int, int, int], ...] = ()


def listed_stations(system: Mapping[str, Any]) -> Iterator[Any]:
    """Every station of a system's record: its own list, then each body's."""
    own = system.get("stations")
    if isinstance(own, list):
        yield from own
    bodies = system.get("bodies")
    for body in bodies if isinstance(bodies, list) else []:
        at_body = body.get("stations") if isinstance(body, Mapping) else None
        if isinstance(at_body, list):
            yield from at_body


def stations_of(system: Mapping[str, Any], kept: frozenset[int],
                mined: frozenset[int] = frozenset()) -> Iterator[Station]:
    """The fixed stations with a market in one system of the file, in orbit
    and on the ground: what each sells of ``kept`` and wants of ``mined``."""
    system_id64 = system.get("id64")
    if isinstance(system_id64, bool) or not isinstance(system_id64, int) or system_id64 <= 0:
        return
    for station in listed_stations(system):
        if not isinstance(station, Mapping) or moves(station.get("type")):
            continue
        market = station.get("market")
        market_id = station.get("id")
        name = station.get("name")
        if not isinstance(market, Mapping) or isinstance(market_id, bool) or not isinstance(market_id, int):
            continue
        if market_id <= 0 or not isinstance(name, str) or not name.strip():
            continue
        updated = _time(market.get("updateTime"))
        if updated is None:
            continue
        goods, wants = {}, {}
        for good in market.get("commodities") or []:
            if not isinstance(good, Mapping):
                continue
            commodity_id = good.get("commodityId")
            if commodity_id in mined:
                demand, pays = _whole(good.get("demand"), MAX_SUPPLY), _whole(good.get("sellPrice"), MAX_PRICE)
                if pays and demand is not None and demand > NO_DEMAND:
                    wants[commodity_id] = (commodity_id, pays, demand)
            if commodity_id not in kept:
                continue
            supply, price = _whole(good.get("supply"), MAX_SUPPLY), _whole(good.get("buyPrice"), MAX_PRICE)
            if supply and price is not None:
                goods[commodity_id] = (commodity_id, price, supply)
        distance = station.get("distanceToArrival")
        distance = float(distance) if isinstance(distance, (int, float)) and not isinstance(distance, bool) \
            and distance >= 0 else None
        kind = station.get("type")
        yield Station(market_id, system_id64, name.strip()[:200],
                      kind.strip()[:60] if isinstance(kind, str) and kind.strip() else None,
                      largest_pad(station.get("landingPads")), distance, updated,
                      tuple(goods[key] for key in sorted(goods)), tuple(wants[key] for key in sorted(wants)))


@dataclass
class MarketsReport:
    """What one run did."""

    skipped: str | None = None
    fill_id: int | None = None
    systems_read: int = 0
    stations_read: int = 0
    stations_written: int = 0
    stations_dropped: int = 0
    goods_written: int = 0
    # Stations Haul had already, given their row for tritium.
    fuel_added: int = 0
    stations_removed: int = 0
    # Markets players saw during the day that the file has now.
    seen_cleared: int = 0
    whole_file: bool = False
    stopped_at_time_limit: bool = False
    seconds: float = 0.0
    commodities: commodities.CommoditiesReport | None = None
    construction_goods: int = 0
    # What the stations pay for mined goods, kept on the way.
    mining: mining_markets.MiningMarkets | None = None

    def as_dict(self) -> dict[str, Any]:
        if self.skipped is not None:
            return {"skipped": self.skipped}
        return {"fill_id": self.fill_id, "systems_read": self.systems_read,
                "stations_read": self.stations_read, "stations_written": self.stations_written,
                "stations_dropped": self.stations_dropped, "goods_written": self.goods_written,
                "fuel_added": self.fuel_added,
                "stations_removed": self.stations_removed, "seen_cleared": self.seen_cleared,
                "whole_file": self.whole_file,
                "stopped_at_time_limit": self.stopped_at_time_limit, "seconds": round(self.seconds, 1),
                "construction_goods": self.construction_goods,
                "mining": self.mining.as_dict() if self.mining is not None else None}

    def lines(self) -> list[str]:
        if self.skipped is not None:
            return ["Haul's markets: " + self.skipped]
        def row(label: str, number: int) -> str:
            return f"{label:<56}{number:>12,}"
        out = list(self.commodities.lines()) if self.commodities is not None else []
        out += [
            row("Goods construction sites ask for:", self.construction_goods),
            row("Systems read from the file:", self.systems_read),
            row("Fixed stations with a market read:", self.stations_read),
            row("  whose market was newer, written again:", self.stations_written),
            row("  with none of Haul's goods in stock any more, dropped:", self.stations_dropped),
            row("  that sell tritium, which is now kept too:", self.fuel_added),
            row("Goods in stock written:", self.goods_written),
        ]
        if self.mining is not None:
            out += self.mining.lines(self.whole_file)
        if self.whole_file:
            out.append(row("Stations no longer in the file, removed:", self.stations_removed))
            out.append(row("Markets players saw that the file has now, cleared:", self.seen_cleared))
            out.append("The whole file was read.")
        elif self.stopped_at_time_limit:
            out.append("Stopped at the time limit; the next run carries on (it reads again the "
                       "stations already up to date, and writes only the rest).")
        minutes, seconds = divmod(int(self.seconds), 60)
        out.append(f"Took {minutes} min {seconds} s.")
        return out


def available(connection: psycopg.Connection[Any]) -> bool:
    return connection.execute(
        "SELECT bool_and(to_regclass(name) IS NOT NULL) FROM unnest(%s::text[]) AS name",
        (list(TABLES),)).fetchone()[0]


def _systems(path: Path) -> Iterable[Mapping[str, Any]]:
    for item in SpanshStream(path):
        yield item.record


def keep(connection: psycopg.Connection[Any], path: Path, file_modified_at: datetime, *,
         minutes: float | None = None, progress: bool = True,
         systems: Iterable[Mapping[str, Any]] | None = None) -> MarketsReport:
    """One run over the stations file. ``connection`` must be autocommit.
    ``systems`` stands in for reading ``path`` (tests)."""
    if not connection.autocommit:
        raise ValueError("the connection must be in autocommit mode")
    started = time.monotonic()
    if not available(connection):
        return MarketsReport(skipped=NOT_KEPT)
    report = MarketsReport()
    report.commodities = commodities.keep(connection)
    construction = frozenset(row[0] for row in connection.execute(
        "SELECT commodity_id FROM v3_vocab.commodity WHERE construction AND active").fetchall())
    report.construction_goods = len(construction)
    fuel = frozenset(row[0] for row in connection.execute(
        "SELECT commodity_id FROM v3_vocab.commodity WHERE symbol = %s AND active", (commodities.FUEL,)).fetchall())
    (report.fill_id,) = connection.execute(
        "INSERT INTO v3_state.haul_market_fill (file_modified_at) VALUES (%s) RETURNING fill_id",
        (file_modified_at,)).fetchone()
    report.mining = mining = mining_markets.start(connection, file_modified_at)
    haul_goods = construction | fuel
    deadline = None if minutes is None else started + minutes * 60
    seen: set[int] = set()
    batch: list[Station] = []
    last_said = started
    reading = iter(systems if systems is not None else _systems(path))
    finished_reading = False
    while True:
        if deadline is not None and time.monotonic() >= deadline:
            if batch:
                _write(connection, report, batch, fuel)
                mining.keep(connection, batch)
            report.stopped_at_time_limit = True
            break
        system = next(reading, None)
        if system is None:
            finished_reading = True
        else:
            report.systems_read += 1
            for station in stations_of(system, haul_goods, mining.goods_in(system.get("id64"))):
                if station.market_id in seen:
                    continue
                seen.add(station.market_id)
                batch.append(station)
        if batch and (finished_reading or len(batch) >= BATCH_STATIONS):
            _write(connection, report, batch, fuel)
            mining.keep(connection, batch)
            batch = []
            if progress and time.monotonic() - last_said >= galaxy.PROGRESS_SECONDS:
                last_said = time.monotonic()
                galaxy.say(f"  ... {report.systems_read:,} systems and {report.stations_read:,} stations "
                           f"read, {report.stations_written:,} written, "
                           f"{int(last_said - started) // 60} min")
        if finished_reading:
            break
    if finished_reading:
        report.whole_file = True
        report.stations_removed = _remove_missing(connection, seen)
        if mining.at_work:
            try:
                mining.removed = _remove_missing(connection, seen, mining_markets.TABLE)
            except psycopg.Error as error:
                mining.failed = galaxy._reason(error)
        connection.execute(
            "UPDATE v3_state.haul_market_fill SET finished_at = greatest(now(), started_at) WHERE fill_id = %s",
            (report.fill_id,))
        report.seen_cleared = _clear_seen(connection, file_modified_at)
    report.seconds = time.monotonic() - started
    return report


def _write(connection: psycopg.Connection[Any], report: MarketsReport, batch: Sequence[Station],
           fuel: frozenset[int]) -> None:
    """One batch, one transaction: write the stations whose market is newer
    than Haul's, give the others that sell ``fuel`` their row for it, drop the
    ones with nothing left in stock, and say how far the pass has got."""
    since = commodities.CONSTRUCTION_LIST_SINCE
    with connection.transaction():
        held = {row[0]: (row[1], row[2]) for row in connection.execute(
            "SELECT market_id, market_updated_at, kept_at FROM v3_state.haul_market_station "
            " WHERE market_id = ANY(%s::bigint[])", ([station.market_id for station in batch],)).fetchall()}
        with_fuel = {row[0] for row in connection.execute(
            "SELECT market_id FROM v3_state.haul_market "
            " WHERE market_id = ANY(%s::bigint[]) AND commodity_id = ANY(%s::bigint[])",
            ([station.market_id for station in batch if any(good[0] in fuel for good in station.goods)],
             sorted(fuel))).fetchall()}
        write, drop, top_up = [], [], []
        for station in batch:
            have = held.get(station.market_id)
            # An older reading never replaces a newer one; the same one is
            # written again only when it was kept before the construction
            # list last changed.
            if have is not None and (have[0] > station.market_updated_at or (
                    have[0] == station.market_updated_at and have[1] >= since)):
                if have[0] == station.market_updated_at and station.market_id not in with_fuel:
                    top_up += [(station.market_id, *good) for good in station.goods if good[0] in fuel]
                continue
            if station.goods:
                write.append(station)
            elif have is not None:
                drop.append(station.market_id)
        if drop:
            connection.execute("DELETE FROM v3_state.haul_market_station WHERE market_id = ANY(%s::bigint[])",
                               (drop,))
        if write:
            ids = [station.market_id for station in write]
            connection.execute(
                "INSERT INTO v3_state.haul_market_station AS s (market_id, system_id64, station_name, "
                "       station_type, largest_pad, distance_to_arrival_ls, market_updated_at, seen_fill_id, kept_at) "
                "SELECT *, now() FROM unnest(%s::bigint[], %s::bigint[], %s::text[], %s::text[], %s::text[], "
                "                            %s::real[], %s::timestamptz[], %s::bigint[]) "
                "ON CONFLICT (market_id) DO UPDATE SET system_id64 = excluded.system_id64, "
                "       station_name = excluded.station_name, station_type = excluded.station_type, "
                "       largest_pad = excluded.largest_pad, distance_to_arrival_ls = excluded.distance_to_arrival_ls, "
                "       market_updated_at = excluded.market_updated_at, seen_fill_id = excluded.seen_fill_id, "
                "       kept_at = now()",
                (ids, [station.system_id64 for station in write], [station.name for station in write],
                 [station.station_type for station in write], [station.largest_pad for station in write],
                 [station.distance_ls for station in write], [station.market_updated_at for station in write],
                 [report.fill_id] * len(write)))
            connection.execute("DELETE FROM v3_state.haul_market WHERE market_id = ANY(%s::bigint[])", (ids,))
        goods = top_up + [(station.market_id, *good) for station in write for good in station.goods]
        if goods:
            connection.execute(
                "INSERT INTO v3_state.haul_market (market_id, commodity_id, buy_price, supply) "
                "SELECT * FROM unnest(%s::bigint[], %s::bigint[], %s::integer[], %s::integer[])",
                ([good[0] for good in goods], [good[1] for good in goods], [good[2] for good in goods],
                 [good[3] for good in goods]))
            report.goods_written += len(goods)
            report.fuel_added += len(top_up)
        report.stations_read += len(batch)
        report.stations_written += len(write)
        report.stations_dropped += len(drop)
        connection.execute(
            "UPDATE v3_state.haul_market_fill SET stations_read = %s, stations_written = %s WHERE fill_id = %s",
            (report.stations_read, report.stations_written + report.stations_dropped, report.fill_id))


def _remove_missing(connection: psycopg.Connection[Any], seen: set[int],
                    table: str = "v3_state.haul_market_station") -> int:
    """Remove, in batches, the stations a table holds that the file no longer
    has. Read in market-number order; one transaction per batch."""
    removed, after = 0, 0
    while True:
        ids = [row[0] for row in connection.execute(
            f"SELECT market_id FROM {table} WHERE market_id > %s "
            "ORDER BY market_id LIMIT %s", (after, REMOVE_BATCH)).fetchall()]
        if not ids:
            return removed
        after = ids[-1]
        gone = [market_id for market_id in ids if market_id not in seen]
        if gone:
            removed += connection.execute(
                f"DELETE FROM {table} WHERE market_id = ANY(%s::bigint[])", (gone,)).rowcount


def _clear_seen(connection: psycopg.Connection[Any], file_modified_at: datetime) -> int:
    """Take out, a thousand stations at a time, what players saw of the markets
    before the file was made. Not where the file still has an older reading, of what
    it sells or of what it pays for mined goods: then the player's is the newer one, and stays. A row the listener writes over
    meanwhile is newer than the file, and stays too."""
    if not connection.execute("SELECT to_regclass('v3_observe.market_seen') IS NOT NULL").fetchone()[0]:
        return 0
    older = ["v3_state.haul_market_station"]
    if connection.execute("SELECT to_regclass(%s) IS NOT NULL", (mining_markets.TABLE,)).fetchone()[0]:
        older.append(mining_markets.TABLE)
    still_newer = "".join(
        f" AND NOT EXISTS (SELECT 1 FROM {table} s WHERE s.market_id = f.market_id AND s.market_updated_at < f.market_at)"
        for table in older)
    cleared, after = 0, 0
    while True:
        ids = [row[0] for row in connection.execute(
            "SELECT market_id FROM v3_observe.market_seen WHERE market_id > %s ORDER BY market_id LIMIT %s",
            (after, CLEAR_BATCH)).fetchall()]
        if not ids:
            return cleared
        after = ids[-1]
        cleared += connection.execute(
            "DELETE FROM v3_observe.market_seen f WHERE f.market_id = ANY(%s::bigint[]) AND f.market_at <= %s"
            + still_newer,
            (ids, file_modified_at - FILE_TAKES)).rowcount


def _keep_faction_history(connection: psycopg.Connection[Any]) -> list[str]:
    """The other thing this run is for. What went wrong with it, if anything."""
    try:
        report = faction_history.keep(connection)
    except psycopg.Error as error:
        galaxy.say(f"Faction history: FAILED: {galaxy._reason(error)}")
        return [f"The factions' history is not up to date: {galaxy._reason(error)}."]
    for line in report.lines():
        galaxy.say(line)
    return []


def _keep_population_history(connection: psycopg.Connection[Any]) -> list[str]:
    """And how many people lived in the same systems."""
    try:
        report = population_history.keep(connection)
    except psycopg.Error as error:
        galaxy.say(f"Population history: FAILED: {galaxy._reason(error)}")
        return [f"The population history is not up to date: {galaxy._reason(error)}."]
    for line in report.lines():
        galaxy.say(line)
    return []


def _when(text: str) -> datetime:
    value = datetime.fromisoformat(text)
    if value.tzinfo is None:
        raise argparse.ArgumentTypeError("the time needs a time zone, for example 2026-11-29T02:10:00+00:00")
    return value


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m spansh_delta.haul_markets",
        description="Keep Haul's station markets from Spansh's galaxy_stations.json.gz.")
    parser.add_argument("mode", choices=("apply",))
    parser.add_argument("file", type=Path, help="Spansh's galaxy_stations.json.gz")
    parser.add_argument("--file-modified-at", type=_when, default=None,
                        help="when Spansh made the file; the file's own time if not given")
    parser.add_argument("--minutes", type=float, default=None,
                        help="stop after this many minutes, at the end of a batch")
    args = parser.parse_args(argv)
    if not args.file.is_file():
        galaxy.say(f"FAILED: there is no file {args.file}")
        return 1
    if args.minutes is not None and args.minutes <= 0:
        galaxy.say("Haul's markets: no time left before the galaxy update; nothing done tonight.")
        return 0
    made = args.file_modified_at or datetime.fromtimestamp(args.file.stat().st_mtime, tz=timezone.utc)
    connection = galaxy.connect()
    if connection is None:
        return galaxy.EXIT_NO_CONNECTION
    with connection:
        failures = _keep_faction_history(connection) + _keep_population_history(connection)
        galaxy.say(f"Keeping Haul's markets from {args.file.name} (made {made:%Y-%m-%d %H:%M} UTC)")
        try:
            report = keep(connection, args.file, made, minutes=args.minutes)
        except (galaxy.UpdateError, ValueError, OSError, psycopg.Error) as error:
            for line in failures:
                galaxy.say(line)
            galaxy.say(f"FAILED: {galaxy._reason(error) if isinstance(error, psycopg.Error) else error}")
            return 1
    if report.commodities is not None and report.commodities.failed:
        failures.append(f"Haul's list of goods is not up to date: {report.commodities.failed}.")
    if report.mining is not None and report.mining.failed:
        failures.append(f"What stations pay for mined goods is not up to date: {report.mining.failed}.")
    for line in report.lines():
        galaxy.say(line)
    if os.environ.get("EDFINDER_GALAXY_JSON") == "1":
        galaxy.say("JSON " + json.dumps(report.as_dict(), sort_keys=True))
    return galaxy.ended(failures)


if __name__ == "__main__":
    sys.exit(main())
