"""The smallest change that has a port sell a good (cpe/sell.py and ``POST
/api/v1/plan/sell``), on the plans of two real systems (the layout solver's
fixtures; their README says where every fact comes from).

What must hold: every way that is given does what it says when it is put into
the plan and Plan checks it again; one build fewer would not do; and where
there is no way, the reason is the right one. Needs no database.
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
from collections import Counter
from dataclasses import replace
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

os.environ.setdefault('CORS_ORIGINS', 'https://plan-sell-test.invalid')

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps' / 'api' / 'src'))

from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.cpe import Body, EconomyBody, EconomySystem, Plan, Site, evaluate_economies  # noqa: E402
from edfinder_api.cpe.cargo import facility_cargo  # noqa: E402
from edfinder_api.cpe.goods import all_goods  # noqa: E402
from edfinder_api.cpe.sell import MOST_WAYS, ways_to_sell  # noqa: E402
from edfinder_api.routers import plan as plan_route  # noqa: E402
from edfinder_api.routers import plan_sell as sell_route  # noqa: E402

PLANS = ROOT / 'tests' / 'fixtures' / 'layout_solver'
HR_W, PRAEA = 'cats-paw-sector-hr-w-d1-4', 'praea-euq-wv-w-b2-2'


def page_plan(name: str) -> dict:
    return json.loads((PLANS / f'{name}.json').read_text(encoding='utf-8'))['plan']


def inputs(name: str):
    return plan_route.engine_inputs(plan_route.PlanRequestV1(**page_plan(name)))


def ask(scenario):
    async def run():
        limiter.reset()
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(plan_route.router)
        app.include_router(sell_route.router)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://plan.test') as client:
            return await scenario(client)
    return asyncio.run(run())


def with_builds(plan: dict, builds: list[dict]) -> dict:
    """The plan as it is once the page has added a way's builds."""
    return dict(plan, sites=[*plan['sites'], *(
        {'site_id': f'new-{number}', 'status': 'planned', **build} for number, build in enumerate(builds))])


@pytest.mark.parametrize(('name', 'ports'), [(HR_W, ('site-01', 'site-06', 'site-07')), (PRAEA, ('site-02', 'site-15'))])
def test_every_way_does_what_it_says_when_plan_checks_it(name, ports) -> None:
    plan = page_plan(name)

    where = {site['site_id']: site['body_ref'] for site in plan['sites']}

    async def scenario(client):
        seen = Counter()
        before = (await client.post('/api/v1/plan/evaluate', json=plan)).json()
        for port in ports:
            for good in ('steel', 'powergenerators', 'buildingfabricators', 'robotics', 'grain', 'water'):
                limiter.reset()
                answer = await client.post('/api/v1/plan/sell', json={'plan': plan, 'site_id': port, 'good': good})
                assert answer.status_code == 200, answer.text
                found = answer.json()
                sells = {item['site_id']: set(item['sells']) if item['market'] else set()
                         for item in before['goods']['after_plan']}
                assert set(found['sold_at']) == {site for site, goods in sells.items() if good in goods and site != port}
                assert len(found['ways']) <= MOST_WAYS and not (found['already'] and found['ways'])
                for way in found['ways']:
                    check = (await client.post('/api/v1/plan/evaluate', json=with_builds(plan, way['builds']))).json()
                    after = {item['site_id']: item for item in check['goods']['after_plan']}
                    # "Here" is at the port's own body, and "elsewhere" is not.
                    assert {build['body_ref'] == where[port] for build in way['builds']} == {way['where'] == 'here'}
                    # The good, there.
                    assert good in after[port]['sells'] and way['word'] == 'sells'
                    # What comes and goes, at every port.
                    then = {site: set(item['sells']) if item['market'] else set() for site, item in after.items()}
                    assert {item['site_id']: (set(item['gains']), set(item['losses'])) for item in way['ports']} == {
                        site: (then[site] - sells[site], sells[site] - then[site])
                        for site in sells if then[site] != sells[site]}
                    # The points and the cargo.
                    assert {'t2': way['t2_after'], 't3': way['t3_after']} == check['after_plan']
                    steps = check['steps'][len(plan['sites']):]
                    assert way['blocked'] == any(step['result'] == 'BLOCKED' for step in steps)
                    assert way['cost_t2'] == sum(step['cost_t2'] for step in steps)
                    assert way['tonnes'] == sum(
                        facility_cargo(build['facility_id']).cargo.tonnes for build in way['builds'])
                    economies = next(item for item in check['economies']['after_plan'] if item['site_id'] == port)
                    assert [(item['name'], item['strength']) for item in way['after']] == [
                        (item['name'], item['strength']) for item in economies['economies'] if item['strength']]
                    # One build fewer does not do it.
                    fewer = with_builds(plan, way['builds'][:-1])
                    less = (await client.post('/api/v1/plan/evaluate', json=fewer)).json()
                    assert good not in next(
                        item['sells'] for item in less['goods']['after_plan'] if item['site_id'] == port)
                    seen[way['where']] += 1
                    seen['more than one'] += len(way['builds']) > 1
        return seen

    seen = ask(scenario)
    assert seen['here'] >= 3 and seen['elsewhere'] >= 2, seen
    assert name == HR_W or seen['more than one'] >= 3, seen


