/**
 * A trip the member is planning, on the galaxy map: its systems in order, the
 * first ten with their numbers, and one line through them. Kept apart from the
 * map itself, as `./map-content.ts` is.
 */
import { FLIGHT_COLOUR, FLIGHT_LINE_WIDTH_PX } from './flight-log';
import type { MapDrawing, MapSystem, Rgb } from './map-content';
import { picture, systemsAmong, type Places } from './numbered-stops';

/** How many have a picture of their number (static/assets/map). */
export const TRIP_NUMBERED = 10;
export const TRIP_AHEAD_GROUP = 'The planned trip';
/** Turquoise, as Exobiology's targets are: no star class has it. */
export const TRIP_AHEAD_COLOUR: Rgb = [52, 232, 210];

export type TripOnMap = Readonly<{
  id: string;
  name: string;
  stops: readonly Readonly<{
    system_id64: string;
    system: string;
    words?: string | null;
  }>[];
  places: Places;
}>;

export const systemsOfPlan = ({ places, stops }: TripOnMap): MapSystem[] =>
  systemsAmong(
    places,
    stops.map((one) => ({ id64: one.system_id64, name: one.system })),
  );

export function planDrawing(trip: TripOnMap): MapDrawing {
  const systems = systemsOfPlan(trip);
  const points = systems.map(({ x, y, z }) => [x, y, z] as const);
  const number = (id64: string) =>
    trip.stops.findIndex((one) => one.system_id64 === id64) + 1;
  return {
    groups: [
      {
        name: TRIP_AHEAD_GROUP,
        color: TRIP_AHEAD_COLOUR,
        markerStyle: 'disc',
      },
    ],
    systems: systems.map((system) => ({
      system,
      groups: [TRIP_AHEAD_GROUP],
      icons:
        number(system.id64) <= TRIP_NUMBERED
          ? [picture(`target-${number(system.id64)}`, TRIP_AHEAD_COLOUR)]
          : [],
    })),
    lines:
      points.length > 1
        ? [
            {
              name: `The way of ${trip.name}`,
              points,
              color: FLIGHT_COLOUR,
              width: FLIGHT_LINE_WIDTH_PX,
              categories: [TRIP_AHEAD_GROUP],
            },
          ]
        : [],
  };
}

/** The camera's key for it. */
export const planAimKey = (id: string): string => `planned ${id}`;

/** What a system's card says of it, or null. */
export function planOnCard(trip: TripOnMap, id64: string): string | null {
  const at = trip.stops.findIndex((one) => one.system_id64 === id64);
  if (at < 0) return null;
  const { words } = trip.stops[at];
  return `${trip.name}: stop ${at + 1} of ${trip.stops.length}${words ? ` · ${words}` : ''}`;
}

/** What the address calls them: "planned" for the list, "planned-" and its
 *  number for one. */
export const PLANNED = 'planned';
export const plannedHref = (id: string): string => `${PLANNED}-${id}`;
export const isPlanned = (log: string | null): boolean =>
  log === PLANNED || !!log?.startsWith(`${PLANNED}-`);
export const plannedInAddress = (log: string | null): string | null =>
  log?.startsWith(`${PLANNED}-`) ? log.slice(PLANNED.length + 1) : null;
