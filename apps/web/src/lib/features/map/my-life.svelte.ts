// What the Map's Exobiology view asks the site, and when (./exobiology-view.ts
// makes the view of it). Only while the view is open, one question after the other,
// each kept five minutes: what the member has on board and has lost and sold, then
// where to sell if there is anything to, then the life they flew past. The targets
// are asked of nobody: the Exobiology page has found them (./exobiology-view.ts). The
// first question is for what EDMC has to fly, as they stand in that order.
//
// It goes by one commander, the one the site goes by (../last-seen). Keyed by the
// account, so a sign-out or a switch of account never shows another's.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import {
  ApiError,
  getExobiologyFlownPast,
  getExobiologySamplesOnMap,
  getExobiologyWhereToSell,
} from '$lib/api/client';
import { goesWith } from '$lib/api/pulse';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { ABOARD } from '$lib/features/exobiology/aboard';
import {
  asItWas,
  asOf,
  elsewhereLine,
  onBoard,
} from '$lib/features/exobiology/as-of';
import { createYourPcs } from '$lib/features/pcs/your-pcs.svelte';
import { createMyRoute } from '$lib/features/route/my-route.svelte';
import { thisMinute } from '$lib/words/this-minute';
import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';

const KEPT_MS = 5 * 60_000;
/** While the view is left open beside the game: where to sell goes with where they
 * are, and what they flew past with what they fly, no oftener than this (seconds). */
const AS_THEY_FLY = { sell: { place: 300 }, passed: { flown: 900 } };

const signedOut = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 401;
const retry = (failures: number, error: unknown): boolean =>
  !signedOut(error) && failures < 1;

/** How a question of the view stands. */
export type Asked = 'waiting' | 'there' | 'failed';

export function createMyLife(
  open: () => boolean,
  /** Another view goes by the same commander's place. */
  near: () => boolean = open,
) {
  const session = fromStore(auth);
  const account = $derived(
    session.current.loading || !session.current.authenticated
      ? null
      : (session.current.user?.account_id ?? null),
  );
  const where = createLastSeen(() => near());
  /** Once it is known whose it is: with two, the ways are from the one's place. */
  const asks = $derived(open() && account !== null && where.settled);

  const route = createMyRoute(() => asks);
  const tripDone = $derived(asks && !route.asking);

  const samples = createQuery(() => ({
    queryKey: [...queryKeys.mySamples(account ?? ''), 'on-map'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getExobiologySamplesOnMap(signal),
    enabled: tripDone,
    staleTime: KEPT_MS,
    retry,
    ...goesWith(ABOARD),
  }));
  const holding = $derived.by(() => {
    if (account === null || signedOut(samples.error)) return null;
    const all = samples.data?.holdings ?? [];
    return all.find((one) => one.journal_fid === where.whose) ?? all[0] ?? null;
  });
  const samplesDone = $derived(
    tripDone && !samples.isPending && !samples.isFetching,
  );
  const carries = $derived((holding?.samples_total ?? 0) > 0);

  const selling = createQuery(() => ({
    queryKey: [
      ...queryKeys.whereToSell(account ?? '', where.whose, null),
      'on-map',
    ],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getExobiologyWhereToSell(where.whose, signal),
    enabled: samplesDone && carries,
    staleTime: KEPT_MS,
    retry,
    ...goesWith(AS_THEY_FLY.sell),
  }));
  const sellingDone = $derived(
    samplesDone && (!carries || (!selling.isPending && !selling.isFetching)),
  );

  const flown = createQuery(() => ({
    queryKey: [
      ...queryKeys.auth(),
      account ?? '',
      'flown-past',
      where.whose,
      'on-map',
    ],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getExobiologyFlownPast(where.whose, signal),
    enabled: sellingDone,
    staleTime: KEPT_MS,
    retry,
    ...goesWith(AS_THEY_FLY.passed),
  }));

  // Of when what is on board is, by the rule of My samples and of Now: it goes by
  // what each of their PCs sends too, which is asked last.
  const pcs = createYourPcs(
    () =>
      sellingDone && !flown.isPending && Boolean(samples.data?.plugin_heard_at),
  );
  const now = $derived(thisMinute());
  const when = $derived(
    holding && samples.data ? asOf(samples.data, holding, now, pcs.keys) : null,
  );
  // Texts, so that the map is not worked out again with every half minute.
  const old = $derived(onBoard(when, now));
  const elsewhere = $derived(
    (when?.elsewhere ?? [])
      .map((one) =>
        elsewhereLine(one, now, session.current.user?.commander_names),
      )
      .join(' ') || null,
  );

  const stands = (one: { data: unknown; isError: boolean }): Asked =>
    one.data ? 'there' : one.isError ? 'failed' : 'waiting';

  return {
    /** Whose it is and where they are. */
    where,
    get signedIn(): boolean {
      return account !== null;
    },
    /** Why nobody is: that is being checked, could not be, or nobody is. */
    get visitor(): 'checking' | 'not-checked' | 'signed-out' | null {
      if (account !== null) return null;
      if (session.current.loading) return 'checking';
      return session.current.error ? 'not-checked' : 'signed-out';
    },
    /** What EDMC has to fly of the commander the page goes by; undefined until that
     * is known. Where it could not be read it is as if there were nothing. */
    get trip() {
      return tripDone ? route.before(route.theirs(where.whose)) : undefined;
    },
    /** What the commander has that the page goes by; null until it is read. */
    get holding() {
      return holding;
    },
    /** "On 30 November, 12:30", where what they had on board is not today's. */
    get aboardOn(): string | null {
      return old && asItWas(old);
    },
    /** That they played since on a PC that did not send it. */
    get maybeSold(): string | null {
      return elsewhere;
    },
    get onMap() {
      return holding && (samples.data?.on_map ?? null);
    },
    /** Where they can sell what they carry; null with nothing to sell. */
    get sell() {
      return carries && !signedOut(selling.error)
        ? (selling.data?.samples ?? null)
        : null;
    },
    get passed() {
      return account !== null && !signedOut(flown.error)
        ? (flown.data ?? null)
        : null;
    },
    /** How each question stands, for what the panel says. */
    get asked(): Readonly<
      Record<'place' | 'trip' | 'samples' | 'selling' | 'passed', Asked>
    > {
      return {
        place: where.failed ? 'failed' : where.settled ? 'there' : 'waiting',
        trip: !tripDone ? 'waiting' : route.failed ? 'failed' : 'there',
        samples: stands(samples),
        selling: carries ? stands(selling) : 'there',
        passed: stands(flown),
      };
    },
    /** Asks again what could not be read. */
    again(): void {
      for (const one of [samples, selling, flown])
        if (one.isError) void one.refetch();
      if (where.failed) where.again();
      if (route.failed) void route.again();
    },
  };
}
