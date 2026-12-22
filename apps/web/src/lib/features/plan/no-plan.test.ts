import { describe, expect, it } from 'vitest';
import { noPlanText } from './no-plan';

describe('what is said once of the systems with no plan', () => {
  it('says nothing when every system has one', () => {
    expect(noPlanText(0, 3)).toBeNull();
    expect(noPlanText(0, 0)).toBeNull();
  });

  it('says how many, and both ways to get one', () => {
    for (const [without, shown, starts] of [
      [1, 1, 'This system has no plan'],
      [10, 10, 'None of these systems has a plan'],
      [1, 10, '1 of these systems has no plan'],
      [4, 10, '4 of these systems have no plan'],
    ] as const) {
      const said = noPlanText(without, shown)!;
      expect(said.startsWith(starts), said).toBe(true);
      expect(said).toContain('to start a plan');
      expect(said).toContain('Import from Raven');
    }
  });

  it('says where the plans of a member are, once they are on the account', () => {
    expect(noPlanText(2, 5, true)).toContain(
      'have no plan on your account yet',
    );
    expect(noPlanText(1, 1, true)).toContain('has no plan on your account yet');
  });
});
