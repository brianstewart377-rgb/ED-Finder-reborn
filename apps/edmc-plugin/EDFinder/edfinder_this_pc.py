"""What this PC sends to ED-Finder and what it does not, in a line that is always in EDMC's
window; and that another PC of the member's sends what this one does not, with a button that
ticks it here too.

The boxes are ticked on each PC by itself, and with EDMC on two of them it went unseen for days
that one sent no exploration. ED-Finder says what another PC sends with its answer about the
stops, and only while something is not ticked here. Nothing is ticked without the button.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

from typing import Any, Callable, Iterable, Optional

from edfinder_target import in_words

# The kinds that go only with a box ticked, by ED-Finder's word for each, with the short one for
# the line and what it is in full, for the button: it is what they say yes to.
SENT_KINDS = {
    "exploration": ("exploration", "your exploration (jumps, scans, mapping, samples, codex entries, sales and deaths)"),
    "place": ("your system", "which system you are in"),
    "carrier": ("your carrier", "where your fleet carrier is"),
}
# Those that the member wants to leave as they are on this PC, by the same words.
LEFT_SETTING = "edfinder_plugin_left_here"
TICK_HERE, LEAVE_IT = "Send it from this PC too", "Leave it"


class ThisPC:
    """``ticked()`` says of each kind whether its box is ticked. Told by the thread that asks for
    the stops, asked by the window."""

    def __init__(self, config: Callable[[], Any], ticked: "Callable[[], dict[str, bool]]", on_change: Callable[[], None]):
        self.config, self.ticked, self.on_change = config, ticked, on_change
        self.elsewhere: "frozenset[str]" = frozenset()

    def left(self) -> "set[str]":
        return set((self.config().get_str(LEFT_SETTING) or "").split()) & set(SENT_KINDS)

    def leave(self, kinds: Iterable[str]) -> None:
        self.config().set(LEFT_SETTING, " ".join(sorted(self.left() | set(kinds))))

    def chosen(self, before: "dict[str, bool]") -> None:
        """The settings were saved, and ``before`` is how the boxes were: one whose tick was taken
        out is meant so, and one that is ticked is no longer left."""
        now = self.ticked()
        out = {kind for kind in SENT_KINDS if before.get(kind) and not now.get(kind)}
        kept = " ".join(sorted((self.left() | out) - {kind for kind in SENT_KINDS if now.get(kind)}))
        if kept != (self.config().get_str(LEFT_SETTING) or ""):
            self.config().set(LEFT_SETTING, kept)

    def asks(self) -> bool:
        """Whether there is anything to ask ED-Finder of the other PCs."""
        ticked, left = self.ticked(), self.left()
        return any(not ticked.get(kind) and kind not in left for kind in SENT_KINDS)

    def told(self, said: Any) -> None:
        found = frozenset(kind for kind in said if kind in SENT_KINDS) if isinstance(said, list) else frozenset()
        if found != self.elsewhere:
            self.elsewhere = found
            self.on_change()

    def missing(self) -> "list[str]":
        """What another PC sends and this one does not, and is not meant to be so."""
        ticked, left = self.ticked(), self.left()
        return [kind for kind in SENT_KINDS if kind in self.elsewhere and not ticked.get(kind) and kind not in left]

    def offer(self) -> str:
        """The words above the button; nothing where there is nothing to say."""
        missing = self.missing()
        return "Another PC of yours also sends %s. This one does not." % in_words(
            [SENT_KINDS[kind][1] for kind in missing]) if missing else ""

    def line(self, last: Optional[str] = None, waiting: int = 0) -> str:
        """``last``: when ED-Finder last took something, by the clock on the wall; ``waiting``: the lines
        that could not be sent yet."""
        ticked = self.ticked()
        on = ["builds"] + [SENT_KINDS[kind][0] for kind in SENT_KINDS if ticked.get(kind)]
        off = [SENT_KINDS[kind][0] for kind in SENT_KINDS if not ticked.get(kind)]
        parts = ["This PC sends: %s" % ", ".join(on)]
        if off:
            parts.append("not: %s" % ", ".join(off))
        if waiting:
            parts.append("%s line%s waiting" % ("{:,}".format(waiting), "" if waiting == 1 else "s"))
        if last:
            parts.append("last %s" % last)
        return " · ".join(parts)
