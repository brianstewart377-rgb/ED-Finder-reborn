"""Where to buy what a build still needs ("Haul — design", part 7; step 6).

For one of a member's builds, and each good still to buy there:

* **Which stations count.** Fixed stations within 50 ly of the build's system,
  or 150 ly when the member asks, that have the good in stock. Fleet
  carriers are not kept at all (the nightly markets leave them out).
* **Pad size.** Only stations whose largest pad is the member's choice or
  bigger. A station whose pads are not known counts only for small pads.
* **Order.** Stations with enough in stock for all that is still to buy of
  the good come first; then the nearest in light years; then the nearest to
  their system's arrival star. The member can put the cheapest first instead
  (still those with enough first).
* **Up to five** stations per good.
* **Age, always shown.** A market not reported for over 30 days is marked
  old, not hidden, unless the member hides old markets.
* **Narrowing, when asked** (as Raven Colonial's market search offers):
  only stations with enough of a good for all that is still to buy of it;
  no surface ports or settlements; no station further than a given number
  of light seconds from its arrival star (a station whose distance is not
  known is then left out); and distances measured from another system the
  member names, such as a hub near a build out past the bubble.
* **Stations.** The view the page leads with, as in Raven Colonial's market
  search: each station near the build that has any of what is still to buy,
  with how many of the goods it has enough of for all that is still to buy
  (its matches), and each good it has with its price and stock. The stations
  with the most matches come first, then the most tonnes covered, then (when
  the member asks for the cheapest first) what those tonnes cost, then the
  nearest. The database keeps the best 60 stations in that order.
* **Fewest stops.** For the whole build: the station that covers the most
  tonnes still to buy, those tonnes taken off, and again, up to five stops,
  then listed nearest first, from where the search looked; the page puts them in
  the order of the shortest way for who flies it
  (``apps/web/src/lib/features/haul/shortest-way.ts``). Adapted from the ``make_plan`` of
  Yokeshi/Elit-Dangerous-colony-sourcing (MIT; see THIRD_PARTY_NOTICES.md),
  which picks by the number of goods a station covers; Haul picks by tonnes,
  as its design says. That is a good answer and mostly the quicker flight, but
  not always the fewest stops there are, so a smaller set is looked for as
  well (``fewer_stops``), with all that the best stations have. One that is
  about as near takes the place of the stops; one that is further away is
  named (``FewerStops``), and the member decides. To give the fewest whatever
  the way would send a member twice as far for each tonne.
* **The flight in from the star.** Of two sets of stops that cover as much in
  as few stops, the one with less flying in is given, unless its goods come
  from further away (``WORTH_SAVING_LS``, ``FURTHER_FOR_IT_LY``). When a long
  flight in could still be avoided, by one stop more or by stations further
  away, the answer says so (``ShorterFlights``) and the member decides. A
  distance that is not known is never taken for a short one.
* **Every good is accounted for.** Picking by tonnes leaves out the goods a
  build needs little of: five stops go to the steel and the titanium, and the
  19 t of something sold at one small port is "not covered". So for each good
  the stops leave uncovered, the answer says where the rest of it can be had
  (``Elsewhere``): the best stations in the searched reach that are not
  already a stop; or, when there is none, the nearest within 150 ly, and then
  within 500 ly, with the same pad and narrowing; or that no station within
  500 ly sells it. No good is left with nothing said about it.

Everything comes from the Pi's own tables: the markets the nightly work keeps
from Spansh's stations file and those players have looked at since, whichever
is newer (``haul/markets.py`` says which), and the inhabited systems' positions
that reach is worked out from (``v3_state.reach_anchor``, refreshed weekly).
Nothing is asked of any other site while the page is served.

A station in a system that is not yet counted as inhabited (a colony whose
population has not been reported, or that is newer than the week's reach) is
not found: the lookup goes through the inhabited systems' positions. The
member's **own** new ports are the exception: the systems they have claimed
are looked in as well (``_REACH``, ``mine``), and ``own_systems`` says which
of the answer's systems those are.

The database keeps, per good, only the best 50 offers in the chosen order, so
a busy area does not send tens of thousands of rows to Python; the fewest
stops are picked from those. The stations are ranked in the database over
every offer in reach, so a station's matches are never undercounted by that
cap, and only the best 60 stations' offers are sent. Both are looked in for a
smaller set of stops: what a station further off has of a common good is only
among its own offers.

All SQL is parameterised.
"""
from __future__ import annotations

from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta, timezone
from typing import Any, Collection, Literal, Mapping, Optional, Sequence

from edfinder_api.haul import builds, claims, colonies, markets

