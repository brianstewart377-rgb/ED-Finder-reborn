/**
 * One day of the member's flight log: what it draws on the galaxy map, and
 * what is said of it. The day can be of all their commanders together: the
 * stops are then in the order of the clock, and each one's route is their own. Kept apart from the map itself, as `./map-content.ts`
 * is. The days and their sums come from the site
 * (apps/api/src/edfinder_api/journal/flight_log.py).
 *
 * A day's route joins its stops one jump at a time. "My journeys" draws every
 * day at once, so there only the trips over 1,000 ly are lines.
 */
import { figure, LANGUAGE } from '$lib/words/figures';
import type {
  JournalFlightDay,
  JournalFlightDeath,
  JournalFlightHole,
  JournalFlightStop,
} from '$lib/api/client';
import { credits } from '$lib/features/exobiology/my-samples';
import type { MapAim } from './GalaxyMap.svelte';
import {
  chosenFromFind,
  OPENING_DISTANCE_LY,
  starGroup,
  type MapDrawing,
  type MapLine,
  type MapSystem,
  type Rgb,
} from './map-content';

/** The group the day's stops and its line belong to. */
export const FLIGHT_GROUP = "The day's flights";
/** The site's own white: the brightest thing on the map while it is open. */
export const FLIGHT_COLOUR: Rgb = [244, 241, 234];
export const FLIGHT_LINE_WIDTH_PX = 3;

/** A stop as the map needs it: of a day, or of a trip. */
type RouteStop = Pick<
  JournalFlightStop,
  'system_id64' | 'system_name' | 'position' | 'joined'
> &
  Partial<Pick<JournalFlightStop, 'star_class' | 'commander_id'>>;

/** A stop's system, or null when nobody knows where it is. */
export function placeOfStop(stop: RouteStop): MapSystem | null {
  return stop.system_id64 === null
    ? null
    : chosenFromFind({
        id64: stop.system_id64,
        name: stop.system_name,
        coords: stop.position,
        main_star_type: stop.star_class,
      });
}

/** The systems of some stops, each once. */
export function systemsOfStops(stops: readonly RouteStop[]): MapSystem[] {
  const found = new Map<string, MapSystem>();
  for (const stop of stops) {
    const system = placeOfStop(stop);
    if (system && !found.has(system.id64)) found.set(system.id64, system);
  }
  return [...found.values()];
}

export const systemsOfDay = (day: JournalFlightDay): MapSystem[] =>
  systemsOfStops(day.stops);

/** The route: one line for each run of stops with no gap in it, and never from
 *  one commander's stop to another's. */
export function routeLines(
  stops: readonly RouteStop[],
  group: string,
): MapLine[] {
  const runs: MapSystem[][] = [];
  for (const whose of new Set(stops.map((stop) => stop.commander_id))) {
    let before: MapSystem | null = null;
    for (const stop of stops) {
      if (stop.commander_id !== whose) continue;
      const system = placeOfStop(stop);
      if (system && before && stop.joined) {
        if (runs.at(-1)?.at(-1) !== before) runs.push([before]);
        runs.at(-1)!.push(system);
      }
      before = system;
    }
  }
  return runs.map((run) => ({
    name: `Your route from ${run[0].name} to ${run.at(-1)!.name}`,
    points: run.map(({ x, y, z }) => [x, y, z] as const),
    color: FLIGHT_COLOUR,
    width: FLIGHT_LINE_WIDTH_PX,
    categories: [group],
  }));
}

export const routeOfDay = (day: JournalFlightDay): MapLine[] =>
  routeLines(day.stops, FLIGHT_GROUP);

export function flightDrawing(day: JournalFlightDay): MapDrawing {
  return {
    groups: [{ name: FLIGHT_GROUP, color: FLIGHT_COLOUR, markerStyle: 'disc' }],
    systems: systemsOfDay(day).map((system) => ({
      system,
      groups: [FLIGHT_GROUP],
    })),
    lines: routeOfDay(day),
  };
}

/** The camera's key for a day: the address names the same. */
export const flightAimKey = (day: string): string => `flight log ${day}`;

/** All of some systems in one view: the far side of the ball round them just
 *  fills a view from twice its radius. `room` leaves more, for a map that is
 *  taller than it is wide. */
