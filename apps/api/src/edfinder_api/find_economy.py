"""Find: systems in order for one economy or for a pair, near a point or
across the whole band.

Ratings rebuild ("Ratings rebuild — design"), build steps 5 and 6.

A search names one economy, with the order Strongest or Purest, or two
economies together, or none. It has one of two scopes.

**Near a point** (``scope`` "near", the default): a point with a radius. It reads
``v3_state.economy_facts`` (migrations 031 to 033), which the nightly
scoring keeps (``apps/importer/src/spansh_delta/economy_facts.py``): each
system's row has one number for where its best body stands in each order
(``find_numbers.py``), how many of its bodies are known, where it is, and
the counts Find's body filters use.

The order of the systems is the design's:

  1. the number, highest first: the order of the systems' best bodies, as
     ``cpe/body_facts.py`` gives it;
  2. more known bodies first, which stands for the system's orbital room
     (decision 10);
  3. systems still level are level; the nearer is listed first.

With no economy named, the systems near the point are listed nearest first,
whatever their bodies.

How it is read:

  * The systems come from the facts table alone, by the 32 ly cells the
    search's sphere touches (``find_cells.py``). The body-count filters are
    applied there too, to the counts on the facts row itself (migration 033),
    so a filter costs no look-up however few systems pass it. What is left
    is sorted.
  * Find's other rules are then applied to the sorted systems one by one,
    until the page is full: the fake systems, the claim rule, the reach rule,
    and that the system has a search row to show. So a page costs a few
    hundred look-ups, not one for every system in the sphere.
  * The count walks the same systems to the 1,001st match, within a time
    budget (``find_count.count_within``).

**Across the band** (``scope`` "band"): no point at all; the best systems
anywhere within reach of inhabited space. The band holds about 41 million
systems, too many to sort for one search, so the nightly scoring writes the
best of them down in order (``v3_state.economy_top``, migration 033;
``apps/importer/src/spansh_delta/economy_top.py``): one list for each economy
by Strongest, one for each by Purest, one for each pair, and one for no
economy at all (most ground slots first, then most known bodies). A search
reads its list from the first place down and applies the same rules to each
system as it comes to it; the body filters are on the list's own rows.

A list has a depth (20,000 places). A search across the band looks within
it and no further, and its answer says how deep the list is, so that a page
can say "6 of the best 20,000 for Refinery" and not "6 in the galaxy".

**Only what can be claimed now** (``claimable``): near a point, one more rule:
a place that sells claims is within a claim's reach (``can_claim``; the nightly
work keeps those places, migration 054), and nothing known stops a claim there:
no Guardian or Other signal, no Thargoid signal seen since players could first
claim, and none of the game's own old bases, abandoned settlements or
generation ships (``can_claim.no_special_signals_sql``). A Human signal hides
nothing: it is mostly a fleet carrier that was parked there. Across the band the nightly
scoring keeps each list a second time, of only the systems in reach that
nobody has taken, so that a search finds the best of those and not the few of
them among the best of all. The answer says when that was worked out. A system
that somebody has started on since is left out as well, near a point and across
the band: the live feed has it at once (``feed_news``), and the line on a result
goes by the same.

Nothing here guesses: a system whose row has 0 for the asked order has no
body that suits it, and is left out.

**The cards** (step 6). The rows above say where a system stands, not why.
For the systems of the page it answers, and only those, a search reads
their bodies from the galaxy tables and works each one's card out again by
the planner's own code (``find_card.py``): the body to build on, the two
numbers for each economy with the rules behind them, the port's other
economies, the room, and what is not known. Each result also says what put
it below the one before it, where the rules call their best bodies equal.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
import math
import time
from typing import Any, Final

import asyncpg
from fastapi import HTTPException

from edfinder_api import can_claim, feed_news, find_card, find_cells
from edfinder_api.config import log
from edfinder_api.claim_rule import apply_claim_notes, claim_notes, not_claimed_sql
from edfinder_api.cpe.body_facts import ECONOMIES, PAIRS
from edfinder_api.cpu_work import CpuWorkBusy, run_cpu_bound
from edfinder_api.fake_systems import not_fake_sql
from edfinder_api.find_count import _bounded_v3_total, count_within, total_from_short_page
from edfinder_api.find_inputs import (
    BODIES_SQL,
    RINGS_SQL,
    SIGNALS_SQL,
    SystemRows,
    gather,
    known_bodies,
    planner_inputs,
    with_counts,
)
from edfinder_api.find_numbers import list_no as list_number
from edfinder_api.find_numbers import (
    CLAIMABLE_LISTS_FROM,
    COUNT_COLUMNS,
    LAYOUT,
    LIST_NO_ECONOMY,
    VERSION,
    layout_of,
    read_pair,
    read_purest,
    read_strongest,
    room_part,
    rules_part,
)
from edfinder_api.find_generation import CURRENT_GENERATION_PIN
from edfinder_api.find_limits import (
    BODY_COUNT_COLUMNS,
    LOCAL_SEARCH_RESULT_CAP,
    RANKING_PAGE_LIMIT_MAX,
    body_filter_bounds,
)
from edfinder_api.reach_rule import DEFAULT_REACH_LY, checked_reach, in_reach_sql
from edfinder_api.v3_schema import current_generation_schema
from edfinder_api.where_to_build import where_to_build

FACTS = "v3_state.economy_facts"
FILLS = "v3_state.economy_facts_fill"
LISTS = "v3_state.economy_top"
LIST_BUILDS = "v3_state.economy_top_build"
SCOPE_NEAR = "near"
SCOPE_BAND = "band"
# The widest search near a point. Wider than this, the systems to sort are in
# the millions.
RADIUS_MAX_LY = 250.0
RADIUS_DEFAULT_LY = 100.0
ORDER_STRONGEST = "strongest"
ORDER_PUREST = "purest"
ORDER_PAIR = "pair"
# Across the band with no economy named: most ground slots, then most bodies.
ORDER_GROUND_SLOTS = "ground_slots"
# Near a point with no economy named: the nearest first.
ORDER_NEAREST = "nearest"
ONE_ECONOMY_ORDERS = (ORDER_STRONGEST, ORDER_PUREST)
# The orders whose numbers hold the steps of a best body.
_BODY_ORDERS = (ORDER_STRONGEST, ORDER_PUREST, ORDER_PAIR)
DEFAULT_PAGE_SIZE = 50
# Cards are worked out for the systems a page shows. A bigger page than any
# page of the site asks for is answered without them.
CARDS_PAGE_MAX = 50
_READERS = {ORDER_STRONGEST: read_strongest, ORDER_PUREST: read_purest, ORDER_PAIR: read_pair}
# The search row's columns a result carries, beside its name and main star.
_COUNTS = ("body_count", "station_count", *BODY_COUNT_COLUMNS)


@dataclass(frozen=True)
class EconomySearch:
    """A checked request."""

    scope: str
    economies: tuple[str, ...]
    order: str
    # The facts column the order's numbers are in, and which of them (from 1);
    # and the ranked list across the band that is in that order.
    column: str
    index: int
    list_no: int
    # Near a point: the point and how far from it. Across the band a point is
    # only what distances are given from, and there may be none.
    centre: tuple[float, float, float] | None
    radius_ly: float | None
    reach_ly: int
    bounds: dict[str, int]
    size: int
    offset: int
    # Only the systems that can be claimed now; and the galaxy's own tables,
    # which that rule reads the signals from (filled in before it is asked).
    claimable: bool = False
    schema: str = ""
    # Whether the live feed's sightings are kept here, which say what has been
    # taken since the nightly work (filled in before it is asked).
    news: bool = False


def _refuse(detail: str) -> HTTPException:
    return HTTPException(422, detail)


def named_in_order(economies: Sequence[str], order: str | None) -> tuple[tuple[str, ...], str]:
    """One economy or a pair, as a search has them: a pair in the order of
    ``ECONOMIES``, with the one order it has; one economy by Strongest unless
    Purest is asked for. 422 for anything else."""
    for economy in economies:
        if economy not in ECONOMIES:
            raise _refuse(f"Unknown economy {economy!r}. Valid values: {list(ECONOMIES)}")
    if len(economies) == 1:
        order = ORDER_STRONGEST if order is None else order
        if order not in ONE_ECONOMY_ORDERS:
            raise _refuse(f"order must be one of {list(ONE_ECONOMY_ORDERS)} for one economy.")
        return (economies[0],), order
    if len(economies) != 2 or economies[0] == economies[1]:
        raise _refuse("A pair is two different economies.")
    if order not in (None, ORDER_PAIR):
        raise _refuse("order is for one economy; a pair has one order.")
    return tuple(sorted(economies, key=ECONOMIES.index)), ORDER_PAIR


def prepare(body: dict[str, Any]) -> EconomySearch:
    """Check a request without touching the database; 422 for one that cannot
    be answered."""
    scope = body.get("scope", SCOPE_NEAR)
    if scope not in (SCOPE_NEAR, SCOPE_BAND):
        raise _refuse(f"scope must be {SCOPE_NEAR!r} or {SCOPE_BAND!r}.")
    economies = body.get("economies")
    if not isinstance(economies, (list, tuple)) or len(economies) > 2:
        raise _refuse("economies must name one economy, two for a pair, or none.")
    order = body.get("order")
    if not economies and scope == SCOPE_NEAR:
        if order not in (None, ORDER_NEAREST):
            raise _refuse("order is for one economy; with none, the systems near a point are "
                          "listed nearest first.")
        # No column of numbers: a system's place is its distance.
        named, order, column, index, list_no = (), ORDER_NEAREST, "", 0, 0
    elif not economies:
        if order not in (None, ORDER_GROUND_SLOTS):
            raise _refuse("order is for one economy; with none, systems are in order of their ground slots.")
        named, order, column, index, list_no = (), ORDER_GROUND_SLOTS, "ground_slots", 0, LIST_NO_ECONOMY
    else:
        named, order = named_in_order(economies, order)
        column, index = (("pairs", PAIRS.index(named) + 1) if order == ORDER_PAIR
                         else (order, ECONOMIES.index(named[0]) + 1))
        list_no = list_number(column, index)

    coords = body.get("reference_coords")
    centre: tuple[float, ...] | None = None
    if coords is not None or scope == SCOPE_NEAR:
        try:
            centre = tuple(float((coords or {})[axis]) for axis in ("x", "y", "z"))
        except (KeyError, TypeError, ValueError) as error:
            raise _refuse("reference_coords must include x, y and z.") from error
        try:
            # Refuses a centre that is not a finite point of the galaxy.
            find_cells.cell_of(*centre)
        except (TypeError, ValueError) as error:
            raise _refuse("reference_coords must be finite numbers within the galaxy.") from error
    radius = body.get("radius_ly")
    if scope == SCOPE_BAND:
        if radius is not None:
            raise _refuse("radius_ly is for a search near a point; a search across the band has none.")
    else:
        try:
            radius = float(RADIUS_DEFAULT_LY if radius is None else radius)
        except (TypeError, ValueError) as error:
            raise _refuse("radius_ly must be a number.") from error
        if not math.isfinite(radius) or not 0 < radius <= RADIUS_MAX_LY:
            raise _refuse(f"radius_ly must be above 0 and at most {RADIUS_MAX_LY:g}.")

    try:
        reach_ly = checked_reach(body.get("reach_ly", DEFAULT_REACH_LY))
    except ValueError as error:
        raise _refuse(str(error)) from error
    bounds = body_filter_bounds(body.get("body_filters"))

    size, offset = body.get("size", DEFAULT_PAGE_SIZE), body.get("from", 0)
    for name, value in (("size", size), ("from", offset)):
        if isinstance(value, bool) or not isinstance(value, int):
            raise _refuse(f"{name} must be a whole number.")
    if not 1 <= size <= RANKING_PAGE_LIMIT_MAX:
        raise _refuse(f"size must be from 1 to {RANKING_PAGE_LIMIT_MAX}.")
    if offset < 0 or offset + size > LOCAL_SEARCH_RESULT_CAP:
        raise _refuse(f"from must be 0 or more, and from + size at most {LOCAL_SEARCH_RESULT_CAP}.")
    claimable = body.get("claimable", False)
    if not isinstance(claimable, bool):
        raise _refuse("claimable must be true or false.")
    if claimable and scope == SCOPE_BAND:
        list_no += CLAIMABLE_LISTS_FROM
    return EconomySearch(scope=scope, economies=named, order=order, column=column, index=index,
                         claimable=claimable,
                         list_no=list_no, centre=centre,  # type: ignore[arg-type]
                         radius_ly=radius, reach_ly=reach_ly, bounds=bounds, size=size, offset=offset)


# -- the statements -----------------------------------------------------------------


class _Params:
    def __init__(self) -> None:
        self.values: list[Any] = []

    def add(self, value: Any) -> str:
        self.values.append(value)
        return f"${len(self.values)}"


def _in_sphere(search: EconomySearch, params: _Params) -> tuple[list[str], str]:
    """The conditions that pick the sphere's systems out of the facts table,
    and the expression for a system's distance from the centre."""
    cells = params.add(find_cells.cells_within(*search.centre, search.radius_ly))
    x, y, z = (params.add(value) for value in search.centre)
    squared = f"(f.x_ly - {x}) ^ 2 + (f.y_ly - {y}) ^ 2 + (f.z_ly - {z}) ^ 2"
    reach = params.add(search.radius_ly * search.radius_ly)
    where = [f"f.cell = ANY({cells}::bigint[])", f"{squared} <= {reach}"]
    if search.order != ORDER_NEAREST:
        # No body suits the asked order: left out.
        where.append(f"{_number_sql(search)} > 0")
    return where + count_filters(search.bounds, params, "f."), f"sqrt({squared})"


