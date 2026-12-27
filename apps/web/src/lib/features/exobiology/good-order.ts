// The first targets in an order that wastes few jumps. Worked out here, in the
// browser: the site's list says how far each is from the start, and not from
// one another.
import type { ExobiologyTargets } from '$lib/api/client';
import { apart, type Place } from '$lib/spatial/apart';

/** How many are put in order: every order of ten can be looked at at once. */
export const IN_ORDER = 10;
/** With fewer there is nothing to gain. */
export const LEAST_IN_ORDER = 3;

export type Point = Place;
export type Leg = Readonly<{ jumps: number; ly: number }>;

/** The way between two systems: the fewest jumps, in a straight line, as the
 * site counts them (apps/api/src/edfinder_api/exobiology/ranking.py). */
export function leg(from: Point, to: Point, rangeLy: number): Leg {
  const ly = apart(from, to);
  return { jumps: ly > 0 ? Math.ceil(ly / rangeLy - 1e-9) : 0, ly };
}

/** Jumps first; of two ways with as many, the shorter. */
export const cost = ({ jumps, ly }: Leg): number => jumps + ly / 1e6;

/** The order, as places in ``points``, with the fewest jumps from the start
 * through all of them, and on to the end where one is given; else the end can
 * be anywhere. It is the best there is: every
 * set of stops is looked at with every last stop (Held and Karp's way), which
 * for ten is about 50,000 sums. */
export function bestOrder(
  start: Point,
  points: readonly Point[],
  rangeLy: number,
  end: Point | null = null,
): number[] {
  const many = points.length;
  if (many === 0) return [];
  const between = points.map((from) =>
    points.map((to) => cost(leg(from, to, rangeLy))),
  );
  const sets = 1 << many;
  const best = Array.from({ length: sets }, () =>
    new Array<number>(many).fill(Infinity),
  );
  const before = Array.from({ length: sets }, () =>
    new Array<number>(many).fill(-1),
  );
  points.forEach((point, at) => {
    best[1 << at][at] = cost(leg(start, point, rangeLy));
  });
  for (let set = 1; set < sets; set += 1)
    for (let last = 0; last < many; last += 1) {
      if (best[set][last] === Infinity) continue;
      for (let next = 0; next < many; next += 1) {
        if (set & (1 << next)) continue;
        const sum = best[set][last] + between[last][next];
        const wider = set | (1 << next);
        if (sum < best[wider][next]) {
          best[wider][next] = sum;
          before[wider][next] = last;
        }
      }
    }
  let set = sets - 1;
  const whole = best[set].map(
    (sum, at) => sum + (end ? cost(leg(points[at], end, rangeLy)) : 0),
  );
  let last = whole.indexOf(Math.min(...whole));
  const order: number[] = [];
  while (last >= 0) {
    order.unshift(last);
    const came = before[set][last];
    set ^= 1 << last;
    last = came;
  }
  return order;
}

/** The jumps of the whole way, stop by stop, in the order given. */
export const jumpsInAll = (
  start: Point,
  points: readonly Point[],
  rangeLy: number,
): number =>
  points.reduce(
    (sum, point, at) =>
      sum + leg(points[at - 1] ?? start, point, rangeLy).jumps,
    0,
  );

/** What is needed of a search for it. */
type Around = Pick<ExobiologyTargets, 'places' | 'start' | 'jump_range_ly'>;

export type GoodOrder = Readonly<{
  /** The systems, by their numbers, in the order to fly them in. */
  systems: readonly string[];
  /** The jumps to fly them best first, and in this order. */
  before: number;
  after: number;
}>;

/** The first of these systems in a good order; null where there are too few,
 * or where one of them is, is not known. */
export function inGoodOrder(
  { places, start, jump_range_ly }: Around,
  bestFirst: readonly string[],
): GoodOrder | null {
  const first = bestFirst.slice(0, IN_ORDER);
  const from = places?.[start.id64];
  const points = first.flatMap((id64) => places?.[id64] ?? []);
  if (!from || points.length < Math.max(LEAST_IN_ORDER, first.length))
    return null;
  const order = bestOrder(from, points, jump_range_ly);
  return {
    systems: order.map((at) => first[at]),
    before: jumpsInAll(from, points, jump_range_ly),
    after: jumpsInAll(
      from,
      order.map((at) => points[at]),
      jump_range_ly,
    ),
  };
}

/** The way to each system from the one before it, in this order. */
export function legsOf(
  { places, start, jump_range_ly }: Around,
  systems: readonly string[],
): ReadonlyMap<string, Leg> {
  const legs = new Map<string, Leg>();
  let from = places[start.id64];
  for (const id64 of systems) {
    const to = places[id64];
    if (!from || !to) return legs;
    legs.set(id64, leg(from, to, jump_range_ly));
    from = to;
  }
  return legs;
}
