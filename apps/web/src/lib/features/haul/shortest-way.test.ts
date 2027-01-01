// The order of the stops. The stations are the site's own answers for a real build,
// at their real places (fixtures/journeys/haul); how much is bought is as recorded
// but where a test says so.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HaulSellersAnswer } from '$lib/api/client';
import { apart } from '$lib/spatial/apart';
import loads from '../../../../cypress/fixtures/journeys/haul/loads.json';
import told from '../../../../cypress/fixtures/journeys/haul/where-to-buy.json';
import {
  LS_TO_THE_LY,
  MOST_STOPS,
  shortestWay,
  wayOf,
  type Around,
  type StopOnTheWay,
} from './shortest-way';

const found = told.within_150 as unknown as HaulSellersAnswer;
const placeIn = (name: string) => {
  const { station } = found.stations
    .concat(found.stops as never[])
    .find((one) => one.station.system_name === name)!;
  return found.places![station.system_id64];
};
const SOL = placeIn('Sol');
const ALIOTH = placeIn('Alioth');
const DERIV = placeIn('Deriv-Dar');
const ACHENAR = placeIn('Achenar');
const BUILD = found.places![found.system_id64!];

const onTheWay = (answer: HaulSellersAnswer): StopOnTheWay[] =>
  answer.stops.map(({ station, tonnes }) => ({
    system: station.system_id64,
    place: answer.places![station.system_id64],
    arrival_ls: station.distance_to_arrival_ls ?? null,
    tonnes,
  }));
/** Furukawa Enterprise and Daedalus in Sol, one in Alioth, and one in Deriv-Dar that
 * is a long flight in: nearest first from Sol, as the site gives them. */
const four = onTheWay(found);
const [furukawa, daedalus, alioth, derivDar] = four;
const around = (one: Partial<Around>): Around => ({
  from: null,
  to: null,
  hold_t: null,
  ...one,
});
const names = ['Furukawa', 'Daedalus', 'Alioth', 'Deriv-Dar'];
const order = (one: Partial<Around>, stops = four) =>
  shortestWay(stops, around(one)).map((at) => names[at]);

/** The way flown load by load, one after another: the same by other means. */
function flown(stops: readonly StopOnTheWay[], to: typeof SOL, hold: number) {
  let way = 0;
  let room = hold;
  let at: typeof SOL | null = null;
  let last: StopOnTheWay | null = null;
  for (const stop of stops)
    for (let left = stop.tonnes; left > 0;) {
      if (room === 0) {
        way += apart(at!, to);
        [at, last, room] = [to, null, hold];
      }
      if (last !== stop) {
        way += at ? apart(at, stop.place) : 0;
        way +=
          (last && last.system === stop.system
            ? Math.abs(last.arrival_ls! - stop.arrival_ls!)
            : stop.arrival_ls!) / LS_TO_THE_LY;
      }
      const load = Math.min(left, room);
      [at, last, left, room] = [stop.place, stop, left - load, room - load];
    }
  return way + apart(at!, to);
}

