"""Where to buy what a build still needs (``GET /api/v1/haul/builds/{id}/sellers``,
routers/haul_sellers.py and edfinder_api/haul/sellers.py). "Haul — design", part 7,
step 6.

Where to buy for the builds the member counts, together
(``GET /api/v1/haul/sellers?counted=``): the same lookup over what the Haul
page's total adds up, from the system of the newest-read counted build that
has a known system.

Where to buy a list of goods, for a build that is only planned
(``GET /api/v1/haul/sellers/goods``): the same lookup, given the goods and
the system by the page.

What must hold: for each good still to buy, only fixed stations within the
chosen reach of the build's system, with the good in stock and a pad at least
the chosen size; those with enough for all of it first, then the nearest (or
the cheapest, when asked), then the nearest to the arrival star; at most five
a good; each market's age shown and markets over 30 days old marked, or left
out when asked. The stations view, as in Raven Colonial's market search: every station in
reach with any of what is still to buy, ranked by how many of the goods it has
enough of for all that is still to buy (its matches), then the tonnes it can
cover, then the nearest, with each of its goods; counted over every offer in
reach, not only the five a good lists. And the fewest stops: up to five stations, each time the one
that covers the most tonnes still uncovered (on a tie, a market read in the
last 30 days before one that may be out of date, then the nearer), listed
nearest first, with what they leave uncovered. Where fewer stations than
those leave no more of anything, they take their place when they are about as
near, and are named when they are not. Then the flight in from the
star: a stop gives way to another station when as much is still covered, the
flight is 5,000 ls shorter or more and the other is not much further away; and
when a stop is over 50,000 ls out and other stops would avoid it, the answer
says so and leaves the choice to the member. The address answers 401
without a sign-in, 404 for a build that is not the member's, and 503 until
the tables exist.

The data is real. The stations and their markets are those in the twelve
real Spansh records (tests/fixtures/ratings_v4_sources), read by the nightly
market code itself; the build is a real EDDI depot list on the real
construction site among them, as on the Haul page's tests; distances are
between the records' own positions. Expected answers are worked out here the
plain way and compared. Station and system names are never printed.
"""
from __future__ import annotations

import asyncio
import copy
import csv
import dataclasses
import json
import math
import os
import zipfile
from datetime import datetime, timedelta, timezone
from itertools import combinations
from pathlib import Path

import pytest

from edfinder_api.haul import sellers
from spansh_delta import commodities, haul_markets
from tests.test_haul_page import database, send, session, the_apis_own_pool  # noqa: F401
from tests.test_plugin_events import (  # noqa: F401
    MINE, SITE_SYSTEM, SPANSH, THEIRS, depot_lists, docked_at, events_database, on_the_site, the_site)

MADE = datetime(2026, 11, 29, 2, 10, tzinfo=timezone.utc)
NOW = datetime.now(timezone.utc)


def records() -> list[dict]:
    with zipfile.ZipFile(SPANSH) as archive:
        return [json.loads(archive.read(name))["system"] for name in archive.namelist() if name.endswith(".json")]


def position(record: dict) -> tuple[float, float, float]:
    coords = record["coords"]
    return float(coords["x"]), float(coords["y"]), float(coords["z"])


def construction() -> frozenset[int]:
    building = commodities.construction_goods()
    with commodities.FILE.open(encoding="utf-8", newline="") as handle:
        return frozenset(int(row["commodity_id"]) for row in csv.DictReader(handle) if row["symbol"] in building)


def symbols() -> dict[int, str]:
    with commodities.FILE.open(encoding="utf-8", newline="") as handle:
        return {int(row["commodity_id"]): row["symbol"] for row in csv.DictReader(handle)}


def offers_near(where: tuple[float, float, float], reach: float, pad: str = "S", *, surface: bool = True,
                arrival: float | None = None) -> list[sellers.Offer]:
    """Every offer within ``reach`` ly of ``where``, read from the real records
    by the nightly market code, for stations with a pad at least ``pad``;
    without surface ports when ``surface`` is false; and only stations known
    to be within ``arrival`` ls of their star when it is given."""
    found, named, wanted = [], symbols(), construction()
    for record in records():
        if not record.get("population"):
            continue
        distance = math.dist(position(record), where)
        if distance > reach:
            continue
        for station in haul_markets.stations_of(record, wanted):
            fits = station.largest_pad in sellers.PADS[pad] or (pad == "S" and station.largest_pad is None)
            if not fits:
                continue
            kind = (station.station_type or "").lower()
            if not surface and ("planetary" in kind or "settlement" in kind):
                continue
            if arrival is not None and (station.distance_ls is None or station.distance_ls > arrival):
                continue
            for commodity_id, price, supply in station.goods:
                found.append(sellers.Offer(station.market_id, station.name, station.station_type,
                                           station.system_id64, distance, station.distance_ls,
                                           station.largest_pad, station.market_updated_at,
                                           named[commodity_id], price, supply))
    return found


def to_buy_of(depot: dict) -> dict[str, int]:
    return {good["Name"][1:-len("_name;")].lower(): good["RequiredAmount"] - good["ProvidedAmount"]
            for good in depot["ResourcesRequired"] if good["RequiredAmount"] > good["ProvidedAmount"]}


def busiest() -> tuple[float, float, float]:
    """The real inhabited system with the most other inhabited ones within
    150 ly: where several stations compete."""
    places = [position(record) for record in records() if record.get("population")]
    return max(places, key=lambda here: sum(1 for there in places if math.dist(here, there) <= 150))


def plain_stops(offers, to_buy, now=NOW):
    """The fewest stops worked out the plain way: each round, every station's
    cover of what is left, the biggest taken; on a tie a market read lately
    beats one that may be out of date, then the nearer wins."""
    left = {symbol: tonnes for symbol, tonnes in to_buy.items() if tonnes > 0}
    stock: dict[int, dict[str, int]] = {}
    where: dict[int, tuple] = {}
    for offer in offers:
        if offer.symbol in left:
            stock.setdefault(offer.market_id, {})[offer.symbol] = offer.supply
            arrival = offer.distance_to_arrival_ls if offer.distance_to_arrival_ls is not None else math.inf
            where[offer.market_id] = (sellers.is_old(offer.market_updated_at, now), offer.distance_ly, arrival,
                                      offer.market_id)
    picked = []
    while left and len(picked) < 5:
        covers = {market: sum(min(supply, left.get(symbol, 0)) for symbol, supply in goods.items())
                  for market, goods in stock.items()}
        if not covers or max(covers.values()) == 0:
            break
        best = min((market for market in covers if covers[market] == max(covers.values())), key=where.get)
        took = {}
        for symbol, supply in stock.pop(best).items():
            if left.get(symbol, 0) > 0:
                took[symbol] = (min(supply, left[symbol]), supply < left[symbol])
                left[symbol] -= took[symbol][0]
                if left[symbol] == 0:
                    del left[symbol]
        picked.append((best, took))
    picked.sort(key=lambda stop: where[stop[0]][1:])
    return picked, left


def plain_stations(offers, to_buy, cheapest=False, now=NOW):
    """The stations view worked out the plain way: each station's goods that
    are still needed, its matches (goods it has enough of) and the tonnes it
    can cover, best first."""
    left = {symbol: tonnes for symbol, tonnes in to_buy.items() if tonnes > 0}
    found: dict[int, dict] = {}
    for offer in offers:
        if offer.symbol not in left:
            continue
        station = found.setdefault(offer.market_id, {"goods": {}, "ly": offer.distance_ly,
                                                     "ls": offer.distance_to_arrival_ls,
                                                     "old": sellers.is_old(offer.market_updated_at, now)})
        station["goods"][offer.symbol] = (offer.price, offer.supply)
    ranked_ = []
    for market, station in found.items():
        matches = sum(1 for symbol, (_, supply) in station["goods"].items() if supply >= left[symbol])
        covered = sum(min(supply, left[symbol]) for symbol, (_, supply) in station["goods"].items())
        cost = sum(price * min(supply, left[symbol]) for symbol, (price, supply) in station["goods"].items())
        arrival = math.inf if station["ls"] is None else station["ls"]
        ranked_.append(((-matches, -covered, cost if cheapest else 0, station["old"], station["ly"], arrival, market),
                        market, matches, covered, station["goods"]))
    ranked_.sort(key=lambda row: row[0])
    return [(market, matches, covered, goods) for _, market, matches, covered, goods in ranked_]



# -- the rules, on real markets ----------------------------------------------------------------


def test_each_good_lists_stations_with_enough_first_then_nearest_or_cheapest():
    offers = offers_near(busiest(), 150)
    assert len({offer.market_id for offer in offers}) >= 5
    to_buy = to_buy_of(depot_lists()[0])
    by_good: dict[str, list] = {}
    for offer in offers:
        by_good.setdefault(offer.symbol, []).append(offer)
    for symbol, tonnes in to_buy.items():
        for cheapest in (False, True):
            order = sellers.ranked(by_good.get(symbol, []), tonnes, cheapest)
            assert sorted(order, key=lambda offer: (
                offer.supply < tonnes, offer.price if cheapest else 0, offer.distance_ly,
                math.inf if offer.distance_to_arrival_ls is None else offer.distance_to_arrival_ls,
                offer.market_id)) == order
            enough = [offer.supply >= tonnes for offer in order]
            assert enough == sorted(enough, reverse=True)


