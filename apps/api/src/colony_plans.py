"""A member's colony plans and their named copies, kept on their account.

One row for each plan and each named copy (``v3_private.colony_plan``,
migration 047). The browser the member works in has the plan as they are
changing it; this is the plan every browser of theirs starts from. Every
statement here names the member whose row it is, so nobody can read or change
another member's.

Two browsers may change one plan. A plan is written together with the version
it was changed from, and only when that is still the version kept: otherwise
nothing is written, and the browser is given what is there now, to keep both.
Every save has a number the browser gave it, which is handed back with the
plan: a browser whose answer was lost knows its own save again. And every save
gets a new version, also of a plan that has not changed, so that whatever was
sent before it and is still on its way comes too late.

A version is the time it was written, in milliseconds, and always higher than
the one before: no number comes back, even after a backup has been brought
back, so "the same version" always means the same plan.

A deleted copy leaves its id behind without the plan: a browser that was away,
or a save that was on its way, does not put it back.

Until migration 047 has been applied the table is missing; ``ready`` says so
and plans stay in the browser, so the build and the migration can come in
either order.
"""
from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from typing import Any, NamedTuple, Optional
import uuid

TABLE = "v3_private.colony_plan"
# The plan itself, among its copies.
THE_PLAN = uuid.UUID(int=0)
# The most plans, copies and starred systems a member can have.
MAX_ROWS = 2000
# The largest plan, as JSON text: the table's own limit. A real plan of 50
# builds is about 12 kB, and one of 300, the most a plan can hold, about 90.
MAX_PLAN_BYTES = 512 * 1024
# The most room one member's plans may take on the disk, as PostgreSQL packs them.
MAX_ROOM_BYTES = 32 * 1024 * 1024
# How many ids of deleted copies are remembered; the oldest go first.
MAX_DELETED = 1000


class Version(NamedTuple):
    """What the list says of a plan: enough to see that another browser has
    changed it."""
    system_id64: int
    copy_id: uuid.UUID
    version: int
    # False for a deleted copy, and a system that is only starred.
    there: bool
    favourite: bool


class Kept(NamedTuple):
    system_id64: int
    copy_id: uuid.UUID
    version: int
    changed_at: datetime
    # Which save wrote it, by the browser's own number for it.
    save_id: Optional[uuid.UUID]
    plan: Optional[dict[str, Any]]


# The version after ``kept``'s, or the first one.
_NOW = "(extract(epoch FROM clock_timestamp()) * 1000)::bigint"
_NEXT = f"greatest(kept.version + 1, {_NOW})"


class NoRoom(Exception):
    """The member has as much here as there may be."""


async def ready(conn: Any) -> bool:
    """Whether migration 047 has made the table."""
    return bool(await conn.fetchval("SELECT to_regclass($1) IS NOT NULL", TABLE))


async def versions(conn: Any, account_id: uuid.UUID) -> list[Version]:
    """Every plan, copy and star of the member's, without what is in them."""
    return [Version(**row) for row in await conn.fetch(
        """
        SELECT system_id64, copy_id, version, plan IS NOT NULL AS there, favourite
          FROM v3_private.colony_plan
         WHERE owner_account_id = $1
         ORDER BY system_id64, copy_id
        """,
        account_id)]


async def read(conn: Any, account_id: uuid.UUID, wanted: Sequence[tuple[int, uuid.UUID]]) -> list[Kept]:
    """The ones asked for, whole. One that is not there is left out."""
    return [Kept(**row) for row in await conn.fetch(
        """
        SELECT kept.system_id64, kept.copy_id, kept.version, kept.changed_at, kept.save_id, kept.plan
          FROM unnest($2::bigint[], $3::uuid[]) AS wanted(system_id64, copy_id)
          JOIN v3_private.colony_plan AS kept
            ON kept.owner_account_id = $1
           AND kept.system_id64 = wanted.system_id64 AND kept.copy_id = wanted.copy_id
        """,
        account_id, [system for system, _ in wanted], [copy for _, copy in wanted])]


async def _one_at_a_time(conn: Any, account_id: uuid.UUID) -> None:
    """The member's own changes wait for each other until the transaction ends."""
    await conn.execute("SELECT pg_advisory_xact_lock(hashtext($1))", f"colony-plan:{account_id}")


async def _there_now(conn: Any, account_id: uuid.UUID, system_id64: int, copy_id: uuid.UUID) -> Optional[Kept]:
    row = await conn.fetchrow(
        """
        SELECT system_id64, copy_id, version, changed_at, save_id, plan
          FROM v3_private.colony_plan
         WHERE owner_account_id = $1 AND system_id64 = $2 AND copy_id = $3
        """,
        account_id, system_id64, copy_id)
    return Kept(**row) if row else None


