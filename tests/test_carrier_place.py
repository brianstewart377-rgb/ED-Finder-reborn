"""Where a member's own fleet carriers are (edfinder_api/haul/carrier_place.py,
migration 046), from the plugin's tick-box to ``GET /api/v1/haul/carriers``.

What must hold: the plugin says nothing of where the carrier is until its box is
ticked, and nothing of a squadron's carrier ever; the newest line wins in
whatever order they come, so past journals sent again change nothing; a jump
that was asked for is never shown as made; a carrier that no status line of the
member's has named is not theirs; and no member sees another's.

The lines are real (tests/fixtures/haul/eddi-carrier-whereabouts.jsonl and
carrier-journal-samples.jsonl), with the carrier's number replaced. A test that
needs another time or system CHANGES a copy.

The last part needs RATINGS_V4_VALIDATION_DATABASE_URL, like the other database
tests.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re

import pytest

from edfinder_api.haul import carrier, carrier_place, readings
from tests.test_edmc_plugin import (  # noqa: F401  (settings_tab is a fixture)
    MY_FID as PILOT, Box, FakeConfig, Site, commander, plugin, settings_tab)
from tests.test_haul_carrier import ANOTHER, CARRIER, docked_at_a_carrier, lines as carrier_lines, located_at_a_carrier
from tests.test_haul_page import database, send, session  # noqa: F401
from tests.test_plugin_events import (  # noqa: F401
    MINE, MY_FID, SECOND_FID, events_database, link_another_commander, the_site, two_commanders)

ROOT = Path(__file__).resolve().parents[1]
REAL = [json.loads(line) for line in
        (ROOT / "tests/fixtures/haul/eddi-carrier-whereabouts.jsonl").read_text(encoding="utf-8").splitlines()]
LOCATED, ASKED, ASKED_2020, CALLED_OFF, JUMPED = REAL
MIGRATION = ROOT / "sql/v3/migrations/046_v3_carrier_place_and_trip.sql"
CARRIERS = "/api/v1/haul/carriers"
NOON = datetime(2026, 12, 20, 12, tzinfo=timezone.utc)


def changed(line: dict, at: str, **fields) -> dict:
    return {**line, "timestamp": at, **fields}


def stats(at: str, carrier_id: int = CARRIER, **fields) -> dict:
    """The real status line, CHANGED to another time (and carrier)."""
    line = next(one for one in carrier_lines() if one["event"] == "CarrierStats")
    return changed(line, at, CarrierID=carrier_id, **fields)


# -- what each line says ----------------------------------------------------------------------


def test_the_real_lines_are_read():
    moment = readings.when(LOCATED)
    assert carrier_place.located(LOCATED, moment) == carrier_place.Seen(CARRIER, 1694121347427, "HR 3635", moment)
    asked = carrier_place.jump_of(ASKED, readings.when(ASKED))
    assert (asked.system_id64, asked.system_name) == (3932277478106, "Shinrarta Dezhra")
    assert asked.leaves_at == datetime(2023, 5, 22, 9, 9, 57, tzinfo=timezone.utc)
    assert carrier_place.jump_of(CALLED_OFF, moment) == carrier_place.Jump(CARRIER, moment)
    # The game's first requests gave no time to leave: nothing to say of them.
    assert "DepartureTime" not in ASKED_2020 and carrier_place.jump_of(ASKED_2020, moment) is None


@pytest.mark.parametrize("fields", [
    {"CarrierID": None}, {"CarrierID": "3700000007"}, {"CarrierID": -1}, {"SystemAddress": 0},
    {"SystemAddress": True}, {"SystemAddress": 2 ** 63}])
def test_a_line_that_is_not_what_the_game_writes_is_refused(fields):
    with pytest.raises(readings.Refused):
        carrier_place.located({**LOCATED, **fields}, NOON)


def test_a_time_to_leave_that_is_far_ahead_is_refused():
    with pytest.raises(readings.Refused):
        carrier_place.jump_of({**ASKED, "DepartureTime": "2199-01-01T00:00:00Z"}, NOON)


def exploration(line: dict, **payload) -> dict:
    """The line as the journal store gets it from the page or the plugin."""
    fields = plugin.as_the_page_writes({key: value for key, value in line.items() if key not in ("timestamp", "event")})
    return {"event_type": line["event"], "event_timestamp": readings.when(line), "payload": {**fields, **payload}}


def test_a_carriers_jump_with_the_member_aboard_says_which_carrier_only_when_docked():
    (seen,) = carrier_place.arrivals([exploration(JUMPED), {**exploration(JUMPED), "event_type": "FSDJump"}])
    assert seen == carrier_place.Seen(CARRIER, 27076330676, "HR 6421", readings.when(JUMPED))
    # On foot the game leaves the carrier's number out.
    assert carrier_place.arrivals([exploration(JUMPED, MarketID=None)]) == []


def row(**fields) -> carrier_place.CarrierRow:
    return carrier_place.CarrierRow(**{
        "carrier_id": CARRIER, "callsign": "AAA-000", "journal_fid": MY_FID, "system_id64": 7, "system_name": "Here",
        "seen_at": NOON, "jump_system_id64": 8, "jump_system_name": "There",
        "jump_leaves_at": NOON + timedelta(minutes=15), "jump_told_at": NOON + timedelta(minutes=1), **fields})


def test_a_jump_is_told_until_a_line_places_the_carrier_after_it():
    jump = carrier_place.with_jump_still_to_come
    assert jump(row()).jump_system_name == "There"
    # Docked at while the jump is being got ready: it is still to come.
    assert jump(row(seen_at=NOON + timedelta(minutes=14))).jump_system_id64 == 8
    # Seen since: there, or still here (so it was not made). The game can write that it is there
    # some seconds before the time to leave.
    for seen_at, system in ((15 * 60, 8), (20 * 60, 7), (15 * 60 - 10, 8)):
        after = jump(row(seen_at=NOON + timedelta(seconds=seen_at), system_id64=system))
        assert (after.jump_system_id64, after.jump_leaves_at, after.system_id64) == (None, None, system)
        # When it left is known only of a jump that was made: seen where it was to go.
        assert after.left_at == (NOON + timedelta(minutes=15) if system == 8 else None)
    # Seconds before it leaves it is still here: that says nothing of the jump.
    assert jump(row(seen_at=NOON + timedelta(minutes=15, seconds=-10))).jump_system_id64 == 8
    # A jump back to where it was last seen, from somewhere no line told of:
    # being seen there before the jump was asked for does not make it made.
    back = jump(row(system_id64=8, system_name="There"))
    assert (back.jump_system_id64, back.seen_at) == (8, NOON)
    # Never seen anywhere yet: only the jump is known.
    assert jump(row(system_id64=None, seen_at=None)).jump_system_id64 == 8


def test_a_jump_to_another_planet_is_told_until_it_leaves_though_they_dock_at_the_carrier():
    """A carrier goes to another planet of the system it is in by a jump as well: it is seen in the
    system it goes to all the time until then."""
    asked, leaves = (readings.when({"timestamp": "2026-07-04T%sZ" % at}) for at in ("18:02:00", "18:17:20"))
    jump = {"system_id64": 10477373803, "system_name": "Sol", "jump_system_id64": 10477373803, "jump_system_name": "Sol",
            "jump_told_at": asked, "jump_leaves_at": leaves}

    def docked(at: str) -> carrier_place.CarrierRow:
        seen = carrier_place.docked_at({"timestamp": "2026-07-04T%sZ" % at, "event": "Docked", "MarketID": CARRIER,
                                        "StarSystem": "Sol", "SystemAddress": 10477373803}, CARRIER)
        return carrier_place.with_jump_still_to_come(row(**jump, seen_at=seen.at))
    for at in ("18:03:30", "18:16:00", "18:16:49"):
        assert (docked(at).jump_leaves_at, docked(at).left_at) == (leaves, None), at
    for at in ("18:17:00", "18:17:20", "18:18:15"):
        assert (docked(at).jump_leaves_at, docked(at).left_at) == (None, leaves), at


def test_a_commander_has_one_carrier_the_newest():
    first, before, other, unknown = row(), row(carrier_id=1), row(carrier_id=2, journal_fid="F2"), row(
        carrier_id=3, journal_fid=None)
    assert carrier.one_each([first, before, other, unknown, unknown]) == [first, other, unknown, unknown]


def test_the_migration_adds_seven_columns_and_one_table_and_nothing_else():
    text = MIGRATION.read_text(encoding="utf-8")
    assert text.lstrip().startswith("--") and "\nBEGIN;\n" in text and text.rstrip().endswith("COMMIT;")
    assert "SET LOCAL lock_timeout = '5s';" in text and b"\r\n" not in MIGRATION.read_bytes()
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    statements = [" ".join(part.split()) for part in re.sub(r"'[^;]*?'(?=;)", "''", code).split(";") if part.strip()]
    assert [" ".join(one.split()[:3]) for one in statements] == [
        "BEGIN", "SET LOCAL lock_timeout", "ALTER TABLE v3_private.haul_carrier", *["COMMENT ON COLUMN"] * 4,
        "CREATE TABLE IF", "CREATE INDEX IF", "COMMENT ON TABLE", "COMMIT"]
    added = statements[2]
    assert added.count("ADD COLUMN IF NOT EXISTS") == 7 and "DEFAULT" not in added and "NOT NULL" not in added.replace(
        "jump_told_at IS NOT NULL", "")
    # The two DELETEs are the rule that a trip goes with its account and its commander.
    assert re.findall(r"\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|COPY|SELECT)\b", code) == ["DELETE", "DELETE"]


# -- the plugin's box -------------------------------------------------------------------------


def told(config=None):
    site, said = Site(), []
    choice = plugin.CarrierChoice(lambda: config) if config is not None else None
    out = plugin.Sender(site.post, lambda: ("edfp_key", "https://ed-finder.test/"), said.append, carrier=choice)
    reader = plugin.Reader(out, live=True)
    return site, out, reader


def ticked(on: bool = True) -> FakeConfig:
    config = FakeConfig()
    plugin.CarrierChoice(lambda: config).choose(on)
    return config


def sent(site) -> list[dict]:
    return [event for _, body, _ in site.posted for event in body["events"]]


def test_the_plugin_and_the_site_agree_on_the_lines():
    assert plugin.CARRIER_WHERE == readings.CARRIER_WHERE == {
        carrier_place.LOCATED, carrier_place.JUMP_ASKED, carrier_place.JUMP_OFF}


@pytest.mark.parametrize("config", [None, FakeConfig(), ticked(False), FakeConfig(**{plugin.CARRIER_SETTING: "True"})],
                         ids=["no choice", "never asked", "unticked", "another word"])
def test_not_ticked_nothing_says_where_the_carrier_is(config):
    site, out, reader = told(config)
    for line in (commander(PILOT), LOCATED, ASKED, CALLED_OFF, stats("2026-12-20T12:00:00Z")):
        reader.line(json.dumps(line))
    out.one_round()
    assert [event["event"] for event in sent(site)] == ["CarrierStats"]
    said = json.dumps(site.posted)
    assert not any(name in said for name in ("HR 3635", "Shinrarta", "1694121347427", "3932277478106"))


def test_ticked_it_sends_the_carrier_the_system_and_the_times_and_nothing_else():
    site, out, reader = told(ticked())
    for line in (commander(PILOT), {**LOCATED, "CarrierType": "FleetCarrier"}, ASKED, CALLED_OFF):
        reader.line(json.dumps(line))
    out.one_round()
    assert sent(site) == [
        {"timestamp": LOCATED["timestamp"], "event": "CarrierLocation", "CarrierID": CARRIER,
         "StarSystem": "HR 3635", "SystemAddress": 1694121347427},
        {"timestamp": ASKED["timestamp"], "event": "CarrierJumpRequest", "CarrierID": CARRIER,
         "SystemName": "Shinrarta Dezhra", "SystemAddress": 3932277478106, "DepartureTime": ASKED["DepartureTime"]},
        {"timestamp": CALLED_OFF["timestamp"], "event": "CarrierJumpCancelled", "CarrierID": CARRIER}]


def test_a_squadrons_carrier_is_never_sent():
    site, out, reader = told(ticked())
    for line in (commander(PILOT), *({**line, "CarrierType": "SquadronCarrier"} for line in (LOCATED, ASKED, CALLED_OFF))):
        reader.line(json.dumps(line))
    out.one_round()
    assert sent(site) == []


def test_unticking_throws_away_what_was_waiting_and_nothing_of_hauls():
    config = ticked()
    site, out, reader = told(config)
    for line in (commander(PILOT), LOCATED, stats("2026-12-20T12:00:00Z"), ASKED):
        reader.line(json.dumps(line))
    plugin.CarrierChoice(lambda: config).choose(False)
    out.settings_changed()
    out.one_round()
    assert [event["event"] for event in sent(site)] == ["CarrierStats"]


def test_only_ok_keeps_the_choice_and_it_ticks_no_other_box(settings_tab, monkeypatch):  # noqa: F811
    config, _ = settings_tab
    monkeypatch.setitem(plugin._ui, "carrier_var", Box(1))
    plugin._save_settings()
    assert plugin._carrier_choice().on() is False
    plugin.prefs_changed("Test Pilot", False)
    assert plugin._carrier_choice().on() is True
    assert not plugin._choice().on() and not plugin._explore_choice().on()


def test_the_settings_and_the_guide_say_what_is_sent_who_sees_it_and_how_to_stop():
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    for said in ("system", "when the game starts and when the carrier arrives", "every commander you play on this PC",
                 "nly you can see it", "ntick", "othing more is sent", "last place stays"):
        assert said in plugin.TELL_CARRIER_MEANS and said in guide, said
    page = (ROOT / "apps/web/src/lib/components/plugin-sent.ts").read_text(encoding="utf-8")
    for text in (guide, page, plugin.__doc__):
        assert plugin.TELL_CARRIER in " ".join(text.split())


# -- kept and told, in the database -----------------------------------------------------------


async def carriers(client, who="mine", **asked):
    return await client.get(CARRIERS, params=asked, headers={"X-Test-Account": who} if who else {})


async def mine(client, **asked) -> list[dict]:
    answer = await carriers(client, **asked)
    assert answer.status_code == 200 and answer.headers["cache-control"] == "private, no-store"
    assert answer.json()["ready"] is True
    return answer.json()["carriers"]


def told_of(found: list[dict]) -> tuple:
    (one,) = found
    return one["system_name"], one["seen_at"], one["jump"] and one["jump"]["system_name"]


@pytest.mark.db
def test_a_docking_at_the_members_own_carrier_says_where_it_is_and_no_other(database):  # noqa: F811
    site = the_site()

    async def scenario(client, key):
        await send(client, key, [stats("2026-12-20T09:00:00Z")])
        before = await mine(client)
        await send(client, key, [docked_at_a_carrier(ANOTHER, "2026-12-20T10:00:00Z")])
        elsewhere = await mine(client)
        await send(client, key, [docked_at_a_carrier(CARRIER, "2026-12-20T11:00:00Z")])
        return before, elsewhere, await mine(client), (await carriers(client, "theirs")).json(), (
            await carriers(client, None)).status_code

    before, elsewhere, after, theirs, nobody = session(database, scenario)
    assert before == elsewhere and told_of(before) == (None, None, None)
    assert after[0]["callsign"] == "AAA-000" and after[0]["system_id64"] == str(site["system_id64"])
    named = after[0]["system_name"] == site["system_name"]
    assert named and after[0]["seen_at"] == "2026-12-20T11:00:00Z" and after[0]["place"] is not None
    assert theirs == {"ready": True, "carriers": []} and nobody == 401


@pytest.mark.db
def test_the_docking_before_the_first_status_line_counts(database):  # noqa: F811
    """Dock at the carrier, then open Carrier Management: only now is it known as the member's."""
    async def scenario(client, key):
        docking = located_at_a_carrier(CARRIER, "2026-12-20T11:00:00Z")
        await send(client, key, [docking])
        await send(client, key, [stats("2026-12-20T11:05:00Z")], docked=docking)
        return await mine(client)

    (one,) = session(database, scenario)
    # The cut-down line gives no name; the galaxy has it.
    assert one["seen_at"] == "2026-12-20T11:00:00Z" and (one["system_name"] == the_site()["system_name"])


