// What the Map's Exploring view asks the site, and when (./exploring-view.ts makes the
// view of it): once it is known whose place the page goes by, where that commander went
// in the days that are chosen, and then which of their PCs did not send. Only while the
// view is open. Another choice of days is another question; what was asked is kept.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { ApiError, getJournalOnMap } from '$lib/api/client';
import { goesWith } from '$lib/api/pulse';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { atTime } from '$lib/features/exobiology/as-of';
import type { LastSeen } from '$lib/features/last-seen/last-seen.svelte';
import { calledAll, silentAfter } from '$lib/features/pcs/who-sends';
import { createYourPcs } from '$lib/features/pcs/your-pcs.svelte';
import { isYear, THIRTY_DAYS } from './exploring-view';
import { timeZone } from './flight-log.svelte';
import { thisMinute } from '$lib/words/this-minute';

/** Neither the last 30 days nor a year. */
const isTrip = (span: string | null): boolean =>
  span !== null && span !== THIRTY_DAYS && !isYear(span);

const KEPT_MS = 5 * 60_000;
/** While they fly with the view open: no oftener than this (seconds). */
const AS_THEY_FLY = { flown: 300 };

export function createMyExploring(
  /** The days that are chosen; null while the view is not open. */
  span: () => string | null,
  where: LastSeen,
) {
  const session = fromStore(auth);
  const account = $derived(
    session.current.loading || !session.current.authenticated
      ? null
      : (session.current.user?.account_id ?? null),
  );
  const answer = createQuery(() => ({
    queryKey: [
      ...queryKeys.auth(),
      account ?? '',
      'journal-on-map',
      where.whose,
      span(),
    ],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getJournalOnMap(span()!, where.whose, timeZone(), signal),
    enabled: account !== null && span() !== null && where.settled,
    staleTime: KEPT_MS,
    // A year is read from the journals line by line: not twice over.
    retry: false,
    ...goesWith(AS_THEY_FLY),
  }));
  const signedOut = $derived(
    answer.error instanceof ApiError && answer.error.status === 401,
  );
  const data = $derived(
    account !== null && !signedOut ? (answer.data ?? null) : null,
  );
  /** The choices there were, while another one is on its way. */
  let choices = $state.raw<{
    whose: string | null;
    years: readonly number[];
    trips: NonNullable<typeof data>['trips'];
  } | null>(null);
  $effect(() => {
    if (account === null) choices = null;
    else if (data)
      choices = { whose: data.commander, years: data.years, trips: data.trips };
  });
  const pcs = createYourPcs(
    () => span() !== null && !answer.isPending && data?.found != null,
  );
  const now = $derived(thisMinute());
  /** A PC they played on in these days, or since, that did not send it. */
  const silent = $derived.by((): string | null => {
    if (!data?.found) return null;
    const named = where.named(data.commander);
    const found = silentAfter(
      pcs.keys,
      named,
      `${data.found.first_day}T00:00:00Z`,
    );
    // Of days that are over it says nothing where they played there after them.
    if (!found || found.until.slice(0, 10) > data.found.last_day) return null;
    return `You played on ${calledAll(found.pcs, session.current.user?.commander_names)} until ${atTime(found.until, now)}, and ${found.pcs.length === 1 ? 'it' : 'they'} sent no exploration: what you flew there is not on this map.`;
  });

  return {
    /** What there is of these days; null while it is on its way. */
    get found() {
      return data?.found ?? null;
    },
    /** Whose it is: of a trip, whoever flew it. */
    get commander(): string | null {
      return data?.commander ?? null;
    },
    /** There is an answer, and no journals of this commander's in it. */
    get nothing(): boolean {
      return data !== null && data.years.length === 0;
    },
    get years(): readonly number[] {
      return choices?.years ?? [];
    },
    get trips() {
      return choices?.trips ?? [];
    },
    get asking(): boolean {
      return account !== null && span() !== null && answer.isPending;
    },
    get failed(): boolean {
      return account !== null && answer.isError && !answer.data && !signedOut;
    },
    /** What the site said of it: that one month has too many lines, or that there is
     * no such trip. */
    get why(): string | null {
      const { error } = answer;
      if (!(error instanceof ApiError)) return null;
      if (error.status === 422)
        return 'One month of these days has more in it than ED-Finder reads at once.';
      return error.status === 404 && isTrip(span())
        ? 'That trip is not there any more.'
        : null;
    },
    /** "20 December, 21:40": up to when their journals go in these days. */
    get readTo(): string | null {
      const to = data?.found?.read_to;
      return to ? atTime(to, now) : null;
    },
    get silent(): string | null {
      return silent;
    },
    again: () => void answer.refetch(),
  };
}
