"""Whether a building site will be a port, by its goods: haul/becomes.py.

The two real lists are EDDI's (tests/fixtures/haul). All others are the sheet's
own figures.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from edfinder_api.cpe.cargo import facility_cargo
from edfinder_api.cpe.catalogue import planner_facilities
from edfinder_api.haul import becomes, readings

FIXTURES = Path(__file__).parent / "fixtures/haul"


def lists(facility_id: str) -> list[dict[str, int]]:
    figure = facility_cargo(facility_id)
    return [dict(one.goods) for one in (figure.cargo, figure.as_first_port) if one]


def needs(goods: dict[str, int]) -> list[dict]:
    return [{"symbol": good, "required": tonnes, "provided": 0} for good, tonnes in goods.items()]


@pytest.mark.parametrize("facility_id", sorted(planner_facilities()))
def test_every_facilitys_own_list_tells_a_port_from_the_rest(facility_id):
    assert [becomes.becomes_port(needs(one)) for one in lists(facility_id)] == [
        planner_facilities()[facility_id].is_port] * len(lists(facility_id))


def test_no_ports_list_is_near_an_installations():
    ports, others = [], []
    for facility_id, template in planner_facilities().items():
        (ports if template.is_port else others).extend(lists(facility_id))
    nearest = min(min(becomes.apart(one, other), becomes.apart(other, one)) for one in ports for other in others)
    # What the module says of it, and far more than what is taken as alike.
    assert 0.61 < nearest < 0.63 and nearest > 10 * becomes.ALIKE


def test_the_real_lists_are_ports_and_one_like_nothing_is_not_known():
    found = []
    for line in (FIXTURES / "eddi-colonisation-samples.jsonl").read_text(encoding="utf-8").splitlines():
        entry = json.loads(line)
        if entry.get("event") == "ColonisationConstructionDepot" and entry["ResourcesRequired"]:
            asked = {readings.symbol_of(one["Name"]): one["RequiredAmount"] for one in entry["ResourcesRequired"]}
            found.append(becomes.becomes_port(needs(asked)))
    assert found and all(found)
    assert becomes.becomes_port([]) is None
    assert becomes.becomes_port(needs({"steel": 4000, "titanium": 100})) is None
