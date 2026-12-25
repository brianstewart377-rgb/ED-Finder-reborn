"""NOT to be merged: a question for the Pi, pasted as the owner will paste it, on a
database with a handful of rows. Only "sudo docker exec -i <container>" is played."""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone
import math
import os
from pathlib import Path
import subprocess

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api.exobiology import rules  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402
from tests.test_exobiology_database import about, galaxy, heard, no_lines  # noqa: E402, F401

pytestmark = pytest.mark.db
QUESTION = (Path(__file__).parent / "fixtures/pi-question.txt").read_text(encoding="utf-8")


def asked(galaxy, tmp_path) -> tuple[str, list[list[str]]]:  # noqa: F811
    played = tmp_path / "sudo"
    played.write_text('#!/bin/bash\n[ "$1 $2 $3" = "docker exec -i" ] && [ "$5" = psql ] || exit 9\nshift 5\n'
                      'args=()\nwhile [ $# -gt 0 ]; do case "$1" in -U|-d) shift 2;; *) args+=("$1"); shift;; esac; done\n'
                      'exec psql "${args[@]}" -d "$HERE"\n')
    played.chmod(0o755)
    done = subprocess.run(["bash"], input=QUESTION, text=True, capture_output=True, timeout=120,
                          env={**os.environ, "HERE": galaxy.conninfo, "PATH": f"{tmp_path}:{os.environ['PATH']}"})
    print(done.stdout, done.stderr)
    assert (done.returncode, done.stderr) == (0, "")
    assert done.stdout.rstrip().endswith("END: 20 of 20 parts")
    table = done.stdout.split("record | life", 1)[1].splitlines()[1:-1]
    return done.stdout, [[cell.strip() for cell in line.split("|")] for line in table]


def test_with_nothing_heard_it_prints_an_empty_table(no_lines, tmp_path):  # noqa: F811
    assert asked(no_lines, tmp_path)[1] == [[""] * 6 + ["0"] * 6]


def expected_of_players(planets, first, places, anchors):
    """What table A should say, worked out here from the records themselves. ``first``: each
    planet's first report, when and what it said."""
    main = {id64: next(body["subType"] for body in record["bodies"] if body.get("mainStar"))
            for id64, record in real.records().items()}
    sets: list[dict] = [defaultdict(list) for _ in range(5)]
    band = lambda g: next(top for top in ("0.10", "0.28", "0.35", "0.45", "0.62") if g <= float(top))  # noqa: E731
    kept = [one for one in planets if one.gravity_g <= 0.62 and one.temperature_k <= 450 and one.body_pk in first]
    for one in planets:
        if main[one.system_id64][0] in "OBAG" and not main[one.system_id64][1].isalpha():
            continue
        if not (one.gravity_g <= 0.62 and one.temperature_k <= 450) or one.body_pk not in first:
            continue
        came, *said = first[one.body_pk]
        renewed = one.updated_at >= came - timedelta(days=1)
        age = "3 renewed since" if renewed else "1 over 2 years" if one.updated_at < came - timedelta(days=731) else "2 younger"
        signals = one.signals.get("Biological") or 0
        life = "3 or more" if signals > 2 else str(signals) if signals else "not known"
        top = band(one.gravity_g)
        lightest = band(min(other.gravity_g for other in kept if other.system_id64 == one.system_id64))
        x, y, z = places[one.system_id64]
        off = "1 to 100" if abs(y) <= 100 else "2 to 300" if abs(y) <= 300 else "3 over"
        ly = min(math.dist((x, y, z), anchor) for anchor in anchors)
        people = "1 to 50" if ly <= 50 else "2 to 200" if ly <= 200 else "3 to 1000" if ly <= 1000 else "4 over"
        row = (one.system_id64, *said)
        for at, key in enumerate(((age, life, top, "", "", ""), (age, "", "", lightest, "", ""),
                                  ("", "", "", lightest, off, ""), ("", "", "", "", off, people), ("",) * 6)):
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
    places = {id64: [record["coords"][axis] for axis in "xyz"] for id64, record in real.records().items()}
    homes = sorted({one.system_id64 for one in planets})
    before = {id64: places[id64][1] for id64 in homes[:8]}
    for at, id64 in enumerate(before):   # Moved up and down, to have every height and distance.
        places[id64][1] = (30.0, 100.0, 299.0, -900.0, 400.0, -2000.0, -60.0, 301.0)[at]
    anchors = [(places[homes[0]][0] + 5, 30.0, places[homes[0]][2]), (places[homes[9]][0], places[homes[9]][1] - 180, places[homes[9]][2])]
    beside = places[homes[-1]]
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
            said, table = asked(no_lines, tmp_path)
    finally:
        for id64, y in before.items():
            connection.execute(f"UPDATE {systems} SET y_ly = %s WHERE id64 = %s", (y, id64))
        connection.execute("DELETE FROM v3_state.reach_anchor")
        for row in kept:
            connection.execute("INSERT INTO v3_state.reach_anchor VALUES (%s, %s::cube)", row)
    wanted = expected_of_players(planets, first, places, anchors)
    print(*wanted, sep="\n")
    assert table == wanted
    assert {row[4] for row in wanted} == {"", "1 to 100", "2 to 300", "3 over"} and len({row[5] for row in wanted}) >= 4
    assert len({row[3] for row in wanted}) >= 4
    assert "3 renewed since" in {row[0] for row in wanted}
