"""A throwaway check of a read-only question for the Pi (not for main).

The text is run as it stands, against the real fixture systems, with rows in
the listener's tables that are made up for this check alone. What it prints
is compared with the same sums made here from plain reads.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone
import math
import os
from pathlib import Path
import re
import subprocess
import time

from psycopg import sql
import pytest

from tests.helpers import exobiology_systems as real
from tests.test_exobiology_database import STRATUM, galaxy, heard  # noqa: F401

pytestmark = pytest.mark.db

TEXT = Path(__file__).parent / "fixtures/quiet/pi-question-quiet-areas.txt"
ODYSSEY = datetime(2021, 5, 19, 11, 30, tzinfo=timezone.utc)
BASE = datetime(2027, 1, 10, 12, 0, tzinfo=timezone.utc)
NOWHERE = 999_999_999

DOCKER = """#!/bin/bash
[ "$1 $2 $3 $4" = "exec -i edfinder-v3-phase4c-full-20260827_r5-postgres psql" ] || { echo "not the Pi's own words: $*" >&2; exit 64; }
shift 4
args=()
while [ $# -gt 0 ]; do
  case "$1" in -U) shift 2;; -d) shift 2; args+=(-d "$QUIET_TEST_CONNINFO");; *) args+=("$1"); shift;; esac
