"""Plan's cargo figures (apps/api/src/cpe/cargo.py): what each facility takes
to build, from the Commodities tab of DaftMav's "Colonization Construction"
sheet, version 3.4.

Every number checked here is a cell of that sheet. The file is checked against
the sheet's own totals (each structure's, and its combined ones), which were
read from other cells than the amounts they add up.

Needs no database.
"""
from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps' / 'api' / 'src'))

from edfinder_api.cpe import cargo  # noqa: E402
from edfinder_api.cpe.catalogue import planner_facilities  # noqa: E402
from edfinder_api.domain import facilities  # noqa: E402

FILE = ROOT / 'apps' / 'api' / 'src' / 'cpe' / 'data' / 'cargo.json'
# The 55 goods Haul counts as construction goods. That list was made from
# another source (BGS-Tally: THIRD_PARTY_NOTICES.md), not from the sheet.
CONSTRUCTION_GOODS = ROOT / 'apps' / 'importer' / 'src' / 'spansh_delta' / 'construction_goods.txt'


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


def test_each_figure_adds_up_to_the_sheets_own_total_for_that_structure():
    for facility_id, entry in figures().items():
        for kind in (entry, entry.get('first_port')):
            if kind is None:
                continue
            amounts = kind['goods'].values()
            assert all(type(amount) is int and amount > 0 for amount in amounts), facility_id
            # ``tonnes`` is the sheet's row 7; the goods are its rows 9 to 74.
            assert kind['tonnes'] == sum(amounts), facility_id


def test_the_figures_add_up_to_the_sheets_combined_totals():
    found = figures()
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
                     if template.is_port and template.needs_orbital}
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
