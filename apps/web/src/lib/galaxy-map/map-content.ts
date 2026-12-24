/**
 * What each layer of the galaxy map draws, kept apart from the map itself so
 * it can be tested without a graphics card. The list of layers is
 * `./layers.ts`.
 *
 * What the map is for (owner, 13 Nov 2026): a chosen system is shown on the
 * map. The map flies to it and shows every real star within 15 ly of it, each
 * in the colour of its star class, with the 15 ly range drawn. 15 ly is the
 * distance a colony can be claimed from.
 *
 * Since the map has a tab of its own (22 Dec 2026) it also shows the page of
 * results Find had on screen.
 *
 * "My journeys" (owner, 14 Nov 2026) are the systems the signed-in player
 * has visited, from their imported journals, as one quiet group of markers.
 *
 * A star's colour is its star class, by the rule the rest of the site uses
 * (`$lib/spatial/stellar-presentation`), read directly so the two cannot
 * drift apart.
 */
import type { JournalCommanderVisits } from '$lib/api/client';
import { figure, LANGUAGE } from '$lib/words/figures';
import { stellarPresentation } from '$lib/spatial/stellar-presentation';

/** How far around the chosen system the real stars are shown: the claim distance. */
export const RANGE_LY = 15;
/** How far out the camera stops over a chosen system: its whole range in view. */
export const OPENING_DISTANCE_LY = 70;
/** The camera's angle above the galactic plane over a chosen system, in degrees. */
export const OPENING_PITCH_DEG = 35;
/** How many systems to ask the site for in the box around a chosen system. */
export const STARS_ASKED_FOR = 10_000;
/** The most visited systems asked for at once: the API's own limit. */
export const JOURNEYS_ASKED_FOR = 20_000;
/** The group a system of Find's results belongs to on the map. */
export const RESULTS_GROUP = "Find's results";
/** Green: no star class has it. The markers are discs too, not glows. */
export const RESULTS_COLOUR: Rgb = [92, 224, 138];
/** The group a visited system belongs to on the map. */
export const JOURNEYS_GROUP = 'My journeys';
/** A quiet blue-grey: on the map, strong colour is for star classes. */
export const JOURNEYS_COLOUR: Rgb = [150, 172, 204];
/** The colour of the 15 ly ball around the chosen system. */
export const RANGE_COLOUR: Rgb = [255, 170, 80];
/**
 * How far from the point the map looks at a visited system's marker is still
 * drawn. From further out the markers of a route run into one thick stroke,
 * so there the routes are thin lines (`journeyLines`) and the markers are
 * left to the patch of the map being looked at.
 */
export const JOURNEY_MARKERS_WITHIN_LY = 1_000;
/** The colour and width of the line along a route the player travelled. */
export const JOURNEY_LINE_COLOUR: Rgb = [90, 225, 255];
export const JOURNEY_LINE_WIDTH_PX = 2;
/**
 * Only a trip that goes at least this far gets a line, and the points of
 * its line are at least this far apart. Travel that stays inside this
 * distance, as around home, makes no line: its markers show it. Without
 * this the lines around home are a scribble.
 */
export const JOURNEY_LINE_STEP_LY = 1_000;
const STEP_IN_WORDS = `${figure(JOURNEY_LINE_STEP_LY)} ly`;
/**
 * The group the lines belong to in the map's panel. Its name says what is
 * drawn, so nobody takes the lines for the whole of their travel.
 */
export const JOURNEY_LINES_GROUP = `My trips over ${STEP_IN_WORDS}`;
/** What the page says of the visited systems and of the lines. */
export const JOURNEYS_WORDS = `Systems you have visited, from your imported journals. Only you see these. Their markers show within ${figure(JOURNEY_MARKERS_WITHIN_LY)} ly of where the map is centred.`;
/** The same, short, for the page's line about the journeys. */
export const JOURNEY_LINES_IN_SHORT = `lines are trips over ${STEP_IN_WORDS}`;
export const JOURNEY_LINES_WORDS = `Your trips of over ${STEP_IN_WORDS}, from your imported journals: the systems you visited, joined in the order you first reached them. Shorter travel has no line, only its markers. Only you see these.`;
/** Added to them where more than one commander has travelled. */
export const EACH_COMMANDERS_LINES =
  'Each of your commanders has lines of their own.';
