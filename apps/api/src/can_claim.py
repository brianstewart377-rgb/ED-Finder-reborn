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
* **What may stop it all the same.** For one in reach: Guardian, Thargoid,
  Human or Other signals on its bodies. Players report that the game refuses
  such systems; Frontier has not said so. Permits, and places where the game
  finds no room for a first port, are not known here.

* **What the live feed saw since.** The nightly file knows of a claim a day
  late. Somebody docking at the ship a system is claimed with, at a building
  site or at a port is in the feed at once (``feed_news``), and a system that is
  not lived in counts as being claimed from then on.

Everything else comes from tables the Pi has: ``v3_state.system_state``, the
inhabited systems' places reach is worked out from (``v3_state.reach_anchor``,
afresh once a week, so a colony younger than that is not found yet) and the
galaxy's own stations and their services (each night).

What is read, for each system asked about: its own row; the nearest inhabited
systems one at a time, nearest first, by the index on their places
(``reach_anchor_position``), until one sells claims and never more than
NEIGHBOURS; and the stations of those, by system. Nothing is worked out ahead
and nothing is kept. All SQL is parameterised.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime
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
# Signals players report a claim is refused for. Places to mine are not among
# them.
SPECIAL_SIGNALS: Final[tuple[str, ...]] = ("Guardian", "Thargoid", "Human", "Other")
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
    special_signals: tuple[str, ...] = ()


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
       seller.station_name, kind.display_name AS station_type, seller.distance_from_arrival_ls, seller.seen_at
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
              FROM v3_state.reach_anchor a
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

SIGNALS_SQL: Final[str] = """
SELECT DISTINCT body.system_id64, kind.display_name
  FROM {schema}.bodies body
  JOIN {schema}.body_signal_current found ON found.body_pk = body.body_pk
  JOIN v3_vocab.signal_type kind ON kind.signal_type_id = found.signal_type_id
 WHERE body.system_id64 = ANY($1::bigint[])
   AND body.lifecycle_state = 'ACTIVE'
   AND kind.display_name = ANY($2::text[])
"""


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
    arrival = row["distance_from_arrival_ls"]
    seller = Seller(row["station_name"], row["station_type"], int(row["system_id64"]), row["system_name"],
                    float(row["ly"]), None if arrival is None else float(arrival), row["seen_at"])
    return ClaimState(state.system_id64, state.status, state.building, state.station_seen_at,
                      seller, inhabited, claims_at_least(seller.distance_ly))


def with_signals(state: ClaimState, found: Iterable[str]) -> ClaimState:
    there = set(found)
    return ClaimState(state.system_id64, state.status, state.building, state.station_seen_at, state.seller,
                      state.inhabited_ly, state.claims, tuple(one for one in SPECIAL_SIGNALS if one in there))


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
        for row in await conn.fetch(SELLERS_SQL.format(schema=schema), open_ones, NEIGHBOURS, SERVICE,
                                    FAR_FROM_STAR_LS):
            states[int(row["id64"])] = with_seller(states[int(row["id64"])], row)
    # Only where the answer would be "now": nothing else changes by it.
    in_reach = [one for one in open_ones if states[one].claims == 1]
    if in_reach:
        found: dict[int, list[str]] = {}
        for row in await conn.fetch(SIGNALS_SQL.format(schema=schema), in_reach, list(SPECIAL_SIGNALS)):
            found.setdefault(int(row["system_id64"]), []).append(row["display_name"])
        for one, signals in found.items():
            states[one] = with_signals(states[one], signals)
    return [states[one] for one in asked if one in states]


__all__ = ["CLAIM_REACH_LY", "MAX_SYSTEMS", "NEIGHBOURS", "ClaimState", "Seller", "load"]