RADII = (50, 150)
# A pad and every bigger one.
PADS = {"S": ("S", "M", "L"), "M": ("M", "L"), "L": ("L",)}
PER_GOOD = 5
# The page tries every order of so many (``MOST_STOPS`` in shortest-way.ts).
STOPS = 5
# How far the site looks for a good the stops leave uncovered and no other
# station in the searched reach sells, in light years, one step at a time.
FURTHER = (150, 500)
# Stations listed for such a good.
PER_ELSEWHERE = 3
# Offers per good the database hands over.
OFFERS_PER_GOOD = 50
# Stations the database hands over for the stations view.
STATION_ROWS = 60
OLD_AFTER = timedelta(days=30)
# The furthest from the arrival star a member can ask for, in light seconds.
MAX_ARRIVAL_LS = 1_000_000
# A longer flight in than this is said to be long, in light seconds. It is one
# of the distances the page can leave stations out by (ARRIVAL_CHOICES in
# haul.ts), so "a long flight in" and "up to 10,000 ls" are the same line; and
# of the times players give for it none is over four minutes.
#
# How long a flight takes is not said anywhere on the page, because the times
# players give do not agree. For 100,000 ls without Supercruise Overcharge:
#   6 min 25 s  the Fuel Rats' table, from a standing start at full throttle;
#               it does not say whether slowing down to arrive is counted
#               (1,000 ls is 1 min, 10,000 ls 2 min 50 s):
#               confluence.fuelrats.com/display/FRKB/Supercruise+Travel+Times
#   8 min       a Python's (10,000 ls is 4 min), and
#   10 min      another player's, both in "Long Distance Supercruise times -
#               Anyone got rough numbers?", thread 151459 of
#               forums.frontier.co.uk
# and "about 15" for 125,000 ls on Steam (steamcommunity.com/app/359320/
# discussions/0/1749023631421274099). With Overcharge we found top speeds, 2,000c
# to 6,500c by ship (steamcommunity.com/sharedfiles/filedetails/?id=3445518261),
# and no flight that somebody had timed.
LONG_FLIGHT_LS = 10_000
# A stop is changed for another station only when that saves this much flying
# in, and the other is at most this much further away: about one jump of a
# loaded freighter. Without the second, a port in the build's own system was
# given up for one 139 ly away, to save 12,000 ls on each of fifteen trips.
WORTH_SAVING_LS = 5_000
FURTHER_FOR_IT_LY = 10
# Only for a flight longer than this are other stops offered that would avoid
# it: for a shorter one, going further or once more costs as much time.
VERY_LONG_FLIGHT_LS = 50_000
# The distances those other stops are looked for within, the shortest first:
# the page can leave stations out by each of them.
NEARER_LIMITS = (LONG_FLIGHT_LS, VERY_LONG_FLIGHT_LS)
# The most ways tried to find fewer stops, so that it is always quick. A build's
# list in a busy place takes a few hundred at most.
WAYS_TRIED = 5_000
# Spansh's names for ports on a body's surface: "Planetary Port", "Planetary
# Outpost", "Settlement", "Odyssey Settlement". A station whose kind is not
# known counts as not on a surface.
SURFACE_WORDS = ("planetary", "settlement")


def on_surface(station_type: Optional[str]) -> bool:
    kind = (station_type or "").lower()
    return any(word in kind for word in SURFACE_WORDS)


@dataclass(frozen=True)
class Offer:
    market_id: int
    station_name: str
    station_type: Optional[str]
    system_id64: int
    distance_ly: float
    distance_to_arrival_ls: Optional[float]
    largest_pad: Optional[str]
    market_updated_at: datetime
    symbol: str
    price: int
    supply: int
    # A player looked since the night's file: the time is to the minute.
    live: bool = False


@dataclass(frozen=True)
class Seller:
    offer: Offer
    # Enough in stock for all that is still to buy of the good.
    enough: bool
    old: bool


@dataclass
class GoodSellers:
    symbol: str
    name: Optional[str]
    to_buy: int
    sellers: list[Seller] = field(default_factory=list)


@dataclass(frozen=True)
class StopGood:
    symbol: str
    name: Optional[str]
    tonnes: int
    # The station has less than was still to buy of this good.
    short: bool


@dataclass
class Stop:
    offer: Offer
    old: bool
    goods: list[StopGood]

    @property
    def tonnes(self) -> int:
        return sum(good.tonnes for good in self.goods)


@dataclass(frozen=True)
class ShorterFlights:
    """Stops that cover as much with no flight in longer than
    ``max_arrival_ls``: one more of them, or as many but further away."""
    max_arrival_ls: int
    stops: int
    # The furthest of them, in light years.
    furthest_ly: float


@dataclass(frozen=True)
class FewerStops:
    """Fewer stations than the stops, that leave no more of any good."""
    # Nearest first.
    stops: list[Stop]
    # Why they are not the stops: they are further away, the flights in from
    # the star are longer, or more of the markets may be out of date.
    but: Literal["further", "flight", "old"]


@dataclass
class Elsewhere:
    """Where the rest of a good can be had, when the stops do not cover it."""
    symbol: str
    name: Optional[str]
    # Tonnes of it the stops leave uncovered.
    tonnes: int
    # The reach its sellers were found in: the one searched, or a wider one
    # from FURTHER. None when no station within the widest sells it.
    within_ly: Optional[int]
    # Up to PER_ELSEWHERE, the best first; ``enough`` is for the tonnes left.
    sellers: list[Seller] = field(default_factory=list)


@dataclass(frozen=True)
class StationGood:
    symbol: str
    name: Optional[str]
    price: int
    supply: int
    # Still to buy of the good for the build.
    to_buy: int

    @property
    def enough(self) -> bool:
        return self.supply >= self.to_buy

    @property
    def tonnes(self) -> int:
        """What the station can supply towards what is still to buy."""
        return min(self.supply, self.to_buy)


@dataclass
class Station:
    offer: Offer
    old: bool
    goods: list[StationGood]

    @property
    def matches(self) -> int:
        """The goods it has enough of for all that is still to buy of them."""
        return sum(1 for good in self.goods if good.enough)

    @property
    def partial(self) -> int:
        return len(self.goods) - self.matches

    @property
    def covered_t(self) -> int:
        return sum(good.tonnes for good in self.goods)

    @property
    def cost(self) -> int:
        """What its covered tonnes cost."""
        return sum(good.price * good.tonnes for good in self.goods)


