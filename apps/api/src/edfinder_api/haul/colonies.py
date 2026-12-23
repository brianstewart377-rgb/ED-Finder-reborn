"""The member's colonies: every system they have claimed, with how its builds
stand. The Map page's "My colonies".

A colony is a system the member has claimed (haul/claims.py), with or without
a construction site yet. Sites in any other system are other commanders' and
are left out, as Haul leaves them out. Until any claim is known, every system
with a site the member has docked at is listed, and ``claims_known`` says so.

Where the account holds more than one commander, a colony is the one's who
claimed it. Until any claim is known, it is listed under every commander whose
docking gave one of its sites its newest list.

A site stands as its newest reading says (haul/builds.py ``sites``): a build is
finished once the game's own list says so, which it does only when the member
docks there afterwards. A failed build is counted nowhere.

``places`` says where systems are. One the galaxy does not have is not in the
answer, and then it has no place: never 0, 0, 0, which is Sol's.
"""
from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Optional

from . import builds, claims


@dataclass
class Colony:
    system_id64: int
    system_name: Optional[str]
    claimed_at: Optional[datetime]
    building: int = 0
    complete: int = 0
    # Tonnes still to deliver to the builds under way.
    left_t: int = 0
    # The commanders it is listed under; empty when not known.
    journal_fids: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class Place:
    system_id64: int
    name: str
    x: float
    y: float
    z: float


def colonies_from(claimed: Iterable[Any], sites: Iterable[builds.Site],
                  any_claim: Optional[bool] = None) -> list[Colony]:
    """One entry for each system, the most still to deliver first, then the
    newest claim. ``any_claim``: whether a claim is known, for a member who has
    given up every one they made."""
    found = {row["system_id64"]: Colony(
        row["system_id64"], row["system_name"], row["claimed_at"],
        journal_fids=[row["journal_fid"]] if row["journal_fid"] else []) for row in claimed}
    any_claim = bool(found) if any_claim is None else any_claim
    for site in sites:
        if site.system_id64 is None or (any_claim and site.system_id64 not in found):
            continue
        colony = found.setdefault(site.system_id64, Colony(site.system_id64, site.system_name, None))
        if not any_claim and site.journal_fid and site.journal_fid not in colony.journal_fids:
            colony.journal_fids.append(site.journal_fid)
        if site.state == "building":
            colony.building += 1
            colony.left_t += site.left_t
        elif site.state == "complete":
            colony.complete += 1
    return sorted(found.values(), key=lambda one: (
        -one.left_t, -(one.claimed_at.timestamp() if one.claimed_at else 0), one.system_name or ""))


async def load(conn: Any, account_id: uuid.UUID, galaxy_schema: Optional[str]) -> tuple[list[Colony], bool]:
    """The member's colonies, and whether any claim of theirs is known."""
    claimed = await claims.rows(conn, account_id)
    known = await claims.claimed(conn, account_id) is not None
    return colonies_from(claimed, await builds.sites(conn, account_id, galaxy_schema), known), known


async def places(conn: Any, galaxy_schema: Optional[str], systems: Iterable[int]) -> dict[int, Place]:
    """Where the systems are, for the ones the galaxy has."""
    if not galaxy_schema:
        return {}
    # The schema name is checked by v3_schema.current_generation_schema.
    return {row["id64"]: Place(row["id64"], row["name"], row["x_ly"], row["y_ly"], row["z_ly"])
            for row in await conn.fetch(
                f"SELECT id64, name, x_ly, y_ly, z_ly FROM {galaxy_schema}.systems WHERE id64 = ANY($1::bigint[])",
                sorted(set(systems)))}
