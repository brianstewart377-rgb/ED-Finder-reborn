"""My codex (edfinder_api/exobiology/codex.py), without a database.

What must hold: a find is told by the game's own names, in the region the game
would say, once for each commander; nothing found is ever left out, whatever the
catalogue has; and what others reported never keeps the member from their own.
tests/test_codex_database.py reads the same from PostgreSQL.
"""
from __future__ import annotations

import asyncio
from dataclasses import replace
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import uuid

import asyncpg
from fastapi import FastAPI
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://codex-test.invalid")

from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.exobiology import codex, codex_pictures, regions  # noqa: E402
from edfinder_api.routers import exobiology_codex as route  # noqa: E402
from tests.helpers import my_codex as c, my_journal as j  # noqa: E402

FIXTURE = Path(__file__).resolve().parents[1] / "apps/web/cypress/fixtures/journeys/exobiology-codex.json"
STRATUM, ACUS = "Stratum Tectonicas", "Frutexa Acus"
DAY = "2026-12-{:02}T12:00:00Z".format


# Made up, as the photographers' names are. One of them is what a stranger might
# have chosen to do harm with: it is text, on the page too.
PICTURES = {code: codex_pictures.Picture(code, who, digest) for code, who, digest in (
    ("stratum_07_k", "Test Commander One", "0123456789abcdef"), ("cone", "<b>Two</b>", "fedcba9876543210"))}


def the_story() -> codex.Codex:
    return replace(c.read_from(c.STORY, here=18), pictures=PICTURES)


def recorded() -> dict:
    return route.answer(the_story()).model_dump(mode="json")


def test_the_browser_journeys_answer_is_this_codes_own():
    """To record it again:
    PYTHONPATH=apps/api/src:apps/importer/src python -m tests.test_codex
    and in apps/web: pnpm exec prettier --write cypress/fixtures/journeys/exobiology-codex.json"""
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == recorded()


def found(*lines: dict, other: list[dict] | None = None) -> list[tuple]:
    """Each find: the entry, its colour, its region, how many bodies, and the first day."""
    story = {j.FIRST: list(lines), **({j.SECOND: other} if other else {})}
    return [(one.first.species, one.first.colour, one.region, one.bodies, one.first.first_at.day)
            for one in c.read_from(story).finds]


# -- the names --------------------------------------------------------------------------


@pytest.mark.parametrize("code, species, colour", [
    ("stratum_07_k", "stratum_07", "k"), ("bacterial_10_tellurium", "bacterial_10", "tellurium"),
    # Horizons' own have a species for each colour, or one look.
    ("seedabcd_02", "seedabcd_02", None), ("cone", "cone", None), ("sphereefgh", "sphereefgh", None),
    ("ingensradices_unicus", "ingensradices_unicus", None),
    # What a code ends in is not always a colour.
    ("l_org_moll03_v3_def", "l_org_moll03_v3", "def"), ("l_org_moll03_v3_new", "l_org_moll03_v3", None),
    # Not in the catalogue.
    ("lava_spouts_silicatemagma", "lava_spouts_silicatemagma", None), ("newlife_03_m", "newlife_03", "m")])
def test_a_codex_code_is_told_apart(code, species, colour):
    assert codex.told_apart(code) == (species, colour)


def test_every_species_and_colour_of_a_real_sale_is_told_the_same_by_a_sample_and_by_the_codex():
    sold = [*j.BIG_SALE["BioData"], *j.SMALL_SALE["BioData"]]
    assert len(sold) == 62
    for entry in sold:
        sample = {**c.FRUTEXA_SAMPLE, **{key: entry[key] for key in (
            "Genus", "Species", "Species_Localised", "Variant", "Variant_Localised")}}
        in_codex = {**c.FRUTEXA, "Name": entry["Variant"], "Name_Localised": entry["Variant_Localised"]}
        (one,), (other,) = (c.read_from({j.FIRST: [line]}).finds for line in (sample, in_codex))
        assert (one.first.species, one.first.colour) == (other.first.species, other.first.colour)
        assert one.first.species in codex.SPECIES
        assert (one.first.colour is None) == (" - " not in entry["Variant_Localised"])


