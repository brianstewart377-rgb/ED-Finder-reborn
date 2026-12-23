"""The stops a member has sent to EDMC, for the page (``/api/v1/route``) and for
the plugin (``POST /api/v1/plugin/route``). See edfinder_api/my_route.py.

- ``GET``: the stops, and how many are behind them.
- ``PUT``: send these, in the place of any sent before.
- ``POST /move``: on to the next, or back.
- ``DELETE``: take them off.

The plugin signs in with the member's key and has one address: it asks for the
stops, or moves on and is told what is there now. Only the member's own, always.
Nothing is here unless they pressed "Send to EDMC".
"""
from __future__ import annotations

from typing import Optional

import asyncpg
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict

from edfinder_api import my_route
from edfinder_api.auth import AuthenticatedUser, get_request_user, require_same_origin
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.haul import keys
from edfinder_api.my_route import MyRoute, RouteMove, RouteToSend
from edfinder_api.routers.plugin_events import key_from

router = APIRouter(tags=["route"])

NOT_READY = "Sending stops to EDMC is not ready on this site yet."
PRIVATE = {"Cache-Control": "private, no-store"}
# A site without the table is asked again after this long, in seconds.
LATER = {"Retry-After": "3600"}


class RouteAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False until the site's database has a place for it.
    ready: bool
    route: Optional[MyRoute] = None


class RouteMoved(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False: it was somewhere else by then, or other stops have been sent, and nothing was moved.
    moved: bool
    # What is there now.
    route: Optional[MyRoute] = None


class PluginRouteAsked(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Empty: only say what is there.
    move: Optional[RouteMove] = None


async def _member(request: Request, changes: bool = False) -> AuthenticatedUser:
    if changes:
        require_same_origin(request)
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    return user


@router.get("/api/v1/route", response_model=RouteAnswer, operation_id="getMyRoute")
async def get_my_route(request: Request, response: Response, pool: asyncpg.Pool = Depends(get_pool)) -> RouteAnswer:
    user = await _member(request)
    response.headers.update(PRIVATE)
    async with pool.acquire() as conn:
        if not await my_route.ready(conn):
            return RouteAnswer(ready=False)
        return RouteAnswer(ready=True, route=await my_route.load(conn, user.account_id))


@router.put("/api/v1/route", response_model=RouteAnswer, operation_id="sendMyRoute")
@limiter.limit("30/minute")
async def send_my_route(request: Request, body: RouteToSend, pool: asyncpg.Pool = Depends(get_pool)) -> RouteAnswer:
    user = await _member(request, changes=True)
    async with pool.acquire() as conn:
        if not await my_route.ready(conn):
            raise HTTPException(503, NOT_READY)
        return RouteAnswer(ready=True, route=await my_route.send(conn, user.account_id, body))


@router.post("/api/v1/route/move", response_model=RouteMoved, operation_id="moveMyRoute")
@limiter.limit("60/minute")
async def move_my_route(request: Request, body: RouteMove, pool: asyncpg.Pool = Depends(get_pool)) -> RouteMoved:
    user = await _member(request, changes=True)
    async with pool.acquire() as conn:
        if not await my_route.ready(conn):
            raise HTTPException(503, NOT_READY)
        moved, now = await my_route.move(conn, user.account_id, body)
    return RouteMoved(moved=moved, route=now)


@router.delete("/api/v1/route", response_model=RouteAnswer, operation_id="takeOffMyRoute")
@limiter.limit("30/minute")
async def take_off_my_route(request: Request, pool: asyncpg.Pool = Depends(get_pool)) -> RouteAnswer:
    user = await _member(request, changes=True)
    async with pool.acquire() as conn:
        if not await my_route.ready(conn):
            raise HTTPException(503, NOT_READY)
        await my_route.take_off(conn, user.account_id)
    return RouteAnswer(ready=True)


@router.post("/api/v1/plugin/route", response_model=RouteMoved, operation_id="askPluginRoute")
@limiter.limit("40/minute")
async def ask_plugin_route(
    request: Request, body: PluginRouteAsked, authorization: Optional[str] = Header(default=None),
    pool: asyncpg.Pool = Depends(get_pool),
) -> RouteMoved:
    secret = key_from(authorization)
    if secret is None:
        raise HTTPException(401, "A plugin key is needed", headers={"WWW-Authenticate": "Bearer"})
    async with pool.acquire() as conn:
        if not (await keys.ready(conn) and await my_route.ready(conn)):
            raise HTTPException(503, NOT_READY, headers=LATER)
        account = await keys.account_for_key(conn, secret)
        if account is None:
            raise HTTPException(401, "This plugin key is not accepted", headers={"WWW-Authenticate": "Bearer"})
        if body.move is None:
            return RouteMoved(moved=False, route=await my_route.load(conn, account))
        moved, now = await my_route.move(conn, account, body.move)
    return RouteMoved(moved=moved, route=now)
