"""Construction-site readings from ED-Finder's EDMC plugin ("Haul — design",
step 2b).

The first rule of Haul: a site's list is the game's own. Each time a player
docks at a construction site the game writes ``ColonisationConstructionDepot``
to the journal: for each good, how much is needed and how much has been
delivered so far, by everyone. A reading is kept only when it differs from the
member's reading of the same site just before it in time, because the game
writes the same list again every few seconds while the player stays docked.
Once an hour the same list is kept all the same: that the member was there, and
the site still stood and wanted goods, is news to what is worked out from when
it was read last.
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
of the same kind the newer ``Loadout`` is kept, but for one: a ship with less
than half the hold of the one kept takes its place only once that has not been
seen for ``HOLD_STAYS`` (a flight in a combat ship with some cargo is no reason to
count trips at its few tonnes while the big freighter waits). An older ``Loadout`` takes
the place of a newer one only where that is so (``takes_its_place``), so "send
past journals" can send old ones safely: a line sent again changes nothing, and
the ship at the end is the same forwards and backwards but for one rare case.
Three ships that go down by steps inside ``HOLD_STAYS`` (1,000 t, then 600, then
400, a day apart) end at 400 as flown, and at 1,000 when the newest comes first,
as the plugin sends past journals. A flight after the ``HOLD_STAYS`` puts that
right. The size is kept for the
whole account, and, once migration 040 has made the table for it, for each
commander too (the plugin sends every batch as one commander, by the journal's
FID), by the same rules, so that two commanders who fly different ships each
have a size of their own.

The member's own fleet carrier is kept from ``CarrierStats`` and
``CargoTransfer`` (haul/carrier.py, step 7), and from the game's own list of the
goods on it, which the plugin sends as ``CapiFleetCarrier``. Where it is comes
from the dockings at it and, for members who have ticked the plugin's box for
that, from the lines in ``CARRIER_WHERE`` (haul/carrier_place.py, migration 046).

Each reading keeps the commander who was docked there, and each claim the one
who made it, once migration 044 has added the columns. The same lines sent
again fill in a row from before that, and never change a commander a row has.

The systems the member has claimed are kept from ``ColonisationSystemClaim``
(haul/claims.py, migration 037), so that the page lists the member's own
builds, and the ones they have given up from ``ColonisationSystemClaimRelease``
(migration 053). Only the kinds in ``KINDS`` may be sent. Nothing is done with
five of them (deliveries, the hold's cargo, market sales, a beacon, and the
Commander line): plugins from before 0.8.1 send those, and they are
accepted and dropped. Those plugins also send whole lines where newer ones send
only the fields read here. A line is never kept: only what is read from it is,
in the columns named below.

All SQL is parameterised.
"""
from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Mapping, Optional, Sequence

from edfinder_api.changes import CARRIERS, HAUL

