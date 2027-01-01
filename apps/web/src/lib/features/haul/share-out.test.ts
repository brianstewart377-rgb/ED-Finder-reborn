import { describe, expect, it } from 'vitest';
import type { HaulSellersAnswer, HaulStop, MyRoute } from '$lib/api/client';
import told from '../../../../cypress/fixtures/journeys/haul/where-to-buy.json';
import { stopsOf } from '$lib/features/route/my-route.svelte';
import { tripsTogether } from './haul';
import {
  flyersOf,
  isFlown,
  shareOut,
  sharesSent,
  type Flyer,
  type Share,
} from './share-out';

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

  it('flies no trip more than it takes, though a station each would be simpler', () => {
    // A station each is two trips for both; three do.
    const both = shareOut(
      [stop('A', { Steel: 1_200 }), stop('B', { Titanium: 1_700 })],
      [ONE, TWO],
    )!;
    expect(both[0].trips + both[1].trips).toBe(3);
  });

  it('lets nobody fly for a few tonnes', () => {
    // A station each is a second trip of the one for 16 t.
    const both = shareOut(
      [stop('A', { Steel: 800 }), stop('B', { Titanium: 2_464 })],
      [ONE, TWO],
    )!;
    for (const { tonnes, trips, who } of both)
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
      // "Together, up to N each" at Haul's top is the same figure.
      expect(Math.max(...both.map((share) => share.trips))).toBe(
        tripsTogether(all, [a, b]),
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

describe('a good that a station has too little of', () => {
  // One station with all there is of the aluminium, and enough of the rest.
  const { station, ...rest } = stop('A', { Aluminium: 1_900, Steel: 100 });
  const short: HaulStop = {
    ...rest,
    station,
    goods: rest.goods.map((good) => ({
      ...good,
      short: good.symbol === 'aluminium',
    })),
  };
  const saidShort = (shares: readonly Share[]) =>
    shares.map((share) =>
      share.stops.flatMap((one) =>
        one.goods.flatMap((good) =>
          good.short ? [[good.symbol, good.tonnes]] : [],
        ),
      ),
    );

  it('is all the station has only for the one who takes all of it', () => {
    const both = shareOut([short], [ONE, TWO])!;
    expect(
      both.map((share) => share.stops[0].goods.map((good) => good.symbol)),
    ).toEqual([['aluminium'], ['aluminium', 'steel']]);
    expect(saidShort(both)).toEqual([[], []]);
    // The same once their stops are in EDMC.
    const lists = both.map((share): MyRoute => ({
      route_id: share.who.fid,
      kind: 'buying',
      commander: share.who.fid,
      stops: stopsOf({ stops: share.stops }),
      done: 0,
      sent_at: '2026-12-23T14:00:00Z',
    }));
    expect(saidShort(sharesSent([short], lists, [ONE, TWO])!)).toEqual([
      [],
      [],
    ]);
    // With a station each, the one at this one takes all there is.
    const whole = shareOut([short, stop('B', { Water: 700 })], [ONE, TWO])!;
    expect(saidShort(whole)).toEqual([[], [['aluminium', 1_900]]]);
  });
});

describe('whose the stops are, once they are sent', () => {
  const both: [Flyer, Flyer] = [ONE, TWO];
  const [mine, theirs] = shareOut(real, both)!;
  const site = {
    system_id64: '3932277478106',
    system: 'Shinrarta Dezhra',
    market_id: 9,
    station: 'Test Site',
    goods: [],
  };
  const list = (share: Share, more: Partial<MyRoute> = {}): MyRoute => ({
    route_id: share.who.fid,
    kind: 'buying',
    commander: share.who.fid,
    stops: stopsOf({ stops: share.stops }, [site]),
    done: 0,
    sent_at: '2026-12-23T14:00:00Z',
    ...more,
  });

  it('is as they were shared out, though a ship is another since, until both are through', () => {
    expect(
      sharesSent(
        real,
        [list(theirs), list(mine)],
        [{ ...ONE, hold_t: 400 }, TWO],
      )?.map((share) => [share.who.fid, share.tonnes]),
    ).toEqual([
      ['F1', mine.tonnes],
      ['F2', theirs.tonnes],
    ]);
    const through = (share: Share) =>
      list(share, { done: share.stops.length + 1 });
    expect(
      sharesSent(real, [list(theirs), through(mine)], both),
    ).not.toBeNull();
    expect(sharesSent(real, [through(theirs), through(mine)], both)).toBeNull();
  });

  it('is no share where both have it all, one has none, or it is for something else', () => {
    const all = (share: Share) => list({ ...share, stops: [...real] });
    expect(sharesSent(real, [all(mine), all(theirs)], both)).toBeNull();
    expect(sharesSent(real, [list(mine)], both)).toBeNull();
    expect(
      sharesSent(real, [list(mine), list(theirs, { kind: 'trip' })], both),
    ).toBeNull();
    expect(
      sharesSent(real.slice(1), [list(mine), list(theirs)], both),
    ).toBeNull();
  });

  it('is still flown while either has a part of it ahead, whatever became of the other', () => {
    const flown = (...lists: MyRoute[]) => isFlown(real, lists, both);
    expect(flown(list(theirs))).toBe(true);
    expect(flown(list(mine), list(theirs, { kind: 'trip' }))).toBe(true);
    expect(flown(list({ ...mine, stops: [...real] }))).toBe(true);
    expect(flown()).toBe(false);
    expect(flown(list(theirs, { done: theirs.stops.length + 1 }))).toBe(false);
    expect(flown(list(theirs, { kind: 'trip' }))).toBe(false);
    expect(flown(list(theirs, { commander: 'F3' }))).toBe(false);
    // Another station, more of a good, or nothing to buy at all.
    expect(isFlown(real.slice(1), [list({ ...mine, stops: real })], both)).toBe(
      false,
    );
    const [first, ...rest] = real;
    const more = first.goods.map((one) => ({ ...one, tonnes: one.tonnes + 1 }));
    expect(
      flown(list({ ...mine, stops: [{ ...first, goods: more }, ...rest] })),
    ).toBe(false);
    expect(flown(list(mine, { stops: [site] }))).toBe(false);
  });

  it('is for two whose hold is known and hauls, by their names whoever flew last', () => {
    const commanders = [TWO, ONE].map((one) => ({
      journal_fid: one.fid,
      commander_name: one.name,
    }));
    const hold = ({ name, hold_t }: Flyer) => ({
      commander_name: name,
      hold_size_t: hold_t,
      hold_size_at: '2026-12-26T20:00:00Z',
    });
    expect(flyersOf(commanders, [hold(TWO), hold(ONE)])).toEqual([ONE, TWO]);
    expect(flyersOf(commanders, [hold(ONE)])).toBeNull();
    expect(
      flyersOf(commanders, [hold(ONE), hold({ ...TWO, hold_t: 4 })]),
    ).toBeNull();
    expect(flyersOf(commanders.slice(1), [hold(ONE)])).toBeNull();
    expect(flyersOf(commanders, null)).toBeNull();
  });
});
