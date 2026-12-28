"""An evening of play, from the game's journal to what the pages say.

Two commanders of one member on two PCs, and another member who must never see or
change anything of it. What they do is written as the game writes it, read and sent by
the plugin's REAL code, taken by the API's real addresses into a real database, and
after every step the pages' own questions are asked. What they answer is held against
the plain truth, which the script itself keeps (tests/helpers/evening.py). The time is
a clock that the test holds (tests/helpers/held_clock.py): nothing waits.

WHAT MUST ALWAYS HOLD, whatever happens in whatever order:

  1. Nobody is somewhere they have left: where a commander, or the carrier, is said to
     have been seen, there they were at that time.
  2. What the site has been told is on the page at once, and not something older.
  3. One who has stopped is never gone by while the other plays; and nobody who plays
     is said to have stopped.
  4. Nothing sold, or lost, is on board; and all that is on board is there.
  5. Money and tonnes count once and only once, however often a line is sent.
  6. A PC that sends its exploration is never said not to.
  7. Another member gets nothing, and can change nothing.
  8. A page that is left open is told of every change: where an answer is another than
     before, a counter that its page watches has gone up (edfinder_api/changes.py).
  9. Nothing the plugin is to send waits longer than ``Evening.LATE``, or once the site or
     the PC has been away, ``Evening.AFTER_TROUBLE``.
  10. Samples that were sold or lost at a PC that did not send it may be on the page, as it
     cannot know; but then that PC is said to have been played on since the oldest of them.

What a page knows late by design is no fault: a line counts only once the site has taken
it (2), and by when that must be is 9. What a box that is not ticked keeps back is not
known at all, and the page has to say up to when it does know (``read_to``).

A FAULT THAT IS KNOWN and not mended yet stands in ``KNOWN`` by its name, with where it is
written down. The test fails when another one comes, and when one of these is gone.

Beside the one evening, short ones: the same steps in an order drawn at random from a
fixed seed. ``SEEDS`` names those that go to the database, and some dozens go through the
plugin alone. One that fails can be run by itself:

    pytest "tests/test_an_evening.py::test_a_short_evening_in_any_order[17]"

The database part runs in CI, on PostgreSQL 18, and needs
RATINGS_V4_VALIDATION_DATABASE_URL. The first part needs none: there the plugin's side
of the same evenings is held to 9, and to what the API takes.
"""
from __future__ import annotations

import datetime as dt
import os
import random
from typing import Any, NamedTuple

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://an-evening-test.invalid")

from edfinder_api.config import limiter  # noqa: E402
from tests.helpers import evening as told  # noqa: E402
from tests.helpers.evening import CALLED, HAUL, JOURNAL, PLACE, Evening, Line, Nowhere, on_board, planets, plugin  # noqa: E402
from tests.helpers.held_clock import HeldClock  # noqa: E402

# On the database each takes some seconds, and the whole file is to stay under a minute.
SEEDS = (*range(9), 17)
SEEDS_OF_THE_PLUGIN = range(48)
MINUTE = dt.timedelta(minutes=1)
# The faults that are written down and not mended yet, by what ``hold`` calls them.
KNOWN: dict[str, str] = {
    "last seen, the same list at a building site again": "haul/readings.py, _keep: within the hour an equal list is not "
        "kept again, and for a PC that sends nothing else it is all that says they are there",
}

FAR, NEAR = planets("far"), planets("near")


class Fault(NamedTuple):
    name: str
    step: str
    words: str


# -- the evening -------------------------------------------------------------------------------------


