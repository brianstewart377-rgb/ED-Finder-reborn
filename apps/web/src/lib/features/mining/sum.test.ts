// The sum of the merits, and what it goes by. The prices are real ones, as Spansh had
// them on 1 January 2027.
import { describe, expect, it } from 'vitest';
import type { MiningPort, MiningRing } from '$lib/api/client';
import { ownRates } from './my-rates';
import { CREDITS_A_MERIT, PUT_ON_AT_MOST, STRENGTHENING } from './rates';
import {
  creditsAMerit,
  isFloor,
  isLastWeeks,
  loadsOf,
  meritsFor,
  ratesFor,
  standsOf,
  weekBegan,
} from './sum';

const ring = (
  type: string,
  hotspots: Record<string, number> = {},
): MiningRing => ({
  name: 'Bolg 1 A Ring',
  body: 'Bolg 1',
  type,
  reserve: 'Pristine',
  arrival_ls: 400,
  mapped: true,
  hotspots: Object.entries(hotspots).map(([good, count]) => ({ good, count })),
});
const port = (
  ...goods: [good: string, price: number, demand: number][]
): MiningPort => ({
  market_id: '128000000',
  name: 'Moxon’s Mojo',
  type: 'Orbis Starport',
  pad: 'L',
  arrival_ls: 300,
  settlement: false,
  seen_at: '2027-01-01T20:42:41Z',
  goods: goods.map(([good, sell_price, demand]) => ({
    good,
    name: good,
    sell_price,
    demand,
  })),
});
const tons = (load: ReturnType<typeof loadsOf>[number]) =>
  Object.fromEntries(load.goods.map((good) => [good.good, good.tons]));

/** What is known of the rank alone, and no sale of their own. */
const ofRank = (rank: number | null) =>
  ownRates(
    rank === null
      ? { rates: [], here: [] }
      : {
          ranks: [
            {
              power: 'Edmund Mahon',
              journal_fid: 'F1000001',
              rank,
              at: '2027-01-01T18:05:00Z',
            },
          ],
        },
    'Edmund Mahon',
    'F1000001',
  );

describe('the credits for one merit', () => {
  const USUAL = [2_560, 2_560];
  const BOTH = [4_100, 2_560];
  const LESS = [4_100, 4_100];
  const RANKS = [20, 84, 85, 104, null];
  // The plugin's own test has the same 35 cases (tests/test_plugin_mining.py).
  it.each([
    [0.2, [USUAL, USUAL, BOTH, BOTH, USUAL]],
    [0.99, [USUAL, USUAL, BOTH, BOTH, USUAL]],
    [1, [BOTH, BOTH, BOTH, BOTH, BOTH]],
    [2.99, [BOTH, BOTH, BOTH, BOTH, BOTH]],
    [3, [BOTH, BOTH, LESS, LESS, BOTH]],
    [3.7, [BOTH, BOTH, LESS, LESS, BOTH]],
    [null, [BOTH, BOTH, BOTH, BOTH, BOTH]],
  ])(
    'go by the progress %s and the rank: 20, 84, 85, 104, not known',
    (control_progress, each) =>
      expect(
        RANKS.map((rank) =>
          creditsAMerit(
            ratesFor(standsOf({ control_progress }), '1', ofRank(rank)),
          ),
        ),
      ).toEqual(each),
  );
  it('are the usual just short of its level, and not known by what cannot be', () => {
    const by = (control_progress: number) =>
      creditsAMerit(ratesFor(standsOf({ control_progress })));
    expect(by(-0.0069)).toEqual(USUAL);
    // The huge number that the game writes for one below 0, not put right.
    expect(by(12_271.297)).toEqual(BOTH);
  });
  it('have only a floor in a free system: Frontier’s percentages at their worst', () => {
    const worst = (1 + STRENGTHENING) * (1 + PUT_ON_AT_MOST);
    for (const [rank, home, least] of [
      [null, CREDITS_A_MERIT.usual, 2_200],
      [84, CREDITS_A_MERIT.usual, 2_200],
      [85, CREDITS_A_MERIT.less, 3_500],
    ] as const) {
      const rates = ratesFor('free', '1', ofRank(rank));
      expect(isFloor(rates)).toBe(true);
      expect(rates[0].credits).toBe(least);
      // Never more merits than they come to.
      expect(least).toBeGreaterThanOrEqual(home * worst);
      expect(least - home * worst).toBeLessThan(100);
    }
  });
  it('give merits to the nearest hundred, the least first', () => {
    expect(meritsFor(51_456_000, ratesFor('near'))).toEqual([20_100, 20_100]);
    expect(meritsFor(51_456_000, ratesFor('past'))).toEqual([12_600, 20_100]);
  });
  it('give no more than the least where that is all that is known', () => {
    expect(meritsFor(51_456_000, ratesFor('free'))).toEqual([23_300, 23_300]);
    expect(meritsFor(219_900, ratesFor('free'))).toEqual([0, 0]);
  });
});

