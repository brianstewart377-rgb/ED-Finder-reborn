"""The factions of a system, and of a member's own systems.

``v3_state.system_state`` and ``system_faction`` (migration 024) hold the
newest picture of every inhabited system, from Spansh, brought up to date each
night. Anybody may see that, so a system's factions need no sign-in.

**What a player saw since** (``v3_observe.system_seen``, migration 062;
apps/eddn_v3/src/edfinder_observe/system_seen.py) is there for the systems on
some member's list alone. Where it is newer it takes the place of the night's
picture, whole: who runs the system, all its factions and its population
(``seen_since`` is the one place that says so). That a system is there is
itself something nobody else may learn. So it is given only to a member who has
the system on their own list, and nobody else can tell: for them the picture is
the night's, with the night's time. Nor can that member: they are given nothing
that was seen before the night the system came on their list, when somebody else
must have had it. The history below never takes from it.

``v3_state.faction_reading`` (migration 048) holds the earlier readings of some
systems: the ones a member has as their own. That a system has any is itself
something nobody else may learn. So its history is given only to a member who
has the system, and only from ``v3_private.faction_watch.since`` on: the
reading that was the newest one on the first night they had it. Whoever else
has it, and since when, changes nothing in any answer.

``v3_state.population_reading`` (migration 065) holds earlier populations of the
same systems, and is told in the same way: to whoever has the system, and from
their own ``since`` on (``people_then``). It has a row for each change only. So
the figure of their first day can stand in an older row; they are told the
figure with their own day, never that row's.

A member's own systems are the ones they have claimed (Haul), planned or
starred (Build), or bookmarked. Beside them stand the systems that a faction the
member follows is in (``member_marks``, two factions at most): these are listed
and kept in the same way, and are nobody's own. The nightly work
(``spansh_delta.faction_history``) uses the same rule, from here.

Until 048 is applied its tables are missing; ``ready`` says so, and all but the
history works. The same goes for the tables of 037, 044, 045, 047, 057 and 062.

Every statement finds its rows by primary key, for one system or for at most
``MAX_SYSTEMS`` and ``MAX_FOLLOWED`` of them, or by a faction's name.
"""
from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime
import json
from typing import Any, Mapping, NamedTuple, Optional
import uuid

from edfinder_api import member_marks

READINGS = "v3_state.faction_reading"
PEOPLE = "v3_state.population_reading"
WATCH = "v3_private.faction_watch"
SEEN = "v3_observe.system_seen"
CLAIMS = "v3_private.haul_system_claim"
NOTES = "v3_private.system_note"
PLANS = "v3_private.colony_plan"
MARKS = member_marks.TABLE

# The most systems of one member whose factions are listed and kept: claimed
# ones first, then planned, then bookmarked.
MAX_SYSTEMS = 250
# The most systems listed and kept only because a faction the member follows is
# in them. The largest factions of the game are in thousands.
MAX_FOLLOWED = 150
# The most of a member's systems looked at to find those: far more than anyone has.
MAX_LOOKED_AT = 5_000
# The game has at most a handful of factions in one system.
MAX_FACTIONS = 30
# How far back the chart on a system's page goes, and the most rows read for it.
CHART_DAYS = 56
MAX_READING_ROWS = 2_000
# A change is measured from the oldest reading of the last week, or from the one
# before this when the week has none.
CHANGE_DAYS = 7

# When the shares were read in the game. Spansh keeps a time for the factions by
# themselves; the row's own time can be a station's, and newer.
READ_AT = ("CASE WHEN pg_input_is_valid(state.field_timestamps->>'factions', 'timestamptz') "
           "THEN (state.field_timestamps->>'factions')::timestamptz END")


