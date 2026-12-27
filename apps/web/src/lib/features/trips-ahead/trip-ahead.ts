// A planned trip, in numbers and words: the systems of it that the galaxy data
// places, put in a good order, and what is sent to EDMC. No page here.
import {
  TRIP_STOPS_MAX,
  type MyRoute,
  type RouteStop,
  type TripAhead,
  type TripAheadStop,
} from '$lib/api/client';
import type { Point } from '$lib/features/exobiology/good-order';
import { sameStops } from '$lib/features/route/my-route.svelte';
import type { Places } from '$lib/galaxy-map/numbered-stops';
import { figure, LANGUAGE } from '$lib/words/figures';
import { tripOrder, wholeWay, type Way } from './trip-order';

/** Where nothing is known of the ship, the distance alone decides. */
const ANY_RANGE = Infinity;
/** The most letters of a stop's words that the site keeps. */
export const WORDS_MAX = 200;

/** Words for a stop: on one line, with nothing in them that is not a letter or a
 *  sign, and cut to what a stop can hold. */
export function wordsForAStop(text: string): string {
  const line = text
    .split(/[\r\n]+/u)
    .map((part) => part.replace(/[\p{Cc}\s]+/gu, ' ').trim())
    .filter(Boolean)
    .join(' · ');
  const letters = [...line];
  return letters.length > WORDS_MAX
    ? `${letters
        .slice(0, WORDS_MAX - 1)
        .join('')
        .trimEnd()}…`
    : line;
}

const dayAndMonth = new Intl.DateTimeFormat(LANGUAGE, {
  day: 'numeric',
  month: 'long',
});

/** What a new one is called until the member says otherwise: "Trip of 27
 *  December", or "Exobiology, 27 December" from a page that knows what it is
 *  for; and the second of a day "Trip of 27 December (2)". */
export function byTheDay(
  trips: readonly Pick<TripAhead, 'name'>[],
  called?: string,
  now = new Date(),
): string {
  const taken = new Set(trips.map((one) => one.name));
  const day = dayAndMonth.format(now);
  const first = called ? `${called}, ${day}` : `Trip of ${day}`;
  let name = first;
  for (let n = 2; taken.has(name); n += 1) name = `${first} (${n})`;
  return name;
}

/** The one that systems are added to: the one changed last that is not flown. */
export const current = (trips: readonly TripAhead[]): TripAhead | null =>
  trips.find((one) => !one.flown) ?? null;

export type Order = Readonly<{
  stops: TripAheadStop[];
  before: Way;
  after: Way;
  /** False: nothing better was found, and `stops` are as they were. */
  better: boolean;
}>;

/** The stops from `from` on in a good order. Those before it are behind the
 *  member. One whose place nobody knows goes to the end. */
export function inGoodOrder(
  stops: readonly TripAheadStop[],
  {
    places,
    start,
    rangeLy,
    endsThere,
    from = 0,
  }: {
    places: Places;
    start: Point | null;
    rangeLy: number | null;
    endsThere: boolean;
    from?: number;
  },
): Order {
  const range = rangeLy ?? ANY_RANGE;
  const behind = stops.slice(0, from);
  const ahead = stops.slice(from);
  const end = endsThere ? ahead.at(-1) : undefined;
  const placed = ahead.filter((one) => places[one.system_id64]);
  const lost = ahead.filter((one) => !places[one.system_id64] && one !== end);
  const lostEnd = end && !places[end.system_id64] ? [end] : [];
  const at = (list: readonly TripAheadStop[]) =>
    list.map((one) => places[one.system_id64]);
  const order = tripOrder(
    start,
    at(placed),
    range,
    endsThere && !lostEnd.length,
  ).map((one) => placed[one]);
  const before = wholeWay(start, at(placed), range);
  const after = wholeWay(start, at(order), range);
  const better =
    after.jumps < before.jumps ||
    (after.jumps === before.jumps && after.ly < before.ly - 0.05);
  if (!better) return { stops: [...stops], before, after: before, better };
  const last = end && !lostEnd.length ? order.slice(-1) : [];
  return {
    stops: [
      ...behind,
      ...order.slice(0, order.length - last.length),
      ...lost,
      ...last,
      ...lostEnd,
    ],
    before,
    after,
    better,
  };
}

/** "28 jumps", or the distance where the ship's range is not known. */
export const wayInWords = (way: Way, rangeLy: number | null): string =>
  rangeLy === null
    ? `${figure(way.ly, 0)} ly`
    : `${figure(way.jumps)} ${way.jumps === 1 ? 'jump' : 'jumps'}`;

/** What came of pressing "Put in a good order". */
export function orderInWords(order: Order, rangeLy: number | null): string {
  if (!order.better) return 'It is in a good order already.';
  const [now, was] = [order.after, order.before];
  // As many jumps, but a shorter way.
  return rangeLy === null || now.jumps === was.jumps
    ? `${wayInWords(now, null)} instead of ${figure(was.ly, 0)}.`
    : `${wayInWords(now, rangeLy)} instead of ${figure(was.jumps)}.`;
}

/** The trip ending where something is sold. Where that was a stop of it already,
 *  what else there is to do there stays with it. */
export function endingAt(
  stops: readonly TripAheadStop[],
  { system_id64, system, words }: RouteStop,
): TripAheadStop[] {
  const was = stops.find((one) => one.system_id64 === system_id64)?.words ?? '';
  const else_ = was.split(' · ').filter((part) => !part.startsWith('Sell '));
  const line = wordsForAStop([...else_, words].filter(Boolean).join('\n'));
  return [
    ...stops.filter((one) => one.system_id64 !== system_id64),
    { system_id64, system, ...(line ? { words: line } : {}) },
  ];
}

