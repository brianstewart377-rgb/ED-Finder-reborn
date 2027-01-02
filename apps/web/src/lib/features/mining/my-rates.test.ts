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
import { creditsAMerit, isOwn, ratesFor, type Stands } from './sum';
import { mayPayLess, ownWords, whichOne } from './words';

const laser = laserAnswer as MiningPlaces;
const mine = ratesAnswer as MyMiningRates;
const NOW = Date.parse('2027-01-01T22:30:00Z');
const HOLD = 192;
const MAHON = 'Edmund Mahon';
const own = ownRates(mine, MAHON, 'F1000001');
const LHS = '2965431650667';

const of = { power: MAHON, runs: 3, newest_at: '2027-01-01T18:05:00Z' };
const rate = (
  stood: MiningRate['stood'],
  credits_a_merit: number,
): MiningRate => ({
  ...of,
  stood,
  credits_a_merit,
  least: credits_a_merit,
  most: credits_a_merit,
});
const here = (
  stood: MiningRateHere['stood'],
  credits: number,
  more: Partial<MiningRateHere> = {},
): MiningRateHere => ({
  ...rate('usual', credits),
  stood,
  system_id64: LHS,
  ...more,
});
const ranked = (rank: number, fid = 'F1000001') => ({
  power: MAHON,
  journal_fid: fid,
  rank,
  at: '2027-01-01T18:05:00Z',
});
const only = (...rates: MiningRate[]) => ownRates({ rates }, MAHON);
const trips = (rates = own, answer = laser): Record<string, Trip> =>
  Object.fromEntries(
    everyTrip(answer, HOLD, 'laser', NOW, rates).map((trip) => [
      (trip.free ?? trip.mine).system.name,
      trip,
    ]),
  );

describe('a member’s own rate', () => {
  it('is for their power alone', () => {
    expect(own.elsewhere('usual')).toEqual({
      credits: 2_520,
      runs: 3,
      here: false,
    });
    expect(own.here('own', LHS)).toEqual({
      credits: 2_501,
      runs: 3,
      here: true,
    });
    const another = ownRates(mine, 'Yuri Grom', 'F1000001');
    expect(another.elsewhere('usual')).toBeNull();
    expect(another.here('own', LHS)).toBeNull();
    expect(another.high).toBeNull();
  });
  it('is never nothing: it is divided by', () => {
    expect(only(rate('free', 0)).elsewhere('free')).toBeNull();
  });
  it('goes by the rank of the one it is for', () => {
    const ranks = [ranked(12), ranked(85, 'F1000002')];
    const high = (fid: string | null) => ownRates({ ranks }, MAHON, fid).high;
    expect(high('F1000001')).toBe(false);
    expect(high('F1000002')).toBe(true);
    expect(high('F1000003')).toBeNull();
    // Of two of them it is not known which: then it may pay less.
    expect(high(null)).toBe(true);
  });
  it('comes with an older site without any rank', () => {
    expect(ownRates({ rates: [], here: [] }, MAHON).high).toBeNull();
    expect(ownRates(undefined, MAHON).high).toBeNull();
  });
});

