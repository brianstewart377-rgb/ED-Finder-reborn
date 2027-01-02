"""What the member has chosen, as EDMC keeps it on this PC: the names of the
settings, the choices, and the words beside each box in the settings.

The words are what a member agrees to when they tick a box. What the plugin sends
is told here (``ALWAYS_SENT`` and the boxes), in the README and on the site: those
change together.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import json
import time
from typing import Any, Callable, Optional

KEY_SETTING = "edfinder_plugin_key"
SITE_SETTING = "edfinder_plugin_site"
# Whether the member has ticked "Tell ED-Finder which system I'm in": YES, or
# anything else (nothing, to start with) for no.
PLACE_SETTING = "edfinder_plugin_tell_system"
# Whether the site may still hold a system this plugin sent: YES from the
# moment the box is ticked until the site has said that it has forgotten.
PLACE_HELD_SETTING = "edfinder_plugin_system_held"
# Whether the member has ticked "Tell ED-Finder where my fleet carrier is": YES,
# or anything else (nothing, to start with) for no.
CARRIER_SETTING = "edfinder_plugin_tell_carrier"
# Whether the member has ticked "Send my exploration to ED-Finder": YES, or
# anything else (nothing, to start with) for no.
EXPLORE_SETTING = "edfinder_plugin_send_exploration"
# Whether the member knows that the same box sends their deaths: YES once they
# have ticked it beside words that say so, or pressed OK on the line about it.
DEATHS_SETTING = "edfinder_plugin_send_deaths"
# The same for their codex entries: YES once they have ticked the box beside words that name
# them, or pressed OK in the settings with those words before them.
CODEX_SETTING = "edfinder_plugin_send_codex"
# Whether the member knows that the same box is empty: TOLD once EDMC's window has
# said so, and LEFT_EMPTY once they have seen the box after that and pressed OK with
# it empty, or have taken the tick out. Then it is not said again.
NOT_SENT_SETTING = "edfinder_plugin_not_sent"
TOLD, LEFT_EMPTY = "told", "no"
# The same for the game's own count of samples sold and ships lost (three numbers of its
# ``Statistics`` line): YES once they have ticked the box beside words that name it, or pressed
# OK in the settings with those words before them.
COUNTS_SETTING = "edfinder_plugin_send_counts"
# And for the game's note that a jump was boosted: YES in the same two ways. Until then the jump is
# sent without it.
BOOSTS_SETTING = "edfinder_plugin_send_boosts"
# What the member is still to read (Unread), so that it is there after EDMC is started again.
UNREAD_SETTING = "edfinder_plugin_unread"
# How much of the journals ED-Finder has taken since the box was ticked (edfinder_missed.py).
TAKEN_SETTING = "edfinder_plugin_taken"
# The newest change of what is sent that this PC has been told of (tell_of_the_new).
WORDS_SETTING, WORDS = "edfinder_plugin_words", "5"
# Whether the member has ticked "Show my next exobiology target": YES, or
# anything else (nothing, to start with) for no. Then how far they jump and how
# far away to look, as they typed them; nothing for the plugin's own choice. And what
# to look for, by ED-Finder's word for it (LOOK_FOR).
TARGET_SETTING = "edfinder_plugin_next_target"
RANGE_SETTING = "edfinder_plugin_jump_range"
DISTANCE_SETTING = "edfinder_plugin_target_distance"
LOOK_SETTING = "edfinder_plugin_look_for"
# Whether the member has ticked "Copy the next system's name when I am done here".
COPY_SETTING = "edfinder_copy_next"
# Under how many millions, with the first-time bonus, a kind of life is called small, as they
# typed it; nothing for the plugin's own figure. It is used on this PC, and sent nowhere.
SMALL_SETTING = "edfinder_plugin_small_under"
# And what a planet's map must pay to be named as worth it, in millions, in the same way.
MAP_SETTING = "edfinder_plugin_map_from"
# Whether the member has ticked "Send my mining sales to ED-Finder": YES, or anything else (nothing, to start with)
# for no. And since when, with up to when ED-Finder has taken them, by the commander (MinedChoice).
MINED_SETTING, MINED_TAKEN_SETTING = "edfinder_plugin_send_mined", "edfinder_plugin_mined_taken"
YES = "yes"

# What goes with none of the boxes ticked. The guide says the same, line by line.
ALWAYS_SENT = (
    "Sent as you play, with the time and your commander's Frontier ID: the stations you dock at and their systems; a "
    "construction site's list of goods; the systems you claim and give up; your ship's cargo space; your fleet carrier's number, "
    "call sign, cargo, free space and fuel, and the goods you move to or from it. And that you started the game, bought "
    "something at a market or bought a carrier: only that, not what or for how much. Once a minute it asks whether there "
    "are stops for you, also with that ID, and says whether the game is running, so that ED-Finder's pages go by the "
    "commander you are playing, and whether \"Send my exploration to ED-Finder\" is ticked on this PC, so that they can "
    "say when it is not. With that ticked, it also asks what your unsold samples are worth and where to sell them. While a box "
    "is empty here, it asks whether another PC of yours sends that. And if you have sent stops from the Haul page, or a trip, it says which of them is next. Your credits and your carrier's bank balance are never sent.")
TELL_PLACE = "Tell ED-Finder which system I'm in"
TELL_PLACE_MEANS = (
    "After each jump, sends the system and the time, for every commander you play on this PC, so that "
    "ED-Finder's Exobiology page can start from there. Only you can see it. To stop, untick this and press Save: "
    "ED-Finder then forgets it.")
TELL_CARRIER = "Tell ED-Finder where my fleet carrier is"
TELL_CARRIER_MEANS = (
    "Sends which system your fleet carrier is in, when the game starts and when the carrier arrives somewhere, and the "
    "jumps you ask for or call off, for every commander you play on this PC. ED-Finder's Haul page and map show it. It "
    "keeps the latest only, and only you can see it. For where it is now, press Save and then \"Send past journals\". To "
    "stop, untick this and press Save: nothing more is sent, and the last place stays. Without this, ED-Finder knows "
    "only where the carrier was when you last docked at it.")
SEND_EXPLORATION = "Send my exploration to ED-Finder"
SEND_EXPLORATION_MEANS = (
    "Sends your jumps, scans, mapping, samples, codex entries, your sales of scans and samples, and your deaths, every "
    "couple of minutes, for every commander you play on this PC. What you fly while EDMC is closed is sent when you next start "
    "EDMC, up to 60 days later. Of a death it sends that it happened and whether you kept your "
    "ship, not who did it. With a jump goes the game's own note when it was boosted, with materials or by a star: ED-Finder "
    "leaves such a jump out of how far your ship jumps. And at each start of the game it sends three numbers that the game "
    "keeps: how many samples you have ever sold, what they paid, and how many ships you have lost. From those ED-Finder knows what you sold or lost on a PC "
    "that sends nothing. Nothing else of that line is sent: not your money, fines or crimes. "
    "ED-Finder keeps them with the journals you upload. Only you can see "
    "them. To send what is from before you ticked this, press Save and then \"Send past journals\". To stop, untick this and press Save: what "
    "was already sent stays.")
# For those who ticked the box when its words left deaths out.
DEATHS_LINE = (
    "\"Send my exploration to ED-Finder\" now covers your deaths too: that you died, and whether you kept your ship, "
    "not who did it. What you carry unsold is then right. None is sent until you press OK. To send nothing at all, "
    "untick the box in Settings.")
# For those who have not ticked it, when what they carry has changed. Nothing is sent by it.
NOT_SENT_LINE = "Samples and sales are not sent to ED-Finder. Tick it in Settings, ED-Finder."
# For who had the plugin before these two, once.
NEW_LINE = (
    "New: once a minute the plugin also tells ED-Finder whether \"%s\" is ticked on this PC, so that the site can say when it "
    "is not." % SEND_EXPLORATION)
NEW_LINE_TICKED = (
    " And what you fly while EDMC is closed is sent when you next start it, from today on. For what is missing from before, "
    "press \"Send past journals\" once.")
# For who had "Send my exploration" ticked before it covered these, once.
NEW_LINE_CODEX = (
    "ED-Finder can now also keep your codex entries. Open File, Settings, ED-Finder and press Save to send them. Until then none "
    "is sent. For the older ones, press \"Send past journals\" after that.")
# For who had "Send my exploration" ticked before it covered these, once.
NEW_LINE_COUNTS = (
    "ED-Finder can now also take three numbers the game writes at each start: how many samples you have ever sold, what they "
    "paid, and how many ships you have lost. It then knows what you sold on a PC that sends nothing. Open File, Settings, "
    "ED-Finder and press Save to send them. Until then they are not sent.")
# For who had "Send my exploration" ticked before it covered this, once.
NEW_LINE_BOOSTS = (
    "ED-Finder can now also take the game's own note that a jump was boosted, with materials or by a star. It then leaves that "
    "jump out of how far your ship jumps. Open File, Settings, ED-Finder and press Save to send it. Until then your jumps are "
    "sent without it.")
# For who had it ticked before it covered either: one line for the one Save that says yes to both.
NEW_LINE_BOTH = (
    "ED-Finder can now also take two things from the game. At each start: how many samples you have ever sold, what they paid, "
    "and how many ships you have lost, so that it knows what you sold on a PC that sends nothing. With a jump: the game's own note that it was "
    "boosted, with materials or by a star, to leave it out of how far your ship jumps. Open File, Settings, ED-Finder and press "
    "Save to send both. Until then neither is sent: your jumps go without the note.")
# For who had "Show my next exobiology target" ticked before it had a choice, once.
NEW_LINE_LOOK_FOR = (
    "New: your next exobiology target is now the best for all high-value species, not only Stratum Tectonicas, and the plugin "
    "tells ED-Finder which of the two you look for. To choose: Settings, ED-Finder, \"Look for\".")
# When "Send past journals" was pressed with the box empty.
PAST_NOT_SENT = (
    "Your exploration was NOT sent: jumps, scans, samples and sales. To send it, open File, Settings and the ED-Finder tab, "
    "tick \"%s\" and press Save. Then press \"Send past journals\" again." % SEND_EXPLORATION)
# When the site would not take a batch: how many, of what, and its answer.
REFUSED_BATCH = (
    "ED-Finder refused %s %s (%d): they are not there. %s If this comes back, tell whoever runs your ED-Finder.")
AGAIN_BY_BUTTON = "\"Send past journals\" tries them again."
AGAIN_AT_START = "They are tried again when you next start EDMC."
# After that did not help.
LEFT_OUT = (
    "%d lines of your exploration in %s were refused at three starts of EDMC, and are not tried again by themselves. Tell "
    "whoever runs your ED-Finder.")
# Said once each time EDMC runs, and in the settings.
NEWER_LINE = "A newer plugin is out: %s"
SEND_MINED = "Send my mining sales to ED-Finder"
SEND_MINED_MEANS = (
    "Sends each sale of something you mined, for every commander you play on this PC, while you are pledged to a power: when you arrived "
    "in the system, docked and sold, the good, the tons and the credits, the station and its system, the system you mined it in or why that is not known, the "
    "merits it gave, your power and your rank in it, and how the system stood when you arrived, by the game's own line: who holds it, how "
    "strongly, how far it is to its next level, and what was done for it and against it that week. ED-Finder's Mining page shows your runs from it and your own rate. Only you can see "
    "it. What you sell while EDMC is closed is sent when you next start EDMC, up to 14 days later. To send what is from before you ticked this, press Save and "
    "then \"Send past journals\". To stop, untick this and press Save: nothing more is sent, and what was sent stays until you delete it on "
    "the Mining page. Your credits, your merits in all, and whatever else you buy or sell are not sent.")
SEND_MINED_SHORT = "Sends each sale: tons, credits, where sold and mined, merits, power and rank, how the system stood."
SHOW_TARGET = "Show my next exobiology target"
SHOW_TARGET_MEANS = (
    "In EDMC's main window: the best system near you for the life you choose beside it, from ED-Finder's own list. Needs "
    "\"Tell ED-Finder which system I'm in\" ticked too. When you need a new one it sends your system, your jump range, "
    "the distance below, what you look for and the systems you have been to or skipped, at most once a minute. ED-Finder keeps none of it. "
    "While a trip you sent has stops left, only the next stop is shown and nothing is asked. The same with stops to buy at, until you explore. "
    "When you press Skip it sends that system and its planets, and they are skipped on ED-Finder's Exobiology page too, "
    "for all your commanders, until you put them back there.")


# One line for each box, which names all that it sends. EDMC's settings do not scroll, and
# their OK is at the foot of them: with the full words there it was below the screen, and
# nothing could be saved (December 2026). Those are behind WHAT_IS_SENT.
TELL_PLACE_SHORT = "Sends each system you jump to. ED-Finder keeps the latest, and forgets it when you untick this."
TELL_CARRIER_SHORT = "Sends which system it is in, and its jumps. ED-Finder keeps the latest."
SEND_EXPLORATION_SHORT = (
    "Sends jumps, boosts, scans, mapping, samples, codex entries, sales of scans and samples, deaths, samples ever sold, ships ever lost.")
SHOW_TARGET_SHORT = "In EDMC's main window. Needs the first box ticked. Sends your system, jump range and what you look for."
COPY_NEXT_SHORT = (
    "When nothing is left where you are, when you send a stop, and when the galaxy map opens: your next stop, or else your next target.")
DRAW_HERE_SHORT = "Planets, samples, your carrier's clock, the next system, and short notes at the top."
DRAW_WAY_SHORT = (
    "Needs EDMCModernOverlay, and the box above or the tracker's ticked. It hides on foot, in the SRV, and while a panel or map is open.")
WHAT_IS_SENT = "What is sent, in full"
ONLY_YOU = "Only you can see what is sent, signed in to ED-Finder."
SAVE = "Save"


def utc(seconds: float) -> str:
    """As the game writes a time."""
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(seconds))


def taken_from(now: float) -> str:
    """The box is ticked: nothing has been taken yet of what is flown from now on. And no
    codex entry was held back that is to be looked for (edfinder_missed.py)."""
    return json.dumps({"since": utc(now), "codex": True})


COPY_NEXT = "Copy the next system's name when I am done here"
COPY_NEXT_MEANS = (
    "When every body was scanned and no life is left to sample, your next target or your trip's next stop goes on the "
    "clipboard. While you shop for a build: the next shop, or the site. And at once the first stop of what you send from "
    "ED-Finder, from your phone too. While a list you sent has stops left, its next system goes there again each time you open the "
    "galaxy map, in the place of what you had copied. With no such list your next target goes there. What you copied yourself "
    "since you arrived in the system you are in stays: with the key under \"Sell at\", and with no such list in another program "
    "too. For that the plugin asks Windows whether something was copied, and does not read what. Paste it in the map.")
DRAW_HERE = "Draw what to do here over the game"
DRAW_HERE_MEANS = (
    "The planets to go to, the samples you have, your carrier's clock and the next system, and a short note at the top "
    "when something happens. What your build needs waits meanwhile: only one of the two is there. With stops to buy at, "
    "those stay instead, until you explore.")
DRAW_WAY = "Second panel on the left: where next, and what I carry"
DRAW_WAY_MEANS = (
    "The next stop or system, your carrier's clock and the samples on board move from the panel over the game to one of their own on "
    "the other side. When you explore it also says why you go to the next target, and what you sampled this evening on this PC; when you "
    "haul, how much of what your builds still need is on your carriers, and how much is still to buy. Nothing more is sent or asked for it.")
NO_OVERLAY = (
    "What to do here can be drawn over the game too, once EDMC has an overlay plugin: EDMCModernOverlay or EDMCOverlay.")


class CopyChoice:
    """The member's choice to have the next system's name copied by itself, as EDMC
    keeps it on this PC. Off until the box is ticked."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def on(self) -> bool:
        return self.config().get_str(COPY_SETTING) == YES

    def choose(self, on: bool) -> None:
        self.config().set(COPY_SETTING, YES if on else "")


