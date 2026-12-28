"""Keys for ED-Finder's EDMC plugin (``/api/v1/plugin/keys``).

"Haul — design", step 2a. A signed-in member lists, makes, renames and cancels
their own keys on the Account page. A key is shown once, in the answer that makes
it; only its SHA-256 is kept. Making a key needs a recent sign-in, as linking
another identity does, because a key lets a program send to the member's
account. Every write needs the site's own origin. Making and cancelling are
written to the security record.

With each key goes who is playing on the PC it is on (playing.py), and what comes
from there (haul/heard.py): the
plugin's version, and for each commander played there when something of the game
last came and when exploration did. That goes with the key when it is cancelled.

Until migration 034 has been applied the routes answer 503.
"""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import changes, playing
from edfinder_api.auth import AuthenticatedUser, get_request_user, require_same_origin, write_security_audit_event
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.exobiology import position
from edfinder_api.haul import heard, keys
from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.routers.plugin_download import given_out

router = APIRouter(prefix="/api/v1/plugin/keys", tags=["plugin-keys"])

NOT_READY = "Plugin keys are not ready on this site yet."


class PluginCommander(BaseModel):
    """One of the member's commanders, played on the PC with this key."""
    model_config = ConfigDict(extra="forbid")

    name: str
    # The game's own time of the newest line that came from there.
    game_at: datetime
    # The same of the newest line of exploration; empty when none has come.
    explored_at: Optional[datetime] = None
    # The box for it is empty there, by its plugin's word; of a plugin from before
    # 0.14.1, they have flown on since and no exploration of it came. False also
    # means that it is not known yet.
    sends_no_exploration: bool = False
    # Up to when they played there and none of what they explored or sold has come, by the
    # plugin or by an upload. Empty where it has. It stays while they play on at another PC.
    silent_until: Optional[datetime] = None


class PluginKey(BaseModel):
    model_config = ConfigDict(extra="forbid")

    plugin_key_id: uuid.UUID
    label: str
    created_at: datetime
    last_used_at: Optional[datetime] = None
    revoked_at: Optional[datetime] = None
    # The plugin there, as it said last; empty until it has.
    plugin_version: Optional[str] = None
    # The one this site gives out, when that is newer.
    newer_version: Optional[str] = None
    # Who is playing there now, by name: two where two games run on it.
    playing: list[str] = Field(default_factory=list)
    # Who is played there, the one who played last first. Empty until something
    # of the game has come, and until migration 063.
    commanders: list[PluginCommander] = Field(default_factory=list)


class PluginKeyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(min_length=1, max_length=200)


class NewPluginKey(BaseModel):
    """The key itself is in ``secret``, here and nowhere else, ever."""
    model_config = ConfigDict(extra="forbid")

    key: PluginKey
    secret: str


async def _member(request: Request) -> AuthenticatedUser:
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    return user


async def _ready(conn) -> None:
    if not await keys.ready(conn):
        raise HTTPException(503, NOT_READY)


async def _names(conn: asyncpg.Connection, account_id: uuid.UUID) -> dict[str, str]:
    return {one["journal_fid"]: one["commander_name"] for one in await verified_commanders(conn, account_id)}


def _shown(row: dict, pc: Optional[heard.PC], names: dict[str, str]) -> PluginKey:
    there = [names[fid] for fid in playing.on(row["plugin_key_id"]) if fid in names]
    if pc is None:
        return PluginKey(**row, playing=there)
    newest = given_out()
    return PluginKey(
        **row, playing=there, plugin_version=pc.plugin_version,
        newer_version=newest if heard.is_older(pc.plugin_version, newest) else None,
        commanders=[PluginCommander(
            name=one.name, game_at=one.game_at, explored_at=one.explored_at,
            sends_no_exploration=one.sends_no_exploration, silent_until=one.silent_until) for one in pc.commanders])


@router.get("", response_model=list[PluginKey], operation_id="listPluginKeys")
async def list_plugin_keys(request: Request, pool: asyncpg.Pool = Depends(get_pool)) -> list[PluginKey]:
    user = await _member(request)
    async with pool.acquire() as conn:
        await _ready(conn)
        pcs = await heard.of_member(conn, user.account_id)
        names = await _names(conn, user.account_id)
        return [_shown(row, pcs.get(row["plugin_key_id"]), names) for row in await keys.list_keys(conn, user.account_id)]


@router.post("", response_model=NewPluginKey, status_code=201, operation_id="createPluginKey")
@limiter.limit("10/hour")
@changes.says(changes.PCS)
async def create_plugin_key(
    request: Request, body: PluginKeyRequest, pool: asyncpg.Pool = Depends(get_pool),
) -> NewPluginKey:
    require_same_origin(request)
    user = await _member(request)
    if not user.recently_authenticated:
        raise HTTPException(403, "Sign in again to make a key")
    async with pool.acquire() as conn:
        await _ready(conn)
        try:
            keys.clean_label(body.label)
        except keys.KeyRefused as refused:
            raise HTTPException(422, str(refused)) from None
        async with conn.transaction():
            try:
                row, secret = await keys.make_key(conn, user.account_id, body.label)
            except keys.KeyRefused as refused:
                raise HTTPException(409, str(refused)) from None
            await write_security_audit_event(
                conn, event_type="plugin_key.created", succeeded=True, account_id=user.account_id,
                metadata={"plugin_key_id": str(row["plugin_key_id"])})
    return NewPluginKey(key=PluginKey(**row), secret=secret)


@router.patch("/{plugin_key_id}", response_model=PluginKey, operation_id="renamePluginKey")
@limiter.limit("30/minute")
@changes.says(changes.PCS)
async def rename_plugin_key(
    request: Request, plugin_key_id: uuid.UUID, body: PluginKeyRequest, pool: asyncpg.Pool = Depends(get_pool),
) -> PluginKey:
    """Another name for a key, and nothing else: the plugin goes on with it."""
    require_same_origin(request)
    user = await _member(request)
    async with pool.acquire() as conn:
        await _ready(conn)
        try:
            row = await keys.rename_key(conn, user.account_id, plugin_key_id, body.label)
        except keys.KeyRefused as refused:
            raise HTTPException(422, str(refused)) from None
        if row is None:
            raise HTTPException(404, "No such key")
        return _shown(row, (await heard.of_member(conn, user.account_id)).get(plugin_key_id),
                      await _names(conn, user.account_id))


@router.delete("/{plugin_key_id}", status_code=204, operation_id="revokePluginKey")
@changes.says(changes.PCS, changes.PLACE)
async def revoke_plugin_key(
    request: Request, plugin_key_id: uuid.UUID, pool: asyncpg.Pool = Depends(get_pool),
) -> Response:
    require_same_origin(request)
    user = await _member(request)
    async with pool.acquire() as conn:
        await _ready(conn)
        async with conn.transaction():
            if not await keys.revoke_key(conn, user.account_id, plugin_key_id):
                raise HTTPException(404, "No such key")
            await write_security_audit_event(
                conn, event_type="plugin_key.revoked", succeeded=True, account_id=user.account_id,
                metadata={"plugin_key_id": str(plugin_key_id)})
            await heard.forget(conn, plugin_key_id)
            playing.forget(plugin_key_id)
            # With the last key goes where the plugin said the member is: a
            # plugin without a key can no longer ask for that to be forgotten.
            live = any(row["revoked_at"] is None for row in await keys.list_keys(conn, user.account_id))
            if not live and await position.ready(conn):
                await position.forget(conn, user.account_id)
    return Response(status_code=204)
