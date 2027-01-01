"""The journal upload: a person's own flight log, kept private to their account.

The code review of 15 November 2026 found nothing tested these routes. They
matter for three reasons. They hold the most personal thing on the site, so
"only the account that sent it can read it" has to be true. A journal is
kept only for a commander the account has proved it owns through Frontier's
sign-in. And they load their store by name at run time (routers/v3_journal.py,
``_store``), which is the kind of link a clean-up can cut without any import
failing.

These tests go through the routes themselves, rate limiter included, against
real PostgreSQL 18 with every real migration: ``/verified-imports``, the
address the site's journal page sends to, and the addresses that read a
journal back. Being signed in is stood in for: the session cookie's lookup is
replaced by a header that names one of two accounts made for the test, so
everything after "who is asking" is the real code. Each account's commander
is linked by ``associate_verified_commander``, the function Frontier's
sign-in calls.

The journal sent is written for the test, because no player's journal belongs
in this repo; the commander in it, its name and Frontier ID, is made up for
the same reason. Every other fact in it is real: it is a jump to LP 634-1 and
a scan of each of its five bodies, with the system's real address and position
and the bodies' real names, read from the answers the live site gave on 15
November 2026 (apps/web/cypress/fixtures/journeys/lp-634-1). The tests of
sending old journals again use whole lines the game wrote
(tests/fixtures/journal and tests/fixtures/eddn_bodies).

Needs RATINGS_V4_VALIDATION_DATABASE_URL. CI sets EDF_DB_TESTS_REQUIRED=1 so
it cannot be skipped there.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import uuid
from datetime import date, datetime, timezone
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

os.environ.setdefault("CORS_ORIGINS", "https://journal-upload-test.invalid")

from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.journal import store  # noqa: E402
from edfinder_api.journal.commanders import ISSUER, associate_verified_commander  # noqa: E402
from edfinder_api.journal.event_contract import JOURNAL_EVENT_ALLOWLIST, JOURNAL_READER  # noqa: E402
from edfinder_api.main import connection_settings, init_connection  # noqa: E402
from edfinder_api.routers import v3_journal as journal_route  # noqa: E402
from tests.helpers.eddn_bodies import AIRLESS, line as real_line  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
RECORDED = ROOT / "apps/web/cypress/fixtures/journeys/lp-634-1"
MINE, THEIRS = uuid.uuid4(), uuid.uuid4()
# Each account's commander, made up for the test.
MY_FID, THEIR_FID = "F1000001", "F1000002"
UPLOAD = "/api/v1/journal/verified-imports"
# The site's own address, as the API's settings have it: uploads are taken
# from pages of the site only.
THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")
FILE_NAME = "Journal.2026-11-15T180000.01.log"


def the_journal(fid: str | None = MY_FID) -> tuple[dict, list[dict]]:
    """One journal file, as the page sends it: the file's facts and its events.
    The commander record says whose it is; ``fid=None`` leaves it out."""
    system = json.loads((RECORDED / "system.json").read_text())
    bodies = json.loads((RECORDED / "bodies.json").read_text())
    address = int(system["id64"])
    lines = [
        {"timestamp": "2026-11-15T18:00:00Z", "event": "Fileheader", "part": 1, "language": "English/UK",
         "Odyssey": True, "gameversion": "4.2.0.0", "build": "r312744/r0 "},
        *([{"timestamp": "2026-11-15T18:00:05Z", "event": "Commander", "FID": fid, "Name": "Test Pilot"}]
          if fid else []),
        {"timestamp": "2026-11-15T18:02:10Z", "event": "FSDJump", "StarSystem": system["name"],
         "SystemAddress": address, "StarPos": [system["x_ly"], system["y_ly"], system["z_ly"]],
         "StarClass": "DA", "JumpDist": 11.2, "FuelUsed": 1.9, "FuelLevel": 14.1},
    ]
    for number, body in enumerate(bodies):
        lines.append({"timestamp": "2026-11-15T18:03:%02dZ" % number, "event": "Scan", "ScanType": "Detailed",
                      "StarSystem": system["name"], "SystemAddress": address, "BodyName": body["name"],
                      "BodyID": number, "DistanceFromArrivalLS": body["distance_from_arrival_ls"] or 0.0,
                      "WasDiscovered": True, "WasMapped": False})
    return as_the_page_sends_it(lines)


def as_the_page_sends_it(lines: list[dict], name: str = FILE_NAME) -> tuple[dict, list[dict]]:
    text = "".join(json.dumps(line, separators=(", ", ":")) + "\r\n" for line in lines)
    events, offset = [], 0
    for line in lines:
        written = json.dumps(line, separators=(", ", ":"))
        events.append({
            "event_type": line["event"],
            "event_timestamp": line["timestamp"],
            "source_record_hash": hashlib.sha256(written.encode()).hexdigest(),
            "source_file": name,
            "source_offset": offset,
            "payload": {key: value for key, value in line.items() if key not in ("timestamp", "event")},
        })
        offset += len(written.encode()) + 2
    file = {"name": name, "content_sha256": hashlib.sha256(text.encode()).hexdigest(),
            "size_bytes": len(text.encode()), "line_count": len(lines), "event_count": len(lines),
            "first_event_at": lines[0]["timestamp"], "last_event_at": lines[-1]["timestamp"]}
    return file, events


def upload(file: dict, events: list[dict], reader: str = JOURNAL_READER) -> dict:
    return {"parser_version": reader, "files": [file], "events": events}


@pytest.fixture(scope="module")
def journal_database():
    from tests import test_v3_derived_product_publication as publication
    from tests.helpers import finder_seed
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as database:
        connection = database[0]
        for name in finder_seed.migration_names():
            connection.execute((publication.MIGRATIONS / name).read_text(encoding="utf-8"))
        for account in (MINE, THEIRS):
            connection.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
        asyncio.run(link_the_commanders(connection))
        yield connection


async def link_the_commanders(connection):
    """Each account's commander, linked as Frontier's sign-in links one."""
    pool = await the_apis_own_pool(connection)
    try:
        async with pool.acquire() as conn, conn.transaction():
            for account, fid in ((MINE, MY_FID), (THEIRS, THEIR_FID)):
                await associate_verified_commander(
                    conn, account_id=account, issuer=ISSUER, fid=fid, verified_at=datetime.now(timezone.utc))
    finally:
        await pool.close()


@pytest.fixture
def database(journal_database, monkeypatch):
    """The database with nobody's journal in it, and "who is asking" read from a header."""
    journal_database.execute(
        "TRUNCATE v3_private.private_import, v3_private.journal_event, v3_private.journal_import_file CASCADE")
    limiter.reset()

    async def who_is_asking(request):
        account = {"mine": MINE, "theirs": THEIRS}.get(request.headers.get("X-Test-Account", ""))
        if account is None:
            return None
        return AuthenticatedUser(account_id=account, commander_name=None, is_owner=False,
                                 recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    monkeypatch.setattr(journal_route, "get_request_user", who_is_asking)
    return journal_database


async def the_apis_own_pool(connection):
    """A pool whose connections are set up as the running API sets its own up
    (main.py). The upload hands the database whole JSON
    values, which only a connection set up that way accepts."""
    import asyncpg
    from psycopg.conninfo import conninfo_to_dict

    where = conninfo_to_dict(os.environ["RATINGS_V4_VALIDATION_DATABASE_URL"])
    return await asyncpg.create_pool(
        host=where.get("host"), port=int(where.get("port", 5432)), user=where.get("user"),
        password=where.get("password"), database=connection.info.dbname,
        min_size=1, max_size=2, statement_cache_size=0, init=init_connection,
        server_settings=connection_settings("journal_upload_test"))


def through_the_routes(connection, scenario):
    async def run():
        pool = await the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(journal_route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                         base_url="http://journal.test") as client:
                return await scenario(client)
        finally:
            await pool.close()
    return asyncio.run(run())


def me(**more) -> dict:
    return {"X-Test-Account": "mine", "Origin": THE_SITE, **more}


def them(**more) -> dict:
    return {"X-Test-Account": "theirs", "Origin": THE_SITE, **more}


def stored(connection) -> int:
    return connection.execute("SELECT count(*) FROM v3_private.journal_event").fetchone()[0]


READS = ["/summary", "/send-again", "/systems/6131166483162/firsts",
         "/travel-heatmap?min_x=-50&max_x=50&min_y=-50&max_y=50&min_z=-50&max_z=50&zoom=1"]


@pytest.mark.parametrize("path", READS)
def test_nobody_reads_a_journal_without_signing_in(database, path):
    async def scenario(client):
        return await client.get("/api/v1/journal" + path)

    answer = through_the_routes(database, scenario)
    assert answer.status_code == 401 and answer.json()["detail"] == "Sign-in required"


def test_nobody_sends_a_journal_without_signing_in(database):
    file, events = the_journal()

    async def scenario(client):
        return await client.post(UPLOAD, json=upload(file, events),
                                 headers={"Origin": THE_SITE})

    assert through_the_routes(database, scenario).status_code == 401
    assert stored(database) == 0


@pytest.mark.parametrize("origin", [None, "https://somewhere-else.example"])
def test_a_journal_is_taken_only_from_a_page_of_the_site_itself(database, origin):
    """A signed-in person's browser must not be made to upload by another site."""
    file, events = the_journal()
    headers = {"X-Test-Account": "mine", **({"Origin": origin} if origin else {})}

    async def scenario(client):
        return await client.post(UPLOAD, json=upload(file, events), headers=headers)

    answer = through_the_routes(database, scenario)
    assert answer.status_code == 403 and answer.json()["detail"] == "Trusted request origin required"
    assert stored(database) == 0


def test_a_journal_is_kept_and_its_receipt_says_what_was_taken(database):
    file, events = the_journal()

    async def scenario(client):
        sent = await client.post(UPLOAD, json=upload(file, events), headers=me())
        assert sent.status_code == 200, sent.text
        summary = await client.get("/api/v1/journal/summary", headers=me())
        return sent.json(), summary.json()

    receipt, summary = through_the_routes(database, scenario)
    assert len(receipt["import_ids"]) == 1 and receipt["held_files"] == []
    assert (receipt["files_admitted"], receipt["files_skipped"]) == (1, 0)
    assert (receipt["events_inserted"], receipt["duplicates_skipped"]) == (8, 0)
    assert summary == {"imported_files": 1}
    assert stored(database) == 8
    # What is kept is the real system, under the account and the commander
    # that sent it, and the commander has the name its journal gives it.
    kept = database.execute(
        """SELECT e.owner_account_id, c.commander_name, e.event_payload->>'StarSystem',
                  (e.event_payload->>'SystemAddress')::bigint
             FROM v3_private.journal_event e
             JOIN v3_identity.commander c ON c.commander_id = e.owner_commander_id
            WHERE e.event_type = 'FSDJump'""").fetchall()
    assert kept == [(MINE, "Test Pilot", "LP 634-1", 6131166483162)]


def test_the_same_file_sent_twice_is_kept_once(database):
    file, events = the_journal()

    async def scenario(client):
        first = await client.post(UPLOAD, json=upload(file, events), headers=me())
        second = await client.post(UPLOAD, json=upload(file, events), headers=me())
        return first.json(), second

    first, second = through_the_routes(database, scenario)
    assert first["events_inserted"] == 8
    assert second.status_code == 200, second.text
    again = second.json()
    assert (again["files_admitted"], again["files_skipped"], again["events_inserted"]) == (0, 1, 0)
    assert again["import_ids"] == first["import_ids"], "the second answer points at the import that kept it"
    assert stored(database) == 8


def test_what_one_account_sent_another_cannot_read(database):
    file, events = the_journal()

    async def scenario(client):
        sent = await client.post(UPLOAD, json=upload(file, events), headers=me())
        assert sent.status_code == 200, sent.text
        their_summary = await client.get("/api/v1/journal/summary", headers=them())
        my_summary = await client.get("/api/v1/journal/summary", headers=me())
        return their_summary.json(), my_summary.json()

    their_summary, my_summary = through_the_routes(database, scenario)
    assert stored(database) == 8
    assert (my_summary, their_summary) == ({"imported_files": 1}, {"imported_files": 0})


@pytest.mark.parametrize("whose, reason", [
    (MY_FID, "commander_not_linked"),       # my commander's journal, sent by the other account
    (None, "missing_commander_header"),     # a journal that does not say whose it is
])
def test_a_journal_is_held_unless_its_commander_is_the_senders_own(database, whose, reason):
    file, events = the_journal(fid=whose)

    async def scenario(client):
        return await client.post(UPLOAD, json=upload(file, events), headers=them())

    answer = through_the_routes(database, scenario)
    assert answer.status_code == 200, answer.text
    receipt = answer.json()
    assert receipt["held_files"] == [{"name": FILE_NAME, "reason": reason}]
    assert (receipt["files_admitted"], receipt["events_inserted"], receipt["import_ids"]) == (0, 0, [])
    assert stored(database) == 0


def test_fields_the_site_has_no_use_for_are_not_kept(database):
    """The page strips a journal down before sending it; the API does it again,
    so a changed or copied page cannot store more about a person than the
    site means to keep."""
    file, events = the_journal()
    jump = next(event for event in events if event["event_type"] == "FSDJump")
    jump["payload"] = {**jump["payload"], "Commander": "Somebody", "FID": "F0000000", "Wanted": True}

    async def scenario(client):
        return await client.post(UPLOAD, json=upload(file, events), headers=me())

    answer = through_the_routes(database, scenario)
    assert answer.status_code == 200, answer.text
    assert answer.json()["events_inserted"] == 8
    (payload,) = database.execute(
        "SELECT event_payload FROM v3_private.journal_event WHERE event_type = 'FSDJump'").fetchone()
    assert not {"Commander", "FID", "Wanted"} & set(payload)
    assert payload["StarSystem"] == "LP 634-1"


def test_an_event_the_site_does_not_take_is_refused_and_nothing_is_kept(database):
    file, events = the_journal()
    events[2] = {**events[2], "event_type": "ReceiveText", "payload": {"From": "Somebody", "Message": "o7"}}

    async def scenario(client):
        return await client.post(UPLOAD, json=upload(file, events), headers=me())

    answer = through_the_routes(database, scenario)
    assert answer.status_code == 422
    assert stored(database) == 0, "not the seven good events either: a batch is taken whole or not at all"


# -- the line of a start of the game, which the table takes since migration 068 -----------

# As the page sends it: three numbers of the game's line, side by side. The numbers are nobody's.
START = {"timestamp": "2026-11-15T18:00:06Z", "event": "Statistics", "Organic_Data": 2,
         "Organic_Data_Profits": 13350500, "Insurance_Claims": 2}
OLD_RULE = """
ALTER TABLE v3_private.journal_event DROP CONSTRAINT journal_event_event_type_check;
ALTER TABLE v3_private.journal_event ADD CONSTRAINT journal_event_event_type_check
    CHECK (event_type !~ '^Stat') NOT VALID;
"""


def with_a_start() -> tuple[dict, list[dict]]:
    whose = {"timestamp": "2026-11-15T18:00:05Z", "event": "Commander", "FID": MY_FID, "Name": "Test Pilot"}
    jump = {"timestamp": "2026-11-15T18:02:10Z", "event": "FSDJump", "StarSystem": "LP 634-1", "SystemAddress": 6131166483162,
            "StarPos": [-23.34375, -9.78125, 28.1875], "JumpDist": 11.2, "FuelUsed": 1.9, "FuelLevel": 14.1}
    return as_the_page_sends_it([whose, {**START, "Current_Wealth": 1000000, "Bank_Account": {"Insurance_Claims": 9}}, jump])


def starts(connection) -> list:
    return connection.execute(
        "SELECT event_payload, event_key ? 'source_record_hash' FROM v3_private.journal_event WHERE event_type = 'Statistics'").fetchall()


def test_of_the_line_of_a_start_three_numbers_are_kept_once(database, monkeypatch):
    monkeypatch.setattr(store, "_takes_statistics", False)
    file, events = with_a_start()

    async def scenario(client):
        return [(await client.post(UPLOAD, json=upload(file, events), headers=me())).json() for _ in range(2)]

    first, second = through_the_routes(database, scenario)
    assert (first["events_inserted"], second["events_inserted"]) == (3, 0)
    assert starts(database) == [({"Organic_Data": 2, "Organic_Data_Profits": 13350500, "Insurance_Claims": 2}, True)]


def test_before_migration_068_the_line_of_a_start_is_left_out_and_the_rest_is_kept(database, monkeypatch):
    """The build may go on before the migration: one such line must not lose a member's upload."""
    from tests.helpers import finder_seed

    monkeypatch.setattr(store, "_takes_statistics", False)
    file, events = with_a_start()

    async def scenario(client):
        sent = await client.post(UPLOAD, json=upload(file, events), headers=me())
        assert sent.status_code == 200, sent.text
        return sent.json()

    database.execute(OLD_RULE)
    try:
        before = through_the_routes(database, scenario)
        assert before["events_inserted"] == 2 and stored(database) == 2 and starts(database) == []
        assert store._takes_statistics is False
    finally:
        finder_seed.apply_migration(database, 68)
    # With the migration in, the same file sent again brings the line, and from then on it is not asked.
    after = through_the_routes(database, scenario)
    assert (after["files_skipped"], after["events_inserted"]) == (1, 1) and len(starts(database)) == 1
    assert store._takes_statistics is True


def test_migration_068_reads_no_row_and_can_be_run_again(database):
    from tests.helpers import finder_seed

    for _ in range(2):
        finder_seed.apply_migration(database, 68)
    rule, checked = database.execute(
        "SELECT pg_get_constraintdef(oid), convalidated FROM pg_constraint "
        "WHERE conrelid = 'v3_private.journal_event'::regclass AND conname = 'journal_event_event_type_check'").fetchone()
    # Every kind the site takes, and no other; and added without looking at the rows there.
    assert set(re.findall(r"'([A-Za-z]+)'", rule)) == set(JOURNAL_EVENT_ALLOWLIST) and len(JOURNAL_EVENT_ALLOWLIST) == 31
    assert checked is False
    text = (ROOT / "sql/v3/migrations/068_v3_journal_statistics.sql").read_text(encoding="utf-8")
    assert "lock_timeout" in text and "NOT VALID" in text
    assert not re.search(r"^\s*(UPDATE|INSERT|DELETE|SELECT|VALIDATE)\b", text, re.MULTILINE | re.IGNORECASE)


# -- sending old journals again ------------------------------------------------------

OLD_READER = "journal-import-worker-v3"
# What the page did not keep before December 2026.
NEW_FIELDS = {"WasFootfalled", "TidalLock", "WasLogged", "TotalEarnings", "IsNewEntry"}
REAL = {row["event"]: row for row in map(json.loads, (
    ROOT / "tests/fixtures/journal/eddi-journal-samples.jsonl").read_text(encoding="utf-8").splitlines())}
WHOSE = {"timestamp": "2016-01-01T00:00:00Z", "event": "Commander", "FID": MY_FID, "Name": "Test Pilot"}
# The real scan, with WasFootfalled PUT ON IT by this test: no real line that
# has the field is at hand (tests/fixtures/journal/README.md).
SCAN_WITH_FOOTFALL = {**AIRLESS, "WasFootfalled": False}
SEND_AGAIN = "/api/v1/journal/send-again"
FIRSTS = f"/api/v1/journal/systems/{AIRLESS['SystemAddress']}/firsts"


def real_lines(*more: dict, name: str = FILE_NAME) -> tuple[dict, list[dict]]:
    return as_the_page_sends_it([
        WHOSE, REAL["SellExplorationData"], SCAN_WITH_FOOTFALL, real_line("CodexEntry", EntryID=2440503),
        real_line("ScanOrganic", ScanType="Log"), REAL["SellOrganicData"], *more], name)


def as_the_old_page_sent_it(events: list[dict]) -> list[dict]:
    return [{**event, "payload": {key: value for key, value in event["payload"].items() if key not in NEW_FIELDS}}
            for event in events]


async def sent(client, body: dict, headers: dict | None = None) -> dict:
    answer = await client.post(UPLOAD, json=body, headers=headers or me())
    assert answer.status_code == 200, answer.text
    return answer.json()


async def to_send_again(client, headers: dict | None = None) -> int:
    answer = await client.get(SEND_AGAIN, headers=headers or me())
    assert answer.status_code == 200, answer.text
    return answer.json()["files"]


def payloads(connection) -> dict[str, dict]:
    return dict(connection.execute("SELECT event_type, event_payload FROM v3_private.journal_event").fetchall())


def everything(connection) -> dict:
    """Every row the upload writes, with the transaction that last wrote it:
    a row written again with the same content shows too."""
    return {table: sorted(map(repr, connection.execute(
        f"SELECT xmin::text, t.* FROM {table} t").fetchall())) for table in (
            "v3_private.journal_event", "v3_private.journal_import_file", "v3_private.journal_file_event",
            "v3_private.private_import", "v3_source.source_run", "v3_source.source_artifact")}


def test_an_old_file_sent_again_gains_what_was_not_kept_and_a_third_sending_changes_nothing(database):
    file, events = real_lines()

    async def scenario(client):
        first = await sent(client, upload(file, as_the_old_page_sent_it(events), OLD_READER))
        before, asked = payloads(database), await to_send_again(client)
        second = await sent(client, upload(file, events))
        after, asked_now = payloads(database), await to_send_again(client)
        settled = everything(database)
        third = await sent(client, upload(file, events))
        return first, before, asked, second, after, asked_now, settled, third

    first, before, asked, second, after, asked_now, settled, third = through_the_routes(database, scenario)
    assert first["events_inserted"] == 6 and not NEW_FIELDS & {key for kept in before.values() for key in kept}
    assert asked == 1
    # Four of the six lines have something new; the other two are not written.
    assert (second["events_inserted"], second["events_filled"], second["files_skipped"]) == (0, 4, 1)
    assert {event: set(after[event]) - set(before[event]) for event in after} == {
        "Commander": set(), "SellOrganicData": set(), "SellExplorationData": {"TotalEarnings"},
        "Scan": {"WasFootfalled", "TidalLock"}, "CodexEntry": {"IsNewEntry"}, "ScanOrganic": {"WasLogged"}}
    assert (after["Scan"]["WasFootfalled"], after["ScanOrganic"]["WasLogged"]) == (False, False)
    assert all(after[event][key] == value for event, kept in before.items() for key, value in kept.items())
    assert asked_now == 0
    assert (third["events_inserted"], third["events_filled"], third["files_admitted"]) == (0, 0, 0)
    assert third["import_ids"] == second["import_ids"]
    assert everything(database) == settled


def test_what_is_kept_is_never_changed_or_lost_by_sending_less_or_something_else(database):
    file, events = real_lines()
    other = [{**event, "payload": {**event["payload"], **({"WasMapped": True, "PlanetClass": "Icy body"}
              if event["event_type"] == "Scan" else {})}} for event in events]

    async def scenario(client):
        await sent(client, upload(file, events))
        settled = everything(database)
        less = await sent(client, upload(file, as_the_old_page_sent_it(events), OLD_READER))
        changed = await sent(client, upload(file, other))
        return settled, less, changed, await to_send_again(client)

    settled, less, changed, asked = through_the_routes(database, scenario)
    assert everything(database) == settled
    assert less["events_filled"] == changed["events_filled"] == asked == 0


def test_a_field_the_line_does_not_have_stays_not_known(database):
    file, events = as_the_page_sends_it([WHOSE, AIRLESS])

    async def scenario(client):
        await sent(client, upload(file, as_the_old_page_sent_it(events), OLD_READER))
        await sent(client, upload(file, events))
        return (await client.get(FIRSTS, headers=me())).json(), await to_send_again(client)

    firsts, asked = through_the_routes(database, scenario)
    assert "WasFootfalled" not in payloads(database)["Scan"] and payloads(database)["Scan"]["TidalLock"] is True
    (body,) = firsts["bodies"]
    assert body["walked"] is None and body["mapped"]["state"] == "nobody_yet"
    assert asked == 0, "the file has been read again: that its line lacks a field is no reason to ask for ever"


def test_a_line_is_filled_in_only_from_itself_not_from_a_later_one_about_the_same_thing(database):
    """Two samples of one species on one body are two lines, and each keeps what it said."""
    sample = real_line("ScanOrganic", ScanType="Log")
    later = {**sample, "timestamp": "2026-01-18T09:10:43Z", "WasLogged": True}
    old_file, old_events = as_the_page_sends_it([WHOSE, sample])
    new_file, new_events = as_the_page_sends_it([WHOSE, later], "Journal.2026-01-18T090000.01.log")

    async def scenario(client):
        await sent(client, upload(old_file, as_the_old_page_sent_it(old_events), OLD_READER))
        return await sent(client, upload(new_file, new_events))

    receipt = through_the_routes(database, scenario)
    assert (receipt["events_filled"], receipt["events_inserted"]) == (0, 1)
    assert database.execute("""SELECT event_payload->'WasLogged' FROM v3_private.journal_event
                                WHERE event_type = 'ScanOrganic' ORDER BY event_timestamp""").fetchall() == [
        (None,), (True,)]


def test_a_file_is_asked_for_until_all_of_it_has_been_read_again_by_the_new_page(database):
    file, events = real_lines()

    async def scenario(client):
        asked = [await to_send_again(client)]
        await sent(client, upload(file, as_the_old_page_sent_it(events), OLD_READER))
        # A page left open from before, then half the file from the new one.
        await sent(client, upload(file, as_the_old_page_sent_it(events), OLD_READER))
        asked.append(await to_send_again(client))
        await sent(client, upload({**file, "complete": False}, events[:4]))
        asked.append(await to_send_again(client))
        await sent(client, upload(file, [events[0], *events[4:]]))
        asked.append(await to_send_again(client))
        return asked, await to_send_again(client, them())

    assert through_the_routes(database, scenario) == ([0, 1, 1, 0], 0)
    assert "TidalLock" in payloads(database)["Scan"] and "WasLogged" in payloads(database)["ScanOrganic"]


def test_a_journal_first_sent_while_the_game_was_writing_it_is_not_asked_for_for_ever(database):
    """Only the finished file is still on the member's PC."""
    begun, begun_events = as_the_page_sends_it([WHOSE, AIRLESS])
    file, events = as_the_page_sends_it([WHOSE, AIRLESS, REAL["SellOrganicData"]])

    async def scenario(client):
        await sent(client, upload(begun, as_the_old_page_sent_it(begun_events), OLD_READER))
        before = await to_send_again(client)
        receipt = await sent(client, upload(file, events))
        return before, receipt, await to_send_again(client)

    before, receipt, after = through_the_routes(database, scenario)
    assert (before, after) == (1, 0)
    # The finished file is new; its first two lines are not, and gained too.
    assert (receipt["files_admitted"], receipt["events_inserted"], receipt["events_filled"]) == (1, 1, 1)


def test_the_later_part_of_a_long_file_is_kept(database):
    """A long file comes in several requests, each saying whose it is."""
    file, events = real_lines()

    async def scenario(client):
        first = await sent(client, upload({**file, "complete": False}, events[:3]))
        second = await sent(client, upload(file, [events[0], *events[3:]]))
        return first, second

    first, second = through_the_routes(database, scenario)
    assert (first["events_inserted"], second["events_inserted"], second["held_files"]) == (3, 3, [])
    assert first["import_ids"] == second["import_ids"] and stored(database) == 6


def test_two_sales_of_the_same_samples_are_two_and_an_old_sale_sent_again_is_still_one(database):
    sale = REAL["SellOrganicData"]
    again = {**sale, "timestamp": "2026-01-18T10:26:04Z"}
    file, events = as_the_page_sends_it([WHOSE, sale, again])

    async def scenario(client):
        await sent(client, upload({**file, "complete": False}, as_the_old_page_sent_it(events[:2]), OLD_READER))
        # Until December 2026 a sale was kept without saying which one it was.
        database.execute("""UPDATE v3_private.journal_event
                               SET event_key = event_key - 'RecordHash' - 'ObservedAt'
                             WHERE event_type = 'SellOrganicData'""")
        return await sent(client, upload(file, events)), await sent(client, upload(file, events))

    second, third = through_the_routes(database, scenario)
    assert (second["events_inserted"], third["events_inserted"]) == (1, 0)
    assert database.execute("""SELECT count(*), count(DISTINCT event_timestamp) FROM v3_private.journal_event
                                WHERE event_type = 'SellOrganicData'""").fetchone() == (2, 2)


def test_sending_again_does_not_use_up_the_day_but_new_lines_do(database, monkeypatch):
    file, events = real_lines()
    monkeypatch.setattr(store, "MAX_DAILY_EVENTS_PER_ACCOUNT", len(events))
    new_file, new_events = as_the_page_sends_it([WHOSE, AIRLESS], "Journal.2026-11-16T180000.01.log")

    async def scenario(client):
        await sent(client, upload(file, as_the_old_page_sent_it(events), OLD_READER))
        again = await sent(client, upload(file, events))
        return again, await client.post(UPLOAD, json=upload(new_file, new_events), headers=me())

    again, refused = through_the_routes(database, scenario)
    assert again["events_filled"] == 4
    assert refused.status_code == 429 and stored(database) == len(events)


def test_the_days_count_is_asked_of_the_database_once_and_then_kept(database, monkeypatch):
    file, events = real_lines()
    asked = []

    async def scenario(client):
        real = store.asyncpg.Connection.fetchval

        async def fetchval(self, query, *more, **options):
            if query == store._KEPT_TODAY_SQL:
                asked.append(await real(self, query, *more, **options))
                return asked[-1]
            return await real(self, query, *more, **options)
        monkeypatch.setattr(store.asyncpg.Connection, "fetchval", fetchval)
        for number, event in enumerate(events[1:], 1):
            part = {**file, "content_sha256": f"{number:064x}", "complete": False}
            await sent(client, upload(part, [events[0], event]))
        known = dict(store.kept_today.accounts)
        # A restart: nothing is known, so it is counted, and the limit holds.
        store.kept_today.forget()
        monkeypatch.setattr(store, "MAX_DAILY_EVENTS_PER_ACCOUNT", len(events))
        new_file, new_events = as_the_page_sends_it([WHOSE, AIRLESS], "Journal.2026-11-16T180000.01.log")
        refused = await client.post(UPLOAD, json=upload(new_file, new_events), headers=me())
        return known, refused

    known, refused = through_the_routes(database, scenario)
    assert len(events) > 2 and stored(database) == len(events)
    assert [number for _, _, number in known.values()] == [len(events)]
    assert asked == [0, len(events)] and refused.status_code == 429


def test_the_days_count_is_kept_for_ten_minutes_of_one_day():
    now, today = [0.0], [date(2026, 12, 24)]
    kept, account = store.KeptToday(lambda: now[0], lambda: today[0]), uuid.uuid4()
    kept.add(account, 5)
    assert kept.known(account) is None
    kept.counted(account, 100)
    kept.add(account, 7)
    now[0] = 599.0
    assert kept.known(account) == 107 and kept.known(uuid.uuid4()) is None
    now[0] = 600.0
    assert kept.known(account) is None
    kept.counted(account, 107)
    today[0] = date(2026, 12, 25)
    assert kept.known(account) is None


def test_who_was_first_is_told_to_the_member_alone(database):
    file, events = real_lines(
        # The real step onto a planet, MOVED by this test to the scanned one.
        {**REAL["Disembark"], "timestamp": "2026-01-18T00:00:00Z", "SystemAddress": AIRLESS["SystemAddress"],
         "BodyID": AIRLESS["BodyID"]})

    async def scenario(client):
        await sent(client, upload(file, events))
        mine = await client.get(FIRSTS, headers=me())
        theirs = await client.get(FIRSTS, headers=them())
        elsewhere = await client.get("/api/v1/journal/systems/6131166483162/firsts", headers=me())
        return mine, theirs.json(), elsewhere.json()

    mine, theirs, elsewhere = through_the_routes(database, scenario)
    scanned = {"scanned_at": "2023-03-25T15:50:57+00:00"}
    assert mine.json() == {
        "system_id64": str(AIRLESS["SystemAddress"]), "by_commander": [], "every_body_scanned": False, "visits": 1,
        "first_visited_at": "2023-03-25T15:50:57+00:00", "last_visited_at": "2026-01-18T00:00:00+00:00",
        "bodies": [{
            "frontier_body_id": "13", "body_name": AIRLESS["BodyName"],
            "discovered": {"state": "already", **scanned}, "mapped": {"state": "nobody_yet", **scanned},
            "walked": {"state": "first", **scanned},
            "done": {"scanned": True, "mapped": False, "landed": True, "sampled": []},
            # A small rock: no map of it is worth a detour.
            "star_or_planet": True, "worth_mapping": None}]}
    assert mine.headers["cache-control"] == "private, no-store"
    assert theirs["bodies"] == [] and elsewhere["bodies"] == []
