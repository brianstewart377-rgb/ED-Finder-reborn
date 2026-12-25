"""My codex on PostgreSQL, through the site's own upload and reading.

tests/test_codex.py says what is right; here is what only the database can
show: that the statements choose as tests/helpers/my_codex.py does, that nobody
gets anything of another member's, and that what is too slow is left out.
"""
from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timezone
import uuid

import pytest

from tests import test_journal_upload as upload  # noqa: E402 (sets the API's settings first)
from tests.test_journal_upload import database, journal_database  # noqa: E402, F401
from tests.test_my_samples_database import on_a_pool, send, site  # noqa: E402, F401

from edfinder_api.exobiology import codex  # noqa: E402
from edfinder_api.routers import exobiology_codex as route  # noqa: E402
from tests.helpers import my_codex as c, my_flights as f, my_journal as j  # noqa: E402
from tests.test_codex import AT_A_BORDER, ITS_PLACE  # noqa: E402

pytestmark = pytest.mark.db


@pytest.fixture(autouse=True)
def reported(monkeypatch):
    """Nothing kept from another test."""
    kept = codex.Reported()
    monkeypatch.setattr(codex, "REPORTED", kept)
    return kept


def read(connection, account: uuid.UUID = upload.MINE) -> codex.Codex:
    async def work(pool):
        async with pool.acquire() as one:
            return await codex.read(one, None, account)
    return on_a_pool(connection, work)


def told(found: codex.Codex) -> list[dict]:
    """The finds as the page gets them; the names of systems come from the galaxy, which
    this database does not have."""
    return sorted(({**one, "system_name": None} for one in route.answer(found).model_dump(mode="json")["finds"]), key=str)


def test_the_whole_story_is_read_as_it_was_found_and_by_the_member_alone(site):  # noqa: F811
    send(site, c.STORY)
    found, right = read(site), c.read_from(c.STORY)
    assert told(found) == told(right) and len(found.finds) == len(right.finds) >= 16
    assert found.read_to == right.read_to and {name for _, _, name in found.commanders} == set(j.NAMES.values())
    # A codex entry names its system, whatever the galaxy has.
    assert "HIP 15304" in {one.system_name for one in route.answer(found).finds}
    other = read(site, upload.THEIRS)
    assert other.finds == [] and other.read_to is None and not {name for _, _, name in other.commanders} & set(j.NAMES.values())


def test_a_system_at_a_border_is_placed_by_their_own_jump(site):  # noqa: F811
    sample = j.sampled("Frutexa Acus", AT_A_BORDER, "2026-12-01T12:00:00Z")
    send(site, {j.FIRST: [sample]})
    assert [one.region for one in read(site).finds] == [None]
    jump = {**f.jump(f.UU_F, f.ETA, "2026-12-01T11:00:00Z"), "StarSystem": AT_A_BORDER[2],
            "SystemAddress": int(AT_A_BORDER[0]), "StarPos": list(ITS_PLACE)}
    send(site, {j.FIRST: [jump, sample]})
    (one,) = route.answer(read(site)).finds
    assert (one.region_id, one.system_name) == (18, "Cl Pismis 16")


def test_scans_are_read_as_the_lines_are_and_left_out_when_they_take_too_long(site, monkeypatch):  # noqa: F811
    for code, says in (("m_star", {"star_type": "M"}), ("metal", {"planet_class": "High metal content body"}),
                       ("metal_airless", {"planet_class": "High metal content body", "air": False}),
                       ("metal_terraformable", {"planet_class": "High metal content body", "terraformable": True})):
        monkeypatch.setitem(codex.SPECIES, code, {"code": code, "kind": "stars" if code == "m_star" else "planets", "genus": "",
                                                  "name": code, "value_cr": None, "colours": [], "scans": [says]})
    lines = [j.scanned(c.there(c.LP_634_1, 1, "A"), "2026-12-01T12:00:00Z", j.STAR),
             j.scanned(c.there(c.LP_634_1, 2, "B"), "2026-12-01T12:01:00Z", j.STAR),
             j.scanned(j.WU_F_A2, "2026-12-02T12:00:00Z", AtmosphereType="None"),
             j.scanned(j.WU_F_A3, "2026-12-02T12:01:00Z", TerraformState="Terraformable"),
             j.sampled("Frutexa Acus", j.WU_F_A2, "2026-12-02T12:30:00Z")]
    send(site, {j.FIRST: lines})
    found = read(site)
    assert found.scans_read and told(found) == told(c.read_from({j.FIRST: lines}))
    assert {(one.first.species, one.bodies) for one in found.finds} == {
        ("m_star", 2), ("metal", 2), ("metal_airless", 1), ("metal_terraformable", 1), ("shrubs_02", 1)}
    monkeypatch.setattr(codex.targets, "STATEMENT_TIMEOUT_MS", 1_000)
    monkeypatch.setattr(codex, "SCANNED_SQL", "SELECT pg_sleep(20), $1::uuid, $2::uuid[], $3::text[], $4::text[], $5::bigint")
    found = read(site)
    assert [one.first.species for one in found.finds] == ["shrubs_02"] and not found.scans_read


