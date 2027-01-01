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
import { signInEnded, whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import type { Id64 } from '$lib/domain/id64';
import { thisMinute } from '$lib/words/this-minute';
import { claimLine, type ClaimLine } from './can-claim';
import type { MayClaim } from './who-may-claim';
import { createMayClaim } from './who-may-claim.svelte';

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
    // Which builds count goes with the member's ticks in Haul.
    ...whileOpen({ haul: 60, marks: 0 }),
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
    get data(): HaulColoniesAnswer | undefined {
      return accountId === null || signInEnded(answer.error)
        ? undefined
        : answer.data;
    },
  };
}

export function createCanClaim(
  /** The systems, always in the same order for the same systems: a question
   *  is only asked again when its systems change. */
  systems: () => readonly Id64[],
  {
    mine = false,
    may,
    now = () => thisMinute().valueOf(),
  }: {
    /** Whether the member's own colonies can be among them; or that only while
     *  there is a system to tell it of. */
    mine?: boolean | (() => boolean);
    /** Who of theirs may claim, where the page knows it; else it is asked for. */
    may?: () => MayClaim | null;
    now?: () => number;
  } = {},
) {
  const parts = $derived.by(() => {
    const every = systems().filter((id, at, all) => all.indexOf(id) === at);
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
      // What it is made from changes once a night, or when a claim is heard of.
      staleTime: 5 * 60_000,
      refetchOnWindowFocus: true,
      retry: 0,
    })),
  }));
  const states = $derived(
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew from the answers, never changed
    new Map<string, SystemClaimState | null>(
      parts.flatMap((part, at) => {
        const answer = answers[at];
        if (!answer || answer.isPending) return [];
        const found = answer.data ?? [];
        return part.map((id): [string, SystemClaimState | null] => [
          id,
          found.find((one) => one.system_id64 === id) ?? null,
        ]);
      }),
    ),
  );
  const colonies = mine
    ? createMyColoniesAnswer(typeof mine === 'function' ? mine : undefined)
    : null;
  const own = $derived(
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew from the answer, never changed
    new Set(
      colonies?.data?.claims_known
        ? colonies.data.colonies.map((one) => one.system_id64)
        : [],
    ),
  );

  // Who may claim is only asked for where something can be claimed.
  const some = $derived(
    [...states].some(
      ([id, state]) =>
        state !== null && !own.has(id) && claimLine(state, 0).tone === 'yes',
    ),
  );
  const asked = may ? null : createMayClaim(() => some);

  return {
    /** Some of it could not be read: then nothing is known of those systems. */
    get failed(): boolean {
      return answers.some((one) => one.isError && !one.data);
    },
    /** Asks again what could not be read. */
    again(): void {
      for (const one of answers) if (one.isError) void one.refetch();
    },
    /** The site's answer; null when it has none, undefined on its way. */
    state: (id64: string): SystemClaimState | null | undefined =>
      states.get(id64),
    mine: (id64: string): boolean => own.has(id64),
    /** The words for one, or null while they are on their way. */
    line(id64: string, freeOn: string | null = null): ClaimLine | null {
      if (own.has(id64)) return claimLine(null, now(), { mine: true });
      const state = states.get(id64);
      if (state === undefined || colonies?.pending) return null;
      const said = claimLine(state, now(), { freeOn });
      if (said.tone !== 'yes') return said;
      const theirs = may ? may() : asked!.now;
      return theirs && claimLine(state, now(), { freeOn, may: theirs });
    },
    /** The same of the system alone, whoever asks: nothing of the member. */
    ofIt(id64: string): ClaimLine | null {
      const state = states.get(id64);
      return state === undefined ? null : claimLine(state, now());
    },
  };
}
