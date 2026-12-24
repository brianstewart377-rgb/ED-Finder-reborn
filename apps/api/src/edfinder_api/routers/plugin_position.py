"""Where the EDMC plugin says which system a commander is in, for members who
have ticked "Tell ED-Finder which system I'm in" in its settings (off to start
with; the owner agreed to it on 22 December 2026).

``POST /api/v1/plugin/position``: the commander, the system and the time,
after each jump. The latest is kept, for the Exobiology page to start from.
``POST /api/v1/plugin/position/forget``: the box was unticked; forget where
all of the member's commanders are.

The plugin signs in with the member's key, as it does for events
(routers/plugin_events.py). Until migration 043 has been applied both answer
503, and the plugin tries again later.
"""
from __future__ import annotations

from typing import Optional

import asyncpg
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import changes, playing
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.exobiology import position
from edfinder_api.haul import heard, keys, readings
from edfinder_api.journal.commanders import FID_PATTERN, verified_commanders
from edfinder_api.routers.plugin_events import NOT_LINKED, key_from

router = APIRouter(prefix="/api/v1/plugin/position", tags=["plugin"])

NOT_READY = "ED-Finder cannot keep where you are yet."


class PluginPosition(BaseModel):
    # Nothing else is taken: only the system and its time, and whose they are.
    model_config = ConfigDict(extra="forbid")

    # The Frontier ID of the commander whose journal this is.
    fid: str = Field(min_length=2, max_length=24)
    # The system, by its number, and the time of the game's line that says so.
    system: int = Field(strict=True, ge=1, le=readings.BIGINT_MAX)
    at: str = Field(max_length=40)


class PluginPositionKept(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False when a newer one was already kept.
    kept: bool


class PluginPositionsForgotten(BaseModel):
    model_config = ConfigDict(extra="forbid")

    forgotten: int


def _key(authorization: Optional[str]) -> str:
    secret = key_from(authorization)
    if secret is None:
        raise HTTPException(401, "A plugin key is needed", headers={"WWW-Authenticate": "Bearer"})
    return secret


async def _key_in_use(conn: asyncpg.Connection, secret: str) -> keys.InUse:
    if not (await keys.ready(conn) and await position.ready(conn)):
        raise HTTPException(503, NOT_READY)
    key = await keys.live_key(conn, secret)
    if key is None:
        raise HTTPException(401, "This plugin key is not accepted", headers={"WWW-Authenticate": "Bearer"})
    return key


@router.post("", response_model=PluginPositionKept, operation_id="sendPluginPosition")
@limiter.limit("120/minute")
async def send_plugin_position(
    request: Request, body: PluginPosition, authorization: Optional[str] = Header(default=None),
    pool: asyncpg.Pool = Depends(get_pool),
) -> PluginPositionKept:
    secret = _key(authorization)
    try:
        seen_at = readings.when({"timestamp": body.at})
    except readings.Refused as refused:
        raise HTTPException(422, str(refused)) from None
    async with pool.acquire() as conn:
        async with conn.transaction():
            key = await _key_in_use(conn, secret)
            linked = {row["journal_fid"] for row in await verified_commanders(conn, key.account_id)}
            if not FID_PATTERN.fullmatch(body.fid) or body.fid not in linked:
                raise HTTPException(403, NOT_LINKED)
            kept = await position.keep(conn, key.account_id, body.fid, body.system, seen_at)
        newest = await heard.note_place(conn, key.plugin_key_id, body.fid, seen_at)
    playing.told(key.plugin_key_id, key.account_id, body.fid, newest)
    changes.tell(key.account_id, changes.PLACE, changes.PCS)
    return PluginPositionKept(kept=kept)


@router.post("/forget", response_model=PluginPositionsForgotten, operation_id="forgetPluginPositions")
@limiter.limit("60/minute")
async def forget_plugin_positions(
    request: Request, authorization: Optional[str] = Header(default=None), pool: asyncpg.Pool = Depends(get_pool),
) -> PluginPositionsForgotten:
    secret = _key(authorization)
    async with pool.acquire() as conn, conn.transaction():
        key = await _key_in_use(conn, secret)
        forgotten = await position.forget(conn, key.account_id)
    changes.tell(key.account_id, changes.PLACE)
    return PluginPositionsForgotten(forgotten=forgotten)
