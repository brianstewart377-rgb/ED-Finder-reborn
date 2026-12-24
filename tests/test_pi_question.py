"""NOT to be merged: a question for the Pi, pasted as the owner will paste it, on a
database with a handful of rows. Only "sudo docker exec -i <container>" is played."""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone
import math
import os
from pathlib import Path
import re
import subprocess
import uuid

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api.exobiology import rules  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402
from tests.helpers import my_journal as j  # noqa: E402
from tests.test_exobiology_database import MINE, THEIRS, about, galaxy, heard, no_lines, uploaded  # noqa: E402, F401

pytestmark = pytest.mark.db
QUESTION = (Path(__file__).parent / "fixtures/pi-question.txt").read_text(encoding="utf-8")


def asked(galaxy, tmp_path) -> tuple[str, dict[str, list[list[str]]]]:  # noqa: F811
    played = tmp_path / "sudo"
    played.write_text('#!/bin/bash\n[ "$1 $2 $3" = "docker exec -i" ] && [ "$5" = psql ] || exit 9\nshift 5\n'
                      'args=()\nwhile [ $# -gt 0 ]; do case "$1" in -U|-d) shift 2;; *) args+=("$1"); shift;; esac; done\n'
                      'exec psql "${args[@]}" -d "$HERE"\n')
    played.chmod(0o755)
    done = subprocess.run(["bash"], input=QUESTION, text=True, capture_output=True, timeout=120,
                          env={**os.environ, "HERE": galaxy.conninfo, "PATH": f"{tmp_path}:{os.environ['PATH']}"})
    print(done.stdout, done.stderr)
    assert (done.returncode, done.stderr) == (0, "")
    tables: dict[str, list[list[str]]] = {}
    for line in done.stdout.splitlines():
        if line.startswith("TABLE "):
            tables[line[6]] = []
        elif "|" in line:
            tables[max(tables)].append([cell.strip() for cell in line.split("|")])
    assert done.stdout.rstrip().endswith("END")
    return done.stdout, tables


def test_with_nothing_heard_it_prints_empty_tables(no_lines, tmp_path):  # noqa: F811
    with_a_file(no_lines, MINE, 1)
    try:
        said, tables = asked(no_lines, tmp_path)
        assert list(tables) == ["A", "B", "C", "D"] and said.count("(0 rows)") == 4
    finally:
        without_files(no_lines)


def with_a_file(galaxy, account: uuid.UUID, count: int) -> None:  # noqa: F811
    with galaxy.connection.transaction():
        galaxy.connection.execute("SET LOCAL session_replication_role = replica")
        for _ in range(count):
            galaxy.connection.execute(
                """INSERT INTO v3_private.journal_import_file (journal_file_id, private_import_id, owner_account_id,
                                                               file_name, content_sha256, size_bytes)
                   VALUES (%s, %s, %s, 'Journal.log', %s, 1)""",
                (uuid.uuid4(), uuid.uuid4(), account, uuid.uuid4().bytes * 2))


def without_files(galaxy) -> None:  # noqa: F811
    with galaxy.connection.transaction():
        galaxy.connection.execute("SET LOCAL session_replication_role = replica")
        galaxy.connection.execute("DELETE FROM v3_private.journal_import_file")


