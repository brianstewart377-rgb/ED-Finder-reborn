"""EDDN ``journal/1`` ``Docked`` envelope -> ``StationSighting``.

Pure functions, no I/O. Every outcome other than a sighting is a bounded
``reason`` label:

* ``Filtered`` -- a well-formed message we do not want (other schema, other
  event, fleet carrier, a mission's or rescue ship, Legacy galaxy);
* ``SightingRejected`` -- a message that failed validation: it does not say,
  in a form that can be trusted, which station it was, what kind, or when.

Everything else is lost one field at a time. The economies, services or pads
that a message does not give, or gives in an odd form, are ``unsaid``, and the
rest of the docking is kept; an odd distance, system name or header value is
left empty. Until 23 December 2026 one odd value refused the whole docking, and
the economies were odd for two dockings in five: any share over 1, which half
the stations players dock at have.

Privacy: the EDDN header is reduced to an explicit allowlist the moment a
frame is decoded. ``uploaderID`` is never looked up, copied, stored or logged,
and the raw message is never kept.
"""
from __future__ import annotations

import json
import re
import zlib
from collections.abc import Callable, Mapping
from dataclasses import replace
from datetime import UTC, datetime, timedelta

from .sightings import (
    MAX_DISTANCE_LS,
    MAX_TEXT,
    MAX_TYPE_TEXT,
    SPARE_FIELDS,
    SightingRejected,
    StationSighting,
    build_sighting,
    read_economies,
    read_landing_pads,
    read_services,
)

JOURNAL_SCHEMA = 'https://eddn.edcd.io/schemas/journal/1'
DOCKED_EVENT = 'Docked'

# The only header keys this package ever reads.
HEADER_ALLOWLIST = ('softwareName', 'softwareVersion', 'gatewayTimestamp', 'gameversion', 'gamebuild')

# StationType values that identify player-owned carriers (EDDN spells it
# "FleetCarrier"; Spansh dumps use display names). Compared after removing
# spaces, hyphens and underscores, case-insensitively.
_CARRIER_TYPES = frozenset({'fleetcarrier', 'drakeclasscarrier', 'squadroncarrier'})

# Not a station's: the game gives these numbers to the ships it puts up for a
# mission ("$Operations_...") or a rescue, in a hundred and more systems a day.
# Each docking there read as a station that had moved and changed its name.
_NOBODYS_MARKETS = frozenset({127_000_000, 127_000_256, 127_000_512})
_MISSION_PLACE = '$Operations_'

# The stations that stand on a planet. Of one in orbit EDMC may name the
# planet flown past, and "SurfaceStation" is also the ship a system is claimed with.
_ON_THE_GROUND = frozenset({'CraterOutpost', 'CraterPort', 'OnFootSettlement', 'PlanetaryConstructionDepot'})

_ECONOMY_TOKEN = re.compile(r'^\$economy_(?P<name>[^;]{1,120});$')
_LIVE_GAME_VERSION = re.compile(r'^(?P<major>\d{1,3})\.\d')