def own_systems_sql(tables: Iterable[str], with_commander: bool, owner: str,
                    only: Optional[str] = None, *, with_release: bool = False) -> Optional[str]:
    """A member's own systems, the most important first, and after them the ones
    that a faction they follow is in, those it runs first; each with whether it
    has factions. ``tables`` are the ones that exist, ``with_commander`` whether
    044 is applied and ``with_release`` whether 053 is: a claim given up is none. ``owner`` is how the caller's driver names the account, and
    ``only`` the one system asked about, if it is one."""
    there = set(tables)
    whose = f"owner_account_id = {owner}" + (f" AND system_id64 = {only}" if only else "")
    parts = []
    if CLAIMS in there:
        commander = "journal_fid" if with_commander else "NULL::text"
        parts.append(f"SELECT system_id64, true AS claimed, false AS planned, false AS bookmarked, {commander} AS journal_fid, "
                     "false AS runs "
                     f"FROM {CLAIMS} WHERE {whose}"
                     + (" AND (released_at IS NULL OR released_at < claimed_at)" if with_release else ""))
    if PLANS in there:
        # An abandoned plan is one with no builds left. Named copies do not count.
        parts.append(f"SELECT system_id64, false AS claimed, true AS planned, false AS bookmarked, "
                     "NULL::text AS journal_fid, false AS runs "
                     f"FROM {PLANS} WHERE {whose} "
                     "AND copy_id = '00000000-0000-0000-0000-000000000000'::uuid "
                     "AND (favourite OR jsonb_path_exists(plan, '$.sites[*]'))")
    if NOTES in there:
        parts.append(f"SELECT system_id64, false AS claimed, false AS planned, true AS bookmarked, "
                     f"NULL::text AS journal_fid, false AS runs FROM {NOTES} WHERE {whose} AND bookmarked")
    if MARKS in there:
        # By the faction's name, one faction after the other: never all of the table.
        parts.append(f"""
        SELECT held.system_id64, false AS claimed, false AS planned, false AS bookmarked,
               NULL::text AS journal_fid, held.runs
          FROM {MARKS} AS followed
         CROSS JOIN LATERAL (
               SELECT faction.system_id64, faction.is_controlling AS runs
                 FROM v3_state.system_faction AS faction
                WHERE faction.faction_name = followed.thing{f" AND faction.system_id64 = {only}" if only else ""}
               OFFSET 0) AS held
         WHERE followed.owner_account_id = {owner} AND followed.kind = '{member_marks.FACTION}'
           AND followed.mark = '{member_marks.FOLLOW}'""")
    if not parts:
        return None
    return f"""
        SELECT own.system_id64, bool_or(own.claimed) AS claimed, bool_or(own.planned) AS planned,
               bool_or(own.bookmarked) AS bookmarked,
               max(own.journal_fid) AS journal_fid,
               -- OFFSET 0: one look by the key for each, never the whole table.
               EXISTS (SELECT 1 FROM v3_state.system_faction AS faction
                        WHERE faction.system_id64 = own.system_id64 OFFSET 0) AS has_factions
          FROM ({" UNION ALL ".join(parts)}) AS own
         GROUP BY own.system_id64
         ORDER BY claimed DESC, planned DESC, bookmarked DESC, bool_or(own.runs) DESC, own.system_id64
         LIMIT {MAX_LOOKED_AT}
        """


# Which of the four tables above exist, and whether 044 has added the commander
# to a claim and 053 when it was given up.
THERE_SQL = (f"SELECT ARRAY(SELECT name FROM unnest(ARRAY['{CLAIMS}', '{PLANS}', '{NOTES}', '{MARKS}']) AS name "
             "WHERE to_regclass(name) IS NOT NULL) AS tables, "
             f"EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('{CLAIMS}') "
             "AND attname = 'journal_fid' AND NOT attisdropped) AS with_commander, "
             f"EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('{CLAIMS}') "
             "AND attname = 'released_at' AND NOT attisdropped) AS with_release")


class Own(NamedTuple):
    system_id64: int
    # The commander who claimed it; None when it is not claimed, or not known.
    journal_fid: Optional[str]
    claimed: bool
    planned: bool
    # None of the three: only a faction the member follows is in it.
    bookmarked: bool


class Followed(NamedTuple):
    """A faction the member follows, and how it stands in all the galaxy."""
    name: str
    systems: int
    runs: int


