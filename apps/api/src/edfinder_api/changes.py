"""What has changed of each member's, so that a page left open beside the game
knows within seconds when to ask, and asks only then.

For each account there is a counter of each kind below, in memory alone. It goes
up when something of that kind has been written: the plugin's lines, what the
member does on another device, Frontier's list of a carrier. An open page asks for
the counters every quarter of a minute (``GET /api/v1/changes``, which reads no
table), and where one is another than before it asks again what goes with that kind
(apps/web/src/lib/api/pulse.ts).

The API is one process (haul/tracker.py), so one set of counters is enough. A
start of it has a name of its own: the counters begin at nothing then, and a page
that sees another name asks everything once.

WHAT THEY CANNOT TELL: what another program writes (the live feed's listener, the
nightly work) and what only the clock changes. Those pages ask by themselves too,
every quarter of an hour.

A NEW ADDRESS THAT CHANGES SOMETHING OF A MEMBER'S says what, with ``says`` or
where it depends on what was sent with ``tell``, once it is in the database.
tests/test_changes.py fails for one that does not.
"""
from __future__ import annotations

from collections import Counter
from collections.abc import Awaitable, Callable, Iterable
from functools import wraps
import inspect
import secrets
from typing import Any, Final
import uuid

from pydantic import BaseModel, ConfigDict

from edfinder_api import playing

PLACE, FLOWN, SOLD, HAUL, CARRIERS = "place", "flown", "sold", "haul", "carriers"
STOPS, MARKS, PLANS, NOTES, PCS, MINED = "stops", "marks", "plans", "notes", "pcs", "mined"

KINDS: Final[dict[str, str]] = {
    PLACE: "where each of their commanders is and when they were seen there last",
    FLOWN: "their journals: jumps, scans, mapping, samples. While they explore this goes up all the time",
    SOLD: "what was on board and is not any more: a sale, a death, or that they said so. Seldom, and wanted at once",
    HAUL: "their builds and claims, what was delivered, the hold, what is on the carriers, and what others share with "
          "them or bring",
    CARRIERS: "where their carriers are and are going, the fuel, and the link with Frontier",
    STOPS: "the stops sent to EDMC",
    MARKS: "what they mark: Done and Skip, Haul's ticks, the factions they follow, news put away",
    PLANS: "their plans, the copies and the stars",
    NOTES: "what they write down: saved systems and notes, the trips they plan and the trips they name",
    PCS: "their plugin keys, and that the plugin on one of their PCs has been heard",
    MINED: "what they sold of what they mined, and what it gave in merits",
}
# The commanders on the account are others now.
EVERY_KIND: Final = tuple(KINDS)

START: Final = secrets.token_hex(6)
_counts: dict[uuid.UUID, Counter[str]] = {}
_everybodys: Counter[str] = Counter()


class Changes(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The name of this start of the API. The counters of another one say nothing.
    start: str
    # By the kind of thing. One that is not here has not gone up yet.
    counts: dict[str, int]
    # Who is playing (playing.who): another text when that is another one. No counter,
    # as a PC that falls asleep is known only by time going on.
    playing: str = ""


# Lines of a journal after which something is on board no longer. The last is the game's
# own count at a start, which can say that samples were sold or lost on another PC.
OFF_THE_SHIP: Final = frozenset({
    "SellOrganicData", "SellExplorationData", "MultiSellExplorationData", "Died", "Resurrect", "Statistics"})


def by_journal(lines: Iterable[str]) -> set[str]:
    """What new lines of these kinds in a member's journals change."""
    new = set(lines)
    return {PLACE, FLOWN} | ({SOLD} if new & OFF_THE_SHIP else set()) | ({CARRIERS} if "CarrierJump" in new else set())


def tell(account_id: uuid.UUID, *kinds: str) -> None:
    """Something of these kinds has changed for the member. Call it once it is in
    the database: a page asks right after."""
    _counts.setdefault(account_id, Counter()).update(kinds)


def tell_everybody(*kinds: str) -> None:
    """The same for all members: for what one does and others see."""
    _everybodys.update(kinds)


def count(account_id: uuid.UUID, kind: str) -> int:
    """One counter of the member's, for what the site itself keeps in memory of them."""
    return _everybodys[kind] + _counts.get(account_id, Counter())[kind]


def of(account_id: uuid.UUID) -> Changes:
    """The member's own counters, with what all members were told in them."""
    return Changes(start=START, counts=dict(_everybodys + _counts.get(account_id, Counter())),
                   playing=playing.who(account_id))


def says[**P, T](*kinds: str, everybody: bool = False) -> Callable[[Callable[P, Awaitable[T]]], Callable[P, Awaitable[T]]]:
    """For an address of the site's own pages: whatever it does changes these
    kinds, for the member who is signed in or for everybody. Also where it ends in
    an error, as part of it may have been kept; one question too many is no harm."""
    def around(address: Callable[P, Awaitable[T]]) -> Callable[P, Awaitable[T]]:
        if "request" not in inspect.signature(address).parameters:
            raise TypeError(f"{address} takes no request, so it is not known here whose things it changes")

        @wraps(address)
        async def then_told(*args: P.args, **kwargs: P.kwargs) -> T:
            try:
                return await address(*args, **kwargs)
            finally:
                # Set by the check of who is there (auth.get_request_user).
                asked: Any = kwargs["request"]
                member = getattr(asked.state, "member", None)
                if member is not None and everybody:
                    tell_everybody(*kinds)
                elif member is not None:
                    tell(member, *kinds)
        return then_told
    return around