def _number_sql(search: EconomySearch) -> str:
    """A facts row's number for the asked order; none where systems are
    listed nearest first."""
    if search.order == ORDER_NEAREST:
        return "NULL::bigint"
    return f"f.{search.column}[{int(search.index)}]"


# The largest whole number PostgreSQL's bigint holds.
_BIGGEST: Final = (1 << 63) - 1


def count_filters(bounds: dict[str, int], params: _Params, prefix: str) -> list[str]:
    """The body-count filters as conditions on a row that carries the counts
    (the facts table's, or a ranked list's). A row without counts, of a system
    that has no search row, passes none of them."""
    conditions = []
    for key, value in bounds.items():
        column, operator = key[:-4], {"_min": ">=", "_max": "<="}[key[-4:]]
        if column not in COUNT_COLUMNS:
            raise ValueError(f"not a body-count column: {column!r}")
        # The columns are two bytes wide and a request may ask for any whole
        # number. Compared as eight-byte numbers, "at least 40,000" finds
        # nothing and "at most 40,000" everything, instead of failing.
        asked = max(-_BIGGEST - 1, min(int(value), _BIGGEST))
        conditions.append(f"{prefix}{column} {operator} {params.add(asked)}::bigint")
    return conditions


def _rules(search: EconomySearch, params: _Params, row: str) -> list[str]:
    """Find's rules for one system that are not on its facts row: it is real,
    it can still be claimed, it is in reach, and it has a search row to show.
    Each is a look-up by the system's id, but for the places that sell claims,
    which are looked up by where it is. ``row`` is the row's name in the
    statement, with its dot."""
    system_id_sql = f"{row}system_id64"
    # Cheapest first: the page applies them to a system in this order, and
    # stops at the first one that fails.
    near = search.claimable and search.scope == SCOPE_NEAR
    return [
        not_fake_sql(system_id_sql),
        *([can_claim.in_reach_of_a_seller_sql(row)] if near else []),
        not_claimed_sql(system_id_sql),
        in_reach_sql(system_id_sql, search.reach_ly),
        "EXISTS (SELECT 1 FROM v3_app.system_search s "
        f"WHERE s.derived_generation_id = {CURRENT_GENERATION_PIN} "
        f"AND s.system_id64 = {system_id_sql})",
        *([can_claim.no_special_signals_sql(search.schema, system_id_sql)] if search.claimable else []),
    ]


