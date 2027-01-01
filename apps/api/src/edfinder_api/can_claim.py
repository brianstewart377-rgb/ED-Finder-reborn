"""Can this system be claimed, and from where?

For the systems on a page (up to MAX_SYSTEMS at once, one question for all of
them):

* **How the system stands**, by the claim rule Find hides systems with
  (``claim_rule``): free, inhabited, being claimed, or claimed once and not
  heard of since.
* **Where the claim is sold.** For one that is not taken: the nearest inhabited
  system that has a station with the "System Colonisation" service, as Spansh
  last had it: the station there that was seen last, and when, though never one
  far from its star when another will do. A claim reaches
  ``claim_rule.CLAIM_REACH_LY`` from there; beyond that, how many claims in a
  row it takes at the very least.
* **What may stop it all the same.** For one in reach: Guardian or Other
  signals on its bodies, Thargoid signals seen since players could first
  claim (``CLAIMS_BEGAN``), and the systems where the game itself put an old
  base, an abandoned settlement or a generation ship (``placed_sites.json``,
  which names its sources). Nobody has a colony in any such system; Frontier
  has not said that the game refuses them. Human signals, and Thargoid ones
  from the war, do not stop a claim: many such systems are colonies now. A
  Human signal is mostly a fleet carrier that was parked there. They are
  passed on with when they were last seen, so that the page can say so.
  Permits, and places where the game finds no room for a first port, are not
  known here.

* **What the live feed saw since.** The nightly file knows of a claim a day
  late. Somebody docking at the ship a system is claimed with, at a building
  site or at a port is in the feed at once (``feed_news``), and a system that is
  not lived in counts as being claimed from then on.

Everything else comes from tables the Pi has: ``v3_state.system_state``, the
inhabited systems' places reach is worked out from (``v3_state.reach_anchor``,
afresh once a week, so a colony younger than that is not found yet) and the
galaxy's own stations and their services (each night). Once the nightly work
keeps the systems that sell claims (``v3_state.claim_seller``, migration 054;
Find's "Only what I can claim now" goes by them), the nearest seller is looked
for among those alone, so that this and Find never disagree.

What is read, for each system asked about: its own row; the nearest inhabited
systems one at a time, nearest first, by the index on their places
(``reach_anchor_position``), until one sells claims and never more than
NEIGHBOURS; and the stations of those, by system. Nothing is worked out ahead
and nothing is kept. All SQL is parameterised.
"""
from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Any, Final, Optional

from edfinder_api import feed_news
from edfinder_api.claim_rule import (
    CLAIM_REACH_LY,
    STATUS_BEING_CLAIMED,
    STATUS_CLAIM_ENDED_UNKNOWN,
    STATUS_FREE,
    STATUS_INHABITED,
    STATUS_SQL,
    claims_at_least,
)

# The systems that sell claims, and every inhabited one, with their places.
SELLERS: Final[str] = "v3_state.claim_seller"
ANCHORS: Final[str] = "v3_state.reach_anchor"
# The most systems in one question.
MAX_SYSTEMS: Final[int] = 200
# The most inhabited systems looked into around each.
NEIGHBOURS: Final[int] = 40
# A station further from its system's arrival star than this comes after the
# others there, in light seconds.
FAR_FROM_STAR_LS: Final[float] = 5_000.0
# What Spansh calls the service that sells a claim. In its records of 22
# December 2026, 300 to 700 ly from Sol, 99 in 100 orbital ports of player
# colonies have it and no fleet carrier or megaship does. Sol, Achenar and
# Alioth have none that sells.
SERVICE: Final[str] = "System Colonisation"
# Signals no colony has been made beside. Places to mine are not among them.
# Counted on Spansh's records, 27 December 2026: of the systems that were empty
# with such a signal, 115 with Guardian, 74 with Other and 257 with Thargoid
# signals seen since claims began, not one is a colony.
SPECIAL_SIGNALS: Final[tuple[str, ...]] = ("Guardian", "Thargoid", "Other")
# The day players could first claim a system (Frontier, "Trailblazers: The
# journey so far"). A Thargoid signal last seen before it is from the war: 17
# of the 19 systems that were empty with one are colonies now.
CLAIMS_BEGAN: Final[datetime] = datetime(2025, 2, 26, tzinfo=timezone.utc)
THARGOID: Final[str] = "Thargoid"
# Signals that do not stop a claim and are said all the same, with when they
# were last seen. Human: 110 colonies had one before anybody could claim.
SEEN_SIGNALS: Final[tuple[str, ...]] = (THARGOID, "Human")
# Every kind looked up.
ASKED_SIGNALS: Final[tuple[str, ...]] = tuple(dict.fromkeys((*SPECIAL_SIGNALS, *SEEN_SIGNALS)))
# The systems where the game put something of Human making, and what: none is
# a colony. By name, because nothing in the signals tells such a site from a
# fleet carrier that was parked there, and eight of them have no signal on
# record at all.
PLACED_SITES: Final[Mapping[int, str]] = {
    int(one["id64"]): one["site"] for one in json.loads(
        Path(__file__).with_name("placed_sites.json").read_text(encoding="utf-8"))["systems"]}
