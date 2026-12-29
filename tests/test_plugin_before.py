"""A system the member has been in before, on any PC of theirs: what the plugin says of the samples they
took there then, whatever became of them (apps/edmc-plugin/EDFinder/edfinder_life.py, ``Planets.before``), by
ED-Finder's answer (exobiology/unsold_now.py, ``before_here``; routers/my_route.py).

The case, as a member met it on 29 December 2026 and here on a real system near Eta Carinae: one planet
with a well paid kind and a small one, and another with a small one alone. They sampled the well paid kind
on one PC, flew on and sold it. Then they came back on their other PC, whose game has no line of any of
that, and whose plugin showed the kinds with empty boxes and their pay, and named the other planet next.

The samples and the sales are the real lines of tests/helpers/my_journal.py, CHANGED to these planets and
times. The second PC's lines are PUT TOGETHER from the game's own field names: each helper says so.
"""
from __future__ import annotations

import json

import pytest

from edfinder_api.exobiology import my_samples, unsold_now
from edfinder_api.routers import my_route
from tests.helpers import my_journal as j
from tests.test_edmc_plugin import MY_FID, jumped, plugin, scanned
from tests.test_plugin_life import MAP

panels, planets_table = plugin.having("Sampled")[0], plugin.having("ROWS_MOST")[0]
THERE, NAME = int(j.WU_F_A2[0]), j.WU_F_A2[2]
FIRST, OTHER = j.WU_F_A2[1], j.WU_F_A3[1]
AWAY = int(j.YU_P_D4[0])
MINUTE = "2026-12-20T19:{:02}:00Z".format
LATER = "2026-12-24T19:{:02}:00Z".format
GOOD, SMALL_ONE = "Stratum Tectonicas", "Bacterium Aurasus"
NAMES = {str(FIRST): "%s %s" % (NAME, j.WU_F_A2[3]), str(OTHER): "%s %s" % (NAME, j.WU_F_A3[3])}
# A member's own limit for a small kind, in credits with the first-time bonus. Until the game names the species,
# a Bacterium there may be one of 8.4 million, which is 42 with the bonus: under this it is small whichever it is.
LIMIT = 50_000_000


def sampled(species: str, place=j.WU_F_A2, minute: int = 0, at=MINUTE) -> "list[dict]":
    """The three lines of one sample."""
    return [j.sampled(species, place, at(minute + step), stage, logged=False) for step, stage in enumerate(("Log", "Sample", "Analyse"))]


def site_says(*lines, seen_in: int = THERE, left: int = 0, said=()) -> dict:
    """ED-Finder's answer with the stops, by its own code, once it has these lines of every PC of the member's
    and has seen them in ``seen_in``. ``left``: on so many planets there they counted more life than they took."""
    rows = j.rows(list(lines))
    mine = my_samples.carried(rows, said=said)
    before = my_samples.became(rows, mine.samples, said)
    here = unsold_now.Here(str(seen_in), before.get(str(seen_in), ()), NAMES, left)
    answer = my_route.PluginUnsold(
        worth_cr=1, samples=len(mine.samples), as_of=max(j.written_at(line) for line in lines) if lines else None,
        sampled=my_route._sampled(my_samples.sampled_last(mine)), before_in=here.system_id64, before=my_route._before(here),
        left_before=here.left)
    return json.loads(answer.model_dump_json())


def honk(count: int = 11, system: int = THERE) -> dict:
    """PUT TOGETHER from the game's field names: the honk in a system whose bodies are all known already."""
    return {"timestamp": LATER(1), "event": "FSSDiscoveryScan", "Progress": 1.0, "BodyCount": count, "SystemName": NAME, "SystemAddress": system}


def mapped(number: int, name: str, *kinds: str) -> dict:
    """The game's real line for a mapped planet, CHANGED to this planet and these kinds. The game writes it once more
    when they come near a planet they mapped before."""
    genera = {"Stratum": "Stratum", "Bacterium": "Bacterial"}
    return {**MAP, "timestamp": LATER(5), "SystemAddress": THERE, "BodyID": number, "BodyName": "%s %s" % (NAME, name),
            "Signals": [{"Type": plugin.BIOLOGICAL, "Count": len(kinds)}],
            "Genuses": [{"Genus": "$Codex_Ent_%s_Genus_Name;" % genera[one], "Genus_Localised": one} for one in kinds]}


def landed(number: int) -> dict:
    """PUT TOGETHER from the game's field names."""
    return {"timestamp": LATER(9), "event": "Touchdown", "SystemAddress": THERE, "BodyID": number, "OnPlanet": True,
            "Body": NAMES[str(number)]}


