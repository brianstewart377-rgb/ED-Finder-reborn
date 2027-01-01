"""What each station has in stock for builders, and what it pays for mined goods, as of the last player who looked
(migrations 061 and 070).

Players' tools share a station's whole market when they dock there or open it
(``commodity/3``). The site's markets come from Spansh's file once a night, so
until the next one a shelf somebody has emptied still looks full. This keeps
one row for each station and writes it over: the goods building sites ask for,
and a carrier's fuel, with price and stock, and when they were seen.

**A market is taken whole or not at all.** A good that is not in it is not on
the shelf, so a message with one odd figure is left out rather than read as
"sold out". A station with none of the goods left has a row that says so: it is
what stops the night's file from filling the shelf again.

**What it wants of the mined goods** is in the same message, and since migration 070
in the same row: the goods, what it pays for each and how many tonnes it wants. No
row is written for it that would not be there without it. The game lists a demand of
1 for goods the station itself sells: that is none. Until 070 is applied the row is
as it was before.

**Only stations a member can be sent to.** A market does not say what kind of
place it is, and a carrier may go by a name like a station's (354 of them on 20
to 22 December 2026, in a range of numbers real stations have too). So a market
counts when somebody has docked there and the game said what it is
(``station_sighting``, where no carrier ever is); megaships and building sites
are left out.

**Small on purpose.** A station is written at most once in a quarter of an hour,
unless a good sold out, came in, or moved by over a quarter, or a mined one is
wanted no more, wanted again, or its demand moved by as much. The nightly work
takes a row out once its file knows as much (spansh_delta/haul_markets.py).

Written after each batch of sightings, in a transaction of its own; whatever
goes wrong here is counted and left, and costs neither a sighting nor the loop.
Who sent a market is never read.
"""
from __future__ import annotations

import json
import logging
import re
import time
from collections import OrderedDict
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from .eddn_docked import Filtered, allowlisted_header, is_fleet_carrier, is_live_game_version, is_passing_place, message_times
from .metrics import Metrics
from .sightings import SightingRejected, StationSighting, _positive_id

log = logging.getLogger('edfinder_observe.markets')

SCHEMA = 'https://eddn.edcd.io/schemas/commodity/3'
# "Still so" is written for a station at most this often.
REFRESH = timedelta(minutes=15)
# A stock that moved by more than this part of itself is written at once.
MOVED = 0.25
# Markets kept until the next batch is saved; the oldest go first.
MAX_WAITING = 2_000
MAX_GOODS = 100
# The mined goods: the same list as shared_contracts/mined_goods.py, which this program ships without.
MINED = (
    'alexandrite', 'benitoite', 'bromellite', 'grandidierite', 'lowtemperaturediamond', 'monazite', 'musgravite', 'opal',
    'painite', 'platinum', 'rhodplumsite', 'serendibite', 'tritium', 'osmium', 'gold', 'silver', 'palladium',
    'praseodymium', 'samarium', 'bertrandite')
NO_DEMAND = 1
MAX_FIGURE = 2_000_000_000
# The site's own list of goods is read again after so many seconds.
LIST_SECONDS = 6 * 3600.0
# While the columns of migration 070 are not there they are asked for so often.
NO_COLUMNS_SECONDS = 60.0

_CALL_SIGN = re.compile(r'^[A-Z0-9]{3}-[A-Z0-9]{3}$')
_BUILDING_SITE = re.compile(r'Construction Site: |^\$EXT_PANEL_')
# The game's words for places that move, or that are no station yet.
_NOT_FOR_BUYING = frozenset({'megaship', 'spaceconstructiondepot', 'planetaryconstructiondepot'})
# The rest in the words of Spansh's file, which the site's markets have.
# Compared for 326 stations in both on 23 December 2026.
_SPANSH_TYPES = {
    'Coriolis': 'Coriolis Starport', 'Orbis': 'Orbis Starport', 'Ocellus': 'Ocellus Starport',
    'Dodec': 'Dodec Starport', 'AsteroidBase': 'Asteroid base', 'CraterPort': 'Planetary Port',
    'CraterOutpost': 'Planetary Outpost', 'SurfaceStation': 'Planetary Outpost', 'OnFootSettlement': 'Settlement',
}


