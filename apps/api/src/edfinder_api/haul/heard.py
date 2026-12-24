"""What each of a member's PCs sends, for "Your PCs" on the Account page
(``v3_private.plugin_heard``, migration 063).

A PC is known by its plugin key: a member makes one for each. Of each commander
played there one row is kept, written over: the plugin's version, the game's own
time of the newest line that came, and the same of the newest line of
exploration. It is written at most once a minute, after what was sent has been
kept, so that it can never lose any of that. Lines of the past ("Send past
journals") count with the time they have: the row says up to when that PC's
journals are here.

THE BOX. Whether "Send my exploration to ED-Finder" is ticked on a PC is not told
by the plugin. That no exploration has come says nothing by itself: a commander
who ferries goods inside one system makes none for hours. But one who docks in
one system and next in another has jumped, and a jump is exploration. So where
they docked last is held for a moment, in memory and nowhere else, and when the
next docking is in another system the row keeps since when a jump is missing. The
first line of exploration from that time on clears it. The API is one process
(haul/tracker.py), and one that has just started only takes a docking longer to
know.

WHO HAS CHANGED OVER. A commander whose PC has since sent lines of another one of
the member's has stopped: the member changed commander there. Two who fly at once
are on two PCs, with a key each, and neither has. The Exobiology page goes by it,
and by how long a commander has stayed where they are (routers/exobiology.py,
last-seen): a system is told once, and they may be on foot there for an hour.

Until migration 063 has been applied the table is missing; ``ready`` says so.
All SQL is parameterised.
"""
from __future__ import annotations

import re
import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, NamedTuple, Optional

from edfinder_api.config import log
from edfinder_api.journal.commanders import verified_commanders

from . import carrier, readings

TABLE = "v3_private.plugin_heard"
# A row is not written again for less news than this.
EVERY = timedelta(minutes=1)
# Exploration comes some seconds to two minutes after it happened, and later when
# the connection is slow. Until then nothing is said to be missing.
LATE = timedelta(minutes=10)
# Of a jump longer ago it is not known what the box was then.
LIVELY = timedelta(hours=1)
_VERSION = re.compile(r"[0-9]{1,4}(\.[0-9]{1,4}){2}\Z")
# The lines of the game that say where a session starts.
_STARTS = frozenset({readings.LOCATION, "LoadGame"})


@dataclass(frozen=True)
class Heard:
    """Of one commander on one PC: what is kept, or what one call says."""
    game_at: datetime
    plugin_version: Optional[str] = None
    explored_at: Optional[datetime] = None
    unexplored_since: Optional[datetime] = None


@dataclass(frozen=True)
class Berth:
    """Where a commander is docked, or has last been, and since when. No system
    while that is not known."""
    system: Optional[int]
    at: datetime


# By the key and the commander. Only of commanders linked to the key's account,
# so it holds a few for each PC.
_berths: dict[tuple[uuid.UUID, str], Berth] = {}


def version_of(said: str) -> Optional[str]:
    return said if _VERSION.match(said) else None


def is_older(version: Optional[str], than: Optional[str]) -> bool:
    """False where either is not known."""
    if version is None or than is None:
        return False
    return [int(part) for part in version.split(".")] < [int(part) for part in than.split(".")]


def flown(berth: Optional[Berth], events: Iterable[Mapping[str, Any]], now: datetime,
          ) -> tuple[Optional[Berth], Optional[datetime]]:
    """Where these lines leave the commander, and since when they show that they
    have jumped: the docking before the first one in another system. Lines older
    than what is known already (past journals) change nothing."""
    timed = []
    for event in events:
        if isinstance(event, Mapping) and (event.get("event") in _STARTS or event.get("event") == readings.DOCKED):
            try:
                timed.append((readings.when(event), event))
            except readings.Refused:
                continue
    since = None
    for at, event in sorted(timed, key=lambda one: one[0]):
        if berth is not None and at < berth.at:
            continue
        site = readings.site_of(event)
        if (berth is not None and berth.system is not None and site is not None and event["event"] == readings.DOCKED
                and site.system_id64 != berth.system and now - at <= LIVELY):
            since = since or berth.at
        berth = Berth(site.system_id64 if site is not None else None, at)
    return berth, since