def the_evening(e: Evening) -> None:
    """One explores on the gaming PC, Two hauls on the laptop; and what else an evening has."""
    e.pc("gaming PC", explores=True, tells=True, window=True)
    e.pc("laptop", carrier=True, window=True)
    e.pc("their PC", account=e.them, explores=True, tells=True)
    # Another member has an evening of their own, and goes to bed.
    e.play("Three", "their PC")
    e.jump("Three", "near")
    e.sample("Three", "Osseus Spiralis", NEAR[0], minutes=3)
    e.wait(5)
    e.stop("Three")
    e.pcs["their PC"].close_edmc()

    # One goes out exploring, and Two begins to haul at home. Two's box is not ticked.
    e.play("One", "gaming PC")
    e.jump("One", "far")
    e.scan("One", FAR[0])
    e.play("Two", "laptop")
    e.jump("Two", "home")
    e.claim("Two")
    e.dock("Two", "site")
    e.deliver("Two")
    # One is on foot for half an hour, while Two docks here and there.
    e.sample("One", "Stratum Tectonicas", FAR[0])
    e.wait(4)
    e.dock("Two", "carrier")
    e.carrier_board("Two", listed=True)
    e.move_goods("Two", "steel", 700)
    e.move_goods("Two", "titanium", 300)
    e.move_goods("Two", "steel", -500)
    e.dock("Two", "site")
    e.deliver("Two", 500)
    e.sample("One", "Frutexa Acus", FAR[1], minutes=5, first=False)

    # The member at a page: stops for Two, a planet marked.
    e.send_stops("Two", ["market", "other market"])
    e.mark("630496135763", "done")
    e.jump("Two", "market")
    e.dock("Two", "market")
    e.buy("Two")
    e.jump("Two", "other market")
    e.dock("Two", "other market")
    e.buy("Two")
    e.jump("Two", "home")
    e.dock("Two", "site")
    e.deliver("Two", 200)

    # One comes back and sells, and the site is started again while the sale is on its way.
    e.jump("One", "market")
    e.dock("One", "market")
    e.sell_samples("One")
    e.restart_site()
    e.sell_scans("One")
    e.wait(12)
    # And hauls for the same building site.
    e.jump("One", "home")
    e.dock("One", "site")
    e.deliver("One", 100)

    # Two docks there too, with nothing delivered since. Then onto the carrier, which goes, and
    # Two dies on the way.
    e.dock("Two", "site")
    e.dock("Two", "carrier")
    e.carrier_board("Two", listed=True)
    e.move_goods("Two", "steel", -150)
    e.carrier_jump("Two", "near")
    e.scan("Two", NEAR[1])
    e.sample("Two", "Concha Labiata", NEAR[1], minutes=2)
    e.die("Two")
    e.wait(5)

    # One dies too, on foot, and then the gaming PC sleeps for two hours.
    e.jump("One", "far")
    e.sample("One", "Tubus Compagibus", FAR[2], minutes=4)
    e.die("One", on_foot=True)
    e.sample("One", "Tubus Compagibus", FAR[2], minutes=4)
    e.sample("One", "Tussock Cultro", FAR[2], minutes=4)
    e.sleep("gaming PC", 125)
    e.jump("One", "farther")
    e.wait(4)

    # Two changes over to the gaming PC, and One is somewhere to be seen no more.
    e.stop("Two")
    e.play("Two", "gaming PC")
    e.wait(10)
    e.jump("Two", "near")
    e.scan("Two", NEAR[2])
    e.wait(4)
    # The game crashes, and it is One who enters it next.
    e.stop("Two", look=False, a_word=False)
    e.play("One", "gaming PC")
    e.play("Two", "gaming PC")
    # The laptop's journals come by hand, and once more from its plugin with the box ticked.
    e.upload("laptop")
    e.tick_box("laptop", True)
    e.send_past("laptop")
    # EDMC open, and the game shut, on both.
    e.stop("Two")
    e.wait(40)
    # Its key is cancelled. One plays there, which nobody hears of, until it is uploaded.
    e.cancel_key("laptop")
    e.play("One", "laptop")
    e.jump("One", "far")
    e.sample("One", "Stratum Tectonicas", FAR[3], minutes=4)
    e.wait(5)
    e.upload("laptop")
    e.stop("One")
    # The other member tries what is not theirs. Then it is morning, and the front page is opened.
    e.nothing_on_board("One")
    e.they_try("gaming PC")
    e.wait(7 * 60)
    e.play("Two", "gaming PC")


# -- the same steps in any order ------------------------------------------------------------------------


def a_short_evening(e: Evening, seed: int) -> None:
    """Some of the steps, drawn at random among those that can be taken just then."""
    draw = random.Random(seed)
    for name in ("gaming PC", "laptop"):
        e.pc(name, explores=draw.random() < 0.7, tells=draw.random() < 0.5, carrier=draw.random() < 0.5,
             window=seed % 5 == 0)
    first, second = draw.sample(("gaming PC", "laptop"), 2)
    e.play("One", first)
    if draw.random() < 0.7:
        e.play("Two", second)
    for _ in range(11):
        who = draw.choice(("One", "Two"))
        steps = what_can_be_done(e, who, draw)
        what, *more = draw.choice(steps)
        getattr(e, what)(*more)
    e.wait(10)


