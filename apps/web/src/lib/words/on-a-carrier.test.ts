import { describe, expect, it } from 'vitest';
import { carrierInWords } from './on-a-carrier';

describe('the jumps of a day that a carrier made', () => {
  it.each([
    [6, 1, 46.8, '1 of the jumps was on a carrier: 47 more light years'],
    [12, 2, 620, '2 of the jumps were on a carrier: 620 more light years'],
    [1, 1, 12, 'The jump was on a carrier: 12 more light years'],
    // The journals do not say where the carrier came from.
    [3, 3, 0, 'All the jumps were on a carrier'],
    [6, 0, 0, undefined],
  ])('of %i, %i: %s ly', (jumps, carrier_jumps, carried_ly, words) => {
    expect(carrierInWords({ jumps, carrier_jumps, carried_ly })).toBe(words);
  });
});
