import { describe, expect, it } from 'vitest';
import { tableShape, type TableShape } from './table-shape';

describe('what of the goods table gives way when there is less room', () => {
  const ORDER = ['whole', 'snug', 'merged'];

  it('shows all of it while its width is not known', () => {
    for (const width of [0, NaN, -1])
      expect(tableShape(width, 2)).toBe('whole');
  });

  it('lets the bar go first, then the carriers’ columns, and never comes back', () => {
    const seen = [];
    for (let width = 90; width > 0; width -= 0.5)
      seen.push(ORDER.indexOf(tableShape(width, 2)));
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(new Set(seen)).toEqual(new Set([0, 1, 2]));
  });

  it('has no columns to put together with one carrier or none', () => {
    for (const carriers of [0, 1])
      expect(tableShape(20, carriers)).toBe('snug');
  });

  it('gives way sooner the more carriers there are', () => {
    expect(tableShape(45, 2)).toBe('snug');
    expect(tableShape(45, 3)).toBe('merged');
  });

  it('comes to rest at every width, in a window of any height, where a shape brings the page’s scrollbar or takes it away', () => {
    // How tall the page is about 1010 wide, in px, as measured with two builds;
    // whole, as much less than snug as it is where the two meet.
    const PAGE = { whole: 1597, snug: 1789, merged: 1676 };
    // What of the width the table does not get there, and the letters' size.
    const BESIDE = 374;
    const LETTER = 16;
    const restless: string[] = [];
    for (const scrollbar of [0, 11, 15, 17])
      for (const height of [900, 1590, 1640, 1700, 1730, 1780, 2000])
        for (const first of ORDER as TableShape[])
          for (let width = 641; width <= 1600; width++) {
            let shape = first;
            const seen: TableShape[] = [];
            for (let frame = 0; frame < 8; frame++) {
              const bar = PAGE[shape] > height ? scrollbar : 0;
              shape = tableShape((width - bar - BESIDE) / LETTER, 2, shape);
              seen.push(shape);
            }
            if (new Set(seen.slice(4)).size > 1)
              restless.push(`${width} by ${height}: ${seen.join(' ')}`);
          }
    expect(restless).toEqual([]);
  });

  it('comes back when there is room to spare', () => {
    expect(tableShape(39, 2)).toBe('snug');
    expect(tableShape(39, 2, 'merged')).toBe('merged');
    expect(tableShape(41, 2, 'merged')).toBe('snug');
    expect(tableShape(52, 2)).toBe('whole');
    expect(tableShape(52, 2, 'snug')).toBe('snug');
    expect(tableShape(54, 2, 'snug')).toBe('whole');
  });
});