describe('the powers’ week', () => {
  // A Friday.
  const now = Date.parse('2027-01-01T22:30:00Z');
  it('goes by weeks that begin on a Thursday at 07:00', () => {
    const began = (at: string) =>
      new Date(weekBegan(Date.parse(at))).toISOString();
    expect(began('2027-01-07T06:59:59Z')).toBe('2026-12-31T07:00:00.000Z');
    expect(began('2027-01-07T07:00:00Z')).toBe('2027-01-07T07:00:00.000Z');
    expect(began('2026-12-25T12:00:00Z')).toBe('2026-12-24T07:00:00.000Z');
    expect(isLastWeeks('not a time', now)).toBe(true);
  });
});

describe('a full hold', () => {
  const buys = port(
    ['platinum', 222_643, 920],
    ['osmium', 195_747, 1_159],
    ['gold', 55_894, 21_741],
    ['silver', 49_263, 2_942],
    ['samarium', 36_494, 6_462],
  );
  it('from a hotspot is most of that, with the best paid of the rest', () => {
    const [load] = loadsOf(
      ring('Metallic', { platinum: 2 }),
      buys,
      192,
      'laser',
    );
    expect(tons(load)).toEqual({
      platinum: 143,
      osmium: 24,
      gold: 16,
      silver: 9,
    });
    expect(load.hotspots).toBe(2);
    expect(load.credits).toBe(
      143 * 222_643 + 24 * 195_747 + 16 * 55_894 + 9 * 49_263,
    );
    expect(load.holds).toBe(true);
    expect(load.little).toBe(false);
  });
  it('without a hotspot has none of what needs one', () => {
    const loads = loadsOf(ring('Metallic'), buys, 192, 'laser');
    expect(loads).toHaveLength(1);
    expect(tons(loads[0])).toEqual({
      osmium: 48,
      gold: 48,
      silver: 48,
      samarium: 48,
    });
    expect(loads[0].hotspots).toBe(0);
  });
  it('counts only the tons that are wanted', () => {
    const [load] = loadsOf(
      ring('Metallic', { platinum: 1 }),
      port(['platinum', 200_000, 60], ['gold', 50_000, 4_000]),
      192,
      'laser',
    );
    expect(tons(load)).toEqual({ platinum: 168, gold: 24 });
    expect(load.credits).toBe(60 * 200_000 + 24 * 50_000);
    expect(load.holds).toBe(false);
    expect(load.little).toBe(false);
  });
  it('says so where less than a quarter of it is wanted', () => {
    const spot = ring('Metallic', { platinum: 1 });
    const wants = (demand: number) =>
      loadsOf(spot, port(['platinum', 200_000, demand]), 192, 'laser')[0]
        .little;
    expect([wants(47), wants(48)]).toEqual([true, false]);
  });
  it('holds its price from four times what is brought', () => {
    const spot = ring('Icy', { bromellite: 1 });
    const holds = (demand: number) =>
      loadsOf(spot, port(['bromellite', 40_000, demand]), 100, 'laser')[0]
        .holds;
    expect([holds(399), holds(400)]).toEqual([false, true]);
  });
  it('is never sold where 1 t is wanted: that port sells it itself', () => {
    expect(
      loadsOf(
        ring('Metallic', { platinum: 1 }),
        port(['platinum', 200_000, 1], ['gold', 50_000, 0]),
        192,
        'all',
      ),
    ).toEqual([]);
  });
  it('of platinum in a metal-rich ring is core mining, and not lasers', () => {
    const rich = ring('Metal Rich', { platinum: 2 });
    const sells = port(['platinum', 221_477, 780]);
    expect(loadsOf(rich, sells, 192, 'laser')).toEqual([]);
    const [core] = loadsOf(rich, sells, 192, 'core');
    expect(tons(core)).toEqual({ platinum: 192 });
    expect(core.core).toBe(true);
  });
  it('is from a core only where there is a hotspot of it', () => {
    const rocky = ring('Rocky', { monazite: 4 });
    const sells = port(
      ['monazite', 406_320, 6_910],
      ['musgravite', 596_086, 900],
    );
    expect(loadsOf(rocky, sells, 192, 'laser')).toEqual([]);
    expect(loadsOf(rocky, sells, 192, 'core').map(tons)).toEqual([
      { monazite: 192 },
    ]);
  });
  it('mined either way is offered both ways', () => {
    const spot = ring('Metallic', { platinum: 1, rhodplumsite: 1 });
    const sells = port(
      ['platinum', 220_000, 900],
      ['rhodplumsite', 190_571, 800],
    );
    expect(
      loadsOf(spot, sells, 192, 'all').map((load) => [
        load.goods[0].good,
        load.core,
      ]),
    ).toEqual([
      ['platinum', false],
      ['platinum', true],
      ['rhodplumsite', true],
    ]);
  });
});
