// What lives in the system a page is about, for the member who is signed in. Asked
// once for a page, whatever shows it, and again when they have sampled something.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import {
  getExobiologySystem,
  type ExobiologySystemLife,
} from '$lib/api/client';
import { goesWith } from '$lib/api/pulse';
import { queryKeys } from '$lib/api/query';
import { signInEnded } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';

export type SystemLife = ReturnType<typeof createSystemLife>;

export function createSystemLife(id64: () => string | null) {
  const session = fromStore(auth);
  const account = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const answer = createQuery(() => ({
    queryKey: queryKeys.systemLife(account ?? '', id64() ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getExobiologySystem(id64()!, signal),
    enabled: account !== null && id64() !== null,
    // All they fly counts as a change: not for each jump.
    ...goesWith({ flown: 600 }),
    staleTime: 10 * 60_000,
    retry: 0,
  }));

  return {
    /** Null while it is not there: signed out, on its way, or not to be had. */
    get life(): ExobiologySystemLife | null {
      return account === null || signInEnded(answer.error)
        ? null
        : (answer.data ?? null);
    },
    get failed(): boolean {
      return account !== null && answer.isError && !answer.data;
    },
    retry: () => answer.refetch(),
  };
}