DEPOT = "ColonisationConstructionDepot"
DOCKED = "Docked"
# Written when the game starts (or the commander is brought back) at a place:
# with Docked true when the ship is at a station. The game writes no Docked
# line for a session that starts docked, so this is where that is known.
LOCATION = "Location"
LOADOUT = "Loadout"
# Sent only by a member who has ticked "Tell ED-Finder where my fleet carrier is".
CARRIER_WHERE = frozenset({"CarrierLocation", "CarrierJumpRequest", "CarrierJumpCancelled"})
KINDS = CARRIER_WHERE | frozenset({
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
# How long the hold of the ship flown before goes on counting while only ships
# with less than half of it are flown.
HOLD_STAYS = timedelta(days=14)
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


@dataclass
class Outcome:
    received: int = 0
    kept: int = 0
    repeated: int = 0
    left_for_later: int = 0
    refused: int = 0
    reasons: list = field(default_factory=list)
    # What is another than before (changes.py), and the sites of the lists kept.
    changed: set[str] = field(default_factory=set)
    markets: set[int] = field(default_factory=set)


async def take(conn: Any, account_id: uuid.UUID, events: Sequence[Any],
               docked_before: Optional[Mapping[str, Any]] = None,
               journal_fid: Optional[str] = None) -> Outcome:
    """Keep the readings a batch of journal events holds. Run inside a
    transaction. The events need not be in order; they are taken by time.
    ``journal_fid`` is the commander the plugin sent the batch as: the owner of
    any carrier the batch's status lines and carrier lists are about, and the
    one who claimed and docked where its other lines say."""
    from . import carrier, carrier_place, claims, removed  # these take their helpers from this module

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
    # When the member removed each build from their list; read at the batch's first list.
    gone: Optional[dict[int, datetime]] = None
    at_carrier = carrier.carrier_dock(docked_before)
    # Where the batch's lines say the member's carriers are, and what they say of
    # jumps. The docking before it was at a carrier that a status line in the
    # batch may be the first to name.
    places = [carrier_place.docked_at(docked_before, at_carrier)]
    located: list[carrier_place.Seen] = []
    jumps: list[carrier_place.Jump] = []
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
    claims_table: Optional[bool] = None
    where_kept = bool(own) and await carrier_place.ready(conn)
    # The commander to note on claims and readings; none before migration 044.
    whose = journal_fid if any(event["event"] in (DEPOT, claims.CLAIM) for _, _, event in timed) \
        and await claims.has_commander(conn) else None
    for moment, position, event in timed:
        kind = event["event"]
        if kind == carrier.CARRIER_STATS:
            continue
        if kind in CARRIER_WHERE:
            try:
                said = (carrier_place.located(event, moment) if kind == carrier_place.LOCATED
                        else carrier_place.jump_of(event, moment))
            except Refused as refused:
                outcome.refused += 1
                outcome.reasons.append("event %d: %s" % (position, refused))
                continue
            if said is None or not where_kept or said.carrier_id not in own:
                outcome.left_for_later += 1
            elif isinstance(said, carrier_place.Seen):
                places.append(said)
                located.append(said)
            else:
                jumps.append(said)
            continue
        if kind in (claims.CLAIM, claims.RELEASE):
            try:
                claim = claims.claim_of(event)
            except Refused as refused:
                outcome.refused += 1
                outcome.reasons.append("event %d: %s" % (position, refused))
                continue
            if claims_table is None:
                claims_table = await claims.ready(conn)
            if not claims_table or (kind == claims.RELEASE and not await claims.has_release(conn)):
                # Migration 037, or 053 for a claim given up, is not applied yet: left, as before.
                outcome.left_for_later += 1
            elif kind == claims.RELEASE:
                if await claims.release(conn, account_id, claim, moment):
                    outcome.kept += 1
                else:
                    outcome.repeated += 1
            elif await claims.keep(conn, account_id, claim, moment, whose):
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
            places.append(carrier_place.docked_at(event, at_carrier))
            docked = site_of(event)
            if docked is not None:
                if await _name_earlier_readings(conn, account_id, docked):
                    outcome.changed.add(HAUL)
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
        if gone is None:
            gone = await removed.removed(conn, account_id)
        if reading.market_id in gone and reading.read_at > gone[reading.market_id]:
            # The member removed this build from their list, and has docked at it since.
            await removed.put_back(conn, account_id, reading.market_id, reading.read_at)
            outcome.changed.add(HAUL)
            del gone[reading.market_id]
        if await _keep(conn, account_id, reading, site, whose):
            outcome.kept += 1
            outcome.markets.add(reading.market_id)
        else:
            outcome.repeated += 1
    before = outcome.kept
    for carrier_id, (moment, found) in stats.items():
        if await carrier.keep_stats(conn, account_id, found, moment, journal_fid):
            outcome.kept += 1
        else:
            outcome.repeated += 1
    if where_kept and await _keep_whereabouts(conn, account_id, own, places, jumps, located, outcome):
        outcome.changed.add(CARRIERS)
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
    if outcome.kept > before:
        outcome.changed.add(CARRIERS)
    if loadouts:
        # Only the one that counts of them all matters; the others in the batch are spent.
        outcome.repeated += len(loadouts) - 1
        moment, size = loadouts[0]
        for later, its_size in loadouts[1:]:
            if takes_its_place(its_size, later, size, moment):
                moment, size = later, its_size
        # The batch is one commander's, so the size is theirs as well as the account's.
        kept = await _keep_hold_size(conn, account_id, size, moment)
        if journal_fid is not None and await has_commander_ship(conn):
            if await _keep_commander_hold_size(conn, account_id, journal_fid, size, moment):
                kept = True
        if kept:
            outcome.kept += 1
        else:
            outcome.repeated += 1
    if outcome.kept:
        outcome.changed.add(HAUL)
    outcome.reasons = outcome.reasons[:20]
    return outcome


async def _keep_whereabouts(conn: Any, account_id: uuid.UUID, own: set[int], places: Sequence[Any],
                            jumps: Sequence[Any], located: Sequence[Any], outcome: Outcome) -> bool:
    """Keep where the member's own carriers are and the jumps asked for: of
    each carrier the newest of the batch, unless something as new is kept.
    ``located`` is the ones of ``places`` with a line of their own to count; a
    docking is not counted, here as elsewhere. Whether anything was kept."""
    from . import carrier_place

    kept = []
    for one in carrier_place.newest(one for one in places if one is not None and one.carrier_id in own):
        if await carrier_place.keep_place(conn, account_id, one):
            kept.append(one)
    # The jumps come oldest first, so the last of each carrier is its newest.
    for one in {one.carrier_id: one for one in jumps}.values():
        if await carrier_place.keep_jump(conn, account_id, one):
            kept.append(one)
    counted = sum(1 for one in (*located, *jumps) if any(one is each for each in kept))
    outcome.kept += counted
    outcome.repeated += len(located) + len(jumps) - counted
    return bool(kept)


def takes_its_place(size: int, at: datetime, kept: int, kept_at: datetime) -> bool:
    """Whether trips are counted at a ship with this hold, seen then, and no
    longer at the one that is kept. A hauler's is kept before a smaller ship's,
    whatever their times. Of two of a kind the newer counts, unless it has less
    than half the hold and the other was seen in the ``HOLD_STAYS`` before it.
    The same is said to the database in ``_ITS_PLACE``, which has the last word."""
    if (size >= HAULER_HOLD_T) != (kept >= HAULER_HOLD_T):
        return size >= HAULER_HOLD_T
    if at > kept_at:
        return 2 * size >= kept or at - kept_at > HOLD_STAYS
    return at < kept_at and 2 * kept < size and kept_at - at <= HOLD_STAYS


# ``takes_its_place`` for the row ``ship`` and the one that is to be written,
# with HAULER_HOLD_T as $1 and HOLD_STAYS as $2.
_ITS_PLACE = """
            CASE WHEN (excluded.hold_size_t >= $1::integer) <> (ship.hold_size_t >= $1::integer)
                 THEN excluded.hold_size_t >= $1::integer
                 WHEN excluded.hold_size_at > ship.hold_size_at
                 THEN 2 * excluded.hold_size_t >= ship.hold_size_t
                      OR excluded.hold_size_at - ship.hold_size_at > $2::interval
                 ELSE excluded.hold_size_at < ship.hold_size_at
                      AND 2 * ship.hold_size_t < excluded.hold_size_t
                      AND ship.hold_size_at - excluded.hold_size_at <= $2::interval END"""


async def _keep_hold_size(conn: Any, account_id: uuid.UUID, size: int, moment: datetime) -> bool:
    """Keep the hold size when the member's ship row has none, or this one
    takes its place."""
    return bool(await conn.fetchval(
        f"""
        INSERT INTO v3_private.haul_ship AS ship (owner_account_id, hold_size_t, hold_size_at)
        VALUES ($3, $4, $5)
        ON CONFLICT (owner_account_id) DO UPDATE
           SET hold_size_t = excluded.hold_size_t, hold_size_at = excluded.hold_size_at
         WHERE ship.hold_size_at IS NULL OR {_ITS_PLACE}
        RETURNING true
        """,
        HAULER_HOLD_T, HOLD_STAYS, account_id, size, moment))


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
        f"""
        INSERT INTO v3_private.haul_commander_ship AS ship
               (owner_account_id, journal_fid, hold_size_t, hold_size_at)
        VALUES ($3, $4, $5, $6)
        ON CONFLICT (owner_account_id, journal_fid) DO UPDATE
           SET hold_size_t = excluded.hold_size_t, hold_size_at = excluded.hold_size_at
         WHERE {_ITS_PLACE}
        RETURNING true
        """,
        HAULER_HOLD_T, HOLD_STAYS, account_id, journal_fid, size, moment))


