// A planned trip, in numbers and words: the systems of it that the galaxy data
// places, put in a good order, and what is sent to EDMC. No page here.
import type {
  MyRoute,
  RouteStop,
  TripAhead,
  TripAheadStop,
} from '$lib/api/client';
import type { Point } from '$lib/features/exobiology/good-order';
import { sameStops } from '$lib/features/route/my-route.svelte';
import type { Places } from '$lib/galaxy-map/numbered-stops';
import { figure } from '$lib/words/figures';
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

/** One stop up or down; the same list where it cannot. */
export function moved<T>(list: readonly T[], at: number, by: -1 | 1): T[] {
  const next = [...list];
  if (at < 0 || at >= list.length || at + by < 0 || at + by >= list.length)
    return next;
  [next[at], next[at + by]] = [next[at + by], next[at]];
  return next;
}

/** The trip's stops as they are sent to EDMC. */
export const toRoute = (stops: readonly TripAheadStop[]): RouteStop[] =>
  stops.map(({ system_id64, system, words }) => ({
    system_id64,
    system,
    ...(words ? { words } : {}),
  }));

type Planned = Pick<TripAhead, 'trip_id' | 'stops' | 'changed_at'>;
type Named = Pick<TripAheadStop, 'system_id64' | 'words'>;

const idsOf = (stops: readonly Named[]) =>
  new Set(stops.map((one) => one.system_id64));
const same = (one: Named | undefined, other: Named | undefined): boolean =>
  one?.system_id64 === other?.system_id64 &&
  (one?.words ?? '') === (other?.words ?? '');
/** How many of a trip's stops from its first on are among these. */
function begun(
  stops: readonly TripAheadStop[],
  seen: ReadonlySet<string>,
): number {
  const next = stops.findIndex((one) => !seen.has(one.system_id64));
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
  const done = doneOf(route, trip.stops);
  // Changed so much that nothing else tells: it begins with what is behind them.
  if (!it) return done > 0 && 2 * done >= route.done;
  return (
    it.trip_id === trip.trip_id &&
    (done > 0 || sameStops(tripPart(route, trip), toRoute(trip.stops)))
  );
}

/** How the words begin of what the site itself puts before the next stop: a
 *  place to sell at (exobiology/selling.ts), and a claim to buy and its system
 *  (claims/go-and-claim.ts). */
const PUT_IN = ['Sell ', 'Buy the claim at ', 'Place the beacon within '];

/** What EDMC has, as this trip: without the stops that were put before the next
 *  one from another page. Those are still in EDMC, and they neither change the
 *  trip nor count as stops of it. A list that is not the trip as it is now is
 *  given back as it is.
 *
 *  They are known by their place: after what is behind the member, and before
 *  the rest of the trip in its own order. They can be stops of the trip too, that
 *  come later in it. One that was only taken off the trip stands there as well;
 *  but then the trip was changed (`changed`: on this screen) after the list was
 *  sent, and only the words are left to go by. */
export function tripPart<Route extends MyRoute | null>(
  route: Route,
  trip: Pick<TripAhead, 'stops' | 'changed_at'>,
  changed = false,
): Route {
  const { stops } = trip;
  if (route?.kind !== 'trip' || sameStops(route, toRoute(stops))) return route;
  const list = route.stops;
  const sentSince =
    !changed && Date.parse(route.sent_at) >= Date.parse(trip.changed_at);
  for (let from = route.done; from <= list.length; from += 1) {
    if (from > route.done) {
      const put = list[from - 1];
      const next = begun(stops, idsOf(list.slice(0, from - 1)));
      if (same(put, stops[next])) return route;
      if (!sentSince && !PUT_IN.some((words) => put.words?.startsWith(words)))
        return route;
    }
    const seen = idsOf(list.slice(0, from));
    const rest = list.slice(from);
    const left = stops.filter((one) => !seen.has(one.system_id64));
    if (
      left.length !== rest.length ||
      !left.every((one, at) => same(one, rest[at]))
    )
      continue;
    const own = new Map(rest.map((one) => [one.system_id64, one]));
    return {
      ...route,
      stops: toRoute(stops).map((one) => own.get(one.system_id64) ?? one),
      done: begun(stops, seen),
    };
  }
  return route;
}