describe('the order of the shortest way', () => {
  it('begins where they are: in Alioth that is not at the stations nearest to Sol', () => {
    expect(order({ from: SOL, to: SOL })).toEqual(names);
    expect(order({ from: ALIOTH, to: SOL })).toEqual([
      'Alioth',
      'Deriv-Dar',
      'Furukawa',
      'Daedalus',
    ]);
    expect(order({ from: DERIV, to: SOL })).toEqual([
      'Deriv-Dar',
      'Alioth',
      'Furukawa',
      'Daedalus',
    ]);
  });

  it('ends where the goods go: Alioth comes last for a build that is nearer to it', () => {
    expect(order({ from: SOL, to: BUILD })).toEqual([
      'Furukawa',
      'Daedalus',
      'Deriv-Dar',
      'Alioth',
    ]);
    expect(order({ from: SOL, to: DERIV })).toEqual(names);
  });

  it('goes by what is known where one of the two is not', () => {
    // From anywhere to the build, and from Alioth to wherever it ends.
    expect(order({ to: BUILD })).toEqual([
      'Deriv-Dar',
      'Alioth',
      'Furukawa',
      'Daedalus',
    ]);
    expect(order({ from: ALIOTH })[0]).toBe('Alioth');
    // A hold asks for nothing where nobody knows how far there and back is.
    expect(order({ from: ALIOTH, hold_t: 100 })).toEqual(
      order({ from: ALIOTH }),
    );
  });

  it('is no longer than any other order, whatever the place and the ship', () => {
    const every = [0, 1, 2, 3].flatMap((a) =>
      [0, 1, 2, 3].flatMap((b) =>
        [0, 1, 2, 3].flatMap((c) =>
          [0, 1, 2, 3].map((d) => [a, b, c, d] as const),
        ),
      ),
    );
    const orders = every.filter((one) => new Set(one).size === 4);
    expect(orders).toHaveLength(24);
    for (const from of [null, SOL, ALIOTH, DERIV, ACHENAR, BUILD])
      for (const to of [null, SOL, ALIOTH, DERIV, ACHENAR, BUILD])
        for (const hold_t of [null, 784, 1_232]) {
          const one = { from, to, hold_t };
          const best = wayOf(
            shortestWay(four, one).map((at) => four[at]),
            one,
          );
          // Two in Sol after each other; of all others none is shorter.
          const together = orders.filter(
            (way) => Math.abs(way.indexOf(0) - way.indexOf(1)) === 1,
          );
          for (const way of together)
            expect(
              wayOf(
                way.map((at) => four[at]),
                one,
              ),
            ).toBeGreaterThan(best - 0.1001);
        }
  });

  it('adds up what is flown load by load', () => {
    for (const hold_t of [100, 142, 249, 784, 1_232, 20_000])
      for (const stops of [
        four,
        four.toReversed(),
        onTheWay(loads.still_to_buy.answer as never),
      ])
        expect(wayOf(stops, { from: null, to: BUILD, hold_t })).toBeCloseTo(
          flown(stops, BUILD, hold_t),
          6,
        );
  });

  it('counts there and back where one load does not take it all', () => {
    // 900 t at each, for a carrier in Sol. With a ship that takes it all, Daedalus is
    // on the way out. One of 1,232 t is full with a part of what Alioth has, and has
    // to fly there again: Alioth first is half the way.
    const two = [
      { ...daedalus, tonnes: 900 },
      { ...alioth, tonnes: 900 },
    ];
    const one = { from: SOL, to: SOL };
    expect(shortestWay(two, around(one))).toEqual([0, 1]);
    const ship = around({ ...one, hold_t: 1_232 });
    expect(shortestWay(two, ship)).toEqual([1, 0]);
    expect(wayOf(two, ship) / wayOf(two.toReversed(), ship)).toBeCloseTo(2, 1);
  });

  it('counts the flight in from the star each time it is flown', () => {
    // Stillman Settlement is 124,809 ls in. With 200 t from the other on board first,
    // what it sells is two flights in, and else one.
    const two = [
      { ...daedalus, tonnes: 200 },
      { ...derivDar, tonnes: 1_232 },
    ];
    const one = { from: SOL, to: SOL, hold_t: 1_232 };
    expect(shortestWay(two, one)).toEqual([1, 0]);
    const near = [two[0], { ...two[1], arrival_ls: 500 }];
    expect(
      wayOf(two.toReversed(), one) - wayOf(near.toReversed(), one),
    ).toBeCloseTo((124_809 - 500) / LS_TO_THE_LY, 6);
    // Not known is not near.
    const unknown = [two[0], { ...two[1], arrival_ls: null }];
    expect(wayOf(unknown, one)).toBeGreaterThan(wayOf(near, one));
  });

  it('keeps the stations of one system after each other, the nearer to the star first', () => {
    const three = [
      { ...furukawa, tonnes: 300 },
      { ...alioth, tonnes: 900 },
      { ...daedalus, tonnes: 1_200 },
    ];
    for (const from of [SOL, ALIOTH, DERIV, ACHENAR, null])
      for (const to of [SOL, ALIOTH, DERIV, ACHENAR])
        for (const hold_t of [784, 1_232]) {
          const way = shortestWay(three, { from, to, hold_t });
          expect(Math.abs(way.indexOf(0) - way.indexOf(2))).toBe(1);
        }
    // Close to the star it is as far, to the tenth, with Alioth between the two: then
    // one would land in Sol twice for nothing.
    const close = three.map((stop) =>
      stop.system === furukawa.system ? { ...stop, arrival_ls: 20 } : stop,
    );
    expect(shortestWay(close, around({ from: SOL, to: SOL }))).toEqual([
      0, 2, 1,
    ]);
    const inSol = onTheWay(loads.still_to_buy.answer as never);
    expect(inSol.map((one) => one.arrival_ls)).toEqual([176, 186, 2622, 2625]);
    const mixed = [inSol[3], inSol[0], inSol[2], inSol[1]];
    expect(
      shortestWay(mixed, around({ from: ALIOTH, to: ALIOTH })).map(
        (at) => mixed[at].arrival_ls! > 1_000,
      ),
    ).toEqual([false, false, true, true]);
  });

  it('leaves them as they came where another order is no shorter to the tenth of a light year', () => {
    // There and back is as long either way round.
    const there = around({ from: SOL, to: SOL });
    expect(shortestWay([alioth, derivDar], there)).toEqual([0, 1]);
    expect(shortestWay([derivDar, alioth], there)).toEqual([0, 1]);
    // Ten light seconds are nothing to change places for.
    expect(shortestWay([daedalus, furukawa], there)).toEqual([0, 1]);
    // And a small way to one side is not, either.
    const aside = { ...SOL, x: SOL.x + 0.02 };
    expect(shortestWay([alioth, derivDar], { ...there, from: aside })).toEqual([
      0, 1,
    ]);
    expect(shortestWay([derivDar, alioth], { ...there, from: aside })).toEqual([
      0, 1,
    ]);
  });

  it('looks at every order of as many stops as the site gives', () => {
    const site = readFileSync(
      resolve(process.cwd(), '../api/src/edfinder_api/haul/sellers.py'),
      'utf8',
    );
    const constant = (name: string) =>
      Number(
        new RegExp(`^${name} = ([\\d_]+)$`, 'mu')
          .exec(site)![1]
          .replaceAll('_', ''),
      );
    expect(constant('STOPS')).toBe(MOST_STOPS);
    // And a light second is worth what the site says it is.
    expect(constant('WORTH_SAVING_LS') / constant('FURTHER_FOR_IT_LY')).toBe(
      LS_TO_THE_LY,
    );
    const many = [...four, { ...alioth, place: ACHENAR, system: 'Achenar' }];
    expect(shortestWay(many, around({ from: ACHENAR, to: BUILD }))[0]).toBe(4);
    expect(shortestWay([], around({}))).toEqual([]);
  });
});
