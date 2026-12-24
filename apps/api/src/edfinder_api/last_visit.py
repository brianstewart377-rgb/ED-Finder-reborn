"""Since a member was last here: when they were on the front page, and what has
happened in the meantime.

**When it is said.** Only to a member who has been away for ``AWAY``, six hours:
a night's sleep or a day at work is longer, dinner is not, and the site's own
night, when most of this comes in, falls into the first. Coming back sooner is
the same visit, however often. The page says that they are there as it is opened
and when they do something on it, and never by itself (SinceLast.svelte): a page
left in view overnight is nobody. What is told is what happened from the beginning
of the visit before until the beginning of this one, so nothing falls between
two visits and nothing is told in two.

**What is said here:**

* **people live in a system** the member has claimed: nobody did when they were
  last here;
* **a war, a civil war or an election** in a system they have claimed, or one
  that a faction they follow takes part in. Only from a reading of the last
  ``FIGHT_LASTS``: the game ends each within a week. One is said once: for
  twice that long after, the same system says nothing of it;
* **a system they saved has been claimed** by somebody: the ship it is claimed
  with was first docked at then. Who that was is not known and not asked. Only
  what the live feed heard: a claim nobody with a tool has docked at is not;
* **a build has been shared** with them.

Which of their builds were finished then is Haul's to say (``haul/sites``), and
the page asks there.

**What is kept** is in the member's marks (``v3_private.member_mark``), of the
kind ``visit``, which no page is given: when they were last here, when this
visit and the one before began, the claimed systems nobody lives in yet, and
what this visit was told of the first two kinds, which have no time of their
own. The box is put away with a mark (``news``, ``home.`` and its number), so it
goes from every device.

**What is read.** While there is nothing to tell: the member's own marks and
claims, by their account, and the claimed systems by number. On coming back also
the factions of those systems, by system; the systems of the factions they
follow, by the faction's name; the sightings of at most ``MOST_SAVED`` saved
systems, by ``station_sighting_system_idx``; and the rows that share a build.
Never more than ``MOST`` of a kind are given. All SQL is parameterised.
"""
from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Final, Optional
import uuid

from edfinder_api import factions, feed_news, member_marks, system_notes
from edfinder_api.claim_rule import CLAIM_RECENT_DAYS
from edfinder_api.haul import claims, colonies, first_port, sharing

AWAY: Final = timedelta(hours=6)
FIGHT_LASTS: Final = timedelta(days=7)
MOST: Final = 20
MOST_SAVED: Final = 500

# As Spansh writes them, the most pressing first, and as they are kept.
FIGHTS: Final[dict[str, str]] = {"War": "war", "Civil War": "civil_war", "Election": "election"}

LAST, STARTED, BEFORE = "last", "start", "before"
EMPTY, LIVED_IN, FIGHT = "empty.", "lived.", "fight."
HERE, TOLD, NOBODY = "here", "told", "nobody"


@dataclass(frozen=True)
class Visit:
    """The visit a member is on."""
    started: datetime
    # When the one before began; None on their first.
    before: Optional[datetime]
    # They have just come back.
    back: bool

    @property
    def box(self) -> str:
        """What this visit's box is put away as."""
        return f"home.{int(self.started.timestamp())}"


@dataclass(frozen=True)
class Fight:
    system_id64: int
    # One of the values of FIGHTS.
    kind: str


@dataclass(frozen=True)
class News:
    visit: Visit
    lived_in: list[int] = field(default_factory=list)
    fights: list[Fight] = field(default_factory=list)
    claimed: list[int] = field(default_factory=list)
    # The market numbers of the builds.
    shared: list[int] = field(default_factory=list)
    names: Mapping[int, str] = field(default_factory=dict)


# One row of member_mark: what it is marked, and when.
Kept = Mapping[str, tuple[str, datetime]]

_FIGHTING: Final[str] = "(" + " OR ".join(
    f"""faction.active_states @> '[{{"state": "{name}"}}]'::jsonb""" for name in FIGHTS) + ")"