/**
 * The furthest one jump goes: a fleet carrier's. Two systems first reached
 * one after the other but further apart than this were not one journey, so
 * no line joins them.
 */
export const LONGEST_JUMP_LY = 500;

export type Rgb = readonly [number, number, number];

/** A system as the map needs it. `star` is its class as our data names it. */
export type MapSystem = Readonly<{
  id64: string;
  name: string;
  x: number;
  y: number;
  z: number;
  star: string | null;
}>;

export type StarInRange = MapSystem & Readonly<{ distance: number }>;

/** One "show on map": the chosen system and the real stars in range of it. */
export type Showing = Readonly<{
  chosen: MapSystem;
  /** Nearest first. Empty until the site has answered. */
  stars: readonly StarInRange[];
  starsState: 'loading' | 'ready' | 'failed';
  /** The site held more systems in the box than it returns at once. */
  starsCutShort: boolean;
}>;

/** How often somebody was in a system, and when. */
export type Visits = Readonly<{
  visits: number;
  firstVisit: string | null;
  lastVisit: string | null;
  /** The same of each commander who was there, for a player with more than one.
   * No name: from before the journals were kept by commander. */
  each?: readonly CommandersVisits[];
}>;
export type CommandersVisits = Omit<Visits, 'each'> &
  Readonly<{ name: string | null }>;

/** One system the player has visited. */
export type Journey = Readonly<{
  id64: string;
  name: string;
  x: number;
  y: number;
  z: number;
  /**
   * When each of the player's commanders first reached it, where more than
   * one has travelled. Not given, or empty, where one commander flew it all.
   */
  firstOf?: readonly Readonly<{
    commander: number;
    name: string | null;
    at: string;
  }>[];
}> &
  Visits;

export type MapGroup = Readonly<{
  name: string;
  color: Rgb;
  description?: string;
  markerStyle?: 'glow' | 'disc';
  /** How far from the point the map looks at its markers are drawn, in ly. */
  maxDrawRange?: number;
}>;

/** A picture that stands over a system: one of the map's own by its name, or
 *  ours, with the colour of the arrow under it. */
export type MapIcon = string | Readonly<{ url: string; color: Rgb }>;
/** How many the map stacks over one system. It refuses a system with more. */
export const MOST_ICONS = 4;

export type MapRecord = Readonly<{
  name: string;
  id64: string;
  coords: Readonly<{ x: number; y: number; z: number }>;
  categories: readonly string[];
  primaryStar?: string;
  /** Lowest first. */
  icons?: readonly MapIcon[];
}>;

export type MapSphere = Readonly<{
  name: string;
  position: readonly [number, number, number];
  radius: number;
  color: Rgb;
  opacity: number;
}>;

export type MapLine = Readonly<{
  name: string;
  points: readonly (readonly [number, number, number])[];
  color: Rgb;
  /** In CSS pixels. */
  width: number;
  /** The groups it belongs to: it can be switched off with them. */
  categories: readonly string[];
}>;

export type MapContent = Readonly<{
  groups: readonly MapGroup[];
  records: readonly MapRecord[];
  spheres: readonly MapSphere[];
  lines: readonly MapLine[];
}>;

/** What one layer puts on the map. */
export type MapDrawing = Readonly<{
  groups: readonly MapGroup[];
  /** Its systems, each with the layer's groups it belongs to. */
  systems: readonly Readonly<{
    system: MapSystem;
    groups: readonly string[];
    /** Lowest first. */
    icons?: readonly MapIcon[];
  }>[];
  spheres?: readonly MapSphere[];
  lines?: readonly MapLine[];
}>;

/**
 * The group and colour of a star, from its class as Find names it ("M (Red
 * dwarf) Star") or as the galaxy data does ("M3"). A black hole's own colour
 * is black, so it takes the colour of its ring.
 */
export function starGroup(star: string | null | undefined): MapGroup {
  const look = stellarPresentation({ type: star });
  const rgb = look.darkCore ? look.haloRgb : look.coreRgb;
  return {
    name: look.label,
    color: [
      Math.round(rgb[0] * 255),
      Math.round(rgb[1] * 255),
      Math.round(rgb[2] * 255),
    ],
  };
}

