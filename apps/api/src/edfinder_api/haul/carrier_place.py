"""Where each of the member's own fleet carriers is, and the jump it is about
to make (columns of ``v3_private.haul_carrier``, migration 046).

What the game says about it, and what each line is worth:

- ``Docked``, or a ``Location`` written while docked, at the member's own
  carrier: the carrier was in that system then. The plugin has always sent
  these.
- ``CarrierJump``: the carrier the member is aboard has arrived. It names the
  carrier by its market number, except when the member is on foot; then nobody
  can say which carrier it was, and it is left alone. It comes with the
  member's exploration, from the plugin or from an upload.
- ``CarrierLocation``: where the member's carrier is, written when the game
  starts and when the carrier arrives, wherever the member is. Sent only while
  the member has ticked "Tell ED-Finder where my fleet carrier is".
- ``CarrierJumpRequest`` and ``CarrierJumpCancelled``: a jump asked for or
  called off. Sent under the same box.

``CarrierStats`` does not say where the carrier is. Frontier's own answer
(``/fleetcarrier``) does, but members agreed to that being asked for the goods
aboard and nothing else, so its place is not read.

A jump that was asked for is never taken for one that was made: it is kept
beside the place, and only a line that says where the carrier is moves the
carrier. The newest line wins, whatever order they come in, so sending past
journals again changes nothing.

Only a carrier that a status line of the member's has named is theirs
(haul/carrier.py). All SQL is parameterised, and every statement names the
account. Until migration 046 has been applied ``ready`` says no, and nothing is
read or written.
"""
from __future__ import annotations

import uuid
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from . import carrier
from .readings import BIGINT_MAX, Refused, _market_id, when

LOCATED = "CarrierLocation"
JUMP_ASKED = "CarrierJumpRequest"
JUMP_OFF = "CarrierJumpCancelled"
JUMPED = "CarrierJump"
MAX_NAME = 200


@dataclass(frozen=True)
class Seen:
    """A carrier in a system, at the time of the game's line."""
    carrier_id: int
    system_id64: int
    system_name: Optional[str]
    at: datetime


@dataclass(frozen=True)
class Jump:
    """A jump asked for (``leaves_at`` and where to), or called off."""
    carrier_id: int
    told_at: datetime
    system_id64: Optional[int] = None
    system_name: Optional[str] = None
    leaves_at: Optional[datetime] = None


def _system(value: Any) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 0 < value <= BIGINT_MAX:
        raise Refused("SystemAddress is not a system's number")
    return value


def _name(value: Any) -> Optional[str]:
    text = value.strip() if isinstance(value, str) else ""
    return text if 0 < len(text) <= MAX_NAME and "\x00" not in text else None


def docked_at(event: Optional[Mapping[str, Any]], carrier_id: Optional[int]) -> Optional[Seen]:
    """Where the carrier ``event`` is a docking at was then. ``carrier_id`` is
    ``carrier.carrier_dock`` of the same line."""
    if event is None or carrier_id is None:
        return None
    try:
        return Seen(carrier_id, _system(event.get("SystemAddress")), _name(event.get("StarSystem")), when(event))
    except Refused:
        return None


def located(event: Mapping[str, Any], moment: datetime) -> Seen:
    """What a ``CarrierLocation`` line says."""
    return Seen(_market_id(event.get("CarrierID")), _system(event.get("SystemAddress")),
                _name(event.get("StarSystem")), moment)


def jump_of(event: Mapping[str, Any], moment: datetime) -> Optional[Jump]:
    """What a ``CarrierJumpRequest`` or ``CarrierJumpCancelled`` line says.
    None for a request with no time to leave: the game's first ones, in 2020,
    had none."""
    carrier_id = _market_id(event.get("CarrierID"))
    if event.get("event") == JUMP_OFF:
        return Jump(carrier_id, moment)
    if event.get("DepartureTime") is None:
        return None
    return Jump(carrier_id, moment, _system(event.get("SystemAddress")), _name(event.get("SystemName")),
                when({"timestamp": event["DepartureTime"]}))


def _number(value: Any) -> Any:
    """A system's or a market's number: the exploration lines carry them as
    text, because JavaScript cannot hold them all."""
    return int(value) if isinstance(value, str) and value.isascii() and value.isdigit() and len(value) <= 19 else value


def arrivals(lines: Iterable[Mapping[str, Any]]) -> list[Seen]:
    """The carriers' arrivals among a member's exploration lines, as the
    journal store takes them (``event_type``, ``event_timestamp``,
    ``payload``)."""
    found = []
    for line in lines:
        if line["event_type"] != JUMPED:
            continue
        payload = line["payload"]
        try:
            seen = Seen(_market_id(_number(payload.get("MarketID"))), _system(_number(payload.get("SystemAddress"))),
                        _name(payload.get("StarSystem")), line["event_timestamp"])
            # The same bounds as any other line of the plugin's.
            when({"timestamp": seen.at.isoformat()})
        except Refused:
            continue
        found.append(seen)
    return found


def newest(seen: Iterable[Seen]) -> list[Seen]:
    """The newest of each carrier."""
    best: dict[int, Seen] = {}
    for one in seen:
        if one.carrier_id not in best or best[one.carrier_id].at <= one.at:
            best[one.carrier_id] = one
    return [best[number] for number in sorted(best)]


# -- keeping it ---------------------------------------------------------------------------

_READY = False


async def ready(conn: Any) -> bool:
    """Whether migration 046 has added the columns. Once yes, always yes."""
    global _READY
    if not _READY:
        _READY = bool(await conn.fetchval(
            "SELECT count(*) = 7 FROM pg_attribute "
            "WHERE attrelid = to_regclass('v3_private.haul_carrier') "
            "AND attname IN ('system_id64', 'system_name', 'system_seen_at', "
            "'jump_system_id64', 'jump_system_name', 'jump_leaves_at', 'jump_told_at') "
            "AND NOT attisdropped"))
    return _READY


