"""The carrier link: what a member has agreed, and removing it
(``/api/v1/haul/carrier-link``).

"Carrier link", step 3. A member who agrees lets ED-Finder keep one Frontier
key for a commander, locked, so it can later ask Frontier for that commander's
fleet carrier (edfinder_api/haul/frontier_link.py). Agreeing is the Frontier
sign-in that ``POST /api/v1/auth/frontier/carrier`` starts; this file is the
rest: the status the Haul page shows, removing, and saying yes to the fuel for a
member who agreed before the wording named it.

The status says whether the button is offered at all: only when the lock key
file works and migration 038 has made the table. A member's rows are listed
either way, so they can always be removed. Removing needs the site's own
origin and a session, not a recent sign-in: taking a key away should never be
harder than giving one. It deletes the row, locked key and all, at once.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from pydantic import BaseModel, ConfigDict

from edfinder_api import changes
from edfinder_api.auth import AuthenticatedUser, get_request_user, require_same_origin, write_security_audit_event
from edfinder_api.deps import get_pool
from edfinder_api.haul import carrier_runner, frontier_link
from edfinder_api.journal.commanders import verified_commanders

router = APIRouter(prefix="/api/v1/haul/carrier-link", tags=["haul"])


class CarrierLink(BaseModel):
    model_config = ConfigDict(extra="forbid")

    journal_fid: str
    commander_name: Optional[str] = None
    # ready: ED-Finder asks Frontier when the plugin reports carrier activity.
    # sign_in_needed: Frontier refused the key; the member signs in again.
    # no_carrier: Frontier says this commander has no fleet carrier.
    state: Literal["ready", "sign_in_needed", "no_carrier"]
    agreed_at: datetime
    last_read_at: Optional[datetime] = None
    # A short code such as key_refused, list_refused or frontier_down; never text
    # from Frontier.
    last_problem: Optional[str] = None
    # Agreed to before the wording named the fuel: it is not read, and the page
    # may ask whether it may be.
    without_fuel: bool = False


class FuelRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The number of the wording the page shows, as the button's request has it.
    wording: int


class CarrierLinkAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The button is offered only when this is true and ``recently_signed_in`` is.
    available: bool
    recently_signed_in: bool
    # How many seconds the sign-in still counts as recent, at the moment of
    # this answer (0 when it no longer does). The page counts down from here
    # with its own clock, so it can stop offering a button the site would
    # refuse; a clock that is out cannot make it wrong.
    recent_seconds_left: int
    # The number of the wording in force. A page sends the number of the wording
    # it shows itself, which is an older one in a tab left open over a new build.
    consent_version: int
    links: list[CarrierLink]


async def _member(request: Request) -> AuthenticatedUser:
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    return user


@router.get("", response_model=CarrierLinkAnswer, operation_id="getCarrierLink")
async def get_carrier_link(request: Request, pool: asyncpg.Pool = Depends(get_pool)) -> CarrierLinkAnswer:
    user = await _member(request)
    works = frontier_link.lock_works()
    async with pool.acquire() as conn:
        ready = await frontier_link.ready(conn)
        rows = await frontier_link.links_of(conn, user.account_id) if ready else []
        names = {commander["journal_fid"]: commander["commander_name"]
                 for commander in await verified_commanders(conn, user.account_id)} if rows else {}
    return CarrierLinkAnswer(
        available=works and ready,
        recently_signed_in=user.recently_authenticated,
        recent_seconds_left=max(0, int((user.recent_until - datetime.now(timezone.utc)).total_seconds())),
        consent_version=frontier_link.CONSENT_VERSION,
        links=[CarrierLink(
            journal_fid=row["journal_fid"], commander_name=names.get(row["journal_fid"]),
            state=row["state"], agreed_at=row["agreed_at"],
            last_read_at=row["last_read_at"], last_problem=row["last_problem"],
            without_fuel=row["consent_version"] < frontier_link.FUEL_SINCE,
        ) for row in rows],
    )


@router.post("/{journal_fid}/fuel", status_code=204, operation_id="agreeToCarrierFuel")
@changes.says(changes.CARRIERS)
async def agree_to_carrier_fuel(
    request: Request,
    body: FuelRequest,
    journal_fid: str = Path(pattern=r"^F[0-9]{1,20}$"),
    pool: asyncpg.Pool = Depends(get_pool),
) -> Response:
    """A member whose link is from before the wording named the fuel says that it
    may be read too. The key they gave stays, so it takes no new sign-in."""
    require_same_origin(request)
    user = await _member(request)
    if body.wording != frontier_link.CONSENT_VERSION:
        raise HTTPException(409, "The wording has changed. Reload the page and read it again.")
    async with pool.acquire() as conn:
        if not await frontier_link.ready(conn):
            raise HTTPException(503, frontier_link.NOT_SWITCHED_ON_TEXT)
        async with conn.transaction():
            agreed = await frontier_link.agree_to_fuel(conn, user.account_id, journal_fid)
            if agreed is None:
                raise HTTPException(404, "No such link")
            if agreed:
                await write_security_audit_event(
                    conn, event_type="carrier_link.agreed", succeeded=True, account_id=user.account_id,
                    metadata={"consent_version": frontier_link.CONSENT_VERSION})
    return Response(status_code=204)


@router.delete("/{journal_fid}", status_code=204, operation_id="removeCarrierLink")
@changes.says(changes.CARRIERS)
async def remove_carrier_link(
    request: Request,
    journal_fid: str = Path(pattern=r"^F[0-9]{1,20}$"),
    pool: asyncpg.Pool = Depends(get_pool),
) -> Response:
    require_same_origin(request)
    user = await _member(request)
    async with pool.acquire() as conn:
        if not await frontier_link.ready(conn):
            raise HTTPException(503, frontier_link.NOT_SWITCHED_ON_TEXT)
        async with conn.transaction():
            if not await frontier_link.remove_link(conn, user.account_id, journal_fid):
                raise HTTPException(404, "No such link")
            await write_security_audit_event(
                conn, event_type="carrier_link.removed", succeeded=True, account_id=user.account_id,
                metadata={"reason": "member_removed"})
    # Any access key held in memory for the commander goes too.
    carrier_runner.forget(user.account_id, journal_fid)
    return Response(status_code=204)
