// Signing out of this browser: what is not saved of the plans goes first, and
// then all that is kept here for the member leaves. Both keys on Account do it:
// Sign out, and Sign out everywhere. What is to leave too belongs in here.
import { auth } from '$lib/auth/auth';
import { forgetLastSearch } from '$lib/features/explore/last-search';
import { planAccount } from '$lib/features/plan/account/plan-account.svelte';

/** Fails where the site does not answer, and then everything stays. `first`: what
 * is to be done before this browser is signed out. */
export async function leaveThisBrowser(
  first: () => Promise<unknown> = async () => {},
): Promise<void> {
  await planAccount.beforeSignOut();
  await first();
  await auth.signOut();
  planAccount.putAway();
  forgetLastSearch();
}

export async function signOutHere(): Promise<void> {
  try {
    await leaveThisBrowser();
  } catch {
    // The auth store exposes the failure so that the header can offer to try again.
  }
}
