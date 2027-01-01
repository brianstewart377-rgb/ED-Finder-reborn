"""Plan proposes what to build: the layout solver behind a route (roadmap S4
and S5).

The Plan page sends the plan it has, the market wanted at each port, what the
system's stats should come to, and a few switches. The answer is the range of layouts from the cheapest to the
strongest (``layout_solver/stops.py``), each one confirmed by Plan's engine.
"What could this body have?", on a body's card, asks it about that one body
(``layout_solver/bodies.py``), with the rest of the plan kept as it is.

This is the one thing the site works out when it is asked (CLAUDE.md, "The
scale"), so it is fenced in:

- only a signed-in member may ask;
- one question is worked out at a time, and a second asker is told to try
  again in a moment;
- the whole of it has ``PLAN_SOLVER_SECONDS`` (20 unless set), on one
  processor thread, and gives the stops it has when the time is up;
- it runs off the web server's own loop, which goes on answering meanwhile;
- ``PLAN_SOLVER_SECONDS=0`` turns the route off on a machine that should
  not run it;
- the solver and HiGHS are loaded when the first range is asked for, not
  when the API starts.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from dataclasses import replace
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator

from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter, log, settings
from edfinder_api.cpu_work import CpuWorkBusy, run_cpu_bound
from edfinder_api.routers.plan import (
    PlanKeepFreeV1,
    PlanModel,
    PlanRequestV1,
    PlanStatsV1,
    PlanTotalsV1,
    as_the_game_shows,
)

router = APIRouter(prefix="/api/v1/plan", tags=["v3-plan"])

BUSY = "Another layout is being worked out. Try again in a moment."
SWITCHED_OFF = "Plan's solver is switched off on this machine."
NOT_CONFIRMED = ("The solver's result did not pass Plan's own check, so no layout is given. "
                 "This is a fault in ED-Finder, not in your plan.")

# The range being worked out now, if any. The API runs as one process
# (Dockerfile.release), so this is the whole machine's.
_running: asyncio.Task[Any] | None = None


class PlanTargetV1(BaseModel):
    """The market wanted at one port: its first economy and, if named, its
    second. The port is named by ``site_id`` (a port in the plan) or by
    ``body_ref`` and ``port``; where the body has no such port yet, one is
    proposed. ``lead``: how far the first economy must stay ahead (0.05
    unless set)."""

    model_config = ConfigDict(extra="forbid")

    first: str = Field(min_length=1, max_length=32, strict=True)
    second: str | None = Field(default=None, min_length=1, max_length=32, strict=True)
    body_ref: str | None = Field(default=None, min_length=1, max_length=64, strict=True)
    port: Literal["main", "orbital", "surface"] = "main"
    site_id: str | None = Field(default=None, min_length=1, max_length=64, strict=True)
    lead: float | None = Field(default=None, ge=0, le=100)


PlanStatName = Literal["security", "tech_level", "wealth", "standard_of_living", "development_level"]


class PlanFloorV1(BaseModel):
    """What one of the system's stats must come to, at least, with the whole
    plan built."""

    model_config = ConfigDict(extra="forbid")

    stat: PlanStatName
    at_least: float = Field(ge=-10_000, le=10_000, allow_inf_nan=False)


class PlanProposeRequestV1(BaseModel):
    """``plan`` is what the page sends to be checked. At least one market
    (``targets``) or one stat (``floors``) is asked for. ``weighted_stats``:
    the stats are counted with the weighting of the first port and of later
    builds, as the Summary does while that is on. ``fill``: every layout
    uses every free slot that can be used. ``keep_planned``: the member's
    planned sites are kept and built around; otherwise only what is built
    or being built is kept. ``use_predicted_slots``: ground slots whose
    count is the page's prediction (``predicted_surface_slots``) may be
    built on, each such step marked as a guess. ``keep_free``: slots nothing
    is to be built in. ``may_demolish``: installations, settlements and hubs
    that are built or being built may be taken down (never a port); each is
    named in the answer."""

    model_config = ConfigDict(extra="forbid")

    plan: PlanRequestV1
    predicted_surface_slots: list[str] = Field(default_factory=list, max_length=1000)
    targets: list[PlanTargetV1] = Field(default_factory=list, max_length=16)
    floors: list[PlanFloorV1] = Field(default_factory=list, max_length=5)
    weighted_stats: bool = Field(default=False, strict=True)
    fill: bool = Field(default=False, strict=True)
    keep_planned: bool = Field(default=False, strict=True)
    use_predicted_slots: bool = Field(default=True, strict=True)
    may_demolish: bool = Field(default=False, strict=True)
    keep_free: list[PlanKeepFreeV1] = Field(default_factory=list, max_length=1000)

    @model_validator(mode="after")
    def something_is_asked_for(self) -> PlanProposeRequestV1:
        if not self.targets and not self.floors:
            raise ValueError("Name at least one market or one stat.")
        return self


class PlanProposedAddsV1(PlanModel):
    port_site_id: str
    economy: str
    strength: float
    link: Literal["own", "strong", "planetary", "weak"]


class PlanProposedSiteV1(PlanModel):
    """One proposed step, in the order to build. ``t2``, ``t3``: the points
    it earns, less what it spends. ``adds``: what it does for the ports
    asked about. ``stats``: what it adds to the system's stats, counted as
    the request says."""

    site_id: str
    facility_id: str
    body_ref: str
    slot_kind: Literal["orbital", "surface"]
    role: Literal["port", "nested_port", "facility"]
    on_predicted_slots: bool
    t2: int
    t3: int
    tonnes: int
    adds: list[PlanProposedAddsV1]
    # Always sent. Not required, so that a page talking to an older release
    # for a moment (a deploy, a rollback) still reads the rest.
    stats: PlanStatsV1 | None = None


class PlanProposedEconomyV1(PlanModel):
    """``weak``: how much of ``strength`` comes by weak links, from every
    site in the plan."""

    name: str
    strength: float
    weak: float


class PlanProposedShortV1(PlanModel):
    lead: str
    by: float


class PlanProposedTargetV1(PlanModel):
    """A port asked about, as the layout leaves it, in Plan's own figures,
    strongest economy first. ``short_by``: each asked-for lead it does not
    reach. ``second_to``: the economy ``first`` is second to there, where that
    is enough: a port sells what its two strongest make."""

    site_id: str
    body_ref: str
    first: str
    second: str | None
    economies: list[PlanProposedEconomyV1]
    short_by: list[PlanProposedShortV1]
    # Not required, so that a page talking to an older release for a moment
    # (a deploy, a rollback) still reads the rest.
    second_to: str | None = None


class PlanProposedFloorV1(PlanModel):
    """A stat asked for: what it comes to with the whole plan built, and by
    how much that is short of what was asked (0: reached)."""

    stat: PlanStatName
    at_least: float
    reached: float
    short_by: float


class PlanProposedNoteV1(PlanModel):
    code: str
    site_id: str | None
    body_ref: str | None
    message: str


class PlanProposedLinksV1(PlanModel):
    """How a layout's new builds reach the ports asked about. ``ports``:
    those that are such a port themselves. ``strong``: those that add to one
    by more than weak links. ``weak_only``: those that add to them by weak
    links alone. ``none``: those that add nothing to them."""

    ports: int
    strong: int
    weak_only: int
    none: int


class PlanBodyLostV1(PlanModel):
    site_id: str
    goods: list[str]


class PlanTakenDownV1(PlanModel):
    """A build that stands and has to go before the new ones. ``tonnes``: the
    cargo hauled into it, which is lost. ``t2``, ``t3``: what the points change
    by. ``adds``: what it does for the ports now. ``stats``: what the system's
    stats change by."""

    site_id: str
    facility_id: str
    body_ref: str
    tonnes: int
    t2: int
    t3: int
    adds: list[PlanProposedAddsV1]
    stats: PlanStatsV1


class PlanProposalV1(PlanModel):
    """One layout of the range. ``proven``: no better layout exists for its
    place in the range; false when the time ran out on it. ``links``: how
    its new builds reach the ports asked about. ``stats``: the system's five
    stats with the whole plan built, counted as the request says.
    ``taken_down``: what has to go first, only where the request allows it;
    ``lost_goods``: by port, the goods it sells now and would then no longer
    be sure of."""

    cheapest: bool
    strongest: bool
    proven: bool
    tonnes: int
    points_after: PlanTotalsV1
    new_sites: list[PlanProposedSiteV1]
    links: PlanProposedLinksV1
    targets: list[PlanProposedTargetV1]
    notes: list[PlanProposedNoteV1]
    # Always sent, and not required, for the same reason.
    floors: list[PlanProposedFloorV1] = Field(default_factory=list)
    stats: PlanStatsV1 | None = None
    taken_down: list[PlanTakenDownV1] = Field(default_factory=list)
    lost_goods: list[PlanBodyLostV1] = Field(default_factory=list)


class PlanProposalsV1(PlanModel):
    """The range, least cargo first. ``missed``: how far the markets asked
    for are missed in all, by every layout alike (0: each is reached).
    ``missed_floors``: the same for the stats asked for, in points.
    ``complete``: false when the time ran out before the whole range was
    worked out. ``left_out``: how many cheaper layouts are not here because
    each saved under a hundredth of the cargo of the next stronger one.
    ``set_aside``: the member's planned sites that the layouts replace.
    ``blocked_kept``: kept planned steps that Plan blocks."""

    complete: bool
    seconds: float
    missed: float
    left_out: int
    points_before: PlanTotalsV1
    set_aside: list[str]
    blocked_kept: list[str]
    stops: list[PlanProposalV1]
    # Always sent, and not required, for the same reason.
    missed_floors: float = 0.0


class PlanBodyRequestV1(BaseModel):
    """``plan``, ``predicted_surface_slots`` and ``keep_free``: as for a range
    of layouts. ``body_ref``: the body asked about."""

    model_config = ConfigDict(extra="forbid")

    plan: PlanRequestV1
    predicted_surface_slots: list[str] = Field(default_factory=list, max_length=1000)
    body_ref: str = Field(min_length=1, max_length=64, strict=True)
    keep_free: list[PlanKeepFreeV1] = Field(default_factory=list, max_length=1000)


class PlanBodyBuildV1(PlanModel):
    facility_id: str
    body_ref: str
    slot_kind: Literal["orbital", "surface"]
    on_predicted_slots: bool


class PlanBodyChoiceV1(PlanModel):
    """One thing the body could have. ``best_for``: the economies it is the
    best for. ``second_to``: the economy the first of them stays second to
    there. ``builds``: in the order to build. ``t2``, ``t3``: the points they
    earn, less what they spend. ``founds``: whether they found the body's
    port. ``sells``: the goods that port is then sure to sell; ``more``: those
    it does not sell now. ``market``: false where it has no market to sell
    them at. ``lost``: by port, this one too, the goods it sells now and would
    no longer be sure of."""

    best_for: list[str]
    second_to: str | None
    builds: list[PlanBodyBuildV1]
    tonnes: int
    t2: int
    t3: int
    founds: bool
    market: bool
    sells: list[str]
    more: list[str]
    lost: list[PlanBodyLostV1]


class PlanBodyChoicesV1(PlanModel):
    """Most new goods first. ``why``: why there is none (``no_room``: no free
    slot; ``kept_free``: the member wants those left empty; ``not_counted``: nobody has entered its slots; ``nothing_better``:
    no build there gives its port another economy to sell by). ``complete``:
    false when the time ran out before every economy was tried."""

    choices: list[PlanBodyChoiceV1]
    why: Literal["no_room", "kept_free", "not_counted", "nothing_better"] | None
    complete: bool
    seconds: float


class PlanCannotProposeV1(PlanModel):
    """``bad_request``: the request cannot be solved as it is given.
    ``no_layout``: no layout meets everything asked for."""

    error: Literal["bad_request", "no_layout"]
    message: str


def _work(asked: dict[str, Any], options: dict[str, Any], seconds: float) -> dict[str, Any]:
    """Work the range out. Runs in a thread; HiGHS lets go of the
    interpreter while it solves, so the loop keeps answering."""
    # Loaded here, on first use, so that starting the API loads none of it.
    from edfinder_api.layout_solver import options_from_json, problem_from_json, solve_stops, stops_to_json

    problem = problem_from_json(asked)
    found = solve_stops(problem, replace(options_from_json(options), time_limit=seconds, threads=1))
    return stops_to_json(found)


def _work_on_body(asked: dict[str, Any], wanted: dict[str, Any], seconds: float) -> dict[str, Any]:
    """The same for one body."""
    from edfinder_api.layout_solver import body_choices, choices_to_json, options_from_json, problem_from_json

    options = replace(options_from_json({"keep_free": wanted["keep_free"]}), time_limit=seconds, threads=1)
    return choices_to_json(body_choices(problem_from_json(asked), wanted["body_ref"], options))


def _links(stop: dict[str, Any]) -> PlanProposedLinksV1:
    """Count a layout's new builds by how they reach the ports asked about.
    A weak link is a twentieth whatever is built, so a layout of them hauls a
    great deal for little: the page says so."""
    asked = {target["site_id"] for target in stop["targets"]}
    counts = {"ports": 0, "strong": 0, "weak_only": 0, "none": 0}
    for site in stop["new_sites"]:
        links = {item["link"] for item in site["adds"] if item["port_site_id"] in asked}
        counts["ports" if site["site_id"] in asked else "strong" if links - {"weak"}
               else "weak_only" if links else "none"] += 1
    return PlanProposedLinksV1(**counts)


def _answer(found: dict[str, Any]) -> PlanProposalsV1:
    first = found["stops"][0]
    return PlanProposalsV1(
        complete=found["complete"], seconds=found["seconds"], missed=found["missed"],
        missed_floors=found["missed_floors"],
        left_out=found["left_out"],
        points_before=PlanTotalsV1(**first["points_before"]),
        set_aside=first["set_aside"], blocked_kept=first["blocked_kept"],
        stops=[PlanProposalV1(
            cheapest=stop["cheapest"], strongest=stop["strongest"], proven=stop["proven"],
            tonnes=stop["tonnes"], points_after=PlanTotalsV1(**stop["points_after"]),
            new_sites=[PlanProposedSiteV1(**{
                **site, "stats": PlanStatsV1(**{name: site["stats"].get(name, 0.0) for name in stop["stats_after"]}),
            }) for site in stop["new_sites"]],
            links=_links(stop),
            targets=[PlanProposedTargetV1(
                site_id=target["site_id"], body_ref=target["body_ref"],
                first=target["first"], second=target["second"], second_to=target["second_to"],
                economies=[PlanProposedEconomyV1(name=name, strength=as_the_game_shows(strength),
                                                 weak=target["weak"].get(name, 0.0))
                           for name, strength in target["economies"].items()],
                short_by=[PlanProposedShortV1(lead=lead, by=by) for lead, by in target["short_by"].items()],
            ) for target in stop["targets"]],
            floors=[PlanProposedFloorV1(**floor) for floor in stop["floors"]],
            stats=PlanStatsV1(**stop["stats_after"]),
            taken_down=[PlanTakenDownV1(**{
                **gone, "stats": PlanStatsV1(**{name: gone["stats"].get(name, 0.0) for name in stop["stats_after"]}),
            }) for gone in stop["taken_down"]],
            lost_goods=[PlanBodyLostV1(**lost) for lost in stop["lost_goods"]],
            notes=[PlanProposedNoteV1(**note) for note in stop["notes"]],
        ) for stop in found["stops"]],
    )


@router.post(
    "/propose",
    response_model=PlanProposalsV1,
    operation_id="proposeV3Plan",
    # 400: the request cannot be solved, or nothing meets it (the message
    # says which and why). 401: not signed in. 503: switched off here, or
    # busy with another member's range.
    responses={400: {"model": PlanCannotProposeV1}},
)
@limiter.limit("20/minute")
async def propose(request: Request, body: PlanProposeRequestV1) -> PlanProposalsV1 | JSONResponse:
    options = {"targets": [target.model_dump(exclude_defaults=True) for target in body.targets],
               "floors": [floor.model_dump() for floor in body.floors],
               "weighted_stats": body.weighted_stats, "fill": body.fill, "keep_planned": body.keep_planned,
               "use_predicted_slots": body.use_predicted_slots, "may_demolish": body.may_demolish,
               "keep_free": [one.model_dump() for one in body.keep_free]}
    found = await _worked_out(request, _work, body, options)
    return found if isinstance(found, JSONResponse) else _answer(found)


@router.post(
    "/body",
    response_model=PlanBodyChoicesV1,
    operation_id="chooseV3PlanBody",
    # The same answers as above, and the same fence.
    responses={400: {"model": PlanCannotProposeV1}},
)
@limiter.limit("60/minute")
async def choose_for_body(request: Request, body: PlanBodyRequestV1) -> PlanBodyChoicesV1 | JSONResponse:
    found = await _worked_out(request, _work_on_body, body, body.model_dump(include={"body_ref", "keep_free"}))
    if isinstance(found, JSONResponse):
        return found
    ports = {site.site_id for site in body.plan.sites}
    return PlanBodyChoicesV1(
        why=found["why"], complete=found["complete"], seconds=found["seconds"],
        choices=[PlanBodyChoiceV1(
            best_for=choice["best_for"], second_to=choice["targets"][0]["second_to"],
            builds=[PlanBodyBuildV1(**{name: site[name] for name in PlanBodyBuildV1.model_fields})
                    for site in choice["new_sites"]],
            tonnes=choice["tonnes"], t2=sum(site["t2"] for site in choice["new_sites"]),
            t3=sum(site["t3"] for site in choice["new_sites"]),
            founds=choice["targets"][0]["site_id"] not in ports,
            market=choice["market"], sells=choice["sells"], more=choice["more"],
            lost=[PlanBodyLostV1(**lost) for lost in choice["lost"]],
        ) for choice in found["choices"]],
    )


async def _worked_out(request: Request, work: Callable[..., dict[str, Any]],
                      body: PlanProposeRequestV1 | PlanBodyRequestV1, wanted: Any) -> dict[str, Any] | JSONResponse:
    """What the solver finds, for a signed-in member, one at a time."""
    global _running
    if await get_request_user(request) is None:
        raise HTTPException(401, "Sign-in required")
    seconds = settings.plan_solver_seconds
    if seconds <= 0:
        raise HTTPException(503, SWITCHED_OFF)
    if _running is not None and not _running.done():
        raise HTTPException(503, BUSY, headers={"Retry-After": "5"})

    asked = {"plan": body.plan.model_dump(mode="json"),
             "predicted_surface_slots": body.predicted_surface_slots}
    # A task of its own, so that it is still "running" for the next asker
    # if this member's page goes away before the thread has finished.
    task = _running = asyncio.create_task(run_cpu_bound(work, asked, wanted, seconds))
    task.add_done_callback(lambda done: done.cancelled() or done.exception())
    try:
        return await asyncio.shield(task)
    except CpuWorkBusy as error:
        raise HTTPException(503, "Server busy, try again shortly", headers={"Retry-After": "2"}) from error
    except Exception as error:
        refused = _refusal(error)
        if refused is None:
            raise
        return refused


def _refusal(error: Exception) -> JSONResponse | None:
    """The answer for what the solver itself refuses. Its own exceptions are
    named here, not imported at the top, for the same reason as in
    ``_work``."""
    from edfinder_api.layout_solver import BadRequest, Disagreement, NoPlan

    if isinstance(error, Disagreement):
        log.error("Plan's solver gave a layout that Plan does not confirm: %s", error)
        raise HTTPException(500, NOT_CONFIRMED) from error
    if isinstance(error, (BadRequest, NoPlan)):
        kind = "no_layout" if isinstance(error, NoPlan) else "bad_request"
        return JSONResponse(status_code=400, content=PlanCannotProposeV1(
            error=kind, message=str(error)).model_dump())
    return None
