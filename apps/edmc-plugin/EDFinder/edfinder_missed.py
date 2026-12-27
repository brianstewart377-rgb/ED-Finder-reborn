"""What was flown while EDMC was closed: how much of each journal file ED-Finder has
taken, and the rest of it, sent at the next start of EDMC, days later too.

Only exploration, and only for a member who has chosen to send it: from the moment
they ticked the box, and at most ``DAYS`` back. What is older goes by "Send past
journals" alone. Nothing of another kind is sent than as you play.

Plugins before 0.17.0 sent no codex entries, and this one holds them back until the member
has said yes to them. Once they have, those of files that ED-Finder has taken since the box was
ticked are looked for, and counted as missed until they are there (``look_for_codex``).

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import json
import logging
import os
import threading
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any, Callable, Iterable, Optional

from edfinder_choices import LEFT_OUT, TAKEN_SETTING, Unread, utc
from edfinder_journal import CODEX, Exploration, ExplorationFile, begun

if TYPE_CHECKING:
    from edfinder_sending import Sender

DAYS = 60
# EDMC starts first, and Haul's lines of now go before any of this.
BEGIN_AFTER_SECONDS = 20.0
# The next file is read once no more than this many lines wait.
ROOM = 500
# A file that was refused at so many starts of EDMC is left out, and said.
TRIES = 3
# Files that were taken whole and not written to for so long are one line in the settings.
SETTLED_SECONDS = 2 * 24 * 60 * 60
EVERY_SECONDS = 5.0
CODEX_OF_BEFORE = "the codex entries of flights sent before"
# After each file, so that EDMC's window does not wait for this.
PAUSE_SECONDS = 0.2

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


class Taken:
    """How much of each file ED-Finder has, as EDMC keeps it on this PC: up to where, and
    the parts before that which it refused or which never went. It begins when the box is
    ticked and is thrown away when it is unticked (ExploreChoice.choose), so what is flown
    while the box is empty is never sent by itself. If it is lost no harm is done: ED-Finder
    counts a line that comes twice once."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config
        self.lock = threading.Lock()
        # Refused since EDMC was started: that counts as one try.
        self.tried: "set[str]" = set()

    def _held(self) -> dict:
        try:
            held = json.loads(self.config().get_str(TAKEN_SETTING) or "{}")
        except ValueError:
            held = {}
        return held if isinstance(held, dict) and isinstance(held.get("since"), str) else {}

    def _keep(self, held: dict) -> None:
        self.config().set(TAKEN_SETTING, json.dumps(held, separators=(",", ":")))

    def begin(self, now: float) -> None:
        """For a box that was ticked before the plugin remembered: from now on. When it was
        ticked is not known, and its words sent nothing older by themselves."""
        with self.lock:
            if not self._held():
                self._keep({"since": utc(now)})

    def another_place(self) -> None:
        """Another key or address: what the last one took says nothing of this one."""
        with self.lock:
            held = self._held()
            if held:
                self._keep({name: held[name] for name in ("since", "codex") if name in held})

    def begun_anew(self, name: str) -> None:
        """The game has written another file in the place of that one: nothing of it was taken yet."""
        with self.lock:
            held = self._held()
            if held.get("files", {}).pop(name, None) is not None:
                self._keep(held)

    def since(self) -> Optional[str]:
        return self._held().get("since")

    @staticmethod
    def _wants(one: Exploration, entry: "Optional[dict]") -> bool:
        return entry is None or one.end > entry["to"] or any(
            start <= one.start < end for start, end in entry.get("missed", ()))

    def wanted(self, lines: "list[Exploration]") -> "list[Exploration]":
        """Those of these lines that ED-Finder has not taken."""
        files = self._held().get("files", {})
        return [one for one in lines if self._wants(one, files.get(one.file.name))]

    def _change(self, lines: "Iterable[Exploration]", change: Callable[[str, dict, int, int], None]) -> None:
        with self.lock:
            held = self._held()
            if not held:
                return  # the box is empty by now
            files, through = held.setdefault("files", {}), held.get("through", "")
            parts: "dict[str, list[int]]" = {}
            for one in lines:
                # Of what is never looked for again (a member's whole past) nothing is kept.
                known = one.file.name in files or begun(one.file.name) > begun(through)
                if one.event["event_timestamp"] >= held["since"] and known and not one.file.replaced:
                    part = parts.setdefault(one.file.name, [one.start, one.end])
                    part[0], part[1] = min(part[0], one.start), max(part[1], one.end)
            if not parts:
                return
            for name, (start, end) in parts.items():
                entry = files.setdefault(name, {"to": 0})
                change(name, entry, start, end)
                entry["to"] = max(entry["to"], end)
                if not entry.get("missed"):
                    entry.pop("missed", None)
                    entry.pop("tries", None)
            self._keep(held)

    def took(self, lines: "Iterable[Exploration]") -> None:
        """They are there. Of a part that was missed, what comes before them and after them is left."""
        def change(name: str, entry: dict, start: int, end: int) -> None:
            left = []
            for first, last in entry.get("missed", ()):
                before, after = [first, min(start, last)], [max(end, first), last]
                left += [part for part in (before, after) if part[0] < part[1]]
            entry["missed"] = left
        self._change(lines, change)

    def missed(self, lines: "Iterable[Exploration]", refused: bool = False) -> None:
        """They did not get there, and are not sent again before the next start of EDMC."""
        def change(name: str, entry: dict, start: int, end: int) -> None:
            parts = sorted([*entry.get("missed", ()), [start, end]])
            joined = [parts[0]]
            for first, last in parts[1:]:
                if first <= joined[-1][1]:
                    joined[-1][1] = max(joined[-1][1], last)
                else:
                    joined.append([first, last])
            entry["missed"] = joined
            if refused and name not in self.tried:
                self.tried.add(name)
                entry["tries"] = entry.get("tries", 0) + 1
        self._change(lines, change)

    # -- at a start of EDMC

    def look_for_codex(self, folder: Path, now: float) -> "list[Exploration]":
        """Once on each PC, when the member has said yes to them: the codex entries in what was
        taken without them. Written down as missed, so that they go at a later start of EDMC
        if they do not get there now."""
        from edfinder_follow import journal_files
        held = self._held()
        if not held or held.get("codex"):
            return []
        oldest, found = max(utc(now - DAYS * 24 * 60 * 60), held["since"]), {}
        for path in journal_files(folder):
            try:
                if utc(path.stat().st_mtime) < oldest:
                    continue
                data = path.read_bytes()
            except OSError as failure:
                logger.info("ED-Finder: could not read %s: %s", path.name, failure)
                continue
            if b'"%s"' % CODEX.encode() in data:
                lines = [one for one in ExplorationFile(path.name).read_all(data) if one.event["event_type"] == CODEX
                         and one.event["event_timestamp"] >= held["since"]]
                if lines:
                    found[path.name] = (lines, len(data))
        with self.lock:
            held = self._held()
            if not held:
                return []  # the box is empty by now
            files, through, missed = held.setdefault("files", {}), held.get("through", ""), []
            for name, (lines, size) in found.items():
                if name not in files:
                    if begun(name) > begun(through):
                        continue  # nothing of it was taken: all of it goes
                    files[name] = {"to": size}
                entry = files[name]
                parts = [one for one in lines if one.end <= entry["to"]]
                if parts:
                    entry["missed"] = sorted([*entry.get("missed", ()), *([one.start, one.end] for one in parts)])
                    missed += parts
            held["codex"] = True
            self._keep(held)
            return missed

    def to_read(self, files: "list[tuple[str, int, float]]", now: float) -> "list[str]":
        """Which of these files (name, size, when written to last) hold something that may
        not be there. Those done with are forgotten, but for the name of the last."""
        with self.lock:
            held = self._held()
            if not held:
                return []
            known, through = held.get("files", {}), held.get("through", "")
            oldest = max(utc(now - DAYS * 24 * 60 * 60), held["since"])
            in_order = sorted(files, key=lambda file: begun(file[0]))

            def done(name: str, size: int, at: float) -> bool:
                entry = known.get(name)
                return utc(at) < oldest or (entry is None and begun(name) <= begun(through)) or (
                    entry is not None and size <= entry["to"] and not entry.get("missed"))
            out = [name for name, size, at in in_order if not done(name, size, at)]
            for name, size, at in in_order:
                if begun(name) > begun(through):
                    if not done(name, size, at) or now - at < SETTLED_SECONDS:
                        break
                    through = name
            held["through"] = through
            held["files"] = {name: entry for name, entry in known.items()
                             if begun(name) > begun(through) or name in out}
            self._keep(held)
            return out

    def left_in(self, name: str, lines: "list[Exploration]", size: int) -> "tuple[list[Exploration], int]":
        """Of a file read whole: what of it is to be sent, and how many of its lines are
        given up. A file with nothing left in it is not read again."""
        with self.lock:
            held = self._held()
            if not held:
                return [], 0
            entry = held.get("files", {}).get(name)
            left = [one for one in lines if one.event["event_timestamp"] >= held["since"] and self._wants(one, entry)]
            given_up = 0
            if entry is not None and entry.get("tries", 0) >= TRIES:
                refused = [one for one in left if one.end <= entry["to"]]
                given_up, left = len(refused), [one for one in left if one.end > entry["to"]]
            if not left:
                held.setdefault("files", {})[name] = {"to": size}
                self._keep(held)
            elif given_up:
                held["files"][name] = {"to": entry["to"]}
                self._keep(held)
            if left and left[-1] is lines[-1]:
                # Once that is there, all of the file is.
                left[-1].end = size
            return left, given_up


