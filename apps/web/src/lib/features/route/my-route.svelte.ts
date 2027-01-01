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
  type HaulCommander,
  type HaulSellersAnswer,
  type MyRoute,
  type MyRoutes,
  type RouteStop,
  type RouteToSend,
  type TripWaiting,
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

/** The stops of a Where to buy answer, as they are sent, and after them where
 *  what was bought is brought to (haul/bring-to.ts). */
export function stopsOf(
  answer: Pick<HaulSellersAnswer, 'stops'>,
  bringTo: readonly RouteStop[] = [],
): RouteStop[] {
  const shops = answer.stops.map(({ station, goods }) => ({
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
  return shops.length ? [...shops, ...bringTo] : [];
}

/** A stop where nothing is bought: what was bought is for there. */
export const isBringTo = ({ station, goods }: RouteStop): boolean =>
  !!station && !goods?.length;

/** A fleet carrier's name in the game, "ABC-011". No building site has one. */
const CALLSIGN = /^[A-Z0-9]{3}-[A-Z0-9]{3}$/u;

/** That stop is a fleet carrier, which is the member's own. */
export const isCarrier = (stop: RouteStop): boolean =>
  isBringTo(stop) && CALLSIGN.test(stop.station ?? '');

/** What there is to do where nothing is bought. */
export const bringHere = (
  stop: RouteStop,
  carrier: string = 'Your carrier',
): string =>
  `${isCarrier(stop) ? `${carrier}. ` : ''}Bring what you bought here`;

/** Whether these are the stops that were sent. Those sent before the list ended
 *  where the goods go are the same without that. */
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
  if (!route) return false;
  const now = route.stops.some(isBringTo)
    ? stops
    : stops.filter((one) => !isBringTo(one));
  return key(route.stops) === key(now);
}

/** A list that stops for a commander would take the place of. */
export type Before = MyRoute & {
  /** It is back once those are done: a trip after shopping, and shopping after
   *  a claim or a place to sell. */
  waits?: boolean;
};

/** In the order of their names, as the switch for whose builds are shown has
 *  them: the order they come in is of who flew last, and changes all evening. */
export const byName = (commanders: readonly HaulCommander[]): HaulCommander[] =>
  commanders.toSorted((a, b) =>
    a.commander_name.localeCompare(b.commander_name),
  );

/** "Your trip “A week out”" or "Your shopping". */
export const whatWaits = ({
  kind,
  name,
}: Pick<TripWaiting, 'kind' | 'name'>): string =>
  kind === 'buying' ? 'Your shopping' : `Your trip${name ? ` “${name}”` : ''}`;

export function createMyRoute(
  /** Whether they are needed: nothing is asked for before. */
  wanted: () => boolean = () => true,
) {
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
    enabled: accountId !== null && wanted(),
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
  let cameBack = $state<string | null>(null);
  const waitingFor = (
    list: readonly TripWaiting[] | undefined,
    commander: string | null | undefined,
  ) =>
    list?.find((one) => (one.commander ?? null) === (commander ?? null)) ??
    null;

  const canWait = (route: MyRoute | null): boolean =>
    route !== null && !!there?.canWait?.includes(route.route_id);

  /** One thing at a time, and what is there after it; null where that is not
   *  known. */
  async function change(
    work: (account: string) => Promise<MyRoutes>,
    /** The list that may end by it. */
    of?: MyRoute,
  ): Promise<MyRoutes | null> {
    if (busy || accountId === null) return null;
    const account = accountId;
    const queryKey = queryKeys.myRoute(account);
    const waited = of ? waitingFor(there?.waiting, of.commander) : null;
    busy = true;
    problem = null;
    cameBack = null;
    try {
      const now = await work(account);
      if (waited && !waitingFor(now.waiting, waited.commander))
        cameBack = `${whatWaits(waited)} is back in EDMC, at stop ${waited.done + 1} of ${waited.stops}.`;
      // An answer already on its way was asked for before this change.
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, { there: now });
      return now;
    } catch (cause) {
      problem =
        cause instanceof ApiError && cause.status === 401
          ? 'You are no longer signed in.'
          : 'The site did not answer. Try again.';
      return null;
    } finally {
      busy = false;
    }
  }

  return {
    /** Whether stops can be sent here: signed in, and the site has a place for them. */
    get ready() {
      return there !== undefined;
    },
    /** Whether it is still being asked what is there. */
    get asking() {
      return (
        session.current.loading || (accountId !== null && answer.isPending)
      );
    },
    /** It could not be read, and there is nothing from before. */
    get failed(): boolean {
      return accountId !== null && answer.isError && there === undefined;
    },
    again: () => answer.refetch(),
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
    before: (commander: string | null): Before | null => {
      const list =
        there?.routes.find((one) => one.commander === commander) ??
        there?.routes.find((one) => !one.commander);
      return list ? { ...list, waits: canWait(list) } : null;
    },
    /** What is back once this list is done: a trip, or the shopping. */
    waitsBehind: (route: MyRoute): TripWaiting | null =>
      waitingFor(there?.waiting, route.commander),
    /** Whether a list would wait while others are in its place. */
    canWait,
    /** Said once it is back by what was pressed here. */
    get cameBack() {
      return cameBack;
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
    moveTo: (route: MyRoute, done: number) =>
      change((account) => moveMyRoute(account, route, done), route),
    takeOff: (route: MyRoute) =>
      change((account) => takeOffMyRoute(account, route), route),
  };
}

/** What a new list takes the place of, said before it is sent; null for
 *  nothing, or for one that is done. `waits`: it is a trip that is back when the
 *  new ones are done. `lost`: what waits behind it now, and is not back then. */
export function placeOf(
  route: MyRoute | null,
  waits = false,
  lost: Pick<TripWaiting, 'kind'> | null = null,
): string | null {
  if (!route || route.done >= route.stops.length) return null;
  const gone = lost?.kind === 'buying' ? 'shopping' : 'trip';
  if (waits)
    return `Your trip waits at stop ${route.done + 1} of ${route.stops.length}, and is back when these are done.${lost ? ` The ${gone} that waits behind it is not.` : ''}`;
  const what =
    route.kind === 'trip'
      ? 'the trip you sent before'
      : 'the stops you sent before';
  return `In the place of ${what}${lost ? `, and of your ${gone} that waits` : ''}.`;
}

export type MyRouteState = ReturnType<typeof createMyRoute>;