export function aimAtAll(
  key: string,
  systems: readonly Pick<MapSystem, 'x' | 'y' | 'z'>[],
  room = 1,
): MapAim | null {
  if (!systems.length) return null;
  const middle = (axis: 'x' | 'y' | 'z') => {
    const along = systems.map((one) => one[axis]);
    return (Math.min(...along) + Math.max(...along)) / 2;
  };
  const cursor = [middle('x'), middle('y'), middle('z')] as const;
  const reach = Math.max(
    ...systems.map((one) =>
      Math.hypot(one.x - cursor[0], one.y - cursor[1], one.z - cursor[2]),
    ),
  );
  return {
    key,
    cursor,
    distance: Math.max(OPENING_DISTANCE_LY, Math.ceil(reach * 2.2 * room)),
    pick: null,
  };
}

// -- words ------------------------------------------------------------------

/** "19:14", on the clock of the day's own time zone. */
export const clock = (stamp: string, timeZone: string): string =>
  new Date(stamp).toLocaleTimeString(LANGUAGE, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  });

/** A day as the site names it, "2026-12-20", in words. */
export const dayInWords = (
  day: string,
  style: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  },
): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(LANGUAGE, {
    ...style,
    timeZone: 'UTC',
  });

export const lightYears = (distance: number): string =>
  `${figure(distance, 1)} ly`;

export const nameOfStop = (stop: JournalFlightStop): string =>
  stop.system_name ??
  (stop.system_id64 === null
    ? 'Your journals do not say where'
    : `System ${stop.system_id64}`);

/** The line under a stop's name: its star, and how it was reached. */
export function stopNote(stop: JournalFlightStop): string {
  return [
    stop.star_class ? starGroup(stop.star_class).name : null,
    stop.at === null ? 'where the day began' : null,
    stop.came_by === 'carrier' ? 'by carrier' : null,
    stop.distance_ly === null ? null : lightYears(stop.distance_ly),
  ]
    .filter((part) => part)
    .join(' · ');
}

export type StopMark = Readonly<{ text: string; good?: boolean }>;

/** What was done at a stop, a word or two each. */
export function stopMarks(stop: JournalFlightStop): StopMark[] {
  const species = new Map<string, number>();
  for (const name of stop.samples)
    species.set(name, (species.get(name) ?? 0) + 1);
  return [
    ...(stop.first_discoveries
      ? [
          {
            text:
              stop.first_discoveries === 1
                ? 'First discovery'
                : `${stop.first_discoveries} first discoveries`,
            good: true,
          },
        ]
      : []),
    ...(stop.bodies_scanned
      ? [{ text: `${stop.bodies_scanned} scanned` }]
      : []),
    ...(stop.bodies_mapped ? [{ text: `${stop.bodies_mapped} mapped` }] : []),
    ...[...species].map(([name, times]) => ({
      text: `Sampled ${name}${times > 1 ? ` × ${times}` : ''}`,
    })),
    ...(stop.sold_samples_cr
      ? [{ text: `Samples sold ${credits(stop.sold_samples_cr)}`, good: true }]
      : []),
    ...(stop.sold_scans_cr
      ? [{ text: `Scans sold ${credits(stop.sold_scans_cr)}`, good: true }]
      : []),
  ];
}

const counted = (number: number, one: string, many: string): string =>
  `${figure(number)} ${number === 1 ? one : many}`;

/** What stands beside the light years they flew: the game counts no light year of
 *  a carrier's jump, so neither do we. Nothing where it is none, or not known. */
export const andOnACarrier = (lightYears: number): string | undefined =>
  Math.round(lightYears) > 0
    ? `And ${counted(Math.round(lightYears), 'light year', 'light years')} on a carrier`
    : undefined;

/** Said after the number of jumps, where a carrier made some of them or all. */
export const madeByACarrier = ({
  jumps,
  carrier_jumps: carriers,
}: Readonly<{ jumps: number; carrier_jumps: number }>): string | undefined =>
  carriers
    ? `${carriers < jumps ? `${figure(carriers)} of them ` : ''}on a carrier`
    : undefined;

