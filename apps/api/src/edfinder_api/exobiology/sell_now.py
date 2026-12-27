"""The nearest Vista Genomics from where a commander is, for the plugin, which says it beside
what their unsold samples are worth (routers/my_route.py, unsold_now.py).

It is asked for once a minute by a plugin whose commander carries samples worth ``WORTH_SAYING``
or more, and answered as the Exobiology page answers it (``to_sell.nearest``), for samples alone.
Which stations were found from a system is kept in memory for ``LASTS``, as their services come
once a night: a commander who stays asks the galaxy once, and one who flies once for each system
in which they are asked for. The member's own carrier (own_carrier.py) is looked for each time
and never kept with those, which are for every member; it moves, too.

It may take ``LONGEST_SECONDS``. Where that is not enough, or the database refuses, nothing is
said, and nothing is tried again for ``AFTER_TROUBLE``: the stops wait for nothing.
"""
from __future__ import annotations

import asyncio
from dataclasses import replace
import logging
import time
from typing import Any, Final, Optional
import uuid

import asyncpg

from edfinder_api.exobiology import own_carrier, targets, to_sell
from edfinder_api.journal.flight_log import SOL_ID64
from edfinder_api.v3_schema import current_generation_schema

log = logging.getLogger("ed_finder")

# Below it the plugin says nothing of what is on board, and so not where to sell it.
WORTH_SAYING: Final = 100_000_000
LASTS: Final = 3_600.0
AFTER_TROUBLE: Final = 300.0
LONGEST_SECONDS: Final = 2.0
# The systems whose answer is kept, the ones asked for last.
KEPT_MAX: Final = 200

_found: dict[int, tuple[float, to_sell.Places]] = {}
# By the account: one member's trouble is not another's.
_not_before: dict[uuid.UUID, float] = {}


async def _look(connection: Any, account_id: uuid.UUID, whose: targets.Whose) -> Optional[to_sell.Places]:
    schema = await current_generation_schema(connection)
    seen = await targets.last_seen(connection, schema, account_id, whose) if schema is not None else None
    if schema is None or seen is None:
        return None
    # A place that is not known is kept as Sol's.
    here = (await targets.places(connection, schema, [seen.id64])).get(seen.id64)
    if here is None or not (any(here) or seen.id64 == SOL_ID64):
        return None
    now = time.monotonic()
    until, places = _found.get(seen.id64, (0.0, to_sell.Places()))
    if now >= until:
        places = (await to_sell.nearest(connection, schema, here, services=(to_sell.SAMPLES,))).samples
        _found.pop(seen.id64, None)
        _found[seen.id64] = (now + LASTS, places)
        while len(_found) > KEPT_MAX:
            del _found[next(iter(_found))]
    return replace(places, carrier=(await own_carrier.nearest(connection, schema, account_id, here)).samples)


async def of(connection: Any, account_id: uuid.UUID, whose: targets.Whose) -> Optional[to_sell.Places]:
    """For one of the member's own commanders; the caller knows that. None where it is not known
    where they are, or it could not be found in a moment. Call it outside a transaction."""
    if time.monotonic() < _not_before.get(account_id, 0.0):
        return None
    try:
        async with asyncio.timeout(LONGEST_SECONDS):
            return await _look(connection, account_id, whose)
    except (asyncpg.PostgresError, asyncpg.InterfaceError, OSError, TimeoutError) as error:
        log.warning("exobiology: where to sell could not be looked for, for the plugin: %s", type(error).__name__)
        _not_before[account_id] = time.monotonic() + AFTER_TROUBLE
        return None
