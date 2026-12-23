"""The builds a member has removed from their Haul list.

Haul lists a construction site until the game's own list for it says it is
finished or has failed. The game writes nothing when a site is demolished, so
a site put down by mistake and demolished would stay in the list for good, at
its last reading. A member can remove such a build themselves (the owner's
decision, 19 December 2026; migration 041).

A removed build is left out until the game writes a list for it after the
removal. Its readings are kept: "send past journals" sends only lists older
than the removal, so it stays out. A list written after it (the member has
docked there again, so the site still stands) brings it back without anything
to undo, even when that list says the same as the last one and so is not kept
as a new reading: ``put_back`` forgets the removal then.

The same table keeps the fleet carriers a member no longer has
(``carrier.give_up``): a carrier's number is a market number too, and no
construction site has one of those.

A build from before migration 041 has no table to look in: nothing is removed
then, and removing says the site is not ready.
"""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Mapping, Optional, Sequence

TABLE = "v3_private.haul_build_removed"


async def ready(conn: Any) -> bool:
    """Whether migration 041 has been applied."""
    return bool(await conn.fetchval("SELECT to_regclass($1) IS NOT NULL", TABLE))


async def removed(conn: Any, account_id: uuid.UUID) -> dict[int, datetime]:
    """When the member removed each build, by market number. Empty before
    migration 041."""
    if not await ready(conn):
        return {}
    return {int(row["market_id"]): row["removed_at"] for row in await conn.fetch(
        "SELECT market_id, removed_at FROM v3_private.haul_build_removed WHERE owner_account_id = $1",
        account_id)}


def still_listed(readings: Sequence[Mapping[str, Any]], gone: Mapping[int, datetime]) -> list[Mapping[str, Any]]:
    """The sites' newest readings, without the ones the member removed and has
    not been read at since."""
    return [row for row in readings
            if row["market_id"] not in gone or row["read_at"] > gone[row["market_id"]]]


async def remove(conn: Any, account_id: uuid.UUID, market_id: int, now: datetime) -> Optional[datetime]:
    """Remove one of the member's builds from their list, and say as of when;
    None when the member has no reading of that site. The time kept is never
    earlier than the site's newest reading, so a reading whose time is a
    little ahead of the site's own clock does not bring the build straight
    back."""
    return await conn.fetchval(
        """
        INSERT INTO v3_private.haul_build_removed AS gone (owner_account_id, market_id, removed_at)
        SELECT $1, $2, greatest($3::timestamptz, max(read_at))
          FROM v3_private.haul_site_reading
         WHERE owner_account_id = $1 AND market_id = $2
        HAVING count(*) > 0
        ON CONFLICT (owner_account_id, market_id) DO UPDATE
           SET removed_at = greatest(gone.removed_at, excluded.removed_at)
        RETURNING removed_at
        """,
        account_id, market_id, now)


async def put_back(conn: Any, account_id: uuid.UUID, market_id: int, read_at: datetime) -> bool:
    """Forget the member's removal of a build the game has written a list for
    since: they docked there again, so the site still stands. A list the game
    writes again every few seconds says the same as the reading before it and
    is not kept, so the removal itself has to go."""
    return bool(await conn.fetchval(
        """
        DELETE FROM v3_private.haul_build_removed
         WHERE owner_account_id = $1 AND market_id = $2 AND removed_at < $3
        RETURNING true
        """,
        account_id, market_id, read_at))
