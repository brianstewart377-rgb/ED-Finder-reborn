import { describe, expect, it } from 'vitest';
import { searchedFor } from './searched-for';

describe('a search in one line', () => {
  it('names the place, how far, and what was looked for', () => {
    expect(
      searchedFor({ near: { name: 'Sol', radius: 250 }, what: 'Refinery' }),
    ).toBe('Near Sol, 250 ly, Refinery');
  });

  it('says how far from inhabited space when no system was chosen, and counts the body filters', () => {
    const asked = { near: null, reach: 1000, what: 'any economy' };
    expect(searchedFor(asked)).toBe(
      'Up to 1,000 ly from where people live, any economy',
    );
    expect(searchedFor({ ...asked, filters: 1 })).toMatch(/, 1 body filter$/u);
    expect(searchedFor({ ...asked, filters: 2 })).toMatch(/, 2 body filters$/u);
  });

  it('never leaves out that only what can be claimed is shown', () => {
    expect(
      searchedFor({
        near: { name: 'Sol', radius: 100 },
        what: 'Refinery',
        filters: 1,
        claimable: true,
      }),
    ).toBe(
      'Near Sol, 100 ly, Refinery, only what I can claim now, 1 body filter',
    );
  });
});
