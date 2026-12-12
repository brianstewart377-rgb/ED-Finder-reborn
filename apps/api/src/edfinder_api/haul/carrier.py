"""The member's own fleet carrier, from their journal ("Haul — design",
step 7).

The journal never lists what is on a carrier good by good. It gives two
things: ``CarrierStats``, the carrier's number, call sign and its total cargo
in tonnes, and ``CargoTransfer``, each move of goods between the ship and the
carrier the member is docked at. So the figure for each good is added up from
the transfers ("transfers" in ``haul_carrier_stock.source``), and the carrier's
own total is kept beside it so the page can say how much of the cargo the
journal accounts for. A figure that comes from the game itself replaces the
added-up one when it arrives (a later step).

A transfer counts only when the member is docked at their own carrier: the
last ``Docked`` before it is at a ``FleetCarrier`` whose market number is the
number of a carrier the member's ``CarrierStats`` has named. A new game
session (``LoadGame``) forgets where the member was docked, because the game
does not write a ``Docked`` line when it starts with the ship already docked.
Transfers at any other carrier are left alone, and so are transfers made
before any status line of the member's carrier has reached the site (the
journal does not say whose a carrier is until then).

Sending the same journals again changes nothing: a good's figure moves only
for a transfer later than the last one already applied to it. Transfers of
one good in the same second in one batch are added together first. A transfer
that would take a good below nothing leaves it at nothing and marks it
``does_not_add_up``: the carrier held more of it than the journal has seen
arrive.

All SQL is parameterised.
"""
from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Mapping, Optional, Sequence

from .readings import MAX_TONNES, Refused, _market_id, _whole, symbol_of

CARRIER_STATS = "CarrierStats"
CARGO_TRANSFER = "CargoTransfer"
LOAD_GAME = "LoadGame"
FLEET_CARRIER = "FleetCarrier"
_CALLSIGN = re.compile(r"[A-Z0-9]{3}-[A-Z0-9]{3}\Z")
# The direction words the game writes in a CargoTransfer.
TO_CARRIER = "tocarrier"
TO_SHIP = "toship"


@dataclass(frozen=True)
class Stats:
    carrier_id: int
    callsign: Optional[str]
    cargo_t: int


def stats_of(event: Mapping[str, Any]) -> Stats:
    """The carrier's number, call sign and total cargo from a ``CarrierStats``
    event."""
    carrier_id = _market_id(event.get("CarrierID"))
    usage = event.get("SpaceUsage")
    if not isinstance(usage, Mapping):
        raise Refused("the carrier's space usage is missing")
    cargo = _whole(usage.get("Cargo"), MAX_TONNES, "the carrier's cargo")
    callsign = event.get("Callsign")
    if not isinstance(callsign, str) or not _CALLSIGN.fullmatch(callsign):
        callsign = None
    return Stats(carrier_id, callsign, cargo)


def transfers_of(event: Mapping[str, Any]) -> list[tuple[str, int]]:
    """Each good a ``CargoTransfer`` moves, with the change to the carrier:
    plus for goods put on it, minus for goods taken off it."""
    moves = event.get("Transfers")
    if not isinstance(moves, list) or not 0 < len(moves) <= 200:
        raise Refused("the transfer lists no goods")
    found = []
    for move in moves:
        if not isinstance(move, Mapping):
            raise Refused("a transferred good is not an object")
        symbol = symbol_of(move.get("Type"))
        count = _whole(move.get("Count"), MAX_TONNES, "a transferred amount")
        direction = move.get("Direction")
        if direction == TO_CARRIER:
            found.append((symbol, count))
        elif direction == TO_SHIP:
            found.append((symbol, -count))
        else:
            raise Refused("a transfer is neither to the carrier nor to the ship")
    return found


def carrier_dock(event: Optional[Mapping[str, Any]]) -> Optional[int]:
    """The market number of the fleet carrier a ``Docked`` event is at, or
    None when it is at anything else."""
    if not isinstance(event, Mapping) or event.get("event") != "Docked":
        return None
    if event.get("StationType") != FLEET_CARRIER:
        return None
    try:
        return _market_id(event.get("MarketID"))
    except Refused:
        return None