def _news_rules(search: EconomySearch, row: str) -> list[str]:
    """The last rule of "Only what can be claimed now": nobody has started on
    the system since the nightly work, as far as the live feed knows. Asked
    after all the others, so only of a system that would be shown."""
    return [feed_news.not_taken_sql(f"{row}system_id64")] if search.claimable and search.news else []


ORDER_SQL = "{0}number DESC, {0}bodies_known DESC, {0}distance ASC, {0}system_id64 ASC"
NEAREST_SQL = "{0}distance ASC, {0}system_id64 ASC"


def _order_sql(search: EconomySearch) -> str:
    return NEAREST_SQL if search.order == ORDER_NEAREST else ORDER_SQL


def page_query(search: EconomySearch) -> tuple[str, list[Any]]:
    """One page, in order.

    Three levels, each kept apart from the next by ``OFFSET 0``, which
    PostgreSQL does not look through:

      * innermost (``c``), the sphere's systems from the facts table, sorted;
      * around it (``k``), whether each sorted system passes Find's rules,
        as one true-or-false column. Written as a column, a rule is always
        looked up for one system at a time, as that system is reached;
        written as a condition, PostgreSQL may instead join every system in
        the sphere to the rules' tables and sort again afterwards;
      * outermost, the systems that pass, until the page is full.

    Each level names the order, which is how PostgreSQL knows that the
    systems reaching it are already in that order and does not sort again.
    """
    params = _Params()
    conditions, distance = _in_sphere(search, params)
    where = "\n          AND ".join(conditions)
    rules = "\n               AND ".join([*_rules(search, params, "c."), *_news_rules(search, "c.")])
    limit, offset = params.add(search.size), params.add(search.offset)
    order = _order_sql(search)
    return (
        "SELECT k.system_id64, k.number, k.bodies_known, k.ground_slots, k.landable_count,\n"
        "       k.x_ly, k.y_ly, k.z_ly, k.distance\n"
        "FROM (\n"
        "    SELECT c.system_id64, c.number, c.bodies_known, c.ground_slots, c.landable_count,\n"
        "           c.x_ly, c.y_ly, c.z_ly, c.distance,\n"
        f"           (   {rules}) AS kept\n"
        "    FROM (\n"
        f"        SELECT f.system_id64, {_number_sql(search)} AS number,\n"
        "               f.bodies_known, f.ground_slots, f.landable_count, f.x_ly, f.y_ly, f.z_ly,\n"
        f"               {distance} AS distance\n"
        f"        FROM {FACTS} f\n"
        f"        WHERE {where}\n"
        f"        ORDER BY {order.format('')}\n"
        "        OFFSET 0\n"
        "    ) c\n"
        f"    ORDER BY {order.format('c.')}\n"
        "    OFFSET 0\n"
        ") k\n"
        "WHERE k.kept\n"
        f"ORDER BY {order.format('k.')}\n"
        f"LIMIT {limit} OFFSET {offset}"
    ), params.values


