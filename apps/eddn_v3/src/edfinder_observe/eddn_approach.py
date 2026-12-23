"""EDDN ``approachsettlement/1`` -> which planet a station on the ground is on.

The game writes ``ApproachSettlement`` when a ship comes near a settlement, a
port or a building site on the ground, and names both the station (its market
number) and the planet. A docking names no planet; EDMC adds the one it last
heard of, which is now and then the wrong one (7 of 1,429 on 21 December 2026).
In 99,000 real approaches of 14 to 22 December the planet of a station changed
twice, among 16,000 stations; and of the stations on the ground docked at on the
21st, 99 in 100 were approached that day or the next to it.

Pure functions, no I/O, shaped like ``eddn_docked``. What has no market number
(ruins, beacons, geysers) is left out. Of the message only the market number,
the system, the planet's name and the time are read; who sent it never is, nor
where on the planet it was.
"""
from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta

from .eddn_docked import Filtered, allowlisted_header, is_live_game_version, is_passing_place, message_times
from .sightings import SightingRejected, _bounded_text, _positive_id

SCHEMA = 'https://eddn.edcd.io/schemas/approachsettlement/1'
EVENT = 'ApproachSettlement'


@dataclass(frozen=True, slots=True)
class Approach:
    market_id: int
    system_id64: int
    planet: str
    at: datetime


def is_approach(frame: Mapping[str, object]) -> bool:
    message = frame.get('message')
    return frame.get('$schemaRef') == SCHEMA and isinstance(message, dict) and message.get('event') == EVENT


def normalise_approach(frame: Mapping[str, object], *, received_at: datetime, max_event_age: timedelta,
                       max_clock_skew: timedelta) -> Approach:
    """One decoded message, or raise Filtered/SightingRejected."""
    message = frame['message']
    if not isinstance(message, dict):
        raise SightingRejected('invalid_message')
    header = allowlisted_header(frame.get('header'))
    if not is_live_game_version(header.get('gameversion')):
        raise Filtered('legacy')
    if message.get('MarketID') is None or is_passing_place(message):
        raise Filtered('no_market')
    at, _ = message_times(header, message, received_at=received_at, max_event_age=max_event_age,
                          max_clock_skew=max_clock_skew)
    planet = _bounded_text(message.get('BodyName'), 'invalid_body', required=True)
    if planet is None:
        raise SightingRejected('invalid_body')
    return Approach(_positive_id(message.get('MarketID'), 'invalid_market_id'),
                    _positive_id(message.get('SystemAddress'), 'invalid_system_id64'), planet, at)
