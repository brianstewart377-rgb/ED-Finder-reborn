// What the Map's Hauling view asks the site, and when (./hauling-view.ts makes the view
// of it). Only while the view is open, one question after the other: their builds and
// what is on each carrier, where the carriers are, the stops that were sent to EDMC, and
// then where the systems are of which that is not known yet. No stations are looked for:
// that is Haul's, which hands its search over.
//
// Each is asked as the other pages ask it, under the same key. Keyed by the account, so
// a sign-out or a switch of account never shows another's.
import { createQuery } from '@tanstack/svelte-query';
import { untrack } from 'svelte';
import { fromStore } from 'svelte/store';
import { getHaul, getHaulCarriers, getHaulColonies } from '$lib/api/client';
import { whenChanged } from '$lib/api/pulse';
import { queryKeys } from '$lib/api/query';
import { signInEnded, whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import {
  buildChoices,
  buildMarks,
  buildsPutBack,
  plannedTicks,
} from '$lib/features/haul/build-marks';
import { countedBuilds, countedTable } from '$lib/features/haul/counted';
import { createPlannedBuilds } from '$lib/features/haul/planned-builds.svelte';
import { withPutBack } from '$lib/features/haul/put-back';
import type { LastSeen } from '$lib/features/last-seen/last-seen.svelte';
import { createMyRoute } from '$lib/features/route/my-route.svelte';
import type { WhereToBuy } from '$lib/galaxy-map/where-to-buy';
import type { Place } from '$lib/spatial/apart';
import { thisMinute } from '$lib/words/this-minute';
import { shoppingList, waitingBuilds, type HaulingGiven } from './hauling-view';

/** The most systems whose place is asked for at once: the API's own limit. */
const PLACES_ASKED_FOR = 200;
type Asked = 'waiting' | 'there' | 'failed';

export function createMyHauling(
  open: () => boolean,
  /** Haul's search that this tab holds, and whether the page was opened on it. */
  handed: () => Readonly<{ buying: WhereToBuy | null; asked: boolean }>,
  /** Whom the page goes by, by their Frontier ID; and whether that is known. */
  where: Pick<LastSeen, 'whose' | 'settled' | 'each' | 'named'>,
) {
  const session = fromStore(auth);
  const choices = fromStore(buildChoices);
  const account = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const asks = $derived(open() && account !== null);
  // What they ticked on another device counts here too.
  buildMarks.show();
  const marks = fromStore(buildMarks);
  /** Whose ticks have been asked for. Until then nobody can say which builds count: in a
   * browser that has never had Haul open there is no tick at all, and all would. */
  let ticksOf = $state<string | null>(null);
  $effect(() => {
    if (!asks) return;
    const whose = account;
    const look = async () => {
      await buildMarks.look();
      ticksOf = whose;
    };
    return untrack(() => {
      void look();
      return whenChanged({ marks: 0 }, look);
    });
  });
  const ticks = $derived<Asked>(
    account === null || ticksOf !== account
      ? 'waiting'
      : // What this browser has kept of them is as good as on Haul's page.
        marks.current.unreachable &&
          Object.values(marks.current.marks).every(
            (things) => Object.keys(things).length === 0,
          )
        ? 'failed'
        : 'there',
  );

  const builds = createQuery(() => ({
    queryKey: queryKeys.haulNow(account ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) => getHaul(signal),
    enabled: asks,
    ...whileOpen({ haul: 30 }),
    retry: false,
  }));
  const putBack = fromStore(buildsPutBack);
  const haul = $derived(
    account === null || signInEnded(builds.error) || !builds.data
      ? null
      : withPutBack(builds.data, putBack.current),
  );
  const haulDone = $derived(asks && !builds.isPending);

  const ships = createQuery(() => ({
    queryKey: queryKeys.carriers(account ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getHaulCarriers(null, signal),
    enabled: haulDone,
    ...whileOpen({ carriers: 30 }),
    retry: false,
  }));
  const carriers = $derived(
    account === null || signInEnded(ships.error) ? null : (ships.data ?? null),
  );
  const shipsDone = $derived(haulDone && !ships.isPending);

  const route = createMyRoute(() => shipsDone);
  const routeDone = $derived(shipsDone && !route.asking);

  const list = $derived(
    routeDone && where.settled
      ? shoppingList({
          ...handed(),
          routes: route.routes,
          whose: where.whose,
          haul,
        })
      : null,
  );
  const shopper = $derived.by((): HaulingGiven['shopper'] => {
    const fid = list?.shopper ?? null;
    if (fid === null || where.whose === null || fid === where.whose)
      return null;
    const seen = where.each.find((one) => one.fid === fid);
    return {
      name:
        where.named(fid) ??
        route.commanders.find(({ journal_fid }) => journal_fid === fid)
          ?.commander_name ??
        'your other commander',
      at: seen?.place ? { ...seen.system, ...seen.place, star: null } : null,
    };
  });
  const planTicks = fromStore(plannedTicks);
  const planned = createPlannedBuilds({
    get answer() {
      return haul;
    },
    asked: null,
    // What a plan takes is asked for only where a step of one is ticked.
    get on() {
      return routeDone && ticks === 'there' && planTicks.current.length > 0;
    },
  });
  const plansDone = $derived(
    planTicks.current.length === 0 || (routeDone && planned.ready),
  );
  /** The real builds that count, as on Haul's page. By the day: that goes by how many days
   * ago they were read, too. */
  const counted = $derived(
    haul && ticks === 'there'
      ? countedBuilds(haul, choices.current, thisMinute())
      : null,
  );
  /** What they need together: Haul's own table of all that is ticked. */
  const needs = $derived(
    counted && plansDone
      ? countedTable(counted, planned.counted, haul?.hold_size_t)
      : null,
  );
  const waiting = $derived(
    waitingBuilds(counted ? [...counted, ...planned.counted] : []),
  );

  /** What came with the other answers. */
  const known = $derived.by((): Record<string, Place> => {
    const all: Record<string, Place> = { ...handed().buying?.places };
    for (const one of carriers?.carriers ?? []) {
      if (one.system_id64 && one.place) all[one.system_id64] = one.place;
      if (one.jump?.place) all[one.jump.system_id64] = one.jump.place;
    }
    return all;
  });
  const missing = $derived(
    routeDone && where.settled && ticks !== 'waiting'
      ? [
          ...(list?.stops ?? []).map(({ id64 }) => id64),
          ...(list?.then ?? []).map(({ id64 }) => id64),
          ...waiting.map(({ system_id64 }) => system_id64 ?? ''),
          ...(carriers?.carriers ?? []).map(
            ({ jump }) => jump?.system_id64 ?? '',
          ),
        ]
          .filter(
            (id64, n, all) =>
              /^[1-9]\d{0,18}$/u.test(id64) &&
              !known[id64] &&
              all.indexOf(id64) === n,
          )
          .toSorted()
          .slice(0, PLACES_ASKED_FOR)
      : [],
  );
  const looked = createQuery(() => ({
    queryKey: [
      ...queryKeys.auth(),
      account ?? '',
      'map-places',
      missing.join(','),
    ],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getHaulColonies(missing, signal),
    enabled: asks && missing.length > 0,
    // Stars stay where they are.
    staleTime: Infinity,
    retry: false,
  }));
  const places = $derived.by((): Record<string, Place> => {
    const all = { ...known };
    const found = account === null ? undefined : looked.data;
    for (const one of [...(found?.planned ?? []), ...(found?.colonies ?? [])])
      if (one.place) all[one.system_id64] ??= one.place;
    return all;
  });

  const stands = (one: { data: unknown; isError: boolean }): Asked =>
    one.data ? 'there' : one.isError ? 'failed' : 'waiting';

  return {
    get visitor(): 'checking' | 'not-checked' | 'signed-out' | null {
      if (account !== null) return null;
      if (session.current.loading) return 'checking';
      return session.current.error ? 'not-checked' : 'signed-out';
    },
    get haul() {
      return haul;
    },
    get carriers() {
      return carriers;
    },
    get list() {
      return list;
    },
    /** Who shops, where that is not the one the page goes by. */
    get shopper() {
      return shopper;
    },
    /** Whose list in EDMC it is, where that does not go without saying. */
    get listOf(): string | null {
      const one = route.routes.find(({ route_id }) => route_id === list?.route);
      return one ? route.whose(one) : null;
    },
    /** Those that wait for goods; null while it is not known which count. */
    get builds() {
      return counted && waiting;
    },
    /** What all that is ticked in Haul needs; null while that is not known. */
    get needs() {
      return needs;
    },
    get places() {
      return places;
    },
    /** Whether the first look can be had: all is there, or is not to be had. */
    get settled(): boolean {
      return (
        routeDone &&
        where.settled &&
        ticks !== 'waiting' &&
        (missing.length === 0 || !looked.isPending)
      );
    },
    /** How each question stands, for what the panel says. */
    get asked(): Readonly<
      Record<
        'builds' | 'ticks' | 'carriers' | 'stops' | 'plans' | 'places',
        Asked
      >
    > {
      return {
        builds: stands(builds),
        ticks,
        carriers: stands(ships),
        stops: route.failed ? 'failed' : routeDone ? 'there' : 'waiting',
        plans: !plansDone ? 'waiting' : planned.failed ? 'failed' : 'there',
        places: missing.length ? stands(looked) : 'there',
      };
    },
    /** Asks again what could not be read. */
    again(): void {
      for (const one of [builds, ships, looked])
        if (one.isError) void one.refetch();
      if (route.failed) route.again();
      if (ticks === 'failed') void buildMarks.look();
      planned.again();
    },
  };
}
