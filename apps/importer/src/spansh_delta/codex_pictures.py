"""Pictures for My codex: players' own, from the Canonn Research Group, which said
that they may be used with credit.

    python -m spansh_delta.codex_pictures fetch FOLDER   read Canonn's list where that is
                                                         a week old, and fetch some of the
                                                         pictures that are missing
    python -m spansh_delta.codex_pictures keep FOLDER    keep the small copies that were
                                                         made of them

They are strangers' files, on the owner's own machine. So the three steps are kept
apart, and deploy/codex_pictures.py runs each in a container of its own:

  1. ``fetch`` has the internet and the database, and never looks into a picture.
     It writes what it fetched to FOLDER/in, each under its entry's code.
  2. ``spansh_delta.codex_picture_maker`` opens them, and has neither internet nor
     database nor any setting. It draws the small copies into FOLDER/out.
  3. ``keep`` has the database again. It takes nothing on trust from step 2: a
     copy must be a plain file of the right kind and size (``small_copy``).

What is fetched, and what is not:

  * the list from one address (``LIST``), and pictures from one folder
    (``PICTURES``). No redirect is followed, and no proxy that some setting names;
  * at most ``MOST_BYTES`` each, in at most ``MOST_SECONDS``, ``A_ROUND`` at a time and
    ``A_NIGHT`` in a night, one after the other with a pause;
  * a picture that is there is not fetched again, unless Canonn's list has another
    in its place. One that could not be used is tried again after a week. One that
    is off the list is deleted, and so are its copies;
  * a name on the list is text. Everything that is no letter, sign or space is taken
    out of it, and a picture without a name to credit is not used.

First come entries that members have in their journals, then those that other
players report most widely. The database is asked for entries alone, all members
together: never whose they are, nor how many have one. The log does not say which
came first, and those of one round are fetched in no order.
"""
from __future__ import annotations

import argparse
from collections.abc import Collection, Iterable, Mapping, Sequence
from contextlib import closing
from datetime import timedelta
import hashlib
import http.client
import json
import os
from pathlib import Path
import random
import re
import stat
import time
from typing import Any, Final
import unicodedata
import urllib.error
import urllib.request

import psycopg

from edfinder_api.exobiology.my_samples import species_code

from .apply import EXIT_NO_CONNECTION, connect, say
from .codex_picture_maker import CODE, PICTURE, PICTURE_END, THUMB, THUMB_END, Size

LIST: Final = "https://us-central1-canonn-api-236217.cloudfunctions.net/query/codex/ref"
PICTURES: Final = "https://storage.googleapis.com/canonn-downloads/"
WHO: Final = {"User-Agent": "edfinder-pictures/1", "Accept-Encoding": "identity"}

A_ROUND: Final = 25
A_NIGHT: Final = 150
TURN: Final = "turn"
# The nightly work runs twice a day. What was tried this long ago is tonight's.
TONIGHT: Final = timedelta(hours=20)
LIST_AGAIN: Final = timedelta(days=6, hours=12)
TRY_AGAIN: Final = timedelta(days=7)
PAUSE_SECONDS: Final = 1.0

LIST_MOST_BYTES: Final = 8_000_000
MOST_BYTES: Final = 30_000_000
MOST_SECONDS: Final = 90.0
WAIT_SECONDS: Final = 20.0
STATEMENT_TIMEOUT: Final = "60s"
# Fewer than this, or than half of what it had, and it is not the list.
LIST_LEAST: Final = 200

