import { describe, expect, it } from 'vitest';
import type { HaulBuild, HaulCarrier, HaulGood } from '$lib/api/client';
import {
  carrierRoom,
  carrierStock,
  fillRest,
  fitCarrier,
  fitSites,
  isUnfinished,
  nextOn,
  stockOn,
  withPlannedOn,
  type CarrierFit,
  type FitSite,
} from './carrier-fit';

const site = (id: number, needs: Record<string, number>): FitSite => ({
  id,
  needs,
});
/** The ids of the sites in the load. */
const inLoad = (fit: CarrierFit) =>
  fit.sites.filter((one) => one.state === 'in').map((one) => one.id);

describe('which whole sites one load of a carrier could finish', () => {
  const sites = [
    site(1, { steel: 1000 }),
    site(2, { steel: 400, water: 100 }),
    site(3, { water: 300 }),
    site(4, { steel: 5000 }),
  ];

  it('takes the most whole sites that fit, then the least to put on', () => {
    const fit = fitCarrier(sites, {}, 1000);
    // Site 1 fits alone (1,000 t) but would use all the room for one site;
    // sites 2 and 3 together are two sites for 800 t.
    expect(inLoad(fit)).toEqual([2, 3]);
    expect(fit.load).toEqual([
      { symbol: 'steel', tonnes: 400, needed: 400, aboard: 0 },
      { symbol: 'water', tonnes: 400, needed: 400, aboard: 0 },
    ]);
    expect(fit.loadT).toBe(800);
    expect(fit.roomT).toBe(1000);
    expect(fit.spareT).toBe(200);
    expect(fit.sites.map((one) => one.state)).toEqual([
      'alone',
      'in',
      'in',
      'too-big',
    ]);
    expect(fit.exact).toBe(true);
  });

  it('says what each site needs in all and what it would add alone', () => {
    const fit = fitCarrier(sites, { steel: 400, water: 50 }, 1000);
    expect(fit.sites.map((one) => [one.id, one.leftT, one.loadT])).toEqual([
      [1, 1000, 600],
      [2, 500, 50],
      [3, 300, 250],
      [4, 5000, 4600],
    ]);
  });

  it('counts what is already aboard once, however many sites want it', () => {
    const two = [site(1, { water: 300 }), site(2, { water: 300 })];
    // 400 t of water is aboard: the first site is covered, the second then
    // needs 200 t more (600 wanted, 400 aboard).
    const tight = fitCarrier(two, { water: 400 }, 199);
    expect(inLoad(tight)).toEqual([1]);
    expect(tight.sites[1].state).toBe('alone');
    expect(tight.sites[1].loadT).toBe(0);
    const enough = fitCarrier(two, { water: 400 }, 200);
    expect(inLoad(enough)).toEqual([1, 2]);
    expect(enough.load).toEqual([
      { symbol: 'water', tonnes: 200, needed: 600, aboard: 400 },
    ]);
    expect(enough.spareT).toBe(0);
  });

  it('takes a site the carrier already covers even when there is no room', () => {
    const fit = fitCarrier(sites, { steel: 400, water: 400 }, 0);
    expect(inLoad(fit)).toEqual([2, 3]);
    expect(fit.load).toEqual([]);
    expect(fit.loadT).toBe(0);
    expect(fit.spareT).toBe(0);
    // Site 1 needs 600 t more steel, which has nowhere to go.
    expect(fit.sites[0].state).toBe('too-big');
  });

  it('keeps `too-big` for a site that will not fit even alone', () => {
    const fit = fitCarrier(sites, {}, 1000);
    expect(fit.sites[3]).toEqual({
      id: 4,
      leftT: 5000,
      loadT: 5000,
      state: 'too-big',
    });
  });

  it('breaks a tie by the least to put on, then by the earlier site', () => {
    // Either of A or B is one site; A needs 90 t, B needs 60 t, C needs 60 t.
    const ties = [site(1, { a: 90 }), site(2, { b: 60 }), site(3, { c: 60 })];
    const fit = fitCarrier(ties, {}, 100);
    // Only one fits (two would be 120 t at the least): the cheapest, and of
    // two equally cheap the earlier in the list.
    expect(inLoad(fit)).toEqual([2]);
    expect(fit.loadT).toBe(60);
  });

  it('always takes the site the top has named, where it fits at all', () => {
    // Each of the two fits alone, and not both: the smaller one by itself.
    const two = [site(1, { steel: 900 }), site(2, { steel: 400 })];
    expect(inLoad(fitCarrier(two, {}, 1000))).toEqual([2]);
    const named = fitCarrier(two, {}, 1000, undefined, 1);
    expect(inLoad(named)).toEqual([1]);
    expect(named.loadT).toBe(900);
    // Also for fewer sites: one load of two others would not finish it.
    const three = [...two, site(3, { water: 500 })];
    expect(inLoad(fitCarrier(three, {}, 1000))).toEqual([2, 3]);
    expect(inLoad(fitCarrier(three, {}, 1000, undefined, 1))).toEqual([1]);
    // And of the loads that hold it the best: the most sites, then the least.
    expect(inLoad(fitCarrier(three, {}, 1400, undefined, 1))).toEqual([1, 2]);
    expect(inLoad(fitCarrier(three, {}, 1400))).toEqual([2, 3]);
    // What is aboard still counts once, and a search that is stopped at once
    // has it all the same.
    const shared = fitCarrier(two, { steel: 400 }, 1000, undefined, 1);
    expect(inLoad(shared)).toEqual([1, 2]);
    expect(shared.loadT).toBe(900);
    expect(inLoad(fitCarrier(three, {}, 1000, 0, 1))).toEqual([1]);
    // One that does not fit, or is not listed, changes nothing.
    expect(inLoad(fitCarrier(two, {}, 800, undefined, 1))).toEqual([2]);
    expect(inLoad(fitCarrier(two, {}, 1000, undefined, 99))).toEqual([2]);
  });

  it('gives an empty answer when there are no sites', () => {
    expect(fitCarrier([], {}, 500)).toEqual({
      sites: [],
      load: [],
      loadT: 0,
      roomT: 500,
      spareT: 500,
      exact: true,
    });
  });

  it('works in whole tonnes and never with negative room', () => {
    expect(fitCarrier(sites, {}, -5).roomT).toBe(0);
    expect(fitCarrier(sites, {}, 10.9).roomT).toBe(10);
  });

  it('lists what to put on most first, and not what is already aboard', () => {
    const fit = fitCarrier(
      [site(1, { steel: 100, water: 300, wine: 50 })],
      { steel: 100, wine: 20 },
      1000,
    );
    expect(fit.load).toEqual([
      { symbol: 'water', tonnes: 300, needed: 300, aboard: 0 },
      { symbol: 'wine', tonnes: 30, needed: 50, aboard: 20 },
    ]);
  });

  it('is not caught out by a good named like a built-in property', () => {
    const fit = fitCarrier(
      [site(1, { constructor: 10, toString: 10 })],
      {},
      15,
    );
    expect(fit.sites[0]).toMatchObject({ loadT: 20, state: 'too-big' });
    const roomy = fitCarrier([site(1, { constructor: 10 })], {}, 15);
    expect(roomy.load).toEqual([
      { symbol: 'constructor', tonnes: 10, needed: 10, aboard: 0 },
    ]);
  });

  it('stops at its step limit and says it may not have found the best', () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      site(index, { [`good${index % 3}`]: 10 + index }),
    );
    const fit = fitCarrier(many, {}, 200, 5);
    expect(fit.exact).toBe(false);
    expect(fit.loadT).toBeLessThanOrEqual(200);
    // Whatever it found still fits the room.
    const taken = fit.sites.filter((one) => one.state === 'in');
    expect(taken.length).toBeGreaterThanOrEqual(0);
    expect(fit.spareT).toBe(200 - fit.loadT);
  });

  it('agrees with trying every combination of sites', () => {
    // A small seeded generator, so the same cases run every time.
    let seed = 12345;
    const random = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const goods = ['a', 'b', 'c', 'd', 'e'];
    for (let round = 0; round < 300; round += 1) {
      const count = 1 + Math.floor(random() * 8);
      const many = Array.from({ length: count }, (_, id) =>
        site(
          id,
          Object.fromEntries(
            goods
              .filter(() => random() < 0.6)
              .map((good) => [good, 1 + Math.floor(random() * 40)]),
          ),
        ),
      );
      const stock = Object.fromEntries(
        goods.map((good) => [good, Math.floor(random() * 50)]),
      );
      const room = Math.floor(random() * 200);
      // Every combination, written out the slow way.
      let wanted = { count: -1, load: 0, set: [] as number[] };
      for (let mask = 0; mask < 1 << count; mask += 1) {
        const set = many.map((_, i) => i).filter((i) => mask & (1 << i));
        const total: Record<string, number> = {};
        for (const i of set)
          for (const [good, tonnes] of Object.entries(many[i].needs))
            total[good] = (total[good] ?? 0) + tonnes;
        const load = goods.reduce(
          (sum, good) =>
            sum + Math.max(0, (total[good] ?? 0) - (stock[good] ?? 0)),
          0,
        );
        if (load > room) continue;
        const better =
          set.length > wanted.count ||
          (set.length === wanted.count &&
            (load < wanted.load ||
              (load === wanted.load &&
                set.join() < wanted.set.join() &&
                set.some((v, k) => v !== wanted.set[k]))));
        if (better) wanted = { count: set.length, load, set };
      }
      const fit = fitCarrier(many, stock, room);
      expect(inLoad(fit).length).toBe(wanted.count);
      expect(fit.loadT).toBe(wanted.load);
      expect(fit.exact).toBe(true);
    }
  });
});

