// Every writer of figures and ages here, over the values where one goes wrong:
// what rounds up to the next unit, what rounds to nothing, and one of a thing.
// Until 27 December 2026 Compare said "1000.0K" of 999,999 people.
import { describe, expect, it } from 'vitest';
import { percent } from '$lib/features/exobiology/exobiology';
import { percentDone } from '$lib/features/haul/haul';
import * as ages from './ago';
import * as figures from './figures';

/** Close around each power of ten, on both sides of where it rounds. */
const AROUND = [0.5, 0.9, 0.94, 0.95, 0.99, 0.995, 0.9995, 0.99995, 0.999999, 1]
  .concat([1.0000001, 1.005, 1.05, 1.45, 1.5, 2, 2.5, 5])
  .flatMap((part) =>
    Array.from({ length: 16 }, (_, power) => part * 10 ** (power - 4)),
  );
const VALUES = [0, ...AROUND, ...AROUND.map((value) => -value)];
const WHOLE = [...new Set(AROUND.map(Math.round))];

/** Whatever is written: no sign before nothing, and no word it cannot be. */
const NEVER = /^-0(?:\.0+)?(?![\d.])|NaN|undefined|null|Infinity/u;

const FIGURES: Record<string, [readonly number[], (v: number) => string[]]> = {
  figure: [
    VALUES,
    (value) => [
      figures.figure(value),
      ...[0, 1, 2].map((decimals) => figures.figure(value, decimals)),
    ],
  ],
  figureTo: [
    VALUES,
    (value) => [0, 1, 2].map((decimals) => figures.figureTo(value, decimals)),
  ],
  // Money stays in millions, however much: "1,643 M" is meant so.
  millions: [
    VALUES,
    (value) => [figures.millions(value), figures.millions(value, 0)],
  ],
  peopleWords: [WHOLE, (value) => [figures.peopleWords(value)]],
  counted: [
    WHOLE,
    (value) => [
      figures.counted(value, 'system'),
      figures.counted(value, 'body', 'bodies'),
    ],
  ],
};

const writers = (of: object) =>
  Object.entries(of)
    .filter(([, one]) => typeof one === 'function')
    .map(([name]) => name)
    .toSorted();

describe('every writer of figures', () => {
  it('is looked at here', () => {
    expect(writers(figures)).toEqual(Object.keys(FIGURES).toSorted());
    expect(writers(ages)).toEqual([
      'ago',
      'daysAgo',
      'daysBefore',
      'daysOld',
      'nearDay',
    ]);
  });

  it.each(Object.entries(FIGURES))('%s: no "-0"', (_, [values, write]) => {
    const said = values.flatMap(write);
    expect(said.filter((words) => NEVER.test(words))).toEqual([]);
  });

  it('goes to the next unit where it rounds up to it', () => {
    const said = WHOLE.map(figures.peopleWords);
    expect(
      said.filter((words) => /1,?000(?:\.0+)? ?[a-z]/iu.test(words)),
    ).toEqual([]);
    expect(
      [
        1234, 9999, 45_600, 999_499, 999_500, 999_999, 1_200_000, 299_899_008,
        999_950_000, 1_825_000_000, 3_100_000_000,
      ].map(figures.peopleWords),
    ).toEqual([
      '1,234',
      '9,999',
      '45.6 thousand',
      '999 thousand',
      '1 million',
      '1 million',
      '1.2 million',
      '300 million',
      '1 billion',
      '1.8 billion',
      '3.1 billion',
    ]);
  });

  it('counts one of a thing as one', () => {
    expect(
      [0, 1, 2, 1000].map((count) => figures.counted(count, 'system')),
    ).toEqual(['0 systems', '1 system', '2 systems', '1,000 systems']);
    expect(figures.counted(1, 'body', 'bodies')).toBe('1 body');
    expect(figures.counted(2, 'body', 'bodies')).toBe('2 bodies');
  });
});

describe('every writer of ages', () => {
  const MINUTE = 60_000;
  // Half past midnight, where the reader is: most of what is new is yesterday's.
  const NOW = new Date(2026, 11, 27, 0, 30);
  /** Every minute of three days, and then every hour of three months. */
  const THEN = [
    ...Array.from({ length: 3 * 1440 }, (_, minutes) => minutes * MINUTE),
    ...Array.from({ length: 90 * 24 }, (_, hours) => hours * 60 * MINUTE),
  ].flatMap((back) => [back, back + 1, back + MINUTE - 1]);

  it('says no "60 minutes", no "1 days" and no "0 days"', () => {
    const said = new Set(
      THEN.flatMap((back) => {
        const then = new Date(NOW.valueOf() - back).toISOString();
        return [
          ages.ago(then, NOW.valueOf()),
          ages.ago(then, NOW.valueOf(), 24),
          ages.daysAgo(then, NOW),
          ages.daysOld(then, NOW),
        ];
      }),
    );
    expect(
      [...said].filter((words) =>
        /\b(?:60 minutes|0 \w+|1 (?:minutes|hours|days)|1 day old)\b/u.test(
          words,
        ),
      ),
    ).toEqual([]);
    expect(said).toContain('59 minutes ago');
    expect(said).toContain('yesterday');
    expect(said).toContain('2 days old');
  });
});

describe('a share', () => {
  const SHARES = Array.from({ length: 10_001 }, (_, one) => one / 10_000);

  it('is never the whole of it for less than all', () => {
    expect(SHARES.filter((share) => percentDone(share) === 100)).toEqual([1]);
    expect(percentDone(0.999999)).toBe(99);
    // And a chance is never certain.
    expect(SHARES.map(percent)).not.toContain('100%');
  });
});