class Faction(NamedTuple):
    name: str
    allegiance: Optional[str]
    government: Optional[str]
    # Its share of the system's influence: 0.42 is 42%. None when not known.
    influence: Optional[float]
    is_controlling: bool
    active: list[str]
    coming: list[str]
    ending: list[str]


class Before(NamedTuple):
    """An earlier reading, to measure a change from."""
    read_at: datetime
    controlling: Optional[str]
    shares: dict[str, float]


@dataclass
class Picture:
    """What is known of one system now."""
    system_id64: int
    name: str
    population: int
    read_at: Optional[datetime]
    factions: list[Faction] = field(default_factory=list)
    # Who runs it. Only from ``seen_since``: elsewhere the faction itself is marked.
    controlling: Optional[str] = None


class Reading(NamedTuple):
    read_at: datetime
    faction_name: str
    influence: float
    is_controlling: bool


def split(rows: Iterable[Mapping[str, Any]]) -> tuple[list[Own], int, int]:
    """The systems of ``own_systems_sql`` to list, the member's own and then the
    others; how many more of their own have factions than fit; and how many of
    those have none, because nobody lives there yet."""
    found, others, without = [], [], 0
    for row in rows:
        one = Own(row["system_id64"], row["journal_fid"], row["claimed"], row["planned"], row["bookmarked"])
        if not (one.claimed or one.planned or one.bookmarked):
            others.append(one)
        elif row["has_factions"]:
            found.append(one)
        else:
            without += 1
    return found[:MAX_SYSTEMS] + others[:MAX_FOLLOWED], max(0, len(found) - MAX_SYSTEMS), without


def states(kept: Any) -> list[str]:
    """The names in one of Spansh's lists of states. It writes "None" for a
    state that has only just gone, which says nothing."""
    names = [one.get("state") for one in kept if isinstance(one, dict)] if isinstance(kept, list) else []
    return [name for name in dict.fromkeys(names) if isinstance(name, str) and name and name != "None"]


async def ready(conn: Any) -> bool:
    """Whether migration 048 has made the two tables."""
    return bool(await conn.fetchval(
        "SELECT to_regclass($1) IS NOT NULL AND to_regclass($2) IS NOT NULL", READINGS, WATCH))


async def own_systems(conn: Any, account_id: uuid.UUID) -> tuple[list[Own], int, int]:
    """The member's own systems: see ``split``."""
    there = await conn.fetchrow(THERE_SQL)
    question = own_systems_sql(there["tables"], there["with_commander"], "$1", with_release=there["with_release"])
    return split(await conn.fetch(question, account_id)) if question else ([], 0, 0)


async def is_own(conn: Any, account_id: uuid.UUID, system_id64: int) -> bool:
    """Whether the member has the system as their own, now, or follows a faction
    that is in it."""
    there = await conn.fetchrow(THERE_SQL)
    question = own_systems_sql(there["tables"], there["with_commander"], "$1", only="$2",
                               with_release=there["with_release"])
    return question is not None and bool(await conn.fetch(question, account_id, system_id64))


async def followed(conn: Any, account_id: uuid.UUID) -> list[Followed]:
    """The factions the member follows, the one chosen first first."""
    if not await member_marks.ready(conn):
        return []
    return [Followed(**row) for row in await conn.fetch(
        f"""
        SELECT followed.thing AS name, held.systems, held.runs
          FROM {MARKS} AS followed
         CROSS JOIN LATERAL (
               SELECT count(*) AS systems, count(*) FILTER (WHERE faction.is_controlling) AS runs
                 FROM v3_state.system_faction AS faction
                WHERE faction.faction_name = followed.thing) AS held
         WHERE followed.owner_account_id = $1 AND followed.kind = $2 AND followed.mark = $3
         ORDER BY followed.changed_at, followed.thing
         LIMIT {member_marks.MAX_FACTIONS}
        """, account_id, member_marks.FACTION, member_marks.FOLLOW)]


