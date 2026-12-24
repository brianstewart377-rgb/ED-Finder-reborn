"""A member's colony plans, kept on their account (``/api/v1/my-plans``).

- ``GET``: which plans and copies there are and at which version, and the
  starred systems, without what is in them: small enough to ask each time.
- ``POST /read``: some of them, whole.
- ``PUT /{system}/plan`` and ``PUT /{system}/copies/{copy}``: keep one, sent
  with the version it was changed from. When another browser has kept another
  version since, nothing is written and the answer holds what is there now.
- ``DELETE /{system}/copies/{copy}``: delete a named copy.
- ``PUT /{system}/favourite``: the star on a system's card.

Only the signed-in member's own, always. Each request also names the account
the browser took the plans to be of: a tab left open while another member
signed in is refused, so that it neither writes one member's plans into the
other's account nor reads them.

A plan is checked for its shape and size and is data, never anything else.
Until migration 047 has been applied the list says that it is not ready and
the rest answers 503. See edfinder_api/colony_plans.py.
"""
from __future__ import annotations

from datetime import datetime
import json
from typing import Annotated, Any, Literal, Optional
import uuid

import asyncpg
from fastapi import APIRouter, Depends, Header, HTTPException, Path, Request, Response
from pydantic import AfterValidator, AwareDatetime, BaseModel, BeforeValidator, ConfigDict, Field
from pydantic import StringConstraints, model_validator

from edfinder_api import changes, colony_plans as plans
from edfinder_api.auth import AuthenticatedUser, get_request_user, require_same_origin
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool

router = APIRouter(prefix="/api/v1/my-plans", tags=["my-plans"])

NOT_READY = "Plans cannot be kept on an account on this site yet."
FULL = "Your account is full: it holds as many plans and copies as there may be. Delete some copies first."
TOO_LARGE = "This plan is too large to keep on your account."
SOMEBODY_ELSE = "Another member is signed in in this browser now."
PRIVATE = {"Cache-Control": "private, no-store"}
# The most plans read at once: about 250 kB for real ones.
MAX_READ = 20

SystemNumber = Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,18}$")]
SystemInPath = Annotated[int, Path(ge=1, le=9223372036854775807)]
PlansOf = Annotated[uuid.UUID, Header(alias="X-Plans-Of", description="The account the browser has the plans of.")]


def _whole_characters(text: Any) -> Any:
    """Half an emoji cannot be kept: it becomes the sign for a character that
    could not be read."""
    return text.encode("utf-8", "surrogatepass").decode("utf-8", "replace") if isinstance(text, str) else text


def _a_copys_id(copy_id: uuid.UUID) -> uuid.UUID:
    if copy_id == plans.THE_PLAN:
        raise ValueError("this is no copy's id")
    return copy_id


def _text(shortest: int, longest: int) -> Any:
    # The one character a text in the database cannot hold is refused.
    return Annotated[str, BeforeValidator(_whole_characters),
                     StringConstraints(min_length=shortest, max_length=longest, pattern=r"^[^\x00]*$")]


# The planner's own limits (apps/web/src/lib/features/plan/model.ts).
Label = _text(1, 64)
Name = _text(0, 64)
SlotCount = Annotated[int, Field(strict=True, ge=0, le=64)]
MarketNumber = Annotated[str, StringConstraints(pattern=r"^[0-9]{1,20}$")]
CopyId = Annotated[uuid.UUID, AfterValidator(_a_copys_id)]


