"""What the samples on board would pay, and the nearest place to sell them: what is lost with a
death, for EDMC's window and for the panel over the game.

ED-Finder says it with its answer about the stops, from the journals it has of every PC, up
to the newest line it knows (``as_of``). What this PC's game has written after that is put on
top here: a sample adds to it, and after a sale or a death nothing is said until ED-Finder
has heard of that too.

Where the commander has played on a PC since the oldest of them was taken, and what they did
there was not sent, ED-Finder names that PC: they may have sold some. The sum stays as it is.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import threading
from typing import Any, Mapping, NamedTuple, Optional

from edfinder_journal import seconds_of
from edfinder_life import millions

# Below it nothing is said, but in the warning about the SRV.
WORTH_SAYING = 100_000_000
# A list that nobody asks for does not grow for ever.
KEPT = 200
# The names of PCs in one line, and the letters of each.
PCS_NAMED, NAME_LETTERS = 3, 30


# A flight from the star that takes some minutes is worth a word.
FAR_LS = 1_000
PADS = {"S": "small pads only", "M": "no large pad"}


HERE = "in this system"


class Buyer(NamedTuple):
    """A station that buys samples, as ED-Finder knows it from last night."""
    station: str
    system: str
    # From the system with the number ``looked_from``, in which ED-Finder knew them as it answered.
    far: str
    # A long flight from the star.
    flight: str = ""
    # What makes it no place for every ship, in words.
    but: str = ""
    looked_from: Optional[int] = None

    def words(self) -> str:
        return " · ".join(one for one in ("%s, %s" % (self.station, self.system), ", ".join(filter(None, (self.far, self.flight))),
                                          self.but) if one)

    def seen_from(self, where: Mapping[str, Any]) -> "Buyer":
        """The same from the system they are in now, by "name" and "number" as the game says it. Only
        the game knows whether that is the station's own; and how far it was from the one before is
        said no more, until ED-Finder has answered again."""
        name, number = where.get("name"), where.get("number")
        if not isinstance(name, str):
            return self
        if name.casefold() == self.system.casefold():
            return self._replace(far=HERE)
        return self._replace(far="") if self.far == HERE or self.looked_from not in (None, number) else self


def buyer(told: Any, looked_from: Any = None) -> Optional[Buyer]:
    """One that cannot be read is none."""
    if not isinstance(told, dict):
        return None
    station, system, away, arrival = (told.get(name) for name in ("station", "system", "distance_ly", "distance_to_arrival_ls"))
    if not all(isinstance(name, str) and name.strip() for name in (station, system)):
        return None
    if isinstance(away, bool) or not isinstance(away, (int, float)) or away < 0:
        return None
    far = HERE if away == 0 else "{:,.0f} ly".format(away) if away >= 10 else "%.1f ly" % away
    flight = ""
    if isinstance(arrival, (int, float)) and not isinstance(arrival, bool) and arrival >= FAR_LS:
        flight = "{:,.0f} ls from the star".format(arrival)
    # ED-Finder begins a line with it: "Your carrier ABC-011". Here it stands behind "Sell at".
    station = "your" + station.strip()[4:] if station.strip().startswith("Your carrier") else station.strip()
    number = int(looked_from) if isinstance(looked_from, str) and looked_from.isascii() and looked_from.isdigit() else None
    return Buyer(station, system.strip(), far, flight, PADS.get(told.get("largest_pad") or "", ""), number)


def not_sent(told: Any) -> str:
    """Why the sum may be too much, with the names the member gave their PCs; "" where nothing says so."""
    names = ['"%s"' % name.strip()[:NAME_LETTERS] for name in told if isinstance(name, str) and name.strip()] if isinstance(told, list) else []
    return "Some may be sold: what you did on %s was not sent" % ", ".join(names[:PCS_NAMED]) if names else ""


class OnBoard:
    """Of one commander."""

    def __init__(self) -> None:
        self.worth: Optional[int] = None
        # How many samples that is; None from an ED-Finder that does not say.
        self.samples: Optional[int] = None
        self.as_of = 0.0
        self.since: "list[tuple[float, int]]" = []
        self.gone_at = 0.0
        self.perhaps_sold = ""
        # The nearest, and the nearest with a large pad where that one is not known to have one.
        self.buyers: "tuple[Buyer, ...]" = ()


class Unsold:
    """Told by the thread that reads the journals and by the one that asks for the stops;
    asked by the one that draws and by EDMC's window."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.each: "dict[str, OnBoard]" = {}

    def happened(self, fid: str, at: float, worth: Optional[int]) -> None:
        """A sample was finished that pays so much; None: a sale or a death."""
        with self.lock:
            one = self.each.setdefault(fid, OnBoard())
            if worth is None:
                one.gone_at = max(one.gone_at, at)
                one.since = [(when, much) for when, much in one.since if when > at]
            elif (at, worth) not in one.since:
                one.since = [*one.since, (at, worth)][-KEPT:]

    def told(self, fid: Any, told: Any) -> None:
        """ED-Finder's answer for that commander; None where it has none."""
        if not isinstance(fid, str):
            return
        with self.lock:
            one = self.each.setdefault(fid, OnBoard())
            worth, as_of = (told.get("worth_cr"), seconds_of(told.get("as_of"))) if isinstance(told, dict) else (None, None)
            if not isinstance(worth, int) or isinstance(worth, bool) or as_of is None:
                one.worth = None
                return
            one.worth, one.as_of, one.perhaps_sold = worth, as_of, not_sent(told.get("not_sent_from"))
            count = told.get("samples")
            one.samples = count if isinstance(count, int) and not isinstance(count, bool) and count > 0 else None
            one.buyers = tuple(found for found in (buyer(told.get(name), told.get("sell_from"))
                                                   for name in ("sell_at", "sell_at_large_pad")) if found)
            one.since = [(when, much) for when, much in one.since if when > as_of]

    def words(self, fid: Optional[str], any_amount: bool = False) -> str:
        """"312 M", from a hundred million on. With ``any_amount`` less than that is said too: "1.4 M",
        and never "0 M"; still nothing where there is nothing to lose."""
        with self.lock:
            one = self.each.get(fid or "")
            if one is None or one.worth is None or one.gone_at > one.as_of:
                return ""
            total = one.worth + sum(much for when, much in one.since if when > one.as_of)
        if total < (1 if any_amount else WORTH_SAYING):
            return ""
        said = millions(total)
        return "%s M" % said if said != "0" else "under 0.1 M"

    def number(self, fid: Optional[str]) -> Optional[int]:
        """How many samples ``words`` is about. None while it says nothing, and where ED-Finder did not say how many."""
        if not self.words(fid):
            return None
        with self.lock:
            one = self.each[fid or ""]
            return None if one.samples is None else one.samples + sum(when > one.as_of for when, _ in one.since)

    def perhaps_sold(self, fid: Optional[str]) -> str:
        """That some of it may be sold already. Nothing while ``words`` says nothing."""
        if not self.words(fid):
            return ""
        with self.lock:
            return self.each[fid or ""].perhaps_sold

    def where(self, fid: Optional[str]) -> "tuple[Buyer, ...]":
        """Where to sell them, the nearest first. Nothing while ``words`` says nothing."""
        if not self.words(fid):
            return ()
        with self.lock:
            return self.each[fid or ""].buyers