def test_the_fewest_stops_take_the_biggest_cover_each_time_and_list_nearest_first():
    offers = offers_near(busiest(), 150)
    to_buy = to_buy_of(depot_lists()[0])
    stops, not_covered = sellers.fewest_stops(offers, to_buy, {}, NOW)
    picked, left = plain_stops(offers, to_buy)
    assert 2 <= len(stops) <= sellers.STOPS
    assert [stop.offer.market_id for stop in stops] == [market for market, _ in picked]
    for stop, (_, took) in zip(stops, picked, strict=True):
        assert {good.symbol: (good.tonnes, good.short) for good in stop.goods} == took
    assert {good.symbol: good.tonnes for good in not_covered} == left
    # Every tonne still to buy is either at a stop or left uncovered, once.
    assert sum(stop.tonnes for stop in stops) + sum(good.tonnes for good in not_covered) == sum(to_buy.values())
    distances = [stop.offer.distance_ly for stop in stops]
    assert distances == sorted(distances)


def a_tie_between_a_nearer_stale_market_and_a_fresher_one():
    """Two real markets that sell the same good, the nearer one read earlier
    than the other, and the moment at which only the nearer one is more than
    30 days old. One tonne to buy, so that both cover the same: the tie the
    real depot lists never make."""
    offers = offers_near(busiest(), 150)
    by_good: dict[str, list] = {}
    for offer in offers:
        if offer.supply >= 1:
            by_good.setdefault(offer.symbol, []).append(offer)
    for symbol, sold in sorted(by_good.items()):
        near = min(sold, key=lambda offer: (offer.distance_ly, math.inf if offer.distance_to_arrival_ls is None
                                            else offer.distance_to_arrival_ls, offer.market_id))
        later = [offer for offer in sold if offer.market_updated_at > near.market_updated_at]
        if not later:
            continue
        fresher = max(later, key=lambda offer: offer.market_updated_at)
        now = fresher.market_updated_at + sellers.OLD_AFTER - timedelta(minutes=1)
        assert sellers.is_old(near.market_updated_at, now) and not sellers.is_old(fresher.market_updated_at, now)
        fresh = [offer for offer in sold if not sellers.is_old(offer.market_updated_at, now)]
        return offers, symbol, near, min(fresh, key=lambda offer: (
            offer.distance_ly, math.inf if offer.distance_to_arrival_ls is None else offer.distance_to_arrival_ls,
            offer.market_id)), now
    raise AssertionError("no good is sold by a nearer market read earlier than another")


def test_a_market_read_lately_is_chosen_before_one_that_may_be_out_of_date_at_the_same_cover():
    offers, symbol, near, fresh, now = a_tie_between_a_nearer_stale_market_and_a_fresher_one()
    assert near.market_id != fresh.market_id
    stops, not_covered = sellers.fewest_stops(offers, {symbol: 1}, {}, now)
    assert [stop.offer.market_id for stop in stops] == [fresh.market_id] and not_covered == []
    # With nothing out of date, the nearer market wins as before.
    stops, _ = sellers.fewest_stops(offers, {symbol: 1}, {}, near.market_updated_at)
    assert [stop.offer.market_id for stop in stops] == [near.market_id]
    # The plain way agrees, over the whole area.
    picked, left = plain_stops(offers, {symbol: 1}, now)
    assert [market for market, _ in picked] == [fresh.market_id] and left == {}


def test_the_stations_list_puts_a_market_read_lately_before_one_that_may_be_out_of_date_at_the_same_cover():
    offers, symbol, near, fresh, now = a_tie_between_a_nearer_stale_market_and_a_fresher_one()
    rows = [{"market_id": offer.market_id, "station_name": offer.station_name, "station_type": offer.station_type,
             "system_id64": offer.system_id64, "ly": offer.distance_ly,
             "distance_to_arrival_ls": offer.distance_to_arrival_ls, "largest_pad": offer.largest_pad,
             "market_updated_at": offer.market_updated_at, "symbol": offer.symbol, "live": offer.live, "buy_price": offer.price,
             "supply": offer.supply, "to_buy": 1}
            for offer in offers if offer.symbol == symbol and offer.supply >= 1]
    listed = sellers.stations_of(rows, {}, now, False)
    assert listed[0].offer.market_id == fresh.market_id and not listed[0].old
    assert listed.index(next(station for station in listed if station.offer.market_id == near.market_id)) > 0
    plain = plain_stations([offer for offer in offers if offer.symbol == symbol], {symbol: 1}, False, now)
    assert [station.offer.market_id for station in listed] == [market for market, *_ in plain]


# -- the flight in from the star ----------------------------------------------------------------

# A real system with stations near its star and others round a second star 125,000 ls out.
TWO_STARS = 2037701937507
# A real system whose outposts are 12,556 ls and more from its star.
FAR_FROM_ITS_STAR = 164098653


def flights(stops) -> list[int]:
    return [round(stop.offer.distance_to_arrival_ls) for stop in stops]


def covered_by(offers, markets, to_buy) -> dict[str, int]:
    """What the markets have of each good together, up to what is to buy."""
    return {symbol: min(tonnes, sum(offer.supply for offer in offers
                                    if offer.symbol == symbol and offer.market_id in markets))
            for symbol, tonnes in to_buy.items()}


def covered_at(stops, to_buy) -> dict[str, int]:
    return {symbol: sum(good.tonnes for stop in stops for good in stop.goods if good.symbol == symbol)
            for symbol in to_buy}


def test_whatever_is_built_wherever_the_stops_cover_as_much_with_no_more_stops_or_flying_or_distance():
    """Every real inhabited system as the place to build, both real depot lists, both reaches."""
    looked = 0
    for record in records():
        if not record.get("population"):
            continue
        for reach in sellers.RADII:
            offers = offers_near(position(record), reach)
            for depot in depot_lists():
                to_buy = to_buy_of(depot)
                stops, left = sellers.fewest_stops(offers, to_buy, {}, NOW)
                plain, _ = plain_stops(offers, to_buy)
                markets = {market for market, _ in plain}
                known = {offer.market_id: offer for offer in offers}
                before = [known[market] for market in markets]
                covered = covered_at(stops, to_buy)
                assert covered == covered_by(offers, {stop.offer.market_id for stop in stops}, to_buy)
                assert all(covered[symbol] >= tonnes for symbol, tonnes in covered_by(offers, markets, to_buy).items())
                assert {good.symbol: good.tonnes for good in left} == {
                    symbol: to_buy[symbol] - tonnes for symbol, tonnes in covered.items() if to_buy[symbol] > tonnes}
                assert all(stop.goods for stop in stops)
                assert len(stops) <= len(before)
                assert sum(flights(stops)) <= sum(round(offer.distance_to_arrival_ls) for offer in before)
                if stops:
                    assert max(stop.offer.distance_ly for stop in stops) <= max(
                        offer.distance_ly for offer in before) + sellers.FURTHER_FOR_IT_LY
                    looked += 1
    assert looked >= 20


def test_of_two_sets_of_as_many_stops_the_one_with_less_flying_in_is_given():
    offers = offers_near(position(record_of(TWO_STARS)), 150)
    to_buy = {symbol: tonnes for symbol, tonnes in to_buy_of(depot_lists()[0]).items()
              if symbol in ("steel", "fruitandvegetables")}
    assert len(to_buy) == 2
    plain, _ = plain_stops(offers, to_buy, ASKED)
    known = {offer.market_id: offer for offer in offers}
    assert sorted(round(known[market].distance_to_arrival_ls) for market, _ in plain) == [186, 124855]
    stops, left = sellers.fewest_stops(offers, to_buy, {}, ASKED)
    assert left == [] and sorted(flights(stops)) == [186, 1647]


def test_one_stop_is_changed_for_a_station_nearer_the_star_in_the_same_system():
    record = next(one for one in records() if one["id64"] == 1109989017963)
    offers = offers_near(position(record), 50)
    to_buy = {"liquor": 2, "pesticides": 42233, "fruitandvegetables": 134}
    plain, _ = plain_stops(offers, to_buy, ASKED)
    known = {offer.market_id: offer for offer in offers}
    before = sorted(round(known[market].distance_to_arrival_ls) for market, _ in plain)
    stops, left = sellers.fewest_stops(offers, to_buy, {}, ASKED)
    assert before == [4812, 7782, 7784] and sorted(flights(stops)) == [1647, 4812, 7784] and left == []
    assert covered_at(stops, to_buy) == to_buy
    # With the nearer stations' distances not known they are not taken for near ones, and nothing is changed.
    unsaid = [dataclasses.replace(offer, distance_to_arrival_ls=None)
              if offer.distance_to_arrival_ls < 2_800 else offer for offer in offers]
    stops, _ = sellers.fewest_stops(unsaid, to_buy, {}, ASKED)
    assert sorted(flights(stops)) == before


def with_distances_unsaid(offers, markets):
    return [dataclasses.replace(offer, distance_to_arrival_ls=None) if offer.market_id in markets else offer
            for offer in offers]


def test_one_far_stop_gives_way_though_another_cannot_and_never_to_a_station_whose_distance_is_not_known():
    offers = offers_near(position(record_of(TWO_STARS)), 50)
    to_buy = {"liquor": 239, "mineralextractors": 348}
    plain, _ = plain_stops(offers, to_buy, ASKED)
    known = {offer.market_id: offer for offer in offers}
    assert sorted(round(known[market].distance_to_arrival_ls) for market, _ in plain) == [124828, 124855]
    # Only the station 124,855 ls out has the liquor; the other good is sold near the star too.
    stops, left = sellers.fewest_stops(offers, to_buy, {}, ASKED)
    assert sorted(flights(stops)) == [1803, 124855] and left == []
    near = {offer.market_id for offer in offers if offer.distance_to_arrival_ls <= 50_000}
    stops, left = sellers.fewest_stops(with_distances_unsaid(offers, near), to_buy, {}, ASKED)
    assert sorted(flights(stops)) == [124828, 124855] and left == []


