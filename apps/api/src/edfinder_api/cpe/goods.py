"""What a port sells: the 55 goods construction sites ask for.

The rule rests on RB-0021 (a port's two strongest economies are protected)
and on what real colony ports had on sale (data/goods.json, made by
scripts/dev/measure_what_ports_sell.py; the evidence is in
docs/development/what-ports-sell.md):

- a good made by one of the port's two strongest economies is on sale;
- made by a weaker one, it is on sale if no economy there uses it up, and the
  more there is to use it, the less often it is;
- made by none of them, it is not on sale.

How strong an economy is does not come into it, only its place. Nothing here
says how much is on sale.

This is kept apart from the rulebook on purpose. The rulebook's release tag
is part of the version of Find's facts (find_numbers.py), so a new one starts
a fill of every row on the Pi. The goods have a release of their own, and
Find's facts do not read them (tests/test_cpe_goods.py holds that).
"""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from functools import cache, lru_cache
from pathlib import Path
from types import MappingProxyType
from typing import Any, Literal

from .catalogue import planner_facilities
from .economy import PortEconomy
from .plan import Site

Place = Literal['orbital', 'surface']
Word = Literal['sells', 'perhaps', 'too_close', 'no']
# A real port sells a good this often, or this seldom, before it is said
# without a "perhaps".
SURE = 0.97
NEVER = 0.03
# Fewer real ports than this say nothing by themselves.
FEWEST = 10
# How much the users of a good outweigh its maker, where the bands of
# ``GoodRule.used`` end: half as strong, as strong, twice, five times, more.
USE_BANDS = (0.5, 1.0, 2.0, 5.0)


@dataclass(frozen=True)
class Seen:
    """Of ``ports`` real ports, how many had the good on sale."""

    sold: int
    ports: int

    @property
    def share(self) -> float:
        return self.sold / self.ports if self.ports else 0.0


@dataclass(frozen=True)
class GoodRule:
    """One good in one place. ``made_by``: each economy that makes it, with
    how the good stood where that economy was one of the two strongest and
    no other maker was there. ``used_by``: the economies that use it up.
    ``unused``: a weaker economy makes it and none there uses it. ``used``:
    the same where some do, by how much they outweigh it (``USE_BANDS``)."""

    made_by: Mapping[str, Seen]
    used_by: frozenset[str]
    unused: Seen
    used: tuple[Seen, ...]

    @property
    def surest(self) -> float:
        """The share of the economy that makes it most surely."""
        return max((seen.share for seen in self.made_by.values()), default=0.0)


@dataclass(frozen=True)
class Good:
    """``only_under``: the governments under which it is legal to sell, where
    real ports never sold it under any other; empty for all."""

    symbol: str
    orbital: GoodRule
    surface: GoodRule
    only_under: tuple[str, ...]

    def rule(self, place: Place) -> GoodRule:
        return self.orbital if place == 'orbital' else self.surface


@dataclass(frozen=True)
class GoodAt:
    """How one good stands at one port. ``chance``: in how many of a hundred
    real ports like it the good was on sale, for ``perhaps``."""

    word: Word
    chance: int | None = None


@dataclass(frozen=True)
class PortGoods:
    """``deciding``: the economies whose goods are protected, strongest first
    (fewer than two where others are level with the second). ``level``: those
    level for the last protected place. ``lead``: how far the second
    is ahead of the third, in points; None where there is no third, or no
    clear second."""

    goods: Mapping[str, GoodAt]
    deciding: tuple[str, ...]
    level: tuple[str, ...]
    lead: int | None

    def having(self, word: Word) -> tuple[str, ...]:
        return tuple(symbol for symbol, good in self.goods.items() if good.word == word)


@cache
def _file() -> Mapping[str, Any]:
    path = Path(__file__).parent / 'data' / 'goods.json'
    return json.loads(path.read_text(encoding='utf-8'))


def _rule(entry: Mapping[str, Any]) -> GoodRule:
    return GoodRule(
        MappingProxyType({name: Seen(*seen) for name, seen in entry['made_by'].items()}),
        frozenset(entry['used_by']), Seen(*entry['unused']), tuple(Seen(*seen) for seen in entry['used']),
    )


def goods_from(data: Mapping[str, Any]) -> Mapping[str, Good]:
    """The table of a goods file, by the game's own name for each good."""
    return MappingProxyType({
        symbol: Good(symbol, _rule(entry['orbital']), _rule(entry['surface']), tuple(entry.get('only_under', ())))
        for symbol, entry in data['goods'].items()
    })


@cache
def all_goods() -> Mapping[str, Good]:
    return goods_from(_file())


def goods_read() -> Mapping[str, Any]:
    """Which real ports the table is from: ``release``, the first and last
    day they were read, and how many."""
    return MappingProxyType({'release': _file()['release'], **_file()['read']})


def _word(share: float) -> GoodAt:
    if share >= SURE:
        return GoodAt('sells')
    if share <= NEVER:
        return GoodAt('no')
    return GoodAt('perhaps', round(share * 100))


def _weaker(rule: GoodRule, weight: float) -> float | None:
    """How often the good was on sale where only a weaker economy makes it and
    its users outweigh it this much (0: none is there). None where too few
    real ports were like that to say."""
    if weight == 0:
        return rule.unused.share if rule.unused.ports >= FEWEST else None
    band = sum(weight >= edge for edge in USE_BANDS)
    # A band with too few ports is told by the next heavier one, else by the
    # nearest lighter one.
    for seen in (*rule.used[band:], *reversed(rule.used[:band])):
        if seen.ports >= FEWEST:
            return seen.share
    return None


