"""The searches for missing time that "My samples" makes (my_samples.py), and how long they may take.

Before it says what is on board, or what a death took, it looks for a time that is missing from
the commander's journals (journal/holes.py): what was there before one may have been sold in it.
Each such search is some statements, up to 60 of them, and there is one for each late death, one
for what each commander has on board and one for a sale of samples never seen here. So:

* All the searches of one answer together have ``TOGETHER_SECONDS``, and none begins or goes on
  once the answer is ``BEGUN_WITHIN`` old. After one that ran out of time no more are made.
* What was not searched is not guessed: ``NotLooked``, and the page says so.
* What a search came to is kept in memory alone, as the API is one process (haul/tracker.py),
  by the member, the commander and the two moments it looks between. A time in the past stays as
  it is, so a death is searched once. Newest first and kept, the rest comes with the next answers.
* One that had nearly all of the time and ran out of it is not tried again for ``AFTER_TROUBLE``,
  so that it does not take the time of the others in every answer.

WHEN IT IS THROWN AWAY: once a line comes in, of whichever of the member's commanders, by an
upload or by the plugin, that is not later than the end of the time searched: from before the
death it can fill the missing time, or show one. Both ways in say so here after their commit
(``coming_in``, ``came_in``); lines are never changed or removed in another way. A sample taken
again, a sale, a later death: these are after it and change nothing here, and what they do change
(``my_samples.LateDeaths``) is worked out anew for every answer. What is on board has no end yet,
so any new line throws that away. Nothing is kept for more than ``LASTS`` or over a start of the
API, in case somebody puts a backup back.
"""
from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable, Iterable
from contextlib import asynccontextmanager
from datetime import datetime
import logging
import time
from typing import Final, NamedTuple, Self
import uuid

import asyncpg

from edfinder_api.journal.holes import END_OF_TIME, Hole

log = logging.getLogger("ed_finder")

# As long as one statement may take. Nearly always they are done in a fraction of it.
TOGETHER_SECONDS: Final = 5.0
# Of the fifteen seconds of the whole answer (``my_samples.ANSWER_SECONDS``): the rest is for
# the names and prices that come after.
BEGUN_WITHIN: Final = 10.0
# With less than this it may have been the others that took its time.
NEARLY_ALL: Final = 4.0
AFTER_TROUBLE: Final = 3_600.0
LASTS: Final = 86_400.0
# Twenty members with two commanders and five deaths each are half of it.
KEPT_MAX: Final = 500

Search = Callable[[asyncpg.Connection, uuid.UUID, uuid.UUID, datetime, datetime], Awaitable[Hole | None]]


class NotLooked(Exception):
    """There was no time for this search, or not enough."""


class _Key(NamedTuple):
    account_id: uuid.UUID
    commander_id: uuid.UUID
    search: str
    since: datetime
    until: datetime


class _Kept(NamedTuple):
    lasts_until: float
    hole: Hole | None
    ran_out: bool = False


_kept: dict[_Key, _Kept] = {}
_open: list[Looks] = []


def came_in(account_id: uuid.UUID, at: Iterable[datetime]) -> None:
    """Lines of these moments have come in for the member. Call it once they are in the database."""
    oldest = min(at, default=None)
    if oldest is None:
        return
    for looks in _open:
        if looks.account_id == account_id:
            looks.oldest = oldest if looks.oldest is None else min(looks.oldest, oldest)
    for key in [key for key, kept in _kept.items()
                if key.account_id == account_id and oldest <= key.until and not kept.ran_out]:
        del _kept[key]


@asynccontextmanager
async def coming_in(account_id: uuid.UUID, at: Iterable[datetime]) -> AsyncIterator[None]:
    """Round the transaction that brings them: also where it ends in an error, as one search
    too many is no harm."""
    try:
        yield
    finally:
        came_in(account_id, at)


class Looks:
    """The searches of one answer. Open it before the database is read: what comes in
    meanwhile is not in what the answer sees, and then that is not kept."""

    def __init__(self, account_id: uuid.UUID) -> None:
        self.account_id = account_id
        # The oldest line that came in since.
        self.oldest: datetime | None = None
        self._left, self._over = TOGETHER_SECONDS, False
        self._ends = time.monotonic() + BEGUN_WITHIN

    def __enter__(self) -> Self:
        _open.append(self)
        return self

    def __exit__(self, *_: object) -> None:
        _open.remove(self)

    async def hole(self, connection: asyncpg.Connection, search: Search, commander_id: uuid.UUID, since: datetime,
                   until: datetime = END_OF_TIME) -> Hole | None:
        """What ``search`` (``holes.last_hole``, ``holes.only_hole``) finds between the two. Call it in a
        transaction: a search that is ended leaves the rest of it as it was."""
        key, now = _Key(self.account_id, commander_id, getattr(search, "__name__", ""), since, until), time.monotonic()
        kept = _kept.get(key)
        if kept is not None and now < kept.lasts_until:
            if kept.ran_out:
                raise NotLooked
            return kept.hole
        allowed = min(self._left, self._ends - now)
        if self._over or allowed <= 0:
            raise NotLooked
        try:
            async with asyncio.timeout(allowed):
                async with connection.transaction():
                    hole = await search(connection, self.account_id, commander_id, since, until)
        except (asyncpg.QueryCanceledError, TimeoutError) as error:
            self._over = True
            log.warning("exobiology: a search for missing time in a member's journals ran out of its %.1f seconds", allowed)
            if allowed >= NEARLY_ALL:
                _keep(key, _Kept(now + AFTER_TROUBLE, None, ran_out=True))
            raise NotLooked from error
        finally:
            self._left -= time.monotonic() - now
        if self.oldest is None or until < self.oldest:
            _keep(key, _Kept(now + LASTS, hole))
        return hole


def _keep(key: _Key, what: _Kept) -> None:
    _kept.pop(key, None)
    while len(_kept) >= KEPT_MAX:
        # The one that was kept first.
        del _kept[next(iter(_kept))]
    _kept[key] = what
