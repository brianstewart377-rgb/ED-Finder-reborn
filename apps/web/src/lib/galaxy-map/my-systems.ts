/**
 * The member's own systems on the galaxy map, and what is said of them: their
 * colonies, their fleet carriers, the systems they have only planned, and where
 * they have been.
 * Kept apart from the map itself, as `./map-content.ts` is. Only the member
 * ever sees any of it.
 *
 * On this map colour means the kind of star, so a colony has a ring round it
 * too, and a carrier a square standing on its corner. A system the member has been in is a disc and one they have not is a
 * glow.
 *
 * "Not in the journals you have uploaded" is all that can be said of a system
 * the journals do not mention: never "not visited".
 */
import { figure, LANGUAGE } from '$lib/words/figures';
import { asset } from '$app/paths';
import {
  JOURNEY_LINE_COLOUR,
  JOURNEYS_COLOUR,
  RANGE_LY,
  eachOf,
  visitsInWords,
  type Visits,
  type MapDrawing,
  type MapIcon,
  type MapLine,
  type MapSystem,
  type Rgb,
  type Showing,
} from './map-content';
import type { JournalSystemsHistory } from '$lib/api/client';

/** A system the member has claimed, or has a construction site in. */
export type Colony = Readonly<{
  id64: string;
  name: string;
  /** Null when our galaxy data does not have the system. */
  place: MapSystem | null;
  claimedAt: string | null;
  /** Being built, of the builds that count in Haul. */
  building: number;
  finished: number;
  /** Tonnes still to deliver to those being built. */
  left: number;
  /** Builds that do not count in Haul: not read for two weeks, or unticked. */
  mayBeFinished?: number;
  unticked?: number;
  /** Which of the member's commanders', when they have more than one. */
  whose?: string | null;
  /** A station there sells claims, by last night's list; null where that is not known. */
  sellsClaims?: boolean | null;
}>;

/** A system with a plan kept in this browser, and its builds planned. */
export type PlannedSystem = MapSystem & Readonly<{ builds: number }>;

/** A system the member has bookmarked or written a note about. */
export type Bookmark = Readonly<{
  id64: string;
  name: string;
  /** Null when our galaxy data does not have the system. */
  place: MapSystem | null;
  bookmarked: boolean;
  note: string;
}>;

/** One of the member's own fleet carriers, and what is said of it. */
export type Carrier = Readonly<{
  id: string;
  /** Its call sign, and whose it is where that is known. */
  name: string;
  /** The system it was last seen in; null while nobody knows. */
  system: string | null;
  /** Null when our galaxy data does not have that system. */
  place: MapSystem | null;
  /** "seen 2 hours ago". */
  seen: string | null;
  /** A jump that was asked for, in words. */
  jump: string | null;
}>;

/** What the member's journals say of one system. */
export type Been = Readonly<{
  id64: string;
  bodiesScanned: number;
  /** The game's own line said that every body had been found. */
  everyBody: boolean;
}> &
  Visits;

/** The systems that were asked about, and the ones the journals mention. */
export type BeenHere = Readonly<{
  asked: ReadonlySet<string>;
  been: ReadonlyMap<string, Been>;
  /** How many bodies our data has, by system. */
  onRecord: ReadonlyMap<string, number>;
}>;

/** The site's answer about the systems it was asked about. */
export function beenHereFrom(
  asked: readonly string[],
  answer: JournalSystemsHistory,
): BeenHere {
  return {
    asked: new Set(asked),
    been: new Map(
      answer.systems.map((one) => [
        one.system_id64,
        {
          id64: one.system_id64,
          visits: one.visits,
          firstVisit: one.first_visited_at,
          lastVisit: one.last_visited_at,
          each: eachOf(one.by_commander),
          bodiesScanned: one.bodies_scanned,
          everyBody: one.every_body_scanned,
        },
      ]),
    ),
    onRecord: new Map(Object.entries(answer.bodies_on_record)),
  };
}

