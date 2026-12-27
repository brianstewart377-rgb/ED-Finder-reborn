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
  type SystemNote,
  type TripAhead,
  type TripAheadPlan,
  type TripAheadSaved,
  type TripAheadStop,
  type TripsAhead,
} from '$lib/api/client';
import { whenChanged } from '$lib/api/pulse';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { byTheDay, current, wordsForAStop } from './trip-ahead';

export const NOT_READY = 'Planned trips are not ready on this site yet.';

/** For how long an answer of the site is not asked for again. */
const STALE_MS = 30_000;

export type Added = Readonly<{
  /** The trip they are in now, or null when they could not be added. */
  trip: TripAhead | null;
  /** Those that were not in it before. */
  systems: readonly string[];
  /** The trip was made for them. */
  made: boolean;
  /** Why not all, in words. */
  why: string | null;
}>;

export type Into = Readonly<{
  /** The one that is open on the page. */
  trip?: string | null;
  /** A new one, whatever there is. */
  fresh?: boolean;
  /** What a new one is for: the beginning of its name. */
  called?: string;
}>;

const missingFrom = (
  trip: TripAhead,
  stops: readonly TripAheadStop[],
): TripAheadStop[] => {
  return stops.filter(
    ({ system_id64 }) =>
      !trip.stops.some((one) => one.system_id64 === system_id64),
  );
};

/** With those that were not in it, as far as there is room. One that ends
 *  somewhere goes on ending there. */
function withMore(
  trip: TripAhead,
  stops: readonly TripAheadStop[],
): TripAheadStop[] {
  const before = trip.stops;
  const room = missingFrom(trip, stops).slice(
    0,
    TRIP_STOPS_MAX - before.length,
  );
  const at = trip.ends_there ? before.length - 1 : before.length;
  return [...before.slice(0, at), ...room, ...before.slice(at)];
}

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

/** Changing the trips, with nothing asked before that and nothing watched: for
 *  a page that has only "Add to trip". */
export function createTripChanges() {
  const client = useQueryClient();
  const session = fromStore(auth);
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  /** The trips with a change that the site has not taken yet. */
  let waiting = $state.raw<readonly string[]>([]);
  let problem = $state<string | null>(null);
  /** The screen has a change that the site could not be told. */
  let unsaved = $state(false);
  function put(account: string, next: (now: TripsAhead) => TripsAhead): void {
    client.setQueryData<TripsAhead>(queryKeys.tripsAhead(account), (now) =>
      now ? next(now) : now,
    );
  }
  const held = (account: string, id: string): TripAhead | undefined =>
    client
      .getQueryData<TripsAhead>(queryKeys.tripsAhead(account))
      ?.trips.find((one) => one.trip_id === id);

  /** A system as a stop, with what the member has written about it on Saved
   *  systems behind the words it came with. The note is theirs alone: a trip that
   *  is planned goes to nobody but them and their own EDMC. */
  function noted({ words: what, ...system }: TripAheadStop): TripAheadStop {
    const note = client
      .getQueryData<readonly SystemNote[] | null>(
        queryKeys.systemNotes(accountId ?? ''),
      )
      ?.find((one) => one.system_id64 === system.system_id64)?.note;
    const line = wordsForAStop([what, note].filter(Boolean).join('\n'));
    return { ...system, ...(line ? { words: line } : {}) };
  }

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

  const place = (
    account: string,
    id: string,
    plan: (now: TripAhead) => Partial<TripAheadPlan>,
  ): void =>
    put(account, (all) => ({
      ...all,
      trips: all.trips.map((one) =>
        one.trip_id === id ? { ...one, ...plan(one) } : one,
      ),
    }));

  /** Keep a trip as it is on the screen, and again while it goes on changing.
   *  `redo` is a change that can be made to it as another device left it. */
  async function save(
    account: string,
    id: string,
    redo?: (now: TripAhead) => Partial<TripAheadPlan>,
  ): Promise<void> {
    if (waiting.includes(id)) return;
    waiting = [...waiting, id];
    problem = null;
    unsaved = false;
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
          if (said.now && redo) {
            place(account, id, redo);
            redo = undefined;
            continue;
          }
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
      unsaved = true;
    } finally {
      waiting = waiting.filter((one) => one !== id);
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
      return said.now;
    } catch (cause) {
      problem = words(cause);
      return null;
    }
  }

  async function remove(id: string): Promise<boolean> {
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
  }

  let adding: Promise<unknown> = Promise.resolve();

  async function addNow(
    asked: readonly TripAheadStop[],
    { trip: open, fresh: anew = false, called }: Into,
  ): Promise<Added> {
    const none = (why: string | null): Added => ({
      trip: null,
      systems: [],
      made: false,
      why,
    });
    if (accountId === null) return none('You are no longer signed in.');
    const account = accountId;
    const stops = asked.map(noted);
    let all: TripsAhead;
    try {
      all = await client.fetchQuery({
        queryKey: queryKeys.tripsAhead(account),
        queryFn: ({ signal }) => getTripsAhead(signal),
        // What is being changed here is newer than what the site has.
        staleTime: waiting.length || unsaved ? Infinity : STALE_MS,
      });
    } catch (cause) {
      return none(words(cause));
    }
    if (!all.ready) return none(NOT_READY);
    const full = `A trip has at most ${TRIP_STOPS_MAX} systems.`;
    const trip = anew
      ? null
      : (all.trips.find((one) => one.trip_id === open) ?? current(all.trips));
    if (!trip) {
      const made = await add(
        byTheDay(all.trips, called),
        stops.slice(0, TRIP_STOPS_MAX),
      );
      if (!made) return none(problem);
      return {
        trip: made,
        systems: made.stops.map((one) => one.system_id64),
        made: true,
        why: made.stops.length < stops.length ? full : null,
      };
    }
    const id = trip.trip_id;
    const fresh = missingFrom(trip, stops);
    const more = (now: TripAhead) => ({ stops: withMore(now, stops) });
    const systems = fresh
      .slice(0, TRIP_STOPS_MAX - trip.stops.length)
      .map((one) => one.system_id64);
    if (systems.length) {
      place(account, id, more);
      await save(account, id, more);
      if (problem) {
        // Not kept, so not shown as if it were.
        place(account, id, (now) => ({
          stops: now.stops.filter((one) => !systems.includes(one.system_id64)),
        }));
        unsaved = false;
        return none(problem);
      }
    }
    return {
      trip: held(account, id) ?? null,
      systems,
      made: false,
      why: systems.length < fresh.length ? full : null,
    };
  }

  return {
    get accountId() {
      return accountId;
    },
    /** Why the last change was not kept. */
    get problem() {
      return problem;
    },
    /** Whether a change to it is on its way: what the site adds to it (where a
     *  system is) is not here yet. */
    keeping: (id: string): boolean => waiting.includes(id),
    /** Whether trying again may help. */
    get unsaved() {
      return unsaved;
    },
    /** Whether any change is not with the site yet. */
    get pending() {
      return waiting.length > 0 || unsaved;
    },
    noted,
    add,
    /** Change a trip: shown at once, kept a moment later. */
    change(id: string, plan: Partial<TripAheadPlan>): void {
      if (accountId === null) return;
      place(accountId, id, () => plan);
      void save(accountId, id);
    },
    /** The same, and whether the site has it. */
    async keep(id: string, plan: Partial<TripAheadPlan>): Promise<boolean> {
      if (accountId === null) return false;
      place(accountId, id, () => plan);
      await save(accountId, id, () => plan);
      return problem === null;
    },
    /** Where their systems are, as far as an answer of the site has said. */
    get places(): TripsAhead['places'] {
      return (
        client.getQueryData<TripsAhead>(queryKeys.tripsAhead(accountId ?? ''))
          ?.places ?? {}
      );
    },
    /** Try to keep it once more. */
    again(id: string): void {
      if (accountId !== null) void save(accountId, id);
    },
    remove,
    /** Systems for a trip: the one that is open, else the one changed last that
     *  is not flown yet, else a new one. One press after another: a second one
     *  goes into the trip that the first has made. */
    addSystems(
      stops: readonly TripAheadStop[],
      into: Into = {},
    ): Promise<Added> {
      const next = adding.then(() => addNow(stops, into));
      adding = next;
      return next;
    },
    /** Undo that: whatever else has changed in the trip meanwhile stays. */
    async takeBack({ trip, systems, made }: Added): Promise<boolean> {
      if (accountId === null || !trip) return false;
      const account = accountId;
      const id = trip.trip_id;
      const less = (now: TripAhead) => ({
        stops: now.stops.filter((one) => !systems.includes(one.system_id64)),
      });
      const now = held(account, id);
      if (!now) return true;
      if (made && !less(now).stops.length) return remove(id);
      place(account, id, less);
      await save(account, id, less);
      return problem === null;
    },
  };
}

