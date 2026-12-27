import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { replaceState } from '$app/navigation';
import { auth, type AuthState } from '$lib/auth/auth';
import { forgetInvite, keptInvite } from '$lib/auth/invite';
import InvitePage from './+page.svelte';

vi.mock('$app/state', () => ({
  page: { url: new URL('http://localhost/invite') },
}));
vi.mock('$app/navigation', async () => {
  const { onMount } = await import('svelte');
  return {
    afterNavigate: (then: () => void) => onMount(then),
    replaceState: vi.fn((url: string) => {
      history.replaceState({}, '', url);
    }),
  };
});
vi.mock('$lib/api/client', () => ({ startInvitedSignIn: vi.fn() }));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const secret = 'S'.repeat(43);
const state = auth as typeof auth & { set: (value: AuthState) => void };
const visitor: AuthState = {
  loading: false,
  authenticated: false,
  user: null,
  ownerClaimAvailable: false,
  error: null,
};

describe('the page an invite link opens', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    forgetInvite();
    history.replaceState({}, '', '/invite');
    state.set(visitor);
  });
  afterEach(cleanup);

  it('says what this is, and signs in, with the secret off the address bar', async () => {
    location.hash = `#${secret}`;
    render(InvitePage);
    expect(
      await screen.findByRole('heading', {
        name: 'You are invited to ED-Finder',
      }),
    ).toBeVisible();
    expect(location.href).not.toContain(secret);
    expect(document.body.innerHTML).not.toContain(secret);
    expect(replaceState).toHaveBeenCalledOnce();
    await fireEvent.click(
      document.querySelector<HTMLButtonElement>('.ways button')!,
    );
    expect(auth.signIn).toHaveBeenCalledOnce();
    expect(keptInvite()).toBe(secret);
  });

  it('is still good after a reload, which has no secret in its address', async () => {
    location.hash = `#${secret}`;
    render(InvitePage);
    await screen.findByText('You are invited to ED-Finder');
    cleanup();
    render(InvitePage);
    expect(
      await screen.findByText('You are invited to ED-Finder'),
    ).toBeVisible();
  });

  it('says so when only part of the link was opened', async () => {
    location.hash = '#half';
    render(InvitePage);
    expect(
      await screen.findByText('This invite link is not whole'),
    ).toBeVisible();
    expect(keptInvite()).toBeNull();
  });

  it('tells a member that they need none', async () => {
    location.hash = `#${secret}`;
    state.set({
      ...visitor,
      authenticated: true,
      user: { account_id: 'one', commander_name: null, is_owner: false },
    });
    render(InvitePage);
    expect(await screen.findByText('You are in already')).toBeVisible();
    // They may be the one who used it.
    expect(document.querySelector('main')).not.toHaveTextContent('still good');
  });
});