describe('fill the rest: goods of the sites left out, for the room that remains', () => {
  // Two later sites in one system: each fits alone, and not both.
  const small = site(1, { steel: 6_000, titanium: 3_879 });
  const big = site(2, { steel: 12_000, aluminium: 7_000, water: 2_295 });
  const ROOM = 24_660;
  const rest = (
    sites: readonly FitSite[],
    stock: Record<string, number>,
    room: number,
  ) => fillRest(fitCarrier(sites, stock, room), sites, stock);

  it('puts the most of a left-out site on first, and cuts the last good to what fits', () => {
    const fit = fitCarrier([small, big], {}, ROOM);
    expect(inLoad(fit)).toEqual([1]);
    expect(fit.spareT).toBe(14_781);
    const filled = fillRest(fit, [small, big], {})!;
    // 12,000 t of steel, then 2,781 t of the 7,000 t of aluminium.
    expect(filled.sites).toEqual([{ id: 2, tonnes: 14_781, ofT: 21_295 }]);
    expect(filled.restT).toBe(14_781);
    expect(filled.loadT).toBe(ROOM);
    expect(filled.spareT).toBe(0);
    expect(filled.load.map((line) => [line.symbol, line.tonnes])).toEqual([
      ['steel', 18_000],
      ['titanium', 3_879],
      ['aluminium', 2_781],
    ]);
    expect(filled.load.reduce((sum, line) => sum + line.tonnes, 0)).toBe(ROOM);
  });

  it('takes the left-out sites in the order given, which is the page’s', () => {
    const third = site(3, { water: 30_000 });
    const filled = rest([small, third, big], {}, ROOM)!;
    expect(filled.sites).toEqual([{ id: 3, tonnes: 14_781, ofT: 30_000 }]);
    const other = rest([small, big, third], {}, ROOM)!;
    expect(other.sites).toEqual([{ id: 2, tonnes: 14_781, ofT: 21_295 }]);
    // The room goes on to the next one when a site is short of it.
    const little = site(4, { water: 500 });
    const huge = site(5, { steel: 90_000 });
    const more = rest([huge, little, third], { water: 450 }, 1_000)!;
    expect(more.sites).toEqual([{ id: 5, tonnes: 950, ofT: 90_000 }]);
    expect(more.loadT).toBe(1_000);
  });

  it('counts what is aboard once: a good the carriers hold adds nothing', () => {
    // 5,000 t of steel is aboard: the small site uses 4,000 t of it, and the
    // big one gets the other 1,000 t before anything is bought for it.
    const sites = [site(1, { steel: 4_000 }), site(2, { steel: 9_000 })];
    const stock = { steel: 5_000 };
    const fit = fitCarrier(sites, stock, 3_000);
    expect(inLoad(fit)).toEqual([1]);
    expect(fit.loadT).toBe(0);
    const filled = fillRest(fit, sites, stock)!;
    expect(filled.sites).toEqual([{ id: 2, tonnes: 3_000, ofT: 8_000 }]);
    expect(filled.load).toEqual([
      { symbol: 'steel', tonnes: 3_000, needed: 8_000, aboard: 5_000 },
    ]);
    // And not twice over. (A search that looked at every way leaves room for
    // part of one site only, so this answer is made by hand, as one that was
    // stopped early could be.) Of two left-out sites that want the same good,
    // the 300 t aboard covers the first one's 200 t and only 100 t of the
    // second's.
    const left = [site(2, { steel: 200, tea: 50 }), site(3, { steel: 200 })];
    const early: CarrierFit = {
      ...fitCarrier([], {}, 500),
      sites: left.map((one) => ({
        id: one.id,
        leftT: 0,
        loadT: 0,
        state: 'alone',
      })),
      exact: false,
    };
    expect(fillRest(early, left, { steel: 300 })!.sites).toEqual([
      { id: 2, tonnes: 50, ofT: 50 },
      { id: 3, tonnes: 100, ofT: 100 },
    ]);
    // A site the answer does not know is not touched.
    expect(fillRest({ ...early, sites: [] }, left, {})).toBeNull();
  });

  it('is nothing where there is no room, or every site is in the load', () => {
    expect(rest([small, big], {}, 9_879)).toBeNull();
    expect(rest([small, big], {}, 100_000)).toBeNull();
    expect(rest([], {}, 1_000)).toBeNull();
  });
});

