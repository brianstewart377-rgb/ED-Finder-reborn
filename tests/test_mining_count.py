"""A throwaway check of a read-only count for the Pi (not for main).

The command is taken out of the page as it stands and run by a shell, with a stand-in for
`sudo docker exec` that refuses any other container, user or database. Spansh's twelve real
fixture systems are loaded with the nightly work's own programs. What is printed is compared
with the same sums made here from the records, without SQL.
"""
from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timedelta, timezone
import io
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import time

from psycopg import sql
import pytest

import spansh_system_state
from spansh_delta import haul_markets
from tests.test_galaxy_scores import template  # noqa: F401
from tests.test_galaxy_update import run as nightly_update
from tests.test_haul_markets import MADE, every_station, expected as haul_expected
from tests.test_reach import pi  # noqa: F401

pytestmark = pytest.mark.db

PAGE = Path(__file__).parent / "fixtures/mining_count/mm-count.md"
GALAXY = "v3_gen_phase4c_full_20260827_r5"
NOW = datetime.now(timezone.utc).replace(microsecond=0)
STATES = ("Stronghold", "Fortified", "Exploited", "Unoccupied")
HOTSPOTS = {"alexandrite", "benitoite", "bromellite", "grandidierite", "lowtemperaturediamond", "monazite",
            "musgravite", "opal", "painite", "platinum", "rhodplumsite", "serendibite", "tritium"}

SUDO = """#!/bin/bash
[ "$1 $2 $3 $4" = "docker exec edfinder-v3-phase4c-full-20260827_r5-postgres psql" ] || { echo "not the Pi's words: $*" >&2; exit 64; }
shift 4
args=()
while [ $# -gt 0 ]; do
  case "$1" in
    -U) [ "$2" = edfinder_v3 ] || exit 65; shift 2;;
    -d) [ "$2" = edfinder_v3_phase4c_full_20260827_r5 ] || exit 66; shift 2; args+=(-d "$COUNT_TEST_CONNINFO");;
    *) args+=("$1"); shift;;
  esac
done
exec psql "${args[@]}"
"""


def command() -> str:
    (block,) = re.findall(r"```bash\n(.*?)\n```", PAGE.read_text(encoding="utf-8"), re.S)
    assert "\n" not in block
    return block


def statements() -> list[str]:
    words = shlex.split(command())
    return [words[at + 1] for at, word in enumerate(words) if word == "-c"]


def ask(pi, directory: Path, text: str) -> subprocess.CompletedProcess:  # noqa: F811
    (directory / "sudo").write_text(SUDO, encoding="utf-8")
    (directory / "sudo").chmod(0o755)
    return subprocess.run(["bash", "-c", text], capture_output=True, text=True, timeout=300, check=False, env={
        **os.environ, "PATH": f"{directory}:{os.environ['PATH']}", "COUNT_TEST_CONNINFO": pi.conninfo})


def tables(printed: str) -> list[list[dict[str, str]]]:
    found = []
    for part in re.split(r"\(\d+ rows?\)\n", printed):
        lines = [line for line in part.splitlines() if line.strip()]
        if not lines:
            continue
        names = [name.strip() for name in lines[0].split("|")]
        assert set(lines[1]) <= set("-+")
        found.append([dict(zip(names, (value.strip() for value in line.split("|")), strict=True)) for line in lines[2:]])
    return found


def when(text: str) -> datetime:
    return datetime.fromisoformat(re.sub(r"\+00$", "+00:00", text.replace(" ", "T").replace("Z", "+00:00")))