def test_what_the_catalogue_does_not_have_is_shown_by_the_games_own_name(monkeypatch):
    monkeypatch.delitem(codex.SPECIES, "stratum_07")
    read = c.read_from({j.FIRST: [j.sampled(STRATUM, j.YU_P_D4, DAY(1)), c.LAVA, c.GAS_GIANT]},
                       reported=frozenset({("newlife_03", "m", 18)}))
    listed = {one["code"]: one for one in codex.catalogue(read)}
    assert listed["stratum_07"] == {
        "code": "stratum_07", "kind": "life", "genus": "Stratum", "name": STRATUM, "value_cr": None,
        "colours": [{"code": "k", "name": "Lime", "hue": "lime", "because": "K star"}]}
    assert [(listed[one]["kind"], listed[one]["name"]) for one in ("lava_spouts_silicatemagma", "standard_sudarsky_class_ii")
            ] == [("geology", "Silicate Magma Lava Spout"), ("planets", "Class II gas giant")]
    assert listed["newlife_03"]["name"] == "Newlife 03" and listed["newlife_03"]["colours"][0]["name"] == "M"
    # The catalogue itself is never added to.
    assert "newlife_03" not in codex.SPECIES and len(codex.SPECIES["bacterial_01"]["colours"]) == 15


def test_a_colour_the_catalogue_does_not_list_is_named_by_its_star():
    """No Stratum Araneamus under a K star is on the list, and a player may find one."""
    def colour(code: str, called: str | None) -> dict:
        assert code not in {one["code"] for one in codex.SPECIES["stratum_04"]["colours"]}
        entry = c.seen(c.FRUTEXA, DAY(1), Name=f"$Codex_Ent_Stratum_04_{code}_Name;", Name_Localised=called)
        read = c.read_from({j.FIRST: [entry]} if called else {j.FIRST: []}, reported=frozenset({("stratum_04", code, 18)}))
        return next(one for one in codex.catalogue(read) if one["code"] == "stratum_04")["colours"][-1]
    assert colour("k", None) == {"code": "k", "name": "Lime", "hue": "lime", "because": "K star"}
    # The game's own word goes before it, and one that nobody knows is named by its code.
    assert colour("k", "Stratum Araneamus - Red")["name"] == "Red"
    assert colour("tellurium", None) == {"code": "tellurium", "name": "Tellurium", "hue": None, "because": "tellurium"}
    assert colour("unheard", None) == {"code": "unheard", "name": "Unheard", "hue": None, "because": None}


@pytest.mark.parametrize("says, kind", [
    ("$Codex_SubCategory_Organic_Structures;", "life"), ("$Codex_SubCategory_Geology_and_Anomalies;", "geology"),
    ("$Codex_SubCategory_Gas_Giants;", "planets"), ("$Codex_SubCategory_Guardian;", "guardian"),
    ("$Codex_SubCategory_Goid;", "thargoid"), ("$Codex_SubCategory_Stars;", "stars"), ("$Codex_SubCategory_Other;", None),
    (None, None)])
def test_an_entry_that_is_not_in_the_catalogue_goes_by_the_games_own_kind(says, kind):
    line = {**c.LAVA, "Name": "$Codex_Ent_Something_New_Name;", "SubCategory": says}
    assert [one.first.kind for one in c.read_from({j.FIRST: [line]}).finds] == ([kind] if kind else [])