describe('the figures the page gives the calculation', () => {
  const carrier: HaulCarrier = {
    carrier_id: '3700000011',
    callsign: 'ABC-011',
    commander_name: 'Test Commander One',
    counted_t: 340,
    capacity_t: 25_000,
  };
  const good = (
    symbol: string,
    left: number,
    by_carrier: Record<string, number> = {},
  ): HaulGood => ({
    symbol,
    required: left,
    provided: 0,
    left,
    carrier: null,
    to_buy: left,
    by_carrier,
  });
  const build = (id: number, goods: HaulGood[]): HaulBuild => ({
    market_id: id,
    read_at: '2026-12-14T10:00:00Z',
    progress: 0.5,
    needs: {
      goods,
      left_t: goods.reduce((sum, one) => sum + one.left, 0),
      to_buy_t: 0,
    },
  });

  it('gives a carrier the room it can hold less what Haul counts aboard', () => {
    expect(carrierRoom(carrier)).toBe(24_660);
    expect(carrierRoom({ ...carrier, counted_t: 25_000 })).toBe(0);
    // More counted than it can hold means one figure is out of date: no
    // negative room.
    expect(carrierRoom({ ...carrier, counted_t: 26_000 })).toBe(0);
  });

  it('counts what the game says is aboard where Haul knows only part of it', () => {
    // 300 t typed, on a carrier with 15,000 t of other things.
    const typed = { ...carrier, counted_t: 300, aboard_t: 15_000 };
    expect(carrierRoom(typed)).toBe(10_000);
    expect(carrierRoom({ ...typed, aboard_t: 100 })).toBe(24_700);
  });

  it('gives no room while the site does not know what the carrier can hold', () => {
    expect(carrierRoom({ ...carrier, capacity_t: null })).toBeNull();
    const { capacity_t: _gone, ...without } = carrier;
    void _gone;
    expect(carrierRoom(without)).toBeNull();
  });

  it('counts a build as finished when no good has anything left', () => {
    expect(isUnfinished(build(10, [good('steel', 300)]))).toBe(true);
    expect(isUnfinished(build(10, [good('steel', 0), good('water', 5)]))).toBe(
      true,
    );
    expect(isUnfinished(build(10, [good('steel', 0)]))).toBe(false);
    expect(isUnfinished(build(10, []))).toBe(false);
  });

  it('turns builds into sites, leaving out a good with nothing left', () => {
    const sites = fitSites([
      build(10, [good('steel', 300), good('water', 0)]),
      build(11, []),
    ]);
    expect(sites).toEqual([
      { id: 10, needs: { steel: 300 } },
      { id: 11, needs: {} },
    ]);
  });

  it("reads each good's stock on the one carrier asked about", () => {
    const stock = carrierStock(
      [
        build(10, [
          good('steel', 300, { '3700000011': 120, '3700000012': 80 }),
          good('water', 50),
        ]),
        build(11, [good('steel', 40, { '3700000011': 120, '3700000012': 80 })]),
      ],
      carrier,
    );
    expect(stock).toEqual({ steel: 120, water: 0 });
  });

  it('adds up what several carriers hold', () => {
    const builds = [
      build(10, [good('steel', 300, { '3700000011': 120, '3700000012': 80 })]),
    ];
    const other = { ...carrier, carrier_id: '3700000012' };
    expect(stockOn(builds, [carrier, other])).toEqual({ steel: 200 });
    expect(stockOn(builds, [other])).toEqual({ steel: 80 });
  });

  it('keeps a figure one build lists when another build that wants the same good does not', () => {
    const listing = build(10, [good('steel', 300, { '3700000011': 120 })]);
    const silent = build(11, [good('steel', 40)]);
    // Whichever comes last, the figure is kept.
    expect(carrierStock([listing, silent], carrier)).toEqual({ steel: 120 });
    expect(carrierStock([silent, listing], carrier)).toEqual({ steel: 120 });
  });

  it('copes with a good named like a built-in property', () => {
    const stock = carrierStock(
      [
        build(10, [
          good('constructor', 10, { '3700000011': 7 }),
          good('__proto__', 10, { '3700000011': 5 }),
          good('toString', 10),
        ]),
      ],
      carrier,
    );
    expect(Object.keys(stock).sort()).toEqual([
      '__proto__',
      'constructor',
      'toString',
    ]);
    expect(Object.getOwnPropertyDescriptor(stock, 'constructor')?.value).toBe(
      7,
    );
    expect(Object.getOwnPropertyDescriptor(stock, '__proto__')?.value).toBe(5);
    expect(Object.getOwnPropertyDescriptor(stock, 'toString')?.value).toBe(0);
  });
});

