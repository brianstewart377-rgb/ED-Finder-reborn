"""The request and answer of ``POST /api/find/economy`` (``find_economy.py``)."""

from __future__ import annotations

from typing import Annotated, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from edfinder_api.cpe.economy import BodyKind
from edfinder_api.models import BodyFilters, CoordsModel
from edfinder_api.models_economy import EconomyName
from edfinder_api.find_limits import (
    RANKING_OFFSET_PLUS_LIMIT_MAX,
    RANKING_PAGE_LIMIT_MAX,
    RANKING_PAGE_LIMIT_MIN,
)


class EconomySearchRequest(BaseModel):
    # Where to look: near a point (reference_coords and radius_ly), or across
    # the whole band, in the ranked lists the nightly scoring writes.
    scope:            Literal['near', 'band']  = 'near'
    # One economy, or two for a pair, or none. With none: near a point, the
    # nearest systems first; across the band, the systems with the most
    # ground slots, then the most known bodies.
    economies:        list[EconomyName]        = Field(max_length=2)
    # For one economy: strongest (the default) or purest. A pair has one
    # order, and so has a search with no economy.
    order:            Optional[Literal['strongest', 'purest', 'pair', 'ground_slots', 'nearest']] = None
    # Near: the point to look around. Across the band: where distances are
    # given from, if anywhere.
    reference_coords: Optional[CoordsModel]    = None
    # Near only. How far from the point to look: above 0, at most 250 ly;
    # 100 where it is left out.
    radius_ly:        Optional[float]          = Field(default=None, gt=0, le=250)
    # Find's reach rule: within 250 ly of inhabited space (the default) or 500.
    reach_ly:         Literal[250, 500]        = 250
    body_filters:     Optional[BodyFilters]    = None
    # Only the systems a claim reaches today, and that nobody has taken.
    claimable:        bool                     = False
    size:             int                      = Field(
        default=50, ge=RANKING_PAGE_LIMIT_MIN, le=RANKING_PAGE_LIMIT_MAX
    )
    from_:            int                      = Field(default=0, ge=0, le=2_147_483_647, alias='from')
    # Give the count the whole time limit, rather than a short first wait.
    wait_for_count:   bool                     = False

    model_config = {'populate_by_name': True}

    @model_validator(mode='after')
    def _bounded_result_window(self) -> 'EconomySearchRequest':
        if self.from_ + self.size > RANKING_OFFSET_PLUS_LIMIT_MAX:
            raise ValueError(
                'from + size must be less than or equal to '
                f'{RANKING_OFFSET_PLUS_LIMIT_MAX}'
            )
        return self


class _BestBody(BaseModel):
    """The steps of the order that the system's best body was placed by, read
    back from its number (``find_numbers.py``). These three are in every
    order; each order adds its own."""
    model_config = ConfigDict(extra='forbid')

    # How many economies a port there would have beyond its top two.
    third_economies:    int
    # The build body's predicted ground slots.
    ground_slots:       int
    # For Extraction: the body has rings or a belt, so an asteroid base fits.
    asteroid_base_room: bool


class EconomyStrongestBody(_BestBody):
    """order = strongest."""
    # What the port starts with plus one facility on every ground slot; what
    # each facility adds; what the port starts with.
    ground_part:        float
    each_facility_adds: float
    port_starts_with:   float


class EconomyPurestBody(_BestBody):
    """order = purest."""
    # The port starts with the economy.
    port_starts_with_it: bool
    ground_part:         float
    each_facility_adds:  float


class EconomyPairBody(_BestBody):
    """order = pair. The weaker and the stronger of the two economies, the
    ground slots shared out between them; which economy is the weaker is not
    in the number."""
    weaker_ground_part:          float
    stronger_ground_part:        float
    weaker_each_facility_adds:   float
    stronger_each_facility_adds: float
    port_starts_with_both:       float


# -- the card (find_card.py) ------------------------------------------------------------


class CardModifier(BaseModel):
    """A bonus or penalty of the rulebook that applied (RB-0018), with the
    guide's page for it."""
    model_config = ConfigDict(extra='forbid')

    condition: str
    delta:     float
    pages:     list[int]