@pytest.mark.db
def test_the_newest_line_wins_in_any_order_and_sending_again_changes_nothing(database):  # noqa: F811
    older = changed(LOCATED, "2026-12-20T10:00:00Z")
    newer = changed(LOCATED, "2026-12-20T14:00:00Z", StarSystem="Hemang", SystemAddress=4756709905082)

    async def scenario(client, key):
        answers = [await send(client, key, [stats("2026-12-20T09:00:00Z"), newer, older])]
        answers += [await send(client, key, [one]) for one in (older, newer)]
        return answers, await mine(client)

    (first, *again), found = session(database, scenario)
    assert told_of(found) == ("Hemang", "2026-12-20T14:00:00Z", None)
    assert (first["kept"], first["repeated"], first["refused"], first["left_for_later"]) == (2, 1, 0, 0)
    assert [(one["kept"], one["repeated"]) for one in again] == [(0, 1), (0, 1)]


@pytest.mark.db
def test_a_jump_asked_for_is_told_as_that_and_goes_when_called_off_or_made(database):  # noqa: F811
    here = changed(LOCATED, "2026-12-20T10:00:00Z")
    asked = changed(ASKED, "2026-12-20T10:10:00Z", DepartureTime="2026-12-20T10:25:00Z")
    off = changed(CALLED_OFF, "2026-12-20T10:12:00Z")
    again = changed(ASKED, "2026-12-20T10:15:00Z", DepartureTime="2026-12-20T10:30:00Z")
    arrived = changed(LOCATED, "2026-12-20T10:31:00Z", StarSystem=ASKED["SystemName"],
                      SystemAddress=ASKED["SystemAddress"])

    async def scenario(client, key):
        found = []
        # The last two are the past journals sent again, out of order.
        for lines in ([stats("2026-12-20T09:00:00Z"), here], [asked], [off], [again], [arrived], [asked], [off, again]):
            await send(client, key, lines)
            found.append(await mine(client))
        return found

    found = session(database, scenario)
    to = "Shinrarta Dezhra"
    assert [told_of(one) for one in found] == [
        ("HR 3635", "2026-12-20T10:00:00Z", None), ("HR 3635", "2026-12-20T10:00:00Z", to),
        ("HR 3635", "2026-12-20T10:00:00Z", None), ("HR 3635", "2026-12-20T10:00:00Z", to),
        *[(to, "2026-12-20T10:31:00Z", None)] * 3]
    assert found[3][0]["jump"] == {"system_id64": str(ASKED["SystemAddress"]), "system_name": to,
                                   "leaves_at": "2026-12-20T10:30:00Z",
                                   # The twelve systems of the test's galaxy do not hold this one.
                                   "place": None}


