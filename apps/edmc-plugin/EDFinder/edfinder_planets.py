"""The planets of the system in EDMC's window, as a table: which first, what lives there, what it
pays, how far and how heavy. The same planets and figures as the panel over the game has
(edfinder_life.py's ``Spot``), and like that one it makes no words of its own but these.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

from typing import Any, NamedTuple, Optional

from edfinder_panels import KINDS_SHOWN, SPOTS_SHOWN, WITH_THE_BONUS, Spot, more_to_map, signals


class Row(NamedTuple):
    name: str
    what: str = ""
    pays: str = ""
    far: str = ""
    weight: str = ""


# The planet they are at, the word over its kinds and those, what more is there, the next one, and how many more. The
# table is made once, and EDMC gives it its colours then.
ROWS_MOST = 1 + 1 + KINDS_SHOWN + 1 + SPOTS_SHOWN + 1
COLUMNS = len(Row._fields)


def _row(spot: Spot, first: str, name: str = "") -> Row:
    """What it pays has a line of its own, above what is there and whether somebody walked."""
    walked = "" if spot.walked is None else "walked on" if spot.walked else "not walked on"
    more = " · ".join(one for one in (first, walked, spot.new) if one)
    return Row(name or spot.name, "\n".join(one for one in (spot.pays, more[:1].upper() + more[1:]) if one), "", spot.distance,
               "heavy %s" % spot.gravity if spot.heavy else spot.gravity)


def _there(spot: Spot) -> str:
    """What is likely there, where what it pays does not say it; else how much life."""
    if spot.likely:
        return "" if spot.named else spot.likely
    return signals(spot.left) if spot.left is not None else "life not counted: scan it in the FSS"


def table(here: Optional[Spot], spots: "list[Spot]", more: str, said: str) -> "tuple[str, list[Row]]":
    """The line above, and the rows; the first is where to go, or where they are."""
    rows = []
    if here is not None:
        rows.append(_row(here, _there(here) if not here.kinds else "%d kind%s left to sample" % (here.left, "" if here.left == 1 else "s")
                         if here.left else "nothing left to sample here"))
        if here.bonus and any(kind.pays for kind in here.kinds):
            # Over the figures of the kinds, each of which has it.
            rows.append(Row("", "", WITH_THE_BONUS))
        for kind in here.kinds[:KINDS_SHOWN]:
            rows.append(Row("", kind.name, kind.pays, "done" if kind.done else "%d of 3 samples" % kind.taken if kind.taken else ""))
        if here.kinds and here.unknown:
            rows.append(Row("", more_to_map(here.unknown)))
    for number, spot in enumerate(spots):
        rows.append(_row(spot, _there(spot), "then %s" % spot.name if here is not None and number == 0 else ""))
    if more:
        rows.append(Row("", more))
    if here is not None or not spots:
        return ("" if here is not None else said), rows
    # "best planets so far" is said while bodies are still to be scanned.
    counted = [bool(spot.left) for spot in spots]
    return said[:1].upper() + said[1:] or (
        "Life not counted yet" if not any(counted) else "Planets here, best first" if not all(counted)
        else "Planets with life, best first" if len(spots) > 1 else "A planet with life"), rows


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
                                        **({"wraplength": wide * 7 // 8} if place == 1 else {}), **looks) for place in range(COLUMNS)])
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
