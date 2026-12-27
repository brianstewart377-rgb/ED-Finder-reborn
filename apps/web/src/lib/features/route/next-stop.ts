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

/** `one` as the next stop: put into a trip that is on its way, before what is
 *  left of it, and else a list of its own. It is marked as put in, so that the
 *  trip's page never takes it for a stop of the trip. */
export function asNextStop(route: Before | null, one: RouteStop): NextStop {
  const stop = { ...one, put_in: true };
  const left = route ? route.stops.slice(route.done) : [];
  if (!route || !left.length || route.kind !== 'trip')
    return {
      stops: [stop],
      done: 0,
      replaces: left.length > 0 && !route?.waits,
    };
  const rest = left.filter((other) => other.system_id64 !== stop.system_id64);
  const stops = [...route.stops.slice(0, route.done), stop, ...rest];
  return stops.length <= STOPS_MAX
    ? { stops, done: route.done, replaces: false }
    : { stops: [stop, ...rest].slice(0, STOPS_MAX), done: 0, replaces: false };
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

/** Whether this is the one EDMC shows now. */
export const isNextStop = (route: MyRoute | null, stop: RouteStop): boolean => {
  const next = route?.stops[route.done];
  return (
    route?.kind === 'trip' &&
    next?.system_id64 === stop.system_id64 &&
    next.words === stop.words
  );
};

/** Makes it the next stop of this commander, by their Frontier ID. What a key of
 *  the page's own does that marks one done and goes on to the next. */
export function putNext(
  route: MyRouteState,
  commander: string | null,
  stop: RouteStop,
): Promise<unknown> {
  const { stops, done } = asNextStop(route.before(commander), stop);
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
