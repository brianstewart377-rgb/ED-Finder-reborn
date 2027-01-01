// Where the member's commanders were last seen, for every page that measures
// from it. One answer for all of them, kept in step here: the plugin tells the
// site of each jump, and it is asked for again within seconds. With two
// commanders it goes by the one who is picked for this, or by the one something
// was begun for, or else by the one the page stays with (whose-place.ts), and at
// first by the one who plays (`whoseItIs` in last-seen.ts). One who plays and has
// no known system is gone by all the same: the pages then have no place, and say
// whose is missing (`noPlace`), and do not take the other one's. Saved systems and
// Compare always have a distance to give: theirs is from the other one then, by
// name (`measured`).
//
// Keyed by the account, so a sign-out or a switch of account never shows
// another's.
import { createQuery, useQueryClient } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { getExobiologyLastSeen } from '$lib/api/client';
import { heard, sureOf } from '$lib/api/pulse';
import { queryKeys } from '$lib/api/query';
import { whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import {
  chooses,
  everyNoPlace,
  everySeen,
  hasPlace,
  measuredFrom,
  staysWith,
  whoseItIs,
  type Measured,
  type NoPlace,
  type Seen,
} from './last-seen';
import { pageStays, whosePlace, type Chosen } from './whose-place';

/** Looked at within this, it is where they are now. */
export const LATELY_MS = 60_000;
const TICK_MS = 30_000;

/** Something begun for one of them, and whether it is in use. */
type Begun = Chosen & { pressed?: boolean };

export type LastSeen = ReturnType<typeof createLastSeen>;

export function createLastSeen(open: () => boolean = () => true) {
  const client = useQueryClient();
  const session = fromStore(auth);
  const beat = fromStore(heard);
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
    ...whileOpen({ place: 0, playing: 0 }),
    retry: 0,
  }));
  const each = $derived(account === null ? [] : everySeen(answer.data));
  /** Those of whom no system is known. */
  const without = $derived(account === null ? [] : everyNoPlace(answer.data));
  const all = $derived([...each, ...without]);
  let clock = $state(Date.now());
  const now = $derived(Math.max(clock, answer.dataUpdatedAt));
  /** Up to when it is known that this is where they are: it was answered then, or
   * the site has said since that nothing of it has changed. */
  const known = $derived.by(() => {
    void beat.current;
    return Math.max(
      answer.dataUpdatedAt,
      sureOf(client, queryKeys.lastSeen(account ?? '')),
    );
  });
  const picked = $derived(staysWith(all, choice.current));
  // It is over, and does not come back when that one plays again.
  $effect(() => {
    const fid = choice.current?.fid;
    if (fid && !picked && all.some((one) => one.fid === fid))
      whosePlace.pick(null);
  });
  const whose = (begun: Begun | null): Seen | NoPlace | null =>
    whoseItIs(each, without, choice.current, begun);
  const theirs = $derived(whose(staying.current));
  const chosen = $derived(theirs && hasPlace(theirs) ? theirs : null);
  $effect(() => {
    if (theirs?.fid && theirs.fid !== staying.current?.fid)
      pageStays.set({ fid: theirs.fid, during: '' });
  });
  $effect(() => {
    const timer = setInterval(() => (clock = Date.now()), TICK_MS);
    return () => clearInterval(timer);
  });

  return {
    /** There is an answer, or there is none to be had just now. */
    get settled(): boolean {
      return account !== null && !answer.isPending;
    },
    /** When it was last looked at, answered or not: another look, though it may
     * say the same. */
    get lookedAt(): number {
      return Math.max(known, answer.errorUpdatedAt);
    },
    /** What it came back with where it was asked in vain, and when it was
     * answered last: for a page that is left open (NotAnswered). */
    get trouble(): unknown {
      return answer.error;
    },
    /** It could not be read, and there is nothing from before. */
    get failed(): boolean {
      return account !== null && answer.isError && !answer.data;
    },
    again: () => void answer.refetch(),
    get troubleAt(): number {
      return answer.errorUpdatedAt;
    },
    get answeredAt(): number {
      return known;
    },
    /** Those who were seen somewhere, the one seen last first. */
    get each(): readonly Seen[] {
      return each;
    },
    /** Those of whom no system is known. */
    get without(): readonly NoPlace[] {
      return without;
    },
    /** Whose place is gone by, where nothing has been begun for one of them. None
     * also where that one's system is not known: `noPlace` says so then. */
    get chosen(): Seen | null {
      return chosen;
    },
    /** The one the page goes by, whose system is not known: there is no place to
     * measure from, and it is theirs that is missing. None where there is a place,
     * and until there is an answer. */
    get noPlace(): NoPlace | null {
      return theirs && !hasPlace(theirs) ? theirs : null;
    },
    /** For a page that always has a distance to give: from whom, and why where that
     * is not the one it goes by. None until it is known who that is. */
    get measured(): Measured | null {
      return account === null || answer.isPending
        ? null
        : measuredFrom(each, theirs, now);
    },
    /** The commander the page goes by, with a place or without, by their Frontier
     * ID. */
    get whose(): string | null {
      return theirs?.fid ?? null;
    },
    /** The same for something that was begun for one of them. */
    goneBy: (begun: Begun | null): Seen | null => {
      const one = whose(begun ?? staying.current);
      return one && hasPlace(one) ? one : null;
    },
    /** And whose that is, with a place or without, by their Frontier ID. */
    whoseFor: (begun: Begun | null): string | null =>
      whose(begun ?? staying.current)?.fid ?? null,
    /** What one of them is called, with a place or without; none where the member has
     * no other one. */
    named: (fid: string | null): string | null =>
      all.find((one) => one.fid === fid)?.commander ?? null,
    /** Something is begun for one of them by a press: a search, a list. */
    choose: (fid: string | null): Chosen => chooses(all, fid),
    /** What was begun is what the whole site stays with. That they fly along it
     * holds for its own page alone. */
    stay: ({ fid, during }: Chosen): void => {
      if (fid) pageStays.set({ fid, during });
    },
    /** The one who was picked, by their Frontier ID; null for whoever plays. */
    get picked(): string | null {
      return picked?.fid ?? null;
    },
    pick: (fid: string | null): void =>
      whosePlace.pick(fid === null ? null : chooses(all, fid)),
    /** One of them by their Frontier ID; with none, whoever was seen last. */
    of: (fid: string | null): Seen | null =>
      (fid === null ? each[0] : each.find((one) => one.fid === fid)) ?? null,
    /** The time, for how long ago that was. */
    get now(): number {
      return now;
    },
  };
}
