import { describe, expect, it } from 'vitest';
import type { HaulDelivery } from '$lib/api/client';
import { doneText, paceHelp, paceOf } from './pace';

/** A Tuesday evening. */
const NOW = new Date(2026, 11, 22, 21, 0);
/** A delivery so many days ago, at an hour, of a share of the build. */
const brought = (
  daysAgo: number,
  hour: number,
  share: number,
): HaulDelivery => ({
  at: new Date(2026, 11, 22 - daysAgo, hour, 10).toISOString(),
  share,
});
const guess = (...args: Parameters<typeof paceOf>) => {
  const pace = paceOf(...args);
  return pace && doneText(pace);
};

describe('when a build would be done', () => {
  it('says nothing from fewer than three deliveries, or from one day', () => {
    expect(paceOf([], 0.5, NOW)).toBeNull();
    expect(
      paceOf([brought(2, 20, 0.1), brought(1, 20, 0.1)], 0.5, NOW),
    ).toBeNull();
    expect(
      paceOf(
        [brought(1, 19, 0.1), brought(1, 20, 0.1), brought(1, 21, 0.1)],
        0.5,
        NOW,
      ),
    ).toBeNull();
  });

  it('counts what is brought after midnight to the evening before', () => {
    // Three deliveries of one evening: 23:10, 00:10 and 01:10.
    const night = [brought(2, 23, 0.1), brought(1, 0, 0.1), brought(1, 1, 0.1)];
    expect(paceOf(night, 0.5, NOW)).toBeNull();
    expect(paceOf([...night, brought(1, 20, 0.1)], 0.5, NOW)?.days).toBe(2);
  });

  it('goes on at the same pace, today first', () => {
    // A tenth on each of two evenings, and four tenths left: today, and three
    // days more.
    const two = [
      brought(2, 20, 0.05),
      brought(2, 21, 0.05),
      brought(1, 20, 0.1),
    ];
    expect(paceOf(two, 0.6, NOW)).toMatchObject({ days: 2, daysOff: 3 });
    expect(guess(two, 0.6, NOW)).toBe('done about Friday');
    // Today has brought its tenth already: a day later.
    const today = [...two, brought(0, 19, 0.1)];
    expect(guess(today, 0.6, NOW)).toBe('done about Saturday');
    // Only half of it yet: the other half is still to come today.
    const half = [...two, brought(0, 19, 0.05)];
    expect(paceOf(half, 0.95, NOW)?.daysOff).toBe(0);
    expect(guess(half, 0.95, NOW)).toBe('could be done today');
  });

  it('is not slowed by days without a delivery, but says nothing of an old pace', () => {
    const withGap = [
      brought(9, 20, 0.1),
      brought(9, 21, 0.1),
      brought(1, 20, 0.2),
    ];
    expect(paceOf(withGap, 0.6, NOW)?.share).toBeCloseTo(0.2);
    const longAgo = [
      brought(17, 20, 0.1),
      brought(16, 21, 0.1),
      brought(16, 22, 0.1),
    ];
    expect(paceOf(longAgo, 0.6, NOW)).toBeNull();
  });

  it('gives the date once a weekday would not say which week, and no far guess', () => {
    const slow = [
      brought(3, 20, 0.02),
      brought(2, 20, 0.02),
      brought(1, 20, 0.02),
    ];
    expect(guess(slow, 0.82, NOW)).toBe('done about 30 December');
    expect(
      paceOf(
        slow.map((one) => ({ ...one, share: 0.001 })),
        0.1,
        NOW,
      ),
    ).toBeNull();
    expect(paceOf(slow, 1, NOW)).toBeNull();
  });

  it('says that it is a guess, and what it is made from', () => {
    const pace = paceOf(
      [brought(3, 20, 0.1), brought(2, 20, 0.1), brought(1, 20, 0.1)],
      0.5,
      NOW,
    )!;
    expect(paceHelp(pace, 39_210)).toBe(
      'A guess. On the last 3 days with deliveries about 3,900 t a day came in, whoever brought it. This is one such day after another from now on.',
    );
    expect(paceHelp(pace, 0)).toContain('about 10% a day');
  });
});
