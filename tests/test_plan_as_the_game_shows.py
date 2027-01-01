"""No economy of a port is sent above 999%, because the game shows no more.

Of 13,290 market readings seven read exactly 999 and none read more, while
Plan's engine goes on adding: a port with fourteen mining outposts round it
comes out at 1,120% Extraction. What a page is sent stops where the game
does (``as_the_game_shows`` in routers/plan.py): Plan's check, "I want it to
sell" and "Work it out for me". The engine itself keeps the whole figure,
because the layout solver adds the parts up and refuses any answer that
differs from the engine's, and the parts are sent whole.

Needs no database.
"""
from __future__ import annotations

import os
import sys
from dataclasses import replace
from pathlib import Path

import pytest

os.environ.setdefault('CORS_ORIGINS', 'https://plan-game-shows-test.invalid')

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps' / 'api' / 'src'))
sys.path.insert(0, str(ROOT / 'tests'))

import test_plan_propose as propose_tests  # noqa: E402
import test_plan_sell as sell_tests  # noqa: E402
from edfinder_api.cpe import EconomyBody, EconomySystem, Site, evaluate_economies  # noqa: E402
from edfinder_api.cpe.sell import ways_to_sell  # noqa: E402
from edfinder_api.routers import plan as plan_route  # noqa: E402
from edfinder_api.routers import plan_propose as propose_route  # noqa: E402
from edfinder_api.routers import plan_sell as sell_route  # noqa: E402

a_member = propose_tests.a_member


def mining_port(outposts: int):
    """A Coriolis at a rocky body with so many mining outposts round it."""
    body = EconomyBody(body_ref='A', kind='rocky_body', tidally_locked=False, volcanism=False,
                       terraformable=False, geological_signals=0, biological_signals=0)
    sites = (Site('port', 'coriolis_station', 'A', 'orbital', 'complete'),
             *(Site(f'mine-{number}', 'orbital_installation_mining_outpost', 'A', 'orbital', 'complete')
               for number in range(outposts)))
    (port,) = evaluate_economies(sites, (body,), EconomySystem('pristine'), 'now').ports
    return port


def test_the_engine_goes_past_999_and_what_is_sent_stops_there() -> None:
    port = mining_port(14)
    assert {economy.name: economy.strength for economy in port.economies} == {'Extraction': 11.2, 'Refinery': 1.4}
    sent = plan_route._port_economy(port)
    assert {economy.name: economy.strength for economy in sent.economies} == {'Extraction': 9.99, 'Refinery': 1.4}
    # The parts are sent as the engine has them, so the page can say why.
    extraction = next(economy for economy in sent.economies if economy.name == 'Extraction')
    assert round(sum(item.value for item in extraction.items), 2) == 11.2


@pytest.mark.parametrize(('outposts', 'engine', 'sent'), [(12, 9.6, 9.6), (13, 10.4, 9.99)])
def test_a_figure_under_999_is_sent_as_it_is(outposts, engine, sent) -> None:
    port = mining_port(outposts)
    assert port.economies[0].strength == engine
    assert plan_route._port_economy(port).economies[0].strength == sent
    assert plan_route.as_the_game_shows(9.99) == 9.99 and plan_route.as_the_game_shows(0.0) == 0.0


def test_i_want_it_to_sell_stops_at_999_too() -> None:
    plan, bodies, system = sell_tests.inputs(sell_tests.HR_W)
    found = ways_to_sell(plan, bodies, system, 'site-01', 'powergenerators')
    (way,) = found.ways
    high = replace(way, before=(('HighTech', 10.4), *way.before[1:]), after=(('HighTech', 12.7), *way.after[1:]))
    (sent,) = sell_route._answer(replace(found, ways=(high,))).ways
    assert [(one.name, one.strength) for one in sent.before] == [('HighTech', 9.99), *way.before[1:]]
    assert [(one.name, one.strength) for one in sent.after] == [('HighTech', 9.99), *way.after[1:]]


def test_work_it_out_for_me_stops_at_999_too(monkeypatch, a_member) -> None:
    solved, engine = propose_route._work, []

    def far_past(asked, options, seconds):
        found = solved(asked, options, seconds)
        economies = found['stops'][0]['targets'][0]['economies']
        economies[next(iter(economies))] = 12.7
        engine.extend(list(target['economies'].values()) for stop in found['stops'] for target in stop['targets'])
        return found

    monkeypatch.setattr(propose_route, '_work', far_past)
    answer = propose_tests.ask(propose_tests.hr_w())
    assert answer.status_code == 200, answer.text
    sent = [[one['strength'] for one in target['economies']]
            for stop in answer.json()['stops'] for target in stop['targets']]
    assert engine[0][0] == 12.7 and sent[0][0] == 9.99
    # Every figure under 999% is the engine's own.
    assert sent == [[min(strength, 9.99) for strength in port] for port in engine] and len(sent) > 1
    assert any(0 < strength < 9.99 for port in sent for strength in port)
