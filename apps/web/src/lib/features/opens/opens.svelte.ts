// What a claim opens, asked of one system at a time, and only where its page, its
// "Why here?" or Compare is open: never of a list.
import { createQueries } from '@tanstack/svelte-query';
import { getClaimOpens, type ClaimOpens } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import type { Id64 } from '$lib/domain/id64';

export function createOpens(systems: () => readonly Id64[]) {
  const every = $derived(
    systems().filter((id, at, all) => all.indexOf(id) === at),
  );
  const answers = createQueries(() => ({
    queries: every.map((id64) => ({
      queryKey: queryKeys.claimOpens(id64),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getClaimOpens(id64, signal),
      // It changes with the nightly work, or when somebody claims near there.
      staleTime: 30 * 60_000,
      refetchOnWindowFocus: false,
      retry: 0,
    })),
  }));
  /** Undefined on its way, or not asked; null where nothing can be said. */
  return (id64: string): ClaimOpens | null | undefined => {
    const answer = answers[every.findIndex((one) => one === id64)];
    return !answer || answer.isPending ? undefined : (answer.data ?? null);
  };
}