def test_every_entry_of_the_catalogue_can_be_answered():
    answer = route.answer(codex.Codex())
    assert len(answer.species) == len(codex.SPECIES) >= 150 and [one.id for one in answer.regions] == list(range(1, 43))
    assert answer.finds == [] and answer.reported == []
    assert {one.kind for one in answer.species} == set(codex.KINDS)
    listed = {one.name: one for one in answer.species}
    # What has one colour only has it itself.
    assert listed["Ostrinum Brain Tree"].hue and not listed["Ostrinum Brain Tree"].colours
    assert listed["Umbrella Mollusc"].in_space and not listed["Stratum Tectonicas"].in_space


# -- the regions ------------------------------------------------------------------------

# A real one at the border of two regions.
AT_A_BORDER = ("36143311", 5, "Cl Pismis 16", "5")
ITS_PLACE = (965.1875, 142.28125, 8094.40625)


def test_a_systems_own_number_says_how_near_it_is():
    for number, one in c.GALAXY.items():
        middle, edge = codex.box(int(number))
        assert all(abs(mine - its) <= edge / 2 for mine, its in zip(middle, one.at, strict=True)), one.name


def test_a_systems_own_number_says_the_region_its_place_is_in():
    for number, one in c.GALAXY.items():
        assert codex.region_of_box(int(number)) == codex.region_number(regions.at(one.at)), one.name
    assert codex.region_of_box(int(AT_A_BORDER[0])) is None
    # Nowhere near the galaxy, and no number of a system at all.
    assert codex.region_of_box(0) is None and codex.region_of_box((1 << 63) - 1) is None


def test_at_a_border_the_place_says_it_and_a_codex_entry_goes_before(monkeypatch):
    sample = j.sampled(ACUS, AT_A_BORDER, DAY(1))
    # Not known, and found all the same.
    assert found(sample) == [("shrubs_02", "f", None, 1, 1)]
    monkeypatch.setitem(c.GALAXY, AT_A_BORDER[0], codex.System(AT_A_BORDER[2], ITS_PLACE))
    assert found(sample) == [("shrubs_02", "f", 18, 1, 1)]
    entry = c.seen(c.FRUTEXA, DAY(2), SystemAddress=int(AT_A_BORDER[0]), Region="$Codex_RegionName_9;")
    assert {one[2] for one in found(sample, entry)} == {9}


# -- what is one find -------------------------------------------------------------------


def test_three_scans_and_the_codex_entry_of_one_plant_are_one_find():
    scans = [j.sampled(STRATUM, j.YU_P_D4, DAY(day), stage) for day, stage in ((3, "Log"), (4, "Sample"), (5, "Analyse"))]
    assert found(*reversed(scans)) == [("stratum_07", "k", 35, 1, 3)]
    assert found(scans[1]) == [("stratum_07", "k", 35, 1, 4)]
    entry = c.seen(c.FRUTEXA, DAY(2), Name="$Codex_Ent_Stratum_07_K_Name;", SystemAddress=int(j.YU_P_D4[0]),
                   BodyID=j.YU_P_D4[1], Region="$Codex_RegionName_35;")
    assert found(*scans, entry) == [("stratum_07", "k", 35, 1, 2)]


def test_it_stays_found_when_the_sample_was_sold_or_lost():
    sample = j.sampled(STRATUM, j.YU_P_D4, DAY(1))
    for then in (j.sale([STRATUM], DAY(2)), j.changed(j.DIED, DAY(2))):
        assert found(sample, then) == [("stratum_07", "k", 35, 1, 1)]


def test_other_planets_colours_regions_and_commanders():
    first, second = j.sampled(ACUS, j.WU_F_A2, DAY(1)), j.sampled(ACUS, j.WU_F_A3, DAY(2))
    assert found(first, second) == [("shrubs_02", "f", 35, 2, 1)]
    other_colour = j.changed(second, DAY(2), Variant="$Codex_Ent_Shrubs_02_M_Name;", Variant_Localised="Frutexa Acus - Grey")
    assert found(first, other_colour) == [("shrubs_02", "m", 35, 1, 2), ("shrubs_02", "f", 35, 1, 1)]
    elsewhere = j.sampled(ACUS, c.there(c.LP_634_1, 3, "3"), DAY(2))
    assert found(first, elsewhere) == [("shrubs_02", "f", 18, 1, 2), ("shrubs_02", "f", 35, 1, 1)]
    assert found(first, other=[second]) == [("shrubs_02", "f", 35, 1, 2), ("shrubs_02", "f", 35, 1, 1)]


