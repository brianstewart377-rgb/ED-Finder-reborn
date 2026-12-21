"""Plan's system stats (apps/api/src/cpe/stats.py): what a plan's builds add to
the system's security, tech level, wealth, standard of living and development
level, from the Stats tab of DaftMav's "Colonization Construction" sheet as the
bundled catalogue holds it. And the catalogue's other fields the Plan page is
now sent (pad size, unlocks, link values).

Each facility's figures are checked against the sheet's own cell text, kept in
the catalogue beside them (``source_fields``). A plan's sums are checked on
the plans saved for two real systems (the layout solver's fixtures), through
the engine and through the Plan page's own routes.

Needs no database.
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
from dataclasses import replace
from decimal import Decimal
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

os.environ.setdefault('CORS_ORIGINS', 'https://plan-stats-test.invalid')

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps' / 'api' / 'src'))

from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.cpe import EconomyBody, EconomySystem, Site, evaluate_economies, rule  # noqa: E402
from edfinder_api.cpe.catalogue import planner_facilities  # noqa: E402
from edfinder_api.cpe.stats import STATS, SystemStats, counted_sites, facility_stats, system_stats  # noqa: E402
from edfinder_api.domain import facilities  # noqa: E402
from edfinder_api.routers import plan as plan_route  # noqa: E402

PLANS = ROOT / 'tests' / 'fixtures' / 'layout_solver'
# A real system and the plan saved for it: 20 sites complete, 5 being built,
# 24 planned and 1 demolished (a Space Farm).
EVERY_STATUS = PLANS / 'praea-euq-wv-w-b2-2.json'
# Another: 7 complete, 4 being built and 39 planned.
MOSTLY_PLANNED = PLANS / 'cats-paw-sector-hr-w-d1-4.json'


def catalogue_json() -> dict[str, dict]:
    data = json.loads(facilities._BUNDLED_CATALOGUE_PATH.read_text(encoding='utf-8'))
    return {template['id']: template for template in data['templates']}


def from_the_sheets_cells(facility_id: str) -> tuple[Decimal, ...]:
    """The five figures as the sheet's cells read, empty cells as 0."""
    cells = catalogue_json()[facility_id]['stat_effects']['source_fields']
    return tuple(Decimal(cells[name]) if cells[name] is not None else Decimal(0) for name in STATS)


def as_tuple(stats: SystemStats) -> tuple[float, ...]:
    return tuple(getattr(stats, name) for name in STATS)


def real_plan(path: Path = EVERY_STATUS) -> dict:
    return json.loads(path.read_text(encoding='utf-8'))['plan']


def as_sites(plan: dict) -> tuple[Site, ...]:
    return tuple(Site(**site) for site in plan['sites'])


def test_each_facility_plan_can_build_has_the_sheets_five_figures():
    planner = planner_facilities()
    assert len(planner) == 55
    for facility_id in planner:
        assert as_tuple(facility_stats(facility_id)) == tuple(
            float(value) for value in from_the_sheets_cells(facility_id)), facility_id
    with pytest.raises(KeyError):
        facility_stats('colony_ship')


@pytest.mark.parametrize(('facility_id', 'figures'), [
    # security, tech level, wealth, standard of living, development level
    ('coriolis_station', (-2, 2, 3, 3, 3)),
    ('dodecahedron_t3', (-4, 8, 9, 7, 10)),
    ('orbital_installation_space_farm', (0, 0, 0, 5, 1)),
    ('military_installation', (10, 0, 0, 0, 0)),
    ('extraction_facility', (0, 0, 10, -4, 3)),
])
def test_a_few_facilities_as_the_sheet_has_them(facility_id, figures):
    assert as_tuple(facility_stats(facility_id)) == figures


def by_hand(sites: tuple[Site, ...], statuses: set[str]) -> tuple[float, ...]:
    """The sum worked out apart from the engine, from the sheet's cells."""
    totals = [Decimal(0)] * len(STATS)
    for site in sites:
        if site.status in statuses:
            for index, value in enumerate(from_the_sheets_cells(site.facility_id)):
                totals[index] += value
    return tuple(float(total) for total in totals)


def test_a_real_plan_counts_its_complete_builds_now_and_every_build_not_demolished_after():
    sites = as_sites(real_plan())
    now, after = system_stats(sites, 'now'), system_stats(sites, 'after_plan')
    assert as_tuple(now) == by_hand(sites, {'complete'}) == (-4, 68, 44, 28, 37)
    assert as_tuple(after) == by_hand(sites, {'complete', 'building', 'planned'}) == (-6, 133, 117, 95, 81)
    # The other real plan, with most of it still only planned.
    sites = as_sites(real_plan(MOSTLY_PLANNED))
    assert as_tuple(system_stats(sites, 'now')) == (5, 18, 5, -4, 7)
    assert as_tuple(system_stats(sites, 'after_plan')) == (25, 112, 153, -49, 58)


def test_a_demolished_build_is_never_counted_and_one_being_built_only_after_the_plan():
    sites = as_sites(real_plan())
    demolished = next(site for site in sites if site.status == 'demolished')
    assert demolished.facility_id == 'orbital_installation_space_farm'
    standing = tuple(replace(site, status='complete') if site is demolished else site for site in sites)
    # Were the Space Farm still standing, it would add its 5 standard of
    # living and 1 development level to both views.
    for view in ('now', 'after_plan'):
        before, after = as_tuple(system_stats(sites, view)), as_tuple(system_stats(standing, view))
        assert [b - a for a, b in zip(before, after, strict=True)] == [0, 0, 0, 5, 1]
    building = tuple(site for site in sites if site.status == 'building')
    assert len(building) == 5
    assert not {site.site_id for site in building} & {site.site_id for site in counted_sites(sites, 'now')}
    assert {site.site_id for site in building} <= {site.site_id for site in counted_sites(sites, 'after_plan')}


