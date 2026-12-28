// The sharing-out of loads, on three real first ports: what each takes by the
// site's own list, and the stops the site picks for it among real stations
// (cypress/fixtures/journeys/haul/loads.json; tests/test_haul_sellers.py holds
// that file to the site's code). The carriers are made up.
import { describe, expect, it } from 'vitest';
import type { HaulSellersAnswer } from '$lib/api/client';
import haul from '../../../../cypress/fixtures/journeys/haul/haul.json';
import told from '../../../../cypress/fixtures/journeys/haul/loads.json';
import { cargoFigures } from './__fixtures__/plans';
import {
  carrierIsOld,
  loadByLoad,
  type CarrierToFill,
  type Loads,
} from './loads';

type Port = keyof typeof told.first_ports;
type Stops = HaulSellersAnswer['stops'];
const PORTS = Object.keys(told.first_ports) as Port[];
const CORIOLIS: Port = 'coriolis_station';
const DODECAHEDRON: Port = 'dodecahedron_t3';
const OUTPOST: Port = 'orbital_outpost_commercial';

const figures = cargoFigures();
const listOf = (port: Port) => figures.facilities[port].first_port!;
const stopsOf = (port: Port, reach: 50 | 150 = 50): Stops =>
  told.first_ports[port][`within_${reach}`];
const total = (goods: Readonly<Record<string, number>>) =>
  Object.values(goods).reduce((sum, tonnes) => sum + tonnes, 0);

const carrier = (
  id: string,
  capacityT = 24_900,
  stock: Record<string, number> = {},
  otherT = 0,
): CarrierToFill => ({
  id,
  capacityT,
  aboardT: total(stock) + otherT,
  stock,
});
/** What is still needed of a list, with what the carriers hold taken off. */
const needed = (
  list: Readonly<Record<string, number>>,
  carriers: readonly CarrierToFill[] = [],
) =>
  Object.entries(list).map(([symbol, left]) => ({
    symbol,
    left,
    to_buy: Math.max(
      0,
      left - carriers.reduce((sum, one) => sum + (one.stock[symbol] ?? 0), 0),
    ),
  }));
const plan = (port: Port, carriers: CarrierToFill[], reach: 50 | 150 = 50) =>
  loadByLoad(needed(listOf(port), carriers), stopsOf(port, reach), carriers);
const goodsOf = (load: Loads['now'][number]) =>
  Object.fromEntries(load.goods.map((good) => [good.symbol, good.tonnes]));
/** The goods that more than one carrier buys. */
const onTwo = ({ now }: Loads) => {
  const all = now.flatMap((load) => load.goods.map((good) => good.symbol));
  return all.filter((symbol, index) => all.indexOf(symbol) !== index);
};
/** At how many of the stops a load is bought. */
const visits = (load: Loads['now'][number], stops: Stops) =>
  stops.filter((stop) =>
    stop.goods.some(({ symbol }) =>
      load.goods.some((good) => good.symbol === symbol),
    ),
  ).length;

