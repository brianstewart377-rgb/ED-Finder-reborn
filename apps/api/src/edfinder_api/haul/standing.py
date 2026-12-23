"""Building sites whose port is standing: finished, though the member has not
been back.

The game says a site is finished only to a player who is docked there at the
time, so a build that a friend finished, or that finished after the member's
last load, stayed in Haul for good. But everybody who docks at the finished
port says that it is there: by name in the nightly galaxy file and in the live
feed.

A site counts as finished when a station that is no building site stands in its
system, was seen there **after** the member last read the site's list, and is
the site's own port: by the market number where the port kept it (one on the
surface does), or by its name, which both have (one in orbit gets a new number).
A name that two sites or two stations of the system have proves nothing, and
neither does a station still called exactly what the site is ("System
Colonisation Ship", as the game once called them all). The page follows the same rule for the port of a plan's step (``portOfStep`` in
apps/web/src/lib/features/ports/ports.ts).

An installation is no station, so nothing is seen of one: it stays as before
until the member docks there, and Haul marks it as old after a fortnight.

Two look-ups, each by the index that finds a system's stations, for the systems
the member still has something open in. All SQL is parameterised; the galaxy
schema's name is checked by v3_schema.current_generation_schema.
"""
from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from datetime import datetime
from typing import Any, Optional

from edfinder_api.ports_seen import is_site, shown_name

# The systems looked at, those read last first. A member builds in a few.
MOST_SYSTEMS = 50
# A system has a hundred stations at the very most.
MOST_STATIONS = 5_000

FILE_SQL = """
SELECT station.system_id64, station.market_id, station.name, kind.public_code AS station_type,
       station.source_updated_at AS seen_at
  FROM {schema}.stations station
  LEFT JOIN v3_vocab.station_type kind USING (station_type_id)
 WHERE station.system_id64 = ANY($1::bigint[]) AND NOT station.is_fleet_carrier
   AND station.lifecycle_state = 'ACTIVE' AND station.source_updated_at > $2
 LIMIT $3
"""

# A row is written when something at the port changed. The first one is the
# first docking there since: the nearest there is to the day it was finished.
FEED_SQL = """
SELECT system_id64, market_id, station_name AS name, station_type, min(source_record_ts) AS seen_at
  FROM v3_observe.station_sighting
 WHERE system_id64 = ANY($1::bigint[]) AND source_record_ts > $2 AND source = 'eddn'
 GROUP BY system_id64, market_id, station_name, station_type
 LIMIT $3
"""


def plain(name: Optional[str]) -> str:
    """A name to compare by: as shown, without case or extra spaces."""
    return " ".join(shown_name(name or "").split()).casefold()


def matched(open_sites: Iterable[Mapping[str, Any]], every_site: Iterable[Mapping[str, Any]],
            stations: Iterable[Mapping[str, Any]]) -> dict[int, datetime]:
    """When each of the open sites was seen finished, by market number, for the
    ones that were."""
    here: dict[int, list[Mapping[str, Any]]] = {}
    for station in stations:
        if not is_site(station["name"], station["station_type"]):
            here.setdefault(int(station["system_id64"]), []).append(station)
    # How many of the member's sites in the system have the name.
    names = Counter((site["system_id64"], plain(site["site_name"])) for site in every_site)
    found: dict[int, datetime] = {}
    for site in open_sites:
        raw = (site["site_name"] or "").strip()
        ports = [port for port in here.get(site["system_id64"], []) if port["name"].strip() != raw]
        own = [port for port in ports if port["market_id"] == site["market_id"]]
        name = plain(site["site_name"])
        if not own and name and names[(site["system_id64"], name)] == 1:
            own = [port for port in ports if plain(port["name"]) == name]
            # The file and the feed may each name the one port.
            if len({port["market_id"] for port in own}) > 1:
                continue
            # One that stood there while the member's own list was unfinished
            # is another station of the name.
            if any(port["seen_at"] is not None and port["seen_at"] <= site["read_at"] for port in own):
                continue
        seen = [port["seen_at"] for port in own if port["seen_at"] is not None and port["seen_at"] > site["read_at"]]
        if seen:
            # The file has only the last time it was seen; the feed the first.
            found[site["market_id"]] = min(seen)
    return found


async def finished(conn: Any, galaxy_schema: Optional[str],
                   readings: Sequence[Mapping[str, Any]]) -> dict[int, datetime]:
    """When each site the game has not called finished was seen standing as a
    port, by market number, for the ones that were. ``readings`` are the newest
    of each of the member's sites."""
    open_sites = sorted((row for row in readings if not row["complete"] and not row["failed"]
                         and row["system_id64"] is not None), key=lambda row: row["read_at"], reverse=True)
    systems = list(dict.fromkeys(row["system_id64"] for row in open_sites))[:MOST_SYSTEMS]
    if not systems:
        return {}
    oldest = min(row["read_at"] for row in open_sites)
    stations: list[Mapping[str, Any]] = []
    if galaxy_schema:
        stations += await conn.fetch(FILE_SQL.format(schema=galaxy_schema), systems, oldest, MOST_STATIONS)
    if await conn.fetchval("SELECT to_regclass('v3_observe.station_sighting') IS NOT NULL"):
        stations += await conn.fetch(FEED_SQL, systems, oldest, MOST_STATIONS)
    return matched(open_sites, readings, stations)
