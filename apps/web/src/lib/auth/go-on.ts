// What a member was about to do when the site asked for a fresh sign-in, so that
// it goes on by itself once they are back.
//
// Signing in goes to Frontier's own page and back, and this one is loaded anew
// then. So what is to go on is kept: for this tab only, for whoever was signed in,
// and for ten minutes, as long as the site waits for Frontier (auth_state_ttl_seconds
// in the API's config.py). It is asked for once and forgotten with that.
import { get } from 'svelte/store';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import { auth } from './auth';

const KEY = PERSISTENCE_KEYS.goOn;
export const WAITS_MS = 10 * 60_000;

const whose = (what: string): string =>
  `${get(auth).user?.account_id ?? ''} ${what}`;

/** Goes to Frontier, comes back to this page, and `goesOn(what)` is true there. */
export function signInAndGoOn(what: string): void {
  try {
    sessionStorage.setItem(KEY, `${Date.now()} ${whose(what)}`);
  } catch {
    // Nothing can be kept here: they press the key once more when they are back.
  }
  auth.signIn();
}

/** Whether the member has just signed in for this. True once. */
export function goesOn(what: string): boolean {
  try {
    const kept = sessionStorage.getItem(KEY) ?? '';
    const [, since, about] = /^(\d+) (.*)$/u.exec(kept) ?? [];
    if (about !== whose(what)) return false;
    sessionStorage.removeItem(KEY);
    const ago = Date.now() - Number(since);
    return ago >= 0 && ago < WAITS_MS;
  } catch {
    return false;
  }
}
