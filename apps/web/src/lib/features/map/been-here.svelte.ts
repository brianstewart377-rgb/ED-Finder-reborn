// What the signed-in account's own journals say of the systems on the screen,
// for the Map page's "Where I've been" and for the tag on Find's results: one
// question for all of them. Signed out, nothing is asked.
//
// Keyed by the account, so a sign-out or a switch of account never shows
// another's.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { getSystemsHistory, SYSTEMS_ASKED_AT_ONCE } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { beenHereFrom, type BeenHere } from '$lib/galaxy-map/my-systems';

/** `systems`: the ones most wanted first, or null for none (yet). */
export function createBeenHere(systems: () => readonly string[] | null) {
  const session = fromStore(auth);
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const asked = $derived(
    (systems() ?? [])
      // Thousands of stars can be in range: no need to look through them all.
      .slice(0, 2 * SYSTEMS_ASKED_AT_ONCE)
      .filter((one, at, all) => all.indexOf(one) === at)
      .slice(0, SYSTEMS_ASKED_AT_ONCE),
  );
  const answer = createQuery(() => {
    const wanted = asked;
    return {
      queryKey: queryKeys.systemsHistory(accountId ?? '', wanted),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getSystemsHistory(wanted, signal),
      enabled: accountId !== null && wanted.length > 0,
      staleTime: 60_000,
      retry: 0,
    };
  });
  const here = $derived.by((): BeenHere | null => {
    // Never what was read before, once the query is failing.
    if (accountId === null || answer.isError || !answer.data) return null;
    return beenHereFrom(asked, answer.data);
  });

  return {
    get state(): 'nothing' | 'loading' | 'error' | 'ready' {
      if (asked.length === 0) return 'nothing';
      return answer.isError ? 'error' : here ? 'ready' : 'loading';
    },
    /** What the journals say, or null while nothing may be said. */
    get here() {
      return here;
    },
    retry: () => answer.refetch(),
  };
}