class CardItem(BaseModel):
    """One number as the planner's engine made it: its base, each bonus and
    penalty that applied, and the rules it cites."""
    model_config = ConfigDict(extra='forbid')

    value:     float
    base:      float
    modifiers: list[CardModifier]
    # Raised to the least a strong link can be (RB-0019).
    floored:   bool
    rule_ids:  list[str]


class CardWay(CardItem):
    """One way a facility at the body adds to the port: in orbit, on the
    ground, or as a small port nested in orbit beside a bigger one."""
    where:        Literal['orbital', 'surface', 'nested']
    # The best of the ways: what "each facility adds" quotes.
    best:         bool
    # The facilities that give this link, in the planner's catalogue; none
    # named for a nested port.
    facility_ids: list[str]


class CardReserveNumbers(BaseModel):
    model_config = ConfigDict(extra='forbid')

    each_facility_adds: float
    port_starts_with:   float
    ground_part:        float


class CardIfReserve(BaseModel):
    """The numbers with the worst reserves a system can have, and the best."""
    model_config = ConfigDict(extra='forbid')

    low:  CardReserveNumbers
    high: CardReserveNumbers


class CardNumbers(BaseModel):
    """One economy at the body."""
    model_config = ConfigDict(extra='forbid')

    economy:            EconomyName
    # The best of the ways below: a facility that is not a port, in orbit or
    # on the ground, or (Industrial and Refinery) a small port nested in orbit.
    each_facility_adds: float
    ways:               list[CardWay]
    # A colony port (Coriolis, Orbis and the like); 0 where the body does
    # not give the economy, and then port_start is None.
    port_starts_with:   float
    port_start:         Optional[CardItem] = None
    # What one facility on the ground adds; None where none can go.
    ground_adds:        Optional[float] = None
    # "Up to": what the port starts with, plus a facility on each of the
    # ground slots this economy is given (all of them, or its share of a pair).
    ground_part:        float
    ground_slots_used:  int
    # Only where the system's reserves are not known and bear on this economy.
    if_reserve:         Optional[CardIfReserve] = None


class CardMark(BaseModel):
    """The guide's colour (p. 72) for an economy sitting in third place or
    lower against one of the port's top two. None where the guide's table
    has none."""
    model_config = ConfigDict(extra='forbid')

    against: str
    colour:  Optional[Literal['green', 'yellow', 'orange', 'red']] = None


class CardOtherEconomy(CardItem):
    """Another economy a colony port at the body starts with."""
    economy: str
    # Where it would sit once the asked-for economies are built up. Second
    # does no harm. "second_or_lower": level with others at the top of the
    # rest, so one of them will sit second and the others lower; which is
    # not known.
    place:   Literal['second', 'second_or_lower', 'third_or_lower']
    # None for one sitting second. For "second_or_lower", they hold only if
    # it ends up lower than second.
    marks:   list[CardMark]


class CardBody(BaseModel):
    model_config = ConfigDict(extra='forbid')

    id:         str
    name:       str
    kind:       BodyKind
    body_class: Optional[str] = None
    is_main_star: Optional[bool] = None
    is_landable:  Optional[bool] = None
    # Today's rule and not its record, which says that it cannot be landed on
    # and is from before planets with thin air could be. And when it was last
    # scanned.
    landable_by_todays_rules: bool = False
    source_updated_at: Optional[str] = None
    radius_km:    Optional[float] = None
    gravity_g:    Optional[float] = None
    distance_from_arrival_ls: Optional[float] = None
    # Predicted, or as the member counted it where the answer goes by that.
    # None where no prediction could be made, or the body cannot be landed on.
    ground_slots:          Optional[int] = None
    # The rule gives no more than 7: show "7 or more".
    ground_slots_at_limit: bool
    # Rings or an asteroid belt: room for an asteroid base.
    has_rings:        bool
    # The galaxy file has signals for it. Without them, either it has none
    # or nobody has scanned it: the file does not say which.
    signals_recorded: bool