def test_one_settlement_here_sells_power_generators_and_what_it_takes_away_is_said() -> None:
    plan, bodies, system = inputs(HR_W)
    found = ways_to_sell(plan, bodies, system, 'site-01', 'powergenerators')
    assert (found.now.word, found.already, found.sold_at) == ('no', False, ())
    (way,) = found.ways
    assert (way.where, [build.facility_id for build in way.builds]) == (
        'here', ['surface_settlement_industrial_t1_s'])
    assert (way.tonnes, way.cost_t2, way.earn_t2, way.blocked, way.good.word) == (2_845, 0, 1, False, 'sells')
    assert [name for name, _ in way.before[:2]] == ['HighTech', 'Extraction']
    assert way.after[:3] == (('HighTech', 1.4), ('Industrial', 0.8), ('Extraction', 0.7))
    here = next(port for port in way.ports if port.site_id == 'site-01')
    # Industrial uses copper and the like, which a little Refinery gave.
    assert set(here.losses) == {'copper', 'liquidoxygen', 'semiconductors'} and 'powergenerators' in here.gains
    # Weak links alone would take more builds than are tried.
    assert found.cannot == {'elsewhere': 'too_many_builds'}


def test_one_weak_link_is_enough_for_a_good_nothing_there_uses() -> None:
    plan, bodies, system = inputs(HR_W)
    found = ways_to_sell(plan, bodies, system, 'site-05', 'buildingfabricators')
    (way,) = found.ways
    assert (way.where, len(way.builds), found.cannot) == ('elsewhere', 1, {'here': 'no_room'})
    port = next(site for site in plan.sites if site.site_id == 'site-05')
    assert way.builds[0].body_ref != port.body_ref
    assert dict(way.after)['Industrial'] == 0.05


def test_other_bodies_are_never_the_ports_own() -> None:
    plan, bodies, system = inputs(HR_W)
    port = next(site for site in plan.sites if site.site_id == 'site-01')
    # Only the port's own body has room.
    only_here = replace(plan, bodies=tuple(
        body if body.body_ref == port.body_ref else replace(body, orbital_slots=0, surface_slots=0)
        for body in plan.bodies))
    for good in ('buildingfabricators', 'powergenerators'):
        found = ways_to_sell(only_here, bodies, system, 'site-01', good)
        assert {way.where for way in found.ways} == {'here'}
        assert found.cannot == {'elsewhere': 'not_enough_room'}


# -- a base in a star's belt ---------------------------------------------------------

BELT = json.loads((ROOT / 'tests/fixtures/belt_base/a-base-in-a-stars-belt.json').read_text(encoding='utf-8'))
BASE = next(site['site_id'] for site in BELT['sites'] if site['facility_id'] == 'asteroid_base')
STAR = '0'


def belt_inputs(**orbital_slots: int):
    """The real system as the page sends it, in which nobody has counted a
    slot; or with the orbital slots of some bodies counted, and none anywhere
    else."""
    plan, bodies, system = plan_route.engine_inputs(plan_route.PlanRequestV1(**BELT['request']))
    if orbital_slots:
        plan = replace(plan, bodies=tuple(
            replace(body, orbital_slots=orbital_slots.get(f'body_{body.body_ref}', 0), surface_slots=0)
            for body in plan.bodies))
    return plan, bodies, system