def what_can_be_done(e: Evening, who: str, draw: random.Random) -> list[tuple]:
    pilot, both = e.pilots[who], ("gaming PC", "laptop")
    pc = draw.choice(both)
    free = [name for name in both if e.pcs[name].plays is None]
    found: list[tuple] = [("wait", draw.choice((3, 12, 45))), ("restart_edmc", pc), ("restart_site",), ("send_past", pc),
                          ("tick_box", pc, not e.pcs[pc].explores), ("nothing_on_board", who),
                          ("send_stops", who, ["other market"])]
    if pilot.pc is None:
        # In the other one's place, on another PC, or where they were.
        return [*found, *[("play", who, name) for name in both] * 3]
    found += [("stop", who), ("sleep", pilot.pc, draw.choice((20, 130)))]
    found += [("play", who, name) for name in free]
    found += [("jump", who, system) for system in ("home", "market", "near", "far") if system != pilot.system]
    if any(one.pc == pc for one in e.lines):
        found.append(("upload", pc))
    if pilot.system in ("near", "far"):
        place = draw.choice(planets(pilot.system)[:5])
        found += [("scan", who, place)] + [("sample", who, draw.choice(told.SPECIES), place, draw.choice((2, 14)))] * 3
        found.append(("die", who, True))
    if pilot.dock is None:
        found.append(("die", who, False))
    if pilot.system == "home" and pilot.dock != "site":
        found += [("dock", who, "site")] * 2
    if pilot.dock == "site":
        found += [("deliver", who, draw.choice((90, 700)))] * 3
    if pilot.system == "market" and pilot.dock is None:
        found += [("dock", who, "market")] * 2
    if pilot.dock == "market":
        aboard = on_board(e.of(who))
        found += [("sell_samples", who)] * 3 if aboard.samples else []
        found += [("sell_scans", who)] * 2 if aboard.scans else []
    return found


# -- what must hold, after each step -----------------------------------------------------------------------


def hold(e: Evening, everybody: bool = True) -> list[Fault]:
    step = "%d, %s: %s" % (len(e.steps), e.clock.now.strftime("%H:%M:%S"), e.steps[-1])
    found = [("not taken", why) for why in e.refused] + [("another member could", what) for what in e.let_in]
    e.refused.clear()
    e.let_in.clear()
    found += waits_too_long(e)
    found += what_the_window_says(e)
    if e.site.has_pages:
        found += where_they_are(e)
        found += what_is_on_board(e)
        found += what_is_built(e)
        found += the_carrier(e)
        if len(e.steps) % 3 == 0:
            # These change seldom, and what is wrong with one stays wrong.
            found += the_stops(e)
            found += the_pcs(e)
            found += the_marks(e)
            found += the_last_visit(e)
        found += what_is_told(e)
        # Theirs is the same as when it was asked last, so not after every step.
        if everybody and (len(e.steps) % 8 == 0 or e.steps[-1].startswith("another member")):
            found += the_other_member(e)
    return [Fault(name, step, words) for name, words in found]


def asked(e: Evening, path: str, account: str | None = None) -> Any:
    status, answer = e.site.page(account or e.me, "GET", path)
    assert status == 200, (path, status, answer)
    if account is None:
        e.answers[path] = without(answer, OF_THE_KEY)
    return answer


# What moves with each question of a plugin, whatever it asked.
OF_THE_KEY = ("last_used_at", "plugin_heard_at", "plugin_seen_at")


def without(answer: Any, names: tuple[str, ...]) -> Any:
    if isinstance(answer, dict):
        return {name: without(value, names) for name, value in answer.items() if name not in names}
    return [without(one, names) for one in answer] if isinstance(answer, list) else answer


def when(text: str | None) -> dt.datetime | None:
    return None if text is None else dt.datetime.fromisoformat(text)


def ago(e: Evening, at: dt.datetime | None) -> str:
    return "never" if at is None else "%.1f minutes ago" % ((e.clock.now - at) / MINUTE)


def kinds(lines: list[Line]) -> str:
    return ", ".join(sorted({"%s of %s" % (one.line["event"], one.who) for one in lines}))


def waits_too_long(e: Evening) -> list[tuple[str, str]]:
    found = []
    for pc in e.pcs.values():
        if pc.asleep or not pc.open or not pc.live:
            continue
        for door in (HAUL, JOURNAL, PLACE):
            late = [one for one in e.lines if one.pc == pc.name and door in one.due - one.came.keys()
                    and e.clock.now - one.at > e.LATE
                    and (pc.trouble is None or e.clock.now - pc.trouble > e.AFTER_TROUBLE)]
            if late:
                found.append(("waits too long, " + door, "%d lines on the %s, the oldest from %s: %s; it says %s" % (
                    len(late), pc.name, ago(e, late[0].at), kinds(late), pc.said[-1:])))
    return found


def what_the_window_says(e: Evening) -> list[tuple[str, str]]:
    """The line in EDMC never speaks of an error, and of a refusal only once the key is cancelled."""
    found = []
    for pc in e.pcs.values():
        new, pc.said = pc.said, pc.said[-1:]
        found += [("the plugin's window", "the %s: %s" % (pc.name, said)) for said in new[pc.read:]
                  if "error" in said or pc.live and ("refused" in said or "not accepted" in said or "not linked" in said)]
        pc.read = len(pc.said)
    return found


