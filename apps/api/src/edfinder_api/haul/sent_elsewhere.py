"""What another PC of a member's sends of the three things that go only with a box ticked:
where they are, where their carrier is, and their exploration. For the plugin, which says so on
a PC where that box is empty: with EDMC on two PCs it went unseen for days that one of them sent
no exploration (December 2026).

Nothing is asked of a PC for it, and nothing is kept for it. It is read from what is here anyway:

* exploration: lines of it have come with another key (``v3_private.plugin_heard``, 063);
* where they are: a system is kept (``v3_private.commander_position``, 043). A PC on which that box is
  unticked has them all forgotten, so what is here came from one where it is ticked;
* where their carrier is: a jump was told of (``v3_private.haul_carrier``, 046), which no other box sends.

Only of the last ``LATELY``: a PC that was given away says nothing of today. And only where another
key was used in that time: the place and the carrier are kept by account, and with one PC they are its own. A key
that was replaced and not cancelled looks like another PC, so the plugin does not say that it is one.
"""
from __future__ import annotations

from datetime import timedelta
import logging
from typing import Any, Final, Optional
import uuid

import asyncpg

from edfinder_api import failures
from edfinder_api.exobiology import position
from edfinder_api.haul import carrier_place, heard

PLACE, CARRIER, EXPLORATION = "place", "carrier", "exploration"
log = logging.getLogger("ed_finder")
LATELY: Final = timedelta(days=30)


async def of(conn: Any, account_id: uuid.UUID, plugin_key_id: uuid.UUID) -> Optional[list[str]]:
    """None where the database refuses: the stops are what the plugin asks for. Call it outside a
    transaction."""
    try:
        return await _look(conn, account_id, plugin_key_id)
    except asyncpg.PostgresError as error:
        log.warning("plugin: what another PC sends could not be read: %s", failures.where(error))
        return None


async def _look(conn: Any, account_id: uuid.UUID, plugin_key_id: uuid.UUID) -> list[str]:
    """At most four look-ups: a handful of the member's own rows, by the keys of three small tables."""
    if not await conn.fetchval(
            "SELECT EXISTS (SELECT FROM v3_identity.plugin_key WHERE account_id = $1 AND revoked_at IS NULL "
            "AND plugin_key_id <> $2 AND last_used_at > now() - $3::interval)", account_id, plugin_key_id, LATELY):
        return []
    found = []
    if await position.ready(conn) and await conn.fetchval(
            "SELECT EXISTS (SELECT FROM v3_private.commander_position WHERE owner_account_id = $1 AND seen_at > now() - $2::interval)",
            account_id, LATELY):
        found.append(PLACE)
    if await carrier_place.ready(conn) and await conn.fetchval(
            "SELECT EXISTS (SELECT FROM v3_private.haul_carrier WHERE owner_account_id = $1 AND jump_told_at > now() - $2::interval)",
            account_id, LATELY):
        found.append(CARRIER)
    if await heard.ready(conn) and await conn.fetchval(
            """
            SELECT EXISTS (SELECT FROM v3_identity.plugin_key JOIN v3_private.plugin_heard USING (plugin_key_id)
                            WHERE account_id = $1 AND revoked_at IS NULL AND plugin_key_id <> $2
                              AND explored_at > now() - $3::interval)
            """, account_id, plugin_key_id, LATELY):
        found.append(EXPLORATION)
    return found
