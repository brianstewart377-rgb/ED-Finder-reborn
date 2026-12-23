"""Since the member was last here: ``POST /api/v1/last-visit``.

The front page says that the member is there, and is told what has happened
since the visit before: see edfinder_api/last_visit.py. It is a POST because it
is kept that they came. Only the signed-in member's own, always.

Until migration 057 has been applied there is no place to keep it, and the
answer says that there is nothing to tell.
"""
from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict

from edfinder_api import last_visit, member_marks
from edfinder_api.auth import get_request_user, require_same_origin
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/last-visit", tags=["last-visit"])

TIMEOUT_MS = 3000


class NewsSystem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system_id64: str
    # Not known for a system the galaxy's tables do not have.
    system_name: Optional[str] = None


class NewsFight(NewsSystem):
    kind: Literal["war", "civil_war", "election"]


class LastVisit(BaseModel):
    """What happened after ``since`` and by ``until``. Both are empty when there
    is nothing to tell: the member has not been away, or has put it away."""
    model_config = ConfigDict(extra="forbid")

    since: Optional[datetime] = None
    until: Optional[datetime] = None
    # What it is put away as: a mark of the kind "news".
    box: Optional[str] = None
    # Systems they have claimed that people have come to live in.
    lived_in: list[NewsSystem]
    # In systems they have claimed, or with a faction they follow in it.
    fights: list[NewsFight]
    # Systems they have saved that somebody else has claimed.
    claimed: list[NewsSystem]
    # The market numbers of the builds others have begun to share with them.
    shared: list[int]


NOTHING = LastVisit(lived_in=[], fights=[], claimed=[], shared=[])


@router.post("", response_model=LastVisit, operation_id="visitHome")
@limiter.limit("120/minute")
async def visit_home(
    request: Request, response: Response, pool: asyncpg.Pool = Depends(get_pool),
) -> LastVisit:
    """Keep that the member is on the front page, and say what is new since they were last."""
    require_same_origin(request)
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    response.headers["Cache-Control"] = "private, no-store"
    galaxy = await current_generation_schema(pool)
    try:
        async with pool.acquire() as conn:
            if not await member_marks.ready(conn):
                return NOTHING
            async with conn.transaction():
                await conn.execute("SELECT set_config('statement_timeout', $1, true)", str(TIMEOUT_MS))
                found = await last_visit.come(conn, user.account_id, galaxy)
    except asyncpg.exceptions.QueryCanceledError:
        raise HTTPException(503, "What is new could not be read just now.") from None
    if found.visit.before is None:
        return NOTHING

    def named(system: int) -> dict[str, Optional[str]]:
        return {"system_id64": str(system), "system_name": found.names.get(system)}

    return LastVisit(
        since=found.visit.before, until=found.visit.started, box=found.visit.box,
        lived_in=[NewsSystem(**named(one)) for one in found.lived_in],
        fights=[NewsFight(**named(one.system_id64), kind=one.kind) for one in found.fights],
        claimed=[NewsSystem(**named(one)) for one in found.claimed], shared=found.shared)