@dataclass
class Sellers:
    # The build asked about, or None when it was the builds the member counts, together.
    market_id: Optional[int]
    system_name: Optional[str]
    radius_ly: int
    pad: str
    cheapest_first: bool
    hide_old: bool
    only_enough: bool
    no_surface: bool
    max_arrival_ls: Optional[int]
    # The system distances are measured from, when not the build's own.
    near_id64: Optional[int]
    near_name: Optional[str]
    # When the nightly markets were last read whole, or None before the first time.
    markets_as_of: Optional[datetime]
    # False when the build's system is not in the galaxy data, so nothing can be looked up.
    position_known: bool
    goods: list[GoodSellers]
    stops: list[Stop]
    # Tonnes still to buy that the stops do not cover, good by good.
    not_covered: list[StopGood]
    # Up to STATION_ROWS stations, the ones with the most matches first.
    stations: list[Station] = field(default_factory=list)
    system_names: dict[int, str] = field(default_factory=dict)
    # One for each good in ``not_covered``, in the same order: where the rest
    # of it can be had.
    elsewhere: list[Elsewhere] = field(default_factory=list)
    # The system of the build, or of the newest of the builds counted.
    system_id64: Optional[int] = None
    # Where each system of the answer is, for the map: the stations', the
    # build's and the one distances are measured from.
    places: dict[int, tuple[float, float, float]] = field(default_factory=dict)
    # Set when a stop is a very long flight from its star and other stops would avoid it.
    shorter_flights: Optional[ShorterFlights] = None
    # The systems of the answer that the member has claimed: ports there are theirs.
    own_systems: list[int] = field(default_factory=list)
    # Set when fewer stations than the stops would do, for less good a flight.
    fewer_stops: Optional[FewerStops] = None


@dataclass(frozen=True)
class Listed:
    """Goods to look for that are no real build's: what a build that is only
    planned takes, less what the page knows is on the member's carriers."""
    # Tonnes of each good, by the game's own name for it.
    to_buy: Mapping[str, int]
    # The system they are for, which distances are measured from.
    system_id64: Optional[int] = None


class NoSuchBuild(LookupError):
    """The member has no unfinished build at that site."""


def is_old(updated_at: datetime, now: datetime) -> bool:
    return now - updated_at > OLD_AFTER


def ranked(offers: Sequence[Offer], to_buy: int, cheapest_first: bool) -> list[Offer]:
    """A good's offers in the page's order: enough in stock first; then the
    cheapest when asked; then nearest in light years; then nearest to the
    arrival star; then the market's number, so the order never wobbles."""
    def key(offer: Offer) -> tuple:
        return (offer.supply < to_buy, offer.price if cheapest_first else 0, offer.distance_ly,
                offer.distance_to_arrival_ls if offer.distance_to_arrival_ls is not None else float("inf"),
                offer.market_id)
    return sorted(offers, key=key)


def _nearness(offer: Offer) -> tuple:
    arrival = offer.distance_to_arrival_ls if offer.distance_to_arrival_ls is not None else float("inf")
    return (offer.distance_ly, arrival, offer.market_id)


def _biggest_covers(offers: Sequence[Offer], to_buy: Mapping[str, int],
                    names: Mapping[str, Optional[str]], now: datetime) -> tuple[list[Stop], list[StopGood]]:
    """Up to five stations that cover the most tonnes still to buy, picked one
    at a time, then listed nearest first; and what they leave uncovered.

    Adapted from ``make_plan`` in Yokeshi/Elit-Dangerous-colony-sourcing
    (MIT): each round takes the station that covers the most of what is
    still uncovered; on a tie a market read in the last 30 days beats one
    that may be out of date, and then the nearer wins. Yokeshi counts goods; this counts
    tonnes, and takes off what a short station can supply rather than the
    whole good."""
    remaining = {symbol: tonnes for symbol, tonnes in to_buy.items() if tonnes > 0}
    stations: dict[int, Offer] = {}
    stock: dict[int, dict[str, int]] = {}
    for offer in offers:
        if offer.symbol not in remaining:
            continue
        stations.setdefault(offer.market_id, offer)
        stock.setdefault(offer.market_id, {})[offer.symbol] = offer.supply

    # A market not read for a month is kept for last: it only wins a round
    # when it covers more than every fresh one.
    in_turn = sorted(stock, key=lambda found: (is_old(stations[found].market_updated_at, now),
                                               _nearness(stations[found])))
    stops: list[Stop] = []
    while remaining and len(stops) < STOPS:
        best, best_tonnes = None, 0
        for market_id in in_turn:
            if market_id not in stock:
                continue
            tonnes = sum(min(supply, remaining.get(symbol, 0)) for symbol, supply in stock[market_id].items())
            if tonnes > best_tonnes:
                best, best_tonnes = market_id, tonnes
        if best is None:
            break
        goods = []
        for symbol, supply in sorted(stock.pop(best).items()):
            wanted = remaining.get(symbol, 0)
            if wanted <= 0:
                continue
            taken = min(supply, wanted)
            goods.append(StopGood(symbol, names.get(symbol), taken, supply < wanted))
            if taken == wanted:
                del remaining[symbol]
            else:
                remaining[symbol] = wanted - taken
        goods.sort(key=lambda good: (-good.tonnes, good.name or good.symbol))
        offer = stations[best]
        stops.append(Stop(offer, is_old(offer.market_updated_at, now), goods))
    stops.sort(key=lambda stop: _nearness(stop.offer))
    left = [StopGood(symbol, names.get(symbol), tonnes, True) for symbol, tonnes in remaining.items()]
    left.sort(key=lambda good: (-good.tonnes, good.name or good.symbol))
    return stops, left


def flight_in(offer: Offer) -> float:
    """A station's flight in from the star, in light seconds, to compare it
    by. One that is not known counts as just short of long, never as near."""
    return LONG_FLIGHT_LS if offer.distance_to_arrival_ls is None else offer.distance_to_arrival_ls