describe('one carrier, load by load', () => {
  it('takes a Coriolis in three loads and a Dodecahedron in eleven, each full', () => {
    const coriolis = plan(CORIOLIS, [carrier('1')]);
    expect(coriolis.count).toBe(3);
    expect(coriolis.now).toHaveLength(1);
    // All of its steel, and the rest of the room from the same station.
    expect(goodsOf(coriolis.now[0])).toEqual({
      steel: listOf(CORIOLIS).steel,
      aluminium: 24_900 - listOf(CORIOLIS).steel,
    });
    expect(visits(coriolis.now[0], stopsOf(CORIOLIS))).toBe(1);

    const dodecahedron = plan(DODECAHEDRON, [carrier('1')]);
    expect(dodecahedron.count).toBe(11);
    expect(goodsOf(dodecahedron.now[0])).toEqual({ steel: 24_900 });
  });

  it('takes an outpost in one, the goods no station in reach sells among them', () => {
    const { count, now } = plan(OUTPOST, [carrier('1')]);
    expect(count).toBe(1);
    expect(goodsOf(now[0])).toEqual(listOf(OUTPOST));
  });

  it('leaves what no station in reach sells for last', () => {
    // CMM composites and three more goods are not within 50 ly here.
    const within = stopsOf(CORIOLIS).flatMap((stop) => stop.goods);
    const near = new Set(within.map((good) => good.symbol));
    expect(near.has('cmmcomposite')).toBe(false);
    const sold = within.reduce((sum, good) => sum + good.tonnes, 0);
    const farT = (capacity: number) =>
      plan(CORIOLIS, [carrier('1', capacity)])
        .now[0].goods.filter((good) => !near.has(good.symbol))
        .reduce((sum, good) => sum + good.tonnes, 0);
    expect(farT(sold)).toBe(0);
    expect(farT(sold + 100)).toBe(100);
  });

  it('goes on with a load that has been begun', () => {
    for (const port of PORTS) {
      const first = plan(port, [carrier('1')]).now[0];
      const [most] = first.goods;
      const begun = plan(port, [
        carrier('1', 24_900, { [most.symbol]: Math.floor(most.tonnes / 2) }),
      ]);
      expect(begun.now[0].aboardT).toBe(Math.floor(most.tonnes / 2));
      expect(goodsOf(begun.now[0])[most.symbol]).toBe(
        most.tonnes - Math.floor(most.tonnes / 2),
      );
      expect(begun.now[0].goods.map((good) => good.symbol).sort()).toEqual(
        first.goods.map((good) => good.symbol).sort(),
      );
    }
  });

  it('stays with the station it has begun at, though a smaller stop would do', () => {
    // 21,901 t of CMM and ceramic composites would fill the room too.
    const { now } = plan(
      DODECAHEDRON,
      [carrier('1', 24_900, { steel: 5_000 })],
      150,
    );
    expect(goodsOf(now[0])).toEqual({ steel: 19_900 });
  });

  it('sends a full one off, and says so when it is full of other things', () => {
    const { steel } = listOf(DODECAHEDRON);
    expect(steel).toBeGreaterThan(24_900);
    // With 300 t of room left it is as good as full.
    const full = plan(DODECAHEDRON, [carrier('1', 24_900, { steel: 24_600 })]);
    expect(full.now).toEqual([
      { id: '1', goods: [], tonnes: 0, aboardT: 24_600 },
    ]);
    expect(full.count).toBe(11);
    expect(
      plan(DODECAHEDRON, [carrier('1', 24_900, { gold: 24_900 })]),
    ).toEqual({ count: null, now: [] });
  });

  it('goes by the tonnes alone when the stations are not known', () => {
    const list = listOf(CORIOLIS);
    const { count, now } = loadByLoad(needed(list), [], [carrier('1')]);
    expect(count).toBe(3);
    expect(now[0].tonnes).toBe(24_900);
    expect(loadByLoad(needed(list), [], [])).toEqual({ count: null, now: [] });
    expect(loadByLoad([], [], [carrier('1')])).toEqual({ count: 0, now: [] });
  });
});

describe('two carriers', () => {
  it('get a good each, and as few stops, where that is possible', () => {
    for (const port of [CORIOLIS, DODECAHEDRON])
      for (const reach of [50, 150] as const) {
        const both = plan(port, [carrier('1'), carrier('2', 18_700)], reach);
        expect(onTwo(both), `${port} within ${reach}`).toEqual([]);
        for (const load of both.now)
          expect(visits(load, stopsOf(port, reach))).toBe(1);
        // Nobody leaves with more than a fiftieth of the room empty.
        expect(both.now[0].tonnes).toBeGreaterThan(24_900 * 0.98);
        expect(both.now[1].tonnes).toBeGreaterThan(18_700 * 0.98);
      }
  });

  it('share out all of an outpost, each good and each stop to one of them', () => {
    for (const reach of [50, 150] as const) {
      const both = plan(
        OUTPOST,
        [carrier('1', 17_000), carrier('2', 9_000)],
        reach,
      );
      expect(both.count).toBe(2);
      expect(onTwo(both)).toEqual([]);
      expect(Object.assign({}, ...both.now.map(goodsOf)) as object).toEqual(
        listOf(OUTPOST),
      );
      if (reach === 50)
        expect(
          both.now.reduce(
            (sum, load) => sum + visits(load, stopsOf(OUTPOST, reach)),
            0,
          ),
        ).toBe(stopsOf(OUTPOST, reach).length);
    }
  });

  it('buy the same good only when there is no other way', () => {
    const list = { steel: 60_000 };
    const stops: Stops = [
      {
        ...stopsOf(DODECAHEDRON)[0],
        goods: [{ symbol: 'steel', tonnes: 60_000, short: false }],
      },
    ];
    const both = loadByLoad(needed(list), stops, [carrier('1'), carrier('2')]);
    expect(both.now.map(goodsOf)).toEqual([
      { steel: 24_900 },
      { steel: 24_900 },
    ]);
    expect(both.count).toBe(3);
  });

  it('take another good each where one alone would fill them both', () => {
    const { steel, titanium } = listOf(DODECAHEDRON);
    const both = loadByLoad(
      needed({ steel, titanium }),
      stopsOf(DODECAHEDRON),
      [carrier('1'), carrier('2')],
    );
    expect(both.now.map(goodsOf)).toEqual([
      { steel: 24_900 },
      { titanium: 24_900 },
    ]);
  });

  it('give what is left to the one that has some of it', () => {
    // Water and food are each sold at a stop of their own.
    const water = { water: 100 };
    const food = { foodcartridges: 10 };
    for (const [one, two] of [
      [water, food],
      [food, water],
    ]) {
      const { now } = plan(OUTPOST, [
        carrier('1', 17_000, one),
        carrier('2', 17_000, two),
      ]);
      expect(goodsOf(now[0])).toHaveProperty(Object.keys(one));
      expect(goodsOf(now[1])).toHaveProperty(Object.keys(two));
    }
  });

  it('take on what each of them has some of already', () => {
    const carriers = [
      carrier('1', 24_900, { titanium: 5_000 }),
      carrier('2', 24_900, { steel: 5_000 }),
    ];
    const both = plan(CORIOLIS, carriers);
    expect(goodsOf(both.now[0])).toHaveProperty('titanium');
    expect(goodsOf(both.now[1])).toHaveProperty('steel');
    expect(onTwo(both)).toEqual([]);
  });

  it('are what the page asks the site about in the journey', () => {
    // haul.json's two carriers, the second as big as the first.
    const mine = haul.carriers.map((one) =>
      carrier(one.carrier_id, 25_000, one.goods as Record<string, number>),
    );
    const goods = needed(listOf(CORIOLIS), mine);
    expect(
      Object.fromEntries(goods.map((good) => [good.symbol, good.to_buy])),
    ).toEqual(told.still_to_buy.goods);
    const { stops } = told.still_to_buy.answer;
    const alone = loadByLoad(goods, stops, mine.slice(0, 1));
    const both = loadByLoad(goods, stops, mine);
    expect(goodsOf(alone.now[0])).toEqual(told.loads.one.goods);
    expect(both.now.map(goodsOf)).toEqual([
      told.loads.both_1.goods,
      told.loads.both_2.goods,
    ]);
  });
});

