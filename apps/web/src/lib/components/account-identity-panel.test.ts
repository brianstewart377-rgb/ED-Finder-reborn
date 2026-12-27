import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { ask } from '$lib/components/kit/ask';
import { keepLastSearch, lastSearch } from '$lib/features/explore/last-search';
import { planAccount } from '$lib/features/plan/account/plan-account.svelte';
import AccountIdentityPanel from './AccountIdentityPanel.svelte';

vi.mock('$lib/api/client', () => ({
  getAuthIdentities: vi.fn(),
  signOutEverywhere: vi.fn(),
  startFrontierLink: vi.fn(),
  unlinkAuthIdentity: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return {
    auth: {
      ...writable({}),
      signIn: vi.fn(),
      signOut: vi.fn(),
      bootstrap: vi.fn(),
    },
  };
});
vi.mock('$lib/components/kit/ask', () => ({ ask: vi.fn() }));
vi.mock('$lib/features/plan/account/plan-account.svelte', () => ({
  planAccount: { beforeSignOut: vi.fn(), putAway: vi.fn() },
}));

describe('linking another Frontier account', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    (auth as typeof auth & { set: (value: AuthState) => void }).set({
      authenticated: true,
      loading: false,
      user: { account_id: 'one', commander_name: null, is_owner: false },
      ownerClaimAvailable: false,
      error: null,
    });
    vi.mocked(api.getAuthIdentities).mockResolvedValue([
      {
        external_identity_id: '00000000-0000-4000-8000-000000000001',
        provider: 'frontier',
        linked_at: '2026-12-01T00:00:00Z',
        commander_names: ['Test Commander One'],
      },
    ]);
  });
  afterEach(cleanup);

  it('asks for a fresh sign-in in words, with the button for it', async () => {
    vi.mocked(api.startFrontierLink).mockRejectedValue(
      new ApiError(403, '/api/v1/auth/frontier/link', {
        detail: 'Recent authentication required',
      }),
    );
    render(AccountIdentityPanel);
    await screen.findByText('Test Commander One');
    await fireEvent.click(screen.getByTestId('link-frontier-identity'));
    const said = await screen.findByRole('alert');
    expect(said).toHaveTextContent('needs a sign-in from the last 15 minutes');
    expect(said).not.toHaveTextContent(/403|API|\//);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Sign in again' }),
    );
    expect(auth.signIn).toHaveBeenCalledOnce();
  });

  it('says which commander each one is, and asks by that name before it unlinks', async () => {
    const [one] = await api.getAuthIdentities();
    vi.mocked(api.getAuthIdentities).mockResolvedValue([
      one,
      {
        ...one,
        external_identity_id: '00000000-0000-4000-8000-000000000002',
        linked_at: '2026-12-20T12:00:00Z',
        commander_names: ['Test Commander Two'],
      },
      {
        ...one,
        external_identity_id: '00000000-0000-4000-8000-000000000003',
        commander_names: [],
      },
    ]);
    vi.mocked(ask).mockResolvedValue(false);
    render(AccountIdentityPanel);
    await screen.findByText('Test Commander One');
    expect(
      screen
        .getAllByRole('listitem')
        .map((row) => row.querySelector('div')?.textContent?.trim()),
    ).toEqual([
      'Test Commander One Signed in last on 1 Dec 2026',
      'Test Commander Two Signed in last on 20 Dec 2026',
      'Commander not known yet Signed in last on 1 Dec 2026',
    ]);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Unlink Test Commander Two' }),
    );
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Unlink the Frontier account of Test Commander Two?',
        yes: 'Unlink it',
      }),
    );
    expect(api.unlinkAuthIdentity).not.toHaveBeenCalled();
  });

  it('signs out everywhere once the member has said yes, saving plans first', async () => {
    vi.mocked(ask).mockResolvedValueOnce(false);
    render(AccountIdentityPanel);
    await screen.findByText('Test Commander One');
    const button = screen.getByRole('button', { name: 'Sign out everywhere' });
    await fireEvent.click(button);
    await Promise.resolve();
    expect(api.signOutEverywhere).not.toHaveBeenCalled();
    keepLastSearch('one', {
      search: 'near=1&by=economy',
      words: 'Near Sol',
      claimable: false,
    });
    // The site does not answer: nobody is signed out, and all stays.
    vi.mocked(api.signOutEverywhere).mockRejectedValueOnce(new Error('no'));
    vi.mocked(ask).mockResolvedValueOnce(true);
    await fireEvent.click(button);
    await screen.findByRole('alert');
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(lastSearch('one')).not.toBeNull();
    vi.mocked(planAccount.beforeSignOut).mockClear();
    vi.mocked(api.signOutEverywhere).mockClear();

    vi.mocked(ask).mockResolvedValueOnce(true);
    await fireEvent.click(button);
    await vi.waitFor(() => expect(planAccount.putAway).toHaveBeenCalled());
    expect(lastSearch('one')).toBeNull();
    const order = [
      planAccount.beforeSignOut,
      api.signOutEverywhere,
      auth.signOut,
      planAccount.putAway,
    ].map((each) => vi.mocked(each).mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((one, two) => one - two));
  });

  it('never shows the raw answer of anything else that goes wrong', async () => {
    vi.mocked(api.startFrontierLink).mockRejectedValue(
      new ApiError(500, '/api/v1/auth/frontier/link', '<html>oops</html>'),
    );
    render(AccountIdentityPanel);
    await screen.findByText('Test Commander One');
    await fireEvent.click(screen.getByTestId('link-frontier-identity'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That did not work just now. Try again in a minute.',
    );
    expect(screen.queryByRole('button', { name: 'Sign in again' })).toBeNull();
  });
});
