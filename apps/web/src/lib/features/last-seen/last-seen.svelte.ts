// Where the member's commanders were last seen, for every page that measures
// from it. One answer for all of them, kept in step here: it is asked for again
// when the page is looked at again, and every minute while it is in view, since
// the plugin tells the site of each jump. That is a small question. With two
// commanders it goes by the one who is picked for the whole site
// (commanderShown), or else by the one seen last.
//
// Keyed by the account, so a sign-out or a switch of account never shows
// another's.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { getExobiologyLastSeen } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { commanderShown } from '$lib/persistence/stores';
import { chosenOf, everySeen, type Seen } from './last-seen';

export const AGAIN_EVERY_MS = 60_000;

export type LastSeen = ReturnType<typeof createLastSeen>;

export function createLastSeen(open: () => boolean = () => true) {
  commanderShown.hydrate();
  const session = fromStore(auth);
  const choice = fromStore(commanderShown);
  const account = $derived(
    session.current.loading || !session.current.authenticated
      ? null
      : (session.current.user?.account_id ?? ''),
  );
  const answer = createQuery(() => ({
    queryKey: queryKeys.lastSeen(account ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getExobiologyLastSeen(signal),
    enabled: account !== null && open(),
    staleTime: AGAIN_EVERY_MS / 4,
    refetchInterval: AGAIN_EVERY_MS,
    refetchOnWindowFocus: true,
    retry: 0,
  }));
  const each = $derived(account === null ? [] : everySeen(answer.data));
  const chosen = $derived(chosenOf(each, choice.current.value));
  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), AGAIN_EVERY_MS / 2);
    return () => clearInterval(timer);
  });

  return {
    /** There is an answer, or there is none to be had just now. */
    get settled(): boolean {
      return account !== null && !answer.isPending;
    },
    /** When it was last asked, answered or not: another look, though it may say
     * the same. */
    get lookedAt(): number {
      return Math.max(answer.dataUpdatedAt, answer.errorUpdatedAt);
    },
    /** Those who were seen somewhere, the one seen last first. */
    get each(): readonly Seen[] {
      return each;
    },
    /** Whose place is gone by. */
    get chosen(): Seen | null {
      return chosen;
    },
    /** One of them by their Frontier ID; with none, whoever was seen last. */
    of: (fid: string | null): Seen | null =>
      (fid === null ? each[0] : each.find((one) => one.fid === fid)) ?? null,
    /** The time, for how long ago that was. */
    get now(): number {
      return Math.max(now, answer.dataUpdatedAt);
    },
  };
}
