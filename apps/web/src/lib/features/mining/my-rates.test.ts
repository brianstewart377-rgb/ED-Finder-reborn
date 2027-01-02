// A member's own rates in the place of the page's: over real systems, as Spansh had them
// on 1 January 2027. The member is made up, and so is what they sold.
import { describe, expect, it } from 'vitest';
import type {
  MiningPlaces,
  MiningRate,
  MiningRateHere,
  MyMiningRates,
} from '$lib/api/client';
import laserAnswer from '../../../../cypress/fixtures/journeys/mining/near-tau-bootis-laser.json';
import ratesAnswer from '../../../../cypress/fixtures/journeys/mining/my-rates.json';
import weakenAnswer from '../../../../cypress/fixtures/journeys/mining/near-tau-bootis-weaken.json';
import { helpOrder, weakeningPays } from './help';
import { helpTile } from './help-words';
import { ownRates } from './my-rates';
import { aTon, everyTrip, freeGoesFirst, listed, type Trip } from './order';
import { meritsFor, ratesFor } from './sum';
import { ownWords, whichOne } from './words';

const laser = laserAnswer as MiningPlaces;
const mine = ratesAnswer as MyMiningRates;
const NOW = Date.parse('2027-01-01T22:30:00Z');
const HOLD = 192;
const MAHON = 'Edmund Mahon';
const own = ownRates(mine, MAHON);
const rate = (
  stood: MiningRate['stood'],
  credits: number,
  more: Partial<MiningRate> = {},
): MiningRate => ({
  power: MAHON,
  stood,
  credits_a_merit: credits,
  least: credits,
  most: credits,
  runs: 3,
  newest_at: '2027-01-01T18:05:00Z',
  ...more,
});
const only = (...rates: MiningRate[]) => ownRates({ rates, here: [] }, MAHON);
const trips = (
  rates = own,
  answer: MiningPlaces = laser,
): Record<string, Trip> =>
  Object.fromEntries(
    everyTrip(answer, HOLD, 'laser', NOW, rates).map((trip) => [
      (trip.free ?? trip.mine).system.name,
      trip,
    ]),
  );
const LHS = '2965431650667';

describe('a member’s own rate', () => {
  it('is the one for how the system stands, and for their power alone', () => {
    expect(own('attacked', 'another')).toEqual({
      credits: 2_480,
      runs: 2,
      here: false,
    });
    expect(own('quiet', 'another')?.credits).toBe(3_950);
    expect(own('anothers', 'another')).toBeNull();
    expect(ownRates(mine, 'Yuri Grom')('attacked', LHS)).toBeNull();
    expect(ownRates(undefined, MAHON)('attacked', LHS)).toBeNull();
  });
  it('is what they sold in that system before the rest, where it stood the same', () => {
    const here = (
      stood: MiningRate['stood'],
      credits: number,
      more: Partial<MiningRateHere> = {},
    ): MiningRateHere => ({
      ...rate(stood, credits),
      system_id64: LHS,
      ...more,
    });
    const of = ownRates(
      {
        rates: [rate('hard-pressed', 2_500), rate('well-ahead', 4_000)],
        here: [
          here('hard-pressed', 9_999, { power: 'Yuri Grom' }),
          here('hard-pressed', 2_450),
          here('hard-pressed', 9_999, { system_id64: '1' }),
        ],
      },
      MAHON,
    );
    expect(of('attacked', LHS)).toMatchObject({ credits: 2_450, here: true });
    expect(of('attacked', '2')).toMatchObject({ credits: 2_500, here: false });
    expect(of('quiet', LHS)).toMatchObject({ credits: 4_000, here: false });
  });
  it('is never nothing: it is divided by', () => {
    expect(only(rate('free', 0))('free', LHS)).toBeNull();
  });
});

