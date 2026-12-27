"""What a member marks on the site, kept on their account so that it is the
same on every device and in EDMC's window (``v3_private.member_mark``,
migration 057).

- ``planet``: a planet on the Exobiology page, "done" or "skip"; also with
  Skip in EDMC's window (routers/plugin_targets.py).
- ``system``: a system that nobody has reported, on the same page, "done" or
  "skip", by its id64 (exobiology/unreported.py).
- ``build``: whether Haul adds a build up, "on" or "off".
- ``planned``: a planned build that Haul adds up, "on".
- ``finished``: a finished build put back in Haul's list, "put_back".
- ``faction``: a faction of the game whose side the pages take, by its name,
  "follow". Two at most: one for each of two commanders.
- ``news``: something the site has told them and they have put away, "seen":
  ``finished.`` and the market number of a finished build (Haul and the front
  page), ``home.`` and the box of that name on the front page, ``trip.`` and
  the number of a trip in the flight log: "End it here?" was answered with not
  yet.
- ``claim``: what the game does not tell the site of a system they claimed. ``gone.``
  with the system's id64 and the second it was claimed in: "No longer mine", "gone".
  ``due.`` with the same: the last day for the first port as the game shows it,
  "2027-01-17". The system claimed again is another claim, and starts afresh.

A kind the member does not make themselves, and no page is given: ``visit``,
when they were last on the front page and what it had told them by then
(last_visit.py). Nor ``listed``: the night a system came on their own list
(spansh_delta.faction_history), so that nothing seen there before is shown to
them (factions.py). Nor ``on_board``: each time they said that a commander of
theirs had nothing on board any more (exobiology/my_samples.py).

A thing without a row is not marked. Every statement here names the member
whose rows they are, so nobody can read or change another member's.

Two devices may mark the same thing, and one of them may have been away. Each
change says how long ago it was made, and the last made is kept.

Marks do not pile up: with each change the member's own older than ``MAX_AGE``
go, and the oldest beyond ``MAX_OF_A_KIND``. A faction followed is a choice, not
a thing done with: it stays for good, and only the two chosen last. That nothing
was on board stays too, and what was said of a claim: what it took off the page would
come back with it. The visits are written over by the next one, and are left alone here.

Until migration 057 has been applied the table is missing; ``ready`` says so,
and the pages keep the marks in the browser as they did before, so the build
and the migration can come in either order.
"""
from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import date, timedelta
from typing import Any, Final, NamedTuple, Optional
import uuid

TABLE = "v3_private.member_mark"
PLANET: Final = "planet"
FACTION: Final = "faction"
FOLLOW: Final = "follow"
NEWS: Final = "news"
SEEN: Final = "seen"
CLAIM: Final = "claim"
GONE: Final = "gone"
VISIT: Final = "visit"
LISTED: Final = "listed"
ON_BOARD: Final = "on_board"
NOTHING: Final = "nothing"
# What can be said of each kind of thing.
MARKS: Final[dict[str, frozenset[str]]] = {
    PLANET: frozenset({"done", "skip"}),
    "system": frozenset({"done", "skip"}),
    "build": frozenset({"on", "off"}),
    "planned": frozenset({"on"}),
    "finished": frozenset({"put_back"}),
    FACTION: frozenset({FOLLOW}),
    NEWS: frozenset({SEEN}),
    # And a day: ``can_be_said``.
    CLAIM: frozenset({GONE}),
}
MAX_AGE: Final = timedelta(days=365)
MAX_OF_A_KIND: Final = 5000
MAX_FACTIONS: Final = 2


def can_be_said(kind: str, thing: str, mark: str) -> bool:
    """Whether a thing of this kind can be marked so."""
    if kind != CLAIM:
        return mark in MARKS[kind]
    if not thing.startswith("due."):
        return mark == GONE
    try:
        return date.fromisoformat(mark).isoformat() == mark
    except ValueError:
        return False


class Change(NamedTuple):
    kind: str
    thing: str
    # None takes the mark off.
    mark: Optional[str]
    minutes_ago: int = 0


async def ready(conn: Any) -> bool:
    """Whether migration 057 has made the table."""
    return bool(await conn.fetchval("SELECT to_regclass($1) IS NOT NULL", TABLE))


async def load(conn: Any, account_id: uuid.UUID, kinds: Iterable[str]) -> dict[str, dict[str, str]]:
    """The member's marks: for each of these kinds, what each thing is marked."""
    found: dict[str, dict[str, str]] = {kind: {} for kind in kinds}
    for row in await conn.fetch(
            "SELECT kind, thing, mark FROM v3_private.member_mark WHERE owner_account_id = $1 AND kind = ANY($2::text[])",
            account_id, list(found)):
        # One that a later build of the site has written is not known to this one.
        if can_be_said(row["kind"], row["thing"], row["mark"]):
            found[row["kind"]][row["thing"]] = row["mark"]
    return found


