"""What the game's codex can log (exobiology/codex_species.json), for My codex.

What must hold: every species that is paid for is there, by the same name and
price; each of the game's names is one entry and no other; the names of real
journal lines are found; and a page can paint every colour. The file is made
from EDDI's lists, of which only codes, names and groups may be taken.
"""
from __future__ import annotations

from collections import Counter
import json
from pathlib import Path
import re

from edfinder_api.exobiology import my_samples

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / "apps/api/src/edfinder_api/exobiology"
CODEX = json.loads((FOLDER / "codex_species.json").read_text(encoding="utf-8"))
SPECIES = CODEX["species"]
KINDS = ["life", "geology", "stars", "planets", "guardian", "thargoid"]
# What the page paints.
HUES = set("lime green emerald teal turquoise aquamarine cyan blue cobalt indigo amethyst mauve mulberry magenta rose red "
           "maroon peach orange gold ocher yellow sage white grey brown".split())
MATERIALS = {"antimony", "polonium", "ruthenium", "technetium", "tellurium", "yttrium", "cadmium", "mercury", "molybdenum",
             "niobium", "tin", "tungsten"}
STARS = {"o", "b", "a", "f", "g", "k", "m", "l", "t", "y", "tts", "ae", "w", "d", "n"}


def entries() -> list[tuple[str, str]]:
    """The game's name for each, and what the member reads: the species, or it and the colour."""
    return [(f"{one['code']}_{colour['code']}" if colour else one["code"],
             f"{one['name']} - {colour['name']}" if colour else one["name"])
            for one in SPECIES for colour in one["colours"] or [None]]


def test_every_species_that_is_paid_for_is_there_by_the_same_name_and_price():
    prices = json.loads((FOLDER / "species_prices.json").read_text(encoding="utf-8"))["species"]
    paid = {one["name"]: one["value_cr"] for one in prices.values()}
    # Under Thargoid, where its kinds stand apart. It is not sampled.
    del paid["Thargoid Barnacle"]
    assert {one["name"]: one["value_cr"] for one in SPECIES if one["kind"] == "life"} == paid
    assert all(one["value_cr"] is None for one in SPECIES if one["kind"] != "life")
    # By the same code too, but for what floats in space with one look: nobody samples that.
    coded = {code.casefold(): one["name"] for code, one in prices.items()}
    assert all(coded[one["code"]] == one["name"] for one in SPECIES if one["kind"] == "life"
               and ("in_space" not in one or one["colours"]))


def test_each_of_the_games_names_is_one_entry_and_no_other():
    codes = [code for code, _ in entries()]
    assert [code for code, times in Counter(codes).items() if times > 1] == []
    assert all(my_samples.species_code(f"$Codex_Ent_{code}_Name;") == code for code in codes)
    # A species is not taken for a colour of another.
    assert not {one["code"] for one in SPECIES if one["colours"]} & set(codes)


def test_the_names_in_real_journal_lines_are_found():
    """Every line in the repository's own samples that names life by its colour."""
    said = {}
    for path in (ROOT / "tests/fixtures").rglob("*.json*"):
        for line in re.findall(r'\{[^{}]*"\$Codex_Ent_[^{}]*\}', path.read_text(encoding="utf-8")):
            for word in ("Variant", "Species"):
                found = re.search(rf'"{word}": ?"(\$Codex_Ent_[^"]+)", ?"{word}_Localised": ?"([^"]+)"', line)
                if found:
                    said[my_samples.species_code(found[1])] = found[2]
    known = {**{one["code"]: one["name"] for one in SPECIES}, **dict(entries())}
    assert len(said) > 40 and sum(" - " in name for name in said.values()) > 12
    assert {code: known.get(code) for code in said} == said


def test_a_page_can_show_each_of_them():
    assert list(dict.fromkeys(one["kind"] for one in SPECIES)) == KINDS
    for one in SPECIES:
        # Nothing else of EDDI's is taken: neither its rules nor its regions.
        assert set(one) <= {"code", "kind", "genus", "name", "value_cr", "colours", "in_space", "hue", "scans"}, one
        assert one["genus"] and one["name"] and not (one["colours"] and "hue" in one)
        assert one.get("hue", "white") in HUES and (one["kind"] == "life" or not one["colours"])
        for colour in one["colours"]:
            assert set(colour) == {"code", "name", "hue", "because"} and colour["name"] and colour["hue"] in HUES, colour
        assert len({colour["code"] for colour in one["colours"]}) == len(one["colours"])
    # Within a group the same colour name is the same hue everywhere.
    assert max(Counter(name for name, _ in {(colour["name"], colour["hue"])
                                            for one in SPECIES for colour in one["colours"]}).values()) == 1


