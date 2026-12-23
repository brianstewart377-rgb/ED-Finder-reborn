"""Slots the member leaves empty (``keep_free``): "Work it out for me", "What
could this body have?" and "I want it to sell" build in none of them.

What must hold, on the two real systems of the solver's own tests: at least so
many slots are still free in every layout, also where every free slot is to be
filled; marks that touch nothing a layout uses change nothing; and where only
marked slots are left, that is what is said. Needs no database.
"""
from __future__ import annotations

from collections import Counter

import pytest
from test_plan_propose import HR_W, PRAEA, PROPOSE, a_member, hr_w, real, session  # noqa: F401

from edfinder_api.layout_solver import BadRequest, options_from_json
from edfinder_api.routers import plan_sell as sell_route

BODY, SELL = "/api/v1/plan/body", "/api/v1/plan/sell"
KINDS = ("orbital", "surface")


def free_after(plan: dict, standing: list[dict], new: list[dict]) -> Counter:
    """The free slots by body and kind, once the new builds are there."""
    free = Counter({(body["body_ref"], kind): body[f"{kind}_slots"] or 0 for body in plan["bodies"] for kind in KINDS})
    free.subtract((site["body_ref"], site["slot_kind"]) for site in [*standing, *new]
                  if site.get("status") != "demolished")
    return free


def test_every_layout_leaves_the_marked_slots_empty_also_when_it_fills_the_rest():
    asking, ref = hr_w(), real(HR_W)[1]
    plan = asking["plan"]
    standing = [site for at, site in enumerate(plan["sites"]) if at == 0 or site["status"] != "planned"]
    # One slot on the ground of world 4, which has a market asked for, and all of three other bodies.
    marks = {(ref["4"], "surface"): 1, **{(ref[name], kind): 64 for name in ("1", "15 c", "8 a") for kind in KINDS}}
    kept = [{"body_ref": body, "orbital": marks.get((body, "orbital"), 0), "surface": marks.get((body, "surface"), 0)}
            for body in dict.fromkeys(body for body, _ in marks)]

    async def scenario(client):
        return [(await client.post(PROPOSE, json={**asking, "fill": fill, "keep_free": given})).json()["stops"]
                for fill in (False, True) for given in ([], kept)]

    plain, marked, filled, filled_marked = session(scenario)
    before = free_after(plan, standing, [])
    least = {place: min(count, max(0, before[place])) for place, count in marks.items()}
    assert sum(least.values()) >= 5
    for stops in (marked, filled_marked):
        for stop in stops:
            after = free_after(plan, standing, stop["new_sites"])
            assert all(after[place] >= count for place, count in least.items())
            assert all(target["short_by"] == [] for target in stop["targets"])
    # Without the marks those slots are used, so they are what keeps them free; and no other slot is lost to them.
    assert any(free_after(plan, standing, plain[-1]["new_sites"])[place] < count for place, count in least.items())
    assert len(filled[-1]["new_sites"]) - len(filled_marked[-1]["new_sites"]) == sum(least.values())


def test_a_body_whose_free_slots_are_marked_says_so_and_one_left_is_used():
    asking, ref = real(PRAEA)
    body = ref["11 c"]

    async def scenario(client):
        async def choices(**kept):
            answer = await client.post(BODY, json={
                **asking, "body_ref": body, "keep_free": [{"body_ref": body, **kept}] if kept else []})
            assert answer.status_code == 200, answer.text
            return answer.json()
        return [await choices(), await choices(orbital=64, surface=64), await choices(surface=1), await choices(orbital=1)]

    every, none, no_ground, one_in_orbit = session(scenario)
    assert every["why"] is None and (none["why"], none["choices"]) == ("kept_free", [])
    # Two free slots in orbit there and one on the ground.
    assert max(len(choice["builds"]) for choice in every["choices"]) == 3
    for found, most in ((no_ground, {"orbital": 2, "surface": 0}), (one_in_orbit, {"orbital": 1, "surface": 1})):
        assert found["choices"]
        for choice in found["choices"]:
            used = Counter(build["slot_kind"] for build in choice["builds"])
            assert all(used[kind] <= most[kind] for kind in KINDS)


def test_i_want_it_to_sell_builds_in_none_of_them():
    asking, _ = real(PRAEA)
    plan, port = asking["plan"], "site-15"
    here = next(site["body_ref"] for site in plan["sites"] if site["site_id"] == port)

    async def scenario(client):
        client._transport.app.include_router(sell_route.router)
        return [(await client.post(SELL, json={"plan": plan, "site_id": port, "good": "powergenerators",
                                               "keep_free": kept})).json()
                for kept in ([], [{"body_ref": here, "orbital": 64, "surface": 64}])]

    plain, marked = session(scenario)
    assert "here" in [way["where"] for way in plain["ways"]]
    assert "here" not in [way["where"] for way in marked["ways"]] and marked["cannot_here"] in ("no_room", "not_enough_room")


@pytest.mark.parametrize("given", [{"body_ref": "x", "orbital": 65}, {"body_ref": "x", "surface": -1},
                                   {"orbital": 1}, {"body_ref": "x", "all": True}])
def test_a_mark_is_read_strictly(given):
    asking, _ = real(PRAEA)
    asking["targets"] = [{"body_ref": "x", "first": "Refinery"}]
    assert session(lambda client: client.post(PROPOSE, json={**asking, "keep_free": [given]})).status_code == 422


def test_the_command_reads_marks_too():
    options = options_from_json({"keep_free": [{"body_ref": "3", "surface": 2}]})
    assert options.keep_free == {("3", "orbital"): 0, ("3", "surface"): 2}
    with pytest.raises(BadRequest, match="unknown field"):
        options_from_json({"keep_free": [{"body_ref": "3", "every": True}]})