def send_the_missed(folder: Path, sender: "Sender", taken: Taken, started: float, recent: float,
                    tell: Callable[[str], None], unread: Optional[Unread] = None) -> int:
    """Queue what of the files in the folder ED-Finder has not taken, the oldest first and
    one file at a time. Those written to within ``recent`` seconds of the start are read as
    the game writes them (edfinder_follow.py). How many lines that was."""
    from edfinder_follow import JOURNAL_FILE
    if not sender.exploring() or not folder.is_dir():
        return 0
    # One listing, and no file opened that has nothing to send, however many there are.
    files = []
    with os.scandir(folder) as found:
        for one in found:
            if JOURNAL_FILE.fullmatch(one.name):
                size, at = one.stat().st_size, one.stat().st_mtime
                if at < started - recent:
                    files.append((one.name, size, at))
    count, others = 0, 0
    for name in taken.to_read(files, started):
        while len(sender.explored) > ROOM and sender.exploring():
            if sender.stopping.wait(EVERY_SECONDS):
                return count
        if sender.stopping.is_set() or not sender.exploring():
            return count
        try:
            data = (folder / name).read_bytes()
        except OSError as failure:
            logger.info("ED-Finder: could not read %s: %s", name, failure)
            continue
        lines, given_up = taken.left_in(name, sender.agreed(ExplorationFile(name).read_all(data)), len(data))
        if given_up and unread is not None:
            unread.say("left out", LEFT_OUT % (given_up, name))
            tell("Some of your exploration is left out: see below")
        if lines:
            sender.add_exploration(lines, hurry=True)
            count += len(lines)
            others += sum(one.event["event_type"] != CODEX for one in lines)
        sender.stopping.wait(PAUSE_SECONDS)
    if count:
        tell("Sending %s: %s line%s" % (
            "what you flew while EDMC was closed" if others else CODEX_OF_BEFORE, "{:,}".format(count), "" if count == 1 else "s"))
    return count


class Missed:
    """Does that once, on a thread of its own, some time after EDMC has started."""

    def __init__(self, folder: Callable[[], Optional[Path]], sender: "Sender", taken: Taken, recent: float,
                 tell: Callable[[str], None], unread: Optional[Unread] = None, clock: Callable[[], float] = time.time):
        self.folder, self.sender, self.taken, self.recent = folder, sender, taken, recent
        self.tell, self.unread, self.started = tell, unread, clock()

    def start(self) -> None:
        threading.Thread(target=self.run, name="ED-Finder missed exploration", daemon=True).start()

    def run(self) -> None:
        if self.sender.stopping.wait(BEGIN_AFTER_SECONDS):
            return
        try:
            folder = self.folder()
            if folder is not None:
                send_the_missed(folder, self.sender, self.taken, self.started, self.recent, self.tell, self.unread)
        except Exception:  # noqa: BLE001 - the plugin goes on without it
            logger.exception("ED-Finder: could not look for what was flown while EDMC was closed")
