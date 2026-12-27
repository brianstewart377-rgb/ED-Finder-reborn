import { describe, expect, it } from 'vitest';
import { ago } from './ago';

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
