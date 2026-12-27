"""What the ports of a system really are, as players last saw them in the game.

One look-up for one system, for the System page's Stations tab and for the card
of a finished port in Plan. Only what the game shows everybody: nothing here is
a member's own. Five places are read, each by an index that finds one system or
one station, and each with a limit on its rows:

* **the nightly galaxy file** (``stations`` and the tables beside it, by
  ``stations_system_idx`` and each table's own key): every fixed station, which
  economies it has, which is its main one and, for a few, its second, and its
  services. The file's figure for an economy is not kept (the importer says
  why), so from here an economy has **no share**;
* **the live feed** (``v3_observe.station_sighting``, by
  ``station_sighting_system_idx``): what the game told a player docking there:
  each economy with its share, the services and the pads. A row is written only
  when something changed, so its day is the day the port was first seen so.
  Before migration 052 no docking at a port with a share over 100% was kept; a
  row with no economies at all says that they were not read, not that there are
  none;
* **when each was last docked at** (``v3_observe.station_seen``, by
  ``station_seen_system_idx``; migration 055): so that figures nobody has seen
  change can say that they still stood yesterday; the planet a port on the
  ground stands on; who runs it. Nothing is said of these until it is there;
* **the markets** (haul/markets.py, by the indexes on a system: Spansh's nightly
  file, or what a player saw since): the goods construction sites ask for that it
  had in stock. A port with none of them has no row at all;
* **the system** (``v3_state.system_state`` by its key): population, security.

**Which reading counts.** The newer of the feed's and the file's. One exception:
where the file is newer and names the same economies with the same one in
front, the feed's figures stand, with their own day: they are the only figures there are,
and nothing says that they changed.

**Building sites.** In the game a site is a station too, named "Orbital
Construction Site: " and its name. ``building`` marks one, and nothing is taken
from it for the port that it becomes.

All SQL is parameterised; the galaxy schema's name is checked by
v3_schema.current_generation_schema.
"""
from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Optional

from edfinder_api import feed_news
from edfinder_api.haul import markets
from edfinder_api.haul.builds import COLONISATION_SHIP, CONSTRUCTION_SITE, OLD_SHIP_NAME, shown_site

# The busiest colonised systems have about a hundred sites; the feed writes a
# row for a port only when it changes.
MOST_STATIONS = 300
MOST_SIGHTINGS = 1000
# The construction goods: about 55. The tables cannot hold more for a station.
MOST_GOODS = 100

# The services that decide whether a port is any use to its builder, by the
# name the live feed (the game's journal) has for each. The nightly file's names
# are the ones on the right.
SERVICES = {
    "shipyard": "shipyard",
    "outfitting": "outfitting",
    "vistagenomics": "vista_genomics",
    "exploration": "universal_cartographics",
    "registeringcolonisation": "system_colonisation",
}
SERVICE_ORDER = tuple(SERVICES.values())

# The game's journal and the nightly file each spell some economies their own
# way; the answer has Plan's names.
_FEED_ECONOMIES = {"Agri": "Agriculture", "Service": "Contraband"}
_FILE_ECONOMIES = {"high_tech": "HighTech", "private_enterprise": "PrivateEnterprise", "service": "Contraband"}
NO_ECONOMY = "None"


@dataclass(frozen=True)
class Economy:
    name: str
    # 1.55 is 155%. None where only the nightly file names it.
    share: Optional[float]
    # 1 for the port's main economy, 2 for its second, and so on. None where
    # the file does not say: for most ports it marks only the main one.
    rank: Optional[int]


@dataclass(frozen=True)
class Good:
    symbol: str
    name: str
    stock_t: int


@dataclass(frozen=True)
class Reading:
    """What one of the two sources said of a station."""
    name: str
    kind: Optional[str]
    seen_at: Optional[datetime]
    # The strongest first.
    economies: tuple[Economy, ...]
    # None: not known. An empty one: it has none of them.
    services: Optional[tuple[str, ...]]
    # How many of each: small, medium, large. None: not known.
    pads: Optional[tuple[int, int, int]] = None
    # From the feed only: when somebody first docked at it as a port, when it
    # was first heard of at all, and whether it was a building site then.
    opened_at: Optional[datetime] = None
    began_at: Optional[datetime] = None
    began_as_site: bool = False


