"""Plan's cargo figures (apps/api/src/edfinder_api/cpe/cargo.py): what each facility takes
to build, from the Commodities tab of DaftMav's "Colonization Construction"
sheet, version 3.4.

Six facilities are not the sheet's: real sites of those kinds ask for something
else (``source.corrected`` in the file has both). With those taken off again,
the file is checked against the sheet's own totals (each structure's, and its
combined ones), which were read from other cells than the amounts they add up.

A plan's cargo is checked on the plan saved for a real system (the layout
solver's fixture), through the engine and through the Plan page's own route.

Needs no database.
"""
from __future__ import annotations

import asyncio
import csv
import json
import os
import sys
from collections import Counter
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

os.environ.setdefault('CORS_ORIGINS', 'https://plan-cargo-test.invalid')

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps' / 'api' / 'src'))

from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.cpe import Site, cargo  # noqa: E402
from edfinder_api.cpe.catalogue import planner_facilities  # noqa: E402
from edfinder_api.domain import facilities  # noqa: E402
from edfinder_api.routers import plan as plan_route  # noqa: E402

FILE = ROOT / 'apps' / 'api' / 'src' / 'edfinder_api' / 'cpe' / 'data' / 'cargo.json'
# The 55 goods Haul counts as construction goods. That list was made from
# another source (BGS-Tally: THIRD_PARTY_NOTICES.md), not from the sheet.
CONSTRUCTION_GOODS = ROOT / 'apps' / 'importer' / 'src' / 'spansh_delta' / 'construction_goods.txt'
# Every good's name as Haul shows it.
HAUL_GOODS = ROOT / 'apps' / 'importer' / 'src' / 'spansh_delta' / 'commodities.csv'
# A real system and the plan saved for it: 7 sites complete, 4 being built
# and 39 planned.
REAL_PLAN = ROOT / 'tests' / 'fixtures' / 'layout_solver' / 'cats-paw-sector-hr-w-d1-4.json'
SOURCE = 'Colonization Construction v3 (By DaftMav), version 3.4'


def figures() -> dict:
    return json.loads(FILE.read_text(encoding='utf-8'))['facilities']


def test_every_facility_plan_can_build_has_a_figure_under_the_sheets_own_name_for_it():
    planner = planner_facilities()
    found = figures()
    assert set(found) == set(planner) and len(found) == 55
    structures = {
        template['id']: template['source_structure']
        for template in json.loads(facilities._BUNDLED_CATALOGUE_PATH.read_text(encoding='utf-8'))['templates']
    }
    for facility_id, entry in found.items():
        assert entry['structure'] == structures[facility_id], facility_id


def corrected() -> dict:
    return json.loads(FILE.read_text(encoding='utf-8'))['source']['corrected']


def as_the_sheet_has_them() -> dict:
    """The figures with each correction taken off again."""
    found = figures()
    for facility_id, was in corrected().items():
        entry = found[facility_id]
        assert entry['tonnes'] == was['tonnes']['real'], facility_id
        entry['tonnes'] = was['tonnes']['sheet']
        for good, tonnes in was['goods'].items():
            assert entry['goods'].pop(good) == tonnes['real'], (facility_id, good)
            if tonnes['sheet']:
                entry['goods'][good] = tonnes['sheet']
    return found


@pytest.mark.parametrize(('facility_id', 'tonnes', 'goods'), [
    ('surface_hub_outpost', 9_922, {'polymers': 724}),
    ('surface_hub_civilian', 9_924, {'powergenerators': 26, 'terrainenrichmentsystems': 126}),
    ('industrial_facility', 9_919, {'cmmcomposite': 166}),
    ('extraction_facility', 9_919, {'powergenerators': 26}),
    ('tourism_installation', 10_078, {'steel': 2_589}),
    ('orbital_installation_space_bar', 10_085, {'tea': 187}),
])
def test_six_builds_take_what_real_sites_of_their_kind_ask_for(facility_id, tonnes, goods):
    # The totals are of real sites, as Raven Colonial's public records have them.
    found = cargo.facility_cargo(facility_id).cargo
    assert found.tonnes == sum(found.goods.values()) == tonnes
    assert {good: found.goods.get(good) for good in goods} == goods
    was = corrected()
    assert len(was) == 6 and {good: each['real'] for good, each in was[facility_id]['goods'].items()} == goods


