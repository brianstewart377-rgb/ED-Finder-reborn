"""What a port sells (cpe/goods.py), against real ports.

The ports are real ones (tests/fixtures/ports_and_goods/README.md): what Plan
says each of them sells is set beside what it had in stock.
"""
from __future__ import annotations

import json
import subprocess
import sys
from collections import Counter
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps' / 'api' / 'src'))

from edfinder_api.cpe import EconomyBody, EconomySystem, Site, evaluate_economies  # noqa: E402
from edfinder_api.cpe import goods as goods_module  # noqa: E402
from edfinder_api.cpe.cargo import good_names  # noqa: E402
from edfinder_api.cpe.goods import (  # noqa: E402
    SURE,
    all_goods,
    closed_markets,
    goods_of,
    goods_read,
    market_openers,
    port_goods,
)

PORTS = json.loads((ROOT / 'tests' / 'fixtures' / 'ports_and_goods' / 'ports.json').read_text(encoding='utf-8'))


def said_of(port):
    return port_goods([(name, points / 100) for name, points in port['economies'].items()], port['place'])


def test_what_plan_says_of_real_ports_is_what_they_sell() -> None:
    counts = Counter()
    for port in PORTS:
        for symbol, good in said_of(port).goods.items():
            counts[good.word, symbol in port['sells']] += 1
    # Of every hundred "sells", 99 or more are on sale; of "no", 1 at most.
    assert counts['sells', True] > 900 and counts['sells', False] <= counts['sells', True] / 100
    assert counts['no', False] > 1000 and counts['no', True] <= counts['no', False] / 100
    # "Perhaps" is neither: it is a good part of the ports, not all or none.
    assert counts['perhaps', True] > 50 and counts['perhaps', False] > 50


def test_every_good_of_the_two_strongest_is_on_sale_whatever_the_kind_of_port() -> None:
    kinds, missing = Counter(), []
    for port in PORTS:
        said = said_of(port)
        for symbol, good in all_goods().items():
            made_by = good.rule(port['place']).made_by
            if good.only_under or not any(
                    name in said.deciding and seen.share >= SURE for name, seen in made_by.items()):
                continue
            assert said.goods[symbol].word == 'sells'
            kinds[port['type']] += 1
            if symbol not in port['sells']:
                missing.append((port['type'], symbol))
    # Two of them had one good missing the day they were read, and every
    # other good of the same economy: sold out, perhaps.
    assert len(kinds) == 8 and sum(kinds.values()) > 700
    assert missing == [('Orbis Starport', 'aluminium'), ('Coriolis Starport', 'microcontrollers')]


def test_its_place_decides_and_not_how_strong_an_economy_is() -> None:
    # Refinery at 45 in second place sells its goods; at 100 in third place,
    # with others there that use them, it is not sure.
    second = port_goods([('Extraction', 1.4), ('Refinery', 0.45), ('Industrial', 0.4)], 'orbital')
    assert second.goods['aluminium'].word == second.goods['steel'].word == 'sells'
    assert (second.deciding, second.lead) == (('Extraction', 'Refinery'), 5)
    third = port_goods([('Industrial', 1.4), ('Military', 1.2), ('Refinery', 1.0)], 'orbital')
    assert third.goods['aluminium'].word == 'perhaps' and 0 < third.goods['aluminium'].chance < 60
    strong = [port for port in PORTS if port['why'].startswith('Refinery third')]
    assert strong and any('aluminium' not in port['sells'] for port in strong)


def test_a_weaker_economys_goods_are_sold_where_nothing_uses_them() -> None:
    # One weak link of Industrial, in orbit.
    economies = [('HighTech', 1.4), ('Agriculture', 1.0), ('Industrial', 0.05)]
    found = port_goods(economies, 'orbital')
    assert found.goods['buildingfabricators'].word == 'sells'
    # Power generators are used by both of the others.
    assert found.goods['powergenerators'].word == 'no'
    weak = [port for port in PORTS if port['why'].startswith('Industrial by weak links')]
    assert weak and all('buildingfabricators' in port['sells'] for port in weak)


