"""Where ED-Finder's EDMC plugin sends a member's journal events
(``POST /api/v1/plugin/events``). "Haul — design", step 2b.

The plugin is a program on the member's PC, not a browser, so it signs in
with the member's key (``Authorization: Bearer <key>``, made on the Account
page, step 2a) instead of a session cookie. The site then checks that the
journal is that of one of the member's own verified commanders, as the
journal upload does; any other commander's is refused whole.

Only the kinds of event Haul uses may be sent (``readings.KINDS``), at most
500 at a time. What is kept of each is in haul/readings.py. The events
themselves are not kept: what is not read from them is gone when the answer is
sent. Sending the same events twice changes nothing.

Until migration 034 has been applied the address answers 503.
"""
from __future__ import annotations

import logging
from typing import Any, Optional

import asyncpg
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import failures
from edfinder_api import changes, playing
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.haul import frontier_link, heard, keys, readings, sharing
from edfinder_api.journal.commanders import FID_PATTERN, verified_commanders

router = APIRouter(prefix="/api/v1/plugin", tags=["plugin"])

log = logging.getLogger("ed_finder")

MAX_EVENTS = 500
# Events EDMC itself reacts to at a carrier, which a member who agreed to the
# carrier link takes as "carrier activity": the carrier's status line, a move of
# goods to or from it, a purchase at a market, and a new game session. A line
# that shows the commander owns a carrier is one of two of these.
CARRIER_ACTIVITY = frozenset({"CarrierStats", "CargoTransfer", "MarketBuy", "LoadGame", "CarrierBuy"})
SHOWS_A_CARRIER = frozenset({"CarrierStats", "CarrierBuy"})
NOT_READY = "Haul is not ready on this site yet."
NOT_LINKED = "This commander is not linked to your ED-Finder account."


class PluginBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The Frontier ID of the commander whose journal this is.
    fid: str = Field(min_length=2, max_length=24)
    plugin_version: str = Field(min_length=1, max_length=20)
    # The last Docked event the plugin saw before these events, so that a
    # site reading in this batch can be named.
    docked: Optional[dict[str, Any]] = None
    events: list[dict[str, Any]] = Field(max_length=MAX_EVENTS)


class PluginReceipt(BaseModel):
    model_config = ConfigDict(extra="forbid")

    received: int
    kept: int
    repeated: int
    left_for_later: int
    refused: int
    reasons: list[str]


def key_from(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    scheme, _, value = authorization.partition(" ")
    if scheme.lower() != "bearer" or not value.strip():
        return None
    return value.strip()


@router.post("/events", response_model=PluginReceipt, operation_id="sendPluginEvents")
@limiter.limit("240/minute")
async def send_plugin_events(
    request: Request,
    batch: PluginBatch,
    authorization: Optional[str] = Header(default=None),
    pool: asyncpg.Pool = Depends(get_pool),
) -> PluginReceipt:
    secret = key_from(authorization)
    if secret is None:
        raise HTTPException(401, "A plugin key is needed", headers={"WWW-Authenticate": "Bearer"})
    async with pool.acquire() as conn:
        if not (await keys.ready(conn) and await readings.ready(conn)):
            raise HTTPException(503, NOT_READY)
        async with conn.transaction():
            key = await keys.live_key(conn, secret)
            if key is None:
                raise HTTPException(401, "This plugin key is not accepted", headers={"WWW-Authenticate": "Bearer"})
            account = key.account_id
            linked = {row["journal_fid"] for row in await verified_commanders(conn, account)}
            if not FID_PATTERN.fullmatch(batch.fid) or batch.fid not in linked:
                raise HTTPException(403, NOT_LINKED)
            outcome = await readings.take(conn, account, batch.events, batch.docked, batch.fid)
        await _carrier_activity(conn, account, batch)
        newest = await heard.note_events(conn, key.plugin_key_id, batch.fid, batch.plugin_version, batch.events,
                                         batch.docked)
        playing.told(key.plugin_key_id, account, batch.fid, newest)
        changes.tell(account, changes.PLACE, changes.PCS, *outcome.changed)
        if await sharing.any_shared(conn, outcome.markets):
            changes.tell_everybody(changes.HAUL)
    return PluginReceipt(
        received=outcome.received, kept=outcome.kept, repeated=outcome.repeated,
        left_for_later=outcome.left_for_later, refused=outcome.refused, reasons=outcome.reasons)


async def _carrier_activity(conn: Any, account: Any, batch: PluginBatch) -> None:
    """Tell the carrier link that a read is wanted for this commander, when the
    batch holds carrier activity. It only marks the commander's row (nothing is
    asked of Frontier while the plugin waits), and it runs after the batch is
    kept, outside its transaction, so it can never lose a batch."""
    kinds = {event.get("event") for event in batch.events if isinstance(event, dict)}
    if not kinds & CARRIER_ACTIVITY:
        return
    try:
        if await frontier_link.ready(conn):
            await frontier_link.mark_wanted(
                conn, account, batch.fid, has_carrier=bool(kinds & SHOWS_A_CARRIER))
    except Exception as error:  # the batch is kept; the log says what kind of thing went wrong
        log.warning("Carrier link: could not mark a read as wanted (%s)", failures.where(error))
