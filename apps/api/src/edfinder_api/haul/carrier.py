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
session (``LoadGame``) forgets where the member was docked. The game does not
write a ``Docked`` line when it starts with the ship already docked; it writes
a ``Location`` line with Docked true instead, and that is read the same way.
Transfers at any other carrier are left alone, and so are transfers made
before any status line of the member's carrier has reached the site (the
journal does not say whose a carrier is until then).

What the journal cannot give, the game can: Frontier's own list of the goods on
a carrier, which EDMC fetches for the plugin (``capi_fleetcarrier``) and the
plugin sends as one ``CapiFleetCarrier`` line. It is the carrier's real stock,
so it replaces every good's figure for that carrier ("frontier" in
``haul_carrier_stock.source``, goods not on its list set to nothing), and the
transfers made after it are added on top, as with a typed figure. A list with
no goods on it is a list too: whatever is put on the carrier after it is counted
from nothing (``_NOTHING_ABOARD_SQL``). Adding up
transfers alone cannot be trusted to stay right: one missed or repeated line
moves a figure for good, so a carrier whose figures are only added up has no
starting figure, and the page does not take them off what is still to buy
(builds.py).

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
from functools import cache
from typing import Any, Iterable, Mapping, Optional, Protocol, Sequence, TypeVar

from edfinder_api.cpe.cargo import good_names
from edfinder_api.journal.commanders import verified_commanders

from . import removed
from .readings import MAX_TONNES, Refused, _market_id, _whole, is_docking, symbol_of

CARRIER_STATS = "CarrierStats"
CARGO_TRANSFER = "CargoTransfer"
LOAD_GAME = "LoadGame"
FLEET_CARRIER = "FleetCarrier"
_CALLSIGN = re.compile(r"[A-Z0-9]{3}-[A-Z0-9]{3}\Z")
# The direction words the game writes in a CargoTransfer.
TO_CARRIER = "tocarrier"
TO_SHIP = "toship"
# The line the plugin makes from EDMC's copy of Frontier's list of a carrier's goods.
CAPI_CARGO = "CapiFleetCarrier"
# The most goods (stacks of one good added together) such a line may name: the
# carrier's list holds every good ever put on it, construction goods or not.
MAX_CAPI_GOODS = 600


@dataclass(frozen=True)
class Stats:
    carrier_id: int
    callsign: Optional[str]
    cargo_t: int
    # The most cargo the carrier can hold: its free space plus the cargo aboard
    # in the same line. None when the line gives no free space.
    capacity_t: Optional[int] = None
    # The tritium in its tank. None when the line does not say: the plugin sends
    # it since December 2026.
    fuel_t: Optional[int] = None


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
    return Stats(carrier_id, callsign, cargo, _capacity_of(usage, cargo), _fuel_of(event.get("FuelLevel")))


# A tank holds 1,000 t. The bound of the column it is kept in.
MOST_FUEL_T = 10_000


def _fuel_of(level: Any) -> Optional[int]:
    if isinstance(level, bool) or not isinstance(level, int) or not 0 <= level <= MOST_FUEL_T:
        return None
    return level


def _capacity_of(usage: Mapping[str, Any], cargo: int) -> Optional[int]:
    """What the carrier can hold: its free space plus the cargo aboard. A line
    without a usable free space gives None, never a guess, and so does a sum no
    carrier could have."""
    free = usage.get("FreeSpace")
    if isinstance(free, bool) or not isinstance(free, int) or free < 0:
        return None
    capacity = free + cargo
    return capacity if capacity <= CARRIER_CAPACITY_T else None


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


@dataclass(frozen=True)
class Snapshot:
    """The goods on a carrier, as the game lists them: tonnes by symbol."""
    callsign: str
    goods: Mapping[str, int]


def _squeezed(name: str) -> str:
    """A name in lower case with everything but letters, digits and
    underscores taken out: 'Liquid oxygen' gives 'liquidoxygen'."""
    return re.sub(r"[^a-z0-9_]", "", name.lower())


