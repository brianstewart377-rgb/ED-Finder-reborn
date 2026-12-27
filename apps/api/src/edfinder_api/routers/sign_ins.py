"""Where a member is signed in: ``/api/v1/auth/sign-ins``, and ending one of them.

A browser stays signed in for weeks, so a member can see each of their sign-ins on
Account and end the one on a phone that is gone, without signing out everywhere.
What is kept of one is when it began and when it was here last (auth.load_session),
and that is all that can be said: no device, no browser, no address is written down.
"""
from __future__ import annotations

from datetime import datetime, timezone
import uuid

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict

from edfinder_api import members
from edfinder_api.auth import AuthenticatedUser, get_request_user, require_same_origin, write_security_audit_event
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool

router = APIRouter(prefix='/api/v1/auth/sign-ins', tags=['auth'])

# More than anybody has; so that the list always has an end.
MOST_LISTED = 100


class SignIn(BaseModel):
    model_config = ConfigDict(extra='forbid')

    # The key of a sign-in changes every hour, and this with it. An old one still
    # says which it is (members.end_one).
    sign_in_id: uuid.UUID
    signed_in_at: datetime
    # Written down at most every five minutes.
    last_visit_at: datetime
    this_browser: bool


async def _member(request: Request, response: Response) -> AuthenticatedUser:
    response.headers['Cache-Control'] = 'private, no-store'
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, 'Sign-in required')
    return user


@router.get('', response_model=list[SignIn], operation_id='listSignIns')
async def list_sign_ins(
    user: AuthenticatedUser = Depends(_member), pool: asyncpg.Pool = Depends(get_pool),
) -> list[SignIn]:
    """This browser's first, then the one that was here last.

    This browser's is told by the moment it began, as the one to end is: its key may have been
    changed, by another question of the same page, since it was looked at who asks."""
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """SELECT session_id AS sign_in_id, created_at AS signed_in_at, last_seen_at AS last_visit_at,
                      created_at = (SELECT created_at FROM v3_identity.session WHERE session_id = $2) AS this_browser
                 FROM v3_identity.session
                WHERE account_id = $1 AND session_state = 'ACTIVE' AND idle_expires_at > $3 AND absolute_expires_at > $3
                ORDER BY this_browser DESC, last_seen_at DESC, session_id LIMIT $4""",
            user.account_id, user.session_id, datetime.now(timezone.utc), MOST_LISTED)
    return [SignIn(**dict(row)) for row in rows]


@router.delete('/{sign_in_id}', status_code=204, operation_id='endSignIn')
@limiter.limit('30/minute')
async def end_sign_in(
    request: Request, response: Response, sign_in_id: uuid.UUID,
    user: AuthenticatedUser = Depends(_member), pool: asyncpg.Pool = Depends(get_pool),
) -> None:
    """Sign one browser out. It is refused from its next question on."""
    require_same_origin(request)
    async with pool.acquire() as conn, conn.transaction():
        if await members.end_one(conn, user.account_id, sign_in_id) is None:
            raise HTTPException(404, 'That browser is signed out already.')
        await write_security_audit_event(
            conn, event_type='session.signed_out_elsewhere', succeeded=True, account_id=user.account_id)