def _count_sql(search: EconomySearch, table: str, row: str, conditions: str, cap: int) -> str:
    """How many rows of a table meet the conditions, counted to one past
    ``cap``. The live feed is asked only of the ones that do: ``OFFSET 0``
    keeps PostgreSQL from asking it of every system first."""
    news = _news_rules(search, "c.")
    if news:
        table, row, conditions = (
            f"(\n        SELECT {row}.system_id64 FROM {table} {row}\n"
            f"        WHERE {conditions}\n"
            "        OFFSET 0\n    )", "c", news[0])
    return (
        "SELECT count(*) FROM (\n"
        "    SELECT 1\n"
        f"    FROM {table} {row}\n"
        f"    WHERE {conditions}\n"
        f"    LIMIT {int(cap) + 1}\n"
        ") counted"
    )


def count_query(search: EconomySearch, cap: int = LOCAL_SEARCH_RESULT_CAP) -> tuple[str, list[Any]]:
    """How many systems match, counted to one past ``cap``."""
    params = _Params()
    conditions, _ = _in_sphere(search, params)
    where = "\n      AND ".join([*conditions, *_rules(search, params, "f.")])
    return _count_sql(search, FACTS, "f", where, cap), params.values


def _in_list(search: EconomySearch, params: _Params, build_id: int, depth: int) -> list[str]:
    """The conditions that pick a search's list out of the ranked lists: the
    set searches read, the list, and no deeper than the set says it goes. The
    body filters are on the list's own rows."""
    where = [f"t.build_id = {params.add(int(build_id))}", f"t.list_no = {params.add(int(search.list_no))}",
             f"t.place <= {params.add(int(depth))}"]
    return where + count_filters(search.bounds, params, "t.")