def test_each_figure_adds_up_to_the_sheets_own_total_for_that_structure():
    for facility_id, entry in [*figures().items(), *as_the_sheet_has_them().items()]:
        for kind in (entry, entry.get('first_port')):
            if kind is None:
                continue
            amounts = kind['goods'].values()
            assert all(type(amount) is int and amount > 0 for amount in amounts), facility_id
            # ``tonnes`` is the sheet's row 7; the goods are its rows 9 to 74.
            assert kind['tonnes'] == sum(amounts), facility_id


def test_the_figures_add_up_to_the_sheets_combined_totals():
    found = as_the_sheet_has_them()
    # The sheet's "Combined Totals" for all structures, the orbital ones and
    # the surface ones.
    assert sum(entry['tonnes'] for entry in found.values()) == 1_500_817
    for where, total in (('Orbital', 983_727), ('Surface', 517_090)):
        assert sum(entry['tonnes'] for entry in found.values() if entry['structure'].startswith(where)) == total
    # And its combined total for each good; five of the 55 here.
    goods = Counter()
    for entry in found.values():
        goods.update(entry['goods'])
    assert {name: goods[name] for name in ('steel', 'aluminium', 'cmmcomposite', 'titanium', 'liquidoxygen')} == {
        'steel': 428_721, 'aluminium': 269_753, 'cmmcomposite': 250_836, 'titanium': 224_590,
        'liquidoxygen': 110_320}


def test_the_goods_are_the_ones_haul_already_counts_as_construction_goods():
    listed = {line.strip() for line in CONSTRUCTION_GOODS.read_text(encoding='utf-8').splitlines()
              if line.strip() and not line.startswith('#')}
    named = set()
    for entry in figures().values():
        named.update(entry['goods'])
        named.update((entry.get('first_port') or {'goods': {}})['goods'])
    assert named == listed and len(named) == 55


def test_a_first_port_takes_more_and_only_ports_in_orbit_have_that_figure():
    planner = planner_facilities()
    found = figures()
    orbital_ports = {facility_id for facility_id, template in planner.items()
                     if template.is_port and not template.can_go_surface}
    assert {facility_id for facility_id, entry in found.items() if 'first_port' in entry} == orbital_ports
    assert len(orbital_ports) == 11
    for facility_id in orbital_ports:
        later, first = found[facility_id], found[facility_id]['first_port']
        assert first['tonnes'] > later['tonnes'], facility_id
        assert all(first['goods'].get(good, 0) >= amount for good, amount in later['goods'].items()), facility_id
    # An outpost takes 3,362 t more as a first port, a Coriolis 16,810 t, and
    # the three largest 33,620 t.
    extra = {facility_id: found[facility_id]['first_port']['tonnes'] - found[facility_id]['tonnes']
             for facility_id in orbital_ports}
    assert Counter(extra.values()) == {3362: 6, 16810: 2, 33620: 3}


@pytest.mark.parametrize(('facility_id', 'tonnes', 'as_first_port', 'steel'), [
    ('coriolis_station', 53_723, 70_533, 14_076),
    ('orbital_outpost_civilian', 18_473, 21_835, 5_588),
    ('planetary_port', 216_030, None, 60_984),
    ('refinery', 9_919, None, 3_720),
    ('surface_settlement_extraction_t1_s', 2_845, None, 1_028),
])
def test_the_reader_gives_the_sheets_figures(facility_id, tonnes, as_first_port, steel):
    found = cargo.facility_cargo(facility_id)
    assert (found.cargo.tonnes, found.cargo.goods['steel']) == (tonnes, steel)
    assert sum(found.cargo.goods.values()) == tonnes
    assert (found.as_first_port.tonnes if found.as_first_port else None) == as_first_port


