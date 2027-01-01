"""V3 planner catalogue, stateless evaluation and canonical body facts."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import asdict
from functools import cache
from typing import Any, Literal

import asyncpg
from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api.config import limiter
from edfinder_api.cpe import (
    RULEBOOK_RELEASE,
    Body,
    EconomyBody,
    EconomySystem,
    Plan,
    Site,
    evaluate_economies,
    evaluate_plan,
)
from edfinder_api.cpe.budget import _cost
from edfinder_api.cpe.cargo import facility_cargo, figures_source, good_names, plan_cargo
from edfinder_api.cpe.catalogue import planner_facilities, prerequisites_for
from edfinder_api.cpe.economy import BodyKind, ItemKind, PortEconomy, PortRole
from edfinder_api.cpe.explain import explain_rule
from edfinder_api.cpe.goods import (
    CLOSED_AT_FIRST,
    SURE,
    GoodRule,
    all_goods,
    closed_markets,
    goods_of,
    goods_read,
    market_openers,
)
from edfinder_api.cpe.plan import PlanInvalid
from edfinder_api.cpe.stats import facility_stats, system_stats, weighted_system_stats
from edfinder_api.deps import get_readonly_pool
from edfinder_api.mechanics.cp_rules import escalating_port_tier
from edfinder_api.routers.plan_economy_facts import (
    ReserveLevel,
    aggregate_reserve_levels,
    economy_kind,
    economy_topology,
    galaxy_body_facts,
    own_class,
)
from edfinder_api.routers.plan_slot_predictions import (
    atmosphere_in_words,
    predict_surface_slots,
)
from edfinder_api.routers.v3 import (
    SystemId,
    _bounded,
    _numeric_system_id,
    current_canonical_generation,
)
from shared_contracts.landable import as_of_today
from shared_contracts.ring_radius import true_kilometres

router = APIRouter(prefix="/api/v1/plan", tags=["v3-plan"])


class PlanModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class PlanFacilityStatsV1(PlanModel):
    """What one build adds to the system's statistics, from the Stats tab of
    DaftMav's sheet; 0 where the sheet has no figure."""

    security: float = 0.0
    tech_level: float = 0.0
    wealth: float = 0.0
    standard_of_living: float = 0.0
    development_level: float = 0.0


class PlanFacilityUnlockV1(PlanModel):
    """What a build unlocks, in the sheet's own words: for the whole system
    (``system``), or for a port it has a strong link to (``strong_link``)."""

    kind: Literal["system", "strong_link"]
    text: str


class PlanFacilityV1(PlanModel):
    id: str
    name: str
    category: str
    tier: int
    allowed_location: str
    economy: str | None
    is_port: bool
    escalating_port_tier: int | None
    yellow_cp_cost: int
    green_cp_cost: int
    yellow_cp_generated: int
    green_cp_generated: int
    prerequisites: list[list[str]]
    rule_ids: list[str]
    # Always sent. Each has a default, so that a page talking to an older
    # release for a moment (a deploy, a rollback) still reads the rest.
    pad_size: str | None = None
    stats: PlanFacilityStatsV1 = Field(default_factory=PlanFacilityStatsV1)
    unlocks: list[PlanFacilityUnlockV1] = Field(default_factory=list)
    strong_link_value: float = 0.0
    weak_link_value: float = 0.0
    is_colony_port: bool = False


class PlanGoodRuleV1(PlanModel):
    """Which economies make a good, and which use it up, at ports in one
    place. ``made_by``: it is on sale where one of these is among the two
    strongest. ``sometimes``: only at some of those ports."""

    made_by: list[str]
    sometimes: list[str]
    used_by: list[str]


class PlanGoodV1(PlanModel):
    """``only_under``: the kinds of government it may be sold under; empty
    where all allow it."""

    symbol: str
    name: str
    orbital: PlanGoodRuleV1
    surface: PlanGoodRuleV1
    only_under: list[str]


class PlanGoodsReadV1(PlanModel):
    """The real ports the goods are from: how many, and when their markets
    were read (first and last day)."""

    ports: int
    first: str
    last: str


class PlanMarketOpenersV1(PlanModel):
    """``closed``: the ports that may have no market at first, unless they are
    the system's first port. ``linked``: what opens it from the same body, by a
    strong link. ``system``: what opens it from anywhere in the system."""

    closed: list[str]
    linked: list[str]
    system: list[str]