def band_page_query(search: EconomySearch, build_id: int, depth: int) -> tuple[str, list[Any]]:
    """One page across the band: the search's list from its first place down.

    The same three levels as ``page_query``, for the same reason: the list's
    rows in place order; whether each passes Find's rules, looked up one
    system at a time as it is reached; the ones that pass, until the page is
    full. The list is already in order, so nothing is sorted but, at most,
    one list's rows.
    """
    params = _Params()
    where = "\n          AND ".join(_in_list(search, params, build_id, depth))
    rules = "\n               AND ".join([*_rules(search, params, "c."), *_news_rules(search, "c.")])
    limit, offset = params.add(search.size), params.add(search.offset)
    return (
        "SELECT k.system_id64, k.number, k.bodies_known, k.ground_slots, k.landable_count, k.place\n"
        "FROM (\n"
        "    SELECT c.system_id64, c.number, c.bodies_known, c.ground_slots, c.landable_count, c.place,\n"
        f"           (   {rules}) AS kept\n"
        "    FROM (\n"
        "        SELECT t.system_id64, t.number, t.bodies_known, t.ground_slots, t.landable_count, t.place\n"
        f"        FROM {LISTS} t\n"
        f"        WHERE {where}\n"
        "        ORDER BY t.place\n"
        "        OFFSET 0\n"
        "    ) c\n"
        "    ORDER BY c.place\n"
        "    OFFSET 0\n"
        ") k\n"
        "WHERE k.kept\n"
        "ORDER BY k.place\n"
        f"LIMIT {limit} OFFSET {offset}"
    ), params.values


def band_count_query(search: EconomySearch, build_id: int, depth: int,
                     cap: int = LOCAL_SEARCH_RESULT_CAP) -> tuple[str, list[Any]]:
    """How many systems of the list match, counted to one past ``cap``."""
    params = _Params()
    where = "\n      AND ".join([*_in_list(search, params, build_id, depth), *_rules(search, params, "t.")])
    return _count_sql(search, LISTS, "t", where, cap), params.values


DETAILS_SQL = (
    "SELECT s.system_id64, s.name, s.main_star_class, s.x_ly, s.y_ly, s.z_ly, "
    + ", ".join(f"s.{column}" for column in _COUNTS)
    + " FROM v3_app.system_search s "
    f"WHERE s.derived_generation_id = {CURRENT_GENERATION_PIN} "
    "AND s.system_id64 = ANY($1::bigint[])"
)
# The game's own count of each system's bodies, where the galaxy file gives it.
TOTALS_SQL = "SELECT id64, source_body_count FROM {schema}.systems WHERE id64 = ANY({ids}::bigint[])"


# -- the cards ------------------------------------------------------------------------


async def galaxy_rows(
    connection: asyncpg.Connection, system_ids: list[int],
) -> tuple[dict[int, SystemRows], dict[int, int | None]]:
    """These systems as the galaxy tables have them: their bodies, rings and
    signals (as the nightly scoring reads them, ``find_inputs.py``), and the
    game's count of each one's bodies."""
    schema = await current_generation_schema(connection)  # type: ignore[arg-type]
    if schema is None:
        raise HTTPException(503, "The galaxy tables are not published in this database yet.")

    def statement(text: str) -> str:
        return text.format(schema=schema, ids="$1")

    bodies = await connection.fetch(statement(BODIES_SQL), system_ids)
    rings = await connection.fetch(statement(RINGS_SQL), system_ids)
    signals = await connection.fetch(statement(SIGNALS_SQL), system_ids)
    totals = await connection.fetch(statement(TOTALS_SQL), system_ids)
    return (gather(system_ids, bodies, rings, signals),
            {row["id64"]: row["source_body_count"] for row in totals})


def cards_for(search: EconomySearch, rows: list[Any], galaxy: dict[int, SystemRows],
              totals: dict[int, int | None]) -> dict[int, dict[str, Any] | None]:
    """Each system's card, by the planner's own code. Work for a processor,
    not the database: it is run off the event loop.

    One odd system must not take the page with it (the nightly scoring
    guards each system the same way): a card that cannot be worked out is
    None, and the log says which system and why.
    """
    cards: dict[int, dict[str, Any] | None] = {}
    for row in rows:
        system_id64 = row["system_id64"]
        try:
            cards[system_id64] = find_card.build_card(
                search.economies, search.order, galaxy[system_id64],
                stored_number=None if row["number"] is None else int(row["number"]),
                stored_bodies_known=int(row["bodies_known"]),
                stored_ground_slots=int(row["ground_slots"]),
                bodies_total=totals.get(system_id64))
        except (ArithmeticError, LookupError, TypeError, ValueError) as error:
            log.warning("find_economy: no card for system %s: %s: %s",
                        system_id64, type(error).__name__, error)
            cards[system_id64] = None
    return cards


