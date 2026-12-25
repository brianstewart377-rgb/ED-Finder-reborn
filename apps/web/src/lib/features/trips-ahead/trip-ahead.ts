// A planned trip, in numbers and words: the systems of it that the galaxy data
// places, put in a good order, and what is sent to EDMC. No page here.
import type { MyRoute, RouteStop, TripAheadStop } from '$lib/api/client';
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

/** Whether a list in EDMC is this trip, also when it was changed since. */
export function isTrip(
  route: MyRoute,
  stops: readonly TripAheadStop[],
): boolean {
  const part = tripPart(route, stops);
  return sameStops(part, toRoute(stops)) || doneOf(part, stops) > 0;
}

/** The trip's stops as they are sent to EDMC. */
export const toRoute = (stops: readonly TripAheadStop[]): RouteStop[] =>
  stops.map(({ system_id64, system, words }) => ({
    system_id64,
    system,
    ...(words ? { words } : {}),
  }));

/** How the words begin of what another page puts before the next stop: a place to
 *  sell at (exobiology/selling.ts), and a claim to buy and its system
 *  (claims/go-and-claim.ts). */
const PUT_IN = ['Sell ', 'Buy the claim at ', 'Place the beacon within '];

/** What EDMC has, as far as it is this trip: without the stops that were put
 *  before the next one from another page. Those are still in EDMC, and they
 *  neither change the trip nor count as stops of it. */
export function tripPart<Route extends MyRoute | null>(
  route: Route,
  stops: readonly TripAheadStop[],
): Route {
  if (route?.kind !== 'trip') return route;
  const own = (one: RouteStop) =>
    !PUT_IN.some((words) => one.words?.startsWith(words)) ||
    stops.some((stop) => stop.system_id64 === one.system_id64);
  const kept = route.stops.filter(own);
  return kept.length === route.stops.length || !kept.length
    ? route
    : {
        ...route,
        stops: kept,
        done: route.stops.slice(0, route.done).filter(own).length,
      };
}

/** How many of this trip's stops are behind the member: as many as EDMC has
 *  done of what was sent, while the trip still begins with the same ones. */
export function doneOf(
  route: MyRoute | null,
  stops: readonly TripAheadStop[],
): number {
  if (route?.kind !== 'trip' || route.done > stops.length) return 0;
  return route.stops
    .slice(0, route.done)
    .every((one, at) => one.system_id64 === stops[at].system_id64)
    ? route.done
    : 0;
}
