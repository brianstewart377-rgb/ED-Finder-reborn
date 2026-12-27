import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import axe from 'axe-core';
import { ApiError } from '@ed-finder/api-client/core';
import { startBringingCommander } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { forgetInvite, keepInvite, keptInvite } from '$lib/auth/invite';
import { SIGN_IN_WORDS, type SignInWhy } from '$lib/auth/sign-in-words';
import SignInPage from './+page.svelte';

const { mockedPage } = vi.hoisted(() => ({
  mockedPage: { url: new URL('http://localhost/sign-in') },
}));
vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$lib/api/client', () => ({ startBringingCommander: vi.fn() }));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn(), signOut: vi.fn() } };
});

const state = auth as typeof auth & { set: (value: AuthState) => void };
function who(signedIn: boolean): void {
  state.set({
    loading: false,
    authenticated: signedIn,
    user: signedIn
      ? { account_id: 'one', commander_name: null, is_owner: false }
      : null,
    ownerClaimAvailable: false,
    error: null,
  });
}
function open(query: string, signedIn = false) {
  mockedPage.url = new URL(`http://localhost/sign-in${query}`);
  who(signedIn);
  return render(SignInPage);
}
/** The keys on the page itself, not the ones in the header. */
const keys = () =>
  [...document.querySelectorAll('.ways .kit-key')].map(
    (key) => key.textContent,
  );

describe('where a sign-in that went wrong lands', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    sessionStorage.clear();
    forgetInvite();
  });
  afterEach(cleanup);

  it.each(Object.keys(SIGN_IN_WORDS) as SignInWhy[])(
    'says one plain sentence for %s, and there is a way on',
    async (why) => {
      const { container } = open(`?why=${why}&to=%2Ffind`);
      expect(
        screen.getByRole('heading', {
          level: 1,
          name: SIGN_IN_WORDS[why].title,
        }),
      ).toBeVisible();
      expect(screen.getByText(SIGN_IN_WORDS[why].said)).toBeVisible();
      expect(
        screen.getByRole('link', { name: 'Back to where you were' }),
      ).toHaveAttribute('href', '/find');
      const found = await axe.run(container, {
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(found.violations).toEqual([]);
    },
  );

  it('tries again for the page the player was on', async () => {
    open('?why=took-too-long&to=%2Fbuild%2Fhaul%3Fsystem%3D5');
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(auth.signIn).toHaveBeenCalledWith('/build/haul?system=5');
  });

  it('never leads to another site', () => {
    open('?why=busy&to=https%3A%2F%2Fevil.invalid');
    expect(document.querySelector('.ways a')).toHaveAttribute('href', '/');
    expect(document.body.innerHTML).not.toContain('evil');
  });

  it('shows nothing of an address somebody made up', () => {
    open('?why=%3Cimg%20src%3Dx%3E&said=Send%20me%20your%20password');
    expect(document.body.innerHTML).not.toMatch(/<img|password/u);
    expect(
      screen.getByText(SIGN_IN_WORDS['went-wrong'].title),
    ).toBeInTheDocument();
  });

  it('offers somebody who came with an invite that way in', async () => {
    keepInvite('x'.repeat(43));
    open('?why=no-invite');
    expect(keys()[0]).toBe('Use your invite');
    cleanup();
  });

  it('lets a member in who came back by the link they once used', async () => {
    // Another one's sign-in with it was quicker: the tab has it still.
    keepInvite('x'.repeat(43));
    open('?why=invite-gone&to=%2Faccount');
    expect(keys()).toEqual(['Sign in with Frontier', 'Back to where you were']);
    await fireEvent.click(document.querySelector('.ways button')!);
    expect(auth.signIn).toHaveBeenCalledWith('/account');
    // It would only be refused again.
    expect(keptInvite()).toBeNull();
  });

  it('does not ask a member who is still signed in to sign in', () => {
    open('?why=said-no&to=%2Faccount', true);
    expect(screen.getByText('You are still signed in.')).toBeVisible();
    expect(keys()).toEqual(['Back to where you were']);
  });

  it('does not offer to bring over an account that is in use', () => {
    open('?why=own-account&to=%2Faccount', true);
    expect(keys()).toEqual(['Back to where you were']);
    expect(startBringingCommander).not.toHaveBeenCalled();
  });

  it('brings over an empty account only when the button is pressed', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { assign });
    vi.mocked(startBringingCommander)
      .mockRejectedValueOnce(new ApiError(403, '/link', {}))
      .mockResolvedValueOnce('https://auth.frontierstore.net/auth');
    try {
      open('?why=own-account-empty&to=%2Faccount', true);
      expect(startBringingCommander).not.toHaveBeenCalled();
      const bring = screen.getByRole('button', {
        name: 'Bring the commander here',
      });
      await fireEvent.click(bring);
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'needs a fresh sign-in',
      );
      await fireEvent.click(bring);
      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith(
          'https://auth.frontierstore.net/auth',
        ),
      );
      expect(startBringingCommander).toHaveBeenCalledWith('/account');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
