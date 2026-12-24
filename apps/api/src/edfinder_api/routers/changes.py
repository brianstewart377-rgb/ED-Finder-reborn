"""What has changed of the signed-in member's (``GET /api/v1/changes``): the one
address that an open page asks all the time, four times a minute. See
edfinder_api/changes.py.

It answers from memory. Who is asking is looked up once a minute and remembered
in between (auth.get_request_user, ``lately``), so most answers take no question
of the database at all. Only the member's own counters, and nothing of what they
count. A sign-in that has ended is told within a minute (401), and a page of
another member than the one who is signed in now at once (403), as everywhere.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response

from edfinder_api import changes
from edfinder_api.auth import get_request_user

router = APIRouter(prefix="/api/v1/changes", tags=["changes"])


@router.get("", response_model=changes.Changes, operation_id="getChanges")
async def get_changes(request: Request, response: Response) -> changes.Changes:
    user = await get_request_user(request, lately=True)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    response.headers["Cache-Control"] = "private, no-store"
    return changes.of(user.account_id)
