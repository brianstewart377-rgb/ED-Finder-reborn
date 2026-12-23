import { beforeEach, describe, expect, it } from 'vitest';
import { looksNow, newsFrom } from './away';

const at = (day: string) => new Date(`${day}T12:00:00Z`);
const news = (day: string) =>
  newsFrom(looksNow(localStorage, at(day)), at(day))
    .toISOString()
    .slice(0, 10);

describe('news for a member who was away', () => {
  beforeEach(() => localStorage.clear());

  it('goes back a fortnight for one who looks now and then', () => {
    expect(news('2026-12-01')).toBe('2026-11-17');
    expect(news('2026-12-10')).toBe('2026-11-26');
    expect(news('2026-12-23')).toBe('2026-12-09');
  });

  it('goes back to the last look after a long trip, for a fortnight', () => {
    news('2026-11-20');
    expect(news('2026-12-14')).toBe('2026-11-20');
    // Another look the next day does not end it.
    expect(news('2026-12-15')).toBe('2026-11-20');
    expect(news('2026-12-27')).toBe('2026-11-20');
    expect(news('2026-12-29')).toBe('2026-12-15');
  });

  it('goes by the fortnight where nothing, or nonsense, is kept', () => {
    for (const nonsense of ['no', '{}', '{"last":"soon"}', '[1]', 'null']) {
      localStorage.setItem('edfinder.haul.looks', nonsense);
      expect(news('2026-12-23')).toBe('2026-12-09');
    }
    expect(
      newsFrom(looksNow(null, at('2026-12-23')), at('2026-12-23')),
    ).toEqual(at('2026-12-09'));
  });
});