@dataclass(frozen=True, slots=True)
class Market:
    market_id: int
    at: datetime
    # (the good's number, price, stock) of each on the shelf, by number.
    goods: tuple[tuple[int, int, int], ...]
    # (the good's number, what the station pays, tonnes it wants) of each mined good it wants,
    # by number. None: not read, or not to be trusted.
    wanted: tuple[tuple[int, int, int], ...] | None = None


@dataclass(frozen=True, slots=True)
class Place:
    """What the newest docking said of the station."""
    system_id64: int
    name: str
    kind: str | None
    largest_pad: str | None
    distance_ls: float | None


def is_market(frame: Mapping[str, object]) -> bool:
    return frame.get('$schemaRef') == SCHEMA


def _figure(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= MAX_FIGURE:
        raise SightingRejected('invalid_market')
    return value


def normalise_market(frame: Mapping[str, object], numbers: Mapping[str, int], *, received_at: datetime,
                     max_event_age: timedelta, max_clock_skew: timedelta,
                     mined: Mapping[str, int] | None = None) -> Market:
    """One decoded message, or raise Filtered/SightingRejected. ``numbers`` is
    the goods to keep: the game's name for each, and its number. ``mined`` is the
    same of the mined goods, or None where what is paid for them is not kept."""
    message = frame.get('message')
    if not isinstance(message, dict):
        raise SightingRejected('invalid_message')
    header = allowlisted_header(frame.get('header'))
    if not is_live_game_version(header.get('gameversion')):
        raise Filtered('legacy')
    name = message.get('stationName')
    if not isinstance(name, str):
        raise SightingRejected('invalid_station_name')
    if is_fleet_carrier(message.get('stationType')) or _CALL_SIGN.match(name):
        raise Filtered('carrier')
    if _BUILDING_SITE.search(name) or is_passing_place({'MarketID': message.get('marketId'), 'StationName': name}):
        raise Filtered('no_station')
    market_id = _positive_id(message.get('marketId'), 'invalid_market_id')
    at, _ = message_times(header, message, received_at=received_at, max_event_age=max_event_age,
                          max_clock_skew=max_clock_skew)
    listed = message.get('commodities')
    if not isinstance(listed, list):
        raise SightingRejected('invalid_market')
    shelf: dict[int, tuple[int, int, int]] = {}
    wanted: dict[int, tuple[int, int, int]] = {}
    odd = False  # a mined good with an odd figure: then nothing is said of what is wanted
    for item in listed:
        if not isinstance(item, dict) or not isinstance(item.get('name'), str):
            raise SightingRejected('invalid_market')
        name_of_good = item['name'].lower()
        dug = mined.get(name_of_good) if mined else None
        if dug is not None:
            try:
                pays, tonnes = _figure(item.get('sellPrice')), _figure(item.get('demand'))
            except SightingRejected:
                odd = True
            else:
                if pays and tonnes > NO_DEMAND and tonnes > wanted.get(dug, (0, 0, 0))[2]:
                    wanted[dug] = (dug, pays, tonnes)
        number = numbers.get(name_of_good)
        if number is None:
            continue
        price, stock = _figure(item.get('buyPrice')), _figure(item.get('stock'))
        # A good is now and then listed twice, for sale and wanted.
        if stock and stock > shelf.get(number, (0, 0, 0))[2]:
            shelf[number] = (number, price, stock)
    if len(shelf) > MAX_GOODS:
        raise SightingRejected('invalid_market')
    return Market(market_id, at, tuple(shelf[number] for number in sorted(shelf)),
                  tuple(wanted[dug] for dug in sorted(wanted)) if mined and not odd else None)


def _moved(before: Sequence[tuple[int, int, int]], now: Sequence[tuple[int, int, int]]) -> bool:
    """Whether a good went, came, or its tonnes moved by over a quarter."""
    was, is_now = ({number: tonnes for number, _, tonnes in one} for one in (before, now))
    return was.keys() != is_now.keys() or any(
        abs(was[number] - is_now[number]) > MOVED * max(was[number], is_now[number]) for number in is_now)


def worth_writing(known: Market | None, said: Market) -> bool:
    """Whether what was seen now is worth a write over what is held."""
    if known is None:
        return True
    if said.at <= known.at:
        return False
    if said.at - known.at >= REFRESH or _moved(known.goods, said.goods):
        return True
    # A row from before migration 070 says nothing of what is wanted: the next quarter of an hour does.
    return known.wanted is not None and said.wanted is not None and _moved(known.wanted, said.wanted)


def place_of(row: Sequence[object]) -> Place | None:
    """The station by its newest docking, or None when nobody is sent there."""
    system_id64, name, kind, pads, distance = row
    if (kind or '').replace(' ', '').casefold() in _NOT_FOR_BUYING or _BUILDING_SITE.search(name):
        return None
    pads = json.loads(pads) if isinstance(pads, str) else pads
    largest = next((letter for size, letter in (('large', 'L'), ('medium', 'M'), ('small', 'S'))
                    if (pads or {}).get(size)), None)
    return Place(system_id64, name, _SPANSH_TYPES.get(kind, kind), largest, distance)


_READY_SQL = "SELECT to_regclass('v3_observe.market_seen') IS NOT NULL"
# The goods Haul keeps: what building sites ask for, and tritium, a carrier's
# fuel (spansh_delta/commodities.py).
_LIST_SQL = "SELECT symbol, commodity_id FROM v3_vocab.commodity WHERE active AND (construction OR symbol = 'tritium')"
_COLUMNS_SQL = """
    SELECT count(*) = 3 FROM pg_attribute WHERE attrelid = to_regclass('v3_observe.market_seen')
       AND attname = ANY(ARRAY['wanted', 'sell_prices', 'demand']) AND NOT attisdropped
"""
_MINED_SQL = "SELECT symbol, commodity_id FROM v3_vocab.commodity WHERE active AND symbol = ANY(%s::text[])"
_KNOWN_SQL = """
    SELECT market_id, market_at, goods, buy_prices, stock
    FROM v3_observe.market_seen WHERE market_id = ANY(%s::bigint[])
"""
_KNOWN_WANTED_SQL = """
    SELECT market_id, market_at, goods, buy_prices, stock, wanted, sell_prices, demand
    FROM v3_observe.market_seen WHERE market_id = ANY(%s::bigint[])
"""
# Each station's newest docking: one row by station_sighting_current_idx.
_PLACES_SQL = """
    SELECT asked.market_id, newest.system_id64, newest.station_name, newest.station_type, newest.landing_pads,
           newest.distance_ls
    FROM unnest(%s::bigint[]) AS asked(market_id)
    CROSS JOIN LATERAL (
        SELECT * FROM v3_observe.station_sighting AS one
        WHERE one.source = 'eddn' AND one.market_id = asked.market_id
        ORDER BY one.source_record_ts DESC, one.sighting_id DESC LIMIT 1) AS newest
"""
_WRITE = """
    INSERT INTO v3_observe.market_seen AS held
        (market_id, system_id64, market_at, station_name, station_type, largest_pad, distance_to_arrival_ls,
         goods, buy_prices, stock{names})
    VALUES (%s, %s, %s, %s, %s, %s, %s, %s::integer[], %s::integer[], %s::integer[]{places})
    ON CONFLICT (market_id) DO UPDATE
       SET system_id64 = EXCLUDED.system_id64, market_at = EXCLUDED.market_at, station_name = EXCLUDED.station_name,
           station_type = EXCLUDED.station_type, largest_pad = EXCLUDED.largest_pad,
           distance_to_arrival_ls = EXCLUDED.distance_to_arrival_ls, goods = EXCLUDED.goods,
           buy_prices = EXCLUDED.buy_prices, stock = EXCLUDED.stock{over}
     WHERE held.market_at < EXCLUDED.market_at
"""
_WRITE_SQL = _WRITE.format(names='', places='', over='')
_WRITE_WANTED_SQL = _WRITE.format(
    names=', wanted, sell_prices, demand', places=', %s::integer[], %s::integer[], %s::integer[]',
    over=', wanted = EXCLUDED.wanted, sell_prices = EXCLUDED.sell_prices, demand = EXCLUDED.demand')


def _lists(goods: Sequence[tuple[int, int, int]] | None) -> tuple[list[int] | None, ...]:
    return tuple(None if goods is None else [good[part] for good in goods] for part in range(3))


def _known(row: Sequence[Any]) -> Market:
    wanted = tuple(zip(*row[5:], strict=True)) if len(row) > 5 and row[5] is not None else None
    return Market(row[0], row[1], tuple(zip(*row[2:5], strict=True)), wanted)


class MarketSeen:
    def __init__(self, metrics: Metrics, *, max_event_age: timedelta = timedelta(days=1),
                 max_clock_skew: timedelta = timedelta(minutes=5), clock: Callable[[], float] = time.monotonic):
        self._metrics = metrics
        self._window = {'max_event_age': max_event_age, 'max_clock_skew': max_clock_skew}
        self._clock = clock
        # The goods to keep. None until the table and the site's list are there: no market is read before.
        self._numbers: dict[str, int] | None = None
        # The mined goods. None while the columns of migration 070 are not there.
        self._mined: dict[str, int] | None = None
        self._list_at = 0.0
        self._waiting: OrderedDict[int, Market] = OrderedDict()

    def offer(self, frame: Mapping[str, object], received_at: datetime) -> None:
        """Take one decoded message, if it is a market. Never raises."""
        try:
            if not is_market(frame):
                return
            if self._numbers is None:
                self._metrics.market('not_yet')
                return
            said = normalise_market(frame, self._numbers, received_at=received_at, mined=self._mined,
                                    **self._window)
        except Filtered as exc:
            self._metrics.market(exc.reason)
            return
        except Exception as exc:  # never let one message stop the loop
            log.debug('market rejected: %s', type(exc).__name__)
            self._metrics.market('rejected')
            return
        self._metrics.market('read')
        held = self._waiting.get(said.market_id)
        if held is not None and held.at >= said.at:
            return  # the same market from a second tool, or an older one sent late
        self._waiting.pop(said.market_id, None)
        self._waiting[said.market_id] = said
        while len(self._waiting) > MAX_WAITING:
            self._waiting.popitem(last=False)

    def record(self, conn, batch: Sequence[StationSighting]) -> None:
        """Never raises: the sightings of this batch are saved already."""
        try:
            rows, unknown = self._write(conn, list(self._waiting.values()))
        except Exception as exc:
            log.warning('saving what stations have in stock failed (%s)', type(exc).__name__)
            # What waits is tried again with the next batch, unless the database
            # refused a row of it: that one would hold the others up for ever.
            refused = str(getattr(exc, 'sqlstate', None) or '')[:2] in ('22', '23')
            self._metrics.markets_failed(dropped=refused)
            if refused:
                self._waiting.clear()
            return
        self._metrics.markets_saved(rows, unknown)
        self._waiting.clear()

    def _write(self, conn, waiting: Sequence[Market]) -> tuple[int | None, int]:
        """How many rows were written (None while the table is not there), and
        how many markets were of no station known."""
        with conn.transaction():
            again = LIST_SECONDS if self._mined else NO_COLUMNS_SECONDS
            if self._numbers is None or self._clock() - self._list_at >= again:
                if not conn.execute(_READY_SQL).fetchone()[0]:
                    self._numbers = None
                    return None, 0
                # An empty list would read every shelf as empty.
                self._numbers = dict(conn.execute(_LIST_SQL).fetchall()) or None
                self._mined = None
                columns = conn.execute(_COLUMNS_SQL).fetchone()[0]
                if columns:
                    mined = dict(conn.execute(_MINED_SQL, (list(MINED),)).fetchall())
                    # With one missing from the list it would read as not wanted.
                    self._mined = mined if len(mined) == len(MINED) else None
                self._list_at = self._clock()
                self._metrics.mined_kept(columns, self._mined is not None)
            if not waiting:
                return 0, 0
            markets = [one.market_id for one in waiting]
            known = {row[0]: _known(row) for row in conn.execute(
                _KNOWN_WANTED_SQL if self._mined else _KNOWN_SQL, (markets,)).fetchall()}
            news = [one for one in waiting if worth_writing(known.get(one.market_id), one)]
            places = {row[0]: place_of(row[1:]) for row in conn.execute(
                _PLACES_SQL, ([one.market_id for one in news],)).fetchall()} if news else {}
            rows = [(one, places[one.market_id]) for one in news if places.get(one.market_id) is not None]
            if rows:
                with conn.cursor() as cur:
                    cur.executemany(_WRITE_WANTED_SQL if self._mined else _WRITE_SQL, [
                        (one.market_id, at.system_id64, one.at, at.name, at.kind, at.largest_pad, at.distance_ls,
                         *_lists(one.goods), *(_lists(one.wanted) if self._mined else ())) for one, at in rows])
            return len(rows), len(news) - len(rows)
