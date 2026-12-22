import { describe, expect, it } from 'vitest';
import { tableShape } from './table-shape';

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
});