def test_a_stop_whose_distance_is_not_known_is_not_taken_for_a_near_one():
    record = next(one for one in records() if one["id64"] == 1109989017963)
    offers = offers_near(position(record), 50)
    to_buy = {"liquor": 2, "pesticides": 42233, "fruitandvegetables": 134}
    plain, _ = plain_stops(offers, to_buy, ASKED)
    unsaid = next(offer.market_id for offer in offers if offer.market_id in {market for market, _ in plain}
                  and round(offer.distance_to_arrival_ls) == 7782)
    # It gives way to a station known to be 1,647 ls from the star.
    stops, _ = sellers.fewest_stops(with_distances_unsaid(offers, {unsaid}), to_buy, {}, ASKED)
    assert unsaid not in {stop.offer.market_id for stop in stops}
    assert sorted(flights(stops)) == [1647, 4812, 7784]


def test_a_stop_the_others_have_made_needless_is_dropped():
    offers = offers_near(position(record_of(TWO_STARS)), 150)
    to_buy = {"basicmedicines": 15481, "foodcartridges": 2832, "structuralregulators": 16606}
    plain, left = plain_stops(offers, to_buy, ASKED)
    assert len(plain) == 3 and left == {}
    stops, not_covered = sellers.fewest_stops(offers, to_buy, {}, ASKED)
    assert len(stops) == 2 and not_covered == [] and covered_at(stops, to_buy) == to_buy


def test_a_port_in_the_builds_own_system_is_not_given_up_for_one_far_away_to_save_a_flight():
    offers = offers_near(position(record_of(FAR_FROM_ITS_STAR)), 150)
    to_buy = to_buy_of(depot_lists()[0])
    stops, left = sellers.fewest_stops(offers, to_buy, {}, NOW)
    # As many stops, as much covered and 12,000 ls less to fly, but 139 ly away.
    others, other_left = sellers.fewest_stops([offer for offer in offers if offer.distance_to_arrival_ls <= 10_000],
                                              to_buy, {}, NOW)
    assert len(others) == len(stops) and other_left == left
    home = next(stop for stop in stops if stop.offer.system_id64 == FAR_FROM_ITS_STAR)
    assert flights([home]) == [12556] and home.tonnes == max(stop.tonnes for stop in stops)
    # Nor is it talked about: that flight is long, not very long.
    assert sellers.shorter_flights(offers, to_buy, stops, left, NOW) is None


def test_a_market_read_lately_is_not_given_up_for_an_old_one_nearer_the_star():
    offers = offers_near(position(record_of(TWO_STARS)), 150)
    to_buy = {"steel": 4302, "fruitandvegetables": 51}
    far = next(offer for offer in offers if offer.symbol == "fruitandvegetables"
               and round(offer.distance_to_arrival_ls) == 124855)
    nearer = {offer.market_id for offer in offers if offer.symbol == "fruitandvegetables"
              and offer.distance_to_arrival_ls <= 10_000 and offer.market_updated_at < far.market_updated_at}
    # Only the far market and older ones nearer the star, on the last day the far one is not old; the steel is
    # from one station that is 186 ls from its star.
    only = [offer for offer in offers if offer.market_id in nearer | {far.market_id}
            or (offer.symbol == "steel" and round(offer.distance_to_arrival_ls) == 186)]
    now = far.market_updated_at + sellers.OLD_AFTER
    stops, _ = sellers.fewest_stops(only, to_buy, {}, now)
    assert far.market_id in {stop.offer.market_id for stop in stops}
    # The day after, both are old, and the flight decides.
    stops, _ = sellers.fewest_stops(only, to_buy, {}, now + timedelta(days=1))
    assert far.market_id not in {stop.offer.market_id for stop in stops}


def the_water():
    """Near Sol, as much water as the smallest of the markets over 50,000 ls from their star has: the nearest
    station with all of it is 124,855 ls out, and two in Sol itself have as much between them."""
    offers = offers_near(position(record_of(SOL)), 150, "L")
    tonnes = min(offer.supply for offer in offers
                 if offer.symbol == "water" and offer.distance_to_arrival_ls > 50_000)
    return offers, {"water": tonnes}


def test_when_one_stop_more_avoids_a_very_long_flight_the_answer_says_so_and_leaves_the_choice():
    offers, to_buy = the_water()
    stops, left = sellers.fewest_stops(offers, to_buy, {}, ASKED)
    assert flights(stops) == [124855] and left == []
    said = sellers.shorter_flights(offers, to_buy, stops, left, ASKED)
    assert (said.max_arrival_ls, said.stops, said.furthest_ly) == (10_000, 2, 0.0)
    # Looking again with that limit gives what was said.
    again, still_left = sellers.fewest_stops([offer for offer in offers if offer.distance_to_arrival_ls <= 10_000],
                                             to_buy, {}, ASKED)
    assert len(again) == 2 and still_left == [] and max(flights(again)) <= 10_000
    assert sellers.shorter_flights(offers, to_buy, again, still_left, ASKED) is None


def test_stations_whose_distance_is_not_known_are_no_way_round_a_long_flight():
    offers, to_buy = the_water()
    unsaid = [dataclasses.replace(offer, distance_to_arrival_ls=None)
              if offer.distance_to_arrival_ls <= 50_000 else offer for offer in offers]
    stops, left = sellers.fewest_stops(unsaid, to_buy, {}, ASKED)
    assert flights(stops) == [124855]
    assert sellers.shorter_flights(unsaid, to_buy, stops, left, ASKED) is None


def test_nothing_is_said_when_avoiding_the_flight_would_leave_goods_uncovered():
    """The journeys' own build near Sol: one market 124,809 ls out has most of its steel and titanium, and
    without it 3,868 t could not be had."""
    offers = offers_near(position(record_of(SOL)), 150, "L")
    to_buy = to_buy_of(depot_lists()[0])
    stops, left = sellers.fewest_stops(offers, to_buy, {}, ASKED)
    assert max(flights(stops)) > sellers.VERY_LONG_FLIGHT_LS and left == []
    _, without = sellers.fewest_stops([offer for offer in offers if offer.distance_to_arrival_ls <= 50_000],
                                      to_buy, {}, ASKED)
    assert without
    assert sellers.shorter_flights(offers, to_buy, stops, left, ASKED) is None


def test_the_distances_it_offers_are_ones_the_page_can_ask_for():
    page = (Path(__file__).resolve().parents[1] / "apps/web/src/lib/features/haul/haul.ts").read_text(encoding="utf-8")
    choices = page.split("export const ARRIVAL_CHOICES", 1)[1].split("];", 1)[0].replace("_", "")
    assert all(str(limit) in choices for limit in sellers.NEARER_LIMITS)
    assert "export const LONG_FLIGHT_LS = 10_000;" in page and sellers.LONG_FLIGHT_LS == 10_000


# -- fewer stops than those ------------------------------------------------------------------------

# The real records have a dozen stations near each other and not hundreds, so the limit on the offers of a
# good is set this low where it is to leave some out.
FEW = 3
# Two goods of the real depot list. The best three near Sol for the titanium are in Sol and for the other
# 84 ly away, and the station there has the titanium too.
BOTH_AT_ONE = {"titanium": 1707, "ceramiccomposites": 216}
# A real system with a dozen stations of its own.
MANY_STATIONS = 1109989017963


def the_best(offers, to_buy, most):
    """The offers of each good that the database hands over: the best ``most`` of them."""
    return [offer for symbol, tonnes in to_buy.items() for offer in sellers.ranked(
        [offer for offer in offers if offer.symbol == symbol], tonnes, False)[:most]]


def station_rows(offers, to_buy) -> list[dict]:
    """The rows the database gives for the stations view."""
    return [{"market_id": offer.market_id, "station_name": offer.station_name,
             "station_type": offer.station_type, "system_id64": offer.system_id64, "ly": offer.distance_ly,
             "distance_to_arrival_ls": offer.distance_to_arrival_ls, "largest_pad": offer.largest_pad,
             "market_updated_at": offer.market_updated_at, "symbol": offer.symbol, "live": offer.live,
             "buy_price": offer.price, "supply": offer.supply, "to_buy": to_buy[offer.symbol]}
            for offer in offers if offer.symbol in to_buy]


def stops_before_and_now(where: int, reach: int, pad: str, to_buy: dict[str, int], most: int = FEW):
    """The stops as they were picked before, from the best offers alone, and what the page gets now."""
    offers = offers_near(position(record_of(where)), reach, pad)
    read = the_best(offers, to_buy, most)
    before = sellers.fewest_stops(read, to_buy, {}, ASKED)
    stations = sellers.stations_of(station_rows(offers, to_buy), {}, ASKED, False)[:sellers.STATION_ROWS]
    return offers, before, sellers.stops_for(read, stations, to_buy, {}, ASKED)


def markets_of(stops) -> set[int]:
    return {stop.offer.market_id for stop in stops}


