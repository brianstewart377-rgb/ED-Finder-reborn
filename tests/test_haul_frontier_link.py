"""The Frontier sign-ins members agree to (migration 038): the table
v3_private.haul_frontier_link, and CARRIER as a third reason for a sign-in.

The migration changes the shape of two tables and nothing else: no statement in
it reads or writes a row of data. The sign-in table's two rules about the
reason have no names, so the migration finds them by what they say and stops
unless there are exactly two. The table holds the Frontier key only locked, one
row for each commander an account has agreed.

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

import hashlib
import os
import re
import secrets
import uuid
from pathlib import Path

import psycopg
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://haul-frontier-link-test.invalid")

from tests.helpers import finder_seed  # noqa: E402
from tests.test_galaxy_scores import template  # noqa: E402,F401
from tests.test_reach import pi  # noqa: E402,F401

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "sql" / "v3" / "migrations" / "038_v3_haul_frontier_link.sql"
TABLE = ("v3_private", "haul_frontier_link")
LINK = "INSERT INTO v3_private.haul_frontier_link " \
       "(account_id, journal_fid, external_identity_id, sealed_key, agreed_at, consent_version%s) " \
       "VALUES (%%s, %%s, %%s, %%s, now(), %%s%s)"


def code_of(text: str) -> str:
    """The SQL without its comments (no string in this file holds '--')."""
    return "\n".join(line.split("--", 1)[0] for line in text.splitlines())


# -- the file -----------------------------------------------------------------------


def test_the_migration_only_changes_the_shape_of_two_tables():
    text = MIGRATION.read_text(encoding="utf-8")
    code = code_of(text)
    assert text.lstrip().startswith("--")
    assert "\nBEGIN;\n" in text and text.rstrip().endswith("COMMIT;")
    assert "SET LOCAL lock_timeout = '5s';" in text
    assert b"\r\n" not in MIGRATION.read_bytes()
    assert re.findall(r"CREATE TABLE IF NOT EXISTS (\w+)\.(\w+)", code) == [TABLE]
    assert set(re.findall(r"ALTER TABLE (\S+)", code)) == {"v3_identity.oauth_login_state"}
    # Nothing is read or written but the list of the table's own rules.
    for word in ("INSERT", "UPDATE", "DELETE", "TRUNCATE", "COPY"):
        assert not re.search(r"\b%s\b" % word, code), word
    assert re.findall(r"\bFROM\s+(\w+)", code) == ["pg_constraint"]
    assert re.findall(r"\bDROP\s+(\w+)", code) == ["CONSTRAINT"]


def test_the_table_is_in_a_schema_the_small_backup_takes():
    backup = (ROOT / "deploy" / "backup.py").read_text(encoding="utf-8")
    assert '"EDFINDER_BACKUP_SCHEMAS": "v3_identity v3_private"' in backup
    assert TABLE[0] == "v3_private"


# -- in the database ------------------------------------------------------------------


def intent_rules(pi) -> list[str]:
    return [name for (name,) in pi.all(
        "SELECT conname FROM pg_constraint "
        "WHERE conrelid = 'v3_identity.oauth_login_state'::regclass AND contype = 'c' "
        "AND pg_get_constraintdef(oid) LIKE '%%intent%%' ORDER BY conname")]


def test_the_table_starts_empty_and_the_migration_can_run_again(pi):
    count = "SELECT count(*) FROM v3_private.haul_frontier_link"
    assert pi.one(count) == (0,)
    assert intent_rules(pi) == ["oauth_login_state_intent_account_check", "oauth_login_state_intent_check"]
    finder_seed.apply_migration(pi.connection, 38)
    assert pi.one(count) == (0,)
    assert intent_rules(pi) == ["oauth_login_state_intent_account_check", "oauth_login_state_intent_check"]


def a_member_with_a_sign_in(connection) -> tuple[uuid.UUID, uuid.UUID]:
    account, identity = uuid.uuid4(), uuid.uuid4()
    connection.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
    connection.execute(
        "INSERT INTO v3_identity.external_identity (external_identity_id, account_id, provider, issuer, subject) "
        "VALUES (%s, %s, 'frontier', 'https://auth.frontierstore.net', %s)",
        (identity, account, secrets.token_hex(8)))
    return account, identity


def test_a_link_is_one_row_for_each_commander_an_account_agreed(pi):
    connection = pi.connection
    account, identity = a_member_with_a_sign_in(connection)
    sealed = secrets.token_bytes(64)
    insert = LINK % ("", "")
    connection.execute(insert, (account, "F1234567", identity, sealed, 1))
    # Two commanders can share one sign-in.
    connection.execute(insert, (account, "F7654321", identity, sealed, 1))
    row = pi.one("SELECT state, failures, wanted_at, last_read_at, next_try_at <= now() "
                 "FROM v3_private.haul_frontier_link WHERE journal_fid = 'F1234567' AND account_id = %s",
                 account)
    assert row == ("ready", 0, None, None, True)
    # The same commander twice for one account is one row, not two.
    with pytest.raises(psycopg.errors.UniqueViolation), connection.transaction():
        connection.execute(insert, (account, "F1234567", identity, sealed, 1))
    assert pi.one("SELECT count(*) FROM v3_private.haul_frontier_link WHERE account_id = %s", account) == (2,)


@pytest.mark.parametrize("fid", ["1234567", "f1234567", "F", "F12 34", "F" + "1" * 21])
def test_a_commander_is_named_by_the_journals_frontier_id_only(pi, fid):
    account, identity = a_member_with_a_sign_in(pi.connection)
    with pytest.raises(psycopg.errors.CheckViolation), pi.connection.transaction():
        pi.connection.execute(LINK % ("", ""), (account, fid, identity, secrets.token_bytes(64), 1))


@pytest.mark.parametrize("column, value", [
    ("state", "paused"),
    ("failures", -1),
    ("last_problem", "Frontier said: no"),
    ("last_problem", "key_refused_" + "x" * 40),
])
def test_the_bookkeeping_columns_refuse_what_they_are_not_for(pi, column, value):
    account, identity = a_member_with_a_sign_in(pi.connection)
    with pytest.raises(psycopg.errors.CheckViolation), pi.connection.transaction():
        pi.connection.execute(LINK % (", " + column, ", %s"),
                              (account, "F1234567", identity, secrets.token_bytes(64), 1, value))


@pytest.mark.parametrize("sealed", [b"", secrets.token_bytes(16), b"x" * 16385])
def test_a_key_too_short_to_be_locked_is_refused(pi, sealed):
    account, identity = a_member_with_a_sign_in(pi.connection)
    with pytest.raises(psycopg.errors.CheckViolation), pi.connection.transaction():
        pi.connection.execute(LINK % ("", ""), (account, "F1234567", identity, sealed, 1))


def test_a_wording_is_a_positive_number(pi):
    account, identity = a_member_with_a_sign_in(pi.connection)
    with pytest.raises(psycopg.errors.CheckViolation), pi.connection.transaction():
        pi.connection.execute(LINK % ("", ""), (account, "F1234567", identity, secrets.token_bytes(64), 0))


def test_a_link_needs_its_account_and_its_sign_in(pi):
    account, identity = a_member_with_a_sign_in(pi.connection)
    insert = LINK % ("", "")
    with pytest.raises(psycopg.errors.ForeignKeyViolation), pi.connection.transaction():
        pi.connection.execute(insert, (uuid.uuid4(), "F1234567", identity, secrets.token_bytes(64), 1))
    with pytest.raises(psycopg.errors.ForeignKeyViolation), pi.connection.transaction():
        pi.connection.execute(insert, (account, "F1234567", uuid.uuid4(), secrets.token_bytes(64), 1))


def sign_in_state(connection, intent: str, account) -> None:
    connection.execute(
        "INSERT INTO v3_identity.oauth_login_state (state_sha256, code_verifier, intent, account_id, expires_at) "
        "VALUES (%s, 'verifier', %s, %s, now() + interval '10 minutes')",
        (hashlib.sha256(secrets.token_bytes(8)).digest(), intent, account))


def test_a_carrier_sign_in_belongs_to_a_signed_in_member_like_a_link(pi):
    connection = pi.connection
    account, _ = a_member_with_a_sign_in(connection)
    sign_in_state(connection, "LOGIN", None)
    sign_in_state(connection, "LINK", account)
    sign_in_state(connection, "CARRIER", account)
    for intent, owner in (("CARRIER", None), ("LINK", None), ("LOGIN", account), ("OTHER", account), ("OTHER", None)):
        with pytest.raises(psycopg.errors.CheckViolation), connection.transaction():
            sign_in_state(connection, intent, owner)
