"""Real journal lines about planets, dressed as messages from the live feed.

The lines are in tests/fixtures/eddn_bodies (see its README). The message
rules are the feed's own; the header round each message is made up.
"""
from __future__ import annotations

import json
import zlib
from datetime import UTC, datetime, timedelta
from pathlib import Path

LINES = [json.loads(line) for line in (
    Path(__file__).resolve().parents[1] / 'fixtures/eddn_bodies/eddi-journal-samples.jsonl'
).read_text(encoding='utf-8').splitlines()]

UPLOADER = 'uploader-51c0-must-not-be-kept'
SCHEMA = {
    'Scan': 'journal/1', 'SAASignalsFound': 'journal/1', 'FSSBodySignals': 'fssbodysignals/1',
    'CodexEntry': 'codexentry/1', 'ScanOrganic': 'scanorganic/1',
}
PERSONAL = {'IsNewEntry', 'NewTraitsDiscovered', 'WasLogged'}


def line(event: str, **wanted) -> dict:
    """The one real line of this event whose fields are as wanted."""
    (found,) = [item for item in LINES if item['event'] == event
                and all(item.get(key) == value for key, value in wanted.items())]
    return found


def written_at(journal_line: dict) -> datetime:
    return datetime.fromisoformat(journal_line['timestamp'].replace('Z', '+00:00')).astimezone(UTC)


def _tidy(value):
    if isinstance(value, dict):
        return {k: _tidy(v) for k, v in value.items() if not k.endswith('_Localised')}
    if isinstance(value, list):
        return [_tidy(item) for item in value]
    return value


def message(journal_line: dict, *, at: datetime | None = None, app: str = 'EDDI', **changes) -> dict:
    """The line as an app sends it. ``changes`` are the test's own (``None``
    takes the field away), and so is ``at``, the time it was written."""
    body = {key: value for key, value in _tidy(journal_line).items() if key not in PERSONAL}
    if 'Body' in body:
        body['BodyID'] = body.pop('Body')
    at = at or written_at(journal_line)
    body['timestamp'] = at.strftime('%Y-%m-%dT%H:%M:%SZ')
    for key, value in changes.items():
        body.pop(key, None)
        if value is not None:
            body[key] = value
    return {
        '$schemaRef': 'https://eddn.edcd.io/schemas/' + SCHEMA[body['event']],
        'header': {'uploaderID': UPLOADER, 'softwareName': app, 'softwareVersion': '5.0',
                   'gatewayTimestamp': (at + timedelta(seconds=1)).strftime('%Y-%m-%dT%H:%M:%SZ'),
                   'gameversion': '4.2.2.1', 'gamebuild': 'r1'},
        'message': body,
    }


AIRLESS = line('Scan')


def scan(**changes) -> dict:
    """A scan of a landable planet with a thin atmosphere.

    MADE UP in the fields that matter: no real one is at hand. It is the real
    scan of an airless planet, with an atmosphere put on it. ``WasFootfalled``
    is not in the real line and is there only when a test puts it there.
    """
    fields = {'AtmosphereType': 'SulphurDioxide', 'Atmosphere': 'thin sulfur dioxide atmosphere', **changes}
    return message(AIRLESS, **fields)


def raw(frame: dict) -> bytes:
    return zlib.compress(json.dumps(frame).encode())