def prepare(pi, directory: Path) -> list[dict]:  # noqa: F811
    """The records, with three things moved so that every column has something to count."""
    records = deepcopy(list(pi.records.values()))
    by_name = {record["name"]: record for record in records}
    by_name["Borann"]["powerState"] = "Fortified"
    by_name["Maia"]["timestamps"]["powerState"] = NOW.isoformat()
    fresh = haul_expected([by_name["Maia"]])
    station = next(one for one in every_station(by_name["Maia"]) if one["id"] in fresh)
    station["market"]["updateTime"] = (NOW - timedelta(days=2)).isoformat()
    # The hotspots come as on the Pi: by the nightly galaxy update, which refuses to run when a number of the
    # database's list of signals means something else than the importer's.
    nightly_update(pi, directory, records)
    dump = directory / "galaxy_stations.json"
    dump.write_text("".join(json.dumps(record) + "\n" for record in records), encoding="utf-8")
    load = io.BytesIO()
    spansh_system_state.write_load_stream([str(dump)], load, snapshot=False, source_label="test")
    done = subprocess.run(["psql", "-X", "-q", "-d", pi.conninfo], input=load.getvalue(), capture_output=True, check=False)
    assert done.returncode == 0, done.stderr.decode()
    assert haul_markets.keep(pi.connection, Path("unused"), MADE, progress=False, systems=records).whole_file
    pi.connection.execute("INSERT INTO v3_state.haul_market_fill (file_modified_at, started_at, stations_read, stations_written) "
                          "VALUES (now(), '2026-12-28 04:02+00', 452158, 7)")
    # A ring that is no longer listed, and one whose hotspots are all counted as none: neither may be counted.
    gone, empty = (next(ring for body in by_name[name]["bodies"] for ring in body.get("rings") or []
                        if (ring.get("signals") or {}).get("signals")) for name in ("Deriv-Dar", "Wregoe ZN-X c28-28"))
    (left,) = pi.connection.execute("UPDATE " + GALAXY + ".rings SET lifecycle_state = 'RETIRED', retired_at = now() "
                                    "WHERE name = %s RETURNING ring_pk", (gone["name"],)).fetchall()
    assert left and pi.connection.execute(
        "UPDATE " + GALAXY + ".ring_signal_current SET signal_count = 0 WHERE ring_pk = (SELECT ring_pk FROM " + GALAXY
        + ".rings WHERE name = %s)", (empty["name"],)).rowcount == len(empty["signals"]["signals"])
    for body in by_name["Deriv-Dar"]["bodies"]:
        body["rings"] = [ring for ring in body.get("rings") or [] if ring is not gone]
    empty["signals"] = None
    return records


def sums(records: list[dict]) -> dict[str, dict[str, int]]:
    sells = haul_expected(records)
    found: dict[str, dict[str, int]] = {}
    for record in records:
        state = record.get("powerState")
        if state not in STATES:
            continue
        rings = [ring for body in record["bodies"] for ring in body.get("rings") or []]
        spots = [{good.lower() for good, count in ((ring.get("signals") or {}).get("signals") or {}).items() if count} & HOTSPOTS
                 for ring in rings]
        seen = [when(station["market"]["updateTime"]) for station in every_station(record) if station["id"] in sells]
        line = found.setdefault(state, dict.fromkeys((
            "systems", "with_a_ring", "with_hotspots", "with_platinum", "hotspots_and_market", "and_seen_in_30_days",
            "rings", "rings_with_hotspots"), 0))
        for name, number in (
                ("systems", 1), ("with_a_ring", bool(rings)), ("with_hotspots", any(spots)),
                ("with_platinum", any("platinum" in one for one in spots)),
                ("hotspots_and_market", any(spots) and bool(seen)),
                ("and_seen_in_30_days", any(spots) and any(one > NOW - timedelta(days=30) for one in seen)),
                ("rings", len(rings)), ("rings_with_hotspots", sum(map(bool, spots)))):
            line[name] += number
    return found


def test_the_count_prints_what_the_records_hold(pi, tmp_path, capsys):  # noqa: F811
    assert pi.schema == GALAXY
    records = prepare(pi, tmp_path)
    belts = pi.one("SELECT count(*) FROM {s}.rings WHERE kind = 'BELT'")[0]
    assert belts > 0
    done = ask(pi, tmp_path, command())
    with capsys.disabled():
        print("\nPRINTED\n" + done.stdout + "belts in the table, not counted: %d" % belts)
        for record in records:
            rings = [ring for body in record["bodies"] for ring in body.get("rings") or []]
            print("RECORD", record["name"], record.get("powerState"), (record.get("timestamps") or {}).get("powerState"), [
                sorted((ring.get("signals") or {}).get("signals") or {}) for ring in rings])
    assert (done.returncode, done.stderr) == (0, "")
    galaxy, states, nights, looked = tables(done.stdout)
    assert galaxy == [{"galaxy_the_site_reads": GALAXY}]

    want: dict[str, list[int]] = {}
    for record in records:
        if not (record.get("population") or any("arrier" not in (one.get("type") or "") for one in every_station(record))):
            continue
        line = want.setdefault(record.get("powerState") or "none", [0, 0])
        line[0] += 1
        at = (record.get("timestamps") or {}).get("powerState")
        line[1] += at is not None and when(at) < NOW - timedelta(days=7)
    assert {one["power_state"]: [int(one["systems"]), int(one["power_older_than_7_days"])] for one in states} == want
    assert len(want) == 5

    assert [one["stations_read"] for one in nights] == ["452158", str(len(haul_expected(records)) + sum(
        1 for record in records for one in every_station(record) if one.get("market") and not haul_markets.moves(one.get("type"))
        and one["id"] not in haul_expected(records)))]
    assert nights[0]["started"] == "28 Dec 04:02" and nights[0]["read_to_the_end"] == ""
    assert re.fullmatch(r"\d\d:\d\d", nights[1]["read_to_the_end"])

    got = {one.pop("power_state"): {name: int(value) for name, value in one.items()} for one in looked}
    assert got == sums(records)
    assert got["Stronghold"]["and_seen_in_30_days"] == 1 and set(got) == set(STATES)