/** The star groups among some systems, the commonest first, each once. */
export function starGroups(
  systems: readonly Pick<MapSystem, 'star'>[],
): MapGroup[] {
  const groups = new Map<string, MapGroup & { count: number }>();
  for (const system of systems) {
    const group = starGroup(system.star);
    const held = groups.get(group.name) ?? { ...group, count: 0 };
    held.count += 1;
    groups.set(group.name, held);
  }
  return [...groups.values()]
    .sort(
      (one, other) =>
        other.count - one.count || one.name.localeCompare(other.name),
    )
    .map(({ name, color }) => ({ name, color }));
}

/**
 * The box of space to ask the site for (`GET /api/map/systems`): the range
 * around a point, widened to whole light years, which is how the site files
 * its answers.
 */
export function boxAround(
  centre: Readonly<{ x: number; y: number; z: number }>,
  rangeLy = RANGE_LY,
) {
  return {
    minX: Math.floor(centre.x - rangeLy),
    maxX: Math.ceil(centre.x + rangeLy),
    minY: Math.floor(centre.y - rangeLy),
    maxY: Math.ceil(centre.y + rangeLy),
    minZ: Math.floor(centre.z - rangeLy),
    maxZ: Math.ceil(centre.z + rangeLy),
    limit: STARS_ASKED_FOR,
  };
}

/** A system of the site's answer for a box, as the answer names its fields. */
export type BoxSystem = Readonly<{
  id64: string;
  name: string;
  x: number;
  y: number;
  z: number;
  mainStarClass?: string | null;
}>;

/**
 * The real stars in range of a chosen system, nearest first, from the site's
 * answer for the box around it. The box has corners the ball does not, so
 * each star is measured. The chosen system itself is left out.
 */
export function starsInRange(
  box: readonly BoxSystem[],
  chosen: Pick<MapSystem, 'id64' | 'x' | 'y' | 'z'>,
  rangeLy = RANGE_LY,
): StarInRange[] {
  const stars: StarInRange[] = [];
  for (const found of box) {
    if (!found?.id64 || !found.name) continue;
    if (![found.x, found.y, found.z].every(Number.isFinite)) continue;
    const id64 = String(found.id64);
    if (id64 === chosen.id64) continue;
    const distance = Math.hypot(
      found.x - chosen.x,
      found.y - chosen.y,
      found.z - chosen.z,
    );
    if (distance > rangeLy) continue;
    stars.push({
      id64,
      name: String(found.name),
      x: found.x,
      y: found.y,
      z: found.z,
      star: found.mainStarClass ?? null,
      distance,
    });
  }
  return stars.sort(
    (one, other) =>
      one.distance - other.distance || one.name.localeCompare(other.name),
  );
}

/** The chosen system's own star class in the site's answer for its box, if it is there. */
export function starClassInBox(
  box: readonly BoxSystem[],
  id64: string,
): string | null {
  return (
    box.find((system) => String(system.id64) === id64)?.mainStarClass ?? null
  );
}

/** Sol's id. Our data stores an unknown position as 0, 0, 0, which is Sol's. */
const SOL_ID64 = '10477373803';

/**
 * A system chosen in Find, as the map needs it, or null where its position
 * is not known: a system with no position cannot be shown, and must never be
 * drawn on top of Sol.
 */
export function chosenFromFind(
  system:
    | Readonly<{
        id64: string;
        name?: string | null;
        coords?: Readonly<{
          x?: number | null;
          y?: number | null;
          z?: number | null;
        }> | null;
        main_star_type?: string | null;
      }>
    | null
    | undefined,
): MapSystem | null {
  const coords = system?.coords;
  if (!system || !coords) return null;
  const { x, y, z } = coords;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof z !== 'number' ||
    ![x, y, z].every(Number.isFinite)
  )
    return null;
  if (x === 0 && y === 0 && z === 0 && system.id64 !== SOL_ID64) return null;
  return {
    id64: system.id64,
    name: system.name?.trim() || `System ${system.id64}`,
    x,
    y,
    z,
    star: system.main_star_type ?? null,
  };
}

/** The claim range of the chosen system, as a ball for the map to draw. */
export function rangeSphere(chosen: MapSystem): MapSphere {
  return {
    name: `${RANGE_LY} ly around ${chosen.name}`,
    position: [chosen.x, chosen.y, chosen.z],
    radius: RANGE_LY,
    color: RANGE_COLOUR,
    // Fainter than the map's usual 0.18, so the stars inside keep their colours.
    opacity: 0.1,
  };
}