def arrives(*more, under: int = LIMIT) -> "plugin.Life":
    """The second PC: its game says that they jumped in and honked, and nothing of any planet."""
    life = plugin.Life()
    life.small_under = lambda: under
    for line in (jumped(THERE, name=NAME, timestamp=LATER(0)), honk(), *more):
        life.line(MY_FID, line)
    return life


def kinds(life) -> "list[tuple[str, int, bool, str, str]]":
    here = life.spots_now(4)[0]
    return [(kind.name, kind.taken, kind.done, kind.said, kind.pays) for kind in here.kinds] if here is not None else []


ON_ONE_PC = [*sampled(GOOD), j.sale([GOOD], MINUTE(30))]
AT_THE_PLANET = (mapped(FIRST, "A 2", "Bacterium", "Stratum"), landed(FIRST))


# -- the case ------------------------------------------------------------------------------------


def test_sampled_and_sold_on_one_pc_and_back_there_on_the_other_it_is_done_and_says_sold():
    life = arrives(*AT_THE_PLANET)
    # Before ED-Finder has said anything, and from one that says nothing of it: empty boxes, and both kinds to take.
    older = {name: value for name, value in site_says(*ON_ONE_PC).items() if name not in ("before_in", "before", "left_before")}
    life.elsewhere(MY_FID, older)
    name, taken, done, said, pays = kinds(life)[0]
    assert (name, taken, done, said) == ("Stratum", 0, False, "") and pays
    whole = life.spots_now(4)[0]
    assert whole.left == 2
    told = []
    life.changed = lambda: told.append(1)
    life.looked()
    life.elsewhere(MY_FID, site_says(*ON_ONE_PC))
    assert told == [1]
    # Full boxes, and a word in the place of what it pays; the small one is as it was.
    assert kinds(life) == [("Bacterium", 0, False, "", kinds(life)[0][4]), (GOOD, 3, True, "sold", "")]
    here = life.spots_now(4)[0]
    assert here.left == 1 and here.kinds[0].small and here.kinds[0].pays
    # The sum at the top is of what is left: the small kind alone.
    bacterium = plugin.Planets._kind(plugin.Planet(), {"Genus": "$Codex_Ent_Bacterial_Genus_Name;"})
    assert here.pays == bacterium.paid(5).words() != whole.pays
    # The same answer a minute later changes nothing, and the window is not told again.
    life.looked()
    life.elsewhere(MY_FID, site_says(*ON_ONE_PC))
    assert told == [1] and life.spots_now(4)[0] == here


def test_nothing_is_offered_there_and_one_line_says_why_so_that_the_next_system_leads():
    """Their game writes no scan in a system that it has all of: so nothing here said that all was done."""
    life = arrives()
    assert life.lines_now() == [] and life.done_in() is None
    life.elsewhere(MY_FID, site_says(*ON_ONE_PC))
    assert life.lines_now() == ["You sampled all of it here before"]
    assert life.spots_now(4)[1:] == ([], "", "You sampled all of it here before")
    assert life.done_in() == THERE
    # Life they counted then on another planet, and left: that is said, and the next system leads all the same.
    left = arrives()
    left.elsewhere(MY_FID, site_says(*ON_ONE_PC, left=1))
    assert left.lines_now()[-1] == "You sampled here before, and left life on 1 planet" and left.done_in() == THERE
    two = arrives()
    two.elsewhere(MY_FID, site_says(*ON_ONE_PC, left=2))
    assert two.lines_now()[-1] == "You sampled here before, and left life on 2 planets"
    # Near the planet its small kind is named: only small kinds are left, and no planet is offered for them.
    for line in (*AT_THE_PLANET, {"timestamp": LATER(12), "event": "LeaveBody", "SystemAddress": THERE, "BodyID": FIRST}):
        life.line(MY_FID, line)
    assert [line for line in life.lines_now() if "Then" in line or "more planet" in line] == []
    assert life.lines_now()[-1].startswith("Only small kinds left here: 1 on A 2") and life.done_in() == THERE
    # They map the other planet, which has a small kind alone: it is not named next, nor counted as one more.
    for line in (scanned("A 3", OTHER, StarSystem=NAME, SystemAddress=THERE, BodyName=NAMES[str(OTHER)], ScanType="Detailed"),
                 mapped(OTHER, "A 3", "Bacterium")):
        life.line(MY_FID, line)
    assert life.lines_now()[-1].startswith("Only small kinds left here: 2 on 2 planets") and life.done_in() == THERE
    assert life.spots_now(4)[1] == []


