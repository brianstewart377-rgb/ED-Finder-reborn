// "Fly these tonight": systems from a page as one evening's trip, in one press.
// It is a new planned trip, named by the day, in a good order, with the nearest
// place to sell at its end; sent to EDMC for one commander, and started in the
// flight log. And the way back from all of that at once.
import { useQueryClient } from '@tanstack/svelte-query';
import {
  getTrips,
  getWhereToSellFrom,
  removeTrip,
  TRIP_STOPS_MAX,
  type ExobiologySellingStation,
  type MyRoute,
  type MyRoutes,
  type TripAhead,
  type TripAheadStop,
  type TripWaiting,
} from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import type { Point } from '$lib/features/exobiology/good-order';
import { counted } from '$lib/features/exobiology/my-samples';
import { sellingStop } from '$lib/features/exobiology/selling';
import { createMyRoute, placeOf } from '$lib/features/route/my-route.svelte';
import { dayToday } from './flown';
import { endingAt, inGoodOrder, toRoute, wayInWords } from './trip-ahead';
import { wholeWay } from './trip-order';
import { createTripChanges, type Into } from './trips-ahead.svelte';

export type Evening = Readonly<{
  /** Whose EDMC it goes to, by their Frontier ID; else the one who is picked
   *  for the site, or who flew last. */
  commander?: string | null;
  /** Where they set out from, and the most their ship jumps. */
  start?: Point | null;
  rangeLy?: number | null;
}>;

export type Tonight = Readonly<{
  trip: TripAhead;
  /** "9 stops, about 41 jumps, ends at Jameson Memorial." */
  words: string;
  /** The list EDMC has it as; null: EDMC did not get it. */
  sent: MyRoute | null;
  /** What EDMC had to do before, and what waited behind that. */
  before: MyRoute | null;
  waited: TripWaiting | null;
}>;

const listOf = (now: MyRoutes | null, commander: string | null) =>
  now?.routes.find((one) => (one.commander ?? null) === commander) ??
  now?.routes[0] ??
  null;

/** The nearest that buys samples from the last stop. A trip without one is
 *  still a trip: nothing is said of it where the site does not know. */
async function placeToSell(
  last: TripAheadStop,
): Promise<ExobiologySellingStation | null> {
  try {
    const { samples } = await getWhereToSellFrom(last.system_id64);
    return samples.nearest ?? samples.own ?? null;
  } catch {
    return null;
  }
}