export const COLONIES_GROUP = 'My colonies';
/** The site's own orange. */
export const COLONIES_COLOUR: Rgb = [255, 122, 20];
/** The ring round a colony: wide enough to see with its 15 ly around it. */
const RING_LY = 2;
const RING_POINTS = 32;
export const CARRIERS_GROUP = 'My carriers';
/** Violet: no star class has it. */
export const CARRIERS_COLOUR: Rgb = [201, 128, 255];
/** From its middle to a corner: outside a colony's ring, and outside the map's
 *  own mark for what it is centred on. */
const CORNER_LY = 5;
export const PLANNED_GROUP = 'Planned';
/** The site's own blue. */
export const PLANNED_COLOUR: Rgb = [61, 165, 255];
export const BOOKMARKS_GROUP = 'Bookmarks';
/** Pink: no star class has it, and no other layer. */
export const BOOKMARKS_COLOUR: Rgb = [255, 120, 184];
/** How many of them have a ribbon over them as well as a marker, the last
 *  changed first: the map draws the pictures over 32 systems at a time, and
 *  five are left for the numbers of "Where to buy", two for "Where I am". */
export const RIBBONS = 25;
export const BEEN_GROUPS = {
  notInJournals: 'Not in your journals',
  visited: 'Visited',
  everyBody: 'Every body scanned by you',
} as const;
/** The site's own yellow: what is left to do stands out. */
const NOT_IN_JOURNALS_COLOUR: Rgb = [233, 196, 106];

/** What the colonies' figures cannot say, for the page to say. */
export const COLONIES_LIMITS =
  'A build is counted here as it is in Haul. One you have not docked at for two weeks may be finished: tick it in Haul if it is not.';

const several = (value: number, one: string, more: string) =>
  `${figure(value)} ${value === 1 ? one : more}`;
const inARow = (parts: readonly (string | null)[]) =>
  parts.filter((part) => part).join(' · ');