async def seen_since(conn: Any, account_id: Optional[uuid.UUID], systems: Iterable[int]) -> dict[int, Picture]:
    """What a player saw of these systems since the night's picture was read, each
    whole, without its name: for the systems on this member's own list, and of no
    other; and only what was seen after they came on it. Empty for a visitor. At most as many rows as systems, by the member's
    list and then by the system's number."""
    asked = sorted(set(systems))
    if account_id is None or not asked or not await conn.fetchval(
            "SELECT to_regclass($1) IS NOT NULL AND to_regclass($2) IS NOT NULL AND to_regclass($3) IS NOT NULL",
            SEEN, WATCH, MARKS):
        return {}
    found = {}
    for row in await conn.fetch(
            f"""
            SELECT seen.system_id64, seen.seen_at, seen.population, seen.controlling_faction, seen.factions
              FROM {WATCH} AS watch
              JOIN {SEEN} AS seen ON seen.system_id64 = watch.system_id64
              LEFT JOIN v3_state.system_state AS state ON state.system_id64 = watch.system_id64
             WHERE watch.owner_account_id = $1 AND watch.system_id64 = ANY($2::bigint[])
               AND seen.seen_at > coalesce({READ_AT}, '-infinity')
               AND NOT EXISTS (SELECT 1 FROM {MARKS} AS listed
                                WHERE listed.owner_account_id = $1 AND listed.kind = '{member_marks.LISTED}'
                                  AND listed.thing = watch.system_id64::text AND listed.changed_at >= seen.seen_at)
            """, account_id, asked):
        listed = json.loads(row["factions"]) if isinstance(row["factions"], str) else row["factions"]
        named = [Faction(one["name"], one["allegiance"], one["government"], one["influence"],
                         one["name"] == row["controlling_faction"], one["active"], one["coming"], one["ending"])
                 for one in listed]
        named.sort(key=lambda one: (-(one.influence or 0.0), one.name))
        found[row["system_id64"]] = Picture(row["system_id64"], "", row["population"], row["seen_at"],
                                            named[:MAX_FACTIONS], row["controlling_faction"])
    return found


async def pictures(conn: Any, systems: Sequence[int], account_id: Optional[uuid.UUID] = None) -> dict[int, Picture]:
    """What is known now of the systems that somebody lives in. For a member, with
    what was seen since of the ones on their own list."""
    found = {row["system_id64"]: Picture(row["system_id64"], row["name"], row["population"], row["read_at"])
             for row in await conn.fetch(
                 f"SELECT state.system_id64, state.name, state.population, {READ_AT} AS read_at "
                 "FROM v3_state.system_state AS state WHERE state.system_id64 = ANY($1::bigint[])", list(systems))}
    for row in await conn.fetch(
            """
            SELECT system_id64, faction_name, allegiance, government, influence, is_controlling,
                   active_states, pending_states, recovering_states
              FROM v3_state.system_faction
             WHERE system_id64 = ANY($1::bigint[])
             ORDER BY system_id64, influence DESC NULLS LAST, faction_name
            """, list(systems)):
        picture = found.get(row["system_id64"])
        if picture is not None and len(picture.factions) < MAX_FACTIONS:
            picture.factions.append(Faction(
                row["faction_name"], row["allegiance"], row["government"], row["influence"], row["is_controlling"],
                states(row["active_states"]), states(row["pending_states"]), states(row["recovering_states"])))
    for system, newer in (await seen_since(conn, account_id, found)).items():
        found[system] = replace(newer, name=found[system].name)
    return found