def expected_of_players(planets, first, places, anchors):
    """What table A should say, worked out here from the records themselves. ``first``: each
    planet's first report, when and what it said."""
    main = {id64: next(body["subType"] for body in record["bodies"] if body.get("mainStar"))
            for id64, record in real.records().items()}
    sets: list[dict] = [defaultdict(list) for _ in range(4)]
    band = lambda g: next(top for top in ("0.10", "0.28", "0.35", "0.45", "0.62") if g <= float(top))  # noqa: E731
    kept = [one for one in planets if one.gravity_g <= 0.62 and one.temperature_k <= 450 and one.body_pk in first]
    for one in planets:
        if main[one.system_id64][0] in "OBAG" and not main[one.system_id64][1].isalpha():
            continue
        if not (one.gravity_g <= 0.62 and one.temperature_k <= 450) or one.body_pk not in first:
            continue
        came, *said = first[one.body_pk]
        renewed = one.updated_at >= came - timedelta(days=1)
        age = ("4 renewed since" if renewed else "1 before Odyssey" if one.updated_at < rules.ODYSSEY
               else "2 over 2 years" if one.updated_at < came - timedelta(days=731) else "3 younger")
        life = "-" if renewed else "known" if one.signals.get("Biological") else "not known"
        top = band(one.gravity_g)
        lightest = band(min(other.gravity_g for other in kept if other.system_id64 == one.system_id64))
        x, y, z = places[one.system_id64]
        off = "1 to 100" if abs(y) <= 100 else "2 to 300" if abs(y) <= 300 else "3 over"
        ly = min(math.dist((x, y, z), anchor) for anchor in anchors)
        people = "1 to 50" if ly <= 50 else "2 to 200" if ly <= 200 else "3 to 1000" if ly <= 1000 else "4 over"
        row = (one.system_id64, *said)
        for at, key in enumerate(((age, life, top, "", "", ""), (age, "", "", lightest, "", ""),
                                  ("", "", "", lightest, off, ""), ("", "", "", "", off, people))):
            sets[at][key].append(row)
    # In the order the question asks for.
    return [[*key, str(len(rows)), str(sum(w for _, w, _ in rows)), str(len({s for s, _, _ in rows})),
             str(len({s for s, w, _ in rows if w})), str(sum(m for _, _, m in rows)), str(sum(w and m for _, w, m in rows))]
            for groups in sets for key, rows in sorted(groups.items(), key=lambda one: (*one[0][:3], one[0][4], one[0][3], one[0][5]))]


def test_every_table_has_the_right_counts(no_lines, tmp_path):  # noqa: F811
    now = datetime.now(timezone.utc).replace(microsecond=0)
    planets = real.found_near(rules.CHOICES["stratum-tectonicas"].species).planets
    flags, first = [], {}
    for number, one in enumerate(planets):
        came = now - timedelta(hours=3, minutes=number)
        if one.updated_at.year == 2026:   # The galaxy's record was renewed by that visit, or since.
            came = one.updated_at
        if number == 1:      # The sender did not say.
            flags.append(about(one, came, mapped=True))
            continue
        was, had = number % 3 == 0, number % 4 == 0
        flags.append(about(one, came, walked=was, mapped=had))
        first[one.body_pk] = (came, was, had)
        if number % 5 == 0:  # What a later visitor finds is not what the first one found.
            flags.append(about(one, came + timedelta(hours=1), walked=True, mapped=True))
    with_a_file(no_lines, THEIRS, 1)
    with_a_file(no_lines, MINE, 2)
    for line, account in story(planets):
        uploaded(no_lines, line, account, j.FIRST if account == MINE else j.SECOND)
    places = {id64: [record["coords"][axis] for axis in "xyz"] for id64, record in real.records().items()}
    homes = sorted({one.system_id64 for one in planets})
    before = {id64: places[id64][1] for id64 in homes[:8]}
    for at, id64 in enumerate(before):   # Moved up and down, to have every height and distance.
        places[id64][1] = (30.0, 100.0, 299.0, -900.0, 400.0, -2000.0, -60.0, 301.0)[at]
    anchors = [(places[homes[0]][0] + 5, 30.0, places[homes[0]][2]), (places[homes[9]][0], places[homes[9]][1] - 180, places[homes[9]][2])]
    beside = places[int(j.YR_U_3[0])]
    anchors.append((beside[0] + 10, beside[1], beside[2]))
    connection, systems = no_lines.connection, f"{no_lines.schema}.systems"
    kept = connection.execute("SELECT system_id64, position::text FROM v3_state.reach_anchor").fetchall()
    try:
        connection.execute("DELETE FROM v3_state.reach_anchor")
        for at, anchor in enumerate(anchors):
            connection.execute("INSERT INTO v3_state.reach_anchor VALUES (%s, cube(%s::float8[]))", (at + 1, list(anchor)))
        for id64 in before:
            connection.execute(f"UPDATE {systems} SET y_ly = %s WHERE id64 = %s", (places[id64][1], id64))
        with heard(no_lines, body_flag_sighting=flags):
            said, tables = asked(no_lines, tmp_path)
    finally:
        without_files(no_lines)
        for id64, y in before.items():
            connection.execute(f"UPDATE {systems} SET y_ly = %s WHERE id64 = %s", (y, id64))
        connection.execute("DELETE FROM v3_state.reach_anchor")
        for row in kept:
            connection.execute("INSERT INTO v3_state.reach_anchor VALUES (%s, %s::cube)", row)
    wanted = expected_of_players(planets, first, places, anchors)
    print(*wanted, sep="\n")
    assert tables["A"][1:] == wanted
    assert {row[4] for row in wanted} == {"", "1 to 100", "2 to 300", "3 over"} and len({row[5] for row in wanted}) >= 4
    assert len({row[3] for row in wanted}) >= 4
    assert "4 renewed since" in {row[0] for row in wanted}
    assert tables["B"][1:] == [["f", "SAAScanComplete", "2 to 10,000", "1", "{12.0,12.0,12.0}"],
                               ["t", "SAAScanComplete", "1 to 1,000 ls", "2", "{4.0,4.0,7.5}"],
                               ["t", "Touchdown", "1 to 1,000 ls", "1", "{9.0,9.0,9.0}"]]
    assert [[re.sub(r"\W|Codex_Ent_|_Name", "", row[0]), *row[1:]] for row in tables["C"][1:]] == [
        ["Stratum_07", "4", "{6.0,7.0,8.0}"]]
    assert tables["D"][1:] == [["f", "", "false", "1", "1", "1"], ["t", "false", "false", "2", "2", "2"],
                               ["t", "true", "true", "2", "2", "1"]]


