// The Map page's "Flight log": the days one of the signed-in account's
// commanders has something on, and the one that is open. Signed out, or while
// the log is shut, nothing is asked.
//
// Everything here is keyed by the account, so a sign-out or a switch of
// account never shows another's.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { ApiError, getFlightDay, getFlightDays } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { nearestDay } from '$lib/galaxy-map/flight-log';

/** The commander last chosen, for the visit to the site: a system's page is
 *  opened from the log, and Back must not land in another commander's. */
let chosen = $state.raw<{ account: string; commander: string } | null>(null);

/** Forget it: for the tests, which each start as a new visit. */
export function forgetFlightCommander(): void {
  chosen = null;
}

const timeZone = (): string =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function createFlightLog(
  shown: () => Readonly<{
    open: boolean;
    day: string | null;
    /** Trips are on the screen in place of a day. */
    trips: boolean;
  }>,
) {
  const session = fromStore(auth);
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const commander = $derived(
    chosen && chosen.account === accountId ? chosen.commander : null,
  );
  const list = createQuery(() => {
    const [account, wanted] = [accountId ?? '', commander];
    return {
      queryKey: queryKeys.flightDays(account, wanted),
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        try {
          return await getFlightDays(timeZone(), wanted, signal);
        } catch (error) {
          // A commander who has left the account since.
          if (wanted && error instanceof ApiError && error.status === 404)
            return getFlightDays(timeZone(), null, signal);
          throw error;
        }
      },
      enabled: shown().open && accountId !== null,
      staleTime: 60_000,
      retry: 0,
    };
  });
  // Never what was read before, once a query is failing: the sign-in may have
  // ended.
  const days = $derived(
    accountId === null || list.isError ? undefined : list.data,
  );
  const open = $derived(days ? nearestDay(days.days, shown().day) : null);
  const answer = createQuery(() => {
    const [account, whose, day, zone] = [
      accountId ?? '',
      days?.commander_id ?? '',
      open ?? '',
      days?.time_zone ?? '',
    ];
    return {
      queryKey: queryKeys.flightDay(account, whose, day, zone),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getFlightDay(day, whose, zone, signal),
      enabled: shown().open && !shown().trips && open !== null,
      staleTime: 60_000,
      retry: 0,
    };
  });
  const flown = $derived(
    !shown().open || shown().trips || open === null || answer.isError
      ? null
      : answer.data,
  );

  return {
    get state():
      | 'checking'
      | 'auth-error'
      | 'signed-out'
      | 'loading'
      | 'error'
      | 'empty'
      | 'ready' {
      if (session.current.loading) return 'checking';
      if (accountId === null)
        return session.current.error ? 'auth-error' : 'signed-out';
      if (list.isError)
        return list.error instanceof ApiError && list.error.status === 401
          ? 'signed-out'
          : 'error';
      if (!days) return 'loading';
      return days.days.length ? 'ready' : 'empty';
    },
    /** The account's commanders, and the one the log is of. */
    get commanders() {
      return days?.commanders ?? [];
    },
    get commander() {
      return days?.commander_id ?? null;
    },
    /** Every day of the log, newest first. */
    get days(): readonly string[] {
      return days?.days ?? [];
    },
    get timeZone() {
      return days?.time_zone ?? 'UTC';
    },
    /** The day that is open: "2026-12-20". */
    get open() {
      return open;
    },
    /** That day, or null until it has come. */
    get flown() {
      return flown ?? null;
    },
    get failed() {
      return answer.isError;
    },
    choose(id: string): void {
      if (accountId) chosen = { account: accountId, commander: id };
    },
    retry: () => (list.isError ? list.refetch() : answer.refetch()),
  };
}

export type FlightLog = ReturnType<typeof createFlightLog>;
