// Whether the systems on a page can be claimed: one question for all of them,
// and the shared words for each (./can-claim.ts). Nothing asked is about the
// member; which systems are their own comes from their colonies, and is only
// asked for where a claimed system can be on the page.
import { createQueries, createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import {
  CAN_CLAIM_AT_ONCE,
  getCanClaim,
  getHaulColonies,
  type HaulColoniesAnswer,
  type SystemClaimState,
} from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import type { Id64 } from '$lib/domain/id64';
import { claimLine, type ClaimLine } from './can-claim';

/** The member's colonies: every system they have claimed. Undefined while it
 *  is not known, or signed out. The Map page asks the same, once for both. */
export function createMyColoniesAnswer(wanted: () => boolean = () => true) {
  const session = fromStore(auth);
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const answer = createQuery(() => ({
    queryKey: queryKeys.colonies(accountId ?? '', []),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getHaulColonies([], signal),
    enabled: accountId !== null && wanted(),
    staleTime: 60_000,
    retry: 0,
  }));
  return {
    /** On its way: whose a system is may not be said yet. */
    get pending() {
      return (
        wanted() &&
        (session.current.loading || (accountId !== null && answer.isPending))
      );
    },
    // Never what was read before, once the query is failing: the sign-in may
    // have ended.
    get data(): HaulColoniesAnswer | undefined {
      return accountId === null || answer.isError ? undefined : answer.data;
    },
  };
}

export function createCanClaim(
  /** The systems, always in the same order for the same systems: a question
   *  is only asked again when its systems change. */
  systems: () => readonly Id64[],
  {
    mine = false,
    now = Date.now,
  }: {
    /** Whether the member's own colonies can be among them. */
    mine?: boolean;
    now?: () => number;
  } = {},
) {
  const parts = $derived.by(() => {
    const every = [...new Set(systems())];
    const cut: Id64[][] = [];
    for (let at = 0; at < every.length; at += CAN_CLAIM_AT_ONCE)
      cut.push(every.slice(at, at + CAN_CLAIM_AT_ONCE));
    return cut;
  });
  const answers = createQueries(() => ({
    queries: parts.map((part) => ({
      queryKey: queryKeys.canClaim(part),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getCanClaim(part, signal),
      // What it is made from changes once a night.
      staleTime: 5 * 60_000,
      retry: 0,
    })),
  }));
  const states = $derived(
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew from the answers, never changed
    new Map<string, SystemClaimState | null>(
      parts.flatMap((part, at) => {
        const answer = answers[at];
        if (!answer || answer.isPending) return [];
        const found = new Map(
          (answer.isError ? [] : answer.data).map((one) => [
            one.system_id64,
            one,
          ]),
        );
        return part.map((id): [string, SystemClaimState | null] => [
          id,
          found.get(id) ?? null,
        ]);
      }),
    ),
  );
  const colonies = createMyColoniesAnswer(() => mine);
  const own = $derived(
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew from the answer, never changed
    new Set(
      mine && colonies.data?.claims_known
        ? colonies.data.colonies.map((one) => one.system_id64)
        : [],
    ),
  );

  return {
    /** The site's answer; null when it has none, undefined on its way. */
    state: (id64: string): SystemClaimState | null | undefined =>
      states.get(id64),
    mine: (id64: string): boolean => own.has(id64),
    /** The words for one, or null while they are on their way. */
    line(id64: string, freeOn: string | null = null): ClaimLine | null {
      if (own.has(id64)) return claimLine(null, now(), { mine: true });
      const state = states.get(id64);
      return state === undefined || colonies.pending
        ? null
        : claimLine(state, now(), { freeOn });
    },
  };
}