def test_a_station_further_away_that_has_all_of_it_is_named_and_the_nearer_stops_stay():
    offers, (before, _), (stops, left, fewer) = stops_before_and_now(SOL, 150, "L", BOTH_AT_ONE)
    assert len(before) == 2 and markets_of(stops) == markets_of(before) and left == []
    assert fewer.but == "further"
    [only] = fewer.stops
    assert covered_by(offers, {only.offer.market_id}, BOTH_AT_ONE) == BOTH_AT_ONE

    def carried(those) -> float:
        """How far a tonne is carried."""
        return sum(stop.offer.distance_ly * stop.tonnes for stop in those) / sum(BOTH_AT_ONE.values())
    assert carried(fewer.stops) > carried(stops) + 70


def test_a_station_as_near_that_has_all_of_it_takes_the_place_of_two_stops():
    to_buy = {"foodcartridges": 91, "fruitandvegetables": 51}
    offers, (before, _), (stops, left, fewer) = stops_before_and_now(MANY_STATIONS, 50, "L", to_buy)
    assert len(before) == 2 and len(stops) == 1 and left == [] and fewer is None
    assert covered_by(offers, markets_of(stops), to_buy) == to_buy == covered_at(stops, to_buy)


def test_a_stop_for_what_another_stop_has_too_goes():
    to_buy = to_buy_of(depot_lists()[0])
    offers, (before, before_left), (stops, left, fewer) = stops_before_and_now(MANY_STATIONS, 50, "L", to_buy)
    assert len(before) == 3 and len(stops) == 2 and markets_of(stops) < markets_of(before) and fewer is None
    assert left == before_left


def test_fewer_stops_with_a_long_flight_in_or_an_older_market_are_named_and_not_given():
    to_buy = {"polymers": 2855, "copper": 3138, "water": 8441, "steel": 74062, "ceramiccomposites": 5672,
              "fruitandvegetables": 363}
    _, (before, _), (stops, _, fewer) = stops_before_and_now(SOL, 150, "S", to_buy)
    assert len(before) == len(stops) == 4 and len(fewer.stops) == 3 and fewer.but == "flight"
    assert sum(flights(fewer.stops)) >= sum(flights(stops)) + sellers.WORTH_SAVING_LS
    # Two stations with one of two goods each, and one with both whose market is a month old when theirs are not.
    to_buy = {"foodcartridges": 91, "fruitandvegetables": 51}
    offers = [offer for offer in offers_near(position(record_of(MANY_STATIONS)), 50, "L") if offer.symbol in to_buy]
    goods_at: dict[int, set[str]] = {}
    for offer in offers:
        goods_at.setdefault(offer.market_id, set()).add(offer.symbol)
    both = min((offer for offer in offers if len(goods_at[offer.market_id]) == 2),
               key=lambda offer: offer.market_updated_at)
    now = both.market_updated_at + sellers.OLD_AFTER + timedelta(minutes=1)
    ones = [next(offer for offer in offers if goods_at[offer.market_id] == {symbol}
                 and not sellers.is_old(offer.market_updated_at, now)) for symbol in to_buy]
    # It is known from the stations view alone.
    stations = sellers.stations_of(station_rows([offer for offer in offers if offer.market_id == both.market_id],
                                                to_buy), {}, now, False)
    stops, _, fewer = sellers.stops_for(ones, stations, to_buy, {}, now)
    assert markets_of(stops) == {offer.market_id for offer in ones}
    assert markets_of(fewer.stops) == {both.market_id} and fewer.but == "old"
    # The same a year later, when all of them are.
    stops, _, fewer = sellers.stops_for(ones, stations, to_buy, {}, now + timedelta(days=365))
    assert markets_of(stops) == {both.market_id} and fewer is None


def test_fewer_stops_are_found_where_there_are_any_and_nothing_is_said_where_there_are_none():
    """Every real inhabited system as the place to build and both real depot lists, held to every set of
    stations there is."""
    said = {"none": 0, "given": 0, "named": 0}
    for record in records():
        if not record.get("population"):
            continue
        for depot in depot_lists():
            to_buy = to_buy_of(depot)
            offers, (before, before_left), (stops, left, fewer) = stops_before_and_now(record["id64"], 150, "L", to_buy)
            if not before:
                continue
            covered = {symbol: tonnes - sum(good.tonnes for good in before_left if good.symbol == symbol)
                       for symbol, tonnes in to_buy.items()}
            stock = [{offer.symbol: offer.supply for offer in offers if offer.market_id == market}
                     for market in {offer.market_id for offer in offers}]
            fewest = next((count for count in range(1, len(before)) for some in combinations(stock, count)
                           if all(sum(one.get(symbol, 0) for one in some) >= tonnes
                                  for symbol, tonnes in covered.items() if tonnes)), len(before))
            assert min(len(stops), len(fewer.stops) if fewer else len(stops)) == fewest
            assert sellers._covers_as_much(left, before_left)
            said["named" if fewer else "given" if len(stops) < len(before) else "none"] += 1
    assert said["none"] and said["given"], said


def test_with_nothing_to_buy_there_are_no_stops():
    offers = offers_near(busiest(), 150)
    assert sellers.fewest_stops(offers, {}, {}, NOW) == ([], [])


def test_a_market_over_30_days_old_is_marked_old():
    updated = datetime(2026, 7, 9, 19, 41, tzinfo=timezone.utc)
    assert sellers.is_old(updated, datetime(2026, 8, 9, 19, 42, tzinfo=timezone.utc))
    assert not sellers.is_old(updated, datetime(2026, 8, 8, 19, 41, tzinfo=timezone.utc))


# -- the address, on the test database ----------------------------------------------------------


# -- the answer the web tests and journeys show on the map ---------------------------------------

FIXTURES = Path(__file__).resolve().parents[1] / "apps/web/cypress/fixtures/journeys/haul"
STORY = FIXTURES / "where-to-buy.json"
# When the story's search was made: some of the real markets are fresh then, and some are old.
ASKED = datetime(2026, 9, 20, 12, 0, tzinfo=timezone.utc)


def an_answer(build: dict, wanted: list[tuple[str, str, int]], reach: int, arrival: int | None = None,
              most: int = sellers.OFFERS_PER_GOOD) -> dict:
    """What the site's own code answers for these goods of the build (symbol, name, tonnes to buy), looked
    for around Sol (the "Search near" box): the real stations and places. ``most``: the offers of each good
    that the database would hand over."""
    os.environ.setdefault("CORS_ORIGINS", "https://haul-sellers-test.invalid")
    from edfinder_api.routers.haul_sellers import sellers_said
    to_buy = {symbol: tonnes for symbol, _, tonnes in wanted}
    names = {symbol: name for symbol, name, _ in wanted}
    known = {record["id64"]: record for record in records()}  # read once here: each reading takes a tenth of a second
    sol, site = known[SOL], known[int(build["system_id64"])]
    offers = [offer for offer in offers_near(position(sol), reach, "L", arrival=arrival) if offer.symbol in to_buy]
    goods = []
    for symbol, tonnes in to_buy.items():
        best = sellers.ranked([offer for offer in offers if offer.symbol == symbol], tonnes, False)
        goods.append(sellers.GoodSellers(symbol, names[symbol], tonnes, [
            sellers.Seller(offer, offer.supply >= tonnes, sellers.is_old(offer.market_updated_at, ASKED))
            for offer in best[:sellers.PER_GOOD]]))
    rows = station_rows(offers, to_buy)
    stations = sellers.stations_of(rows, names, ASKED, False)
    stops, left, fewer = sellers.stops_for(the_best(offers, to_buy, most), stations, to_buy, names, ASKED)
    elsewhere = sellers.elsewhere_in_reach(left, offers, stops, reach, False, ASKED)
    for wider in sellers.FURTHER:
        for one in elsewhere:
            if wider > reach and not one.sellers:
                sellers.further_afield(one, offers_near(position(sol), wider, "L"), reach, wider, False, ASKED)
    shown = {SOL, site["id64"]} | {row["system_id64"] for row in rows} | {
        seller.offer.system_id64 for one in elsewhere for seller in one.sellers}
    found = sellers.Sellers(
        build["market_id"], build["system_name"], reach, "L", False, False, False, False, arrival, SOL, "Sol",
        ASKED - timedelta(hours=10), True, goods, stops, left, stations,
        {id64: known[id64]["name"] for id64 in shown}, elsewhere, site["id64"],
        {id64: position(known[id64]) for id64 in shown},
        sellers.shorter_flights(offers, to_buy, stops, left, ASKED), fewer_stops=fewer)
    return sellers_said(found).model_dump(mode="json")


def the_story() -> dict:
    """The answers for the first build of the journeys' haul.json within 50 and within 150 ly, for a load
    of water that one stop more buys without the long flight, before and after leaving that flight out, and for
    two goods, for what is only planned in Sol, that one station further away has both of."""
    build = json.loads((FIXTURES / "haul.json").read_text(encoding="utf-8"))["builds"][0]
    wanted = [(good["symbol"], good["name"], good["to_buy"]) for good in build["needs"]["goods"] if good["to_buy"] > 0]
    water = [("water", "Water", the_water()[1]["water"])]
    both = [(symbol, name, BOTH_AT_ONE[symbol]) for symbol, name in (
        ("titanium", "Titanium"), ("ceramiccomposites", "Ceramic Composites"))]
    return {"within_50": an_answer(build, wanted, 50), "within_150": an_answer(build, wanted, 150),
            "one_stop_more": an_answer(build, water, 150), "one_stop_more_taken": an_answer(build, water, 150, 10_000),
            "one_stop_would_do": an_answer({"market_id": None, "system_name": "Sol", "system_id64": SOL}, both, 150,
                                           most=FEW)}