class _Exact(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ColonyPlanBuild(_Exact):
    site_id: Label
    facility_id: Label
    # None: not placed on a body yet.
    body_ref: Optional[Label]
    slot_kind: Literal["orbital", "surface"]
    status: Literal["planned", "building", "complete", "demolished"]
    name: Name
    layout: Optional[Label] = None


class ColonyPlanSlots(_Exact):
    # None: not known.
    orbital_slots: Optional[SlotCount]
    surface_slots: Optional[SlotCount]


class ColonyPlanCopyLabel(_Exact):
    name: Label
    saved_at: AwareDatetime


class ColonyPlanContent(_Exact):
    system_name: Optional[Annotated[str, BeforeValidator(_whole_characters),
                                    StringConstraints(max_length=128, pattern=r"^[^\x00]*$")]] = None
    # The builds, in their order.
    sites: Annotated[list[ColonyPlanBuild], Field(max_length=300)]
    # The slot counts the member entered, by body.
    slots: Annotated[dict[Label, ColonyPlanSlots], Field(max_length=2000)]
    # Which build a real construction site is, by the site's market number.
    links: Annotated[dict[MarketNumber, Label], Field(max_length=1000)]
    # A copy's name and when it was made; none for the plan itself.
    kept_as: Optional[ColonyPlanCopyLabel] = None

    @model_validator(mode="after")
    def _one_plan(self) -> "ColonyPlanContent":
        steps = {one.site_id for one in self.sites}
        if len(steps) != len(self.sites):
            raise ValueError("each build must have an id of its own")
        if not steps.issuperset(self.links.values()):
            raise ValueError("a construction site is linked to a build that is not in the plan")
        return self


class ColonyPlanVersion(_Exact):
    system_id64: str
    # None: the plan itself.
    copy_id: Optional[uuid.UUID]
    version: int
    # False: a copy that has been deleted.
    there: bool


class ColonyPlanList(_Exact):
    # False until the site's database has a place for them.
    ready: bool
    plans: list[ColonyPlanVersion]
    # The systems starred on the Build cards.
    favourites: list[str]


class ColonyPlanWanted(_Exact):
    system_id64: SystemNumber
    copy_id: Optional[CopyId] = None


class ColonyPlansWanted(_Exact):
    plans: Annotated[list[ColonyPlanWanted], Field(min_length=1, max_length=MAX_READ)]


class ColonyPlanKept(ColonyPlanVersion):
    changed_at: datetime
    # The number the browser gave the save that wrote it.
    save_id: Optional[uuid.UUID]
    # None when it has been deleted; and after a save, which sent it.
    plan: Optional[ColonyPlanContent]


class ColonyPlansRead(_Exact):
    plans: list[ColonyPlanKept]


class ColonyPlanSave(_Exact):
    plan: ColonyPlanContent
    # The version this one was changed from, as the site gave it; 0 for a new one.
    was: Annotated[int, Field(strict=True, ge=0, lt=1 << 53)]
    # A number of its own, which comes back with the plan.
    save_id: uuid.UUID


class ColonyPlanSaved(_Exact):
    # False: there is another version by now, or the copy has been deleted.
    # Nothing was written.
    saved: bool
    # What is kept now, with the plan only when this one was not saved. None
    # when nothing is.
    now: Optional[ColonyPlanKept]


class ColonyPlanStar(_Exact):
    favourite: bool


async def _member(request: Request, plans_of: uuid.UUID) -> AuthenticatedUser:
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    if user.account_id != plans_of:
        raise HTTPException(403, SOMEBODY_ELSE)
    return user


async def _ready(conn: Any) -> None:
    if not await plans.ready(conn):
        raise HTTPException(503, NOT_READY)


def _copy(copy_id: uuid.UUID) -> Optional[uuid.UUID]:
    return None if copy_id == plans.THE_PLAN else copy_id


def _shown(kept: plans.Kept, whole: bool = True) -> ColonyPlanKept:
    return ColonyPlanKept(
        system_id64=str(kept.system_id64), copy_id=_copy(kept.copy_id), version=kept.version,
        there=kept.plan is not None, changed_at=kept.changed_at, save_id=kept.save_id,
        plan=ColonyPlanContent.model_validate(kept.plan) if whole and kept.plan is not None else None)


def _to_keep(plan: ColonyPlanContent, a_copy: bool) -> dict[str, Any]:
    if (plan.kept_as is not None) != a_copy:
        raise HTTPException(422, "A copy has a name, and the plan itself has none.")
    kept = plan.model_dump(mode="json", exclude_none=True)
    # What is not known is said, not left out.
    for body, slots in plan.slots.items():
        kept["slots"][body] = slots.model_dump()
    for number, build in enumerate(plan.sites):
        kept["sites"][number]["body_ref"] = build.body_ref
    # As PostgreSQL writes it, which is what the table's limit counts.
    if len(json.dumps(kept, ensure_ascii=False).encode()) > plans.MAX_PLAN_BYTES:
        raise HTTPException(413, TOO_LARGE)
    return kept


@router.get("", response_model=ColonyPlanList, operation_id="getMyPlans")
@limiter.limit("120/minute")
async def get_my_plans(
    request: Request, response: Response, plans_of: PlansOf, pool: asyncpg.Pool = Depends(get_pool),
) -> ColonyPlanList:
    """Which plans and copies the member has, at which version, and their stars."""
    user = await _member(request, plans_of)
    response.headers.update(PRIVATE)
    async with pool.acquire() as conn:
        if not await plans.ready(conn):
            return ColonyPlanList(ready=False, plans=[], favourites=[])
        found = await plans.versions(conn, user.account_id)
    return ColonyPlanList(
        ready=True,
        plans=[ColonyPlanVersion(system_id64=str(one.system_id64), copy_id=_copy(one.copy_id),
                                 version=one.version, there=one.there)
               for one in found if one.version],
        favourites=[str(one.system_id64) for one in found if one.favourite])


@router.post("/read", response_model=ColonyPlansRead, operation_id="readMyPlans")
@limiter.limit("120/minute")
async def read_my_plans(
    request: Request, response: Response, plans_of: PlansOf, body: ColonyPlansWanted,
    pool: asyncpg.Pool = Depends(get_pool),
) -> ColonyPlansRead:
    """Some of the member's plans, whole. One that is not there is left out."""
    user = await _member(request, plans_of)
    response.headers.update(PRIVATE)
    wanted = [(int(one.system_id64), one.copy_id or plans.THE_PLAN) for one in body.plans]
    if max(system for system, _ in wanted) >= 1 << 63:
        raise HTTPException(422, "No system has such a number.")
    async with pool.acquire() as conn:
        await _ready(conn)
        found = await plans.read(conn, user.account_id, wanted)
    return ColonyPlansRead(plans=[_shown(one) for one in found])


async def _save(request: Request, response: Response, pool: asyncpg.Pool, plans_of: uuid.UUID,
                system_id64: int, copy_id: uuid.UUID, body: ColonyPlanSave) -> ColonyPlanSaved:
    require_same_origin(request)
    user = await _member(request, plans_of)
    response.headers.update(PRIVATE)
    plan = _to_keep(body.plan, copy_id != plans.THE_PLAN)
    async with pool.acquire() as conn:
        await _ready(conn)
        try:
            async with conn.transaction():
                saved, now = await plans.save(conn, user.account_id, system_id64, copy_id, plan, body.was, body.save_id)
        except plans.NoRoom:
            raise HTTPException(409, FULL) from None
    return ColonyPlanSaved(saved=saved, now=_shown(now, whole=not saved) if now else None)


@router.put("/{system_id64}/plan", response_model=ColonyPlanSaved, operation_id="putMyPlan")
@limiter.limit("240/minute")
@changes.says(changes.PLANS)
async def put_my_plan(
    request: Request, response: Response, system_id64: SystemInPath, plans_of: PlansOf, body: ColonyPlanSave,
    pool: asyncpg.Pool = Depends(get_pool),
) -> ColonyPlanSaved:
    """Keep the plan for a system."""
    return await _save(request, response, pool, plans_of, system_id64, plans.THE_PLAN, body)


@router.put("/{system_id64}/copies/{copy_id}", response_model=ColonyPlanSaved, operation_id="putMyPlanCopy")
@limiter.limit("240/minute")
@changes.says(changes.PLANS)
async def put_my_plan_copy(
    request: Request, response: Response, system_id64: SystemInPath, copy_id: CopyId, plans_of: PlansOf,
    body: ColonyPlanSave, pool: asyncpg.Pool = Depends(get_pool),
) -> ColonyPlanSaved:
    """Keep a named copy of a plan. One that has been deleted stays deleted."""
    return await _save(request, response, pool, plans_of, system_id64, copy_id, body)


@router.delete("/{system_id64}/copies/{copy_id}", status_code=204, operation_id="deleteMyPlanCopy")
@limiter.limit("240/minute")
@changes.says(changes.PLANS)
async def delete_my_plan_copy(
    request: Request, response: Response, system_id64: SystemInPath, copy_id: CopyId, plans_of: PlansOf,
    pool: asyncpg.Pool = Depends(get_pool),
) -> Response:
    """Delete a named copy. The plan stays as it is."""
    require_same_origin(request)
    user = await _member(request, plans_of)
    async with pool.acquire() as conn:
        await _ready(conn)
        async with conn.transaction():
            await plans.delete_copy(conn, user.account_id, system_id64, copy_id)
    return Response(status_code=204, headers=PRIVATE)


@router.put("/{system_id64}/favourite", status_code=204, operation_id="starMyPlan")
@limiter.limit("120/minute")
@changes.says(changes.PLANS)
async def star_my_plan(
    request: Request, response: Response, system_id64: SystemInPath, plans_of: PlansOf, body: ColonyPlanStar,
    pool: asyncpg.Pool = Depends(get_pool),
) -> Response:
    """Star a system's card on Build, or take the star off."""
    require_same_origin(request)
    user = await _member(request, plans_of)
    async with pool.acquire() as conn:
        await _ready(conn)
        try:
            async with conn.transaction():
                await plans.star(conn, user.account_id, system_id64, body.favourite)
        except plans.NoRoom:
            raise HTTPException(409, FULL) from None
    return Response(status_code=204, headers=PRIVATE)
