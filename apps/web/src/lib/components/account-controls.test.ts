import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth, type AuthState } from '$lib/auth/auth';
import { flushSync } from 'svelte';
import AccountControls from './AccountControls.svelte';
import SignInKey from './SignInKey.svelte';

vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return {
    auth: {
      ...writable({}),
      signIn: vi.fn(),
      bootstrap: vi.fn(),
    },
  };
});

const state = auth as typeof auth & { set: (value: AuthState) => void };
const guest: AuthState = {
  loading: false,
  authenticated: false,
  user: null,
  ownerClaimAvailable: false,
  error: null,
};

describe('shared account controls', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    state.set(guest);
  });
  afterEach(cleanup);

  it('offers guests the existing Frontier sign-in flow', async () => {
    render(AccountControls);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Sign in with Frontier' }),
    );
    expect(auth.signIn).toHaveBeenCalledOnce();
  });

  it('is quiet while a card on the page has the orange key for it', () => {
    render(AccountControls);
    const top = () => screen.getAllByRole('button')[0];
    expect(top()).toHaveClass('primary-button');
    const card = render(SignInKey);
    flushSync();
    expect(top()).toHaveClass('quiet-button');
    expect(top()).not.toHaveClass('primary-button');
    expect(screen.getByTestId('sign-in-here')).toHaveClass('main');
    card.unmount();
    flushSync();
    expect(top()).toHaveClass('primary-button');
  });

  it('waits for session discovery and lets a failed check retry', async () => {
    state.set({ ...guest, loading: true });
    render(AccountControls);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Checking your sign-in',
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    state.set({ ...guest, error: 'offline' });
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Try again' }),
    );
    expect(auth.bootstrap).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toHaveTextContent('Sign-in not checked');
  });

  describe('the commanders it names', () => {
    const signedIn = (user: Record<string, unknown>) =>
      state.set({
        ...guest,
        authenticated: true,
        user: {
          account_id: 'test-account',
          commander_name: null,
          is_owner: false,
          ...user,
        },
      });
    const link = () => screen.getByRole('link', { name: /Commander/ });

    it('names every commander of the account, one to a line', () => {
      signedIn({
        commander_name: 'Test Commander Two',
        commander_names: ['Test Commander One', 'Test Commander Two'],
      });
      render(AccountControls);
      const lines = [...link().querySelectorAll('.commander-names > span')];
      expect(lines.map((line) => line.textContent)).toEqual([
        'Test Commander One',
        'Test Commander Two',
      ]);
      // Where a name is cut, or only the picture is there, the title has both.
      for (const part of ['.commander-names', '.commander-person'])
        expect(link().querySelector(part)).toHaveAttribute(
          'title',
          'Test Commander One · Test Commander Two',
        );
      // And each is said once to a screen reader.
      expect(link()).toHaveAccessibleName(
        /^Test Commander One\s*Test Commander Two$/u,
      );
    });

    it('names a single commander on its own', () => {
      signedIn({
        commander_name: 'Test Commander One',
        commander_names: ['Test Commander One'],
      });
      render(AccountControls);
      expect(link()).toHaveTextContent('Test Commander One');
      expect(link().querySelectorAll('.commander-names > span')).toHaveLength(
        1,
      );
    });

    it('still names the commander when the answer has only the one name', () => {
      signedIn({ commander_name: 'Test Commander One' });
      render(AccountControls);
      expect(link()).toHaveTextContent('Test Commander One');
    });

    it('shows two commanders who share a name, without failing', () => {
      signedIn({
        commander_names: ['Test Commander One', 'Test Commander One'],
      });
      render(AccountControls);
      expect(link().querySelectorAll('.commander-names > span')).toHaveLength(
        2,
      );
    });

    it('falls back to a plain label when the account has no commander yet', () => {
      signedIn({});
      render(AccountControls);
      expect(
        screen.getByRole('link', { name: 'Commander account' }),
      ).toBeInTheDocument();
    });
  });

  it('leads to Account, where Sign out is, and has no key for it here', () => {
    state.set({
      ...guest,
      authenticated: true,
      user: {
        account_id: 'test-account',
        commander_name: 'Test Commander',
        is_owner: false,
      },
    });
    render(AccountControls);
    expect(
      screen.getByRole('link', { name: 'Test Commander' }),
    ).toHaveAttribute('href', '/account');
    // A side panel's Close lies over this corner.
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