def _covers_as_much(left: Sequence[StopGood], than: Sequence[StopGood]) -> bool:
    """Whether no good has more of it left uncovered in ``left`` than in ``than``."""
    before = {good.symbol: good.tonnes for good in than}
    return all(good.tonnes <= before.get(good.symbol, 0) for good in left)


def _less_flying(stops: Sequence[Stop], offers: Sequence[Offer], to_buy: Mapping[str, int],
                 now: datetime) -> list[int]:
    """The same stops, by market number, with a stop changed for another
    station, one at a time, where that saves WORTH_SAVING_LS or more of
    flying in, is no more than FURTHER_FOR_IT_LY further away, and still has
    all of each good that only that stop has. A station whose distance is not
    known is never changed to, nor is a market that may be out of date in
    place of one read lately. A stop the others have made needless is dropped."""
    stations: dict[int, Offer] = {}
    stock: dict[int, dict[str, int]] = {}
    for offer in offers:
        if to_buy.get(offer.symbol, 0) > 0:
            stations.setdefault(offer.market_id, offer)
            stock.setdefault(offer.market_id, {})[offer.symbol] = offer.supply
    chosen = [stop.offer.market_id for stop in stops]
    # The furthest each may be, from where it was first: a stop that is changed
    # twice does not go further twice.
    at_most_ly = {stop.offer.market_id: stop.offer.distance_ly + FURTHER_FOR_IT_LY for stop in stops}

    def only_at(market_id: int) -> dict[str, int]:
        """What would be left uncovered without this stop."""
        alone = {}
        for symbol, supply in stock[market_id].items():
            others = sum(stock[other].get(symbol, 0) for other in chosen if other != market_id)
            missing = min(to_buy[symbol] - others, supply)
            if missing > 0:
                alone[symbol] = missing
        return alone

    def changed(market_id: int) -> bool:
        """Change this stop, or drop it, if that is better."""
        needed, before = only_at(market_id), stations[market_id]
        if not needed:
            chosen.remove(market_id)
            return True
        others = [offer for other, offer in stations.items()
                  if other not in chosen and offer.distance_to_arrival_ls is not None
                  and flight_in(before) - flight_in(offer) >= WORTH_SAVING_LS
                  and offer.distance_ly <= at_most_ly[market_id]
                  and not (is_old(offer.market_updated_at, now) and not is_old(before.market_updated_at, now))
                  and all(stock[other].get(symbol, 0) >= tonnes for symbol, tonnes in needed.items())]
        if not others:
            return False
        # Of those, the nearest that has about as short a flight as any.
        shortest = min(flight_in(offer) for offer in others)
        best = min((offer for offer in others if flight_in(offer) - shortest < WORTH_SAVING_LS), key=_nearness)
        chosen[chosen.index(market_id)] = best.market_id
        at_most_ly[best.market_id] = at_most_ly[market_id]
        return True

    # The longest flight first. Each change saves flying in or a stop, so this
    # ends by itself; the limit is there so that it is always quick.
    for _ in range(4 * STOPS):
        longest_first = sorted(chosen, key=lambda found: (-flight_in(stations[found]), found))
        if not any(changed(market_id) for market_id in longest_first):
            break
    return chosen


def fewest_stops(offers: Sequence[Offer], to_buy: Mapping[str, int],
                 names: Mapping[str, Optional[str]], now: datetime) -> tuple[list[Stop], list[StopGood]]:
    """Up to five stations that cover the most tonnes still to buy, listed
    nearest first, and what they leave uncovered. Of the sets found that cover
    as much of every good in no more stops, the one with less flying in."""
    def stops_from(some: Sequence[Offer]) -> tuple[list[Stop], list[StopGood]]:
        stops, left = _biggest_covers(some, to_buy, names, now)
        markets = _less_flying(stops, some, to_buy, now)
        if markets == [stop.offer.market_id for stop in stops]:
            return stops, left
        # The same rule shares the goods out among the stops now chosen.
        return _biggest_covers([offer for offer in some if offer.market_id in markets], to_buy, names, now)

    stops, left = stops_from(offers)
    # Changing one stop at a time cannot find two that take the place of two:
    # so also choose from the stations with no long flight, if any was chosen.
    for limit in NEARER_LIMITS:
        if not any(flight_in(stop.offer) > limit for stop in stops):
            break
        nearer, nearer_left = stops_from(_within(offers, limit))
        if (len(nearer) <= len(stops) and _covers_as_much(nearer_left, left)
                and sum(stop.old for stop in nearer) <= sum(stop.old for stop in stops)
                and _all_flights(stops) - _all_flights(nearer) >= WORTH_SAVING_LS
                and _furthest_ly(nearer) <= _furthest_ly(stops) + FURTHER_FOR_IT_LY
                and _carried_ly(nearer) <= _carried_ly(stops) + FURTHER_FOR_IT_LY):
            return nearer, nearer_left
    return stops, left


def _all_flights(stops: Sequence[Stop]) -> float:
    return sum(flight_in(stop.offer) for stop in stops)


def _furthest_ly(stops: Sequence[Stop]) -> float:
    return max((stop.offer.distance_ly for stop in stops), default=0.0)


def _carried_ly(stops: Sequence[Stop]) -> float:
    """How far a tonne is carried, on average: a big load from far away
    weighs more than a small one, as it is more trips."""
    return sum(stop.offer.distance_ly * stop.tonnes for stop in stops) / max(1, sum(stop.tonnes for stop in stops))