function record(
  system: MapSystem,
  groups: readonly string[],
  icons: readonly MapIcon[],
): MapRecord {
  const made: MapRecord = {
    name: system.name,
    id64: system.id64,
    coords: { x: system.x, y: system.y, z: system.z },
    categories: groups,
    ...(icons.length ? { icons: icons.slice(0, MOST_ICONS) } : {}),
  };
  return system.star ? { ...made, primaryStar: system.star } : made;
}

const routesOf = new WeakMap<readonly Journey[], readonly MapLine[]>();

/**
 * The routes the player travelled, as lines for the map: the visited systems
 * joined in the order they were first reached.
 *
 * Our data holds each visited system and when it was first reached, not
 * each jump. So a line is only drawn where that order can be a journey: it
 * ends where the next system first reached is further than any jump goes,
 * and starts again there. Its points are visited systems at least
 * `JOURNEY_LINE_STEP_LY` apart, so wandering around one place adds nothing
 * to it, and a place never left makes no line.
 *
 * Two commanders can fly at the same time, in two places. Each one's systems
 * are joined by themselves: together, one trip would break off wherever the
 * other commander reached something, or run across to where they were.
 */
export function journeyLines(journeys: readonly Journey[]): readonly MapLine[] {
  const known = routesOf.get(journeys);
  if (known) return known;
  const travels = new Map<
    number,
    { name: string | null; reached: Reached[] }
  >();
  const add = (
    commander: number,
    name: string | null,
    journey: Journey,
    at: string | null,
  ) => {
    const travel = travels.get(commander) ?? { name, reached: [] };
    travels.set(commander, travel);
    travel.reached.push({ journey, at: at ? Date.parse(at) : Number.NaN });
  };
  for (const journey of journeys)
    if (journey.firstOf?.length)
      for (const { commander, name, at } of journey.firstOf)
        add(commander, name, journey, at);
    else add(ONE_COMMANDER, null, journey, journey.firstVisit);
  const lines = [...travels]
    .sort(([one], [other]) => one - other)
    .flatMap(([, { name, reached }]) => linesOf(reached, name));
  routesOf.set(journeys, lines);
  return lines;
}

/** One system of one commander's travel, and when they first reached it. */
type Reached = Readonly<{ journey: Journey; at: number }>;
/** Where the answer names nobody, all of it is one commander's. */
const ONE_COMMANDER = -1;

/** The lines of one commander's travel. `name` is null where it is the only one. */
function linesOf(reached: readonly Reached[], name: string | null): MapLine[] {
  const whose = name ? `${name}: route` : 'Your route';
  const dated = reached
    .filter(({ at }) => Number.isFinite(at))
    .sort(
      (one, other) =>
        one.at - other.at || one.journey.id64.localeCompare(other.journey.id64),
    );
  const apart = (one: Journey, other: Journey) =>
    Math.hypot(one.x - other.x, one.y - other.y, one.z - other.z);
  const lines: MapLine[] = [];
  let route: Journey[] = [];
  let last: Journey | null = null;
  const finish = () => {
    // A route ends at the last system reached on it.
    if (last && route.length >= 2 && route.at(-1) !== last) route.push(last);
    if (route.length >= 2)
      lines.push({
        name: `${whose} from ${route[0].name} to ${route.at(-1)!.name}`,
        points: route.map(({ x, y, z }) => [x, y, z] as const),
        color: JOURNEY_LINE_COLOUR,
        width: JOURNEY_LINE_WIDTH_PX,
        categories: [JOURNEY_LINES_GROUP],
      });
    route = [];
  };
  for (const { journey } of dated) {
    if (last && apart(last, journey) > LONGEST_JUMP_LY) finish();
    if (route.length === 0) route = [journey];
    else if (apart(route.at(-1)!, journey) >= JOURNEY_LINE_STEP_LY)
      route.push(journey);
    last = journey;
  }
  finish();
  return lines;
}

/** The page of results Find had on screen, as one group of markers. */
export function resultsDrawing(systems: readonly MapSystem[]): MapDrawing {
  return {
    groups: [
      { name: RESULTS_GROUP, color: RESULTS_COLOUR, markerStyle: 'disc' },
    ],
    systems: systems.map((system) => ({ system, groups: [RESULTS_GROUP] })),
  };
}

/** The chosen system by itself: it is on the map whatever is switched off. */
export function chosenDrawing({ chosen }: Showing): MapDrawing {
  const own = starGroup(chosen.star);
  return { groups: [own], systems: [{ system: chosen, groups: [own.name] }] };
}

