// Where the member's commanders were last seen, for every page that measures
// from it. One answer for all of them, kept in step here: it is asked for again
// when the page is looked at again, and every minute while it is in view, since
// the plugin tells the site of each jump. That is a small question. With two
// commanders it goes by the one who is picked for this, or by the one something
// was begun for, or else by the one the page stays with (whose-place.ts), and at
// first by the one who plays (`goneBy` in last-seen.ts).
//
// Keyed by the account, so a sign-out or a switch of account never shows
// another's.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { getExobiologyLastSeen } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { chooses, everySeen, goneBy, staysWith, type Seen } from './last-seen';
import { pageStays, whosePlace, type Chosen } from './whose-place';

export const AGAIN_EVERY_MS = 60_000;

export type LastSeen = ReturnType<typeof createLastSeen>;

export function createLastSeen(open: () => boolean = () => true) {
  const session = fromStore(auth);
  const choice = fromStore(whosePlace);
  const staying = fromStore(pageStays);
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
  let clock = $state(Date.now());
  const now = $derived(Math.max(clock, answer.dataUpdatedAt));
  const picked = $derived(staysWith(each, choice.current));
  // It is over, and does not come back when that one plays again.
  $effect(() => {
    const fid = choice.current?.fid;
    if (fid && !picked && each.some((one) => one.fid === fid))
      whosePlace.pick(null);
  });
  const whose = (begun: Chosen | null): Seen | null =>
    goneBy(each, choice.current, begun);
  const chosen = $derived(whose(staying.current));
  $effect(() => {
    if (chosen?.fid && chosen.fid !== staying.current?.fid)
      pageStays.set({ fid: chosen.fid, during: '' });
  });
  $effect(() => {
    const timer = setInterval(() => (clock = Date.now()), AGAIN_EVERY_MS / 2);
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
    /** What it came back with where it was asked in vain, and when it was
     * answered last: for a page that is left open (NotAnswered). */
    get trouble(): unknown {
      return answer.error;
    },
    get troubleAt(): number {
      return answer.errorUpdatedAt;
    },
    get answeredAt(): number {
      return answer.dataUpdatedAt;
    },
    /** Those who were seen somewhere, the one seen last first. */
    get each(): readonly Seen[] {
      return each;
    },
    /** Whose place is gone by, where nothing has been begun for one of them. */
    get chosen(): Seen | null {
      return chosen;
    },
    /** The same for something that was begun for one of them. */
    goneBy: (begun: Chosen | null): Seen | null =>
      whose(begun ?? staying.current),
    /** Something is begun for one of them by a press: a search, a list. */
    choose: (fid: string | null): Chosen => chooses(each, fid),
    /** What was begun is what the whole site stays with. */
    stay: (begun: Chosen): void => {
      if (begun.fid) pageStays.set(begun);
    },
    /** The one who was picked, by their Frontier ID; null for whoever plays. */
    get picked(): string | null {
      return picked?.fid ?? null;
    },
    pick: (fid: string | null): void =>
      whosePlace.pick(fid === null ? null : chooses(each, fid)),
    /** One of them by their Frontier ID; with none, whoever was seen last. */
    of: (fid: string | null): Seen | null =>
      (fid === null ? each[0] : each.find((one) => one.fid === fid)) ?? null,
    /** The time, for how long ago that was. */
    get now(): number {
      return now;
    },
  };
}
