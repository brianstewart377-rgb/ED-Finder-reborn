"""Coming back to a system the same evening: the plugin still knows its planets
(apps/edmc-plugin/EDFinder/edfinder_life.py, ``Planets._keep`` and ``_back``).

The game writes a system's scans once. A second honk says only how many bodies there are, so a
plugin that forgets a system on leaving has nothing to show on the way back: not the planet
that was left for later, and not what a death took. What must hold: back in one of the last
few systems everything is said as it was on leaving, at once; what was sampled, sold or lost in
the meantime is marked on it; only so many systems are kept, for each commander apart, and
nothing of it leaves the plugin's memory.

Every scene is played with lines MADE UP in the shape of the game's own (the helpers of
tests/test_plugin_life.py and tests/test_edmc_plugin.py say what each is made from), in the
tests' made-up system.
"""
from __future__ import annotations

from tests.test_edmc_plugin import HOME_ADDRESS, MY_FID, OTHER_FID, counted, jumped, plugin, scanned
from tests import test_plugin_life as life_lines
from tests.test_plugin_life import A_G, HOME, found, honk, mapped, near

life_file = plugin.having("worth_of")[0]
ELSEWHERE = 10477373803
STRATUM = "$Codex_Ent_Stratum_Genus_Name;"


def planet(name: str, number: int, life: int, ls: float, gravity: float) -> "list[dict]":
    """A planet looked at in the full spectrum scanner, that nobody has walked on: its count, and its scan."""
    return [counted(number, life), scanned(name, number, False, ScanType="Detailed", SystemAddress=HOME_ADDRESS,
                                           DistanceFromArrivalLS=ls, SurfaceGravity=gravity * A_G)]


def sampled(kind: str, species: str, scan: str, number: int) -> dict:
    """The game's real line of a plant scanned, of another kind and planet, with that species' own name."""
    name = {"Stratum_07": "Stratum Tectonicas", "Bacterial_01": "Bacterium Aurasus"}[species]
    return {**life_lines.sampled(kind, species, scan, number), "Species_Localised": name}


def star(letter: str, number: int, kind: str) -> dict:
    return scanned(letter, number, None, StarType=kind, BodyName="%s %s" % (HOME, letter))


def away(to: int = ELSEWHERE) -> dict:
    """MADE UP from the game's field names: the countdown of a jump begins."""
    return {"timestamp": "2026-12-24T21:00:00Z", "event": "StartJump", "JumpType": "Hyperspace", "StarSystem": "Next System",
            "SystemAddress": to}


def died() -> dict:
    """MADE UP from the game's field names."""
    return {"timestamp": "2026-12-24T21:30:00Z", "event": "Died"}


def honked_again(count: int) -> dict:
    """The honk in a system whose bodies the game knows already: all of them at once, and no scan after it."""
    return {**honk(count), "Progress": 1.0}


# A system of two stars and two planets, all found. A 2 is mapped, and its Stratum is sampled; A 1, with two
# signals, is left for later.
THE_EVENING = [
    jumped(HOME_ADDRESS, name=HOME), honk(4), *planet("A 1", 5, 2, 310.0, 0.12), *planet("A 2", 6, 2, 420.0, 0.31), found(4),
    star("A", 1, "K"), star("B", 2, "M"), mapped("Stratum", "Bacterium", name="A 2", number=6), near("ApproachBody", 6),
    *(sampled("Stratum", "Stratum_07", scan, 6) for scan in ("Log", "Sample", "Sample", "Analyse")), near("LeaveBody", 6)]


class Evening:
    def __init__(self, *lines, fid=MY_FID, under=0):
        """``under``: the member's limit for a small kind of life, in credits. None: the usual one."""
        self.life, self.fid = plugin.Life(), fid
        if under is not None:
            self.life.small_under = lambda: under
        self.say(*lines)

    def say(self, *lines, fid=None) -> "Evening":
        for line in lines:
            self.life.line(fid or self.fid, line)
        return self

    def said(self):
        """All that is said of the system: the older overlay's lines, the panel's planets, and whether it is done."""
        return self.life.lines_now(), self.life.spots_now(3, 2), self.life.done_in()

    def names(self) -> "list[str]":
        here, spots, *_ = self.life.spots_now(3, 2)
        return [spot.name for spot in ([here] if here is not None else []) + list(spots)]

    def kinds(self, name: str) -> "dict[str, tuple[int, bool]]":
        """Of the planet whose kinds are told: how many samples of each are taken, and whether it is done."""
        here = self.life.spots_now(3, 2)[0]
        assert here is not None and here.name == name
        return {next(word for word in ("Stratum", "Bacterium") if word in kind.name): (kind.taken, kind.done) for kind in here.kinds}

    def back(self) -> "Evening":
        return self.say(jumped(HOME_ADDRESS, name=HOME))


def test_back_in_a_system_the_same_evening_everything_is_said_as_it_was_on_leaving():
    evening = Evening(*THE_EVENING)
    left = evening.said()
    assert evening.names() == ["A 2", "A 1"] and left[2] is None
    evening.say(away(), jumped(ELSEWHERE))
    assert evening.said() == ([], (None, [], "", ""), None)
    # Back: at once, before the honk, which brings no scan with it.
    assert evening.back().said() == left
    assert evening.say(honked_again(4)).said() == left
    # And coming near the planet that was left says what it is likely worth, as it did before.
    figure = left[1][1][0].pays
    assert figure and evening.say(near("ApproachBody", 5)).life.spots_now(3, 2)[0].pays == figure