def with_stations(offers: Sequence[Offer], stations: Sequence[Station]) -> list[Offer]:
    """The offers, and with them all that the best stations have. The cap on
    each good leaves out what a station further off has of a common one, and
    the station then looks as if it had none."""
    known = {(offer.market_id, offer.symbol) for offer in offers}
    return [*offers, *(replace(station.offer, symbol=good.symbol, price=good.price, supply=good.supply)
                       for station in stations for good in station.goods
                       if (station.offer.market_id, good.symbol) not in known)]


def fewer_stops(offers: Sequence[Offer], to_buy: Mapping[str, int], names: Mapping[str, Optional[str]],
                stops: Sequence[Stop], left: Sequence[StopGood],
                now: datetime) -> Optional[tuple[list[Stop], list[StopGood]]]:
    """Fewer stations than ``stops`` that leave no more of any good than those
    do: of the smallest sets there are, one that is as good a flight as those
    where there is one, then the one with the fewest markets that may be out of
    date, and then the one a tonne is carried the least far from. None where
    there is none."""
    uncovered = {good.symbol: good.tonnes for good in left}
    wanted = {symbol: tonnes - uncovered.get(symbol, 0) for symbol, tonnes in to_buy.items()
              if tonnes > uncovered.get(symbol, 0)}
    sold: dict[int, list[Offer]] = {}
    stock: dict[int, dict[str, int]] = {}
    for offer in offers:
        sold.setdefault(offer.market_id, []).append(offer)
        if offer.symbol in wanted:
            stock.setdefault(offer.market_id, {})[offer.symbol] = min(offer.supply, wanted[offer.symbol])
    # A station is never needed where as many others that come before it, as
    # there may be stops, have as much of all it has: one of those is free.
    first: list[int] = []
    for market in sorted(stock, key=lambda one: (is_old(sold[one][0].market_updated_at, now), _nearness(sold[one][0]))):
        as_good = sum(all(stock[other].get(symbol, 0) >= tonnes for symbol, tonnes in stock[market].items())
                      for other in first)
        if as_good < len(stops) - 1:
            first.append(market)
    sellers = {symbol: [market for market in first if symbol in stock[market]] for symbol in wanted}
    found: list[tuple[list[Stop], list[StopGood]]] = []
    tried = 0

    def look(chosen: list[int], need: Mapping[str, int], more: int) -> None:
        nonlocal tried
        if not need:
            found.append(_biggest_covers([offer for market in chosen for offer in sold[market]], to_buy, names, now))
            return
        # One of them has to have some of the good that the fewest sell.
        for market in sellers[min(need, key=lambda symbol: len(sellers[symbol]))]:
            if market in chosen:
                continue
            tried += 1
            if tried > WAYS_TRIED:
                return
            rest = {symbol: tonnes - stock[market].get(symbol, 0) for symbol, tonnes in need.items()
                    if tonnes > stock[market].get(symbol, 0)}
            if more > 1 or not rest:
                look([*chosen, market], rest, more - 1)

    for count in range(1, len(stops)):
        look([], wanted, count)
        if found:
            return min(found, key=lambda one: (_less_good(one[0], stops) is not None,
                                               sum(stop.old for stop in one[0]), _carried_ly(one[0])))
    return None


def _less_good(these: Sequence[Stop], those: Sequence[Stop]) -> Optional[Literal["further", "flight", "old"]]:
    """What is worse about these stops than about those: that they are more
    than about a jump further away, that the flights in are longer, or that
    more of the markets may be out of date. None when they are about as good."""
    if (_carried_ly(these) > _carried_ly(those) + FURTHER_FOR_IT_LY
            or _furthest_ly(these) > _furthest_ly(those) + FURTHER_FOR_IT_LY):
        return "further"
    if _all_flights(these) - _all_flights(those) >= WORTH_SAVING_LS:
        return "flight"
    return "old" if sum(stop.old for stop in these) > sum(stop.old for stop in those) else None


def stops_for(offers: Sequence[Offer], stations: Sequence[Station], to_buy: Mapping[str, int],
              names: Mapping[str, Optional[str]],
              now: datetime) -> tuple[list[Stop], list[StopGood], Optional[FewerStops]]:
    """The stops the page gives, what they leave uncovered, and the fewer that
    would do as well but for a longer way. Worked out from the offers and the
    stations already read: the database is asked nothing more."""
    stops, left = fewest_stops(offers, to_buy, names, now)
    fewer = fewer_stops(with_stations(offers, stations), to_buy, names, stops, left, now)
    if fewer is None:
        return stops, left, None
    but = _less_good(fewer[0], stops)
    if but is None:
        return *fewer, None
    return stops, left, FewerStops(fewer[0], but)


def _within(offers: Sequence[Offer], limit: int) -> list[Offer]:
    """The offers the page's "up to so many ls" would leave: a station whose
    distance is not known is left out."""
    return [offer for offer in offers
            if offer.distance_to_arrival_ls is not None and offer.distance_to_arrival_ls <= limit]


def shorter_flights(offers: Sequence[Offer], to_buy: Mapping[str, int], stops: Sequence[Stop],
                    left: Sequence[StopGood], now: datetime) -> Optional[ShorterFlights]:
    """When a stop is a very long flight in: whether other stops, one more at
    most, would do away with it and still cover as much, with the shortest
    limit the page has that does it. Worked out from the offers already read:
    the database is asked nothing more. When a good has more than
    OFFERS_PER_GOOD of them, looking again with the limit has more to choose
    from than this had."""
    if not any(flight_in(stop.offer) > VERY_LONG_FLIGHT_LS for stop in stops):
        return None
    for limit in NEARER_LIMITS:
        nearer, nearer_left = fewest_stops(_within(offers, limit), to_buy, {}, now)
        if len(nearer) <= len(stops) + 1 and _covers_as_much(nearer_left, left):
            return ShorterFlights(limit, len(nearer), _furthest_ly(nearer))
    return None


