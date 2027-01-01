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
          for (const way of orders)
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

  it('keeps the stations of one system after each other where that is as short, the nearer to the star first', () => {
    const three = [
      { ...furukawa, tonnes: 300 },
      { ...alioth, tonnes: 900 },
      { ...daedalus, tonnes: 1_200 },
    ];
    // With one load it always is.
    for (const from of [SOL, ALIOTH, DERIV, ACHENAR, null])
      for (const to of [SOL, ALIOTH, DERIV, ACHENAR, null]) {
        const way = shortestWay(three, around({ from, to }));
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

  it('is the shortest of all there are, in many made-up cases, by another way of adding up', () => {
    // The same numbers every time (mulberry32).
    let seed = 882;
    const random = (below: number): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return (((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below;
    };
    const somewhere = () => ({
      x: random(100) - 50,
      y: random(100) - 50,
      z: random(100) - 50,
    });
    const every = (all: number[]): number[][] =>
      all.length < 2
        ? [all]
        : all.flatMap((one) =>
            every(all.filter((other) => other !== one)).map((rest) => [
              one,
              ...rest,
            ]),
          );
    let apartWins = 0;
    for (let set = 0; set < 1_000; set += 1) {
      const systems = [somewhere(), somewhere(), somewhere()];
      const stops = Array.from({ length: 3 + Math.floor(random(3)) }, () => {
        const system = Math.floor(random(3));
        return {
          system: String(system),
          place: systems[system],
          arrival_ls: [20, 300, 3_000, 60_000][Math.floor(random(4))],
          tonnes: 1 + Math.floor(random(2_500)),
        };
      });
      const hold_t = [784, 1_232][Math.floor(random(2))];
      const to = somewhere();
      const long = (order: readonly number[]) =>
        flown(
          order.map((at) => stops[at]),
          to,
          hold_t,
        );
      const ways = every(stops.map((_, at) => at)).map((order) => ({
        ly: long(order),
        together: order.every(
          (at, place) =>
            order.findIndex((one) => stops[one].system === stops[at].system) +
              order
                .slice(0, place)
                .filter((one) => stops[one].system === stops[at].system)
                .length ===
            place,
        ),
      }));
      const shortest = Math.min(...ways.map(({ ly }) => ly));
      const order = shortestWay(stops, { from: null, to, hold_t });
      const mine = long(order);
      expect(mine, `set ${set}`).toBeLessThan(shortest + 0.1 + 1e-6);
      const together = Math.min(
        ...ways.filter((way) => way.together).map(({ ly }) => ly),
      );
      if (together > shortest + 0.1 + 1e-6) apartWins += 1;
      // As short, and together: then that is the one.
      else
        expect(
          new Set(stops.map(({ system }) => system)).size,
          `set ${set}`,
        ).toBe(
          order.filter(
            (at, place) => stops[at].system !== stops[order[place - 1]]?.system,
          ).length,
        );
    }
    // And it is no empty rule: in some of them two of one system are better apart.
    expect(apartWins).toBeGreaterThan(20);
  });

  it('flies to one system twice only where that is shorter', () => {
    // Made up, but for the places: 60,000 ls in and 1,006 t to buy, which two flights
    // bring where another station's 1,373 t come first, and else one.
    const made = (
      [
        [DERIV, 20, 1_373],
        [ALIOTH, 20, 1_662],
        [DERIV, 60_000, 1_006],
        [DERIV, 300, 336],
      ] as const
    ).map(([place, arrival_ls, tonnes]) => ({
      system: place === DERIV ? derivDar.system : alioth.system,
      place,
      arrival_ls,
      tonnes,
    }));
    const one = { from: SOL, to: SOL, hold_t: 1_232 };
    const long = (order: readonly number[]) =>
      wayOf(
        order.map((at) => made[at]),
        one,
      );
    const order = shortestWay(made, one);
    const all = [0, 1, 2, 3];
    const together = all
      .flatMap((a) => all.flatMap((b) => all.map((c) => [a, b, c])))
      .filter((three) => new Set(three).size === 3 && !three.includes(1))
      .flatMap((three) => [
        [1, ...three],
        [...three, 1],
      ]);
    expect(together).toHaveLength(12);
    expect(order.indexOf(1) % 3).not.toBe(0);
    expect(long(order)).toBeLessThan(Math.min(...together.map(long)) - 1);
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