def test_what_gives_a_colour_is_in_its_code():
    for one in SPECIES:
        codes = {colour["code"] for colour in one["colours"]}
        if one["kind"] != "life" or "in_space" in one or not codes:
            assert all(colour["because"] is None for colour in one["colours"])
            continue
        # A star or a material, never some of each.
        assert codes <= STARS or codes <= MATERIALS, one["name"]
        for colour in one["colours"]:
            assert colour["because"] == colour["code"] if codes <= MATERIALS else colour["because"].endswith(("star", "dwarf"))
    told: dict[str, dict[str, set[str]]] = {}
    for one in SPECIES:
        for colour in one["colours"]:
            if one["kind"] == "life" and "in_space" not in one and colour["code"] in STARS:
                told.setdefault(one["genus"], {}).setdefault(colour["code"], set()).add(colour["name"])
    assert CODEX["colour_by_star"] == {genus: {code: next(iter(names)) for code, names in codes.items()}
                                       for genus, codes in told.items()}
    assert all(len(names) == 1 for codes in told.values() for names in codes.values())


def test_a_scan_is_of_one_entry_for_certain():
    words = {one["code"]: one["scans"] for one in SPECIES if "scans" in one}
    assert {one["kind"] for one in SPECIES if "scans" in one} == {"stars", "planets"}
    said = [says for scans in words.values() for says in scans]
    assert all(set(says) in ({"star_type"}, {"star_type", "luminosity"}, {"planet_class"}, {"planet_class", "terraformable"},
                             {"planet_class", "terraformable", "air"}) for says in said)
    assert max(Counter(json.dumps(says, sort_keys=True) for says in said).values()) == 1
    # Where air or terraforming tells two apart, every entry of that class says both.
    alike: dict[str, set[frozenset[str]]] = {}
    for says in said:
        alike.setdefault(says.get("star_type") or says["planet_class"], set()).add(frozenset(says))
    assert all(len(keys) == 1 for keys in alike.values())
    assert words["k_typegiant"] == [{"star_type": "K_OrangeGiant"}] and words["m_type"] == [{"star_type": "M"}]
    assert words["standard_ter_ice"] == [{"planet_class": "Icy body", "terraformable": False, "air": True}]
    # A giant has the plain class of these too, and says "III". A green gas giant has the words of any other.
    assert [words[f"{letter}_type"] for letter in "obafgk"] == [
        [{"star_type": letter, "luminosity": "V"}] for letter in "OBAFGK"]
    assert not [code for code in words if code.startswith("green_")]


def test_it_says_where_it_is_from():
    notices = " ".join((ROOT / "THIRD_PARTY_NOTICES.md").read_text(encoding="utf-8").split())
    assert "github.com/EDCD/EDDI" in CODEX["source"] and "Apache License 2.0" in CODEX["source"]
    assert "codex_species.json" in notices
    # What is Canonn's is told apart, with their permission.
    theirs = CODEX["from_canonn"]
    assert len(set(theirs)) == len(theirs) == 27 and set(theirs) <= {code for code, _ in entries()}
    assert "Canonn's permission" in CODEX["source_canonn"] and "with Canonn's permission" in notices
    assert not CODEX["source"].startswith("EDDI") and "from_canonn" in CODEX["source"]


def test_the_colours_from_canonn_follow_the_same_pattern():
    """By the star, as EDDI's: one that did not would be a mistake in one of the two."""
    theirs, by_star = set(CODEX["from_canonn"]), {}
    for one in SPECIES:
        for colour in one["colours"]:
            if one["kind"] == "life" and "in_space" not in one and colour["code"] in STARS and (
                    f"{one['code']}_{colour['code']}" not in theirs):
                by_star[one["genus"], colour["code"]] = colour["name"]
    added = {(one["genus"], colour["code"], colour["name"]) for one in SPECIES for colour in one["colours"]
             if f"{one['code']}_{colour['code']}" in theirs}
    # EDDI has no species of these two genera under such a star; no other star gives the colour there.
    new = {("Recepta", "o", "Indigo"), ("Tussock", "ae", "Amethyst")}
    assert {(genus, star, name) for genus, star, name in added if by_star.get((genus, star)) != name} == new
    assert all(name not in {told for (of, _), told in by_star.items() if of == genus} for genus, _, name in new)