@dataclass
class Port:
    market_id: Optional[int]
    name: str
    kind: Optional[str]
    building: bool
    economies: tuple[Economy, ...] = ()
    # The day of the economies, and which source: "docking" or "nightly".
    economies_at: Optional[datetime] = None
    economies_from: Optional[str] = None
    services: Optional[tuple[str, ...]] = None
    pads: Optional[tuple[int, int, int]] = None
    largest_pad: Optional[str] = None
    # From the feed: when somebody last docked there (or, where nobody is known
    # to have, came near), the planet of one on the ground, by its whole name, who runs it, and whether the game called it damaged.
    docked_at: Optional[datetime] = None
    planet: Optional[str] = None
    run_by: Optional[str] = None
    damaged: bool = False
    # When somebody first docked at it finished, for a port the feed knew as a
    # building site before.
    finished_at: Optional[datetime] = None
    # The newest time anything was reported of it.
    last_seen_at: Optional[datetime] = None
    goods: list[Good] = field(default_factory=list)
    market_at: Optional[datetime] = None
    # A player looked since the night's file.
    market_live: bool = False


@dataclass(frozen=True)
class SystemPorts:
    population: Optional[int]
    security: Optional[str]
    state_at: Optional[datetime]
    # How many goods construction sites ask for, for "11 of 55". 0: not known.
    building_goods: int
    ports: list[Port]


def is_site(name: str, kind: Optional[str]) -> bool:
    """Whether the station is a building site, or the ship a system's first
    port is built from, by its kind or by the name the game gives one."""
    folded = (kind or "").replace("_", "").replace(" ", "").casefold()
    text = name.strip()
    return ("constructiondepot" in folded or text.startswith(COLONISATION_SHIP)
            or text.casefold() == OLD_SHIP_NAME.casefold() or CONSTRUCTION_SITE.match(text) is not None)


def is_megaship(kind: Optional[str]) -> bool:
    return "megaship" in (kind or "").replace("_", "").replace(" ", "").casefold()


def feed_reading(row: Mapping[str, Any]) -> Reading:
    shares: dict[str, float] = {}
    for item in _json(row["economies"]) or []:
        name = _FEED_ECONOMIES.get(item["name"], item["name"])
        if name != NO_ECONOMY:
            # Named twice where one is both the port's first and its second: 0.8 and 0.2.
            shares[name] = round(shares.get(name, 0.0) + float(item["proportion"]), 4)
    # The strongest first; level ones by name, as nothing says which leads.
    economies = [Economy(name, shares[name], rank) for rank, name in enumerate(
        sorted(shares, key=lambda name: (-shares[name], name)), start=1)]
    offered = {SERVICES[token.casefold()] for token in row["services"] if token.casefold() in SERVICES}
    pads = _json(row["landing_pads"])
    return Reading(row["station_name"], row["station_type"], row["source_record_ts"], tuple(economies),
                   tuple(one for one in SERVICE_ORDER if one in offered),
                   None if pads is None else (int(pads["small"]), int(pads["medium"]), int(pads["large"])),
                   row.get("opened_at"), row.get("began_at"), bool(row.get("began_as_site")))


def file_reading(station: Mapping[str, Any], economies: Sequence[Mapping[str, Any]],
                 services: Sequence[str]) -> Reading:
    named = sorted((row for row in economies if row["public_code"] != "none"),
                   key=lambda row: (not row["is_primary"], not row["is_secondary"], row["public_code"]))
    return Reading(station["name"], station["station_type"], station["source_updated_at"],
                   tuple(Economy(_file_economy(row["public_code"]), None,
                                 1 if row["is_primary"] else 2 if row["is_secondary"] else None) for row in named),
                   tuple(one for one in SERVICE_ORDER if one in services) if station["services_complete"] else None)