def test_an_old_line_without_the_colour_is_not_another_find_where_another_has_it():
    old = j.changed(j.sampled(ACUS, j.WU_F_A2, DAY(1)), DAY(1), Variant=None, Variant_Localised=None)
    assert found(old) == [("shrubs_02", None, 35, 1, 1)]
    assert found(old, j.sampled(ACUS, j.WU_F_A2, DAY(3))) == [("shrubs_02", "f", 35, 1, 3)]
    # On another planet it is.
    assert len(found(old, j.sampled(ACUS, j.WU_F_A3, DAY(3)))) == 2


def test_scans_of_stars_and_planets_are_finds_of_what_the_catalogue_says_they_are():
    star, planet = j.scanned(c.there(c.LP_634_1, 1, "A"), DAY(2), j.STAR), j.scanned(j.YU_P_D4, DAY(1))
    # The real planet has a hot thick atmosphere.
    assert found(star, planet) == [("m_type", None, 18, 1, 2), ("standard_ter_high_metal_content", None, 35, 1, 1)]
    airless = j.changed(planet, DAY(1), AtmosphereType="None", TerraformState="Terraformable")
    assert found(airless) == [("trf_high_metal_content_no_atmos", None, 35, 1, 1)]
    # A giant has the plain class of a K star too, and is told by its luminosity. A subgiant is neither.
    assert found(j.changed(star, DAY(2), StarType="K", Luminosity="Vab")) == [("k_type", None, 18, 1, 2)]
    for giant in ("III", "IV", None):
        assert found(j.changed(star, DAY(2), StarType="K", Luminosity=giant)) == []


def test_a_star_scanned_and_in_the_codex_is_one_and_has_the_body_of_the_scan():
    """The entry has the number of the body the ship was at."""
    star = j.scanned(c.there(c.LP_634_1, 1, "A"), DAY(2), j.STAR)
    entered = c.seen(c.GAS_GIANT, DAY(2), Name="$Codex_Ent_M_Type_Name;", SystemAddress=int(c.LP_634_1[0]), BodyID=2,
                     Region="$Codex_RegionName_18;")
    for lines in ([star, entered], [entered, star]):
        (one,) = route.answer(c.read_from({j.FIRST: lines})).finds
        assert (one.species, one.body_name, one.times) == ("m_type", "LP 634-1 A", 1)
    (one,) = route.answer(c.read_from({j.FIRST: [entered, j.scanned(c.there(c.LP_634_1, 2, "B"), DAY(3))]})).finds[-1:]
    assert (one.species, one.body_name, one.times) == ("m_type", None, 1)
    again = j.scanned(c.there(c.LP_634_1, 2, "B"), DAY(3), j.STAR)
    assert found(star, again, entered) == [("m_type", None, 18, 2, 2)]


# -- what others have reported ------------------------------------------------------------


class Table:
    """Stands in for the listener's table: rows by page, and what was asked."""

    def __init__(self, *pages: list[tuple[str, int]]) -> None:
        self.pages, self.asked, self.trouble = list(pages), [], None

    async def fetchval(self, statement):
        return True if statement == codex.READY_SQL else len(self.pages)

    async def fetch(self, _, start, end, most):
        assert most == codex.PLACES
        if self.trouble:
            raise self.trouble
        first, last = (int(one.strip("()").split(",")[0]) for one in (start, end))
        self.asked.append((first, last))
        return [{"species_code": code, "region": region, "system_id64": system, "seen_at": at}
                for page in self.pages[first:last] for code, region, system, at in (
                    (*one, 1, 1)[:4] if len(one) == 2 else one for one in page)]