async def _keep(conn: Any, account_id: uuid.UUID, reading: Reading, site: Optional[Site],
                journal_fid: Optional[str] = None) -> bool:
    """Keep the reading unless the member's reading of the site just before
    it in time, less than an hour before, says the same. The site's name comes from ``site``, or else
    from the member's latest reading of the site that has one. ``journal_fid``
    is the commander who was docked there, given only once migration 044 is
    applied: a reading kept already without one is given it. True when
    something was written."""
    column, value, commander = (", journal_fid", ", $11::text", [journal_fid]) if journal_fid is not None else ("", "", [])
    kept = await conn.fetchval(
        f"""
        INSERT INTO v3_private.haul_site_reading
               (owner_account_id, market_id, read_at, system_id64, site_name, site_type,
                progress, complete, failed, needs{column})
        SELECT $1, $2, $3,
               coalesce($4, known.system_id64), coalesce($5, known.site_name), coalesce($6, known.site_type),
               $7, $8, $9, $10{value}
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
                           AND read_at > $3::timestamptz - interval '1 hour'
                         ORDER BY read_at DESC LIMIT 1) AS before
                 WHERE before.progress = $7::real AND before.complete = $8
                   AND before.failed = $9 AND before.needs = $10::jsonb)
        ON CONFLICT (owner_account_id, market_id, read_at) DO NOTHING
        RETURNING true
        """,
        account_id, reading.market_id, reading.read_at,
        site.system_id64 if site else None, site.name if site else None, site.kind if site else None,
        reading.progress, reading.complete, reading.failed, reading.needs, *commander,
    )
    if not kept and journal_fid is not None:
        kept = await conn.fetchval(NAME_THE_COMMANDER_SQL, account_id, reading.market_id, reading.read_at, journal_fid)
    return bool(kept)


# A reading kept before migration 044, whose line has now been sent again.
NAME_THE_COMMANDER_SQL = """
    UPDATE v3_private.haul_site_reading SET journal_fid = $4
     WHERE owner_account_id = $1 AND market_id = $2 AND read_at = $3 AND journal_fid IS NULL
    RETURNING true
"""


async def _name_earlier_readings(conn: Any, account_id: uuid.UUID, site: Site) -> bool:
    """Whether there were any."""
    done = await conn.execute(
        """UPDATE v3_private.haul_site_reading
              SET system_id64 = $3, site_name = $4, site_type = $5
            WHERE owner_account_id = $1 AND market_id = $2 AND site_name IS NULL""",
        account_id, site.market_id, site.system_id64, site.name, site.kind,
    )
    return done != "UPDATE 0"


async def ready(conn: Any) -> bool:
    """Whether migration 034 has made the readings table and the ship table."""
    return bool(await conn.fetchval(
        "SELECT to_regclass('v3_private.haul_site_reading') IS NOT NULL "
        "AND to_regclass('v3_private.haul_ship') IS NOT NULL"))
