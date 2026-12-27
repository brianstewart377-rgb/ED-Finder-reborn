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
): Promise<void> {
  const { stops, done } = asNextStop(route.before(commander), stop);
  return route.send(stops, {
    kind: 'trip',
    done,
    ...(commander ? { commander } : {}),
  });
}