async def before(conn: Any, account_id: uuid.UUID, now: Sequence[Picture]) -> dict[int, Before]:
    """For each picture, the reading to measure its change from. None for a
    system the member has had for less than two readings."""
    known = [one for one in now if one.read_at is not None]
    found: dict[int, Before] = {}
    for row in await conn.fetch(
            f"""
            SELECT earlier.system_id64, earlier.read_at, kept.faction_name, kept.influence, kept.is_controlling
              FROM (SELECT newest.system_id64,
                           coalesce(
                               (SELECT min(one.read_at) FROM {READINGS} AS one
                                 WHERE one.system_id64 = newest.system_id64 AND one.read_at < newest.read_at
                                   AND one.read_at >= greatest(
                                           watch.since, newest.read_at - $4::int * interval '1 day')),
                               (SELECT max(one.read_at) FROM {READINGS} AS one
                                 WHERE one.system_id64 = newest.system_id64 AND one.read_at < newest.read_at
                                   AND one.read_at >= watch.since)) AS read_at
                      FROM unnest($2::bigint[], $3::timestamptz[]) AS newest(system_id64, read_at)
                      JOIN {WATCH} AS watch
                        ON watch.owner_account_id = $1 AND watch.system_id64 = newest.system_id64) AS earlier
              JOIN {READINGS} AS kept
                ON kept.system_id64 = earlier.system_id64 AND kept.read_at = earlier.read_at
            """,
            account_id, [one.system_id64 for one in known], [one.read_at for one in known], CHANGE_DAYS):
        one = found.setdefault(row["system_id64"], Before(row["read_at"], None, {}))
        one.shares[row["faction_name"]] = row["influence"]
        if row["is_controlling"]:
            found[row["system_id64"]] = one._replace(controlling=row["faction_name"])
    return found


async def readings(conn: Any, account_id: uuid.UUID, system_id64: int) -> list[Reading]:
    """What the member may see of a system's earlier readings, the oldest
    first: the last weeks, and from the night they had it on."""
    return [Reading(**row) for row in reversed(await conn.fetch(
        f"""
        SELECT kept.read_at, kept.faction_name, kept.influence, kept.is_controlling
          FROM {WATCH} AS watch
          JOIN {READINGS} AS kept
            ON kept.system_id64 = watch.system_id64
           AND kept.read_at >= greatest(watch.since, now() - $3::int * interval '1 day')
         WHERE watch.owner_account_id = $1 AND watch.system_id64 = $2
         ORDER BY kept.read_at DESC, kept.faction_name DESC
         LIMIT $4
        """,
        account_id, system_id64, CHART_DAYS, MAX_READING_ROWS))]


class People(NamedTuple):
    since: datetime
    population: int


async def people_ready(conn: Any) -> bool:
    """Whether migration 065 has made its table."""
    return bool(await conn.fetchval(
        "SELECT to_regclass($1) IS NOT NULL AND to_regclass($2) IS NOT NULL", PEOPLE, WATCH))


async def people_now(conn: Any, account_id: uuid.UUID, systems: Sequence[int]) -> dict[int, tuple[int, Optional[datetime]]]:
    """How many live in each of these systems, as last read and when: the night's
    figure, or what a player saw since of those on the member's own list."""
    found = {row["system_id64"]: (row["population"], row["read_at"]) for row in await conn.fetch(
        f"SELECT state.system_id64, state.population, {READ_AT} AS read_at "
        "FROM v3_state.system_state AS state WHERE state.system_id64 = ANY($1::bigint[])", list(systems))}
    for system, newer in (await seen_since(conn, account_id, found)).items():
        found[system] = (newer.population, newer.read_at)
    return found


async def people_then(conn: Any, account_id: uuid.UUID, systems: Sequence[int]) -> dict[int, People]:
    """How many lived in each of these systems on the first day that is counted for
    this member. None before the first night. Two looks by the key for each."""
    return {row["system_id64"]: People(row["since"], row["population"]) for row in await conn.fetch(
        f"""
        SELECT watch.system_id64, greatest(watch.since, first.read_at) AS since, first.population
          FROM {WATCH} AS watch
         CROSS JOIN LATERAL (
               SELECT * FROM (
                    (SELECT 1 AS turn, one.read_at, one.population FROM {PEOPLE} AS one
                      WHERE one.system_id64 = watch.system_id64 AND one.read_at <= watch.since
                      ORDER BY one.read_at DESC LIMIT 1)
                    UNION ALL
                    (SELECT 2, one.read_at, one.population FROM {PEOPLE} AS one
                      WHERE one.system_id64 = watch.system_id64 AND one.read_at > watch.since
                      ORDER BY one.read_at LIMIT 1)) AS either
                ORDER BY either.turn LIMIT 1) AS first
         WHERE watch.owner_account_id = $1 AND watch.system_id64 = ANY($2::bigint[])
        """, account_id, list(systems))}
