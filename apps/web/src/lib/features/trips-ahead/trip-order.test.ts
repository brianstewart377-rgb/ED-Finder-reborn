// The order of a planned trip. The places are the real ones that came with the
// site's own answer (tests/test_exobiology.py holds the file to it).
import { describe, expect, it } from 'vitest';
import type { ExobiologyTargets, MyRoute } from '$lib/api/client';
import {
  bestOrder,
  jumpsInAll,
  type Point,
} from '$lib/features/exobiology/good-order';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import {
  doneOf,
  endingAt,
  inGoodOrder,
  movedTo,
  orderInWords,
  toRoute,
} from './trip-ahead';
import { legsFrom, tripOrder, wholeWay } from './trip-order';

const answer = recorded as ExobiologyTargets;
const { places } = answer;
const start = places[answer.start.id64];
const stops = answer.stops.map(({ system }) => ({
  system_id64: system.id64,
  system: system.name,
}));
const points = stops.map((one) => places[one.system_id64]);
const RANGE = 8;

const sorted = (order: readonly number[]) => [...order].sort((a, b) => a - b);
const at = (order: readonly number[], of: readonly Point[] = points) =>
  order.map((one) => of[one]);

/** Every order there is. */
function everyOrder(of: number[]): number[][] {
  if (of.length < 2) return [of];
  return of.flatMap((first) =>
    everyOrder(of.filter((one) => one !== first)).map((rest) => [
      first,
      ...rest,
    ]),
  );
}

describe('up to ten systems', () => {
  it.each([
    ['from where they are', start, false],
    ['to an end that stays the end', start, true],
    ['from the first of them', null, false],
    ['from the first to the last', null, true],
  ] as const)('has the fewest jumps there are, %s', (_, from, endsThere) => {
    const some = points.slice(4, 11);
    const all = [...some.keys()];
    const fixed = (order: number[]) =>
      (from !== null || order[0] === 0) &&
      (!endsThere || order.at(-1) === all.at(-1));
    const fewest = Math.min(
      ...everyOrder(all)
        .filter(fixed)
        .map((order) => wholeWay(from, at(order, some), RANGE).jumps),
    );
    const found = tripOrder(from, some, RANGE, endsThere);
    expect(sorted(found)).toEqual(all);
    expect(fixed(found)).toBe(true);
    expect(wholeWay(from, at(found, some), RANGE).jumps).toBe(fewest);
  });

  it('leaves alone what has no order to choose', () => {
    expect(tripOrder(start, [], RANGE, true)).toEqual([]);
    expect(tripOrder(null, points.slice(0, 2), RANGE, false)).toEqual([0, 1]);
    expect(tripOrder(start, points.slice(0, 2), RANGE, true)).toEqual([0, 1]);
  });
});

describe('a longer list', () => {
  // More of them, by the same real places moved as one: their distances from
  // one another are the real ones.
  const many = [0, 60, 120].flatMap((by) =>
    points.map(({ x, y, z }) => ({ x: x + by, y, z: z - by / 2 })),
  );

  it.each([
    ['anywhere', false],
    ['at the last one', true],
  ] as const)('has each once and saves many jumps, ending %s', (_, ends) => {
    const before = wholeWay(start, many, RANGE);
    const found = tripOrder(start, many, RANGE, ends);
    expect(sorted(found)).toEqual([...many.keys()]);
    if (ends) expect(found.at(-1)).toBe(many.length - 1);
    expect(wholeWay(start, at(found, many), RANGE).jumps).toBeLessThan(
      before.jumps * 0.75,
    );
  });

  it('is as good as the best there is, where that can be known', () => {
    // Along a line the best order is along the line.
    const line = Array.from({ length: 30 }, (_, one) => ({
      x: ((one * 7) % 30) * 20,
      y: 0,
      z: 0,
    }));
    const found = tripOrder({ x: -5, y: 0, z: 0 }, line, 20, false);
    expect(at(found, line).map(({ x }) => x / 20)).toEqual([...line.keys()]);
  });

  it.each([9, 15, 24])(
    'minds the way to the end as well: no order has fewer jumps (%i)',
    (seed) => {
      // Points of no system, spread so that the last leg decides.
      const spread = (k: number) => (k * seed * 7919 + seed * 104729) % 1000;
      const list = Array.from({ length: 14 }, (_, one) => ({
        x: spread(one + 1),
        y: spread(one * 3 + 2) / 4,
        z: spread(one * 5 + 3),
      }));
      const from = { x: 0, y: 0, z: 0 };
      const jumps = (order: readonly number[]) =>
        wholeWay(from, at(order, list), 25).jumps;
      const best = bestOrder(from, list.slice(0, 13), 25, list[13]);
      expect(jumps(tripOrder(from, list, 25, true))).toBe(jumps([...best, 13]));
    },
  );

  it('never makes a good order worse, and does a hundred in no time', () => {
    const hundred = Array.from({ length: 100 }, (_, one) => {
      const { x, y, z } = points[one % points.length];
      return { x: x + ((one * 37) % 100), y: y + ((one * 11) % 40), z };
    });
    const begun = performance.now();
    const once = at(tripOrder(start, hundred, 30, false), hundred);
    expect(performance.now() - begun).toBeLessThan(3_000);
    const twice = at(tripOrder(start, once, 30, false), once);
    expect(jumpsInAll(start, twice, 30)).toBeLessThanOrEqual(
      jumpsInAll(start, once, 30),
    );
  });
});