@cache
def _shown_as() -> Mapping[str, str]:
    """Each construction good's symbol, by its shown name squeezed. For 50 of
    the 55 goods the squeezed name is the symbol; for five it is not
    ('Agri-Medicines' is ``agriculturalmedicines``, 'H.E. Suits' is
    ``hazardousenvironmentsuits``, 'Microbial Furnaces' is
    ``heliostaticfurnaces``, 'Muon Imager' is ``mutomimager``, 'Land Enrichment
    Systems' is ``terrainenrichmentsystems``), and a list that names those by
    the shown name would otherwise get a good no build asks for, and set the
    one that is asked for to nothing."""
    return {_squeezed(shown): symbol for symbol, shown in good_names().items()}


def _symbol_of_stack(name: Any) -> Optional[str]:
    """The symbol of the good a stack names, or None when the name is not one
    the game writes (the carrier's list also holds goods that are not for
    construction, and those are left out)."""
    if not isinstance(name, str):
        return None
    known = _shown_as().get(_squeezed(name))
    if known is not None:
        return known
    try:
        return symbol_of(name)
    except Refused:
        pass
    # A name with spaces or stops in it is the good's symbol with those taken out.
    try:
        return symbol_of(_squeezed(name))
    except Refused:
        return None


def snapshot_of(event: Mapping[str, Any]) -> Snapshot:
    """The call sign and the goods from a ``CapiFleetCarrier`` line.

    The plugin sends each stack as the game lists it (``Name``, ``Count``); the
    same good may come in several stacks, which are added together. A good's
    name may be the symbol ('liquidoxygen'), have '$' and '_name;' round it, or
    be the name the game shows ('Liquid oxygen', 'H.E. Suits': five of the
    construction goods are shown under a name that is not their symbol, see
    ``_shown_as``); one that is not a name the game writes is left out, since
    the carrier's list also holds goods that are not for construction. A
    carrier cannot hold more than its space, so a list that adds up to more is
    refused."""
    callsign = event.get("Callsign")
    if not isinstance(callsign, str) or not _CALLSIGN.fullmatch(callsign):
        raise Refused("the carrier's call sign is missing")
    stacks = event.get("Cargo")
    if not isinstance(stacks, list) or len(stacks) > 10 * MAX_CAPI_GOODS:
        raise Refused("the carrier's goods are not a list")
    goods: dict[str, int] = {}
    for stack in stacks:
        if not isinstance(stack, Mapping):
            raise Refused("a stack of goods is not an object")
        count = _whole(stack.get("Count"), MAX_TONNES, "a stack's amount")
        symbol = _symbol_of_stack(stack.get("Name"))
        if symbol is None:
            continue
        goods[symbol] = goods.get(symbol, 0) + count
    if len(goods) > MAX_CAPI_GOODS:
        raise Refused("the carrier's list names too many goods")
    if sum(goods.values()) > CARRIER_CAPACITY_T:
        raise Refused("the carrier's goods add up to more than a carrier can hold")
    return Snapshot(callsign, goods)


def carrier_dock(event: Optional[Mapping[str, Any]]) -> Optional[int]:
    """The market number of the fleet carrier a ``Docked`` event (or a
    ``Location`` written while docked) is at, or None when it is at anything
    else, or is a ``Location`` with the ship not docked."""
    if not is_docking(event) or not isinstance(event, Mapping):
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


_OWNER_AND_ROOM = False


async def has_owner_and_room(conn: Any) -> bool:
    """Whether migration 039 has added the owner and capacity columns. Asked
    before anything is written to them, so a build that is live before the
    migration is applied keeps working as it did. Once yes, always yes."""
    global _OWNER_AND_ROOM
    if not _OWNER_AND_ROOM:
        _OWNER_AND_ROOM = bool(await conn.fetchval(
            "SELECT count(*) = 3 FROM pg_attribute "
            "WHERE attrelid = to_regclass('v3_private.haul_carrier') "
            "AND attname IN ('journal_fid', 'cargo_capacity_t', 'cargo_capacity_at') "
            "AND NOT attisdropped"))
    return _OWNER_AND_ROOM