def test_level_economies_are_too_close_to_call() -> None:
    found = port_goods([('Extraction', 1.8), ('Industrial', 1.4), ('Refinery', 1.4)], 'orbital')
    assert (found.deciding, found.level, found.lead) == (('Extraction',), ('Industrial', 'Refinery'), None)
    assert found.goods['aluminium'].word == found.goods['powergenerators'].word == 'too_close'
    # A good only one economy there has to do with is sold either way.
    assert found.goods['surfacestabilisers'].word == 'sells'
    # The figures the engine adds up are level when they show alike.
    assert port_goods([('Extraction', 1.8), ('Industrial', 1.4), ('Refinery', 1.4000000001)],
                      'orbital').level == ('Industrial', 'Refinery')


def test_orbit_and_ground_sell_different_goods() -> None:
    economies = [('Refinery', 1.4), ('Extraction', 1.0)]
    orbit, ground = port_goods(economies, 'orbital'), port_goods(economies, 'surface')
    words = lambda found: {name: found.goods[name].word for name in (  # noqa: E731
        'cmmcomposite', 'ceramiccomposites', 'insulatingmembrane', 'water', 'steel')}
    assert words(orbit) == {'cmmcomposite': 'no', 'ceramiccomposites': 'no', 'insulatingmembrane': 'sells',
                            'water': 'no', 'steel': 'sells'}
    assert words(ground) == {'cmmcomposite': 'sells', 'ceramiccomposites': 'sells', 'insulatingmembrane': 'no',
                             'water': 'sells', 'steel': 'sells'}


def test_a_good_only_some_governments_allow_is_never_promised() -> None:
    found = port_goods([('Industrial', 1.4)], 'orbital')
    assert found.goods['battleweapons'] == goods_module.GoodAt('perhaps')
    under = all_goods()['battleweapons'].only_under
    assert under == ('Anarchy', 'Communism', 'Confederacy', 'Dictatorship')
    for port in PORTS:
        if port['government'] not in under:
            assert 'battleweapons' not in port['sells']


def test_no_economy_sells_nothing() -> None:
    found = port_goods([('Refinery', 0.0)], 'orbital')
    assert set(good.word for good in found.goods.values()) == {'no'}
    assert (found.deciding, found.level, found.lead) == ((), (), None)


def test_the_table_holds_the_55_goods_and_economies_plan_knows() -> None:
    assert set(all_goods()) == set(good_names()) and len(all_goods()) == 55
    economies = {'Refinery', 'Industrial', 'HighTech', 'Agriculture', 'Military', 'Extraction', 'Tourism',
                 'Terraforming', 'Contraband'}
    for good in all_goods().values():
        for rule in (good.orbital, good.surface):
            assert set(rule.made_by) | rule.used_by <= economies
            assert all(0 < seen.sold <= seen.ports for seen in rule.made_by.values())
        # Every good is made somewhere.
        assert good.orbital.made_by or good.surface.made_by
    read = goods_read()
    assert read['ports'] == read['orbital'] + read['surface'] > 6000


# -- kept apart from Find's facts ---------------------------------------------------------


def test_the_goods_are_no_part_of_finds_facts() -> None:
    """A new table of goods must not start a new fill of Find's facts, which
    keeps the Pi at work for days: their version does not name it, and the
    code that writes and reads them does not load it."""
    script = (
        'import sys\n'
        f"sys.path[:0] = [{str(ROOT / 'apps/api/src')!r}, {str(ROOT / 'apps/importer/src')!r}, {str(ROOT)!r}]\n"
        'from edfinder_api.find_numbers import VERSION\n'
        'import edfinder_api.cpe.body_facts, spansh_delta.economy_facts\n'
        "assert 'edfinder_api.cpe.economy' in sys.modules\n"
        "print(VERSION, 'edfinder_api.cpe.goods' in sys.modules)\n"
    )
    done = subprocess.run([sys.executable, '-c', script], capture_output=True, text=True, check=False,
                          env={'PATH': '', 'CORS_ORIGINS': 'https://goods-test.invalid'})
    assert done.returncode == 0, done.stderr
    assert done.stdout.split() == ['cre-knowledge-v0.5.0+edfinder.3/facts-2', 'False']