def after(kept: Optional[Heard], new: Heard) -> Optional[Heard]:
    """What is to be kept once ``new`` has come. None: nothing worth a write."""
    if kept is None:
        return new
    explored = max((at for at in (kept.explored_at, new.explored_at) if at is not None), default=None)
    # Up to a minute of news was not written, so an exploration just before counts too.
    missing = next((since for since in (kept.unexplored_since, new.unexplored_since)
                    if since is not None and (explored is None or explored <= since - EVERY)), None)
    then = Heard(max(kept.game_at, new.game_at), new.plugin_version or kept.plugin_version, explored, missing)
    little = (then.game_at - kept.game_at < EVERY
              and (explored == kept.explored_at
                   or (kept.explored_at is not None and explored is not None and explored - kept.explored_at < EVERY)))
    return None if little and (then.plugin_version, missing) == (kept.plugin_version, kept.unexplored_since) else then


async def ready(conn: Any) -> bool:
    """Whether migration 063 has made the table."""
    return bool(await conn.fetchval("SELECT to_regclass($1) IS NOT NULL", TABLE))


async def _keep(conn: Any, plugin_key_id: uuid.UUID, journal_fid: str, new: Heard) -> None:
    row = await conn.fetchrow(
        "SELECT game_at, plugin_version, explored_at, unexplored_since FROM v3_private.plugin_heard "
        "WHERE plugin_key_id = $1 AND journal_fid = $2", plugin_key_id, journal_fid)
    then = after(None if row is None else Heard(**row), new)
    if then is None:
        return
    await conn.execute(
        """
        INSERT INTO v3_private.plugin_heard
               (plugin_key_id, journal_fid, game_at, plugin_version, explored_at, unexplored_since)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (plugin_key_id, journal_fid) DO UPDATE
           SET heard_at = excluded.heard_at, game_at = excluded.game_at, plugin_version = excluded.plugin_version,
               explored_at = excluded.explored_at, unexplored_since = excluded.unexplored_since
        """, plugin_key_id, journal_fid, then.game_at, then.plugin_version, then.explored_at, then.unexplored_since)


async def _note(conn: Any, plugin_key_id: uuid.UUID, journal_fid: str, new: Heard) -> None:
    """Outside the transaction that kept what was sent, and whatever goes wrong
    here is no trouble of the plugin's. The log says what kind of thing it was."""
    try:
        if await ready(conn):
            await _keep(conn, plugin_key_id, journal_fid, new)
    except Exception as error:
        log.warning("Your PCs: could not note what a plugin sent (%s)", type(error).__name__)


async def note_events(conn: Any, plugin_key_id: uuid.UUID, journal_fid: str, version: str,
                      events: Iterable[Any], docked: Optional[Mapping[str, Any]] = None) -> None:
    """A batch for Haul has come from this PC."""
    now = datetime.now(timezone.utc)
    # Frontier's list of the carrier's goods is asked for by EDMC, and is no line of the game.
    lines = [one for one in events if isinstance(one, Mapping) and one.get("event") in readings.KINDS
             and one.get("event") != carrier.CAPI_CARGO]
    times = []
    for line in lines:
        try:
            times.append(readings.when(line))
        except readings.Refused:
            continue
    if not times:
        return
    mine = (plugin_key_id, journal_fid)
    berth, since = flown(_berths.get(mine), [*([docked] if docked else []), *lines], now)
    if berth is not None:
        _berths[mine] = berth
    await _note(conn, plugin_key_id, journal_fid,
                Heard(min(max(times), now), version_of(version), unexplored_since=since))


async def note_exploration(conn: Any, plugin_key_id: uuid.UUID, journal_fid: str, version: str,
                           times: Iterable[datetime]) -> None:
    """Lines of exploration have come from this PC, of these times."""
    newest = max(times, default=None)
    if newest is not None:
        newest = min(newest, datetime.now(timezone.utc))
        await _note(conn, plugin_key_id, journal_fid, Heard(newest, version_of(version), explored_at=newest))


async def note_place(conn: Any, plugin_key_id: uuid.UUID, journal_fid: str, at: datetime) -> None:
    """Which system a commander is in has come from this PC. Not where: only when."""
    await _note(conn, plugin_key_id, journal_fid, Heard(min(at, datetime.now(timezone.utc))))


async def forget(conn: Any, plugin_key_id: uuid.UUID) -> None:
    """The key was cancelled. Call it in the same transaction."""
    for mine in [one for one in _berths if one[0] == plugin_key_id]:
        del _berths[mine]
    if await ready(conn):
        await conn.execute("DELETE FROM v3_private.plugin_heard WHERE plugin_key_id = $1", plugin_key_id)


