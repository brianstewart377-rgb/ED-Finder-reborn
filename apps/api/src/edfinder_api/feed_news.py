"""News from the live feed, before the nightly file has it: a system being
claimed.

The EDDN listener (apps/eddn_v3) keeps a row for a station each time something
about it changes (``v3_observe.station_sighting``). The ship a system is
claimed with is a station there, and so is each building site, so the first
player to dock at one is the news. What is read here is only that: who docked,
or who is building, is not known and not asked.

One question, asked once for a page (``taken``): which of its systems had a
claim's ship, a building site or a port docked at in the last
``claim_rule.CLAIM_RECENT_DAYS`` days. It goes by
``station_sighting_system_idx`` and reads the newest row of each system. Where
the listener's table is not there yet, it says nothing.

Find's "Only what I can claim now" asks the same of each system as it comes to
it (``not_taken_sql``), so that it lists none of them.

What the feed says of a member's own builds is in haul/standing.py, and of the
ports of one system in ports_seen.py. All SQL is parameterised.
"""
from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final

from edfinder_api.claim_rule import CLAIM_RECENT_DAYS

# Not a station's: the game gives these market numbers to the ships it puts up
# for a mission or a rescue, wherever that is. The listener leaves them out
# since 23 December 2026; its older rows stay.
NOT_A_STATION: Final[tuple[int, ...]] = (127_000_000, 127_000_256, 127_000_512)

READY_SQL: Final[str] = "SELECT to_regclass('v3_observe.station_sighting') IS NOT NULL"


def ship_sql(row: str) -> str:
    """Whether a row is the ship's a system is claimed with. It comes with the
    claim, and goes once the first port is finished."""
    return (f"(starts_with({row}.station_name, '$EXT_PANEL_ColonisationShip') "
            f"OR lower({row}.station_name) = 'system colonisation ship')")


def building_sql(row: str) -> str:
    """Whether a row is a building site's, or the ship's a system is claimed
    with: as ``ports_seen.is_site`` has it."""
    return (f"(coalesce({row}.station_type, '') ILIKE '%ConstructionDepot%' OR {ship_sql(row)} "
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


async def taken(conn: Any, systems: Sequence[int]) -> dict[int, Taken]:
    """The systems where somebody docked at a station lately, and when."""
    if not systems or not await conn.fetchval(READY_SQL):
        return {}
    return {int(row["id64"]): Taken(row["seen_at"], row["building"])
            for row in await conn.fetch(TAKEN_SQL, list(systems))}