def economy_inputs(plan: dict) -> tuple[tuple[EconomyBody, ...], EconomySystem]:
    """The economy engine's inputs, built as the evaluate route builds them."""
    bodies = tuple(
        EconomyBody(body['body_ref'], **body['economy']) if body.get('economy') else EconomyBody(body['body_ref'])
        for body in plan['bodies']
    )
    return bodies, EconomySystem(**plan.get('system_economy') or {})


@pytest.mark.parametrize('path', [EVERY_STATUS, MOSTLY_PLANNED])
@pytest.mark.parametrize('view', ['now', 'after_plan'])
def test_the_stats_count_the_same_builds_as_the_port_economies(path, view):
    plan = real_plan(path)
    sites = as_sites(plan)
    bodies, system = economy_inputs(plan)
    economies = evaluate_economies(sites, bodies, system, view=view)
    catalogue = planner_facilities()
    counted_ports = [site.site_id for site in counted_sites(sites, view) if catalogue[site.facility_id].is_port]
    assert [port.site_id for port in economies.ports] == counted_ports
    assert counted_ports


def test_the_first_starport_is_not_weighted():
    # RB-0030 records the first starport's weighting, and that the engine
    # does not use it. These are plain sums: one Coriolis gives its own
    # figures, and a second gives the same again.
    assert rule('RB-0030').value['applied_by_engine'] is False
    one = (Site('first', 'coriolis_station', None, 'orbital', 'complete'),)
    two = (*one, Site('second', 'coriolis_station', None, 'orbital', 'complete'))
    assert as_tuple(system_stats(one, 'now')) == (-2, 2, 3, 3, 3)
    assert as_tuple(system_stats(two, 'now')) == (-4, 4, 6, 6, 6)


def test_only_the_two_views_are_known():
    with pytest.raises(ValueError, match='now or after_plan'):
        system_stats(as_sites(real_plan()), 'later')  # type: ignore[arg-type]


async def _ask(method: str, path: str, **kwargs) -> httpx.Response:
    limiter.reset()
    app = FastAPI()
    app.state.limiter = limiter
    app.include_router(plan_route.router)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://plan.test') as client:
        return await client.request(method, path, **kwargs)


def ask(method: str, path: str, **kwargs) -> httpx.Response:
    """The Plan page's own request, put to its route."""
    return asyncio.run(_ask(method, path, **kwargs))


UNLOCK_KINDS = {'System Unlock': 'system', 'Strong Link Unlock': 'strong_link'}


def test_the_catalogue_sends_each_facilitys_pad_stats_unlocks_and_link_values():
    answer = ask('GET', '/api/v1/plan/catalogue')
    assert answer.status_code == 200
    sent = {facility['id']: facility for facility in answer.json()['facilities']}
    templates = catalogue_json()
    assert len(sent) == 55
    for facility_id, facility in sent.items():
        template = templates[facility_id]
        assert set(facility) == {
            'id', 'name', 'category', 'tier', 'allowed_location', 'economy', 'is_port',
            'escalating_port_tier', 'yellow_cp_cost', 'green_cp_cost', 'yellow_cp_generated',
            'green_cp_generated', 'prerequisites', 'rule_ids', 'pad_size', 'stats', 'unlocks',
            'strong_link_value', 'weak_link_value', 'is_colony_port',
        }, facility_id
        assert facility['pad_size'] == template['pad_size'], facility_id
        assert facility['strong_link_value'] == template['strong_link_value'], facility_id
        assert facility['weak_link_value'] == template['weak_link_value'], facility_id
        assert facility['is_colony_port'] is template['is_colony_port'], facility_id
        assert facility['stats'] == {
            name: float(value) for name, value in zip(STATS, from_the_sheets_cells(facility_id), strict=True)
        }, facility_id
        assert facility['unlocks'] == [
            {'kind': UNLOCK_KINDS[item['type']], 'text': item['description']}
            for item in template['stat_effects'].get('unlocks', [])
        ], facility_id
    # The Comm Station unlocks something for the whole system and something
    # for a port it is strongly linked to.
    assert sent['orbital_installation_comm_station']['unlocks'] == [
        {'kind': 'system', 'text': 'Exploration Hub'},
        {'kind': 'strong_link', 'text': 'UC & VG, Commodities at Pirate, Scientific or Military Outposts'},
    ]
    coriolis = sent['coriolis_station']
    assert (coriolis['pad_size'], coriolis['strong_link_value'], coriolis['is_colony_port']) == ('L', 0.8, True)
    assert coriolis['stats'] == {
        'security': -2.0, 'tech_level': 2.0, 'wealth': 3.0, 'standard_of_living': 3.0, 'development_level': 3.0}
    assert sum(len(facility['unlocks']) for facility in sent.values()) == 29


def test_an_unlock_of_a_kind_not_looked_at_stops_the_catalogue():
    with pytest.raises(KeyError):
        plan_route._unlocks({'unlocks': [{'type': 'Unreviewed Unlock', 'description': 'Anything'}]})


def test_the_plan_page_is_sent_the_stats_of_both_views():
    answer = ask('POST', '/api/v1/plan/evaluate', json=real_plan())
    assert answer.status_code == 200
    assert answer.json()['stats'] == {
        'now': {'security': -4.0, 'tech_level': 68.0, 'wealth': 44.0,
                'standard_of_living': 28.0, 'development_level': 37.0},
        'after_plan': {'security': -6.0, 'tech_level': 133.0, 'wealth': 117.0,
                       'standard_of_living': 95.0, 'development_level': 81.0},
    }