class PlanCatalogueV1(PlanModel):
    rulebook_release: str
    facilities: list[PlanFacilityV1]
    # Always sent. Not required, so that a page talking to an older release
    # for a moment (a deploy, a rollback) still reads the rest.
    goods: list[PlanGoodV1] = Field(default_factory=list)
    goods_read: PlanGoodsReadV1 | None = None
    market_openers: PlanMarketOpenersV1 | None = None


class PlanSystemBodyV1(PlanModel):
    body_id: str
    name: str
    direct_parent_body_id: str | None
    body_type: str | None
    is_main_star: bool | None
    is_landable: bool | None
    radius_km: float | None
    surface_gravity_g: float | None
    surface_temperature_k: float | None
    atmosphere: str | None
    terraforming_state: str | None
    volcanism: str | None
    distance_from_arrival_ls: float | None
    has_rings: bool
    geological_signals: int
    biological_signals: int
    signals_complete: bool | None
    lifecycle_state: str
    economy_kind: BodyKind | None = None
    economy_parent_id: str | None = None
    in_binary_pair: bool | None = None
    tidally_locked: bool | None = None
    volcanism_present: bool | None = None
    terraformable: bool | None = None
    predicted_surface_slots: int | None = None
    prediction_version: str | None = None
    prediction_status: Literal['predicted', 'unknown'] | None = None
    missing_inputs: list[str] | None = None
    prediction_reason: str | None = None
    # The galaxy data's own class of the body, as Look Up gives it (GET
    # /api/v1/systems/{id}/bodies): Spansh's sub-type, such as "K
    # (Yellow-Orange) Star" or "Class II gas giant", and never the plain type
    # stored where Spansh gave none (own_class). And a star's spectral class,
    # such as "K4" or "DA6". The page shows a star's class and a gas giant's
    # from them; an older API sends neither.
    body_class: str | None = None
    spectral_class: str | None = None
    # When it was last scanned; and whether ``is_landable`` is today's rule and
    # not its record, which is from before planets with thin air could be landed
    # on (shared_contracts/landable.py).
    source_updated_at: str | None = None
    landable_by_todays_rules: bool = False


class PlanSystemBeltV1(PlanModel):
    belt_id: str
    name: str
    parent_body_id: str
    ring_type: str | None
    reserve: str | None
    mass_mt: float | None
    inner_radius_km: float | None
    outer_radius_km: float | None
    lifecycle_state: str


class PlanBodiesV1(PlanModel):
    generation_id: str
    publication_sequence: str
    system_id64: str
    bodies: list[PlanSystemBodyV1]
    belts: list[PlanSystemBeltV1]
    economy_facts_generation_id: str | None = None
    reserve_level: ReserveLevel | None = None
    has_black_hole: bool | None = None
    has_white_dwarf: bool | None = None
    has_neutron_star: bool | None = None
    economy_notes: list[str] = Field(default_factory=list)


class PlanBodyEconomyV1(PlanModel):
    kind: BodyKind | None = None
    parent_ref: str | None = Field(default=None, min_length=1, max_length=64)
    in_binary_pair: bool | None = None
    tidally_locked: bool | None = None
    volcanism: bool | None = None
    terraformable: bool | None = None
    has_rings: bool | None = None
    geological_signals: int | None = Field(default=None, ge=0, le=1000)
    biological_signals: int | None = Field(default=None, ge=0, le=1000)


class PlanSystemEconomyV1(PlanModel):
    reserve: ReserveLevel | None = None
    has_black_hole: bool = False
    has_white_dwarf: bool = False
    has_neutron_star: bool = False


class PlanBodyV1(BaseModel):
    model_config = ConfigDict(extra="forbid")

    body_ref: str = Field(min_length=1, max_length=64, strict=True)
    orbital_slots: int | None = Field(default=None, ge=0, le=64, strict=True)
    surface_slots: int | None = Field(default=None, ge=0, le=64, strict=True)
    is_landable: bool | None = Field(default=None, strict=True)
    is_ringed: bool | None = Field(default=None, strict=True)
    # A star's asteroid belt, which takes only an asteroid base.
    is_belt: bool = Field(default=False, strict=True)
    economy: PlanBodyEconomyV1 | None = None


class PlanSiteV1(BaseModel):
    model_config = ConfigDict(extra="forbid")

    site_id: str = Field(min_length=1, max_length=64, strict=True)
    facility_id: str = Field(min_length=1, max_length=64, strict=True)
    body_ref: str | None = Field(default=None, min_length=1, max_length=64, strict=True)
    slot_kind: Literal["orbital", "surface"]
    status: Literal["planned", "building", "complete", "demolished"]
    name: str | None = Field(default=None, max_length=64, strict=True)


