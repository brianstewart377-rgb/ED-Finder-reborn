"""What is kept of a journal line, and what the lines say of who was first.

No database: the page's list of fields against the site's own, and the reading
of real lines (tests/fixtures/journal and tests/fixtures/eddn_bodies).
"""
from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from pathlib import Path

import pytest

from edfinder_api.journal.event_contract import _PARSER_PAYLOAD_FIELDS, JOURNAL_READER, strip_payload
from edfinder_api.journal.firsts import bodies_from
from tests.helpers.eddn_bodies import AIRLESS, line

ROOT = Path(__file__).resolve().parents[1]
PAGE = (ROOT / 'packages/planner-core/src/journal/journalParser.ts').read_text(encoding='utf-8')
SALES_AND_A_STEP = {row['event']: row for row in map(json.loads, (
    ROOT / 'tests/fixtures/journal/eddi-journal-samples.jsonl').read_text(encoding='utf-8').splitlines())}


def test_the_page_and_the_site_keep_the_same_fields_and_name_the_same_reader():
    block = PAGE.split('export const EVENT_PAYLOAD_FIELDS')[1].split('\n};')[0]
    page = {name: re.findall(r"'(\w+)'", fields)
            for name, fields in re.findall(r'^  (\w+): \[(.*?)\],$', block, flags=re.M)}
    assert page == {name: list(fields) for name, fields in _PARSER_PAYLOAD_FIELDS.items()}
    assert re.search(r"JOURNAL_PARSER_VERSION = '([^']+)'", PAGE).group(1) == JOURNAL_READER


@pytest.mark.parametrize('written, field, value', [
    (AIRLESS, 'TidalLock', True),
    (line('ScanOrganic', ScanType='Log'), 'WasLogged', False),
    (line('CodexEntry', EntryID=2440503), 'IsNewEntry', True),
    (SALES_AND_A_STEP['SellExplorationData'], 'TotalEarnings', 65018),
])
def test_a_new_field_of_a_real_line_is_kept(written, field, value):
    kept, _ = strip_payload(written['event'], written)
    assert written[field] == value and kept[field] == value


def test_a_line_without_the_field_does_not_gain_it():
    assert 'WasFootfalled' not in AIRLESS
    assert 'WasFootfalled' not in strip_payload('Scan', AIRLESS)[0]


# -- who was first -------------------------------------------------------------------


def said(event: str, day: int, *, body: str = '13', **fields) -> dict:
    """One row as the database gives it, on a day of March 2023."""
    row = dict.fromkeys(('body_name', 'discovered', 'mapped', 'walked', 'on_planet', 'on_station', 'scan_type',
                         'species', 'star_type', 'planet_class', 'terraform_state', 'earth_masses', 'arrival_ls'))
    return {**row, 'event_type': event, 'event_timestamp': datetime(2023, 3, day, tzinfo=UTC), 'body_id': body,
            **fields}


def scanned(day: int, **changes) -> dict:
    """The real scan's own three facts. It is from before the game wrote
    WasFootfalled, so ``walked`` is not known unless a test CHANGES the line:
    no real one that has the field is at hand."""
    return said('Scan', day, **{'body_name': AIRLESS['BodyName'], 'discovered': AIRLESS['WasDiscovered'],
                                'mapped': AIRLESS['WasMapped'], 'walked': AIRLESS.get('WasFootfalled'),
                                'planet_class': AIRLESS['PlanetClass'], 'terraform_state': AIRLESS.get('TerraformState'),
                                'earth_masses': AIRLESS.get('MassEM'), 'arrival_ls': AIRLESS.get('DistanceFromArrivalLS'), **changes})


def states(*rows) -> tuple:
    (body,) = bodies_from(rows)
    return tuple(body[fact] and body[fact]['state'] for fact in ('discovered', 'mapped', 'walked'))


def test_the_real_scan_was_discovered_not_mapped_and_does_not_say_who_walked():
    (body,) = bodies_from([scanned(25)])
    assert body == {
        'frontier_body_id': '13', 'body_name': 'Flyae Drye HT-X b48-1 A 4',
        'discovered': {'state': 'already', 'scanned_at': '2023-03-25T00:00:00+00:00'},
        'mapped': {'state': 'nobody_yet', 'scanned_at': '2023-03-25T00:00:00+00:00'},
        'walked': None,
        'done': {'scanned': True, 'mapped': False, 'landed': False, 'sampled': []},
        # A small rock with no air: its map is worth no detour.
        'star_or_planet': True, 'worth_mapping': None,
    }


def test_nobody_before_the_member_and_the_member_did_it():
    step = {'on_planet': SALES_AND_A_STEP['Disembark']['OnPlanet'], 'on_station': SALES_AND_A_STEP['Disembark']['OnStation']}
    assert states(scanned(25, discovered=False, walked=False), said('SAAScanComplete', 26),
                  said('Disembark', 27, **step)) == ('first', 'first', 'first')


def test_a_landing_alone_or_a_walk_on_a_station_is_not_a_first_footfall():
    assert states(scanned(25, walked=False), said('Touchdown', 26))[2] == 'nobody_yet'
    assert states(scanned(25, walked=False), said('Disembark', 26, on_planet=True, on_station=True))[2] == 'nobody_yet'


def test_the_first_scan_counts_not_the_one_after_the_member_sold_the_data():
    assert states(scanned(25, discovered=False), said('SAAScanComplete', 25),
                  scanned(28, discovered=True, mapped=True))[:2] == ('first', 'first')


def test_already_done_is_not_said_when_it_may_have_been_the_member():
    # An old scan and an old landing, then a scan that has the field: whoever
    # had walked there by then may have been the member.
    assert states(scanned(1), said('Touchdown', 2), scanned(25, walked=True))[2] is None
    assert states(said('SAAScanComplete', 1), scanned(25, mapped=True))[1] is None
    assert states(scanned(1, discovered=None), scanned(25, discovered=True))[0] is None
    assert states(scanned(1), scanned(25, walked=True))[2] == 'already'


@pytest.mark.parametrize('odd', ['false', 0, None, {}])
def test_anything_but_a_plain_yes_or_no_is_not_known(odd):
    assert states(scanned(25, walked=odd))[2] is None