/** One stop in another place; the others close up. */
export function movedTo<T>(list: readonly T[], from: number, to: number): T[] {
  const rest = list.filter((_, at) => at !== from);
  return [
    ...rest.slice(0, to),
    ...list.slice(from, from + 1),
    ...rest.slice(to),
  ];
}

/** The trip's stops as they are sent to EDMC. */
export const toRoute = (stops: readonly TripAheadStop[]): RouteStop[] =>
  stops.map(({ system_id64, system, words }) => ({
    system_id64,
    system,
    ...(words ? { words } : {}),
  }));

type Planned = Pick<TripAhead, 'trip_id' | 'stops'>;
type Named = Pick<TripAheadStop, 'system_id64' | 'words'>;

const idsOf = (stops: readonly Named[]) =>
  new Set(stops.map((one) => one.system_id64));

/** How many of a trip's stops from its first on are among these systems. */
export function begun(
  stops: readonly TripAheadStop[],
  behind: ReadonlySet<string>,
): number {
  const next = stops.findIndex((one) => !behind.has(one.system_id64));
  return next < 0 ? stops.length : next;
}

/** How many of this trip's stops are behind the member: those from its first on
 *  that EDMC has behind it, also when the rest was changed since. */
export const doneOf = (
  route: MyRoute | null,
  stops: readonly TripAheadStop[],
): number =>
  route?.kind === 'trip'
    ? begun(stops, idsOf(route.stops.slice(0, route.done)))
    : 0;

/** Which planned trip a list in EDMC is, by the site's own rule
 *  (trip_aside.planned): the one with the most in common, if all of it is in the
 *  list, or more than half of either. Of two, the one that ends last. */
function tripOf(route: MyRoute, trips: readonly Planned[]): Planned | null {
  const place = new Map(route.stops.map((one, at) => [one.system_id64, at]));
  let best: Planned | null = null;
  let [most, ends] = [0, -1];
  for (const trip of trips) {
    const shared = trip.stops.flatMap(
      (one) => place.get(one.system_id64) ?? [],
    );
    const last = Math.max(-1, ...shared);
    if (shared.length < most || (shared.length === most && last <= ends))
      continue;
    if (
      shared.length === trip.stops.length ||
      2 * shared.length > Math.max(place.size, trip.stops.length)
    )
      [best, most, ends] = [trip, shared.length, last];
  }
  return best;
}

/** Whether a list in EDMC is this one of the member's trips, also when it was
 *  changed since. */
export function isTrip(
  route: MyRoute,
  trip: Planned,
  trips: readonly Planned[],
): boolean {
  if (route.kind !== 'trip' || !trip.stops.length) return false;
  const it = tripOf(route, trips);
  if (it) return it.trip_id === trip.trip_id;
  // Changed so much that nothing else tells: it begins with what is behind them.
  const done = doneOf(route, trip.stops);
  return done > 0 && 2 * done >= route.done;
}

/** How the words began of what was put before the next stop, in a list sent
 *  before the site kept that with the stop (RouteStop.put_in). */
const PUT_IN = ['Sell ', 'Buy the claim at ', 'Place the beacon within '];

/** What another page has put into the list (route/next-stop.ts). */
const putInto = (stops: readonly TripAheadStop[]) => {
  const trips = idsOf(stops);
  return (one: RouteStop): boolean =>
    one.put_in ||
    (!trips.has(one.system_id64) &&
      PUT_IN.some((begin) => one.words?.startsWith(begin)));
};

/** What EDMC has, as this trip: without the stops that were put in from another
 *  page. Those are still in EDMC, and they neither change the trip nor count as
 *  stops of it; they can also be stops of it that come later. A list that is not
 *  the trip as it is now is given back as it is. */
export function tripPart<Route extends MyRoute | null>(
  route: Route,
  stops: readonly TripAheadStop[],
): Route {
  const now = toRoute(stops);
  if (route?.kind !== 'trip' || sameStops(route, now)) return route;
  const isPutIn = putInto(stops);
  const ahead = route.stops.slice(route.done).filter((one) => !isPutIn(one));
  const others = idsOf(route.stops.filter((one) => !ahead.includes(one)));
  const left = now.filter((one) => !others.has(one.system_id64));
  if (!sameStops({ stops: ahead }, left)) return route;
  const own = new Map(ahead.map((one) => [one.system_id64, one]));
  return {
    ...route,
    stops: now.map((one) => own.get(one.system_id64) ?? one),
    done: begun(stops, others),
  };
}

/** The trip as it is now, for a list that has it as it was: what is behind the
 *  member stays behind, and what was put in and is still ahead stays next. */
export function sentAgain(
  route: MyRoute,
  stops: readonly TripAheadStop[],
): { stops: RouteStop[]; done: number } {
  const seen = idsOf(route.stops.slice(0, route.done));
  const put = route.stops.slice(route.done).filter(putInto(stops));
  const next = idsOf(put);
  const now = toRoute(stops);
  const behind = now.filter((one) => seen.has(one.system_id64));
  const ahead = now.filter(
    ({ system_id64: id }) => !seen.has(id) && !next.has(id),
  );
  // More than the site keeps: what is long behind them goes first.
  const over = behind.length + put.length + ahead.length - TRIP_STOPS_MAX;
  const kept = behind.slice(Math.min(Math.max(over, 0), behind.length));
  return {
    stops: [...kept, ...put, ...ahead].slice(0, TRIP_STOPS_MAX),
    done: kept.length,
  };
}