def _file_economy(code: str) -> str:
    return _FILE_ECONOMIES.get(code) or code[:1].upper() + code[1:]


def _same_order(feed: Reading, file: Reading) -> bool:
    """Whether the file names the feed's economies, with the same ones in front
    as far as it says. Level economies may stand either way round in it."""
    shares = {one.name: one.share for one in feed.economies}
    return (sorted(shares) == sorted(one.name for one in file.economies)
            and all(shares[one.name] == feed.economies[one.rank - 1].share
                    for one in file.economies if one.rank is not None))


def _newer(one: Optional[datetime], other: Optional[datetime]) -> bool:
    """Whether ``one`` is later; a time that is not known never is."""
    return one is not None and (other is None or one > other)


def port_of(market_id: Optional[int], feed: Optional[Reading], file: Optional[Reading]) -> Port:
    """One port from what the two sources say of it; at least one does."""
    found = [one for one in (feed, file) if one is not None]
    # The feed's where the two are level.
    if len(found) == 2 and _newer(found[1].seen_at, found[0].seen_at):
        found.reverse()
    newest = found[0]
    building = is_site(newest.name, newest.kind)
    # What was said of the building site is not true of the port.
    found = [one for one in found if is_site(one.name, one.kind) == building]
    port = Port(market_id, newest.name, newest.kind, building, last_seen_at=newest.seen_at)
    if feed is not None and not building and feed.began_as_site:
        port.finished_at = feed.opened_at
    port.services = next((one.services for one in found if one.services is not None), None)
    port.pads = next((one.pads for one in found if one.pads is not None), None)
    figures = next((one for one in found if one.economies), None)
    if figures is file and feed in found and feed is not None and file is not None and _same_order(feed, file):
        figures = feed
    if figures is not None:
        port.economies, port.economies_at = figures.economies, figures.seen_at
        port.economies_from = "docking" if figures is feed else "nightly"
    return port


STATIONS_SQL = """
SELECT station.station_pk, station.market_id, station.name, kind.public_code AS station_type,
       station.services_complete, station.source_updated_at
  FROM {schema}.stations station
  LEFT JOIN v3_vocab.station_type kind USING (station_type_id)
 WHERE station.system_id64 = $1 AND NOT station.is_fleet_carrier AND station.lifecycle_state = 'ACTIVE'
 ORDER BY station.station_pk
 LIMIT {limit}
"""

ECONOMIES_SQL = """
SELECT held.station_pk, economy.public_code, held.is_primary, held.is_secondary
  FROM {schema}.station_economy_current held
  JOIN v3_vocab.economy economy USING (economy_id)
 WHERE held.station_pk = ANY($1::bigint[])
"""

SERVICES_SQL = """
SELECT held.station_pk, service.public_code
  FROM {schema}.station_service_current held
  JOIN v3_vocab.station_service service USING (station_service_id)
 WHERE held.station_pk = ANY($1::bigint[]) AND service.public_code = ANY($2::text[])
"""

