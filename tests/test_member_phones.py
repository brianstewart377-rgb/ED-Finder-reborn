"""Messages on a member's phone: the table for the phones they are on (migration 067).

The database tests need RATINGS_V4_VALIDATION_DATABASE_URL.
"""
from __future__ import annotations

from pathlib import Path

import psycopg
import pytest

from tests.helpers import member_rows
from tests.helpers.member_rows import ONE, TWO
from tests.test_galaxy_scores import galaxy, template  # noqa: F401

MIGRATION = Path(__file__).resolve().parents[1] / "sql/v3/migrations/067_v3_member_phone.sql"
TABLE = "v3_private.member_phone"


def test_the_migration_makes_one_empty_table_that_goes_with_the_account():
    text = MIGRATION.read_text(encoding="utf-8")
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    statements = [" ".join(part.split()) for part in code.split(";\n") if part.strip()]
    allowed = ("BEGIN", "COMMIT", "SET LOCAL lock_timeout", f"CREATE TABLE IF NOT EXISTS {TABLE} ", f"COMMENT ON TABLE {TABLE} ")
    assert len(statements) == 5 and all(one.startswith(allowed) for one in statements), statements
    assert code.count("REFERENCES") == code.count("ON DELETE CASCADE") == 1
    assert f"-- Seen by:\n--   to_regclass('{TABLE}') IS NOT NULL\n" in text


@pytest.fixture
def phones(galaxy):  # noqa: F811
    member_rows.fill(galaxy.conninfo)
    with psycopg.connect(galaxy.conninfo, autocommit=True) as connection:
        yield connection


def test_applied_again_it_changes_nothing_and_a_row_goes_with_its_account(phones):
    before = phones.execute(f"SELECT * FROM {TABLE} ORDER BY phone_id").fetchall()
    phones.execute(MIGRATION.read_text(encoding="utf-8"))
    assert len(before) == 2 and phones.execute(f"SELECT * FROM {TABLE} ORDER BY phone_id").fetchall() == before
    assert phones.execute("SELECT confdeltype::text FROM pg_constraint WHERE conrelid = %s::regclass AND contype = 'f'",
                          (TABLE,)).fetchall() == [("c",)]


@pytest.mark.parametrize("column, wrong", [
    ("push_address", "http://fcm.googleapis.com/fcm/send/x"),
    ("push_address", "https://fcm.googleapis.com:8443/fcm/send/x"),
    ("push_address", "https://somebody@fcm.googleapis.com/fcm/send/x"),
    ("push_address", "https://fcm.googleapis.com"),
    ("push_address", "https://fcm.googleapis.com/" + "x" * 1000),
    ("push_address", None),
    ("name", ""), ("name", "x" * 61),
    ("phone_key", b"\x04" + bytes(63)), ("phone_secret", bytes(17)),
])
def test_a_row_that_no_phone_could_have_is_refused(phones, column, wrong):
    with pytest.raises(psycopg.errors.IntegrityError):
        phones.execute(f"UPDATE {TABLE} SET {column} = %s WHERE owner_account_id = %s", (wrong, ONE))


def test_a_phone_has_one_row_whoever_is_signed_in_on_it(phones):
    with pytest.raises(psycopg.errors.UniqueViolation):
        phones.execute(f"UPDATE {TABLE} SET push_address = (SELECT push_address FROM {TABLE} WHERE owner_account_id = %s) "
                       "WHERE owner_account_id = %s", (ONE, TWO))