# -- ports with no market yet --------------------------------------------------------------


def market_of(*sites, first=None):
    """Which of these finished sites have no market. ``first``: the system's
    first port, where it is not one of them."""
    bodies = (EconomyBody('1', kind='icy_body'), EconomyBody('2', kind='icy_body'))
    built = tuple(Site(site_id, facility_id, body_ref, 'surface' if facility_id.startswith('surface') else 'orbital',
                       'complete') for site_id, facility_id, body_ref in sites)
    return closed_markets(built, evaluate_economies(built, bodies, EconomySystem(), 'now').ports, first or 'another')


OUTPOST = ('port', 'orbital_outpost_scientific', '1')


@pytest.mark.parametrize('others, closed', [
    ((), True),
    ((('a', 'orbital_installation_comm_station', '1'),), False),
    ((('a', 'orbital_installation_relay_station', '1'),), False),
    # A strong link needs the same body.
    ((('a', 'orbital_installation_comm_station', '2'),), True),
    ((('a', 'orbital_installation_space_bar', '2'),), False),
    ((('a', 'tourism_installation', '2'),), False),
    ((('a', 'surface_hub_outpost', '2'),), False),
    ((('a', 'orbital_installation_satellite', '1'),), True),
])
def test_an_outpost_without_a_market_opens_with_the_catalogues_builds(others, closed) -> None:
    assert market_of(OUTPOST, *others) == (frozenset({'port'}) if closed else frozenset())


@pytest.mark.parametrize('kind', ['criminal', 'scientific', 'military'])
def test_the_systems_first_port_has_its_market_from_the_start(kind) -> None:
    alone = ('port', f'orbital_outpost_{kind}', '1')
    assert market_of(alone, first='port') == frozenset()
    # The same outpost as a second port, at a body of its own.
    second = ('second', f'orbital_outpost_{kind}', '2')
    assert market_of(alone, second, first='port') == {'second'}
    assert market_of(alone, second, ('a', 'orbital_installation_comm_station', '2'), first='port') == frozenset()


def test_a_later_port_does_not_pass_for_a_first_one_that_is_not_finished() -> None:
    """Plan's check of what stands counts the finished builds only."""
    first = {'site_id': 'first', 'facility_id': 'orbital_outpost_civilian', 'body_ref': '1', 'slot_kind': 'orbital',
             'status': 'building', 'name': None}
    later = {**first, 'site_id': 'later', 'facility_id': 'orbital_outpost_military', 'body_ref': '2', 'status': 'complete'}
    body = {'orbital_slots': 4, 'surface_slots': 0, 'is_landable': False, 'is_ringed': False,
            'economy': {'kind': 'icy_body'}}
    plan = {'system_id64': '1', 'bodies': [{'body_ref': '1', **body}, {'body_ref': '2', **body}]}
    goods = checked({**plan, 'sites': [first, later]})['goods']
    assert [(port['site_id'], port['market']) for port in goods['now']] == [('later', False)]
    turned = checked({**plan, 'sites': [later, first]})['goods']
    assert [(port['site_id'], port['market']) for port in turned['now']] == [('later', True)]


def test_only_three_kinds_of_outpost_start_with_no_market() -> None:
    assert market_openers() == {
        'linked': ('orbital_installation_comm_station', 'orbital_installation_relay_station'),
        'system': ('orbital_installation_space_bar', 'surface_hub_outpost', 'tourism_installation')}
    ports = [('a', 'orbital_outpost_military', '1'), ('b', 'orbital_outpost_criminal', '2')]
    assert market_of(*ports) == {'a', 'b'}
    # A second, passed-over outpost takes no strong link, so none opens it.
    assert market_of(('a', 'orbital_outpost_military', '1'), ('b', 'orbital_outpost_scientific', '1'),
                     ('c', 'orbital_installation_comm_station', '1')) == {'b'}
    for facility_id in ('orbital_outpost_civilian', 'orbital_outpost_industrial', 'coriolis_station',
                        'surface_planetary_port_outpost_scientific', 'asteroid_base'):
        assert market_of(('a', facility_id, '1')) == frozenset(), facility_id