async def planets(conn: Any, account_id: uuid.UUID) -> frozenset[int]:
    """The planets the member has marked done or skipped, by number. None
    before the table is there."""
    if not await ready(conn):
        return frozenset()
    return frozenset(int(one) for one in (await load(conn, account_id, [PLANET]))[PLANET])


async def of_claims(conn: Any, account_id: uuid.UUID) -> dict[tuple[int, int], tuple[bool, Optional[date]]]:
    """What the member said of each claim, by its system and the second it was claimed in: that
    it is no longer theirs, and the last day they read in the game. None before the table is
    there."""
    if not await ready(conn):
        return {}
    found: dict[tuple[int, int], tuple[bool, Optional[date]]] = {}
    for thing, mark in (await load(conn, account_id, [CLAIM]))[CLAIM].items():
        what, system, second = thing.split(".")
        gone, day = found.get((int(system), int(second)), (False, None))
        found[int(system), int(second)] = (True, day) if what == "gone" else (gone, date.fromisoformat(mark))
    return found


async def planets_lately(conn: Any, account_id: uuid.UUID, within: timedelta, most: int) -> list[int]:
    """The planets marked last, by number: at most so many, and none older. None
    before the table is there."""
    if not await ready(conn):
        return []
    return [int(row["thing"]) for row in await conn.fetch(
        """
        SELECT thing FROM v3_private.member_mark
         WHERE owner_account_id = $1 AND kind = $2 AND mark = ANY($3::text[]) AND changed_at > now() - $4::interval
         ORDER BY changed_at DESC, thing LIMIT $5
        """, account_id, PLANET, sorted(MARKS[PLANET]), within, most)]


async def change(conn: Any, account_id: uuid.UUID, changes: Sequence[Change], *, from_before: bool = False) -> None:
    """Mark things, or take their marks off. ``from_before``: these are what a
    browser held before the account did, or a plugin's Skip, and are only added
    where the account says nothing. Call it in a transaction."""
    # The member's own changes wait for each other until the transaction ends.
    await conn.execute("SELECT pg_advisory_xact_lock(hashtext($1))", f"member-mark:{account_id}")
    # Of two for one thing, the last.
    asked = list({(one.kind, one.thing): one for one in changes}.values())
    off = [one for one in asked if one.mark is None]
    if off and not from_before:
        await conn.execute(
            """
            DELETE FROM v3_private.member_mark kept
             USING unnest($2::text[], $3::text[], $4::int[]) AS gone(kind, thing, minutes_ago)
             WHERE kept.owner_account_id = $1 AND kept.kind = gone.kind AND kept.thing = gone.thing
               AND kept.changed_at <= now() - gone.minutes_ago * interval '1 minute'
            """,
            account_id, [one.kind for one in off], [one.thing for one in off], [one.minutes_ago for one in off])
    on = [one for one in asked if one.mark is not None]
    if on:
        await conn.execute(
            """
            INSERT INTO v3_private.member_mark AS kept (owner_account_id, kind, thing, mark, changed_at)
            SELECT $1::uuid, made.kind, made.thing, made.mark, now() - made.minutes_ago * interval '1 minute'
              FROM unnest($2::text[], $3::text[], $4::text[], $5::int[]) AS made(kind, thing, mark, minutes_ago)
            ON CONFLICT (owner_account_id, kind, thing) DO UPDATE
               SET mark = excluded.mark, changed_at = excluded.changed_at
             WHERE NOT $6::boolean AND kept.changed_at <= excluded.changed_at
            """,
            account_id, [one.kind for one in on], [one.thing for one in on], [one.mark for one in on],
            [one.minutes_ago for one in on], from_before)
    await clear_old(conn, account_id)


async def clear_old(conn: Any, account_id: uuid.UUID) -> None:
    await conn.execute(
        """
        DELETE FROM v3_private.member_mark kept
         USING (SELECT kind, thing, changed_at,
                       row_number() OVER (PARTITION BY kind ORDER BY changed_at DESC, thing) AS place
                  FROM v3_private.member_mark
                 WHERE owner_account_id = $1) AS mine
         WHERE kept.owner_account_id = $1 AND kept.kind = mine.kind AND kept.thing = mine.thing
           AND mine.kind <> $6
           AND CASE WHEN mine.kind = $4 THEN mine.place > $5
                    ELSE mine.place > $2 OR mine.kind <> ALL($7::text[]) AND mine.changed_at < now() - $3::interval END
        """,
        account_id, MAX_OF_A_KIND, MAX_AGE, FACTION, MAX_FACTIONS, VISIT, [ON_BOARD, CLAIM])
