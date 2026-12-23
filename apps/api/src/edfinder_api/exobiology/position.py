"""Which system each of a member's commanders is in, for a member who has
ticked "Tell ED-Finder which system I'm in" in the EDMC plugin's settings.

One row for each commander, the latest system and its time, nothing older
(``v3_private.commander_position``, migration 043). Every statement here names
the member whose row it is, so nobody can read another member's.

Until migration 043 has been applied the table is missing; ``ready`` says so,
and the site works as it did without it, so the build and the migration can
come in either order.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any
import uuid

TABLE = "v3_private.commander_position"


async def ready(conn: Any) -> bool:
    """Whether migration 043 has made the table."""
    return bool(await conn.fetchval("SELECT to_regclass($1) IS NOT NULL", TABLE))


async def keep(conn: Any, account_id: uuid.UUID, journal_fid: str, system_id64: int, seen_at: datetime) -> bool:
    """Put the commander in this system, in place of any older one. False,
    and nothing changed, when a newer one is already kept."""
    return bool(await conn.fetchval(
        """
        INSERT INTO v3_private.commander_position AS kept (owner_account_id, journal_fid, system_id64, seen_at)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (owner_account_id, journal_fid) DO UPDATE
           SET system_id64 = excluded.system_id64, seen_at = excluded.seen_at
         WHERE kept.seen_at <= excluded.seen_at
        RETURNING true
        """,
        account_id, journal_fid, system_id64, seen_at))


async def forget(conn: Any, account_id: uuid.UUID) -> int:
    """Forget where all of the member's commanders are. How many rows went."""
    return int(await conn.fetchval(
        """
        WITH gone AS (DELETE FROM v3_private.commander_position WHERE owner_account_id = $1 RETURNING 1)
        SELECT count(*) FROM gone
        """,
        account_id))