BuildWarning = Literal['orbit_drift_star', 'orbit_drift_pair', 'planetary_farm_port_bug']


class CardPopulation(BaseModel):
    """What a port of this kind at this kind of body grows to. None is sent
    since rulebook release edfinder.3: the page has the figures itself."""
    model_config = ConfigDict(extra='forbid')

    port:   str
    people: int


class CardSystemPage(BaseModel):
    """The body the system's own page names first, and what it has over the
    search's."""
    model_config = ConfigDict(extra='forbid')

    name:         str
    ground_slots: int
    ground_slots_at_limit: bool
    # "clean": no other economy at all; "cleaner": fewer of them.
    why: Literal['clean', 'cleaner', 'each_build', 'room', 'better_company', 'starts_with_it']


class CardPick(BaseModel):
    """One body, for one economy or for a pair."""
    model_config = ConfigDict(extra='forbid')

    economies:         list[EconomyName]
    body:              CardBody
    numbers:           list[CardNumbers]
    also_at_that_port: list[CardOtherEconomy]
    # How many economies the port would have beyond its top two.
    third_economies:   int
    population:        list[CardPopulation]
    # The guide's bugs that bear on the pick: orbital sites that can move out
    # of reach (at a white dwarf, neutron star or black hole; at one of a
    # pair of bodies); farm ports on the surface that produce nothing.
    warnings:          list[BuildWarning]
    # What is not known that these numbers depend on; counted as absent.
    # "signals": none are recorded for the body (see its signals_recorded).
    unknowns:          list[Literal['reserve', 'signals', 'volcanism', 'tidal_lock']]
    # With no economy asked for: this economy stands level with the one
    # shown before it.
    level_with_previous: Optional[bool] = None
    # Of a search for one economy: where the system's own page names another
    # body for it.
    system_page: Optional[CardSystemPage] = None


class CardOrbitalSlots(BaseModel):
    model_config = ConfigDict(extra='forbid')

    low:  int
    high: int


class CardRoom(BaseModel):
    model_config = ConfigDict(extra='forbid')

    bodies_known:    int
    # As the game counts the system's bodies, where that is recorded.
    bodies_total:    Optional[int] = None
    landable_bodies: int
    # Predicted, all the system's bodies together; "or more" where a body is
    # at the rule's limit of 7.
    ground_slots:          int
    ground_slots_at_limit: bool
    # An estimate for the whole system from its known bodies (find_room.py):
    # about 8 systems in 10 fall inside. None under orbital_min_bodies.
    orbital_slots:      Optional[CardOrbitalSlots] = None
    orbital_min_bodies: int
    # Bodies that can be landed on with no signals recorded.
    landable_without_signals_recorded: int


class EconomyCard(BaseModel):
    """What Find shows for one system, worked out again from the galaxy
    tables for the page that shows it."""
    model_config = ConfigDict(extra='forbid')

    # One for an economy or a pair; with no economy asked for, the system's
    # two strongest economies and any that stand level with the second,
    # each with its own body; for one system's own page, every economy a
    # body suits, strongest first. Empty where the system has no body that
    # suits, or no known bodies.
    picks:      list[CardPick]
    # Always empty: the economies level with the last shown are picks
    # themselves. Kept so that a page loaded before still reads the answer.
    also_level: list[EconomyName]
    room:       CardRoom
    # False where the galaxy tables, read now, do not give what the search's
    # row has: they changed since the nightly scoring last read the system,
    # or a new rulebook is being filled in. The system's place in the list
    # is then not up to date. (An answer is kept for an hour, so this can
    # outlast the scoring that puts it right by that long.)
    in_step:    bool


class RuleExplanation(BaseModel):
    """A rule of the rulebook, in words."""
    model_config = ConfigDict(extra='forbid')

    id:        str
    title:     str
    status:    str
    statement: str
    quote:     str
    # The first source's page of the guide, and every page its sources name.
    page:      Optional[int] = None
    pages:     list[int]