def test_on_the_visit_they_are_on_nothing_is_said_to_be_from_before():
    """This PC's game wrote the sample itself: ED-Finder's word of it, a minute later, is no news of an earlier visit."""
    now = sampled(GOOD, at=LATER, minute=20)
    life = arrives(mapped(FIRST, "A 2", "Stratum"), landed(FIRST), *now,
                   {"timestamp": LATER(30), "event": "LeaveBody", "SystemAddress": THERE, "BodyID": FIRST})
    before = life.lines_now()
    life.elsewhere(MY_FID, site_says(*now))
    assert life.lines_now() == before == [] and life.done_in() is None
    # On the other PC the same answer is of a visit that its game never saw.
    other = arrives()
    other.elsewhere(MY_FID, site_says(*now))
    assert other.lines_now() == ["You sampled all of it here before"]


def test_without_the_sites_word_of_it_the_planet_was_offered_whole():
    """What a plugin did until 0.25.2, and what this one does where ED-Finder cannot say."""
    life = arrives(*AT_THE_PLANET)
    life.elsewhere(MY_FID, {**site_says(*ON_ONE_PC), "before": [], "left_before": 0})
    assert life.spots_now(4)[0].left == 2 and life.done_in() is None
    assert not any("before" in line for line in life.lines_now())


# -- what became of it ---------------------------------------------------------------------------


def test_what_a_death_took_is_there_to_take_again_and_says_so():
    lost = [*sampled(GOOD), j.changed(j.DIED, MINUTE(30))]
    life = arrives(*AT_THE_PLANET)
    life.elsewhere(MY_FID, site_says(*lost))
    by_name = {name: (taken, done, said, bool(pays)) for name, taken, done, said, pays in kinds(life)}
    assert by_name[GOOD] == (0, False, "lost before", True)
    assert life.spots_now(4)[0].left == 2 and life.done_in() is None
    assert not any("here before" in line for line in life.lines_now())
    # Known by ED-Finder's word alone, the planet is offered, by the name their journals have for it.
    fresh = arrives()
    fresh.elsewhere(MY_FID, site_says(*lost))
    assert fresh.lines_now()[0].startswith("A 2: 1 life signal") and fresh.done_in() is None
    # They take it again here: it is begun, and then done, with no word of before.
    for line in sampled(GOOD, at=LATER, minute=20):
        life.line(MY_FID, line)
        life.elsewhere(MY_FID, site_says(*lost))
    assert {name: (taken, done, said) for name, taken, done, said, _ in kinds(life)}[GOOD] == (3, True, "")


def test_what_is_on_board_is_done_and_what_nobody_can_say_of_is_no_longer_on_board():
    life = arrives(*AT_THE_PLANET)
    life.elsewhere(MY_FID, site_says(*sampled(GOOD)))
    name, taken, done, said, pays = kinds(life)[-1]
    assert (name, taken, done, said) == (GOOD, 3, True, "") and pays
    # Then they sell it, on whichever PC: the same kind says so.
    life.elsewhere(MY_FID, site_says(*ON_ONE_PC))
    assert kinds(life)[-1] == (GOOD, 3, True, "sold", "")
    # Off the board with no line that says how: they said that nothing was on board.
    said_at = [j.written_at(j.changed(j.DIED, MINUTE(40)))]
    gone = arrives(*AT_THE_PLANET)
    gone.elsewhere(MY_FID, site_says(*sampled(GOOD), said=said_at))
    assert kinds(gone)[-1] == (GOOD, 3, True, "no longer on board", "")
    # A death that ED-Finder hears of later takes what its own word had marked, and nothing else.
    died = arrives(*AT_THE_PLANET)
    died.elsewhere(MY_FID, site_says(*sampled(GOOD)))
    died.elsewhere(MY_FID, site_says(*sampled(GOOD), j.changed(j.DIED, MINUTE(30))))
    assert {name: (taken, done, said) for name, taken, done, said, _ in kinds(died)}[GOOD] == (0, False, "lost before")


