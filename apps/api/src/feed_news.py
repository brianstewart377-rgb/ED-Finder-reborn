"""News from the live feed, before the nightly file has it: a system being
claimed, and a build that is finished.

The EDDN listener (apps/eddn_v3) keeps a row for a station each time something
about it changes (``v3_observe.station_sighting``). The ship a system is
claimed with is a station there, and so is each building site, so the first
player to dock at one is the news. What is read here is only that: who docked,
or who is building, is not known and not asked.

Two questions, each asked once for a page, each by
``station_sighting_system_idx`` with a limit on the rows for each system:

* ``taken``: the systems asked about where a claim's ship, a building site or
  a port was seen in the last ``claim_rule.CLAIM_RECENT_DAYS`` days. Find's
  "Only what I can claim now" asks the same of each system as it comes to it
  (``not_taken_sql``), so that it lists none of them;
* ``finished``: the member's building sites that somebody has since docked at
  as a finished port. A site on the ground, and a system's first port, keep
  their market number; one in orbit gets a new one and keeps its name.

Where the listener's table is not there yet, both say nothing. All SQL is
parameterised.
"""
from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final, Optional

from edfinder_api.claim_rule import CLAIM_RECENT_DAYS

# Not a station's: the game gives these market numbers to the ships it puts up
# for a mission or a rescue, wherever that is. The listener leaves them out
# since 23 December 2026; its older rows stay.
NOT_A_STATION: Final[tuple[int, ...]] = (127_000_000, 127_000_256, 127_000_512)
# The most rows read of one of the member's systems.
MOST_ROWS: Final[int] = 1000
# The most systems asked about for one member.
MOST_SYSTEMS: Final[int] = 200

READY_SQL: Final[str] = "SELECT to_regclass('v3_observe.station_sighting') IS NOT NULL"


def building_sql(row: str) -> str:
    """Whether a row is a building site's, or the ship's a system is claimed
    with: as ``ports_seen.is_site`` has it."""
    return (f"(coalesce({row}.station_type, '') ILIKE '%ConstructionDepot%' "
            f"OR starts_with({row}.station_name, '$EXT_PANEL_ColonisationShip') "
            f"OR {row}.station_name ~ '^\\w+ Construction Site: ')")


def station_sql(row: str) -> str:
    """Whether a row is about something that stays where it is. A megaship
    goes on, and the feed keeps where it was."""
    return (f"{row}.source = 'eddn' AND {row}.market_id <> ALL('{{{','.join(map(str, NOT_A_STATION))}}}'::bigint[]) "
            f"AND coalesce({row}.station_type, '') <> 'MegaShip'")


@dataclass(frozen=True)
class Taken:
    seen_at: datetime
    # The ship or a building site; False for a port that is finished.
    building: bool


def _newest_sql(columns: str, system_id_sql: str) -> str:
    """The newest sighting that says a system is taken; no row where none does."""
    return f"""SELECT {columns}
         FROM v3_observe.station_sighting seen
        WHERE seen.system_id64 = {system_id_sql}
          AND seen.source_record_ts >= now() - interval '{CLAIM_RECENT_DAYS} days'
          AND {station_sql('seen')}
        ORDER BY seen.source_record_ts DESC
        LIMIT 1"""


TAKEN_SQL: Final[str] = f"""
SELECT asked.id64, newest.seen_at, newest.building
  FROM unnest($1::bigint[]) AS asked(id64)
 CROSS JOIN LATERAL (
       {_newest_sql(f"seen.source_record_ts AS seen_at, {building_sql('seen')} AS building", "asked.id64")}) newest
"""


def not_taken_sql(system_id_sql: str) -> str:
    """That ``taken`` would not name a system: for a statement that comes to
    one system at a time. Written as a value and not as NOT EXISTS, which
    PostgreSQL may turn into a read of every station's rows."""
    return f"({_newest_sql('true', system_id_sql)}) IS NULL"

FINISHED_SQL: Final[str] = f"""
SELECT asked.id64, port.market_id, port.station_name, min(port.source_record_ts) AS seen_at
  FROM unnest($1::bigint[], $2::timestamptz[]) AS asked(id64, since)
 CROSS JOIN LATERAL (
       SELECT seen.market_id, seen.station_name, seen.source_record_ts
         FROM v3_observe.station_sighting seen
        WHERE seen.system_id64 = asked.id64
          AND seen.source_record_ts > asked.since
          AND {station_sql('seen')}
          AND NOT {building_sql('seen')}
        ORDER BY seen.source_record_ts DESC
        LIMIT {MOST_ROWS}) port
 GROUP BY asked.id64, port.market_id, port.station_name
"""


async def taken(conn: Any, systems: Sequence[int]) -> dict[int, Taken]:
    """The systems where somebody docked at a station lately, and when."""
    if not systems or not await conn.fetchval(READY_SQL):
        return {}
    return {int(row["id64"]): Taken(row["seen_at"], row["building"])
            for row in await conn.fetch(TAKEN_SQL, list(systems))}


def _plain(name: Optional[str]) -> str:
    return " ".join((name or "").split()).casefold()


def which_are_finished(sites: Iterable[Any], ports: Iterable[Any]) -> dict[int, datetime]:
    """By the site's market number: when its port was first docked at. ``sites``
    are builds.Site, ``ports`` the rows of FINISHED_SQL. Two ports of one name
    are nobody's: a wrong port would be worse than none."""
    numbers: dict[tuple[int, int], datetime] = {}
    names: dict[tuple[int, str], dict[int, datetime]] = {}
    for row in ports:
        system, market, seen = int(row["id64"]), int(row["market_id"]), row["seen_at"]
        numbers[system, market] = min(seen, numbers.get((system, market), seen))
        named = names.setdefault((system, _plain(row["station_name"])), {})
        named[market] = min(seen, named.get(market, seen))
    found = {}
    for site in sites:
        same = numbers.get((site.system_id64, site.market_id))
        named = names.get((site.system_id64, _plain(site.site_name)), {}) if site.site_name else {}
        when = same or (next(iter(named.values())) if len(named) == 1 else None)
        # What was seen before the member's own last look at the site is not
        # its port: another station of the same name.
        if when is not None and when > site.read_at:
            found[site.market_id] = when
    return found


async def finished(conn: Any, sites: Sequence[Any]) -> dict[int, datetime]:
    """Which of the member's sites still being built, as far as their own
    game has said, somebody has since docked at as a finished port."""
    since: dict[int, datetime] = {}
    waiting = [site for site in sites if site.state == "building" and site.system_id64 is not None]
    for site in waiting:
        since[site.system_id64] = min(site.read_at, since.get(site.system_id64, site.read_at))
    # The systems looked at last, where there are more than are asked about.
    asked = sorted(since, key=lambda one: since[one], reverse=True)[:MOST_SYSTEMS]
    if not asked or not await conn.fetchval(READY_SQL):
        return {}
    return which_are_finished(waiting, await conn.fetch(FINISHED_SQL, asked, [since[one] for one in asked]))
