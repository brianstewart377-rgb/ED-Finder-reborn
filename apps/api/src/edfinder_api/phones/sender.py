"""Sends what has fallen due to the phones of the members who want it.

A loop that lives as long as the API process, started in ``main.py`` only on the live site,
as the carrier reader is: the test copy of a new build runs against the same database and
must send nothing. (It has no key to do it with either.) Once a minute it looks in the site's
own database whether something has fallen due (due.py). Only then does anything leave the
Pi, to the company behind that phone's browser and to nobody else (push.py). Nothing comes in.

**A message comes once.** Up to when a phone has been told is written down before the
message leaves, and only where nobody has changed that since it was read. So a restart in the
middle can lose one, and never sends one twice. Where the company could not take it, that is
taken back, and it is tried again: after a minute, two, four, and at most every hour, until it
is too late to be told. An answer that got lost on the way could bring one a second time; it has
the first one's mark then, and the phone puts it in the first one's place without a sound.

**One member's trouble is nobody else's.** Each member is looked up, and each phone told, by
itself: what goes wrong with one is logged, and the next is served. A company that does not
answer is given a few seconds.

**A phone that is gone** is taken off when its company says so (404 or 410), and once a day those
that nobody has been signed in on for long. Any other refusal
(a clock that is wrong here, a new key) takes nobody off: it is not the phone's doing.

The log says how many went and through whom, and never whose, where to, or what.
"""
from __future__ import annotations

import asyncio
from collections.abc import Mapping
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
from itertools import groupby
import logging
from types import MappingProxyType
from typing import Final, Optional
import uuid

import asyncpg
from cryptography.hazmat.primitives.asymmetric import ec
import httpx

from edfinder_api import failures
from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.phones import due, phones, push
from edfinder_api.v3_schema import current_generation_schema

log = logging.getLogger("ed_finder")

LOOP_SECONDS: Final = 60
FIRST_PASS_SECONDS: Final = 30
PASS_SECONDS: Final = 300
# What one member's rows may take to be read, and one phone to be told.
MEMBER_SECONDS: Final = 20
PHONE_SECONDS: Final = 20
AT_A_TIME: Final = 4
LONGEST_WAIT: Final = timedelta(hours=1)

LITTLE: Final = "ED-Finder has news"
TEST: Final = due.Kind("A test from ED-Finder. It works.", "/account")


async def send(pool: asyncpg.Pool, phone: phones.Phone, kind: due.Kind, mark: str, key: ec.EllipticCurvePrivateKey,
               now: datetime, *, moment: Mapping[str, int] = MappingProxyType({}),
               transport: Optional[httpx.AsyncBaseTransport] = None) -> push.Outcome:
    """One message to one phone, and what became of it kept with the phone. ``mark``: a second
    one with the same takes the first one's place. ``moment``: what it is about (due.moment)."""
    said: dict[str, str | int] = {"says": kind.says, "opens": kind.opens, "mark": mark, **moment}
    if phone.says_little:
        said = {"says": LITTLE, "opens": kind.opens, "mark": mark}
    outcome, status = await push.hand_in(
        phone.push_address, phone.phone_key, phone.phone_secret, said, key=key, now=now, transport=transport)
    if outcome in (push.TAKEN, push.GONE):
        async with pool.acquire() as conn:
            await (phones.reached(conn, phone, now) if outcome == push.TAKEN else phones.gone(conn, phone))
    log.log(logging.WARNING if outcome == push.REFUSED else logging.INFO,
            "Phone messages: one through %s: %s (%s)", phone.through or "nobody the site knows", outcome, status or "no answer")
    return outcome


