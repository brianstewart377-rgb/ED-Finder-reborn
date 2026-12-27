// "What is worth a stop on the way?", in numbers and words: what the site found
// near each piece of the way, put together, and where one of those would go in
// the trip. What lives where and what it pays comes from the site
// (apps/api/src/edfinder_api/exobiology/along.py).
import type {
  ExobiologyOnTheWay,
  ExobiologyStop,
  ExobiologyTarget,
  TripAheadStop,
} from '$lib/api/client';
import {
  openPlanets,
  worthTogether,
  type Marks,
} from '$lib/features/exobiology/exobiology';
import { leg, type Point } from '$lib/features/exobiology/good-order';
import { withOnly } from '$lib/features/exobiology/what-is-left';
import { counted } from '$lib/features/exobiology/my-samples';
import { lightYears } from '$lib/features/haul/haul';
import type { Places } from '$lib/galaxy-map/numbered-stops';
import { figure } from '$lib/words/figures';

/** How much of the way the site looks at in one go, and how far to each side
 *  (along.py). */
export const PIECE_LY = 500;
export const REACH_LY = 20;

export type WhereInTrip = Readonly<{
  /** Its place in the list, from 0. */
  at: number;
  /** How much longer the way gets, in a straight line from stop to stop. */
  jumps: number;
  ly: number;
}>;

/** Where a new stop makes the way longer by the least. Null where the trip has
 *  no place to measure from. */
export function whereInTrip(
  stops: readonly TripAheadStop[],
  to: Point,
  {
    places,
    start,
    rangeLy,
    endsThere,
    from = 0,
  }: {
    places: Places;
    /** Where the way that is left begins. */
    start: Point | null;
    rangeLy: number | null;
    endsThere: boolean;
    /** How many stops are behind the member. */
    from?: number;
  },
): WhereInTrip | null {
  const range = rangeLy ?? Infinity;
  const ahead = stops.flatMap((stop, at) => {
    const place = places[stop.system_id64];
    return at >= from && place ? [{ at, place }] : [];
  });
  const way = [...(start ? [{ at: from - 1, place: start }] : []), ...ahead];
  let best: WhereInTrip | null = null;
  way.forEach(({ at, place }, i) => {
    const next = way[i + 1];
    // Nothing comes after the end of the trip.
    if (!next && endsThere && at === stops.length - 1) return;
    const there = leg(place, to, range);
    const on = next && leg(to, next.place, range);
    const before = next && leg(place, next.place, range);
    const here = {
      at: next ? next.at : at + 1,
      jumps: there.jumps + (on?.jumps ?? 0) - (before?.jumps ?? 0),
      ly: Math.max(0, there.ly + (on?.ly ?? 0) - (before?.ly ?? 0)),
    };
    if (!best || here.ly < best.ly) best = here;
  });
  return best;
}

/** "About 1 jump more, 2.3 ly". A guess: the game flies from star to star. The
 *  figure and its unit stay on one line. */
export function longerInWords(
  { jumps, ly }: WhereInTrip,
  rangeLy: number | null,
): string {
  const far = lightYears(ly).replace(' ', '\u00a0');
  if (rangeLy !== null && jumps > 0)
    return `About ${jumps === 1 ? '1 jump' : `${figure(jumps)} jumps`} more, ${far}`;
  return `About ${far} more`;
}

export type OnTheWay = Readonly<{
  stop: ExobiologyStop;
  /** Its planets that are neither marked nor sampled. */
  open: readonly ExobiologyTarget[];
  place: Point;
}>;

const SURE = ['known', 'possible', 'not_counted'] as const;

/** All that was found near the pieces, the best paid first, as the site has
 *  each piece: before that, what is known to be there comes first. */
export function allOf(
  parts: readonly ExobiologyOnTheWay[],
  marks: Marks,
): OnTheWay[] {
  // A piece that was cut short ends in the middle of a system, which the next
  // one has whole: the later one counts. But a trip that comes back past a
  // place has the system in two pieces, each with how far it is from that
  // part of the way: then the nearer one counts.
  const systems = new Map<
    string,
    { stop: ExobiologyStop; place: ExobiologyOnTheWay['places'][string] }
  >();
  for (const { stops, places } of parts)
    for (const stop of stops) {
      const { id64 } = stop.system;
      const before = systems.get(id64);
      if (before === undefined || before.stop.distance_ly >= stop.distance_ly)
        systems.set(id64, { stop, place: places[id64] });
    }
  return [...systems.values()]
    .map(({ stop, place }) => {
      const open = openPlanets(stop, marks);
      return { stop: withOnly(stop, open), place, open };
    })
    .filter(({ open }) => open.length > 0)
    .toSorted(
      (one, other) =>
        SURE.indexOf(one.stop.evidence) - SURE.indexOf(other.stop.evidence) ||
        worthTogether(other.stop, other.open) -
          worthTogether(one.stop, one.open),
    );
}

/** What has been found, in a line. */
export function foundInWords(
  found: readonly OnTheWay[],
  finished: boolean,
): string {
  const where = finished ? 'near the way' : 'so far';
  if (!found.length) return `Nothing worth a stop ${where}`;
  const planets = found.reduce((sum, { open }) => sum + open.length, 0);
  return `${counted(planets, 'planet')} in ${counted(found.length, 'system')} ${where}`;
}

/** Where players have reported few systems, fewer than one for each light year
 *  of the way, the list says little of what is there. */
export function littleIsKnown(
  parts: readonly ExobiologyOnTheWay[],
): string | null {
  const systems = parts.reduce((sum, one) => sum + one.systems_looked_at, 0);
  const ly = parts.reduce((sum, one) => sum + one.to_ly - one.from_ly, 0);
  if (!parts.length || systems >= ly) return null;
  return `${
    systems === 0
      ? 'Nobody has reported a system'
      : `Players have reported only ${counted(systems, 'system')}`
  } near this much of the way. What nobody has reported is not known here.`;
}

/** What the list leaves out. */
export function leftOutOfIt(
  parts: readonly ExobiologyOnTheWay[],
  marks: Marks,
): string | null {
  const marked = new Set(
    parts.flatMap(({ stops }) =>
      stops.flatMap(({ targets }) =>
        targets
          .map((one) => one.body_id)
          .filter((body) => marks[body] !== undefined),
      ),
    ),
  ).size;
  const words = [
    ...(parts.some((one) => !one.complete)
      ? ['There is so much in one place that not all of it was looked at.']
      : []),
    ...(parts.some((one) => one.total_stops > one.stops.length)
      ? ['There is more: these are the best of each part.']
      : []),
    ...(marked
      ? [`Left out: ${counted(marked, 'planet')} you marked in Exobiology.`]
      : []),
  ];
  return words.length ? words.join(' ') : null;
}
