import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import { startInvitedSignIn } from '$lib/api/client';
import { createAuthStore, type AuthApi } from './auth';
import {
  forgetInvite,
  inviteIn,
  keepInvite,
  keptInvite,
  signInWithInvite,
} from './invite';

vi.mock('$lib/api/client', () => ({
  authLogout: vi.fn(),
  claimOwner: vi.fn(),
  getAuthSession: vi.fn(),
  frontierLoginUrl: (to: string) => `/login?return_to=${to}`,
  startInvitedSignIn: vi.fn(),
}));

const secret = 'x'.repeat(43);
const frontier = 'https://auth.frontierstore.net/auth?state=1';
const assign = vi.fn();

function store(session: Partial<AuthApi> = {}) {
  return createAuthStore(
    {
      session: vi.fn().mockResolvedValue({ authenticated: false }),
      logout: vi.fn(),
      claimOwner: vi.fn(),
      ...session,
    } as AuthApi,
    { set: () => true, clear: () => true },
  );
}

describe('an invite link that was opened', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    sessionStorage.clear();
    forgetInvite();
    vi.stubGlobal('location', {
      assign,
      pathname: '/find',
      search: '',
      hash: '',
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is read from the last part of the address, and only when it is one', () => {
    expect(inviteIn(`#${secret}`)).toBe(secret);
    for (const odd of ['', '#', '#short', '#<script>', `#${secret} x`])
      expect(inviteIn(odd)).toBeNull();
  });

  it('is kept for this tab only, until it is forgotten', () => {
    keepInvite(secret);
    expect(keptInvite()).toBe(secret);
    expect(localStorage.length).toBe(0);
    forgetInvite();
    expect(keptInvite()).toBeNull();
  });

  it('works in a browser that keeps nothing', () => {
    const none = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.stubGlobal('sessionStorage', {
      getItem: none,
      setItem: none,
      removeItem: none,
    });
    keepInvite(secret);
    expect(keptInvite()).toBe(secret);
    forgetInvite();
    expect(keptInvite()).toBeNull();
  });

  it('goes to Frontier with the secret in the question, not in an address', async () => {
    vi.mocked(startInvitedSignIn).mockResolvedValue(frontier);
    expect(await signInWithInvite(secret)).toBeNull();
    expect(startInvitedSignIn).toHaveBeenCalledWith(secret);
    expect(assign).toHaveBeenCalledWith(frontier);
    expect(JSON.stringify(assign.mock.calls)).not.toContain(secret);
  });

  it.each([
    [410, 'invite-gone', false],
    [429, 'busy', true],
    [503, 'not-ready', true],
    [500, 'went-wrong', true],
  ] as const)(
    'when the site answers %i it says %s',
    async (status, why, stillKept) => {
      keepInvite(secret);
      vi.mocked(startInvitedSignIn).mockRejectedValue(
        new ApiError(status, '/invite', {}),
      );
      expect(await signInWithInvite(secret)).toBe(why);
      expect(assign).not.toHaveBeenCalled();
      expect(keptInvite() !== null).toBe(stillKept);
    },
  );

  it('is used by whichever sign-in button is pressed', async () => {
    vi.mocked(startInvitedSignIn).mockResolvedValue(frontier);
    keepInvite(secret);
    store().signIn('/build');
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(frontier));
    expect(assign).toHaveBeenCalledOnce();
  });

  it('that no longer works lands on the page that says so', async () => {
    vi.mocked(startInvitedSignIn).mockRejectedValue(
      new ApiError(410, '/invite', {}),
    );
    keepInvite(secret);
    store().signIn();
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith('/sign-in?why=invite-gone'),
    );
  });

  it('is forgotten once somebody is signed in, and not before', async () => {
    keepInvite(secret);
    await store().bootstrap();
    expect(keptInvite()).toBe(secret);
    const session = vi.fn().mockResolvedValue({
      authenticated: true,
      user: { account_id: 'one', is_owner: false },
    });
    await store({ session }).bootstrap();
    expect(keptInvite()).toBeNull();
  });

  it('leaves the ordinary sign-in as it was for everybody else', () => {
    store().signIn();
    store().signIn('/account');
    expect(assign.mock.calls).toEqual([
      ['/login?return_to=/find'],
      ['/login?return_to=/account'],
    ]);
    expect(startInvitedSignIn).not.toHaveBeenCalled();
  });
});
