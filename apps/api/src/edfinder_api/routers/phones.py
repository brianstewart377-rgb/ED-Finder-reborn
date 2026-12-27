"""Messages on a member's phone (``/api/v1/phones``): the page's half. What is sent, when
and how is in edfinder_api/phones.

- ``GET``: the member's phones, and the half of the site's key that a phone's browser
  needs to take messages from it.
- ``POST``: messages on this phone. The browser gives its address with the company behind
  it, and its two keys. An address that is not one of the three companies' is refused.
- ``PUT /{phone_id}``: other messages, or another name, from any device.
- ``POST /here``: the site is open on this phone. From then on the phone belongs to that
  sign-in, and goes with it.
- ``DELETE /{phone_id}``: off, from any device. ``POST /off``: off, from the phone itself.
- ``POST /{phone_id}/test``: one message at once, to see whether it arrives.

Only the signed-in member's own, always. No answer has a phone's address or its keys in it.
Without migration 067, or without the site's key, ``ready`` is false and nothing is kept.
"""
from __future__ import annotations

from collections.abc import Collection
from datetime import datetime, timezone
from typing import Literal, Optional
import uuid

import asyncpg
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api.auth import AuthenticatedUser, get_request_user, require_same_origin
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.phones import phones, push, sender

router = APIRouter(prefix="/api/v1/phones", tags=["phones"])

PRIVATE = {"Cache-Control": "private, no-store"}
NOT_READY = "Messages on a phone are not there yet."
NOT_ONE_OF_THEM = "This browser gets its messages from a company that ED-Finder does not send to. Chrome, Firefox and Safari can."


class MemberPhone(BaseModel):
    model_config = ConfigDict(extra="forbid")

    phone_id: uuid.UUID
    name: str
    # Which messages it gets.
    carrier: bool
    claim: bool
    # It shows "ED-Finder has news", and not what about.
    says_little: bool
    added_at: datetime
    # Whether they are still signed in on it. Where not, it is told nothing until they are again.
    signed_in: bool
    # When the company last took a message for it.
    reached_at: Optional[datetime] = None
    # The company: Google, Mozilla or Apple.
    through: str
    # SHA-256 of the phone's address, by which its own browser knows it.
    known_by: str