def elsewhere_in_reach(not_covered: Sequence[StopGood], offers: Sequence[Offer], stops: Sequence[Stop],
                       radius_ly: int, cheapest_first: bool, now: datetime) -> list[Elsewhere]:
    """For each good the stops leave uncovered, the best stations in the
    searched reach that still have some: any that is not a stop, since a stop
    is left with none of a good it did not cover. ``sellers`` is empty, and
    ``within_ly`` None, for a good no such station sells; ``further_afield``
    fills those in."""
    used = {stop.offer.market_id for stop in stops}
    found = []
    for good in not_covered:
        others = [offer for offer in offers if offer.symbol == good.symbol and offer.market_id not in used]
        best = ranked(others, good.tonnes, cheapest_first)[:PER_ELSEWHERE]
        found.append(Elsewhere(
            good.symbol, good.name, good.tonnes, radius_ly if best else None,
            [Seller(offer, offer.supply >= good.tonnes, is_old(offer.market_updated_at, now)) for offer in best]))
    return found


def further_afield(one: Elsewhere, offers: Sequence[Offer], searched_ly: int, within_ly: int,
                   cheapest_first: bool, now: datetime) -> None:
    """Fill in a good no station in the searched reach had left, from the
    offers of a wider reach: only stations beyond the reach already searched
    (the ones inside it are stops with none left)."""
    beyond = [offer for offer in offers if offer.symbol == one.symbol and offer.distance_ly > searched_ly]
    best = ranked(beyond, one.tonnes, cheapest_first)[:PER_ELSEWHERE]
    if best:
        one.within_ly = within_ly
        one.sellers = [Seller(offer, offer.supply >= one.tonnes, is_old(offer.market_updated_at, now))
                       for offer in best]


# The reach: the goods wanted, the point searched from, and the inhabited
# systems within the radius, with those the member has claimed that are not
# counted as inhabited yet. Shared by both queries, with the same parameters.
_REACH = """
WITH wanted AS (
    SELECT c.commodity_id, c.symbol, w.to_buy
      FROM unnest($4::text[], $5::int[]) AS w(symbol, to_buy)
      JOIN v3_vocab.commodity c ON c.symbol = w.symbol
), here AS (
    SELECT $1::float8 AS x, $2::float8 AS y, $3::float8 AS z, $6::float8 AS r
), mine AS (
    SELECT m.system_id64, cube_distance(cube(array[m.x, m.y, m.z]), cube(array[here.x, here.y, here.z])) AS ly
      FROM here, unnest($16::bigint[], $17::float8[], $18::float8[], $19::float8[]) AS m(system_id64, x, y, z)
     WHERE NOT EXISTS (SELECT 1 FROM v3_state.reach_anchor known WHERE known.system_id64 = m.system_id64)
), near AS (
    SELECT a.system_id64, cube_distance(a.position, cube(array[here.x, here.y, here.z])) AS ly
      FROM here, v3_state.reach_anchor a
     WHERE a.position <@ cube(array[here.x - here.r, here.y - here.r, here.z - here.r],
                              array[here.x + here.r, here.y + here.r, here.z + here.r])
       AND cube_distance(a.position, cube(array[here.x, here.y, here.z])) <= here.r
    UNION ALL
    SELECT mine.system_id64, mine.ly FROM here, mine WHERE mine.ly <= here.r
)"""

# Every market in reach that has a wanted good, narrowed as the member asked.
_FILTERED = """
      FROM market
     WHERE (largest_pad = ANY($7::text[]) OR ($10::boolean AND largest_pad IS NULL))
       AND ($8::boolean OR market_updated_at >= now() - interval '30 days')
       AND (NOT $12::boolean OR supply >= to_buy)
       AND (NOT $13::boolean OR NOT (lower(coalesce(station_type, '')) LIKE ANY ($15::text[])))
       AND ($14::float8 IS NULL OR distance_to_arrival_ls <= $14::float8)"""


def _in_reach(live: bool) -> str:
    """What the stations in reach have of the goods, by the reading that counts."""
    return _REACH + markets.sql(live, "near.ly", "wanted.symbol", "wanted.to_buy")


_OFFERS = """, offers AS (
    SELECT market_id, station_name, station_type, system_id64, ly, distance_to_arrival_ls, largest_pad,
           market_updated_at, symbol, buy_price, supply, live,
           row_number() OVER (
               PARTITION BY symbol
               ORDER BY (supply >= to_buy) DESC,
                        CASE WHEN $9::boolean THEN buy_price ELSE 0 END,
                        ly, distance_to_arrival_ls NULLS LAST, market_id) AS place""" + _FILTERED + """
)
SELECT market_id, station_name, station_type, system_id64, ly, distance_to_arrival_ls, largest_pad,
       market_updated_at, symbol, buy_price, supply, live
  FROM offers
 WHERE place <= $11::int
"""

# The best $11 stations over every offer in reach, and their offers. A
# station's matches are the goods it has enough of for all that is still to
# buy; the order is the one ``station_order`` gives.
_STATIONS = """, found AS (
    SELECT market_id, station_name, station_type, system_id64, ly, distance_to_arrival_ls, largest_pad,
           market_updated_at, symbol, buy_price, supply, to_buy, live""" + _FILTERED + """
), best AS (
    SELECT market_id
      FROM found
     GROUP BY market_id
     ORDER BY count(*) FILTER (WHERE supply >= to_buy) DESC,
              sum(least(supply, to_buy)) DESC,
              CASE WHEN $9::boolean THEN sum(buy_price::float8 * least(supply, to_buy)) ELSE 0 END,
              min(market_updated_at) < now() - interval '30 days',
              min(ly), min(distance_to_arrival_ls) NULLS LAST, market_id
     LIMIT $11::int
)
SELECT found.market_id, station_name, station_type, system_id64, ly, distance_to_arrival_ls, largest_pad,
       market_updated_at, symbol, buy_price, supply, to_buy, live
  FROM found
  JOIN best USING (market_id)
"""