# In the member's claimed systems whoever fights, and elsewhere only what a
# faction they follow is in itself: the largest are in thousands of systems.
FIGHTS_SQL: Final[str] = f"""
SELECT here.system_id64, here.active_states
  FROM (SELECT faction.system_id64, faction.active_states
          FROM v3_state.system_faction AS faction
         WHERE faction.system_id64 = ANY($2::bigint[]) AND {_FIGHTING}
         UNION ALL
        SELECT held.system_id64, held.active_states
          FROM {member_marks.TABLE} AS followed
         CROSS JOIN LATERAL (
               SELECT faction.system_id64, faction.active_states
                 FROM v3_state.system_faction AS faction
                WHERE faction.faction_name = followed.thing AND {_FIGHTING}
               OFFSET 0) AS held
         WHERE followed.owner_account_id = $1 AND followed.kind = '{member_marks.FACTION}'
           AND followed.mark = '{member_marks.FOLLOW}') AS here
  JOIN v3_state.system_state AS state ON state.system_id64 = here.system_id64
 WHERE {factions.READ_AT} >= $3::timestamptz
"""

# A saved system whose claim's ship was first docked at after $3 and by $4. One
# seen in the time a claim lasts before that had been claimed already; and one
# saved after its ship was seen was saved as it was.
CLAIMED_SQL: Final[str] = f"""
SELECT saved.system_id64
  FROM (SELECT system_id64, changed_at
          FROM {system_notes.TABLE}
         WHERE owner_account_id = $1 AND bookmarked AND system_id64 <> ALL($2::bigint[])
         ORDER BY changed_at DESC, system_id64
         LIMIT {MOST_SAVED}) AS saved
 CROSS JOIN LATERAL (
       SELECT min(seen.source_record_ts) AS first_seen
         FROM v3_observe.station_sighting AS seen
        WHERE seen.system_id64 = saved.system_id64
          AND seen.source_record_ts > $3::timestamptz - interval '{CLAIM_RECENT_DAYS} days'
          AND seen.source_record_ts <= $4::timestamptz
          AND seen.source = 'eddn' AND {feed_news.ship_sql('seen')}) AS ship
 WHERE ship.first_seen > $3::timestamptz AND saved.changed_at < ship.first_seen
 ORDER BY ship.first_seen DESC, saved.system_id64
 LIMIT {MOST}
"""


def visit_of(kept: Kept, now: datetime) -> Visit:
    """The visit that coming to the front page now is part of."""
    times = {name: kept[name][1] for name in (LAST, STARTED, BEFORE) if name in kept}
    if LAST not in times or STARTED not in times:
        return Visit(now, None, False)
    if now - times[LAST] < AWAY:
        return Visit(times[STARTED], times.get(BEFORE), False)
    return Visit(now, times[STARTED], True)


def fights_of(rows: Iterable[Mapping[str, Any]]) -> dict[int, str]:
    """What is fought in each system: the most pressing where there are two."""
    found: dict[int, set[str]] = {}
    for row in rows:
        found.setdefault(int(row["system_id64"]), set()).update(factions.states(row["active_states"]))
    return {system: next(kind for name, kind in FIGHTS.items() if name in there)
            for system, there in found.items() if there & FIGHTS.keys()}


def newly_lived_in(claimed: Iterable[Mapping[str, Any]], lived_in: Collection[int], kept: Kept,
                   before: datetime) -> list[int]:
    """The claimed systems people have come to live in since the visit before:
    they were empty then, or were claimed after it began, which only an empty
    system can be."""
    return [int(row["system_id64"]) for row in claimed
            if row["system_id64"] in lived_in
            and (f"{EMPTY}{row['system_id64']}" in kept or row["claimed_at"] > before)]


def new_fights(fights: Mapping[int, str], kept: Kept, now: datetime) -> dict[int, str]:
    """Those that have not been said yet."""
    def said(system: int) -> bool:
        one = kept.get(f"{FIGHT}{system}")
        return one is not None and one[1] >= now - 2 * FIGHT_LASTS
    return {system: kind for system, kind in fights.items() if not said(system)}


def _empty(claimed: Iterable[Mapping[str, Any]], lived_in: Collection[int]) -> set[str]:
    return {f"{EMPTY}{row['system_id64']}" for row in claimed if row["system_id64"] not in lived_in}


async def _kept(conn: Any, account_id: uuid.UUID) -> Kept:
    return {row["thing"]: (row["mark"], row["changed_at"]) for row in await conn.fetch(
        "SELECT thing, mark, changed_at FROM v3_private.member_mark WHERE owner_account_id = $1 AND kind = $2",
        account_id, member_marks.VISIT)}


async def _keep(conn: Any, account_id: uuid.UUID, marks: Mapping[str, str], at: datetime) -> None:
    if marks:
        await conn.execute(
            """
            INSERT INTO v3_private.member_mark AS kept (owner_account_id, kind, thing, mark, changed_at)
            SELECT $1::uuid, $2::text, made.thing, made.mark, $5::timestamptz
              FROM unnest($3::text[], $4::text[]) AS made(thing, mark)
            ON CONFLICT (owner_account_id, kind, thing) DO UPDATE
               SET mark = excluded.mark, changed_at = excluded.changed_at
            """,
            account_id, member_marks.VISIT, list(marks), list(marks.values()), at)