def test_for_a_base_in_a_stars_belt_the_star_is_its_own_body() -> None:
    """The engine counts the base at its star: a build there is a strong link,
    and that is "here". It was "no free slot here", as nothing goes in a belt."""
    request = BELT['request']
    belt = next(site['body_ref'] for site in request['sites'] if site['site_id'] == BASE)
    assert belt.startswith('belt:') and next(
        body for body in request['bodies'] if body['body_ref'] == belt)['economy']['parent_ref'] == STAR

    async def scenario(client):
        found = (await client.post('/api/v1/plan/sell', json={
            'plan': request, 'site_id': BASE, 'good': 'basicmedicines'})).json()
        (way,) = found['ways']
        check = (await client.post('/api/v1/plan/evaluate', json=with_builds(request, way['builds']))).json()
        fewer = (await client.post('/api/v1/plan/evaluate', json=with_builds(request, way['builds'][:-1]))).json()
        return found, way, check, fewer

    found, way, check, fewer = ask(scenario)
    assert (way['where'], found['cannot_here']) == ('here', None)
    assert {build['body_ref'] for build in way['builds']} == {STAR} and len(way['builds']) == 2

    def at_the_base(answer: dict) -> dict:
        return next(item for item in answer['goods']['after_plan'] if item['site_id'] == BASE)
    assert 'basicmedicines' in at_the_base(check)['sells'] and 'basicmedicines' not in at_the_base(fewer)['sells']
    economies = next(item for item in check['economies']['after_plan'] if item['site_id'] == BASE)
    assert [(item['name'], item['strength']) for item in way['after']] == [
        (item['name'], item['strength']) for item in economies['economies'] if item['strength']]


def test_the_star_of_a_base_in_its_belt_is_never_another_body() -> None:
    # One free slot in orbit of the star, and none anywhere else.
    plan, bodies, system = belt_inputs(body_0=3)
    assert sum(site.body_ref == STAR for site in plan.sites) == 2
    seen = Counter()
    for good in all_goods():
        found = ways_to_sell(plan, bodies, system, BASE, good)
        for way in found.ways:
            assert way.where == 'here' and {build.body_ref for build in way.builds} == {STAR}, good
            seen[len(way.builds)] += 1
        assert found.ways or found.already or found.cannot.get('here'), good
        assert found.cannot.get('elsewhere') in (None, 'not_enough_room'), good
    # One military installation at the star was "on other bodies": a weak link, which it is not.
    (way,) = ways_to_sell(plan, bodies, system, BASE, 'nonlethalweapons').ways
    assert [build.facility_id for build in way.builds] == ['orbital_installation_military']
    assert dict(way.after)['Military'] > dict(way.before).get('Military', 0) + 0.05
    assert seen[1] >= 10, seen


def test_what_the_page_is_tested_with_is_what_the_route_says() -> None:
    """The web app's own tests of the words for such a base read answers
    recorded from this route. They stay what it says."""
    recorded = json.loads((ROOT / 'apps/web/src/lib/features/plan/__fixtures__/plan-sell-belt.json').read_text(
        encoding='utf-8'))['answers']
    assert {name.split(':')[0] for name in recorded} == {BASE} and len(recorded) == 3

    async def scenario(client):
        found = {}
        for name in recorded:
            site_id, good = name.split(':')
            found[name] = (await client.post('/api/v1/plan/sell', json={
                'plan': BELT['request'], 'site_id': site_id, 'good': good})).json()
        return found

    assert ask(scenario) == recorded


def test_a_build_for_another_port_goes_to_a_body_with_no_port_before_the_star_of_a_base() -> None:
    """Beside another port a build gives that one a strong link. The star of
    a base in its belt is such a place, though no port stands at the star."""
    plan, bodies, system = belt_inputs(body_0=7, body_22=3)
    # One free slot at a body with no port, and five at the star.
    assert Counter(site.body_ref for site in plan.sites if site.status != 'demolished')['22'] == 2
    ports = {site.body_ref for site in plan.sites if site.facility_id in (
        'coriolis_station', 'dodecahedron_t3', 'orbital_outpost_military', 'orbital_outpost_commercial')}
    assert not ports & {STAR, '22'}
    way = next(way for way in ways_to_sell(plan, bodies, system, 'site-15', 'grain').ways if way.where == 'elsewhere')
    assert [build.body_ref for build in way.builds] == ['22', *[STAR] * 5]


def test_no_way_says_why() -> None:
    plan, bodies, system = inputs(HR_W)

    def cannot(site_id, good):
        found = ways_to_sell(plan, bodies, system, site_id, good)
        assert found.ways == ()
        return found.cannot, found.sold_at

    # Composites are for ports on the ground, and one of the plan's is.
    assert cannot('site-01', 'cmmcomposite') == ({'here': 'only_on_ground'}, ('site-07',))
    assert cannot('site-07', 'insulatingmembrane')[0] == {'here': 'only_in_orbit'}
    # A second outpost at a body gives its economy to the first.
    assert cannot('site-08', 'steel')[0] == {'here': 'passes_its_goods_on'}
    assert cannot('site-05', 'steel')[0] == {'here': 'no_room', 'elsewhere': 'too_many_builds'}
    unplaced = replace(plan, sites=tuple(
        replace(site, body_ref=None) if site.site_id == 'site-06' else site for site in plan.sites))
    assert ways_to_sell(unplaced, bodies, system, 'site-06', 'robotics').cannot == {'here': 'not_placed'}


