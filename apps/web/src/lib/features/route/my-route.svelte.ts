// The stops the signed-in member has sent to EDMC, a list for each of their
// commanders, for every place that shows them: one answer from the site, kept in
// step here: EDMC moves on by itself, and they can be sent from the other PC or
// the phone.
//
// Keyed by the account, so a sign-out or a switch of account never shows
// another's.
import { ApiError } from '@ed-finder/api-client/core';
import { createQuery, useQueryClient } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import {
  getMyRoute,
  moveMyRoute,
  sendMyRoute,
  takeOffMyRoute,
  type HaulSellersAnswer,
  type MyRoute,
  type MyRoutes,
  type RouteStop,
  type RouteToSend,
} from '$lib/api/client';
import { AT_LEAST_EVERY_MS } from '$lib/api/pulse';
import { queryKeys } from '$lib/api/query';
import { whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import { pickedCommander } from '$lib/features/build/commanders';
import { commanderShown } from '$lib/persistence/stores';

/** While there are stops left: what sells out there is heard by another program
 * than the site, which cannot say so. */
export const SOLD_OUT_EVERY_MS = 2 * 60_000;

/** The stops of a Where to buy answer, as they are sent. */
export function stopsOf(answer: Pick<HaulSellersAnswer, 'stops'>): RouteStop[] {
  return answer.stops.map(({ station, goods }) => ({
    system_id64: station.system_id64,
    system: station.system_name ?? `System ${station.system_id64}`,
    market_id: station.market_id,
    station: station.station_name,
    arrival_ls:
      station.distance_to_arrival_ls == null
        ? null
        : Math.round(station.distance_to_arrival_ls),
    goods: goods.map((good) => ({
      symbol: good.symbol,
      name: good.name ?? good.symbol,
      tonnes: good.tonnes,
    })),
  }));
}

/** Whether these are the stops that were sent. */
export function sameStops(
  route: Pick<MyRoute, 'stops'> | null | undefined,
  stops: readonly RouteStop[],
): boolean {
  const key = (list: readonly RouteStop[]) =>
    JSON.stringify(
      list.map((stop) => [
        stop.system_id64,
        stop.market_id ?? null,
        stop.words ?? null,
        (stop.goods ?? []).map((good) => [good.symbol, good.tonnes]),
      ]),
    );
  return !!route && key(route.stops) === key(stops);
}

export function createMyRoute() {
  commanderShown.hydrate();
  const client = useQueryClient();
  const session = fromStore(auth);
  const choice = fromStore(commanderShown);
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const answer = createQuery(() => ({
    queryKey: queryKeys.myRoute(accountId ?? ''),
    // Nothing that a query answers may be undefined.
    queryFn: async ({ signal }: { signal: AbortSignal }) => ({
      there: await getMyRoute(signal),
    }),
    enabled: accountId !== null,
    ...whileOpen({ stops: 0 }),
    retry: 0,
    refetchInterval: ({
      state,
    }: {
      state: { data?: { there: MyRoutes | undefined } | undefined };
    }) =>
      state.data?.there?.routes.some((one) => one.done < one.stops.length)
        ? SOLD_OUT_EVERY_MS
        : AT_LEAST_EVERY_MS,
  }));
  const signedOutSince = $derived(
    answer.error instanceof ApiError && answer.error.status === 401,
  );
  const there = $derived(
    accountId === null || signedOutSince ? undefined : answer.data?.there,
  );
  const commanders = $derived(there?.commanders ?? []);
  /** The one stops are for: whoever is picked for the whole site, or the only
   *  one. Null: that has to be asked. */
  const chosen = $derived(
    pickedCommander(choice.current.value, commanders) ??
      (commanders.length === 1 ? commanders[0] : null),
  );
  let busy = $state(false);
  let problem = $state<string | null>(null);

  /** One thing at a time, and what is there after it. */
  async function change(
    work: (account: string) => Promise<MyRoutes>,
  ): Promise<void> {
    if (busy || accountId === null) return;
    const account = accountId;
    const queryKey = queryKeys.myRoute(account);
    busy = true;
    problem = null;
    try {
      const now = await work(account);
      // An answer already on its way was asked for before this change.
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, { there: now });
    } catch (cause) {
      problem =
        cause instanceof ApiError && cause.status === 401
          ? 'You are no longer signed in.'
          : 'The site did not answer. Try again.';
    } finally {
      busy = false;
    }
  }

  return {
    /** Whether stops can be sent here: signed in, and the site has a place for them. */
    get ready() {
      return there !== undefined;
    },
    /** One at most for each commander, the one sent last first. */
    get routes(): readonly MyRoute[] {
      return there?.routes ?? [];
    },
    /** What has sold out since, at the stops still ahead. */
    get soldOut() {
      return there?.soldOut ?? [];
    },
    /** Whom stops can be sent to, the one who flew last first. */
    get commanders() {
      return commanders;
    },
    get chosen() {
      return chosen;
    },
    /** Whose a list is, where that does not go without saying. */
    whose: (route: MyRoute): string | null =>
      commanders.length > 1
        ? (commanders.find((one) => one.journal_fid === route.commander)
            ?.commander_name ?? null)
        : null,
    /** Whose list something for this commander goes into, by their Frontier ID.
     *  Of something that is of all of them it is the one who is picked, or who
     *  flew last: nobody is asked for one stop. */
    theirs: (commander?: string | null): string | null =>
      (
        commanders.find((one) => one.journal_fid === commander) ??
        chosen ??
        commanders[0]
      )?.journal_fid ?? null,
    /** What stops for a commander would take the place of: a list of theirs, or
     *  one of which it is not said whose it is. */
    before: (commander: string | null): MyRoute | null =>
      there?.routes.find((one) => one.commander === commander) ??
      there?.routes.find((one) => !one.commander) ??
      null,
    get busy() {
      return busy;
    },
    get problem() {
      return problem;
    },
    send: (stops: RouteStop[], more: Partial<RouteToSend> = {}) =>
      change((account) =>
        sendMyRoute(account, { kind: 'buying', stops, ...more }),
      ),
    /** To this many stops behind them. */
    moveTo: (route: MyRoute, done: number) =>
      change((account) => moveMyRoute(account, route, done)),
    takeOff: (route: MyRoute) =>
      change((account) => takeOffMyRoute(account, route)),
  };
}

/** What a new list takes the place of, said before it is sent; null for
 *  nothing, or for one that is done. */
export const placeOf = (route: MyRoute | null): string | null =>
  !route || route.done >= route.stops.length
    ? null
    : route.kind === 'trip'
      ? 'In the place of the trip you sent before.'
      : 'In the place of the stops you sent before.';

export type MyRouteState = ReturnType<typeof createMyRoute>;
