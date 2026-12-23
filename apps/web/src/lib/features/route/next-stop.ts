// One stop put next in what the member has sent to EDMC, without losing the
// rest of it where that can be.
import type { MyRoute, RouteStop } from '$lib/api/client';

/** The most stops the site keeps. */
const STOPS_MAX = 100;

export interface NextStop {
  stops: RouteStop[];
  done: number;
  /** A shopping list is on its way: EDMC has one kind of list at a time, so
   *  this takes its place. */
  replaces: boolean;
}

/** `stop` as the next one: put into a trip that is on its way, before what is
 *  left of it, and else a list of its own. */
export function asNextStop(route: MyRoute | null, stop: RouteStop): NextStop {
  const left = route ? route.stops.slice(route.done) : [];
  if (!route || !left.length || route.kind !== 'trip')
    return { stops: [stop], done: 0, replaces: left.length > 0 };
  const rest = left.filter((one) => one.system_id64 !== stop.system_id64);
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