export function createFlyTonight() {
  const client = useQueryClient();
  const trips = createTripChanges();
  const route = createMyRoute();
  let busy = $state(false);
  let made = $state.raw<Tonight | null>(null);
  let said = $state<string | null>(null);

  /** What it takes the place of. */
  function instead(commander?: string | null) {
    const list = route.before(route.theirs(commander));
    const before = list && list.done < list.stops.length ? list : null;
    return { before, waited: before && route.waitsBehind(before) };
  }

  /** The trip, in order and with its end, as the site has it; null where that
   *  could not be kept. */
  async function plan(
    stops: readonly TripAheadStop[],
    { start = null, rangeLy = null }: Evening,
    into: Into,
  ): Promise<{ trip: TripAhead; words: string } | null> {
    const added = await trips.addSystems(stops, { ...into, fresh: true });
    let trip = added.trip;
    if (!trip) {
      said = added.why;
      return null;
    }
    const order = (now: readonly TripAheadStop[], endsThere: boolean) =>
      inGoodOrder(now, { places: trips.places, start, rangeLy, endsThere });
    const keep = async (now: TripAheadStop[], endsThere: boolean) => {
      const kept = await trips.keep(trip!.trip_id, {
        stops: now,
        ends_there: endsThere,
      });
      if (kept) trip = { ...trip!, stops: now, ends_there: endsThere };
      return kept;
    };
    let now = order(trip.stops, false).stops;
    const sells = await placeToSell(
      now.findLast((one) => trips.places[one.system_id64]) ?? now[0],
    );
    const ending = sells && endingAt(now, sellingStop(sells, 'samples'));
    const ends = ending !== null && ending.length <= TRIP_STOPS_MAX;
    if (ends) now = ending;
    let kept = await keep(now, ends);
    if (kept && ends) {
      // Where it ends is known by now, and another way may be the shorter one.
      const again = order(now, true);
      if (again.better) kept = await keep(again.stops, true);
    }
    if (!kept) {
      said = trips.problem;
      void trips.remove(trip.trip_id);
      return null;
    }
    const points = trip.stops.flatMap(
      (one) => trips.places[one.system_id64] ?? [],
    );
    const way = wayInWords(
      wholeWay(start, points, rangeLy ?? Infinity),
      rangeLy,
    );
    return {
      trip,
      words: [
        counted(trip.stops.length, 'stop'),
        `about ${way}`,
        ...(ends && sells ? [`ends at ${sells.name}`] : []),
      ].join(', '),
    };
  }

  async function lookAtTheLog(): Promise<void> {
    await client.invalidateQueries({
      queryKey: queryKeys.trips(trips.accountId ?? '', null).slice(0, -1),
    });
  }

  /** What was in EDMC before it, if this is still what is there now. */
  async function outOfEdmc({ sent, before }: Tonight): Promise<boolean> {
    const now = route.routes.find((one) => one.route_id === sent?.route_id);
    if (!now) return true;
    const back = before
      ? await route.send(before.stops, {
          kind: before.kind,
          done: before.done,
          commander: before.commander ?? undefined,
        })
      : await route.takeOff(now);
    return back !== null;
  }

  async function outOfTheLog({ trip }: Tonight): Promise<void> {
    const { trips: log } = await getTrips(null);
    for (const one of log)
      if (one.planned === trip.trip_id) await removeTrip(one.trip_id);
    await lookAtTheLog();
  }

  return {
    /** Signed in, on a site that has a place for all of it. */
    get ready() {
      return route.ready;
    },
    get busy() {
      return busy;
    },
    /** What was made of it, as long as it has not been undone. */
    get made() {
      return made;
    },
    /** What went wrong, or that it is undone. */
    get said() {
      return said;
    },
    /** What it takes the place of, said before the press; null for nothing. */
    instead(commander?: string | null): string | null {
      const { before, waited } = instead(commander);
      return placeOf(before, false, waited);
    },
    async fly(
      stops: readonly TripAheadStop[],
      evening: Evening,
      called?: string,
    ): Promise<void> {
      if (busy || !stops.length) return;
      busy = true;
      made = said = null;
      try {
        const planned = await plan(stops, evening, { called });
        if (!planned) return;
        const { trip, words } = planned;
        const commander = route.theirs(evening.commander);
        const was = instead(evening.commander);
        const now = await route.send(toRoute(trip.stops), {
          kind: 'trip',
          commander: commander ?? undefined,
          starts: { planned: trip.trip_id, first_day: dayToday() },
        });
        const sent = listOf(now, commander);
        const whose = sent && route.whose(sent);
        made = {
          trip,
          ...was,
          sent,
          words: sent
            ? `${words}. In EDMC${whose ? ` for ${whose}` : ''} within a minute.`
            : `${words}. EDMC did not get it. Open the trip and send it from there.`,
        };
        void lookAtTheLog();
      } finally {
        busy = false;
      }
    },
    /** All of it: EDMC has what it had, and there is no such trip. */
    async undo(): Promise<void> {
      if (busy || !made) return;
      busy = true;
      said = null;
      const was = made;
      try {
        if (!(await outOfEdmc(was))) {
          said = route.problem;
          return;
        }
        await outOfTheLog(was);
        if (!(await trips.remove(was.trip.trip_id))) {
          said = trips.problem;
          return;
        }
        made = null;
        said = was.waited
          ? `As it was before, but your ${was.waited.kind === 'buying' ? 'shopping' : 'trip'} no longer waits.`
          : 'As it was before.';
      } catch {
        said = 'The site did not answer. Try again.';
      } finally {
        busy = false;
      }
    },
  };
}