# In millions, with the first-time bonus: what a member found worth the walk on a planet with
# several kinds, and the most that can be typed.
SMALL_USUAL, SMALL_MAX = 40, 500
# In the tab the box stands where the {} is, with the usual figure in it.
SMALL_UNDER = "Grey out life that pays less than {} million (bonus counted). 0: never"


class SmallChoice:
    """Under how much a kind of life is marked as small beside the others on its planet, as EDMC
    keeps it on this PC. Nothing is sent for it."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def typed(self) -> str:
        return self.config().get_str(SMALL_SETTING) or ""

    def under(self) -> int:
        """In credits, with the first-time bonus."""
        typed = as_typed(self.typed(), 0, SMALL_MAX)
        return round((SMALL_USUAL if typed is None else typed) * 1_000_000)

    def choose(self, text: str) -> None:
        """A number that cannot be used is not kept: the box is then empty, and says which figure counts."""
        self.config().set(SMALL_SETTING, text.strip() if as_typed(text, 0, SMALL_MAX) is not None else "")


# What is worth mapping from here on, in millions: an Earth-like, and a terraformable water world. At 1 the
# ammonia worlds and every other terraformable planet are named too.
MAP_USUAL, MAP_MAX = 2, 50
MAP_FROM = "Tell me to map a planet from {} million. 0: never"


class MapChoice:
    """From how much on a planet is named as worth mapping, as EDMC keeps it on this PC. Nothing is sent for it."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def typed(self) -> str:
        return self.config().get_str(MAP_SETTING) or ""

    def least(self) -> Optional[float]:
        """In credits; None where the member wants none named."""
        typed = as_typed(self.typed(), 0, MAP_MAX)
        return None if typed == 0 else (MAP_USUAL if typed is None else typed) * 1_000_000

    def choose(self, text: str) -> None:
        """As for a small kind of life."""
        self.config().set(MAP_SETTING, text.strip() if as_typed(text, 0, MAP_MAX) is not None else "")


