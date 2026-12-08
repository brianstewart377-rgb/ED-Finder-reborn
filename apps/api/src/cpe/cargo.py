"""What each facility takes to build: tonnes of each good.

The figures are from the Commodities tab of DaftMav's "Colonization
Construction" sheet (THIRD_PARTY_NOTICES.md): one for each kind of facility.
A real site asks a little more or less than the sheet's figure, so each is an
estimate until that site's own list is known.

A system's first port takes more than the same port built later. The sheet
has that figure for the eleven ports that can be a first port, all of them in
orbit.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from types import MappingProxyType
from typing import Any


@dataclass(frozen=True)
class Cargo:
    """``goods``: tonnes of each good, by the game's own name for it (as in
    a journal: ``liquidoxygen``). ``tonnes``: all of them together."""

    tonnes: int
    goods: Mapping[str, int]


@dataclass(frozen=True)
class FacilityCargo:
    """``cargo``: what the facility takes. ``as_first_port``: what it takes
    as a system's first port; None where the sheet has no such figure."""

    cargo: Cargo
    as_first_port: Cargo | None


def _cargo(entry: Mapping[str, Any]) -> Cargo:
    return Cargo(entry['tonnes'], MappingProxyType(dict(entry['goods'])))


@cache
def _figures() -> Mapping[str, FacilityCargo]:
    path = Path(__file__).parent / 'data' / 'cargo.json'
    data = json.loads(path.read_text(encoding='utf-8'))
    return MappingProxyType({
        facility_id: FacilityCargo(
            _cargo(entry),
            _cargo(entry['first_port']) if 'first_port' in entry else None,
        )
        for facility_id, entry in data['facilities'].items()
    })


def facility_cargo(facility_id: str) -> FacilityCargo:
    """What a facility takes to build; an unknown id raises KeyError."""
    return _figures()[facility_id]
