"""The member's own fleet carriers as places to sell: which of them buys samples, and where
it is.

Other people's carriers move and are left out of the search (to_sell.py). Their own do not
get lost: the site keeps where each is and the jump it was asked to make
(haul/carrier_place.py).

**Which of them buys samples** is told by a sale. The game's line for one
(``SellOrganicData``) has the number of the place, and a carrier's number is its own. So a
carrier at whose number the member sold samples has a Vista Genomics. That is asked of the
lines the site has anyway: nothing more is sent, and a carrier's crew and services stay on
the member's PC, as the plugin's README promises.

* A sale proves it for a year (``PROVES_FOR``). The service can be switched off meanwhile,
  and no line that is sent says so. But it is the member's own carrier, and they who switch
  it off: the day of the last sale is said beside it, and they know the rest.
* **Scans.** Their line has no place in it. A carrier is said to buy them only where scans
  were sold within ``ONE_VISIT`` of samples there, by the same commander.
* **What it pays** is the price on the list, as at every station: its sale line has the full
  price and bonus, and what reaches the credits is less only by the wages of a hired pilot.

A carrier that was asked to jump is where it was until it leaves. After that it is taken to
be where it was going, though nothing has said so yet: the answer has the jump, and the page
says "not seen since".
"""
from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
import math
from typing import Any, Final, Optional
import uuid

import asyncpg

from edfinder_api.config import log
from edfinder_api.exobiology import codex
from edfinder_api.haul import carrier_place
from edfinder_api.journal.commanders import verified_commanders

PROVES_FOR: Final = timedelta(days=365)
ONE_VISIT: Final = timedelta(minutes=30)
STATEMENT_TIMEOUT_MS: Final = 3_000

# Both are read by the member and the kind of line (``journal_event_owner_type_idx``): a
# member's sales are few beside their jumps and scans. No order is asked for, so that
# PostgreSQL does not go through all of their lines by time instead.
# $2 the carriers' numbers, $3 since when.
SAMPLES_SQL = """
SELECT e.event_key->>'MarketID' AS market_id, e.owner_commander_id AS commander_id, e.event_timestamp AS sold_at
  FROM v3_private.journal_event e
 WHERE e.owner_account_id = $1 AND e.event_type = 'SellOrganicData'
   AND e.event_key->>'MarketID' = ANY($2::text[]) AND e.event_timestamp > $3
"""
# $2 since when.
SCANS_SQL = """
SELECT DISTINCT e.owner_commander_id AS commander_id, e.event_timestamp AS sold_at
  FROM v3_private.journal_event e
 WHERE e.owner_account_id = $1 AND e.event_type IN ('SellExplorationData', 'MultiSellExplorationData')
   AND e.event_timestamp > $2
"""


@dataclass(frozen=True)
class Jump:
    """A jump the carrier was asked to make, that no line since has shown made or called off."""

    system_id64: int
    system_name: str
    leaves_at: datetime


@dataclass(frozen=True)
class OwnCarrier:
    """One that buys what the member carries."""

    carrier_id: int
    callsign: str
    # The commander whose it is, by their Frontier ID, where that is known.
    journal_fid: Optional[str]
    # Where to fly to.
    system_id64: int
    system_name: str
    distance_ly: float
    # When it was last known to be there. None where it is only taken to be there by now.
    seen_at: Optional[datetime]
    # When the member last sold samples there, or scans.
    sold_at: datetime
    jump: Optional[Jump] = None
    place: Optional[tuple[float, float, float]] = None


@dataclass(frozen=True)
class OwnCarriers:
    """The nearest that buys samples, and the nearest that buys scans."""

    samples: Optional[OwnCarrier] = None
    scans: Optional[OwnCarrier] = None


@dataclass(frozen=True)
class Sold:
    """When samples were last sold at a carrier, and scans."""

    samples: datetime
    scans: Optional[datetime] = None


Rows = Sequence[Mapping[str, Any]]