def test_the_reader_reads_the_whole_file_and_what_it_gives_cannot_be_changed():
    found = figures()
    for facility_id, entry in found.items():
        read = cargo.facility_cargo(facility_id)
        assert (read.cargo.tonnes, dict(read.cargo.goods)) == (entry['tonnes'], entry['goods'])
        first = entry.get('first_port')
        assert (read.as_first_port is None) == (first is None)
        if first:
            assert (read.as_first_port.tonnes, dict(read.as_first_port.goods)) == (first['tonnes'], first['goods'])
    with pytest.raises(TypeError):
        cargo.facility_cargo('refinery').cargo.goods['steel'] = 1
    with pytest.raises(KeyError):
        cargo.facility_cargo('colony_ship')


def test_each_good_has_the_name_haul_shows_for_it():
    with HAUL_GOODS.open(encoding='utf-8', newline='') as handle:
        haul = {row['symbol']: row['name'] for row in csv.DictReader(handle)}
    names = cargo.good_names()
    assert len(names) == 55 and all(names[symbol] == haul[symbol] for symbol in names)
    assert (names['cmmcomposite'], names['heliostaticfurnaces']) == ('CMM Composite', 'Microbial Furnaces')
    assert cargo.figures_source() == SOURCE


def real_plan() -> dict:
    return json.loads(REAL_PLAN.read_text(encoding='utf-8'))['plan']


def as_sites(plan: dict) -> tuple[Site, ...]:
    return tuple(Site(**site) for site in plan['sites'])


def test_a_plans_cargo_is_what_its_planned_sites_take():
    sites = as_sites(real_plan())
    planned = [site for site in sites if site.status == 'planned']
    found = cargo.plan_cargo(sites)
    # The first port is built already, so it is not apart; nor is any site
    # that is complete or being built counted.
    assert found.first_port is None and sites[0].status == 'complete'
    assert [site.site_id for site in found.sites] == [site.site_id for site in planned]
    assert len(found.sites) == 39
    for site, counted in zip(planned, found.sites, strict=True):
        assert counted.facility_id == site.facility_id and counted.later_tonnes is None
        assert counted.cargo == cargo.facility_cargo(site.facility_id).cargo
    assert found.tonnes == sum(site.cargo.tonnes for site in found.sites) == 353_622
    assert sum(found.goods.values()) == found.tonnes and len(found.goods) == 39
    assert (found.goods['steel'], found.goods['aluminium'], found.goods['titanium']) == (124_331, 76_434, 35_655)


def site(site_id: str, facility_id: str, status: str = 'planned') -> Site:
    surface = facility_id.startswith(('surface_', 'planetary_'))
    return Site(site_id, facility_id, 'b', 'surface' if surface else 'orbital', status)


def test_a_planned_first_port_is_apart_at_the_first_port_figure():
    found = cargo.plan_cargo((
        site('first', 'coriolis_station'), site('again', 'coriolis_station'),
        site('started', 'refinery', 'building'), site('hub', 'refinery'),
    ))
    # As a system's first port a Coriolis takes 70,533 t; built later, 53,723 t.
    first = found.first_port
    assert (first.site_id, first.cargo.tonnes, first.later_tonnes) == ('first', 70_533, 53_723)
    assert first.cargo == cargo.facility_cargo('coriolis_station').as_first_port
    # It is not in what the rest take. Nor is the site being built.
    assert [(counted.site_id, counted.cargo.tonnes) for counted in found.sites] == [('again', 53_723), ('hub', 9_919)]
    assert found.tonnes == 53_723 + 9_919
    assert found.goods['steel'] == 14_076 + 3_720