describe('what a sale goes by', () => {
  const EACH = [
    rate('usual', 2_500),
    rate('high-rank', 4_000),
    rate('far-past', 4_200),
  ];
  const by = (stands: Stands, rank: number | null, system = 'another') =>
    creditsAMerit(
      ratesFor(
        stands,
        system,
        ownRates(
          {
            rates: EACH,
            here: [here('own', 2_450)],
            ranks: rank === null ? [] : [ranked(rank)],
          },
          MAHON,
        ),
      ),
    );
  it('is first what they got in that very system, however it stands', () => {
    for (const stands of ['near', 'past', 'far', 'unknown'] as const)
      for (const rank of [20, 85, null])
        expect(by(stands, rank, LHS)).toEqual([2_450, 2_450]);
  });
  it('is then what they got in others like it, and else our figures', () => {
    expect(by('near', 20)).toEqual([2_500, 2_500]);
    expect(by('near', null)).toEqual([2_500, 2_500]);
    expect(by('near', 85)).toEqual([4_000, 4_000]);
    expect(by('far', 85)).toEqual([4_200, 4_200]);
    for (const [stands, rank] of [
      ['past', 20],
      ['past', 85],
      ['far', 20],
      ['unknown', 20],
      ['unknown', 85],
    ] as const)
      expect(by(stands, rank), `${stands} ${rank}`).toEqual([4_100, 2_560]);
  });
  it('is not what they got there under another power, or as another’s', () => {
    const rates = ownRates(
      {
        here: [
          here('own', 9_999, { power: 'Yuri Grom' }),
          here('anothers', 9_999),
          here('own', 9_999, { system_id64: '1' }),
        ],
      },
      MAHON,
    );
    expect(isOwn(ratesFor('near', LHS, rates))).toBe(false);
  });
  it('leaves nothing to say of a level or a rank', () => {
    const [trip] = everyTrip(
      {
        ...laser,
        free: [],
        held: laser.held
          .filter(({ system }) => system.id64 === LHS)
          .map((one) => ({ ...one, control_progress: 3.4 })),
      },
      HOLD,
      'laser',
      NOW,
      own,
    );
    expect(trip.stands).toBe('far');
    expect(mayPayLess(trip)).toBe('');
  });
});

describe('the order', () => {
  it('has a figure for a ton of a free one only from their own sales', () => {
    expect(aTon(4_000, ratesFor('free'))).toBeNull();
    expect(aTon(4_000, ratesFor('free', 'another', own))).toBe(2);
    expect(aTon(4_100, ratesFor('past'))).toBeNull();
    expect(aTon(5_120, ratesFor('near'))).toBe(2);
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
    for (const rates of [only(), own]) {
      expect(goes(rates, 12_400)).toBe(false);
      expect(goes(rates, 12_500)).toBe(true);
    }
  });
  it('puts first what gives the most by their rates', () => {
    const first = (rates?: typeof own) =>
      listed(everyTrip(laser, HOLD, 'laser', NOW, rates)).first!.mine.system
        .name;
    expect(first()).toBe('Belobog');
    // In LHS 2661 they got twice as many as usual.
    expect(first(ownRates({ here: [here('own', 1_200)] }, MAHON))).toBe(
      'LHS 2661',
    );
  });
});

describe('another power’s system', () => {
  const weaken = weakenAnswer as MiningPlaces;
  const all = (rates: typeof own) =>
    helpOrder(everyTrip(weaken, HOLD, 'laser', NOW, rates), 'weaken', NOW);
  it('has a figure only from their own sales in one', () => {
    for (const trip of all(own)) {
      expect(weakeningPays(trip)).toBe(false);
      expect(helpTile(trip, 'weaken', NOW).merits).toBe(false);
      expect(ownWords(trip.rates)).toBe('');
    }
    for (const trip of all(only(rate('anothers', 2_000)))) {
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
    expect(ownWords(ratesFor('near'))).toBe('');
    expect(ownWords(ratesFor('past'))).toBe('');
    expect(ownWords(ratesFor('near', LHS, own))).toBe(
      'One merit for 2,501 credits: from your own sales here, 3 runs.',
    );
    expect(ownWords(ratesFor('free', 'another', own))).toBe(
      'One merit for 2,000 credits: from your own sales, 1 run.',
    );
  });
  it('makes of a free system something measured', () => {
    const which = (rates: typeof own, free: number) => {
      const each = trips(rates);
      return whichOne(
        { ...each.Meliae, merits: [10_000, 10_000] },
        {
          ...each['Ross 1047'],
          merits: [free, free],
          old: false,
          load: { ...each['Ross 1047'].load, holds: true },
        },
      );
    };
    const first = which(own, 13_000);
    expect(first.say).toBe('Sell in the free one.');
    expect(first.why).toMatch(
      /^It gives at least 30% more merits.*That is from your own sales in free ones\.$/u,
    );
    const less = which(own, 12_000);
    expect(less.say).toBe('Sell in ours.');
    expect(less.why).toMatch(
      /^The free system gives 20% more merits.*It goes first here only from a quarter more\.$/u,
    );
    expect(which(own, 9_000).why).toMatch(
      /^The free system gives no more merits/u,
    );
    expect(which(only(), 13_000).why).toContain('That is not measured.');
  });
});