@pytest.mark.db
def test_a_jump_says_where_it_goes_where_the_galaxy_has_the_system(database):  # noqa: F811
    schema = database.execute(
        "SELECT relation_schema FROM v3_meta.current_canonical_generation JOIN v3_meta.canonical_generation "
        "USING (generation_id)").fetchone()[0]
    to, name, *at = database.execute(
        f"SELECT id64, name, x_ly, y_ly, z_ly FROM {schema}.systems WHERE x_ly <> 0 ORDER BY id64 LIMIT 1").fetchone()

    async def scenario(client, key):
        await send(client, key, [stats("2026-12-20T09:00:00Z"), changed(
            ASKED, "2026-12-20T10:10:00Z", DepartureTime="2026-12-20T10:25:00Z", SystemAddress=to, SystemName="Said")])
        return await mine(client)

    ((one,),) = [session(database, scenario)]
    assert one["jump"] == {"system_id64": str(to), "system_name": name, "leaves_at": "2026-12-20T10:25:00Z",
                           "place": dict(zip("xyz", at, strict=True))}


@pytest.mark.db
def test_a_jump_back_to_where_it_was_last_seen_is_told(database):  # noqa: F811
    there = changed(LOCATED, "2026-12-20T10:00:00Z", StarSystem=ASKED["SystemName"],
                    SystemAddress=ASKED["SystemAddress"])
    # It has jumped away since, and no line of that reached the site.
    back = changed(ASKED, "2026-12-20T12:00:00Z", DepartureTime="2026-12-20T12:15:00Z")

    async def scenario(client, key):
        await send(client, key, [stats("2026-12-20T09:00:00Z"), there, back])
        return await mine(client)

    to = "Shinrarta Dezhra"
    assert told_of(session(database, scenario)) == (to, "2026-12-20T10:00:00Z", to)