NOT_TAKEN: Final[frozenset[str]] = frozenset({STATUS_FREE, STATUS_CLAIM_ENDED_UNKNOWN})


@dataclass(frozen=True)
class Seller:
    station_name: str
    station_type: Optional[str]
    system_id64: int
    system_name: Optional[str]
    distance_ly: float
    distance_to_arrival_ls: Optional[float]
    # When anybody last sent in what the station offers.
    seen_at: Optional[datetime]
    # Where its system is, for the line to it on the map.
    place: Optional[tuple[float, float, float]] = None


@dataclass(frozen=True)
class ClaimState:
    system_id64: int
    # claim_rule's words: free, inhabited, being_claimed, claim_ended_unknown.
    status: str
    # A colonisation ship or a building site is among its stations.
    building: bool
    # When any station there was last seen; None with no station.
    station_seen_at: Optional[datetime]
    # For a system that is not taken: the nearest place that sells claims, and
    # the nearest inhabited system whether it does or not.
    seller: Optional[Seller] = None
    inhabited_ly: Optional[float] = None
    # Claims in a row at the very least; 1 is "now". None when not known.
    claims: Optional[int] = None
    # The kinds of signal no colony has been made beside (``SPECIAL_SIGNALS``).
    special_signals: tuple[str, ...] = ()
    # Signals that do not stop a claim, each with when it was last seen.
    seen_signals: tuple[tuple[str, Optional[datetime]], ...] = ()
    # What the game put there (``PLACED_SITES``), for one that is in reach.
    placed_site: Optional[str] = None


STATES_SQL: Final[str] = f"""
SELECT s.id64,
       CASE WHEN claim.system_id64 IS NULL THEN '{STATUS_FREE}' ELSE {STATUS_SQL} END AS status,
       coalesce(claim.colonisation_ship_present OR claim.construction_site_count > 0, false) AS building,
       claim.stations_updated_at
  FROM {{schema}}.systems s
  LEFT JOIN v3_state.system_state claim ON claim.system_id64 = s.id64
 WHERE s.id64 = ANY($1::bigint[])
"""

# "near" gives the inhabited systems nearest first from the index, and the
# LIMIT 1 above it stops asking at the first that sells: neither is a sort.
SELLERS_SQL: Final[str] = """
SELECT asked.id64, home.ly AS inhabited_ly, seller.system_id64, place.name AS system_name, seller.ly,
       seller.station_name, kind.display_name AS station_type, seller.distance_from_arrival_ls, seller.seen_at,
       place.x_ly AS seller_x, place.y_ly AS seller_y, place.z_ly AS seller_z
  FROM {schema}.systems asked
  LEFT JOIN LATERAL (
      SELECT a.position <-> cube(array[asked.x_ly, asked.y_ly, asked.z_ly]) AS ly
        FROM v3_state.reach_anchor a
       WHERE a.system_id64 <> asked.id64
       ORDER BY a.position <-> cube(array[asked.x_ly, asked.y_ly, asked.z_ly])
       LIMIT 1
  ) home ON true
  LEFT JOIN LATERAL (
      SELECT near.system_id64, near.ly, port.*
        FROM (
            SELECT a.system_id64, a.position <-> cube(array[asked.x_ly, asked.y_ly, asked.z_ly]) AS ly
              FROM {sellers} a
             WHERE a.system_id64 <> asked.id64
             ORDER BY a.position <-> cube(array[asked.x_ly, asked.y_ly, asked.z_ly])
             LIMIT $2::int
        ) near
       CROSS JOIN LATERAL (
            SELECT st.name AS station_name, st.station_type_id, st.distance_from_arrival_ls,
                   st.source_updated_at AS seen_at
              FROM {schema}.stations st
             WHERE st.system_id64 = near.system_id64
               AND st.lifecycle_state = 'ACTIVE'
               AND NOT st.is_fleet_carrier
               AND EXISTS (SELECT 1
                             FROM {schema}.station_service_current offered
                            WHERE offered.station_pk = st.station_pk
                              AND offered.station_service_id = (
                                  SELECT station_service_id FROM v3_vocab.station_service
                                   WHERE display_name = $3))
             ORDER BY coalesce(st.distance_from_arrival_ls > $4::float8, true),
                      st.source_updated_at DESC NULLS LAST, st.station_pk
             LIMIT 1
       ) port
       ORDER BY near.ly
       LIMIT 1
  ) seller ON true
  LEFT JOIN {schema}.systems place ON place.id64 = seller.system_id64
  LEFT JOIN v3_vocab.station_type kind ON kind.station_type_id = seller.station_type_id
 WHERE asked.id64 = ANY($1::bigint[])
"""