class MemberPhones(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False until the site has its table and its key.
    ready: bool
    # What the browser is to know the site by ("applicationServerKey").
    site_key: Optional[str]
    phones: list[MemberPhone]


class PhoneWanted(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)
    carrier: bool
    claim: bool
    says_little: bool = False


class PhoneAddress(BaseModel):
    model_config = ConfigDict(extra="forbid")

    push_address: str = Field(min_length=1, max_length=1000)


class NewPhone(PhoneWanted, PhoneAddress):
    # As the browser writes them: "p256dh" and "auth".
    phone_key: str = Field(min_length=1, max_length=200)
    phone_secret: str = Field(min_length=1, max_length=200)


class PhoneTest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # "taken": the company has it and brings it. "gone": it knows no such phone any more, and
    # the site has taken it off. "later": the company has trouble. "refused": it did not want
    # it, and that is not the phone's doing.
    outcome: Literal["taken", "gone", "later", "refused"]
    # What the phone's browser will say of it once it is there.
    mark: str


def _shown(phone: phones.Phone, signed_in_on: Collection[uuid.UUID]) -> MemberPhone:
    return MemberPhone(phone_id=phone.phone_id, name=phone.name, carrier=phone.carrier, claim=phone.claim,
                       says_little=phone.says_little, added_at=phone.added_at, reached_at=phone.reached_at,
                       signed_in=phone.phone_id in signed_in_on,
                       through=phone.through, known_by=phone.known_by)


async def _member(request: Request, response: Optional[Response] = None) -> AuthenticatedUser:
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    if response is not None:
        response.headers.update(PRIVATE)
    return user


def _wanted(body: PhoneWanted) -> phones.Wanted:
    try:
        return phones.Wanted(phones.clean_name(body.name), body.carrier, body.claim, body.says_little)
    except ValueError as wrong:
        raise HTTPException(422, str(wrong)) from None


async def _there(conn: asyncpg.Connection) -> ec.EllipticCurvePrivateKey:
    """The site's key; 503 where it has none, or no table."""
    key = push.site_key()
    if key is None or not await phones.ready(conn):
        raise HTTPException(503, NOT_READY)
    return key


@router.get("", response_model=MemberPhones, operation_id="getMemberPhones")
@limiter.limit("120/minute")
async def get_member_phones(request: Request, response: Response, pool: asyncpg.Pool = Depends(get_pool)) -> MemberPhones:
    user = await _member(request, response)
    key = push.site_key()
    if key is None:
        return MemberPhones(ready=False, site_key=None, phones=[])
    async with pool.acquire() as conn:
        if not await phones.ready(conn):
            return MemberPhones(ready=False, site_key=None, phones=[])
        there = await phones.signed_in_on(conn, user.account_id)
        return MemberPhones(ready=True, site_key=push.text64(push.public_half(key)),
                            phones=[_shown(one, there) for one in await phones.of_member(conn, user.account_id)])


@router.post("", response_model=MemberPhone, operation_id="addMemberPhone")
@limiter.limit("20/hour")
async def add_member_phone(request: Request, response: Response, body: NewPhone,
                           pool: asyncpg.Pool = Depends(get_pool)) -> MemberPhone:
    require_same_origin(request)
    user = await _member(request, response)
    wanted = _wanted(body)
    if push.service_of(body.push_address) is None:
        raise HTTPException(422, NOT_ONE_OF_THEM)
    try:
        phone_key, phone_secret = push.raw64(body.phone_key), push.raw64(body.phone_secret)
    except ValueError:
        phone_key = phone_secret = b""
    if not push.is_phone_key(phone_key) or len(phone_secret) != 16:
        raise HTTPException(422, "These are not the keys of a phone's browser")
    async with pool.acquire() as conn:
        await _there(conn)
        try:
            async with conn.transaction():
                phone = await phones.switch_on(conn, user.session_id, user.account_id, body.push_address, phone_key,
                                               phone_secret, wanted)
                return _shown(phone, await phones.signed_in_on(conn, user.account_id))
        except phones.TooMany:
            raise HTTPException(409, "You have messages on %d phones. Switch one of them off first." % phones.MOST) from None


@router.post("/here", status_code=204, operation_id="openedOnMemberPhone")
@limiter.limit("60/minute")
async def opened_on_member_phone(request: Request, body: PhoneAddress, pool: asyncpg.Pool = Depends(get_pool)) -> Response:
    """Says that the site is open on this phone. Also where it has no messages."""
    require_same_origin(request)
    user = await _member(request)
    async with pool.acquire() as conn:
        if await phones.ready(conn):
            async with conn.transaction():
                await phones.opened_here(conn, user.session_id, user.account_id, body.push_address)
    return Response(status_code=204)


@router.post("/off", status_code=204, operation_id="leaveMemberPhone")
@limiter.limit("60/minute")
async def leave_member_phone(request: Request, body: PhoneAddress, pool: asyncpg.Pool = Depends(get_pool)) -> Response:
    """Off, from the phone itself. Also where it is off already."""
    require_same_origin(request)
    user = await _member(request)
    async with pool.acquire() as conn:
        if await phones.ready(conn):
            await phones.switch_off_here(conn, user.account_id, body.push_address)
    return Response(status_code=204)


@router.put("/{phone_id}", response_model=MemberPhone, operation_id="changeMemberPhone")
@limiter.limit("60/minute")
async def change_member_phone(request: Request, response: Response, phone_id: uuid.UUID, body: PhoneWanted,
                              pool: asyncpg.Pool = Depends(get_pool)) -> MemberPhone:
    require_same_origin(request)
    user = await _member(request, response)
    wanted = _wanted(body)
    async with pool.acquire() as conn:
        await _there(conn)
        changed = await phones.change(conn, user.account_id, phone_id, wanted)
        if changed is None:
            raise HTTPException(404, "No such phone")
        return _shown(changed, await phones.signed_in_on(conn, user.account_id))


@router.delete("/{phone_id}", status_code=204, operation_id="removeMemberPhone")
@limiter.limit("60/minute")
async def remove_member_phone(request: Request, phone_id: uuid.UUID, pool: asyncpg.Pool = Depends(get_pool)) -> Response:
    require_same_origin(request)
    user = await _member(request)
    async with pool.acquire() as conn:
        if not await phones.ready(conn) or not await phones.switch_off(conn, user.account_id, phone_id):
            raise HTTPException(404, "No such phone")
    return Response(status_code=204)


@router.post("/{phone_id}/test", response_model=PhoneTest, operation_id="testMemberPhone")
@limiter.limit("10/minute")
async def test_member_phone(request: Request, response: Response, phone_id: uuid.UUID,
                            pool: asyncpg.Pool = Depends(get_pool)) -> PhoneTest:
    require_same_origin(request)
    user = await _member(request, response)
    async with pool.acquire() as conn:
        key = await _there(conn)
        phone = await phones.one(conn, user.account_id, phone_id)
    if phone is None:
        raise HTTPException(404, "No such phone")
    mark = f"test-{uuid.uuid4().hex[:12]}"
    return PhoneTest(outcome=await sender.send(pool, phone, sender.TEST, mark, key, datetime.now(timezone.utc)), mark=mark)
