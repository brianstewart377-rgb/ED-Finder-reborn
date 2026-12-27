import { describe, expect, it } from 'vitest';
import { ago, daysAgo, daysBefore, daysOld, nearDay } from './ago';

const NOW = Date.parse('2026-12-13T15:00:00Z');
const minutesBefore = (minutes: number): string =>
  new Date(NOW - minutes * 60_000).toISOString();

describe('how long ago', () => {
  it.each([
    [0, 'less than a minute ago'],
    [1, '1 minute ago'],
    [14, '14 minutes ago'],
    [59, '59 minutes ago'],
    [60, '1 hour ago'],
    [125, '2 hours ago'],
    [47 * 60, '47 hours ago'],
    [48 * 60, '2 days ago'],
    [10 * 24 * 60, '10 days ago'],
  ])('%i minutes is "%s"', (minutes, said) => {
    expect(ago(minutesBefore(minutes), NOW)).toBe(said);
  });

  it('never says a time in the future, and copes with a date it cannot read', () => {
    expect(ago(minutesBefore(-5), NOW)).toBe('less than a minute ago');
    expect(ago('not a date', NOW)).toBe('a while ago');
  });

  it('goes over to days at the hour that was asked for', () => {
    const said = (hours: number) => ago(NOW - hours * 3_600_000, NOW, 24);
    expect([23, 24, 47, 48].map(said)).toEqual([
      '23 hours ago',
      '1 day ago',
      '1 day ago',
      '2 days ago',
    ]);
  });
});

describe('by the day', () => {
  /** On the reader's own clock, whatever that is. */
  const at = (month: number, day: number, hour: number, minute = 0): string =>
    new Date(2026, month - 1, day, hour, minute).toISOString();
  const MORNING = new Date(2026, 11, 27, 9);

  it('says yesterday of yesterday evening, though it is not 24 hours ago', () => {
    expect(daysAgo(at(12, 27, 0, 5), MORNING)).toBe('today');
    expect(daysAgo(at(12, 26, 21, 30), MORNING)).toBe('yesterday');
    expect(daysAgo(at(12, 26, 0, 5), MORNING)).toBe('yesterday');
    expect(daysAgo(at(12, 25, 23, 30), MORNING)).toBe('2 days ago');
    expect(daysAgo(at(10, 29, 12), MORNING)).toBe('59 days ago');
    expect(daysAgo(at(10, 15, 12), MORNING)).toBe('in October 2026');
  });

  it('says the same of a market, and never "1 day old"', () => {
    expect(daysOld(at(12, 27, 0, 5), MORNING)).toBe('today');
    expect(daysOld(at(12, 26, 21, 30), MORNING)).toBe('yesterday');
    expect(daysOld(at(12, 25, 23, 30), MORNING)).toBe('2 days old');
    expect(daysOld(at(10, 19, 12), MORNING)).toBe('69 days old');
    expect([daysOld('not a time', MORNING), daysOld(null, MORNING)]).toEqual([
      '',
      '',
    ]);
  });

  it('takes what is a little ahead of the reader’s clock as today', () => {
    const late = new Date(2026, 11, 27, 23, 58);
    expect(daysAgo(at(12, 28, 0, 1), late)).toBe('today');
    expect(daysOld(at(12, 28, 0, 1), late)).toBe('today');
  });

  it('counts midnights where the clock is, also when the clocks change', () => {
    const between = (then: string, now: string, zone: string) =>
      daysBefore(then, new Date(now), zone);
    const evening = '2026-12-26T21:30:00Z';
    const morning = '2026-12-27T09:00:00Z';
    expect(between(evening, morning, 'Europe/London')).toBe(1);
    // Half past seven, and nine at night, of one day.
    expect(between(evening, '2026-12-27T02:00:00Z', 'America/New_York')).toBe(
      0,
    );
    // Britain: 28 March 2027 has 23 hours, 31 October 2027 has 25.
    const half = '2027-03-28T23:30:00Z';
    expect(between('2027-03-28T13:00:00Z', half, 'Europe/London')).toBe(1);
    expect(between('2027-03-27T23:45:00Z', half, 'Europe/London')).toBe(2);
    expect(
      between('2027-10-30T09:09:00Z', '2027-10-31T23:30:00Z', 'Europe/London'),
    ).toBe(1);
    expect(between(morning, evening, 'Europe/London')).toBe(-1);
    expect(between('not a time', morning, 'UTC')).toBeNaN();
    expect([-1, 0, 1, 2, NaN].map(nearDay)).toEqual([
      null,
      'today',
      'yesterday',
      null,
      null,
    ]);
  });
});
