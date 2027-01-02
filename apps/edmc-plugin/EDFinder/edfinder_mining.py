"""Mining for merits: how the hold fills while they mine, whether what was mined gives merits
where the ship is docked, about how many, and after a sale what it gave. It is worked out from the game's own lines, on this PC, and nothing of it is
sent but the sales (``as_sent``), by edfinder_mined.py and only where the member has ticked a box of its own for that.

**Where a hold was mined** the game writes nowhere. It writes one line for each ton that the refinery
makes (``MiningRefined``), so each ton is counted here for the system it came from. Goods that were
bought, came over a carrier, were scooped up or changed ship are counted apart. At the start of EDMC the
journals of the last ``LOOK_BACK_DAYS`` are read for it. At each start of the game its own list of the
hold (the first ``Cargo`` line) is held beside that: where the two differ something was done that
this PC has not seen, and then the good's place is "not known". It is never guessed.

**The rule** is what players say, and all who wrote it down agree; Frontier never has:

- a system that a power holds, one's own or another: mined and sold in the same system;
- a free system: mined in a system that one's own power holds as Fortified, at most 20 ly away, or as a
  Stronghold, at most 30 ly away.

So "no merits" is said where that rule says no, with "players say" beside it, and not where the place of a
hold is not known. Who holds a system and how strongly changes once a week (``TURNS``): what was seen of a place
before that says nothing of it after. Only sales in a system of one's own power were measured; a "yes" anywhere else is the
players' word, and says so. For goods that were on a carrier the players' word is thinner still: "may give none".

**How many**: merits follow the credits of a sale in a straight line, whatever the good and the tons. The
figures are in ``RATES`` with their sources. Each is the same on ED-Finder's Mining page. What the member's own
sales gave takes their place.

**After a sale** the game writes what it gave in a line of its own (``PowerplayMerits``), within some seconds. That line
names neither the good nor the reason, and a weekly reward can come in the same second. So of each line the rise of the
total counts, where that is less than what the line says; and it is given to a sale only where it fits: all sales of
one visit give merits at one rate, a large one a little less at times, and that is not ``FAR`` times from the usual. Where the usual was never measured, several
sales that agree on a rate are believed however far that is. Of a sale that no line came for it is said that
none came; where one came that does not fit, that it is not known whether it was for the sale. What cannot be
seen is another thing's line that fits by chance, with a sale that gave none: so the rate is the middle one of
several visits, and one visit with a single sale that is far from what was measured is not gone by. The rate of each visit is
kept in EDMC's settings on this PC, by the system and by what it can say of others (``kind_of``).

**While they mine**: how full the hold is and when it will be full, by the tons of the last minutes; the limpets
left; the last rock that a prospector limpet read, by the share of the goods in the member's own list; and whether goods
from this system can give merits at all. From the first rock or ton until they leave the ring, and not after some
minutes without either.

Said only to who is pledged to a power and has mined, by the game's own lines. The box for it is in the
settings. What it looks like is in edfinder_panels.py.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import json
import logging
import math
import os
import re
import threading
import time
from pathlib import Path
from typing import Any, Callable, Iterable, NamedTuple, Optional

from edfinder_choices import utc
from edfinder_journal import FID, from_a_beta, not_read, seconds_of, three_numbers
from edfinder_life import millions
from edfinder_panels import GREEN, QUIET, RED, WHITE, Digging, Mined, MinedRow, Note

# Kept by EDMC on this PC: "no" where the member does not want it.
MINING_SETTING, NOT_WANTED = "edfinder_mining_merits", "no"
MINING_BOX = "Mining for merits: my hold and rocks, where it pays, and what each sale gave"
MINING_MEANS = (
    "While you mine: how full your hold is, tons an hour, about when it is full, the limpets left, and the last rock you prospected, with a note "
    "where it has as much of a good as you typed. When you dock with goods you mined: whether they give merits there, why not and where they would, and about how many once "
    "you have opened the market. After a sale: what it gave, by the good and a ton. From your own sales it learns how many credits "
    "one merit takes, and keeps that on this PC. Only if you are pledged to a power. It goes by the game's own lines and files on this PC: where "
    "each ton was mined, the last arrival's word on who holds the system, the market's list, and your merits after each sale. This box sends nothing, and "
    "ED-Finder is asked nothing for it.")

# Credits for one merit. Strengthening: measured in a member's own sales, 43 sales, 2026 and 2027. In five systems, Exploited and
# Stronghold, at 0.20 to 0.40 of the way to the next level, with the member at ranks 8 to 69: 2,560. In one, a Stronghold at 3.3 to
# 3.7, with the member at ranks 89 to 104: 4,100. Nothing between the two. So it is either how far the system is past its level or
# the member's rank, and nobody has told the two apart. What was done for and against the system that week says nothing of it: one
# with nothing done against it and 70,000 points for it paid the best rate.
# A free system: no sale is known, so the least it can give, by Frontier's own percentages: 35% off for strengthening (Update 3, 30
# April 2025) and up to 30% on top (Update 3.4, 3 July 2025), none of it in a free system. 2,560 x 0.65 x 1.30, and 4,100 x 0.65 x 1.30 for
# who may be paid the dear rate, both rounded up.
# Weakening another power's system: nobody has measured it since, so there is no figure.
USUAL, DEAR, FREE, FREE_DEAR = "usual", "dear", "free", "free, dear"
RATES = {USUAL: 2_560, DEAR: 4_100, FREE: 2_200, FREE_DEAR: 3_500}
# The same rule as on ED-Finder's page (apps/web, mining/sum.ts), with the same 35 cases in both tests. The dear rate was only ever seen with both things
# together, a system so far past its level (the second) and a member of this rank; with one of them, or past the first, it may be either.
PAST_FROM, FAR_PAST_FROM, HIGH_RANK = 1.0, 3.0, 85
# How far a system is can be a little below 0, when it is short of its level. Outside of these it is a count gone wrong: below 0
# the game itself writes 4.29 thousand million.
LEAST_PROGRESS, MOST_PROGRESS = -1.0, 100.0
# How far a system of one's own power reaches, in light years, by what the game calls it.
REACH = {"Fortified": 20.0, "Stronghold": 30.0}
REACHES_NOWHERE = ("Exploited",)
FREE_STATES = ("Unoccupied", "Contested")
# Thursdays at 7 in the morning, UTC, the game settles the week: seconds of the first one after the 1st of January 1970, which was a Thursday.
TURNS, A_WEEK = 7 * 3600.0, 7 * 86_400.0
# A market that wants less than so many times the tons pays less for the last of them, players say.
WANTS_TIMES = 4

# What the member's own sales gave, as EDMC keeps it on this PC: of the newest visits so many.
SALES_SETTING, SALES_KEPT = "edfinder_mining_sales", 40
# The merits of a sale come this soon after it, in seconds; and so long after the last sale of a visit it is summed up.
MERITS_WITHIN, SUMMED_UP_AFTER = 5.0, 12.0
# One rate for all sales of a visit, give or take this share, or so many merits where a sale is small.
ONE_RATE, ONE_RATE_MERITS = 0.06, 3
# Of a large sale a part can bring nothing, nobody knows why: of 199 t of platinum about 24 did not. So beside a sale that says what the
# rate is, one that gave down to this share of it is taken for its own too.
A_PART = 0.8
# A line of merits this many times more or less than the usual is not of that sale.
FAR = 3.0
# A visit that sold for less says little of the rate: merits are whole numbers. And of so many visits the middle one counts.
TELLS_FROM, VISITS_COUNTED = 200_000, 5
# How far from what was measured a visit may be that has one sale and no other visit beside it.
ALONE_WITHIN = 1.25
# What a visit gave stays there so long after its last sale, while they are docked.
SHOWN_SECONDS = 300.0

# The goods whose share of a rock is worth a word, and from how many per cent, as the member typed them; and a rock with a
# core. Kept on this PC.
ROCKS_SETTING, ROCKS_USUAL, NO_ROCKS = "edfinder_mining_rocks", "Platinum 25, core", "none"
ROCKS_WORDS = "Tell me about a rock with: {} (25: at least 25% of it. none: never)"
A_CORE = "core"
A_ROCK = re.compile(r"(.*?[^\W\d_])\s*(\d{1,3}(?:[.,]\d+)?)\s*%?")
# What miners keep: the goods that ED-Finder's Mining page has (shared_contracts/mined_goods.py), by the game's names.
MINERS_KEEP = frozenset(("alexandrite", "benitoite", "bertrandite", "bromellite", "gold", "grandidierite", "lowtemperaturediamond", "monazite",
                  "musgravite", "opal", "osmium", "painite", "palladium", "platinum", "praseodymium", "rhodplumsite", "samarium",
                  "serendibite", "silver", "tritium"))
# From how many per cent of the good that the page sent them for, where they typed no figure of their own for it. Ours, as the 25 of platinum.
CAME_FROM = 25.0
# In the words of the stop that the page puts next in EDMC: what to keep, the best first. Up to the end or the next part.
KEEP = re.compile(r"(?:^|\. )Keep: ([^.]+)")
# Tons an hour are counted over the last so many seconds, once there were so many seconds and tons to count.
RATE_OVER, RATE_AFTER, RATE_TONS = 15 * 60.0, 5 * 60.0, 5
# They stopped mining: so long without a rock or a ton.
STOPPED_SECONDS = 10 * 60.0
# Further off than this the hour at which it is full says nothing.
FULL_WITHIN_HOURS = 6
FEW_LIMPETS = 10

LOOK_BACK_DAYS = 14
# Of each journal only the lines of these kinds are taken apart.
READ = ("Commander", "LoadGame", "Fileheader", "Powerplay", "PowerplayRank", "PowerplayJoin", "PowerplayLeave", "PowerplayDefect", "FSDJump",
        "Location", "CarrierJump", "Docked", "Undocked", "Died", "Cargo", "MiningRefined", "Market", "MarketBuy", "MarketSell",
        "CargoTransfer", "CollectCargo", "EjectCargo", "ColonisationContribution", "ShipyardSwap", "ShipyardNew", "PowerplayMerits",
        "ProspectedAsteroid", "SupercruiseEntry", "LaunchDrone")
A_KIND = re.compile(rb'"event" ?: ?"(?:%s)"' % "|".join(READ).encode())
MINED_LINE = re.compile(rb'"event" ?: ?"MiningRefined"')
# A journal that names no commander, with one of these in it: whoever it was sold, mined or went somewhere.
SAYS_WHOSE = ("Commander", "LoadGame", "Fileheader")
# A line this much older than the newest is one that was read already: the game began its journal anew, or a file
# is read again from its start. The PC's clock may be put right by a second or two.
OLD_LINE_SECONDS = 5.0
# What was written longer ago than this is no news: no note for it.
NEW_SECONDS = 60.0
MARKET_LIST, MARKET_LOOKS = "Market.json", 5
LIMPETS = "drones"

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


class Where(NamedTuple):
    """A system as the game described it on the last arrival. ``holder``: the power that holds it; ``state``: the
    game's word; ``contended``: whether any power has a hand in it at all; ``done_for`` and ``done_against``: this week's figures;
    ``progress``: how far it is from its level to the next, 1 for all of it."""
    number: int
    name: str
    spot: "Optional[tuple[float, ...]]"
    holder: Optional[str] = None
    state: Optional[str] = None
    contended: bool = False
    done_for: Optional[int] = None
    done_against: Optional[int] = None
    seen: float = 0.0
    progress: Optional[float] = None

    def still(self, now: float) -> bool:
        """Whether what was seen of it is of the same week."""
        return (self.seen - TURNS) // A_WEEK == (now - TURNS) // A_WEEK

    def free(self) -> bool:
        return self.contended and (self.holder is None or self.state in FREE_STATES)

    def held(self) -> bool:
        return self.holder is not None and not self.free()

    def far_from(self, other: "Where") -> Optional[float]:
        return math.dist(self.spot, other.spot) if self.spot is not None and other.spot is not None else None


def count_of(value: Any) -> Optional[int]:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def where_of(entry: dict) -> Optional[Where]:
    number, name = count_of(entry.get("SystemAddress")), entry.get("StarSystem")
    if number is None or not isinstance(name, str) or not name:
        return None
    holder, state = (one if isinstance(one, str) and one else None for one in (entry.get("ControllingPower"), entry.get("PowerplayState")))
    return Where(number, name, three_numbers(entry.get("StarPos")), holder, state, bool(holder or state or entry.get("Powers")),
                 count_of(entry.get("PowerplayStateReinforcement")), count_of(entry.get("PowerplayStateUndermining")),
                 seconds_of(entry.get("timestamp")) or 0.0, progress_of(entry.get("PowerplayStateControlProgress")))


def progress_of(value: Any) -> Optional[float]:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and LEAST_PROGRESS <= value <= MOST_PROGRESS else None


def good_of(name: Any) -> str:
    """"$platinum_name;" and "Platinum" are "platinum": the game writes both."""
    return re.sub(r"^\$|_name;$", "", name.strip().lower()) if isinstance(name, str) else ""


# Where tons came from that were not mined in a system that is known.
BOUGHT, CARRIER, OTHER_SHIP, NOT_KNOWN = "bought", "carrier", "other ship", "not known"


class Lot:
    """The tons of one good in the hold, by where they came from: a system's number, or one of the four words above."""

    def __init__(self) -> None:
        self.tons: "dict[Any, int]" = {}

    def add(self, origin: Any, tons: int) -> None:
        self.tons[origin] = self.tons.get(origin, 0) + tons

    def all(self) -> int:
        return sum(self.tons.values())

    def mined(self) -> bool:
        return any(isinstance(origin, int) for origin in self.tons)

    def take(self, tons: int) -> None:
        """So many went. Of a mixed lot the game does not say which: the place of what is left is not known."""
        left = self.all() - tons
        if left <= 0:
            self.tons = {}
        elif len(self.tons) == 1:
            self.tons = {next(iter(self.tons)): left}
        else:
            self.tons = {NOT_KNOWN: left}

    def as_held(self, tons: int) -> "dict[Any, int]":
        """The same for what EDMC counts in the hold: more than was seen to come in is not known, and fewer are fewer."""
        known = self.all()
        if tons == known:
            return dict(self.tons)
        if tons > known:
            return {**self.tons, NOT_KNOWN: self.tons.get(NOT_KNOWN, 0) + tons - known}
        smaller = Lot()
        smaller.tons = dict(self.tons)
        smaller.take(known - tons)
        return smaller.tons