def places_known(e: Evening, who: str) -> list[tuple[dt.datetime, str]]:
    """When and where the site has been told that they were: by each line in their journals
    that names a system, each place the plugin was to tell, and each list of a building site
    they docked at."""
    return sorted((one.at, e.true_place(who, one.at) or "") for one in e.of(who) if (
        JOURNAL in one.came and "SystemAddress" in one.line or PLACE in one.came
        or one.line["event"] == plugin.DEPOT and HAUL in one.came))


def where_they_are(e: Evening) -> list[tuple[str, str]]:
    found = []
    answer = asked(e, "/api/v1/exobiology/last-seen")
    said = {one["commander"].removeprefix("Test Commander "): one for one in answer["commanders"]}
    if set(said) != {"One", "Two"}:
        return [("last seen, who", "it names %s" % sorted(said))]
    seen = {who: when(one["seen_at"]) for who, one in said.items()}
    for who, one in said.items():
        known, at = places_known(e, who), seen[who]
        if one["system"] is None or at is None:
            if known:
                found.append(("last seen, nowhere", "%s was told of %d times" % (who, len(known))))
            continue
        if not known:
            found.append(("last seen, by nothing", who))
            continue
        place, true = CALLED[int(one["system"]["id64"])], e.true_place(who, at)
        if place != true:
            found.append(("last seen, somewhere they had left", "%s in %s %s, by the %s, and was in %s then" % (
                who, place, ago(e, at), one["source"], true)))
        if known[-1][1] != place or known[-1][0] - at > MINUTE:
            again = known[-1][1] == place and known[-1][0] - at < dt.timedelta(hours=1) and one["source"] == "construction_site"
            found.append(("last seen, the same list at a building site again" if again
                          else "last seen, an older place than it was told", "%s in %s %s, by the %s, and it was told of %s %s" % (
                who, place, ago(e, at), one["source"], known[-1][1], ago(e, known[-1][0]))))
    found += who_has_stopped(e, said)
    newest = max((one for one in seen.values() if one is not None), default=None)
    if newest is not None and when(answer["seen_at"]) != newest:
        found.append(("last seen, the first is not the newest", "%s and %s" % (ago(e, when(answer["seen_at"])), ago(e, newest))))
    return found


# How late the site may know who plays: three minutes after the last word of a PC that
# sleeps or whose EDMC is closed (edfinder_api/playing.py, HOLDS), and with the time
# between two questions. After a start of the site, or trouble, six minutes more.
KNOWN_LATE = 5 * MINUTE
ALL_ASKED = 9 * MINUTE


def taken_over(e: Evening, name: str | None) -> bool:
    """Another one plays there now, and the site has been told: it knows at once. Not when it has
    just been started: then lines of the last five minutes, sent again as EDMC is started too,
    are all it has of the one who left."""
    pc = e.pcs[name] if name else None
    return pc is not None and pc.plays is not None and pc.live and pc.open and not pc.asleep and (
        e.clock.now - e.site_started > ALL_ASKED) and (pc.trouble is None or e.clock.now - pc.trouble > ALL_ASKED)


def who_has_stopped(e: Evening, said: dict) -> list[tuple[str, str]]:
    """Who plays is known by the plugin's own question, whatever its boxes are. So a page never
    goes by one who has stopped while the other plays."""
    found = []
    for who, one in said.items():
        plays, pilot, since = one["plays"], e.pilots[who], e.clock.now - e.changed[who]
        pc = pilot.pc and e.pcs[pilot.pc]
        heard_of = pc and pc.live and pc.open and not pc.asleep
        settled = since > KNOWN_LATE and e.clock.now - e.site_started > ALL_ASKED
        if plays is None:
            if settled:
                found.append(("who plays, not known", "%s, %s" % (who, ago(e, e.changed[who]))))
        elif heard_of and not plays["now"]:
            if settled and (pc.trouble is None or e.clock.now - pc.trouble > ALL_ASKED):
                found.append(("who plays, said to have stopped", "%s plays on the %s since %s" % (who, pc.name, ago(e, e.changed[who]))))
        elif plays["now"] and pilot.pc is None and taken_over(e, pilot.last_pc) and since > MINUTE / 2:
            found.append(("who plays, stopped and gone by", "%s, whose place at the %s another has taken" % (who, pilot.last_pc)))
        elif plays["now"] and not heard_of and since > KNOWN_LATE:
            found.append(("who plays, stopped and said to play", "%s, who is not heard of since %s" % (who, ago(e, e.changed[who]))))
        elif plays["now"] and heard_of and plays["pc"] != pc.name and since > KNOWN_LATE:
            found.append(("who plays, on which PC", "%s on the %s, and it says %s" % (who, pc.name, plays["pc"])))
    return found