done
exec psql "${args[@]}"
"""
SYSTEMCTL = """#!/bin/bash
echo x >> "$QUIET_TEST_DIR/asked"
if [ "$(wc -l < "$QUIET_TEST_DIR/asked")" -gt "${QUIET_TEST_QUIET_FOR:-100000}" ]; then echo activating; exit 3; fi
echo inactive; exit 3
"""
DATE = """#!/bin/bash
case "$*" in *+%H*) echo "${QUIET_TEST_HOUR:-12}";; *+%M*) echo "${QUIET_TEST_MINUTE:-00}";; *) exec /usr/bin/date "$@";; esac
"""


def script(directory: Path) -> Path:
    lines = TEXT.read_text(encoding="utf-8").splitlines(keepends=True)
    assert lines[0].startswith("sudo tee /run/edfinder-quiet-question.sh >/dev/null <<'QUIET_QUESTION_END' && sudo systemd-run ")
    assert lines[-1] == "QUIET_QUESTION_END\n"
    body = "".join(lines[1:-1])
    assert "\t" not in body
    assert not re.search(r"\b(INSERT|UPDATE|DELETE|TRUNCATE|CREATE|DROP|ALTER|COPY|GRANT|VACUUM|ANALYZE|REINDEX)\b", body)
    assert body.count("SET default_transaction_read_only = on;\nSET statement_timeout = '20s';") == 2
    path = directory / "question.sh"
    path.write_text(body, encoding="utf-8")
    for name, text in (("docker", DOCKER), ("systemctl", SYSTEMCTL), ("date", DATE), ("sleep", "#!/bin/bash\nexit 0\n")):
        (directory / name).write_text(text, encoding="utf-8")
        (directory / name).chmod(0o755)
    return path


def ask(galaxy, directory: Path, **settings: str) -> str:  # noqa: F811
    path = script(directory)
    (directory / "asked").write_text("", encoding="utf-8")
    done = subprocess.run(
        ["bash", str(path)], capture_output=True, text=True, timeout=600, check=False,
        env={**os.environ, "PATH": f"{directory}:{os.environ['PATH']}", "QUIET_TEST_CONNINFO": galaxy.conninfo,
             "QUIET_TEST_DIR": str(directory), **settings})
    assert done.returncode == 0, done.stderr
    assert done.stderr == "", done.stderr
    return done.stdout


def tables(printed: str) -> dict[str, dict[tuple[str, ...], tuple[int, ...]]]:
    found: dict[str, dict[tuple[str, ...], tuple[int, ...]]] = {}
    name = None
    for line in printed.splitlines():
        if line.startswith("TABLE "):
            name = line.split(":")[0][6:]
            found[name] = {}
        elif name and " | " in line and not line.endswith("with_walked"):
            cells = line.split(" | ")
            found[name][tuple(cells[:-4])] = tuple(map(int, cells[-4:]))
    return found


def share_name(checked: int, part: int) -> str:
    if checked < 10:
        return "0 under 10 checked"
    return ("1 quiet, under 1 in 20" if part / checked < 0.05 else "2 to 1 in 5" if part / checked < 0.2
            else "3 busy, 1 in 5 and over")


def test_the_question_counts_what_the_records_hold(galaxy, tmp_path, capsys):  # noqa: F811
    schema = galaxy.schema
    systems = {row[0]: row[1:] for row in galaxy.all(
        "SELECT id64, x_ly, y_ly, z_ly, source_updated_at, name FROM {s}.systems WHERE lifecycle_state = 'ACTIVE'")}
    bodies = galaxy.all(
        "SELECT b.system_id64, b.frontier_body_id, b.body_pk, b.body_class, b.surface_temperature_k, b.surface_gravity_g, "
        "a.display_name, b.source_updated_at, b.is_main_star, b.spectral_class, b.lifecycle_state "
        "FROM {s}.bodies b LEFT JOIN v3_vocab.atmosphere_classification a USING (atmosphere_classification_id)")
    hot = {row[0] for row in bodies if row[8] and re.search(r"^[OBAG]([^A-Za-z]|$)", row[9] or row[3] or "")}
    life = {row[0]: row[1:] for row in galaxy.all(
        "SELECT c.body_pk, c.signal_count, c.observed_at FROM {s}.body_signal_current c JOIN v3_vocab.signal_type t "
        "USING (signal_type_id) WHERE t.display_name = 'Biological'")}

    def right_kind(row) -> bool:
        return (row[10] == "ACTIVE" and row[3] == "High metal content world" and row[4] is not None and 165 <= row[4] <= 450
                and row[5] is not None and row[5] <= 0.62 and bool(re.match(r"(hot )?thin ", row[6] or "", re.I)))

    by_number = {(row[0], row[1]): row for row in bodies if row[1] is not None and 0 <= row[1] <= 4095}
    wanted = real.found_near(STRATUM)
    order = list(dict.fromkeys(planet.system_id64 for planet in wanted.planets))
    assert len(order) >= 12
    flags, number = [], 0
    for place, id64 in enumerate(order):
        when = BASE + timedelta(days=place)
        for key, row in sorted(by_number.items()):
            if key[0] != id64 or row[8]:
                continue
            number += 1
            if right_kind(row):
                # Nobody maps in the first eight systems; then every second planet is mapped.
                mapped = place >= 8 and number % 2 == 0
                flags.append((id64, key[1], when, number % 3 == 0 or mapped, mapped, None))
                # A later word about the same planet is not the first, and counts for nothing.
                flags.append((id64, key[1], when + timedelta(days=40), True, True, None))
            elif number % 4 == 0:
                flags.append((id64, key[1], when + timedelta(hours=1), False, place >= 8, None))
            elif number % 4 == 1:
                flags.append((id64, key[1], when, None, True, None))
    # Two planets whose own record is younger than what was said of them: one found before, one new to everybody.
    early = list(dict.fromkeys(flag[:2] for flag in flags if right_kind(by_number[flag[:2]])))[:2]
    assert len(early) == 2
    flags = [flag for flag in flags if flag[:2] not in early]
    flags += [(early[0][0], early[0][1], by_number[early[0]][7] + timedelta(hours=12), True, False, True),
              (early[1][0], early[1][1], by_number[early[1]][7] + timedelta(hours=12), False, False, False),
              (NOWHERE, 3, BASE, True, True, None)]
    anchors = list(real.stations())
    galaxy.connection.execute(sql.SQL(
        "INSERT INTO v3_state.reach_anchor (system_id64, position) "
        "SELECT id64, cube(array[x_ly, y_ly, z_ly]) FROM {} WHERE id64 = ANY(%s)").format(
            sql.Identifier(schema, "systems")), (anchors,))
    try:
        with heard(galaxy, body_flag_sighting=[
                {"system_id64": s, "body_id": b, "source_record_ts": when, "observed_at": when, "walked": walked,
                 "mapped": mapped, "discovered": discovered} for s, b, when, walked, mapped, discovered in flags]):
            printed = ask(galaxy, tmp_path)
            cut_off = ask(galaxy, tmp_path, QUIET_TEST_QUIET_FOR=str(7 * 4))
    finally:
        galaxy.connection.execute("DELETE FROM v3_state.reach_anchor")
    with capsys.disabled():
        print("\nWHAT IT PRINTED\n" + printed + "\nCUT OFF\n" + cut_off)

    first: dict[tuple[int, int], tuple] = {}
    for flag in sorted(flags, key=lambda one: one[2]):
        first.setdefault(flag[:2], flag)
    near = defaultdict(lambda: [None, 0, 0, 0])
    for s, _, when, walked, mapped, _ in first.values():
        one = near[s]
        one[0] = when if one[0] is None else min(one[0], when)
        one[1] += walked is not None
        one[2] += bool(walked)
        one[3] += bool(mapped) and walked is not None
    found, left_out = [], [0, 0]
    for (s, b), (_, _, when, walked, _, discovered) in first.items():
        row = by_number.get((s, b))
        if walked is None or row is None or not right_kind(row) or s in hot:
            continue
        renewed = row[7] >= when - timedelta(days=1)
        if renewed and discovered is not True:
            left_out[0] += 1
            left_out[1] += walked
            continue
        signals = life.get(row[2])
        told = signals[0] if signals and (renewed or signals[1] < when) else 0
        found.append(dict(
            s=s, when=when, walked=int(walked), weight="light" if row[5] <= 0.28 else "heavier",
            record="3 renewed since" if renewed else "0 before Odyssey" if row[7] < ODYSSEY
            else "1 Odyssey to 2 years" if row[7] < when - timedelta(days=730) else "2 younger",
            life="2 or more" if told > 1 else "1" if told > 0 else "not known"))
    homes = [systems[id64][:3] for id64 in anchors]
    came = {}
    for one in found:
        came[one["s"]] = min(came.get(one["s"], one["when"]), one["when"])
    for one in found:
        here, since = systems[one["s"]][:3], came[one["s"]]
        checked = walked = mapped = in_cells = mapped_in_cells = 0
        for s, (when, n, w, m) in near.items():
            if s == one["s"] or s not in systems or not when < since:
                continue
            there = systems[s][:3]
            if math.dist(here, there) <= 200:
                checked, walked, mapped = checked + n, walked + w, mapped + m
            if sum((there[axis] // 100 - here[axis] // 100) ** 2 for axis in range(3)) <= 4:
                in_cells, mapped_in_cells = in_cells + n, mapped_in_cells + m
        known = [other[3] for id64, other in systems.items() if id64 != one["s"] and other[3] is not None
                 and other[3] < since - timedelta(days=7) and math.dist(here, other[:3]) <= 30]
        since_odyssey = sum(when >= ODYSSEY for when in known)
        far = min(math.dist(here, home) for home in homes)
        one.update(
            n30=len(known), ody30=since_odyssey,
            A=share_name(checked, mapped), W=share_name(checked, walked), C=share_name(in_cells, mapped_in_cells),
            B="0 under 10 known" if len(known) < 10 else "1 under half" if since_odyssey / len(known) < 0.5
            else "2 to three quarters" if since_odyssey / len(known) < 0.75 else "3 three quarters and over",
            people="1 to 50 ly" if far <= 50 else "2 to 1000 ly" if far <= 1000 else "3 over 1000 ly")

    def expected(*keys: str) -> dict[tuple[str, ...], tuple[int, ...]]:
        sums: dict[tuple[str, ...], list] = {}
        for one in found:
            line = sums.setdefault(tuple(one[key] for key in keys), [0, 0, set(), set()])
            line[0] += 1
            line[1] += one["walked"]
            line[2].add(one["s"])
            if one["walked"]:
                line[3].add(one["s"])
        return {key: (line[0], line[1], len(line[2]), len(line[3])) for key, line in sums.items()}

    # The look around each system, statement by statement: how many known systems within 30 ly, and how many since Odyssey.
    part_sql = re.search(r"read -r -d '' PART <<'SQL'\n(.*?)\nSQL\n", TEXT.read_text(encoding="utf-8"), re.S).group(1)
    looked = set()
    with heard(galaxy, body_flag_sighting=[
            {"system_id64": s, "body_id": b, "source_record_ts": when, "observed_at": when, "walked": walked,
             "mapped": mapped, "discovered": discovered} for s, b, when, walked, mapped, discovered in flags]):
        for part in range(10):
            rows = subprocess.run(
                ["psql", "-X", "-q", "-At", "-d", galaxy.conninfo, "-v", f"galaxy={schema}", "-v", "parts=10", "-v", f"part={part}"],
                input=part_sql, capture_output=True, text=True, check=True)
            assert rows.stderr == ""
            looked |= {tuple(line.split("|")[10:12]) for line in rows.stdout.splitlines() if line.startswith("P|")}
    assert looked == {(str(one["n30"]), str(one["ody30"])) for one in found}
    assert len(looked) >= 4 and any(int(since) for _, since in looked)
    assert tables(printed) == {
        "G": expected("A", "weight"), "G2": expected("A"), "N": expected("C", "weight"), "W": expected("W", "weight"),
        "H": expected("B", "weight"), "I": expected("A", "B"), "J": expected("A", "people", "weight"),
        "K": expected("record", "A"), "L": expected("A", "life", "weight"), "M": expected("B", "people")}
    assert len(found) >= 30 and left_out == [1, 0]
    assert (f"Planets found before, with the game word on walking: {len(found)}  New to everybody or not said (left out): 1 "
            "of which walked on 0  Systems heard of that the galaxy has no place for: 1") in printed
    # The check is worth something only where the classes differ.
    assert len({one["A"] for one in found}) >= 3 and len({one["weight"] for one in found}) == 2
    assert len({one["record"] for one in found}) >= 2
    assert printed.rstrip().endswith("END: 10 of 10 parts")
    # Counts only: no system is named.
    assert not any(row[4] in printed for row in systems.values())
    # A nightly job that begins ends it between two parts, and it says how far it came.
    assert "STOPPED EARLY: edfinder-galaxy-update began" in cut_off
    assert cut_off.rstrip().endswith("END: 3 of 10 parts")


@pytest.mark.parametrize("settings, says", [
    ({"QUIET_TEST_QUIET_FOR": "2"}, "NOT STARTED: edfinder-backup-full is running."),
    ({"QUIET_TEST_HOUR": "16", "QUIET_TEST_MINUTE": "00"}, "NOT STARTED: a nightly job or a backup begins within 45 minutes."),
    ({"QUIET_TEST_HOUR": "02", "QUIET_TEST_MINUTE": "08"}, "NOT STARTED: a nightly job or a backup begins within 45 minutes."),
    ({"QUIET_TEST_HOUR": "06", "QUIET_TEST_MINUTE": "59"}, "NOT STARTED: a nightly job or a backup begins within 45 minutes."),
    ({"QUIET_TEST_CONNINFO": "dbname=there_is_no_such_database"}, "NOT STARTED: the database did not answer."),
])
def test_it_does_not_start_at_a_bad_time(galaxy, tmp_path, settings, says):  # noqa: F811
    path = script(tmp_path)
    (tmp_path / "asked").write_text("", encoding="utf-8")
    done = subprocess.run(
        ["bash", str(path)], capture_output=True, text=True, timeout=120, check=False,
        env={**os.environ, "PATH": f"{tmp_path}:{os.environ['PATH']}", "QUIET_TEST_CONNINFO": galaxy.conninfo,
             "QUIET_TEST_DIR": str(tmp_path), **settings})
    assert done.returncode == 0
    assert says in done.stdout and "TABLE" not in done.stdout and "END" not in done.stdout


def test_the_whole_paste_starts_it_in_the_background_and_the_answer_can_be_read(capsys):
    """On GitHub's machine there is no such database: it must say so in the answer's file, and return."""
    began = time.monotonic()
    pasted = subprocess.run(["bash", str(TEXT)], capture_output=True, text=True, timeout=60, check=False)
    assert pasted.returncode == 0, pasted.stderr
    assert pasted.stdout == "Started. Nothing is changed by it.\n"
    assert time.monotonic() - began < 20
    answer = ""
    for _ in range(60):
        time.sleep(1)
        answer = subprocess.run(["sudo", "cat", "/var/tmp/edfinder-quiet-answer.txt"], capture_output=True, text=True,
                                check=False).stdout
        if "NOT STARTED" in answer:
            break
    with capsys.disabled():
        print("\nTHE ANSWER'S FILE\n" + answer)
    assert answer.startswith("QUIET AREAS (nothing is changed), begun ") and "NOT STARTED: " in answer