@pytest.fixture
def clock(monkeypatch):
    class Clock:
        now = 1000.0
    monkeypatch.setattr(codex.time, "monotonic", lambda: Clock.now)
    monkeypatch.setattr(codex, "PIECE_PAGES", 2)
    return Clock


def ask(reported: codex.Reported, table: Table):
    return asyncio.run(reported.read(table))


def test_the_table_is_read_once_and_then_only_what_is_new(clock):
    table = Table([("Stratum_07_K", 18)], [("Cone", 18)], [("Bacterial_10_Tellurium", 5)])
    reported = codex.Reported()
    first = {("stratum_07", "k", 18), ("cone", None, 18), ("bacterial_10", "tellurium", 5)}
    assert ask(reported, table) == first and table.asked == [(0, 2), (2, 4)]
    # Kept for some time; then from the last page, which may have had room.
    table.pages += [[("Shrubs_05_F", 5)]]
    clock.now += codex.KEPT_SECONDS - 1
    assert ask(reported, table) == first and len(table.asked) == 2
    clock.now += 1
    assert ask(reported, table) == first | {("shrubs_05", "f", 5)} and table.asked[2:] == [(2, 4)]
    # Once a day from its start: a row may have come where there was room.
    table.pages[0].append(("Cone", 9))
    clock.now += codex.KEPT_SECONDS
    assert ("cone", None, 9) not in ask(reported, table)
    clock.now += codex.AGAIN_SECONDS
    assert ("cone", None, 9) in ask(reported, table)


def test_a_table_too_long_for_one_look_is_read_on_from_there_the_next_time(clock, monkeypatch):
    table = Table(*[[("Cone", region)] for region in range(1, 9)])
    reported, real = codex.Reported(), table.fetch

    async def slow(*values):
        clock.now += codex.LOOK_SECONDS * 0.6
        return await real(*values)
    monkeypatch.setattr(table, "fetch", slow)
    assert len(ask(reported, table)) == 4 and len(ask(reported, table)) == 8
    assert table.asked == [(0, 2), (2, 4), (4, 6), (6, 8)]


def test_the_systems_of_the_newest_reports_are_kept_each_once_and_no_more_than_so_many(clock, monkeypatch):
    monkeypatch.setattr(codex, "PLACES", 3)
    table = Table([("Stratum_07_K", 18, 5, 100), ("stratum_07_k", 18, 6, 400), ("Stratum_07_K", 5, 9, 250)],
                  [("Stratum_07_K", 18, 5, 300), ("Stratum_07_M", 18, 8, 900)], [("Stratum_07_K", 18, 7, 200)])
    reported = codex.Reported()
    assert not reported.read_through and reported.places("stratum_07", "k", 18) == []
    ask(reported, table)
    assert reported.read_through and reported.places("stratum_07", "k", 18) == [(18, 6), (18, 5), (18, 7)]
    assert reported.places("stratum_07", "k", None) == [(18, 6), (18, 5), (5, 9), (18, 7)]
    # The oldest goes when there is a newer one.
    table.pages += [[("Stratum_07_K", 18, codex.BIGGEST_ID, 500)]]
    clock.now += codex.KEPT_SECONDS
    ask(reported, table)
    assert reported.places("stratum_07", "k", 18) == [(18, codex.BIGGEST_ID), (18, 6), (18, 5)]


def test_one_that_cannot_be_read_leaves_what_was_known_or_says_so(clock):
    table = Table([("Cone", 18)])
    table.trouble = asyncpg.QueryCanceledError("canceling statement due to statement timeout")
    reported = codex.Reported()
    assert ask(reported, table) is None
    table.trouble = None
    assert ask(reported, table) == {("cone", None, 18)}
    table.trouble = asyncpg.QueryCanceledError("canceling statement due to statement timeout")
    clock.now += codex.KEPT_SECONDS
    assert ask(reported, table) == {("cone", None, 18)}


