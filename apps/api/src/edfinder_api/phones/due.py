"""What a member's phones are to be told, and when it fell due. Two kinds, and no more:

- "Your carrier can jump again": five minutes after the carrier left on a jump that EDMC
  told the site of. Where the jump was called off since, and the site has heard so, there is
  none; where it has not, the message comes all the same, and is wrong.
- "Your claim runs out in 2 days": two days before the last day for the claim's first port, at
  the hour the claim was made, when the member is likely to be up. The last day is the one they
  set from the game, or else four weeks from the claim (haul/first_port.py). None for a claim
  they said is no longer theirs, nor once the port is finished.

Both go by what the site has already. A message says no system, no commander and no
carrier: it stands on a phone where others may see it.

This is asked once a minute for each member with a phone, and nearly always there is nothing.
So the first look is a cheap one, at the member's own few rows, and the rest is read only
when something has fallen due.
"""
from __future__ import annotations

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Final, Optional
import uuid

import asyncpg

from edfinder_api import member_marks
from edfinder_api.haul import builds, carrier_place, claims, first_port

CARRIER: Final = "carrier"
CLAIM: Final = "claim"
# From when a carrier leaves until its next jump can be asked for. The game writes no line for
# it: measured over 273 jumps in December 2026 (also AGAIN_MS in the page's carrier-where.ts).
CARRIER_RESTS: Final = timedelta(minutes=5)
BEFORE_THE_END: Final = timedelta(days=2)
# Later than this it is not told any more: the site was away, or the company behind the phone was.
TOO_LATE: Final[Mapping[str, timedelta]] = {CARRIER: timedelta(hours=1), CLAIM: timedelta(hours=12)}


@dataclass(frozen=True)
class Kind:
    says: str
    # The page it opens.
    opens: str


KINDS: Final[Mapping[str, Kind]] = {
    CARRIER: Kind("Your carrier can jump again", "/build/haul"),
    CLAIM: Kind("Your claim runs out in 2 days", "/build"),
}


@dataclass(frozen=True, order=True)
class Due:
    at: datetime
    kind: str


def moment(one: Due) -> dict[str, int]:
    """What the phone needs to say it rightly where the message comes late: since when the
    carrier can jump, or when the claim ends. It is packed with the rest."""
    if one.kind == CARRIER:
        return {"since": int(one.at.timestamp())}
    return {"ends": int((one.at + BEFORE_THE_END).timestamp())}


async def carriers(conn: asyncpg.Connection, account_id: uuid.UUID, fids: Collection[str], since: datetime,
                   now: datetime) -> list[Due]:
    """The member's carriers that can jump again since then."""
    if not await carrier_place.ready(conn) or not await conn.fetchval(
            "SELECT EXISTS (SELECT 1 FROM v3_private.haul_carrier "
            "WHERE owner_account_id = $1 AND jump_leaves_at > $2 AND jump_leaves_at <= $3)",
            account_id, since - CARRIER_RESTS, now - CARRIER_RESTS):
        return []
    left = [row.jump_leaves_at or row.left_at for row in await carrier_place.load(conn, account_id, fids)]
    return [Due(at + CARRIER_RESTS, CARRIER) for at in left if at is not None and since < at + CARRIER_RESTS <= now]


def last_moment(claimed_at: datetime, own_day: Optional[date]) -> datetime:
    """When the claim runs out: at the hour it was made, on the day the member set or in four weeks."""
    if own_day is None:
        return claimed_at + timedelta(days=first_port.FIRST_PORT_DAYS)
    return datetime.combine(own_day, claimed_at.astimezone(timezone.utc).time(), timezone.utc)


async def claims_ending(conn: asyncpg.Connection, account_id: uuid.UUID, fids: Collection[str], since: datetime,
                        now: datetime, galaxy: Optional[str]) -> list[Due]:
    """The member's claims that have come within two days of their end since then."""
    mine = [row for row in await claims.rows(conn, account_id) if row["journal_fid"] is None or row["journal_fid"] in fids]
    said = await member_marks.of_claims(conn, account_id) if mine else {}
    soon: dict[int, datetime] = {}
    for row in mine:
        gone, own_day = said.get((row["system_id64"], int(row["claimed_at"].timestamp())), (False, None))
        at = last_moment(row["claimed_at"], own_day) - BEFORE_THE_END
        if not gone and since < at <= now:
            soon[row["system_id64"]] = at
    if not soon:
        return []
    readings = await builds.newest_readings(conn, account_id, galaxy) if await builds.ready(conn) else []
    still_to_build = {one.system_id64 for one in await first_port.load(conn, account_id, readings) if one.due_at is not None}
    return [Due(at, CLAIM) for system, at in soon.items() if system in still_to_build]


async def of_member(conn: asyncpg.Connection, account_id: uuid.UUID, fids: Collection[str], since: datetime,
                    now: datetime, galaxy: Optional[str]) -> list[Due]:
    """What fell due after ``since`` and up to now, the oldest first; two of one kind at the same
    moment are one. What is too late to be told is left out."""
    found = await carriers(conn, account_id, fids, max(since, now - TOO_LATE[CARRIER]), now)
    found += await claims_ending(conn, account_id, fids, max(since, now - TOO_LATE[CLAIM]), now, galaxy)
    return sorted(set(found))