def offers_sql(live: bool) -> str:
    """The best $11 offers of each good. ``live``: migration 061 is there."""
    return _in_reach(live) + _OFFERS


def stations_sql(live: bool) -> str:
    return _in_reach(live) + _STATIONS


def station_order(station: Station, cheapest_first: bool) -> tuple:
    """The stations view's order, as the database picks the best stations:
    most matches, then most tonnes covered, then (when asked) what they
    cost, then a market read lately before one that may be out of date, then
    nearest in light years and to the arrival star."""
    offer = station.offer
    return (-station.matches, -station.covered_t, station.cost if cheapest_first else 0, station.old,
            offer.distance_ly,
            offer.distance_to_arrival_ls if offer.distance_to_arrival_ls is not None else float("inf"),
            offer.market_id)


def stations_of(rows: Sequence[Mapping[str, Any]], names: Mapping[str, Optional[str]], now: datetime,
                cheapest_first: bool) -> list[Station]:
    """Stations from the database's rows, each with the goods it sells,
    those it has enough of first and then the most tonnes."""
    found: dict[int, Station] = {}
    for row in rows:
        market_id = int(row["market_id"])
        station = found.get(market_id)
        if station is None:
            offer = Offer(market_id, row["station_name"], row["station_type"], int(row["system_id64"]),
                          float(row["ly"]), None if row["distance_to_arrival_ls"] is None
                          else float(row["distance_to_arrival_ls"]), row["largest_pad"],
                          row["market_updated_at"], "", 0, 0, row["live"])
            station = found[market_id] = Station(offer, is_old(row["market_updated_at"], now), [])
        station.goods.append(StationGood(row["symbol"], names.get(row["symbol"]), int(row["buy_price"]),
                                         int(row["supply"]), int(row["to_buy"])))
    for station in found.values():
        station.goods.sort(key=lambda good: (not good.enough, -good.tonnes, good.name or good.symbol))
    return sorted(found.values(), key=lambda station: station_order(station, cheapest_first))


async def ready(conn: Any) -> bool:
    """Whether the tables the lookup reads exist."""
    return bool(await conn.fetchval(
        "SELECT to_regclass('v3_state.haul_market_station') IS NOT NULL "
        "AND to_regclass('v3_state.haul_market') IS NOT NULL "
        "AND to_regclass('v3_state.haul_market_fill') IS NOT NULL "
        "AND to_regclass('v3_state.reach_anchor') IS NOT NULL"))


async def _wanted(conn: Any, to_buy: Mapping[str, int]) -> builds.Table:
    """A list of goods as a build's table, with nothing delivered or aboard."""
    names = {row["symbol"]: row["display_name"] for row in await conn.fetch(
        "SELECT symbol, display_name FROM v3_vocab.commodity WHERE symbol = ANY($1::text[])", sorted(to_buy))}
    return builds.table([{"symbol": symbol, "required": tonnes, "provided": 0} for symbol, tonnes in to_buy.items()],
                        names, None, None)


