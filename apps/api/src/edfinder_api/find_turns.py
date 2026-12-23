"""How many Find searches run at one time, over the whole site.

Find is open without signing in, and each search holds one of the API's 20
database connections while it works, for up to 15 seconds a statement. Nothing
stopped one visitor from asking for all 20 at the same moment, and then
signing in, Haul and the health check waited as well.

So four run at a time. Two of the four places are open to anyone. The other
two are kept for members, so that visitors cannot keep a member out. A search
that finds no place waits a few seconds for one, and is then told to try
again; the Find page shows those words, with its Retry button.

Who is asking is only looked up when both open places are taken, so an
ordinary search costs nothing more than before. The API runs as one process
(Dockerfile.release), so these counts are the whole site's.
"""
from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

OPEN_TO_ANYONE = 2
KEPT_FOR_MEMBERS = 2
WAIT_SECONDS = 5.0

_open_to_anyone = asyncio.Semaphore(OPEN_TO_ANYONE)
_kept_for_members = asyncio.Semaphore(KEPT_FOR_MEMBERS)


class FindBusy(Exception):
    """No place came free in time."""


@asynccontextmanager
async def a_turn(is_a_member: Callable[[], Awaitable[bool]]) -> AsyncIterator[None]:
    """A place among the searches running, given back when the block ends."""
    places = _open_to_anyone
    if places.locked() and await is_a_member():
        places = _kept_for_members
    try:
        await asyncio.wait_for(places.acquire(), timeout=WAIT_SECONDS)
    except TimeoutError as error:
        raise FindBusy from error
    try:
        yield
    finally:
        places.release()