_FUEL = False


async def has_fuel(conn: Any) -> bool:
    """Whether migration 058 has added the columns for the tank. Asked before
    they are read or written, as ``has_owner_and_room`` is."""
    global _FUEL
    if not _FUEL:
        _FUEL = bool(await conn.fetchval(
            "SELECT count(*) = 2 FROM pg_attribute WHERE attrelid = to_regclass('v3_private.haul_carrier') "
            "AND attname IN ('fuel_t', 'fuel_at') AND NOT attisdropped"))
    return _FUEL


async def keep_stats(conn: Any, account_id: uuid.UUID, stats: Stats, moment: datetime,
                     journal_fid: Optional[str] = None) -> bool:
    """Keep what a status line says: the cargo (``_keep_cargo``), and what is
    in the tank unless a line as new has said so. A line whose cargo is kept
    already can still fill in the tank: the same journals sent again by a
    plugin that sends it."""
    kept = await _keep_cargo(conn, account_id, stats, moment, journal_fid)
    if stats.fuel_t is None:
        return kept
    return await keep_fuel(conn, account_id, stats.carrier_id, stats.fuel_t, moment) or kept


async def keep_fuel(conn: Any, account_id: uuid.UUID, carrier_id: int, fuel_t: int, moment: datetime) -> bool:
    """Keep what is in the tank, unless something as new has said so. The
    game's status line and Frontier's own answer both come here, and the newest
    figure counts whichever it is from."""
    if not await has_fuel(conn):
        return False
    return bool(await conn.fetchval(
        "UPDATE v3_private.haul_carrier SET fuel_t = $3, fuel_at = $4 "
        " WHERE owner_account_id = $1 AND carrier_id = $2 AND (fuel_at IS NULL OR fuel_at < $4) RETURNING true",
        account_id, carrier_id, fuel_t, moment))


async def _keep_cargo(conn: Any, account_id: uuid.UUID, stats: Stats, moment: datetime,
                      journal_fid: Optional[str] = None) -> bool:
    """Keep the carrier's call sign and total unless the row has them from a
    status line as new or newer. With migration 039 applied it also keeps the
    owner (the commander whose line it is) and what the carrier can hold; a
    line that does not say keeps what the row already has.

    What the carrier can hold is kept from the newest line that gives it, which
    need not be newer than the total: a row whose total was kept before
    migration 039 had no room at all until the game wrote another status line,
    however often the same journals were sent again. So a line that is not
    newer than the total still fills in the room, and the owner, where the row
    has none or an older one."""
    if await has_owner_and_room(conn):
        kept = bool(await conn.fetchval(
            """
            INSERT INTO v3_private.haul_carrier AS carrier
                   (owner_account_id, carrier_id, callsign, total_cargo_t, total_seen_at,
                    journal_fid, cargo_capacity_t, cargo_capacity_at)
            VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $7::integer,
                    CASE WHEN $7::integer IS NULL THEN NULL ELSE $5::timestamptz END)
            ON CONFLICT (owner_account_id, carrier_id) DO UPDATE
               SET callsign = excluded.callsign,
                   total_cargo_t = excluded.total_cargo_t,
                   total_seen_at = excluded.total_seen_at,
                   journal_fid = coalesce(excluded.journal_fid, carrier.journal_fid),
                   cargo_capacity_t = coalesce(excluded.cargo_capacity_t, carrier.cargo_capacity_t),
                   cargo_capacity_at = CASE WHEN excluded.cargo_capacity_t IS NULL
                                            THEN carrier.cargo_capacity_at ELSE excluded.cargo_capacity_at END
             WHERE carrier.total_seen_at IS NULL OR carrier.total_seen_at < excluded.total_seen_at
            RETURNING true
            """,
            account_id, stats.carrier_id, stats.callsign, stats.cargo_t, moment,
            journal_fid, stats.capacity_t))
        if not kept:
            await conn.execute(
                """
                UPDATE v3_private.haul_carrier
                   SET cargo_capacity_t = CASE WHEN $3::integer IS NOT NULL
                                                    AND (cargo_capacity_at IS NULL
                                                         OR cargo_capacity_at < $4::timestamptz)
                                               THEN $3::integer ELSE cargo_capacity_t END,
                       cargo_capacity_at = CASE WHEN $3::integer IS NOT NULL
                                                     AND (cargo_capacity_at IS NULL
                                                          OR cargo_capacity_at < $4::timestamptz)
                                                THEN $4::timestamptz ELSE cargo_capacity_at END,
                       journal_fid = coalesce(journal_fid, $5)
                 WHERE owner_account_id = $1 AND carrier_id = $2
                   AND (($3::integer IS NOT NULL
                         AND (cargo_capacity_at IS NULL OR cargo_capacity_at < $4::timestamptz))
                        OR (journal_fid IS NULL AND $5::text IS NOT NULL))
                """,
                account_id, stats.carrier_id, stats.capacity_t, moment, journal_fid)
        return kept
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