async def load(conn: Any, account_id: Any, market_id: Optional[int], galaxy_schema: Optional[str], *,
               radius_ly: int = 50, pad: str = "L", cheapest_first: bool = False,
               hide_old: bool = False, only_enough: bool = False, no_surface: bool = False,
               max_arrival_ls: Optional[int] = None, near_id64: Optional[int] = None,
               counted: Optional[Collection[int]] = None, listed: Optional[Listed] = None,
               now: Optional[datetime] = None) -> Sellers:
    """Where to buy what the build at ``market_id`` still needs: the member's
    own, or one that is shared with them. Raises NoSuchBuild when there is no
    such unfinished build.

    With no ``market_id``: what the builds in ``counted`` (market ids; all of
    the member's open builds when None) still need together, as the Haul page's
    total has it, with the carriers counted once. Distances are
    measured from the system of the newest-read of those builds that has a
    known system, unless ``near_id64`` names another.

    With ``listed``: those goods instead, for the system it names, and none of
    the member's builds is read."""
    if radius_ly not in RADII:
        raise ValueError("radius_ly must be one of %s" % (RADII,))
    if pad not in PADS:
        raise ValueError("pad must be S, M or L")
    if max_arrival_ls is not None and not 0 < max_arrival_ls <= MAX_ARRIVAL_LS:
        raise ValueError("max_arrival_ls must be from 1 to %d" % MAX_ARRIVAL_LS)
    now = now or datetime.now(timezone.utc)
    around = None
    if listed is not None:
        wanted = await _wanted(conn, listed.to_buy)
    elif market_id is None:
        haul = await builds.load(conn, account_id, galaxy_schema, counted)
        wanted = haul.together
        # The one read last, and one the member has back only when it is counted by name.
        around = max((found for found in (*haul.builds, *haul.shared, *haul.finished)
                      if builds.is_counted(found, counted) and found.system_id64 is not None),
                     key=lambda found: (found.standing_at is None, found.read_at), default=None)
    else:
        haul = await builds.load(conn, account_id, galaxy_schema)
        around = next((found for found in (*haul.builds, *haul.shared, *haul.finished)
                       if found.market_id == market_id), None)
        if around is None:
            raise NoSuchBuild(market_id)
        wanted = around.table
    system_id64 = around.system_id64 if around is not None else listed.system_id64 if listed is not None else None
    system_name = around.system_name if around is not None else None
    to_buy = {good.symbol: good.to_buy for good in wanted.goods if good.to_buy > 0}
    names = {good.symbol: good.name for good in wanted.goods}
    markets_as_of = await conn.fetchval(
        "SELECT max(finished_at) FROM v3_state.haul_market_fill WHERE finished_at IS NOT NULL")

    position = None
    centre = near_id64 if near_id64 is not None else system_id64
    if galaxy_schema and centre is not None:
        # The schema name is checked by v3_schema.current_generation_schema.
        position = await conn.fetchrow(
            f"SELECT name, x_ly, y_ly, z_ly FROM {galaxy_schema}.systems WHERE id64 = $1", centre)
    near_name = position["name"] if position is not None and near_id64 is not None else None

    claimed = {int(row["system_id64"]) for row in await claims.rows(conn, account_id)}
    offers: list[Offer] = []
    stations: list[Station] = []
    if position is not None and to_buy:
        symbols = sorted(to_buy)
        # The two queries take the same parameters; only $11 differs.
        asked = (float(position["x_ly"]), float(position["y_ly"]), float(position["z_ly"]),
                 symbols, [to_buy[symbol] for symbol in symbols], float(radius_ly), list(PADS[pad]),
                 not hide_old, cheapest_first, pad == "S")
        # Where the systems they have claimed are: a new port of theirs counts from its first market.
        mine = list((await colonies.places(conn, galaxy_schema, claimed)).values())
        narrowed = (only_enough, no_surface, None if max_arrival_ls is None else float(max_arrival_ls),
                    ["%" + word + "%" for word in SURFACE_WORDS],
                    [place.system_id64 for place in mine], [place.x for place in mine],
                    [place.y for place in mine], [place.z for place in mine])
        live = await markets.ready(conn)
        rows = await conn.fetch(offers_sql(live), *asked, OFFERS_PER_GOOD, *narrowed)
        stations = stations_of(await conn.fetch(stations_sql(live), *asked, STATION_ROWS, *narrowed),
                               names, now, cheapest_first)
        offers = _offers(rows)

    by_good: dict[str, list[Offer]] = {}
    for offer in offers:
        by_good.setdefault(offer.symbol, []).append(offer)
    goods = []
    for good in wanted.goods:
        if good.to_buy <= 0:
            continue
        best = ranked(by_good.get(good.symbol, []), good.to_buy, cheapest_first)[:PER_GOOD]
        goods.append(GoodSellers(good.symbol, good.name, good.to_buy,
                                 [Seller(offer, offer.supply >= good.to_buy, is_old(offer.market_updated_at, now))
                                  for offer in best]))
    stops, not_covered, fewer = (stops_for(offers, stations, to_buy, names, now) if position is not None
                                 else ([], [], None))
    shorter = shorter_flights(offers, to_buy, stops, not_covered, now)

    # Where the rest of each good the stops leave uncovered can be had: in the
    # searched reach if any other station has some, else further out, a step
    # at a time and only for the goods still with nowhere.
    elsewhere = elsewhere_in_reach(not_covered, offers, stops, radius_ly, cheapest_first, now)
    if position is not None:
        for wider in FURTHER:
            nowhere = [one for one in elsewhere if not one.sellers]
            if not nowhere:
                break
            if wider <= radius_ly:
                continue
            # The same narrowing, for these goods and what is left of each. A
            # few more than are listed, as the best may be stops inside the reach.
            rows = await conn.fetch(
                offers_sql(live), asked[0], asked[1], asked[2], [one.symbol for one in nowhere],
                [one.tonnes for one in nowhere], float(wider), *asked[6:], PER_ELSEWHERE + STOPS, *narrowed)
            for one in nowhere:
                further_afield(one, _offers(rows), radius_ly, wider, cheapest_first, now)

    system_names: dict[int, str] = {}
    places: dict[int, tuple[float, float, float]] = {}
    shown = sorted({one for one in (system_id64, near_id64) if one is not None}
                   | {seller.offer.system_id64 for good in goods for seller in good.sellers}
                   | {stop.offer.system_id64 for stop in (*stops, *(fewer.stops if fewer is not None else ()))}
                   | {station.offer.system_id64 for station in stations}
                   | {seller.offer.system_id64 for one in elsewhere for seller in one.sellers})
    if galaxy_schema and shown:
        for row in await conn.fetch(
                f"SELECT id64, name, x_ly, y_ly, z_ly FROM {galaxy_schema}.systems WHERE id64 = ANY($1::bigint[])",
                shown):
            system_names[int(row["id64"])] = row["name"]
            places[int(row["id64"])] = (float(row["x_ly"]), float(row["y_ly"]), float(row["z_ly"]))
    if listed is not None and system_id64 is not None:
        system_name = system_names.get(system_id64)
    return Sellers(market_id, system_name, radius_ly, pad, cheapest_first, hide_old, only_enough,
                   no_surface, max_arrival_ls, near_id64, near_name, markets_as_of,
                   position is not None, goods, stops, not_covered, stations, system_names, elsewhere,
                   system_id64, places, shorter, sorted(claimed.intersection(shown)), fewer)


def _offers(rows: Sequence[Mapping[str, Any]]) -> list[Offer]:
    return [Offer(int(row["market_id"]), row["station_name"], row["station_type"], int(row["system_id64"]),
                  float(row["ly"]), None if row["distance_to_arrival_ls"] is None
                  else float(row["distance_to_arrival_ls"]), row["largest_pad"], row["market_updated_at"],
                  row["symbol"], int(row["buy_price"]), int(row["supply"]), row["live"])
            for row in rows]
