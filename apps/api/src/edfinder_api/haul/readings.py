"""Construction-site readings from ED-Finder's EDMC plugin ("Haul — design",
step 2b).

The first rule of Haul: a site's list is the game's own. Each time a player
docks at a construction site the game writes ``ColonisationConstructionDepot``
to the journal: for each good, how much is needed and how much has been
delivered so far, by everyone. A reading is kept only when it differs from the
member's reading of the same site just before it in time, because the game
writes the same list again every few seconds while the player stays docked.
Deliveries are never added up.

The depot event names no system or station, so the site's system and name are
taken from the ``Docked`` event with the same market number: the plugin's last
``Docked`` before the batch, or one inside it. A ``Docked`` at a site also
fills in the name of the member's earlier readings of that site that lack it.

The hold size comes from the newest ``Loadout`` of a ship with a cargo hold
(its ``CargoCapacity``), for the Haul page's trips (step 4). A ship with no
hold (a fighter, or a combat ship with none fitted) leaves it as it is, so
trips are still counted at the member's hauler. So does a ship whose hold is
under ``HAULER_HOLD_T`` while the size kept is a hauler's: trips are never
counted at a Viper's 6 t because its ``Loadout`` was the last one written. A
hauler's size is kept before a smaller ship's whatever their times (so "send
past journals" corrects a size that a small ship set first), and between two
of the same kind the newer ``Loadout`` is kept and an older one never replaces
it, so "send past journals" can send old ones safely. The size is kept for the
whole account, and, once migration 040 has made the table for it, for each
commander too (the plugin sends every batch as one commander, by the journal's
FID), by the same rules, so that two commanders who fly different ships each
have a size of their own.

What is in the hold comes from the game's ``Cargo`` line for the ship (not the
SRV). The game writes one whenever the hold changes, but lists the goods in it
only in the first of a session; after that the line gives the count alone and
the list goes to the file ``Cargo.json``, which holds only the newest. The
plugin puts that list into the line when the two have the same time. So a line
says one of three things: the goods in the hold; that the hold is empty (a
count of nothing); or that the hold has changed to something the line does not
say. The newest line is kept, and the third kind takes away what was kept
before it: a hold that may have been sold or delivered since is not shown as
still aboard. The hold is the account's (the table has one row for a member),
so with two commanders it is that of whichever the game last wrote for.

The member's own fleet carrier is kept from ``CarrierStats`` and
``CargoTransfer`` (haul/carrier.py, step 7), and from the game's own list of the
goods on it, which the plugin sends as ``CapiFleetCarrier``.

The systems the member has claimed are kept from ``ColonisationSystemClaim``
(haul/claims.py, migration 037), so that the page lists the member's own
builds. Only the kinds in ``KINDS`` may be sent. The other kinds there
(deliveries, and the rest of the carrier and cargo events) are accepted and
left for later steps; "send past journals" sends them again then.

All SQL is parameterised.
"""
from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Mapping, Optional, Sequence

DEPOT = "ColonisationConstructionDepot"
DOCKED = "Docked"
# Written when the game starts (or the commander is brought back) at a place:
# with Docked true when the ship is at a station. The game writes no Docked
# line for a session that starts docked, so this is where that is known.
LOCATION = "Location"
LOADOUT = "Loadout"
# The game's line for what a vessel holds; ``Vessel`` says which.
CARGO = "Cargo"
SHIP = "Ship"
KINDS = frozenset({
    DEPOT, DOCKED, LOCATION,
    "ColonisationContribution", "ColonisationSystemClaim", "ColonisationSystemClaimRelease",
    "ColonisationBeaconDeployed",
    "Loadout", "Cargo", "CargoTransfer", "CarrierStats", "CarrierBuy", "MarketBuy", "MarketSell",
    "Commander", "LoadGame",
    # Not a journal line: the plugin makes it from EDMC's copy of Frontier's list of the goods on the
    # member's carrier (haul/carrier.py).
    "CapiFleetCarrier",
})

MAX_GOODS = 200
MAX_HOLD = 100_000
# A ship with at least this much hold is a hauler; one with less is not what
# trips are counted at once a hauler has been seen.
HAULER_HOLD_T = 100
MAX_TONNES = 10_000_000
MAX_CREDITS = 1_000_000_000
BIGINT_MAX = 2 ** 63 - 1
_SYMBOL = re.compile(r"[a-z0-9_]{1,80}\Z")