class EconomySearchRow(BaseModel):
    model_config = ConfigDict(extra='forbid')

    id64:      int
    id:        str
    name:      str
    coords:    CoordsModel
    # From the search's point. Across the band there may be no point.
    distance:  Optional[float] = None
    main_star: Optional[str] = None
    claim_status:          Optional[str] = None
    claim_station_seen_at: Optional[str] = None
    # The system's stars, planets and moons that are known: Find takes this
    # as its orbital room. Then the predicted ground slots of all its bodies.
    bodies_known:  int
    ground_slots:  int
    # Where the system stands in the asked order: higher is first. Systems
    # with the same number and the same bodies_known are level. None where
    # systems are listed nearest first.
    order_number:  Optional[int] = None
    # Across the band: the system's place in its ranked list, 1 for the best.
    place:         Optional[int] = None
    # Which of the three shapes it has goes with the answer's `order`. None
    # where no economy was asked for.
    best_body:     EconomyStrongestBody | EconomyPurestBody | EconomyPairBody | None = None
    # What put the system below the one before it, where the rules call
    # their best bodies equal; "level" where Find can tell no difference.
    # None where the rules put it lower, or it is the first.
    level_with_previous: Optional[Literal['ground_slots', 'asteroid_base', 'bodies_known', 'level']] = None
    # None on a page of more than 50 systems (cards are worked out for the
    # systems a page of the site shows), and for a system whose card could
    # not be worked out.
    card:          Optional[EconomyCard] = None
    # The search row's counts; the landable bodies as the facts row or the ranked
    # list has them, which is what the filter goes by (shared_contracts/landable.py).
    body_count:          Optional[int] = None
    station_count:       Optional[int] = None
    elw_count:           Optional[int] = None
    ww_count:            Optional[int] = None
    ammonia_count:       Optional[int] = None
    gas_giant_count:     Optional[int] = None
    landable_count:      Optional[int] = None
    terraformable_count: Optional[int] = None
    bio_signal_total:    Optional[int] = None
    geo_signal_total:    Optional[int] = None
    neutron_count:       Optional[int] = None
    black_hole_count:    Optional[int] = None
    white_dwarf_count:   Optional[int] = None
    hmc_count:           Optional[int] = None
    metal_rich_count:    Optional[int] = None
    rocky_count:         Optional[int] = None
    rocky_ice_count:     Optional[int] = None
    icy_count:           Optional[int] = None
    other_star_count:    Optional[int] = None
    ring_count:          Optional[int] = None
    walkable_count:      Optional[int] = None


class EconomyFactsState(BaseModel):
    """Which fill of the facts the answer was read from."""
    model_config = ConfigDict(extra='forbid')

    version:      str
    fill_id:      int
    finished_at:  str
    # The rows have been put in order of place on disk, so searches are quick.
    in_order_on_disk: bool
    # A later fill is under way (a new rulebook): rows of both stand side by side.
    updating:              bool
    updating_to:           Optional[str] = None
    updating_systems_done: Optional[int] = None


class EconomyListsState(BaseModel):
    """Across the band: which set of ranked lists the answer was read from."""
    model_config = ConfigDict(extra='forbid')

    version:    str
    build_id:   int
    written_at: str
    # How many places a list has at most, and how many this search's list
    # has. The search looked within those places and no further.
    depth:      int
    places:     int


class EconomyClaimableState(BaseModel):
    """Only what can be claimed now: how old that is."""
    model_config = ConfigDict(extra='forbid')

    worked_out_at: str


class EconomySearchResponse(BaseModel):
    model_config = ConfigDict(extra='forbid')

    results: list[EconomySearchRow]
    count:   int
    total:   int
    total_is_capped:  bool
    # False when the matches could not be counted in the time given; `total`
    # is then how many matches the page itself shows there to be.
    total_is_counted: bool
    query_ms: int
    source:   str
    scope:     Literal['near', 'band']
    economies: list[EconomyName]
    order:     Literal['strongest', 'purest', 'pair', 'ground_slots', 'nearest']
    # None across the band.
    radius_ly: Optional[float] = None
    reach_ly:  Literal[250, 500]
    facts:     EconomyFactsState
    # Across the band only.
    lists:     Optional[EconomyListsState] = None
    # Only where the search asked for what can be claimed now.
    claimable: Optional[EconomyClaimableState] = None
    # Each rule the cards cite, in words; and the guide's pages for what a
    # card says beside its numbers (find_card.GUIDE_PAGES).
    rules:       dict[str, RuleExplanation] = Field(default_factory=dict)
    guide_pages: dict[str, list[int]] = Field(default_factory=dict)


