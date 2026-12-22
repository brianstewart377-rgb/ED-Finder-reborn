"""How many of an account's journal files would add something if sent again.

A file was read by the page before it was sent, and what that page did not
keep never arrived. The import a file is under says which reader read it
(``source_run.importer_version``); when the file comes again in full, the
store puts it under a new one. So the files still under an older reader are
the ones worth sending again. Nothing is stored for this, and nothing about it
is guessed from what the lines hold: a line the game wrote before a field
existed will never have it.

A file the EDMC plugin read with today's fields is not asked for: the member
chose the plugin so as not to upload. It never stands in for an upload either,
since the plugin sends fewer kinds of line.
"""
from __future__ import annotations

import uuid

import asyncpg

from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.journal.event_contract import EXPLORATION_READERS_TODAY, JOURNAL_READER

QUERY_TIMEOUT_SECONDS = 5.0

# A journal sent while the game was still writing it is on the account more
# than once, a longer file each time under the same name, and only the longest
# is still on the member's PC. So once a file is read by the present reader,
# the shorter ones of its name have been too. (The name is used for this
# reminder only, never to say what a file is.) Files kept for a commander no
# longer linked to the account would be held back, so they are not asked for.
_SEND_AGAIN_SQL = '''
    WITH held AS (
        SELECT f.file_name, f.size_bytes, i.owner_commander_id,
               r.importer_version = $2 AS up_to_date,
               r.importer_version = ANY($4::text[]) AS by_plugin
          FROM v3_private.journal_import_file f
          JOIN v3_private.private_import i
            ON i.private_import_id = f.private_import_id
           AND i.owner_account_id = f.owner_account_id
          JOIN v3_source.source_run r ON r.source_run_id = i.source_run_id
         WHERE f.owner_account_id = $1
    )
    SELECT count(DISTINCT earlier.file_name)::int
      FROM held earlier
     WHERE NOT earlier.up_to_date
       AND NOT earlier.by_plugin
       AND earlier.owner_commander_id = ANY($3::uuid[])
       AND NOT EXISTS (
           SELECT 1 FROM held longer
            WHERE longer.up_to_date
              AND longer.file_name = earlier.file_name
              AND longer.size_bytes >= earlier.size_bytes
       )
'''


async def files_to_send_again(pool: asyncpg.Pool, account_id: uuid.UUID) -> int:
    async with pool.acquire() as conn:
        commanders = [row['commander_id'] for row in await verified_commanders(conn, account_id)]
        if not commanders:
            return 0
        return int(await conn.fetchval(
            _SEND_AGAIN_SQL, account_id, JOURNAL_READER, commanders, sorted(EXPLORATION_READERS_TODAY),
            timeout=QUERY_TIMEOUT_SECONDS,
        ))