def test_what_canonn_has_and_what_our_listener_heard_are_one_answer(monkeypatch):
    monkeypatch.setattr(codex, "FROM_CANONN", frozenset({("stratum_07", "k", 18), ("guardian_sentinel", None, 18)}))
    read = c.read_from({j.FIRST: []}, reported=codex.FROM_CANONN | {("stratum_07", "k", 5), ("stratum_07", "k", 18)})
    answer = route.answer(read)
    assert [one.model_dump() for one in answer.reported] == [
        {"species": "guardian_sentinel", "colour": None, "region_ids": [18]},
        {"species": "stratum_07", "colour": "k", "region_ids": [5, 18]}]
    # Of stars and planets nothing is known, and it says so.
    assert answer.reported_kinds == ["life", "geology", "guardian", "thargoid"]


# -- the address --------------------------------------------------------------------------


@pytest.fixture
def get(monkeypatch):
    limiter.reset()

    async def who_is_asking(request):
        return request.headers.get("X-Test-Member") and AuthenticatedUser(
            account_id=uuid.UUID(int=7), commander_name=None, is_owner=False,
            recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())

    async def no_galaxy(_):
        return None

    class Pool:
        def acquire(self):
            return self

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

    monkeypatch.setattr(route, "get_request_user", who_is_asking)
    monkeypatch.setattr(route, "current_generation_schema", no_galaxy)

    def answers(reads, signed_in=True, more="", query=None):
        monkeypatch.setattr(codex, "read", reads)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = Pool

        async def run():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://exo.test") as client:
                return await client.get(f"/api/v1/exobiology/codex{more}", params=query,
                                        headers={"X-Test-Member": "1"} if signed_in else {})
        return asyncio.run(run())
    yield answers
    limiter.reset()


def test_the_address_is_for_the_member_alone(get):
    asked = []

    async def reads(_, schema, account_id):
        asked.append((schema, account_id))
        return the_story()

    assert get(reads, signed_in=False).status_code == 401 and asked == []
    response = get(reads)
    # Before there is a galaxy too: their journals say the most of it.
    assert response.json() == recorded() and asked == [(None, uuid.UUID(int=7))]
    assert response.headers["cache-control"] == "private, no-store"


def test_a_picture_is_with_what_it_is_of():
    species = {one.code: one for one in route.answer(the_story()).species}
    stratum, cone = species["stratum_07"], species["cone"]
    of_k = {
        "url": "/api/v1/exobiology/codex/pictures/stratum_07_k/0123456789abcdef.webp",
        "thumb": "/api/v1/exobiology/codex/pictures/stratum_07_k/0123456789abcdef-small.webp",
        "credit": "Picture: CMDR Test Commander One, Canonn Research Group"}
    assert {one.code for one in stratum.colours if one.picture} == {"k"}
    # The species has none of its own, so it shows that of a colour.
    assert [one.picture and one.picture.model_dump() for one in (stratum, *(one for one in stratum.colours if one.code == "k"))] == [
        of_k, of_k]
    assert cone.picture is not None and cone.picture.credit == "Picture: CMDR <b>Two</b>, Canonn Research Group"
    assert {code for code, one in species.items() if one.picture} == {"stratum_07", "cone"}
    of_its_own = codex_pictures.Picture("stratum_07", "Test Commander One", "0" * 16)
    (one,) = [one for one in route.answer(replace(the_story(), pictures={**PICTURES, "stratum_07": of_its_own})).species
              if one.code == "stratum_07"]
    assert one.picture and one.picture.url == of_its_own.url


@pytest.mark.parametrize("trouble", [asyncpg.exceptions.QueryCanceledError("canceled"), codex.TooManyFinds()])
def test_journals_that_cannot_be_read_say_so(get, trouble):
    async def reads(*_):
        raise trouble

    response = get(reads)
    assert response.status_code == 503 and "could not be read" in response.json()["detail"]


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(recorded(), indent=2) + "\n", encoding="utf-8")
