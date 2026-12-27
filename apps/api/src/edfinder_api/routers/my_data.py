"""Everything the site keeps that is the member's own, as one file:
``GET /api/v1/my-data``. What is in it, and what is asked of the Pi, is in
edfinder_api/my_data.py. Only the signed-in member's own, always, and only with a
recent sign-in: a browser that was left open somewhere does not hand out all of it.
"""
from __future__ import annotations

from datetime import datetime, timezone
import time

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from edfinder_api import my_data
from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/my-data", tags=["my-data"])

# A file, and not an answer that a page reads: nothing on the way opens it.
FILE = "application/octet-stream"


@router.get("", operation_id="downloadMyData", response_class=StreamingResponse,
            responses={200: {"content": {FILE: {"schema": {"type": "string", "format": "binary"}}}}})
@limiter.limit("10/hour")
async def download_my_data(request: Request, pool: asyncpg.Pool = Depends(get_pool)) -> StreamingResponse:
    """Everything of theirs, as a JSON file that says what is in it."""
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    if not user.recently_authenticated:
        raise HTTPException(403, "Sign in again to download what is yours")
    mine = my_data.turn.take(time.monotonic())
    if mine is None:
        raise HTTPException(503, "Somebody is downloading just now.", headers={"Retry-After": "60"})
    try:
        galaxy = await current_generation_schema(pool)
        parts = await my_data.parts_there(pool)
    except BaseException:
        my_data.turn.give_back(mine)
        raise
    return StreamingResponse(
        my_data.whole_file(pool, parts, galaxy, user.account_id, mine), media_type=FILE,
        headers={"Content-Disposition": f'attachment; filename="ed-finder-{datetime.now(timezone.utc):%Y-%m-%d}.json"',
                 "Cache-Control": "private, no-store",
                 # nginx hands each piece on, and keeps none of it on the Pi's disk.
                 "X-Accel-Buffering": "no"})