def what_is_on_board(e: Evening) -> list[tuple[str, str]]:
    found = []
    answer = asked(e, "/api/v1/exobiology/my-samples")
    said = {(one["commander"] or "").removeprefix("Test Commander "): one for one in answer["holdings"]}
    for who in ("One", "Two"):
        one, lines = said[who], [line for line in e.of(who) if JOURNAL in line.came]
        true = on_board(lines, e.said_nothing.get(who, ()))
        newest = max((line.at for line in lines), default=None)
        if when(one["read_to"]) != newest:
            found.append(("on board, up to when", "%s: %s, and %s was told" % (
                who, ago(e, when(one["read_to"])), ago(e, newest))))
        # What the journals are whole for is held exactly; with a part missing, the site may
        # put what is from before it apart ("older"), and lets it go with the next sale.
        aboard = [(sample["name"], sample["worth_cr"]) for sample in one["samples"]]
        apart = [sample["name"] for older in one["older"] for sample in older["samples"]]
        should = sorted((species, pays) for (species, _), pays in true.samples.items())
        names = [species for species, _ in should]
        missing = [line for line in e.of(who) if line.line["event"] in plugin.EXPLORED and JOURNAL not in line.came
                   and newest is not None and line.at < newest]
        if len(aboard) + len(apart) > len(names) or not set(name for name, _ in aboard) | set(apart) <= set(names):
            found.append(("on board, what is sold or lost", "%s: %s and apart %s, and it was told of %s" % (
                who, sorted(aboard), sorted(apart), should)))
        elif not missing and sorted(aboard) != should:
            found.append(("on board, not all of it", "%s: %s and apart %s, and it was told of %s" % (
                who, sorted(aboard), sorted(apart), should)))
        # That lines are missing is said only when they are, and never of more than there are.
        kept_back = [line for line in missing if any(what == "sampled" for what, *_ in line.means)]
        for sale in one["unseen"]:
            before = [line for line in kept_back if line.at < when(sale["sold_at"]) + dt.timedelta(hours=1)]
            if sale["samples"] > len(before):
                found.append(("on board, sold and never seen", "%s: %d sold %s, and %d were kept from it" % (
                    who, sale["samples"], ago(e, when(sale["sold_at"])), len(before))))
        if one["samples_cr"] != sum(pays for _, pays in aboard):
            found.append(("money, the sum of what is on board", who))
        bodies = one["scans"]["bodies"] + sum(older["bodies"] for older in one["older"])
        if bodies > len(true.scans) or not missing and bodies < len(true.scans - true.doubted):
            found.append(("on board, scans", "%s: %d bodies, and it was told of %d" % (who, bodies, len(true.scans))))
        paid = {income["month"]: [income["samples_cr"], income["scans_cr"]] for income in one["income"]}
        if paid != true.paid:
            found.append(("money, what was earned", "%s: %s, and it was told of %s" % (who, paid, true.paid)))
        if when(one["last_death"] and one["last_death"]["at"]) != true.died_at:
            found.append(("last death", who))
        # To say on a page that this is today's, nothing of theirs may be known to be missing.
        if one["by_plugin"] and newest is not None and any(line.by_hand and line.at == newest for line in lines):
            found.append(("on board, by the plugin", "%s: the newest line came by hand" % who))
    both, each = said[""], (said["One"], said["Two"])
    for sums in ("samples_total", "samples_cr", "total_cr"):
        if both[sums] != sum(one[sums] for one in each):
            found.append(("money, both together", "%s: %d, and apart %s" % (sums, both[sums], [one[sums] for one in each])))
    return found


