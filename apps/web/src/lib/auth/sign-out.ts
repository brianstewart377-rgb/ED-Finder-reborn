// Signing out of this browser: what is not saved of the plans goes first, and
// then they leave it, and so does the last search on Find. For the key on Account.
import { auth } from '$lib/auth/auth';
import { forgetLastSearch } from '$lib/features/explore/last-search';
import { planAccount } from '$lib/features/plan/account/plan-account.svelte';

export async function signOutHere(): Promise<void> {
  try {
    await planAccount.beforeSignOut();
    await auth.signOut();
    planAccount.putAway();
    forgetLastSearch();
  } catch {
    // The auth store exposes the failure so that the header can offer to try again.
  }
}
