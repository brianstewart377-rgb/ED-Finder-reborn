"""What each facility takes to build: tonnes of each good.

The figures are from the Commodities tab of DaftMav's "Colonization
Construction" sheet (THIRD_PARTY_NOTICES.md): one for each kind of facility.
Six of them are not the sheet's: real sites of those kinds ask for something
else, and the file has what they ask, with the sheet's figure beside it
(``source.corrected``). A real site asks a little more or less than the figure
here, so each is an estimate until that site's own list is known.

A system's first port takes more than the same port built later. The sheet
has that figure for the eleven ports that can be a first port, all of them in
orbit.
"""

from __future__ import annotations

import json
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from types import MappingProxyType
from typing import Any

from .plan import Site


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


@dataclass(frozen=True)
class SiteCargo:
    """What one planned site takes. ``later_tonnes``: for a first port that
    is counted at the sheet's first-port figure, what the same port takes
    when it is not the first; otherwise None."""

    site_id: str
    facility_id: str
    cargo: Cargo
    later_tonnes: int | None = None


@dataclass(frozen=True)
class PlanCargo:
    """``first_port``: the system's first port, while it is only planned.
    ``sites``: every other planned site, in the plan's order. ``goods`` and
    ``tonnes``: what those other sites take together."""

    first_port: SiteCargo | None
    sites: tuple[SiteCargo, ...]
    goods: Mapping[str, int]
    tonnes: int


@cache
def _file() -> Mapping[str, Any]:
    path = Path(__file__).parent / 'data' / 'cargo.json'
    return json.loads(path.read_text(encoding='utf-8'))


def _cargo(entry: Mapping[str, Any]) -> Cargo:
    return Cargo(entry['tonnes'], MappingProxyType(dict(entry['goods'])))


@cache
def _figures() -> Mapping[str, FacilityCargo]:
    return MappingProxyType({
        facility_id: FacilityCargo(
            _cargo(entry),
            _cargo(entry['first_port']) if 'first_port' in entry else None,
        )
        for facility_id, entry in _file()['facilities'].items()
    })


def facility_cargo(facility_id: str) -> FacilityCargo:
    """What a facility takes to build; an unknown id raises KeyError."""
    return _figures()[facility_id]


@cache
def good_names() -> Mapping[str, str]:
    """The English name of each of the 55 goods, as Haul shows it."""
    return MappingProxyType(dict(_file()['goods']))


def figures_source() -> str:
    """Whose figures these are, to say beside them."""
    source = _file()['source']
    return f"{source['name']}, version {source['spreadsheet_version']}"


def plan_cargo(sites: Sequence[Site]) -> PlanCargo:
    """What the sites that are still only planned take to build.

    A site being built is left out: the game says what it still needs, and
    Haul keeps that. A plan's first site is the system's first port, and is
    counted at the first-port figure where the sheet has one.
    """
    first_port: SiteCargo | None = None
    others: list[SiteCargo] = []
    goods: Counter[str] = Counter()
    for number, site in enumerate(sites):
        if site.status != 'planned':
            continue
        figure = facility_cargo(site.facility_id)
        if number == 0:
            first = figure.as_first_port
            first_port = SiteCargo(
                site.site_id, site.facility_id, first or figure.cargo,
                figure.cargo.tonnes if first else None,
            )
            continue
        others.append(SiteCargo(site.site_id, site.facility_id, figure.cargo))
        goods.update(figure.cargo.goods)
    return PlanCargo(first_port, tuple(others), MappingProxyType(dict(goods)), sum(goods.values()))
