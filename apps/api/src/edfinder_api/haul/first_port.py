"""How a claim's first port stands, and by when it is due.

A claim runs out if the system's first port is finished too late. Frontier has
published no figure; players count four weeks from the claim, and the game's own
panel shows what is left. So the site gives a day to go by, and the page says
whose count it is and lets the member set the day the game shows.

What is known of a first port comes from three places, the surest first:

- people live in the system (``v3_state.system_state``, brought up to date each
  night): it is finished, whoever saw it;
- the member's own readings since the claim. The first port is built at the
  system's colonisation ship, and no other site can be placed before it is
  finished, so a site of any other kind says it is finished too;
- nothing read there yet: it is still to be built, as far as the site knows.

A claim made again starts again: readings from before it say nothing of it.

All SQL is parameterised: one read of the member's claims, a few dozen at the
most, and one look-up by number for each whose first port is not known to be
finished.
"""
from __future__ import annotations

import uuid
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Literal, Optional

from . import builds, claims

# Players' count, not Frontier's. Find's claim rule goes by it as well
# (claim_rule.py).
FIRST_PORT_DAYS = 28

Standing = Literal["waiting", "building", "finished", "failed"]


@dataclass(frozen=True)
class FirstPort:
    system_id64: int
    system_name: str
    claimed_at: datetime
    # The commander who claimed it; None when not known.
    journal_fid: Optional[str]
    # "waiting": no site read there since the claim.
    standing: Standing

    @property
    def due_at(self) -> Optional[datetime]:
        """By when it is due; None when there is nothing left to wait for."""
        if self.standing in ("finished", "failed"):
            return None
        return self.claimed_at + timedelta(days=FIRST_PORT_DAYS)


def is_ship(name: Optional[str], kind: Optional[str]) -> bool:
    """Whether a site, as ``builds.shown_site`` gives it, is a colonisation
    ship: where a system's first port is built."""
    return kind == builds.COLONISATION_SHIP_TYPE or name == builds.OLD_SHIP_NAME


def claim_over(name: Optional[str], kind: Optional[str], read_at: datetime, now: datetime) -> bool:
    """Whether the time to finish a first port has run out since its list was
    read, whenever the claim was made: by now it is finished or the claim is
    lost, and there is nothing to haul to either way."""
    return is_ship(name, kind) and now - read_at > timedelta(days=FIRST_PORT_DAYS)


def standing(claimed_at: datetime, readings: Iterable[Mapping[str, Any]]) -> Standing:
    """What the newest readings of the claimed system's sites say of its first
    port."""
    ship: Optional[Mapping[str, Any]] = None
    for row in readings:
        if row["read_at"] < claimed_at:
            continue
        name, kind = builds.shown_site(row["site_name"], row["site_type"])
        if row["complete"] or not is_ship(name, kind):
            return "finished"
        if ship is None or row["read_at"] > ship["read_at"]:
            ship = row
    if ship is None:
        return "waiting"
    return "failed" if ship["failed"] else "building"


def first_ports(claimed: Iterable[Mapping[str, Any]], readings: Sequence[Mapping[str, Any]]) -> list[FirstPort]:
    """Each claim's first port by the member's own readings, the newest claim
    first."""
    found = [FirstPort(int(row["system_id64"]), row["system_name"], row["claimed_at"], row["journal_fid"],
                       standing(row["claimed_at"],
                                (one for one in readings if one["system_id64"] == row["system_id64"])))
             for row in claimed]
    return sorted(found, key=lambda one: (-one.claimed_at.timestamp(), one.system_id64))


async def load(conn: Any, account_id: uuid.UUID, readings: Sequence[Mapping[str, Any]]) -> list[FirstPort]:
    """The member's claims with how each first port stands. ``readings`` are
    the newest of each of their sites."""
    found = first_ports(await claims.rows(conn, account_id), readings)
    settled = await lived_in(conn, [one.system_id64 for one in found if one.due_at is not None])
    return [FirstPort(one.system_id64, one.system_name, one.claimed_at, one.journal_fid, "finished")
            if one.system_id64 in settled else one for one in found]


async def lived_in(conn: Any, systems: Sequence[int]) -> set[int]:
    """Those of the systems that people live in."""
    if not systems or not await conn.fetchval("SELECT to_regclass('v3_state.system_state') IS NOT NULL"):
        return set()
    return {int(row["system_id64"]) for row in await conn.fetch(
        "SELECT system_id64 FROM v3_state.system_state WHERE system_id64 = ANY($1::bigint[]) AND population > 0",
        list(systems))}