# Each kind there with when it was last seen: the signal's own time, as the
# galaxy file has it.
SIGNALS_SQL: Final[str] = """
SELECT body.system_id64, kind.display_name, max(found.observed_at) AS seen_at
  FROM {schema}.bodies body
  JOIN {schema}.body_signal_current found ON found.body_pk = body.body_pk
  JOIN v3_vocab.signal_type kind ON kind.signal_type_id = found.signal_type_id
 WHERE body.system_id64 = ANY($1::bigint[])
   AND body.lifecycle_state = 'ACTIVE'
   AND kind.display_name = ANY($2::text[])
 GROUP BY body.system_id64, kind.display_name
"""


def in_reach_of_a_seller_sql(row: str) -> str:
    """Whether a place that sells claims is within a claim's reach of a system,
    given a row with its x_ly, y_ly and z_ly. A box round the system finds,
    through the index on their places, the ones worth measuring."""
    here = [f"{row}{axis}" for axis in ("x_ly", "y_ly", "z_ly")]
    low, high = (", ".join(f"{one} {sign} {CLAIM_REACH_LY}" for one in here) for sign in ("-", "+"))
    return (f"EXISTS (SELECT 1 FROM {SELLERS} a WHERE a.position <@ cube(array[{low}], array[{high}]) "
            f"AND cube_distance(a.position, cube(array[{', '.join(here)}])) <= {CLAIM_REACH_LY})")


def no_special_signals_sql(schema: str, system_id_sql: str) -> str:
    """That nothing known stops a claim on a system: no body of it has a signal
    no colony has been made beside (a Thargoid one only if seen since claims
    began), and it is not one where the game put a site of its own. The names,
    the day and the numbers are this module's own. ``schema`` is checked by
    v3_schema.current_generation_schema."""
    def kinds(names: Sequence[str]) -> str:
        listed = ", ".join(f"'{one}'" for one in names)
        return ("found.signal_type_id = ANY (ARRAY(SELECT signal_type_id FROM v3_vocab.signal_type "
                f"WHERE display_name IN ({listed})))")
    always = [one for one in SPECIAL_SIGNALS if one != THARGOID]
    sites = ", ".join(str(int(one)) for one in sorted(PLACED_SITES))
    # The list first: it asks nothing of the database.
    return (f"{system_id_sql} <> ALL (ARRAY[{sites}]::bigint[]) "
            f"AND NOT EXISTS (SELECT 1 FROM {schema}.bodies body JOIN {schema}.body_signal_current found "
            f"ON found.body_pk = body.body_pk WHERE body.system_id64 = {system_id_sql} "
            f"AND body.lifecycle_state = 'ACTIVE' AND ({kinds(always)} OR ({kinds([THARGOID])} "
            f"AND found.observed_at >= TIMESTAMPTZ '{CLAIMS_BEGAN.isoformat()}')))")


async def sellers_kept(conn: Any) -> bool:
    """Whether the nightly work has written down which systems sell claims."""
    return bool(await conn.fetchval("SELECT to_regclass($1) IS NOT NULL", SELLERS)) and bool(
        await conn.fetchval(f"SELECT EXISTS (SELECT 1 FROM {SELLERS})"))


async def that_sell(conn: Any, systems: Sequence[int]) -> Optional[set[int]]:
    """Which of these systems sell claims, by the list the nightly work keeps: one
    look by number for each. None while there is no such list: then it is not known."""
    if not await sellers_kept(conn):
        return None
    return {int(row["system_id64"]) for row in await conn.fetch(
        f"SELECT system_id64 FROM {SELLERS} WHERE system_id64 = ANY($1::bigint[])", sorted(set(systems)))}


