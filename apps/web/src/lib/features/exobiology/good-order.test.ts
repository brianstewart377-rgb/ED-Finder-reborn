// The first targets in a good order. The places are the real ones that came
// with the site's own answer (tests/test_exobiology.py holds the file to it).
import { describe, expect, it } from 'vitest';
import type { ExobiologyTargets } from '$lib/api/client';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import {
  bestOrder,
  IN_ORDER,
  inGoodOrder,
  jumpsInAll,
  leg,
  legsOf,
  type Point,
} from './good-order';

const answer = recorded as ExobiologyTargets;
const start = answer.places[answer.start.id64];
const bestFirst = answer.stops.map((stop) => stop.system.id64);
const placesOf = (systems: readonly string[]) =>
  systems.map((id64) => answer.places[id64]);

/** Every order there is, to hold the clever way to. */
function everyOrder(many: number): number[][] {
  if (many === 0) return [[]];
  return everyOrder(many - 1).flatMap((order) =>
    Array.from({ length: many }, (_, at) => [
      ...order.slice(0, at),
      many - 1,
      ...order.slice(at),
    ]),
  );
}
const lightYears = (points: readonly Point[]) =>
  points.reduce(
    (sum, point, at) => sum + leg(points[at - 1] ?? start, point, 1).ly,
    0,
  );

it('counts jumps as the site does', () => {
  for (const stop of answer.stops)
    expect(
      leg(start, answer.places[stop.system.id64], answer.jump_range_ly).jumps,
    ).toBe(stop.jumps);
  expect(leg(start, start, 30)).toEqual({ jumps: 0, ly: 0 });
});

describe('the first targets in a good order', () => {
  // At 50 ly a jump the shortest way is one jump more than it need be.
  it.each([8, 30, 50])(
    'finds the fewest jumps there are, and then the shortest way, at %i ly a jump',
    (range) => {
      const points = placesOf(bestFirst.slice(0, 6));
      const ways = everyOrder(6).map((order) => order.map((at) => points[at]));
      const fewest = Math.min(
        ...ways.map((way) => jumpsInAll(start, way, range)),
      );
      const shortest = Math.min(
        ...ways
          .filter((way) => jumpsInAll(start, way, range) === fewest)
          .map(lightYears),
      );
      const found = bestOrder(start, points, range).map((at) => points[at]);
      expect(new Set(found).size).toBe(6);
      expect(jumpsInAll(start, found, range)).toBe(fewest);
      expect(lightYears(found)).toBeCloseTo(shortest, 6);
    },
  );

  it('takes the first ten, and says the jumps before and after', () => {
    const found = inGoodOrder({ ...answer, jump_range_ly: 8 }, bestFirst)!;
    expect(found.systems).toHaveLength(IN_ORDER);
    expect([...found.systems].sort()).toEqual(bestFirst.slice(0, 10).sort());
    expect(found.before).toBe(
      jumpsInAll(start, placesOf(bestFirst.slice(0, 10)), 8),
    );
    expect(found.after).toBe(jumpsInAll(start, placesOf(found.systems), 8));
    expect(found.after).toBeLessThan(found.before);
  });

  it('has nothing to say of two, or of a system nobody can place', () => {
    expect(inGoodOrder(answer, bestFirst.slice(0, 2))).toBeNull();
    const places = { ...answer.places };
    delete places[bestFirst[1]];
    expect(inGoodOrder({ ...answer, places }, bestFirst)).toBeNull();
    expect(bestOrder(start, [], 30)).toEqual([]);
  });

  it('gives the way to each from the one before', () => {
    const three = bestFirst.slice(0, 3);
    const legs = legsOf(answer, three);
    expect([...legs.keys()]).toEqual(three);
    expect([...legs.values()].reduce((sum, one) => sum + one.jumps, 0)).toBe(
      jumpsInAll(start, placesOf(three), answer.jump_range_ly),
    );
  });
});