class PlanKeepFreeV1(BaseModel):
    """How many of a body's free slots the member wants left empty. 64 is
    every one of them, however many there are."""

    model_config = ConfigDict(extra="forbid")

    body_ref: str = Field(min_length=1, max_length=64, strict=True)
    orbital: int = Field(default=0, ge=0, le=64, strict=True)
    surface: int = Field(default=0, ge=0, le=64, strict=True)


class PlanRequestV1(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system_id64: str = Field(pattern=r"^[0-9]{1,19}$", strict=True)
    bodies: list[PlanBodyV1] = Field(default_factory=list, max_length=1000)
    sites: list[PlanSiteV1] = Field(min_length=1, max_length=300)
    system_economy: PlanSystemEconomyV1 | None = None


class PlanTotalsV1(PlanModel):
    t2: int
    t3: int


class PlanStepV1(PlanModel):
    site_id: str
    facility_id: str
    status: str
    view: Literal["now", "after_plan", "ignored"]
    result: Literal["OK", "BLOCKED", "NEEDS_INFO", "COUNTED", "IGNORED"]
    counted_port_number: int | None
    cost_t2: int
    cost_t3: int
    reward_t2: int
    reward_t3: int
    t2_before: int
    t3_before: int
    t2_after: int
    t3_after: int
    reasons: list[str]
    rule_ids: list[str]
    payers: list[str]


class PlanCheckV1(PlanModel):
    code: str
    message: str
    rule_ids: list[str]


class PlanSummaryV1(PlanModel):
    OK: int
    BLOCKED: int
    NEEDS_INFO: int
    COUNTED: int
    IGNORED: int


class PlanRuleExplanationV1(PlanModel):
    id: str
    title: str
    status: str
    statement: str
    quote: str
    page: int | None


class EconomyModifierV1(PlanModel):
    condition: str
    delta: float


class EconomyItemV1(PlanModel):
    kind: ItemKind
    base: float
    modifiers: list[EconomyModifierV1]
    floored: bool
    value: float
    source_site_ids: list[str]
    via_site_id: str | None
    rule_ids: list[str]
    count: int | None


class EconomyV1(PlanModel):
    name: str
    strength: float
    items: list[EconomyItemV1]


class PortEconomyV1(PlanModel):
    site_id: str
    body_ref: str | None
    role: PortRole
    supports: str | None
    economies: list[EconomyV1]


class EconomyNoteV1(PlanModel):
    code: str
    site_id: str | None
    body_ref: str | None
    message: str


class PlanEconomiesV1(PlanModel):
    now: list[PortEconomyV1]
    after_plan: list[PortEconomyV1]
    notes: list[EconomyNoteV1]


class PlanGoodChanceV1(PlanModel):
    """``chance``: at how many of a hundred real ports like it the good was
    on sale; null where only the government decides."""

    symbol: str
    chance: int | None


class PlanPortGoodsV1(PlanModel):
    """What one port sells of the goods construction sites ask for. A good in
    none of the three lists is not sold there. ``market``: false while the
    port may have none (the lists are then what it would sell). ``deciding``: the
    economies whose goods are sure, strongest first. ``level``: those level
    for the last sure place. ``lead``: how many points the second is ahead
    of the third."""

    site_id: str
    market: bool
    deciding: list[str]
    level: list[str]
    lead: int | None
    sells: list[str]
    perhaps: list[PlanGoodChanceV1]
    too_close: list[str]


class PlanGoodsV1(PlanModel):
    now: list[PlanPortGoodsV1]
    after_plan: list[PlanPortGoodsV1]


class PlanCargoGoodV1(PlanModel):
    # The game's own name for the good, as a journal writes it.
    symbol: str
    name: str
    tonnes: int


class PlanCargoSiteV1(PlanModel):
    site_id: str
    facility_id: str
    tonnes: int


class PlanCargoFirstPortV1(PlanModel):
    site_id: str
    facility_id: str
    tonnes: int
    # What the same port takes when it is not a system's first; null where
    # there is no larger first-port figure for it.
    later_tonnes: int | None
    goods: list[PlanCargoGoodV1]


class PlanCargoV1(PlanModel):
    """What the sites that are still only planned take to build. Each figure
    is an estimate from ``source``: a real site asks a little more or less.
    Sites being built are not counted; Haul has what each still needs."""

    source: str
    # The system's first port, while it is only planned. It takes more than
    # the same port built later, and is not in the figures below.
    first_port: PlanCargoFirstPortV1 | None
    # Every other planned site: together, good by good (most first), and
    # each site's own figure in the plan's order.
    tonnes: int
    goods: list[PlanCargoGoodV1]
    sites: list[PlanCargoSiteV1]


class PlanFacilityCargoV1(PlanModel):
    """Tonnes of each good a facility takes, by the game's own name for the
    good; and what the same port takes as a system's first, where the sheet
    has that figure."""

    goods: dict[str, int]
    first_port: dict[str, int] | None


class PlanCargoFiguresV1(PlanModel):
    """What every facility takes to build: the figures ``PlanCargoV1`` is
    added up from, for the Haul page's planned builds."""

    source: str
    # Each good's name, and each facility's figures by the facility's id.
    goods: dict[str, str]
    facilities: dict[str, PlanFacilityCargoV1]


class PlanStatsV1(PlanModel):
    security: float
    tech_level: float
    wealth: float
    standard_of_living: float
    development_level: float


class PlanSystemStatsV1(PlanModel):
    """Each counted build's figures from DaftMav's sheet, added up, counted
    as the port economies are: ``now`` the complete builds; ``after_plan``
    every build that is not demolished. In ``stats`` they are plain sums; in
    ``stats_weighted`` the weighting of the first starport and of later
    facilities (RB-0030) is applied first. Population and the system score
    are not worked out."""

    now: PlanStatsV1
    after_plan: PlanStatsV1


class PlanEvaluationV1(PlanModel):
    rulebook_release: str
    system_id64: str
    now: PlanTotalsV1
    after_plan: PlanTotalsV1
    next_port_cost: PlanTotalsV1
    steps: list[PlanStepV1]
    plan_checks: list[PlanCheckV1]
    summary: PlanSummaryV1
    explanations: dict[str, PlanRuleExplanationV1]
    economies: PlanEconomiesV1
    # Always sent. Not required, so that a page talking to an older release
    # for a moment (a deploy, a rollback) still reads the rest.
    cargo: PlanCargoV1 | None = None
    # Always sent, and not required, for the same reason.
    stats: PlanSystemStatsV1 | None = None
    # Experimental, beside the plain sums: the first build counted in each
    # view is taken as the first starport, which is not confirmed. Always
    # sent, and not required, for the same reason.
    stats_weighted: PlanSystemStatsV1 | None = None
    # What each port sells. Always sent, and not required, for the same reason.
    goods: PlanGoodsV1 | None = None
    # What the next port costs as things stand now; ``next_port_cost`` is after
    # the whole plan. Always sent, and not required, for the same reason.
    next_port_cost_now: PlanTotalsV1 | None = None


class PlanIssueV1(PlanModel):
    code: str
    site_id: str | None
    message: str


class PlanInvalidV1(PlanModel):
    error: Literal["plan_invalid"]
    issues: list[PlanIssueV1]


# The sheet's two kinds of unlock. Any other kind stops the catalogue being
# built, so that a new one is looked at before the page is sent it.
_UNLOCK_KINDS: dict[str, Literal["system", "strong_link"]] = {
    "System Unlock": "system",
    "Strong Link Unlock": "strong_link",
}


def _unlocks(stat_effects: Mapping[str, Any]) -> list[PlanFacilityUnlockV1]:
    return [
        PlanFacilityUnlockV1(kind=_UNLOCK_KINDS[item["type"]], text=item["description"])
        for item in stat_effects.get("unlocks") or []
    ]


def _good_rule(rule: GoodRule) -> PlanGoodRuleV1:
    return PlanGoodRuleV1(
        made_by=[name for name, seen in rule.made_by.items() if seen.share >= SURE],
        sometimes=[name for name, seen in rule.made_by.items() if seen.share < SURE],
        used_by=sorted(rule.used_by),
    )


@cache
def _catalogue_response() -> PlanCatalogueV1:
    names, read = good_names(), goods_read()
    return PlanCatalogueV1(
        rulebook_release=RULEBOOK_RELEASE,
        goods=[
            PlanGoodV1(symbol=symbol, name=names[symbol], orbital=_good_rule(good.orbital),
                       surface=_good_rule(good.surface), only_under=list(good.only_under))
            for symbol, good in sorted(all_goods().items(), key=lambda item: names[item[0]].casefold())
        ],
        goods_read=PlanGoodsReadV1(ports=read["ports"], first=read["first"], last=read["last"]),
        market_openers=PlanMarketOpenersV1(
            closed=sorted(CLOSED_AT_FIRST), linked=list(market_openers()["linked"]),
            system=list(market_openers()["system"])),
        facilities=[
            PlanFacilityV1(
                id=template.id,
                name=template.name,
                category=template.category,
                tier=template.tier,
                allowed_location=template.allowed_location,
                economy=template.economy,
                is_port=template.is_port,
                escalating_port_tier=escalating_port_tier(template),
                yellow_cp_cost=template.yellow_cp_cost,
                green_cp_cost=template.green_cp_cost,
                yellow_cp_generated=template.yellow_cp_generated,
                green_cp_generated=template.green_cp_generated,
                prerequisites=[sorted(entry) for entry in prerequisites_for(template.id)],
                # The first non-primary port's position affects its cost, but
                # never its citations. Reuse the evaluator's citation source.
                rule_ids=list(_cost(template, False, 1)[2]),
                pad_size=template.pad_size,
                stats=PlanFacilityStatsV1(**asdict(facility_stats(template.id))),
                unlocks=_unlocks(template.stat_effects),
                strong_link_value=template.strong_link_value,
                weak_link_value=template.weak_link_value,
                is_colony_port=template.is_colony_port,
            )
            for _, template in sorted(planner_facilities().items())
        ],
    )


@router.get("/catalogue", response_model=PlanCatalogueV1, operation_id="getV3PlanCatalogue")
async def get_catalogue() -> PlanCatalogueV1:
    return _catalogue_response()


@cache
def _cargo_figures() -> PlanCargoFiguresV1:
    figures = {facility_id: facility_cargo(facility_id) for facility_id in sorted(planner_facilities())}
    return PlanCargoFiguresV1(
        source=figures_source(),
        goods=dict(good_names()),
        facilities={
            facility_id: PlanFacilityCargoV1(
                goods=dict(figure.cargo.goods),
                first_port=dict(figure.as_first_port.goods) if figure.as_first_port else None,
            )
            for facility_id, figure in figures.items()
        },
    )


@router.get("/cargo", response_model=PlanCargoFiguresV1, operation_id="getV3PlanCargoFigures")
async def get_cargo_figures() -> PlanCargoFiguresV1:
    """What each facility takes to build, good by good. The same for everybody
    until the site is built again, as the catalogue is."""
    return _cargo_figures()


@router.get(
    "/systems/{system_id}/bodies",
    response_model=PlanBodiesV1,
    operation_id="listV3PlanBodies",
)
async def bodies(
    system_id: SystemId, pool: asyncpg.Pool = Depends(get_readonly_pool),
) -> PlanBodiesV1:
    numeric_id = _numeric_system_id(system_id)
    schema, generation = await current_canonical_generation(pool)
    rows = await _bounded(pool.fetch(
        f"""SELECT body.body_pk,body.name,body.direct_parent_body_pk,
                   body_type.public_code AS body_type,body.is_main_star,body.is_landable,
                   body.radius_km,body.surface_gravity_g,body.surface_temperature_k,
                   body.surface_pressure_atm,
                   atmosphere.display_name AS atmosphere,
                   terraforming.display_name AS terraforming_state,
                   volcanism.display_name AS volcanism,body.distance_from_arrival_ls,
                   body.signals_complete,body.lifecycle_state,
                   body.is_tidally_locked,body.body_class,body.spectral_class,
                   body.source_updated_at
              FROM {schema}.bodies body
              LEFT JOIN v3_vocab.body_type body_type USING(body_type_id)
              LEFT JOIN v3_vocab.atmosphere_classification atmosphere
                     USING(atmosphere_classification_id)
              LEFT JOIN v3_vocab.terraforming_state terraforming USING(terraforming_state_id)
              LEFT JOIN v3_vocab.volcanism_type volcanism USING(volcanism_type_id)
             WHERE body.system_id64=$1 ORDER BY body.body_pk""",
        numeric_id,
    ))
    rows = [as_of_today(row) for row in rows]
    # Every ring and belt, for the bodies that have rings and for each body's
    # reserve (galaxy_body_facts).
    ring_rows = await _bounded(pool.fetch(
        f"""SELECT ring.body_pk,ring.kind,reserve_type.display_name AS reserve,
                   ring.lifecycle_state
              FROM {schema}.rings ring
              LEFT JOIN v3_vocab.reserve_type reserve_type USING(reserve_type_id)
             WHERE ring.system_id64=$1""",
        numeric_id,
    ))
    signal_rows = await _bounded(pool.fetch(
        f"""SELECT signal.body_pk,
                   COALESCE(SUM(signal.signal_count) FILTER
                       (WHERE signal_type.display_name='Geological'),0) AS geological_signals,
                   COALESCE(SUM(signal.signal_count) FILTER
                       (WHERE signal_type.display_name='Biological'),0) AS biological_signals
              FROM {schema}.body_signal_current signal
              JOIN {schema}.bodies body USING(body_pk)
              JOIN v3_vocab.signal_type signal_type USING(signal_type_id)
             WHERE body.system_id64=$1
               AND signal_type.display_name IN ('Geological','Biological')
             GROUP BY signal.body_pk""",
        numeric_id,
    ))
    belt_rows = await _bounded(pool.fetch(
        f"""SELECT ring.ring_pk,ring.name,ring.body_pk,
                   ring_type.display_name AS ring_type,
                   reserve_type.display_name AS reserve,
                   ring.mass_mt,ring.inner_radius_km,ring.outer_radius_km,
                   ring.lifecycle_state
              FROM {schema}.rings ring
              LEFT JOIN v3_vocab.ring_type ring_type USING(ring_type_id)
              LEFT JOIN v3_vocab.reserve_type reserve_type USING(reserve_type_id)
             WHERE ring.system_id64=$1 AND ring.kind='BELT'
             ORDER BY ring.ring_pk""",
        numeric_id,
    ))
    # The facts the planner needs, from the same rows (until 22 November 2026
    # they were read from Ratings V4's table, v3_derived.body_mechanics).
    mechanics_by_body = galaxy_body_facts(rows, ring_rows)
    topology = economy_topology(rows)
    reserve_level, economy_notes = aggregate_reserve_levels(rows, mechanics_by_body, belt_rows)
    active_kinds = {
        economy_kind(mechanics["body_class"], mechanics["spectral_class"])
        for row in rows
        if row["lifecycle_state"] == "ACTIVE"
        and (mechanics := mechanics_by_body.get(row["body_pk"])) is not None
    }
    ringed_bodies = {
        row["body_pk"] for row in ring_rows
        if row["kind"] == "RING" and row["lifecycle_state"] == "ACTIVE"
    }
    signals_by_body = {row["body_pk"]: row for row in signal_rows}
    result = []
    for row in rows:
        signal = signals_by_body.get(row["body_pk"])
        mechanics = mechanics_by_body.get(row["body_pk"])
        parent_id, binary_pair = topology.get(row["body_pk"], (None, None))
        result.append(PlanSystemBodyV1(
            body_id=str(row["body_pk"]),
            name=row["name"],
            direct_parent_body_id=(
                str(row["direct_parent_body_pk"])
                if row["direct_parent_body_pk"] is not None else None
            ),
            body_type=row["body_type"],
            is_main_star=row["is_main_star"],
            is_landable=row["is_landable"],
            radius_km=row["radius_km"],
            surface_gravity_g=row["surface_gravity_g"],
            surface_temperature_k=row["surface_temperature_k"],
            atmosphere=atmosphere_in_words(row),
            terraforming_state=row["terraforming_state"],
            volcanism=row["volcanism"],
            distance_from_arrival_ls=row["distance_from_arrival_ls"],
            has_rings=row["body_pk"] in ringed_bodies,
            geological_signals=signal["geological_signals"] if signal else 0,
            biological_signals=signal["biological_signals"] if signal else 0,
            signals_complete=row["signals_complete"],
            lifecycle_state=row["lifecycle_state"],
            economy_kind=(
                economy_kind(mechanics["body_class"], mechanics["spectral_class"])
                if mechanics is not None else None
            ),
            economy_parent_id=parent_id,
            in_binary_pair=binary_pair,
            tidally_locked=mechanics["tidally_locked"] if mechanics is not None else None,
            volcanism_present=mechanics["volcanism"] if mechanics is not None else None,
            terraformable=mechanics["terraformable"] if mechanics is not None else None,
            **asdict(predict_surface_slots(row, mechanics, signal)),
            body_class=own_class(row["body_class"], row["body_type"]),
            spectral_class=row["spectral_class"],
            source_updated_at=row["source_updated_at"].isoformat() if row["source_updated_at"] else None,
            landable_by_todays_rules=row["landable_by_todays_rules"],
        ))
    return PlanBodiesV1(
        generation_id=generation.generation_id,
        publication_sequence=generation.publication_sequence,
        # Echo the canonical decimal form, so "000123" and "123" answer alike.
        system_id64=str(numeric_id),
        # The facts come from this same galaxy generation.
        economy_facts_generation_id=generation.generation_id,
        reserve_level=reserve_level,
        has_black_hole="black_hole" in active_kinds,
        has_white_dwarf="white_dwarf" in active_kinds,
        has_neutron_star="neutron_star" in active_kinds,
        economy_notes=economy_notes,
        bodies=result,
        belts=[
            PlanSystemBeltV1(
                belt_id=str(row["ring_pk"]),
                name=row["name"],
                parent_body_id=str(row["body_pk"]),
                ring_type=row["ring_type"],
                reserve=row["reserve"],
                mass_mt=row["mass_mt"],
                inner_radius_km=true_kilometres(row["inner_radius_km"]),
                outer_radius_km=true_kilometres(row["outer_radius_km"]),
                lifecycle_state=row["lifecycle_state"],
            )
            for row in belt_rows
        ],
    )


#: The most the game shows for one economy of a port: 999%. Of 13,290 market
#: readings seven read exactly 999 and none read more.
GAME_SHOWS_AT_MOST = 9.99


def as_the_game_shows(strength: float) -> float:
    """An economy's strength as it is sent to a page: the engine's own figure,
    but no more than the game shows. Only for what is sent. The engine and the
    layout solver keep the whole figure, and the parts it is made of
    (``items``) are sent whole too, so they can add up to more."""
    return min(strength, GAME_SHOWS_AT_MOST)


def _port_economy(port: PortEconomy) -> PortEconomyV1:
    return PortEconomyV1(
        site_id=port.site_id,
        body_ref=port.body_ref,
        role=port.role,
        supports=port.supports,
        economies=[
            EconomyV1(
                name=economy.name,
                strength=as_the_game_shows(economy.strength),
                items=[
                    EconomyItemV1(**{
                        **asdict(item),
                        "modifiers": [
                            EconomyModifierV1(condition=condition, delta=delta)
                            for condition, delta in item.modifiers
                        ],
                        "source_site_ids": list(item.source_site_ids),
                        "rule_ids": list(item.rule_ids),
                    })
                    for item in economy.items
                ],
            )
            for economy in port.economies
        ],
    )


def _port_goods(sites: tuple[Site, ...], ports: tuple[PortEconomy, ...], first: str) -> list[PlanPortGoodsV1]:
    """What each of the engine's ports sells. ``sites``: those it counted.
    ``first``: the system's first port, whether it is counted or not."""
    places = {site.site_id: site.slot_kind for site in sites}
    closed = closed_markets(sites, ports, first)
    answer = []
    for port in ports:
        found = goods_of(port, places[port.site_id])
        perhaps = [PlanGoodChanceV1(symbol=symbol, chance=good.chance)
                   for symbol, good in found.goods.items() if good.word == "perhaps"]
        answer.append(PlanPortGoodsV1(
            site_id=port.site_id, market=port.site_id not in closed,
            deciding=list(found.deciding), level=list(found.level), lead=found.lead,
            sells=list(found.having("sells")),
            # The likeliest first; those a government decides last.
            perhaps=sorted(perhaps, key=lambda item: -1 if item.chance is None else item.chance, reverse=True),
            too_close=list(found.having("too_close")),
        ))
    return answer


def _goods(amounts: Mapping[str, int]) -> list[PlanCargoGoodV1]:
    """Most tonnes first; goods of the same tonnes by name."""
    names = good_names()
    return [
        PlanCargoGoodV1(symbol=symbol, name=names[symbol], tonnes=tonnes)
        for symbol, tonnes in sorted(amounts.items(), key=lambda item: (-item[1], names[item[0]]))
    ]


def _cargo(sites: tuple[Site, ...]) -> PlanCargoV1:
    found = plan_cargo(sites)
    first = found.first_port
    return PlanCargoV1(
        source=figures_source(),
        first_port=PlanCargoFirstPortV1(
            site_id=first.site_id, facility_id=first.facility_id, tonnes=first.cargo.tonnes,
            later_tonnes=first.later_tonnes, goods=_goods(first.cargo.goods),
        ) if first else None,
        tonnes=found.tonnes,
        goods=_goods(found.goods),
        sites=[
            PlanCargoSiteV1(site_id=site.site_id, facility_id=site.facility_id, tonnes=site.cargo.tonnes)
            for site in found.sites
        ],
    )


def engine_inputs(body: PlanRequestV1) -> tuple[Plan, tuple[EconomyBody, ...], EconomySystem]:
    """The plan a page sent, as the planner's engine takes it."""
    plan = Plan(
        system_id64=int(body.system_id64),
        bodies=tuple(Body(**item.model_dump(exclude={"economy"})) for item in body.bodies),
        sites=tuple(Site(**item.model_dump()) for item in body.sites),
    )
    bodies = tuple(
        # A belt's parent is its star, where its builds count.
        EconomyBody(item.body_ref, **item.economy.model_dump(),
                    counts_at=item.economy.parent_ref if item.is_belt else None)
        if item.economy is not None else EconomyBody(item.body_ref)
        for item in body.bodies
    )
    system = (
        EconomySystem(**body.system_economy.model_dump())
        if body.system_economy is not None else EconomySystem()
    )
    return plan, bodies, system


@router.post(
    "/evaluate",
    response_model=PlanEvaluationV1,
    operation_id="evaluateV3Plan",
    # A plan that is well-formed JSON but breaks a planner rule is a 400 with
    # PlanInvalidV1; FastAPI keeps 422 (HTTPValidationError) for malformed
    # bodies, so the OpenAPI contract describes both shapes accurately.
    responses={400: {"model": PlanInvalidV1}},
)
@limiter.limit("60/minute")
async def evaluate(request: Request, body: PlanRequestV1) -> PlanEvaluationV1 | JSONResponse:
    plan, economy_bodies, economy_system = engine_inputs(body)
    try:
        evaluation = evaluate_plan(plan)
    except PlanInvalid as exc:
        invalid = PlanInvalidV1(
            error="plan_invalid",
            issues=[PlanIssueV1(**asdict(issue)) for issue in exc.issues],
        )
        return JSONResponse(status_code=400, content=invalid.model_dump())

    try:
        economy_now = evaluate_economies(plan.sites, economy_bodies, economy_system, view="now")
        economy_after = evaluate_economies(
            plan.sites, economy_bodies, economy_system, view="after_plan",
        )
    except ValueError as exc:
        invalid = PlanInvalidV1(
            error="plan_invalid",
            issues=[PlanIssueV1(code="ECONOMY_INPUT", site_id=None, message=str(exc))],
        )
        return JSONResponse(status_code=400, content=invalid.model_dump())

    cited = {
        rule_id
        for item in (*evaluation.steps, *evaluation.plan_checks)
        for rule_id in item.rule_ids
    }
    cited.update(
        rule_id
        for port in (*economy_now.ports, *economy_after.ports)
        for economy in port.economies
        for item in economy.items
        for rule_id in item.rule_ids
    )
    return PlanEvaluationV1(
        rulebook_release=evaluation.rulebook_release,
        system_id64=body.system_id64,
        now=PlanTotalsV1(**asdict(evaluation.now)),
        after_plan=PlanTotalsV1(**asdict(evaluation.after_plan)),
        next_port_cost=PlanTotalsV1(**asdict(evaluation.next_port_cost)),
        next_port_cost_now=PlanTotalsV1(**asdict(evaluation.next_port_cost_now)),
        steps=[
            PlanStepV1(**{
                **asdict(step),
                "reasons": list(step.reasons),
                "rule_ids": list(step.rule_ids),
                "payers": list(step.payers),
            })
            for step in evaluation.steps
        ],
        plan_checks=[
            PlanCheckV1(code=check.code, message=check.message, rule_ids=list(check.rule_ids))
            for check in evaluation.plan_checks
        ],
        summary=PlanSummaryV1(**evaluation.summary),
        explanations={
            rule_id: PlanRuleExplanationV1(**explain_rule(rule_id))
            for rule_id in sorted(cited)
        },
        economies=PlanEconomiesV1(
            now=[_port_economy(port) for port in economy_now.ports],
            after_plan=[_port_economy(port) for port in economy_after.ports],
            notes=[
                EconomyNoteV1(**asdict(note))
                for note in dict.fromkeys((*economy_now.notes, *economy_after.notes))
            ],
        ),
        cargo=_cargo(plan.sites),
        stats=PlanSystemStatsV1(
            now=PlanStatsV1(**asdict(system_stats(plan.sites, "now"))),
            after_plan=PlanStatsV1(**asdict(system_stats(plan.sites, "after_plan"))),
        ),
        stats_weighted=PlanSystemStatsV1(
            now=PlanStatsV1(**asdict(weighted_system_stats(plan.sites, "now"))),
            after_plan=PlanStatsV1(**asdict(weighted_system_stats(plan.sites, "after_plan"))),
        ),
        goods=PlanGoodsV1(
            now=_port_goods(tuple(site for site in plan.sites if site.status == "complete"), economy_now.ports,
                            plan.sites[0].site_id),
            after_plan=_port_goods(tuple(site for site in plan.sites if site.status != "demolished"),
                                   economy_after.ports, plan.sites[0].site_id),
        ),
    )