def test_the_maps_story_is_what_the_site_answers():
    """apps/web's where-to-buy.json is the code's own answer. After a change to the answer, write it again:
    python3 -c "from tests.test_haul_sellers import *; import json; STORY.write_text(json.dumps(the_story(), indent=2) + '\\n')"
    """
    # Compared without printing a name.
    same = json.loads(STORY.read_text(encoding="utf-8")) == the_story()
    assert same


LOADS = FIXTURES / "loads.json"
CARGO = Path(__file__).resolve().parents[1] / "apps/api/src/edfinder_api/cpe/data/cargo.json"
FIRST_PORTS = ("orbital_outpost_commercial", "coriolis_station", "dodecahedron_t3")


def the_loads(kept: dict) -> dict:
    """What Fill a carrier goes by, load by load, for three first ports: the goods each takes by Plan's own
    list, and the stops the site picks for all of it. And whole answers for what the web tests' member still
    has to buy for the Coriolis, and for each load the page made of that: ``kept`` has their goods, as the
    page asks for them, and apps/web's loads.test.ts holds them to what the page makes."""
    build = json.loads((FIXTURES / "haul.json").read_text(encoding="utf-8"))["builds"][0]
    cargo = json.loads(CARGO.read_text(encoding="utf-8"))
    ports = {}
    for port in FIRST_PORTS:
        goods = cargo["facilities"][port]["first_port"]["goods"]
        wanted = [(symbol, cargo["goods"][symbol], tonnes) for symbol, tonnes in goods.items()]
        ports[port] = {f"within_{reach}": an_answer(build, wanted, reach)["stops"] for reach in (50, 150)}

    def again(goods: dict[str, int]) -> dict:
        return {"goods": goods, "answer": an_answer(
            build, [(symbol, cargo["goods"][symbol], tonnes) for symbol, tonnes in goods.items()], 50)}
    return {"first_ports": ports, "still_to_buy": again(kept["still_to_buy"]["goods"]),
            "loads": {name: again(one["goods"]) for name, one in kept["loads"].items()}}


def test_the_loads_story_is_what_the_site_answers():
    """After a change to the answer, write apps/web's loads.json again:
    python3 -c "from tests.test_haul_sellers import *; import json; LOADS.write_text(json.dumps(the_loads(json.loads(LOADS.read_text())), indent=2) + '\\n')"
    """
    kept = json.loads(LOADS.read_text(encoding="utf-8"))
    # Compared without printing a name.
    same = kept == the_loads(kept)
    assert same


def test_every_system_of_the_answer_has_its_place():
    for answer in the_story().values():
        stations = [stop["station"] for stop in answer["stops"]] + [row["station"] for row in answer["stations"]] + [
            seller["station"] for one in answer["goods"] + answer["elsewhere"] for seller in one["sellers"]] + (
            answer["fewer_stops"]["stations"] if answer["fewer_stops"] else [])
        assert stations
        assert {station["system_id64"] for station in stations} | {
            answer["system_id64"], answer["near_id64"]} == set(answer["places"])


@pytest.fixture
def markets(database):
    """The nightly markets kept from the real records, and the inhabited
    systems' positions that reach is worked out from."""
    for table in ("v3_state.haul_market", "v3_state.haul_market_station", "v3_state.haul_market_fill",
                  "v3_state.reach_anchor"):
        database.execute("DELETE FROM %s" % table)
    haul_markets.keep(database, Path("unused"), MADE, progress=False, systems=records())
    for record in records():
        if record.get("population"):
            database.execute("INSERT INTO v3_state.reach_anchor (system_id64, position) "
                             "VALUES (%s, cube(array[%s, %s, %s]::float8[]))", (record["id64"], *position(record)))
    return database


NAMES = ("station_name", "system_name", "site_name", "near_name")


def nameless(found):
    """The answer without any station or system name, so that no assert,
    failing or not, can print one."""
    if isinstance(found, dict):
        return {key: nameless(value) for key, value in found.items() if key not in NAMES}
    if isinstance(found, list):
        return [nameless(value) for value in found]
    return found


def answered(response) -> dict:
    """A 200 answer's body, without names."""
    status = response.status_code
    assert status == 200
    return nameless(response.json())


def sellers_of(answer: dict) -> dict[str, list[int]]:
    return {good["symbol"]: [seller["station"]["market_id"] for seller in good["sellers"]]
            for good in answer["goods"]}


def ask(who="mine", each=({},)):
    """Dock at the real site and read EDDI's first depot list there, then ask
    where to buy, once for each set of options in ``each``."""
    site = the_site()
    first = depot_lists()[0]

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z")])
        answers = []
        for options in each:
            answer = await client.get("/api/v1/haul/builds/%d/sellers" % site["id"], params=options,
                                      headers={"X-Test-Account": who} if who else {})
            answers.append(answer)
        return answers
    return site, first, scenario


def record_of(id64: int) -> dict:
    return next(record for record in records() if record["id64"] == id64)


def expected_sellers(site, depot, pad, reach, *, centre=SITE_SYSTEM, only_enough=False, surface=True,
                     arrival=None) -> dict[str, list[int]]:
    near = offers_near(position(record_of(centre)), reach, pad, surface=surface, arrival=arrival)
    found = {}
    for symbol, tonnes in to_buy_of(depot).items():
        offers = [offer for offer in near if offer.symbol == symbol and (not only_enough or offer.supply >= tonnes)]
        order = sellers.ranked(offers, tonnes, False)
        found[symbol] = [offer.market_id for offer in order[:sellers.PER_GOOD]]
    return found


def test_each_good_shows_the_stations_in_reach_with_the_pad_and_their_age(markets):
    site, first, scenario = ask(each=[{}, {"pad": "M"}, {"reach": 150}])
    large, medium, far = (answered(response) for response in session(markets, scenario))
    assert large["position_known"] and large["markets_as_of"] is not None
    assert (large["radius_ly"], large["pad"], large["cheapest_first"], large["hide_old"]) == (50, "L", False, False)
    large_sellers, medium_sellers, far_sellers = sellers_of(large), sellers_of(medium), sellers_of(far)
    assert large_sellers == expected_sellers(site, first, "L", 50)
    assert medium_sellers == expected_sellers(site, first, "M", 50)
    # No other inhabited system is within 150 ly of this one, so the wider reach finds the same.
    assert far_sellers == large_sellers
    assert any(large_sellers.values())
    pads = {seller["station"]["largest_pad"] for good in medium["goods"] for seller in good["sellers"]}
    assert pads <= {"M", "L"}
    for good in large["goods"]:
        assert good["to_buy"] == to_buy_of(first)[good["symbol"]]
        for seller in good["sellers"]:
            updated = datetime.fromisoformat(seller["station"]["market_updated_at"])
            assert seller["station"]["old"] == (NOW - updated > sellers.OLD_AFTER)
            assert seller["enough"] == (seller["supply"] >= good["to_buy"])
            assert seller["station"]["largest_pad"] == "L"


def test_the_stops_cover_what_they_can_and_say_what_is_left(markets):
    site, first, scenario = ask(each=[{"pad": "M"}])
    answer = answered(session(markets, scenario)[0])
    home = position(next(r for r in records() if r["id64"] == SITE_SYSTEM))
    picked, left = plain_stops(offers_near(home, 50, "M"), to_buy_of(first))
    assert [stop["station"]["market_id"] for stop in answer["stops"]] == [market for market, _ in picked]
    for stop, (_, took) in zip(answer["stops"], picked, strict=True):
        assert {good["symbol"]: (good["tonnes"], good["short"]) for good in stop["goods"]} == took
        assert stop["tonnes"] == sum(tonnes for tonnes, _ in took.values())
    assert {good["symbol"]: good["tonnes"] for good in answer["not_covered"]} == left


def test_each_good_the_stops_leave_out_says_which_other_stations_in_reach_have_it(monkeypatch):
    """Picking by tonnes leaves out the goods a build needs little of. With
    one stop only, the real markets leave several goods that other stations
    in reach sell: each must name them, best first, and never a stop."""
    monkeypatch.setattr(sellers, "STOPS", 1)
    offers = offers_near(busiest(), 150)
    to_buy = to_buy_of(depot_lists()[0])
    stops, not_covered = sellers.fewest_stops(offers, to_buy, {}, NOW)
    found = sellers.elsewhere_in_reach(not_covered, offers, stops, 150, False, NOW)
    used = {stop.offer.market_id for stop in stops}
    assert len(used) == 1 and len(not_covered) >= 3
    assert [(one.symbol, one.tonnes) for one in found] == [(good.symbol, good.tonnes) for good in not_covered]
    for one in found:
        others = [offer for offer in offers if offer.symbol == one.symbol and offer.market_id not in used]
        want = sellers.ranked(others, one.tonnes, False)[:sellers.PER_ELSEWHERE]
        assert [seller.offer.market_id for seller in one.sellers] == [offer.market_id for offer in want]
        assert one.within_ly == (150 if want else None)
        assert all(seller.enough == (seller.offer.supply >= one.tonnes) for seller in one.sellers)
    assert sum(1 for one in found if one.sellers) >= 2


