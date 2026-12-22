"""How fast a build has been filling: the deliveries of the last weeks.

The site keeps every reading of a construction site whose list differs from the
one before it (haul/readings.py), so each rise of the game's own share done is
something somebody brought. The game writes the list again every few seconds
while a ship is unloading, so rises less than ``ONE_DELIVERY`` apart are one
delivery.

This gives the deliveries and no guess: which evening each belongs to depends on
the member's own clock, so the page works out the pace (haul/pace.ts).

One read of one site's rows by the table's own key, of at most ``READ_MAX``.
"""
from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

# What was brought longer ago says little of the pace now.
LOOK_BACK = timedelta(days=28)
ONE_DELIVERY = timedelta(minutes=3)
READ_MAX = 1500
GIVEN_MAX = 100


@dataclass(frozen=True)
class Delivery:
    # When the last of it was handed over.
    at: datetime
    # The rise of the share done, from 0 to 1.
    share: float


def deliveries(readings: Iterable[tuple[datetime, float]]) -> list[Delivery]:
    """The deliveries in a site's readings, given oldest first."""
    found: list[Delivery] = []
    before: float | None = None
    for at, share in readings:
        if before is not None and share > before:
            risen = share - before
            if found and at - found[-1].at <= ONE_DELIVERY:
                found[-1] = Delivery(at, found[-1].share + risen)
            else:
                found.append(Delivery(at, risen))
        before = share if before is None else max(before, share)
    return found


async def load(conn: Any, account_id: uuid.UUID, market_id: int) -> list[Delivery]:
    """The newest deliveries to one of the member's builds, oldest first. None
    for a site the member has no reading of."""
    rows = await conn.fetch(
        "SELECT read_at, progress FROM v3_private.haul_site_reading "
        " WHERE owner_account_id = $1 AND market_id = $2 AND read_at > now() - $3::interval "
        " ORDER BY read_at DESC LIMIT $4", account_id, market_id, LOOK_BACK, READ_MAX)
    return deliveries((row["read_at"], float(row["progress"])) for row in reversed(rows))[-GIVEN_MAX:]
