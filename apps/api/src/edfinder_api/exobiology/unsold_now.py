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

``before_here``: what the commander sampled before in the system they are in now, on any
PC, and what became of it, so that the plugin on a PC that never saw it marks it. It is in
what was worked out already (``my_samples.became``), so for it only the newest line of theirs
that names a system is read, one row by the index of their lines in order of time. Where
they did sample there before, which is seldom, two more small reads tell what their own
journals call those planets and on how many others there they counted life; those are kept
until they move or sample.

``not_sent_from``: some of them may be sold, on a PC from which that never came. The sum
stays as it is, and the pages say the same beside it. That is read each time, as it changes
with what a PC sends and with nothing else.
"""
from __future__ import annotations

import asyncio
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import replace
import logging
import time
from typing import Final, NamedTuple, Optional
import uuid

import asyncpg

from edfinder_api import failures
from edfinder_api import changes
from edfinder_api.exobiology import flown_past, my_samples, targets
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
        log.warning("exobiology: what is unsold could not be read for the plugin: %s", failures.where(error))
    _kept[account_id, commander_id] = _Kept(stands, now + lasts, what)
    return what


class Here(NamedTuple):
    """The system the site last saw a commander in, and what they sampled there before."""

    system_id64: str
    # The oldest first, at most ``my_samples.LAST_MAX``.
    samples: tuple[my_samples.Before, ...] = ()
    # What their journals call each of those planets, by the game's number of it.
    names: Mapping[str, str] = {}
    # On how many planets there the member's journals count more life than this commander has
    # taken and still has or sold: one they never sampled, or one with a kind left.
    left: int = 0


_here: dict[tuple[uuid.UUID, uuid.UUID], tuple[tuple[int, int], float, Here]] = {}


async def before_here(connection: asyncpg.Connection, account_id: uuid.UUID, whose: targets.Whose,
                      found: my_samples.OnBoard) -> Optional[Here]:
    """For one of the member's own commanders; the caller knows that. None where the site does not
    know where they are, or that could not be read in a moment. Call it outside a transaction."""
    stands = (changes.count(account_id, changes.SOLD), _sampled[account_id])
    try:
        async with asyncio.timeout(LONGEST_SECONDS), connection.transaction(readonly=True):
            await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
            row = await connection.fetchrow(targets.JOURNAL_OF_ONE_SQL, account_id, list(targets._TRAVELLED),
                                            whose.commander_id)
            system = row and row["system_id64"]
            if not system:
                return None
            samples = found.before.get(system, ())[-my_samples.LAST_MAX:]
            if not samples:
                return Here(system)
            kept = _here.get((account_id, whose.commander_id))
            if kept is not None and kept[0] == stands and time.monotonic() < kept[1] and (
                    kept[2].system_id64, kept[2].samples) == (system, samples):
                return kept[2]
            planets = sorted({one.sample.body_id for one in samples})
            names = {named["body_id"]: named["body_name"] for named in await connection.fetch(
                my_samples.NAMES_SQL, account_id, [system] * len(planets), planets) if named["body_name"]}
            # A signal is one kind of life: a planet with more of them than kinds taken has some left.
            taken: dict[str, set[str]] = {}
            for one in samples:
                if one.fate != my_samples.LOST:
                    taken.setdefault(one.sample.body_id, set()).add(one.sample.genus or one.sample.species.split("_")[0])
            counted = await flown_past.passed_in(connection, account_id, [int(system)]) if system.isascii() and system.isdigit() \
                and int(system) <= targets.BIGGEST_ID else []
            here = Here(system, samples, names, sum(one.biological > len(taken.get(str(one.body_id), ())) for one in counted))
    except (asyncpg.PostgresError, asyncpg.InterfaceError, OSError, TimeoutError) as error:
        log.warning("exobiology: what was sampled before could not be read for the plugin: %s", failures.where(error))
        return None
    _here[account_id, whose.commander_id] = (stands, time.monotonic() + LASTS, here)
    return here


# The surest first: what a commander still has says more than what they sold of the same before.
_SUREST: Final = (my_samples.ON_BOARD, my_samples.SOLD, my_samples.GONE, my_samples.LOST)


async def before_in(connection: asyncpg.Connection, account_id: uuid.UUID, commanders: Sequence[uuid.UUID],
                    system_id64: int) -> dict[str, list[my_samples.Before]]:
    """For a system's own page: what these commanders of the member's sampled there, by the game's
    number of the planet, each species once for each of them with the surest of what became of it. Nothing new is
    read where ``of`` has it in memory. Call it outside a transaction."""
    each: dict[tuple[uuid.UUID, str, str], my_samples.Before] = {}
    for commander_id in commanders:
        found = await of(connection, account_id, commander_id)
        for one in found.before.get(str(system_id64), ()) if found is not None else ():
            place = (commander_id, one.sample.body_id, one.sample.species)
            if place not in each or _SUREST.index(one.fate) < _SUREST.index(each[place].fate):
                each[place] = replace(one, commander_id=commander_id)
    planets: dict[str, list[my_samples.Before]] = {}
    for (_, body, _), one in sorted(each.items(), key=lambda kept: kept[1].sample.at):
        planets.setdefault(body, []).append(one)
    return planets


async def not_sent_from(connection: asyncpg.Connection, account_id: uuid.UUID, journal_fid: str,
                        found: my_samples.OnBoard) -> list[str]:
    """The PCs on which this commander has played since the oldest of these samples was finished, and
    which did not send what they did there. Call it outside a transaction."""
    if found.since is None:
        return []
    try:
        return await heard.silent_since(connection, account_id, journal_fid, found.since)
    except asyncpg.PostgresError as error:
        log.warning("exobiology: which PC does not send could not be read for the plugin: %s", failures.where(error))
        return []