def test_an_engine_port_is_read_as_the_page_gives_it() -> None:
    site = (Site('p', 'coriolis_station', '1', 'orbital', 'complete'),
            Site('r', 'refinery', '1', 'surface', 'complete'))
    result = evaluate_economies(site, (EconomyBody('1', kind='rocky_body'),), EconomySystem(), 'now')
    found = goods_of(result.ports[0], 'orbital')
    assert found.deciding == ('Refinery',) and 'steel' in found.having('sells')


# -- what the page is sent ----------------------------------------------------------------


def checked(plan: dict) -> dict:
    """Plan's check of a plan, as the page asks for it."""
    return asked(plan)[0]


def page(name: str) -> tuple[dict, dict]:
    """The same of a real system's plan, and Plan's catalogue."""
    plan = json.loads((ROOT / 'tests' / 'fixtures' / 'layout_solver' / f'{name}.json').read_text(encoding='utf-8'))
    return asked(plan['plan'])


def asked(plan: dict) -> tuple[dict, dict]:
    import asyncio
    import os

    os.environ.setdefault('CORS_ORIGINS', 'https://plan-goods-test.invalid')
    import httpx
    from fastapi import FastAPI

    from edfinder_api.config import limiter
    from edfinder_api.routers import plan as plan_route

    async def run():
        limiter.reset()
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(plan_route.router)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://plan.test') as client:
            return (await client.post('/api/v1/plan/evaluate', json=plan),
                    await client.get('/api/v1/plan/catalogue'))
    answers = asyncio.run(run())
    assert [answer.status_code for answer in answers] == [200, 200]
    return answers[0].json(), answers[1].json()


def test_plans_check_says_what_each_port_sells() -> None:
    check, catalogue = page('cats-paw-sector-hr-w-d1-4')
    for view in ('now', 'after_plan'):
        ports = check['goods'][view]
        assert [port['site_id'] for port in ports] == [port['site_id'] for port in check['economies'][view]]
        for port in ports:
            named = [*port['sells'], *(item['symbol'] for item in port['perhaps']), *port['too_close']]
            assert len(named) == len(set(named)) and set(named) <= set(good_names())
            chances = [item['chance'] for item in port['perhaps'] if item['chance'] is not None]
            assert chances == sorted(chances, reverse=True) and all(3 <= chance <= 97 for chance in chances)
    now, after = ({port['site_id']: port for port in check['goods'][view]} for view in ('now', 'after_plan'))
    # The system's first port is a scientific outpost with its Comm Stations
    # at another body: it has its market all the same. The military outpost
    # built later has none until the plan's Space Bar or Outpost hub.
    assert (now['site-01']['market'], after['site-01']['market']) == (True, True)
    assert (now['site-05']['market'], after['site-05']['market']) == (False, True)
    # A ground outpost with Refinery first sells composites; the asteroid
    # bases in orbit never do.
    assert after['site-07']['deciding'] == ['Refinery', 'Extraction']
    assert {'steel', 'aluminium', 'cmmcomposite'} <= set(after['site-07']['sells'])
    assert 'cmmcomposite' not in after['site-06']['sells'] and 'steel' in after['site-06']['sells']

    goods = {good['symbol']: good for good in catalogue['goods']}
    assert len(goods) == 55 and [good['name'] for good in catalogue['goods']] == sorted(
        good_names().values(), key=str.casefold)
    assert goods['powergenerators']['orbital']['made_by'] == ['Industrial']
    assert goods['cmmcomposite']['orbital'] == {
        'made_by': [], 'sometimes': [], 'used_by': ['HighTech', 'Industrial', 'Military']}
    assert goods['grain']['surface']['sometimes'] == ['Agriculture']
    assert catalogue['goods_read'] == {'ports': goods_read()['ports'], 'first': '2026-12-10', 'last': '2026-12-22'}
    assert catalogue['market_openers']['linked'] == [
        'orbital_installation_comm_station', 'orbital_installation_relay_station']