def level_with_previous(search: EconomySearch, row: Any, previous: Any) -> str | None:
    """What put a system below the one before it in the list, where the rules
    call their best bodies equal: fewer ground slots on the build body, no
    rings or belt for an asteroid base, or fewer known bodies. "level" where
    Find can tell no difference at all. None where the rules themselves put
    it lower, where there is no system before it, or where the order is not
    one of best bodies."""
    if previous is None or search.order not in _BODY_ORDERS:
        return None
    above, here = int(previous["number"]), int(row["number"])
    if rules_part(above) != rules_part(here):
        return None
    (slots_above, rings_above), (slots_here, rings_here) = room_part(above), room_part(here)
    if slots_above != slots_here:
        return "ground_slots"
    if rings_above != rings_here:
        return "asteroid_base"
    if int(previous["bodies_known"]) != int(row["bodies_known"]):
        return "bodies_known"
    return "level"


# -- whether the facts can be read ----------------------------------------------------

LATEST_FILLS_SQL = (
    f"SELECT fill_id, version, started_at, finished_at, systems, tidied_at FROM {FILLS} "
    "ORDER BY fill_id DESC LIMIT 20"
)
IN_REACH_SQL = "SELECT systems FROM v3_state.reach_log ORDER BY reach_id DESC LIMIT 1"


async def facts_state(connection: asyncpg.Connection) -> dict[str, Any]:
    """Which fill of the facts this build can read, or 503 where there is none.

    A fill is for one version: the rulebook's release, and the layout of the
    numbers (``find_numbers.VERSION``). The numbers can be read once a fill
    of this build's layout has finished. While a later fill is under way (a
    new rulebook, a week on the Pi), rows of both rulebooks stand side by
    side: the answer is still given, and says so (``updating``).
    """
    try:
        fills = await connection.fetch(LATEST_FILLS_SQL)
    except (asyncpg.exceptions.UndefinedTableError, asyncpg.exceptions.UndefinedColumnError,
            asyncpg.exceptions.InvalidSchemaNameError) as error:
        raise HTTPException(503, "Find's facts for each system are not kept in this database yet.") from error
    if not fills:
        raise HTTPException(503, "Find's facts for each system have not been worked out yet: "
                                 "the first fill has not started.")
    latest = fills[0]
    finished = next((fill for fill in fills
                     if fill["finished_at"] is not None and layout_of(fill["version"]) == LAYOUT), None)
    if finished is None:
        if layout_of(latest["version"]) == LAYOUT and latest["finished_at"] is None:
            try:
                in_reach = await connection.fetchval(IN_REACH_SQL)
            except asyncpg.PostgresError:
                in_reach = None
            of = f" of {in_reach:,}" if in_reach else ""
            raise HTTPException(
                503, "Find's facts for each system are still being worked out: "
                     f"{latest['systems']:,}{of} systems done so far.")
        raise HTTPException(503, "Find's facts for each system were worked out for another build "
                                 "of ED-Finder; the next nightly run starts them again.")
    updating = latest["fill_id"] != finished["fill_id"] or finished["version"] != VERSION
    return {
        "version": finished["version"],
        "fill_id": int(finished["fill_id"]),
        "finished_at": finished["finished_at"].isoformat(),
        "in_order_on_disk": finished["tidied_at"] is not None,
        "updating": updating,
        "updating_to": (latest["version"] if latest["fill_id"] != finished["fill_id"] else VERSION)
        if updating else None,
        "updating_systems_done": int(latest["systems"])
        if updating and latest["fill_id"] != finished["fill_id"] else None,
    }


CURRENT_LISTS_SQL = (
    f"SELECT build_id, version, depth, finished_at FROM {LIST_BUILDS} WHERE is_current"
)
# When the places that sell claims were last worked out, with the lists of what
# can be claimed from them (migration 054). NULL: they are not made yet.
CLAIMABLE_SQL = f"SELECT claimable_at FROM {LIST_BUILDS} WHERE is_current"
NO_CLAIMABLE = ("What can be claimed now is not worked out yet: the nightly work does it. "
                "Switch it off to see every system.")


async def claimable_state(connection: asyncpg.Connection) -> dict[str, Any]:
    """How old what is known of the places that sell claims is; or 503 where
    the nightly work has not worked it out yet."""
    try:
        found = await connection.fetchval(CLAIMABLE_SQL)
    except (asyncpg.exceptions.UndefinedTableError, asyncpg.exceptions.UndefinedColumnError,
            asyncpg.exceptions.InvalidSchemaNameError) as error:
        raise HTTPException(503, NO_CLAIMABLE) from error
    if found is None:
        raise HTTPException(503, NO_CLAIMABLE)
    return {"worked_out_at": found.isoformat()}


LIST_PLACES_SQL = f"SELECT max(place) FROM {LISTS} WHERE build_id = $1 AND list_no = $2"