describe('planned builds on top of the real sites', () => {
  const real = [site(1, { steel: 1000 })];
  const fitOf = (
    planned: FitSite[],
    room: number,
    stock: Record<string, number> = {},
    sites: FitSite[] = real,
  ) => withPlannedOn(fitCarrier(sites, stock, room), sites, planned, stock);

  it('never push out a site that is being built', () => {
    // Two small ones would be more sites for less to load.
    const small = [site(-1, { water: 300 }), site(-2, { water: 300 })];
    const fit = fitOf(small, 1000);
    expect(inLoad(fit)).toEqual([1]);
    expect(fit.sites.map((one) => one.state)).toEqual(['in', 'alone', 'alone']);
    expect(fit.spareT).toBe(0);
  });

  it('go on in the plan’s order, each where it fits whole', () => {
    const fit = fitOf(
      [
        site(-1, { water: 300 }),
        site(-2, { water: 5000 }),
        site(-3, { steel: 150 }),
        site(-4, { steel: 100 }),
      ],
      1500,
    );
    expect(inLoad(fit)).toEqual([1, -1, -3]);
    expect(fit.sites.map((one) => one.state)).toEqual([
      'in',
      'in',
      'too-big',
      'in',
      'alone',
    ]);
    expect(fit.load).toEqual([
      { symbol: 'steel', tonnes: 1150, needed: 1150, aboard: 0 },
      { symbol: 'water', tonnes: 300, needed: 300, aboard: 0 },
    ]);
    expect([fit.loadT, fit.spareT]).toEqual([1450, 50]);
  });

  it('share what is aboard with the real sites, once', () => {
    const fit = fitOf([site(-1, { steel: 300 })], 1000, { steel: 1100 });
    expect(fit.load).toEqual([
      { symbol: 'steel', tonnes: 200, needed: 1300, aboard: 1100 },
    ]);
    expect([fit.loadT, fit.spareT]).toEqual([200, 800]);
    // By itself it would need nothing more.
    expect(fit.sites[1]).toEqual({ id: -1, leftT: 300, loadT: 0, state: 'in' });
  });

  it('stay out while the load finishes none of the real sites', () => {
    expect(inLoad(fitOf([site(-1, { water: 100 })], 900))).toEqual([]);
    expect(inLoad(fitOf([site(-1, { water: 100 })], 900, {}, []))).toEqual([
      -1,
    ]);
  });
});

describe("the plan's next builds for the room that is left", () => {
  const loaded = [site(1, { steel: 1000 })];

  it('are offered in its order, each with what it adds on top of the ones before', () => {
    const steps = [
      site(-1, { steel: 200, water: 100 }),
      site(-2, { steel: 400 }),
      site(-3, { water: 1 }),
    ];
    // 1,150 t of steel is aboard: the first site leaves 150 t of it.
    expect(nextOn(loaded, steps, { steel: 1150 }, 600)).toEqual({
      fits: [
        { id: -1, addsT: 150 },
        { id: -2, addsT: 400 },
      ],
      short: null,
    });
  });

  it('end at the first that does not fit: no smaller one after it', () => {
    const steps = [site(-1, { steel: 700 }), site(-2, { water: 10 })];
    expect(nextOn(loaded, steps, {}, 699)).toEqual({
      fits: [],
      short: { id: -1, addsT: 700 },
    });
    expect(nextOn(loaded, steps.toReversed(), {}, 699)).toEqual({
      fits: [{ id: -2, addsT: 10 }],
      short: null,
    });
  });

  it('are none without a plan', () => {
    expect(nextOn(loaded, [], {}, 5000)).toEqual({ fits: [], short: null });
  });
});