def test_a_stop_that_had_too_little_of_a_good_is_not_named_again_as_somewhere_else_to_get_it(monkeypatch):
    """A stop is left with none of a good it could not cover. The real case:
    far more of one good than its biggest seller has, where that seller is
    also among the three nearest, so it would be named again if stops were
    not left out."""
    monkeypatch.setattr(sellers, "STOPS", 1)
    offers = offers_near(busiest(), 150)
    for symbol in sorted({offer.symbol for offer in offers}):
        selling = [offer for offer in offers if offer.symbol == symbol]
        most = max(selling, key=lambda offer: (offer.supply, -offer.distance_ly, -offer.market_id))
        wanted = most.supply * 1000
        if len(selling) < 3 or most.market_id not in [
                offer.market_id for offer in sellers.ranked(selling, wanted, False)[:sellers.PER_ELSEWHERE]]:
            continue
        stops, not_covered = sellers.fewest_stops(offers, {symbol: wanted}, {}, NOW)
        if [stop.offer.market_id for stop in stops] != [most.market_id]:
            continue
        (one,) = sellers.elsewhere_in_reach(not_covered, offers, stops, 150, False, NOW)
        assert one.tonnes == wanted - most.supply
        named = [seller.offer.market_id for seller in one.sellers]
        assert most.market_id not in named and len(named) >= 2
        assert named == [offer.market_id for offer in sellers.ranked(
            [offer for offer in selling if offer.market_id != most.market_id], one.tonnes, False)
            [:sellers.PER_ELSEWHERE]]
        return
    raise AssertionError("no good's biggest seller is among its three nearest")


def test_a_good_with_nowhere_in_reach_takes_only_stations_beyond_the_reach_already_searched():
    offers = offers_near(busiest(), 150)
    symbol = max({offer.symbol for offer in offers}, key=lambda each: sum(
        1 for offer in offers if offer.symbol == each and offer.distance_ly > 50))
    beyond = [offer for offer in offers if offer.symbol == symbol and offer.distance_ly > 50]
    assert beyond and any(offer.symbol == symbol and offer.distance_ly <= 50 for offer in offers)
    one = sellers.Elsewhere(symbol, None, 10, None)
    sellers.further_afield(one, offers, 50, 150, False, NOW)
    assert one.within_ly == 150 and all(seller.offer.distance_ly > 50 for seller in one.sellers)
    assert [seller.offer.market_id for seller in one.sellers] == [
        offer.market_id for offer in sellers.ranked(beyond, 10, False)[:sellers.PER_ELSEWHERE]]
    # Nothing beyond: it is left as it was, with nowhere.
    none = sellers.Elsewhere(symbol, None, 10, None)
    sellers.further_afield(none, [offer for offer in offers if offer.distance_ly <= 50], 50, 150, False, NOW)
    assert (none.within_ly, none.sellers) == (None, [])


def test_every_good_the_stops_leave_out_is_accounted_for_in_reach_further_out_or_nowhere(markets, monkeypatch):
    """The whole way, at the address: no good is left with nothing said. For
    each one the stops do not cover, the other stations in reach that have
    it; else the nearest within 150 ly, then 500 ly, with the same pad; else
    that none within 500 ly sells it."""
    home = position(record_of(SITE_SYSTEM))
    kinds = set()

    def check(answer, reach, pad, surface):
        assert [(one["symbol"], one["tonnes"]) for one in answer["elsewhere"]] == [
            (good["symbol"], good["tonnes"]) for good in answer["not_covered"]]
        stops = {stop["station"]["market_id"] for stop in answer["stops"]}
        for one in answer["elsewhere"]:
            want_within, want = None, []
            for within in (reach, 150, 500):
                if within < reach or (within == reach and want_within is not None):
                    continue
                offers = offers_near(home, within, pad, surface=surface)
                want = plain_rest_for(offers, one, stops, None if within == reach else reach)
                if want:
                    want_within = within
                    break
            assert (one["within_ly"], [seller["station"]["market_id"] for seller in one["sellers"]]) == (
                want_within, want)
            assert all(seller["enough"] == (seller["supply"] >= one["tonnes"]) for seller in one["sellers"])
            if one["within_ly"] not in (None, reach):
                assert all(seller["station"]["distance_ly"] > reach for seller in one["sellers"])
            kinds.add("nowhere" if want_within is None else "in reach" if want_within == reach else "further")

    asked = [({"pad": "M"}, (50, "M", True)), ({"pad": "M", "reach": "150"}, (150, "M", True)),
             ({"pad": "L", "surface": "hide"}, (50, "L", False))]
    site, first, scenario = ask(each=[options for options, _ in asked])
    for found, (_, how) in zip(session(markets, scenario), asked, strict=True):
        check(answered(found), *how)
    assert {"further", "nowhere"} <= kinds
    # With five stops the real markets leave nothing that another station in
    # reach sells. With one stop they do: the goods a build needs little of.
    monkeypatch.setattr(sellers, "STOPS", 1)
    site, first, scenario = ask(each=[{"pad": "M", "reach": "150"}])
    one_stop = answered(session(markets, scenario)[0])
    assert len(one_stop["stops"]) == 1
    check(one_stop, 150, "M", True)
    # The real markets must show each kind, or the test proves less than it says.
    assert kinds == {"in reach", "further", "nowhere"}, kinds


def plain_rest_for(offers, one, stops, beyond):
    others = [offer for offer in offers if offer.symbol == one["symbol"] and offer.market_id not in stops
              and (beyond is None or offer.distance_ly > beyond)]
    return [offer.market_id for offer in sellers.ranked(others, one["tonnes"], False)[:sellers.PER_ELSEWHERE]]


def test_the_stations_are_ranked_by_matches_then_tonnes_then_nearest(markets):
    # Within 150 ly of Sol there are many stations, so that the order is tested.
    wide = {"near": str(SOL), "reach": 150}
    site, first, scenario = ask(each=[{**wide, "pad": "S"}, {**wide, "pad": "M", "order": "cheapest"}])
    for response, pad, cheapest in zip(session(markets, scenario), ("S", "M"), (False, True), strict=True):
        answer = answered(response)
        home = position(record_of(SOL))
        plain = plain_stations(offers_near(home, 150, pad), to_buy_of(first), cheapest)
        assert len(plain) > 5 and len(plain) == len(answer["stations"])
        assert [row["station"]["market_id"] for row in answer["stations"]] == [market for market, *_ in plain]
        for row, (market, matches, covered, goods) in zip(answer["stations"], plain, strict=True):
            assert (row["matches"], row["covered_t"]) == (matches, covered)
            assert row["partial"] == len(goods) - matches
            assert {good["symbol"]: (good["price"], good["supply"]) for good in row["goods"]} == goods
            wanted = to_buy_of(first)
            for good in row["goods"]:
                assert good["to_buy"] == wanted[good["symbol"]]
                assert good["enough"] == (good["supply"] >= good["to_buy"])
                assert good["tonnes"] == min(good["supply"], good["to_buy"])
            # The goods it has enough of come first, then the most tonnes.
            order = [(not good["enough"], -good["tonnes"]) for good in row["goods"]]
            assert order == sorted(order)
            updated = datetime.fromisoformat(row["station"]["market_updated_at"])
            assert row["station"]["old"] == (NOW - updated > sellers.OLD_AFTER)
        keys = [(-row["matches"], -row["covered_t"]) for row in answer["stations"]]
        assert keys == sorted(keys)


def test_the_stations_follow_the_narrowing_too(markets):
    near = {"near": str(WITH_SETTLEMENTS), "pad": "S", "arrival": 2000}
    site, first, scenario = ask(each=[{**near, "surface": "hide"}, {**near, "enough": "only"}, {"old": "hide"}])
    hidden, only, recent = (answered(response) for response in session(markets, scenario))
    where = position(record_of(WITH_SETTLEMENTS))
    to_buy = to_buy_of(first)
    plain = plain_stations(offers_near(where, 50, "S", surface=False, arrival=2000), to_buy)
    assert [row["station"]["market_id"] for row in hidden["stations"]] == [market for market, *_ in plain]
    assert not any(sellers.on_surface(row["station"]["station_type"]) for row in hidden["stations"])
    # Asked for only the stations with enough, every good a station lists is one it has enough of.
    plain = plain_stations([offer for offer in offers_near(where, 50, "S", arrival=2000)
                            if offer.supply >= to_buy.get(offer.symbol, math.inf)], to_buy)
    assert [row["station"]["market_id"] for row in only["stations"]] == [market for market, *_ in plain]
    assert all(good["enough"] for row in only["stations"] for good in row["goods"])
    assert all(not row["station"]["old"] for row in recent["stations"])


def test_the_stations_are_counted_over_every_offer_not_only_the_five_a_good_lists(markets, monkeypatch):
    """With a good listing one station only, a station's matches are still all
    the goods it has enough of."""
    wide = {"near": str(SOL), "reach": 150, "pad": "S"}
    site, first, scenario = ask(each=[wide])
    before = answered(session(markets, scenario)[0])
    monkeypatch.setattr(sellers, "OFFERS_PER_GOOD", 1)
    site, first, scenario = ask(each=[wide])
    after = answered(session(markets, scenario)[0])
    assert after["stations"] == before["stations"]
    assert all(len(good["sellers"]) <= 1 for good in after["goods"])
    assert len({row["station"]["market_id"] for row in after["stations"]}) > 5