@pytest.mark.db
def test_a_carrier_no_status_line_has_named_is_left_and_a_squadrons_is_not_listed(database):  # noqa: F811
    squadron = json.loads((ROOT / "tests/fixtures/haul/squadron-carrier-status.jsonl").read_text(encoding="utf-8"))

    async def scenario(client, key):
        unknown = await send(client, key, [changed(LOCATED, "2026-12-20T10:00:00Z")])
        await send(client, key, [changed(squadron, "2026-12-20T10:00:00Z"), docked_at_a_carrier(
            squadron["CarrierID"], "2026-12-20T10:05:00Z")])
        return unknown, await mine(client)

    unknown, found = session(database, scenario)
    assert (unknown["left_for_later"], unknown["kept"], found) == (1, 0, [])


@pytest.mark.db
def test_each_commander_has_their_own_and_the_way_to_a_system_is_told(two_commanders):  # noqa: F811
    connection = two_commanders
    schema = connection.execute(
        "SELECT relation_schema FROM v3_meta.current_canonical_generation JOIN v3_meta.canonical_generation "
        "USING (generation_id)").fetchone()[0]
    (goal, x, y, z), (here, name, *at) = (
        connection.execute(f"SELECT {columns} FROM {schema}.systems WHERE x_ly <> 0 ORDER BY id64 LIMIT 1 OFFSET {n}")
        .fetchone() for n, columns in enumerate(("id64, x_ly, y_ly, z_ly", "id64, name, x_ly, y_ly, z_ly")))

    async def scenario(client, key):
        await send(client, key, [stats("2026-12-20T09:00:00Z"), changed(
            LOCATED, "2026-12-20T10:00:00Z", SystemAddress=here, StarSystem="Another name"), changed(
            ASKED, "2026-12-20T10:10:00Z", SystemAddress=goal, DepartureTime="2026-12-20T10:25:00Z")])
        # An older carrier of the same commander's, long gone, and the second commander's.
        await send(client, key, [stats("2024-01-01T09:00:00Z", ANOTHER, Callsign="BBB-000")])
        body = {"fid": SECOND_FID, "plugin_version": "0.8.0", "events": [
            stats("2026-12-20T08:00:00Z", 3700000011, Callsign="CCC-000"),
            changed(LOCATED, "2026-12-20T08:01:00Z", CarrierID=3700000011)]}
        answer = await client.post("/api/v1/plugin/events", json=body, headers={"Authorization": "Bearer %s" % key})
        assert answer.status_code == 200
        return await mine(client, to=str(goal)), await mine(client, to="1"), (await carriers(client, to="x")).status_code

    found, no_way, odd = session(connection, scenario)
    assert [one["callsign"] for one in found] == ["AAA-000", "CCC-000"]
    assert found[1]["commander_name"] == "Test Commander Two" and found[1]["system_name"] == "HR 3635"
    # This one the test's galaxy has: its own name for the system, and the way.
    apart = sum((a - b) ** 2 for a, b in zip(at, (x, y, z), strict=True)) ** 0.5
    assert found[0]["system_name"] == name and abs(found[0]["distance_ly"] - apart) < 0.01
    # And where it is about to jump to, for the way to it once it is there.
    assert found[0]["jump"]["place"] == {"x": x, "y": y, "z": z}
    # The other it does not have: no place and no distance, never Sol's.
    assert (found[1]["place"], found[1]["distance_ly"]) == (None, None)
    assert [one["distance_ly"] for one in no_way] == [None, None] and odd == 422