class Newest(NamedTuple):
    """Of one commander on one PC: up to when it is known what they did there."""
    pc: uuid.UUID
    journal_fid: str
    # The game's time of the newest line of theirs from there, which past journals
    # never make older; it is up to ``EVERY`` behind what has come.
    game_at: datetime
    explored_at: Optional[datetime] = None
    unexplored_since: Optional[datetime] = None


async def newest(conn: Any, account_id: uuid.UUID) -> list[Newest]:
    """Of the member's own live keys, a row for each commander played there. None
    until migration 063."""
    if not await ready(conn):
        return []
    return [Newest(**row) for row in await conn.fetch(
        """
        SELECT plugin_key_id AS pc, journal_fid, game_at, explored_at, unexplored_since
          FROM v3_identity.plugin_key JOIN v3_private.plugin_heard USING (plugin_key_id)
         WHERE account_id = $1 AND revoked_at IS NULL
        """, account_id)]


def changed_over(lines: Iterable[Newest], seen: Mapping[str, Optional[datetime]]) -> frozenset[str]:
    """Who has stopped, of the commanders in ``seen`` (by their FIDs, with when each
    was last seen anywhere). Of one who has been seen since by another way, in a
    journal uploaded by hand or from a PC whose key is gone, it is not known."""
    lines = [one for one in lines if one.journal_fid in seen]
    found = set()
    for fid, seen_at in seen.items():
        last = max((one for one in lines if one.journal_fid == fid), key=lambda one: one.game_at, default=None)
        if last is None or (seen_at is not None and seen_at - last.game_at >= EVERY):
            continue
        since = max(last.game_at, seen_at or last.game_at)
        if any(one.pc == last.pc and one.journal_fid != fid and one.game_at > since for one in lines):
            found.add(fid)
    return frozenset(found)


def still_there(lines: Iterable[Newest], journal_fid: str, seen_at: datetime, told_by_plugin: bool) -> Optional[datetime]:
    """Up to when a commander is known to have been where they were seen: a PC that
    would have said if they had left has sent lines of them since. That is one that
    tells each system (``told_by_plugin``: so it was known where they were), or
    sends their exploration, a jump among it. None where nothing says so: another
    PC has sent lines of them since too, or a jump is missing."""
    since = [one for one in lines if one.journal_fid == journal_fid and one.game_at > seen_at - EVERY]
    if len(since) != 1:
        return None
    (one,) = since
    explores = one.explored_at is not None and one.explored_at > seen_at - EVERY
    return one.game_at if one.game_at > seen_at and one.unexplored_since is None and (told_by_plugin or explores) else None


@dataclass(frozen=True)
class Commander:
    """One who is played on a PC."""
    name: str
    game_at: datetime
    explored_at: Optional[datetime]
    sends_no_exploration: bool


@dataclass(frozen=True)
class PC:
    plugin_version: Optional[str]
    # Who played there last comes first.
    commanders: tuple[Commander, ...]


async def of_member(conn: Any, account_id: uuid.UUID, now: Optional[datetime] = None) -> dict[uuid.UUID, PC]:
    """The member's own live keys that something of the game has come with. Only
    the commanders who are linked to the account today are named."""
    if not await ready(conn):
        return {}
    names = {one["journal_fid"]: one["commander_name"] for one in await verified_commanders(conn, account_id)}
    rows = await conn.fetch(
        """
        SELECT plugin_key_id, journal_fid, heard_at, plugin_version, game_at, explored_at, unexplored_since
          FROM v3_identity.plugin_key JOIN v3_private.plugin_heard USING (plugin_key_id)
         WHERE account_id = $1 AND revoked_at IS NULL
         ORDER BY game_at DESC, journal_fid
        """, account_id)
    now = now or datetime.now(timezone.utc)
    by_key: dict[uuid.UUID, list[Any]] = {}
    for row in rows:
        by_key.setdefault(row["plugin_key_id"], []).append(row)
    return {key: PC(
        # The plugin is one for the PC: what it said last holds, whoever was playing.
        next((row["plugin_version"] for row in sorted(mine, key=lambda one: one["heard_at"], reverse=True)
              if row["plugin_version"]), None),
        tuple(Commander(names[row["journal_fid"]], row["game_at"], row["explored_at"],
                        row["unexplored_since"] is not None and now - row["unexplored_since"] > LATE)
              for row in mine if row["journal_fid"] in names)) for key, mine in by_key.items()}
