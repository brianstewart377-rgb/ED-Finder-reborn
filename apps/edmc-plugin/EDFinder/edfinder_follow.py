"""Reads the game's journal files as the game writes them, on a thread of its own,
and queues what is to be sent. It follows every file the game is writing, so that
two commanders at once on one PC are both sent, each as itself.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
import time
from collections import deque
from pathlib import Path
from typing import Callable, Optional

from edfinder_journal import EXPLORED, FID, KINDS, ExplorationFile, about_my_carrier, begun, from_a_beta, not_read, place_of, slim
from edfinder_sending import Sender

# How often the journal folder is looked at for new lines.
FOLLOW_EVERY_SECONDS = 2.0
# Journal files written to this recently when the plugin starts are read from
# their start (a game started before EDMC); older ones are left to "Send past
# journals". A file not written to for this long is looked at only every
# FOLLOW_IDLE_EVERY_SECONDS: a game left open overnight, or a PC that slept,
# writes to the same file when it wakes, and that must still be read.
FOLLOW_RECENT_SECONDS = 2 * 60 * 60
FOLLOW_IDLE_EVERY_SECONDS = 60.0
# So many of the newest, that is: the game goes on with none of the thousands before them.
NEWEST_FILES = 20
# When EDMC starts, so many of those that the game has done with are read for the planets in the window:
# what was sampled the evening before is not to be sampled again. Two commanders can have one each.
READ_FOR_PLANETS = 3
# And all that the game wrote in so long before: what they sampled this evening is counted from it (edfinder_way.py),
# however often the game was started in it.
READ_FOR_EVENING_SECONDS = 24 * 60 * 60
# The journal must say whose it is: every line is sent as somebody's.
# Said once for a journal of the game's beta, whatever its file is called.
BETA = "Not sending: this journal is from the game's beta"
NOBODY = "The game's journal does not say which commander is playing, so nothing is sent. Log out to the game's main menu and in again."
JOURNAL_FILE = re.compile(r"Journal\.[0-9T.\-]+\.log\Z")

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


def journal_files(folder: Path) -> list[Path]:
    """The game's journal files in a folder, oldest first."""
    if not folder.is_dir():
        return []
    return sorted((path for path in folder.iterdir() if JOURNAL_FILE.fullmatch(path.name)), key=lambda path: begun(path.name))


class Reader:
    """Reads one journal file's lines in order, knowing whose file it is (its
    Commander or LoadGame line) and where that commander last docked, and
    queues the events ED-Finder takes. ``live`` for a file the game is
    writing: only there does a jump say where the commander is now. ``wants``
    leaves out kinds of lines."""

    def __init__(self, sender: Sender, live: bool = False, wants: Callable[[str], bool] = lambda kind: True):
        self.sender = sender
        self.wants = wants
        self.live = live
        self.fid: Optional[str] = None
        self.docked: Optional[dict] = None
        # A line that is to be sent, of a file that has named nobody.
        self.nobodys = False
        # The game's beta, by what the file says of itself or by what EDMC says: nothing of it is queued.
        self.beta = False

    def entry(self, text: str) -> Optional[dict]:
        """One line of the file as the game means it, whose file it is by that, and whether it is of a beta."""
        try:
            entry = json.loads(text)
        except ValueError:
            return None
        if not isinstance(entry, dict):
            return None
        if entry.get("event") in ("Commander", "LoadGame") and isinstance(entry.get("FID"), str):
            self.fid = entry["FID"]
        self.beta = self.beta or from_a_beta(entry)
        return entry

    def line(self, text: str) -> bool:
        """One line of the file. True when an event was queued. Each line stands alone: one that
        cannot be read is left out, and the lines after it are read."""
        entry = None
        try:
            entry = self.entry(text)
            return entry is not None and not self.beta and self._take(entry)
        except Exception as failure:  # noqa: BLE001 - one line, whatever it is
            not_read(entry, failure)
            return False

    def _take(self, entry: dict) -> bool:
        kind = entry.get("event")
        self.nobodys = self.fid is None and (self.nobodys or kind in KINDS or kind in EXPLORED)
        queued = False
        wanted = kind in KINDS or (about_my_carrier(entry) and self.sender.telling_carrier())
        if wanted and self.wants(str(kind)) and self.fid and FID.fullmatch(self.fid):
            self.sender.add(self.fid, slim(entry), self.docked)
            queued = True
        if self.live and self.sender.carriers is not None:
            self.sender.carriers.line(entry)
        if self.live and self.sender.banks is not None:
            self.sender.banks.line(entry)
        if self.live and self.fid and FID.fullmatch(self.fid):
            if self.sender.mining is not None:
                self.sender.mining.line(self.fid, entry)
            place = place_of(entry)
            if place is not None:
                self.sender.arrived(self.fid, place)
            if self.sender.target is not None:
                self.sender.target.line(self.fid, entry, place)
            if self.sender.life is not None:
                self.sender.life.line(self.fid, entry)
        if self.live and self.fid is None and self.sender.mining is not None:
            self.sender.mining.nobodys(kind)
        if kind == "Docked":
            self.docked = slim(entry)
        elif kind == "Location":
            # The first line of a session that starts at a station says so, in place of a Docked line.
            self.docked = slim(entry) if entry.get("Docked") is True else None
        elif kind == "Undocked":
            self.docked = None
        return queued