def test_a_first_port_with_no_first_port_figure_is_at_its_only_figure():
    # The sheet has first-port figures for ports in orbit only.
    found = cargo.plan_cargo((site('first', 'surface_planetary_port_outpost_civilian'),))
    figure = cargo.facility_cargo('surface_planetary_port_outpost_civilian')
    assert figure.as_first_port is None
    assert (found.first_port.cargo, found.first_port.later_tonnes) == (figure.cargo, None)
    assert (found.sites, found.tonnes, dict(found.goods)) == ((), 0, {})
    # And a first port that is built already is not counted at all.
    built = cargo.plan_cargo((site('first', 'coriolis_station', 'complete'), site('hub', 'refinery')))
    assert built.first_port is None and built.tonnes == 9_919


def ask(plan: dict | None) -> httpx.Response:
    """The Plan page's own request, put to its route; with no plan, the Haul
    page's, for what every facility takes."""
    async def run() -> httpx.Response:
        limiter.reset()
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(plan_route.router)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://plan.test') as client:
            if plan is None:
                return await client.get('/api/v1/plan/cargo')
            return await client.post('/api/v1/plan/evaluate', json=plan)
    return asyncio.run(run())


def test_the_plan_page_is_sent_the_cargo_with_each_goods_name():
    plan = real_plan()
    answer = ask(plan)
    assert answer.status_code == 200
    found = answer.json()['cargo']
    assert set(found) == {'source', 'first_port', 'tonnes', 'goods', 'sites'}
    assert (found['source'], found['first_port'], found['tonnes']) == (SOURCE, None, 353_622)
    # Good by good, most tonnes first, under the name Haul shows.
    assert found['goods'][:3] == [
        {'symbol': 'steel', 'name': 'Steel', 'tonnes': 124_331},
        {'symbol': 'aluminium', 'name': 'Aluminium', 'tonnes': 76_434},
        {'symbol': 'titanium', 'name': 'Titanium', 'tonnes': 35_655},
    ]
    amounts = [good['tonnes'] for good in found['goods']]
    assert amounts == sorted(amounts, reverse=True) and sum(amounts) == 353_622 and len(amounts) == 39
    # And each planned site's own figure, in the plan's order.
    planned = [site for site in plan['sites'] if site['status'] == 'planned']
    assert [(each['site_id'], each['facility_id']) for each in found['sites']] == [
        (site['site_id'], site['facility_id']) for site in planned]
    assert all(each['tonnes'] == cargo.facility_cargo(each['facility_id']).cargo.tonnes for each in found['sites'])


def test_the_plan_page_is_sent_a_planned_first_port_apart():
    # The same real layout as it stood before anything was built.
    plan = real_plan()
    plan['sites'] = [dict(site, status='planned') for site in plan['sites']]
    found = ask(plan).json()['cargo']
    first = found['first_port']
    # Its first port is a Scientific outpost: 21,835 t as a first port,
    # 18,473 t for the same outpost built later.
    assert (first['site_id'], first['facility_id']) == (plan['sites'][0]['site_id'], 'orbital_outpost_scientific')
    assert (first['tonnes'], first['later_tonnes']) == (21_835, 18_473)
    assert sum(good['tonnes'] for good in first['goods']) == 21_835 and first['goods'][0]['name'] == 'Steel'
    # The other 49 sites are counted without it.
    assert len(found['sites']) == 49 and first['site_id'] not in {each['site_id'] for each in found['sites']}
    assert found['tonnes'] == sum(each['tonnes'] for each in found['sites']) == 544_950


def test_the_haul_page_is_sent_what_every_facility_takes():
    answer = ask(None)
    assert answer.status_code == 200
    found = answer.json()
    assert (found['source'], found['goods']) == (SOURCE, dict(cargo.good_names()))
    assert found['facilities'] == {
        facility_id: {'goods': entry['goods'], 'first_port': (entry.get('first_port') or {}).get('goods')}
        for facility_id, entry in figures().items()}
    # Added up for the planned builds of a real plan, they are the plan's own cargo.
    plan = real_plan()
    summed: Counter[str] = Counter()
    for each in plan['sites']:
        if each['status'] == 'planned':
            summed.update(found['facilities'][each['facility_id']]['goods'])
    assert dict(summed) == {good['symbol']: good['tonnes'] for good in ask(plan).json()['cargo']['goods']}