class Berth(NamedTuple):
    """Where they are docked. ``sells``: there is a market, and it is no building site, where goods are delivered. ``at``: since when."""
    carrier: bool
    market: Optional[int]
    sells: bool
    station: str = ""
    at: float = 0.0


CARRIERS = ("FleetCarrier", "SquadronCarrier")


def berth_of(entry: dict) -> Berth:
    kind, services = entry.get("StationType"), entry.get("StationServices")
    site = "ConstructionDepot" in str(kind) or (isinstance(services, list) and "colonisationcontribution" in services)
    return Berth(kind in CARRIERS, count_of(entry.get("MarketID")), not site and (not isinstance(services, list) or "commodities" in services),
                 entry["StationName"] if isinstance(entry.get("StationName"), str) else "", seconds_of(entry.get("timestamp")) or 0.0)


def in_anothers(entry: dict) -> bool:
    """In a taxi, or with somebody in their ship: what they mined is not with them."""
    return entry.get("Taxi") is True or entry.get("Multicrew") is True


# What becomes of a part of the hold here.
PAYS, PAYS_NOT, UNSURE = "pays", "pays not", "unsure"
STRENGTHENS, WEAKENS, WINS = "strengthens", "weakens", "wins"


class Verdict(NamedTuple):
    """``why``: STRENGTHENS, WEAKENS or WINS where it pays; otherwise the reason, in words."""
    what: str
    why: str


def judged(origin: Any, mined_in: Optional[Where], here: Where, power: str, now: float) -> Verdict:
    """By the players' rule (see above), for tons of one origin, sold here and now by who is pledged to ``power``."""
    if origin == BOUGHT:
        return Verdict(PAYS_NOT, "Part of it was bought, and bought goods give none, players say.")
    if origin == CARRIER:
        return Verdict(UNSURE, "It has been on a carrier. Players say that such goods give no merits.")
    if origin == OTHER_SHIP:
        return Verdict(UNSURE, "It was in another of your ships before. Whether it still gives merits is not known.")
    if origin == NOT_KNOWN or mined_in is None:
        return Verdict(UNSURE, "I do not know where this was mined: the journals on this PC do not say.")
    there = mined_in.name
    if not here.contended:
        return Verdict(PAYS_NOT, "No power has a hand in this system, so a sale here gives none.")
    if here.held():
        if mined_in.number == here.number:
            return Verdict(PAYS, STRENGTHENS if here.holder == power else WEAKENS)
        return Verdict(PAYS_NOT, "You mined it in %s. Merits come only when it is sold in the same system, players say." % there)
    # A free system: what counts is where it came from.
    takes = "A free system takes only what was mined in a Fortified system of your power up to 20 ly away, or a Stronghold up to 30 ly, players say."
    if mined_in.number == here.number:
        return Verdict(PAYS_NOT, "You mined it in this system, which no power holds. %s" % takes)
    if not mined_in.still(now):
        return Verdict(UNSURE, "You mined it in %s. The week has turned since you were there, and how your power stands there now is not known. %s" % (there, takes))
    if not mined_in.held() or mined_in.holder != power or mined_in.state in REACHES_NOWHERE:
        return Verdict(PAYS_NOT, "You mined it in %s. %s" % (there, takes))
    reach, far = REACH.get(mined_in.state or ""), mined_in.far_from(here)
    if reach is None or far is None:
        return Verdict(UNSURE, "You mined it in %s. Whether that is near and strong enough is not known. %s" % (there, takes))
    if far > reach:
        return Verdict(PAYS_NOT, "You mined it in %s, %.1f ly away. From a %s system it counts up to %d ly, players say." % (there, far, mined_in.state, reach))
    return Verdict(PAYS, WINS)