class Followed:
    """How far one journal file has been read."""

    def __init__(self, sender: Sender, offset: int, changed_at: float, name: str):
        self.sender = sender
        self.reader = Reader(sender, live=True)
        self.exploration = ExplorationFile(name)
        self.offset = offset
        self.changed_at = changed_at
        # Not written to for a long while: looked at only now and then.
        self.done = False
        self.looked_at = 0.0
        # Whether the reader has read the file from its start, and so knows whose
        # it is and where he is docked.
        self.from_start = offset == 0
        # Whether that it names nobody was said of it, and whether it has named somebody since.
        self.said_nobody = self.named = False
        self.said_beta = False


def measure(path: Path) -> tuple[int, float]:
    """How long a journal file is and when it was last written to, asked of
    the open file and not of its name. While the game holds a journal open,
    Windows can go on answering a question about the name with the length the
    file had some time ago, so new lines would be seen late or not at all;
    asked of the open file it answers with what is there now. (EDMC reads the
    journal through an open file too.) Raises OSError when the file cannot be
    measured either way."""
    try:
        with path.open("rb") as handle:
            found = os.fstat(handle.fileno())
    except OSError:
        found = path.stat()
    return found.st_size, found.st_mtime


class Follower:
    """Follows every journal file the game is writing, as the game writes it.

    Each look (``look``) reads the new whole lines of each file written to
    lately; a line the game has not finished writing waits for the next look.
    Files already there when the plugin starts are read from their start if
    written to in the last ``FOLLOW_RECENT_SECONDS``, else left alone until the
    game writes to them, but for the newest few (``_planets_of``). A file not
    written to for that long is looked at only every ``FOLLOW_IDLE_EVERY_SECONDS``,
    and read again the moment it grows. A file's length is asked of the open file (``measure``)."""

    def __init__(self, folder: Callable[[], Optional[Path]], sender: Sender,
                 clock: Callable[[], float] = time.time):
        self.folder = folder
        self.sender = sender
        self.clock = clock
        self.started = clock()
        self.files: dict[str, Followed] = {}
        # What was last said: that a journal names nobody.
        self.said_nobody = False
        self.looked_back = False
        # What was there when EDMC started has been looked at.
        self.begun = False
        self.thread: Optional[threading.Thread] = None
        self.stopping = threading.Event()

    def look(self) -> int:
        """Read what is new; return how many events were queued."""
        now = self.clock()
        queued = 0
        folder = self.folder()
        if folder is None:
            return 0
        found = journal_files(folder)
        newest = len(found) - NEWEST_FILES
        if self.sender.mining is not None:
            if not self.begun:
                # What is in the hold may have been mined days ago. Before any line that is new.
                self.sender.mining.look_back(path for path in found if self._done_with(path))
            self.sender.mining.look()
        done_with: "deque[tuple[Path, float]]" = deque(maxlen=0 if self.begun else NEWEST_FILES)
        for number, path in enumerate(found):
            followed = self.files.get(path.name)
            if followed is not None and followed.done and (
                    number < newest or now - followed.looked_at < FOLLOW_IDLE_EVERY_SECONDS):
                continue
            try:
                size, changed_at = measure(path)
            except OSError:
                continue
            if followed is None:
                old = changed_at < self.started - FOLLOW_RECENT_SECONDS
                followed = Followed(self.sender, size if old else 0, changed_at, path.name)
                followed.done = old
                followed.looked_at = now
                self.files[path.name] = followed
                if old:
                    done_with.append((path, changed_at))
                    continue
            if followed.done:
                followed.looked_at = now
                if size == followed.offset:
                    continue
                # The game has come back to a file it had left alone for hours (a game
                # left open overnight, a PC that slept). It is read again from here on.
                followed.done = False
                if not followed.from_start:
                    # This plugin never read the file from its start, so it does not know
                    # whose it is or where he is docked: read it all (the site takes each
                    # event once).
                    followed.offset = 0
                    followed.reader = Reader(self.sender, live=True)
                    followed.exploration = ExplorationFile(path.name)
                    followed.from_start = True
            if size < followed.offset and not self._begins_anew(path, followed):
                continue
            if size > followed.offset:
                # A file already read up to here has grown since the last look,
                # whatever time the file itself gives: Windows can be as late with
                # a file's time as with its length. (A file read from its start
                # may have been written long ago, so there the file's time stands.)
                grew = followed.offset > 0
                self._planets_of(done_with)
                queued += self._read_new(path, followed)
                followed.changed_at = max(changed_at, now) if grew else changed_at
            elif now - followed.changed_at > FOLLOW_RECENT_SECONDS:
                followed.done = True
                followed.looked_at = now
            self._see_whose(followed)
        self._planets_of(done_with)
        self.begun = True
        if queued:
            self.sender.wake.set()
        return queued

    def _done_with(self, path: Path) -> bool:
        """Not written to of late when EDMC was started: as ``look`` has it."""
        try:
            return measure(path)[1] < self.started - FOLLOW_RECENT_SECONDS
        except OSError:
            return False

    def _planets_of(self, files: "deque[tuple[Path, float]]") -> None:
        """What was scanned and sampled in the newest of these, each with when it was written last, the oldest first: for the
        planets in the window (edfinder_life.py) and what was sampled this evening, and for nothing else. No line of
        them is sent, or counted as new."""
        while files:
            path, changed_at = files.popleft()
            if len(files) >= READ_FOR_PLANETS and changed_at < self.started - READ_FOR_EVENING_SECONDS:
                continue
            if self.sender.life is None:
                continue
            try:
                data = path.read_bytes()
            except OSError as failure:
                logger.info("ED-Finder: could not read %s: %s", path.name, failure)
                continue
            reader = Reader(self.sender)
            for line in data.decode("utf-8", errors="replace").splitlines():
                entry = None
                try:
                    entry = reader.entry(line)
                    if entry is not None and not reader.beta and reader.fid and FID.fullmatch(reader.fid):
                        self.sender.life.before(reader.fid, entry)
                except Exception as failure:  # noqa: BLE001 - one line, whatever it is
                    not_read(entry, failure)

    def _begins_anew(self, path: Path, followed: Followed) -> bool:
        """The file is shorter than what was read of it. In the middle of a session the game can
        write its journal anew under the same name, with a first line that names no commander:
        it is still whoever it was, docked where they were. False when it cannot be seen."""
        try:
            with path.open("rb") as handle:
                if os.fstat(handle.fileno()).st_size >= followed.offset:
                    return False
        except OSError:
            return False
        before, exploration = followed.reader, ExplorationFile(path.name)
        exploration.carry_on(followed.exploration)
        followed.reader, followed.exploration = Reader(self.sender, live=True), exploration
        followed.reader.fid, followed.reader.docked = before.fid, before.docked
        followed.reader.beta = before.beta
        followed.offset, followed.from_start = 0, True
        if self.sender.kept is not None:
            self.sender.kept.begun_anew(path.name)
        logger.warning("ED-Finder: %s was begun anew by the game, and is read from its start", path.name)
        self.sender.tell("The game began its journal anew at %s. Nothing sent before is lost" % time.strftime("%H:%M"))
        return True

    def _see_whose(self, followed: Followed) -> None:
        """Said once for a file, until it names somebody, or another one does after it: when the
        game is started again it begins a new one."""
        if (followed.reader.beta or followed.exploration.beta) and not followed.said_beta:
            followed.said_beta = True
            self.sender.tell(BETA)
        if followed.reader.nobodys and not followed.said_nobody:
            followed.said_nobody, followed.named = True, False
            self.said_nobody = True
            if self.sender.unread is not None:
                self.sender.unread.say("nobody", NOBODY)
            self.sender.tell("Not sending: the journal names no commander")
        elif followed.reader.fid is not None and not followed.named:
            followed.said_nobody, followed.named = False, True
            # It may have been said before EDMC was started, and is kept until it is read.
            if self.sender.unread is not None:
                self.sender.unread.take_back("nobody")
            if self.said_nobody:
                self.said_nobody = False
                self.sender.tell("Sending again: the journal names the commander")

    def edmc_says_beta(self, fid: str) -> None:
        """EDMC says that the line it has just handed over is of the game's beta. That is of the newest
        journal of this commander: nothing more of that file is queued, whatever it says of itself.
        Called on EDMC's thread; it sets two marks and touches nothing else."""
        theirs = [(begun(name), followed) for name, followed in list(self.files.items())
                  if followed.reader.fid == fid and not followed.done]
        if theirs:
            newest = max(theirs, key=lambda one: one[0])[1]
            newest.reader.beta = newest.exploration.beta = True

    @staticmethod
    def _read_new(path: Path, followed: Followed) -> int:
        try:
            with path.open("rb") as handle:
                handle.seek(followed.offset)
                data = handle.read()
        except OSError as failure:
            logger.info("ED-Finder: could not read %s: %s", path.name, failure)
            return 0
        end = data.rfind(b"\n")
        if end < 0:
            return 0
        followed.offset += end + 1
        # Read whatever the member has chosen, so that the file's fingerprint is
        # right if they choose it later; the sender takes it only if they have.
        explored = followed.exploration.read(data[:end + 1])
        if explored or followed.exploration.over:
            followed.sender.add_exploration(explored, hurry=followed.exploration.over)
        text = data[:end].decode("utf-8", errors="replace")
        return sum(1 for line in text.splitlines() if line.strip() and followed.reader.line(line))

    def look_back(self) -> None:
        """Once the member has said yes to codex entries: those of what was sent without them."""
        kept, explore = self.sender.kept, self.sender.explore
        if self.looked_back or kept is None or explore is None or not explore.codex():
            return
        from edfinder_missed import CODEX_OF_BEFORE
        folder = self.folder()
        if folder is None:
            return
        self.looked_back = True
        lines = kept.look_for_codex(folder, self.clock())
        if lines:
            self.sender.add_exploration(lines, hurry=True)
            self.sender.tell("Sending %s: %s line%s" % (CODEX_OF_BEFORE, "{:,}".format(len(lines)), "" if len(lines) == 1 else "s"))

    def start(self) -> None:
        self.thread = threading.Thread(target=self.run, name="ED-Finder journals", daemon=True)
        self.thread.start()

    def stop(self) -> None:
        self.stopping.set()

    def run(self) -> None:
        while not self.stopping.wait(FOLLOW_EVERY_SECONDS):
            try:
                self.look_back()
                self.look()
            except Exception as failure:  # noqa: BLE001 - keep following whatever one look meets
                logger.warning("ED-Finder: reading the journals failed: %s", failure)