/** One death, for the day's list: when, and what went with it unsold where the
 *  journals say. What a scan pays is an estimate, so the sum is "about". */
export function deathNote(death: JournalFlightDeath, timeZone: string): string {
  const died = `You died here at ${clock(death.at, timeZone)}.`;
  const { samples = 0, bodies = 0, worth_cr = 0, older = 0 } = death.lost ?? {};
  const what = [
    samples ? counted(samples, 'sample', 'samples') : null,
    bodies ? counted(bodies, 'scanned body', 'scanned bodies') : null,
  ].filter((part) => part);
  return [
    died,
    ...(what.length
      ? [
          `Lost unsold: ${what.join(' and ')}, worth about ${credits(worth_cr)}.`,
        ]
      : []),
    ...(older
      ? [
          `${counted(older, 'older sample', 'older samples')} may have been sold before that: part of your journals is missing.`,
        ]
      : []),
  ].join(' ');
}

/** The same commander's stop before this one. */
const stopBefore = (
  { stops }: JournalFlightDay,
  place: number,
): JournalFlightStop | undefined =>
  stops
    .slice(0, place)
    .findLast((stop) => stop.commander_id === stops[place].commander_id);

/** What stands before a stop the route does not lead to: after a death the
 *  member came back wherever that was; else the journals have a gap. */
export const gapNote = (day: JournalFlightDay, place: number): string =>
  stopBefore(day, place)?.deaths.length
    ? 'You set off again from somewhere else'
    : 'Some of the way is not in your journals';

/** A time of play that is not in the journals, for a line of its own. */
export function holeNote(hole: JournalFlightHole, timeZone: string): string {
  const at = (when: string) =>
    `${holeDay(timeZone).format(new Date(when))}, ${clock(when, timeZone)}`;
  return `${hole.sure === false ? 'Likely missing' : 'Missing'} from your journals: ${at(hole.from_at)} to ${at(hole.to_at)}`;
}
/** What to do about one. */
export const FILL_THE_HOLE =
  'Press Send past journals in EDMC on the PC you played on, or upload them.';
const holeDay = (timeZone: string) =>
  new Intl.DateTimeFormat(LANGUAGE, {
    day: 'numeric',
    month: 'long',
    timeZone,
  });

/** Whether some of the way to a stop is not in the journals. */
export const gapBefore = (day: JournalFlightDay, place: number): boolean =>
  !day.stops[place].joined && stopBefore(day, place) !== undefined;

/** What a system's card says of the day, or null. `whose` names a commander
 *  where the day is more than one's. */
export function flightOnCard(
  day: JournalFlightDay,
  id64: string,
  whose: (commander: string) => string | null = () => null,
): string | null {
  const visits = day.stops.filter((stop) => stop.system_id64 === id64);
  if (!visits.length) return null;
  const said = visits.map((stop) =>
    [
      stop.at === null ? 'where the day began' : clock(stop.at, day.time_zone),
      whose(stop.commander_id),
      ...stopMarks(stop).map((mark) => mark.text),
    ]
      .filter((part) => part)
      .join(', '),
  );
  return `${dayInWords(day.day)}: ${said.join('; ')}`;
}

// -- the calendar -------------------------------------------------------------

/** The months of some days, "2026-12", in the same order. */
export const monthsOf = (days: readonly string[]): string[] => [
  ...new Set(days.map((day) => day.slice(0, 7))),
];

/** A month's days, a week at a time from Monday; null before the first. */
export function daysOfMonth(month: string): (string | null)[] {
  const [year, number] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, number - 1, 1));
  const length = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return [
    ...Array.from({ length: (first.getUTCDay() + 6) % 7 }, () => null),
    ...Array.from(
      { length },
      (_, at) => `${month}-${String(at + 1).padStart(2, '0')}`,
    ),
  ];
}

/** The day of the log nearest to the one asked for: itself, else the newest
 *  before it, else the oldest. With none asked for, the newest. `days` are
 *  newest first. */
export function nearestDay(
  days: readonly string[],
  asked: string | null,
): string | null {
  if (!asked || !/^\d{4}-\d{2}-\d{2}$/u.test(asked)) return days[0] ?? null;
  return days.find((day) => day <= asked) ?? days.at(-1) ?? null;
}