class PlaceChoice:
    """The member's choice to tell ED-Finder which system they are in, as EDMC
    keeps it on this PC. It is one choice for every commander played on the PC.
    Off until the box is ticked."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def on(self) -> bool:
        return self.config().get_str(PLACE_SETTING) == YES

    def choose(self, on: bool) -> None:
        """Keep the choice. Called when the settings are saved."""
        config = self.config()
        if on or self.on():
            config.set(PLACE_HELD_SETTING, YES)
        config.set(PLACE_SETTING, YES if on else "")

    def must_forget(self) -> bool:
        """Whether the site is still to be told to forget."""
        config = self.config()
        return config.get_str(PLACE_SETTING) != YES and config.get_str(PLACE_HELD_SETTING) == YES

    def forgotten(self) -> None:
        """The site has forgotten. Asked again first: the box may have been
        ticked while the site was answering."""
        if not self.on():
            self.config().set(PLACE_HELD_SETTING, "")


class CarrierChoice:
    """The member's choice to tell ED-Finder where their fleet carrier is, as
    EDMC keeps it on this PC, for every commander played on it. Off until the
    box is ticked."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def on(self) -> bool:
        return self.config().get_str(CARRIER_SETTING) == YES

    def choose(self, on: bool) -> None:
        self.config().set(CARRIER_SETTING, YES if on else "")


