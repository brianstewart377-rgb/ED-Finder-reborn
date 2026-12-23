// The stops the signed-in member has sent to EDMC, for every place that shows
// them: one answer from the site, kept in step here. While there are stops left
// it is asked again now and then, since EDMC moves on by itself; with none
// sent it is asked once.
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
  type RouteStop,
  type RouteToSend,
} from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';

export const AGAIN_EVERY_MS = 30_000;

type Found = MyRoute | null | undefined;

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
  const client = useQueryClient();
  const session = fromStore(auth);
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const answer = createQuery(() => ({
    queryKey: queryKeys.myRoute(accountId ?? ''),
    // Nothing that a query answers may be undefined.
    queryFn: async ({ signal }: { signal: AbortSignal }) => ({
      route: await getMyRoute(signal),
    }),
    enabled: accountId !== null,
    staleTime: AGAIN_EVERY_MS / 2,
    retry: 0,
    refetchOnWindowFocus: true,
    refetchInterval: ({
      state,
    }: {
      state: { data?: { route: Found } | undefined };
    }) => {
      const route = state.data?.route;
      return route && route.done < route.stops.length ? AGAIN_EVERY_MS : false;
    },
  }));
  const signedOutSince = $derived(
    answer.error instanceof ApiError && answer.error.status === 401,
  );
  const route = $derived(
    accountId === null || signedOutSince ? undefined : answer.data?.route,
  );
  let busy = $state(false);
  let problem = $state<string | null>(null);

  /** One thing at a time, and what is there after it. */
  async function change(
    work: (account: string) => Promise<MyRoute | null>,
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
      client.setQueryData(queryKey, { route: now });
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
      return route !== undefined;
    },
    get now(): MyRoute | null {
      return route ?? null;
    },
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
    moveTo: (done: number) =>
      change(async (account) =>
        route ? moveMyRoute(account, route, done) : null,
      ),
    takeOff: () =>
      change(async (account) => {
        await takeOffMyRoute(account);
        return null;
      }),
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