/**
 * The chosen system, the real stars in range of it, each in its own star's
 * group, and the range. The chosen system's own star class comes first, then
 * the other classes, the commonest first.
 */
export function starsDrawing(showing: Showing): MapDrawing {
  const shown = [showing.chosen, ...showing.stars];
  const own = starGroup(showing.chosen.star);
  return {
    groups: [
      own,
      ...starGroups(shown).filter((group) => group.name !== own.name),
    ],
    systems: shown.map((system) => ({
      system,
      groups: [starGroup(system.star).name],
    })),
    spheres: [rangeSphere(showing.chosen)],
  };
}

/** The systems the player has visited, and the lines of their long trips. */
export function journeysDrawing(journeys: readonly Journey[]): MapDrawing {
  const several =
    new Set(
      journeys.flatMap(({ firstOf = [] }) =>
        firstOf.map(({ commander }) => commander),
      ),
    ).size > 1;
  return {
    groups: [
      {
        name: JOURNEYS_GROUP,
        color: JOURNEYS_COLOUR,
        description: JOURNEYS_WORDS,
        markerStyle: 'disc',
        maxDrawRange: JOURNEY_MARKERS_WITHIN_LY,
      },
      // The lines' own group, named for what they are. It holds no system.
      {
        name: JOURNEY_LINES_GROUP,
        color: JOURNEY_LINE_COLOUR,
        description: several
          ? `${JOURNEY_LINES_WORDS} ${EACH_COMMANDERS_LINES}`
          : JOURNEY_LINES_WORDS,
      },
    ],
    systems: journeys.map(({ id64, name, x, y, z }) => ({
      system: { id64, name, x, y, z, star: null },
      groups: [JOURNEYS_GROUP],
    })),
    lines: journeyLines(journeys),
  };
}

/**
 * Everything the map is handed, from the layers that are on. A system that
 * more than one layer holds is one marker in all their groups. The map
 * colours a marker by the first group it names, so the layer that comes first
 * here gives it its colour.
 */
export function mapContent(drawings: readonly MapDrawing[]): MapContent {
  const groups = new Map<string, MapGroup>();
  const systems = new Map<
    string,
    { system: MapSystem; groups: string[]; icons: MapIcon[] }
  >();
  for (const drawing of drawings) {
    for (const group of drawing.groups)
      if (!groups.has(group.name)) groups.set(group.name, group);
    for (const { system, groups: names, icons = [] } of drawing.systems) {
      const held = systems.get(system.id64);
      if (!held) {
        systems.set(system.id64, {
          system,
          groups: [...names],
          icons: [...icons],
        });
        continue;
      }
      held.icons.push(...icons);
      // Another layer may know the star's class where the first did not.
      if (!held.system.star && system.star)
        held.system = { ...held.system, star: system.star };
      for (const name of names)
        if (!held.groups.includes(name)) held.groups.push(name);
    }
  }
  return {
    groups: [...groups.values()],
    records: [...systems.values()].map((one) =>
      record(one.system, one.groups, one.icons),
    ),
    spheres: drawings.flatMap((drawing) => drawing.spheres ?? []),
    lines: drawings.flatMap((drawing) => drawing.lines ?? []),
  };
}

const same = (one: unknown, other: unknown) =>
  JSON.stringify(one) === JSON.stringify(other);

/**
 * What to add to the map to turn what is drawn into `next`, when nothing has
 * to come off it: the groups that are new, the systems that are new or
 * changed (the map replaces a system it already holds), and whether the
 * shaded balls or the lines differ. Null when a system or a group has gone or
 * a group is drawn another way: for those the map can only be emptied whole
 * and filled again.
 */
export function whatToAdd(
  drawn: MapContent,
  next: MapContent,
): { groups: MapGroup[]; records: MapRecord[]; shapes: boolean } | null {
  const wanted = new Map(next.groups.map((group) => [group.name, group]));
  if (drawn.groups.some((group) => !same(group, wanted.get(group.name))))
    return null;
  const held = new Set(drawn.groups.map((group) => group.name));
  const before = new Map(
    drawn.records.map((record) => [record.id64, JSON.stringify(record)]),
  );
  const after = new Set(next.records.map((record) => record.id64));
  for (const id64 of before.keys()) if (!after.has(id64)) return null;
  return {
    groups: next.groups.filter((group) => !held.has(group.name)),
    records: next.records.filter(
      (record) => before.get(record.id64) !== JSON.stringify(record),
    ),
    shapes:
      !same(drawn.spheres, next.spheres) || !same(drawn.lines, next.lines),
  };
}