SEEN_AT = datetime(2026, 12, 25, 9, tzinfo=timezone.utc)


def report(connection, *rows: tuple[int, str, int | None, str]) -> None:
    for system, code, region, origin in rows:
        connection.execute(
            "INSERT INTO v3_observe.codex_sighting (system_id64, body_id, region, origin, species_code, source_record_ts, "
            "observed_at) VALUES (%s, 1, %s, %s, %s, %s, %s)", (system, region, origin, code, SEEN_AT, SEEN_AT))


@pytest.fixture
def listener(site):  # noqa: F811
    """The listener's table, empty again afterwards. Its rows are never changed, so
    the lock on that is taken off for the clearing."""
    yield site
    site.execute("ALTER TABLE v3_observe.codex_sighting DISABLE TRIGGER USER")
    site.execute("TRUNCATE v3_observe.codex_sighting")
    site.execute("ALTER TABLE v3_observe.codex_sighting ENABLE TRIGGER USER")


def test_what_others_reported_is_told_once_and_a_new_one_after_a_while(listener, reported, monkeypatch):
    assert read(listener).reported == frozenset()
    report(listener, (1, "Stratum_07_K", 18, "codex"), (2, "Stratum_07_K", 18, "codex"), (2, "Bacterial_10_Tellurium", 5, "codex"),
           # A sample does not say the region.
           (3, "Shrubs_05_F", None, "sampled"))
    assert read(listener).reported == frozenset()
    reported._looked_at = float("-inf")
    first = {("stratum_07", "k", 18), ("bacterial_10", "tellurium", 5)}
    assert read(listener).reported == first
    # Over more than one page, a few at a time.
    monkeypatch.setattr(codex, "PIECE_PAGES", 2)
    listener.execute("INSERT INTO v3_observe.codex_sighting (system_id64, body_id, region, origin, species_code, "
                     "source_record_ts, observed_at) SELECT n, 2, 1 + mod(n, 42), 'codex', 'Cone', %s, %s "
                     "FROM generate_series(10, 2000) n", (SEEN_AT, SEEN_AT))
    reported._looked_at = float("-inf")
    assert read(listener).reported == first | {("cone", None, region) for region in range(1, 43)}
    assert reported._next > 4


def test_without_the_listeners_table_or_in_its_own_time_the_members_own_come_alone(listener, monkeypatch):
    send(listener, {j.FIRST: c.STORY[j.FIRST]})
    monkeypatch.setattr(codex, "READY_SQL", "SELECT false")
    found = read(listener)
    assert found.reported is None and found.finds
    monkeypatch.setattr(codex, "READY_SQL", "SELECT true")
    monkeypatch.setattr(codex.targets, "STATEMENT_TIMEOUT_MS", 1_000)
    monkeypatch.setattr(codex, "PAGES_SQL", "SELECT pg_sleep(20)")
    slow = read(listener)
    assert slow == replace(found, reported=None)


def test_more_than_one_answer_may_read_is_refused(site, monkeypatch):  # noqa: F811
    send(site, c.STORY)
    monkeypatch.setattr(codex, "LINES_MAX", 3)
    with pytest.raises(codex.TooManyFinds):
        read(site)
    # Too many scans are only left out.
    monkeypatch.setattr(codex, "LINES_MAX", 1_000)
    monkeypatch.setitem(codex.SPECIES, "metal", {"code": "metal", "kind": "planets", "genus": "", "name": "", "value_cr": None,
                                                 "colours": [], "scans": [{"planet_class": "High metal content body"}]})
    monkeypatch.setattr(codex, "SCANNED_MAX", 1)
    assert not read(site).scans_read
