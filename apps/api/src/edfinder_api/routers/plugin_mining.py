"""Where the EDMC plugin sends what a member sold of what they mined, and the merits it gave
(``POST /api/v1/plugin/mining``). Only for members who have ticked "Send my mining sales to ED-Finder" in its settings
(off to start with; the owner agreed to it on 1 January 2027).

It is private to the account (edfinder_api/mining_sales.py). The plugin signs in with the member's key, as it does for
events (routers/plugin_events.py), and only a commander linked to the account is taken. Until migration 071 has been
applied it answers 503, and the plugin tries again later. A sale that cannot be kept is refused by itself, with the reason, and
costs the others nothing.
"""
from __future__ import annotations

from typing import Any, Optional

import asyncpg
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import changes, mining_sales
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.haul import keys
from edfinder_api.journal.commanders import FID_PATTERN, verified_commanders
from edfinder_api.routers.plugin_events import NOT_LINKED, key_from

router = APIRouter(prefix="/api/v1/plugin", tags=["plugin"])

NOT_READY = "ED-Finder cannot take your mining sales yet."
MAX_REASONS = 3


class PluginMiningSales(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The Frontier ID of the commander who sold them.
    fid: str = Field(min_length=2, max_length=24)
    plugin_version: str = Field(min_length=1, max_length=20)
    # Each is looked at by itself: mining_sales.Sale says what is in one.
    sales: list[dict[str, Any]] = Field(min_length=1, max_length=mining_sales.SALES_AT_ONCE)


class PluginMiningReceipt(BaseModel):
    model_config = ConfigDict(extra="forbid")

    received: int
    # New to the site. The others it had already, from this PC or another.
    kept: int
    refused: int
    reasons: list[str]


@router.post("/mining", response_model=PluginMiningReceipt, operation_id="sendPluginMining")
@limiter.limit("60/minute")
async def send_plugin_mining(
    request: Request, body: PluginMiningSales, authorization: Optional[str] = Header(default=None),
    pool: asyncpg.Pool = Depends(get_pool),
) -> PluginMiningReceipt:
    secret = key_from(authorization)
    if secret is None:
        raise HTTPException(401, "A plugin key is needed", headers={"WWW-Authenticate": "Bearer"})
    rows, reasons = [], []
    for said in body.sales:
        try:
            rows.append(mining_sales.row_of(said))
        except ValueError as problem:
            reasons.append(str(problem)[:160])
    async with pool.acquire() as conn:
        if not (await keys.ready(conn) and await mining_sales.ready(conn)):
            raise HTTPException(503, NOT_READY)
        async with conn.transaction():
            key = await keys.live_key(conn, secret)
            if key is None:
                raise HTTPException(401, "This plugin key is not accepted", headers={"WWW-Authenticate": "Bearer"})
            linked = {row["journal_fid"] for row in await verified_commanders(conn, key.account_id)}
            if not FID_PATTERN.fullmatch(body.fid) or body.fid not in linked:
                raise HTTPException(403, NOT_LINKED)
            kept, written = await mining_sales.keep(conn, key.account_id, body.fid, rows)
    if written:
        changes.tell(key.account_id, changes.MINED)
    return PluginMiningReceipt(received=len(body.sales), kept=kept, refused=len(reasons), reasons=list(dict.fromkeys(reasons))[:MAX_REASONS])