class Filtered(Exception):
    """A well-formed message this worker deliberately ignores."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


_KIND = re.compile(r'^https://eddn\.edcd\.io/schemas/(?P<kind>[a-z_]{1,40}/\d{1,2})$', re.ASCII)
_EVENT = re.compile(r'^[A-Za-z]{1,40}$', re.ASCII)


def kind_of(frame: Mapping[str, object]) -> str:
    """What a message is, for counting: "commodity/3", "journal/1 FSDJump". A
    ``Location`` with the ship at a station is counted apart, because it says as
    much of the station as a docking does."""
    schema, message = frame.get('$schemaRef'), frame.get('message')
    match = _KIND.match(schema) if isinstance(schema, str) else None
    if match is None:
        return 'other'
    kind = match.group('kind')
    if kind != 'journal/1':
        return kind
    event = message.get('event') if isinstance(message, dict) else None
    if not isinstance(event, str) or not _EVENT.match(event):
        return 'other'
    if event == 'Location' and message.get('Docked') is True and not is_fleet_carrier(message.get('StationType')):
        event = 'Location at a station'
    return f'{kind} {event}'


def decode_frame(raw: bytes, *, max_bytes: int) -> dict:
    """zlib-decompress and parse one relay frame, bounded to ``max_bytes``.

    Returns a new dict holding only ``$schemaRef``, the allowlisted header and
    ``message``. The original header object is discarded unread beyond the
    allowlist.
    """
    if not isinstance(raw, (bytes, bytearray, memoryview)) or len(raw) > max_bytes:
        raise SightingRejected('oversize')
    inflater = zlib.decompressobj()
    try:
        data = inflater.decompress(bytes(raw), max_bytes + 1)
    except zlib.error as exc:
        raise SightingRejected('decode') from exc
    if len(data) > max_bytes or inflater.unconsumed_tail:
        raise SightingRejected('oversize')
    if not inflater.eof or inflater.unused_data:
        # Truncated (no end marker / checksum) or trailing bytes: corrupt frame.
        raise SightingRejected('decode')
    try:
        frame = json.loads(data)
    except (UnicodeDecodeError, ValueError, RecursionError) as exc:
        raise SightingRejected('decode') from exc
    if not isinstance(frame, dict):
        raise SightingRejected('decode')
    return {
        '$schemaRef': frame.get('$schemaRef'),
        'header': allowlisted_header(frame.get('header')),
        'message': frame.get('message'),
    }


def allowlisted_header(header: object) -> dict[str, object]:
    """Copy only the allowlisted header keys. Never iterates the header."""
    if not isinstance(header, Mapping):
        return {}
    return {key: header.get(key) for key in HEADER_ALLOWLIST}


def is_fleet_carrier(station_type: object) -> bool:
    if not isinstance(station_type, str):
        return False
    folded = re.sub(r'[\s_-]+', '', station_type).casefold()
    return folded in _CARRIER_TYPES


def is_passing_place(message: Mapping[str, object]) -> bool:
    """A ship the game puts up for a while, with a number it uses everywhere."""
    market_id, name = message.get('MarketID'), message.get('StationName')
    return (isinstance(market_id, int) and market_id in _NOBODYS_MARKETS
            or isinstance(name, str) and name.startswith(_MISSION_PLACE))


def is_live_game_version(game_version: object) -> bool:
    """Live (4.x+) journal or CAPI-Live; Legacy (3.x, CAPI-Legacy) is not."""
    if not isinstance(game_version, str):
        return False
    if game_version.startswith('CAPI-Live-'):
        return True
    match = _LIVE_GAME_VERSION.match(game_version)
    return bool(match) and int(match.group('major')) >= 4


def parse_timestamp(value: object) -> datetime:
    if not isinstance(value, str) or not 10 <= len(value) <= 40:
        raise SightingRejected('invalid_timestamp')
    text = value[:-1] + '+00:00' if value.endswith('Z') else value
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError as exc:
        raise SightingRejected('invalid_timestamp') from exc
    if parsed.tzinfo is None:
        raise SightingRejected('invalid_timestamp')
    return parsed.astimezone(UTC)


def message_times(
    header: Mapping[str, object],
    message: Mapping[str, object],
    *,
    received_at: datetime,
    max_event_age: timedelta,
    max_clock_skew: timedelta,
) -> tuple[datetime, datetime]:
    """The game's own time and the gateway's, both inside the window around now."""
    gateway_ts = parse_timestamp(header.get('gatewayTimestamp'))
    event_ts = parse_timestamp(message.get('timestamp'))
    oldest = received_at - max_event_age
    newest = received_at + max_clock_skew
    if (event_ts > gateway_ts + max_clock_skew or event_ts < gateway_ts - max_event_age
            or not oldest <= event_ts <= newest or not oldest <= gateway_ts <= newest):
        raise SightingRejected('invalid_timestamp')
    return event_ts, gateway_ts


def economy_name(token: object) -> object:
    """``$economy_Industrial;`` -> ``Industrial``; anything else unchanged."""
    if isinstance(token, str):
        match = _ECONOMY_TOKEN.match(token)
        if match:
            return match.group('name')
    return token


def _economies(raw: object) -> list[tuple[object, object]]:
    if not isinstance(raw, list) or not all(isinstance(item, dict) for item in raw):
        raise SightingRejected('invalid_economies')
    return [(economy_name(item.get('Name')), item.get('Proportion')) for item in raw]


def _services(raw: object) -> list[object]:
    if not isinstance(raw, list):
        raise SightingRejected('invalid_services')
    return raw


def _can_be_read(read: Callable[[object], object], raw: object) -> bool:
    try:
        read(raw)
    except SightingRejected:
        return False
    return True


def _text_or_none(value: object, limit: int = MAX_TEXT) -> str | None:
    """Text worth keeping beside a docking, or None: never a reason to refuse it."""
    if not isinstance(value, str) or len(value.strip()) > limit:
        return None
    text = value.strip()
    if any(ord(ch) < 32 or 0xD800 <= ord(ch) <= 0xDFFF for ch in text):
        return None
    return text or None


def _distance_or_none(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    # A comparison with NaN is false, so that is None as well.
    return float(value) if 0.0 <= value <= MAX_DISTANCE_LS else None


def normalise_docked(
    frame: Mapping[str, object],
    *,
    received_at: datetime,
    max_event_age: timedelta,
    max_clock_skew: timedelta,
) -> StationSighting:
    """Turn one decoded frame into a sighting, or raise Filtered/SightingRejected."""
    if frame.get('$schemaRef') != JOURNAL_SCHEMA:
        raise Filtered('schema')
    message = frame.get('message')
    if not isinstance(message, dict):
        raise SightingRejected('invalid_message')
    if message.get('event') != DOCKED_EVENT:
        raise Filtered('event')
    header = allowlisted_header(frame.get('header'))

    if is_fleet_carrier(message.get('StationType')):
        raise Filtered('fleet_carrier')
    if is_passing_place(message):
        raise Filtered('passing_place')
    game_version = header.get('gameversion')
    if not is_live_game_version(game_version):
        raise Filtered('legacy')

    event_ts, gateway_ts = message_times(
        header, message, received_at=received_at, max_event_age=max_event_age,
        max_clock_skew=max_clock_skew)

    # A type that is missing or blank is unknown: it could be a carrier's, and
    # must not be recorded as the removal of a known type.
    station_type = message.get('StationType')
    if station_type is None or isinstance(station_type, str) and not station_type.strip():
        raise SightingRejected('incomplete_state')

    # What is missing is unknown, not empty: treating it as empty would record a
    # spurious removal and then a spurious restoration. Present-but-empty lists
    # are real state.
    raw = {'economies': message.get('StationEconomies'), 'services': message.get('StationServices'),
           'landing_pads': message.get('LandingPads')}
    unsaid = [field for field, read in (
        ('economies', lambda value: read_economies(_economies(value))),
        ('services', lambda value: read_services(_services(value))),
        ('landing_pads', read_landing_pads)) if not _can_be_read(read, raw[field])]
    if len(unsaid) == len(SPARE_FIELDS):
        raise SightingRejected('incomplete_state')

    sighting = build_sighting(
        source='eddn',
        market_id=message.get('MarketID'),
        system_id64=message.get('SystemAddress'),
        system_name=_text_or_none(message.get('StarSystem')),
        station_name=message.get('StationName'),
        station_type=message.get('StationType'),
        economies=() if 'economies' in unsaid else _economies(raw['economies']),
        services=() if 'services' in unsaid else _services(raw['services']),
        landing_pads=None if 'landing_pads' in unsaid else raw['landing_pads'],
        distance_ls=_distance_or_none(message.get('DistFromStarLS')),
        source_record_ts=event_ts,
        observed_at=received_at,
        gateway_ts=gateway_ts,
        software_name=_text_or_none(header.get('softwareName')),
        software_version=_text_or_none(header.get('softwareVersion')),
        game_version=_text_or_none(game_version, MAX_TYPE_TEXT),
        game_build=_text_or_none(header.get('gamebuild'), MAX_TYPE_TEXT),
        unsaid=unsaid,
    )
    return replace(sighting, planet=_planet(message), faction=_faction(message),
                   station_state=_text_or_none(message.get('StationState'), MAX_TYPE_TEXT))


def _planet(message: Mapping[str, object]) -> str | None:
    if message.get('StationType') not in _ON_THE_GROUND or message.get('BodyType') != 'Planet':
        return None
    return _text_or_none(message.get('Body'))


def _faction(message: Mapping[str, object]) -> str | None:
    faction = message.get('StationFaction')
    return _text_or_none(faction.get('Name')) if isinstance(faction, Mapping) else None
