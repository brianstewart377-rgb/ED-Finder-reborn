// What a member says of a claim, on their account: the same on every device, and
// what a browser had kept for itself goes over once. The account is a stand-in
// that keeps marks as the site does (tests/test_member_marks.py).
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { auth, type AuthState } from '$lib/auth/auth';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import { createClaimMarks } from '$lib/persistence/stores';
import { claimMarks, claimsMarked, isGone, markClaim } from './claim-marks';

vi.mock('$lib/api/client', async () => ({
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({}) };
});

const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const signIn = (account: string | null) =>
  session.set({
    user: account
      ? { account_id: account, commander_name: null, is_owner: false }
      : null,
  });
const SOL = { system_id64: '10477373803', claimed_at: '2026-12-20T12:00:00Z' };
const ACHENAR = {
  system_id64: '164098653',
  claimed_at: '2026-12-21T09:30:15Z',
};
const [GONE, DUE] = ['gone', 'due'].map(
  (what) => `${what}.10477373803.1797768000`,
);
/** What the browser kept for an account, before accounts did. */
const inTheBrowser = (account: string) => createClaimMarks(() => account);
const said = () => get(claimMarks).value;

describe('what is said of a claim', () => {
  beforeEach(() => {
    theAccount.clear();
    localStorage.clear();
    signIn(null);
    signIn('me');
  });

  it('is on the account, and on the next device', async () => {
    markClaim(SOL, { due: '2027-01-14' });
    markClaim(ACHENAR, { gone: true });
    expect(said()[SOL.system_id64].due).toBe('2027-01-14');
    await claimsMarked.look();
    expect(theAccount.has.me.claim).toEqual({
      [DUE]: '2027-01-14',
      'gone.164098653.1797845415': 'gone',
    });

    signIn(null);
    localStorage.clear();
    signIn('me');
    expect(said()).toEqual({});
    await claimsMarked.look();
    expect(isGone(said(), ACHENAR)).toBe(true);
    expect(isGone(said(), SOL)).toBe(false);
    expect(said()[SOL.system_id64].due).toBe('2027-01-14');
    // The site writes the same moment in more than one way.
    expect(
      isGone(said(), { ...ACHENAR, claimed_at: '2026-12-21T09:30:15+00:00' }),
    ).toBe(true);
    // Put back there, it is back here.
    markClaim(ACHENAR, { gone: undefined });
    await claimsMarked.look();
    expect(theAccount.has.me.claim).toEqual({ [DUE]: '2027-01-14' });
  });

  it('goes over from the browser once, and never over what the account has', async () => {
    theAccount.has.me = { claim: { [DUE]: '2027-01-10' } };
    inTheBrowser('me').set({
      [SOL.system_id64]: { ...SOL, due: '2027-01-14', gone: true },
      [ACHENAR.system_id64]: { ...ACHENAR, due: '2027-01-18' },
    });
    // It counts before it has gone over.
    claimsMarked.show();
    expect(isGone(said(), SOL)).toBe(true);
    await claimsMarked.look();
    expect(theAccount.has.me.claim).toEqual({
      [DUE]: '2027-01-10',
      [GONE]: 'gone',
      'due.164098653.1797845415': '2027-01-18',
    });
    expect(said()[SOL.system_id64]).toMatchObject({
      due: '2027-01-10',
      gone: true,
    });
    expect(inTheBrowser('me').latest()).toEqual({});
  });

  it('stays in the browser while the account is out of reach', async () => {
    theAccount.reachable = false;
    inTheBrowser('me').set({ [SOL.system_id64]: { ...SOL, gone: true } });
    await claimsMarked.look();
    markClaim(ACHENAR, { gone: true });
    await claimsMarked.look();
    expect([SOL, ACHENAR].every((claim) => isGone(said(), claim))).toBe(true);
    theAccount.reachable = true;
    await claimsMarked.look();
    expect(Object.keys(theAccount.has.me.claim ?? {})).toHaveLength(2);
  });

  it('never takes what the browser kept for somebody else', async () => {
    inTheBrowser('me').set({ [SOL.system_id64]: { ...SOL, gone: true } });
    inTheBrowser('other').set({
      [ACHENAR.system_id64]: { ...ACHENAR, gone: true },
    });
    theAccount.takes = 20;
    const looking = claimsMarked.look();
    // Somebody else signs in while the first one's are on their way.
    signIn('other');
    await looking;
    await claimsMarked.look();
    expect(theAccount.has.me.claim).toEqual({ [GONE]: 'gone' });
    expect(Object.keys(theAccount.has.other.claim ?? {})).toEqual([
      'gone.164098653.1797845415',
    ]);
    expect(Object.keys(said())).toEqual([ACHENAR.system_id64]);
  });

  it('reads nothing from what no build has written', () => {
    localStorage.setItem(
      `${PERSISTENCE_KEYS.claimMarks}:me`,
      JSON.stringify({ 1: { claimed_at: 'never', gone: true } }),
    );
    claimsMarked.show();
    expect(said()).toEqual({});
  });
});
