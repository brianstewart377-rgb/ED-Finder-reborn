"""Find: the count of matches.

The count is the costly half of a search. It is asked last, within a time
budget. Moved here from local_search.py on 15 November 2026.
"""
from __future__ import annotations

from typing import Any

import asyncpg

from edfinder_api.find_limits import LOCAL_SEARCH_RESULT_CAP


def _bounded_v3_total(qualifying: int | None) -> tuple[int, bool]:
    """Turn the cap+1 sentinel count into the public total contract."""
    count = int(qualifying) if qualifying is not None else 0
    return min(count, LOCAL_SEARCH_RESULT_CAP), count > LOCAL_SEARCH_RESULT_CAP


def total_from_short_page(row_count: int, limit: int, offset: int) -> int | None:
    """The number of matches, where the page itself shows it.

    A page that came back with fewer rows than it asked for has reached the
    end of the matches, so there are ``offset + row_count`` of them and the
    count need not be asked. An empty page past the first says only that
    there are no more than ``offset``, so it is no answer.
    """
    if row_count >= limit:
        return None
    if row_count == 0 and offset > 0:
        return None
    return offset + row_count


async def count_within(
    conn: asyncpg.Connection,
    count_sql: str,
    count_params: list[Any],
    budget_ms: int | None,
) -> int | None:
    """The number of matches, or None where counting them ran out of time.

    The count is the costly half of a search, and the only part that can
    run long: for one colony type near a system it walks outwards to the
    1,001st match. PostgreSQL ends a statement that passes its time limit,
    and inside a transaction that ends everything else in it too. Seen on
    the Pi on 15 November 2026: the first "Manufacturing Hub near Sol" after
    the weekly backup answered 503 after 18 s, though its page had been
    read in under a second.

    So the count is asked last, inside a savepoint of its own: a count that
    runs out of time is given up, and the page is still answered.
    ``budget_ms`` shortens the time it is given (never lengthens it: the
    caller passes no more than the connection's own limit); None leaves the
    connection's limit as it is.
    """
    try:
        async with conn.transaction():
            if budget_ms is not None:
                await conn.execute(
                    "SELECT set_config('statement_timeout', $1, true)",
                    str(max(1, int(budget_ms))),
                )
            return await conn.fetchval(count_sql, *count_params)
    except asyncpg.exceptions.QueryCanceledError:
        return None