class Sender:
    """``transport`` is for tests."""

    def __init__(self, pool: asyncpg.Pool, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        self.pool = pool
        self._transport = transport
        self._places = asyncio.Semaphore(AT_A_TIME)
        # A phone whose company had trouble: how often by now, and when it is tried again.
        self._waits: dict[uuid.UUID, tuple[int, datetime]] = {}
        # The day on which the phones that nobody is signed in on any more were last cleared away.
        self._cleared: Optional[date] = None
        # The members whose rows could not be read in the pass that is going.
        self._not_looked_up: list[Exception] = []

    async def one_pass(self, now: Optional[datetime] = None) -> None:
        now = now or datetime.now(timezone.utc)
        key = push.site_key()
        if key is None:
            return
        async with self.pool.acquire() as conn:
            if not await phones.ready(conn):
                return
            if self._cleared != now.date():
                await phones.forget_long_over(conn)
                self._cleared = now.date()
            everybodys = await phones.everybodys(conn)
        self._waits = {one.phone_id: self._waits[one.phone_id] for one in everybodys if one.phone_id in self._waits}
        if not everybodys:
            return
        galaxy = await current_generation_schema(self.pool)
        to_tell = []
        members, self._not_looked_up = 0, []
        for account_id, theirs in groupby(everybodys, key=lambda one: one.owner_account_id):
            members += 1
            to_tell += [self._tell(phone, wanted, key, now)
                        for phone, wanted in await self._due(account_id, list(theirs), now, galaxy)]
        await asyncio.gather(*to_tell)
        if len(self._not_looked_up) == members:
            # One member's trouble is nobody else's; everybody's is the loop's own. Nobody
            # could be told anything in this pass, so it is a pass that failed.
            raise self._not_looked_up[-1]

    async def _due(self, account_id: uuid.UUID, theirs: list[phones.Phone], now: datetime,
                   galaxy: Optional[str]) -> list[tuple[phones.Phone, list[due.Due]]]:
        """Which of a member's phones are to be told what."""
        try:
            async with asyncio.timeout(MEMBER_SECONDS), self.pool.acquire() as conn:
                fids = [one["journal_fid"] for one in await verified_commanders(conn, account_id)]
                found = await due.of_member(conn, account_id, fids, min(one.told_until for one in theirs), now, galaxy)
        except Exception as error:  # the others are still to be told; the log says what kind
            log.warning("Phone messages: one member's could not be looked up (%s)", failures.went_wrong(failures.PHONE_MESSAGES, error))
            self._not_looked_up.append(error)
            return []
        wanted = [(phone, [one for one in found if one.at > phone.told_until and getattr(phone, one.kind)])
                  for phone in theirs if self._waits.get(phone.phone_id, (0, now))[1] <= now]
        return [(phone, some) for phone, some in wanted if some]

    async def _tell(self, phone: phones.Phone, wanted: list[due.Due], key: ec.EllipticCurvePrivateKey,
                    now: datetime) -> None:
        try:
            async with self._places, asyncio.timeout(PHONE_SECONDS):
                for one in wanted:
                    if not await self._written(phone, one.at):
                        return
                    phone, before = replace(phone, told_until=one.at), phone.told_until
                    outcome = await send(self.pool, phone, due.KINDS[one.kind], f"{one.kind}-{one.at.timestamp():.0f}",
                                         key, now, moment=due.moment(one), transport=self._transport)
                    if outcome == push.LATER:
                        await self._written(phone, before)
                        times = self._waits.get(phone.phone_id, (0, now))[0] + 1
                        self._waits[phone.phone_id] = times, now + min(LONGEST_WAIT, timedelta(minutes=2 ** min(times, 7) // 2))
                        return
                    self._waits.pop(phone.phone_id, None)
                    if outcome == push.GONE:
                        return
        except Exception as error:  # one phone's trouble is no other's; the log says what kind
            log.warning("Phone messages: one phone could not be told (%s)", failures.went_wrong(failures.PHONE_MESSAGES, error))

    async def _written(self, phone: phones.Phone, until: datetime) -> bool:
        async with self.pool.acquire() as conn:
            return await phones.told(conn, phone, until)


async def run_forever(pool: asyncpg.Pool, sender: Optional[Sender] = None) -> None:
    """The loop. Ends only when cancelled (the API shutting down)."""
    sender = sender or Sender(pool)
    await asyncio.sleep(FIRST_PASS_SECONDS)
    while True:
        try:
            await asyncio.wait_for(sender.one_pass(), PASS_SECONDS)
            failures.pass_went_well(failures.PHONE_MESSAGES)
        except Exception as error:  # one bad pass must not end the loop; the log says what kind and where
            log.warning("Phone messages: a pass failed (%s)", failures.pass_failed(failures.PHONE_MESSAGES, error))
        await asyncio.sleep(LOOP_SECONDS)
