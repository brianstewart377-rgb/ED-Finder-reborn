import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth } from '$lib/auth/auth';
import { planAccount } from '$lib/features/plan/account/plan-account.svelte';
import { keepLastSearch, lastSearch } from '$lib/features/explore/last-search';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import SignOutKey from './SignOutKey.svelte';

vi.mock('$lib/auth/auth', () => ({ auth: { signOut: vi.fn() } }));
vi.mock('$lib/features/plan/account/plan-account.svelte', () => ({
  planAccount: { beforeSignOut: vi.fn(), putAway: vi.fn() },
}));
const key = () => screen.getByTestId('sign-out');

describe('Sign out, on Account', () => {
  beforeEach(() => void vi.resetAllMocks());
  afterEach(cleanup);

  it('saves what is not saved, signs out once, and takes the plans away', async () => {
    let finish!: () => void;
    vi.mocked(auth.signOut).mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    render(SignOutKey);
    expect(key()).toHaveTextContent(/^Sign out$/u);
    await fireEvent.click(key());
    await vi.waitFor(() => expect(auth.signOut).toHaveBeenCalledOnce());
    expect(key()).toHaveTextContent('Signing out…');
    expect(key()).toBeDisabled();
    expect(planAccount.putAway).not.toHaveBeenCalled();
    finish();
    await vi.waitFor(() => expect(planAccount.putAway).toHaveBeenCalledOnce());
    expect(
      vi.mocked(planAccount.beforeSignOut).mock.invocationCallOrder[0],
    ).toBeLessThan(vi.mocked(auth.signOut).mock.invocationCallOrder[0]);
  });

  it('takes the last search on Find along, and only when it worked', async () => {
    const search = 'near=1&by=economy';
    keepLastSearch('one', { search, words: 'Near Sol', claimable: false });
    vi.mocked(auth.signOut).mockRejectedValueOnce(new Error('offline'));
    render(SignOutKey);
    await fireEvent.click(key());
    await vi.waitFor(() => expect(key()).toBeEnabled());
    expect(lastSearch('one')?.search).toBe(search);
    await fireEvent.click(key());
    await vi.waitFor(() => expect(lastSearch('one')).toBeNull());
    expect(localStorage.getItem(PERSISTENCE_KEYS.lastSearch)).toBeNull();
  });

  it('can be pressed again when it did not work, and keeps the plans', async () => {
    vi.mocked(auth.signOut).mockRejectedValue(new Error('offline'));
    render(SignOutKey);
    await fireEvent.click(key());
    await vi.waitFor(() => expect(key()).toBeEnabled());
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(planAccount.putAway).not.toHaveBeenCalled();
  });
});
