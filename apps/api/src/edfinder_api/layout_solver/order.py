"""The order to build a solved layout in, so that Plan passes every step.

First every step that costs no points (they earn the T2 points the others
spend), ports that will lead before anything else. Then the facilities that
spend, each after what it needs. Then the big ports, in the order the model
paid for them: their cost depends on it. This is the order the model's
points rows assume.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence

from edfinder_api.cpe.catalogue import planner_facilities, prerequisites_for

from .engine import is_big_port
from .model import Build
from .problem import Disagreement

_ROLE_ORDER = {"port": 0, "facility": 1, "nested_port": 2}


def build_order(chosen: Sequence[Build], big_ports: Sequence[Build],
                available: Collection[str]) -> list[Build]:
    """``chosen``: every new site. ``big_ports``: the big ports among them,
    in the order they are paid for. ``available``: the facilities the kept
    sites already give, for prerequisites."""
    catalogue = planner_facilities()

    def spends(build: Build) -> bool:
        template = catalogue[build.facility_id]
        return bool(template.yellow_cp_cost or template.green_cp_cost)

    # A stable sort: within each group the model's own steady order stays.
    waiting = sorted((build for build in chosen if not is_big_port(build.facility_id)),
                     key=lambda build: (spends(build), _ROLE_ORDER[build.role]))
    have = set(available)
    ordered: list[Build] = []
    while waiting:
        ready = next((build for build in waiting
                      if all(group & have for group in prerequisites_for(build.facility_id))), None)
        if ready is None:
            raise Disagreement(
                "No order builds every step after what it needs: "
                + ", ".join(sorted({build.facility_id for build in waiting})) + ".")
        waiting.remove(ready)
        ordered.append(ready)
        have.add(ready.facility_id)
    return ordered + list(big_ports)
