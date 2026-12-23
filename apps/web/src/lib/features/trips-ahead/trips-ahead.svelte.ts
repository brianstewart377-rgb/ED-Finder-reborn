// The trips the signed-in member is planning, for every place that shows or
// changes them: one answer from the site, kept in step here. A change is on the
// screen at once and is kept a moment later, one save at a time, so that several
// quick ones are one or two.
//
// Keyed by the account, so a sign-out or a switch of account never shows
// another's.
import { ApiError } from '@ed-finder/api-client/core';
import { createQuery, useQueryClient } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import {
  addTripAhead,
  changeTripAhead,
  getTripsAhead,
  removeTripAhead,
  TRIP_STOPS_MAX,
  type TripAhead,
  type TripAheadPlan,
  type TripAheadSaved,
  type TripAheadStop,
  type TripsAhead,
} from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';

/** What the first one is called, when a system is added and there is none. */
export const FIRST_NAME = 'My trip';

export type Added = Readonly<{
  /** The trip it is in now, or null when it could not be added. */
  trip: TripAhead | null;
  /** How many were not in it before. */
  added: number;
  /** Why not all, in words. */
  why: string | null;
}>;

function words(cause: unknown): string {
  if (cause instanceof ApiError) {
    if (cause.status === 401) return 'You are no longer signed in.';
    const detail =
      cause.body && typeof cause.body === 'object' && 'detail' in cause.body
        ? (cause.body as { detail: unknown }).detail
        : null;
    if (typeof detail === 'string' && [409, 503].includes(cause.status))
      return detail;
  }
  return 'That could not be kept just now. Try again.';
}

export function createTripsAhead(shown: () => boolean = () => true) {
  const client = useQueryClient();
  const session = fromStore(auth);
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  /** The trips with a change that the site has not taken yet. */
  let waiting = $state.raw<ReadonlySet<string>>(new Set());
  let problem = $state<string | null>(null);
  const answer = createQuery(() => ({
    queryKey: queryKeys.tripsAhead(accountId ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) => getTripsAhead(signal),
    enabled: shown() && accountId !== null,
    staleTime: 30_000,
    retry: 0,
    // Not over a change that is still to be kept.
    refetchOnWindowFocus: waiting.size === 0,
  }));
  const signedOutSince = $derived(
    answer.error instanceof ApiError && answer.error.status === 401,
  );
  const data = $derived(
    accountId === null || signedOutSince ? undefined : answer.data,
  );

  function put(account: string, next: (now: TripsAhead) => TripsAhead): void {
    client.setQueryData<TripsAhead>(queryKeys.tripsAhead(account), (now) =>
      now ? next(now) : now,
    );
  }
  const held = (account: string, id: string): TripAhead | undefined =>
    client
      .getQueryData<TripsAhead>(queryKeys.tripsAhead(account))
      ?.trips.find((one) => one.trip_id === id);

  /** What the site says is there now for one of them. */
  function heard(
    account: string,
    id: string,
    { now, places }: TripAheadSaved,
  ): void {
    put(account, (all) => ({
      ...all,
      places: { ...all.places, ...places },
      trips: [
        ...(now ? [now] : []),
        ...all.trips.filter((one) => one.trip_id !== id),
      ],
    }));
  }

  /** Keep a trip as it is on the screen, and again while it goes on changing. */
  async function save(account: string, id: string): Promise<void> {
    if (waiting.has(id)) return;
    waiting = new Set([...waiting, id]);
    problem = null;
    try {
      // An answer already on its way is from before this change.
      await client.cancelQueries({ queryKey: queryKeys.tripsAhead(account) });
      for (;;) {
        const sent = held(account, id);
        if (!sent) return;
        const said = await changeTripAhead(account, id, sent.version, sent);
        const now = held(account, id);
        if (!said.saved) {
          heard(account, id, said);
          problem = said.now
            ? 'It was changed on another device meanwhile. This is how it is there.'
            : 'It was deleted on another device.';
          return;
        }
        if (now === sent || !now || !said.now) {
          heard(account, id, said);
          return;
        }
        // Changed again while it was being kept.
        const { version } = said.now;
        put(account, (all) => ({
          ...all,
          places: { ...all.places, ...said.places },
          trips: all.trips.map((one) =>
            one.trip_id === id ? { ...one, version } : one,
          ),
        }));
      }
    } catch (cause) {
      problem = words(cause);
    } finally {
      waiting = new Set([...waiting].filter((one) => one !== id));
    }
  }

  async function add(
    name: string,
    stops: TripAheadStop[] = [],
  ): Promise<TripAhead | null> {
    if (accountId === null) return null;
    const account = accountId;
    problem = null;
    try {
      const said = await addTripAhead(account, {
        name,
        stops,
        ends_there: false,
      });
      heard(account, said.now?.trip_id ?? '', said);
      return said.now ?? null;
    } catch (cause) {
      problem = words(cause);
      return null;
    }
  }

  return {
    get state():
      'checking' | 'signed-out' | 'loading' | 'error' | 'not-ready' | 'ready' {
      if (session.current.loading) return 'checking';
      if (accountId === null || signedOutSince) return 'signed-out';
      if (data) return data.ready ? 'ready' : 'not-ready';
      return answer.isError ? 'error' : 'loading';
    },
    get accountId() {
      return accountId;
    },
    /** The last changed first. */
    get trips(): readonly TripAhead[] {
      return data?.trips ?? [];
    },
    get places(): TripsAhead['places'] {
      return data?.places ?? {};
    },
    /** Why the last change was not kept. */
    get problem() {
      return problem;
    },
    retry: () => answer.refetch(),
    add,
    /** Change a trip: shown at once, kept a moment later. */
    change(id: string, plan: Partial<TripAheadPlan>): void {
      if (accountId === null) return;
      const account = accountId;
      put(account, (all) => ({
        ...all,
        trips: all.trips.map((one) =>
          one.trip_id === id ? { ...one, ...plan } : one,
        ),
      }));
      void save(account, id);
    },
    /** Try to keep it once more. */
    again(id: string): void {
      if (accountId !== null) void save(accountId, id);
    },
    async remove(id: string): Promise<boolean> {
      if (accountId === null) return false;
      const account = accountId;
      problem = null;
      try {
        await removeTripAhead(account, id);
        put(account, (all) => ({
          ...all,
          trips: all.trips.filter((one) => one.trip_id !== id),
        }));
        return true;
      } catch (cause) {
        problem = words(cause);
        return false;
      }
    },
    /** Systems for the trip changed last, or for a first one. */
    async addSystems(stops: readonly TripAheadStop[]): Promise<Added> {
      const trip = data?.trips[0];
      if (!trip) {
        const made = await add(FIRST_NAME, stops.slice(0, TRIP_STOPS_MAX));
        return {
          trip: made,
          added: made?.stops?.length ?? 0,
          why: problem,
        };
      }
      const before = trip.stops ?? [];
      const has = new Set(before.map((one) => one.system_id64));
      const fresh = stops.filter((one) => !has.has(one.system_id64));
      const room = fresh.slice(0, TRIP_STOPS_MAX - before.length);
      if (room.length) {
        // One that ends somewhere goes on ending there.
        const at = trip.ends_there ? before.length - 1 : before.length;
        this.change(trip.trip_id, {
          stops: [...before.slice(0, at), ...room, ...before.slice(at)],
        });
      }
      return {
        trip,
        added: room.length,
        why:
          room.length < fresh.length
            ? `A trip has at most ${TRIP_STOPS_MAX} systems.`
            : null,
      };
    },
  };
}

export type TripsAheadState = ReturnType<typeof createTripsAhead>;
