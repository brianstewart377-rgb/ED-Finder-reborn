// The one place a day is written "with the year when it is not this one". It
// was written four times, and two went by the reader's clock while one went
// by the game's: each still goes by its own, and the year is counted on the
// same clock as the day.
import { render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { dayOf } from '$lib/features/claims/can-claim';
import { atTime } from '$lib/features/exobiology/as-of';
import LeftOff from '$lib/features/home/LeftOff.svelte';
import { dayWords } from '$lib/features/ports/ports';
import { dayInYear, onDay } from './on-day';

const at = (text: string) => new Date(text);
const NOW = at('2026-12-23T12:00:00Z');
/** The clock of whoever runs this: the reader's own, when no zone is given. */
const here = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;
const MACHINE = process.env.TZ;
/** The reader's clock for the rest of one test. */
function readerIn(zone: string) {
  process.env.TZ = zone;
  // It really is: a test that could not move the clock would prove nothing.
  expect(here()).toBe(zone);
}

afterEach(() => {
  if (MACHINE === undefined) delete process.env.TZ;
  else process.env.TZ = MACHINE;
});

describe('a day, with the year when it is not this one', () => {
  it('leaves the year out of a day of this year, and writes it otherwise', () => {
    expect(dayInYear(at('2026-12-20T12:00:00Z'), NOW, 'UTC')).toBe(
      '20 December',
    );
    expect(dayInYear(at('2026-01-02T12:00:00Z'), NOW, 'UTC')).toBe('2 January');
    expect(dayInYear(at('2025-12-20T12:00:00Z'), NOW, 'UTC')).toBe(
      '20 December 2025',
    );
    // A day to come, of next year, as well.
    expect(dayInYear(at('2027-01-02T12:00:00Z'), NOW, 'UTC')).toBe(
      '2 January 2027',
    );
  });

  it('counts the year on the same clock as the day', () => {
    // Half past eleven at night on New Year's Eve by the game's clock. In
    // Auckland it is already the afternoon of 1 January 2027.
    const eve = at('2026-12-31T23:30:00Z');
    const morning = at('2027-01-01T00:30:00Z');
    expect(dayInYear(eve, morning, 'UTC')).toBe('31 December 2026');
    expect(dayInYear(eve, morning, 'Pacific/Auckland')).toBe('1 January');
    expect(dayInYear(morning, eve, 'UTC')).toBe('1 January 2027');
    expect(dayInYear(morning, eve, 'America/Los_Angeles')).toBe('31 December');
    // The other way round, a year apart on one clock and not on the other.
    expect(
      dayInYear(at('2026-01-01T05:00:00Z'), at('2026-06-15T12:00:00Z'), 'UTC'),
    ).toBe('1 January');
    expect(
      dayInYear(
        at('2026-01-01T05:00:00Z'),
        at('2026-06-15T12:00:00Z'),
        'America/Los_Angeles',
      ),
    ).toBe('31 December 2025');
  });

  it('goes by the reader’s own clock where no zone is named', () => {
    for (const day of ['2026-12-31T23:30:00Z', '2027-01-01T00:30:00Z'])
      for (const now of ['2026-12-31T12:00:00Z', '2027-01-01T13:00:00Z'])
        expect(dayInYear(at(day), at(now))).toBe(
          dayInYear(at(day), at(now), here()),
        );
  });

  it('keeps each page on its own clock', () => {
    // New Year's Eve by the game's clock, read half an hour into the new year
    // by somebody in Auckland, where both moments are on 1 January 2027.
    readerIn('Pacific/Auckland');
    const eve = '2026-12-31T23:30:00Z';
    const now = at('2027-01-01T00:30:00Z');
    // Ports, Plan and Exobiology: the reader's own day.
    expect(dayWords(eve, now)).toBe('1 January');
    expect(atTime(eve, now)).toBe('1 January, 12:30');
    // "Where you left off", on Home: the reader's own day too.
    const { container } = render(LeftOff, {
      left: { builds: [], at: eve, left_t: 0 },
      more: false,
      now,
    });
    expect(container.querySelector('strong')?.textContent).toContain(
      'last read 1 January,',
    );
    // Find and Compare: the game's day, which was last year's.
    expect(dayOf(eve, now.valueOf())).toBe('31 December 2026');

    // And in Los Angeles, a day read on New Year's morning by the game's clock.
    readerIn('America/Los_Angeles');
    const morning = '2027-01-01T05:00:00Z';
    const then = at('2027-01-01T12:00:00Z');
    expect(dayWords(morning, then)).toBe('31 December 2026');
    expect(dayOf(morning, then.valueOf())).toBe('1 January');
  });

  it('writes the year rather than guess, when now is not a time', () => {
    expect(dayInYear(at('2026-12-20T12:00:00Z'), at('nonsense'), 'UTC')).toBe(
      '20 December 2026',
    );
  });

  it('is what every page that says so writes', () => {
    const last = '2025-12-03T23:30:00Z';
    const late = '2026-12-03T23:30:00Z';
    // Find and Compare, by the game's clock.
    expect(dayOf(last, NOW.valueOf())).toBe('3 December 2025');
    expect(dayOf(late, NOW.valueOf())).toBe('3 December');
    expect(dayOf(late, NOW.valueOf())).toBe(dayInYear(at(late), NOW, 'UTC'));
    expect(dayOf('not a day', NOW.valueOf())).toBeNull();
    expect(dayOf(null, NOW.valueOf())).toBeNull();
    // Ports, Plan and "Where you left off", by the reader's own clock.
    for (const day of [last, late])
      expect(dayWords(day, NOW)).toBe(dayInYear(at(day), NOW, here()));
    expect(dayWords('not a day', NOW)).toBe('');
    expect(dayWords(null, NOW)).toBe('');
    // Exobiology, with the time behind it.
    expect(atTime(late, NOW, 'UTC')).toBe('3 December, 23:30');
    expect(atTime(last, NOW, 'UTC')).toBe('3 December 2025, 23:30');
    expect(atTime(late, NOW, 'Europe/Paris')).toBe('4 December, 00:30');
    expect(atTime('2026-12-31T23:30:00Z', NOW, 'Europe/Paris')).toBe(
      '1 January 2027, 00:30',
    );
  });

  it('always has its year where the year is always wanted', () => {
    expect(onDay('2026-12-21T23:30:00Z')).toBe('21 December 2026');
  });
});