async def tag_owner(conn: Any, account_id: uuid.UUID, carrier_id: int, journal_fid: str) -> None:
    """Note which commander owns the carrier, when a list of its goods came
    from that commander (the plugin's, or Frontier's own for the commander the
    site asked). Does nothing before migration 039, or when it is already so."""
    if not await has_owner_and_room(conn):
        return
    await conn.execute(
        "UPDATE v3_private.haul_carrier SET journal_fid = $3 "
        "WHERE owner_account_id = $1 AND carrier_id = $2 AND journal_fid IS DISTINCT FROM $3",
        account_id, carrier_id, journal_fid)


async def apply_move(conn: Any, account_id: uuid.UUID, carrier_id: int, symbol: str,
                     change: int, moment: datetime) -> bool:
    """Add a transfer to the carrier's figure for the good, unless that figure
    already has a transfer, or a figure from the game, as new or newer.

    A good the carrier has no figure for yet gets one only when the game's
    list of the carrier is not newer than the transfer. The list holds every
    good aboard, so a good it does not name is at nothing from the list's
    time on, and an older transfer of it (sent again with "Send past
    journals") is in that nothing already: without this it would add stock
    the carrier does not have."""
    if change == 0:
        return False
    return bool(await conn.fetchval(
        """
        INSERT INTO v3_private.haul_carrier_stock AS stock
               (owner_account_id, carrier_id, symbol, tonnes, source, source_at, changed_at, does_not_add_up)
        SELECT $1, $2, $3, least(greatest($4::integer, 0), $6::integer), 'transfers', $5, NULL, $4::integer < 0
         WHERE NOT EXISTS (SELECT 1 FROM v3_private.haul_carrier_stock AS listed
                            WHERE listed.owner_account_id = $1 AND listed.carrier_id = $2
                              AND listed.source = 'frontier' AND listed.source_at >= $5)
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


# -- the carriers a member has now -----------------------------------------------------------


class _Owned(Protocol):
    @property
    def journal_fid(self) -> Optional[str]: ...


_Row = TypeVar("_Row", bound=_Owned)


def one_each(rows: Iterable[_Row]) -> list[_Row]:
    """One carrier for each commander: the first in ``rows``, which are the
    newest first. A commander can own one at a time, so another is one they had
    before. Those whose commander is not known are all kept."""
    kept: list[_Row] = []
    owners: set[str] = set()
    for row in rows:
        if row.journal_fid is not None:
            if row.journal_fid in owners:
                continue
            owners.add(row.journal_fid)
        kept.append(row)
    return kept


@dataclass(frozen=True)
class Mine:
    """A fleet carrier the member has now."""
    carrier_id: int
    callsign: str
    # The commander who owns it, and what it can hold; None until known.
    journal_fid: Optional[str]
    capacity_t: Optional[int]
    # The cargo its own status line gave, and when.
    total_t: Optional[int]
    total_at: Optional[datetime]
    # When the game's own list of its goods was last read.
    listed_at: Optional[datetime]


async def mine_now(conn: Any, account_id: uuid.UUID) -> list[Mine]:
    """The fleet carriers the member has now: what every part of the Haul page
    counts, shows and keeps typed figures for. In the order of their numbers.

    The game writes no line that a carrier was sold or scrapped, and a carrier
    the member had before keeps its row and its goods. So of each commander's
    only the one whose status line is the newest counts, and none that has been
    given up since the game last said anything of it (``give_up``). Nor does a
    carrier of a commander who has left the account, or a squadron's: that one
    writes the same status line, with a call sign of another shape, which the
    row does not keep."""
    extra = "journal_fid, cargo_capacity_t" if await has_owner_and_room(conn) else (
        "NULL::text AS journal_fid, NULL::integer AS cargo_capacity_t")
    rows = await conn.fetch(
        "SELECT carrier_id, callsign, " + extra + ", total_cargo_t, total_seen_at, "
        "       (SELECT max(stock.source_at) FROM v3_private.haul_carrier_stock AS stock "
        "         WHERE stock.owner_account_id = carrier.owner_account_id "
        "           AND stock.carrier_id = carrier.carrier_id AND stock.source = 'frontier') AS listed_at "
        "  FROM v3_private.haul_carrier AS carrier "
        " WHERE owner_account_id = $1 AND callsign IS NOT NULL "
        " ORDER BY total_seen_at DESC NULLS LAST, carrier_id", account_id)
    linked = {one["journal_fid"] for one in await verified_commanders(conn, account_id)}
    gone = await removed.removed(conn, account_id)

    def given_up(one: Mine) -> bool:
        told = max((at for at in (one.total_at, one.listed_at) if at is not None), default=None)
        return one.carrier_id in gone and (told is None or told <= gone[one.carrier_id])

    newest = one_each(one for one in (Mine(*row.values()) for row in rows)
                      if one.journal_fid is None or one.journal_fid in linked)
    return sorted((one for one in newest if not given_up(one)), key=lambda one: one.carrier_id)


async def give_up(conn: Any, account_id: uuid.UUID, now: datetime, *, carrier_id: Optional[int] = None,
                  journal_fid: Optional[str] = None) -> bool:
    """The member no longer has this carrier, or this commander has none. Its
    row and its goods stay as they are, and it counts again once the game says
    something of it that is newer. False: no such carrier of the member's.

    Kept in the table of the builds taken off the list (haul/removed.py): a
    carrier's number is a market number too, which no construction site has."""
    if carrier_id is None and (journal_fid is None or not await has_owner_and_room(conn)):
        return False
    column, value = ("carrier_id", carrier_id) if carrier_id is not None else ("journal_fid", journal_fid)
    return bool(await conn.fetch(
        "INSERT INTO v3_private.haul_build_removed AS gone (owner_account_id, market_id, removed_at) "
        "SELECT owner_account_id, carrier_id, greatest($3::timestamptz, total_seen_at) "
        "  FROM v3_private.haul_carrier WHERE owner_account_id = $1 AND " + column + " = $2 "
        "ON CONFLICT (owner_account_id, market_id) DO UPDATE "
        "   SET removed_at = greatest(gone.removed_at, excluded.removed_at) RETURNING 1",
        account_id, value, now))


async def take_back(conn: Any, account_id: uuid.UUID, carrier_id: int) -> bool:
    """The member has it after all. False: no such carrier of theirs."""
    await conn.execute("DELETE FROM v3_private.haul_build_removed WHERE owner_account_id = $1 AND market_id = $2",
                       account_id, carrier_id)
    return carrier_id in await known_ids(conn, account_id)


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


async def carrier_of(conn: Any, account_id: uuid.UUID, callsign: str) -> Optional[int]:
    """The number of the member's carrier with this call sign, as a status
    line named it, or None."""
    return await conn.fetchval(
        "SELECT carrier_id FROM v3_private.haul_carrier WHERE owner_account_id = $1 AND callsign = $2 "
        "ORDER BY total_seen_at DESC NULLS LAST LIMIT 1", account_id, callsign)


# What says that a carrier's list has been read when there was nothing on it: one
# good, at nothing, which is what the list says of every good. One that has a
# figure already is not taken, and none where a list was kept before. Nor where
# transfers from before the list and after it are added up in one figure: that
# one is not counted from nothing, so it waits for the next list, as ever.
_NOTHING_ABOARD_SQL = """
INSERT INTO v3_private.haul_carrier_stock
       (owner_account_id, carrier_id, symbol, tonnes, source, source_at, changed_at, does_not_add_up)
SELECT $1, $2, good.symbol, 0, 'frontier', $4, NULL, false
  FROM unnest($3::text[]) WITH ORDINALITY AS good(symbol, place)
 WHERE NOT EXISTS (SELECT 1 FROM v3_private.haul_carrier_stock AS kept
                    WHERE kept.owner_account_id = $1 AND kept.carrier_id = $2
                      AND (kept.symbol = good.symbol OR kept.source = 'frontier'
                           OR (kept.source = 'transfers' AND kept.source_at <= $4)))
 ORDER BY good.place
 LIMIT 1
RETURNING true
"""


async def set_frontier(conn: Any, account_id: uuid.UUID, carrier_id: int,
                       goods: Mapping[str, int], moment: datetime) -> bool:
    """Keep the game's own list of what is on the carrier, taken at ``moment``.

    Each good on the list is set to its figure and starts afresh from it: only
    transfers made after ``moment`` are added, so sending the journals again
    never moves it back. Every other good of the carrier is set to nothing,
    since the list holds all that is aboard. A list older than a figure
    already kept (the same list again, a newer one, or a transfer after it)
    leaves that good alone. Returns whether any figure was set."""
    symbols = list(goods)
    tonnes = [min(goods[symbol], CARRIER_CAPACITY_T) for symbol in symbols]
    listed = await conn.fetch(
        """
        INSERT INTO v3_private.haul_carrier_stock AS stock
               (owner_account_id, carrier_id, symbol, tonnes, source, source_at, changed_at, does_not_add_up)
        SELECT $1, $2, listed.symbol, listed.tonnes, 'frontier', $5, NULL, false
          FROM unnest($3::text[], $4::integer[]) AS listed(symbol, tonnes)
        ON CONFLICT (owner_account_id, carrier_id, symbol) DO UPDATE
           SET tonnes = excluded.tonnes, source = 'frontier', source_at = excluded.source_at,
               changed_at = NULL, does_not_add_up = false
         WHERE excluded.source_at > coalesce(stock.changed_at, stock.source_at)
        RETURNING 1
        """,
        account_id, carrier_id, symbols, tonnes, moment)
    gone = await conn.fetch(
        """
        UPDATE v3_private.haul_carrier_stock
           SET tonnes = 0, source = 'frontier', source_at = $4, changed_at = NULL, does_not_add_up = false
         WHERE owner_account_id = $1 AND carrier_id = $2 AND NOT (symbol = ANY($3::text[]))
           AND $4 > coalesce(changed_at, source_at)
        RETURNING 1
        """,
        account_id, carrier_id, symbols, moment)
    if not symbols and not gone:
        # Tritium first: it is not for building, so no typed figure takes its place.
        return bool(await conn.fetchval(
            _NOTHING_ABOARD_SQL, account_id, carrier_id, ["tritium", *sorted(good_names())], moment))
    return bool(listed or gone)
