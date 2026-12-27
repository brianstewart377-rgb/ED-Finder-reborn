"""Reading Spansh's file system by system, and telling what in one has changed.

Fixtures are derived at test time from the checksum-pinned Spansh system dumps
and canonical export under ``tests/fixtures/ratings_v4_sources`` (twelve real
systems, base canonical rows from the published 2026-08-24 generation, Spansh
records fetched 2026-09-08).  No network, no database.
"""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
import gzip
import hashlib
import json
from pathlib import Path
import re
import sys
from uuid import uuid4

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "importer" / "src"))

from spansh_delta import (  # noqa: E402
    CONTENT_TABLES, ORBITAL_PHASE_COLUMNS, LineFormatError, SpanshStream, classify_material_change, normalize_system,
)
from v3_spansh.adapter import SpanshAdapter  # noqa: E402
from v3_spansh.contracts import COPY_COLUMNS  # noqa: E402
from tests.helpers.real_systems import load_source_fixture  # noqa: E402

FIXTURE = ROOT / "tests" / "fixtures" / "ratings_v4_sources"
HD_38179, ALIOTH, SOL, MAIA = 158872029, 1109989017963, 10477373803, 8216113749
THAILE, BORANN = 31639717276, 5070611621289


def base_rows_from_export(export: dict) -> dict[str, list[dict]]:
    """The committed canonical rows as {table: [rows by column]}; only the galaxy's own tables."""
    schema = export.get("canonical_schema")
    result: dict[str, list[dict]] = {}
    for table in ("systems", "bodies"):
        if table in export:
            result[table] = list(export[table])
    for extra in export.get("extras", ()):
        relation = extra.get("relation")
        if relation in CONTENT_TABLES and (schema is None or extra.get("schema") == schema):
            result[relation] = list(extra.get("rows", ()))
    return result


@pytest.fixture(scope="module")
def fixture_data():
    canonical, _, payloads = load_source_fixture(FIXTURE)
    records = {payload["system"]["id64"]: payload["system"] for payload in payloads}
    return base_rows_from_export(canonical), records


@pytest.fixture
def records(fixture_data):
    return deepcopy(fixture_data[1])


@pytest.fixture(scope="module")
def base(fixture_data):
    return fixture_data[0]


@pytest.fixture(scope="module")
def filled_base(fixture_data):
    """The base with what bodies orbit filled in (see parents_filled_in)."""
    return parents_filled_in(fixture_data[0], *fixture_data[1].values())


def _compact(record) -> bytes:
    return json.dumps(record, separators=(",", ":"), ensure_ascii=False).encode()


def write_galaxy(path: Path, records, *, compress: bool = True, layout: str = "spansh") -> Path:
    """Write records exactly as Spansh lays out galaxy*.json: '[', one compact
    object per line with a trailing comma (except the last), then ']'."""
    records = list(records)
    if layout == "spansh":
        lines = [b"["]
        for position, record in enumerate(records):
            suffix = b"," if position < len(records) - 1 else b""
            lines.append(b"    " + _compact(record) + suffix)
        lines.append(b"]")
        data = b"\n".join(lines) + b"\n"
    elif layout == "pretty":
        data = json.dumps(records, indent=2).encode()
    else:
        raise AssertionError(layout)
    path.write_bytes(gzip.compress(data, mtime=0) if compress else data)
    return path


def adapter_rows(record, *, observed: datetime | None = None):
    """Column-keyed canonical rows, as a database export would return them,
    with provenance deliberately different from the classifier's own."""
    adapter = SpanshAdapter(source_id=40, source_run_id=uuid4(),
                            observed_at=observed or datetime(2026, 8, 24, tzinfo=timezone.utc))
    batch = adapter.adapt_system(deepcopy(record))
    return {table: [dict(zip(COPY_COLUMNS[table], row, strict=True)) for row in batch.rows.get(table, [])]
            for table in CONTENT_TABLES}


# -- streaming ---------------------------------------------------------------

def test_line_parser_streams_spansh_layout_with_exact_receipt(tmp_path, records):
    path = write_galaxy(tmp_path / "galaxy_1day.json.gz", records.values())
    stream = SpanshStream(path)
    seen = list(stream)
    assert [item.record["id64"] for item in seen] == list(records)
    assert [item.ordinal for item in seen] == list(range(1, len(records) + 1))
    assert all(item.raw_bytes == len(_compact(records[item.record["id64"]])) for item in seen)
    receipt = stream.receipt
    assert receipt is not None and receipt.parser == "lines" and receipt.consumed_to_eof
    assert receipt.file_sha256 == hashlib.sha256(path.read_bytes()).hexdigest()
    assert receipt.file_bytes == path.stat().st_size
    assert receipt.decompressed_bytes == len(gzip.decompress(path.read_bytes()))
    assert receipt.systems == 12 and receipt.compressed
    with pytest.raises(ValueError, match="single use"):
        list(stream)