export type TripChanges = ReturnType<typeof createTripChanges>;

/** The trips themselves as well, for the page that shows them. */
export function createTripsAhead(shown: () => boolean = () => true) {
  const session = fromStore(auth);
  const changes = createTripChanges();
  const answer = createQuery(() => ({
    queryKey: queryKeys.tripsAhead(changes.accountId ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) => getTripsAhead(signal),
    enabled: shown() && changes.accountId !== null,
    staleTime: STALE_MS,
    retry: 0,
  }));
  // Changed on another device. Not over a change that is still to be kept.
  $effect(() =>
    whenChanged({ notes: 0 }, async () => {
      if (!shown() || changes.accountId === null) return true;
      return !changes.pending && !(await answer.refetch()).isError;
    }),
  );
  const signedOutSince = $derived(
    answer.error instanceof ApiError && answer.error.status === 401,
  );
  const data = $derived(
    changes.accountId === null || signedOutSince ? undefined : answer.data,
  );

  const {
    keeping,
    noted,
    add,
    change,
    keep,
    again,
    remove,
    addSystems,
    takeBack,
  } = changes;
  return {
    get state():
      'checking' | 'signed-out' | 'loading' | 'error' | 'not-ready' | 'ready' {
      if (session.current.loading) return 'checking';
      if (changes.accountId === null || signedOutSince) return 'signed-out';
      if (data) return data.ready ? 'ready' : 'not-ready';
      return answer.isError ? 'error' : 'loading';
    },
    /** The last changed first. */
    get trips(): readonly TripAhead[] {
      return data?.trips ?? [];
    },
    /** The one that systems are added to. */
    get current(): TripAhead | null {
      return current(data?.trips ?? []);
    },
    get places(): TripsAhead['places'] {
      return data?.places ?? {};
    },
    retry: () => answer.refetch(),
    get accountId() {
      return changes.accountId;
    },
    get problem() {
      return changes.problem;
    },
    get unsaved() {
      return changes.unsaved;
    },
    get pending() {
      return changes.pending;
    },
    keeping,
    noted,
    add,
    change,
    keep,
    again,
    remove,
    addSystems,
    takeBack,
  };
}

export type TripsAheadState = ReturnType<typeof createTripsAhead>;