def test_only_the_best_stations_are_kept(markets, monkeypatch):
    wide = {"near": str(SOL), "reach": 150, "pad": "S"}
    site, first, scenario = ask(each=[wide])
    everything = answered(session(markets, scenario)[0])["stations"]
    assert len(everything) > 2
    monkeypatch.setattr(sellers, "STATION_ROWS", 2)
    site, first, scenario = ask(each=[wide])
    kept = answered(session(markets, scenario)[0])["stations"]
    assert kept == everything[:2]


def test_a_station_with_nothing_wanted_is_not_listed(markets):
    site, first, scenario = ask(each=[{"near": str(SOL), "reach": 150, "pad": "S"}])
    answer = answered(session(markets, scenario)[0])
    wanted = set(to_buy_of(first))
    assert all(good["symbol"] in wanted for row in answer["stations"] for good in row["goods"])
    assert all(row["goods"] for row in answer["stations"])


def test_old_markets_can_be_left_out(markets):
    site, first, scenario = ask(each=[{"old": "hide", "pad": "S"}])
    answer = answered(session(markets, scenario)[0])
    assert answer["hide_old"]
    home = position(next(r for r in records() if r["id64"] == SITE_SYSTEM))
    recent = {offer.market_id for offer in offers_near(home, 50, "S") if not sellers.is_old(offer.market_updated_at, NOW)}
    for good in answer["goods"]:
        assert all(seller["station"]["market_id"] in recent for seller in good["sellers"])
    if not recent:
        assert answer["stops"] == [] and sum(g["tonnes"] for g in answer["not_covered"]) == sum(
            to_buy_of(first).values())


def test_cheapest_first_keeps_stations_with_enough_ahead(markets):
    site, first, scenario = ask(each=[{"order": "cheapest", "pad": "S"}])
    answer = answered(session(markets, scenario)[0])
    for good in answer["goods"]:
        enough = [seller["enough"] for seller in good["sellers"]]
        assert enough == sorted(enough, reverse=True)
        for flag in (True, False):
            prices = [seller["price"] for seller in good["sellers"] if seller["enough"] is flag]
            assert prices == sorted(prices)


def test_the_address_answers_only_the_members_own_build(markets):
    _, _, theirs = ask(who="theirs")
    assert [answer.status_code for answer in session(markets, theirs)] == [404]
    _, _, nobody = ask(who=None)
    assert [answer.status_code for answer in session(markets, nobody)] == [401]
    _, _, odd = ask(each=[{"reach": 100}, {"pad": "XL"}])
    assert [answer.status_code for answer in session(markets, odd)] == [422, 422]


def test_an_unknown_site_is_not_found(markets):
    async def scenario(client, key):
        return await client.get("/api/v1/haul/builds/1/sellers", headers={"X-Test-Account": "mine"})
    assert session(markets, scenario).status_code == 404


def test_the_address_answers_503_until_the_tables_exist(markets, monkeypatch):
    async def not_yet(conn):
        return False
    monkeypatch.setattr(sellers, "ready", not_yet)
    _, _, scenario = ask()
    assert [answer.status_code for answer in session(markets, scenario)] == [503]


# -- the builds the member counts, together -----------------------------------------------------


def ask_together(each=({},), who="mine", single=True):
    """Dock at the real site and read EDDI's first depot list there, then another site's list (read
    with no docking seen, so in no known system), then ask where to buy for the counted builds, once
    for each set of options in ``each``; and, last, for the real site's build alone."""
    site = the_site()
    first, second = depot_lists()

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z")])
        other = copy.deepcopy(second)
        other["timestamp"] = "2025-04-11T11:00:00Z"
        await send(client, key, [other])
        headers = {"X-Test-Account": who} if who else {}
        answers = [await client.get("/api/v1/haul/sellers", params=options, headers=headers) for options in each]
        if single:
            answers.append(await client.get("/api/v1/haul/builds/%d/sellers" % site["id"], headers=headers))
        return answers
    return site, first, second, scenario


def test_the_counted_builds_are_searched_together_from_the_newest_build_with_a_known_system(markets):
    site_id, other_id = the_site()["id"], depot_lists()[1]["MarketID"]
    site, first, second, scenario = ask_together(each=[
        {"counted": str(site_id)}, {"counted": "%d,%d" % (site_id, other_id)}, {"counted": ""}, {}])
    one, both, none, everything, alone = (answered(response) for response in session(markets, scenario))
    # One counted build is the build alone, but for saying which build it was.
    assert one.pop("market_id") is None and alone.pop("market_id") == site["id"]
    assert one == alone
    # Both: the two builds' tonnes added up, each good looked up for the sum, from the real site's
    # system (the other build is in no system the site knows).
    summed = dict(to_buy_of(first))
    for symbol, tonnes in to_buy_of(second).items():
        summed[symbol] = summed.get(symbol, 0) + tonnes
    assert {good["symbol"]: good["to_buy"] for good in both["goods"]} == summed
    near = offers_near(position(record_of(SITE_SYSTEM)), 50, "L")
    assert sellers_of(both) == {
        symbol: [offer.market_id for offer in sellers.ranked(
            [offer for offer in near if offer.symbol == symbol], tonnes, False)[:sellers.PER_GOOD]]
        for symbol, tonnes in summed.items()}
    assert both["market_id"] is None and both["position_known"]
    assert any(both["stops"]) and any(both["stations"])
    # Counting none looks up nothing; not saying counts them all.
    assert (none["goods"], none["stops"], none["stations"]) == ([], [], [])
    assert none["market_id"] is None
    assert everything == both


def test_the_search_for_counted_builds_is_the_members_own_and_needs_a_sign_in(markets):
    _, _, _, theirs = ask_together(who="theirs", single=False)
    (answer,) = (answered(response) for response in session(markets, theirs))
    assert (answer["goods"], answer["stops"], answer["stations"]) == ([], [], [])
    assert answer["position_known"] is False
    _, _, _, nobody = ask_together(who=None, single=False)
    assert [response.status_code for response in session(markets, nobody)] == [401]
    _, _, _, odd = ask_together(each=[{"counted": "abc"}, {"counted": "1,,2"}, {"counted": "9" * 5000},
                                      {"reach": 100}, {"pad": "XL"}], single=False)
    assert [response.status_code for response in session(markets, odd)] == [422] * 5


def test_the_search_for_counted_builds_answers_503_until_the_tables_exist(markets, monkeypatch):
    async def not_yet(conn):
        return False
    monkeypatch.setattr(sellers, "ready", not_yet)
    _, _, _, scenario = ask_together(single=False)
    assert [response.status_code for response in session(markets, scenario)] == [503]


# -- a list of goods, for a build that is only planned -------------------------------------------


def goods_text(to_buy: dict[str, int]) -> str:
    return ",".join("%s:%d" % one for one in to_buy.items())


def ask_for_goods(each, who="mine"):
    """Read EDDI's first depot list at the real site, then ask where to buy lists of goods, once for each
    set of options in ``each``; and, last, for the real site's build."""
    site = the_site()
    first = depot_lists()[0]

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z")])
        headers = {"X-Test-Account": who} if who else {}
        return [await client.get("/api/v1/haul/sellers/goods", params=options, headers=headers) for options in each] + [
            await client.get("/api/v1/haul/builds/%d/sellers" % site["id"], headers=headers)]
    return site, first, scenario


def test_a_list_of_goods_is_searched_as_a_build_that_needs_the_same_is(markets):
    wanted = to_buy_of(depot_lists()[0])
    asked = {"goods": goods_text(wanted), "system": str(SITE_SYSTEM)}
    site, first, scenario = ask_for_goods([asked, {**asked, "near": str(SOL), "pad": "S", "reach": 150}])
    listed, near_sol, build = (answered(response) for response in session(markets, scenario))
    # The same goods for the same system: the same answer, but for saying which build it was.
    assert listed.pop("market_id") is None and build.pop("market_id") == site["id"]
    assert any(listed["stops"]) and any(listed["stations"])
    assert listed == build
    # And narrowed in the same way.
    assert near_sol["near_id64"] == str(SOL) and near_sol["system_id64"] == str(SITE_SYSTEM)
    assert sellers_of(near_sol) == expected_sellers(site, first, "S", 150, centre=SOL)


def test_the_address_names_the_fewer_stops_that_the_limit_on_each_good_would_hide(markets, monkeypatch):
    monkeypatch.setattr(sellers, "OFFERS_PER_GOOD", FEW)
    _, _, scenario = ask_for_goods([
        {"goods": goods_text(BOTH_AT_ONE), "system": str(SITE_SYSTEM), "near": str(SOL), "reach": 150},
        {"goods": goods_text(to_buy_of(depot_lists()[0])), "system": str(SITE_SYSTEM), "near": str(MANY_STATIONS)}])
    named, given, _ = (answered(response) for response in session(markets, scenario))
    assert len(named["stops"]) == 2 and named["not_covered"] == []
    assert named["fewer_stops"]["but"] == "further"
    [only] = named["fewer_stops"]["stations"]
    assert only["system_id64"] in named["places"]
    # The stations list has it as well, with enough of both.
    assert only["market_id"] in {row["station"]["market_id"] for row in named["stations"] if row["matches"] == 2}
    # One as near is simply given.
    assert len(given["stops"]) == 2 and given["fewer_stops"] is None