CREDIT_MOST: Final = 64
ADDRESS_MOST: Final = 600
# What the addresses have in them after the folder. Nothing that ends a path ("?", "#").
_REST: Final = re.compile(r"[A-Za-z0-9%()._~/+,'!@&=:-]+")
_TITLE: Final = re.compile(r"^(?:cmdr|commander)\b[.:]?\s+", re.IGNORECASE)
_BEGINNINGS: Final = (b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff", b"GIF87a", b"GIF89a")


class Trouble(Exception):
    """It could not be fetched; the message says why, and nothing of what was sent."""


# -- Canonn's list ----------------------------------------------------------------------


def credit_of(name: object) -> str | None:
    """The photographer's name, as text and nothing else: no control characters, and
    none of those that turn the text round or cannot be seen."""
    if not isinstance(name, str) or len(name) > 1000:
        return None
    kept = "".join(" " if unicodedata.category(one)[0] == "Z" else one
                   for one in unicodedata.normalize("NFC", name.replace("\n", " ").replace("\t", " "))
                   if unicodedata.category(one)[0] != "C")
    kept = _TITLE.sub("", " ".join(kept.split()))
    return kept if 0 < len(kept) <= CREDIT_MOST else None


def is_address(address: object) -> bool:
    if not isinstance(address, str) or len(address) > ADDRESS_MOST or not address.startswith(PICTURES):
        return False
    rest = address.removeprefix(PICTURES)
    return bool(_REST.fullmatch(rest)) and not {".", ".."} & set(re.split(r"/|%2f", re.sub(
        "%2e", ".", rest, flags=re.IGNORECASE), flags=re.IGNORECASE))


def listed(text: bytes) -> dict[str, tuple[str, str]]:
    """The address and the credit of each entry's picture. What is not as it should
    be is left out."""
    try:
        said = json.loads(text)
    except (ValueError, RecursionError):
        raise Trouble("Canonn's list could not be read") from None
    rows: Iterable[Any] = said.values() if isinstance(said, dict) else said if isinstance(said, list) else ()
    found = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        code, address, credit = species_code(row.get("name")), row.get("image_url"), credit_of(row.get("image_cmdr"))
        if CODE.fullmatch(code) and credit is not None and isinstance(address, str) and is_address(address):
            found[code] = (address, credit)
    return found


# -- fetching ------------------------------------------------------------------------------


class _NoFurther(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_: Any, **__: Any) -> None:
        return None


def get(address: str, most_bytes: int, most_seconds: float = MOST_SECONDS) -> bytes:
    """What is at an address, whole, or ``Trouble``."""
    opener = urllib.request.build_opener(_NoFurther, urllib.request.ProxyHandler({}))
    ends = time.monotonic() + most_seconds
    parts, size, length = [], 0, ""
    try:
        with opener.open(urllib.request.Request(address, headers=WHO), timeout=WAIT_SECONDS) as answer:
            if answer.status != 200:
                raise Trouble("the answer was %d" % answer.status)
            length = answer.headers.get("Content-Length") or ""
            if length.isdigit() and int(length) > most_bytes:
                raise Trouble("it is too big")
            while part := answer.read1(65_536):
                size += len(part)
                if size > most_bytes:
                    raise Trouble("it is too big")
                if time.monotonic() > ends:
                    raise Trouble("it took too long")
                parts.append(part)
    except urllib.error.HTTPError as error:
        error.close()
        raise Trouble("the answer was %d" % error.code) from None
    except (OSError, http.client.HTTPException, ValueError) as error:
        raise Trouble("it could not be reached (%s)" % type(error).__name__) from None
    if length.isdigit() and int(length) != size:
        raise Trouble("it was cut short")
    return b"".join(parts)


# -- which ones ------------------------------------------------------------------------------

READY_SQL = "SELECT to_regclass('v3_state.codex_picture') IS NOT NULL"
READ_SQL = """
SELECT count(*), coalesce(max(listed_at) < now() - %s, true), count(digest) FROM v3_state.codex_picture
"""
LIST_SQL = """
INSERT INTO v3_state.codex_picture AS had (code, address, credit, listed_at)
VALUES (%s, %s, %s, now())
    ON CONFLICT (code) DO UPDATE
   SET credit = excluded.credit, listed_at = excluded.listed_at, address = excluded.address,
       -- Another picture in its place: the copies are not of it.
       tried_at = CASE WHEN had.address = excluded.address THEN had.tried_at END,
       digest = CASE WHEN had.address = excluded.address THEN had.digest END,
       picture = CASE WHEN had.address = excluded.address THEN had.picture END,
       thumb = CASE WHEN had.address = excluded.address THEN had.thumb END
"""
# In the same transaction as the ones above, so now() is the same.
OFF_THE_LIST_SQL = "DELETE FROM v3_state.codex_picture WHERE listed_at < now()"
TONIGHT_SQL = "SELECT count(*) FROM v3_state.codex_picture WHERE tried_at > now() - %s"
MISSING_SQL = """
SELECT code, address FROM v3_state.codex_picture
 WHERE digest IS NULL AND (tried_at IS NULL OR tried_at < now() - %s)
"""
# What is in members' journals: names of entries, each once. Not whose, and not
# how many have it. One look for each member, by journal_event_owner_type_idx.
FOUND_SQL = """
SELECT DISTINCT theirs.name
  FROM v3_identity.account member
 CROSS JOIN LATERAL (
    SELECT DISTINCT unnest(ARRAY[line.event_payload->>'Name', line.event_payload->>'Species',
                                 line.event_payload->>'Variant']) AS name
      FROM v3_private.journal_event line
     WHERE line.owner_account_id = member.account_id
       AND line.event_type IN ('CodexEntry', 'ScanOrganic')
    OFFSET 0
 ) theirs
 WHERE theirs.name IS NOT NULL
"""
# In how many regions players have reported it.
REPORTED_SQL = """
SELECT lower(species_code), count(DISTINCT region) FROM v3_observe.codex_sighting
 WHERE region IS NOT NULL GROUP BY 1
"""
TRIED_SQL = "UPDATE v3_state.codex_picture SET tried_at = now() WHERE code = %s"
KEEP_SQL = """
UPDATE v3_state.codex_picture SET tried_at = now(), digest = %s, picture = %s, thumb = %s WHERE code = %s
"""


def in_turn(missing: Collection[str], found: Collection[str], reported: Mapping[str, int]) -> list[str]:
    """Which of them come first. A species that was found with no word of its colour
    counts for all its colours, after those that were found themselves."""
    def turn(code: str) -> tuple[int, int, str]:
        kin = any(code.startswith(one + "_") for one in found)
        return (0 if code in found else 1 if kin else 2, -reported.get(code, 0), code)
    return sorted(missing, key=turn)


def _asked(connection: psycopg.Connection[Any], statement: str) -> list[tuple[Any, ...]]:
    """Only the order hangs on these, so one that cannot be had is done without."""
    try:
        with connection.transaction():
            connection.execute("SELECT set_config('statement_timeout', %s, true)", (STATEMENT_TIMEOUT,))
            return connection.execute(statement).fetchall()  # type: ignore[call-overload]
    except psycopg.Error as error:
        say("Pictures for the codex: in no order this time (%s)." % type(error).__name__)
        return []


def _tonight(connection: psycopg.Connection[Any], note: Path, missing: Collection[str]) -> list[str]:
    """The night's pictures, in turn. Asked for in its first round only: what players
    have reported is a large table, read from end to end. The note is gone when the
    night's rounds are over."""
    if not note.exists():
        found = {code for (name,) in _asked(connection, FOUND_SQL) if (code := species_code(name))}
        note.write_text("\n".join(in_turn(missing, found, dict(_asked(connection, REPORTED_SQL)))[:A_NIGHT]), encoding="ascii")
    return note.read_text(encoding="ascii").split()


def read_list(connection: psycopg.Connection[Any]) -> None:
    """Brings the table in line with Canonn's list, where that was last read a week ago."""
    held, due, _ = connection.execute(READ_SQL, (LIST_AGAIN,)).fetchone() or (0, True, 0)
    if not due:
        return
    try:
        found = listed(get(LIST, LIST_MOST_BYTES))
        if len(found) < max(LIST_LEAST, held / 2):
            raise Trouble("Canonn's list has only %d pictures" % len(found))
    except Trouble as why:
        if not held:
            raise
        say("Pictures for the codex: Canonn's list could not be read again (%s). Going by the last one." % why)
        return
    with connection.transaction(), connection.cursor() as cursor:
        cursor.executemany(LIST_SQL, [(code, *one) for code, one in sorted(found.items())])
        connection.execute(OFF_THE_LIST_SQL)


def fetch(connection: psycopg.Connection[Any], folder: Path) -> int:
    """Fetches the next few into the folder. How many it could."""
    if not (connection.execute(READY_SQL).fetchone() or (False,))[0]:
        say("Pictures for the codex: the table for them is not there yet (migration 064).")
        return 0
    read_list(connection)
    tonight = (connection.execute(TONIGHT_SQL, (TONIGHT,)).fetchone() or (0,))[0]
    missing = dict(connection.execute(MISSING_SQL, (TRY_AGAIN,)).fetchall())
    room = min(A_ROUND, A_NIGHT - tonight)
    if room <= 0 or not missing:
        return 0
    next_ones = [code for code in _tonight(connection, folder / TURN, missing) if code in missing][:room]
    random.shuffle(next_ones)
    fetched, not_fetched = 0, 0
    for number, code in enumerate(next_ones):
        if number:
            time.sleep(PAUSE_SECONDS)
        try:
            # The table was filled by an earlier build, perhaps.
            if not is_address(missing[code]):
                raise Trouble("it is not where the pictures are")
            data = get(missing[code], MOST_BYTES)
            if not data.startswith(_BEGINNINGS) and not (data[:4] == b"RIFF" and data[8:12] == b"WEBP"):
                raise Trouble("it is no picture")
        except Trouble:
            not_fetched += 1
            connection.execute(TRIED_SQL, (code,))
            continue
        (folder / "in" / code).write_bytes(data)
        fetched += 1
    if not_fetched:
        say("Pictures for the codex: %d could not be fetched. They are tried again in a week." % not_fetched)
    return fetched


# -- keeping them ----------------------------------------------------------------------------


def small_copy(data: bytes, most: Size) -> bool:
    """Whether this is a WebP file of one plain picture, no larger than it should be:
    told from its bytes, without opening it. Such a file has one part ("VP8 "), so
    there is no room in it for anything beside the picture."""
    if len(data) < 30 or data[:4] != b"RIFF" or data[8:16] != b"WEBPVP8 " or len(data) > most.most_bytes:
        return False
    whole, part = int.from_bytes(data[4:8], "little"), int.from_bytes(data[16:20], "little")
    if whole + 8 != len(data) or 20 + part + part % 2 != len(data):
        return False
    # Its first frame is a whole one, and says its size.
    if data[20] & 1 or data[23:26] != b"\x9d\x01\x2a":
        return False
    width, height = (int.from_bytes(data[at:at + 2], "little") for at in (26, 28))
    return 0 < (width & 0x3FFF) <= most.width and 0 < (height & 0x3FFF) <= most.height and width < 0x4000 > height


def _plain_file(path: Path, most_bytes: int) -> bytes | None:
    """The file, where it is one: no link, no pipe, and no larger than it may be."""
    try:
        with closing(os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb")) as held:
            if not stat.S_ISREG(os.fstat(held.fileno()).st_mode):
                return None
            data = held.read(most_bytes + 1)
    except OSError:
        return None
    return data if len(data) <= most_bytes else None


def keep(connection: psycopg.Connection[Any], folder: Path) -> tuple[int, int]:
    """Keeps the copies of what is in the folder. How many, and of how many there
    is no copy that can be used."""
    kept, not_kept = 0, 0
    for code in sorted(one.name for one in os.scandir(folder / "in") if CODE.fullmatch(one.name)):
        picture = _plain_file(folder / "out" / (code + PICTURE_END), PICTURE.most_bytes)
        thumb = _plain_file(folder / "out" / (code + THUMB_END), THUMB.most_bytes)
        if picture and thumb and small_copy(picture, PICTURE) and small_copy(thumb, THUMB):
            digest = hashlib.sha256(hashlib.sha256(picture).digest() + thumb).hexdigest()[:16]
            connection.execute(KEEP_SQL, (digest, picture, thumb, code))
            kept += 1
        else:
            connection.execute(TRIED_SQL, (code,))
            not_kept += 1
    held, _, there = connection.execute(READ_SQL, (LIST_AGAIN,)).fetchone() or (0, True, 0)
    say("Pictures for the codex: %d more%s. %d of %d are here." % (
        kept, ", and %d could not be used" % not_kept if not_kept else "", there, held))
    return kept, not_kept


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m spansh_delta.codex_pictures",
                                     description="Fetch and keep pictures for My codex.")
    parser.add_argument("mode", choices=("fetch", "keep"))
    parser.add_argument("folder", type=Path)
    args = parser.parse_args(argv)
    connection = connect()
    if connection is None:
        return EXIT_NO_CONNECTION
    with connection:
        try:
            connection.execute("SELECT set_config('statement_timeout', %s, false), set_config('lock_timeout', '10s', false)",
                               (STATEMENT_TIMEOUT,))
            if args.mode == "fetch":
                fetch(connection, args.folder)
            else:
                keep(connection, args.folder)
        except (Trouble, psycopg.Error, OSError) as error:
            # What the database or a file said may hold what a stranger wrote.
            say("Pictures for the codex: %s." % (error if isinstance(error, Trouble) else type(error).__name__))
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