@pytest.mark.db
def test_a_build_from_before_migration_046_keeps_working_and_takes_it_up(database, monkeypatch):  # noqa: F811
    where = [changed(LOCATED, "2026-12-20T10:00:00Z"), docked_at_a_carrier(CARRIER, "2026-12-20T09:30:00Z"),
             changed(CALLED_OFF, "2026-12-20T10:12:00Z")]
    monkeypatch.setattr(carrier_place, "_READY", False)
    database.execute("DROP TABLE v3_private.trip")
    for column in ("system_id64", "system_name", "system_seen_at", "jump_system_id64", "jump_system_name",
                   "jump_leaves_at", "jump_told_at"):
        database.execute("ALTER TABLE v3_private.haul_carrier DROP COLUMN %s" % column)

    async def scenario(client, key):
        early = await send(client, key, [stats("2026-12-20T09:00:00Z"), *where])
        told_early = (await carriers(client)).json()
        # Applied while the site runs, and again: no restart, and no harm.
        for _ in range(2):
            database.execute(MIGRATION.read_text(encoding="utf-8"))
        late = await send(client, key, where)
        return early, told_early, late, await mine(client)

    early, told_early, late, found = session(database, scenario)
    assert (early["kept"], early["left_for_later"], early["refused"]) == (1, 2, 0)
    assert told_early == {"ready": False, "carriers": []}
    assert (late["kept"], late["left_for_later"]) == (2, 0)
    assert told_of(found) == ("HR 3635", "2026-12-20T10:00:00Z", None)


