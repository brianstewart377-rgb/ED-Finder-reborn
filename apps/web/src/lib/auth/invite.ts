// The invite link an invited player opened, until they are in.
//
// The secret stands after the "#" of the link, which a browser never sends to
// a server. The invite page takes it off the address bar at once and keeps it
// here: for this tab only, so that a reload, or a sign-in that did not work the
// first time, does not need the link again. Every sign-in button of the tab
// then uses it, and it is forgotten as soon as somebody is signed in.
import { ApiError } from '@ed-finder/api-client/core';
import { startInvitedSignIn } from '$lib/api/client';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import type { SignInWhy } from './sign-in-words';

const KEY = PERSISTENCE_KEYS.invite;
const SECRET = /^[A-Za-z0-9_-]{20,200}$/u;

// For a browser that keeps nothing: the page still works until it is reloaded.
let held: string | null = null;

/** The secret in the last part of a link, or null when it is not one. */
export function inviteIn(hash: string): string | null {
  const secret = hash.replace(/^#/u, '');
  return SECRET.test(secret) ? secret : null;
}

export function keepInvite(secret: string): void {
  held = secret;
  try {
    sessionStorage.setItem(KEY, secret);
  } catch {
    // Held in the page.
  }
}

export function keptInvite(): string | null {
  try {
    const kept = sessionStorage.getItem(KEY);
    if (kept !== null) return SECRET.test(kept) ? kept : null;
  } catch {
    // Nothing can be read: what the page holds.
  }
  return held;
}

export function forgetInvite(): void {
  held = null;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}

const BY_STATUS: Record<number, SignInWhy> = {
  410: 'invite-gone',
  429: 'busy',
  503: 'not-ready',
};

/** Goes to Frontier with the invite, or says what stopped it. */
export async function signInWithInvite(
  secret: string,
): Promise<SignInWhy | null> {
  try {
    location.assign(await startInvitedSignIn(secret));
    return null;
  } catch (cause) {
    const why =
      (cause instanceof ApiError && BY_STATUS[cause.status]) || 'went-wrong';
    if (why === 'invite-gone') forgetInvite();
    return why;
  }
}
