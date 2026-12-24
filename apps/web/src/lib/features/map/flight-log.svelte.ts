// The Map page's "Flight log": the days the signed-in account's commanders have
// something on, and the one that is open. Whose is the choice kept for every
// page (commanderShown): all of them, or one. Signed out, or while the log is
// shut, nothing is asked.
//
// Everything here is keyed by the account, so a sign-out or a switch of
// account never shows another's.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { ApiError, getFlightDay, getFlightDays } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { signInEnded, whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import { pickedCommander } from '$lib/features/build/commanders';
import { nearestDay } from '$lib/galaxy-map/flight-log';
import { commanderShown } from '$lib/persistence/stores';

/** The browser's own time zone. */
export const timeZone = (): string =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function createFlightLog(
  shown: () => Readonly<{
    open: boolean;
    day: string | null;
    /** Trips are on the screen in place of a day. */
    trips: boolean;
  }>,
) {
  commanderShown.hydrate();
  const session = fromStore(auth);
  const choice = fromStore(commanderShown);
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const list = createQuery(() => ({
    queryKey: queryKeys.flightDays(accountId ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getFlightDays(timeZone(), signal),
    enabled: shown().open && accountId !== null,
    ...whileOpen({ flown: 300 }),
    retry: 0,
  }));
  const known = $derived(
    accountId === null || signInEnded(list.error) ? undefined : list.data,
  );
  const commanders = $derived(
    (known?.commanders ?? []).map(({ name, ...one }) => ({
      ...one,
      commander_name: name,
    })),
  );
  const picked = $derived(
    pickedCommander(choice.current.value, commanders) as
      (typeof commanders)[number] | null,
  );
  const days = $derived(
    picked?.days ??
      commanders
        .flatMap((one) => one.days)
        .sort()
        .reverse()
        .filter((day, at, all) => day !== all[at - 1]),
  );
  const open = $derived(nearestDay(days, shown().day));
  const answer = createQuery(() => {
    const [account, whose, day, zone] = [
      accountId ?? '',
      picked?.commander_id ?? null,
      open ?? '',
      known?.time_zone ?? '',
    ] as const;
    return {
      queryKey: queryKeys.flightDay(account, whose, day, zone),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getFlightDay(day, whose, zone, signal),
      enabled: shown().open && !shown().trips && open !== null,
      // The newest day may still be flown.
      ...(day === days[0] ? whileOpen({ flown: 60 }) : { staleTime: 60_000 }),
      retry: 0,
    };
  });
  const flown = $derived(
    !shown().open || shown().trips || open === null || signInEnded(answer.error)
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
      if (!known && list.isError)
        return list.error instanceof ApiError && list.error.status === 401
          ? 'signed-out'
          : 'error';
      if (!known) return 'loading';
      return days.length ? 'ready' : 'empty';
    },
    /** The account's commanders, each with their own days. */
    get commanders() {
      return commanders;
    },
    /** The one the log is of, or null for all of them. */
    get commander(): string | null {
      return picked?.commander_id ?? null;
    },
    /** Whose a stop or a trip is, or null where it goes without saying: they
     *  have one commander, or the log is of this one. */
    whose: (id: string): string | null =>
      commanders.length > 1 && picked?.commander_id !== id
        ? (commanders.find((one) => one.commander_id === id)?.commander_name ??
          null)
        : null,
    /** One commander's own days, newest first. */
    daysOf: (id: string): readonly string[] =>
      commanders.find((one) => one.commander_id === id)?.days ?? [],
    /** Every day of the log, newest first. */
    get days(): readonly string[] {
      return days;
    },
    get timeZone() {
      return known?.time_zone ?? 'UTC';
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
      return answer.isError && !flown;
    },
    retry: () => (list.isError ? list.refetch() : answer.refetch()),
  };
}

export type FlightLog = ReturnType<typeof createFlightLog>;
