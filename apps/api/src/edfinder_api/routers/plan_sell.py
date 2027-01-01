"""The smallest change that has a port sell one good (``POST
/api/v1/plan/sell``): Plan's "I want it to sell".

The page sends the plan it has, one of its ports and a good. The answer is at
most three ways to have it sold there, each worked out by the same engine and
the same points that check the plan (``cpe/sell.py``). It reads no table, and
takes a tenth of a second on a plan of 50 builds; it runs off the web
server's own loop, like the other work of that kind.
"""

from __future__ import annotations

from dataclasses import asdict
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api.config import limiter
from edfinder_api.cpe.goods import Word
from edfinder_api.cpe.plan import PlanInvalid
from edfinder_api.cpe.sell import Reason, SellAnswer, Where, ways_to_sell
from edfinder_api.cpu_work import CpuWorkBusy, run_cpu_bound
from edfinder_api.routers.plan import (
    PlanInvalidV1,
    PlanIssueV1,
    PlanKeepFreeV1,
    PlanModel,
    PlanRequestV1,
    as_the_game_shows,
    engine_inputs,
)

router = APIRouter(prefix="/api/v1/plan", tags=["v3-plan"])


class PlanSellRequestV1(BaseModel):
    """``plan`` is what the page sends to be checked; ``site_id`` a port in
    it; ``good`` the game's own name for one of the 55 goods; ``keep_free``
    the slots the member wants left empty."""

    model_config = ConfigDict(extra="forbid")

    plan: PlanRequestV1
    site_id: str = Field(min_length=1, max_length=64, strict=True)
    good: str = Field(min_length=1, max_length=64, strict=True)
    keep_free: list[PlanKeepFreeV1] = Field(default_factory=list, max_length=1000)


class PlanSellBuildV1(PlanModel):
    facility_id: str
    body_ref: str
    slot_kind: Literal["orbital", "surface"]


class PlanSellEconomyV1(PlanModel):
    name: str
    strength: float


class PlanSellPortV1(PlanModel):
    """The goods one port of the plan would then sell and does not now, and
    the other way round."""

    site_id: str
    gains: list[str]
    losses: list[str]


class PlanSellWayV1(PlanModel):
    """One way: ``builds``, one entry for each, to add at the end of the
    plan. ``here``: at the port's own body. ``t2_after`` and ``t3_after``:
    the points the whole plan is then left with. ``blocked`` and
    ``reasons``: as Plan's check of the new steps has them. ``word`` and
    ``chance``: how the good then stands at the port. ``before`` and
    ``after``: the port's economies, strongest first."""

    where: Where
    builds: list[PlanSellBuildV1]
    tonnes: int
    cost_t2: int
    cost_t3: int
    earn_t2: int
    earn_t3: int
    t2_after: int
    t3_after: int
    blocked: bool
    reasons: list[str]
    word: Word
    chance: int | None
    lead: int | None
    before: list[PlanSellEconomyV1]
    after: list[PlanSellEconomyV1]
    ports: list[PlanSellPortV1]


class PlanSellV1(PlanModel):
    """``already``: the good stands there as well as at any port. ``sold_at``:
    the plan's other ports that sell it. ``cannot_here`` and
    ``cannot_elsewhere``: why there is no such way."""

    word: Word
    chance: int | None
    already: bool
    sold_at: list[str]
    ways: list[PlanSellWayV1]
    cannot_here: Reason | None
    cannot_elsewhere: Reason | None


def _answer(found: SellAnswer) -> PlanSellV1:
    return PlanSellV1(
        word=found.now.word, chance=found.now.chance, already=found.already, sold_at=list(found.sold_at),
        ways=[PlanSellWayV1(
            where=way.where, builds=[PlanSellBuildV1(**asdict(build)) for build in way.builds],
            tonnes=way.tonnes, cost_t2=way.cost_t2, cost_t3=way.cost_t3, earn_t2=way.earn_t2, earn_t3=way.earn_t3,
            t2_after=way.t2_after, t3_after=way.t3_after, blocked=way.blocked, reasons=list(way.reasons),
            word=way.good.word, chance=way.good.chance, lead=way.lead,
            before=[PlanSellEconomyV1(name=name, strength=as_the_game_shows(strength)) for name, strength in way.before],
            after=[PlanSellEconomyV1(name=name, strength=as_the_game_shows(strength)) for name, strength in way.after],
            ports=[PlanSellPortV1(site_id=port.site_id, gains=list(port.gains), losses=list(port.losses))
                   for port in way.ports],
        ) for way in found.ways],
        cannot_here=found.cannot.get("here"), cannot_elsewhere=found.cannot.get("elsewhere"),
    )


def _refused(issues: list[PlanIssueV1]) -> JSONResponse:
    return JSONResponse(status_code=400, content=PlanInvalidV1(error="plan_invalid", issues=issues).model_dump())


@router.post(
    "/sell",
    response_model=PlanSellV1,
    operation_id="sellV3Plan",
    responses={400: {"model": PlanInvalidV1}},
)
@limiter.limit("30/minute")
async def sell(request: Request, body: PlanSellRequestV1) -> PlanSellV1 | JSONResponse:
    plan, bodies, system = engine_inputs(body.plan)
    keep_free = {(one.body_ref, kind): count for one in body.keep_free
                 for kind, count in (("orbital", one.orbital), ("surface", one.surface))}
    try:
        found = await run_cpu_bound(ways_to_sell, plan, bodies, system, body.site_id, body.good, keep_free)
    except CpuWorkBusy as error:
        raise HTTPException(503, "Server busy, try again shortly", headers={"Retry-After": "2"}) from error
    except PlanInvalid as error:
        return _refused([PlanIssueV1(**asdict(issue)) for issue in error.issues])
    except KeyError:
        return _refused([PlanIssueV1(code="UNKNOWN_PORT_OR_GOOD", site_id=None,
                                     message="The plan has no such port, or there is no such good.")])
    except ValueError as error:
        return _refused([PlanIssueV1(code="ECONOMY_INPUT", site_id=None, message=str(error))])
    return _answer(found)