def pays_where(mined_in: Where, here: Where, power: str, now: float) -> str:
    """Where a sale of what was mined there does give merits. Of a station there nothing is known here."""
    if not mined_in.still(now):
        return "It pays in %s if a power holds it now: the week has turned since you were there." % mined_in.name
    if not mined_in.held():
        return "No power held %s when you mined it. Goods from there give none anywhere, players say." % mined_in.name
    reach = REACH.get(mined_in.state or "") if mined_in.holder == power else None
    free = ", or, players say, in a free system within %d ly of it" % reach if reach is not None else ""
    if mined_in.number == here.number:
        return "It pays, players say, in a free system within %d ly of it." % reach if free else ""
    far = mined_in.far_from(here)
    return "It pays in %s%s%s." % (mined_in.name, ", %.1f ly from here" % far if far is not None else "", free)


# What a visit says of the rate. To a system of their own power: of every such system near its level, and apart from that by a
# member of a high rank; of those far past it, by such a member; or of this one system alone, which those before do as well. And to one that
# another power holds.
HIGH, FAR_ONE, THIS_ONE, WEAKENED = "high-rank", "far-past", "this-one", "another's"
OWN_POWERS = (USUAL, HIGH, FAR_ONE, THIS_ONE)
# As it was kept up to version 0.26.0, by what was done for and against the system. That says nothing: what they gave counts for their own system.
KEPT_BEFORE = ("attacked", "quiet")


def kind_of(why: str, here: Where, rank: Optional[int]) -> str:
    """By what the rates are kept apart."""
    if why in (WEAKENS, WINS):
        return WEAKENED if why == WEAKENS else FREE
    high = (rank or 0) >= HIGH_RANK
    if here.progress is not None and here.progress < PAST_FROM:
        return HIGH if high else USUAL
    return FAR_ONE if high and here.progress is not None and here.progress >= FAR_PAST_FROM else THIS_ONE


def measured_here(progress: Optional[float], rank: Optional[int]) -> "tuple[int, int]":
    """Credits for one merit in a system of their own power, the fewest and the most, by what was measured. THE RULE. A rank that is not
    known counts as a lower one; how far the system is, where that is not known, may be anything."""
    high, far = (rank or 0) >= HIGH_RANK, progress is not None and progress >= FAR_PAST_FROM
    near = progress is not None and progress < PAST_FROM
    return RATES[DEAR if high and far else USUAL], RATES[USUAL if near and not high else DEAR]


class Visit(NamedTuple):
    """What the sales of one docking gave, as it is kept: when it was, the system's number, one of the kinds above, and the
    credits and merits of what was mined in one system that is known, and how many sales that was."""
    at: float
    system: int
    kind: str
    credits: int
    merits: int
    sales: int

    def rate(self) -> int:
        return round(self.credits / self.merits)


def apart(one: float, other: float) -> float:
    """How many times more or less: 2 for the double and for the half."""
    return max(one / other, other / one)


# What was measured for each kind of their own power's systems, the fewest and the most.
SEEN = {USUAL: (RATES[USUAL], RATES[USUAL]), HIGH: (RATES[USUAL], RATES[DEAR]), FAR_ONE: (RATES[DEAR], RATES[DEAR]), THIS_ONE: (RATES[USUAL], RATES[DEAR])}