async def lists_state(connection: asyncpg.Connection, list_no: int) -> dict[str, Any]:
    """The set of ranked lists searches read, and how long this search's list
    is; or 503 where there is none this build can read.

    The scoring writes a whole new set after each run and then makes it the
    one that is read, so a search sees one complete set. A set is for one
    layout of the numbers, as a fill of the facts is.
    """
    try:
        current = await connection.fetchrow(CURRENT_LISTS_SQL)
    except (asyncpg.exceptions.UndefinedTableError, asyncpg.exceptions.UndefinedColumnError,
            asyncpg.exceptions.InvalidSchemaNameError) as error:
        raise HTTPException(503, "Find's lists across the band are not kept in this database yet "
                                 "(migration 033 has not been applied).") from error
    if current is None:
        raise HTTPException(503, "Find's lists across the band have not been made yet: the nightly "
                                 "scoring makes them once Find's facts have been worked out.")
    if layout_of(current["version"]) != LAYOUT:
        raise HTTPException(503, "Find's lists across the band were made for another build of "
                                 "ED-Finder; the next nightly run makes them again.")
    places = await connection.fetchval(LIST_PLACES_SQL, current["build_id"], list_no)
    return {
        "version": current["version"],
        "build_id": int(current["build_id"]),
        "written_at": current["finished_at"].isoformat(),
        "depth": int(current["depth"]),
        "places": min(int(places or 0), int(current["depth"])),
    }


# -- the search ---------------------------------------------------------------------


def _record(row: asyncpg.Record, details: asyncpg.Record, search: EconomySearch,
            card: dict[str, Any] | None = None, previous: asyncpg.Record | None = None) -> dict[str, Any]:
    if search.scope == SCOPE_NEAR:
        coords = {"x": row["x_ly"], "y": row["y_ly"], "z": row["z_ly"]}
        distance, place = round(float(row["distance"]), 2), None
    else:
        coords = {"x": details["x_ly"], "y": details["y_ly"], "z": details["z_ly"]}
        distance = None if search.centre is None else round(math.dist(
            search.centre, (coords["x"], coords["y"], coords["z"])), 2)
        place = int(row["place"])
    reader = _READERS.get(search.order)
    number = None if row["number"] is None else int(row["number"])
    return {
        "id64": row["system_id64"],
        "id": str(row["system_id64"]),
        "name": details["name"],
        "coords": coords,
        "distance": distance,
        "main_star": details["main_star_class"],
        **{column: details[column] for column in _COUNTS},
        # Counted as they are today, which is what the filter goes by; the search
        # row has them as their records say (shared_contracts/landable.py).
        "landable_count": row["landable_count"],
        "bodies_known": int(row["bodies_known"]),
        "ground_slots": int(row["ground_slots"]),
        "order_number": number,
        "place": place,
        "best_body": None if reader is None or number is None else reader(number),
        "level_with_previous": level_with_previous(search, row, previous),
        "card": card,
    }


async def answer(
    body: dict[str, Any],
    pool: asyncpg.Pool,
    count_budget_ms: int | None = None,
) -> dict[str, Any]:
    """The answer to ``POST /api/find/economy``."""
    started = time.time()
    search = prepare(body)
    lists = None
    # One system before the page is read with it, to say what put the first
    # of the page below it.
    lead = 1 if search.offset > 0 and search.order in _BODY_ORDERS else 0
    asked = replace(search, offset=search.offset - lead, size=search.size + lead)
    galaxy: dict[int, SystemRows] = {}
    totals: dict[int, int | None] = {}
    async with pool.acquire() as connection:
        # One snapshot for the fill, the lists, the page, its details and its count.
        async with connection.transaction(isolation="repeatable_read", readonly=True):
            state = await facts_state(connection)
            claimable = None
            if search.claimable:
                claimable = await claimable_state(connection)
                schema = await current_generation_schema(connection)  # type: ignore[arg-type]
                if schema is None:
                    raise HTTPException(503, "The galaxy tables are not published in this database yet.")
                news = bool(await connection.fetchval(feed_news.READY_SQL))
                search, asked = (replace(one, schema=schema, news=news) for one in (search, asked))
            if search.scope == SCOPE_BAND:
                lists = await lists_state(connection, search.list_no)
                page_sql, page_params = band_page_query(asked, lists["build_id"], lists["depth"])
                count_sql, count_params = band_count_query(search, lists["build_id"], lists["depth"])
            else:
                page_sql, page_params = page_query(asked)
                count_sql, count_params = count_query(search)
            fetched = await connection.fetch(page_sql, *page_params)
            before, rows = (fetched[0] if lead and fetched else None), fetched[lead:]
            ids = [row["system_id64"] for row in rows]
            details = {found["system_id64"]: found
                       for found in await connection.fetch(DETAILS_SQL, ids)} if ids else {}
            notes = await claim_notes(connection, ids)
            with_cards = bool(ids) and search.size <= CARDS_PAGE_MAX
            if with_cards:
                galaxy, totals = await galaxy_rows(connection, ids)
            qualifying = total_from_short_page(len(rows), search.size, search.offset)
            if qualifying is None:
                # Last, and in a savepoint: a count that runs out of time must
                # not take the page with it.
                qualifying = await count_within(connection, count_sql, count_params, count_budget_ms)
    # The connection is back in the pool before the cards are worked out.
    try:
        cards = await run_cpu_bound(cards_for, search, rows, galaxy, totals) if with_cards else {}
    except CpuWorkBusy as error:
        raise HTTPException(503, "Server busy, try again shortly", headers={"Retry-After": "2"}) from error
    results = []
    for row in rows:
        results.append(_record(row, details[row["system_id64"]], search,
                               cards.get(row["system_id64"]), before))
        before = row
    apply_claim_notes(results, notes)
    cited = sorted(set().union(*(find_card.rule_ids_of(card) for card in cards.values() if card)))
    counted = qualifying is not None
    if not counted:
        # Not a count: how many matches this page shows there to be.
        qualifying = search.offset + len(results)
    total, total_is_capped = _bounded_v3_total(int(qualifying))
    return {
        "results": results,
        "count": len(results),
        "total": total,
        "total_is_capped": total_is_capped,
        "total_is_counted": counted,
        "query_ms": round((time.time() - started) * 1000),
        "source": f"facts:{state['version']}" if lists is None else f"lists:{lists['version']}",
        "scope": search.scope,
        "economies": list(search.economies),
        "order": search.order,
        "radius_ly": search.radius_ly,
        "reach_ly": search.reach_ly,
        "facts": state,
        "lists": lists,
        "claimable": claimable,
        # Each rule the cards cite, in words, with its guide pages; and the
        # guide's pages for what a card says beside its numbers.
        "rules": {rule_id: find_card.explain(rule_id) for rule_id in cited},
        "guide_pages": {name: list(pages) for name, pages in find_card.GUIDE_PAGES.items()},
    }


