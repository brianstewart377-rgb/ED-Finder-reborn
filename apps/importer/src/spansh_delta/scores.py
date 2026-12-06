"""The nightly step after the galaxy update, by the name the Pi's update tool knows it by.

    python -m spansh_delta.scores apply     write Find rows for the systems on the waiting list

Until December 2026 this module gave each system the galaxy update changed
its Ratings V4 scores and colony types, and built its Find row from them. Step
8 of the ratings rebuild ("Ratings rebuild — design", "Step 8, the last part")
retired the scores: the Find row is now written from the galaxy tables alone
(``spansh_delta.find_rows``), and no Ratings V4 table is read or written.
``apply`` runs that. It keeps this name because ``deploy/galaxy_update.py`` on
the Pi runs ``spansh_delta.scores apply`` after each update.

``check FILE``, which worked the scores out again from a Spansh file and
compared them with the stored ones, is retired with them: the stored scores
are no longer kept up to date, so it would report differences that mean
nothing.
"""

from __future__ import annotations

import argparse
from pathlib import Path
import sys
from typing import Sequence

from . import apply as galaxy
from . import find_rows

RETIRED = ("the score check is retired: since step 8 of the ratings rebuild (December 2026) "
           "the nightly work keeps no scores, so there are none to check")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m spansh_delta.scores",
        description="apply: write Find rows for the systems on the waiting list, from the galaxy "
                    "tables alone (python -m spansh_delta.find_rows apply). check: retired.")
    parser.add_argument("mode", choices=("check", "apply"))
    parser.add_argument("file", type=Path, nargs="?", default=None,
                        help="accepted, and ignored, so that older launchers still work")
    parser.add_argument("--limit", type=int, default=None, help="stop after this many systems")
    args = parser.parse_args(argv)
    if args.mode == "check":
        galaxy.say(f"REFUSED: {RETIRED}")
        return 2
    return find_rows.main(["apply"] + ([] if args.limit is None else ["--limit", str(args.limit)]))


if __name__ == "__main__":
    sys.exit(main())