it('says the way to each stop, and none to the first of a trip from nowhere', () => {
  const [first, second] = legsFrom(null, points.slice(0, 2), RANGE);
  expect(first).toBeNull();
  expect(second!.jumps).toBe(Math.ceil(second!.ly / RANGE));
  expect(legsFrom(start, points.slice(0, 1), RANGE)[0]!.jumps).toBe(
    Math.ceil(answer.stops[0].distance_ly / RANGE),
  );
});

describe('a trip put in order', () => {
  const asked = { places, start, rangeLy: RANGE, endsThere: false };
  const names = (list: readonly { system: string }[]) =>
    list.map((one) => one.system);

  it('says the jumps before and after, and then that it is good already', () => {
    const found = inGoodOrder(stops, asked);
    expect(found.better).toBe(true);
    expect(names(found.stops).sort()).toEqual(names(stops).sort());
    expect(orderInWords(found, RANGE)).toBe(
      `${found.after.jumps} jumps instead of ${found.before.jumps}.`,
    );
    const again = inGoodOrder(found.stops, asked);
    expect(again.better).toBe(false);
    expect(again.stops).toEqual(found.stops);
    expect(orderInWords(again, RANGE)).toBe('It is in a good order already.');
  });

  it('goes by the distance alone where nothing is known of the ship', () => {
    const found = inGoodOrder(stops, { ...asked, rangeLy: null });
    expect(found.after.jumps).toBe(0);
    expect(found.after.ly).toBeLessThan(found.before.ly);
    expect(orderInWords(found, null)).toMatch(
      /^[\d,]+ ly instead of [\d,]+\.$/u,
    );
  });

  it('leaves what is behind them, and puts one nobody can place last', () => {
    const lost = { system_id64: '7', system: 'Lost' };
    const list = [...stops.slice(0, 3), lost, ...stops.slice(3)];
    const found = inGoodOrder(list, { ...asked, from: 2 });
    expect(found.stops.slice(0, 2)).toEqual(list.slice(0, 2));
    expect(found.stops.at(-1)).toBe(lost);
    // Before the end, where the trip has one; and an end nobody can place
    // is the end all the same.
    const ending = inGoodOrder(list, { ...asked, endsThere: true });
    expect(ending.stops.slice(-2)).toEqual([lost, list.at(-1)]);
    const lostEnd = inGoodOrder([...stops, lost], {
      ...asked,
      endsThere: true,
    });
    expect(lostEnd.stops.at(-1)).toBe(lost);
    expect(lostEnd.stops).toHaveLength(stops.length + 1);
  });
});

it('moves a stop to another place, and the others close up', () => {
  const stops = ['a', 'b', 'c', 'd'];
  expect(movedTo(stops, 1, 0)).toEqual(['b', 'a', 'c', 'd']);
  expect(movedTo(stops, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
  expect(movedTo(stops, 1, 3)).toEqual(['a', 'c', 'd', 'b']);
  expect(movedTo(stops, 2, 2)).toEqual(stops);
});

it('ends where something is sold, once, with what else there is to do there', () => {
  const [first, second, third] = stops;
  const sell = (port: string) => ({
    ...second,
    words: `Sell samples at ${port}`,
  });
  const trip = [first, { ...second, words: 'Stratum on B 4' }, third];
  const ends = endingAt(trip, sell('Port One'));
  expect(ends).toEqual([
    first,
    third,
    { ...second, words: 'Stratum on B 4 · Sell samples at Port One' },
  ]);
  // Pressed again, or for the other port of that system.
  expect(endingAt(ends, sell('Port One'))).toEqual(ends);
  expect(endingAt(ends, sell('Port Two')).at(-1)!.words).toBe(
    'Stratum on B 4 · Sell samples at Port Two',
  );
});

it('knows how many of a trip are behind them, from its first stop on', () => {
  const route = {
    kind: 'trip',
    done: 2,
    stops: toRoute(stops.slice(0, 5)),
  } as MyRoute;
  expect(doneOf(route, stops)).toBe(2);
  expect(doneOf(route, [stops[1], stops[0], ...stops.slice(2)])).toBe(2);
  // One was put before them since.
  expect(doneOf(route, [stops[5], ...stops.slice(0, 5)])).toBe(0);
  expect(doneOf(route, stops.slice(1))).toBe(1);
  expect(doneOf(route, stops.slice(0, 1))).toBe(1);
  expect(doneOf({ ...route, kind: 'buying' }, stops)).toBe(0);
  expect(doneOf(null, stops)).toBe(0);
});