def what_is_built(e: Evening) -> list[tuple[str, str]]:
    found = []
    answer = asked(e, "/api/v1/haul")
    known = [one for one in e.lines if HAUL in one.came and e.pilots[one.who].account == e.me]
    needs = told.still_needed(known)
    builds = {one["market_id"]: one for one in answer["builds"]}
    if needs is None:
        return [("building sites, by nothing", "%d are listed" % len(builds))] if builds else []
    if set(builds) != {told.THE_SITE["id"]}:
        return [("building sites, which", "%d are listed" % len(builds))]
    (build,) = builds.values()
    left = {good["symbol"]: good["left"] for good in build["needs"]["goods"] if good["left"]}
    if left != needs:
        found.append(("tonnes, still to deliver", "%d t of %d goods, and the newest list has %d t of %d; it was read %s" % (
            sum(left.values()), len(left), sum(needs.values()), len(needs), ago(e, when(build["read_at"])))))
    if build["needs"]["left_t"] != sum(left.values()) or answer["together"]["left_t"] != sum(left.values()):
        found.append(("tonnes, the sum", "%d and %d, and the goods are %d" % (
            build["needs"]["left_t"], answer["together"]["left_t"], sum(left.values()))))
    goods = told.carrier_goods(known)
    counted = {one["callsign"]: one["goods"] for one in answer["carriers"]}
    if (goods is not None or counted) and counted != {told.CALLSIGN: goods}:
        found.append(("tonnes, on the carrier", "%s, and it was told of %s" % (counted, goods)))
    # The small window beside the game asks once a minute, and shows what either PC delivered.
    for pc in e.pcs.values():
        if pc.plays and pc.open and pc.live and not pc.asleep and pc.account == e.me and pc.window.answer and (
                pc.trouble is None or e.clock.now - pc.trouble > 12 * MINUTE):
            some_time_ago = told.still_needed(one for one in known if one.came[HAUL] <= e.clock.now - 2 * MINUTE)
            if some_time_ago and pc.window.answer.left > sum(some_time_ago.values()):
                found.append(("tonnes, in the window beside the game", "%d t on the %s, and %d t two minutes ago" % (
                    pc.window.answer.left, pc.name, sum(some_time_ago.values()))))
    return found


def the_carrier(e: Evening) -> list[tuple[str, str]]:
    found = []
    answer = asked(e, "/api/v1/haul/carriers")["carriers"]
    named = any(one.line["event"] == "CarrierStats" and HAUL in one.came for one in e.lines)
    if len(answer) != int(named):
        return [("carrier, how many", "%d" % len(answer))]
    for one in answer:
        # It is known to be theirs from the first time its own status line comes.
        first = min(line.at for line in e.lines if line.line["event"] == "CarrierStats" and HAUL in line.came)
        known = sorted((line.at, more[0]) for line in e.lines for what, *more in line.means if what == "carrier is in" and (
            HAUL in line.came and line.at >= first or JOURNAL in line.came and line.line["event"] == "CarrierJump"))
        at = when(one["seen_at"])
        if at is None:
            if known:
                found.append(("carrier, nowhere", "it was told of %d times" % len(known)))
            continue
        place = CALLED[int(one["system_id64"])]
        if place != e.true_carrier(at):
            found.append(("carrier, somewhere it had left", "%s %s, and it was in %s" % (place, ago(e, at), e.true_carrier(at))))
        if known and known[-1][0] > at:
            found.append(("carrier, an older place than it was told", "%s, and it was told of %s" % (
                ago(e, at), ago(e, known[-1][0]))))
        if one["jump"] and e.clock.now - when(one["jump"]["leaves_at"]) > 5 * MINUTE and any(
                line.line["event"] == "CarrierJump" and JOURNAL in line.came for line in e.lines):
            found.append(("carrier, about to jump", "since %s" % ago(e, when(one["jump"]["leaves_at"]))))
    return found


def the_stops(e: Evening) -> list[tuple[str, str]]:
    found = []
    routes = {one["commander"]: one for one in asked(e, "/api/v1/route")["routes"]}
    for who in ("One", "Two"):
        pilot, one = e.pilots[who], routes.get(e.pilots[who].fid)
        sent = bool(pilot.stops or pilot.behind)
        if (one is not None) != sent:
            found.append(("stops, whose", who))
        elif one is not None and one["done"] != pilot.behind:
            found.append(("stops, behind them", "%s: %d, and it is %d" % (who, one["done"], pilot.behind)))
    return found


def the_pcs(e: Evening) -> list[tuple[str, str]]:
    found = []
    listed = {one["label"]: one for one in asked(e, "/api/v1/plugin/keys") if one["revoked_at"] is None}
    mine = {pc.name: pc for pc in e.pcs.values() if pc.account == e.me and pc.live}
    if set(listed) != set(mine):
        return [("PCs, which", "%s" % sorted(listed))]
    for name, pc in mine.items():
        said = {one["name"].removeprefix("Test Commander "): one for one in listed[name]["commanders"]}
        came = {who: [one for one in e.of(who) if one.pc == name and one.came.keys() - ({JOURNAL} if one.by_hand else set())]
                for who in ("One", "Two")}
        if set(said) != {who for who, lines in came.items() if lines}:
            found.append(("PCs, who plays there", "%s: %s" % (name, sorted(said))))
            continue
        for who, one in said.items():
            newest = max(line.at for line in came[who])
            if abs(when(one["game_at"]) - newest) > MINUTE:
                found.append(("PCs, when the game last came", "%s, %s: %s, and it was %s" % (
                    name, who, ago(e, when(one["game_at"])), ago(e, newest))))
            # The box is ticked, has been since they last started there, and nothing waits.
            if (one["sends_no_exploration"] or one["silent_until"]) and pc.explores and pc.ticked_at <= min(
                    line.at for line in came[who]) and not any(JOURNAL in line.due - line.came.keys() for line in came[who]):
                found.append(("PCs, said to send no exploration", "%s, %s" % (name, who)))
    return found + what_may_be_sold(e, listed)


