"""The planets of the system in EDMC's window, as a table: which first, what lives there, what it
pays, how far and how heavy. The same planets and figures as the panel over the game has
(edfinder_life.py's ``Spot``), and like that one it makes no words of its own but these.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

from typing import Any, NamedTuple, Optional

from edfinder_panels import KINDS_SHOWN, SPOTS_SHOWN, Spot, signals


class Row(NamedTuple):
    name: str
    what: str = ""
    pays: str = ""
    far: str = ""
    weight: str = ""


# The planet they are at with its kinds, what more is there, the next one, and how many more. The
# table is made once, and EDMC gives it its colours then.
ROWS_MOST = 1 + KINDS_SHOWN + 1 + SPOTS_SHOWN + 1
COLUMNS = len(Row._fields)


BONUS = "the ×5 counted in"


def _bonus(spot: Spot) -> bool:
    """Whether what it is said to pay is five times its price: nobody has walked there."""
    return spot.walked is False and bool(spot.worth or spot.in_short)


def _row(spot: Spot, name: str = "") -> Row:
    # What is likely there, without the odds: those stand beside what it pays.
    what = spot.likely.removeprefix("likely ") if spot.likely != "likely good" else spot.likely
    what = what.split(": ")[-1] or (signals(spot.left) if spot.left is not None else "life not counted")
    more = [what[:1].upper() + what[1:], *(["walked on already"] if spot.walked else []), *([spot.new] if spot.new else [])]
    return Row(name or spot.name, " · ".join(more), spot.worth or spot.in_short, spot.distance, "heavy %s" % spot.gravity if spot.heavy else spot.gravity)


def table(here: Optional[Spot], spots: "list[Spot]", more: int, said: str) -> "tuple[str, list[Row]]":
    """The line above, and the rows; the first is where to go, or where they are."""
    rows = []
    if here is not None:
        first = _row(here)
        if here.kinds:
            left = "%d kind%s left" % (here.left, "" if here.left == 1 else "s") if here.left else "nothing left here"
            first = first._replace(what=" · ".join(one for one in (left, here.new, "walked on already" if here.walked else "") if one))
        rows.append(first._replace(what="%s · not walked on, %s" % (first.what, BONUS)) if _bonus(here) else first)
        for kind in here.kinds[:KINDS_SHOWN]:
            rows.append(Row("", kind.name, kind.pays, "done" if kind.done else "%d of 3" % kind.taken if kind.taken else ""))
        if here.kinds and here.unknown:
            rows.append(Row("", "and %d more: map it to see which" % here.unknown))
    for number, spot in enumerate(spots):
        rows.append(_row(spot, "then %s" % spot.name if here is not None and number == 0 else ""))
    if more:
        rows.append(Row("", "and %d more" % more))
    if here is not None or not spots:
        return ("" if here is not None else said), rows
    # "best so far" is said while bodies are still to be scanned.
    counted = [bool(spot.left) for spot in spots]
    head = said[:1].upper() + said[1:] or (
        "Life not counted yet" if not any(counted) else "Planets here, best first" if not all(counted)
        else "Planets with life, best first" if len(spots) > 1 else "A planet with life")
    return "%s, %s" % (head, BONUS) if any(map(_bonus, spots)) else head, rows


class Table:
    """It drawn with Tk, in EDMC's window and on its main thread."""

    def __init__(self, tk: Any, parent: Any, wide: int):
        self.frame = tk.Frame(parent)
        self.head = tk.Label(self.frame, text="", anchor=tk.W, justify=tk.LEFT, wraplength=wide)
        self.head.grid(row=0, column=0, columnspan=COLUMNS, sticky=tk.W)
        self.frame.columnconfigure(1, weight=1)
        from tkinter import font
        # Kept: Tk forgets a font that nobody holds.
        self.bold = font.Font(font="TkDefaultFont")
        self.bold.configure(weight="bold")
        self.cells = []
        for number in range(ROWS_MOST):
            looks = {"font": self.bold} if number == 0 else {}
            self.cells.append([tk.Label(self.frame, text="", anchor=tk.W if place < 2 else tk.E, justify=tk.LEFT, pady=0,
                                        **({"wraplength": wide // 2} if place == 1 else {}), **looks) for place in range(COLUMNS)])
        self.shown: Any = None

    def show(self, head: str, rows: "list[Row]") -> None:
        if (head, rows) == self.shown:
            return
        self.shown = (head, rows)
        self.head["text"] = head
        (self.head.grid if head else self.head.grid_remove)()
        for number, line in enumerate(self.cells):
            row = rows[number] if number < len(rows) else None
            for place, label in enumerate(line):
                if row is None:
                    label.grid_remove()
                    continue
                label["text"] = row[place]
                label.grid(row=number + 1, column=place, sticky="new", padx=(0 if place == 0 else 8, 0))
        (self.frame.grid if head or rows else self.frame.grid_remove)()
