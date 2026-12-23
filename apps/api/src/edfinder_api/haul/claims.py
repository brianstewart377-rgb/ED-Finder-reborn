"""The systems a member has claimed ("Haul — design", migration 037).

The game's depot line never says whose construction site it is, and any
commander can dock at any site, so Haul would list other commanders' sites.
The game does write ``ColonisationSystemClaim`` (the system's name and its
SystemAddress) when a commander claims a system. This keeps the newest claim
of each system for the member, and the Haul page lists a build as the
member's own when its system is one of them.

Until the member has any claim kept, nothing is known, so every build counts
as theirs and the page says so. A system whose number is not known yet does
not count against a build either. Until migration 037 has been applied there
is no table: claims are left unread as before and nothing is hidden, so the
build and the migration can go on in either order.

A claim the member gives up is not theirs any more: the game writes
``ColonisationSystemClaimRelease`` for it, with the same two fields. Its row
stays, with the time it was given up (migration 053), and is a claim no longer
unless the system is claimed again after that. The shape of the line is the one
in jixxed/ed-journal-schemas, made from players' journals; we have no whole
real one. A release of a system with no claim kept says nothing: "send past
journals" sends the claim and the release after it.

A member's account can hold more than one commander, so migration 044 keeps
which of them made the newest claim, and which was docked for each reading of
a site. ``whose`` is the one rule for the commander a build is listed under:
the claim says whose system it is, whoever hauls to it. All SQL is
parameterised.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Mapping, Optional

from .readings import BIGINT_MAX, Refused

CLAIM = "ColonisationSystemClaim"
RELEASE = "ColonisationSystemClaimRelease"
TABLE = "v3_private.haul_system_claim"


@dataclass(frozen=True)
class Claim:
    system_id64: int
    name: str


def claim_of(event: Mapping[str, Any]) -> Claim:
    """The system a claim names, or the line for a claim given up."""
    address = event.get("SystemAddress")
    if isinstance(address, bool) or not isinstance(address, int) or not 0 < address <= BIGINT_MAX:
        raise Refused("SystemAddress is not a system's number")
    name = event.get("StarSystem")
    if not isinstance(name, str) or not name.strip() or len(name) > 200:
        raise Refused("StarSystem is not a name")
    return Claim(address, name.strip())


async def ready(conn: Any) -> bool:
    """Whether migration 037 has been applied."""
    return bool(await conn.fetchval("SELECT to_regclass($1) IS NOT NULL", TABLE))


_COMMANDER = False


async def has_commander(conn: Any) -> bool:
    """Whether migration 044 has added the commander to the claims and to the
    site readings. Asked before the columns are read or written, so a build
    that is live before the migration is applied keeps working as it did. Once
    yes, always yes."""
    global _COMMANDER
    if not _COMMANDER:
        _COMMANDER = bool(await conn.fetchval(
            "SELECT count(*) = 2 FROM pg_attribute "
            "WHERE attrelid IN (to_regclass('v3_private.haul_system_claim'), "
            "                   to_regclass('v3_private.haul_site_reading')) "
            "AND attname = 'journal_fid' AND NOT attisdropped"))
    return _COMMANDER


_RELEASE = False


async def has_release(conn: Any) -> bool:
    """Whether migration 053 has made room for when a claim was given up.
    Asked before it is read or written, as ``has_commander`` is."""
    global _RELEASE
    if not _RELEASE:
        _RELEASE = bool(await conn.fetchval(
            "SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass($1) "
            "AND attname = 'released_at' AND NOT attisdropped)", TABLE))
    return _RELEASE


async def release(conn: Any, account_id: uuid.UUID, claim: Claim, moment: datetime) -> bool:
    """Keeps that the member gave the system up. True when something was
    written: not for a system they have no claim of, nor for a line older than
    what is kept."""
    return await conn.fetchval(
        f"""UPDATE {TABLE} SET released_at = $3, received_at = transaction_timestamp()
             WHERE owner_account_id = $1 AND system_id64 = $2 AND claimed_at <= $3
               AND (released_at IS NULL OR released_at < $3)
            RETURNING 1""",
        account_id, claim.system_id64, moment) is not None


async def keep(conn: Any, account_id: uuid.UUID, claim: Claim, moment: datetime,
               journal_fid: Optional[str] = None) -> bool:
    """Keeps the claim unless the member's newest claim of that system is
    already as new. True when something was written. ``journal_fid`` is the
    commander who made it, given only once migration 044 is applied: the same
    claim sent again fills in a commander the row lacks, and never changes one
    it has."""
    if journal_fid is not None:
        return await conn.fetchval(
            f"""INSERT INTO {TABLE} AS held (owner_account_id, system_id64, system_name, claimed_at, journal_fid)
                VALUES ($1, $2, $3, $4, $5)
                ON CONFLICT (owner_account_id, system_id64) DO UPDATE
                   SET system_name = EXCLUDED.system_name, claimed_at = EXCLUDED.claimed_at,
                       journal_fid = EXCLUDED.journal_fid, received_at = transaction_timestamp()
                 WHERE EXCLUDED.claimed_at > held.claimed_at
                    OR (EXCLUDED.claimed_at = held.claimed_at AND held.journal_fid IS NULL)
                RETURNING 1""",
            account_id, claim.system_id64, claim.name, moment, journal_fid) is not None
    written = await conn.fetchval(
        f"""INSERT INTO {TABLE} AS held (owner_account_id, system_id64, system_name, claimed_at)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (owner_account_id, system_id64) DO UPDATE
               SET system_name = EXCLUDED.system_name, claimed_at = EXCLUDED.claimed_at,
                   received_at = transaction_timestamp()
             WHERE EXCLUDED.claimed_at > held.claimed_at
            RETURNING 1""",
        account_id, claim.system_id64, claim.name, moment)
    return written is not None


def claims_sql(with_commander: bool, with_release: bool = False) -> str:
    """Every claim of the member's, with an empty commander before migration
    044, and when it was given up, for the ones that are (never before 053)."""
    commander = "journal_fid" if with_commander else "NULL::text AS journal_fid"
    released = "CASE WHEN released_at >= claimed_at THEN released_at END" if with_release else "NULL::timestamptz"
    return (f"SELECT system_id64, system_name, claimed_at, {commander}, {released} AS released_at"
            f" FROM {TABLE} WHERE owner_account_id = $1")


async def every(conn: Any, account_id: uuid.UUID) -> list[Mapping[str, Any]]:
    """The member's claims, the ones given up too; none before migration 037."""
    if not await ready(conn):
        return []
    return await conn.fetch(claims_sql(await has_commander(conn), await has_release(conn)), account_id)


