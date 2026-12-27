import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import { auth } from '$lib/auth/auth';
import { ask } from '$lib/components/kit/ask';
import { keepLastSearch, lastSearch } from '$lib/features/explore/last-search';
import { planAccount } from '$lib/features/plan/account/plan-account.svelte';
import WhereSignedIn from './WhereSignedIn.svelte';

vi.mock('$lib/api/client', () => ({
  getSignIns: vi.fn(),
  endSignIn: vi.fn(),
  signOutEverywhere: vi.fn(),
}));
vi.mock('$lib/auth/auth', () => ({ auth: { signOut: vi.fn() } }));
vi.mock('$lib/components/kit/ask', () => ({ ask: vi.fn() }));
vi.mock('$lib/features/plan/account/plan-account.svelte', () => ({
  planAccount: { beforeSignOut: vi.fn(), putAway: vi.fn() },
}));

const at = (day: number, hour: number): string =>
  new Date(2026, 11, day, hour, 5).toISOString();
const HERE = {
  sign_in_id: '00000000-0000-4000-8000-000000000001',
  signed_in_at: at(27, 9),
  last_visit_at: at(27, 14),
  this_browser: true,
};
const PHONE = {
  sign_in_id: '00000000-0000-4000-8000-000000000002',
  signed_in_at: at(3, 9),
  last_visit_at: at(26, 21),
  this_browser: false,
};
const SOFA = {
  sign_in_id: '00000000-0000-4000-8000-000000000003',
  signed_in_at: at(1, 20),
  last_visit_at: at(27, 12),
  this_browser: false,
};
const lines = (): (string | undefined)[] =>
  screen
    .getAllByTestId('sign-in')
    .map((one) => one.textContent?.trim().replace(/\s+/gu, ' '));

describe('where a member is signed in', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 27, 14, 6) });
    vi.mocked(api.getSignIns).mockResolvedValue([HERE, SOFA, PHONE]);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('says of each when it signed in and was here last, and marks this one', async () => {
    const { container } = render(WhereSignedIn);
    await screen.findByText('This browser');
    expect(lines()).toEqual([
      'This browser Signed in since today, 09:05',
      'Last visit today, 12:05 Signed in since 1 Dec 2026, 20:05 Sign out',
      'Last visit 26 Dec 2026, 21:05 Signed in since 3 Dec 2026, 09:05 Sign out',
    ]);
    const { violations } = await axe.run(container, {
      rules: { region: { enabled: false } },
    });
    expect(violations.map(({ id }) => id)).toEqual([]);
  });

  it('signs out the one that was pressed, once the member has said yes', async () => {
    render(WhereSignedIn);
    const key = await screen.findByRole('button', {
      name: 'Sign out the browser with the last visit 26 Dec 2026, 21:05',
    });
    vi.mocked(ask).mockResolvedValueOnce(false);
    await fireEvent.click(key);
    await Promise.resolve();
    expect(api.endSignIn).not.toHaveBeenCalled();

    vi.mocked(ask).mockResolvedValueOnce(true);
    vi.mocked(api.getSignIns).mockResolvedValue([HERE, SOFA]);
    await fireEvent.click(key);
    const said = await screen.findByText('That browser is signed out.');
    expect(ask).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Sign out the browser with the last visit 26 Dec 2026, 21:05?',
        words: expect.stringContaining(
          'gets messages from ED-Finder, they end',
        ),
      }),
    );
    expect(vi.mocked(api.endSignIn).mock.calls).toEqual([[PHONE.sign_in_id]]);
    expect(lines()).toHaveLength(2);
    // Its key is gone, and the keyboard is not left nowhere.
    await vi.waitFor(() => expect(said).toHaveFocus());
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it('shows six, and the rest when asked', async () => {
    const many = Array.from({ length: 30 }, (_, at) => ({
      ...PHONE,
      sign_in_id: `00000000-0000-4000-8000-0000000001${at + 10}`,
    }));
    vi.mocked(api.getSignIns).mockResolvedValue([HERE, ...many]);
    render(WhereSignedIn);
    await screen.findByText('This browser');
    expect(lines()).toHaveLength(6);
    await fireEvent.click(screen.getByRole('button', { name: 'Show all 31' }));
    expect(lines()).toHaveLength(31);
    expect(screen.queryByRole('button', { name: /^Show all/u })).toBeNull();
  });

  it('says so where it was signed out already, and where it did not work', async () => {
    vi.mocked(ask).mockResolvedValue(true);
    render(WhereSignedIn);
    const [key] = await screen.findAllByRole('button', {
      name: /^Sign out the browser/u,
    });
    vi.mocked(api.endSignIn).mockRejectedValueOnce(
      new ApiError(500, '/api/v1/auth/sign-ins/x', '<html>oops</html>'),
    );
    await fireEvent.click(key!);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That did not work just now. Try again in a minute.',
    );
    vi.mocked(api.endSignIn).mockRejectedValueOnce(
      new ApiError(404, '/api/v1/auth/sign-ins/x', { detail: 'gone' }),
    );
    vi.mocked(api.getSignIns).mockResolvedValue([HERE, PHONE]);
    await fireEvent.click(key!);
    await screen.findByText('That browser was signed out already.');
    expect(lines()).toHaveLength(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('can be asked again where the list did not come, and everywhere works without it', async () => {
    vi.mocked(api.getSignIns).mockRejectedValueOnce(new Error('no'));
    render(WhereSignedIn);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The list could not be loaded just now.',
    );
    expect(
      screen.getByRole('button', { name: 'Sign out everywhere' }),
    ).toBeEnabled();
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('This browser');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('signs out everywhere once the member has said yes, saving plans first', async () => {
    vi.mocked(ask).mockResolvedValueOnce(false);
    render(WhereSignedIn);
    await screen.findByText('This browser');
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
});
