// What "Your 2026" says of the figures. They are the story's of
// tests/test_journal_year.py: real systems, made-up flying.
import { describe, expect, it } from 'vitest';
import type { JournalYear } from '$lib/api/client';
import recorded from '../../../../cypress/fixtures/journeys/year.json';
import { lookBack, yearToLookBackOn } from './look-back';
import {
  askedFor,
  factsLine,
  figuresOf,
  howFar,
  periodChoices,
  spanWords,
} from './year';
import { scaleOf, viewOf } from './year-map';
import { fileName, pictureLines } from './year-picture';

const told = recorded.everybody as unknown as JournalYear;

describe('which year or month', () => {
  it('is the one before while January lasts', () => {
    expect(yearToLookBackOn(new Date(2027, 0, 31, 12))).toBe('2026');
    expect(yearToLookBackOn(new Date(2027, 1, 1, 12))).toBe('2027');
    expect(yearToLookBackOn(new Date(2026, 11, 27, 12))).toBe('2026');
  });
  it('is only taken from the address when it is one', () => {
    expect(['2026', '2026-12'].map(askedFor)).toEqual(['2026', '2026-12']);
    expect(
      ['', '26', '2026-13', '2026-1', '1999', 'x', null].map(askedFor),
    ).toEqual(Array(7).fill(null));
  });
  it('offers the years first, and the open one though nothing is of it', () => {
    expect(
      periodChoices(['2026-12', '2026-11', '2026'], '2025').map(
        ({ text }) => text,
      ),
    ).toEqual(['2026', '2025', 'December 2026', 'November 2026']);
  });
  it('is offered on Home from 27 December to 15 January', () => {
    const on = (year: number, month: number, day: number) =>
      lookBack(new Date(year, month - 1, day, 12))?.query ?? null;
    expect(on(2026, 12, 26)).toBeNull();
    expect(on(2026, 12, 27)).toBe('?of=2026');
    expect(on(2027, 1, 15)).toBe('?of=2026');
    expect(on(2027, 1, 16)).toBeNull();
  });
});

describe('what the figures say', () => {
  it('names the days they are of, as short as can be', () => {
    expect(spanWords('2026-11-30', '2026-12-20')).toBe(
      '30 November to 20 December 2026',
    );
    expect(spanWords('2026-12-01', '2026-12-20')).toBe('1 to 20 December 2026');
    expect(spanWords('2025-12-30', '2026-01-02')).toBe(
      '30 December 2025 to 2 January 2026',
    );
    expect(spanWords('2026-12-20', '2026-12-20')).toBe('20 December 2026');
    expect(factsLine(told)).toBe(
      '30 November to 20 December 2026 · 4 days flown',
    );
  });
  it('compares a long way with the way to the middle of the galaxy', () => {
    const way = 'the way from Sol to the middle of the galaxy';
    expect(howFar(155_400)).toBe(`6 times ${way}`);
    expect(howFar(25_900)).toBe(`All ${way}`);
    expect(howFar(10_360)).toBe(`40% of ${way}`);
    expect(howFar(2_000)).toBeNull();
  });
  it('leaves out what is nothing, and says what the game did not say', () => {
    expect(figuresOf(told).map(({ label, value }) => [label, value])).toEqual([
      ['First to find', told.first_discoveries],
      ['Systems', told.systems],
      ['Samples of life', told.samples],
    ]);
    const first = figuresOf({ ...told, walked_first: 70, walked_unknown: 5 });
    expect(first[0]).toEqual({
      label: 'First to walk there',
      value: 70,
      note: 'Worlds. Of 5 more the game did not say.',
    });
  });
});

describe('the map', () => {
  it('shows all of the way, and never less than 3,000 light years', () => {
    const wide = viewOf(
      [
        [
          [-4000, 100],
          [8000, 900],
        ],
        [[0, 0]],
      ],
      1.6,
    );
    expect(wide.x).toBe(2000);
    expect(wide.width).toBeGreaterThanOrEqual(12_000);
    expect(wide.width / wide.height).toBeCloseTo(1.6);
    const high = viewOf(
      [
        [
          [0, -9000],
          [10, 9000],
        ],
      ],
      1.6,
    );
    expect(high.height).toBeGreaterThanOrEqual(18_000);
    expect(
      viewOf(
        [
          [
            [5, 5],
            [30, 9],
          ],
        ],
        2,
      ).height,
    ).toBe(3_000);
    expect(viewOf([], 1).width).toBe(3_000);
  });
  it('has a round scale of at most a quarter of the width', () => {
    const at = (width: number) => scaleOf({ x: 0, z: 0, width, height: 1 });
    expect([4_800, 21_000, 39_000, 90_000].map(at)).toEqual([
      1_000, 5_000, 5_000, 20_000,
    ]);
  });
});

describe('the picture to keep', () => {
  it('has the light years first and what was built last, and no money', () => {
    const lines = pictureLines({ ...told, walked_first: 1 });
    expect(lines[0]).toEqual({ figure: '379', words: 'light years' });
    expect(lines.map(({ words }) => words)).toEqual([
      'light years',
      'worlds I was the first to walk on',
      'stars and worlds I was the first to find',
      'systems',
      'samples of life',
      'builds finished',
      'people live there now',
    ]);
    const money = [told.sampled_cr, told.sold_samples_cr, told.sold_scans_cr];
    for (const amount of money) {
      expect(amount).toBeGreaterThan(0);
      expect(JSON.stringify(lines)).not.toContain(
        String(Math.round(amount / 1e6)) + ' M',
      );
    }
    expect(fileName(told)).toBe('my-2026-in-elite-dangerous.png');
  });
});