# One economy's order, or a pair's, as in a search.
SystemOrder = Literal['strongest', 'purest', 'pair']


class EconomySystemRequest(BaseModel):
    """One system's economies by the slots a member counted there in the game.
    Worked out and answered; kept nowhere."""
    model_config = ConfigDict(extra='forbid')

    economies:    list[EconomyName]      = Field(default_factory=list, max_length=2)
    order:        Optional[SystemOrder]  = None
    # Ground slots by the body's id, as the cards name it. As many as Plan
    # takes for one body, and more bodies than any system has.
    ground_slots: dict[
        Annotated[str, Field(pattern=r'^\d{1,20}$')], Annotated[int, Field(ge=0, le=64)],
    ] = Field(max_length=1000)


class BuildStart(BaseModel):
    model_config = ConfigDict(extra='forbid')

    economy: str
    value:   float


class BuildBody(BaseModel):
    """A body of the system, as far as choosing where to build goes."""
    model_config = ConfigDict(extra='forbid')

    id:         str
    name:       str
    kind:       BodyKind
    body_class: Optional[str] = None
    is_moon:    bool
    # Predicted, or the member's own count where the question has one; 0 where
    # nothing can stand on the ground.
    ground_slots:          int
    ground_slots_at_limit: bool
    # What a colony port there starts with, the strongest first.
    starts_with:   list[BuildStart]
    has_life:      bool


class BuildPlace(BaseModel):
    """One body for one economy."""
    model_config = ConfigDict(extra='forbid')

    body: str
    # The guide would send a player here; where it would not, the body is only
    # the best there is.
    good:  bool
    up_to: float
    # The rulebook's conditions that add to each build there, but for reserves.
    helped_by: list[str]
    warnings:  list[BuildWarning]


class BuildEconomy(BaseModel):
    model_config = ConfigDict(extra='forbid')

    economy: EconomyName
    # Every body with ground to build it on, the one to take first
    # (``where_to_build.py``); where there is no ground, those with an orbit.
    places:   list[BuildPlace]
    # The guide's own first choice with nothing on the ground: a star for
    # Military, an ammonia world for High Tech.
    in_orbit: Optional[str] = None
    # What goes on each of the ground slots, in the planner's catalogue.
    facility: Optional[str] = None


class WhereToBuild(BaseModel):
    model_config = ConfigDict(extra='forbid')

    bodies:    list[BuildBody]
    # What the system is best for first.
    economies: list[BuildEconomy]
    # The first place of each in full, for how its numbers are made up.
    picks:     list[CardPick]


class EconomySystemResponse(BaseModel):
    """One system, for its own page (Inspect) and for Compare: every economy
    a body of it suits, strongest first, each with its best body and its
    numbers (``find_card.system_card``)."""
    model_config = ConfigDict(extra='forbid')

    id64: int
    id:   str
    # Its picks have level_with_previous set; in_step compares the galaxy
    # tables, read now, with the system's row of Find's facts.
    card: EconomyCard
    # Where to build each economy: another order than the card's, which goes by
    # the biggest number.
    where_to_build: WhereToBuild
    # Find's own card of the system for the economies and the order asked for:
    # what a search for them shows. None where nothing was asked for.
    asked:    Optional[EconomyCard] = None
    facts:    EconomyFactsState
    query_ms: int
    # Each rule the card cites, in words; and the guide's pages for what a
    # card says beside its numbers.
    rules:       dict[str, RuleExplanation] = Field(default_factory=dict)
    guide_pages: dict[str, list[int]] = Field(default_factory=dict)
