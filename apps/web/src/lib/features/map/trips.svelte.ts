// The named trips in the Map page's flight log: the list for the commander the
// log is of, or for all of them, and the one that is open, with its route and its sums. The list is
// asked for with the log; a trip only while it is open.
//
// Everything here is keyed by the account, so a sign-out or a switch of
// account never shows another's.
import { createQuery, useQueryClient } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import {
  addTrip,
  ApiError,
  changeTrip,
  endTrip,
  getTrip,
  getTrips,
  removeTrip,
  type JournalTrip,
  type JournalTripDays,
} from '$lib/api/client';
import { goesWith } from '$lib/api/pulse';
import { queryKeys } from '$lib/api/query';
import { signInEnded, whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import { isOnTrip } from '$lib/galaxy-map/trip';

export function createTrips(
  shown: () => Readonly<{
    open: boolean;
    /** The commander the log is of, or null for all of them. */
    commander: string | null;
    /** The zone the log's days are counted in. */
    timeZone: string;
    /** The trip that is open. */
    trip: string | null;
  }>,
) {
  const session = fromStore(auth);
  const client = useQueryClient();
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const list = createQuery(() => {
    const [account, commander] = [accountId ?? '', shown().commander];
    return {
      queryKey: queryKeys.trips(account, commander),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getTrips(commander, signal),
      enabled: shown().open && account !== '',
      ...whileOpen({ notes: 0 }),
      retry: 0,
    };
  });
  const answer = createQuery(() => {
    const [account, trip, zone] = [
      accountId ?? '',
      shown().trip ?? '',
      shown().timeZone,
    ];
    return {
      queryKey: queryKeys.trip(account, trip, zone),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getTrip(trip, zone, signal),
      enabled: shown().open && account !== '' && trip !== '',
      // A long one is much to add up: seldom, and when they come back to it.
      ...goesWith({ notes: 0, flown: 900 }),
      staleTime: 5 * 60_000,
      refetchOnWindowFocus: true,
      retry: 0,
    };
  });
  const known = $derived(
    accountId === null || signInEnded(list.error) ? undefined : list.data,
  );
  const flown = $derived(
    !shown().open ||
      shown().trip === null ||
      accountId === null ||
      signInEnded(answer.error)
      ? null
      : (answer.data ?? null),
  );

  /** What was read of the trips is out of date. */
  async function changed(trip?: string): Promise<void> {
    const account = accountId ?? '';
    if (trip)
      await client.invalidateQueries({
        queryKey: queryKeys.trip(account, trip, '').slice(0, -1),
      });
    await client.invalidateQueries({
      queryKey: queryKeys.trips(account, null).slice(0, -1),
    });
  }

  return {
    get state(): 'loading' | 'error' | 'not-ready' | 'ready' {
      if (!known) return list.isError ? 'error' : 'loading';
      return known.ready ? 'ready' : 'not-ready';
    },
    /** The newest first. */
    get list(): readonly JournalTrip[] {
      return known?.trips ?? [];
    },
    /** The ones a day is part of. */
    on: (day: string) =>
      (known?.trips ?? []).filter((one) => isOnTrip(day, one)),
    /** The one that is open, or null until it has come. */
    get flown() {
      return flown;
    },
    /** Why the one that is open cannot be shown. */
    get problem(): 'gone' | 'too-long' | 'failed' | null {
      if (!answer.isError || flown) return null;
      const status =
        answer.error instanceof ApiError ? answer.error.status : null;
      return status === 404 ? 'gone' : status === 422 ? 'too-long' : 'failed';
    },
    retry: () => (answer.isError ? answer.refetch() : list.refetch()),
    /** The zone its days are counted in. */
    get timeZone() {
      return shown().timeZone;
    },
    /** One was started or ended from another page's key. */
    look: (): Promise<void> => changed(),
    async add(
      commander: string,
      trip: JournalTripDays,
      /** The planned trip it is the flying of. */
      planned?: string,
    ): Promise<JournalTrip> {
      const made = await addTrip({
        ...trip,
        commander_id: commander,
        ...(planned ? { planned } : {}),
      });
      await changed();
      return made;
    },
    async change(id: string, trip: JournalTripDays): Promise<void> {
      await changeTrip(id, trip);
      await changed(id);
    },
    /** End it in the system of its last stop. */
    async end(id: string, system: string): Promise<JournalTrip> {
      const trip = await endTrip(id, system, shown().timeZone);
      await changed(id);
      return trip;
    },
    async remove(id: string): Promise<void> {
      await removeTrip(id);
      await changed();
    },
  };
}

export type Trips = ReturnType<typeof createTrips>;
