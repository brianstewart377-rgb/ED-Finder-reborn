// What a death took, in words. The answer is the site's own for real journal
// lines changed to another time and place (tests/test_my_samples.py holds the
// file to the code): a commander who died on foot with three samples.
import { describe, expect, it } from 'vitest';
import type { ExobiologyMySamples, ExobiologyTaken } from '$lib/api/client';
import died from '../../../../cypress/fixtures/journeys/exobiology-my-samples-died.json';
import diedTwice from '../../../../cypress/fixtures/journeys/exobiology-my-samples-died-twice.json';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-my-samples.json';
import {
  DEATHS_TOLD,
  earlierThan,
  FRESH_MS,
  freshlyTaken,
  isLastTold,
  lostBeside,
  lostBySystem,
  lostHeading,
  lostInShort,
  lostNotes,
  lostSum,
  takeAgainStop,
  takenOf,
} from './lost';

const DIED = died as ExobiologyMySamples;
const [TOGETHER, FIRST, SECOND] = DIED.holdings;
const [TAKEN] = FIRST.taken!;
/** Four minutes after the death, as the newest line of the journals is. */
const NOW = new Date('2026-12-22T20:04:00Z');
const after = (ms: number) => new Date(Date.parse(TAKEN.at) + ms);
const again = (...names: string[]): ExobiologyTaken => ({
  ...TAKEN,
  samples: TAKEN.samples.map((one) => ({
    ...one,
    taken_again: names.includes(one.name),
  })),
  taken_again: names.length,
});

