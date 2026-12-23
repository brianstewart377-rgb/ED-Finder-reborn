"""A count that is far smaller than the time before: damage, or the truth?

The nightly work counts a few things that hardly shrink: the inhabited
systems, the systems in reach of them (``reach``) and the systems that sell
claims (``claim_sellers``). When one of them is suddenly under nine tenths of
what it was, the system state or the stations are most likely damaged, so the
count is refused and all is left as it was. But a smaller number can be true
(Spansh counts another way, say), and then it stays. So the number refused is
noted down, and when the two nights after count about the same, it is taken as
true. A night that counts as many as before, or some third number, starts that
afresh. None at all is never taken as true.

The note is a small file in the galaxy update's own folder. No table is worth
it: there is a note for three nights, once in a long while. Where it cannot be
written a far smaller number is refused every night.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timezone
import json
import os
from pathlib import Path

SHRINK_LIMIT = 0.9
# A far smaller number is taken as true on this night in a row to count about
# it: at most this share more or fewer than on the first.
NIGHTS = 3
ABOUT = 0.05
# The folder the nightly update lets this work write to (galaxy_update.py).
FOLDER = "EDFINDER_GALAXY_NOTES"


def today() -> date:
    return datetime.now(timezone.utc).date()


@dataclass(frozen=True)
class Verdict:
    """What is made of a count."""

    # Whether it is taken as true.
    taken: bool = True
    # It is far smaller than before.
    far_fewer: bool = False
    # Of one that is refused: what happens next, to go after why.
    then: str = ""


@dataclass(frozen=True)
class Note:
    """The note on one count, by the name of its file."""

    name: str

    def path(self) -> Path | None:
        folder = os.environ.get(FOLDER)
        return Path(folder) / self.name if folder else None

    def judge(self, found: int, before: int) -> Verdict:
        """Whether a count is taken as true. The note on a far smaller one that
        is stays until ``forget``, which is called once all that was made of it
        has been written: a night that breaks off before that is made up for."""
        if not found or found >= SHRINK_LIMIT * before:
            self.forget()
            return Verdict(taken=found > 0, far_fewer=not found)
        nights = self.nights(found)
        if nights >= NIGHTS:
            return Verdict(far_fewer=True)
        if not nights:
            then = "The number could not be noted down, so it is refused every night until that works"
        elif NIGHTS - nights > 1:
            then = f"If the next {NIGHTS - nights} nights count about the same, it is taken as true"
        else:
            then = "The night before counted about the same; if the next one does too, it is taken as true"
        return Verdict(taken=False, far_fewer=True, then=". " + then)

    def nights(self, found: int) -> int:
        """Note down that a far smaller number was counted, and say on how many
        nights in a row it was: 1 for the first. Two runs of one day are one
        night. 0 when it cannot be noted down."""
        path = self.path()
        if path is None:
            return 0
        try:
            note = json.loads(path.read_text(encoding="utf-8"))
            first, days = int(note["found"]), [str(day) for day in note["days"]]
        except (OSError, ValueError, KeyError, TypeError):
            first, days = found, []
        if abs(found - first) > ABOUT * first:
            first, days = found, []
        if today().isoformat() not in days:
            days.append(today().isoformat())
        part = path.with_name(path.name + ".part")
        try:
            part.write_text(json.dumps({"found": first, "days": days}) + "\n", encoding="utf-8")
            os.replace(part, path)
        except OSError:
            return 0
        return len(days)

    def forget(self) -> None:
        path = self.path()
        if path is not None:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass


def why_taken(what: str, before: int) -> str:
    """The line of a report that says so. ``what``: "That is", say."""
    return (f"  {what} far fewer than the {before:,} before. {NIGHTS} nights in a row have counted about the "
            "same, so it is taken as true now.")