async def keep_place(conn: Any, account_id: uuid.UUID, seen: Seen) -> bool:
    """Put the member's carrier in the system, unless a line as new already
    says where it is. A carrier that is not the member's has no row, and
    nothing is written. A line that does not name the system leaves the name
    it has for the same one."""
    return bool(await conn.fetchval(
        """
        UPDATE v3_private.haul_carrier
           SET system_id64 = $3::bigint,
               system_name = coalesce($4::text, CASE WHEN system_id64 = $3::bigint THEN system_name END),
               system_seen_at = $5::timestamptz
         WHERE owner_account_id = $1 AND carrier_id = $2
           AND (system_seen_at IS NULL OR system_seen_at < $5::timestamptz)
        RETURNING true
        """,
        account_id, seen.carrier_id, seen.system_id64, seen.system_name, seen.at))


async def keep_jump(conn: Any, account_id: uuid.UUID, jump: Jump) -> bool:
    """Keep the jump asked for, or that it was called off, unless a line as
    new has said something of a jump already."""
    return bool(await conn.fetchval(
        """
        UPDATE v3_private.haul_carrier
           SET jump_system_id64 = $3::bigint, jump_system_name = $4::text,
               jump_leaves_at = $5::timestamptz, jump_told_at = $6::timestamptz
         WHERE owner_account_id = $1 AND carrier_id = $2
           AND (jump_told_at IS NULL OR jump_told_at < $6::timestamptz)
        RETURNING true
        """,
        account_id, jump.carrier_id, jump.system_id64, jump.system_name, jump.leaves_at, jump.told_at))


async def take_arrivals(conn: Any, account_id: uuid.UUID, lines: Iterable[Mapping[str, Any]]) -> None:
    """Keep where the member's carriers arrived, from their exploration."""
    found = newest(arrivals(lines))
    if found and await ready(conn):
        for one in found:
            await keep_place(conn, account_id, one)


# -- reading it ---------------------------------------------------------------------------


# So long after it was to leave a jump is still told to a plugin that has just started, and
# after one that was made, to the site's pages when the carrier left: they count from it to
# when it can jump again.
JUST_LEFT = timedelta(minutes=10)
# So long before the time to leave the game can already write that the carrier is where it goes:
# mostly it is that very second, now and then some seconds sooner.
WRITTEN_EARLY = timedelta(seconds=30)


@dataclass(frozen=True)
class CarrierRow:
    carrier_id: int
    callsign: str
    journal_fid: Optional[str]
    system_id64: Optional[int]
    system_name: Optional[str]
    seen_at: Optional[datetime]
    # A jump asked for that no line since has shown made or called off.
    jump_system_id64: Optional[int] = None
    jump_system_name: Optional[str] = None
    jump_leaves_at: Optional[datetime] = None
    jump_told_at: Optional[datetime] = None
    # When it left on the last jump that a line has since shown made.
    left_at: Optional[datetime] = None


def with_jump_still_to_come(row: CarrierRow) -> CarrierRow:
    """The row without its jump, once a line has placed the carrier since the jump was to
    leave: then it was made, or never will be. A line of just before that counts too where it
    has the carrier in the system it was to go to, as the game can write that some seconds
    early. One of longer before does not: a jump to another planet goes to the system that the
    carrier is in, and they can dock at it there until it leaves; and one that was seen there
    long ago has been somewhere else in between, and is on its way back."""
    if row.jump_leaves_at is None or row.seen_at is None:
        return row
    there = row.system_id64 == row.jump_system_id64
    if row.seen_at < row.jump_leaves_at - (WRITTEN_EARLY if there else timedelta()):
        return row
    return CarrierRow(row.carrier_id, row.callsign, row.journal_fid, row.system_id64, row.system_name, row.seen_at,
                      left_at=row.jump_leaves_at if there else None)


async def load(conn: Any, account_id: uuid.UUID, mine: Collection[str]) -> list[CarrierRow]:
    """The fleet carriers the member has now (``carrier.mine_now``: the ones
    the rest of the Haul page counts). ``mine`` is the commanders linked to the
    account."""
    now = {one.carrier_id for one in await carrier.mine_now(conn, account_id)}
    rows = await conn.fetch(
        """
        SELECT carrier_id, callsign, journal_fid, system_id64, system_name, system_seen_at,
               jump_system_id64, jump_system_name, jump_leaves_at, jump_told_at
          FROM v3_private.haul_carrier
         WHERE owner_account_id = $1 AND callsign IS NOT NULL
           AND (journal_fid IS NULL OR journal_fid = ANY($2::text[]))
         ORDER BY total_seen_at DESC NULLS LAST, carrier_id
        """,
        account_id, list(mine))
    return [with_jump_still_to_come(row) for row in (CarrierRow(*row.values()) for row in rows) if row.carrier_id in now]


async def leaving(conn: Any, account_id: uuid.UUID, mine: Collection[str]) -> list[CarrierRow]:
    """Those of the member's carriers that have a jump to come, or were to leave just now,
    for the plugin on another PC. It asks once a minute, and hardly ever is there one: so
    their rows are looked at first, by the account."""
    if not await ready(conn) or not await conn.fetchval(
            "SELECT EXISTS (SELECT 1 FROM v3_private.haul_carrier "
            "WHERE owner_account_id = $1 AND jump_leaves_at > now() - $2::interval)", account_id, JUST_LEFT):
        return []
    since = datetime.now(timezone.utc) - JUST_LEFT
    return [row for row in await load(conn, account_id, mine) if row.jump_leaves_at is not None and row.jump_leaves_at > since]