describe('every way round', () => {
  it('never takes more than there is room for or is needed, and gets there in the loads it said', () => {
    for (const port of PORTS)
      for (const rooms of [[900], [24_900], [7_000, 7_000], [24_900, 1_000]]) {
        let left: Record<string, number> = { ...listOf(port) };
        const carriers = rooms.map((room, index) => carrier(`${index}`, room));
        const said = loadByLoad(needed(left), stopsOf(port), carriers).count!;
        let loads = 0;
        // Each round is delivered, and the next one worked out from what is
        // left, as the page does after a docking.
        while (total(left) > 0) {
          const { now } = loadByLoad(needed(left), stopsOf(port), carriers);
          expect(now.length).toBeGreaterThan(0);
          loads += now.length;
          for (const [index, load] of now.entries()) {
            expect(load.tonnes).toBeLessThanOrEqual(rooms[index]);
            expect(load.tonnes).toBe(total(goodsOf(load)));
            left = { ...left };
            for (const { symbol, tonnes } of load.goods) {
              left[symbol] -= tonnes;
              expect(left[symbol]).toBeGreaterThanOrEqual(0);
            }
          }
        }
        // A load goes with a fiftieth of its room empty at most, so a long
        // job may take that much longer.
        expect(loads).toBeGreaterThanOrEqual(said);
        expect(loads).toBeLessThanOrEqual(Math.ceil(said * 1.03) + 1);
      }
  });

  it('counts no load too many, whichever carrier is named first', () => {
    // After a round of 30,000 t there are 20,000 t left: the large one takes them alone.
    const all = { steel: 50_000 };
    const pair = [carrier('small', 10_000), carrier('large', 20_000)];
    expect(loadByLoad(needed(all), [], pair).count).toBe(3);
    expect(loadByLoad(needed(all), [], pair.toReversed()).count).toBe(3);
    // And with more left than that it takes both.
    const more = { steel: 50_001 };
    expect(loadByLoad(needed(more), [], pair).count).toBe(4);
  });

  it('is worked out in less than a blink', () => {
    for (const port of PORTS) {
      const before = performance.now();
      plan(port, [carrier('1', 17_000), carrier('2', 9_000), carrier('3')]);
      expect(performance.now() - before).toBeLessThan(150);
    }
  });
});

it('a carrier not read for two days is called old', () => {
  const now = Date.parse('2026-12-15T12:00:00Z');
  expect(carrierIsOld('2026-12-14T12:00:00Z', now)).toBe(false);
  expect(carrierIsOld('2026-12-13T11:00:00Z', now)).toBe(true);
  expect(carrierIsOld(null, now)).toBe(false);
});
