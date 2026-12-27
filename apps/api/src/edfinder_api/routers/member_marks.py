"""What a member marks on the site (``/api/v1/marks``): Exobiology's Done and
Skip, which builds Haul adds up, the factions they follow, the news they have put
away, and what they said of the systems they claimed.

- ``GET``: the marks of the kinds a page needs.
- ``POST``: mark things or take their marks off, many at once, and the marks as
  they are then. With ``from_before`` they are what a browser held before the
  account did, and change nothing that the account has.

Only the signed-in member's own, always. Until migration 057 has been applied
both say that the site is not ready, and the pages go on keeping the marks in
the browser. See edfinder_api/member_marks.py.
"""
from __future__ import annotations

import re
from typing import Annotated, Literal, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator

from edfinder_api import changes, member_marks
from edfinder_api.auth import AuthenticatedUser, get_request_user, require_same_origin
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool

router = APIRouter(prefix="/api/v1/marks", tags=["marks"])

PRIVATE = {"Cache-Control": "private, no-store"}
CHANGES_MAX = 1000
BIGGEST_NUMBER = (1 << 63) - 1
AN_ID = re.compile(r"[A-Za-z0-9_.:-]{1,100}")
# A finished build by its market number, the front page's box, or a trip of the
# flight log by its number.
A_PIECE_OF_NEWS = re.compile(r"(finished|home)\.[1-9][0-9]{0,17}|trip\.[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
# What is said of a claim, the system's number, and the second it was claimed in.
A_CLAIM = re.compile(r"(gone|due)\.([1-9][0-9]{0,18})\.[1-9][0-9]{8,10}")

Kind = Literal["planet", "system", "build", "planned", "finished", "faction", "news", "claim"]
# The last one is a day, "2027-01-17": the last for a claim's first port.
Mark = (Literal["done", "skip", "on", "off", "put_back", "follow", "seen", "gone"]
        | Annotated[str, Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")])
Kinds = Annotated[list[Kind], Query(min_length=1, max_length=8, description="The kinds of things to give the marks of.")]


class MemberMarks(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False until the site's database has a place for them.
    ready: bool
    # For each kind asked for, what each thing is marked. A thing that is not
    # there is not marked.
    marks: dict[Kind, dict[str, Mark]]


class MemberMarkChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Kind
    # The planet's or the system's number, the build's market number, the planned step's id, the
    # faction's name as the game writes it, or which piece of news.
    thing: str = Field(min_length=1, max_length=100)
    # None takes the mark off.
    mark: Optional[Mark] = None
    # In whole minutes, for one that could not be sent when it was made. Of two
    # devices, the one that marked the thing last is right.
    minutes_ago: int = Field(default=0, ge=0, le=5_000_000)

    @model_validator(mode="after")
    def of_its_kind(self) -> MemberMarkChange:
        if self.mark is not None and not member_marks.can_be_said(self.kind, self.thing, self.mark):
            raise ValueError("This cannot be said of such a thing")
        if self.kind == member_marks.FACTION:
            if not self.thing.isprintable() or self.thing != self.thing.strip():
                raise ValueError("No faction has such a name")
            return self
        if self.kind == member_marks.NEWS:
            if A_PIECE_OF_NEWS.fullmatch(self.thing) is None:
                raise ValueError("There is no such piece of news")
            return self
        if self.kind == member_marks.CLAIM:
            claim = A_CLAIM.fullmatch(self.thing)
            if claim is None or int(claim[2]) > BIGGEST_NUMBER:
                raise ValueError("There is no such claim")
            return self
        if AN_ID.fullmatch(self.thing) is None:
            raise ValueError("Nothing of this kind has such an id")
        if self.kind != "planned" and not (
                self.thing.isascii() and self.thing.isdigit() and int(self.thing) <= BIGGEST_NUMBER):
            raise ValueError("Nothing of this kind has such a number")
        return self


class MemberMarkChanges(BaseModel):
    model_config = ConfigDict(extra="forbid")

    changes: list[MemberMarkChange] = Field(min_length=1, max_length=CHANGES_MAX)
    from_before: bool = False


async def _member(request: Request) -> AuthenticatedUser:
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    return user


@router.get("", response_model=MemberMarks, operation_id="getMemberMarks")
@limiter.limit("240/minute")
async def get_member_marks(
    request: Request, response: Response, kinds: Kinds, pool: asyncpg.Pool = Depends(get_pool),
) -> MemberMarks:
    """The member's marks. Only their own."""
    user = await _member(request)
    response.headers.update(PRIVATE)
    async with pool.acquire() as conn:
        if not await member_marks.ready(conn):
            return MemberMarks(ready=False, marks={})
        return MemberMarks.model_validate(
            {"ready": True, "marks": await member_marks.load(conn, user.account_id, kinds)})


@router.post("", response_model=MemberMarks, operation_id="changeMemberMarks")
@limiter.limit("240/minute")
@changes.says(changes.MARKS)
async def change_member_marks(
    request: Request, response: Response, body: MemberMarkChanges, kinds: Kinds,
    pool: asyncpg.Pool = Depends(get_pool),
) -> MemberMarks:
    """Mark things, or take their marks off, and give the marks as they are then."""
    require_same_origin(request)
    user = await _member(request)
    response.headers.update(PRIVATE)
    async with pool.acquire() as conn:
        if not await member_marks.ready(conn):
            return MemberMarks(ready=False, marks={})
        async with conn.transaction():
            await member_marks.change(
                conn, user.account_id,
                [member_marks.Change(one.kind, one.thing, one.mark, one.minutes_ago) for one in body.changes],
                from_before=body.from_before)
        return MemberMarks.model_validate(
            {"ready": True, "marks": await member_marks.load(conn, user.account_id, kinds)})
