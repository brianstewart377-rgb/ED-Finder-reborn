"""Send past journals: what is on this PC already, read when the member asks for
it, the newest first, on a thread that ends when it is done.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Callable, Optional

from edfinder_follow import Reader, journal_files
from edfinder_journal import ExplorationFile, begun
from edfinder_sending import BOX_EMPTY, NOT_YET, QUEUE_MAX, Sender

# The past-journals thread waits while this many events are queued, so that the
# oldest are not pushed out of the queue before they are sent.
PAST_JOURNALS_ROOM = QUEUE_MAX // 2
# Past journals go newest first, so that the last days are there soon. So many
# files at a time, each lot in its own order: the lines of many go in one batch.
PAST_FILES_TOGETHER = 20
# The site puts these on top of what it has, so one that comes after a newer one
# would be lost. They go last, the oldest first, with the lines that say where the
# ship was.
IN_ORDER = frozenset({"CargoTransfer", "ColonisationSystemClaimRelease"})
SENT_IN_ORDER = IN_ORDER | {"Docked", "Location", "LoadGame"}

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


def newest_first(files: list[Path]) -> list[Path]:
    """The files in lots, the newest lot first, each lot in its own order."""
    lots = [files[max(0, end - PAST_FILES_TOGETHER):end] for end in range(len(files), 0, -PAST_FILES_TOGETHER)]
    return [path for lot in lots for path in lot]


def queue_past_journals(folder: Path, sender: Sender, tell: Callable[[str], None]) -> int:
    """Queue the events ED-Finder takes from every journal file in the folder,
    each with the commander and docking of its own file, and then the
    exploration in them. The newest go first. Returns how many events."""
    sender.past_begins()
    try:
        files = journal_files(folder)
        in_order: list[Path] = []
        count = _queue_files(newest_first(files), sender, tell, lambda kind: kind not in IN_ORDER, in_order)
        count += _queue_files(sorted(in_order, key=lambda path: begun(path.name)), sender, None, lambda kind: kind in SENT_IN_ORDER)
        tell("Past journals queued: %s events from %d files" % ("{:,}".format(count), len(files)))
        sender.wake.set()
        queue_past_exploration(files, sender, tell)
        if sender.mined is not None and sender.mining is not None:
            sales = sender.mined.read_past(files, sender.mining)
            if sales:
                tell("Past mining sales queued: %s" % "{:,}".format(sales))
        return count
    finally:
        sender.past_is_read()


def _queue_files(files: list[Path], sender: Sender, tell: Optional[Callable[[str], None]],
                 wants: Callable[[str], bool], in_order: Optional[list[Path]] = None) -> int:
    """Queue these files' events of the kinds that ``wants`` says. The files
    that hold any of IN_ORDER are added to ``in_order``."""
    count = 0
    for number, path in enumerate(files, start=1):
        sender.wait_for_room(PAST_JOURNALS_ROOM)
        reader = Reader(sender, wants=wants)
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError as failure:
            logger.info("ED-Finder: could not read %s: %s", path.name, failure)
            continue
        count += sum(1 for line in text.splitlines() if reader.line(line))
        if in_order is not None and any('"%s"' % kind in text for kind in IN_ORDER):
            in_order.append(path)
        if tell is not None and number % 20 == 0:
            tell("Reading past journals: %d of %d files" % (number, len(files)))
    return count


def queue_past_exploration(files: list[Path], sender: Sender, tell: Callable[[str], None]) -> int:
    """Queue the exploration in these journal files, if the member has chosen to
    send it, the newest first. After Haul's events, and stopped by nothing of
    theirs. Returns how many lines."""
    count = 0
    # Why it does not go, until all of it is read.
    sender.past_left = BOX_EMPTY if sender.explore is not None else None
    if not sender.exploring():
        return count
    for number, path in enumerate(reversed(files), start=1):
        while len(sender.explored) > PAST_JOURNALS_ROOM and sender.exploring():
            if sender.explore_no_address:
                # It may be hours before it can: nothing is left waiting for that.
                sender.past_left = NOT_YET
                tell("This ED-Finder cannot take your exploration yet: press Send past journals again later")
                return count
            if sender.stopping.wait(1.0):
                return count
        if not sender.exploring():
            return count
        try:
            data = path.read_bytes()
        except OSError as failure:
            logger.info("ED-Finder: could not read %s: %s", path.name, failure)
            continue
        lines = ExplorationFile(path.name).read_all(data)
        # All of it, also what was taken before: that is what the button is for.
        sender.add_exploration(lines, hurry=True, again=True)
        count += len(lines)
        if number % 20 == 0:
            tell("Reading past exploration: %d of %d files" % (number, len(files)))
    sender.past_left = None
    tell("Past exploration queued: %s lines" % "{:,}".format(count))
    return count
