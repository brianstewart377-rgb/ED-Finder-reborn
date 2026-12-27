"""The owner's page: invite links, and who the members are (``/api/v1/members``).

Every address here is for the owner alone: the account that holds the OWNER
role, signed in on the site. A member gets 403, a visitor 401, and the admin
token of the command line is not taken. A write needs the site's own origin as
well, so that no other site can make the owner's browser do it.

Giving access (an invite, letting a member back in) and stopping a member need a
recent sign-in, as making a plugin key does: a browser stays signed in for weeks,
and one that was left open, or a cookie somebody got hold of, is not enough to let
people in or put them out. Taking back an invite that nobody has used does not.

The answers hold what the owner needs to know who is who: commanders' names,
days, and the note on the invite. Nothing a member keeps on the site is in them.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any, Optional
from urllib.parse import urlsplit

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import changes, invites, members
from edfinder_api.auth import AuthenticatedUser, get_request_user, require_same_origin, write_security_audit_event
from edfinder_api.config import limiter, settings
from edfinder_api.deps import get_pool
from edfinder_api.haul import carrier_runner

router = APIRouter(prefix='/api/v1/members', tags=['members'])

NOT_READY = 'Invites are not ready on this site yet: its database still needs migration 049.'
SIGN_IN_AGAIN = 'Sign in again to let somebody in'
SIGN_IN_TO_STOP = 'Sign in again to stop a member'


class Invite(BaseModel):
    model_config = ConfigDict(extra='forbid')

    invite_id: uuid.UUID
    # Who it is for, as the owner wrote it.
    note: Optional[str] = None
    made_at: datetime
    expires_at: datetime


class InviteRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    note: Optional[str] = Field(default=None, max_length=400)


class NewInvite(BaseModel):
    """The link is here and nowhere else, ever: only a digest of it is kept."""
    model_config = ConfigDict(extra='forbid')

    invite: Invite
    link: str


class Member(BaseModel):
    model_config = ConfigDict(extra='forbid')

    account_id: uuid.UUID
    commander_names: list[str]
    joined: date
    last_here: Optional[date] = None
    stopped: bool
    is_owner: bool
    # What the owner wrote on the invite they came in with.
    invited_as: Optional[str] = None
    # False for an account from before the invites, when anybody who signed in
    # was given one. Not known before migration 049.
    invited: Optional[bool] = None


class MembersAnswer(BaseModel):
    model_config = ConfigDict(extra='forbid')

    # False until migration 049 is applied: no invite can be made.
    invites_ready: bool
    # Whether the owner's sign-in is recent enough to let somebody in, or stop them, now.
    recently_signed_in: bool
    # Those that still let somebody in, newest first.
    invites: list[Invite]
    members: list[Member]


async def the_owner(request: Request, response: Response) -> AuthenticatedUser:
    """The owner, or nobody gets past here. Runs before anything is read."""
    response.headers['Cache-Control'] = 'private, no-store'
    require_same_origin(request)
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, 'Sign-in required')
    if not user.is_owner:
        raise HTTPException(403, 'Owner access required')
    return user


def _recently(owner: AuthenticatedUser, or_say: str = SIGN_IN_AGAIN) -> None:
    if not owner.recently_authenticated:
        raise HTTPException(403, or_say)


def _link(secret: str) -> str:
    """The link to send. On the host Frontier sends players back to, because a
    sign-in begun on any other cannot be finished. The secret is after the #,
    which a browser never sends."""
    callback = urlsplit(settings.frontier_redirect_uri)
    return f'{callback.scheme}://{callback.netloc}/invite#{secret}'


def _invite(row: invites.OpenInvite) -> Invite:
    return Invite(**row._asdict())


@router.get('', response_model=MembersAnswer, operation_id='listMembers')
async def list_members(
    owner: AuthenticatedUser = Depends(the_owner), pool: asyncpg.Pool = Depends(get_pool),
) -> MembersAnswer:
    async with pool.acquire() as conn:
        ready = await invites.ready(conn)
        return MembersAnswer(
            invites_ready=ready,
            recently_signed_in=owner.recently_authenticated,
            invites=[_invite(row) for row in await invites.list_open(conn)] if ready else [],
            members=[Member(**row._asdict()) for row in await members.list_members(conn, with_invites=ready)],
        )


@router.post('/invites', response_model=NewInvite, status_code=201, operation_id='makeInvite')
@limiter.limit('30/hour')
async def make_invite(
    request: Request, response: Response, body: InviteRequest,
    owner: AuthenticatedUser = Depends(the_owner), pool: asyncpg.Pool = Depends(get_pool),
) -> NewInvite:
    _recently(owner)
    async with pool.acquire() as conn:
        if not await invites.ready(conn):
            raise HTTPException(503, NOT_READY)
        async with conn.transaction():
            try:
                row, secret = await invites.make(conn, owner.account_id, body.note)
            except invites.InviteRefused as refused:
                raise HTTPException(422, str(refused)) from None
            await write_security_audit_event(
                conn, event_type='invite.made', succeeded=True, account_id=owner.account_id,
                metadata={'invite_id': str(row.invite_id)})
    return NewInvite(invite=_invite(row), link=_link(secret))


@router.delete('/invites/{invite_id}', status_code=204, operation_id='cancelInvite')
async def cancel_invite(
    invite_id: uuid.UUID, owner: AuthenticatedUser = Depends(the_owner), pool: asyncpg.Pool = Depends(get_pool),
) -> None:
    async with pool.acquire() as conn:
        if not await invites.ready(conn):
            raise HTTPException(503, NOT_READY)
        async with conn.transaction():
            if not await invites.cancel(conn, invite_id):
                raise HTTPException(404, 'That invite has been used, or was taken back already.')
            await write_security_audit_event(
                conn, event_type='invite.cancelled', succeeded=True, account_id=owner.account_id,
                metadata={'invite_id': str(invite_id)})


async def _change_access(pool: asyncpg.Pool, change: Any, account_id: uuid.UUID, owner: AuthenticatedUser) -> None:
    """Also of the builds they share and help with, which others see."""
    async with pool.acquire() as conn, conn.transaction():
        try:
            await change(conn, account_id, owner.account_id)
        except members.NotAMember:
            raise HTTPException(404, 'There is no such member.') from None
        except members.TheOwner:
            raise HTTPException(409, "The owner's own access cannot be stopped.") from None
    changes.tell_everybody(changes.HAUL)


@router.post('/{account_id}/stop', status_code=204, operation_id='stopMember')
async def stop_member(
    account_id: uuid.UUID, owner: AuthenticatedUser = Depends(the_owner), pool: asyncpg.Pool = Depends(get_pool),
) -> None:
    """Sign a member out everywhere and refuse them from now on. Deletes nothing."""
    _recently(owner, SIGN_IN_TO_STOP)
    await _change_access(pool, members.stop, account_id, owner)
    # The key held in memory for reading their carrier from Frontier goes too.
    carrier_runner.forget_account(account_id)


@router.post('/{account_id}/let-back-in', status_code=204, operation_id='letMemberBackIn')
async def let_member_back_in(
    account_id: uuid.UUID, owner: AuthenticatedUser = Depends(the_owner), pool: asyncpg.Pool = Depends(get_pool),
) -> None:
    _recently(owner)
    await _change_access(pool, members.let_back_in, account_id, owner)