def port_goods(
    economies: Iterable[tuple[str, float]], place: Place, table: Mapping[str, Good] | None = None,
) -> PortGoods:
    """How each good stands at a port with these economies, each as (name,
    strength)."""
    # Whole points, so that two figures the game shows alike are level.
    ranked = tuple(sorted(
        ((name, round(strength * 100)) for name, strength in economies if round(strength * 100) > 0),
        key=lambda item: (-item[1], item[0])))
    return _known(ranked, place) if table is None else _work_out(ranked, place, table)


@lru_cache(maxsize=4096)
def _known(ranked: tuple[tuple[str, int], ...], place: Place) -> PortGoods:
    """One change to a plan leaves most of its ports as they were, so most of
    what a check asks has just been worked out."""
    return _work_out(ranked, place, all_goods())


def _work_out(ranked: tuple[tuple[str, int], ...], place: Place, table: Mapping[str, Good]) -> PortGoods:
    points = dict(ranked)
    third = ranked[2][1] if len(ranked) > 2 else 0
    deciding = tuple(name for name, value in ranked[:2] if value > third)
    level = tuple(name for name, value in ranked if value == third) if len(deciding) < min(2, len(ranked)) else ()
    lead = points[deciding[-1]] - third if len(deciding) == 2 and third else None

    found: dict[str, GoodAt] = {}
    for symbol, good in table.items():
        rule = good.rule(place)
        makers = [name for name in points if name in rule.made_by]
        if not makers:
            found[symbol] = GoodAt('no')
            continue
        share = max((rule.made_by[name].share for name in makers if name in deciding), default=0.0)
        weaker = [name for name in makers if name not in deciding]
        if share < SURE and weaker:
            users = sum(points[name] for name in rule.used_by if name in points)
            seen = _weaker(rule, users / sum(points[name] for name in weaker))
            # An economy that only now and then makes a good that another
            # makes for certain does not make it more often for being weaker.
            best = max(rule.made_by[name].share for name in weaker)
            if seen is not None and seen * best > share:
                share = seen * best if best < SURE <= rule.surest else seen
            if share < SURE and best >= SURE and any(name in level for name in weaker):
                found[symbol] = GoodAt('too_close')
                continue
            if share == 0 and seen is None:
                found[symbol] = GoodAt('perhaps')
                continue
        said = _word(share)
        # Plan does not know who will run the port, so a good that only some
        # governments allow is never more than a perhaps.
        found[symbol] = GoodAt('perhaps') if good.only_under and said.word != 'no' else said
    return PortGoods(MappingProxyType(found), deciding, level, lead)


# -- ports whose market is closed until something opens it ----------------------------

# The sheet's words for it, on each build that opens such a market, and the
# ports it means. Spansh's stations bear it out (22 December 2026): of the
# orbital outposts it saw without a market, every one was one of these three,
# and the planetary scientific outposts all had one. A system's first port is
# never one of them: of 4,341 criminal, scientific and military outposts that
# were the first or only port of their colony, all but 53 had a market, and 40
# of those stood in a system whose state shuts every port's (27 December 2026,
# docs/development/what-ports-sell.md).
_OPENS = 'Commodities at Pirate, Scientific or Military Outposts'
CLOSED_AT_FIRST = frozenset({'orbital_outpost_criminal', 'orbital_outpost_scientific', 'orbital_outpost_military'})


@cache
def market_openers() -> Mapping[str, tuple[str, ...]]:
    """The builds that open those markets: ``linked`` by a strong link, so at
    the port's own body; ``system`` from anywhere in the system."""
    found: dict[str, list[str]] = {'linked': [], 'system': []}
    for facility_id, template in sorted(planner_facilities().items()):
        for unlock in template.stat_effects.get('unlocks') or ():
            if _OPENS in unlock['description']:
                found['linked' if unlock['type'] == 'Strong Link Unlock' else 'system'].append(facility_id)
    return MappingProxyType({kind: tuple(ids) for kind, ids in found.items()})


def closed_markets(sites: Sequence[Site], ports: Sequence[PortEconomy], first: str) -> frozenset[str]:
    """The ports that may have no market yet. ``ports`` are the engine's, and
    ``sites`` those it counted for them. ``first``: the system's first port,
    which has one from the start; it is the plan's first site, and not always
    among ``sites``, as only the finished ones may be counted."""
    openers = market_openers()
    if any(site.facility_id in openers['system'] for site in sites):
        return frozenset()
    linked = {site.body_ref for site in sites if site.facility_id in openers['linked'] and site.body_ref is not None}
    facility = {site.site_id: site.facility_id for site in sites}
    return frozenset(
        port.site_id for port in ports if port.site_id != first
        # Links in orbit go to the body's main port alone (RB-0020, RB-0029).
        and facility[port.site_id] in CLOSED_AT_FIRST and not (port.role == 'main' and port.body_ref in linked)
    )


def goods_of(port: PortEconomy, place: Place, table: Mapping[str, Good] | None = None) -> PortGoods:
    """``port_goods`` for one of the engine's ports."""
    return port_goods(((economy.name, economy.strength) for economy in port.economies), place, table)
