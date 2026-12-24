"""Frontier's answer to a fleet carrier request, turned into the line Haul takes
("Carrier link", step 5).

The same step the EDMC plugin makes for EDMC's copy of that answer
(apps/edmc-plugin/EDFinder/edfinder_journal.py, ``fleet_carrier_event``): it is copied
here, not shared, because the plugin runs in EDMC's own Python. What comes out
is a ``CapiFleetCarrier`` line, which ``carrier.snapshot_of`` and
``carrier.set_frontier`` take, so the counting rules are the ones the plugin's
lists already go through.

The field names are those of EDMC's documentation and two published plugins.
No real answer was available when this was written, so the first real list
confirms them; an answer that does not fit gives None and nothing is kept.

The tank (``fuel``) is read apart from the goods, by ``tank_of``, and only for a
member who agreed to it: the first wording named the goods alone.

Nothing in the answer is ever put in a log or an error from here.
"""
from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Optional

CAPI_CARGO = "CapiFleetCarrier"
TANK_T = 1_000
_STAMP = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z\Z")


def _whole_tonnes(value: Any) -> Optional[int]:
    """A quantity as a whole number of tonnes, or None when it is not one.
    Frontier writes a number; a number in text is taken too."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value if value >= 0 else None
    if isinstance(value, float) and value.is_integer() and value >= 0:
        return int(value)
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return None


def list_time(data: Any, now: Optional[datetime] = None) -> str:
    """Frontier's own time for the list when it gives one the site can take (a
    UTC time ending in Z), else now."""
    stamp = data.get("timestamp") if isinstance(data, dict) else None
    if isinstance(stamp, str) and _STAMP.fullmatch(stamp):
        return stamp
    return (now or datetime.now(timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ")


def tank_of(data: Any) -> Optional[int]:
    """The tritium in the carrier's tank, in tonnes (``fuel``, at most 1,000), or
    None when the answer does not say it in a way the site can take."""
    fuel = _whole_tonnes(data.get("fuel")) if isinstance(data, dict) else None
    return fuel if fuel is not None and fuel <= TANK_T else None


def list_event(data: Any, moment: str) -> Optional[dict]:
    """The ``CapiFleetCarrier`` line for what Frontier lists on a carrier, or
    None when the answer is not one (no call sign or no list of goods).

    ``data`` is Frontier's ``/fleetcarrier`` answer: the call sign is in
    ``name.callsign``, and ``cargo`` is a list of stacks, each with the good's
    name (``commodity``) and ``qty``. Stacks of one good are added together,
    so a long-lived carrier's many small stacks stay one line each."""
    try:
        callsign = data["name"]["callsign"]
        stacks = data["cargo"]
    except (KeyError, TypeError):
        return None
    if not isinstance(callsign, str) or not isinstance(stacks, list):
        return None
    totals: dict[str, int] = {}
    for stack in stacks:
        if not isinstance(stack, dict):
            continue
        good, count = stack.get("commodity"), _whole_tonnes(stack.get("qty"))
        if not isinstance(good, str) or not good.strip() or count is None:
            continue
        totals[good.strip()] = totals.get(good.strip(), 0) + count
    return {"timestamp": moment, "event": CAPI_CARGO, "Callsign": callsign,
            "Cargo": [{"Name": good, "Count": count} for good, count in sorted(totals.items())]}