# Each port's own newest row, by station_sighting_current_idx, so that one port
# with thousands of rows cannot hide the others: the ports the nightly file has
# here ($2), and those the system's newest rows name. And when it was first
# docked at as a port, with whether it was a building site under that number.
SIGHTINGS_SQL = f"""
WITH told AS (
    SELECT unnest($2::bigint[]) AS market_id
     UNION
    SELECT newest.market_id
      FROM (SELECT seen.market_id
              FROM v3_observe.station_sighting seen
             WHERE seen.system_id64 = $1 AND seen.source = 'eddn'
             ORDER BY seen.source_record_ts DESC
             LIMIT {MOST_SIGHTINGS}) AS newest
)
SELECT told.market_id, port.station_name, port.station_type, port.economies, port.services, port.landing_pads,
       port.source_record_ts, opened.seen_at AS opened_at, began.building AS began_as_site,
       began.seen_at AS began_at
  FROM told
 CROSS JOIN LATERAL (
       SELECT * FROM v3_observe.station_sighting seen
        WHERE seen.source = 'eddn' AND seen.market_id = told.market_id
        ORDER BY seen.source_record_ts DESC, seen.sighting_id DESC
        LIMIT 1) port
 CROSS JOIN LATERAL (
       SELECT seen.source_record_ts AS seen_at, {feed_news.building_sql('seen')} AS building
         FROM v3_observe.station_sighting seen
        WHERE seen.source = 'eddn' AND seen.market_id = told.market_id
        ORDER BY seen.source_record_ts, seen.sighting_id
        LIMIT 1) began
  LEFT JOIN LATERAL (
       SELECT seen.source_record_ts AS seen_at
         FROM v3_observe.station_sighting seen
        WHERE seen.source = 'eddn' AND seen.market_id = told.market_id
          AND NOT {feed_news.building_sql('seen')}
        ORDER BY seen.source_record_ts, seen.sighting_id
        LIMIT 1) opened ON true
 WHERE port.system_id64 = $1
   AND told.market_id <> ALL('{{{",".join(map(str, feed_news.NOT_A_STATION))}}}'::bigint[])
 ORDER BY told.market_id
 LIMIT {MOST_STATIONS}
"""

LAST_DOCKED_SQL = f"""
SELECT market_id, last_seen_at, planet, faction, station_state
  FROM v3_observe.station_seen
 WHERE system_id64 = $1
 ORDER BY market_id
 LIMIT {MOST_STATIONS}
"""



def markets_sql(live: bool) -> str:
    """What the system's stations have in stock. ``live``: migration 061 is there."""
    return f"""
WITH near AS (
    SELECT $1::bigint AS system_id64
), wanted AS (
    SELECT commodity_id, symbol, display_name
      FROM v3_vocab.commodity WHERE construction  -- not a carrier's fuel, which is kept beside them
){markets.sql(live, "wanted.symbol", "wanted.display_name")}
SELECT market_id, station_name, station_type, largest_pad, market_updated_at, symbol, display_name, supply, live
  FROM market
 ORDER BY market_id, supply DESC, symbol
 LIMIT {MOST_STATIONS * MOST_GOODS}
"""

STATE_SQL = """
SELECT population, security, system_updated_at FROM v3_state.system_state WHERE system_id64 = $1
"""

BUILDING_GOODS_SQL = "SELECT count(*) FROM v3_vocab.commodity WHERE construction AND active"

READY_SQL = """
SELECT to_regclass('v3_observe.station_sighting') IS NOT NULL AS feed,
       to_regclass('v3_state.haul_market') IS NOT NULL
           AND to_regclass('v3_state.haul_market_station') IS NOT NULL AS markets,
       to_regclass('v3_state.system_state') IS NOT NULL AS state,
       to_regclass('v3_observe.station_seen') IS NOT NULL AS docked
"""


async def load(conn: Any, system_id64: int, galaxy_schema: Optional[str]) -> SystemPorts:
    """The system's ports, by name; what is not in this database is left out."""
    there = await conn.fetchrow(READY_SQL)
    files: dict[int, Reading] = {}
    unnumbered: list[Reading] = []
    if galaxy_schema:
        stations = await conn.fetch(STATIONS_SQL.format(schema=galaxy_schema, limit=MOST_STATIONS), system_id64)
        keys = [row["station_pk"] for row in stations]
        economies: dict[int, list[Mapping[str, Any]]] = {}
        services: dict[int, list[str]] = {}
        if keys:
            for row in await conn.fetch(ECONOMIES_SQL.format(schema=galaxy_schema), keys):
                economies.setdefault(row["station_pk"], []).append(row)
            for row in await conn.fetch(SERVICES_SQL.format(schema=galaxy_schema), keys, list(SERVICE_ORDER)):
                services.setdefault(row["station_pk"], []).append(row["public_code"])
        for row in stations:
            reading = file_reading(row, economies.get(row["station_pk"], []), services.get(row["station_pk"], []))
            if row["market_id"] is None:
                unnumbered.append(reading)
            else:
                files[int(row["market_id"])] = reading
    feeds = {} if not there["feed"] else {
        int(row["market_id"]): feed_reading(row)
        for row in await conn.fetch(SIGHTINGS_SQL, system_id64, list(files))}
    ports = {number: port_of(number, feeds.get(number), files.get(number))
             for number in sorted(files.keys() | {number for number, one in feeds.items() if not _moves(one)})}
    if there["markets"]:
        with_markets(ports, await conn.fetch(markets_sql(await markets.ready(conn)), system_id64))
    state = await conn.fetchrow(STATE_SQL, system_id64) if there["state"] else None
    if there["docked"]:
        with_last_dockings(ports, await conn.fetch(LAST_DOCKED_SQL, system_id64))
    finished_in_orbit(ports, feeds)
    listed = [*ports.values(), *(port_of(None, None, reading) for reading in unnumbered)]
    return SystemPorts(
        None if state is None else int(state["population"]), None if state is None else state["security"],
        None if state is None else state["system_updated_at"],
        int(await conn.fetchval(BUILDING_GOODS_SQL)) if there["markets"] else 0,
        still_there(listed))