class ExploreChoice:
    """The member's choice to send their exploration, as EDMC keeps it on this
    PC, for every commander played on it. Off until the box is ticked.

    The box covers deaths since version 0.7.0. A member who ticked it before
    that agreed to words that left them out, so theirs are kept back, and the
    window says so, until they press OK there. It covers codex entries since 0.17.0, and
    theirs are kept back in the same way until they press Save in the settings. And the
    game's count of samples sold and ships lost since 0.25.0, kept back likewise. And the game's
    note that a jump was boosted since 0.25.5: the jump goes without it until then."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def on(self) -> bool:
        return self.config().get_str(EXPLORE_SETTING) == YES

    def deaths(self) -> bool:
        return self.on() and self.config().get_str(DEATHS_SETTING) == YES

    def codex(self) -> bool:
        return self.on() and self.config().get_str(CODEX_SETTING) == YES

    def counts(self) -> bool:
        return self.on() and self.config().get_str(COUNTS_SETTING) == YES

    def boosts(self) -> bool:
        return self.on() and self.config().get_str(BOOSTS_SETTING) == YES

    def choose(self, on: bool, seen: bool = True) -> None:
        """Keep the choice. Called when the settings are saved. A box that was
        ticked already says nothing new about deaths: OK may have been pressed
        for something else in the settings. Nor does one left empty say that they
        want it so, unless they had been told and have ``seen`` it since: a member
        who has just put their key in may not have read on. To codex entries, to the
        game's count and to its note of a boosted jump they say yes with OK alone, if they have
        ``seen`` the box and its words."""
        config = self.config()
        if on:
            config.set(NOT_SENT_SETTING, "")
        elif self.on() or (seen and config.get_str(NOT_SENT_SETTING) == TOLD):
            config.set(NOT_SENT_SETTING, LEFT_EMPTY)
        if not on:
            config.set(DEATHS_SETTING, "")
        elif not self.on():
            config.set(DEATHS_SETTING, YES)
        if not on or seen or not self.on():
            config.set(CODEX_SETTING, YES if on else "")
            config.set(COUNTS_SETTING, YES if on else "")
            config.set(BOOSTS_SETTING, YES if on else "")
        if on and not self.on():
            config.set(TAKEN_SETTING, taken_from(time.time()))
        elif not on:
            config.set(TAKEN_SETTING, "")
        config.set(EXPLORE_SETTING, YES if on else "")

    def must_say(self) -> bool:
        """Whether the member is still to be told that the box covers deaths."""
        return self.on() and not self.deaths()

    def agree(self) -> None:
        if self.on():
            self.config().set(DEATHS_SETTING, YES)

    def may_say_not_sent(self) -> bool:
        """Whether to say that the box is empty: not to a member who left it so."""
        return not self.on() and self.config().get_str(NOT_SENT_SETTING) != LEFT_EMPTY

    def leave_empty(self) -> None:
        """They have said so with a button."""
        if not self.on():
            self.config().set(NOT_SENT_SETTING, LEFT_EMPTY)

    def said_not_sent(self) -> None:
        self.config().set(NOT_SENT_SETTING, TOLD)


class MinedChoice:
    """The member's choice to send their sales of what they mined, as EDMC keeps it on this PC, for every commander
    played on it. Off until the box is ticked. What was sold before that is not sent by itself."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def on(self) -> bool:
        return self.config().get_str(MINED_SETTING) == YES

    def choose(self, on: bool) -> None:
        config = self.config()
        if on and not self.on():
            config.set(MINED_TAKEN_SETTING, json.dumps({"since": utc(time.time()), "taken": {}}))
        elif not on:
            config.set(MINED_TAKEN_SETTING, "")
        config.set(MINED_SETTING, YES if on else "")

    def _kept(self) -> "tuple[str, dict]":
        try:
            kept = json.loads(self.config().get_str(MINED_TAKEN_SETTING) or "")
            since, taken = kept["since"], kept["taken"]
            if isinstance(since, str) and isinstance(taken, dict):
                return since, taken
        except (ValueError, KeyError, TypeError):
            pass
        # It cannot be read: nothing from before this moment is sent for it.
        since = utc(time.time())
        self.config().set(MINED_TAKEN_SETTING, json.dumps({"since": since, "taken": {}}))
        return since, {}

    def over(self, fid: str, at: str) -> bool:
        """Whether a sale of that moment goes by itself no more: it is from before the tick, or ED-Finder has had it. What it had
        is never sent again by itself, or a run that the member deleted there would come back at the next start of EDMC."""
        since, taken = self._kept()
        return at < since or at <= str(taken.get(fid, ""))

    def taken(self, fid: str, until: str) -> None:
        """ED-Finder has had all of this commander's up to that second, and those of that second."""
        since, taken = self._kept()
        if until > str(taken.get(fid, "")):
            self.config().set(MINED_TAKEN_SETTING, json.dumps({"since": since, "taken": {**taken, fid: until}}))


