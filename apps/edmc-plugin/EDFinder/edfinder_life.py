"""What to do in the system you are in: which planet with life first, whether anyone
has walked there, how far and how heavy it is, what the kinds of life on a mapped one
pay, and what is left to sample. For exobiology.

It is from the game's own lines on this PC, as edfinder_follow.py reads them, so
it does not matter whether the game or EDMC was started first. Nothing here is sent,
and no site is asked for it. Two things are not this PC's game's. Where the system is one of
ED-Finder's targets, the answer about those (edfinder_target.py) also says what on a planet would
be new for the member's codex, and that stands at the end of its line. And what the member sampled
on another PC of theirs is marked from ED-Finder's answer about what is on board unsold (route.py asks
it for edfinder_unsold.py; ``Planets.elsewhere``): finished kinds are done and the one begun is begun.
With the same answer comes what they sampled before in the system they are in, on any PC, whatever
became of it (``Planets.before``): what is sold is done and says "sold", what a death took is there to
take again and says "lost before", on the planet's line as soon as they are in the system. Where nothing
else is left the system says so in one line.

Which planet comes first (``in_order``): nobody has walked there; then what the life on it
pays; of those within a million of each other a light one before a heavy one, then the
nearer. Before a planet is mapped that is what the life on planets like it paid, by its own
scan, its count of signals and its star (likely_worth.json, which says from what, and how
well it does). One with no answer there stands where others with as many signals do.

How the game writes these lines, from Frontier's journal manual as
https://elite-journal.readthedocs.io has it (Travel, Exploration): ``ApproachBody`` when
the distance to a planet drops to within Orbital Cruise, ``LeaveBody`` when it rises above
it; ``FSSAllBodiesFound`` once every body is identified; ``FSSBodySignals`` for a body in the
full spectrum scan, with its signals. It does not say that a body without signals gets no
line. Players report so, and that a body the ship scanned by itself in passing gets none
either, whatever lives there, until it is looked at in the scanner:
https://forums.frontier.co.uk/threads/journal-file-entry-fssbodysignals-missing-for-autoscanned-bodies.620100
So no signals are "reported" here, never "there are none"; and a planet that was only
passed is said to be not counted.

What it says that a planet pays is all the life on it, once: "21 M, or 104 M with the bonus", in
the same words and by the same rule as ED-Finder's Exobiology page (``Pays``). The first-time
bonus goes to the first who sells a species there, not to the first who walks there: so its
figure is said where somebody has walked too, and that they have stands beside it. Where people
live there is no bonus, and no word of one.

What a kind pays comes from species_prices.json, a copy of ED-Finder's own list (a
test holds the two together). It is made from EDDI's figures, Apache License 2.0: the
file says from what, and LICENSE-APACHE is the licence. A map names only the kind of life;
which species it is, the game says at the first sample, or when it is looked at with the
composition scanner.

On a planet with several kinds the well paid ones bring most of the money in a part of the time,
so a kind that pays less than the member's own limit with the first-time bonus is marked "small"
(``Kind.small``; the limit is theirs to change in the settings, edfinder_choices.py's ``SmallChoice``,
40 M unless they typed another). It goes by the bonus's figure also where there is none to be had,
so that a kind is small or not whatever the planet. The planet's sum stays that of all its life. Until then species_where.json says which it can be on such a planet, by
what players found: the file says from what, and how well that does. The rest is
ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
import time
from pathlib import Path
from typing import Any, Callable, NamedTuple, Optional

from edfinder_choices import MAP_USUAL, SMALL_USUAL
from edfinder_journal import ARRIVED, a_number, seconds_of
from edfinder_maps import ToMap, map_of
from edfinder_panels import PAYS_LITTLE, RED, SMALL, SPOTS_SHOWN, Note, Sampled, Spot
from edfinder_watcher import BIOLOGICAL, COUNTED

PLANETS_SHOWN = 4
# From here on a planet is said to be heavy, and stands after a light one that is alike.
HEAVY_G = 1.0
# The journal gives gravity in metres a second, each second.
ONE_G = 9.80665
# What a species pays the first who sells it there: so many times its price.
FIRST_TIMES = 5
# Two sums no further apart than this are said as one, in hundredths.
ONE_SUM = 115
# Where they can dock people live or build, unless it is one of these, which come and go.
COME_AND_GO = {"FleetCarrier", "SquadronCarrier", "MegaShip"}
# In millions. Two planets no further apart than this are taken for alike; and while they scan,
# another one takes the first place only with so much more.
ALIKE, CLEARLY_BETTER = 1.0, 3.0
# The same for two planets of which only the count of signals is known.
CLEARLY_MORE = 2
# What one of the older kinds pays, about: those that grow without an atmosphere.
OLDER = 1.6
# The three samples of one species, and the game's word for each line of them.
SAMPLES = 3
# In millions, with the first-time bonus: what is left behind is said from here on.
LEFT_BEHIND = 50.0
# A line of the game's is news for so long: for a note at the top of the screen.
NEWS_SECONDS = 60.0
# Status.json's ``Flags2``, bit 19: the frame shift drive is charging for a jump to another system ("Fsd
# hyperdrive charging" in Frontier's journal manual, Status File). ``Flags`` bit 17, "Fsd Charging" there and
# ``FlagsFsdCharging`` in EDMC's edmc_data.py, is set for a hop into supercruise too, and is not asked.
HYPERDRIVE_CHARGING = 1 << 19

# What ED-Finder says became of a sample from before, and the words for each.
ON_BOARD, SOLD, LOST, GONE = "on_board", "sold", "lost", "gone"
# "no longer on board" is the site's word for it too (the web's system-life.ts).
BEFORE = {SOLD: SOLD, GONE: "no longer on board"}
LOST_BEFORE = "lost before"
ALL_BEFORE = "You sampled all of it here before"
# Of so many systems ED-Finder's last word of that is kept.
HEARD_KEPT = 50
# Of so many systems they have left, what this PC's game said of each is kept for when they come back: the
# game writes its scans once, and a second honk brings none of them again. In memory only, until EDMC is shut.
SYSTEMS_KEPT = 20

GENUS = re.compile(r"\$Codex_Ent_(\w+?)_Genus_Name;?", re.IGNORECASE)
CODE = re.compile(r"\$Codex_Ent_(\w+?)_Name;?", re.IGNORECASE)

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


def _read(name: str, part: str) -> dict:
    try:
        return json.loads(Path(__file__).with_name(name).read_text(encoding="utf-8"))[part]
    except Exception:  # noqa: BLE001 - without it the kinds are named, and no pay or no species is
        logger.exception("ED-Finder: could not read %s", name)
        return {}


_SPECIES = {code.casefold(): one for code, one in _read("species_prices.json", "species").items()}
PRICES = {code: int(one["value_cr"]) for code, one in _SPECIES.items()}
NAMES = {code: str(one["name"]) for code, one in _SPECIES.items()}
GROWS = _read("species_where.json", "grows")
# A species is named before the game does it where so many of a hundred finds on such planets
# were that one, of so many finds at least.
SURE_SHARE, SURE_FINDS = 0.95, 10
# So much outside of what was found is still taken: kelvin, and g.
WARMTH_ROOM, WEIGHT_ROOM = 1.5, 0.01
# What the life on planets like it paid, and that by the count of signals alone.
WORTH = _read("likely_worth.json", "worth")
BY_SIGNALS = _read("likely_worth.json", "by_signals") or [0.0]
# A kind of 7 million or more is said to be likely where so many of 1,000 planets like it had one; and
# that there is little, where no more than so many had. Between them the odds are said, from
# so many on: below that they were not right often enough.
LIKELY, LITTLE, ODDS_FROM = 900, 5, 30
GOOD = 7_000_000
ODDS = ((1, 20), (1, 10), (1, 7), (1, 5), (1, 4), (1, 3), (1, 2), (2, 3), (3, 4), (4, 5))
FAMILIES = {code.split("_")[0]: name.split(" ")[0] for code, name in NAMES.items() if code.split("_")[-1].isdigit()}
# The least that a kind growing on a planet pays.
CHEAPEST = min((pays for code, pays in PRICES.items() if code.split("_")[0] in FAMILIES), default=0)
KIND_NAMES = frozenset(name.casefold() for name in FAMILIES.values())
VOLCANISMS = ("water", "nitrogen", "silicate", "metallic", "carbon dioxide", "methane", "ammonia", "rocky")


def could_be(family: str, planet_class: str, air: str, volcanism: str, kelvin: float, weight: float) -> "dict[str, int]":
    """The species of a kind that were found on such planets, with how many finds. ``volcanism``
    is the game's line ("minor water geysers volcanism"), or "". One warmer, colder or heavier
    than all of them has the same to choose from. None known, or too few finds to go by: empty."""
    eruption = next((one for one in VOLCANISMS if one in volcanism.casefold()), "") if volcanism else ""
    found = GROWS.get(family, {}).get("%s|%s|%s" % (planet_class, air, eruption), {})
    fits = {code: times for code, (times, coldest, warmest, heaviest) in found.items()
            if coldest - WARMTH_ROOM <= kelvin <= warmest + WARMTH_ROOM and weight <= heaviest + WEIGHT_ROOM}
    fits = fits or {code: one[0] for code, one in found.items()}
    return fits if sum(fits.values()) >= SURE_FINDS else {}


def star_letter(star_type: Any) -> Optional[str]:
    """"K" of "K_OrangeGiant", "D" of "DA", as likely_worth.json has them."""
    if not isinstance(star_type, str) or not star_type:
        return None
    return "D" if star_type.startswith("D") else star_type.split("_")[0]


class Worth(NamedTuple):
    """An answer of likely_worth.json, which says what each is; the money in millions."""
    planets: int
    pays: float
    least: float
    most: float
    good: int
    kinds: str
    best: str
    other: str


def worth_of(planet_class: str, air: str, volcanism: str, kelvin: float, weight: float, signals: int,
             star: Optional[str]) -> Optional[Worth]:
    """What was on planets like it. None where there is no answer, or where it hangs on
    the star and that is not known."""
    told = WORTH.get("%s|%s" % (planet_class, air))
    eruption = next((one for one in VOLCANISMS if one in volcanism.casefold()), "")
    amounts = {"kelvin": kelvin, "g": weight, "signals": signals}
    while told is not None and isinstance(told[0], str):
        what, limit, yes, no = told
        if what in amounts:
            told = yes if amounts[what] <= limit else no
        elif what == "star" and star is None:
            return None
        else:
            told = yes if limit == (star if what == "star" else eruption) else no
    return None if told is None else Worth(*told)


class Foretold(NamedTuple):
    """What is said of the life on a planet before it is mapped. ``words``: what is likely there
    ("likely Stratum Tectonicas and 2 more kinds"); ``least`` and ``most``: what it pays, in credits,
    all of it but with ``of_one``: that is for the kind in the words alone, with its ``odds`` ("1 in 7
    chance"), and ``other`` is there where that is not. ``logged``: so much of it has no bonus, as
    the game said that somebody had logged it."""
    words: str
    least: int
    most: int
    of_one: bool = False
    odds: str = ""
    other: str = ""
    logged: int = 0

    def pays(self, times: int) -> "Pays":
        without = self.logged * (times - 1)
        return Pays(self.least, self.most, self.least * times - without, self.most * times - without)

    def whole(self, times: int) -> str:
        """All that is said of it, where the sum is of one kind that may not be there."""
        return "%s: %s%s" % (self.words, self.pays(times).words(), ". Otherwise it is %s" % self.other if self.other else "")

    def short(self, times: int) -> str:
        return "%s%s" % ("%s of " % self.odds if self.of_one else "", self.pays(times).short())


def code_of(name: Any) -> Optional[str]:
    """"$Codex_Ent_Stratum_07_Name;" is "stratum_07", as in ``PRICES``."""
    found = CODE.fullmatch(name) if isinstance(name, str) else None
    return found.group(1).casefold() if found else None


def millions(credits_: int) -> str:
    """1362000 is "1.4", 19010800 is "19", 4000000 is "4". A half goes up, as on ED-Finder's pages:
    Python's own rounding gives 132 for 132.5."""
    if credits_ >= 9_950_000:
        return str((credits_ + 500_000) // 1_000_000)
    whole, tenth = divmod((credits_ + 50_000) // 100_000, 10)
    return "%d.%d" % (whole, tenth) if tenth else str(whole)


def sums(least: int, most: int) -> str:
    """"21 M"; "26 to 30 M" where it can be several and they are not nearly the same."""
    return "%s%s M" % ("%s to " % millions(least) if most * 100 > least * ONE_SUM else "", millions(most))


class Pays(NamedTuple):
    """What something pays in credits, from and to: by the list, and with the first-time bonus,
    which is worked out from the credits and only then rounded."""
    least: int
    most: int
    least_with: int
    most_with: int

    def words(self) -> str:
        """"21 M, or 104 M with the bonus"; "21 M" where there is none to be had."""
        alone = sums(self.least, self.most)
        return alone if self.most_with == self.most else "%s, or %s with the bonus" % (alone, sums(self.least_with, self.most_with))

    def short(self) -> str:
        """For over the game, where there is no room for both: never the higher one alone."""
        return sums(self.least_with, self.most_with) + (" with the bonus" if self.most_with != self.most else "")


def good_life(times: int) -> str:
    """What is looked for: a kind that pays ``GOOD`` or more, by the figure all the others have."""
    return "life worth %s M or more%s" % (millions(GOOD * times), " with the bonus" if times > 1 else "")


def kinds_of_life(number: int, more: bool = False) -> str:
    return "%d %skind%s of life" % (number, "more " if more else "", "" if number == 1 else "s")


class Kind:
    """One kind of life on a planet, as its map lists it. The game's "genus"."""

    def __init__(self, genus: str, name: str):
        found = GENUS.fullmatch(genus)
        # What its species' codes begin with. The older kinds have codes of another make.
        self.family = found.group(1).casefold() + "_" if found else None
        self.name = name
        # The species' own name, once a sample has told it.
        self.title = ""
        self.species: Optional[str] = None
        # Which it can be on such a planet, with how often it was, until the game says it.
        self.could: "dict[str, int]" = {}
        # How many of its three samples are in the tool.
        self.taken = 0
        self.done = False
        # Sold: a death does not bring it back.
        self.sold = False
        # What ED-Finder says became of a sample of it from before, of which this PC's game has no
        # line: "sold"; "gone", which is off the board with nothing to say how; or "lost", which a
        # death took, so that it is not done. "": this PC's game, or what is on board, says it all.
        self.before = ""
        # Done by ED-Finder's word alone: a later answer may take that back, as this PC's game never said it.
        self.told = False
        # Whether somebody had logged this species there before, by the game's word on a sample.
        # None: it has not said.
        self.logged: Optional[bool] = None

    def likely(self) -> Optional[str]:
        """The one species it nearly certainly is, before the game has said it."""
        finds = sum(self.could.values())
        if self.species is not None or finds < SURE_FINDS:
            return None
        best = max(self.could, key=lambda code: self.could[code])
        return best if self.could[best] >= SURE_SHARE * finds and best in PRICES else None

    def named(self) -> str:
        return self.title or NAMES.get(self.likely() or "") or self.name

    def pays(self) -> "list[int]":
        if self.species in PRICES:
            return [PRICES[self.species]]
        likely = self.likely()
        if likely is not None:
            return [PRICES[likely]]
        open_ = sorted(PRICES[code] for code in self.could if code in PRICES)
        if open_:
            return open_
        return sorted(value for code, value in PRICES.items() if self.family and code.startswith(self.family))

    def about(self) -> float:
        """In millions, what it is taken to pay for the order of the planets."""
        pays = self.pays()
        if len(set(pays)) > 1 and self.could:
            finds = {code: times for code, times in self.could.items() if code in PRICES}
            return sum(PRICES[code] * times for code, times in finds.items()) / sum(finds.values()) / 1e6
        return sum(pays) / len(pays) / 1e6 if pays else OLDER

    def times(self, planets: int) -> int:
        """Of its price: as for the planet, but where the game says that it was logged before."""
        return 1 if self.logged else planets

    def most(self, times: int) -> int:
        return max(self.pays(), default=0) * times

    def small(self, under: int) -> bool:
        """Not worth the walk beside better ones: the most it can pay with the first-time bonus is under
        the member's limit. Never one that is done, nor one whose price is not known."""
        return not self.done and bool(self.pays()) and self.most(FIRST_TIMES) < under

    def paid(self, planets: int) -> Optional[Pays]:
        """From the least to the most of the species it can be. None where no price is known."""
        pays, times = self.pays(), self.times(planets)
        return Pays(pays[0], pays[-1], pays[0] * times, pays[-1] * times) if pays else None

    def said(self) -> str:
        """A word of what became of it, for one that was sampled before: in the place of what it pays where
        nothing of it is to be had any more, and before the figure where it is there to take again."""
        if self.done:
            return BEFORE.get(self.before, SOLD if self.sold else "")
        return LOST_BEFORE if self.before == LOST else ""

    def in_a_row(self, planets: int) -> str:
        """For a row below the words "with the bonus": "95 M", "8.4 to 33 M"; "likely 8.3 M" where
        the game has not said yet which species it is, but it is nearly sure. Nothing of one that is
        sold: its word stands there (``said``)."""
        if self.done and self.said():
            return ""
        paid = self.paid(planets)
        if paid is None:
            return ""
        return "%s%s%s" % ("likely " if self.likely() else "", sums(paid.least_with, paid.most_with),
                           ", no bonus" if self.logged and planets > 1 else "")

    def words(self, planets: int, under: int = 0) -> str:
        """For the older overlay's line of kinds, which ends with the word of the bonus. A small one
        has no figure there, like one that is done: the line has room for few words."""
        if self.done:
            return " ".join(one for one in ("✓ %s" % self.name, self.said()) if one)
        if self.small(under):
            return "%s: %s" % (SMALL, self.named())
        paid = self.in_a_row(planets).removeprefix("likely ")
        return " ".join(one for one in ("likely %s" % self.named() if self.likely() else self.name, self.said(), paid) if one)


class Planet:
    """What the game has said, in this system, of one body."""

    def __init__(self) -> None:
        self.name = ""
        # Whether anyone has walked there. None: the game has not said.
        self.walked: Optional[bool] = None
        # Its biological signals. None: they have not been counted.
        self.life: Optional[int] = None
        # An atmosphere: the kinds that came with Odyssey need one, and they pay the most.
        self.air = False
        self.lands = False
        # It was looked at in the full spectrum scanner, which counts signals where there are any.
        self.looked_at = False
        self.distance_ls: Optional[float] = None
        self.gravity_g: Optional[float] = None
        # By the game's own word for each. Empty until its surface is mapped, or it is sampled.
        self.kinds: "dict[str, Kind]" = {}
        # Its place among the scans: a later one is higher.
        self.scanned = 0
        # The member was the first to walk there: the game's later "yes" means them.
        self.own = False
        # What decides which species grow there: its class, air, volcanism, warmth and weight.
        self.sort: "Optional[tuple[str, str, str, float]]" = None
        # The number of the star it goes round, and that star's letter; "pair" where it goes round
        # two together. None: not known.
        self.sun: Optional[int] = None
        self.star: Optional[str] = None
        # What was on planets like it, while it is not mapped.
        self.like: Optional[Worth] = None
        # People live or build in its system: no first-time bonus.
        self.people = False

    def done(self) -> int:
        return sum(kind.done for kind in self.kinds.values())

    def left(self) -> Optional[int]:
        """How many kinds are still to be sampled. A signal is one kind."""
        if self.life is None and not self.kinds:
            return None
        return max(self.life or 0, len(self.kinds)) - self.done()

    def known(self) -> bool:
        """Whether there is something to say of it."""
        if self.kinds:
            return True
        return self.lands and self.walked is not None and (self.air or bool(self.life))

    def group(self) -> int:
        """Nobody has walked there and there is life; the same where the life was not
        counted; life where someone has walked; the rest."""
        if self.left() == 0:
            return 5
        if self.left() is None:
            return 4 if self.walked else 1
        # Without an atmosphere only the older kinds grow, which pay little.
        return (2 if self.walked else 0) if self.air else 3

    def heavy(self) -> bool:
        return self.gravity_g is not None and self.gravity_g >= HEAVY_G

    def judge(self) -> None:
        """What was on planets like it."""
        known = self.sort is not None and self.gravity_g is not None and self.life
        self.like = worth_of(*self.sort, self.gravity_g, self.life, self.star) if known and self.air else None  # type: ignore[misc, arg-type]

    def judged(self) -> bool:
        return self.like is not None or bool(self.kinds) and not self.unknown()

    def pays(self) -> float:
        """What is left on it is taken to pay, in millions and without the first-time bonus."""
        if not self.air and not self.kinds:
            return OLDER * (self.left() or 0)
        left = sum(kind.about() for kind in self.kinds.values() if not kind.done)
        if not self.unknown():
            return left
        done = sum(kind.about() for kind in self.kinds.values() if kind.done)
        before = self.like.pays if self.like is not None else BY_SIGNALS[min(self.life or 1, len(BY_SIGNALS)) - 1]
        return max(left, before - done)

    def far(self) -> float:
        return float("inf") if self.distance_ls is None else self.distance_ls

    def clearly_before(self, other: "Planet") -> bool:
        if self.group() != other.group():
            return self.group() < other.group()
        if not self.judged() and not other.judged():
            return (self.left() or 0) >= (other.left() or 0) + CLEARLY_MORE
        return self.pays() >= other.pays() + CLEARLY_BETTER

    def lost(self) -> "list[Kind]":
        """What ED-Finder says a death took here, and is there to take again: the best paid first."""
        return [kind for kind in self.sorted_kinds() if not kind.done and kind.before == LOST]

    def lost_words(self) -> str:
        """"lost before: Stratum Tectonicas. 2 more kinds"; "" where a death took nothing here. What is foretold
        of the rest stands in the place of their number, where it is not about what was lost."""
        lost = self.lost()
        if not lost:
            return ""
        said, rest = self.foretold(), (self.left() or 0) - len(lost)
        more = "%d more kind%s" % (rest, "" if rest == 1 else "s") if rest else ""
        if said is not None and said.words:
            more = said.words[:1].upper() + said.words[1:]
        return "%s: %s%s" % (LOST_BEFORE, in_words([kind.named() for kind in lost]), ". %s" % more if more else "")

    def foretold(self) -> Optional[Foretold]:
        """What is said of its life before it is mapped; None where nothing is. Of a planet of which something is
        known already only where a death took some of it, and the rest has no name yet."""
        if self.like is None or not self.life or self.sort is None:
            return None
        if not self.kinds:
            return self._like_it(self.like)
        return self._with_the_lost(self._like_it(self.like)) if self.lost() and self.unknown() else None

    def _with_the_lost(self, said: Foretold) -> Foretold:
        """The same of what is left there: less what is done, and never under what is known to be there and the
        cheapest there is for each of the rest. Its words only where what was lost does not answer them."""
        done = [kind.pays() for kind in self.kinds.values() if kind.done and kind.pays()]
        left = [kind for kind in self.kinds.values() if not kind.done and kind.pays()]
        rest = (self.left() or 0) - len(left)
        least, most = (sum(way(kind.pays()) for kind in left) + rest * CHEAPEST for way in (min, max))
        # That there is a well paid kind is answered by one that is sold too; that there is little, only by one that is left.
        answered = any(FAMILIES.get((kind.family or "")[:-1], kind.name) in said.words for kind in self.kinds.values()) or (
            good_life(self.bonus()) in said.words and any(max(pays) >= GOOD for pays in [*done, *(kind.pays() for kind in left)])) or (
            said.words == PAYS_LITTLE and any(max(kind.pays()) >= GOOD for kind in left))
        return Foretold("" if answered else said.words, max(said.least - sum(max(one) for one in done), least),
                        max(said.most - sum(min(one) for one in done), most), logged=sum(min(kind.pays()) for kind in left if kind.logged))

    def _like_it(self, like: Worth) -> Foretold:
        """By what was on planets like it."""
        assert self.life and self.sort is not None
        if like.good <= LITTLE:
            return Foretold(PAYS_LITTLE, round(like.least * 1e6), round(like.most * 1e6))
        if like.good >= LIKELY:
            return self._likely(like)
        least, most = round(like.least * 1e6), round(like.most * 1e6)
        if like.good < ODDS_FROM:
            return Foretold("", least, most)
        part, of = min(ODDS, key=lambda odds: abs(odds[0] / odds[1] - like.good / 1000))
        name = NAMES.get(like.best) or FAMILIES.get(like.best) or good_life(self.bonus())
        if self.life > 1 or like.best not in PRICES:
            # What else is there pays too: the sum is for all of it.
            return Foretold("%d in %d chance of %s" % (part, of, name), least, most)
        price, odds = PRICES[like.best], "%d in %d chance" % (part, of)
        return Foretold("%s of %s" % (odds, name), price, price, True, odds, FAMILIES.get(like.other, ""))

    def _likely(self, like: Worth) -> Foretold:
        """The best kind that nearly every such planet had, by its species where that is nearly
        sure too, and how many more there are."""
        kinds = []
        for family in like.kinds.split():
            kind = Kind("$Codex_Ent_%s_Genus_Name;" % family, FAMILIES.get(family, family))
            kind.could = could_be(family, *self.sort, self.gravity_g)  # type: ignore[misc, arg-type]
            kinds.append(kind)
        good = [kind for kind in kinds if min(kind.pays(), default=0) >= GOOD]
        # Of those with no name yet, where a death has told of some.
        more = self.unknown() - 1
        words = "likely %s" % good_life(self.bonus()) if not good else "likely %s%s" % (
            max(good, key=lambda kind: kind.about()).named(), " and %d more kind%s" % (more, "" if more == 1 else "s") if more else "")
        if len(kinds) == self.life and all(len(set(kind.pays())) == 1 for kind in kinds):
            total = sum(kind.pays()[0] for kind in kinds)
            return Foretold(words, total, total)
        return Foretold(words, round(like.least * 1e6), round(like.most * 1e6))

    def line(self, place: str = "", new: str = "", kinds: bool = False) -> str:
        """``place``: "first", "so far" or "next", where there is a choice. ``new``: what
        would be new for their codex. ``kinds``: their own line comes below, and says what was lost."""
        name = {"first": "%s first", "so far": "%s, best so far", "next": "Then %s"}.get(place, "%s") % self.name
        done, left = self.done(), self.left()
        if left == 0 and done:
            return "✓ %s: all sampled" % self.name
        lost = "" if kinds else self.lost_words()
        words = [lost] if lost else []
        said = self.foretold()
        if said is not None:
            words += [said.words] if said.words and not said.of_one and not lost else []
            words.append("%s: %s" % (said.words, said.pays(self.bonus()).short()) if said.of_one else said.short(self.bonus()))
        if done:
            words.append("%d kind%s left to sample" % (left, "" if left == 1 else "s"))
        elif left is None:
            words.append("life not counted")
        else:
            words.append("%s life signal%s" % (left or "no", "" if left == 1 else "s"))
        if self.walked is not None and not done and not self.own:
            # The game's word. Once they have walked or sampled there themselves it is no news.
            words.append("walked on" if self.walked else "not walked on")
        if self.distance_ls is not None:
            words.append("%s ls" % "{:,.0f}".format(self.distance_ls))
        if self.gravity_g is not None:
            words.append("%s%.2f g" % ("heavy, " if self.heavy() else "", self.gravity_g))
        if new and left != 0:
            words.append(new)
        return "%s: %s" % (name, " · ".join(words))

    def narrow(self) -> None:
        """Which species its kinds of life can be."""
        if self.sort is None or self.gravity_g is None:
            return
        for kind in self.kinds.values():
            if kind.family:
                kind.could = could_be(kind.family[:-1], *self.sort, self.gravity_g)

    def bonus(self) -> int:
        """Of its price, for the first who sells it."""
        return 1 if self.people else FIRST_TIMES

    def times(self, kind: Kind) -> int:
        """The same for a sample on board, by ED-Finder's rule for it (exobiology/my_samples.py, ``bonus``):
        where the sample says that nobody had logged it, and no scan that somebody had walked there."""
        return self.bonus() if kind.logged is False and not self.walked else 1

    def sorted_kinds(self) -> "list[Kind]":
        """What is left first, the best paid first, and what is done behind it."""
        return sorted(self.kinds.values(), key=lambda kind: (kind.done, -max(kind.pays(), default=0), kind.name))

    def unknown(self) -> int:
        """How many of its signals nobody can name yet: it is not mapped."""
        return max(0, (self.life or 0) - len(self.kinds))

    def only_small(self, under: int) -> bool:
        """Its map names every kind, and each that is left is small and not begun: nothing there to go
        back for. One they have begun they mean to finish."""
        left = [kind for kind in self.kinds.values() if not kind.done]
        return bool(left) and not self.unknown() and all(kind.small(under) and not kind.taken for kind in left)

    def worth(self) -> Optional[Pays]:
        """What is left on it pays, all of it. None where a part of it is not known."""
        left = [kind.paid(self.bonus()) for kind in self.kinds.values() if not kind.done]
        if self.unknown() or not any(left):
            return None
        older = round(OLDER * 1e6)
        each = [one or Pays(older, older, older * self.bonus(), older * self.bonus()) for one in left]
        return Pays(*(sum(part) for part in zip(*each, strict=True)))

    def spot(self, new: str = "", kinds: bool = False, under: int = 0) -> Spot:
        """The same as ``line``, for a panel over the game. ``under``: the member's limit for a small kind."""
        times, said, worth = self.bonus(), self.foretold(), self.worth()
        if said is not None:
            pays, short = said.whole(times) if said.of_one else said.pays(times).words(), said.short(times)
        else:
            pays, short = (worth.words(), worth.short()) if worth is not None else ("", "")
        return Spot(
            self.name, self.walked, self.left(),
            "" if self.distance_ls is None else "%s ls" % "{:,.0f}".format(self.distance_ls),
            "" if self.gravity_g is None else "%.2f g" % self.gravity_g, self.heavy(), new if self.left() != 0 else "",
            tuple(Sampled(kind.named(), SAMPLES if kind.done else kind.taken, kind.in_a_row(times), kind.done, kind.small(under),
                          kind.said()) for kind in self.sorted_kinds()) if kinds else (), pays, self.unknown(),
            self.lost_words() or (said.words if said is not None else ""), short, said is not None and said.of_one, times > 1, self.own,
            bool(self.lost()))

    def kinds_line(self, under: int = 0) -> str:
        """For the older overlay."""
        # What is done stands behind the word of the bonus, which is about the figures of what is left: "✓ Stratum,
        # with the bonus" read as if the tick had one.
        gone = [kind for kind in self.sorted_kinds() if kind.done]
        said = " · ".join(kind.words(self.bonus(), under) for kind in self.sorted_kinds() if kind not in gone)
        figures = any(kind.pays() and not kind.done and not kind.small(under) for kind in self.kinds.values())
        return " · ".join(one for one in ("%s, with the bonus" % said if not self.people and figures else said,
                                          *(kind.words(self.bonus(), under) for kind in gone)) if one)


def in_order(planets: "list[Planet]") -> "list[Planet]":
    """The best first (see the top of this file). Of planets with no answer the one with more
    signals goes first, whatever its weight and distance."""
    waiting, out = sorted(planets, key=lambda one: (one.group(), -one.pays(), -one.scanned)), []
    while waiting:
        best = waiting[0]
        alike = [one for one in waiting if one.group() == best.group() and one.pays() >= best.pays() - ALIKE]
        most = max((one.left() or 0 for one in alike if not one.judged()), default=0)
        alike = [one for one in alike if one.judged() or (one.left() or 0) == most]
        out.append(min(alike, key=lambda one: (one.heavy(), one.far(), -one.scanned)))
        waiting.remove(out[-1])
    return out


def in_words(names: "list[str]") -> str:
    return " and ".join([", ".join(names[:-1]), names[-1]] if len(names) > 1 else names)


def more_planets(others: "list[Planet]") -> str:
    """"4 more planets with life", where that has been counted on all of them."""
    if not others:
        return ""
    return "%d more planet%s %s" % (len(others), "" if len(others) == 1 else "s", "with life" if all(one.left() for one in others) else "to look at")


def sun_of(scan: dict) -> "tuple[Optional[int], bool]":
    """The number of the nearest star that a planet goes round, and whether it goes round a
    pair of stars and no star of its own."""
    parents = [one for one in scan.get("Parents") or () if isinstance(one, dict)] if isinstance(scan.get("Parents"), list) else []
    star = next((one["Star"] for one in parents if a_body(one.get("Star"))), None)
    above = next((one for one in parents if "Planet" not in one), {})
    return star, star is None and "Null" in above


def can_be_landed_on(scan: dict) -> bool:
    return scan.get("Landable") is True


def has_air(scan: dict) -> bool:
    """The game gives the atmosphere as a kind and in words; an airless planet has
    "None" and "" there."""
    return any(isinstance(scan.get(key), str)
               and scan[key].strip().lower() not in ("", "none", "no atmosphere")
               for key in ("AtmosphereType", "Atmosphere"))


def a_body(number: Any) -> bool:
    return isinstance(number, int) and not isinstance(number, bool)


class Seen(NamedTuple):
    """What the game said of a system they have left: the part of ``Planets`` that it says once."""
    bodies: "dict[int, Planet]"
    scans: int
    count: Optional[int]
    heard: "set[int]"
    stars: "dict[int, str]"
    all_found: bool
    people: bool
    mapped: Optional[int]
    to_map: "dict[int, tuple[str, ToMap]]"
    probed: "set[int]"


class Planets:
    """The planets of the system one commander is in, from the game's own lines alone."""

    def __init__(self) -> None:
        self.system: Any = None
        self.system_name = ""
        # The planets they sampled in systems they have left.
        self.sampled: "dict[tuple[Any, int], Planet]" = {}
        # Where they were the first to walk.
        self.first_walked: "set[tuple[Any, int]]" = set()
        # The game has said that they are in this system. Not so where that is from a journal it has
        # done with: they may be elsewhere now, and nothing is shown.
        self.there = True
        # When this PC's game last wrote of a sample, and of a sale or a death.
        self.sample_at = self.gone_at = 0.0
        # Under how many credits, with the first-time bonus, a kind of life is small: the member's own limit.
        self.under = SMALL_USUAL * 1_000_000
        # ED-Finder's last word of what they sampled before in each system: for when the game says that they are
        # there, and for when they come back. The newest few.
        self.heard_before: "dict[int, tuple[list[Any], int, float]]" = {}
        # What the game said of the systems they were in last, the newest few: put back when they are there again.
        self.seen: "dict[Any, Seen]" = {}
        self._clear()

    def _clear(self) -> None:
        self.bodies: "dict[int, Planet]" = {}
        self.scans = 0
        # How many bodies the game says there are, and which of them have been scanned.
        self.count: Optional[int] = None
        self.heard: "set[int]" = set()
        # The stars scanned here, by number: the letter of each.
        self.stars: "dict[int, str]" = {}
        self.all_found = False
        # People live here, or build: by the game's count of them, or by a station they docked at.
        self.people = False
        # The body they are at, and the one mapped last.
        self.at: Optional[int] = None
        self.mapped: Optional[int] = None
        # The planets whose map pays well, each with its name, and those that the member has mapped (edfinder_maps.py).
        self.to_map: "dict[int, tuple[str, ToMap]]" = {}
        self.probed: "set[int]" = set()
        # The one that stands first.
        self.top: Optional[Planet] = None
        # The bodies they were told of when they came near, and the planets they were told they leave behind.
        self.neared: "set[int]" = set()
        self.said_left: "list[Planet]" = []
        # ED-Finder says that they finished a sample here that this PC's game has no line of, and did not lose it; and on how
        # many planets here their journals count more life than they took.
        self.been = False
        self.left_before = 0

    def entry(self, entry: dict) -> bool:
        """Take one journal line. True when it was about planets."""
        changed = self._entry(entry)
        if changed:
            self._choose()
        return changed

    def _entry(self, entry: dict) -> bool:
        kind = entry.get("event")
        if kind in ("ScanOrganic", "SellOrganicData", "Died"):
            at = seconds_of(entry.get("timestamp")) or 0.0
            if kind == "ScanOrganic":
                self.sample_at = max(self.sample_at, at)
            else:
                self.gone_at = max(self.gone_at, at)
        if kind in ARRIVED:
            # A session that starts where the last one ended keeps its planets.
            came = self._now_in(entry.get("SystemAddress"), kind != "Location", entry.get("StarSystem"))
            # A session that starts aboard a station has no line of docking there: this one says it.
            aboard = entry.get("Docked") is True and isinstance(entry.get("StationType"), str) and entry["StationType"] not in COME_AND_GO
            if aboard or (a_body(entry.get("Population")) and entry["Population"] > 0):
                came = came or not self.people
                self.people = True
            return self._at(entry.get("BodyID") if entry.get("BodyType") == "Planet" and
                            entry.get("Latitude") is not None else None) or came
        if kind == "StartJump" and entry.get("JumpType") == "Hyperspace":
            return self._three_are_all()
        if kind == "SellOrganicData":
            return self._sold(entry.get("BioData"))
        if kind == "Died":
            return self._lost()
        if kind == "LeaveBody":
            return self._at(None)
        if kind == "Docked" and entry.get("SystemAddress") == self.system and entry.get("StationType") not in COME_AND_GO:
            before, self.people = self.people, True
            return not before
        if entry.get("SystemAddress") is not None and kind in (
                "Scan", "ScanOrganic", "CodexEntry", "FSSDiscoveryScan", "FSSAllBodiesFound", *COUNTED):
            if self._late(entry):
                return a_body(entry.get("Body")) and self._sample(entry["Body"], entry)
            self._now_in(entry["SystemAddress"], False, entry.get("StarSystem") or entry.get("SystemName"))
        if kind == "FSSDiscoveryScan":
            return self._counted(entry.get("BodyCount"), a_number(entry.get("Progress")) == 1)
        if kind == "FSSAllBodiesFound":
            return self._counted(entry.get("Count"), True)
        number = entry.get("Body") if kind == "ScanOrganic" else entry.get("BodyID")
        if not a_body(number):
            return False
        if kind == "Scan":
            # Both, whatever the first says.
            pays = self._map_pays(number, entry)
            return self._scanned(number, entry) or pays
        if kind == "SAAScanComplete" and entry.get("SystemAddress") == self.system:
            self.probed.add(number)
            return self.to_map.pop(number, None) is not None
        if kind in COUNTED:
            return self._signals(number, entry)
        if kind == "ScanOrganic":
            return self._sample(number, entry)
        if kind == "CodexEntry":
            return self._looked_at(number, entry)
        if kind == "Disembark" and entry.get("OnPlanet") is True:
            self._walked_here(number)
        if kind == "ApproachBody" or (kind in ("Touchdown", "Disembark") and entry.get("OnPlanet") is True):
            return self._at(number)
        return False

    def _map_pays(self, number: int, scan: dict) -> bool:
        """Kept whatever it pays: the member's limit is asked when it is said."""
        found, name = None if number in self.probed else map_of(scan), scan.get("BodyName")
        before = self.to_map.pop(number, None)
        if found is not None and isinstance(name, str):
            self.to_map[number] = self._own_name(name), found
        return before != self.to_map.get(number)

    def _walked_here(self, number: int) -> None:
        """Every scan after this one says that somebody has walked there. It is them, where the
        game had said before that nobody had."""
        planet = self.bodies.get(number)
        if planet is not None and planet.walked is False:
            planet.own = True
            self.first_walked.add((self.system, number))

    def _now_in(self, system: Any, jumped: bool, name: Any = None) -> bool:
        self.there = True
        if isinstance(name, str) and name and (jumped or system != self.system or not self.system_name):
            self.system_name = name
        if system == self.system and not jumped:
            return False
        self._three_are_all()
        for number, planet in self.bodies.items():
            if planet.done():
                self.sampled[self.system, number] = planet
        self._keep(system)
        seen = self.seen.pop(system, None)
        self.system = system
        self._clear()
        if seen is not None:
            self._back(seen)
        if system in self.heard_before:
            self._before(*self.heard_before[system])
        return True

    def _keep(self, going_to: Any) -> None:
        """What was said of the system they leave, for when they come back. Where they are, what they were told
        in passing and ED-Finder's word of before are not kept: those are of the visit. The one they are going
        to is not the one that goes when there is one too many."""
        if self.system is None or not (self.bodies or self.to_map or self.probed or self.count is not None or self.stars):
            return
        self.seen.pop(self.system, None)
        self.seen[self.system] = Seen(self.bodies, self.scans, self.count, self.heard, self.stars, self.all_found,
                                      self.people, self.mapped, self.to_map, self.probed)
        for oldest in [system for system in self.seen if system != going_to][:-SYSTEMS_KEPT]:
            del self.seen[oldest]

    def _back(self, seen: Seen) -> None:
        """They are in a system that they left not long ago: its planets are as they were, with what has been
        sampled, sold or lost since."""
        self.bodies, self.scans, self.count, self.heard, self.stars, self.all_found, self.people, self.mapped, self.to_map, self.probed = seen
        for number in self.bodies:
            self.sampled.pop((self.system, number), None)

    def _left(self, system: Any, number: int) -> Planet:
        """A planet of a system they are not in, of which something is sampled: the one that is kept of it,
        where that system is."""
        seen = self.seen.get(system)
        kept = seen.bodies.get(number) if seen is not None else None
        if kept is not None:
            self.sampled[system, number] = kept
        return self.sampled.setdefault((system, number), Planet())

    def _at(self, number: Optional[int]) -> bool:
        if number == self.at:
            return False
        self.at = number
        return True

    def _planet(self, number: int) -> Planet:
        if number not in self.bodies:
            planet = self.bodies[number] = self.sampled.pop((self.system, number), None) or Planet()
            if (self.system, number) in self.first_walked:
                planet.own, planet.walked = True, False
        return self.bodies[number]

    def _counted(self, count: Any, all_found: bool) -> bool:
        if a_body(count):
            self.count = count
        self.all_found = self.all_found or all_found
        return True

    def _own_name(self, name: str) -> str:
        """"A 4", as the game's system map has it, not the system's name again."""
        return name[len(self.system_name) + 1:] if self.system_name and name.startswith(self.system_name + " ") else name

    def _scanned(self, number: int, scan: dict) -> bool:
        if scan.get("StarType") or scan.get("PlanetClass"):
            self.heard.add(number)
        letter = star_letter(scan.get("StarType"))
        if letter is not None:
            self.stars[number] = letter
            theirs = [planet for planet in self.bodies.values() if planet.sun == number]
            for planet in theirs:
                planet.star = letter
            return self.count is not None or bool(theirs)
        walked, name = scan.get("WasFootfalled"), scan.get("BodyName")
        if not isinstance(name, str) or not can_be_landed_on(scan):
            # Until the last one is found it is said how many there are to scan.
            return self.count is not None
        planet = self._planet(number)
        if isinstance(scan.get("StarSystem"), str):
            self.system_name = scan["StarSystem"]
        planet.name = self._own_name(name)
        planet.lands, planet.air = True, has_air(scan)
        planet.looked_at = planet.looked_at or scan.get("ScanType") == "Detailed"
        far, pull = a_number(scan.get("DistanceFromArrivalLS")), a_number(scan.get("SurfaceGravity"))
        planet.distance_ls = planet.distance_ls if far is None else far
        planet.gravity_g = planet.gravity_g if pull is None else pull / ONE_G
        sun, pair = sun_of(scan)
        if sun is not None or pair:
            planet.sun, planet.star = sun, "pair" if pair else self.stars.get(sun)  # type: ignore[arg-type]
        warmth = a_number(scan.get("SurfaceTemperature"))
        if warmth is not None and isinstance(scan.get("PlanetClass"), str):
            planet.sort = (scan["PlanetClass"], str(scan.get("AtmosphereType") or ""), str(scan.get("Volcanism") or ""), warmth)
            planet.narrow()
        # A line that does not say whether anyone has walked there claims nothing. Walked on
        # is final: one kind of scan has been seen to say yes and another no.
        if isinstance(walked, bool) and not planet.own:
            planet.walked = walked or bool(planet.walked)
        self.scans += 1
        planet.scanned = self.scans
        return True

    def _signals(self, number: int, entry: dict) -> bool:
        signals = entry.get("Signals")
        if not isinstance(signals, list):
            return False
        counts = [one.get("Count") for one in signals if isinstance(one, dict) and one.get("Type") == BIOLOGICAL]
        if not all(a_body(count) for count in counts):
            return False
        planet = self._planet(number)
        planet.life = sum(counts)
        if entry.get("event") == "SAASignalsFound":
            if isinstance(entry.get("BodyName"), str):
                planet.name = self._own_name(entry["BodyName"])
            for one in entry.get("Genuses") if isinstance(entry.get("Genuses"), list) else ():
                if isinstance(one, dict) and isinstance(one.get("Genus"), str):
                    self._kind(planet, one)
            if planet.kinds:
                self.mapped = number
            planet.narrow()
        return True

    @staticmethod
    def _kind(planet: Planet, entry: dict) -> Kind:
        genus = entry["Genus"]
        said = entry.get("Genus_Localised")
        name = said if isinstance(said, str) and said else (code_of(genus) or genus).replace("_genus", "").capitalize()
        return planet.kinds.setdefault(genus.casefold(), Kind(genus, name))

    def _late(self, entry: dict) -> bool:
        """The last line of a third sample, of a system they have left. The game writes it when the tool is
        next in the hand: who gets into the SRV at once has it on the next planet, or in the next system."""
        return entry.get("event") == "ScanOrganic" and entry.get("ScanType") == "Analyse" and \
            self.system is not None and entry.get("SystemAddress") not in (None, self.system)

    def _sample(self, number: int, entry: dict) -> bool:
        if not isinstance(entry.get("Genus"), str):
            return False
        late = self._late(entry)
        planet = self._left(entry["SystemAddress"], number) if late else self._planet(number)
        kind = self._kind(planet, entry)
        if kind.before or kind.told:
            # This PC's game says that they are taking it: whatever ED-Finder said of an older one.
            if kind.before in BEFORE:
                kind.done = kind.sold = False
                kind.taken = 0
            kind.before, kind.told = "", False
        kind.species = code_of(entry.get("Species")) or kind.species
        said = entry.get("Species_Localised")
        kind.title = said if isinstance(said, str) and said else kind.title
        kind.logged = entry["WasLogged"] if isinstance(entry.get("WasLogged"), bool) else None
        self._count(kind, entry.get("ScanType"))
        if late:
            return True
        self._walked_here(number)
        planet.name = planet.name or "This planet"
        if self.at is None or entry.get("ScanType") != "Analyse":
            self.at = number
        return True

    def elsewhere(self, told: "list[Any]", as_of: float) -> bool:
        """What ED-Finder has of their samples on board, from every PC of theirs, up to its newest line
        (``as_of``): what this PC's game never wrote is marked here. A kind is only ever marked by it,
        never unmarked, and one is done only where ED-Finder says that it is finished. After a sale or
        a death that ED-Finder has not heard of, nothing of it is taken; and the one that is begun is not, once this PC's game has written of a sample after it."""
        if self.gone_at > as_of:
            return False
        changed = False
        for one in told:
            if not isinstance(one, dict):
                continue
            system, number, genus, scans = one.get("system"), one.get("body"), one.get("genus"), one.get("scans")
            if not (isinstance(system, str) and system.isascii() and system.isdigit() and a_body(number)
                    and isinstance(genus, str) and genus and a_body(scans) and 1 <= scans <= SAMPLES):
                continue
            # The game has written it down as done. All three can be taken of one that is not yet:
            # the game writes that line some seconds later, or when the tool is next in the hand.
            # An ED-Finder from before it said so took the third for the end.
            done = scans == SAMPLES and one.get("finished") is not False
            if not done and self.sample_at > as_of:
                continue
            here = int(system) == self.system
            planet = self._planet(number) if here else self._left(int(system), number)
            kind = self._kind(planet, {"Genus": genus, "Genus_Localised": one.get("genus_name")})
            # One with all three taken here, and since written down as done there, is done.
            if kind.done or (kind.taken >= scans and not done):
                continue
            species, name, logged = one.get("species"), one.get("name"), one.get("logged")
            if kind.species is None and isinstance(species, str) and species:
                kind.species = species.casefold()
                kind.title = kind.title or (name if isinstance(name, str) and name else NAMES.get(kind.species, ""))
            if kind.logged is None and isinstance(logged, bool):
                kind.logged = logged
            self._count(kind, "Analyse" if done else "Log")
            kind.taken, kind.told = scans, done
            if here:
                planet.name = planet.name or "This planet"
            changed = True
        if changed:
            self._choose()
        return changed

    def before(self, system: Any, told: Any, left: Any, as_of: float) -> bool:
        """What ED-Finder has of every sample they finished before in ``system``, the one it last saw
        them in, from every PC of theirs, with what became of each; and on how many planets there
        they counted more life than they took. Kept until this PC's game says that they are there."""
        if not (isinstance(system, str) and system.isascii() and system.isdigit() and isinstance(told, list)):
            return False
        where, heard = int(system), (told, left if a_body(left) and left > 0 else 0, as_of)
        if self.heard_before.get(where) == heard:
            return False
        self.heard_before.pop(where, None)
        self.heard_before[where] = heard
        for oldest in list(self.heard_before)[:-HEARD_KEPT]:
            del self.heard_before[oldest]
        if where != self.system:
            return False
        changed = self._before(*heard)
        if changed:
            self._choose()
        return changed

    def _before(self, told: "list[Any]", left: int, as_of: float) -> bool:
        """Marks what this PC's game never wrote. One that is sold or gone is done: nothing of it is to be had.
        One that a death took is not, and says so. What this PC's game says of a kind stands: one it has
        done or begun is not touched, but that a done one is said to be sold; and only what an earlier
        answer marked is ever unmarked, where ED-Finder now says that a death took it."""
        changed, been = False, False
        for one in told:
            if not isinstance(one, dict):
                continue
            number, genus, fate = one.get("body"), one.get("genus"), one.get("fate")
            if one.get("system") != str(self.system) or not a_body(number) or not isinstance(genus, str) or not genus \
                    or fate not in (ON_BOARD, SOLD, LOST, GONE):
                continue
            planet = self._planet(number)
            fresh = genus.casefold() not in planet.kinds
            kind = self._kind(planet, {"Genus": genus, "Genus_Localised": one.get("genus_name")})
            was = (kind.done, kind.sold, kind.before, kind.taken)
            # This PC's game wrote of a sample, a sale or a death after ED-Finder's newest line: it knows better.
            newer = max(self.sample_at, self.gone_at) > as_of
            if fate == LOST:
                if kind.done and kind.told and not newer:
                    kind.done = kind.sold = kind.told = False
                    kind.taken = 0
                if not kind.done and not kind.taken:
                    kind.before = LOST
            elif fate == ON_BOARD:
                if not kind.done and not kind.taken and not newer:
                    self._count(kind, "Analyse")
                    kind.told, kind.before = True, ""
            elif kind.done:
                if (kind.told or not newer) and not kind.sold:
                    kind.sold, kind.before = True, fate
            elif not kind.taken:
                kind.done, kind.sold, kind.taken, kind.told, kind.before = True, True, SAMPLES, True, fate
            # Before: by ED-Finder's word and not by this PC's game, which has the visit they are on now.
            been = been or (kind.done and (kind.told or kind.before in BEFORE))
            if (kind.done, kind.sold, kind.before, kind.taken) == was and not fresh:
                continue
            species, name, logged, called = one.get("species"), one.get("name"), one.get("logged"), one.get("body_name")
            if kind.species is None and isinstance(species, str) and species:
                kind.species = species.casefold()
                kind.title = kind.title or (name if isinstance(name, str) and name else NAMES.get(kind.species, ""))
            if kind.logged is None and isinstance(logged, bool):
                kind.logged = logged
            planet.name = planet.name or (self._own_name(called) if isinstance(called, str) and called else "This planet")
            changed = True
        changed = changed or (been, left) != (self.been, self.left_before)
        self.been, self.left_before = been, left
        return changed

    def _looked_at(self, number: int, entry: dict) -> bool:
        """The composition scanner, from the ship or an SRV, names the species and its colour:
        "$Codex_Ent_Bacterial_06_K_Name;". Only of a kind that is known to be there."""
        code = code_of(entry.get("Name")) or ""
        planet = self.bodies.get(number)
        for kind in planet.kinds.values() if planet is not None else ():
            species = next((one for one in PRICES if kind.family and one.startswith(kind.family)
                            and (code == one or code.startswith(one + "_"))), None)
            if species is not None and kind.species is None:
                kind.species, kind.title = species, NAMES[species]
                return True
        return False

    def _count(self, kind: Kind, scan: Any) -> None:
        """The tool holds one species at a time: what was begun of another is lost."""
        if scan == "Analyse":
            kind.done, kind.sold, kind.taken = True, False, SAMPLES
            return
        for other in self._all_kinds():
            if other is not kind and not other.done:
                other.taken = 0
        kind.taken = 1 if scan == "Log" else min(SAMPLES, max(kind.taken, 1) + 1)

    def _three_are_all(self) -> bool:
        """Who leaves the system with three samples in the tool has that kind, though the game writes its last
        line only when the tool is next in the hand."""
        full = [kind for kind in self._all_kinds() if kind.taken == SAMPLES and not kind.done]
        for kind in full:
            kind.done, kind.sold = True, False
        return bool(full)

    def _all_kinds(self) -> "list[Kind]":
        """Every kind they know of, here and where they were: each once."""
        planets = [*self.bodies.values(), *self.sampled.values(), *(planet for seen in self.seen.values() for planet in seen.bodies.values())]
        return [kind for planet in {id(one): one for one in planets}.values() for kind in planet.kinds.values()]

    def _sold(self, sold: Any) -> bool:
        """A sale names the species and not the planet: every one of it that is done counts as sold."""
        codes = {code_of(one.get("Species")) for one in sold if isinstance(one, dict)} if isinstance(sold, list) else set()
        for kind in self._all_kinds():
            if kind.done and kind.species in codes:
                kind.sold = True
        return False

    def _lost(self) -> bool:
        """They died: what was not sold is there to be sampled again."""
        lost = [kind for kind in self._all_kinds() if kind.done and not kind.sold]
        for kind in self._all_kinds():
            kind.taken = kind.taken if kind.done and kind.sold else 0
        for kind in lost:
            kind.done = False
        self.at = None
        return bool(lost)

    # -- what is shown

    def sampled_now(self, entry: dict) -> int:
        """What the sample that this line finished pays; 0 for any other line."""
        found = self._finished(entry)
        return found[1].most(found[0].times(found[1])) if found is not None and len(found[1].pays()) == 1 else 0

    def _finished(self, entry: dict) -> "Optional[tuple[Planet, Kind]]":
        if entry.get("event") != "ScanOrganic" or entry.get("ScanType") != "Analyse" or not isinstance(entry.get("Genus"), str):
            return None
        number = entry.get("Body")
        planet = self.sampled.get((entry["SystemAddress"], number)) if self._late(entry) else self.bodies.get(number)
        kind = planet.kinds.get(entry["Genus"].casefold()) if planet is not None else None
        return (planet, kind) if planet is not None and kind is not None else None

    def note(self, entry: dict, before: Optional[int]) -> Optional[Note]:
        """What is worth a note at the top of the screen: a third sample, and coming near a
        planet with life that nobody has walked on. ``before``: the body they were at."""
        found = self._finished(entry)
        if found is not None:
            planet, kind = found
            paid = kind.paid(planet.bonus())
            words = [paid.words() if paid is not None else ""]
            left = planet.left()
            if self.at is not None and self.bodies.get(self.at) is planet:
                words.append("nothing left to sample here" if not left else "%d kind%s left to sample here" % (left, "" if left == 1 else "s"))
            return Note("%s: 3 of 3 samples" % (kind.title or kind.name), " · ".join(word for word in words if word))
        if entry.get("event") == "StartJump":
            return self._left_behind() if entry.get("JumpType") == "Hyperspace" else None
        if entry.get("event") != "ApproachBody" or self.at is None or self.at == before or self.at in self.neared:
            return None
        planet = self.bodies.get(self.at)
        if planet is None or planet.walked is not False or not planet.left():
            return None
        self.neared.add(self.at)
        left, worth = planet.left(), planet.worth()
        return Note("%s: nobody has walked here" % planet.name, " · ".join(word for word in (
            kinds_of_life(left or 0), worth.words() if worth is not None else "map it to see what they are" if left != 1 else "map it to see what it is") if word))

    def _left_behind(self) -> Optional[Note]:
        """As the drive charges for a jump away, or as they jump: the best planet here that nobody has walked
        on, where that likely pays well. Once for a planet: who calls the jump off, samples there and leaves
        is told of the next one."""
        best = next((planet for planet in self._worth_it() if planet.group() == 0 and planet.walked is False and planet.judged()), None)
        if best is None or any(best is one for one in self.said_left) or best.pays() * best.bonus() < LEFT_BEHIND:
            return None
        self.said_left.append(best)
        spot = best.spot()
        return Note("You are leaving %s unsampled" % best.name, " · ".join(one for one in (
            spot.pays, spot.distance,
            "heavy %s" % spot.gravity if spot.heavy else spot.gravity) if one), RED)

    def _final(self) -> bool:
        """Every body was found and its scan was seen here. In a system scanned before EDMC
        ran, the game writes the scans no more: then nothing is said to be the best."""
        return self.all_found and self.count is not None and len(self.heard) >= self.count

    def _none(self, planet: Planet) -> bool:
        """No life there: counted, or looked at with the scanner that counts it, with none said."""
        return not planet.kinds and (planet.life == 0 or (
            planet.life is None and planet.looked_at and self._final()))

    def _worth_it(self) -> "list[Planet]":
        """The planets to choose from, the best first."""
        known = [planet for planet in self.bodies.values()
                 if planet.known() and planet.left() != 0 and not self._none(planet) and not planet.only_small(self.under)]
        if any(planet.left() for planet in known) and not self._final():
            # Its life may be counted yet: next to a planet with life it is not worth a line.
            known = [planet for planet in known if planet.left()]
        return in_order(known)

    def _choose(self) -> None:
        """Which stands first. While they scan it does not change for a little."""
        for planet in self.bodies.values():
            planet.people = self.people
            planet.judge()
        worth_it = self._worth_it()
        best = next(iter(worth_it), None)
        if (best is None or self._final() or self.top is None or self.top not in worth_it
                or best.clearly_before(self.top)):
            self.top = best

    def done_here(self) -> bool:
        """It is sure that there is nothing left to sample: every body was scanned here."""
        return self.all_found and not self._worth_it() and bool(self._nothing())

    def _chosen(self, most: int, beside: Optional[int] = None) -> \
            "tuple[Optional[Planet], list[Planet], str, Optional[Planet], tuple[Optional[Planet], str]]":
        """The planet they are at, the best of the others, how many more there are in words, the one
        whose kinds are told, and which of the others is first with what is said of it. ``beside``: so
        many others where the one whose kinds are told stands apart from them."""
        here = self.bodies.get(self.at) if self.at is not None else None
        here = here if here is not None and here.known() and not (self._none(here) and not here.kinds) else None
        others = [planet for planet in self._worth_it() if planet is not here]
        if self.top in others:
            others.insert(0, others.pop(others.index(self.top)))
        mapped = self.bodies.get(self.mapped) if self.mapped is not None else None
        told = here if here is not None and here.kinds else mapped
        # A line of kinds takes the place of a planet.
        shown = others[:1 if here is not None else beside + 1 if beside is not None and told in others else max(1, most - (told in others))]
        if here is None and told in others and told not in shown:
            shown[-1] = told
        more = more_planets([planet for planet in others if planet not in shown])
        # A death took something on a planet that has no line of its own here, one with small kinds alone too.
        lost = [planet.name for planet in self.bodies.values() if planet.lost() and planet is not here and planet not in shown]
        if shown and lost:
            more = "%s on %s" % ("%s, %s" % (more, LOST_BEFORE) if more else LOST_BEFORE.capitalize(), in_words(lost))
        place = "" if not others else "next" if here is not None else "" if len(others) == 1 else (
            "first" if self._final() else "" if self.all_found else "so far")
        return here, shown, more, told, (others[0] if others else None, place)

    def lines(self, most: int = PLANETS_SHOWN, new: "Optional[dict[Any, str]]" = None) -> "list[str]":
        """The planet they are at and the one after it, or else the best few; and how many
        more there are. ``new``: by the number of a planet, what is new there."""
        words = {id(self.bodies[number]): told for number, told in (new or {}).items() if number in self.bodies}
        here, shown, more, told, (first, place) = self._chosen(most)
        out = []
        for planet in [*([here] if here is not None else []), *shown]:
            kinds = planet is told and bool(planet.kinds) and planet.left() != 0
            out.append(planet.line(place if planet is first else "", words.get(id(planet), ""), kinds))
            if kinds:
                out.append(planet.kinds_line(self.under))
        if more:
            out.append(more)
        if out and shown:
            return out
        return [*out, *self._nothing()]

    def spots(self, most: int, new: "Optional[dict[Any, str]]" = None, beside: int = 1) -> "tuple[Optional[Spot], list[Spot], str, str]":
        """The same for a panel over the game: the planet they are at or have just mapped,
        the best of the others, how many more there are, and what is said beside them."""
        words = {id(self.bodies[number]): told for number, told in (new or {}).items() if number in self.bodies}
        here, shown, more, told, (_, place) = self._chosen(most, beside)
        if here is None and told is not None and told in shown and told.kinds:
            here = told
            shown.remove(told)
        out = [planet.spot(words.get(id(planet), "")) for planet in shown]
        said = "best planets so far" if place == "so far" else "" if shown else ". ".join(self._nothing())
        return here.spot(words.get(id(here), ""), kinds=True, under=self.under) if here is not None else None, out, more, said

    def worth_mapping(self, least: float) -> "tuple[str, str]":
        """The planets here whose map pays so many credits or more and that nobody has mapped, in one line, the best
        first; and how far it is, where it is one. Not one with life left: that is to be mapped anyway, and has its own line."""
        found = [(name, one) for number, (name, one) in self.to_map.items()
                 if one.worth_it(least) and not (number in self.bodies and self.bodies[number].left())]
        found.sort(key=lambda each: (-each[1].adds, each[1].far or 0))
        if not found:
            return "", ""
        if len(found) > 1:
            names = [name for name, _ in found]
            return "Worth mapping: %s" % ("%s and %s" % tuple(names) if len(names) == 2 else "%s and %d more planets" % (names[0], len(names) - 1)), ""
        name, one = found[0]
        return "Worth mapping: %s, %s M" % (name, millions(round(one.adds))), \
            "" if one.far is None else "%s ls" % "{:,.0f}".format(one.far)

    def _small_left(self) -> "list[str]":
        """Of the planets where only small kinds are left: how many kinds, on which, and what they pay together.
        They are not offered: this is all that is said of them."""
        small = [planet for planet in self.bodies.values() if planet.known() and planet.only_small(self.under)]
        if not small:
            return []
        kinds = sum(planet.left() or 0 for planet in small)
        worth = [planet.worth() for planet in small]
        pays = Pays(*(sum(part) for part in zip(*worth, strict=True))).short() if all(worth) else ""
        where = small[0].name if len(small) == 1 else "%d planets" % len(small)
        lost = list(dict.fromkeys(kind.named() for planet in small for kind in planet.lost()))
        return ["Only small kinds left here: %d on %s%s%s" % (
            kinds, where, ", %s" % pays if pays else "", ". %s: %s" % (LOST_BEFORE.capitalize(), in_words(lost)) if lost else "")]

    def _nothing(self) -> "list[str]":
        """What is said where there is no planet to choose."""
        small = self._small_left()
        if self.count is not None and not self.all_found:
            left = self.count - len(self.heard)
            return [*(["%d of %d bodies still to scan" % (left, self.count)] if left > 0 else []), *small]
        if small:
            return small
        if self.been:
            # Of what ED-Finder has of every PC: this one's game may never have scanned here.
            return [ALL_BEFORE if not self.left_before else "You sampled here before, and left life on %d planet%s" % (
                self.left_before, "" if self.left_before == 1 else "s")]
        if not self._final():
            return small
        if any(planet.done() for planet in self.bodies.values()):
            return ["Nothing left to sample in this system"]
        return [] if any(planet.life for planet in self.bodies.values()) else ["No life signals reported in this system"]


class Life:
    """The planets for each commander played on this PC, and those of the one EDMC follows
    shown. Told by the thread that reads the journals, asked by EDMC's main thread."""

    def __init__(self, changed: Callable[[], None] = lambda: None,
                 new_here: "Callable[[], tuple[Any, dict[Any, str]]]" = lambda: (None, {}),
                 now: Callable[[], float] = time.time):
        self.changed = changed
        self.now = now
        # Whether they are hauling, by the stops: then what they leave behind on each trip is no loss.
        self.hauls: Callable[[], bool] = lambda: False
        # Told a note for the top of the screen, and a sample, sale or death of a commander.
        self.on_note: Callable[[Note], None] = lambda note: None
        self.on_board: "Callable[[str, float, Optional[int]], None]" = lambda fid, at, worth: None
        # Told every line, old ones too, with what the sample pays that it finished, or 0 (edfinder_way.py).
        self.on_line: "Callable[[str, dict, int], None]" = lambda fid, entry, worth: None
        # Under how many credits, with the first-time bonus, a kind of life is small: the member's own limit.
        self.small_under: Callable[[], int] = lambda: SMALL_USUAL * 1_000_000
        # And from how many on a planet's map is said to be worth it; None: none is.
        self.map_from: "Callable[[], Optional[float]]" = lambda: MAP_USUAL * 1_000_000
        # The system that ED-Finder has told of, and what is new for the codex on its planets.
        self.new_here = new_here
        # Held for a moment at a time.
        self.lock = threading.Lock()
        self.fid: Optional[str] = None
        # The one whose game wrote last, until EDMC has said whom it follows.
        self.newest: Optional[str] = None
        self.each: "dict[str, Planets]" = {}
        # The window has been told, and has not looked yet: a journal read from its
        # start does not tell it once for each line.
        self.told = False
        # Status.json last said that the drive is charging for a jump to another system.
        self.charging = False

    def follow(self, fid: str) -> None:
        with self.lock:
            if fid == self.fid:
                return
            self.fid = fid
        self._tell()

    def line(self, fid: str, entry: dict) -> None:
        try:
            # Asked before the lock is taken: the stops have one of their own.
            hauls = entry.get("event") == "StartJump" and self.hauls()
            with self.lock:
                self.newest = fid
                planets = self._of(fid)
                before, there = planets.at, planets.there
                changed = planets.entry(entry) or planets.there != there
                note, worth = planets.note(entry, before), planets.sampled_now(entry)
                shown = self.fid in (None, fid)
            self.on_line(fid, entry, worth)
            self._pass_on(fid, entry, note if shown and not hauls else None, worth)
        except Exception:  # noqa: BLE001 - it must never stop what is sent
            logger.exception("ED-Finder: a line about planets could not be read")
            return
        if changed:
            self._tell()

    def status(self, entry: Any) -> None:
        """Status.json, as EDMC hands it over: when the drive begins to charge for a jump to another system,
        what they leave behind is said then, while the jump can still be called off. The line of the jump
        itself (``StartJump``) says it where this did not. Not for a hop into supercruise."""
        flags = entry.get("Flags2") if isinstance(entry, dict) else None
        charging = a_body(flags) and bool(flags & HYPERDRIVE_CHARGING)
        if charging == self.charging:
            return
        self.charging = charging
        if not charging:
            return
        # What was written before EDMC was started is no news.
        at = seconds_of(entry.get("timestamp"))
        if at is not None and self.now() - at >= NEWS_SECONDS:
            return
        hauls = self.hauls()
        with self.lock:
            planets = self._shown()
            note = planets._left_behind() if planets is not None else None
        if note is not None and not hauls:
            self.on_note(note)

    def before(self, fid: str, entry: dict) -> None:
        """A line of a journal that the game has done with, for what they scanned and sampled then.
        It is no news, so nobody is told of it; and nothing of it is shown until the game has said
        where they are now."""
        try:
            with self.lock:
                planets = self._of(fid)
                at = planets.at
                planets.entry(entry)
                # What was said at the time is not said once more.
                planets.note(entry, at)
                planets.there = False
                worth = planets.sampled_now(entry)
            self.on_line(fid, entry, worth)
        except Exception:  # noqa: BLE001 - as above
            logger.exception("ED-Finder: a line about planets could not be read")

    def elsewhere(self, fid: Any, told: Any) -> None:
        """ED-Finder's answer about what that commander has on board (the same one that edfinder_unsold.py
        is told): what they sampled on another PC is marked on its planet, and what they sampled before in
        the system they are in, sold or lost as it is."""
        if not isinstance(fid, str) or not isinstance(told, dict):
            return
        sampled, as_of = told.get("sampled"), seconds_of(told.get("as_of"))
        try:
            with self.lock:
                planets = self._of(fid)
                changed = isinstance(sampled, list) and bool(sampled) and as_of is not None and planets.elsewhere(sampled, as_of)
                # And what they sampled before where they are now: an ED-Finder from before 0.25.2 says nothing of it.
                changed = planets.before(told.get("before_in"), told.get("before"), told.get("left_before"), as_of or 0.0) or changed
        except Exception:  # noqa: BLE001 - an answer that cannot be read marks nothing
            logger.exception("ED-Finder: what was sampled elsewhere could not be read")
            return
        if changed:
            self._tell()

    def _pass_on(self, fid: str, entry: dict, note: Optional[Note], worth: int) -> None:
        at = seconds_of(entry.get("timestamp"))
        if at is None:
            return
        if worth or entry.get("event") in ("SellOrganicData", "Died"):
            self.on_board(fid, at, worth or None)
        # A journal that is read from its start is no news.
        if note is not None and self.now() - at < NEWS_SECONDS:
            self.on_note(note)

    def _tell(self) -> None:
        if not self.told:
            self.told = True
            self.changed()

    def _of(self, fid: str) -> Planets:
        """That commander's planets, with the member's limit of today."""
        planets = self.each.setdefault(fid, Planets())
        planets.under = self.small_under()
        return planets

    def _shown(self) -> Optional[Planets]:
        planets = self.each.get(self.fid or self.newest or "")
        if planets is not None and planets.under != self.small_under():
            # They typed another limit: which planet stands first may change with it.
            planets.under = self.small_under()
            planets._choose()
        return planets if planets is not None and planets.there else None

    def lines_now(self, most: int = PLANETS_SHOWN) -> "list[str]":
        """For the older overlay, which draws no panels."""
        # Asked before the lock is taken: it has one of its own.
        system, new = self.new_here()
        with self.lock:
            planets = self._shown()
            if planets is None:
                return []
            return planets.lines(most, new if system == planets.system else None)

    def looked(self, most: int = SPOTS_SHOWN) -> "tuple[Optional[Spot], list[Spot], str, str]":
        """For the window, which looks again when it is told to."""
        self.told = False
        return self.spots_now(most)

    def spots_now(self, most: int, beside: int = 1) -> "tuple[Optional[Spot], list[Spot], str, str]":
        """For the panel over the game."""
        system, new = self.new_here()
        with self.lock:
            planets = self._shown()
            if planets is None:
                return None, [], "", ""
            return planets.spots(most, new if system == planets.system else None, beside)

    def worth_mapping(self) -> "tuple[str, str]":
        """For the window and over the game: what is worth mapping here in a line, and how far that is."""
        least = self.map_from()
        with self.lock:
            planets = self._shown()
            return planets.worth_mapping(least) if planets is not None and least is not None else ("", "")

    def shown_fid(self) -> Optional[str]:
        with self.lock:
            return self.fid or self.newest

    def sampled_here(self, found: "Callable[[frozenset[str], Optional[frozenset[str]], bool], Any]") -> "dict[str, Any]":
        """For the stops of a trip (route.py's ``SampledThere``, which ``found`` makes): of each planet here of
        which something is known, by its short name, the kinds that are sampled and those that are there."""
        with self.lock:
            planets = self._shown()
            out = {}
            for planet in planets.bodies.values() if planets is not None else ():
                named = {id(kind): (FAMILIES.get((kind.family or "")[:-1]) or kind.name).split(" ")[0].casefold() for kind in planet.kinds.values()}
                done = frozenset(named[id(kind)] for kind in planet.kinds.values() if kind.done)
                there = frozenset(named.values()) if planet.kinds and not planet.unknown() else None
                if planet.kinds or planet.life == 0:
                    out[planet.name] = found(done, there, planet.left() == 0)
            return out

    def done_in(self) -> Any:
        """The number of the system they are in, once it is sure that nothing is left to
        sample there; otherwise None."""
        with self.lock:
            planets = self._shown()
            return planets.system if planets is not None and planets.done_here() else None
