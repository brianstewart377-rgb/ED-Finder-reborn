"""The member's sales of what they mined, on their way to ED-Finder: for who has ticked the box for it, and nothing before that.

What is in one is ``as_sent`` in edfinder_mining.py, which reads them off the game's lines. What was sold since the box
was ticked goes by itself, also what was sold while EDMC was closed, up to 14 days back: at each start the journals of those
days are read for the hold anyway. What is older than the tick goes only with "Send past journals". Up to when ED-Finder has
taken them is kept in EDMC's settings, for each commander, so that a start does not send them all again. One that comes twice is
one there.

It runs on the thread of edfinder_sending.py, with its key and its address, and waits by itself after a failure: nothing else
is held up by it.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import logging
import os
import threading
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any, Iterable

from edfinder_choices import MinedChoice, utc
from edfinder_journal import seconds_of
from edfinder_mining import past_sales
from edfinder_sending import (
    NO_SUCH_ADDRESS_SECONDS, NOT_LINKED, RETRY_AFTER_MAX_SECONDS, RETRY_SECONDS, RETRY_STATUSES, VERSION)

if TYPE_CHECKING:
    from edfinder_mining import Mining
    from edfinder_sending import Sender

MINED_ADDRESS = "/api/v1/plugin/mining"
SALES_AT_ONCE = 200

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


class MinedSales:
    """What waits to be sent. Told by the threads that read journals, and asked by the one that sends."""

    def __init__(self, choice: MinedChoice):
        self.choice = choice
        self.lock = threading.Lock()
        self.waiting: "dict[tuple[str, str, str, int], dict]" = {}
        # What ED-Finder has of this evening, to send one again only where more is known of it since.
        self.known: "dict[tuple[str, str, str, int], dict]" = {}
        # Those that "Send past journals" has put there and that are still to go.
        self.past: "set[tuple[str, str, str, int]]" = set()
        self.failures, self.not_before, self.problem = 0, 0.0, ""

    def wanted(self) -> bool:
        """Whether the member has chosen to send them. When not, what was waiting is thrown away: it must not go if the box is
        ticked again later."""
        if self.choice.on():
            return True
        with self.lock:
            self.waiting, self.known, self.past = {}, {}, set()
        return False

    def add(self, fid: str, sales: "Iterable[dict]", past: bool = False) -> None:
        if not self.wanted():
            return
        with self.lock:
            for sale in sales:
                key = (fid, sale["at"], sale["good"], sale["nth"])
                # With "Send past journals" all goes: also what has gone this evening, as they may have deleted it there since.
                if not past and (self.known.get(key) == sale or (key not in self.known and self.choice.over(fid, sale["at"]))):
                    continue
                self.waiting[key] = sale
                if past:
                    self.past.add(key)

    def read_past(self, files: "list[Path]", mining: "Mining") -> int:
        """All that the journals of this PC have, also from before the box was ticked: for "Send past journals"."""
        count = 0
        if self.wanted():
            for fid, sales in past_sales(mining, files):
                self.add(fid, sales, past=True)
                count += len(sales)
        return count

    def due(self, now: float) -> bool:
        return bool(self.waiting) and now >= self.not_before and self.wanted()

    def site_is_back(self) -> None:
        self.failures, self.not_before, self.problem = 0, 0.0, ""

    def batch(self) -> "tuple[str, dict[tuple[str, str, str, int], dict]]":
        """The oldest that wait, of one commander."""
        with self.lock:
            keys = sorted(self.waiting, key=lambda key: (key[1], key))
            fid = keys[0][0] if keys else ""
            return fid, {key: self.waiting[key] for key in [key for key in keys if key[0] == fid][:SALES_AT_ONCE]}

    def done_with(self, fid: str, sent: "dict[tuple[str, str, str, int], dict]", taken: bool) -> None:
        with self.lock:
            for key, sale in sent.items():
                # Unless more is known of it since it was on its way.
                if self.waiting.get(key) == sale:
                    del self.waiting[key]
                self.past.discard(key)
                if taken:
                    self.known[key] = sale
            left = [key[1] for key in self.waiting if key[0] == fid]
        if taken:
            # Up to the newest that it has had; where an older one still waits, or one of the same second, up to the second before that.
            newest = max(key[1] for key in self.known if key[0] == fid)
            waits = seconds_of(min(left)) if left and min(left) <= newest else None
            self.choice.taken(fid, newest if waits is None else utc(waits - 1))

    def send(self, sender: "Sender", key: str, site: str) -> None:
        """One batch, if one is due."""
        if sender.key_refused or sender.stopping.is_set() or not self.due(sender.clock()):
            return
        fid, sales = self.batch()
        if not sales:
            return
        body = {"fid": fid, "plugin_version": VERSION, "sales": list(sales.values())}
        try:
            answer = sender.post(site.rstrip("/") + MINED_ADDRESS, body, key)
        except Exception as failure:  # noqa: BLE001 - any network failure means "try later"
            logger.info("ED-Finder: sending mining sales failed: %s", failure)
            self.later(sender, "ED-Finder can't be reached; will try again")
            return
        status, receipt = answer if isinstance(answer, tuple) else (answer, None)
        if status == 401:
            sender.key_refused = True
            sender.tell("ED-Finder did not accept the key: check it in Settings")
        elif status in (404, 405):
            self.later(sender, "This ED-Finder cannot take your mining sales yet", NO_SUCH_ADDRESS_SECONDS)
        elif status in RETRY_STATUSES or status >= 500:
            self.later(sender, "ED-Finder cannot take your mining sales now; will try again",
                       min(receipt, RETRY_AFTER_MAX_SECONDS) if isinstance(receipt, int) else 0)
        else:
            self.site_is_back()
            # Of a commander who is not linked they stay untaken: once that is put right, the next start of EDMC finds them.
            self.done_with(fid, sales, taken=status != 403)
            self.say(sender, status, receipt, len(sales))

    def say(self, sender: "Sender", status: int, receipt: Any, many: int) -> None:
        if status == 200:
            sender.taken_at = time.strftime("%H:%M")
            counts = receipt if isinstance(receipt, dict) else {}
            kept, refused = (count if isinstance(count, int) and not isinstance(count, bool) else 0 for count in (counts.get("kept"), counts.get("refused")))
            sender.past_new += kept
            if refused:
                sender.refused += refused
                logger.warning("ED-Finder: the site refused %d of %d mining sales: %s", refused, many, counts.get("reasons"))
            sender.tell(sender.with_refused(sender.went()))
        elif status == 403:
            sender.not_taken("This commander is not linked to your ED-Finder account", NOT_LINKED)
        else:
            logger.warning("ED-Finder: the site refused %d mining sales (%d)", many, status)
            sender.not_taken("ED-Finder refused some mining sales (%d)" % status)

    def later(self, sender: "Sender", problem: str, at_least: int = 0) -> None:
        self.failures += 1
        self.not_before = sender.clock() + max(RETRY_SECONDS[min(self.failures, len(RETRY_SECONDS)) - 1], at_least)
        # Said once, so that it does not hide what else is said.
        if problem != self.problem:
            self.problem = problem
            sender.tell(problem)