def story(planets):
    """One member's lines, and one of another's that must not be counted."""
    def at(when: str, minutes: float = 0) -> str:
        moment = datetime.fromisoformat(when.replace("Z", "+00:00")) + timedelta(minutes=minutes)
        return moment.strftime("%Y-%m-%dT%H:%M:%SZ")

    places = [(str(one.system_id64), one.frontier_body_id, "Test System", "1") for one in planets]
    first = places[0]
    second = next(place for place in places if place[0] != first[0])
    third = next(place for place in places if place[0] not in (first[0], second[0]))
    fourth = next(place for place in places if place[0] == second[0] and place[1] != second[1]) if sum(
        place[0] == second[0] for place in places) > 1 else (second[0], 77, "Test System", "7")
    jump = {"event": "FSDJump", "StarSystem": "Test System", "StarPos": [0.0, 0.0, 0.0], "JumpDist": 30.0}
    touch = {"event": "Touchdown", "Body": "Test System 1", "Latitude": 1.0, "Longitude": 2.0, "OnPlanet": True}

    def jumped(place, when):
        return j.changed(jump, when, SystemAddress=int(place[0]))

    def scanned(place, when, ls, walked):
        extra = {} if walked is None else {"WasFootfalled": walked}
        return j.changed(j.PLANET, when, SystemAddress=int(place[0]), BodyID=place[1], DistanceFromArrivalLS=ls, **extra)

    def mapped(place, when):
        return j.changed(j.MAPPED, when, SystemAddress=int(place[0]), BodyID=place[1])

    def samples(place, begun, minutes, logged, species="Stratum Tectonicas"):
        yield j.sampled(species, place, begun, "Log", logged)
        yield j.sampled(species, place, at(begun, minutes), "Analyse", logged)

    lines = [
        jumped(first, "2026-12-01T10:00:00Z"), scanned(first, "2026-12-01T10:02:00Z", 500.0, False),
        mapped(first, "2026-12-01T10:04:00Z"),
        j.changed(touch, "2026-12-01T10:09:00Z", SystemAddress=int(first[0]), BodyID=first[1]),
        *samples(first, "2026-12-01T10:10:00Z", 6, False),
        jumped(second, "2026-12-02T10:00:00Z"), scanned(second, "2026-12-02T10:02:00Z", 900.0, True),
        scanned(fourth, "2026-12-02T10:03:00Z", 900.0, True), mapped(second, "2026-12-02T10:07:30Z"),
        *samples(second, "2026-12-02T10:20:00Z", 7, True), *samples(fourth, "2026-12-02T11:00:00Z", 8, True),
        jumped(third, "2025-06-01T10:00:00Z"), scanned(third, "2025-06-01T10:02:00Z", 5000.0, None),
        mapped(third, "2025-06-01T10:12:00Z"),
        # Later the game says it: the first scan that says so counts.
        scanned(third, "2026-12-03T09:00:00Z", 5000.0, False), *samples(third, "2026-12-03T10:00:00Z", 9, False),
        *samples((places[-1][0], 99, "Test System", "9"), "2026-12-04T10:00:00Z", 5, False, "Bacterium Aurasus"),
    ]
    return [*((line, MINE) for line in lines), *((line, THEIRS) for line in samples(first, "2026-12-05T10:00:00Z", 1, True))]
