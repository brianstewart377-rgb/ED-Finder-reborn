// The sum of the merits, and what it goes by. The prices are real ones, as Spansh had
// them on 1 January 2027.
import { describe, expect, it } from 'vitest';
import type { MiningPort, MiningRing } from '$lib/api/client';
import {
  CREDITS_A_MERIT,
  CREDITS_A_MERIT_FREE,
  SLIDE,
  STRENGTHENING,
} from './rates';
import {
  creditsAMerit,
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

describe('the credits for one merit', () => {
  it('are the two that were measured, and both where it is not known which', () => {
    expect(creditsAMerit(ratesFor('attacked'))).toEqual([2_560, 2_560]);
    expect(creditsAMerit(ratesFor('quiet'))).toEqual([4_100, 4_100]);
    expect(creditsAMerit(ratesFor('unknown'))).toEqual([4_100, 2_560]);
  });
  it("lie as far apart as Frontier's own two ends, one after the other", () => {
    const { attacked, quiet } = CREDITS_A_MERIT;
    expect(quiet / attacked).toBeCloseTo(
      (1 + SLIDE.attacked) / (1 + SLIDE.quiet),
      1,
    );
  });
  it('are worked out for a free system, from either of them alike', () => {
    expect(CREDITS_A_MERIT_FREE).toBe(2_150);
    for (const how of ['attacked', 'quiet'] as const)
      expect(
        CREDITS_A_MERIT[how] * (1 + STRENGTHENING) * (1 + SLIDE[how]),
      ).toBeCloseTo(CREDITS_A_MERIT_FREE, -2);
    expect(creditsAMerit(ratesFor('free'))).toEqual([2_150, 2_150]);
  });
  it('give merits to the nearest hundred, the least first', () => {
    expect(meritsFor(51_456_000, ratesFor('attacked'))).toEqual([
      20_100, 20_100,
    ]);
    expect(meritsFor(51_456_000, ratesFor('unknown'))).toEqual([
      12_600, 20_100,
    ]);
    expect(meritsFor(51_456_000, ratesFor('free'))).toEqual([23_900, 23_900]);
  });
});

describe('how a system stands', () => {
  // A Friday.
  const now = Date.parse('2027-01-01T22:30:00Z');
  // The plugin's own test has the same cases, one for one: the two say the same of a
  // system (tests/test_plugin_mining.py).
  it.each([
    [0, 0, '2027-01-01T21:48:52Z', 'quiet'],
    [20_000, 1_999, '2027-01-01T21:48:52Z', 'quiet'],
    [20_000, 2_000, '2027-01-01T21:48:52Z', 'unknown'],
    [27_385, 119_532, '2027-01-01T21:48:52Z', 'attacked'],
    [20_000, 10_000, '2027-01-01T21:48:52Z', 'attacked'],
    [20_001, 10_000, '2027-01-01T21:48:52Z', 'unknown'],
    [0, 9_999, '2027-01-01T21:48:52Z', 'unknown'],
    [null, null, '2027-01-01T21:48:52Z', 'unknown'],
    [0, 0, '2026-12-31T06:59:00Z', 'unknown'],
    // The week's first day says nothing, either way.
    [0, 0, '2026-12-31T07:01:00Z', 'unknown'],
    [0, 0, '2027-01-01T06:59:59Z', 'unknown'],
    [0, 0, '2027-01-01T07:00:00Z', 'quiet'],
    [20_000, 1_999, '2026-12-31T19:00:00Z', 'unknown'],
    [20_000, 10_000, '2026-12-31T19:00:00Z', 'unknown'],
    [0, 21_541, '2027-01-01T06:59:59Z', 'unknown'],
    [0, 21_541, '2027-01-01T07:00:00Z', 'attacked'],
  ])(
    '%i for it and %i against it, seen %s: %s',
    (reinforcement, undermining, power_seen_at, stands) =>
      expect(standsOf({ reinforcement, undermining, power_seen_at }, now)).toBe(
        stands,
      ),
  );
  it('says nothing by a large number alone, or where nobody says when', () => {
    const week = (
      reinforcement: number,
      undermining: number,
      power_seen_at: string | null = '2027-01-01T21:48:52Z',
    ) => standsOf({ reinforcement, undermining, power_seen_at }, now);
    expect(week(3_000_000, 250_000)).toBe('quiet');
    expect(week(0, 0, null)).toBe('unknown');
  });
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
