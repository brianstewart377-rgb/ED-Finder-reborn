"""The panels drawn over the game by EDMCModernOverlay: what to do in the system you are
in, what a build still needs, and a short note at the top of the screen. Here is only what
they look like: it is told what to say, and gives the boxes and words to draw. over_game.py
draws them.

That overlay, as its version 0.9.2 was seen to do it (26 December 2026):

- a place on the screen is given on a canvas of 1280 by 960, and grows with the game's
  window. A size does not: a box 360 wide is 360 pixels wide on every screen. So is the
  text, which the member can make larger in the overlay's own settings;
- lines and boxes that belong together are moved as one, by a point that is named for them:
  that point of theirs is put where their LEFT edge was given. So a panel that is to keep its
  right edge is given its width as an offset (``over_game.py``, ``_group``);
- what is drawn later is on top, and something drawn again keeps its turn.

The older EDMCOverlay has none of that; it goes on with plain lines.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

from typing import Any, NamedTuple, Optional

WIDTH, PAD = 360, 14
NOTE_WIDTH = 470
ROW, TITLE_ROW = 23, 34

# Of the site's look: orange on gunmetal, white for what matters most now.
ORANGE, WHITE, QUIET = "#ff8c1a", "#ffffff", "#c9a27a"
GREEN, BLUE, RED = "#5fd38a", "#59c8ff", "#ff7a6b"
EDGE, TRACK = "#5a3a1c", "#2b2f36"
# A panel's ground: the site's gunmetal, and how much of what is behind it it hides, of a hundred. It was 85,
# which hid the game's own keys at the right of the system map; with half of it they can be seen and pressed
# by eye, and the words still stand on something dark. The member can type another (over_game.py).
GROUND_COLOUR, SOLID_USUAL = "0b0e13", 50
# Behind each run of words a strip that is at least this solid, and no wider than the words: over a bright
# planet, or over the game's own text, they could not be read on half a ground. Between them the game shows.
STRIP_SOLID, STRIP_PAD = 80, 3


def percent_done(progress: float) -> int:
    """A site's share done as the whole per cent the game shows: never rounded up, so a site at 99.6% is not
    finished. The game writes six decimals, and 0.29 times 100 is 28.999999999999996 to a computer: cut off, that
    read 28% (and 56% for 57, 57% for 58). What comes from the site is kept there as a shorter number, where 50
    of the hundred came out one low. The same sum as the site's own (``percentDone`` in apps/web, haul.ts)."""
    if progress >= 1:
        return 100
    return min(99, int(max(0.0, progress) * 100 + 1e-5))


def ground(solid: int = SOLID_USUAL) -> str:
    """The ground's colour as the overlays take one that lets the game through: "#80" and the colour for half."""
    return "#%02x%s" % (round(255 * min(100, max(0, solid)) / 100), GROUND_COLOUR)


GREEN_GROUND, BLUE_GROUND = "#174a2c", "#103a52"
NOTHING = "#00000000"

NORMAL, LARGE, HUGE = "normal", "large", "huge"
PIXELS = {NORMAL: 16, LARGE: 21.5, HUGE: 27}
# How wide each letter is, in hundredths of its height, from the space to "~": the wider of
# the overlay's two fonts for each, so that words never run out of a panel; and by the
# first of them, which is the usual one, for figures that end at an edge.
_WIDER = (30, 29, 43, 53, 58, 89, 64, 25, 33, 33, 49, 53, 25, 31, 25, 59, 56, 56, 52, 54, 54, 54, 55, 52, 54, 55, 25, 25, 50,
          53, 50, 48, 85, 56, 59, 57, 62, 53, 49, 62, 65, 26, 48, 58, 49, 78, 65, 66, 57, 66, 58, 54, 54, 64, 54, 88, 54, 52,
          54, 33, 59, 33, 50, 50, 54, 56, 57, 56, 61, 51, 47, 58, 62, 25, 47, 57, 47, 83, 65, 60, 56, 60, 58, 54, 49, 61, 54,
          88, 54, 52, 53, 33, 29, 32, 67)