# -- one system, for its own page ---------------------------------------------------

SYSTEM_FACTS_SQL = f"SELECT bodies_known, ground_slots FROM {FACTS} WHERE system_id64 = $1"
NOT_IN_FACTS = ("Find keeps its facts only for systems within 500 ly of an inhabited system, "
                "and has none for this one.")


def _system_cards(id64: int, row: asyncpg.Record, galaxy: dict[int, SystemRows],
                  totals: dict[int, int | None], economies: tuple[str, ...], order: str | None,
                  counts: Mapping[str, int] | None,
                  ) -> tuple[dict[str, Any], dict[str, Any] | None, dict[str, Any]]:
    """The seven economies; Find's own card for what was asked, by
    ``find_card.build_card``, which every card of a search comes from; and where
    to build each economy (``where_to_build.py``)."""
    rows = galaxy[id64]
    known = {"stored_bodies_known": int(row["bodies_known"]), "stored_ground_slots": int(row["ground_slots"]),
             "bodies_total": totals.get(id64), "counts": counts}
    asked = (find_card.build_card(economies, order or ORDER_NEAREST, rows, **known)
             if economies or counts is not None else None)
    inputs = planner_inputs(rows) if known_bodies(rows) else None
    if inputs is not None and counts:
        inputs = with_counts(inputs, counts)
    return find_card.system_card(rows, **known), asked, where_to_build(inputs)


async def system_answer(id64: int, pool: asyncpg.Pool, economies: tuple[str, ...] = (), order: str | None = None,
                        counts: Mapping[str, int] | None = None) -> dict[str, Any]:
    """The answer to ``GET`` and ``POST /api/find/economy/system/{id64}``:
    every economy a body of the system suits, strongest first, each with its
    best body and its numbers, for the system's own page and for Compare
    (ratings rebuild, step 7).

    With ``economies`` (one with its order, or a pair; ``named_in_order``) it
    has beside them the card a search for those has of this system: the two of
    a pair share the ground slots of one body, and Purest may name another
    body than Strongest does. With ``counts``, the ground slots a member
    counted there, every number goes by those, and the card of a search is
    given with no economy named too.

    Worked out from the galaxy tables by the planner's own code, as a card
    is. Only for a system Find keeps facts for (within 500 ly of an inhabited
    system): another is not answered (404), as Find works nothing out for
    systems outside that band.
    """
    started = time.time()
    async with pool.acquire() as connection:
        async with connection.transaction(isolation="repeatable_read", readonly=True):
            state = await facts_state(connection)
            row = await connection.fetchrow(SYSTEM_FACTS_SQL, id64)
            if row is None:
                raise HTTPException(404, NOT_IN_FACTS)
            galaxy, totals = await galaxy_rows(connection, [id64])
    # The connection is back in the pool before the card is worked out.
    try:
        card, asked, places = await run_cpu_bound(_system_cards, id64, row, galaxy, totals, economies, order, counts)
    except CpuWorkBusy as error:
        raise HTTPException(503, "Server busy, try again shortly", headers={"Retry-After": "2"}) from error
    return {
        "id64": id64,
        "id": str(id64),
        "card": card,
        "where_to_build": places,
        "asked": asked,
        "facts": state,
        "query_ms": round((time.time() - started) * 1000),
        "rules": {rule_id: find_card.explain(rule_id) for rule_id in sorted(
            find_card.rule_ids_of(card) | find_card.rule_ids_of(places) | (find_card.rule_ids_of(asked) if asked else set()))},
        "guide_pages": {name: list(pages) for name, pages in find_card.GUIDE_PAGES.items()},
    }