def own_rate(visits: "list[Visit]", kind: str, system: Optional[int] = None) -> Optional[int]:
    """The middle one of the newest visits of that kind, or to that one system; of two in the middle the one nearer to the usual. A single sale
    that no other visit stands beside is not gone by where it is far from what was measured: another thing's merits can have come with it."""
    if system is not None and kind in OWN_POWERS:
        kind = THIS_ONE
    newest = [one for one in visits if (one.kind in OWN_POWERS if kind == THIS_ONE else one.kind == kind) and system in (None, one.system)][-VISITS_COUNTED:]
    if not newest:
        return None
    rates, (low, high) = sorted(one.rate() for one in newest), SEEN.get(kind, (RATES[FREE], RATES[FREE]))
    if len(newest) == 1 and newest[0].sales < 2 and kind in SEEN and max(low / rates[0], rates[0] / high) > ALONE_WITHIN:
        return None
    return min(rates[(len(rates) - 1) // 2:len(rates) // 2 + 1], key=lambda rate: apart(rate, low))


def own_for(visits: "list[Visit]", why: str, here: Where, rank: Optional[int]) -> "tuple[Optional[int], bool]":
    """Their own rate for a sale here, and whether it is from this very system: that goes before what others like it gave."""
    kind = kind_of(why, here, rank)
    there = own_rate(visits, kind, here.number)
    if there is not None or kind == THIS_ONE:
        return there, True
    return own_rate(visits, kind), False


def usual_rate(visits: "list[Visit]", why: str, here: Where, rank: Optional[int]) -> "tuple[int, bool]":
    """What a sale is held beside, and whether anybody saw it: their own, or the measured one, and the middle where that is two."""
    own, _ = own_for(visits, why, here, rank)
    if own is not None:
        return own, True
    return (RATES[FREE], False) if why in (WEAKENS, WINS) else (round(math.sqrt(math.prod(measured_here(here.progress, rank)))), True)


def rates_here(why: str, here: Where, visits: "list[Visit]", rank: Optional[int]) -> "tuple[tuple[int, int], tuple[str, ...]]":
    """Credits for one merit, the fewest and the most, and the words for where that is from. (0, 0): no figure."""
    own, this_one = own_for(visits, why, here, rank)
    if own is not None:
        return (own, own), ("By your own sales %s: 1 merit for %s credits." % ("here" if this_one else "in systems like this", "{:,}".format(own)),)
    if why == WEAKENS:
        return (0, 0), ("How many is not known: nobody has measured it for another power's system.",)
    if why == WINS:
        rate = RATES[FREE_DEAR if (rank or 0) >= HIGH_RANK else FREE]
        return (rate, rate), ("A free system: at least 1 merit for {:,} credits. Not measured. Players report about twice as many as at home.".format(rate),)
    low, high = measured_here(here.progress, rank)
    said = (FAR_PAST if low == RATES[DEAR] else "" if high == RATES[USUAL] else HOW_FAR_NOT_KNOWN if here.progress is None
            else PAST if here.progress >= PAST_FROM else AT_HIGH_RANK)
    figures = " to ".join("{:,}".format(one) for one in dict.fromkeys((low, high)))
    return (low, high), ("%s. 1 merit for %s credits." % (said, figures) if said else "1 merit for %s credits is the usual." % figures, FROM_ONE)


# The words of the rule, as on ED-Finder's page.
PAST = "Past its level: may pay less"
FAR_PAST = "Far past its level, and your rank is 85 or more: paid less in the one we know"
HOW_FAR_NOT_KNOWN = "How strongly it is held is not known: may pay less"
AT_HIGH_RANK = "At rank 85 and more it may pay less"
FROM_ONE = "Measured in one member's sales."


def about(merits: float) -> str:
    """To the nearest hundred, as on ED-Finder's page; to the nearest ten under a thousand."""
    step = 100 if merits >= 1_000 else 10
    return "{:,}".format(int(merits / step + 0.5) * step)


def about_so_many(credits_: int, rates: "tuple[int, int]", at_most: bool = False, at_least: bool = False) -> str:
    """"about 20,100 merits", "12,200 to 19,900 merits", "at most 8,500 merits", "at least 8,500 merits"; nothing without a figure.
    Where it is at least for the one reason and at most for the other, it is about."""
    fewest, most = rates
    if not fewest or not credits_:
        return ""
    low, high = about(credits_ / most), about(credits_ / fewest)
    most_ = ("at most " if at_most else "at least ") if at_most != at_least else "" if low != high else "about "
    return "%s%s merits" % (most_, low if low == high else "%s to %s" % (low, high))


def in_credits(number: int) -> str:
    """"47.3 M", "12,300" under a million."""
    return "%s M" % millions(number) if number >= 950_000 else "{:,}".format(number)


class Sale:
    """One line of the market. ``clean``: all of it was mined in one system that is known, and by the players' rule it gives
    merits; ``none``: by that rule it gives none. ``merits``: None as long as no line fits it. ``good``: as the game names it, and
    ``nth``: of the same good in the same second; ``origins``: where the tons in the hold came from."""

    def __init__(self, at: float, name: str, tons: int, credits_: int, clean: bool, none: bool, good: str = "", nth: int = 1, origins: "tuple[Any, ...]" = ()):
        self.at, self.name, self.tons, self.credits, self.clean, self.none = at, name, tons, credits_, clean, none
        self.good, self.nth, self.origins = good, nth, origins
        self.merits: Optional[int] = None


# Before this the powers gave merits by other rules, and no line of a sale's: the 31st of October 2024, as Powerplay was made anew.
POWERPLAY_ANEW = 1_730_332_800.0
# ED-Finder's words for tons of one origin that is no system.
NO_SYSTEM = {CARRIER: "carrier", OTHER_SHIP: "other-ship", NOT_KNOWN: "not-known"}


def as_sent(run: "Run") -> "list[dict]":
    """The sales of one docking as ED-Finder takes them: all that is ever sent of them. Of a sale that no merits came for it is
    0, and nothing where some came at that moment and it is not known whether for that sale."""
    here, berth = run.here, run.berth
    if berth is None or berth.market is None or not berth.station or run.power is None or run.at < POWERPLAY_ANEW:
        return []

    def one(sale: Sale) -> dict:
        mined_in = sale.origins[0] if len(sale.origins) == 1 and isinstance(sale.origins[0], int) else None
        return {
            "at": utc(sale.at), "good": sale.good, "nth": sale.nth, "tons": sale.tons, "credits": sale.credits,
            "system": here.number, "market": berth.market, "station": berth.station, "docked_at": utc(berth.at),
            "came_from": "mined" if mined_in is not None else NO_SYSTEM.get(sale.origins[0], "mixed") if len(sale.origins) == 1 else "mixed",
            "mined_in": mined_in, "merits": sale.merits if sale.merits is not None else None if run.came_with([sale]) else 0,
            "power": run.power, "rank": run.rank, "holder": here.holder, "state": here.state, "done_for": here.done_for,
            "done_against": here.done_against, "progress": here.progress, "seen_at": utc(here.seen) if here.seen else None}
    return [one(sale) for sale in run.sales]


class Run:
    """The sales of one docking, and the lines of merits that came meanwhile."""

    def __init__(self, at: float, here: Where, berth: Optional[Berth] = None, power: Optional[str] = None, rank: Optional[int] = None):
        self.at, self.here = at, here
        # For what is sent of it: where they are docked, and whom they are pledged to.
        self.berth, self.power, self.rank = berth, power, rank
        # What they do for the power here, where that is known.
        self.why = STRENGTHENS
        self.sales: "list[Sale]" = []
        self.gains: "list[tuple[float, int]]" = []
        self.astray: "list[tuple[float, int]]" = []
        # How many sales there were when it was last summed up, and how many merits of theirs a note has said.
        self.summed = self.noted = 0

    def match(self, usual: int, measured: bool) -> None:
        """Which line is of which sale: by the one rate that explains the most of them, and of two such the one nearer to the
        usual. ``measured``: that is a rate somebody saw; otherwise one far from it counts too, where several sales agree on it."""
        rates = sorted({sale.credits / merits for sale in self.sales for _, merits in self.gains}, key=lambda rate: apart(rate, usual))
        best: "list[Optional[int]]" = [None] * len(self.sales)
        for rate in rates:
            found = self._at(rate)
            many = sum(one is not None for one in found)
            if many > sum(one is not None for one in best) and (apart(rate, usual) <= FAR or (many > 1 and not measured)):
                best = found
        self._of_a_part(best)
        for sale, merits in zip(self.sales, best, strict=True):
            sale.merits = merits
        # What came in time for a sale and was given to none.
        given = [merits for merits in best if merits is not None]
        self.astray = []
        for at, merits in self.gains:
            if merits in given:
                given.remove(merits)
            else:
                self.astray.append((at, merits))

    def came_with(self, sales: "list[Sale]") -> int:
        """The merits of lines that came in time for one of these and fit no sale."""
        return sum(merits for at, merits in self.astray if any(0 <= at - sale.at <= MERITS_WITHIN for sale in sales))

    def _at(self, rate: float) -> "list[Optional[int]]":
        out: "list[Optional[int]]" = [None] * len(self.sales)
        for at, merits in self.gains:
            # Of two that fit alike the later: the line of a sale comes before the next sale, in nearly all that were looked at.
            fits = [(abs(sale.credits / rate - merits), -number) for number, sale in enumerate(self.sales)
                    if out[number] is None and 0 <= at - sale.at <= MERITS_WITHIN
                    and abs(sale.credits / rate - merits) <= max(ONE_RATE_MERITS, ONE_RATE * merits)]
            if fits:
                out[-min(fits)[1]] = merits
        return out

    def _of_a_part(self, found: "list[Optional[int]]") -> None:
        """Where other sales say what the rate is: the one line that came for a sale and is a little less than that rate gives."""
        sure = [(sale.credits, merits) for sale, merits in zip(self.sales, found, strict=True) if merits]
        if not sure:
            return
        rate = sum(credits_ for credits_, _ in sure) / sum(merits for _, merits in sure)
        left = list(self.gains)
        for _, merits in sure:
            left.remove(next(one for one in left if one[1] == merits))
        for number, sale in enumerate(self.sales):
            fits = [one for one in left if 0 <= one[0] - sale.at <= MERITS_WITHIN and A_PART <= one[1] * rate / sale.credits <= 1]
            if found[number] is None and len(fits) == 1:
                found[number] = fits[0][1]
                left.remove(fits[0])

    def merits(self) -> int:
        return sum(sale.merits or 0 for sale in self.sales)

    def paid(self) -> int:
        """The credits of the sales that gave merits."""
        return sum(sale.credits for sale in self.sales if sale.merits)

    def visit(self) -> Optional[Visit]:
        clean, kind = [sale for sale in self.sales if sale.clean and sale.merits], kind_of(self.why, self.here, self.rank)
        credits_, merits = sum(sale.credits for sale in clean), sum(sale.merits or 0 for sale in clean)
        return Visit(self.at, self.here.number, kind, credits_, merits, len(clean)) if credits_ >= TELLS_FROM else None


def keeps(words: str) -> "list[str]":
    """The goods that the words of a stop say to keep, the best first."""
    # What stands behind " · " is a note of their own.
    found = KEEP.search(words.partition(" · ")[0])
    return [one.strip() for one in found.group(1).split(",") if one.strip()] if found is not None else []


class Rocks(NamedTuple):
    """What a rock is worth a word for: from how many per cent of each good, by the letters of its name, and whether a core is.
    ``came``: the good that the page sent them for, where they have typed no limit for it."""
    least: "dict[str, float]"
    core: bool
    came: str = ""

    def found(self, name: str) -> Optional[float]:
        """The limit for a good with this name. A few letters less or more, as for "Void Opals", are the same good."""
        return next((least for typed, least in self.least.items() if same_good(typed, name)), None)


def same_good(typed: str, name: str) -> bool:
    """``typed`` in letters alone."""
    name = letters_of(name)
    return len(name) > 3 and len(typed) > 3 and (typed.startswith(name) or name.startswith(typed))


def letters_of(name: str) -> str:
    return "".join(letter for letter in name.casefold() if letter.isalnum())


def as_rocks(text: str) -> "tuple[Rocks, str]":
    """What was typed: "Platinum 25, Void Opals 20, core". And the parts of it that can be used, as they are kept."""
    least, core, kept = {}, False, []
    for part in re.split(r"[;\n]|,(?!\d)", text):
        part, typed = part.strip(), A_ROCK.fullmatch(part.strip())
        if part.casefold() == A_CORE:
            core = True
            kept.append(A_CORE)
        elif typed is not None and len(letters_of(typed.group(1))) > 3 and 0 < float(typed.group(2).replace(",", ".")) <= 100:
            least[letters_of(typed.group(1))] = float(typed.group(2).replace(",", "."))
            kept.append("%s %s" % (typed.group(1), typed.group(2)))
    return Rocks(least, core), ", ".join(dict.fromkeys(kept))


class Rock(NamedTuple):
    """The last one that a prospector limpet read. ``goods``: those of the member's list, with their share and limit, the best against its limit first;
    ``other``: of the rest that of which there is most, one that miners keep before all others, and whether it is one of those; ``came``: as in ``Rocks``."""
    goods: "tuple[tuple[str, float, float], ...]"
    core: str
    made_of: Any
    other: "Optional[tuple[str, float, bool]]" = None
    came: str = ""

    def over(self) -> "list[tuple[str, float, float]]":
        return [one for one in self.goods if one[1] >= one[2]]


def rock_of(entry: dict, rocks: Rocks) -> Rock:
    goods, others = [], []
    for one in _dicts(entry.get("Materials")):
        names = [name for name in (one.get("Name_Localised"), one.get("Name")) if isinstance(name, str) and letters_of(name)]
        share, least = one.get("Proportion"), next((found for found in map(rocks.found, names) if found is not None), None)
        if not names or not isinstance(share, (int, float)) or isinstance(share, bool):
            continue
        if least is not None:
            goods.append((names[0], float(share), least))
        else:
            others.append((names[0], float(share), good_of(names[-1]) in MINERS_KEEP))
    core = next((name for name in (entry.get("MotherlodeMaterial_Localised"), entry.get("MotherlodeMaterial")) if isinstance(name, str) and name), "")
    return Rock(tuple(sorted(goods, key=lambda one: -one[1] / one[2])), core if rocks.core else "", (entry.get("Materials"), entry.get("MotherlodeMaterial")),
                max(others, key=lambda one: (one[2], one[1]), default=None), rocks.came)


def percent(share: float) -> str:
    """Cut off and not rounded: 24.9 is not 25."""
    return "%d%%" % int(share)


class Dig:
    """One stay in a ring: when it began, the last rock or ton, and when each ton was made."""

    def __init__(self, at: float):
        self.began = self.last = at
        self.tons: "list[float]" = []
        # And when each limpet left the hold.
        self.limpets: "list[float]" = []
        self.rock: Optional[Rock] = None
        # That the hold is full was said.
        self.full = False

    def an_hour(self, now: float) -> Optional[float]:
        over = min(now - self.began, RATE_OVER)
        tons = sum(at > now - RATE_OVER for at in self.tons)
        return tons / over * 3600 if over >= RATE_AFTER and tons >= RATE_TONS else None

    def hours_to_full(self, now: float, room: int, limpets: int, rate: float) -> float:
        """With so much room left, at so many tons an hour. Each limpet that goes makes room for one more ton, until none are left."""
        gone = sum(at > now - RATE_OVER for at in self.limpets) / min(now - self.began, RATE_OVER) * 3600
        if gone < rate and room / (rate - gone) * gone <= limpets:
            return room / (rate - gone)
        return (room + limpets) / rate


class Miner:
    """What the journals say of one commander."""

    def __init__(self) -> None:
        self.power: Optional[str] = None
        self.rank: Optional[int] = None
        self.here: Optional[Where] = None
        self.berth: Optional[Berth] = None
        self.lots: "dict[str, Lot]" = {}
        # The systems they mined in, as last seen; the last of them; and the goods they ever mined, as the game names them.
        self.places: "dict[int, Where]" = {}
        self.mined_last: Optional[int] = None
        self.goods: "dict[str, str]" = {}
        # The game has just been started: its next list of the hold is the whole of it.
        self.started = False
        self.newest = float("-inf")
        # The market they have open, or had, where they are docked: of each good what it pays and how much it wants.
        self.market: "Optional[dict[str, tuple[int, int]]]" = None
        # Their merits in all, as the game last said; the sales where they are docked; and of those before, each with when
        # it was and its merits: once it is over nothing is added to it.
        self.total: Optional[int] = None
        self.run: Optional[Run] = None
        self.runs: "dict[float, int]" = {}
        # Told a visit that is over, or is summed up.
        self.on_visit: "Callable[[Visit], None]" = lambda visit: None
        # Told the same with each of its sales, whatever they teach.
        self.on_sales: "Callable[[list[dict]], None]" = lambda sales: None
        # The goods sold in the second of the last sale, and how often each.
        self.in_second: "tuple[float, dict[str, int]]" = (0.0, {})
        # While they mine; and what a rock is worth a word for.
        self.dig: Optional[Dig] = None
        self.rocks: "Callable[[], Rocks]" = lambda: as_rocks(ROCKS_USUAL)[0]
        # The usual rate of a sale, and whether anybody measured that.
        self.usual: "Callable[[str, Where, Optional[int]], tuple[int, bool]]" = lambda why, here, rank: usual_rate([], why, here, rank)

    # -- the game's lines

    def line(self, entry: dict) -> None:
        kind = entry.get("event")
        if kind == "Commander":
            # The game says "Powerplay" some lines on, if they are pledged at all.
            self.power, self.rank, self.started = None, None, True
        elif kind in ("Powerplay", "PowerplayJoin", "PowerplayDefect"):
            power = entry.get("ToPower" if kind == "PowerplayDefect" else "Power")
            self.power = power if isinstance(power, str) and power else None
            self.total, self.rank = count_of(entry.get("Merits")), count_of(entry.get("Rank"))
        elif kind == "PowerplayRank":
            self.rank = count_of(entry.get("Rank"))
        elif kind == "PowerplayLeave":
            self.power = self.total = self.rank = None
        elif kind == "PowerplayMerits":
            self._gained(entry)
        elif kind in ("FSDJump", "Location", "CarrierJump"):
            self._arrived(entry)
        elif kind == "Docked":
            self.end_run()
            self.dig = None
            self.berth, self.market = None if in_anothers(entry) else berth_of(entry), None
        elif kind == "Undocked":
            self.end_run()
            self.berth = self.market = None
        elif kind == "Died":
            self.end_run()
            self.dig = None
            self.lots, self.berth, self.market = {}, None, None
        elif kind == "Cargo":
            self._whole_hold(entry)
        elif kind == "MiningRefined":
            self._mined(entry)
        elif kind == "SupercruiseEntry":
            self.dig = None
        elif kind == "ProspectedAsteroid":
            dig = self._digs(entry)
            if dig is not None:
                dig.rock = rock_of(entry, self.rocks())
        elif kind == "LaunchDrone":
            # It alone is no mining: limpets do other things too.
            if self.dig is not None:
                self.dig.limpets = [*self.dig.limpets[-999:], seconds_of(entry.get("timestamp")) or 0.0]
        elif kind in ("ShipyardSwap", "ShipyardNew"):
            for lot in self.lots.values():
                if lot.mined():
                    lot.tons = {OTHER_SHIP: lot.all()}
        else:
            self._moved(kind, entry)

    # -- what a sale gave

    def _sold(self, entry: dict) -> None:
        """Before the goods leave the hold: where they came from is asked of it."""
        good, tons, credits_, at = good_of(entry.get("Type")), count_of(entry.get("Count")), count_of(entry.get("TotalSale")), seconds_of(entry.get("timestamp"))
        here, power, parts = self.here, self.power, self.hold(None).get(good)
        if not parts or not tons or not credits_ or at is None or here is None or power is None or self.berth is None or self.berth.carrier:
            return
        if count_of(entry.get("AvgPricePaid")):
            # What was mined cost nothing: in every sale that was looked at the game says 0.
            return
        verdicts = [judged(origin, self.places.get(origin), here, power, at) for origin in parts]
        if self.run is None:
            self.run = Run(at, here, self.berth, power, self.rank)
        clean = len(parts) == 1 and verdicts[0].what == PAYS
        if clean:
            self.run.why = verdicts[0].why
        self.run.sales.append(Sale(at, self.goods.get(good, good.capitalize()), tons, credits_, clean, all(one.what == PAYS_NOT for one in verdicts),
                                   good, self._nth(at, good), tuple(parts)))
        self._match()

    def _nth(self, at: float, good: str) -> int:
        """Which sale of that good in that second it is: its line says nothing else that tells it from the one before."""
        if self.in_second[0] != at:
            self.in_second = (at, {})
        self.in_second[1][good] = self.in_second[1].get(good, 0) + 1
        return self.in_second[1][good]

    def _gained(self, entry: dict) -> None:
        gained, total, at = count_of(entry.get("MeritsGained")), count_of(entry.get("TotalMerits")), seconds_of(entry.get("timestamp"))
        if gained is None or at is None:
            return
        if total is not None:
            # The line can say more than the total rose by; then the total is right.
            gained = min(gained, total - self.total) if self.total is not None and total >= self.total else gained
            self.total = total
        if self.run is not None and gained:
            self.run.gains.append((at, gained))
            self._match()

    def _match(self) -> None:
        if self.run is not None:
            self.run.match(*self.usual(self.run.why, self.run.here, self.run.rank))

    def sum_up(self) -> None:
        if self.run is not None:
            self.runs[self.run.at] = self.run.merits()
            self.run.summed = len(self.run.sales)
            visit = self.run.visit()
            if visit is not None:
                self.on_visit(visit)
            self.on_sales(as_sent(self.run))

    def end_run(self) -> None:
        self.sum_up()
        self.run = None

    def _digs(self, entry: dict) -> Optional[Dig]:
        """A rock or a ton, out in space."""
        at = seconds_of(entry.get("timestamp"))
        if at is None or self.berth is not None:
            return None
        if self.dig is None or at - self.dig.last > STOPPED_SECONDS:
            self.dig = Dig(at)
        self.dig.last = at
        return self.dig

    def forget(self) -> None:
        for lot in self.lots.values():
            if lot.mined():
                lot.tons = {NOT_KNOWN: lot.all()}
        self.end_run()
        self.here = self.berth = self.market = self.total = self.dig = None

    def _arrived(self, entry: dict) -> None:
        self.end_run()
        self.dig = None
        here = where_of(entry)
        if here is not None or entry.get("event") == "FSDJump":
            self.here = here
        if here is not None and here.number in self.places:
            self.places[here.number] = here
        self.berth = berth_of(entry) if entry.get("Docked") is True and not in_anothers(entry) else None
        self.market = None

    def _mined(self, entry: dict) -> None:
        good = good_of(entry.get("Type"))
        if not good:
            return
        self.started = False
        dig = self._digs(entry)
        if dig is not None:
            dig.tons = [*dig.tons[-999:], dig.last]
        name = entry.get("Type_Localised")
        self.goods[good] = name if isinstance(name, str) and name else good.capitalize()
        # With a full hold the refinery keeps ore, and makes tons of it at the station as soon as some were sold. In
        # another system than the last one they mined in nobody knows which of the two the game counts.
        known = self.here is not None and (self.berth is None or self.here.number == self.mined_last)
        if self.here is None or not known:
            self._lot(good).add(NOT_KNOWN, 1)
            return
        self.places[self.here.number], self.mined_last = self.here, self.here.number
        self._lot(good).add(self.here.number, 1)

    def _lot(self, good: str) -> Lot:
        return self.lots.setdefault(good, Lot())

    def _out(self, name: Any, tons: Any) -> None:
        good, count = good_of(name), count_of(tons)
        if good in self.lots and count:
            self.lots[good].take(count)
            if not self.lots[good].tons:
                del self.lots[good]

    def _in(self, name: Any, tons: Any, origin: str) -> None:
        good, count = good_of(name), count_of(tons)
        if good and good != LIMPETS and count:
            self._lot(good).add(origin, count)

    def _moved(self, kind: Any, entry: dict) -> None:
        if kind == "MarketBuy":
            self._in(entry.get("Type"), entry.get("Count"), BOUGHT)
        elif kind in ("MarketSell", "EjectCargo"):
            if kind == "MarketSell":
                self._sold(entry)
            self._out(entry.get("Type"), entry.get("Count"))
        elif kind == "CollectCargo":
            self._in(entry.get("Type"), 1, NOT_KNOWN)
        elif kind == "ColonisationContribution":
            for one in _dicts(entry.get("Contributions")):
                self._out(one.get("Name"), one.get("Amount"))
        elif kind == "CargoTransfer":
            for one in _dicts(entry.get("Transfers")):
                if one.get("Direction") == "tocarrier":
                    self._out(one.get("Type"), one.get("Count"))
                elif one.get("Direction") == "toship" and self.berth is not None:
                    # Not docked it is between the ship and its SRV, whose goods were counted as they were mined.
                    self._in(one.get("Type"), one.get("Count"), CARRIER)

    def _whole_hold(self, entry: dict) -> None:
        if entry.get("Vessel") != "Ship" or not isinstance(entry.get("Inventory"), list):
            return
        if not self.started:
            # It writes one now and then in the middle of play too, some of them before the line of the same ton.
            return
        self.started = False
        held: "dict[str, int]" = {}
        for one in _dicts(entry["Inventory"]):
            good = good_of(one.get("Name"))
            held[good] = held.get(good, 0) + (count_of(one.get("Count")) or 0)
        for good in {*held, *self.lots} - {LIMPETS}:
            tons = held.get(good, 0)
            if good in self.lots and self.lots[good].all() == tons:
                continue
            self.lots.pop(good, None)
            if tons:
                self._lot(good).add(NOT_KNOWN, tons)

    # -- what is asked of it

    def hold(self, counted: "Optional[dict[str, int]]") -> "dict[str, dict[Any, int]]":
        """The goods of the hold that this is about, each by where it came from. ``counted``: EDMC's own count. A good that
        was only bought is not among them, and one of no known place only where they have mined that good before."""
        out = {}
        for good in {*self.lots, *(counted or {})} - {LIMPETS}:
            lot = self.lots.get(good) or Lot()
            tons = lot.all() if counted is None else counted.get(good, 0)
            parts = lot.as_held(tons) if tons > 0 else {}
            if any(isinstance(origin, int) for origin in parts) or (good in self.goods and set(parts) - {BOUGHT}):
                out[good] = parts
        return out


def _dicts(value: Any) -> "list[dict]":
    return [one for one in value if isinstance(one, dict)] if isinstance(value, list) else []


def market_of(told: Any, market: int) -> "dict[str, tuple[int, int]]":
    """The game's Market.json: of each good what the market pays for it and how much it wants. Raises where it is another
    market's, or not whole yet."""
    if told["MarketID"] != market:
        raise ValueError("it is another market's")
    return {good_of(one.get("Name")): (count_of(one.get("SellPrice")) or 0, count_of(one.get("Demand")) or 0) for one in _dicts(told["Items"])}


def t(tons: int) -> str:
    return "{:,} t".format(tons)


class Docked(NamedTuple):
    """Of a hold where they are docked: what is said, and whether that is a plain no."""
    said: Mined
    none: bool


KEEP_IT = "Keep what you mined in the ship. Players say that goods which were on a carrier give no merits."


def before_a_sale(miner: Miner, counted: "Optional[dict[str, int]]", visits: "list[Visit]") -> Optional[Docked]:
    """What the hold gives here. None where there is nothing to say."""
    here, power = miner.here, miner.power
    hold = miner.hold(counted)
    if here is None or power is None or miner.berth is None or not miner.berth.sells or not hold:
        return None
    if miner.berth.carrier:
        if not any(isinstance(origin, int) for parts in hold.values() for origin in parts):
            return None
        return Docked(Mined("Mined goods on board", None, (KEEP_IT,)), False)
    found: "dict[str, list[tuple[Any, int, Verdict]]]" = {
        good: [(origin, tons, judged(origin, miner.places.get(origin), here, power, miner.newest)) for origin, tons in parts.items()] for good, parts in hold.items()}
    parts = [part for of_one in found.values() for part in of_one]
    tons = {what: sum(tons for _, tons, verdict in parts if verdict.what == what) for what in (PAYS, PAYS_NOT, UNSURE)}
    everything = sum(tons.values())
    # Each reason once, that of the most tons first.
    against: "dict[str, int]" = {}
    for _, many, verdict in parts:
        if verdict.what != PAYS:
            against[verdict.why] = against.get(verdict.why, 0) + many
    reasons = sorted(against, key=lambda why: -against[why])
    if not tons[PAYS]:
        none = not tons[UNSURE]
        if not none:
            # What is not known stands before what gives none, and both are said.
            unsure = {verdict.why for _, _, verdict in parts if verdict.what == UNSURE}
            said = [next((why for why in reasons if (why in unsure) is first), "") for first in (True, False)]
            return Docked(Mined("Merits: not known", None, tuple(filter(None, said))), False)
        # Of what was mined the most: what was bought beside it is not what they ask about.
        origin, _, verdict = max((part for part in parts if part[0] in miner.places), key=lambda part: part[1])
        where = pays_where(miner.places[origin], here, power, miner.newest)
        return Docked(Mined("No merits for this hold", False, tuple(filter(None, (verdict.why, where)))), True)
    why = next(verdict.why for _, _, verdict in parts if verdict.what == PAYS)
    said = {STRENGTHENS: "Mined in this system, and it is your power's.", WEAKENS: "Mined in this system, which %s holds. That counts, players say, unless an enemy Stronghold Carrier is here." % here.holder,
            WINS: "Mined in reach of this free system, in one of your power's. That counts, players say."}[why]
    title = "Merits: yes" if tons[PAYS] == everything else "Merits for %s of %s" % ("{:,}".format(tons[PAYS]), t(everything))
    return Docked(_with_figures(miner, found, here, Mined(title, True, (said, *reasons[:1])), why, visits), False)


def _with_figures(miner: Miner, found: "dict[str, list[tuple[Any, int, Verdict]]]", here: Where, mined: Mined, why: str,
                  visits: "list[Visit]") -> Mined:
    """The same with each good, what it pays and how much of it the market wants; once the market has been opened."""
    if miner.market is None:
        return mined._replace(basis=("Open the market here to see about how many.",))
    rates, basis = rates_here(why, here, visits, miner.rank)
    paying = {good: sum(tons for _, tons, verdict in of_one if verdict.what == PAYS) for good, of_one in found.items()}
    rows, credits_, sold, demand = [], 0, 0, ""
    for good in sorted((good for good in paying if paying[good]), key=lambda good: -paying[good] * miner.market.get(good, (0, 0))[0]):  # type: ignore[union-attr]
        pays, wants = miner.market.get(good, (0, 0))
        main = not rows
        name = (miner.goods.get(good, good.capitalize()), t(paying[good]))
        if not pays:
            rows.append(MinedRow(*name, "", "not bought", True))
            continue
        # Of 1 t it wants nothing: the game writes that for what the station sells itself. No more tons count than are wanted.
        taken = min(paying[good], wants) if wants > 1 else 0
        worth = pays * taken
        credits_, sold = credits_ + worth, sold + taken
        if main:
            demand = short_of(name[0], paying[good], wants)
        rows.append(MinedRow(*name, "" if not taken else about(worth / rates[0]) if rates[0] and rates[0] == rates[1] else in_credits(worth),
                             t(wants) if taken else "not wanted", taken < paying[good] or bool(main and demand)))
    brought = sum(paying.values())
    tons = "All %s" % t(sold) if sold == brought else "%s of %s" % ("{:,}".format(sold), t(brought))
    total = ("%s: %s" % (tons, in_credits(credits_)), about_so_many(credits_, rates, bool(demand), why == WINS and own_for(visits, why, here, miner.rank)[0] is None)) if credits_ else None
    return mined._replace(heads=("In your hold", "Merits" if rates[0] and rates[0] == rates[1] else "Credits", "It wants"), rows=tuple(rows), total=total,
                          basis=(*((demand,) if demand else ()), *(basis if credits_ else ())))


def short_of(name: str, tons: int, wants: int) -> str:
    """Where the market wants too little of what gives the most: as ED-Finder's page says it. Nothing where the price holds."""
    if wants <= 1:
        return "It does not want your %s." % name.lower()
    if wants < tons:
        return "It wants only {:,} of your {} of {}: the rest is not counted.".format(wants, t(tons), name.lower())
    if wants < WANTS_TIMES * tons:
        return "It wants {} and you bring {} of {}: the price drops as you sell, players say.".format(t(wants), t(tons), name.lower())
    return ""


def from_here(here: Where, power: str) -> "tuple[str, str]":
    """Whether goods from this system can give merits at all: to be known before the hold is full."""
    if not here.held():
        return "No power holds this system. Goods from here give no merits anywhere, players say.", RED
    if here.holder != power:
        return "For merits sell it in this system, players say. %s holds it." % here.holder, QUIET
    reach = REACH.get(here.state or "")
    return "For merits sell it in this system%s." % (", or, players say, in a free system within %d ly" % reach if reach is not None else ""), QUIET


def while_mining(miner: Miner, counted: "Optional[dict[str, int]]", room: Optional[int], now: float) -> Optional[Digging]:
    """None where they do not mine, or are pledged to no power."""
    dig, here = miner.dig, miner.here
    if dig is None or here is None or miner.power is None or now - dig.last > STOPPED_SECONDS:
        return None
    held = sum(counted.values()) if counted is not None else sum(lot.all() for lot in miner.lots.values())
    full = bool(room) and held >= (room or 0)
    title = ("Hold full: %s" % t(held)) if full else "Hold %s of %s" % ("{:,}".format(held), t(room)) if room else "Hold %s" % t(held)
    rows: "list[tuple[str, str, str]]" = []
    rate = dig.an_hour(now)
    if rate is not None and not full:
        hours = dig.hours_to_full(now, room - held, (counted or {}).get(LIMPETS, 0), rate) if room else FULL_WITHIN_HOURS
        # To five minutes: it is an estimate.
        at = time.strftime("full about %H:%M", time.localtime(round((now + hours * 3600) / 300) * 300)) if hours < FULL_WITHIN_HOURS else ""
        rows.append(("%s an hour" % t(round(rate)), at, WHITE))
    if counted is not None:
        limpets = counted.get(LIMPETS, 0)
        rows.append(("Limpets left" if limpets else "No limpets left", "{:,}".format(limpets) if limpets else "", RED if limpets <= FEW_LIMPETS else WHITE))
    if dig.rock is not None:
        rows += rock_rows(dig.rock)
    return Digging(title, full, min(1.0, held / room) if room else None, tuple(rows), from_here(here, miner.power))


def rock_rows(rock: Rock) -> "list[tuple[str, str, str]]":
    """What the last rock holds: the member's own good, green from its limit on, and below it what miners keep and there is more of.
    Where it has none of theirs, what it has most of: never that there is nothing in it."""
    if rock.core:
        return [("Rock: core of %s" % rock.core, "", GREEN)]
    rows = []
    if rock.goods:
        name, share, least = rock.goods[0]
        rows.append(("Rock: %s" % name, percent(share), GREEN if share >= least else QUIET))
    if rock.other is not None and (not rows or (rock.other[2] and rock.other[1] > rock.goods[0][1] and not rock.over())):
        rows.append(("%s %s" % ("and" if rows else "Rock:", rock.other[0]), percent(rock.other[1]), QUIET))
    return rows


def note_of(rock: Rock) -> Optional[Note]:
    over = rock.over()
    if rock.core:
        return Note("Core: %s" % rock.core, ", ".join(["A rock to crack open", *("%s %s" % (name, percent(share)) for name, share, _ in over)]), GREEN)
    if not over:
        return None
    if len(over) == 1 and same_good(rock.came, over[0][0]):
        return Note("%s %s" % (over[0][0], percent(over[0][1])), "What you came for, and %g%% or more of it" % CAME_FROM, GREEN)
    return Note(", ".join("%s %s" % (name, percent(share)) for name, share, _ in over),
                "Above your %s" % (", ".join("%g%%" % least for _, _, least in over)), GREEN)


WAITS, UNCLEAR = "Sold", "Merits: not known"


def a_ton(merits: int, tons: int) -> str:
    each = merits / tons
    return "%s a ton" % ("{:,}".format(round(each)) if each >= 10 else ("%.1f" % each))


def after_a_sale(miner: Miner, now: float, evening_from: float) -> Optional[Mined]:
    """What the sales of this docking gave. None without one, and some minutes after the last."""
    run = miner.run
    if run is None or now - run.sales[-1].at > SHOWN_SECONDS:
        return None
    merits, paid = run.merits(), run.paid()
    waits = [sale for sale in run.sales if sale.merits is None and now - sale.at <= MERITS_WITHIN]
    unclear = [sale for sale in run.sales if sale.merits is None and sale not in waits and run.came_with([sale])]
    rows = tuple(MinedRow(sale.name, t(sale.tons), *(("{:,}".format(sale.merits), a_ton(sale.merits, sale.tons)) if sale.merits
                          else ("", "waiting") if sale in waits else ("", "not clear") if sale in unclear else ("", "none came", True))) for sale in run.sales)
    tons = "%s for %s credits." % (t(sum(sale.tons for sale in run.sales)), in_credits(sum(sale.credits for sale in run.sales)))
    said = [tons, "1 merit for {:,} credits.".format(round(paid / merits))] if merits else [tons]
    if unclear:
        said.append("{:,} merits came at that moment. Whether for the sale is not known.".format(run.came_with(unclear)))
    if any(sale.none and sale.merits for sale in run.sales):
        said.append("Players say that such a sale gives none. This one did.")
    earlier = {at: many for at, many in miner.runs.items() if at >= evening_from and many and at != run.at}
    foot = ("This evening: %d runs" % (len(earlier) + 1), "{:,} merits".format(sum(earlier.values()) + merits)) if earlier and merits else None
    title = "{:,} merits".format(merits) if merits else WAITS if waits else UNCLEAR if unclear else "This sale brought no merits" if len(run.sales) == 1 else "These sales brought no merits"
    return Mined(title, True if merits else None, tuple(said), ("Sold", "Merits", ""), rows, foot)


class Mining:
    """Told every line of the game by the thread that reads the journals, and EDMC's count of the hold by EDMC's own
    thread; asked by both and by the thread that draws. Held for a moment at a time, never while a file is read."""

    def __init__(self, config: Callable[[], Any], folder: "Callable[[], Optional[Path]]", now: Callable[[], float] = time.time,
                 changed: Callable[[], None] = lambda: None):
        self.config = config
        self.folder = folder
        self.now = now
        self.changed = changed
        self.on_note: Callable[[Note], None] = lambda note: None
        self.lock = threading.Lock()
        self.each: "dict[str, Miner]" = {}
        # The one EDMC follows, and its count of what each has in the hold.
        self.fid: Optional[str] = None
        self.counted: "dict[str, dict[str, int]]" = {}
        # And how many tons its ship holds.
        self.room: "dict[str, int]" = {}
        # Whose market's file is still to be read, its number, and the looks left.
        self.to_read: "Optional[tuple[str, int, int]]" = None
        # The window was told that something changed and has not looked yet.
        self.told_it = False
        # The words of the next stop in EDMC, where it is one of a trip and they are in the system with this number (route.py).
        self.sent_for: "Callable[[int], str]" = lambda number: ""
        # When this evening began for a commander (edfinder_way.py).
        self.evening_from: "Callable[[str], float]" = lambda fid: float("inf")
        # Told the sales of a docking, each time they are summed up, as ED-Finder takes them (edfinder_mined.py).
        self.on_sales: "Callable[[str, list[dict]], None]" = lambda fid, sales: None
        # What their own sales gave, the oldest first. Every commander's teach all: nothing says that the rate goes by who sells.
        self.visits = self._kept()

    def _kept(self) -> "list[Visit]":
        try:
            kept = json.loads(self.config().get_str(SALES_SETTING) or "[]")
            found = [Visit(float(at), int(system), THIS_ONE if kind in KEPT_BEFORE else str(kind), int(credits_), int(merits), int(sales)) for at, system, kind, credits_, merits, sales in kept]
            return [one for one in found if one.merits > 0 and one.credits > 0]
        except (ValueError, TypeError):
            return []

    def _keep(self, visit: Visit) -> None:
        """Once for each visit, however often its lines are read."""
        visits = sorted([*(one for one in self.visits if (one.at, one.system) != (visit.at, visit.system)), visit])[-SALES_KEPT:]
        if visits != self.visits:
            self.visits = visits
            self.config().set(SALES_SETTING, json.dumps([list(one) for one in visits]))

    def _usual(self, why: str, here: Where, rank: Optional[int]) -> "tuple[int, bool]":
        return usual_rate(self.visits, why, here, rank)

    def _miner(self, fid: str) -> Miner:
        if fid not in self.each:
            self.each[fid] = miner = Miner()
            miner.on_visit = self._keep
            miner.on_sales = lambda sales: self.on_sales(fid, sales)
            miner.rocks = lambda: self.rocks(miner.here)
            miner.usual = self._usual
        return self.each[fid]

    # -- the member's choice; EDMC's main thread

    def on(self) -> bool:
        return self.config().get_str(MINING_SETTING) != NOT_WANTED

    def rocks_typed(self) -> str:
        return self.config().get_str(ROCKS_SETTING) or ""

    def rocks(self, here: Optional[Where] = None) -> Rocks:
        """Their own limits; and in the system that the page sent them to, the good that it sent them for."""
        typed = self.rocks_typed()
        if typed == NO_ROCKS:
            return Rocks({}, False)
        rocks = as_rocks(typed or ROCKS_USUAL)[0]
        kept = keeps(self.sent_for(here.number)) if here is not None else []
        if not kept or rocks.found(kept[0]) is not None:
            return rocks
        came = letters_of(kept[0])
        return rocks._replace(least={**rocks.least, came: CAME_FROM}, came=came)

    def choose_rocks(self, text: str) -> None:
        """Only what can be used is kept: the box then shows what counts. Empty, and with nothing that can be used, the usual counts."""
        self.config().set(ROCKS_SETTING, NO_ROCKS if text.strip().casefold() == NO_ROCKS else as_rocks(text)[1])

    def choose(self, on: bool) -> None:
        self.config().set(MINING_SETTING, "" if on else NOT_WANTED)
        self._tell()

    def _tell(self) -> None:
        if not self.told_it:
            self.told_it = True
            self.changed()

    # -- what happens

    def follow(self, fid: str, state: Any) -> None:
        """EDMC's own account of the ship of the commander it follows, with each line of the journal."""
        cargo = state.get("Cargo") if isinstance(state, dict) else None
        counted = {good_of(good): tons for good, tons in cargo.items() if count_of(tons)} if isinstance(cargo, dict) else None
        room = count_of(state.get("CargoCapacity")) if isinstance(state, dict) else None
        with self.lock:
            before = (self.fid, self.counted.get(fid), self.room.get(fid))
            self.fid = fid
            if counted is not None:
                self.counted[fid] = counted
            if room is not None:
                self.room[fid] = room
            new = before != (fid, self.counted.get(fid), self.room.get(fid))
            miner = self.each.get(fid)
            said = while_mining(miner, self.counted.get(fid), self.room.get(fid), self.now()) if miner is not None and counted is not None else None
            full = said is not None and said.full and miner is not None and miner.dig is not None and not miner.dig.full
            if full and miner is not None and miner.dig is not None:
                miner.dig.full = True
        if new:
            self._tell()
        if full and said is not None and self.on():
            self.on_note(Note("Your hold is full", said.merits[0], GREEN if said.merits[1] == QUIET else RED))

    def line(self, fid: str, entry: dict) -> None:
        """A line that the game has just written, or wrote before EDMC was started in a file it still writes."""
        if entry.get("event") not in READ:
            return
        try:
            note = self._take(fid, entry)
        except Exception:  # noqa: BLE001 - it must never stop what is sent
            logger.exception("ED-Finder: a line about mining could not be read")
            return
        self._tell()
        if note is not None and self.on():
            self.on_note(note)

    def _take(self, fid: str, entry: dict) -> Optional[Note]:
        at = seconds_of(entry.get("timestamp"))
        if at is None:
            return None
        with self.lock:
            miner = self._miner(fid)
            if at < miner.newest - OLD_LINE_SECONDS:
                return None
            miner.newest = max(at, miner.newest)
            last = miner.dig.rock if miner.dig is not None else None
            miner.line(entry)
            news = self.now() - at < NEW_SECONDS
            if entry.get("event") == "ProspectedAsteroid":
                rock = miner.dig.rock if miner.dig is not None else None
                if rock is None or not news or miner.power is None or self.fid not in (None, fid) or (last is not None and last.made_of == rock.made_of):
                    # The same rock read once more, when some of it was mined, is no news.
                    return None
                return note_of(rock)
            if entry.get("event") == "Market" and miner.berth is not None and count_of(entry.get("MarketID")) == miner.berth.market and news:
                # An old file, or another market's, says nothing of this one.
                self.to_read = (fid, entry["MarketID"], MARKET_LOOKS)
            if entry.get("event") != "Docked" or not news or self.fid not in (None, fid):
                return None
            found = before_a_sale(miner, self.counted.get(fid), self.visits)
        return Note("Do not sell here for merits", found.said.why[0], RED) if found is not None and found.none else None

    def look(self) -> None:
        """Now and then, on the thread that reads the journals: what the sales came to, once no more are made; and the
        market's file, which the game may still be writing."""
        self._sum_up()
        with self.lock:
            wanted, self.to_read = self.to_read, None
        folder = self.folder() if wanted is not None else None
        if wanted is None or folder is None:
            return
        fid, number, looks = wanted
        try:
            found = market_of(json.loads((folder / MARKET_LIST).read_text(encoding="utf-8", errors="replace")), number)
        except Exception as failure:  # noqa: BLE001 - missing, half written or not a list
            logger.info("ED-Finder: could not read %s: %s", MARKET_LIST, failure)
            with self.lock:
                if looks > 1 and self.to_read is None:
                    self.to_read = (fid, number, looks - 1)
            return
        with self.lock:
            miner = self.each[fid]
            if miner.berth is not None and miner.berth.market == number:
                miner.market = found
        self._tell()

    def _sum_up(self) -> None:
        notes = []
        with self.lock:
            for fid, miner in self.each.items():
                run, now = miner.run, self.now()
                if run is None or run.summed == len(run.sales) or now - run.sales[-1].at < SUMMED_UP_AFTER:
                    continue
                # Of a visit only what no note has said yet.
                new, more = run.sales[run.summed:], run.merits() - run.noted
                miner.sum_up()
                run.noted = run.merits()
                if more > 0 and self.fid in (None, fid) and now - run.sales[-1].at < NEW_SECONDS:
                    notes.append(Note("+{:,} merits".format(more), "%s, %s credits" % (
                        t(sum(sale.tons for sale in new)), in_credits(sum(sale.credits for sale in new))), GREEN))
        for note in notes if self.on() else ():
            self.on_note(note)
        if notes:
            self._tell()

    def look_back(self, files: "Iterable[Path]", days: float = LOOK_BACK_DAYS) -> None:
        """At the start of EDMC, before any line that is new: the journals that the game has done with, the oldest first.
        Nothing before the first ton that was mined can matter, and most members never mined one."""
        mined = False
        for path in files:
            try:
                if path.stat().st_mtime < self.now() - days * 86_400:
                    continue
                data = path.read_bytes()
            except OSError as failure:
                logger.info("ED-Finder: could not read %s: %s", path.name, failure)
                continue
            mined = mined or MINED_LINE.search(data) is not None
            if mined:
                self._read_old(data)

    def nobodys(self, kind: Any) -> None:
        """A line of a journal that has named no commander: the second part of a long evening, or one that the game began anew.
        It may be anybody's here. So of every hold it is not known any more where it was mined, nor where they are."""
        if kind not in READ or kind in SAYS_WHOSE:
            return
        with self.lock:
            for miner in self.each.values():
                miner.forget()
        self._tell()

    def _read_old(self, data: bytes) -> None:
        fid = None
        for line in data.splitlines():
            if A_KIND.search(line) is None:
                continue
            entry = None
            try:
                entry = json.loads(line.decode("utf-8", errors="replace"))
                if not isinstance(entry, dict):
                    continue
                if from_a_beta(entry):
                    return
                if entry.get("event") in ("Commander", "LoadGame") and isinstance(entry.get("FID"), str) and FID.fullmatch(entry["FID"]):
                    fid = entry["FID"]
                if fid is None:
                    self.nobodys(entry.get("event"))
                elif entry.get("event") in READ:
                    self._take(fid, entry)
            except Exception as failure:  # noqa: BLE001 - one line, whatever it is
                not_read(entry, failure)

    # -- what is shown

    def told(self) -> "Optional[Mined | Digging]":
        """What to say now to the commander EDMC follows; None for nothing."""
        self.told_it = False
        if not self.on():
            return None
        with self.lock:
            miner = self.each.get(self.fid or "")
            if miner is None:
                return None
            digging = while_mining(miner, self.counted.get(self.fid or ""), self.room.get(self.fid or ""), self.now())
            if digging is not None:
                return digging
            found, sold = before_a_sale(miner, self.counted.get(self.fid or ""), self.visits), after_a_sale(miner, self.now(), self.evening_from(self.fid or ""))
        if found is None or sold is None:
            return found.said if found is not None else sold
        # There is more to sell: that leads, with what was sold so far at its foot.
        return found.said._replace(so_far=("Sold so far", sold.title if sold.good else "no merits")) if sold.title not in (WAITS, UNCLEAR) else found.said

    def lines(self) -> "list[str]":
        """The same in a few lines, for EDMC's window and for an overlay that draws no panels."""
        said = self.told()
        return said.lines() if said is not None else []


class _Past(Mining):
    """One that reads old journals for their sales alone: what the real one knows is not touched."""

    def _keep(self, visit: Visit) -> None:
        self.visits = sorted([*self.visits, visit])[-SALES_KEPT:]


def past_sales(mining: Mining, files: "list[Path]") -> "list[tuple[str, list[dict]]]":
    """The sales in all these journals, the oldest first, by the commander."""
    found: "list[tuple[str, list[dict]]]" = []
    past = _Past(mining.config, lambda: None, mining.now)
    past.on_sales = lambda fid, sales: found.append((fid, sales))
    past.look_back(files, days=float("inf"))
    for miner in past.each.values():
        # The one they are docked for now, if any.
        miner.end_run()
    return [(fid, sales) for fid, sales in found if sales]