def test_this_pcs_own_game_stands_whatever_an_answer_says():
    """The rule of 0.25.1: an answer never unmarks what this PC's own game says."""
    lost = site_says(*sampled(GOOD), j.changed(j.DIED, MINUTE(30)))
    # Done here, by the game's own lines, after ED-Finder's newest: its "lost" is of an older one.
    life = arrives(*AT_THE_PLANET, *sampled(GOOD, at=LATER, minute=20))
    life.elsewhere(MY_FID, lost)
    assert {name: (taken, done, said) for name, taken, done, said, _ in kinds(life)}[GOOD] == (3, True, "")
    # Begun here: it stays begun, whatever was sold before.
    begun = arrives(*AT_THE_PLANET, *sampled(GOOD, at=LATER, minute=20)[:2])
    begun.elsewhere(MY_FID, site_says(*ON_ONE_PC))
    assert {name: (taken, done, said) for name, taken, done, said, _ in kinds(begun)}[GOOD] == (2, False, "")
    # Sold before, and they take it again all the same: the game's own lines count.
    again = arrives(*AT_THE_PLANET)
    again.elsewhere(MY_FID, site_says(*ON_ONE_PC))
    again.line(MY_FID, sampled(GOOD, at=LATER, minute=20)[0])
    assert {name: (taken, done, said) for name, taken, done, said, _ in kinds(again)}[GOOD] == (1, False, "")
    # They die here with nothing of it on board: what was sold stays done.
    died = arrives(*AT_THE_PLANET)
    died.elsewhere(MY_FID, site_says(*ON_ONE_PC))
    died.line(MY_FID, {"timestamp": LATER(30), "event": "Died"})
    assert died.lines_now() == ["Only small kinds left here: 1 on A 2, 5 to 42 M with the bonus"]


def test_an_answer_for_another_system_waits_until_they_are_there():
    """ED-Finder may be a jump behind, or ahead of what this PC's game has said."""
    life = plugin.Life()
    life.line(MY_FID, jumped(AWAY, name=j.YU_P_D4[2]))
    life.elsewhere(MY_FID, site_says(*ON_ONE_PC))
    assert life.lines_now() == []
    for line in (jumped(THERE, name=NAME, timestamp=LATER(0)), honk()):
        life.line(MY_FID, line)
    assert life.lines_now()[-1] == "You sampled all of it here before" and life.done_in() == THERE
    # Where ED-Finder has them elsewhere it says nothing of here, and nothing is taken back.
    life.elsewhere(MY_FID, site_says(*ON_ONE_PC, seen_in=AWAY))
    assert life.lines_now()[-1] == "You sampled all of it here before"
    # On again and back: it is still known.
    for line in (jumped(AWAY, name=j.YU_P_D4[2], timestamp=LATER(40)), jumped(THERE, name=NAME, timestamp=LATER(50)), honk()):
        life.line(MY_FID, line)
    assert life.lines_now()[-1] == "You sampled all of it here before"


@pytest.mark.parametrize("change", [
    {"before": "x"}, {"before": [5, {}, {"system": str(THERE), "body": True, "genus": "g", "fate": "sold"},
                                 {"system": str(THERE), "body": FIRST, "genus": "", "fate": "sold"},
                                 {"system": str(THERE), "body": FIRST, "genus": "$Codex_Ent_Stratum_Genus_Name;", "fate": "eaten"},
                                 {"system": str(AWAY), "body": FIRST, "genus": "$Codex_Ent_Stratum_Genus_Name;", "fate": "sold"}]},
    {"before_in": None}, {"before_in": 5}, {"before_in": "here"}])
def test_an_answer_that_cannot_be_read_marks_nothing(change):
    life = arrives(*AT_THE_PLANET)
    before = life.spots_now(4), life.lines_now()
    life.elsewhere(MY_FID, {**site_says(*ON_ONE_PC), **change})
    life.elsewhere(None, site_says(*ON_ONE_PC))
    life.elsewhere("F1000099", site_says(*ON_ONE_PC))
    assert (life.spots_now(4), life.lines_now()) == before


# -- how it is drawn -----------------------------------------------------------------------------


def test_the_window_and_the_panel_say_the_word_beside_the_boxes():
    life = arrives(*AT_THE_PLANET)
    life.elsewhere(MY_FID, site_says(*ON_ONE_PC))
    here, spots, more, said = life.spots_now(4)
    _, rows = planets_table.table(here, spots, more, said)
    assert [(row.what, row.pays, row.far) for row in rows if row.what == GOOD] == [(GOOD, "", "done \u00b7 sold")]
    lost = arrives(*AT_THE_PLANET)
    lost.elsewhere(MY_FID, site_says(*sampled(GOOD), j.changed(j.DIED, MINUTE(30))))
    here, spots, more, said = lost.spots_now(4)
    _, rows = planets_table.table(here, spots, more, said)
    [(pays, far)] = [(row.pays, row.far) for row in rows if row.what.startswith("Stratum")]
    assert pays and far == "lost before"
    # For the older overlay, in its one line of kinds.
    assert "\u2713 Stratum sold" in " ".join(life.lines_now()) and "Stratum lost before" in " ".join(lost.lines_now())