describe('the sum', () => {
  it('goes by their rate where they have one, and by ours for the other end', () => {
    const ours = trips(undefined);
    const theirs = trips(only(rate('hard-pressed', 2_400)));
    expect(theirs['LHS 2661'].merits).toEqual(
      meritsFor(ours['LHS 2661'].load.credits, [
        { of: 'attacked', credits: 2_400, own: null },
      ]),
    );
    expect(theirs.Belobog.rates.map(({ credits }) => credits)).toEqual([
      4_100, 2_400,
    ]);
    expect(theirs.Belobog.merits[0]).toBe(
      meritsFor(ours.Belobog.load.credits, ratesFor('quiet'))[0],
    );
    expect(aTon(4_800, theirs['LHS 2661'].rates)).toBe(2);
    expect(aTon(4_800, theirs.Belobog.rates)).toBeNull();
  });
  it('has a figure for a ton of a free one only from their own sales', () => {
    expect(aTon(4_000, ratesFor('free'))).toBeNull();
    expect(aTon(4_000, ratesFor('free', LHS, own))).toBe(2);
  });
  it('keeps the quarter for a free one, also once they have sold in one', () => {
    const sure = (trip: Trip, merits: number): Trip => ({
      ...trip,
      merits: [merits, merits],
      old: false,
      reachOpen: false,
      load: { ...trip.load, holds: true },
    });
    const goes = (rates: typeof own, free: number): boolean =>
      freeGoesFirst(
        sure(trips(rates).Meliae, 10_000),
        sure(trips(rates)['Ross 1047'], free),
      );
    expect(goes(only(), 12_400)).toBe(false);
    expect(goes(only(), 12_500)).toBe(true);
    expect(goes(own, 12_400)).toBe(false);
    expect(goes(own, 12_500)).toBe(true);
  });
  it('puts first what gives the most by their rates', () => {
    const first = (rates?: typeof own) =>
      listed(everyTrip(laser, HOLD, 'laser', NOW, rates)).first!.mine.system
        .name;
    expect(first()).toBe('Belobog');
    // Theirs is worth less where it is well ahead, as Belobog may be.
    expect(first(only(rate('well-ahead', 40_000)))).toBe('LHS 2661');
  });
});

describe('another power’s system', () => {
  const weaken = weakenAnswer as MiningPlaces;
  const of = (rates: typeof own) =>
    helpOrder(everyTrip(weaken, HOLD, 'laser', NOW, rates), 'weaken', NOW);
  it('has a figure only from their own sales in one', () => {
    for (const trip of of(own)) {
      expect(weakeningPays(trip)).toBe(false);
      expect(helpTile(trip, 'weaken', NOW).merits).toBe(false);
      expect(ownWords(trip.rates)).toBe('');
    }
    for (const trip of of(only(rate('anothers', 2_000)))) {
      const seen = Boolean(trip.mine.carrier_seen_at);
      expect(weakeningPays(trip)).toBe(!seen);
      expect(helpTile(trip, 'weaken', NOW).merits).toBe(!seen);
      expect(trip.merits[0]).toBe(
        Math.round(trip.load.credits / 2_000 / 100) * 100,
      );
    }
  });
});

describe('whose sales a figure is from', () => {
  it('is said with how many runs', () => {
    expect(ownWords(ratesFor('attacked'))).toBe('');
    expect(ownWords(ratesFor('unknown'))).toBe('');
    expect(ownWords(ratesFor('attacked', LHS, own))).toBe(
      'One merit for 2,480 credits: from your own sales here, 2 runs.',
    );
    expect(ownWords(ratesFor('quiet', 'another', own))).toBe(
      'One merit for 3,950 credits: from your own sales, 1 run.',
    );
  });
  it('is said of each end, where it is not known how the system stands', () => {
    expect(ownWords(ratesFor('unknown', LHS, own))).toBe(
      'One merit for 3,950 credits if it is well ahead, or 2,480 if it is hard pressed: from your own sales.',
    );
    expect(
      ownWords(ratesFor('unknown', LHS, only(rate('well-ahead', 3_950)))),
    ).toBe(
      'One merit for 3,950 credits if it is well ahead: from your own sales, 3 runs. If it is hard pressed, 2,560: our figure.',
    );
  });
  it('makes a free system no longer a guess', () => {
    const of = (rates: typeof own, free: number, ours = 10_000) => {
      const each = trips(rates);
      return whichOne(
        { ...each.Meliae, merits: [ours, ours] },
        {
          ...each['Ross 1047'],
          merits: [free, free],
          old: false,
          load: { ...each['Ross 1047'].load, holds: true },
        },
      );
    };
    const first = of(own, 13_000);
    expect(first.say).toBe('Sell in the free one.');
    expect(first.why).toMatch(
      /^It pays at least 30% more merits.*That is from your own sales in free ones\.$/u,
    );
    const less = of(own, 12_000);
    expect(less.say).toBe('Sell in ours.');
    expect(less.why).toMatch(
      /^The free system pays 20% more merits.*It goes first here only from a quarter more\.$/u,
    );
    expect(of(own, 9_000).why).toMatch(/^The free system pays no more merits/u);
    expect(of(only(), 12_000).say).toBe('Sell in ours.');
    expect(of(only(), 12_000).why).toContain('worked out');
  });
});