def what_may_be_sold(e: Evening, listed: dict[str, dict]) -> list[tuple[str, str]]:
    found = []
    answer = asked(e, "/api/v1/exobiology/my-samples")
    for who, name in ((who, name) for who in ("One", "Two") for name in listed):
        since = when(next(one["samples_since"] for one in answer["holdings"] if one["commander"] == "Test Commander " + who))
        pc, there = e.pcs[name], [line for line in e.of(who) if line.pc == name and since is not None and line.at > since]
        gone = [line for line in there if line.line["event"] in ("SellOrganicData", "Died") and JOURNAL not in line.due | line.came.keys()]
        # The site has heard of them there while it knew of the empty box. Once that is ticked and
        # something has come, it cannot tell that not all has.
        known = max(e.site_started, pc.ticked_at) + ALL_ASKED
        heard_of = [line for line in there if HAUL in line.came and line.came[HAUL] > known]
        if gone and heard_of and not pc.explores and not any(line.by_hand for line in there):
            silent = when(next(one["silent_until"] for one in listed[name]["commanders"] if one["name"] == "Test Commander " + who))
            if silent is None or silent <= since:
                found.append(("on board, sold on a PC that does not send", "%s, %s: %s, and the oldest is from %s" % (
                    name, who, ago(e, silent), ago(e, since))))
    return found


def the_marks(e: Evening) -> list[tuple[str, str]]:
    marks = asked(e, "/api/v1/marks?kinds=planet")["marks"].get("planet", {})
    return [] if marks == e.marks[e.me] else [("marks", "%s, and it is %s" % (marks, e.marks[e.me]))]


def the_last_visit(e: Evening) -> list[tuple[str, str]]:
    """The front page, open all evening: nothing is new until they have been away for six hours."""
    since, answer = e.comes_home()
    found = []
    if when(answer["since"]) != since:
        found.append(("the last visit", "since %s, and it is %s" % (ago(e, when(answer["since"])), ago(e, since))))
    if any(answer[what] for what in ("lived_in", "fights", "claimed", "shared")):
        found.append(("the last visit, news of nobody's", str(answer)))
    return found


# The counters that the open page watches for each of its questions, as the web says
# them beside the question (whileOpen, whenChanged).
WATCHED = {
    "/api/v1/exobiology/last-seen": ("place", "playing"), "/api/v1/exobiology/my-samples": ("sold", "flown"),
    "/api/v1/haul": ("haul", "pcs"), "/api/v1/haul/carriers": ("carriers",), "/api/v1/route": ("stops",),
    "/api/v1/marks?kinds=planet": ("marks",), "/api/v1/plugin/keys": ("pcs", "playing")}


def what_is_told(e: Evening) -> list[tuple[str, str]]:
    """Read after the pages: nothing is sent between the two."""
    told_now = asked(e, "/api/v1/changes")
    answers, e.answers = e.answers, {}
    found = []
    for path, new in answers.items():
        old, told_before = e.before.get(path, (None, None))
        e.before[path] = new, told_now
        if path not in WATCHED or told_before is None or told_before["start"] != told_now["start"]:
            continue
        if path == "/api/v1/route":
            # Whom stops can be sent to is for the moment of sending.
            old, new = without(old, ("commanders",)), without(new, ("commanders",))
        if path == "/api/v1/exobiology/my-samples":
            # That they were seen since is told late: much is read for this answer, and it is
            # asked again for what is on board (features/exobiology/aboard.ts).
            old, new = without(old, ("seen_at",)), without(new, ("seen_at",))
        old, new = who_plays(old), who_plays(new)
        if old != new and all(
                told_before["playing"] == told_now["playing"] if kind == "playing"
                else told_before["counts"].get(kind, 0) == told_now["counts"].get(kind, 0) for kind in WATCHED[path]):
            found.append(("an open page is not told, " + path, difference(old, new)))
    return found


