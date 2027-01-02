"""The queue, and sending what waits in it to ED-Finder: Haul's lines, where each
commander is, and exploration, on one thread and with the member's key.

The queue is in memory, and gone when EDMC is closed. What the game wrote lately is
read again when EDMC starts (edfinder_follow.py), and the rest by "Send past
journals" (edfinder_past.py); exploration that ED-Finder has not taken is read again at
the next start, however late that is (edfinder_missed.py).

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
from itertools import islice
from typing import TYPE_CHECKING, Any, Callable, Optional

from edfinder_choices import (
    AGAIN_AT_START, AGAIN_BY_BUTTON, PAST_NOT_SENT, REFUSED_BATCH, CarrierChoice, ExploreChoice, PlaceChoice, Unread)
from edfinder_journal import BOOSTED, CAPI_CARRIER, CARRIER_WHERE, CODEX, DEATHS, EXPLORATION_READER, OFF_THE_SHIP, STATISTICS, Exploration, Place

if TYPE_CHECKING:
    from edfinder_bank import Banks
    from edfinder_carriers import Carriers
    from edfinder_life import Life
    from edfinder_mined import MinedSales
    from edfinder_missed import Taken
    from edfinder_target import NextTarget

VERSION = "0.27.0"
_VERSION = re.compile(r"[0-9]{1,4}(\.[0-9]{1,4}){2}\Z")
ADDRESS = "/api/v1/plugin/events"
PLACE_ADDRESS = "/api/v1/plugin/position"
FORGET_ADDRESS = PLACE_ADDRESS + "/forget"
JOURNAL_ADDRESS = "/api/v1/plugin/journal"
# Exploration goes in batches, not line by line: at most this often while you
# play, sooner when this many lines are waiting, and at once when the game closes, or
# when samples or scans were sold or the commander has died.
EXPLORE_EVERY_SECONDS = 120.0
EXPLORE_MANY = 200
# The time between two batches when there are more waiting (past journals).
EXPLORE_PAUSE_SECONDS = 2.0
EXPLORE_FILES_MAX = 50
BATCH_MAX = 500
# The web server in front of ED-Finder takes at most 1 MB a request, and 500
# construction-site lists come to about 1.4 MB, so a batch is also cut at
# this many bytes of events.
BATCH_BYTES = 400_000
SEND_EVERY_SECONDS = 5.0
QUEUE_MAX = 20_000
# Never longer than two minutes: a new build of ED-Finder takes about as long.
RETRY_SECONDS = (5, 15, 60, 120)
# The statuses after which a batch is kept and sent again: the site or the
# connection to it is not ready (a Cloudflare tunnel with the Pi down answers
# 530, a busy server 429 or 503), never a refusal of the batch itself.
RETRY_STATUSES = frozenset({408, 425, 429})
# When the site says how long to wait before trying again (a Retry-After
# header, in seconds), it is waited at least that long, but never longer than
# this: a mistaken or hostile figure must not stop the sending for a day.
RETRY_AFTER_MAX_SECONDS = 15 * 60
# An ED-Finder from before the plugin could say which system you are in has no
# such address: it is asked again after this long.
NO_SUCH_ADDRESS_SECONDS = 60 * 60
# What the window says while events wait and none can be sent.
NO_KEY = "Not sending: paste your key in Settings and press Save"
NOT_HTTPS = ("Not sending: ED-Finder's address must start with https://. "
             "Check it in Settings and press Save")
KEY_REFUSED = "Not sending: ED-Finder did not accept the key. Check it in Settings and press Save"

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


def newer(said: Any) -> Optional[str]:
    """The version of the plugin that ED-Finder says it gives out, when that is newer
    than this one. By their numbers alone: one it does not say, one that is no
    version, the same and an older one are all nothing to tell."""
    if not isinstance(said, str) or not _VERSION.match(said):
        return None
    theirs, ours = ([int(part) for part in one.split(".")] for one in (said, VERSION))
    return said if theirs > ours else None


def safe_address(site: str) -> bool:
    """Whether the key may be sent to this address. The key goes with every
    batch, so the address must be an https one: over plain http anybody on the
    way could read the key and send events as the member. A site on this same
    PC (localhost), as a developer runs one, is let through."""
    from urllib.parse import urlsplit

    try:
        parts = urlsplit(site.strip())
        host = (parts.hostname or "").lower()
    except ValueError:
        return False
    if not host:
        return False
    if parts.scheme.lower() == "https":
        return True
    local = host in ("localhost", "127.0.0.1", "::1") or host.endswith(".localhost")
    return parts.scheme.lower() == "http" and local


def asked_to_wait(value: Any) -> Optional[int]:
    """The seconds a Retry-After header asks for, when it is a whole number
    of seconds (its other form, a date, is not read); else None."""
    text = str(value).strip() if value is not None else ""
    if not text.isdigit() or len(text) > 9:
        return None
    return int(text)


class ExplorationBatch:
    """The first lines waiting: one commander's, from at most
    ``EXPLORE_FILES_MAX`` files, ``BATCH_MAX`` lines and about ``BATCH_BYTES``."""

    def __init__(self, waiting: "list[Exploration]"):
        self.fid = str(waiting[0].file.fid)
        self.events: list[dict] = []
        self.lines: "list[Exploration]" = []
        # The last line of each file, whose fingerprint covers those before it.
        self.files: dict[str, Exploration] = {}
        size = 0
        for one in waiting[:BATCH_MAX]:
            weight = len(json.dumps(one.event, separators=(",", ":"))) + 1
            known = self.files.get(one.file.name)
            if (one.file.fid != self.fid or (self.events and size + weight > BATCH_BYTES)
                    or (known is None and len(self.files) >= EXPLORE_FILES_MAX)
                    # A file read again from its start is not the same reading.
                    or (known is not None and known.file is not one.file)):
                break
            self.files[one.file.name] = one
            self.lines.append(one)
            self.events.append(one.event)
            size += weight

    def body(self) -> dict:
        files = []
        for one in self.files.values():
            manifest = dict(one.manifest)
            if one.file.told and one.file.told != manifest["content_sha256"]:
                manifest["grew_from"] = one.file.told
            files.append(manifest)
        return {"fid": self.fid, "plugin_version": VERSION, "reader": EXPLORATION_READER,
                "files": files, "events": self.events}

    def taken(self) -> None:
        for one in self.files.values():
            one.file.told = one.manifest["content_sha256"]


class Batch:
    """Up to ``BATCH_MAX`` events of one commander, with the last station they
    docked at before the first of them."""

    def __init__(self, fid: str, docked: Optional[dict]):
        self.fid = fid
        self.docked = docked
        self.events: list[dict] = []
        self.last = 0
        # Whether ``docked`` is that of a journal line. Frontier's list of the
        # carrier's goods is not one: it is made by EDMC's hook, which cannot say
        # where the ship is docked.
        self.placed = False
        # The time of its last journal line.
        self.until = ""

    def body(self) -> dict:
        body = {"fid": self.fid, "plugin_version": VERSION, "events": self.events}
        if self.docked is not None:
            body["docked"] = self.docked
        return body


def batches(items: list[tuple[int, str, dict, Optional[dict]]]) -> list[Batch]:
    """Group queued (number, fid, event, docked-before) items into batches, in
    order, one commander, at most ``BATCH_MAX`` events and about
    ``BATCH_BYTES`` bytes of events each. The site takes a batch by its lines'
    times, so where they go back in time (past journals) another one starts:
    ``docked`` is true only of what comes after it."""
    out: list[Batch] = []
    size = 0
    for number, fid, event, docked in items:
        weight = len(json.dumps(event, separators=(",", ":"))) + 1
        from_journal = event.get("event") != CAPI_CARRIER
        at = str(event.get("timestamp") or "")
        if (not out or out[-1].fid != fid or len(out[-1].events) >= BATCH_MAX
                or (out[-1].events and (size + weight > BATCH_BYTES or (from_journal and at < out[-1].until)))):
            out.append(Batch(fid, docked))
            out[-1].placed = from_journal
            size = 0
        elif from_journal and not out[-1].placed:
            # The batch began with the carrier's list; where the ship was docked
            # before its first journal line is what the site needs.
            out[-1].docked = docked
            out[-1].placed = True
        out[-1].events.append(event)
        out[-1].last = number
        if from_journal:
            out[-1].until = at
        size += weight
    return out


# Why past exploration was not sent, as "Send past journals" ends.
BOX_EMPTY = "Your exploration was not sent"
NOT_YET = "Your exploration was not sent: this ED-Finder cannot take it yet"
NOT_LINKED = "one commander is not linked to your ED-Finder account"


class Sender:
    """Sends queued events to ED-Finder on its own thread.

    ``post(url, body, key)`` returns the HTTP status (and raises on a network
    failure); for a 200 it may return ``(200, receipt)`` instead, the receipt
    being the site's JSON answer, which says how many events it refused.
    ``tell(text)`` reports a status line to the window. Both are given in, so
    the sending can be tested without EDMC or the network.

    It also says which system each commander is in, on the same thread with the
    same key, but only while ``choice`` says so; with no ``choice`` it never
    does. Only the newest system of each commander waits to be sent, since the
    site keeps no other, so these never fill the queue or hold up its events.

    Exploration goes the same way, only while ``explore`` says so; with no
    ``explore`` it never does. It has a queue of its own, one batch a round,
    so that a member's whole past never holds up Haul's events.

    Where the member's carrier is goes with Haul's events, but only while
    ``carrier`` says so; with no ``carrier`` it never does.

    What the member must not miss goes to ``unread`` as well: the next status line
    takes the last one's place.
    """

    def __init__(self, post: Callable[[str, dict, str], Any], settings: Callable[[], tuple[str, str]],
                 tell: Callable[[str], None], choice: Optional[PlaceChoice] = None,
                 clock: Callable[[], float] = time.monotonic, explore: Optional[ExploreChoice] = None,
                 carrier: Optional[CarrierChoice] = None, unread: Optional[Unread] = None,
                 kept: "Optional[Taken]" = None):
        self.carrier = carrier
        self.unread = unread
        # What of the journals ED-Finder has taken, for the next start of EDMC.
        self.kept = kept
        self.post = post
        self.settings = settings
        self.tell = tell
        self.choice = choice
        self.clock = clock
        # Where each commander is, by Frontier ID, and the line's time that the
        # site has been told (or would not take).
        self.places: dict[str, Place] = {}
        self.places_told: dict[str, str] = {}
        self.place_failures = 0
        self.place_not_before = 0.0
        self.place_problem: Optional[str] = None
        self.explore = explore
        # What shows the next exobiology target, told each new line of the game.
        self.target: "Optional[NextTarget]" = None
        # And what shows the planets of the system they are in.
        self.life: "Optional[Life]" = None
        # And the clock of their carriers.
        self.carriers: "Optional[Carriers]" = None
        # And how long the bank of each lasts, for this PC alone.
        self.banks: "Optional[Banks]" = None
        # edfinder_mining.py's, told every line of the one who plays; and what of it is sent, where the member has chosen that.
        self.mining: Any = None
        self.mined: "Optional[MinedSales]" = None
        self.explored: "deque[Exploration]" = deque()
        # A batch on its way: sent again as it was until the site has answered.
        self.explore_batch: Optional[ExplorationBatch] = None
        self.explore_sent = 0
        self.explore_last: Optional[float] = None
        # Send what is waiting now: the game has closed, or it is of the past.
        self.explore_hurry = False
        self.explore_failures = 0
        self.explore_not_before = 0.0
        self.explore_problem: Optional[str] = None
        # How long the next round is waited for, unless something wakes it.
        self.pause = SEND_EVERY_SECONDS
        # An ED-Finder that has no address for exploration yet.
        self.explore_no_address = False
        self.items: deque = deque()
        self.numbered = 0
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.stopping = threading.Event()
        # Ends the wait after a failure: ED-Finder answers again, or the settings were saved.
        self.again = threading.Event()
        self.key_refused = False
        self.dropped = 0
        self.sent = 0
        self.refused = 0
        self.failures = 0
        # "Send past journals": whether they are being read, the last of what was
        # queued once they are, how many lines were new to the site, and what
        # it would not take.
        self.reading_past = False
        self.past_last: "Optional[tuple[int, Optional[Exploration]]]" = None
        self.past_new = 0
        self.past_refusal = ""
        self.past_left: Optional[str] = None
        # How many of a batch the site refused whole, since EDMC started.
        self.lost = {"events": 0, "lines of your exploration": 0}
        # Why nothing is being sent, as last said in the window.
        self.held: Optional[str] = None
        # When ED-Finder last took something from this PC, by the clock on the wall.
        self.taken_at: Optional[str] = None
        self.thread: Optional[threading.Thread] = None

    def stuck(self) -> int:
        """How many lines wait because they could not be sent; 0 while all goes as it should."""
        if self.held or self.key_refused or self.failures or self.explore_failures:
            return len(self.items) + len(self.explored) + self.mined_left()
        return self.mined_left() if self.mined is not None and self.mined.failures else 0

    def mined_left(self) -> int:
        return len(self.mined.waiting) if self.mined is not None else 0

    # Called from EDMC's main thread, or from the past-journals thread.
    def add(self, fid: str, event: dict, docked: Optional[dict]) -> None:
        with self.lock:
            if len(self.items) >= QUEUE_MAX:
                self.items.popleft()
                self.dropped += 1
                if self.dropped == 1 or self.dropped % 1000 == 0:
                    logger.warning("ED-Finder: %d events have been dropped, the oldest first, because "
                                   "too many were waiting to be sent", self.dropped)
            self.numbered += 1
            self.items.append((self.numbered, fid, event, docked))
            # Something else may have been said since: say it again.
            self.held = None

    def settings_changed(self) -> None:
        self.key_refused = False
        # A commander or key that was refused may be right now.
        self.places_told = {}
        self.exploring()
        self.telling_carrier()
        if self.mined is not None:
            self.mined.wanted()
        self.site_is_back()

    def site_is_back(self) -> None:
        """What waits after a failure goes now. From any thread, with no lock held."""
        self.failures = self.place_failures = self.explore_failures = 0
        self.place_not_before = self.explore_not_before = 0.0
        self.place_problem = self.explore_problem = None
        self.explore_no_address = False
        if self.mined is not None:
            self.mined.site_is_back()
        self.again.set()
        self.wake.set()

    def telling_carrier(self) -> bool:
        """Whether the member has chosen to tell where their carrier is. When
        not, what was waiting to say so is thrown away."""
        if self.carrier is not None and self.carrier.on():
            return True
        with self.lock:
            if any(item[2].get("event") in CARRIER_WHERE for item in self.items):
                self.items = deque(item for item in self.items if item[2].get("event") not in CARRIER_WHERE)
        return False

    def exploring(self) -> bool:
        """Whether the member has chosen to send their exploration. When not,
        what was waiting is thrown away: it must not go if the box is ticked
        again later."""
        if self.explore is not None and self.explore.on():
            return True
        with self.lock:
            self.explored.clear()
            self.explore_batch = None
            self.explore_hurry = False
        return False

    def agreed(self, lines: "list[Exploration]") -> "list[Exploration]":
        """Without the kinds that the member has not said yes to yet: those the box did not
        cover when they ticked it. And a jump without the note that it was boosted."""
        deaths = self.explore is not None and self.explore.deaths()
        codex = self.explore is not None and self.explore.codex()
        counts = self.explore is not None and self.explore.counts()
        if self.explore is None or not self.explore.boosts():
            for one in lines:
                one.event["payload"].pop(BOOSTED, None)
        return [one for one in lines if (deaths or one.event["event_type"] not in DEATHS)
                and (codex or one.event["event_type"] != CODEX) and (counts or one.event["event_type"] != STATISTICS)]

    # Called from the journals' thread, or from the past-journals thread.
    def add_exploration(self, lines: "list[Exploration]", hurry: bool = False, again: bool = False) -> None:
        """``again``: also those that ED-Finder has taken already."""
        if not self.exploring():
            return
        if self.kept is not None and not again:
            lines = self.kept.wanted(lines)
        lines = self.agreed(lines)
        pushed_out = []
        with self.lock:
            self.explored.extend(lines)
            while len(self.explored) > QUEUE_MAX:
                pushed_out.append(self.explored.popleft())
            hurry = hurry or any(one.event["event_type"] in OFF_THE_SHIP for one in lines)
            if hurry and self.explored:
                self.explore_hurry = True
        if pushed_out and self.kept is not None:
            self.kept.missed(pushed_out)
        if hurry:
            self.wake.set()

    # Called from the journals' thread.
    def arrived(self, fid: str, place: Place) -> None:
        """A commander is in a system. Kept on this PC; whether it is sent is
        the member's choice, asked when it would be."""
        known = self.places.get(fid)
        if known is None or known.at <= place.at:
            self.places[fid] = place
            self.wake.set()

    def wait_for_room(self, room: int) -> None:
        """Wait until at most ``room`` events are queued. For the thread that
        queues past journals, so that it does not push the oldest events out of
        a full queue before they are sent."""
        while len(self.items) > room and not self.stopping.wait(1.0):
            pass

    def past_begins(self) -> None:
        self.reading_past, self.past_last = True, None
        self.past_new, self.past_refusal, self.past_left = 0, "", None

    def past_is_read(self) -> None:
        """All of the past is queued. What is queued after this is new."""
        with self.lock:
            self.past_last = (self.numbered, self.explored[-1] if self.explored else None)
        self.reading_past = False
        self.wake.set()

    def past_is_sent(self) -> None:
        """Say so, once the last line of the past is on its way no more."""
        with self.lock:
            if self.past_last is None:
                return
            number, line = self.past_last
            if (self.items and self.items[0][0] <= number) or any(one is line for one in self.explored):
                return
            if self.mined is not None and self.mined.past:
                return
            self.past_last = None
        text = "Done: %s new line%s sent" % ("{:,}".format(self.past_new), "" if self.past_new == 1 else "s")
        left = self.past_left
        if self.explore is not None and not self.explore.on():
            left = BOX_EMPTY
        if left:
            text = "Done: %s. %s" % (
                "Haul has all of it already" if self.past_new == 0 and not self.past_refusal else text[len("Done: "):], left)
            if left == BOX_EMPTY and self.unread is not None:
                self.unread.say("past", PAST_NOT_SENT)
        elif self.past_new == 0:
            text = "Done: nothing new was sent" if self.past_refusal else "Done: ED-Finder has all of it already"
        if self.past_refusal:
            text += " · " + self.past_refusal
        self.tell(self.with_refused(text))

    def answered(self, batch: Any, receipt: Any, refused: int) -> int:
        """How many of the batch's lines were sent, for the window. How many of
        those were new to the site is added up too."""
        kept = receipt.get("kept") if isinstance(receipt, dict) else None
        sent = len(batch.events) - refused
        self.past_new += kept if isinstance(kept, int) and not isinstance(kept, bool) else sent
        return sent

    def start(self) -> None:
        self.thread = threading.Thread(target=self.run, name="ED-Finder sender", daemon=True)
        self.thread.start()

    def stop(self) -> None:
        self.stopping.set()
        self.again.set()
        self.wake.set()

    def run(self) -> None:
        while not self.stopping.is_set():
            self.wake.wait(self.pause)
            self.wake.clear()
            if not self.stopping.is_set():
                self.one_round()

    def one_round(self) -> None:
        """One round of sending. Whatever goes wrong in it is said and
        written to EDMC's log, and the next round tries again: the sending
        must never stop without a word."""
        self.pause = SEND_EVERY_SECONDS
        # Before anything is sent, so that a word that comes while it is on its way is not lost.
        self.again.clear()
        try:
            self.send_waiting()
            self.past_is_sent()
            left = self.exploration_wait()
            if left is not None:
                self.pause = min(SEND_EVERY_SECONDS, max(left, EXPLORE_PAUSE_SECONDS))
        except Exception as failure:  # noqa: BLE001 - see the docstring
            logger.exception("ED-Finder: sending failed")
            self.failures += 1
            self.held = None
            self.tell("Not sending: an error (%s), see EDMC's log; will try again" % type(failure).__name__)
            self.wait_before_retry()

    def send_waiting(self) -> None:
        """Send everything queued, batch by batch. Keeps a batch that could not
        be sent for the next try; drops one the site refused as malformed."""
        key, site = self.settings()
        with self.lock:
            waiting = list(self.items)
        if not waiting and not self.places_waiting() and not self.exploration_due() and not self.mined_due():
            return
        if not key or self.key_refused or not safe_address(site):
            # Kept until the key (or the address) is put right, and said, so
            # the window never looks as if all is well while nothing goes.
            reason = NO_KEY if not key else KEY_REFUSED if self.key_refused else NOT_HTTPS
            if reason != self.held:
                self.held = reason
                self.tell(reason)
            return
        self.held = None
        if self.send_events(waiting, key, site):
            self.send_places(key, site)
            self.send_exploration(key, site)
            if self.mined is not None:
                self.mined.send(self, key, site)

    def mined_due(self) -> bool:
        return self.mined is not None and self.mined.due(self.clock())

    def exploration_wait(self) -> Optional[float]:
        """The seconds until a batch of exploration is to go; None when there
        is none to send. However much waits, there is a pause between two."""
        if not self.explored or not self.exploring():
            return None
        at = self.explore_not_before
        if self.explore_last is not None:
            soon = self.explore_hurry or self.explore_batch is not None or len(self.explored) >= EXPLORE_MANY
            at = max(at, self.explore_last + (EXPLORE_PAUSE_SECONDS if soon else EXPLORE_EVERY_SECONDS))
        return max(0.0, at - self.clock())

    def exploration_due(self) -> bool:
        return self.exploration_wait() == 0

    def send_exploration(self, key: str, site: str) -> None:
        """Send one batch of exploration, if one is due."""
        if self.key_refused or self.stopping.is_set() or not self.exploration_due():
            return
        with self.lock:
            if self.explore_batch is None and self.explored:
                self.explore_batch = ExplorationBatch(list(islice(self.explored, BATCH_MAX)))
            batch = self.explore_batch
        if batch is None:
            return
        try:
            answer = self.post(site.rstrip("/") + JOURNAL_ADDRESS, batch.body(), key)
        except Exception as failure:  # noqa: BLE001 - any network failure means "try later"
            logger.info("ED-Finder: sending exploration failed: %s", failure)
            self.exploration_later("ED-Finder can't be reached; will try again")
            return
        status, receipt = answer if isinstance(answer, tuple) else (answer, None)
        if status == 401:
            self.key_refused = True
            self.tell("ED-Finder did not accept the key: check it in Settings")
            return
        if status in (404, 405):
            self.explore_no_address = True
            self.exploration_later("This ED-Finder cannot take your exploration yet", NO_SUCH_ADDRESS_SECONDS)
            return
        if status in RETRY_STATUSES or status >= 500:
            self.exploration_later("ED-Finder cannot take your exploration now; will try again",
                                   min(receipt, RETRY_AFTER_MAX_SECONDS) if isinstance(receipt, int) else 0)
            return
        self.explore_failures = 0
        self.explore_problem = None
        self.explore_no_address = False
        self.explore_last = self.clock()
        with self.lock:
            # Unless they were thrown away meanwhile, or pushed out by newer ones.
            gone = {id(event) for event in batch.events}
            while self.explored and id(self.explored[0].event) in gone:
                self.explored.popleft()
            self.explore_batch = None
            if not self.explored:
                self.explore_hurry = False
        if self.kept is not None:
            # Those of a commander who is not linked go no more either.
            if status in (200, 403):
                self.kept.took(batch.lines)
            else:
                self.kept.missed(batch.lines, refused=True)
        if status == 200:
            self.taken_at = time.strftime("%H:%M")
            batch.taken()
            refused = self.refused_in(batch, receipt)
            self.explore_sent += self.answered(batch, receipt, refused)
            self.refused += refused
            self.tell(self.with_refused(self.went()))
        elif status == 403:
            self.not_taken("This commander is not linked to your ED-Finder account", NOT_LINKED)
        else:
            self.lose("lines of your exploration", batch, status)
            self.not_taken("ED-Finder refused some of your exploration (%d)" % status)

    def exploration_later(self, problem: str, at_least: int = 0) -> None:
        self.explore_failures += 1
        delay = RETRY_SECONDS[min(self.explore_failures, len(RETRY_SECONDS)) - 1]
        self.explore_not_before = self.clock() + max(delay, at_least)
        # Said once, so that it does not hide what else is said.
        if problem != self.explore_problem:
            self.explore_problem = problem
            self.tell(problem)

    def places_waiting(self) -> bool:
        """Whether there is anything to tell the site, or to have it forget."""
        if self.choice is None or self.clock() < self.place_not_before:
            return False
        if not self.choice.on():
            return self.choice.must_forget()
        return any(self.places_told.get(fid) != place.at for fid, place in list(self.places.items()))

    def send_places(self, key: str, site: str) -> None:
        """Tell the site which system each commander is in, if the member has
        chosen that; if they have stopped, have it forget."""
        if self.choice is None or self.clock() < self.place_not_before:
            return
        for fid, place in list(self.places.items()):
            # Asked again before each: unticking the box stops the very next one.
            if self.stopping.is_set() or not self.choice.on():
                break
            if self.places_told.get(fid) == place.at:
                continue
            status = self.post_place(site.rstrip("/") + PLACE_ADDRESS,
                                     {"fid": fid, "system": place.system, "at": place.at}, key)
            if status is None:
                return
            self.places_told[fid] = place.at
            if status == 200:
                self.taken_at = time.strftime("%H:%M")
                self.tell(self.with_refused(self.went()))
            elif status == 403:
                self.tell("This commander is not linked to your ED-Finder account")
            else:
                self.tell("ED-Finder refused the system you are in (%d)" % status)
        if not self.choice.must_forget():
            return
        status = self.post_place(site.rstrip("/") + FORGET_ADDRESS, {}, key)
        if status == 200:
            self.choice.forgotten()
            self.places_told = {}
            self.tell("ED-Finder has forgotten which system you are in")
        elif status is not None:
            self.place_later("ED-Finder would not forget which system you are in (%d); will try again" % status)

    def post_place(self, url: str, body: dict, key: str) -> Optional[int]:
        """The site's answer, or None when it could not be had now: then this
        is left alone for a while, and events go on being sent meanwhile."""
        try:
            answer = self.post(url, body, key)
        except Exception as failure:  # noqa: BLE001 - any network failure means "try later"
            logger.info("ED-Finder: sending which system you are in failed: %s", failure)
            self.place_later("ED-Finder can't be reached; will try again")
            return None
        status, asked = answer if isinstance(answer, tuple) else (answer, None)
        if status == 401:
            self.key_refused = True
            self.tell("ED-Finder did not accept the key: check it in Settings")
            return None
        if status in (404, 405):
            self.place_later("This ED-Finder cannot be told which system you are in yet", NO_SUCH_ADDRESS_SECONDS)
            return None
        if status in RETRY_STATUSES or status >= 500:
            self.place_later("ED-Finder cannot take which system you are in yet; will try again",
                             min(asked, RETRY_AFTER_MAX_SECONDS) if isinstance(asked, int) else 0)
            return None
        self.place_failures = 0
        self.place_problem = None
        return status

    def place_later(self, problem: str, at_least: int = 0) -> None:
        self.place_failures += 1
        delay = RETRY_SECONDS[min(self.place_failures, len(RETRY_SECONDS)) - 1]
        self.place_not_before = self.clock() + max(delay, at_least)
        # Said once, so that it does not hide what else is said.
        if problem != self.place_problem:
            self.place_problem = problem
            self.tell(problem)

    def went(self) -> str:
        """What the window says when something was taken: "All sent 22:41" while every box is ticked and
        nothing waits, else "Sent 22:41"; and of past journals how much is still to go."""
        waiting = len(self.items) + len(self.explored) + self.mined_left()
        if waiting and (self.reading_past or self.past_last is not None):
            return "Sending past journals: %s line%s to go" % ("{:,}".format(waiting), "" if waiting == 1 else "s")
        everything = all(box is not None and box.on() for box in (self.choice, self.explore, self.carrier))
        return "%s %s" % ("All sent" if everything and not waiting else "Sent", time.strftime("%H:%M"))

    def with_refused(self, text: str) -> str:
        """With the running total of events the site refused, if any, added: the
        window keeps only the last line, and "send past journals" is many
        batches, so a note about one batch would be gone with the next."""
        return text + " · %d line%s refused, see EDMC's log" % (self.refused, "" if self.refused == 1 else "s") if self.refused else text

    def send_events(self, waiting: list, key: str, site: str) -> bool:
        """Send these events. False when the site could not take them now."""
        for batch in batches(waiting):
            try:
                answer = self.post(site.rstrip("/") + ADDRESS, batch.body(), key)
            except Exception as failure:  # noqa: BLE001 - any network failure means "try later"
                self.failures += 1
                self.tell("ED-Finder can't be reached; will try again")
                logger.info("ED-Finder: sending failed: %s", failure)
                self.wait_before_retry()
                return False
            status, receipt = answer if isinstance(answer, tuple) else (answer, None)
            if status in RETRY_STATUSES or status >= 500:
                self.failures += 1
                self.tell("ED-Finder is busy or not ready; will try again")
                # With such a status the second part is not a receipt but the
                # seconds the site asked to be left alone for, if it said.
                self.wait_before_retry(receipt if isinstance(receipt, int) else None)
                return False
            self.failures = 0
            if status == 401:
                # Kept: sent again once the key is put right.
                self.key_refused = True
                self.tell("ED-Finder did not accept the key: check it in Settings")
                return False
            self.forget(batch.last)
            if status == 200:
                self.taken_at = time.strftime("%H:%M")
                refused = self.refused_in(batch, receipt)
                self.sent += self.answered(batch, receipt, refused)
                self.refused += refused
                self.tell(self.with_refused(self.went()))
            elif status == 403:
                self.not_taken("This commander is not linked to your ED-Finder account", NOT_LINKED)
            elif status == 413:
                self.lose("events", batch, status)
                self.not_taken("ED-Finder found some events too big to take (413)")
            else:
                self.lose("events", batch, status)
                self.not_taken("ED-Finder refused some events (%d)" % status)
        return True

    def lose(self, what: str, batch: Any, status: int) -> None:
        """A whole batch that the site will not have, and that is not sent again."""
        self.lost[what] += len(batch.events)
        if self.unread is not None:
            self.unread.say(what, REFUSED_BATCH % (
                "{:,}".format(self.lost[what]), what, status,
                AGAIN_BY_BUTTON if what == "events" or self.kept is None else AGAIN_AT_START))

    def not_taken(self, text: str, at_the_end: str = "") -> None:
        """A batch that the site will not have: said now, and again when the
        past is sent, since the next batch's line takes this one's place."""
        self.past_refusal = at_the_end or text
        self.tell(text)

    def refused_in(self, batch: Any, receipt: Any) -> int:
        """How many of the batch's events the site refused, from its receipt
        (0 when the answer has no such count, as with an older site). The
        reasons it gave go to EDMC's log: a refused event is never sent again,
        so without this a PC whose clock is days fast, or an event the site
        cannot read, would lose events behind a window that says "Sent"."""
        if not isinstance(receipt, dict):
            return 0
        refused = receipt.get("refused")
        if not isinstance(refused, int) or isinstance(refused, bool) or refused <= 0:
            return 0
        refused = min(refused, len(batch.events))
        reasons = receipt.get("reasons")
        said = "; ".join(str(one)[:160] for one in reasons[:3]) if isinstance(reasons, list) else ""
        logger.warning("ED-Finder: the site refused %d of %d events: %s",
                       refused, len(batch.events), said or "no reason given")
        return refused

    def forget(self, last: int) -> None:
        """Take sent items off the queue: everything up to item ``last``."""
        with self.lock:
            while self.items and self.items[0][0] <= last:
                self.items.popleft()

    def wait_before_retry(self, asked: Optional[int] = None) -> None:
        """Wait before the next try: longer after each failure in a row, and
        at least as long as the site asked for (``asked``, in seconds), up to
        RETRY_AFTER_MAX_SECONDS. ``site_is_back`` ends it."""
        delay = RETRY_SECONDS[min(self.failures, len(RETRY_SECONDS)) - 1]
        if asked is not None:
            delay = max(delay, min(asked, RETRY_AFTER_MAX_SECONDS))
        if not self.stopping.is_set():
            self.again.wait(delay)
