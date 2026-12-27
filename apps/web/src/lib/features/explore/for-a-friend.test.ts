import { describe, expect, it } from 'vitest';
import { claimLine } from '$lib/features/claims/can-claim';
import { CLAIM_STATES } from '$lib/features/claims/fixtures';
import { recordedSystemEconomies } from './economy-fixtures';
import { forAFriend } from './for-a-friend';

const NOW = Date.UTC(2026, 11, 15);
const PAGE = 'https://ed-finder.test/system?system=6131166483162';
const { card } = recordedSystemEconomies('lp-634-1/economies.json');

describe('a system in three lines for a friend', () => {
  it('says what it is good for and where, whether it can be claimed, and its page', () => {
    const [free] = CLAIM_STATES;
    expect(
      forAFriend({
        name: 'LP 634-1',
        pick: card.picks[0],
        claim: claimLine(free, NOW),
        page: PAGE,
      }).split('\n'),
    ).toEqual([
      'LP 634-1: Industrial up to 2.6 at body 1 a, 907 ls from the arrival star.',
      `${claimLine(free, NOW).whole}.`,
      PAGE,
    ]);
    expect(claimLine(free, NOW).whole).toMatch(/^You can claim it now: /u);
  });

  it('says nothing that is only the member’s: neither that it is theirs, nor when they saved it', () => {
    const [, , , lived] = CLAIM_STATES;
    const said = (claim: ReturnType<typeof claimLine>) =>
      forAFriend({ name: 'LP 634-1', pick: null, claim, page: PAGE });
    expect(said(claimLine(null, NOW, { mine: true }))).toBe(
      `LP 634-1\n${PAGE}`,
    );
    expect(
      said(claimLine(lived, NOW, { freeOn: '2026-12-01T00:00:00Z' })),
    ).toBe(`LP 634-1\n${PAGE}`);
  });

  it('calls the star the star', () => {
    const { card: other } = recordedSystemEconomies('lhs-1047-economies.json');
    expect(
      forAFriend({
        name: 'LHS 1047',
        pick: other.picks[0],
        claim: null,
        page: PAGE,
      }),
    ).toBe(`LHS 1047: Military up to 1.0 at the star.\n${PAGE}`);
  });
});