async def known_ids(conn: Any, account_id: uuid.UUID) -> set[int]:
    """The numbers of the carriers the member's journal has named before."""
    rows = await conn.fetch(
        "SELECT carrier_id FROM v3_private.haul_carrier WHERE owner_account_id = $1", account_id)
    return {row["carrier_id"] for row in rows}


async def keep_stats(conn: Any, account_id: uuid.UUID, stats: Stats, moment: datetime) -> bool:
    """Keep the carrier's call sign and total unless the row has them from a
    status line as new or newer."""
    return bool(await conn.fetchval(
        """
        INSERT INTO v3_private.haul_carrier AS carrier
               (owner_account_id, carrier_id, callsign, total_cargo_t, total_seen_at)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (owner_account_id, carrier_id) DO UPDATE
           SET callsign = excluded.callsign,
               total_cargo_t = excluded.total_cargo_t,
               total_seen_at = excluded.total_seen_at
         WHERE carrier.total_seen_at IS NULL OR carrier.total_seen_at < excluded.total_seen_at
        RETURNING true
        """,
        account_id, stats.carrier_id, stats.callsign, stats.cargo_t, moment))


async def apply_move(conn: Any, account_id: uuid.UUID, carrier_id: int, symbol: str,
                     change: int, moment: datetime) -> bool:
    """Add a transfer to the carrier's figure for the good, unless that figure
    already has a transfer, or a figure from the game, as new or newer."""
    if change == 0:
        return False
    return bool(await conn.fetchval(
        """
        INSERT INTO v3_private.haul_carrier_stock AS stock
               (owner_account_id, carrier_id, symbol, tonnes, source, source_at, changed_at, does_not_add_up)
        VALUES ($1, $2, $3, least(greatest($4::integer, 0), $6::integer), 'transfers', $5, NULL, $4::integer < 0)
        ON CONFLICT (owner_account_id, carrier_id, symbol) DO UPDATE
           SET tonnes = least(greatest(stock.tonnes + $4::integer, 0), $6::integer),
               changed_at = $5,
               does_not_add_up = stock.does_not_add_up OR stock.tonnes + $4::integer < 0
         WHERE $5 > coalesce(stock.changed_at, stock.source_at)
        RETURNING true
        """,
        account_id, carrier_id, symbol, change, moment, MAX_TONNES))


# A fleet carrier's cargo space, which no figure typed for it may pass.
CARRIER_CAPACITY_T = 25_000


async def newest_carrier(conn: Any, account_id: uuid.UUID) -> Optional[int]:
    """The number of the member's carrier whose status line was seen last, or
    None when the journal has named none. A commander owns one carrier; the
    newest is taken should the tables ever hold more."""
    return await conn.fetchval(
        "SELECT carrier_id FROM v3_private.haul_carrier WHERE owner_account_id = $1 "
        "ORDER BY total_seen_at DESC NULLS LAST, carrier_id LIMIT 1", account_id)


async def set_typed(conn: Any, account_id: uuid.UUID, carrier_id: int,
                    goods: Sequence[tuple[str, int]], moment: datetime) -> int:
    """Keep what the member typed for each good, as the carrier holds it now.
    A typed figure replaces whatever was there and starts the good afresh:
    only transfers made after ``moment`` are added to it, so sending the
    journal again never moves it back. A transfer stamped before ``moment``
    is taken to be in the figure already."""
    symbols = [symbol for symbol, _ in goods]
    tonnes = [min(max(count, 0), CARRIER_CAPACITY_T) for _, count in goods]
    rows = await conn.fetch(
        """
        INSERT INTO v3_private.haul_carrier_stock AS stock
               (owner_account_id, carrier_id, symbol, tonnes, source, source_at, changed_at, does_not_add_up)
        SELECT $1, $2, typed.symbol, typed.tonnes, 'typed', $5, NULL, false
          FROM unnest($3::text[], $4::integer[]) AS typed(symbol, tonnes)
        ON CONFLICT (owner_account_id, carrier_id, symbol) DO UPDATE
           SET tonnes = excluded.tonnes, source = 'typed', source_at = excluded.source_at,
               changed_at = NULL, does_not_add_up = false
        RETURNING 1
        """,
        account_id, carrier_id, symbols, tonnes, moment)
    return len(rows)