def _moves(reading: Reading) -> bool:
    """A megaship goes from system to system, and the feed keeps where it was.
    One the file has here is listed; one only the feed had here is not."""
    return is_megaship(reading.kind)


def with_last_dockings(ports: Mapping[int, Port], rows: Sequence[Mapping[str, Any]]) -> None:
    for row in rows:
        port = ports.get(int(row["market_id"]))
        if port is None:
            continue
        port.docked_at, port.planet, port.run_by = row["last_seen_at"], row["planet"], row["faction"]
        port.damaged = "damaged" in (row["station_state"] or "").casefold()
        if _newer(port.docked_at, port.last_seen_at):
            port.last_seen_at = port.docked_at


def with_markets(ports: dict[int, Port], rows: Sequence[Mapping[str, Any]]) -> None:
    """Each port's stock, the most first. A station only the markets know is
    a port too."""
    for row in rows:
        number = int(row["market_id"])
        port = ports.get(number)
        if port is None:
            port = ports[number] = Port(number, row["station_name"], row["station_type"],
                                        is_site(row["station_name"], row["station_type"]))
        port.largest_pad, port.market_at, port.market_live = row["largest_pad"], row["market_updated_at"], row["live"]
        if _newer(port.market_at, port.last_seen_at):
            port.last_seen_at = port.market_at
        port.goods.append(Good(row["symbol"], row["display_name"], int(row["supply"])))


def finished_in_orbit(ports: Mapping[int, Port], feeds: Mapping[int, Reading]) -> None:
    """A port in orbit has another market number than its building site had, and
    its name. It was finished when it was first docked at, if the feed knew the
    site before that."""
    sites = {_plain(ports[number]): one.began_at for number, one in feeds.items()
             if number in ports and ports[number].building}
    for number, port in ports.items():
        opened = feeds[number].opened_at if number in feeds else None
        began = sites.get(_plain(port))
        if not port.building and port.finished_at is None and opened and began and began < opened:
            port.finished_at = opened


def still_there(ports: Sequence[Port]) -> list[Port]:
    """By name, without the building sites of ports that are finished: where
    the port has another market number than its site had, both are kept. A ship
    from before the game gave them names has none of its port's, but nothing
    else can be built before its port is finished: once any port stands, it is
    gone."""
    finished = {_plain(port) for port in ports if not port.building}
    if any(not port.building and not is_megaship(port.kind) for port in ports):
        finished.add(OLD_SHIP_NAME.casefold())
    return sorted((port for port in ports if not (port.building and _plain(port) in finished)),
                  key=lambda port: (_plain(port), port.market_id or 0))


def shown_name(name: str) -> str:
    """The name without what the game puts before a building site's."""
    return shown_site(name, None)[0] or name


def _plain(port: Port) -> str:
    return " ".join(shown_name(port.name).split()).casefold()


def _json(value: Any) -> Any:
    return json.loads(value) if isinstance(value, str) else value
