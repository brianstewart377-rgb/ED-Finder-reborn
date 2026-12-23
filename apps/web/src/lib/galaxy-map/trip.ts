/**
 * One of the member's named trips: what it draws on the galaxy map, and what
 * is said of it. Kept apart from the map itself, as `./flight-log.ts` is. Its
 * route and its sums come from the site, which works them out from the
 * member's journals each time (apps/api/src/edfinder_api/journal/trips.py).
 */
import { LANGUAGE } from '$lib/words/figures';
import type {
  JournalTrip,
  JournalTripFlown,
  JournalTripStop,
} from '$lib/api/client';
import {
  dayInWords,
  FLIGHT_COLOUR,
  placeOfStop,
  routeLines,
  systemsOfStops,
} from './flight-log';
import {
  JOURNEY_MARKERS_WITHIN_LY,
  type MapDrawing,
  type MapSystem,
} from './map-content';

/** The group a trip's stops and its line belong to. */
export const TRIP_GROUP = 'The trip';
/** The longest name the site keeps. */
export const TRIP_NAME_LENGTH = 80;

export const systemsOfTrip = (trip: JournalTripFlown): MapSystem[] =>
  systemsOfStops(trip.route);

export function tripDrawing(trip: JournalTripFlown): MapDrawing {
  return {
    groups: [
      {
        name: TRIP_GROUP,
        color: FLIGHT_COLOUR,
        markerStyle: 'disc',
        // From further out the stops of a long trip are one thick stroke.
        maxDrawRange: JOURNEY_MARKERS_WITHIN_LY,
      },
    ],
    systems: systemsOfTrip(trip).map((system) => ({
      system,
      groups: [TRIP_GROUP],
    })),
    lines: routeLines(trip.route, TRIP_GROUP),
  };
}

/** The camera's key for a trip: the address names the same. */
export const tripAimKey = (id: string): string => `trip ${id}`;

/** A trip's number, when the address names one: a day or a word is not. */
export const tripInAddress = (log: string | null): string | null =>
  log && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(log) ? log : null;

type Days = Pick<JournalTrip, 'first_day' | 'last_day'>;

/** "17 Dec 2026 to 20 Dec 2026", "Since 20 Dec 2026", "20 Dec 2026". */
export function daysInWords({ first_day, last_day }: Days): string {
  const say = (day: string) =>
    dayInWords(day, { day: 'numeric', month: 'short', year: 'numeric' });
  if (last_day === null) return `Since ${say(first_day)}`;
  return last_day === first_day
    ? say(first_day)
    : `${say(first_day)} to ${say(last_day)}`;
}

/** Whether a day ("2026-12-20") is one of a trip's. */
export const isOnTrip = (day: string, trip: Days): boolean =>
  trip.first_day <= day && (trip.last_day === null || day <= trip.last_day);

const ordinal = (n: number): string => {
  const end = ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${Math.floor(n / 10) % 10 === 1 ? 'th' : end}`;
};

/** What is said of a route the map does not have all of; null for the rest. */
export const thinnedInWords = ({
  one_in,
}: Pick<JournalTripFlown, 'one_in'>): string | null =>
  one_in > 1
    ? `A long trip: the map has every ${ordinal(one_in)} stop of it. The figures are for all of it.`
    : null;

/** Whether some of the way is not in the journals, so the line is broken. */
export const isBroken = (route: readonly JournalTripStop[]): boolean =>
  route.slice(1).some((stop) => !stop.joined);

/** What a system's card says of the trip, or null. */
export function tripOnCard(
  trip: JournalTripFlown,
  id64: string,
): string | null {
  const visits = trip.route.filter((stop) => placeOfStop(stop)?.id64 === id64);
  if (!visits.length) return null;
  const days = visits.flatMap(({ at }) =>
    at
      ? [
          new Date(at).toLocaleDateString(LANGUAGE, {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            timeZone: trip.time_zone,
          }),
        ]
      : [],
  );
  const when = [...new Set(days)];
  const said = when.length > 3 ? [...when.slice(0, 3), 'and later'] : when;
  return `${trip.trip.name}: ${said.length ? said.join(', ') : 'where it set out from'}`;
}