def test_it_can_change_nothing_and_stops_by_itself(pi, tmp_path):  # noqa: F811
    *settings, last = statements()
    assert settings[:3] == ["SET default_transaction_read_only = on", "SET statement_timeout = '90s'", "SET jit = off"]
    assert all(re.match(r"(SELECT|WITH) ", one) for one in [*settings[3:], last])
    start = command()[:command().index(' -c "SELECT')]
    assert ask(pi, tmp_path, start + ' -c "SHOW statement_timeout" -A -t').stdout.strip() == "90s"
    refused = ask(pi, tmp_path, start + ' -c "DELETE FROM v3_state.load_log"')
    assert "cannot execute DELETE in a read-only transaction" in refused.stderr
    # A part that takes too long is said, and the next part still comes.
    slow = ask(pi, tmp_path, start.replace("90s", "200ms") + ' -c "SELECT pg_sleep(2)" -c "SELECT 7 AS next"')
    assert "canceling statement due to statement timeout" in slow.stderr and " 7" in slow.stdout


def test_it_goes_by_the_indexes_and_looks_at_3000_free_systems(pi, tmp_path, capsys):  # noqa: F811
    """Made-up rows, for the sizes alone: 24,000 systems of a power among 120,000, 600,000 rings."""
    prepare(pi, tmp_path)
    run = pi.connection.execute
    (ring,) = run(sql.SQL("SELECT min(ring_pk) FROM {}.rings WHERE kind = 'RING'").format(sql.Identifier(GALAXY))).fetchone()
    run("SET session_replication_role = replica")
    run("INSERT INTO v3_state.system_state (system_id64, name, x_ly, y_ly, z_ly, population, power_state, system_updated_at, "
        "content_hash, source) SELECT 9000000000000 + n, 'Made up', 0, 0, 0, 1, CASE WHEN n <= 1700 THEN 'Stronghold' "
        "WHEN n <= 5200 THEN 'Fortified' WHEN n <= 21000 THEN 'Exploited' WHEN n <= 60000 THEN 'Unoccupied' END, now(), 'x', 'x' "
        "FROM generate_series(1, 120000) n")
    columns = [name for name, in run("SELECT attname FROM pg_attribute WHERE attrelid = %s::regclass AND attnum > 0 "
                                     "AND NOT attisdropped ORDER BY attnum", (GALAXY + ".rings",)).fetchall()]
    made = {"ring_pk": "9000000000000 + n", "system_id64": "9000000000000 + (n + 4) / 5", "source_ring_id64": "9000000000000 + n"}
    run("INSERT INTO " + GALAXY + ".rings (" + ", ".join(columns) + ") SELECT " + ", ".join(
        made.get(name, "r." + name) for name in columns) + " FROM " + GALAXY + ".rings r, generate_series(1, 600000) n "
        "WHERE r.ring_pk = %s", (ring,))
    run("INSERT INTO " + GALAXY + ".ring_signal_current (ring_pk, signal_type_id, signal_count, source_run_id, observed_at) "
        "SELECT 9000000000000 + n, 110, 1, gen_random_uuid(), now() FROM generate_series(1, 600000) n")
    run("SET session_replication_role = origin")
    run("ANALYZE v3_state.system_state")
    run("ANALYZE " + GALAXY + ".rings")
    run("ANALYZE " + GALAXY + ".ring_signal_current")
    last = statements()[-1]
    plan = "\n".join(line for line, in run(sql.SQL("EXPLAIN {}").format(sql.SQL(last))).fetchall())  # type: ignore[arg-type]
    began = time.monotonic()
    done = ask(pi, tmp_path, command())
    took = time.monotonic() - began
    with capsys.disabled():
        print("\nPLAN\n" + plan + "\nPRINTED\n" + done.stdout + "took %.1f s" % took)
    assert (done.returncode, done.stderr) == (0, "")
    assert not re.search(r"Seq Scan on (rings|ring_signal_current)", plan)
    assert "ring_signal_current_pk" in plan
    looked = {one["power_state"]: one for one in tables(done.stdout)[3]}
    assert looked["Unoccupied"]["systems"] == "3000"
    assert int(looked["Exploited"]["systems"]) >= 15800 and int(looked["Stronghold"]["systems"]) >= 1700