def test_a_list_for_no_known_system_or_of_goods_nobody_knows_finds_nothing(markets):
    _, _, scenario = ask_for_goods([{"goods": "steel:10"}, {"goods": "steel:10", "system": "1"},
                                    {"goods": "nosuchgood:10", "system": str(SITE_SYSTEM)}])
    nowhere, unknown, odd, _ = (answered(response) for response in session(markets, scenario))
    assert not nowhere["position_known"] and not unknown["position_known"]
    assert [good["to_buy"] for good in nowhere["goods"]] == [10] and nowhere["stops"] == []
    assert odd["position_known"] and sellers_of(odd) == {"nosuchgood": []}


def test_a_list_of_goods_needs_a_sign_in_and_is_kept_to_what_a_build_could_ask_for(markets):
    steel = {"goods": "steel:10", "system": str(SITE_SYSTEM)}
    _, _, nobody = ask_for_goods([steel], who=None)
    assert [response.status_code for response in session(markets, nobody)] == [401, 401]
    many = ",".join("good%d:1" % number for number in range(61))
    refused = [{}, {"goods": ""}, {"goods": "steel"}, {"goods": "steel:0"}, {"goods": "steel:-5"},
               {"goods": "steel:100000000"}, {"goods": "Steel:10"}, {"goods": "steel:10,steel:20"}, {"goods": many},
               {**steel, "system": "0"}, {**steel, "system": str(2 ** 63)}, {**steel, "reach": 100},
               {**steel, "pad": "XL"}]
    _, _, scenario = ask_for_goods(refused)
    assert [response.status_code for response in session(markets, scenario)][:-1] == [422] * len(refused)


def test_a_list_of_goods_answers_503_until_the_tables_exist(markets, monkeypatch):
    async def not_yet(conn):
        return False
    monkeypatch.setattr(sellers, "ready", not_yet)
    _, _, scenario = ask_for_goods([{"goods": "steel:10", "system": str(SITE_SYSTEM)}])
    assert [response.status_code for response in session(markets, scenario)] == [503, 503]


# -- narrowing the search, as Raven Colonial's market search offers ------------------------------

SOL = 10477373803
# A real inhabited system whose stations include two settlements selling building goods.
WITH_SETTLEMENTS = 2037701937507


def test_settlements_count_as_on_a_surface():
    assert sellers.on_surface("Settlement") and sellers.on_surface("Odyssey Settlement")
    assert sellers.on_surface("Planetary Port") and sellers.on_surface("Planetary Outpost")
    assert not any(sellers.on_surface(kind) for kind in ("Outpost", "Orbis Starport", "Asteroid base", None))


def test_only_stations_with_enough_when_asked(markets):
    site, first, scenario = ask(each=[{"enough": "only", "pad": "S"}])
    answer = answered(session(markets, scenario)[0])
    assert answer["only_enough"]
    found = sellers_of(answer)
    assert found == expected_sellers(site, first, "S", 50, only_enough=True)
    assert any(found.values())
    assert all(seller["enough"] for good in answer["goods"] for seller in good["sellers"])


def test_distances_from_another_system_when_named(markets):
    site, first, scenario = ask(each=[{"near": str(SOL)}])
    answer = answered(session(markets, scenario)[0])
    assert answer["near_id64"] == str(SOL) and answer["position_known"]
    found = sellers_of(answer)
    assert found == expected_sellers(site, first, "L", 50, centre=SOL)
    assert found != expected_sellers(site, first, "L", 50)
    # Where everything is comes with it, for the map: the build, the system named, and every station's.
    shown = {seller["station"]["system_id64"] for good in answer["goods"] for seller in good["sellers"]}
    assert answer["system_id64"] == str(SITE_SYSTEM)
    assert {str(SITE_SYSTEM), str(SOL)} | shown <= set(answer["places"])
    for id64, place in answer["places"].items():
        assert (place["x"], place["y"], place["z"]) == pytest.approx(position(record_of(int(id64))))


def test_surface_ports_can_be_left_out(markets):
    # Within 2,000 ls of the star, so that the settlements are among the five shown.
    near = {"near": str(WITH_SETTLEMENTS), "pad": "S", "arrival": 2000}
    site, first, scenario = ask(each=[near, {**near, "surface": "hide"}])
    shown, hidden = (answered(response) for response in session(markets, scenario))
    assert not shown["no_surface"] and hidden["no_surface"]
    assert sellers_of(shown) == expected_sellers(site, first, "S", 50, centre=WITH_SETTLEMENTS, arrival=2000)
    assert sellers_of(hidden) == expected_sellers(site, first, "S", 50, centre=WITH_SETTLEMENTS, arrival=2000,
                                                  surface=False)
    kinds = {seller["station"]["station_type"] for good in hidden["goods"] for seller in good["sellers"]}
    assert not any(sellers.on_surface(kind) for kind in kinds)


def test_the_lookup_leaves_out_the_real_settlements_when_asked(markets):
    """The real settlements sell nothing the real depot lists need, so the
    lookup itself is asked for one good they do sell, water purifiers."""
    where = position(record_of(WITH_SETTLEMENTS))

    async def kinds(no_surface):
        pool = await the_apis_own_pool(markets)
        try:
            async with pool.acquire() as conn:
                rows = await conn.fetch(sellers.offers_sql(True), *where, ["waterpurifiers"], [1], 50.0, ["S", "M", "L"],
                                        True, False, True, 50, False, no_surface, None,
                                        ["%" + word + "%" for word in sellers.SURFACE_WORDS],
                                        [], [], [], [])
        finally:
            await pool.close()
        return {row["station_type"] for row in rows}
    shown, hidden = asyncio.run(kinds(False)), asyncio.run(kinds(True))
    assert "Settlement" in shown
    assert not any(sellers.on_surface(kind) for kind in hidden)


def test_stations_far_from_their_star_can_be_left_out(markets):
    site, first, scenario = ask(each=[{"near": str(SOL), "arrival": 1000}])
    answer = answered(session(markets, scenario)[0])
    assert answer["max_arrival_ls"] == 1000
    found = sellers_of(answer)
    assert found == expected_sellers(site, first, "L", 50, centre=SOL, arrival=1000)
    assert found != expected_sellers(site, first, "L", 50, centre=SOL)
    assert all(seller["station"]["distance_to_arrival_ls"] <= 1000
               for good in answer["goods"] for seller in good["sellers"])


def test_odd_narrowing_is_refused(markets):
    _, _, scenario = ask(each=[{"arrival": 0}, {"near": "0"}, {"near": "Sol"}, {"near": str(2 ** 63)},
                               {"enough": "some"}, {"surface": "no"}])
    assert [answer.status_code for answer in session(markets, scenario)] == [422] * 6


def test_an_unknown_system_to_measure_from_finds_nothing(markets):
    _, _, scenario = ask(each=[{"near": "1"}])
    answer = answered(session(markets, scenario)[0])
    assert not answer["position_known"]
    assert all(good["sellers"] == [] for good in answer["goods"]) and answer["stops"] == []


# -- the member's own new port ---------------------------------------------------------------------


@pytest.fixture
def a_new_colony(markets):
    """The build's own system as it is when its port has just opened: its market is in Spansh's file, and
    the week's list of inhabited systems does not have it yet."""
    claims = "DELETE FROM v3_private.haul_system_claim"
    markets.execute(claims)
    markets.execute("DELETE FROM v3_state.reach_anchor WHERE system_id64 = %s", (SITE_SYSTEM,))
    yield markets
    markets.execute(claims)


def claims_it(database, account) -> None:
    database.execute(
        "INSERT INTO v3_private.haul_system_claim (owner_account_id, system_id64, system_name, claimed_at) "
        "VALUES (%s, %s, 'as the game wrote it', now())", (account, SITE_SYSTEM))


def test_a_members_own_new_port_is_found_before_its_system_counts_as_inhabited(a_new_colony):
    site, first, scenario = ask(each=[{}, {"pad": "M"}])
    claims_it(a_new_colony, THEIRS)
    without, _ = (answered(response) for response in session(a_new_colony, scenario))
    # Somebody else's claim is nothing to this member, and is not told.
    assert not any(sellers_of(without).values()) and without["stops"] == without["stations"] == []
    assert without["own_systems"] == []

    claims_it(a_new_colony, MINE)
    large, medium = (answered(response) for response in session(a_new_colony, scenario))
    assert sellers_of(large) == expected_sellers(site, first, "L", 50)
    assert sellers_of(medium) == expected_sellers(site, first, "M", 50)
    assert any(sellers_of(large).values()) and large["stops"] and large["stations"]
    assert large["own_systems"] == [str(SITE_SYSTEM)]


def test_a_claimed_system_already_counted_is_there_once_and_is_marked_too(markets, a_new_colony):
    claims_it(markets, MINE)
    markets.execute("INSERT INTO v3_state.reach_anchor (system_id64, position) VALUES (%s, cube(array[%s, %s, %s]::float8[]))",
                    (SITE_SYSTEM, *position(record_of(SITE_SYSTEM))))
    site, first, scenario = ask()
    answer = answered(session(markets, scenario)[0])
    assert sellers_of(answer) == expected_sellers(site, first, "L", 50)
    assert answer["own_systems"] == [str(SITE_SYSTEM)]


def test_a_claimed_system_out_of_reach_brings_nothing_in(a_new_colony):
    claims_it(a_new_colony, MINE)
    _, _, scenario = ask(each=[{"near": str(SOL)}])
    answer = answered(session(a_new_colony, scenario)[0])
    in_answer = {seller["station"]["system_id64"] for good in answer["goods"] for seller in good["sellers"]}
    assert in_answer and str(SITE_SYSTEM) not in in_answer
