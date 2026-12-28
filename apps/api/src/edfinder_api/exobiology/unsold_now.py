"""What the samples one commander has not sold are worth, for the plugin, which draws it
over the game (routers/my_route.py).

It is asked for once a minute by every plugin that draws it, so it is worked out
(``my_samples.on_board``) and then kept in memory alone, as the API is one process
(haul/tracker.py). It is worked out again:

* after a sample came in from the plugin (``sampled``);
* after anything else that the pages are told of as ``changes.SOLD``: a sale, a death, an
  upload of journals, that nothing is on board any more or that taken back, and another
  commander on the account;
* after ``LASTS``, for what is told of nowhere: a scan that came in late and says that
  somebody had walked there before, or a jump that shows a hole in the journals.

A jump or a scan from the ship changes nothing here, so while a member only flies it is
not read again. The time it is given with may then be older than their newest line. That
is right for the plugin, which adds what its own game wrote after it: whatever would
change the sum has it worked out again.

It may take ``LONGEST_SECONDS``, and a statement ``STATEMENT_TIMEOUT_MS``. Where that is
not enough, or the database refuses, nothing is said, and it is not tried again for
``AFTER_TROUBLE``: the stops are what the plugin asks for, and they wait for nothing.

``not_sent_from``: some of them may be sold, on a PC from which that never came. The sum
stays as it is, and the pages say the same beside it. That is read each time, as it changes
with what a PC sends and with nothing else.
"""
from __future__ import annotations

import asyncio
from collections import Counter
import logging
import time
from typing import Final, NamedTuple, Optional
import uuid

import asyncpg

from edfinder_api import changes
from edfinder_api.exobiology import my_samples
from edfinder_api.haul import heard

log = logging.getLogger("ed_finder")

LASTS: Final = 600.0
AFTER_TROUBLE: Final = 300.0
STATEMENT_TIMEOUT_MS: Final = 1_000
LONGEST_SECONDS: Final = 2.0


class _Kept(NamedTuple):
    # What had come in when it was read.
    stands: tuple[int, int]
    until: float
    # None: it could not be worked out.
    what: Optional[my_samples.OnBoard]


_kept: dict[tuple[uuid.UUID, uuid.UUID], _Kept] = {}
_sampled: Counter[uuid.UUID] = Counter()


def sampled(account_id: uuid.UUID) -> None:
    """A sample of the member's has come in. Call it once it is in the database."""
    _sampled[account_id] += 1


async def of(connection: asyncpg.Connection, account_id: uuid.UUID, commander_id: uuid.UUID) -> Optional[my_samples.OnBoard]:
    """For one of the member's own commanders; the caller knows that. None where it could not
    be worked out in a moment. Call it outside a transaction."""
    now, stands = time.monotonic(), (changes.count(account_id, changes.SOLD), _sampled[account_id])
    kept = _kept.get((account_id, commander_id))
    if kept is not None and now < kept.until and (kept.what is None or kept.stands == stands):
        return kept.what
    what, lasts = None, AFTER_TROUBLE
    try:
        async with asyncio.timeout(LONGEST_SECONDS):
            what = await my_samples.on_board(connection, account_id, commander_id, STATEMENT_TIMEOUT_MS)
        lasts = LASTS
    except (asyncpg.PostgresError, asyncpg.InterfaceError, OSError, TimeoutError, my_samples.TooManyLines) as error:
        log.warning("exobiology: what is unsold could not be read for the plugin: %s", type(error).__name__)
    _kept[account_id, commander_id] = _Kept(stands, now + lasts, what)
    return what


async def not_sent_from(connection: asyncpg.Connection, account_id: uuid.UUID, journal_fid: str,
                        found: my_samples.OnBoard) -> list[str]:
    """The PCs on which this commander has played since the oldest of these samples was finished, and
    which did not send what they did there. Call it outside a transaction."""
    if found.since is None:
        return []
    try:
        return await heard.silent_since(connection, account_id, journal_fid, found.since)
    except asyncpg.PostgresError as error:
        log.warning("exobiology: which PC does not send could not be read for the plugin: %s", type(error).__name__)
        return []