export function day(stamp: string): string {
  return new Date(stamp).toLocaleDateString(LANGUAGE, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** The colonies' ring: a line of points round it, level with the galaxy. */
function ringRound({ name, x, y, z }: MapSystem): MapLine {
  return {
    name: `Your colony ${name}`,
    points: Array.from({ length: RING_POINTS + 1 }, (_, step) => {
      const turn = (step * 2 * Math.PI) / RING_POINTS;
      return [x + RING_LY * Math.cos(turn), y, z + RING_LY * Math.sin(turn)];
    }),
    color: COLONIES_COLOUR,
    width: 2,
    categories: [COLONIES_GROUP],
  };
}

/** The colonies whose place is known. The others are only listed. */
export function coloniesDrawing(colonies: readonly Colony[]): MapDrawing {
  const placed = colonies.flatMap(({ place }) => (place ? [place] : []));
  return {
    groups: [
      { name: COLONIES_GROUP, color: COLONIES_COLOUR, markerStyle: 'disc' },
    ],
    systems: placed.map((system) => ({ system, groups: [COLONIES_GROUP] })),
    lines: placed.map(ringRound),
  };
}

const unticked = (builds = 0) =>
  builds ? `${figure(builds)} unticked in Haul` : null;

/** Whether Haul lists a build there, counted or not. */
export const isInHaul = (colony: Colony): boolean =>
  colony.building + (colony.mayBeFinished ?? 0) + (colony.unticked ?? 0) > 0;

export function coloniesInWords(colonies: readonly Colony[]): string {
  const sum = (key: 'building' | 'left' | 'mayBeFinished' | 'unticked') =>
    colonies.reduce((total, one) => total + (one[key] ?? 0), 0);
  const mayBe = sum('mayBeFinished');
  return inARow([
    several(colonies.length, 'system', 'systems'),
    `${figure(sum('building'))} being built`,
    `${figure(sum('left'))} t still to deliver`,
    mayBe
      ? `${figure(mayBe)} not counted: not read for two weeks, ${mayBe === 1 ? 'it' : 'they'} may be finished`
      : null,
    unticked(sum('unticked')),
  ]);
}

/** A colony's line in the list, under its name. */
export function colonyNote(colony: Colony): string {
  return inARow([
    colony.whose ?? null,
    colony.claimedAt && `Claimed ${day(colony.claimedAt)}`,
    colony.building ? `${figure(colony.building)} being built` : null,
    colony.finished ? `${figure(colony.finished)} finished` : null,
    colony.building ? `${figure(colony.left)} t still to deliver` : null,
    colony.mayBeFinished
      ? `${figure(colony.mayBeFinished)} may be finished`
      : null,
    unticked(colony.unticked),
    colony.building || colony.finished || isInHaul(colony)
      ? null
      : 'no builds known yet',
  ]);
}

/** The square round a carrier's system, upright, so that it is never taken for
 *  a colony's ring, which lies level with the galaxy. */
function squareRound({ name, x, y, z }: MapSystem, carrier: string): MapLine {
  return {
    name: `Your carrier ${carrier} in ${name}`,
    points: [
      [x, y + CORNER_LY, z],
      [x + CORNER_LY, y, z],
      [x, y - CORNER_LY, z],
      [x - CORNER_LY, y, z],
      [x, y + CORNER_LY, z],
    ],
    color: CARRIERS_COLOUR,
    width: 2,
    categories: [CARRIERS_GROUP],
  };
}

/** The systems with a carrier in them, each once. */
export const carriersPlaces = (carriers: readonly Carrier[]): MapSystem[] => [
  ...new Map(
    carriers.flatMap(({ place }) => (place ? [[place.id64, place]] : [])),
  ).values(),
];

export function carriersDrawing(carriers: readonly Carrier[]): MapDrawing {
  return {
    groups: [
      { name: CARRIERS_GROUP, color: CARRIERS_COLOUR, markerStyle: 'disc' },
    ],
    systems: carriersPlaces(carriers).map((system) => ({
      system,
      groups: [CARRIERS_GROUP],
    })),
    lines: carriers.flatMap(({ place, name }) =>
      place ? [squareRound(place, name)] : [],
    ),
  };
}

/** What the list, or the card, says of the carriers in a system. */
export function carriersNote(
  carriers: readonly Carrier[],
  id64: string,
): string | null {
  const here = carriers.filter((one) => one.place?.id64 === id64);
  return here.length
    ? here.map((one) => inARow([one.name, one.seen, one.jump])).join('; ')
    : null;
}

export function plannedDrawing(planned: readonly PlannedSystem[]): MapDrawing {
  return {
    groups: [
      { name: PLANNED_GROUP, color: PLANNED_COLOUR, markerStyle: 'disc' },
    ],
    systems: planned.map(({ id64, name, x, y, z, star }) => ({
      system: { id64, name, x, y, z, star },
      groups: [PLANNED_GROUP],
    })),
  };
}

export const plannedNote = ({ builds }: PlannedSystem): string =>
  `${several(builds, 'build', 'builds')} planned`;

const ribbon = (): MapIcon => ({
  url: asset('/assets/map/bookmark.svg'),
  color: BOOKMARKS_COLOUR,
});

/** The bookmarks and notes whose place is known. A note alone has no ribbon. */
export function bookmarksDrawing(bookmarks: readonly Bookmark[]): MapDrawing {
  const withRibbon = new Set(
    bookmarks
      .filter((one) => one.bookmarked && one.place)
      .slice(0, RIBBONS)
      .map((one) => one.id64),
  );
  return {
    groups: [
      { name: BOOKMARKS_GROUP, color: BOOKMARKS_COLOUR, markerStyle: 'disc' },
    ],
    systems: bookmarks.flatMap(({ id64, place }) =>
      place
        ? [
            {
              system: place,
              groups: [BOOKMARKS_GROUP],
              ...(withRibbon.has(id64) ? { icons: [ribbon()] } : {}),
            },
          ]
        : [],
    ),
  };
}

type BeenState = keyof typeof BEEN_GROUPS;

/** Where a system stands, or null for one that was not asked about. */
function stateOf(here: BeenHere, id64: string): BeenState | null {
  if (!here.asked.has(id64)) return null;
  const been = here.been.get(id64);
  if (!been) return 'notInJournals';
  return been.everyBody ? 'everyBody' : 'visited';
}

/** The systems asked about, each in the group that says where it stands. */
export function beenDrawing(
  here: BeenHere,
  systems: readonly MapSystem[],
): MapDrawing {
  return {
    groups: [
      { name: BEEN_GROUPS.notInJournals, color: NOT_IN_JOURNALS_COLOUR },
      {
        name: BEEN_GROUPS.visited,
        color: JOURNEYS_COLOUR,
        markerStyle: 'disc',
      },
      {
        name: BEEN_GROUPS.everyBody,
        color: JOURNEY_LINE_COLOUR,
        markerStyle: 'disc',
      },
    ],
    systems: systems.flatMap((system) => {
      const state = stateOf(here, system.id64);
      return state ? [{ system, groups: [BEEN_GROUPS[state]] }] : [];
    }),
  };
}

/** How many of the systems asked about stand each way. */
export function beenInWords(here: BeenHere, showing: Showing | null): string {
  const been = [...here.been.values()];
  const every = been.filter((one) => one.everyBody).length;
  return inARow([
    `${figure(been.length - every)} visited`,
    `${figure(every)} with every body scanned`,
    `${figure(here.asked.size - been.length)} not in the journals you have uploaded`,
    showing?.stars.some((star) => !here.asked.has(star.id64))
      ? 'only the nearest stars are marked'
      : null,
  ]);
}

/**
 * The systems in range of the chosen one that the journals do not say were
 * scanned whole, nearest first, the chosen one at the top.
 */
export function stillToScan(
  here: BeenHere,
  showing: Showing | null,
): readonly MapSystem[] {
  if (!showing) return [];
  return [showing.chosen, ...showing.stars].filter((system) => {
    const state = stateOf(here, system.id64);
    return state === 'visited' || state === 'notInJournals';
  });
}

function onRecordInWords(here: BeenHere, id64: string): string | null {
  const bodies = here.onRecord.get(id64);
  if (bodies === undefined) return null;
  return bodies === 0
    ? 'no bodies on record'
    : `${several(bodies, 'body', 'bodies')} on record`;
}

/** The line under a system still to scan. */
export function stillToScanNote(
  here: BeenHere,
  showing: Showing | null,
  id64: string,
): string {
  const star = showing?.stars.find((one) => one.id64 === id64);
  const been = here.been.get(id64);
  return inARow([
    star ? `${star.distance.toFixed(2)} ly` : 'The chosen system',
    been
      ? `visited, ${figure(been.bodiesScanned)} scanned`
      : 'not in your journals',
    onRecordInWords(here, id64),
  ]);
}

/** What a system's card says of it. */
export function beenOnCard(
  here: BeenHere,
  id64: string,
  saysVisits: boolean,
): string | null {
  const state = stateOf(here, id64);
  if (!state) return null;
  const onRecord = onRecordInWords(here, id64);
  const been = here.been.get(id64);
  if (!been) return inARow(['Not in the journals you have uploaded', onRecord]);
  const scanned = been.everyBody
    ? 'Every body scanned by you'
    : inARow([
        `${several(been.bodiesScanned, 'body', 'bodies')} scanned by you`,
        onRecord,
      ]);
  return saysVisits ? `${visitsInWords(been, true)} ${scanned}` : scanned;
}

/** Find's tag, in full. */
export const beenTagInFull = (been: Been): string =>
  `${visitsInWords(been)} By your journals.`;

/** What "Where I've been" shows, in a sentence. */
export const BEEN_ABOUT = `The stars within ${RANGE_LY} ly of the chosen system, and Find's results, by what your journals say.`;
