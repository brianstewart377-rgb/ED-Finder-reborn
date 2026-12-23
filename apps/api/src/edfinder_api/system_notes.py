"""A member's own notes and bookmarks on systems.

One row for each system they have bookmarked or written about
(``v3_private.system_note``, migration 045); a system that is neither has no
row. Every statement here names the member whose row it is, so nobody can read
or change another member's.

Two tabs or two devices may have the same note open. A note is saved together
with the text it was changed from, and only when that is still the text kept:
otherwise nothing is written and the caller is given what is there now. The
bookmark is apart from this: switching it never gets in a note's way.

Until migration 045 has been applied the table is missing; ``ready`` says so,
and the site works as it did without it, so the build and the migration can
come in either order.
"""
from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from typing import Any, NamedTuple, Optional
import uuid

TABLE = "v3_private.system_note"
# The longest note, in characters: the table's own limit.
MAX_NOTE = 4000
# The most systems a member can have here. The list is sent whole, so that it
# can be searched and marked on every page without asking again.
MAX_SYSTEMS = 2000


class Kept(NamedTuple):
    system_id64: int
    bookmarked: bool
    note: str
    changed_at: datetime


class NoRoom(Exception):
    """The member has as many systems here as there may be."""


async def ready(conn: Any) -> bool:
    """Whether migration 045 has made the table."""
    return bool(await conn.fetchval("SELECT to_regclass($1) IS NOT NULL", TABLE))


async def load(conn: Any, account_id: uuid.UUID) -> list[Kept]:
    """All of the member's, the last changed first."""
    return [Kept(**row) for row in await conn.fetch(
        """
        SELECT system_id64, bookmarked, note, changed_at
          FROM v3_private.system_note
         WHERE owner_account_id = $1
         ORDER BY changed_at DESC, system_id64
        """,
        account_id)]


async def _one_at_a_time(conn: Any, account_id: uuid.UUID) -> None:
    """The member's own changes wait for each other until the transaction ends."""
    await conn.execute("SELECT pg_advisory_xact_lock(hashtext($1))", f"system-note:{account_id}")


async def _there_now(conn: Any, account_id: uuid.UUID, system_id64: int) -> Optional[Kept]:
    row = await conn.fetchrow(
        """
        SELECT system_id64, bookmarked, note, changed_at
          FROM v3_private.system_note
         WHERE owner_account_id = $1 AND system_id64 = $2
        """,
        account_id, system_id64)
    return Kept(**row) if row else None


async def _count(conn: Any, account_id: uuid.UUID) -> int:
    return int(await conn.fetchval(
        "SELECT count(*) FROM v3_private.system_note WHERE owner_account_id = $1", account_id))


async def _write(conn: Any, account_id: uuid.UUID, system_id64: int, before: Optional[Kept],
                 bookmarked: bool, note: str) -> Optional[Kept]:
    """Make the row say this. What is there afterwards, or None for no row."""
    if not bookmarked and not note:
        await conn.execute(
            "DELETE FROM v3_private.system_note WHERE owner_account_id = $1 AND system_id64 = $2",
            account_id, system_id64)
        return None
    if before and (before.bookmarked, before.note) == (bookmarked, note):
        return before
    if before is None and await _count(conn, account_id) >= MAX_SYSTEMS:
        raise NoRoom
    return Kept(**await conn.fetchrow(
        """
        INSERT INTO v3_private.system_note (owner_account_id, system_id64, bookmarked, note, changed_at)
        VALUES ($1, $2, $3, $4, clock_timestamp())
        ON CONFLICT (owner_account_id, system_id64) DO UPDATE
           SET bookmarked = excluded.bookmarked, note = excluded.note, changed_at = excluded.changed_at
        RETURNING system_id64, bookmarked, note, changed_at
        """,
        account_id, system_id64, bookmarked, note))


async def save_note(conn: Any, account_id: uuid.UUID, system_id64: int, note: str, was: str,
                    ) -> tuple[bool, Optional[Kept]]:
    """Keep the note, written over ``was``. False, and nothing changed, when
    another text has been kept since; and in either case what is there now.
    Call it in a transaction."""
    await _one_at_a_time(conn, account_id)
    before = await _there_now(conn, account_id, system_id64)
    kept = before.note if before else ""
    if kept not in (was, note):
        return False, before
    return True, await _write(conn, account_id, system_id64, before, before is not None and before.bookmarked, note)


async def bookmark(conn: Any, account_id: uuid.UUID, system_id64: int, bookmarked: bool) -> Optional[Kept]:
    """Bookmark the system, or take the bookmark off; its note stays as it is.
    Call it in a transaction."""
    await _one_at_a_time(conn, account_id)
    before = await _there_now(conn, account_id, system_id64)
    return await _write(conn, account_id, system_id64, before, bookmarked, before.note if before else "")


async def bookmark_all(conn: Any, account_id: uuid.UUID, systems: Sequence[int]) -> tuple[int, list[int]]:
    """Bookmark many at once: the systems a browser had saved by itself. How
    many of them are bookmarks now, and the ones there was no room for. The
    first given comes first in the list. Call it in a transaction."""
    await _one_at_a_time(conn, account_id)
    asked = list(dict.fromkeys(systems))
    there = {one.system_id64 for one in await load(conn, account_id)}
    room = MAX_SYSTEMS - len(there)
    fresh = [one for one in asked if one not in there]
    left_out = fresh[max(room, 0):]
    taken = [one for one in asked if one not in set(left_out)]
    await conn.execute(
        """
        INSERT INTO v3_private.system_note AS kept (owner_account_id, system_id64, bookmarked, note, changed_at)
        SELECT $1::uuid, asked.id, true, '', now() - asked.place * interval '1 microsecond'
          FROM unnest($2::bigint[]) WITH ORDINALITY AS asked(id, place)
        ON CONFLICT (owner_account_id, system_id64) DO UPDATE
           SET bookmarked = true, changed_at = excluded.changed_at
         WHERE NOT kept.bookmarked
        """,
        account_id, taken)
    return len(taken), left_out