def test_with_room_for_more_than_is_tried_it_is_not_the_slots_that_are_short() -> None:
    """A port with two economies of its own: weak links for a third would have
    to outgrow one of them, and only eight builds are tried."""
    port = Site('port', 'coriolis_station', '1', 'orbital', 'complete')
    bodies = tuple(Body(str(number), 1 if number == 1 else 0, 0 if number == 1 else 8, True, False)
                   for number in range(1, 10))
    system = [EconomyBody(body.body_ref, kind='icy_body', geological_signals=1) for body in bodies]

    def cannot(plan: Plan) -> dict:
        found = ways_to_sell(plan, system, EconomySystem(), 'port', 'grain')
        assert found.ways == ()
        return dict(found.cannot)

    plan = Plan(1, bodies, (port,))
    # 64 free slots on the other bodies, none here.
    assert cannot(plan) == {'here': 'no_room', 'elsewhere': 'too_many_builds'}
    # With two they are what is short.
    few = tuple(replace(body, surface_slots=2 if body.body_ref == '2' else 0) for body in bodies)
    assert cannot(replace(plan, bodies=few)) == {'here': 'no_room', 'elsewhere': 'not_enough_room'}


def test_a_good_no_port_is_sure_to_sell_is_given_its_best_chance() -> None:
    """Grain on the ground: about six farm ports in ten have it."""
    plan, bodies, system = inputs(PRAEA)
    rule = all_goods()['grain'].surface
    assert set(rule.made_by) == {'Agriculture'} and 0.4 < rule.surest < 0.7
    port = next(site for site in plan.sites if site.site_id == 'site-08')
    roomy = replace(plan, bodies=tuple(
        replace(body, surface_slots=9) if body.body_ref == port.body_ref else body for body in plan.bodies))
    way = next(way for way in ways_to_sell(roomy, bodies, system, 'site-08', 'grain').ways if way.where == 'here')
    assert (way.good.word, way.good.chance) == ('perhaps', round(100 * rule.surest))
    assert 'Agriculture' in [name for name, _ in way.after[:2]]


def test_ways_that_can_be_built_come_first_and_the_ones_that_cannot_say_so() -> None:
    plan, bodies, system = inputs(HR_W)
    for good in all_goods():
        ways = ways_to_sell(plan, bodies, system, 'site-01', good).ways
        assert [way.blocked for way in ways] == sorted(way.blocked for way in ways), good
        assert all(way.reasons for way in ways if way.blocked)
        assert len({way.builds for way in ways}) == len(ways)


def test_a_demolished_or_unknown_port_is_refused() -> None:
    plan = page_plan(HR_W)

    async def scenario(client):
        return [await client.post('/api/v1/plan/sell', json=body) for body in (
            {'plan': plan, 'site_id': 'nowhere', 'good': 'steel'},
            {'plan': plan, 'site_id': 'site-01', 'good': 'gold'},
            {'plan': plan, 'site_id': 'site-02', 'good': 'steel'},
            {'plan': dict(plan, sites=[dict(plan['sites'][0], facility_id='refinery', slot_kind='surface')]),
             'site_id': 'site-01', 'good': 'steel'},
            {'plan': plan, 'site_id': 'site-01'})]

    answers = ask(scenario)
    assert [answer.status_code for answer in answers] == [400, 400, 400, 400, 422]
    assert [answer.json()['issues'][0]['code'] for answer in answers[:3]] == ['UNKNOWN_PORT_OR_GOOD'] * 3


def test_the_engine_is_asked_a_bounded_number_of_times(monkeypatch) -> None:
    """The work is small on any plan: it is done on the Pi."""
    from edfinder_api.cpe import sell

    asked = Counter()

    def counted(*args):
        asked['economies'] += 1
        return evaluate_economies(*args)
    monkeypatch.setattr(sell, 'evaluate_economies', counted)
    most = 0
    for name in (HR_W, PRAEA):
        plan, bodies, system = inputs(name)
        for port in ('site-01', 'site-05'):
            for good in all_goods():
                asked.clear()
                ways_to_sell(plan, bodies, system, port, good)
                most = max(most, asked['economies'])
    assert most <= 80, most
