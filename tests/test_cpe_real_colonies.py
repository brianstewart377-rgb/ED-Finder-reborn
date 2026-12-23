"""The rules of rulebook release ``edfinder.3`` against real colonies.

``tests/fixtures/real_colonies/figures.json`` holds figures only, with no name
of a system, a station or anyone (the README there; how they were read is in
``docs/development/rulebook-real-colonies.md``):

* ``readings``: what big ports at one kind of body read in the game. Links only
  ever add to a port, so no reading may be under what the engine says such a
  port starts with, and what is over it comes in steps of 5;
* ``systems``: whole systems with every build, whose every figure must match.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps' / 'api' / 'src'))

from edfinder_api.cpe import EconomyBody, EconomySystem, Site, evaluate_economies  # noqa: E402

FIGURES = json.loads((ROOT / 'tests/fixtures/real_colonies/figures.json').read_text(encoding='utf-8'))
READINGS, SYSTEMS = FIGURES['readings'], FIGURES['systems']
STAR = EconomyBody('star', kind='other_star', tidally_locked=False, volcanism=False, geological_signals=0,
                   biological_signals=0)


def lone_port(kind, *, reserve=None, facility='coriolis_station', **facts):
    """What a port with nothing else built starts with, in hundredths, and the engine's notes."""
    known = {'tidally_locked': False, 'volcanism': False, 'terraformable': False, 'geological_signals': 0,
             'biological_signals': 0} | facts
    result = evaluate_economies(
        (Site('port', facility, 'body', 'orbital', 'complete'),),
        (STAR, EconomyBody('body', 'star', kind=kind, **known)), EconomySystem(reserve=reserve), 'now')
    return {item.name: round(item.strength * 100) for item in result.ports[0].economies}, result.notes


def fits(reading, start):
    return reading >= start and (reading - start) % 5 == 0


def test_a_water_giant_gives_what_a_gas_giant_does() -> None:
    start, _ = lone_port('water_giant')
    assert start == {'HighTech': 100, 'Industrial': 140} == lone_port('gas_giant')[0]
    assert len(READINGS['water_giant']) == 16
    assert all(fits(tech, start['HighTech']) and fits(industrial, start['Industrial'])
               for tech, industrial in READINGS['water_giant'])
    # Not only over it: ports with nothing else built read exactly this.
    assert READINGS['water_giant'].count([100, 140]) == 6


def test_an_earth_like_world_counts_as_terraformable() -> None:
    free, locked = (lone_port('earth_like_world', tidally_locked=lock)[0]['Agriculture'] for lock in (False, True))
    assert (free, locked) == (180, 140)
    assert len(READINGS['earth_like']) == 21
    assert all(fits(reading, locked if lock else free) for lock, reading in READINGS['earth_like'])
    assert [False, free] in READINGS['earth_like'] and [True, locked] in READINGS['earth_like']


@pytest.mark.parametrize('kind', ['icy_body', 'rocky_ice_body'])
def test_a_ports_own_agriculture_does_not_go_below_one(kind) -> None:
    start, notes = lone_port(kind, tidally_locked=True, biological_signals=1)
    assert start['Agriculture'] == 100
    assert [note.message for note in notes if note.code == 'floor_applied'] == [
        "Agriculture: a port's own does not go below 1.0 (RB-0028)."]
    # One port of the 34 shows no Agriculture at all.
    readings = [reading for reading in READINGS['icy_and_locked'] if reading]
    assert (len(readings), len(READINGS['icy_and_locked'])) == (33, 34)
    assert all(fits(reading, 100) for reading in readings) and readings.count(100) == 10


def test_a_link_there_still_takes_both_decreases() -> None:
    """A ground port under one in orbit: 0.4 and 0.4 for life, less 0.4 and
    0.4, is nothing, so the link is at its own floor of 0.1."""
    result = evaluate_economies(
        (Site('ground', 'surface_planetary_port_outpost_civilian', 'body', 'surface', 'complete'),
         Site('orbit', 'coriolis_station', 'body', 'orbital', 'complete')),
        (STAR, EconomyBody('body', 'star', kind='icy_body', tidally_locked=True, volcanism=False,
                           geological_signals=0, biological_signals=1)), EconomySystem('pristine'), 'now')
    ports = {port.site_id: {item.name: round(item.strength * 100) for item in port.economies}
             for port in result.ports}
    assert (ports['ground']['Agriculture'], ports['orbit']['Agriculture']) == (100, 110)


def test_a_system_with_no_reserve_level_counts_as_pristine() -> None:
    readings = READINGS['reserve_level_not_recorded']
    kinds = {kind for kind, _, _ in readings}
    starts = {kind: lone_port(kind)[0] for kind in kinds}
    assert starts == {kind: lone_port(kind, reserve='pristine')[0] for kind in kinds}
    assert [note.code for note in lone_port('icy_body')[1]] == ['unknown_reserve']
    # Three of the 120 show nothing of the body's economy, so most likely
    # stand somewhere else.
    readable = [(kind, economy, reading) for kind, economy, reading in readings if reading > 15]
    assert (len(readable), len(readings)) == (117, 120)
    assert all(fits(reading, starts[kind][economy]) for kind, economy, reading in readable)


def test_the_criminal_outposts_baseline_is_measured() -> None:
    economies, notes = lone_port('rocky_body', facility='orbital_outpost_criminal', reserve='pristine')
    assert economies == {'Contraband': 100}
    assert notes == ()
    systems = [system for system in SYSTEMS for site in system['sites']
               if site['facility_id'] == 'orbital_outpost_criminal' and site['site_id'] in system['markets']]
    assert systems and all('Contraband' in {name for market in system['markets'].values() for name in market}
                           for system in systems)


@pytest.mark.parametrize('system', SYSTEMS, ids=[item['system'] for item in SYSTEMS])
def test_every_figure_of_a_whole_system_matches_the_game(system) -> None:
    sites = tuple(Site(item['site_id'], item['facility_id'], item['body_ref'], item['slot_kind'], 'complete')
                  for item in system['sites'])
    result = evaluate_economies(
        sites, tuple(EconomyBody(**body) for body in system['bodies']),
        EconomySystem(system['reserve'], system['has_black_hole'], system['has_white_dwarf'],
                      system['has_neutron_star']), 'now')
    ours = {port.site_id: {item.name: round(item.strength * 100) for item in port.economies if item.strength}
            for port in result.ports}
    assert system['markets']
    for site_id, market in system['markets'].items():
        assert ours[site_id] == market


def test_the_systems_hold_what_this_release_changed() -> None:
    held = {(body['kind'], system['reserve'] is None) for system in SYSTEMS for body in system['bodies']
            for site in system['sites'] if site['site_id'] in system['markets'] and site['body_ref'] == body['body_ref']}
    assert {kind for kind, _ in held} >= {'earth_like_world', 'water_giant'}
    assert any(unknown for _, unknown in held)