def test_plain_json_and_empty_array_are_accepted(tmp_path, records):
    plain = write_galaxy(tmp_path / "galaxy.json", list(records.values())[:2], compress=False)
    stream = SpanshStream(plain)
    assert len(list(stream)) == 2 and not stream.receipt.compressed
    empty = tmp_path / "empty.json.gz"
    empty.write_bytes(gzip.compress(b"[\n]\n", mtime=0))
    stream = SpanshStream(empty)
    assert list(stream) == [] and stream.receipt.systems == 0


@pytest.mark.parametrize("damage", ["cut_gzip", "no_closing_bracket", "missing_comma",
                                    "trailing_comma", "data_after_close", "bad_id64", "nan"])
def test_damaged_files_fail_closed_without_receipt(tmp_path, records, damage):
    some = list(records.values())[:3]
    if damage == "bad_id64":
        some[1]["id64"] = -5
    path = write_galaxy(tmp_path / "galaxy_1day.json.gz", some)
    text = gzip.decompress(path.read_bytes())
    if damage == "cut_gzip":
        path.write_bytes(path.read_bytes()[: path.stat().st_size // 2])
    else:
        if damage == "no_closing_bracket":
            text = text.rsplit(b"]", 1)[0]
        elif damage == "missing_comma":
            text = text.replace(b"},\n", b"}\n", 1)
        elif damage == "trailing_comma":
            text = text.replace(b"}\n]", b"},\n]")
        elif damage == "data_after_close":
            text += b"[]\n"
        elif damage == "nan":
            text = re.sub(rb'"population":[0-9]+', b'"population":NaN', text, count=1)
            assert b"NaN" in text
        path.write_bytes(gzip.compress(text, mtime=0))
    stream = SpanshStream(path, parser="lines")
    with pytest.raises(ValueError):
        list(stream)
    assert stream.receipt is None


def test_forced_line_parser_refuses_other_layouts(tmp_path, records):
    path = write_galaxy(tmp_path / "pretty.json.gz", list(records.values())[:2], layout="pretty")
    with pytest.raises(LineFormatError):
        list(SpanshStream(path, parser="lines"))


def test_auto_falls_back_to_ijson_for_pretty_printed_files(tmp_path, records):
    pytest.importorskip("ijson")
    path = write_galaxy(tmp_path / "pretty.json.gz", records.values(), layout="pretty")
    stream = SpanshStream(path)
    assert [item.record["id64"] for item in stream] == list(records)
    assert stream.receipt.parser == "ijson-fallback"
    assert stream.receipt.fallback_after_records == 0
    assert [item.raw_bytes for item in SpanshStream(path, parser="ijson")] == [
        len(_compact(record)) for record in records.values()]


def test_auto_fallback_mid_file_replays_without_duplicates(tmp_path, records):
    pytest.importorskip("ijson")
    values = list(records.values())
    path = write_galaxy(tmp_path / "mixed.json.gz", values)
    text = gzip.decompress(path.read_bytes()).split(b"\n")
    # Pretty-print the fourth record across several lines.
    text[4] = json.dumps(values[3], indent=1).encode() + b","
    path.write_bytes(gzip.compress(b"\n".join(text), mtime=0))
    stream = SpanshStream(path)
    ids = [item.record["id64"] for item in stream]
    assert ids == list(records)
    assert stream.receipt.parser == "ijson-fallback"
    assert stream.receipt.fallback_after_records == 3


def test_ijson_path_bounds_the_size_of_one_system(tmp_path, records, monkeypatch):
    pytest.importorskip("ijson")
    from spansh_delta import stream as stream_module

    path = write_galaxy(tmp_path / "pretty.json.gz", list(records.values())[:3], layout="pretty")
    monkeypatch.setattr(stream_module, "MAX_RECORD_BYTES", 1024)
    monkeypatch.setattr(stream_module, "_READ_SIZE", 1024)
    stream = SpanshStream(path)
    with pytest.raises(ValueError, match="bounded record size"):
        list(stream)
    assert stream.receipt is None


def test_non_array_root_is_refused_by_both_parsers(tmp_path, records):
    pytest.importorskip("ijson")
    path = tmp_path / "object.json.gz"
    path.write_bytes(gzip.compress(_compact(records[HD_38179]), mtime=0))
    for parser in ("auto", "ijson"):
        with pytest.raises(ValueError, match="JSON array"):
            list(SpanshStream(path, parser=parser))


# -- normalization and material change against the real 2026-08-24 base -------

BASE_TABLES = ("systems", "bodies", "body_composition", "rings",
               "body_signal_current", "body_genus_current")


def parents_filled_in(base, *records):
    """The base rows with what bodies orbit filled in, as spansh_delta.parents
    fills them in on a galaxy imported before 16 November 2026."""
    from spansh_delta.parents import fills

    filled = {body: parent for record in records for _, body, parent in fills(record)}
    rows = deepcopy(base)
    for row in rows["bodies"]:
        if row["direct_parent_body_pk"] is None and row["body_pk"] in filled:
            row["direct_parent_body_pk"] = filled[row["body_pk"]]
    return rows


def test_unchanged_real_system_matches_production_base_exactly(records, base):
    # HD 38179 was last updated in Spansh in 2021: its later record must map to
    # the very rows the published generation holds, float4 composition included.
    # Those rows were imported before 16 November 2026, when the importer read
    # only the first link of a body's list of what it orbits: planets 5 and 6
    # orbit a centre point nobody scanned, so they held no parent. That is the
    # one difference, and once it is filled in the rows match exactly.
    system = normalize_system(records[HD_38179])
    verdict = classify_material_change(system, base, policy="strict", tables=BASE_TABLES)
    assert verdict.changed_columns == ("bodies.direct_parent_body_pk",)
    assert verdict.rows_added == verdict.rows_removed == 0
    filled = parents_filled_in(base, records[HD_38179])
    for policy in ("strict", "stable"):
        verdict = classify_material_change(system, filled, policy=policy, tables=BASE_TABLES)
        assert verdict.status == "unchanged", verdict
        assert not verdict.admit


MINING_LOCATIONS = "$PlanetaryMiningLocation_Name;"


def test_mining_locations_in_a_real_record_are_a_change_to_its_signals(records, filled_base):
    """Alioth's record of September 2026 lists mining locations on seven
    bodies. The base was written before the importer knew that signal
    (migration 029), so it holds none of them."""
    listed = {body["name"]: body["signals"]["signals"][MINING_LOCATIONS]
              for body in records[ALIOTH]["bodies"]
              if MINING_LOCATIONS in ((body.get("signals") or {}).get("signals") or {})}
    assert listed == {"Alioth 1 a": 19, "Alioth 2 e": 15, "Alioth 3 a": 21, "Alioth 4 a": 9,
                      "Mackenzie's Legacy": 10, "Ousey Rock": 12, "Miller Rock": 29}

    system = normalize_system(records[ALIOTH])
    strict = classify_material_change(system, filled_base, policy="strict", tables=BASE_TABLES)
    stable = classify_material_change(system, filled_base, policy="stable", tables=BASE_TABLES)

    assert strict.status == "changed" and strict.changed_tables == ("bodies", "body_signal_current")
    assert (strict.rows_added, strict.rows_removed) == (7, 0)
    assert not system.unmapped_vocabulary
    # The stable comparison sets the orbital phase aside, and still sees them.
    assert stable.status == "changed" and stable.changed_tables == ("body_signal_current",)
    assert (stable.rows_added, stable.rows_removed) == (7, 0)


def test_rescan_only_moves_orbital_phase_columns(records, filled_base):
    # Without its mining locations (see the test above), Alioth's later record
    # differs from the base only by where each body is on its orbit.
    for body in records[ALIOTH]["bodies"]:
        ((body.get("signals") or {}).get("signals") or {}).pop(MINING_LOCATIONS, None)
    system = normalize_system(records[ALIOTH])
    strict = classify_material_change(system, filled_base, policy="strict", tables=BASE_TABLES)
    stable = classify_material_change(system, filled_base, policy="stable", tables=BASE_TABLES)
    assert strict.status == "changed" and strict.changed_tables == ("bodies",)
    assert {tuple(column.split(".")) for column in strict.changed_columns} <= ORBITAL_PHASE_COLUMNS
    assert stable.status == "unchanged"


def test_real_signal_changes_are_detected(records, filled_base):
    sol = classify_material_change(normalize_system(records[SOL]), filled_base, tables=BASE_TABLES)
    assert sol.status == "changed"
    assert "body_signal_current" in sol.changed_tables and "bodies.signals_complete" in sol.changed_columns
    maia = classify_material_change(normalize_system(records[MAIA]), filled_base, tables=BASE_TABLES)
    assert maia.changed_tables == ("body_signal_current",) and maia.rows_removed == 44


def test_base_export_tables_must_cover_the_comparison(records, base):
    system = normalize_system(records[HD_38179])
    with pytest.raises(ValueError, match="lack compared tables"):
        classify_material_change(system, base)  # the export has no station tables
    without_bodies = {table: rows for table, rows in base.items() if table != "bodies"}
    with pytest.raises(ValueError, match=r"\['bodies'\]"):
        classify_material_change(system, without_bodies, tables=("systems", "body_composition"))
    with pytest.raises(ValueError, match="systems table"):
        classify_material_change(system, base, tables=("bodies",))
    assert classify_material_change(system).status == "new"
    other = {table: [] for table in CONTENT_TABLES}
    assert classify_material_change(system, other).status == "new"


# -- V3-stored vs not-stored fields -------------------------------------------

def test_faction_population_and_market_churn_is_not_material(records):
    record = records[THAILE]
    base_rows = adapter_rows(record)
    churned = deepcopy(record)
    churned.update(population=123456, allegiance="Federation", government="Democracy",
                   security="High", controllingFaction={"name": "Somebody"},
                   factions=[{"name": "Somebody", "influence": 0.5, "state": "Boom"}],
                   powers=["Someone"], powerState="Exploited", date="2026-10-20 00:00:00+00")
    for station in churned["stations"]:
        station.update(updateTime="2026-10-20 00:00:00+00", controllingFactionState="War",
                       market={"commodities": [{"name": "Gold", "buyPrice": 1}]},
                       landingPads={"large": 1})
    verdict = classify_material_change(normalize_system(churned), base_rows, policy="strict")
    assert verdict.status == "unchanged", verdict


def test_station_and_body_changes_are_material(records):
    record = records[THAILE]
    base_rows = adapter_rows(record)

    added_body = deepcopy(record)
    new_body = deepcopy(added_body["bodies"][-1])
    new_body.update(id64=new_body["id64"] + (1 << 55), bodyId=999, name="Thaile HW-V e2-7 Z")
    new_body.pop("stations", None)
    added_body["bodies"].append(new_body)
    verdict = classify_material_change(normalize_system(added_body), base_rows)
    assert verdict.status == "changed" and "bodies" in verdict.changed_tables and verdict.rows_added >= 1

    renamed_carrier = deepcopy(record)
    renamed_carrier["stations"][0]["carrierName"] = "A New Name"
    renamed_carrier["stations"][0]["services"] = renamed_carrier["stations"][0]["services"][:3]
    with_carriers = classify_material_change(normalize_system(renamed_carrier), base_rows)
    without = classify_material_change(normalize_system(renamed_carrier), base_rows, include_carriers=False)
    assert with_carriers.status == "changed"
    assert {"stations.name", "station_service_current"} & (
        set(with_carriers.changed_columns) | set(with_carriers.changed_tables))
    assert without.status == "unchanged"  # Thaile has only carriers


def test_a_station_turning_into_a_carrier_changes_the_carrier_free_view(records):
    record = records[THAILE]
    fixed = deepcopy(record)
    fixed["stations"][0]["type"] = "Outpost"
    fixed["stations"][0]["name"] = fixed["stations"][0].pop("carrierName")
    base_rows = adapter_rows(fixed)  # base: a fixed Outpost with this Market ID
    verdict = classify_material_change(normalize_system(record), base_rows, include_carriers=False)
    assert verdict.status == "changed" and verdict.rows_removed >= 1


def test_where_a_body_stands_on_its_orbit_is_a_change_only_when_asked(records):
    record = records[THAILE]
    base_rows = adapter_rows(record)
    moved = deepcopy(record)
    for body in moved["bodies"]:
        if "meanAnomaly" in body:
            body["meanAnomaly"] = (body["meanAnomaly"] + 10) % 360
            body["distanceToArrival"] = (body.get("distanceToArrival") or 0) + 1
    shifted = normalize_system(moved)
    assert classify_material_change(shifted, base_rows, policy="strict").status == "changed"
    assert classify_material_change(shifted, base_rows, policy="stable").status == "unchanged"
    with pytest.raises(ValueError, match="policy"):
        classify_material_change(shifted, base_rows, policy="loose")

    # The order things stand in the file is no change.
    reordered = deepcopy(record)
    reordered["bodies"].reverse()
    reordered["stations"].reverse()
    assert classify_material_change(normalize_system(reordered), base_rows, policy="strict").status == "unchanged"


def test_float4_composition_compares_at_stored_precision(records):
    record = records[HD_38179]
    base_rows = adapter_rows(record)
    for row in base_rows["body_composition"]:
        # What PostgreSQL ``real`` returns through to_jsonb.
        for column in ("ice_pct", "metal_pct", "rock_pct"):
            if row[column] is not None:
                row[column] = float(f"{row[column]:.7g}")
        row["materials"] = json.loads(row["materials"]) if row["materials"] else None
    assert classify_material_change(normalize_system(record), base_rows, policy="strict").status == "unchanged"


def test_adapter_rejections_surface_as_value_errors(records):
    broken = deepcopy(records[HD_38179])
    broken.pop("coords")
    with pytest.raises(ValueError, match="coordinates"):
        normalize_system(broken)