def who_plays(answer: Any) -> Any:
    """Of one who does not play, or of whom it is not known yet, only that: from the one to the
    other it goes by time alone, and since when is told anew by each start of the site."""
    if isinstance(answer, dict):
        return {name: None if name == "plays" and not (value and value["now"]) else who_plays(value)
                for name, value in answer.items()}
    return [who_plays(one) for one in answer] if isinstance(answer, list) else answer


def difference(old: Any, new: Any, where: str = "") -> str:
    """The first place where two answers differ."""
    if isinstance(old, dict) and isinstance(new, dict) and old.keys() == new.keys():
        return next((difference(old[name], new[name], "%s.%s" % (where, name)) for name in old if old[name] != new[name]), "")
    if isinstance(old, list) and isinstance(new, list) and len(old) == len(new):
        return next((difference(one, other, "%s[%d]" % (where, at)) for at, (one, other) in enumerate(zip(old, new, strict=True))
                     if one != other), "")
    return "%s: %s, and it was %s" % (where, str(new)[:200], str(old)[:200])


THEIR_PAGES = ("/api/v1/exobiology/last-seen", "/api/v1/exobiology/my-samples", "/api/v1/haul", "/api/v1/haul/carriers",
               "/api/v1/route", "/api/v1/marks?kinds=planet", "/api/v1/plugin/keys")


def the_other_member(e: Evening) -> list[tuple[str, str]]:
    """What they are told is the same as before, once they have gone to bed."""
    pc = e.pcs.get("their PC")
    if pc is not None and pc.open:
        return []
    now = {path: who_plays(without(asked(e, path, e.them), OF_THE_KEY)) for path in THEIR_PAGES}
    before, e.theirs = e.theirs or now, now
    return [("another member", path + difference(before[path], now[path]))
            for path in THEIR_PAGES if now[path] != before[path]]


# -- without a database: the plugin's side of it ----------------------------------------------------------------


def played(site: Any, clock: HeldClock, folder: Any, number: int, script: Any, everybody: bool = True) -> list[Fault]:
    found: list[Fault] = []
    script(Evening(site, clock, folder, number, lambda e: found.extend(hold(e, everybody))))
    return found


def in_words(found: list[Fault]) -> str:
    """Each fault once, with the first step it shows at and how often it does."""
    first: dict[str, Fault] = {}
    for one in found:
        first.setdefault(one.name, one)
    return "\n".join("%s (%d times)\n    first at step %s\n    %s" % (
        name, sum(other.name == name for other in found), one.step, one.words) for name, one in first.items())


@pytest.fixture
def clock(monkeypatch):
    held = HeldClock(told.STARTS)
    held.of_the_api(monkeypatch)
    return held


def test_the_plugin_sends_all_of_the_evening_in_time(clock, tmp_path):
    found = played(Nowhere(), clock, tmp_path, 0, the_evening)
    assert not found, "\n" + in_words(found)


@pytest.mark.parametrize("seed", SEEDS_OF_THE_PLUGIN)
def test_the_plugin_sends_all_of_a_short_evening_in_time(clock, tmp_path, seed):
    found = played(Nowhere(), clock, tmp_path, 0, lambda e: a_short_evening(e, seed))
    assert not found, "\n" + in_words(found)


# -- with one: what the pages say ----------------------------------------------------------------------------------

pg = pytest.mark.db


@pytest.fixture(scope="module")
def evening_database():
    from tests import test_v3_derived_product_publication as publication
    from tests.helpers import finder_seed
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as database:
        connection = database[0]
        for name in finder_seed.migration_names():
            connection.execute((publication.MIGRATIONS / name).read_text(encoding="utf-8"))
        HeldClock(told.STARTS).hold(connection)
        yield connection


@pytest.fixture
def site(evening_database, clock, monkeypatch):
    clock.database = evening_database
    clock.put(told.STARTS)
    monkeypatch.setattr(limiter, "enabled", False)
    real = told.Site(evening_database, monkeypatch, clock)
    yield real
    real.end()


@pg
def test_after_every_step_of_the_evening_the_pages_say_what_is_so(site, clock, tmp_path):
    found = played(site, clock, tmp_path, 0, the_evening)
    new = [one for one in found if one.name not in KNOWN]
    assert not new, "\n" + in_words(new)
    gone = set(KNOWN) - {one.name for one in found}
    assert not gone, "mended, so take it out of KNOWN: %s" % sorted(gone)


@pg
@pytest.mark.parametrize("seed", SEEDS)
def test_a_short_evening_in_any_order(site, clock, tmp_path, seed):
    found = played(site, clock, tmp_path, seed + 1, lambda e: a_short_evening(e, seed), everybody=False)
    new = [one for one in found if one.name not in KNOWN]
    assert not new, "\n" + in_words(new)
