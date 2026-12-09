"""Plan's engine against the markets the game shows for real, finished ports.

Each system in ``tests/fixtures/real_markets/markets.json`` is worked out as
the Plan page would, and every economy figure of every port with a market is
set beside the figure the game showed (see the README there). The fixture holds
the cases the rulebook release ``edfinder.2`` changed: the terraformable boost
to Agriculture (RB-0018) and the specialised ports' own economies (RB-0009).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps' / 'api' / 'src'))

from edfinder_api.cpe import EconomyBody, EconomySystem, Site, evaluate_economies  # noqa: E402

SYSTEMS = json.loads((ROOT / 'tests' / 'fixtures' / 'real_markets' / 'markets.json').read_text(encoding='utf-8'))['systems']


def worked_out(system):
    bodies = tuple(EconomyBody(**body) for body in system['bodies'])
    sites = tuple(Site(item['site_id'], item['facility_id'], item['body_ref'], item['slot_kind'], 'complete')
                  for item in system['sites'])
    economy_system = EconomySystem(
        reserve=system['reserve'], has_black_hole=system['has_black_hole'],
        has_white_dwarf=system['has_white_dwarf'], has_neutron_star=system['has_neutron_star'],
    )
    return {port.site_id: port for port in evaluate_economies(sites, bodies, economy_system, 'now').ports}


@pytest.mark.parametrize('system', SYSTEMS, ids=[item['system'] for item in SYSTEMS])
def test_every_economy_figure_matches_the_game(system) -> None:
    ports = worked_out(system)
    # A market also belongs to some facilities (a settlement, say) that are not
    # ports: only ports have economies to set beside it.
    compared = [site_id for site_id in system['markets'] if site_id in ports]
    assert compared, 'a system with no port market proves nothing'
    for site_id in compared:
        ours = {item.name: round(item.strength * 100) for item in ports[site_id].economies}
        facility_id = next(item['facility_id'] for item in system['sites'] if item['site_id'] == site_id)
        assert {name: value for name, value in ours.items() if value} == \
            {name: value for name, value in system['markets'][site_id].items() if value}, (system['system'], facility_id)


def test_the_fixture_holds_what_this_release_changed() -> None:
    # Without these, the file would pass on rules that did not change.
    facilities = {item['facility_id'] for system in SYSTEMS for item in system['sites']
                  if item['site_id'] in system['markets']}
    assert {'surface_planetary_port_outpost_industrial', 'surface_planetary_port_outpost_scientific',
            'asteroid_base'} <= facilities
    terraformable_ports = {
        system['system'] for system in SYSTEMS for item in system['sites']
        if item['site_id'] in system['markets']
        and any(body['terraformable'] for body in system['bodies'] if body['body_ref'] == item['body_ref'])
        and 'Agriculture' in system['markets'][item['site_id']]
    }
    assert len(terraformable_ports) >= 2