def test_the_planet_that_was_left_is_not_forgotten_when_ed_finder_answers():
    # With the usual limit for a small kind: the Bacterium that is left on A 2 is one.
    evening = Evening(*THE_EVENING, away(), jumped(ELSEWHERE), under=None).back().say(honked_again(4))
    assert evening.names() == ["A 1"]
    # ED-Finder: the one sample taken there is on board, and life is left on one planet.
    evening.life.elsewhere(MY_FID, {"as_of": "2026-12-24T22:00:00Z", "sampled": [], "before_in": str(HOME_ADDRESS), "left_before": 1, "before": [
        {"system": str(HOME_ADDRESS), "body": 6, "genus": STRATUM, "genus_name": "Stratum", "species": "Stratum_07",
         "name": "Stratum Tectonicas", "fate": "on_board", "body_name": "%s A 2" % HOME}]})
    lines, _, done = evening.said()
    # Not "Only small kinds left here", and the system is not done, so the next one's name is not copied.
    assert "A 1" in evening.names() and done is None and not [line for line in lines if line.startswith("Only small kinds")]


def test_after_a_death_elsewhere_what_was_lost_is_there_to_take_again_with_its_kinds():
    evening = Evening(*THE_EVENING)
    assert evening.kinds("A 2")["Stratum"] == (3, True)
    evening.say(away(), jumped(ELSEWHERE), died()).back()
    # Before any word from ED-Finder: both planets, and the Stratum of A 2 with no sample taken.
    assert sorted(evening.names()) == ["A 1", "A 2"]
    assert evening.kinds("A 2") == {"Stratum": (0, False), "Bacterium": (0, False)}


def test_a_sample_begun_there_is_gone_once_another_kind_is_begun_elsewhere():
    evening = Evening(*THE_EVENING[:-6], sampled("Stratum", "Stratum_07", "Log", 6), sampled("Stratum", "Stratum_07", "Sample", 6))
    assert evening.kinds("A 2")["Stratum"] == (2, False)
    other = {**sampled("Bacterium", "Bacterial_01", "Log", 3), "SystemAddress": ELSEWHERE}
    evening.say(near("LeaveBody", 6), away(), jumped(ELSEWHERE), other).back()
    # The tool holds one kind: what it held of the Stratum is lost.
    assert evening.kinds("A 2")["Stratum"] == (0, False)


def test_what_was_sampled_of_it_in_the_meantime_is_marked_on_the_planet_that_is_kept():
    evening = Evening(*THE_EVENING, away(), jumped(ELSEWHERE))
    # Another PC of theirs finished a sample on A 1, which this one had only scanned.
    evening.life.elsewhere(MY_FID, {"as_of": "2026-12-24T22:00:00Z", "sampled": [
        {"system": str(HOME_ADDRESS), "body": 5, "genus": STRATUM, "genus_name": "Stratum", "scans": 3, "finished": True}]})
    evening.back().say(near("ApproachBody", 5))
    assert evening.kinds("A 1") == {"Stratum": (3, True)}
    # One planet for each body, here and nowhere else.
    planets = evening.life.each[MY_FID]
    assert sorted(planets.bodies) == [5, 6] and not planets.sampled and HOME_ADDRESS not in planets.seen


def test_the_third_sample_written_late_counts_on_the_planet_that_is_kept():
    # Three taken on A 1 and into the SRV at once: the game writes the last line in the next system.
    evening = Evening(*THE_EVENING, near("ApproachBody", 5), sampled("Bacterium", "Bacterial_01", "Log", 5),
                      sampled("Bacterium", "Bacterial_01", "Sample", 5), near("LeaveBody", 5), jumped(ELSEWHERE),
                      sampled("Bacterium", "Bacterial_01", "Analyse", 5))
    evening.back().say(near("ApproachBody", 5))
    assert evening.kinds("A 1")["Bacterium"] == (3, True)
    assert sorted(evening.life.each[MY_FID].bodies) == [5, 6] and not evening.life.each[MY_FID].sampled


def elsewhere(number: int) -> "list[dict]":
    """Another system on the way, honked and with one planet scanned."""
    address, name = 20000 + number, "Far System %d" % number
    return [jumped(address, name=name), {**honk(1), "SystemAddress": address, "SystemName": name},
            {**scanned("1", 1, False, SystemAddress=address), "StarSystem": name, "BodyName": "%s 1" % name}]


def test_only_the_last_few_systems_are_kept_and_each_commanders_apart():
    kept = life_file.SYSTEMS_KEPT
    assert 5 <= kept <= 50
    # It is the oldest of the systems that are kept, while they are in the next one: still known.
    evening = Evening(*THE_EVENING)
    left = evening.said()
    for number in range(kept):
        evening.say(*elsewhere(number))
    planets = evening.life.each[MY_FID]
    assert len(planets.seen) == kept and evening.back().said() == left
    # One system more: forgotten, as every system was before.
    evening = Evening(*THE_EVENING)
    for number in range(kept + 1):
        evening.say(*elsewhere(number))
    assert len(evening.life.each[MY_FID].seen) == kept and HOME_ADDRESS not in evening.life.each[MY_FID].seen
    evening.back().say(honked_again(4))
    assert evening.names() == [] and evening.life.lines_now() == []
    # What they sampled there is kept however long ago it was, as it always was: it is theirs to lose.
    evening.say(mapped("Stratum", "Bacterium", name="A 2", number=6))
    assert evening.kinds("A 2")["Stratum"] == (3, True)
    # The other commander on this PC has never been there.
    evening = Evening(*THE_EVENING, away(), jumped(ELSEWHERE))
    evening.say(jumped(HOME_ADDRESS, name=HOME), fid=OTHER_FID)
    evening.life.follow(OTHER_FID)
    assert evening.names() == []