class Refused(ValueError):
    """An event that is not what the game writes."""


def symbol_of(name: Any) -> str:
    """The good's symbol in lower case: '$aluminium_name;' and 'Aluminium'
    both give 'aluminium'."""
    if not isinstance(name, str):
        raise Refused("a good's name is not text")
    text = name.strip()
    if text.startswith("$") and text.endswith("_name;"):
        text = text[1:-len("_name;")]
    text = text.lower()
    if not _SYMBOL.fullmatch(text):
        raise Refused("a good's name is not one the game writes")
    return text


def _whole(value: Any, top: int, what: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= top:
        raise Refused("%s is not a whole number in range" % what)
    return value


def _market_id(value: Any) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 0 < value <= BIGINT_MAX:
        raise Refused("MarketID is not a market number")
    return value


# How far ahead of the site's own clock an event's time may be. Every figure
# keeps the time of the newest line it took, and a line is only taken when it
# is newer, so one line dated far ahead (a PC with a wrong clock) would hold
# that figure still until that date. A day is far more than any clock drifts.
MAX_AHEAD = timedelta(days=1)


def when(event: Mapping[str, Any]) -> datetime:
    stamp = event.get("timestamp")
    if not isinstance(stamp, str) or len(stamp) > 40:
        raise Refused("the event has no time")
    try:
        moment = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    except ValueError:
        raise Refused("the event's time is not a time") from None
    if moment.tzinfo is None:
        raise Refused("the event's time has no time zone")
    if moment > datetime.now(timezone.utc) + MAX_AHEAD:
        raise Refused("the event's time is more than a day ahead of the site's clock")
    return moment


@dataclass(frozen=True)
class Site:
    market_id: int
    system_id64: int
    name: str
    kind: Optional[str]


def is_docking(event: Optional[Mapping[str, Any]]) -> bool:
    """Whether the line puts the ship at a station: a ``Docked`` line, or a
    ``Location`` line written with Docked true."""
    if not isinstance(event, Mapping):
        return False
    kind = event.get("event")
    return kind == DOCKED or (kind == LOCATION and event.get("Docked") is True)


def site_of(event: Optional[Mapping[str, Any]]) -> Optional[Site]:
    """The station a ``Docked`` event (or a ``Location`` written while docked)
    names, or None when it is not one."""
    if not is_docking(event):
        return None
    try:
        market = _market_id(event.get("MarketID"))
        system = event.get("SystemAddress")
        if isinstance(system, bool) or not isinstance(system, int) or not 0 < system <= BIGINT_MAX:
            return None
    except Refused:
        return None
    name = event.get("StationName")
    kind = event.get("StationType")
    if not isinstance(name, str) or not name.strip() or len(name) > 200:
        return None
    if not isinstance(kind, str) or not kind.strip() or len(kind) > 60:
        kind = None
    return Site(market, system, name.strip(), kind.strip() if kind else None)


@dataclass(frozen=True)
class Reading:
    market_id: int
    read_at: datetime
    progress: float
    complete: bool
    failed: bool
    needs: list = field(hash=False)


def reading_of(event: Mapping[str, Any]) -> Reading:
    """The game's list from one ``ColonisationConstructionDepot`` event."""
    market = _market_id(event.get("MarketID"))
    progress = event.get("ConstructionProgress")
    if isinstance(progress, bool) or not isinstance(progress, (int, float)) or not 0 <= progress <= 1:
        raise Refused("ConstructionProgress is not between 0 and 1")
    complete, failed = event.get("ConstructionComplete"), event.get("ConstructionFailed")
    if not isinstance(complete, bool) or not isinstance(failed, bool):
        raise Refused("ConstructionComplete or ConstructionFailed is not true or false")
    goods = event.get("ResourcesRequired")
    if not isinstance(goods, list) or len(goods) > MAX_GOODS:
        raise Refused("ResourcesRequired is not a list of goods")
    needs = {}
    for good in goods:
        if not isinstance(good, Mapping):
            raise Refused("a good is not a record")
        symbol = symbol_of(good.get("Name"))
        if symbol in needs:
            raise Refused("a good is listed twice")
        needs[symbol] = {
            "symbol": symbol,
            "required": _whole(good.get("RequiredAmount"), MAX_TONNES, "RequiredAmount"),
            "provided": _whole(good.get("ProvidedAmount"), MAX_TONNES, "ProvidedAmount"),
            "payment": _whole(good.get("Payment"), MAX_CREDITS, "Payment"),
        }
    return Reading(market, when(event), float(progress), complete, failed,
                   [needs[symbol] for symbol in sorted(needs)])


def hold_size_of(event: Mapping[str, Any]) -> Optional[int]:
    """The hold size, in tonnes, a ``Loadout`` event gives, or None for a
    ship with no hold (no CargoCapacity, or 0)."""
    if event.get("CargoCapacity") is None:
        return None
    return _whole(event.get("CargoCapacity"), MAX_HOLD, "CargoCapacity") or None


# A hold of goods the line does not list: see ``hold_of``.
NOT_SAID = None


def hold_of(event: Mapping[str, Any]) -> Optional[tuple[Optional[list[dict]]]]:
    """What a ``Cargo`` line says is in the ship's hold, in a one-item tuple:
    each good's symbol and tonnes (an empty list for an empty hold), or
    ``NOT_SAID`` when the line gives a count above nothing and no list.
    None for a line about another vessel (the SRV), which says nothing of the
    hold."""
    if event.get("Vessel") != SHIP:
        return None
    listed = event.get("Inventory")
    if listed is None:
        count = _whole(event.get("Count"), MAX_HOLD, "the hold's count")
        return ([],) if count == 0 else (NOT_SAID,)
    if not isinstance(listed, list) or len(listed) > MAX_GOODS:
        raise Refused("the hold's list is not a list of goods")
    totals: dict[str, int] = {}
    for item in listed:
        if not isinstance(item, Mapping):
            raise Refused("a good in the hold is not a good")
        symbol = symbol_of(item.get("Name"))
        # The game lists a good twice when part of it is mission cargo or stolen.
        totals[symbol] = totals.get(symbol, 0) + _whole(item.get("Count"), MAX_HOLD, "a good's count")
    if sum(totals.values()) > MAX_HOLD:
        raise Refused("the hold's list is more than a hold")
    return ([{"symbol": symbol, "tonnes": totals[symbol]} for symbol in sorted(totals) if totals[symbol] > 0],)


@dataclass
class Outcome:
    received: int = 0
    kept: int = 0
    repeated: int = 0
    left_for_later: int = 0
    refused: int = 0
    reasons: list = field(default_factory=list)


async def take(conn: Any, account_id: uuid.UUID, events: Sequence[Any],
               docked_before: Optional[Mapping[str, Any]] = None,
               journal_fid: Optional[str] = None) -> Outcome:
    """Keep the readings a batch of journal events holds. Run inside a
    transaction. The events need not be in order; they are taken by time.
    ``journal_fid`` is the commander the plugin sent the batch as: the owner of
    any carrier the batch's status lines and carrier lists are about."""
    from . import carrier, claims  # these take their helpers from this module

    outcome = Outcome(received=len(events))
    timed = []
    for position, event in enumerate(events):
        if not isinstance(event, Mapping) or event.get("event") not in KINDS:
            outcome.refused += 1
            outcome.reasons.append("event %d is not one the plugin sends" % position)
            continue
        try:
            timed.append((when(event), position, event))
        except Refused as refused:
            outcome.refused += 1
            outcome.reasons.append("event %d: %s" % (position, refused))
    timed.sort(key=lambda item: (item[0], item[1]))

    docked = site_of(docked_before)
    at_carrier = carrier.carrier_dock(docked_before)
    # The member's carriers: those named before, and any a status line in this
    # batch names, wherever in the batch it comes.
    own = await carrier.known_ids(conn, account_id)
    stats: dict[int, tuple[datetime, Any]] = {}
    for moment, position, event in timed:
        if event["event"] != carrier.CARRIER_STATS:
            continue
        try:
            found = carrier.stats_of(event)
        except Refused as refused:
            outcome.refused += 1
            outcome.reasons.append("event %d: %s" % (position, refused))
            continue
        own.add(found.carrier_id)
        if found.carrier_id in stats:
            outcome.repeated += 1
        stats[found.carrier_id] = (moment, found)
    # Each good's change to a carrier, by the second it happened, and which of
    # the batch's transfer events made it, to say if any took effect.
    moves: dict[tuple[datetime, int, str], int] = {}
    # The game's own lists of what is on a carrier, taken before the transfers
    # are added: a transfer after a list is added to it, one before it is in it.
    lists: list[tuple[datetime, int, Mapping[str, int]]] = []
    callsigns = {found.callsign: carrier_id for carrier_id, (_, found) in stats.items() if found.callsign}
    transfer_keys: list[list[tuple[datetime, int, str]]] = []
    loadouts: list[tuple[datetime, int]] = []
    holds: list[tuple[datetime, Optional[list[dict]]]] = []
    claims_table: Optional[bool] = None
    for moment, position, event in timed:
        kind = event["event"]
        if kind == carrier.CARRIER_STATS:
            continue
        if kind == claims.CLAIM:
            try:
                claim = claims.claim_of(event)
            except Refused as refused:
                outcome.refused += 1
                outcome.reasons.append("event %d: %s" % (position, refused))
                continue
            if claims_table is None:
                claims_table = await claims.ready(conn)
            if not claims_table:
                # Migration 037 is not applied yet: left, as before.
                outcome.left_for_later += 1
            elif await claims.keep(conn, account_id, claim, moment):
                outcome.kept += 1
            else:
                outcome.repeated += 1
            continue
        if kind == carrier.CAPI_CARGO:
            try:
                snapshot = carrier.snapshot_of(event)
            except Refused as refused:
                outcome.refused += 1
                outcome.reasons.append("event %d: %s" % (position, refused))
                continue
            carrier_id = callsigns.get(snapshot.callsign)
            if carrier_id is None:
                carrier_id = await carrier.carrier_of(conn, account_id, snapshot.callsign)
            if carrier_id is None:
                # No status line has named this carrier yet: opening Carrier Management
                # in the game writes one, and the plugin sends the list again then.
                outcome.left_for_later += 1
            else:
                lists.append((moment, carrier_id, snapshot.goods))
            continue
        if kind == carrier.LOAD_GAME:
            at_carrier = None
        if kind == carrier.CARGO_TRANSFER:
            if at_carrier is None or at_carrier not in own:
                outcome.left_for_later += 1
                continue
            try:
                changes = carrier.transfers_of(event)
            except Refused as refused:
                outcome.refused += 1
                outcome.reasons.append("event %d: %s" % (position, refused))
                continue
            keys = []
            for symbol, change in changes:
                key = (moment, at_carrier, symbol)
                moves[key] = moves.get(key, 0) + change
                keys.append(key)
            transfer_keys.append(keys)
            continue
        if kind == CARGO:
            try:
                said = hold_of(event)
            except Refused as refused:
                outcome.refused += 1
                outcome.reasons.append("event %d: %s" % (position, refused))
                continue
            if said is None:
                # The SRV's: nothing of the ship's hold.
                outcome.left_for_later += 1
            else:
                holds.append((moment, said[0]))
            continue
        if kind == LOADOUT:
            try:
                size = hold_size_of(event)
            except Refused as refused:
                outcome.refused += 1
                outcome.reasons.append("event %d: %s" % (position, refused))
                continue
            if size is None:
                # A ship with no hold: nothing to keep.
                outcome.repeated += 1
            else:
                loadouts.append((moment, size))
            continue
        if kind in (DOCKED, LOCATION):
            at_carrier = carrier.carrier_dock(event)
            docked = site_of(event)
            if docked is not None:
                await _name_earlier_readings(conn, account_id, docked)
            else:
                outcome.left_for_later += 1
            continue
        if kind != DEPOT:
            outcome.left_for_later += 1
            continue
        try:
            reading = reading_of(event)
        except Refused as refused:
            outcome.refused += 1
            outcome.reasons.append("event %d: %s" % (position, refused))
            continue
        site = docked if docked is not None and docked.market_id == reading.market_id else None
        if await _keep(conn, account_id, reading, site):
            outcome.kept += 1
        else:
            outcome.repeated += 1
    for carrier_id, (moment, found) in stats.items():
        if await carrier.keep_stats(conn, account_id, found, moment, journal_fid):
            outcome.kept += 1
        else:
            outcome.repeated += 1
    for moment, carrier_id, goods in lists:
        if journal_fid is not None:
            await carrier.tag_owner(conn, account_id, carrier_id, journal_fid)
        if await carrier.set_frontier(conn, account_id, carrier_id, goods, moment):
            outcome.kept += 1
        else:
            outcome.repeated += 1
    applied = {key for key, change in sorted(moves.items()) if
               await carrier.apply_move(conn, account_id, key[1], key[2], change, key[0])}
    for keys in transfer_keys:
        if any(key in applied for key in keys):
            outcome.kept += 1
        else:
            outcome.repeated += 1
    if loadouts:
        # Only the newest matters, the newest hauler's if the batch has one; the
        # others in the batch are spent.
        outcome.repeated += len(loadouts) - 1
        haulers = [loadout for loadout in loadouts if loadout[1] >= HAULER_HOLD_T]
        moment, size = (haulers or loadouts)[-1]
        # The batch is one commander's, so the size is theirs as well as the account's.
        kept = await _keep_hold_size(conn, account_id, size, moment)
        if journal_fid is not None and await has_commander_ship(conn):
            if await _keep_commander_hold_size(conn, account_id, journal_fid, size, moment):
                kept = True
        if kept:
            outcome.kept += 1
        else:
            outcome.repeated += 1
    if holds:
        # In time order: only the newest says what the hold is now.
        outcome.repeated += len(holds) - 1
        moment, goods = holds[-1]
        if await _keep_hold(conn, account_id, goods, moment):
            outcome.kept += 1
        else:
            outcome.repeated += 1
    outcome.reasons = outcome.reasons[:20]
    return outcome


async def _keep_hold(conn: Any, account_id: uuid.UUID, goods: Optional[list[dict]], moment: datetime) -> bool:
    """Keep what is in the hold, unless the row has it from a line as new or
    newer. ``NOT_SAID`` (the hold changed to something the line does not list)
    takes away what an older line gave: the table has no way to say "changed,
    to what is not known", so the row then says nothing of the hold, and an
    older list sent after it would be kept until a newer line came. "Send past
    journals" sends a journal's lines in order, so it ends at the newest."""
    if goods is NOT_SAID:
        return bool(await conn.fetchval(
            "UPDATE v3_private.haul_ship SET hold = NULL, hold_at = NULL "
            "WHERE owner_account_id = $1 AND hold_at < $2 RETURNING true",
            account_id, moment))
    return bool(await conn.fetchval(
        """
        INSERT INTO v3_private.haul_ship AS ship (owner_account_id, hold, hold_at)
        VALUES ($1, $2::jsonb, $3)
        ON CONFLICT (owner_account_id) DO UPDATE
           SET hold = excluded.hold, hold_at = excluded.hold_at
         WHERE ship.hold_at IS NULL OR ship.hold_at < excluded.hold_at
        RETURNING true
        """,
        account_id, goods, moment))


async def _keep_hold_size(conn: Any, account_id: uuid.UUID, size: int, moment: datetime) -> bool:
    """Keep the hold size when the member's ship row has none; or this is a
    hauler's and the row's is a smaller ship's, whatever their times; or both
    are haulers' or both are smaller ships' and this Loadout is the newer. A
    smaller ship's never replaces a hauler's."""
    return bool(await conn.fetchval(
        """
        INSERT INTO v3_private.haul_ship AS ship (owner_account_id, hold_size_t, hold_size_at)
        VALUES ($1, $2, $3)
        ON CONFLICT (owner_account_id) DO UPDATE
           SET hold_size_t = excluded.hold_size_t, hold_size_at = excluded.hold_size_at
         WHERE ship.hold_size_at IS NULL
            OR (excluded.hold_size_t >= $4::integer AND ship.hold_size_t < $4::integer)
            OR ((excluded.hold_size_t >= $4::integer) = (ship.hold_size_t >= $4::integer)
                AND ship.hold_size_at < excluded.hold_size_at)
        RETURNING true
        """,
        account_id, size, moment, HAULER_HOLD_T))


_COMMANDER_SHIP = False


async def has_commander_ship(conn: Any) -> bool:
    """Whether migration 040 has made the table of each commander's hold size.
    Asked before anything is written to it or read from it, so a build that is
    live before the migration is applied keeps working as it did. Once yes,
    always yes."""
    global _COMMANDER_SHIP
    if not _COMMANDER_SHIP:
        _COMMANDER_SHIP = bool(await conn.fetchval(
            "SELECT to_regclass('v3_private.haul_commander_ship') IS NOT NULL"))
    return _COMMANDER_SHIP


async def _keep_commander_hold_size(conn: Any, account_id: uuid.UUID, journal_fid: str,
                                    size: int, moment: datetime) -> bool:
    """The same rule as ``_keep_hold_size``, for one commander's own row (which
    starts empty, so a smaller ship can be the first one it sees: a hauler's
    Loadout then replaces it however old it is)."""
    return bool(await conn.fetchval(
        """
        INSERT INTO v3_private.haul_commander_ship AS ship
               (owner_account_id, journal_fid, hold_size_t, hold_size_at)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (owner_account_id, journal_fid) DO UPDATE
           SET hold_size_t = excluded.hold_size_t, hold_size_at = excluded.hold_size_at
         WHERE (excluded.hold_size_t >= $5::integer AND ship.hold_size_t < $5::integer)
            OR ((excluded.hold_size_t >= $5::integer) = (ship.hold_size_t >= $5::integer)
                AND ship.hold_size_at < excluded.hold_size_at)
        RETURNING true
        """,
        account_id, journal_fid, size, moment, HAULER_HOLD_T))


async def _keep(conn: Any, account_id: uuid.UUID, reading: Reading, site: Optional[Site]) -> bool:
    """Keep the reading unless the member's reading of the site just before
    it in time says the same. The site's name comes from ``site``, or else
    from the member's latest reading of the site that has one."""
    kept = await conn.fetchval(
        """
        INSERT INTO v3_private.haul_site_reading
               (owner_account_id, market_id, read_at, system_id64, site_name, site_type,
                progress, complete, failed, needs)
        SELECT $1, $2, $3,
               coalesce($4, known.system_id64), coalesce($5, known.site_name), coalesce($6, known.site_type),
               $7, $8, $9, $10
          FROM (SELECT 1) AS one
          LEFT JOIN LATERAL (
                SELECT system_id64, site_name, site_type
                  FROM v3_private.haul_site_reading
                 WHERE owner_account_id = $1 AND market_id = $2 AND site_name IS NOT NULL
                 ORDER BY read_at DESC LIMIT 1) AS known ON true
         WHERE NOT EXISTS (
                SELECT 1
                  FROM (SELECT progress, complete, failed, needs
                          FROM v3_private.haul_site_reading
                         WHERE owner_account_id = $1 AND market_id = $2 AND read_at < $3
                         ORDER BY read_at DESC LIMIT 1) AS before
                 WHERE before.progress = $7::real AND before.complete = $8
                   AND before.failed = $9 AND before.needs = $10::jsonb)
        ON CONFLICT (owner_account_id, market_id, read_at) DO NOTHING
        RETURNING true
        """,
        account_id, reading.market_id, reading.read_at,
        site.system_id64 if site else None, site.name if site else None, site.kind if site else None,
        reading.progress, reading.complete, reading.failed, reading.needs,
    )
    return bool(kept)


async def _name_earlier_readings(conn: Any, account_id: uuid.UUID, site: Site) -> None:
    await conn.execute(
        """UPDATE v3_private.haul_site_reading
              SET system_id64 = $3, site_name = $4, site_type = $5
            WHERE owner_account_id = $1 AND market_id = $2 AND site_name IS NULL""",
        account_id, site.market_id, site.system_id64, site.name, site.kind,
    )


async def ready(conn: Any) -> bool:
    """Whether migration 034 has made the readings table and the ship table."""
    return bool(await conn.fetchval(
        "SELECT to_regclass('v3_private.haul_site_reading') IS NOT NULL "
        "AND to_regclass('v3_private.haul_ship') IS NOT NULL"))
