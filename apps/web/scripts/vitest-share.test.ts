import { describe, expect, it } from 'vitest';

import seconds from '../vitest-seconds.json' with { type: 'json' };
import { shares } from '../vitest-share';

const slow = Object.keys(seconds);
const files = [...slow, 'src/new-one.test.ts', 'src/new-two.test.ts'];

describe('sharing the test files between GitHub’s machines', () => {
  it.each([1, 2, 3, 7])('puts every file in exactly one of %i shares', (n) => {
    const given = shares(files, n);
    expect(given).toHaveLength(n);
    expect(given.flat().sort()).toEqual([...files].sort());
  });

  it('gives both halves about as much to do', () => {
    const [one, two] = shares(files, 2).map((share) =>
      share.reduce(
        (total, file) =>
          total + ((seconds as Record<string, number>)[file] ?? 1),
        0,
      ),
    );
    expect(Math.abs(one - two)).toBeLessThan(0.05 * (one + two));
  });

  it('shares them the same way on each machine, whatever order they come in', () => {
    expect(shares([...files].reverse(), 2)).toEqual(shares(files, 2));
  });
});