async def rows(conn: Any, account_id: uuid.UUID) -> list[Mapping[str, Any]]:
    """The claims the member has now."""
    return [row for row in await every(conn, account_id) if row["released_at"] is None]


async def given_up(conn: Any, account_id: uuid.UUID) -> dict[int, datetime]:
    """When the member gave up each system they have no claim of any more."""
    return {int(row["system_id64"]): row["released_at"] for row in await every(conn, account_id)
            if row["released_at"] is not None}


async def claimed(conn: Any, account_id: uuid.UUID) -> Optional[dict[int, Optional[str]]]:
    """The numbers of the systems the member has claimed, each with the
    commander who claimed it (None: not known); None when no claim is known
    (no table yet, or none kept), so that nothing is hidden. A member who has
    given up every claim has none: that is known."""
    kept = await every(conn, account_id)
    if not kept:
        return None
    return {int(row["system_id64"]): row["journal_fid"] for row in kept if row["released_at"] is None}


def whose(claimed_by: Optional[Mapping[int, Optional[str]]], system_id64: Optional[int],
          docked: Optional[str]) -> Optional[str]:
    """The commander a construction site is listed under. In a system the
    member has claimed, the one who claimed it, whoever hauls there; while
    that is not known, nobody: another commander's docking does not make it
    theirs. In any other system, the one whose docking gave the site's newest
    list, which is all that is known of it."""
    if claimed_by is not None and system_id64 in claimed_by:
        return claimed_by[system_id64]
    return docked