_USUAL = (20, 29, 43, 50, 50, 82, 61, 25, 30, 30, 42, 50, 25, 31, 25, 35, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 25, 25, 50,
          50, 50, 42, 85, 54, 59, 57, 62, 53, 49, 62, 65, 26, 48, 58, 49, 73, 65, 66, 57, 66, 57, 53, 54, 64, 52, 79, 51, 48,
          54, 30, 35, 30, 50, 50, 54, 50, 55, 46, 56, 50, 29, 50, 54, 25, 25, 50, 26, 83, 55, 54, 56, 56, 35, 42, 34, 54, 47,
          72, 45, 47, 42, 30, 24, 30, 50)


class Words(NamedTuple):
    text: str
    colour: str
    x: int
    y: int
    size: str = NORMAL


class Box(NamedTuple):
    colour: str
    fill: str
    x: int
    y: int
    wide: int
    high: int


def wide(text: str, size: str = NORMAL, table: "tuple[int, ...]" = _WIDER) -> int:
    """How many pixels it takes, at the most."""
    return round(sum(table[ord(letter) - 32] if 32 <= ord(letter) < 127 else 60 for letter in text) * PIXELS[size] / 100)


def fitted(text: str, most: int, size: str = NORMAL) -> str:
    """Cut, with "…", to what fits in so many pixels."""
    if wide(text, size) <= most:
        return text
    while text and wide(text + "…", size) > most:
        text = text[:-1]
    return text.rstrip() + "…"


def wrapped(text: str, most: int, rows: int, size: str = NORMAL) -> "list[str]":
    """In rows of so many pixels, between words; what does not fit in the last is cut. No word
    stands alone in the last row: it takes the two before it along."""
    out: "list[str]" = []
    for word in text.split():
        if out and wide("%s %s" % (out[-1], word), size) <= most:
            out[-1] += " " + word
        else:
            out.append(word)
    if len(out) > rows:
        out = [*out[:rows - 1], fitted(" ".join(out[rows - 1:]), most, size)]
    if len(out) > 1 and " " not in out[-1] and len(before := out[-2].split()) > 3:
        together = " ".join([*before[-2:], out[-1]])
        if wide(together, size) <= most:
            out[-2:] = [" ".join(before[:-2]), together]
    return [fitted(row, most, size) for row in out]