async def _need_room(conn: Any, account_id: uuid.UUID, a_new_row: bool) -> None:
    # The size as stored: it is read from the row, without unpacking the plan.
    count, room = await conn.fetchrow(
        """
        SELECT count(*), coalesce(sum(pg_column_size(plan)), 0)
          FROM v3_private.colony_plan
         WHERE owner_account_id = $1 AND (plan IS NOT NULL OR favourite)
        """,
        account_id)
    if (a_new_row and count >= MAX_ROWS) or room >= MAX_ROOM_BYTES:
        raise NoRoom


async def save(conn: Any, account_id: uuid.UUID, system_id64: int, copy_id: uuid.UUID,
               plan: dict[str, Any], was: int, save_id: uuid.UUID) -> tuple[bool, Optional[Kept]]:
    """Keep a plan that was changed from version ``was`` (0: a new one). False,
    and nothing written, when there is another version by now or the copy has
    been deleted; and in either case what is there now. Call it in a
    transaction."""
    await _one_at_a_time(conn, account_id)
    before = await _there_now(conn, account_id, system_id64, copy_id)
    if (before.version if before else 0) != was or (before and before.plan is None and copy_id != THE_PLAN):
        return False, before
    await _need_room(conn, account_id, before is None or before.plan is None)
    now = await conn.fetchrow(
        f"""
        INSERT INTO v3_private.colony_plan AS kept
               (owner_account_id, system_id64, copy_id, plan, version, save_id, changed_at)
        VALUES ($1, $2, $3, $4, {_NOW}, $5, clock_timestamp())
        ON CONFLICT (owner_account_id, system_id64, copy_id) DO UPDATE
           SET plan = excluded.plan, version = {_NEXT}, save_id = excluded.save_id,
               changed_at = excluded.changed_at
        RETURNING version, changed_at
        """,
        account_id, system_id64, copy_id, plan, save_id)
    return True, Kept(system_id64, copy_id, now["version"], now["changed_at"], save_id, plan)


async def delete_copy(conn: Any, account_id: uuid.UUID, system_id64: int, copy_id: uuid.UUID) -> None:
    """Delete a named copy, whichever version it is at, and remember its id.
    Call it in a transaction."""
    await _one_at_a_time(conn, account_id)
    await conn.execute(
        f"""
        INSERT INTO v3_private.colony_plan AS kept
               (owner_account_id, system_id64, copy_id, plan, version, changed_at)
        VALUES ($1, $2, $3, NULL, {_NOW}, clock_timestamp())
        ON CONFLICT (owner_account_id, system_id64, copy_id) DO UPDATE
           SET plan = NULL, save_id = NULL, changed_at = excluded.changed_at,
               version = CASE WHEN kept.plan IS NULL THEN kept.version ELSE {_NEXT} END
        """,
        account_id, system_id64, copy_id)
    await conn.execute(
        """
        DELETE FROM v3_private.colony_plan AS gone
         USING (SELECT system_id64, copy_id
                  FROM v3_private.colony_plan
                 WHERE owner_account_id = $1 AND plan IS NULL AND copy_id <> $2
                 ORDER BY changed_at DESC, system_id64, copy_id
                OFFSET $3) AS oldest
         WHERE gone.owner_account_id = $1
           AND gone.system_id64 = oldest.system_id64 AND gone.copy_id = oldest.copy_id
        """,
        account_id, THE_PLAN, MAX_DELETED)


async def star(conn: Any, account_id: uuid.UUID, system_id64: int, favourite: bool) -> None:
    """Star a system's card, or take the star off. The plan and its version
    stay as they are. Call it in a transaction."""
    await _one_at_a_time(conn, account_id)
    if not favourite:
        await conn.execute(
            """
            UPDATE v3_private.colony_plan SET favourite = false
             WHERE owner_account_id = $1 AND system_id64 = $2 AND copy_id = $3 AND favourite
            """,
            account_id, system_id64, THE_PLAN)
        # Nothing is left of a system that was only starred.
        await conn.execute(
            """
            DELETE FROM v3_private.colony_plan
             WHERE owner_account_id = $1 AND system_id64 = $2 AND copy_id = $3
               AND plan IS NULL AND NOT favourite AND version = 0
            """,
            account_id, system_id64, THE_PLAN)
        return
    if await _there_now(conn, account_id, system_id64, THE_PLAN) is None:
        await _need_room(conn, account_id, True)
    await conn.execute(
        """
        INSERT INTO v3_private.colony_plan AS kept
               (owner_account_id, system_id64, copy_id, plan, favourite, version, changed_at)
        VALUES ($1, $2, $3, NULL, true, 0, clock_timestamp())
        ON CONFLICT (owner_account_id, system_id64, copy_id) DO UPDATE SET favourite = true
        """,
        account_id, system_id64, THE_PLAN)
