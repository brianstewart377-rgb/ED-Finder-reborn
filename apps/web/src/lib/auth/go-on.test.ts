import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth, type AuthState } from './auth';
import { goesOn, signInAndGoOn, WAITS_MS } from './go-on';

vi.mock('./auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});
const signedInAs = (account_id: string): void =>
  (auth as typeof auth & { set: (value: Partial<AuthState>) => void }).set({
    user: { account_id, commander_name: null, is_owner: false },
  });

describe('what goes on after a fresh sign-in', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    signedInAs('one');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('is what was asked for, once', () => {
    signInAndGoOn('my-data');
    expect(auth.signIn).toHaveBeenCalledExactlyOnceWith();
    expect(goesOn('something else')).toBe(false);
    expect(goesOn('my-data')).toBe(true);
    expect(goesOn('my-data')).toBe(false);
  });

  it('is nothing for another member who signed in instead, or much later', () => {
    signInAndGoOn('my-data');
    signedInAs('two');
    expect(goesOn('my-data')).toBe(false);
    signedInAs('one');
    vi.advanceTimersByTime(WAITS_MS);
    expect(goesOn('my-data')).toBe(false);
  });

  it('is nothing in a browser that keeps nothing, and signing in works', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('no');
      },
      setItem: () => {
        throw new Error('no');
      },
    });
    signInAndGoOn('my-data');
    expect(auth.signIn).toHaveBeenCalledOnce();
    expect(goesOn('my-data')).toBe(false);
  });
});
