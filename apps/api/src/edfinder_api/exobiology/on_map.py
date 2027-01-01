"""Where a member's samples are, for the Map page: the place of each system with one on
board, lost with a death or sold. What is on board, lost and sold is ``my_samples``'s to
say; here is only which systems are asked about, and where they are.

Read when the map asks for it, from two places and no others:

  * the galaxy, by the systems' own numbers (``systems_pk``), with the class of each main
    star (``bodies_system_idx``), as the flight log reads them;
  * for a system that the galaxy does not have, the member's own jump to it
    (``journal_event_system_idx``), one look for each.

At most ``UNSOLD_MAX`` systems with something on board or lost, the best paid first, and
``my_samples.SOLD_SYSTEMS_MAX`` where all was sold, the newest first: 500 in all. A statement is
ended after ``STATEMENT_TIMEOUT_MS``. Where that is not enough the map is told of none of
them (``in_time``): what is on board is said all the same.
"""
from __future__ import annotations

import asyncio
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final
import uuid

import asyncpg

from edfinder_api.config import log
from edfinder_api.exobiology import my_samples, targets
from edfinder_api.journal.flight_log import systems_sql

UNSOLD_MAX: Final = 300
STATEMENT_TIMEOUT_MS: Final = 5_000
# And all of it after this: it comes after what my_samples reads, which has its own time.
SECONDS: Final = 6.0


@dataclass(frozen=True)
class Place:
    name: str
    at: tuple[float, float, float]
    star_class: str | None = None


@dataclass(frozen=True)
class OnMap:
    # By the systems' numbers. One that nobody knows the place of is left out.
    places: dict[str, Place]
    # Of each commander, the newest systems where something they sampled was sold, and how many
    # there are in all.
    sold: dict[uuid.UUID, tuple[Sequence[str], int]]


def sold_listed(read: my_samples.Read) -> dict[uuid.UUID, tuple[Sequence[str], int]]:
    """The newest of each commander; with two, each has half of the room."""
    most = my_samples.SOLD_SYSTEMS_MAX // max(1, len(read.commanders))
    return {whose: (systems[:most], len(systems)) for whose, systems in read.sold_in.items()}


def unsold_listed(read: my_samples.Read) -> list[str]:
    """The systems with something on board, and then those with something lost that is still to be
    taken again, each once, the best paid first."""
    everybody = my_samples.views(read)[:1]
    found = [one.sample.system_id64 for view in everybody for one in view.samples]
    found += [one.sample.system_id64 for view in everybody for lost in view.taken for one, again in lost.samples
              if not again]
    return list(dict.fromkeys(found))[:UNSOLD_MAX]


async def read(connection: asyncpg.Connection, schema: str, account_id: uuid.UUID, samples: my_samples.Read) -> OnMap:
    """Of the member's own samples, which ``samples`` are."""
    sold = sold_listed(samples)
    wanted = list(dict.fromkeys([*unsold_listed(samples), *(one for listed, _ in sold.values() for one in listed)]))
    numbers = [int(one) for one in wanted if one.isascii() and one.isdigit() and int(one) <= targets.BIGGEST_ID]
    if not numbers:
        return OnMap({}, sold)
    places: dict[str, Place] = {}
    async with connection.transaction(readonly=True):
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(STATEMENT_TIMEOUT_MS))
        for row in await connection.fetch(systems_sql(schema), numbers):
            if at := targets.placed(row):
                places[str(row["id64"])] = Place(row["name"], at, row["spectral_class"])
        if missing := [str(one) for one in numbers if str(one) not in places]:
            for row in await connection.fetch(targets.STAR_POS_SQL, account_id, missing):
                if (at := targets.position_of(row["star_pos"])) and row["system_name"]:
                    places[row["system_id64"]] = Place(row["system_name"], at)
    return OnMap(places, sold)


async def in_time(connection: asyncpg.Connection, schema: str, account_id: uuid.UUID,
                  samples: my_samples.Read) -> OnMap | None:
    """The same; None where that took too long."""
    try:
        async with asyncio.timeout(SECONDS):
            return await read(connection, schema, account_id, samples)
    except (asyncpg.QueryCanceledError, TimeoutError):
        log.warning("exobiology: the places of a member's samples were not read in time")
        return None
