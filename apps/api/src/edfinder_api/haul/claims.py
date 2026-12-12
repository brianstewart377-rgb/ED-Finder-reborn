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

A release of a claim is not kept: no real release line has been seen to build
against. All SQL is parameterised.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Mapping, Optional

from .readings import BIGINT_MAX, Refused

CLAIM = "ColonisationSystemClaim"
TABLE = "v3_private.haul_system_claim"


@dataclass(frozen=True)
class Claim:
    system_id64: int
    name: str


def claim_of(event: Mapping[str, Any]) -> Claim:
    """The system a ``ColonisationSystemClaim`` event names."""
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


async def keep(conn: Any, account_id: uuid.UUID, claim: Claim, moment: datetime) -> bool:
    """Keeps the claim unless the member's newest claim of that system is
    already as new. True when something was written."""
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


async def claimed(conn: Any, account_id: uuid.UUID) -> Optional[frozenset[int]]:
    """The numbers of the systems the member has claimed; None when none are
    known (no table yet, or no claim kept), so that nothing is hidden."""
    if not await ready(conn):
        return None
    rows = await conn.fetch(f"SELECT system_id64 FROM {TABLE} WHERE owner_account_id = $1", account_id)
    return frozenset(int(row["system_id64"]) for row in rows) or None