def seller_of(row: Mapping[str, Any]) -> Seller:
    """A station that sells claims, from a row of one of the two questions that find them."""
    arrival = row["distance_from_arrival_ls"]
    here = (row["seller_x"], row["seller_y"], row["seller_z"])
    return Seller(row["station_name"], row["station_type"], int(row["system_id64"]), row["system_name"],
                  float(row["ly"]), None if arrival is None else float(arrival), row["seen_at"],
                  None if here[0] is None else (float(here[0]), float(here[1]), float(here[2])))


def with_seller(state: ClaimState, row: Mapping[str, Any]) -> ClaimState:
    """The state with where its claim is sold. The number of claims goes by the
    nearest place known to sell one. Where none is known, the nearest
    inhabited system still says how many it takes at the least, but not that
    it can be claimed now."""
    inhabited = None if row["inhabited_ly"] is None else float(row["inhabited_ly"])
    if row["system_id64"] is None:
        least = None if inhabited is None else claims_at_least(inhabited)
        return ClaimState(state.system_id64, state.status, state.building, state.station_seen_at,
                          None, inhabited, None if least == 1 else least)
    seller = seller_of(row)
    return ClaimState(state.system_id64, state.status, state.building, state.station_seen_at,
                      seller, inhabited, claims_at_least(seller.distance_ly))


def stops_a_claim(signal: str, seen_at: Optional[datetime]) -> bool:
    """Whether a signal of this kind, last seen then, is one no colony has been
    made beside. A Thargoid one of no known time counts as new."""
    if signal == THARGOID:
        return seen_at is None or seen_at >= CLAIMS_BEGAN
    return signal in SPECIAL_SIGNALS


def with_signals(state: ClaimState, found: Mapping[str, Optional[datetime]]) -> ClaimState:
    """The state with the signals on its bodies: each kind with when it was
    last seen. Kinds that say nothing of a claim are left out."""
    return replace(
        state,
        special_signals=tuple(one for one in SPECIAL_SIGNALS if one in found and stops_a_claim(one, found[one])),
        seen_signals=tuple((one, found[one]) for one in SEEN_SIGNALS
                           if one in found and not stops_a_claim(one, found[one])))


def with_news(state: ClaimState, news: feed_news.Taken) -> ClaimState:
    """The state with a station the live feed saw there."""
    older = state.station_seen_at
    being = state.status == STATUS_BEING_CLAIMED
    return replace(state, status=STATUS_BEING_CLAIMED, building=news.building or being and state.building,
                   station_seen_at=news.seen_at if older is None else max(older, news.seen_at))


async def load(conn: Any, schema: str, systems: Sequence[int]) -> list[ClaimState]:
    """How each of the systems stands, in the order asked. One the galaxy does
    not have is not in the answer. ``schema`` is checked by
    v3_schema.current_generation_schema."""
    asked = list(dict.fromkeys(systems))[:MAX_SYSTEMS]
    states = {int(row["id64"]): ClaimState(int(row["id64"]), row["status"], row["building"],
                                           row["stations_updated_at"])
              for row in await conn.fetch(STATES_SQL.format(schema=schema), asked)}
    lived_in = {one for one, state in states.items() if state.status == STATUS_INHABITED}
    for one, news in (await feed_news.taken(conn, [one for one in states if one not in lived_in])).items():
        states[one] = with_news(states[one], news)
    open_ones = [one for one, state in states.items() if state.status in NOT_TAKEN]
    if open_ones:
        among = SELLERS if await sellers_kept(conn) else ANCHORS
        for row in await conn.fetch(SELLERS_SQL.format(schema=schema, sellers=among), open_ones, NEIGHBOURS, SERVICE,
                                    FAR_FROM_STAR_LS):
            states[int(row["id64"])] = with_seller(states[int(row["id64"])], row)
    # Only where the answer would be "now": nothing else changes by it.
    in_reach = [one for one in open_ones if states[one].claims == 1]
    if in_reach:
        found: dict[int, dict[str, Optional[datetime]]] = {}
        for row in await conn.fetch(SIGNALS_SQL.format(schema=schema), in_reach, list(ASKED_SIGNALS)):
            found.setdefault(int(row["system_id64"]), {})[row["display_name"]] = row["seen_at"]
        for one, signals in found.items():
            states[one] = with_signals(states[one], signals)
        for one in in_reach:
            if one in PLACED_SITES:
                states[one] = replace(states[one], placed_site=PLACED_SITES[one])
    return [states[one] for one in asked if one in states]


__all__ = ["CLAIM_REACH_LY", "MAX_SYSTEMS", "NEIGHBOURS", "ClaimState", "Seller", "load", "that_sell"]