describe('what the last death took', () => {
  it('is told of the one who died, and of all of them together', () => {
    expect(takenOf(FIRST)).toEqual([TAKEN]);
    expect(takenOf(TOGETHER)).toEqual([TAKEN]);
    expect(takenOf(SECOND)).toEqual([]);
    expect(takenOf(null)).toEqual([]);
    // The story without a fresh death, and an answer from before the site told of any.
    expect((recorded as ExobiologyMySamples).holdings.flatMap(takenOf)).toEqual(
      [],
    );
    expect(takenOf({ ...FIRST, taken: undefined })).toEqual([]);
  });

  it('is not told once all of it has been sampled again', () => {
    const all = again(...TAKEN.samples.map((one) => one.name));
    expect(takenOf({ ...FIRST, taken: [all] })).toEqual([]);
    expect(takenOf({ ...FIRST, taken: [again('Frutexa Acus')] })).toHaveLength(
      1,
    );
  });

  it('says when, how many and what they would have paid', () => {
    expect(lostHeading(TAKEN, NOW)).toBe(
      'Lost when Test Pilot died 4 minutes ago',
    );
    expect(lostHeading({ ...TAKEN, commander: null }, NOW)).toBe(
      'Lost when you died 4 minutes ago',
    );
    expect(
      lostHeading({ ...TAKEN, commander: null }, after(47 * 3_600_000)),
    ).toBe('Lost when you died 47 hours ago');
    expect(
      lostHeading({ ...TAKEN, commander: null }, after(3 * 24 * 3_600_000)),
    ).toMatch(/^Lost when you died on 22 December, \d\d:00$/u);
    expect(lostSum(TAKEN)).toBe('3 samples that would have paid 115 M.');
    expect(lostSum({ ...TAKEN, at_least: true })).toBe(
      '3 samples that would have paid at least 115 M.',
    );
    expect(lostSum({ ...TAKEN, samples_total: 1, worth_cr: 7_774_700 })).toBe(
      '1 sample that would have paid 7.8 M.',
    );
  });

  it('says whether the scans went too', () => {
    expect(lostBeside({ ...TAKEN, commander: null })).toBe(
      'You were on foot or in the SRV, and kept your scans.',
    );
    expect(lostBeside({ ...TAKEN, commander: null, ship_lost: true })).toBe(
      'The ship went too, and with it the scans you had not sold.',
    );
    expect(lostBeside(TAKEN)).toBe(
      'They were on foot or in the SRV, and kept their scans.',
    );
  });

  it('lists it by system and planet, the system with the most to take again first', () => {
    expect(lostBySystem(TAKEN)).toEqual([
      {
        id64: '630496135763',
        name: 'NGC 3324 Sector YU-P d5-18',
        called: 'NGC 3324 Sector YU-P d5-18',
        planets: [
          {
            planet: 'Planet D 4',
            kinds: [
              { name: 'Stratum Tectonicas', worth: '95.1 M', again: false },
            ],
          },
        ],
        leftCr: 95_054_000,
        left: 1,
      },
      {
        id64: '371145512098',
        name: 'NGC 3324 Sector WU-F c11-1',
        called: 'NGC 3324 Sector WU-F c11-1',
        planets: [
          {
            planet: 'Planet A 3',
            kinds: [{ name: 'Concha Labiata', worth: '11.8 M', again: false }],
          },
          {
            planet: 'Planet A 2',
            kinds: [{ name: 'Frutexa Acus', worth: '7.8 M', again: false }],
          },
        ],
        leftCr: 19_536_700,
        left: 2,
      },
    ]);
  });

  it('puts a system where all is taken again last, and counts only what is left', () => {
    const [first, last] = lostBySystem(again('Stratum Tectonicas'));
    expect([first.called, first.left]).toEqual([
      'NGC 3324 Sector WU-F c11-1',
      2,
    ]);
    expect([last.left, last.leftCr]).toEqual([0, 0]);
    expect(last.planets[0].kinds[0].again).toBe(true);
    const [one] = lostBySystem(again('Stratum Tectonicas', 'Concha Labiata'));
    expect([one.left, one.leftCr]).toEqual([1, 7_774_700]);
  });

  it('makes a system a stop whose words say what to sample again, and where', () => {
    const [far, near] = lostBySystem(TAKEN);
    expect(takeAgainStop(far)).toEqual({
      system_id64: '630496135763',
      system: 'NGC 3324 Sector YU-P d5-18',
      words: 'Sample again: Stratum Tectonicas on D 4',
    });
    expect(takeAgainStop(near)?.words).toBe(
      'Sample again: Concha Labiata on A 3; Frutexa Acus on A 2',
    );
    // What is taken again is not in the words, and a system with nothing left is no stop.
    const [left, done] = lostBySystem(
      again('Stratum Tectonicas', 'Concha Labiata'),
    );
    expect(takeAgainStop(left)?.words).toBe(
      'Sample again: Frutexa Acus on A 2',
    );
    expect(takeAgainStop(done)).toBeNull();
    // Nor one whose name the journals do not say: EDMC could not plot it.
    expect(takeAgainStop({ ...far, name: null })).toBeNull();
  });

  it('says what is taken again, what is not counted and what is not listed', () => {
    expect(lostNotes(TAKEN)).toEqual([]);
    expect(lostNotes({ ...again('Frutexa Acus'), commander: null })).toEqual([
      '1 of the 3 you have sampled again since: it is ticked.',
    ]);
    expect(lostNotes({ ...TAKEN, commander: null, older: 2 })).toEqual([
      '2 older samples are not counted: part of your journals from before the death is missing, and they may have been sold.',
    ]);
    expect(lostNotes({ ...TAKEN, samples_total: 600 })).toEqual([
      'The best paid 3 of 600 are listed.',
    ]);
  });
});

