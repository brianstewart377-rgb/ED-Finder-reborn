import { expect, it } from 'vitest';
import { inARow } from './in-a-row';

it('puts names in a row as a sentence has them', () => {
  const names = ['Sol', 'Achenar', 'Maia', 'Alioth', 'Lave'];
  expect([0, 1, 2, 3].map((many) => inARow(names.slice(0, many)))).toEqual([
    '',
    'Sol',
    'Sol and Achenar',
    'Sol, Achenar and Maia',
  ]);
  // As many as there is room for, and never "1 more".
  expect(inARow(names, 5)).toBe('Sol, Achenar, Maia, Alioth and Lave');
  expect(inARow(names, 4)).toBe('Sol, Achenar, Maia and 2 more');
  expect(inARow(names.slice(0, 3), 3, 'or')).toBe('Sol, Achenar or Maia');
});
