// One stop put next in what the member has sent to EDMC, without losing the
// rest of it where that can be.
import type { MyRoute, RouteStop } from '$lib/api/client';
import type { Before, MyRouteState } from './my-route.svelte';

/** The most stops the site keeps. */
const STOPS_MAX = 100;

export interface NextStop {
  stops: RouteStop[];
  done: number;
  /** A shopping list is on its way: EDMC has one kind of list at a time, so
   *  this takes its place for good, as something waits behind it already. */
  replaces: boolean;
}

/** What becomes of a shopping list that is on its way, said before the key is
 *  pressed; null where there is none. */
export const ofTheShopping = (route: Before | null): string | null =>
  !route || route.kind === 'trip' || route.done >= route.stops.length
    ? null
    : route.waits
      ? 'Your shopping waits, and is back after that.'
      : 'It takes the place of the stops you sent before.';

/** Whether a stop in the list is this one, and says what is to be done there at
 *  least as well: the page of a system knows of nothing to do in it, and the
 *  member may have written a note behind theirs (wordsForAStop). */
const saysIt = (there: RouteStop | undefined, one: RouteStop): boolean =>
  there?.system_id64 === one.system_id64 &&
  (!one.words ||
    there.words === one.words ||
    !!there.words?.startsWith(`${one.words} · `));

/** `one` as the next stop: put into a trip that is on its way, before what is
 *  left of it, and else a list of its own. One that is there already comes
 *  forward with its own words. It is marked as put in, so that for the trip's page
 *  the trip is still the one that was sent. */
export function asNextStop(route: Before | null, one: RouteStop): NextStop {
  const stop = { ...one, put_in: true };
  const left = route ? route.stops.slice(route.done) : [];
  if (!route || !left.length || route.kind !== 'trip')
    return {
      stops: [stop],
      done: 0,
      replaces: left.length > 0 && !route?.waits,
    };
  const own = left
    .filter((other) => saysIt(other, stop))
    .map((other) => ({ ...other, put_in: true }));
  const first = own.length ? own : [stop];
  const rest = left.filter((other) => other.system_id64 !== stop.system_id64);
  const stops = [...route.stops.slice(0, route.done), ...first, ...rest];
  return stops.length <= STOPS_MAX
    ? { stops, done: route.done, replaces: false }
    : {
        stops: [...first, ...rest].slice(0, STOPS_MAX),
        done: 0,
        replaces: false,
      };
}

/** A list without some of what is still ahead in it: what takes the place of
 *  those is put in now. `goes` is asked of a stop and the one after it. */
export const without = (
  route: Before | null,
  goes: (stop: RouteStop, then: RouteStop | undefined) => boolean,
): Before | null =>
  route && {
    ...route,
    stops: route.stops.filter(
      (one, at) => at < route.done || !goes(one, route.stops[at + 1]),
    ),
  };

/** Several as the next ones, in their order. */
export function asNextStops(
  route: Before | null,
  stops: readonly RouteStop[],
): NextStop {
  const { route_id, sent_at } = route ?? { route_id: '', sent_at: '' };
  let now = route;
  let next: NextStop = { stops: [], done: 0, replaces: false };
  // The last one first: each goes before the others.
  for (const stop of stops.toReversed()) {
    const { replaces, ...then } = asNextStop(now, stop);
    next = { ...then, replaces: next.replaces || replaces };
    now = { route_id, sent_at, kind: 'trip', ...then };
  }
  return next;
}

/** Whether this is the one EDMC shows now. A system with nothing said of it can
 *  be the next one to buy at as well. */
export const isNextStop = (route: MyRoute | null, stop: RouteStop): boolean =>
  !!route &&
  (route.kind === 'trip' || !stop.words) &&
  saysIt(route.stops[route.done], stop);

/** Makes it the next stop of this commander, by their Frontier ID. What a key of
 *  the page's own does that marks one done and goes on to the next. `over`: so many
 *  of the stops that are next in the trip are done with. Where it is the one after
 *  those, the trip goes on to it, and stays as it is. */
export function putNext(
  route: MyRouteState,
  commander: string | null,
  stop: RouteStop,
  over = 0,
): Promise<unknown> {
  const now = route.before(commander);
  if (
    over > 0 &&
    now?.kind === 'trip' &&
    now.stops[now.done + over]?.system_id64 === stop.system_id64
  )
    return route.moveTo(now, now.done + over);
  const { stops, done } = asNextStop(now, stop);
  return route.send(stops, {
    kind: 'trip',
    done,
    ...(commander ? { commander } : {}),
  });
}

/** Whether EDMC has them next: all of them, or what is left of them. */
export const areNext = (
  route: MyRoute | null,
  stops: readonly RouteStop[],
): boolean =>
  stops.some((_, from) =>
    stops
      .slice(from)
      .every((stop, at) =>
        isNextStop(route && { ...route, done: route.done + at }, stop),
      ),
  );

/** What becomes of what they sent before, said before it is pressed. */
export function whatOfTheRest(route: Before | null): string | null {
  if (!route || route.done >= route.stops.length) return null;
  if (route.kind === 'trip') return 'Your trip goes on after them.';
  return route.waits
    ? 'Your shopping waits, and is back after them.'
    : 'They take the place of the stops you sent before.';
}
