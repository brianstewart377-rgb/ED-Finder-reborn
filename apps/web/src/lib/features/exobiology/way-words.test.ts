import { expect, it } from 'vitest';
import { wayWords } from './exobiology';

it('says how far a target is as somebody would, also where it is no way at all', () => {
  const way = { jumps: 3, ly: 79.04 };
  expect(wayWords(way, false)).toBe('3 jumps · 79 ly');
  expect(wayWords({ jumps: 1, ly: 20.5 }, false, { from: 'Sol' })).toBe(
    '1 jump · 20.5 ly from Sol',
  );
  expect(wayWords(way, false, { between: ', ' })).toBe('3 jumps, 79 ly');
  // They are there, wherever it is measured from.
  expect(wayWords({ jumps: 0, ly: 0 }, true)).toBe('You are at it');
  expect(wayWords(way, true, { from: 'the stop before' })).toBe(
    'You are at it',
  );
  // Around a system they typed, and are not in.
  expect(wayWords({ jumps: 0, ly: 0 }, false, { from: 'Sol' })).toBe(
    'The system you searched from',
  );
});