class Panel:
    """Boxes and words from its own top left corner, downwards. ``y``: where the next row goes."""

    def __init__(self, width: int = WIDTH):
        self.width = width
        self.inner = width - 2 * PAD
        self.right = width - PAD
        self.y = 8
        self.items: "list[Any]" = []

    def words(self, text: str, colour: str = ORANGE, x: int = PAD, size: str = NORMAL, down: int = 0) -> None:
        if text:
            self.items.append(Words(text, colour, x, self.y + down, size))

    def at_right(self, text: str, colour: str = ORANGE, edge: Optional[int] = None, size: str = NORMAL, down: int = 0) -> None:
        """Ends at ``edge``, the panel's own to start with."""
        text = fitted(text, self.inner, size)
        x = (self.right if edge is None else edge) - wide(text, size, _USUAL)
        self.words(text, colour, min(x, self.width - 2 - wide(text, size)), size, down)

    def box(self, x: int, down: int, across: int, high: int, fill: str, colour: str = "") -> None:
        self.items.append(Box(colour or fill, fill, x, self.y + down, across, high))

    def bar(self, share: float, x: int = PAD, across: Optional[int] = None, high: int = 6, colour: str = ORANGE,
            down: int = 0) -> None:
        across = self.right - x if across is None else across
        self.box(x, down, across, high, TRACK)
        full = round(across * max(0.0, min(1.0, share)))
        if full > 0:
            self.box(x, down, full, high, colour)

    def rule(self) -> None:
        """A thin line between two parts. None at the top."""
        if self.items:
            self.box(PAD, 5, self.inner, 1, EDGE)
            self.y += 12

    def pair(self, left: str, right: str, colour: str = ORANGE, at_right: str = QUIET) -> None:
        """One row: words, cut to leave room, and what ends at the right edge."""
        right = fitted(right, self.inner // 2)
        room = self.inner - (wide(right) + 10 if right else 0)
        self.words(fitted(left, room), colour)
        self.at_right(right, at_right)
        self.y += ROW

    def lines(self, text: str, colour: str, rows: int = 1) -> None:
        found = wrapped(text, self.inner, rows)
        if len(found) > 1:
            # Up to the edge itself in the wider of the two fonts, where that saves a row.
            to_the_edge = wrapped(text, self.width - PAD - 2, rows)
            found = to_the_edge if len(to_the_edge) < len(found) else found
        for row in found:
            self.words(row, colour)
            self.y += ROW

    def drawn(self, prefix: str, left: int, top: int, solid: int = SOLID_USUAL) -> "dict[str, Any]":
        """What to draw, by name, the ground first. A name says what sort of thing it is, as
        a box cannot become words. ``solid``: how much of the game the ground hides, of a hundred."""
        if not self.items:
            return {}
        high = self.y + 8
        under = [Box(EDGE, ground(solid), 0, 0, self.width, high), Box(ORANGE, ORANGE, 0, 0, 3, high)]
        if solid < STRIP_SOLID:
            strip = ground(STRIP_SOLID)
            under += [Box(strip, strip, item.x - STRIP_PAD, item.y, min(self.width - item.x, wide(item.text, item.size) + 2 * STRIP_PAD), round(PIXELS[item.size]) + 4)
                      for item in self.items if isinstance(item, Words) and item.text]
        out: "dict[str, Any]" = {}
        for number, item in enumerate([*under, *self.items]):
            name = "%s%s%02d" % (prefix, "w" if isinstance(item, Words) else "b", number)
            out[name] = item._replace(x=item.x + left, y=item.y + top)
        return out


# -- what to do in the system they are in -------------------------------------------------


class Sampled(NamedTuple):
    """One kind of life on a planet: its name, how many of the three samples are taken, and
    what it pays, in words. ``small``: it pays less than the member's limit, and is not done.
    ``said``: a word that stands before or in the place of the figure: "sold", "lost before"."""
    name: str
    taken: int
    pays: str
    done: bool
    small: bool = False
    said: str = ""


class Spot(NamedTuple):
    """A planet. ``walked``: whether anyone has walked there; None: the game has not said.
    ``pays``: what all the life on it pays, without the first-time bonus and with it; ``short``: the
    same for where there is no room for both; ``bonus``: there is one to be had."""
    name: str
    walked: Optional[bool]
    left: Optional[int]
    distance: str = ""
    gravity: str = ""
    heavy: bool = False
    new: str = ""
    kinds: "tuple[Sampled, ...]" = ()
    pays: str = ""
    unknown: int = 0
    # Before it is mapped: what is likely there; and whether ``pays`` says that too.
    likely: str = ""
    short: str = ""
    named: bool = False
    bonus: bool = True
    # The game said that nobody had walked there, and then the member did.
    own: bool = False
    # A death took some of its life, and ``likely`` says so: that is said of every planet, not of the first alone.
    lost: bool = False


class Clock(NamedTuple):
    """A carrier's: words, the time left in words, and how much of the wait is over."""
    words: str
    left: str
    share: Optional[float]


class MinedRow(NamedTuple):
    """One good that was mined, and its tons; what it gives; and how much of it the market wants. ``little``: too little."""
    name: str
    tons: str
    figure: str
    wants: str
    little: bool = False


class Mined(NamedTuple):
    """What edfinder_mining.py says of the hold. ``good``: it gives merits, or none; None where that is not known. ``heads``:
    over the rows; ``total``: what all of it pays, and its merits; ``basis``: what that goes by."""
    title: str
    good: Optional[bool]
    why: "tuple[str, ...]" = ()
    heads: "tuple[str, str, str]" = ("", "", "")
    rows: "tuple[MinedRow, ...]" = ()
    total: "Optional[tuple[str, str]]" = None
    basis: "tuple[str, ...]" = ()
    # What was sold of it already at this station, and its merits.
    so_far: "Optional[tuple[str, str]]" = None

    def lines(self) -> "list[str]":
        """In plain lines: for EDMC's window, and for an overlay that draws no panels."""
        parts = ("%s. %s" % (self.title, " ".join(self.why)), ", ".join(one for one in self.total or () if one),
                 ": ".join(self.so_far or ()), " ".join(self.basis))
        return [part.strip() for part in parts if part.strip()]


class Digging(NamedTuple):
    """What it says while they mine. ``share``: how full the hold is, None where its size is not known; ``rows``: words, what
    ends at the right edge, and the colour of that; ``merits``: whether goods from here can give any, and its colour."""
    title: str
    full: bool
    share: Optional[float]
    rows: "tuple[tuple[str, str, str], ...]"
    merits: "tuple[str, str]"

    def lines(self) -> "list[str]":
        """As ``Mined.lines``."""
        said = ["%s %s" % (right, left.lower()) if left == "Limpets left" else (" " if left.startswith(("Last rock", "and ")) else ": ").join(
            one for one in (left, right) if one) for left, right, _ in self.rows]
        return ["%s. %s." % (self.title, ". ".join(said)) if said else "%s." % self.title, self.merits[0]]


class Told(NamedTuple):
    """All that the panel of the system can say. ``here``: the planet they are at, or have
    just mapped; ``spots``: the others, the best first; ``nothing``: what is said where there
    are none; ``stop``: route.py's words for the next stop of a trip; ``came_for``: without a trip,
    what the next target they are at has for them ("Here: Stratum Tectonicas on A 4"); ``after``: the
    next system and how far; ``copied``: whether that name is on the clipboard."""
    here: Optional[Spot] = None
    spots: "tuple[Spot, ...]" = ()
    # How many planets more, in words.
    more: str = ""
    nothing: str = ""
    stop: Any = None
    after: "Optional[tuple[str, str]]" = None
    copied: bool = False
    clocks: "tuple[Clock, ...]" = ()
    unsold: str = ""
    # edfinder_unsold.py's ``Buyer``: the nearest that buys them.
    buyer: Any = None
    # Why that sum may be too much, in words.
    perhaps_sold: str = ""
    came_for: str = ""
    # That the fuel does not last until a star that gives some, in a row's words.
    fuel: str = ""
    # What is worth mapping for the map's own pay, in words, and how far that is.
    to_map: "tuple[str, str]" = ("", "")
    # What they mined, and whether it gives merits here. Then nothing is said of the system but what is at the foot.
    mined: "Optional[Mined | Digging]" = None


class Stock(NamedTuple):
    """How far the member's carriers are filled for the builds that are shown, in tonnes: what they hold of what is
    still to deliver, each good counted up to what is needed of it; all that is still to deliver; and what is
    still to buy, less what is in the ship. ``trips``: with the hold that the trips of the whole are counted with; None
    where that is not known."""
    held: int
    left: int
    to_buy: int
    trips: Optional[int]
    carriers: int
    builds: int


class Way(NamedTuple):
    """All that the second panel can say: where next, and what they carry. ``after``, ``copied``, ``clocks``, ``unsold``,
    ``buyer`` and ``perhaps_sold`` as in ``Told``, whose lines these are where there is no second panel; ``stop``:
    route.py's words for the next stop of a list or a trip; ``why``: what they go to the next system for; ``stock``:
    how full their carriers are; ``samples``: how many are on board, None where that is not known; ``evening``: what they
    sampled this evening, and what that pays."""
    stop: Any = None
    after: "Optional[tuple[str, str]]" = None
    copied: bool = False
    why: str = ""
    stock: Optional[Stock] = None
    clocks: "tuple[Clock, ...]" = ()
    samples: Optional[int] = None
    unsold: str = ""
    buyer: Any = None
    perhaps_sold: str = ""
    evening: "Optional[tuple[str, str]]" = None


def beside_the_way(told: Told) -> Told:
    """What is left to say of a system where the second panel says where next and what they carry: nothing twice.
    That the fuel does not last stays: it is to be seen while the galaxy map is open, where a route is plotted, and the second
    panel is gone then."""
    return told._replace(stop=None, after=None, copied=False, clocks=(), unsold="", buyer=None, perhaps_sold="")


KINDS_SHOWN = 7
SPOTS_SHOWN, SPOTS_BESIDE = 3, 2
WITH_THE_BONUS = "each with the bonus"
# Of a planet that nobody had walked on until the member did: "Not walked on" would read as if they had not.
OWN_WALK = "You walked here first"


def walked_words(spot: Spot) -> str:
    return "" if spot.walked is None else "Walked on" if spot.walked else OWN_WALK if spot.own else "Not walked on"


# Of a kind of life that pays less than the member's own limit: not worth the walk beside better ones.
SMALL = "small"
# Of a planet with hardly any chance of life that pays well.
PAYS_LITTLE = "likely pays little"


def signals(left: Optional[int]) -> str:
    return "life not counted" if left is None else "%d life signal%s" % (left, "" if left == 1 else "s")


def to_map(left: Optional[int]) -> str:
    """What to do at a planet to learn what lives there."""
    if not left:
        return "Life not counted: map it to see if there is any"
    return "%s: map it to see what %s" % (signals(left), "it is" if left == 1 else "they are")


def more_to_map(unknown: int) -> str:
    return "%d more kind%s of life: map it to see %s" % (unknown, "" if unknown == 1 else "s", "it" if unknown == 1 else "them")


def _pips(panel: Panel, taken: int, done: bool, small: bool = False) -> None:
    for number in range(3):
        full = done or number < taken
        colour = GREEN if done else QUIET if small and not taken else ORANGE
        panel.box(PAD + number * 13, 6, 8, 8, colour if full else NOTHING, colour)


def _planet(panel: Panel, spot: Spot) -> None:
    panel.words(fitted(spot.name, 130, LARGE), WHITE, size=LARGE)
    x = PAD + min(130, wide(spot.name, LARGE)) + 12
    if spot.gravity:
        panel.words(spot.gravity, RED if spot.heavy else QUIET, x, down=5)
        x += wide(spot.gravity) + 14
    panel.words(spot.distance, QUIET, x, down=5)
    panel.y += TITLE_ROW
    chips = []
    if spot.walked is False:
        chips.append((walked_words(spot), GREEN, GREEN_GROUND))
    elif spot.walked:
        chips.append(("Walked on", QUIET, NOTHING))
    if spot.new:
        chips.append((spot.new[:1].upper() + spot.new[1:], BLUE, BLUE_GROUND))
    x = PAD
    for words, colour, ground in chips:
        across = wide(words) + 14
        if x > PAD and x + across > PAD + panel.inner:
            # Not beside the one before it: a row of its own.
            x, panel.y = PAD, panel.y + 25
        panel.box(x, 0, across, 21, ground, colour)
        panel.words(words, colour, x + 7)
        x += across + 8
    panel.y += 29 if chips else 0
    panel.lines(spot.pays, WHITE, 3)
    if spot.bonus and any(kind.pays for kind in spot.kinds):
        # Over the figures of the kinds, each of which has it.
        panel.at_right(WITH_THE_BONUS, QUIET)
        panel.y += ROW
    for kind in spot.kinds[:KINDS_SHOWN]:
        # A small one is as quiet as one that is done, until they begin it after all.
        colour = QUIET if kind.done else WHITE if kind.taken else QUIET if kind.small else ORANGE
        pays = " · ".join(one for one in (SMALL if kind.small else "", kind.said, kind.pays) if one)
        _pips(panel, kind.taken, kind.done, kind.small)
        panel.words(fitted(kind.name, panel.inner - 48 - wide(pays) - 10), colour, PAD + 48)
        panel.at_right(pays, colour)
        panel.y += ROW
    if spot.kinds and spot.unknown:
        panel.lines(more_to_map(spot.unknown), QUIET, 2)
    if not spot.kinds and spot.likely and not spot.named:
        panel.lines(spot.likely[:1].upper() + spot.likely[1:], WHITE, 2)
    if not spot.kinds:
        panel.lines(to_map(spot.left), ORANGE, 2)


def _spots(panel: Panel, spots: "tuple[Spot, ...]", more: str, beside: bool) -> None:
    for number, spot in enumerate(spots[:SPOTS_BESIDE if beside else SPOTS_SHOWN]):
        first = number == 0
        name, pays = "Then %s" % spot.name if beside and first else spot.name, spot.short or signals(spot.left)
        panel.words(fitted(name, panel.inner - wide(pays) - 8), ORANGE if beside or not first else WHITE)
        panel.at_right(pays, WHITE if spot.short and first else QUIET)
        panel.y += ROW - 3
        if spot.walked is not None:
            panel.words(walked_words(spot), QUIET if spot.walked else GREEN)
        panel.at_right(spot.gravity, RED if spot.heavy else QUIET, PAD + 250)
        panel.at_right(spot.distance, QUIET)
        panel.y += ROW + 3
        if spot.likely and (spot.lost or first and spot.likely != PAYS_LITTLE):
            panel.lines(spot.likely[:1].upper() + spot.likely[1:], QUIET, 3 if spot.lost else 2)
    panel.lines(more, QUIET, 2)


def _foot(panel: Panel, clocks: "tuple[Clock, ...]", unsold: str, buyer: Any = None, perhaps_sold: str = "",
          on_board: str = "Samples on board") -> None:
    for clock in clocks:
        panel.rule()
        panel.pair(clock.words, clock.left, ORANGE, WHITE)
        if clock.share is not None:
            panel.bar(clock.share, down=2)
            panel.y += 12
    if unsold:
        panel.rule()
        panel.pair(on_board, unsold, QUIET, RED)
        panel.lines(perhaps_sold, QUIET, 3)
        if buyer is not None:
            panel.pair("Sell them in %s" % buyer.system, buyer.far, QUIET)


def _fuel(panel: Panel, fuel: str, below_the_next: bool = False) -> None:
    if fuel:
        if not below_the_next:
            panel.rule()
        panel.lines(fuel, RED, 2)


def _stop(panel: Panel, stop: Any) -> None:
    for words, colour, rows in ((stop.title, WHITE, 2), (stop.whose, QUIET, 1), (stop.where, QUIET, 2),
                                (stop.buy, ORANGE, 3), (stop.gone, RED, 2)):
        panel.lines(words, colour, rows)


def _after(panel: Panel, after: "tuple[str, str]", copied: bool) -> None:
    name, far = after
    panel.pair("Next: %s" % name, "%s, copied" % far if copied and far else "copied" if copied else far)


MINED_SHOWN = 8


def _mined(panel: Panel, mined: Mined) -> None:
    colour = WHITE if mined.good is None else GREEN if mined.good else RED
    for row in wrapped(mined.title, panel.inner, 2, LARGE):
        panel.words(row, colour, size=LARGE)
        panel.y += TITLE_ROW - 5
    for number, why in enumerate(mined.why):
        panel.lines(why, QUIET if mined.good or number else WHITE, 6)
    if mined.rows:
        panel.rule()
        edges = (PAD + 236, panel.right)
        panel.words(mined.heads[0], QUIET)
        for head, edge in zip(mined.heads[1:], edges, strict=True):
            panel.at_right(head, QUIET, edge)
        panel.y += ROW
        for one in mined.rows[:MINED_SHOWN]:
            # A long name is cut, and its tons are not.
            tons = " %s" % one.tons
            panel.words(fitted(one.name, 236 - wide(one.figure) - 10 - wide(tons)) + tons, WHITE)
            panel.at_right(one.figure, ORANGE, edges[0])
            panel.at_right(one.wants, RED if one.little else QUIET, edges[1])
            panel.y += ROW
        more = len(mined.rows) - MINED_SHOWN
        panel.lines("%d more kind%s of goods" % (more, "" if more == 1 else "s") if more > 0 else "", QUIET)
    if mined.total is not None:
        panel.rule()
        # Both ends of a figure do not fit beside the credits.
        if wide(mined.total[1]) <= panel.inner // 2:
            panel.pair(*mined.total, ORANGE, WHITE)
        else:
            panel.lines(mined.total[0], ORANGE)
            panel.lines(mined.total[1], WHITE)
    for basis in mined.basis:
        panel.lines(basis, QUIET, 3)
    if mined.so_far is not None:
        panel.rule()
        panel.pair(*mined.so_far, QUIET, GREEN)


def _digging(panel: Panel, said: Digging) -> None:
    panel.words(said.title, GREEN if said.full else WHITE, size=LARGE)
    panel.y += TITLE_ROW - 2
    if said.share is not None:
        panel.bar(said.share, high=8, colour=GREEN if said.full else ORANGE)
        panel.y += 14
    for left, right, colour in said.rows:
        panel.pair(left, right, colour if not right else ORANGE, colour)
    panel.rule()
    panel.lines(said.merits[0], said.merits[1], 3)


def system_panel(told: Told) -> Panel:
    panel = Panel()
    if told.mined is not None:
        if isinstance(told.mined, Digging):
            _digging(panel, told.mined)
        else:
            _mined(panel, told.mined)
        if told.stop is not None:
            panel.rule()
            _stop(panel, told.stop)
        _fuel(panel, told.fuel)
        _foot(panel, told.clocks, told.unsold, told.buyer, told.perhaps_sold)
        return panel
    if told.stop is not None:
        _stop(panel, told.stop)
    elif told.came_for:
        # As the stop of a trip says it, and in its colour.
        panel.lines(told.came_for, ORANGE, 3)
    if told.here is not None:
        panel.rule()
        _planet(panel, told.here)
    if told.spots:
        panel.rule()
        if told.here is None:
            counted = [bool(spot.left) for spot in told.spots[:SPOTS_SHOWN]]
            panel.lines(told.nothing[:1].upper() + told.nothing[1:] or (
                "Planets with life" if all(counted) else "Planets here, best first" if any(counted) else "Life not counted yet"), QUIET)
        _spots(panel, told.spots, told.more, told.here is not None)
    elif told.nothing:
        panel.rule()
        # As many rows as it takes to scan on, what small kinds are left and the names of those that were lost.
        panel.lines(told.nothing, QUIET, 5)
    if told.to_map[0]:
        if told.here is None and not told.spots and not told.nothing:
            panel.rule()
        if told.to_map[1]:
            panel.pair(*told.to_map, QUIET)
        else:
            panel.lines(told.to_map[0], QUIET, 2)
    if told.after is not None:
        panel.rule()
        _after(panel, told.after, told.copied)
    _fuel(panel, told.fuel, told.after is not None)
    _foot(panel, told.clocks, told.unsold, told.buyer, told.perhaps_sold)
    return panel


# -- the second panel: where next, and what they carry ---------------------------------------


def _stock(panel: Panel, stock: Stock) -> None:
    """How full the carriers are for the builds: of what is still to deliver, how much they hold."""
    panel.rule()
    panel.pair("On your carrier%s for the build%s" % ("" if stock.carriers == 1 else "s", "" if stock.builds == 1 else "s"),
               "{:,} t".format(stock.held), QUIET, WHITE)
    panel.bar(stock.held / stock.left, colour=BLUE, down=2, high=8)
    panel.y += 14
    if stock.to_buy:
        trips = "" if stock.trips is None else "{:,} trip{}".format(stock.trips, "" if stock.trips == 1 else "s")
        panel.pair("Still to buy: {:,} t".format(stock.to_buy), trips)
    else:
        panel.pair("Nothing more to buy", "", GREEN)


def way_panel(way: Way) -> Panel:
    """Nothing at all where there is nothing to say: no empty box."""
    panel = Panel()
    if way.stop is not None:
        _stop(panel, way.stop)
    if way.after is not None:
        panel.rule()
        _after(panel, way.after, way.copied)
        panel.lines(way.why, QUIET, 2)
    if way.stock is not None:
        _stock(panel, way.stock)
    _foot(panel, way.clocks, way.unsold, way.buyer, way.perhaps_sold,
          "Samples on board" if way.samples is None else "On board: %d sample%s" % (way.samples, "" if way.samples == 1 else "s"))
    if way.evening is not None:
        if not way.unsold:
            panel.rule()
        panel.pair(*way.evening, QUIET)
    return panel


# -- what a build still needs --------------------------------------------------------------

GOODS_SHOWN, LOADS_SHOWN = 5, 4


def build_panel(view: Any, clocks: "tuple[Clock, ...]" = (), unsold: str = "", spots: "tuple[Spot, ...]" = (),
                perhaps_sold: str = "", fuel: str = "", beside_the_way: bool = False) -> Panel:
    """``view`` is tracker.py's ``View``; ``spots``: planets with life that wait for this, in a line. ``beside_the_way``:
    the second panel has the stop, so what is still needed has its place here."""
    panel, stop = Panel(), None if beside_the_way else view.stop
    done = view.other or view.progress is None or not view.rows
    if not done:
        share = "%d%%" % percent_done(view.progress)
        # A long name is read to its end in the smaller letters.
        room = panel.inner - 50
        large = wide(view.title, LARGE) <= room
        panel.words(view.title if large else fitted(view.title, room), WHITE, size=LARGE if large else NORMAL, down=0 if large else 5)
        panel.at_right(share, ORANGE, down=5)
        panel.y += TITLE_ROW - 2
        panel.bar(view.progress, high=8)
        panel.y += 13
        panel.lines(view.summary, QUIET)
        panel.lines(view.planned, QUIET, 2)
    if stop is not None:
        panel.rule()
        _stop(panel, stop)
    if not done and view.says_load():
        _loads(panel, view)
    if not done and stop is None:
        _needed(panel, view)
    if spots and spots[0].left:
        panel.rule()
        panel.lines("Planet with life: %s, %s" % (spots[0].name, spots[0].short or signals(spots[0].left)), QUIET, 2)
    _fuel(panel, fuel)
    _foot(panel, clocks, unsold, perhaps_sold=perhaps_sold)
    return panel


def _loads(panel: Panel, view: Any) -> None:
    """What to put in the ship now, each with how much of it is on the way already."""
    if not view.loads:
        if view.load:
            panel.rule()
            panel.lines(view.load, WHITE, 2)
        return
    panel.rule()
    panel.words(view.load_head, BLUE)
    panel.y += ROW
    rows = {row.name: row for row in view.rows}
    for name, tonnes in view.loads[:LOADS_SHOWN]:
        panel.words(fitted(name, 140), WHITE)
        panel.at_right("{:,} t".format(tonnes), WHITE, PAD + 206)
        row = rows.get(name)
        if row is not None and row.left:
            panel.bar(((row.ship or 0) + (row.carrier or 0)) / row.left, PAD + 220, colour=BLUE, down=7)
        panel.y += ROW
    if len(view.loads) > LOADS_SHOWN:
        more = len(view.loads) - LOADS_SHOWN
        panel.lines("%d more kind%s of goods to load" % (more, "" if more == 1 else "s"), QUIET)


def _needed(panel: Panel, view: Any) -> None:
    # What is to be loaded is not said twice; where it is not said at all it belongs here.
    named = {name for name, _ in view.loads[:LOADS_SHOWN]} if view.says_load() else set()
    rows = sorted((row for row in view.rows if not row.covered and row.name not in named),
                  key=lambda row: not row.here)[:max(2, GOODS_SHOWN - len(named))]
    if not rows:
        return
    panel.rule()
    columns = ((PAD + 206, "Left", "left"), (PAD + 262, "Ship", "ship"),
               *(((panel.right, "Carrier", "carrier"),) if view.has_carrier else ()))
    panel.words("Still needed", QUIET)
    for edge, head, _ in columns:
        panel.at_right(head, QUIET, edge)
    panel.y += ROW
    for row in rows:
        colour = WHITE if row.here else ORANGE
        panel.words(fitted(row.name, 150), colour)
        for edge, _, of in columns:
            amount = getattr(row, of)
            panel.at_right("{:,}".format(amount) if amount else "", colour, edge)
        panel.y += ROW


# -- a short note at the top ----------------------------------------------------------------


class Note(NamedTuple):
    title: str
    words: str
    colour: str = GREEN


def note_panel(note: Note) -> Panel:
    panel = Panel(NOTE_WIDTH)
    for row in wrapped(note.title, panel.inner, 2, LARGE):
        panel.words(row, WHITE, size=LARGE)
        panel.y += 29
    panel.lines(note.words, note.colour, 3)
    return panel


# What the member is shown to see where it is and to move it. Nobody's: made up.
EXAMPLE = Told(
    here=Spot("C 2", False, 3, "812 ls", "0.24 g", new="codex: new species", pays="23 to 31 M, or 111 to 155 M with the bonus", kinds=(
        Sampled("Stratum Tectonicas", 2, "95 M", False), Sampled("Frutexa", 0, "8.2 to 52 M", False),
        Sampled("Fungoida Setisis", 0, "8.4 M", False, True), Sampled("Bacterium Vesicula", 3, "5 M", True))),
    spots=(Spot("D 4", False, 3, "37,885 ls", "0.31 g"),), after=("Achenar", "3 jumps"), copied=True,
    clocks=(Clock("Your carrier leaves for Sol", "6:12", 0.6),), unsold="312 M")
EXAMPLE_WAY = Way(
    after=EXAMPLE.after, copied=True, why="Stratum Tectonicas on A 2, 88% chance", stock=Stock(14322, 18832, 4510, 4, 2, 3),
    clocks=EXAMPLE.clocks, samples=6, unsold=EXAMPLE.unsold, evening=("This evening: 4 samples", "214 M"))
EXAMPLE_NOTE = Note("An example, for 30 seconds", "To move it: \"Where on the screen\" in EDMC")
