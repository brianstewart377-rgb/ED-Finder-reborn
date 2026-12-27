import { describe, expect, it } from 'vitest';
import type { HaulSellersAnswer, HaulStop } from '$lib/api/client';
import told from '../../../../cypress/fixtures/journeys/haul/where-to-buy.json';
import { shareOut, type Flyer } from './share-out';

const ONE: Flyer = { fid: 'F1', name: 'Test Commander One', hold_t: 784 };
const TWO: Flyer = { fid: 'F2', name: 'Test Commander Two', hold_t: 1_232 };
// The recorded search: five stations for one real build.
const real = (told.within_150 as unknown as HaulSellersAnswer).stops;

/** A station that sells these goods, by name and tonnes. */
const stop = (station: string, goods: Record<string, number>): HaulStop =>
  ({
    station: { station_name: station, market_id: station.charCodeAt(0) },
    tonnes: Object.values(goods).reduce((all, one) => all + one, 0),
    goods: Object.entries(goods).map(([name, tonnes]) => ({
      symbol: name.toLowerCase(),
      name,
      tonnes,
      short: false,
    })),
  }) as unknown as HaulStop;
/** "One: A steel 784 (784 t, 1)" */
const says = (stops: readonly HaulStop[], one = ONE, two = TWO) =>
  shareOut(stops, [one, two])?.map(
    (share) =>
      `${share.who.name.split(' ')[2]}: ${share.stops
        .map(
          (at) =>
            `${at.station.station_name} ${at.goods
              .map((good) => `${good.symbol} ${good.tonnes}`)
              .join(', ')}`,
        )
        .join('; ')} (${share.trips})`,
  ) ?? null;
/** Every good at every station, with its tonnes. */
const bought = (stops: readonly HaulStop[]) => {
  const all = new Map<string, number>();
  for (const { station, goods } of stops)
    for (const { symbol, tonnes } of goods) {
      const key = `${station.market_id} ${symbol}`;
      all.set(key, (all.get(key) ?? 0) + tonnes);
    }
  return Object.fromEntries([...all].sort());
};

describe('the shopping, shared out between two who fly', () => {
  it('is a station each, where that fills both ships', () => {
    expect(
      says([stop('A', { Steel: 1_200 }), stop('B', { Titanium: 700 })]),
    ).toEqual(['One: B titanium 700 (1)', 'Two: A steel 1200 (1)']);
  });

  it('is by what each ship holds, so that both are done in the same round', () => {
    // 9,000 t are five rounds, and the smaller ship is needed in four of them.
    const both = shareOut(
      [stop('A', { Steel: 5_000 }), stop('B', { Titanium: 4_000 })],
      [ONE, TWO],
    )!;
    expect(both.map((share) => share.trips)).toEqual([4, 5]);
    expect(both[0].tonnes).toBeLessThanOrEqual(4 * 784);
    expect(both[1].tonnes).toBeLessThanOrEqual(5 * 1_232);
  });

  it('shares one station at the most, and there no good that need not be', () => {
    // Neither station is a load for either of them; the steel of one is.
    expect(
      says([
        stop('A', { Copper: 600, Steel: 780 }),
        stop('B', { Titanium: 616 }),
      ]),
    ).toEqual([
      'One: A steel 780 (1)',
      'Two: A copper 600; B titanium 616 (1)',
    ]);
  });

  it('shares a good only where a full ship asks for it', () => {
    expect(
      says([stop('A', { Steel: 1_000 }), stop('B', { Titanium: 1_016 })]),
    ).toEqual([
      'One: A steel 784 (1)',
      'Two: A steel 216; B titanium 1016 (1)',
    ]);
  });

  it('lets nobody fly for a few tonnes', () => {
    // By stations it would be 784 and 40 for the one, in two trips.
    const [one, two] = shareOut(
      [
        stop('A', { Steel: 824 }),
        stop('B', { Titanium: 1_232 }),
        stop('C', { Copper: 700 }),
      ],
      [ONE, TWO],
    )!;
    for (const { tonnes, trips, who } of [one, two])
      expect(tonnes - (trips - 1) * who.hold_t).toBeGreaterThanOrEqual(
        who.hold_t / 4,
      );
  });

  it('is not offered where one of them is as fast alone', () => {
    expect(says([stop('A', { Steel: 700 })])).toBeNull();
    expect(says([])).toBeNull();
  });

  it('buys all of a real list once, in the fewest rounds, with one station shared at the most', () => {
    const all = real.reduce((total, one) => total + one.tonnes, 0);
    for (const [a, b] of [
      [784, 1_232],
      [1_232, 784],
      [784, 784],
      [400, 1_304],
    ]) {
      const both = shareOut(real, [
        { ...ONE, hold_t: a },
        { ...TWO, hold_t: b },
      ])!;
      expect(bought(both.flatMap((share) => share.stops))).toEqual(
        bought(real),
      );
      expect(Math.max(...both.map((share) => share.trips))).toBe(
        Math.ceil(all / (a + b)),
      );
      expect(
        both.reduce((total, share) => total + share.stops.length, 0),
      ).toBeLessThanOrEqual(real.length + 1);
      for (const share of both)
        expect(share.tonnes).toBe(
          share.stops.reduce((total, one) => total + one.tonnes, 0),
        );
    }
  });

  it('shares out a long list too, without trying every way', () => {
    const many = Array.from({ length: 24 }, (_, at) =>
      stop(String.fromCharCode(65 + at), { Steel: 300 + 10 * at }),
    );
    const both = shareOut(many, [ONE, TWO])!;
    expect(bought(both.flatMap((share) => share.stops))).toEqual(bought(many));
  });
});