async def _forget(conn: Any, account_id: uuid.UUID, things: Sequence[str]) -> None:
    if things:
        await conn.execute(
            "DELETE FROM v3_private.member_mark WHERE owner_account_id = $1 AND kind = $2 AND thing = ANY($3::text[])",
            account_id, member_marks.VISIT, list(things))


async def _put_away(conn: Any, account_id: uuid.UUID, box: str) -> bool:
    return bool(await conn.fetchval(
        "SELECT EXISTS (SELECT 1 FROM v3_private.member_mark WHERE owner_account_id = $1 AND kind = $2 AND thing = $3)",
        account_id, member_marks.NEWS, box))


async def _come_back(conn: Any, account_id: uuid.UUID, visit: Visit, kept: Kept,
                     claimed: Sequence[Mapping[str, Any]], lived_in: Collection[int]) -> Kept:
    """Work out what has no time of its own, once, and keep what this visit is told."""
    assert visit.before is not None
    told = {f"{LIVED_IN}{system}": TOLD
            for system in newly_lived_in(claimed, lived_in, kept, visit.before)}
    fights = fights_of(await conn.fetch(
        FIGHTS_SQL, account_id, [row["system_id64"] for row in claimed], visit.started - FIGHT_LASTS))
    told |= {f"{FIGHT}{system}": kind for system, kind in new_fights(fights, kept, visit.started).items()}
    empty = _empty(claimed, lived_in)
    await _forget(conn, account_id, [
        thing for thing, (_, at) in kept.items()
        if thing.startswith(LIVED_IN) or thing.startswith(EMPTY) and thing not in empty
        or thing.startswith(FIGHT) and at < visit.started - 2 * FIGHT_LASTS])
    await _keep(conn, account_id, told, visit.started)
    return {thing: (mark, visit.started) for thing, mark in told.items()}


async def come(conn: Any, account_id: uuid.UUID, galaxy_schema: Optional[str]) -> News:
    """The member is on the front page: keep that, and give what is new since
    the visit before this one. Call it in a transaction."""
    # Two of their devices wait for each other.
    await conn.execute("SELECT pg_advisory_xact_lock(hashtext($1))", f"last-visit:{account_id}")
    now = await conn.fetchval("SELECT clock_timestamp()")
    kept = await _kept(conn, account_id)
    visit = visit_of(kept, now)
    await _keep(conn, account_id, {LAST: HERE}, now)
    if visit.started == now:
        await _keep(conn, account_id, {STARTED: HERE}, now)
    if visit.back:
        assert visit.before is not None
        await _keep(conn, account_id, {BEFORE: HERE}, visit.before)

    claimed = await claims.rows(conn, account_id)
    lived_in = await first_port.lived_in(conn, [row["system_id64"] for row in claimed])
    if visit.back:
        kept = {**kept, **await _come_back(conn, account_id, visit, kept, claimed, lived_in)}
    await _keep(conn, account_id, dict.fromkeys(_empty(claimed, lived_in) - kept.keys(), NOBODY), now)
    if visit.before is None or not visit.back and await _put_away(conn, account_id, visit.box):
        return News(Visit(visit.started, None, visit.back))

    # What this visit was told as it began.
    told = sorted((thing, mark) for thing, (mark, at) in kept.items() if at == visit.started)
    settled = [int(thing.removeprefix(LIVED_IN)) for thing, _ in told if thing.startswith(LIVED_IN)][:MOST]
    fights = sorted((Fight(int(thing.removeprefix(FIGHT)), mark) for thing, mark in told if thing.startswith(FIGHT)),
                    key=lambda one: list(FIGHTS.values()).index(one.kind))[:MOST]
    taken: list[int] = []
    if await system_notes.ready(conn) and await conn.fetchval(feed_news.READY_SQL):
        taken = [int(row["system_id64"]) for row in await conn.fetch(
            CLAIMED_SQL, account_id, [row["system_id64"] for row in claimed], visit.before, visit.started)]
    shared = await sharing.shared_between(conn, account_id, visit.before, visit.started, MOST)
    named = await colonies.places(conn, galaxy_schema, [*settled, *(one.system_id64 for one in fights), *taken])
    return News(visit, settled, fights, taken, shared, {system: place.name for system, place in named.items()})
