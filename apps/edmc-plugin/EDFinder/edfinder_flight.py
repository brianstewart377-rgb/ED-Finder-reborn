"""The route plotted in the game: how many jumps are left of it.

The game writes the whole route to NavRoute.json beside its journals when it is plotted: every star
on the way, the one they are at first. EDMC reads that file and hands it over with each line of the
journal (``state["NavRoute"]``). A ``NavRouteClear`` line says that the route is gone; EDMC keeps the
old one then, so that line is listened for here.

So where the route ends in the system that is shown as the next one, the jumps to it are counted and
not worked out from the ship's range (edfinder_target.py's ``jumps_for``). Off the route, or without
one, nothing is known here and that stands.

Called on EDMC's main thread; ``jumps_to`` from any. Nothing of it is kept on disk or sent.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

from typing import Any, Callable, NamedTuple, Optional


class Ahead(NamedTuple):
    """One star of the route: the game's number of its system."""
    system: int


def route_of(told: Any) -> "tuple[Ahead, ...]":
    """The stars of NavRoute.json, as EDMC hands it over. Empty for anything that is no route."""
    if not isinstance(told, dict) or told.get("event") != "NavRoute" or not isinstance(told.get("Route"), list):
        return ()
    stars = []
    for one in told["Route"]:
        system = one.get("SystemAddress") if isinstance(one, dict) else None
        if not isinstance(system, int) or isinstance(system, bool):
            return ()
        stars.append(Ahead(system))
    return tuple(stars)


def in_jumps(number: int) -> str:
    return "%d jump%s" % (number, "" if number == 1 else "s")


class Flight:
    """Told each line of the journal with what EDMC knows. ``changed`` is called when the jumps that
    are left, or where they lead, are others."""

    def __init__(self, changed: Callable[[], None] = lambda: None):
        self.changed = changed
        # The route as EDMC handed it over, and what it was when the game said that it is gone.
        self.told: Any = None
        self.gone: Any = None
        self.route: "tuple[Ahead, ...]" = ()
        # Where the route ends and how many jumps that is; None without one, and off it. Read by other
        # threads, so it is only ever put in place whole.
        self.left: "Optional[tuple[int, int]]" = None

    def entry(self, entry: Any, state: Any, here: Optional[int]) -> None:
        """``here``: the number of the system they are in, by the lines before this one and this one."""
        kind = entry.get("event") if isinstance(entry, dict) else None
        told = state.get("NavRoute") if isinstance(state, dict) else None
        if kind == "NavRouteClear":
            self.gone = told
        # The same way plotted again has another time in it, and is a route.
        told = None if told is not None and told == self.gone else told
        if told is not self.told:
            self.told, self.route = told, route_of(told)
        self._count(here)

    def _count(self, here: Optional[int]) -> None:
        place = next((number for number, star in enumerate(self.route) if star.system == here), None)
        left = None if place is None or place + 1 >= len(self.route) else (self.route[-1].system, len(self.route) - 1 - place)
        if left != self.left:
            self.left = left
            self.changed()

    def jumps_to(self, system: int) -> Optional[int]:
        """How many jumps are left to that system, where the plotted route ends there."""
        left = self.left
        return left[1] if left is not None and left[0] == system else None