function day(stamp: string | null): string | null {
  if (!stamp) return null;
  const when = new Date(stamp);
  return Number.isNaN(when.getTime())
    ? null
    : when.toLocaleDateString(LANGUAGE, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
}

/** Of each commander, as the site says it. An API from before 25 December 2026 does
 * not, and none is said where the member has one. */
export const eachOf = (
  by: readonly JournalCommanderVisits[] | undefined,
): CommandersVisits[] =>
  (by ?? []).map((one) => ({
    name: one.name,
    visits: one.visits,
    firstVisit: one.first_visited_at,
    lastVisit: one.last_visited_at,
  }));

const timesInWords = (visits: number): string =>
  visits === 1 ? 'once' : `${figure(visits)} times`;

/** Those whose name is not known, together, and the one who was there last first. */
function byName(each: readonly CommandersVisits[]): CommandersVisits[] {
  const nameless = each.filter(({ name }) => name === null);
  const days = nameless
    .flatMap(({ firstVisit, lastVisit }) => [firstVisit, lastVisit])
    .filter((stamp) => stamp !== null)
    .toSorted();
  return [
    ...each.filter(({ name }) => name !== null),
    ...(nameless.length
      ? [
          {
            name: null,
            visits: nameless.reduce((sum, { visits }) => sum + visits, 0),
            firstVisit: days[0] ?? null,
            lastVisit: days.at(-1) ?? null,
          },
        ]
      : []),
  ].toSorted((one, other) =>
    (other.lastVisit ?? '').localeCompare(one.lastVisit ?? ''),
  );
}

/** "Test Commander One has been here 3 times, last on 4 Dec 2026. Test Commander
 * Two once, on 1 Feb 2026."; short: "Test Commander One: 3 times, last 4 Dec 2026." */
function eachInWords(
  each: readonly CommandersVisits[],
  short: boolean,
): string {
  return byName(each)
    .map(({ name, visits, firstVisit, lastVisit }, at) => {
      const last = day(lastVisit ?? firstVisit);
      const again = last !== null && day(firstVisit) !== last;
      const times = timesInWords(visits);
      if (short)
        return `${name ?? 'One of your commanders'}: ${times}${last ? `, ${again ? 'last ' : ''}${last}` : ''}.`;
      const when = last ? `, ${again ? 'last ' : ''}on ${last}` : '';
      return `${name ?? 'One of your commanders'}${at === 0 ? ' has been here' : ''} ${times}${when}${name === null ? ': the journals do not say which' : ''}.`;
    })
    .join(' ');
}

/** "You have been here 3 times, first on 2 Jan 2026, last on 4 Mar 2026."; for a
 * player with more than one commander, each by name. `short`: for a small place. */
export function visitsInWords(journey: Visits, short = false): string {
  if (journey.each?.some(({ name }) => name !== null))
    return eachInWords(journey.each, short);
  const times = timesInWords(journey.visits);
  const first = day(journey.firstVisit);
  const last = day(journey.lastVisit);
  if (first && last && first !== last)
    return `You have been here ${times}, first on ${first}, last on ${last}.`;
  const when = first ?? last;
  return `You have been here ${times}${when ? `, on ${when}` : ''}.`;
}

/** What the page says in words about the showing, for every reader. */
export function showingInWords(showing: Showing | null): string {
  if (!showing) return 'Choose a system to see the real stars around it.';
  const { chosen, stars } = showing;
  if (showing.starsState === 'loading')
    return `Flying to ${chosen.name}. Looking for the real stars within ${RANGE_LY} ly of it…`;
  if (showing.starsState === 'failed')
    return `${chosen.name} is on the map. The stars within ${RANGE_LY} ly of it did not load.`;
  const count = figure(stars.length);
  if (showing.starsCutShort)
    return `${chosen.name} and ${count} of the real stars within ${RANGE_LY} ly of it: more than the site returns at once.`;
  return stars.length === 1
    ? `${chosen.name} and the 1 real star within ${RANGE_LY} ly of it.`
    : `${chosen.name} and the ${count} real stars within ${RANGE_LY} ly of it.`;
}
