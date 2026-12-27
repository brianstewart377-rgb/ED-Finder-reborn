// A planned trip once it is flown: which of the flight log's trips is still
// going, when to ask whether it ends here, and what came of it. No page here.
import type {
  JournalTrip,
  JournalTripFlown,
  MyRoute,
  RouteStop,
} from '$lib/api/client';
import { counted, credits } from '$lib/features/exobiology/my-samples';
import { isBroken } from '$lib/galaxy-map/trip';
import { figure, millions } from '$lib/words/figures';

/** Today where the member is: "2026-12-23". */
export function dayToday(now = new Date()): string {
  const two = (one: number) => String(one).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** Whether a trip of the flight log is still going. */
export const isGoing = (
  { last_day }: Pick<JournalTrip, 'last_day'>,
  day = dayToday(),
): boolean => last_day === null || last_day > day;

/** The last stop of a trip in EDMC that is behind its commander, or null. */
export const lastStop = ({ kind, stops, done }: MyRoute): RouteStop | null =>
  kind === 'trip' && done >= stops.length ? (stops.at(-1) ?? null) : null;

/** What the account keeps once "End the trip here?" was answered with not yet. */
export const askedNews = (trip: string): string => `trip.${trip}`;

/** The trip to ask about: every stop in EDMC is done, and a planned trip of
 *  that commander is still going in the flight log. It is asked once. */
export const tripToEnd = (
  route: MyRoute,
  trips: readonly JournalTrip[],
  putAway: ReadonlySet<string>,
): JournalTrip | null =>
  lastStop(route)
    ? (trips.find(
        (one) =>
          one.planned !== null &&
          isGoing(one) &&
          (!route.commander || one.journal_fid === route.commander) &&
          !putAway.has(askedNews(one.trip_id)),
      ) ?? null)
    : null;

/** "9 stops planned, 7 visited, 41 M sampled", by the member's journals. What
 *  they do not say is not there; null where they say nothing. */
export function cameOfInWords({
  stops_planned: planned,
  stops_visited: visited,
  sampled_cr: sampled,
  sampled_is_least: mayPayMore,
  route,
}: JournalTripFlown): string | null {
  // Some of the way is missing: there may have been more.
  const least = isBroken(route) && visited !== planned ? 'at least ' : '';
  const said = [
    ...(planned ? [`${counted(planned, 'stop')} planned`] : []),
    ...(planned && visited !== null
      ? [`${least}${figure(visited)} visited`]
      : []),
    ...(sampled
      ? [
          `${mayPayMore ? 'at least ' : ''}${sampled < 9_950_000 ? credits(sampled) : millions(sampled, 0)} sampled`,
        ]
      : []),
  ];
  return said.length ? said.join(', ') : null;
}
