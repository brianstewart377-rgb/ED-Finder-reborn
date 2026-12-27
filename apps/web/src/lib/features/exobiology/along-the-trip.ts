// The list while the member flies a trip through it: what EDMC has next is the
// next target here too. They set out with one press ("Fly these tonight"), in an
// order that is not the list's own, and EDMC moves on by itself at each jump.
import type { MyRoute, RouteStop } from '$lib/api/client';

export type AlongTheTrip = Readonly<{
  /** Those of the list that are still to come, in the trip's order; none once only
   * the way to sell is left, say. */
  ahead: readonly string[];
  /** Those the trip has gone past. */
  behind: ReadonlySet<string>;
  /** Where EDMC goes next, when that is on no list of targets. */
  elsewhere: RouteStop | null;
  /** What EDMC still has before all of these, though nothing is left to do there:
   * it was skipped, or is done with and EDMC moves on only as they jump. */
  over: RouteStop | null;
}>;

/** How many of a trip's next stops have nothing left to do; none where that is all
 * of them. */
export function overIn(
  { stops, done }: Pick<MyRoute, 'stops' | 'done'>,
  isOver: (stop: RouteStop) => boolean,
): number {
  const first = stops.slice(done).findIndex((one) => !isOver(one));
  return Math.max(first, 0);
}

/** What EDMC has of these systems; null where it flies no trip with any of them.
 * `open`: those where something is left to do. Only they are still to come. */
export function alongTheTrip(
  route: Pick<MyRoute, 'kind' | 'stops' | 'done'> | null,
  systems: ReadonlySet<string>,
  open: ReadonlySet<string> = systems,
): AlongTheTrip | null {
  if (route?.kind !== 'trip' || !route.stops[route.done]) return null;
  const listed = (stops: readonly RouteStop[]) =>
    new Set(
      stops.map((one) => one.system_id64).filter((id64) => systems.has(id64)),
    );
  const ahead = listed(route.stops.slice(route.done));
  const behind = listed(route.stops.slice(0, route.done));
  if (ahead.size + behind.size === 0) return null;
  for (const id64 of ahead) behind.delete(id64);
  const over = overIn(
    route,
    ({ system_id64: id64 }) => systems.has(id64) && !open.has(id64),
  );
  const next = route.stops[route.done + over];
  return {
    ahead: [...ahead].filter((id64) => open.has(id64)),
    behind,
    elsewhere: systems.has(next.system_id64) ? null : next,
    over: over > 0 ? route.stops[route.done] : null,
  };
}

/** Where one of the list stands: along the trip, then those that are not in it,
 * and at the end those it has gone past. */
export function placeInTrip(
  { ahead, behind }: AlongTheTrip,
  id64: string,
): number {
  const at = ahead.indexOf(id64);
  if (at >= 0) return at;
  return ahead.length + (behind.has(id64) ? 1 : 0);
}
