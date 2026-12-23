// Whether a figure from the journals is today's, and what brings it up to date.
import { describe, expect, it } from 'vitest';
import type { ExobiologyHolding, ExobiologyMySamples } from '$lib/api/client';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-my-samples.json';
import { asOf, atTime } from './as-of';

const [TOGETHER, FIRST, SECOND] = (recorded as ExobiologyMySamples).holdings;
const NOW = new Date('2026-12-23T18:00:00Z');
const ago = (hours: number) =>
  new Date(NOW.valueOf() - hours * 3_600_000).toISOString();
const first = (change: Partial<ExobiologyHolding>) => ({ ...FIRST, ...change });
const second = (change: Partial<ExobiologyHolding>) => ({
  ...SECOND,
  ...change,
});

describe('one commander’s figure', () => {
  const of = (
    change: Partial<ExobiologyHolding>,
    plugin_heard_at: string | null = null,
  ) => {
    const one = first(change);
    const { now, how } = asOf({ holdings: [one], plugin_heard_at }, one, NOW);
    return [now, how];
  };

  it('is today’s while the journals are, and nothing says they have played since', () => {
    expect(of({ read_to: ago(1) })).toEqual([true, 'upload']);
    // The plugin was there when they were written.
    expect(of({ read_to: ago(1) }, ago(0.9))).toEqual([true, 'upload']);
    expect(of({ read_to: ago(1), seen_at: ago(1.5) }, ago(9))).toEqual([
      true,
      'upload',
    ]);
    // It sends every line as it is written: none has come, so nothing was.
    expect(
      of({ read_to: ago(2), by_plugin: true, seen_at: ago(0.5) }, ago(0)),
    ).toEqual([true, 'plugin']);
  });

  it('is not once the journals end some hours ago', () => {
    expect(of({ read_to: ago(4) })).toEqual([false, 'upload']);
    expect(of({ read_to: ago(4), by_plugin: true }, ago(4))).toEqual([
      false,
      'plugin',
    ]);
  });

  it('is not when they were at the game later, and the box is what is missing', () => {
    expect(of({ read_to: ago(1) }, ago(0))).toEqual([false, 'tick']);
    expect(of({ read_to: ago(1), seen_at: ago(0.5) })).toEqual([false, 'tick']);
    // The page that misled: journals of the day before, and the plugin since.
    expect(of({ read_to: '2026-12-22T15:03:00Z' }, ago(0.1))).toEqual([
      false,
      'tick',
    ]);
    // It did send them, and saw them play for hours without.
    expect(
      of({ read_to: ago(30), by_plugin: true, seen_at: ago(1) }, ago(1)),
    ).toEqual([false, 'tick']);
  });

  it('does not take EDMC left open with the game shut for a box not ticked', () => {
    expect(of({ read_to: ago(8), by_plugin: true }, ago(0))).toEqual([
      false,
      'plugin',
    ]);
    expect(
      of({ read_to: ago(8), by_plugin: true, seen_at: ago(8.2) }, ago(0)),
    ).toEqual([false, 'plugin']);
  });
});

describe('with two commanders', () => {
  const together = (
    one: Partial<ExobiologyHolding>,
    other: Partial<ExobiologyHolding>,
    plugin_heard_at: string | null = null,
  ) =>
    asOf(
      { holdings: [TOGETHER, first(one), second(other)], plugin_heard_at },
      TOGETHER,
      NOW,
    );

  it('takes the plugin for the one it saw then, and not for the other', () => {
    const holdings = [
      TOGETHER,
      first({ read_to: ago(1), seen_at: ago(0.2) }),
      second({ read_to: ago(1) }),
    ];
    const answer = { holdings, plugin_heard_at: ago(0) };
    expect(asOf(answer, holdings[1], NOW)).toMatchObject({ now: false });
    expect(asOf(answer, holdings[2], NOW)).toMatchObject({ now: true });
  });

  it('is as old as the oldest of those who have something on board', () => {
    expect(together({ read_to: ago(1) }, { read_to: ago(50) })).toEqual({
      now: false,
      at: ago(50),
      whose: 'Second Pilot',
      apart: true,
      how: 'upload',
    });
    // One evening of both, or only one who has anything: it is of one moment.
    expect(
      together({ read_to: ago(50.2) }, { read_to: ago(50) }),
    ).toMatchObject({ now: false, at: ago(50.2), apart: false });
    expect(
      together({ read_to: ago(5), total_cr: 0 }, { read_to: ago(50) }),
    ).toMatchObject({ at: ago(50), apart: false });
    expect(
      together({ read_to: ago(1) }, { read_to: ago(50), total_cr: 0 }),
    ).toMatchObject({ now: true, at: ago(1) });
    expect(
      together({ read_to: ago(1) }, { read_to: null, total_cr: 0 }),
    ).toMatchObject({ now: true, whose: null });
    expect(
      together(
        { read_to: ago(5), total_cr: 0 },
        { read_to: ago(50), total_cr: 0 },
      ),
    ).toMatchObject({ now: false, at: ago(50) });
    expect(together({ read_to: null }, { read_to: null })).toMatchObject({
      at: null,
      now: true,
    });
  });
});

it('writes a moment on the member’s own clock, with the year of another year', () => {
  expect(atTime('2026-12-22T15:03:00Z', NOW, 'UTC')).toBe('22 December, 15:03');
  expect(atTime('2026-12-22T23:30:00Z', NOW, 'Europe/Paris')).toBe(
    '23 December, 00:30',
  );
  expect(atTime('2025-12-22T15:03:00Z', NOW, 'UTC')).toBe(
    '22 December 2025, 15:03',
  );
});