class Unread:
    """What the member must not miss: it stays in EDMC's window until they press Save beside
    it, also when EDMC is closed in between. The newest of each kind."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def _kept(self) -> dict:
        try:
            kept = json.loads(self.config().get_str(UNREAD_SETTING) or "{}")
        except ValueError:
            kept = {}
        return kept if isinstance(kept, dict) else {}

    def text(self) -> str:
        return "\n".join(str(one) for one in self._kept().values())

    def say(self, kind: str, text: str) -> None:
        self.config().set(UNREAD_SETTING, json.dumps({**self._kept(), kind: text}))

    def take_back(self, kind: str) -> None:
        kept = self._kept()
        if kept.pop(kind, None) is not None:
            self.config().set(UNREAD_SETTING, json.dumps(kept) if kept else "")

    def read(self) -> None:
        if self.text():
            self.config().set(UNREAD_SETTING, "")


def tell_of_the_new(config: Any, unread: Unread) -> None:
    """At a start of the plugin: what is new in what is sent, once, to who had it before.
    Whoever has no key yet reads it all in the settings."""
    told = config.get_str(WORDS_SETTING)
    if told == WORDS:
        return
    if config.get_str(KEY_SETTING):
        if told not in ("1", "2", "3", "4"):
            unread.say("new", NEW_LINE + (NEW_LINE_TICKED if config.get_str(EXPLORE_SETTING) == YES else ""))
        if told not in ("2", "3", "4") and config.get_str(TARGET_SETTING) == YES:
            unread.say("look for", NEW_LINE_LOOK_FOR)
        if config.get_str(EXPLORE_SETTING) == YES and config.get_str(CODEX_SETTING) != YES:
            unread.say("codex", NEW_LINE_CODEX)
        boosts = config.get_str(EXPLORE_SETTING) == YES and config.get_str(BOOSTS_SETTING) != YES
        if config.get_str(EXPLORE_SETTING) == YES and config.get_str(COUNTS_SETTING) != YES:
            # In the place of the line about the count alone that may be waiting there since 0.25.0.
            unread.say("counts", NEW_LINE_BOTH if boosts else NEW_LINE_COUNTS)
        elif boosts:
            unread.say("boosts", NEW_LINE_BOOSTS)
    config.set(WORDS_SETTING, WORDS)


# The jump ranges the site takes.
JUMP_RANGE_MIN, JUMP_RANGE_MAX = 5.0, 500.0
# Until the game has said what the ship can do, and the member has not either.
JUMP_RANGE_USUAL = 50.0
DISTANCE_USUAL, DISTANCE_MAX = 50, 100
# What can be looked for: ED-Finder's word for each, and its name on the Exobiology page.
# The first unless told otherwise, as there.
LOOK_FOR = {"high-value": "All high-value species", "stratum-tectonicas": "Stratum Tectonicas"}


def as_typed(text: Any, least: float, most: float) -> Optional[float]:
    """A number a member typed ("52.5" or "52,5"); None when it is not one
    between the two."""
    try:
        value = float(str(text or "").strip().replace(",", "."))
    except ValueError:
        return None
    return value if least <= value <= most else None


class TargetChoice:
    """The member's choice to be shown their next target, as EDMC keeps it on
    this PC, with how far they jump, how far away to look and what for. Off until
    the box is ticked."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def on(self) -> bool:
        return self.config().get_str(TARGET_SETTING) == YES

    def typed(self, setting: str) -> str:
        return self.config().get_str(setting) or ""

    def jump_range(self) -> Optional[float]:
        """None: go by the ship."""
        return as_typed(self.typed(RANGE_SETTING), JUMP_RANGE_MIN, JUMP_RANGE_MAX)

    def distance(self) -> int:
        return int(as_typed(self.typed(DISTANCE_SETTING), 1, DISTANCE_MAX) or DISTANCE_USUAL)

    def look_for(self) -> str:
        """ED-Finder's word for it, one of LOOK_FOR."""
        kept = self.typed(LOOK_SETTING)
        return kept if kept in LOOK_FOR else next(iter(LOOK_FOR))

    def choose(self, on: bool, jump_range: str, distance: str, look_for: str = "") -> None:
        """Keep the choice. A number that cannot be used is not kept, so that
        the settings show an empty box for it and not a promise."""
        config = self.config()
        config.set(TARGET_SETTING, YES if on else "")
        config.set(LOOK_SETTING, look_for if look_for in LOOK_FOR else "")
        for setting, text, least, most in ((RANGE_SETTING, jump_range, JUMP_RANGE_MIN, JUMP_RANGE_MAX),
                                           (DISTANCE_SETTING, distance, 1, DISTANCE_MAX)):
            config.set(setting, text.strip() if as_typed(text, least, most) is not None else "")


def in_full() -> "list[tuple[str, str]]":
    """All that is sent and shown, by the words of each box."""
    return [("Always", ALWAYS_SENT), (TELL_PLACE, TELL_PLACE_MEANS), (TELL_CARRIER, TELL_CARRIER_MEANS),
            (SEND_EXPLORATION, SEND_EXPLORATION_MEANS), (SEND_MINED, SEND_MINED_MEANS), (SHOW_TARGET, SHOW_TARGET_MEANS), (COPY_NEXT, COPY_NEXT_MEANS),
            (DRAW_HERE, DRAW_HERE_MEANS), (DRAW_WAY, DRAW_WAY_MEANS)]