@pytest.mark.db
def test_a_jump_with_the_member_aboard_counts_from_the_plugin_and_from_an_upload(database, monkeypatch):  # noqa: F811
    """Through the store of journals, which never says so to Haul by itself."""
    from tests import test_plugin_journal as journals

    # That file's addresses, with this file's member.
    monkeypatch.setattr(journals, "MINE", MINE)

    def body(at: str) -> dict:
        line = json.dumps(changed(JUMPED, at)).encode() + b"\n"
        whose = json.dumps(commander(MY_FID, "2026-12-20T08:00:00Z")).encode() + b"\n"
        one = plugin.ExplorationFile("Journal.2026-12-20T080000.01.log")
        return plugin.ExplorationBatch(one.read_all(whose + line)).body()

    async def page_user(request):
        from edfinder_api.auth import AuthenticatedUser
        return AuthenticatedUser(account_id=MINE, commander_name=None, is_owner=False,
                                 recent_auth_at=datetime.now(timezone.utc), session_id=journals.uuid.uuid4())
    monkeypatch.setattr(journals.page_route, "get_request_user", page_user)
    monkeypatch.setattr(journals.page_route, "require_same_origin", lambda request: None)

    async def status_line(client, key):
        await send(client, key, [stats("2026-12-20T07:00:00Z")])

    async def by_plugin(client, key):
        return await journals.taken(client, key, body("2026-12-20T10:00:00Z"))

    async def by_upload(client, key):
        lines = [commander(MY_FID, "2026-12-20T08:00:00Z"), changed(JUMPED, "2026-12-20T12:00:00Z")]
        events = [{"event_type": line["event"], "event_timestamp": line["timestamp"], "source_file": "a.log",
                   "source_record_hash": hashlib.sha256(json.dumps(line).encode()).hexdigest(), "source_offset": place,
                   "payload": plugin.as_the_page_writes(
                       {name: value for name, value in line.items() if name not in ("timestamp", "event")})}
                  for place, line in enumerate(lines)]
        answer = await client.post("/api/v1/journal/verified-imports", json={
            "parser_version": "test", "events": events, "files": [
                {"name": "a.log", "content_sha256": "0" * 64, "size_bytes": 10, "line_count": 2, "event_count": 2}]})
        assert answer.status_code == 200 and answer.json()["held_files"] == [], answer.text

    session(database, status_line)
    seen = []
    for way in (by_plugin, by_upload):
        database.execute("DELETE FROM v3_identity.plugin_key")
        journals.through_the_addresses(database, way)
        seen.append(database.execute(
            "SELECT system_name, to_char(system_seen_at AT TIME ZONE 'UTC', 'HH24:MI') "
            "FROM v3_private.haul_carrier").fetchall())
    database.execute("TRUNCATE v3_private.private_import, v3_private.journal_event, "
                     "v3_private.journal_import_file CASCADE")
    assert seen == [[("HR 6421", "10:00")], [("HR 6421", "12:00")]]