describe('who died again before all of it was sampled again', () => {
  const [BOTH, THEIRS] = (diedTwice as ExobiologyMySamples).holdings;
  const LATER = new Date('2026-12-22T21:24:00Z');
  const [newest, first] = takenOf(THEIRS);

  it('is told of each death by itself, the newest first', () => {
    expect(takenOf(BOTH)).toEqual([newest, first]);
    expect([newest, first].map((one) => lostHeading(one, LATER))).toEqual([
      'Lost when Test Pilot died 4 minutes ago',
      'Lost when Test Pilot died 1 hour ago',
    ]);
    // Taken again after the first and lost again: ticked there, and to take here.
    const concha = (of: ExobiologyTaken) =>
      of.samples.find(({ name }) => name === 'Concha Labiata')?.taken_again;
    expect([concha(newest), concha(first)]).toEqual([false, true]);
    expect(lostNotes(first)).toEqual([
      '1 of the 3 they have sampled again since: it is ticked.',
    ]);
  });

  it('reads on Home of the newest, and that there is an earlier one', () => {
    expect(freshlyTaken(BOTH, LATER)).toEqual(newest);
    const earlier = earlierThan(newest, BOTH);
    expect(earlier).toEqual({ deaths: 1, left: 2 });
    expect(lostInShort(newest, LATER, earlier)).toBe(
      'Test Pilot died 4 minutes ago and lost 2 samples that would have paid 50.6 M in 2 systems. From an earlier death, 2 samples are still to be taken again too.',
    );
    expect(lostInShort(newest, LATER, { deaths: 2, left: 1 })).toMatch(
      / From 2 earlier deaths, 1 sample is still to be taken again too\.$/u,
    );
    // Nothing of it once the first is all taken again, and nothing of another
    // commander's: the line names one.
    const all = { ...first, taken_again: first.samples_total };
    for (const taken of [
      [newest, all],
      [newest, { ...first, journal_fid: 'F1000003' }],
      [newest],
    ])
      expect(earlierThan(newest, { ...BOTH, taken })).toEqual({
        deaths: 0,
        left: 0,
      });
    expect(lostInShort(newest, LATER, { deaths: 0, left: 0 })).toBe(
      lostInShort(newest, LATER),
    );
  });

  it('says under the fifth that no older one is shown', () => {
    const five = Array.from({ length: DEATHS_TOLD }, (_, at) => ({
      ...first,
      at: `2026-12-${20 - at}T20:00:00Z`,
    }));
    expect(five.map((one) => isLastTold(one, five))).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
    const four = five.slice(1);
    expect(four.some((one) => isLastTold(one, four))).toBe(false);
    // Another commander's are not counted with them.
    const other = { ...first, journal_fid: 'F1000003' };
    expect(isLastTold(four[3], [...four, other])).toBe(false);
    expect(lostNotes(TAKEN, true)).toEqual([
      'Only the last 5 deaths are shown. What an older one took no longer counts as sampled either.',
    ]);
  });
});

describe('Home’s one line', () => {
  it('says it for a day, and not a moment longer', () => {
    expect(freshlyTaken(TOGETHER, NOW)).toEqual(TAKEN);
    expect(freshlyTaken(TOGETHER, after(FRESH_MS))).toEqual(TAKEN);
    expect(freshlyTaken(TOGETHER, after(FRESH_MS + 1))).toBeNull();
    // A clock that is behind the game's does not make it a death to come.
    expect(freshlyTaken(TOGETHER, after(-1))).toBeNull();
    expect(freshlyTaken(SECOND, NOW)).toBeNull();
    expect(freshlyTaken(undefined, NOW)).toBeNull();
  });

  it('is of the newest death where two commanders died', () => {
    const other = {
      ...TAKEN,
      commander: 'Second Pilot',
      at: '2026-12-22T20:02:00Z',
    };
    expect(
      freshlyTaken({ ...TOGETHER, taken: [TAKEN, other] }, NOW)?.commander,
    ).toBe('Second Pilot');
  });

  it('says who, when, what and where', () => {
    expect(lostInShort({ ...TAKEN, commander: null }, NOW)).toBe(
      'You died 4 minutes ago and lost 3 samples that would have paid 115 M in 2 systems.',
    );
    expect(lostInShort(again('Concha Labiata', 'Frutexa Acus'), NOW)).toBe(
      'Test Pilot died 4 minutes ago and lost 3 samples that would have paid 115 M in 2 systems.',
    );
    const one = {
      ...TAKEN,
      samples: TAKEN.samples.slice(0, 1),
      samples_total: 1,
      worth_cr: 95_054_000,
    };
    expect(lostInShort({ ...one, commander: null }, NOW)).toBe(
      'You died 4 minutes ago and lost 1 sample that would have paid 95.1 M in NGC 3324 Sector YU-P d5-18.',
    );
  });
});