def sold_at(samples: Rows, scans: Rows) -> dict[int, Sold]:
    """What was last sold at each carrier, by its number. Scans count where they were sold on
    one visit with samples."""
    times: dict[uuid.UUID, list[datetime]] = {}
    for row in scans:
        times.setdefault(row["commander_id"], []).append(row["sold_at"])
    found: dict[int, Sold] = {}
    for row in samples:
        number, at = int(row["market_id"]), row["sold_at"]
        near = max((one for one in times.get(row["commander_id"], ()) if abs(one - at) <= ONE_VISIT), default=None)
        before = found.get(number)
        found[number] = Sold(
            at if before is None else max(before.samples, at),
            max((one for one in (near, before and before.scans) if one is not None), default=None))
    return found


@dataclass(frozen=True)
class There:
    """Where a carrier is, or is taken to be."""

    system_id64: int
    system_name: Optional[str]
    seen_at: Optional[datetime]
    jump: Optional[Jump]


def there(row: carrier_place.CarrierRow, now: datetime) -> Optional[There]:
    """None where nobody has seen it and no jump of it is known."""
    jump = None
    if row.jump_system_id64 is not None and row.jump_leaves_at is not None:
        jump = Jump(row.jump_system_id64, row.jump_system_name or "", row.jump_leaves_at)
        if row.jump_leaves_at <= now or row.system_id64 is None:
            return There(jump.system_id64, row.jump_system_name, None, jump)
    return None if row.system_id64 is None else There(row.system_id64, row.system_name, row.seen_at, jump)


def nearest_of(carriers: Sequence[OwnCarrier]) -> Optional[OwnCarrier]:
    return min(carriers, key=lambda one: (one.distance_ly, one.callsign), default=None)


async def nearest(connection: asyncpg.Connection, schema: str, account_id: uuid.UUID, centre: Sequence[float],
                  now: Optional[datetime] = None) -> OwnCarriers:
    """The nearest of the member's own carriers that buys samples, from ``centre``, and the
    nearest that buys scans; of all their commanders' carriers. Only the member's own rows
    are read. None where that took too long: the stations are said all the same."""
    try:
        return await _nearest(connection, schema, account_id, centre, now or datetime.now(timezone.utc))
    except asyncpg.QueryCanceledError:
        log.warning("exobiology: a member's own carriers were not read in time as places to sell")
        return OwnCarriers()


async def _nearest(connection: asyncpg.Connection, schema: str, account_id: uuid.UUID, centre: Sequence[float],
                   now: datetime) -> OwnCarriers:
    if not await carrier_place.ready(connection):
        return OwnCarriers()
    async with connection.transaction(readonly=True):
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
        mine = [one["journal_fid"] for one in await verified_commanders(connection, account_id)]
        rows = {one.carrier_id: (one, place) for one in await carrier_place.load(connection, account_id, mine)
                if (place := there(one, now)) is not None}
        if not rows:
            return OwnCarriers()
        since = now - PROVES_FOR
        samples = await connection.fetch(SAMPLES_SQL, account_id, [str(one) for one in rows], since)
        if not samples:
            return OwnCarriers()
        sold = sold_at(samples, await connection.fetch(SCANS_SQL, account_id, since))
        # A carrier stands where its owner explores, so often in a system that the galaxy does
        # not have yet: its place is then read from their own jumps.
        systems = await codex.systems_known(connection, schema, account_id,
                                            {str(rows[number][1].system_id64) for number in sold})
    buys_samples, buys_scans = [], []
    for number, when in sold.items():
        row, place = rows[number]
        system = systems.get(str(place.system_id64), codex.System())
        name = system.name or place.system_name
        if system.at is None or not name:
            # Nobody could say how far it is, or what to type into the game's map.
            continue
        one = OwnCarrier(
            carrier_id=number, callsign=row.callsign, journal_fid=row.journal_fid, system_id64=place.system_id64,
            system_name=name, distance_ly=math.dist(centre, system.at), seen_at=place.seen_at, sold_at=when.samples,
            jump=place.jump, place=system.at)
        buys_samples.append(one)
        if when.scans is not None:
            buys_scans.append(replace(one, sold_at=when.scans))
    return OwnCarriers(nearest_of(buys_samples), nearest_of(buys_scans))
