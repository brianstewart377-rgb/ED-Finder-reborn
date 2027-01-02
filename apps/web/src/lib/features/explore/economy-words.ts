/**
 * Find by economy, in words: what a result's card and its "Why here?" say.
 *
 * Pure: every sentence is made here from the API's answer, so that the
 * components only lay the words out, and so that the words can be tested
 * without a page. No game number is worked out here: they are the API's (the
 * planner's own code), and are only written down. The one sum of the page's
 * own is an average, the ground slots of a system over its landable bodies;
 * the people a port holds are Plan's figures (population-figures.ts).
 *
 * `tests/test_find_card.py` holds this file to the API: every kind of body,
 * every bonus and penalty of the rulebook and every facility a card can name
 * has words here.
 */
import { facilityWords as namesOf } from '$lib/words/facilities';
import { figure, peopleWords } from '$lib/words/figures';
import { oldScanWords } from '$lib/words/landing';
import type {
  EconomyCardBody,
  EconomyCardItem,
  EconomyCardNumbers,
  EconomyCardOtherEconomy,
  EconomyCardPick,
  EconomyCardRoom,
  EconomyCardWay,
  EconomyFindContext,
  EconomyLevel,
  EconomyRule,
  EconomySystem,
} from '$lib/api/client';
import { ratingEconomyLabel } from '$lib/components/system-detail-format';
import {
  asTheGameShows,
  economyPercent,
} from '$lib/features/plan/economy-presentation';
import { shortBodyName } from '$lib/features/plan/locations';
import {
  BIG_PORTS_IN_ORBIT,
  BODY_TIMES,
  PEOPLE_BODIES,
  PORTS,
} from '$lib/features/plan/population-figures';
import { bodiesKnownText } from './bodies-known';
import { ECONOMY_SEARCH_RADIUS_CAP_LY } from './economy-state';

export const economyLabel = ratingEconomyLabel;

/** "High Tech + Tourism". */
export const economiesLabel = (economies: readonly string[]): string =>
  economies.map(economyLabel).join(' + ');

/** "a, b or c". */
export function inWords(items: readonly string[], last = 'or'): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${last} ${items[items.length - 1]}`;
}

/** A sentence of words that stand in the middle of one: "Not known …". */
export const sentence = (words: string): string =>
  `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;

/** How far an economy goes, as Plan and the game show it: never above 999%. */
export const upToWords = (strength: number): string =>
  economyPercent(asTheGameShows(strength));

/** A bonus or a penalty: "+40%", "−40%". It is added, not multiplied by. */
export const signedPercent = (delta: number): string =>
  `${delta < 0 ? '−' : '+'}${economyPercent(Math.abs(delta))}`;

// -- bodies ---------------------------------------------------------------------------

/** Each kind of body the planner tells apart, as a player would say it. */
export const BODY_KIND_WORDS: Readonly<
  Record<EconomyCardBody['kind'], string>
> = {
  black_hole: 'black hole',
  neutron_star: 'neutron star',
  white_dwarf: 'white dwarf',
  brown_dwarf: 'brown dwarf',
  other_star: 'star',
  earth_like_world: 'Earth-like world',
  water_world: 'water world',
  ammonia_world: 'ammonia world',
  gas_giant: 'gas giant',
  water_giant: 'water giant',
  high_metal_content_world: 'high metal content world',
  metal_rich_body: 'metal-rich body',
  rocky_ice_body: 'rocky ice body',
  rocky_body: 'rocky body',
  icy_body: 'icy body',
};

const STAR_KINDS: ReadonlySet<string> = new Set([
  'black_hole',
  'neutron_star',
  'white_dwarf',
  'brown_dwarf',
  'other_star',
]);

/** A giant has no ground: nothing about landing is unknown there. */
export const isGiant = (body: Pick<EconomyCardBody, 'kind'>): boolean =>
  body.kind === 'gas_giant' || body.kind === 'water_giant';

export const isStar = (body: Pick<EconomyCardBody, 'kind'>): boolean =>
  STAR_KINDS.has(body.kind);

/** What a body is: the game's own class where it is on record. */
export const bodyKindWords = (
  body: Pick<EconomyCardBody, 'kind' | 'body_class'>,
): string => body.body_class ?? BODY_KIND_WORDS[body.kind] ?? body.kind;

/** "6 ground builds", "1 ground build", "7 or more ground builds". */
const groundBuilds = (count: number, orMore: boolean): string =>
  `${figure(count)}${orMore ? ' or more' : ''} ground ${count === 1 && !orMore ? 'build' : 'builds'}`;

/**
 * "Sol 3 has room for 5 ground builds: our guess, count
 * them in the game", or why there are none to
 * count. The body is always named: a number of slots alone was read as the
 * whole system's, and the system's as one body's.
 */
export function groundSlotsWords(
  body: Pick<
    EconomyCardBody,
    'name' | 'kind' | 'is_landable' | 'ground_slots' | 'ground_slots_at_limit'
  >,
): string {
  const { name } = body;
  if (body.is_landable !== true) {
    if (isStar(body) || isGiant(body) || body.is_landable === false)
      return `${name} has nothing to land on`;
    return `not known whether ${name} can be landed on`;
  }
  if (body.ground_slots == null)
    return `not known how much room for ground builds ${name} has: count it in the game`;
  return `${name} has room for ${groundBuilds(body.ground_slots, body.ground_slots_at_limit)}: our guess, count them in the game`;
}

/** "1,234 ls from the main star"; nothing where it is not on record. */
export function arrivalWords(
  body: Pick<EconomyCardBody, 'distance_from_arrival_ls' | 'is_main_star'>,
): string | null {
  if (body.is_main_star === true) return "the system's main star";
  const distance = body.distance_from_arrival_ls;
  if (typeof distance !== 'number' || !Number.isFinite(distance)) return null;
  if (distance < 0.5) return 'at the main star';
  return `${figure(Math.round(distance))} ls from the main star`;
}

// -- the numbers ------------------------------------------------------------------------

/**
 * The rulebook's bonuses and penalties (RB-0018), each as the thing that
 * has to be true of the body or its system.
 */
export const CONDITION_WORDS: Readonly<Record<string, string>> = {
  on_or_orbiting_body_with_organics: 'biological signals on the body',
  on_or_orbiting_body_with_geologicals: 'geological signals on the body',
  on_or_orbiting_body_with_volcanism: 'volcanism on the body',
  on_or_orbiting_icy_body: 'an icy body',
  on_or_orbiting_rocky_ice_body: 'a rocky ice body',
  on_or_orbiting_terraformable_body: 'a terraformable body',
  on_or_orbiting_planet_tidally_locked_to_star:
    'a planet tidally locked to its star',
  orbiting_ammonia_world: 'orbiting an ammonia world',
  orbiting_earth_like_world: 'orbiting an Earth-like world',
  orbiting_water_world: 'orbiting a water world',
  system_low_or_depleted_resources: 'low or depleted reserves in the system',
  system_major_or_pristine_resources:
    'major or pristine reserves in the system',
  system_with_black_hole: 'a black hole in the system',
  system_with_neutron_star: 'a neutron star in the system',
  system_with_white_dwarf: 'a white dwarf in the system',
};

export const conditionWords = (condition: string): string =>
  CONDITION_WORDS[condition] ?? condition.replaceAll('_', ' ');

/** "+40% for a white dwarf in the system". */
export function modifierWords(
  modifier: Pick<EconomyCardItem['modifiers'][number], 'condition' | 'delta'>,
): string {
  return `${signedPercent(modifier.delta)} for ${conditionWords(modifier.condition)}`;
}

/**
 * How a number is made up: "80% for the build itself, +40% for major or pristine
 * reserves in the system (p. 56)". `base` says what the first part is.
 * Where the sum fell below the least a link can be, it says so.
 */
export function itemSum(item: EconomyCardItem, base: string): string {
  const parts = [
    `${economyPercent(item.base)} ${base}`,
    ...item.modifiers.map(modifierWords),
  ];
  const sum = parts.join(', ');
  return item.floored
    ? // A link stops at 10%, a port's own Agriculture at 100% (RB-0019, RB-0028).
      `${sum}; raised to ${economyPercent(item.value)}, the least ${item.value < 1 ? 'a build can add' : 'a port starts with'}`
    : sum;
}

/** What the first part of each kind of number is. */
export const BASE_WORDS = {
  way: 'for the build itself',
  port: 'from the body',
} as const;

/** Where a facility goes to add to the port. */
export const WAY_WORDS: Readonly<Record<EconomyCardWay['where'], string>> = {
  orbital: 'In orbit',
  surface: 'On the ground',
  nested: 'A small port nested in orbit beside the main one',
};

/** The facilities of a way, each named once: "Refinery hub". */
export const facilityWords = (ids: readonly string[]): string =>
  inWords(namesOf(ids));

/** "5 × 120%": the ground slots an economy is given and what each adds. */
export function groundSum(numbers: EconomyCardNumbers): string | null {
  if (numbers.ground_adds == null || numbers.ground_slots_used <= 0)
    return null;
  return `${numbers.ground_slots_used} × ${economyPercent(numbers.ground_adds)}`;
}

/**
 * Reserves not on record: the numbers count them as the best, and this gives
 * them with the worst beside that. Nothing where reserves are known, or do not
 * bear on the economy.
 */
export function reserveRangeWords(numbers: EconomyCardNumbers): string | null {
  const range = numbers.if_reserve;
  if (!range) return null;
  return (
    `with the worst reserves each facility adds ${economyPercent(range.low.each_facility_adds)} ` +
    `(up to ${upToWords(range.low.ground_part)}); with the best, ` +
    `${economyPercent(range.high.each_facility_adds)} (up to ${upToWords(range.high.ground_part)})`
  );
}

// -- the port's other economies -----------------------------------------------------------

/**
 * The guide's table of third economies (p. 72): green and yellow in its own
 * words. What it calls "incompatible" is said more softly: at real ports (docs/
 * development/what-ports-sell.md) the two strongest economies had their goods
 * on sale beside any third, and only the third's own were in doubt.
 */
export const COLOUR_WORDS: Readonly<
  Record<
    NonNullable<EconomyCardOtherEconomy['marks'][number]['colour']>,
    string
  >
> = {
  green: 'highly compatible with',
  yellow: 'compatible with',
  orange: 'a little at odds with',
  red: 'at odds with',
};

const COLOUR_ORDER = ['green', 'yellow', 'orange', 'red'] as const;
export type CompatibilityColour = (typeof COLOUR_ORDER)[number];

/** The mark that matters most for one economy: its worst colour, if any. */
export function worstColour(
  other: Pick<EconomyCardOtherEconomy, 'marks'>,
): CompatibilityColour | null {
  let worst = -1;
  for (const mark of other.marks)
    if (mark.colour) worst = Math.max(worst, COLOUR_ORDER.indexOf(mark.colour));
  return worst < 0 ? null : COLOUR_ORDER[worst];
}

/** "at odds with Refinery and Extraction". */
export function marksWords(
  other: Pick<EconomyCardOtherEconomy, 'marks'>,
): string {
  const parts: string[] = [];
  for (const colour of [...COLOUR_ORDER].reverse()) {
    const against = other.marks
      .filter((mark) => mark.colour === colour)
      .map((mark) => economyLabel(mark.against));
    if (against.length)
      parts.push(`${COLOUR_WORDS[colour]} ${inWords(against, 'and')}`);
  }
  return parts.join('; ');
}

/** The same, short, for a card's one line. */
const COLOUR_BRIEF: Readonly<Record<CompatibilityColour, string>> = {
  green: 'highly compatible',
  yellow: 'compatible',
  orange: 'its goods not sure',
  red: 'its goods not sure',
};

/**
 * Where another economy would sit at the port, and what that means: the
 * rest of a sentence that starts "It ".
 */
export function placeWords(other: EconomyCardOtherEconomy): string {
  if (other.place === 'second') return 'would sit second, which does no harm';
  const marks = marksWords(other);
  if (other.place === 'second_or_lower')
    return (
      'is level with at least one other economy there: one of them would sit second, which does no harm' +
      (marks
        ? `; lower than second, its own goods are not sure, and the guide's table has it ${marks}`
        : '')
    );
  return `would sit third or lower, where its own goods are not sure${marks ? `; the guide's table has it ${marks}` : ''}`;
}

/** Where another economy would sit among a port's economies, in brief. */
export const PLACE_WORDS: Readonly<
  Record<EconomyCardOtherEconomy['place'], string>
> = {
  second: 'second',
  second_or_lower: 'second or lower',
  third_or_lower: 'third or lower',
};

/** The short form for a card: "Industrial 100% (third or lower, its goods not sure)". */
export function otherBrief(other: EconomyCardOtherEconomy): string {
  const where = PLACE_WORDS[other.place] ?? other.place.replaceAll('_', ' ');
  const worst = other.place === 'second' ? null : worstColour(other);
  const mark = !worst
    ? ''
    : other.place === 'second_or_lower'
      ? `; ${COLOUR_BRIEF[worst]} if lower`
      : `, ${COLOUR_BRIEF[worst]}`;
  return `${economyLabel(other.economy)} ${economyPercent(other.value)} (${where}${mark})`;
}

/** What a card says when a port there starts with nothing else. */
export const nothingElseWords = (pick: Pick<EconomyCardPick, 'economies'>) =>
  pick.economies.length > 1
    ? 'Nothing else at that port: a pure pair.'
    : 'Nothing else at that port: a pure market.';

// -- what is not known, and what to take care with ------------------------------------------

/** Each thing a number can depend on that may not be on record. */
const UNKNOWN_NAMES: Readonly<Record<string, string>> = {
  reserve: 'reserves',
  volcanism: 'volcanism',
  tidal_lock: 'tidal lock',
};

// One this page has no name for yet is shown as the API names it.
const unknownName = (unknown: string): string =>
  UNKNOWN_NAMES[unknown] ?? unknown.replaceAll('_', ' ');

/**
 * What is not known across several picks, each thing named once and without
 * its numbers: for the table on a system's own page, where "Why here?"
 * has the numbers. Signals are left to "Why here?" here too.
 */
export function unknownNames(
  picks: readonly Pick<EconomyCardPick, 'unknowns'>[],
): string[] {
  const names: string[] = [];
  for (const pick of picks)
    for (const unknown of pick.unknowns) {
      if (unknown === 'signals') continue;
      const name = unknownName(unknown);
      if (!names.includes(name)) names.push(name);
    }
  return names;
}

/**
 * The rows of a system's Economies that reserves bear on, by name and in the
 * table's order: each row's numbers hold both ways exactly then.
 */
export const reserveRows = (
  picks: readonly Pick<EconomyCardPick, 'economies' | 'numbers'>[],
): string[] =>
  picks
    .filter((pick) => pick.numbers[0]?.if_reserve)
    .map((pick) => economyLabel(pick.economies[0]));

/**
 * The same under a system's Economies, one thing a line: what is not known,
 * and what that does to the numbers. Reserves nobody has recorded are counted,
 * as rich ones: at every real colony where it could be told they were (docs/
 * development/rulebook-real-colonies.md). So the numbers of the rows they bear
 * on (`rows`) may be too high, and the line names those rows; the other rows
 * would be no lower. The rest is left out of the numbers.
 */
export function unknownLines(
  names: readonly string[],
  rows: readonly string[] = [],
): string[] {
  const reserves = names.includes(UNKNOWN_NAMES.reserve);
  const others = names.filter((name) => name !== UNKNOWN_NAMES.reserve);
  const poorer =
    rows.length === 0
      ? ''
      : ` If they are poorer, the ${rows.length === 1 ? 'number' : 'numbers'} above for ${inWords(rows, 'and')} ${rows.length === 1 ? 'is' : 'are'} too high.`;
  return [
    ...(reserves
      ? [`Reserves: not known. ED-Finder counts them as rich.${poorer}`]
      : []),
    ...(others.length
      ? [
          `${sentence(inWords(others, 'and')).slice(0, -1)}: not known, so left out of the numbers above.`,
        ]
      : []),
  ];
}

/** The signals note for "Why here?"; nothing where signals are on record. */
export function signalsWords(
  pick: Pick<EconomyCardPick, 'unknowns' | 'body'>,
): string | null {
  if (!pick.unknowns.includes('signals')) return null;
  return (
    `No signals are on record for ${pick.body.name}: either it has none, or nobody has scanned it. ` +
    'The galaxy data cannot tell which. Biological and geological signals add economies to a port ' +
    'there and change what some facilities add, so scan it before you build.'
  );
}

/** The guide's bugs that bear on a pick, said gently. */
export function warningWords(
  warning: EconomyCardPick['warnings'][number],
  pick: Pick<EconomyCardPick, 'body'>,
): string {
  const known: string = warning;
  if (warning === 'orbit_drift_star')
    return `Take care in orbit: sites around a ${BODY_KIND_WORDS[pick.body.kind] ?? 'star of this kind'} can move out of reach, a bug in the game.`;
  // The galaxy data says which bodies are a pair, not how close they are.
  if (warning === 'orbit_drift_pair')
    return `Take care in orbit: ${pick.body.name} is one of a pair of bodies circling each other. Where a pair is close together, sites around it can move out of reach, a bug in the game.`;
  if (warning === 'planetary_farm_port_bug')
    return `Take care: on a planet's surface, an Agriculture port sells beer, wine and liquor, but only about half of them sell grain, tea, coffee or fruit, and none sells meat or fish. In orbit it sells them all.`;
  // A warning this page has no words for yet is shown as the API names it,
  // never as one of the others.
  return `Take care: ${known.replaceAll('_', ' ')}.`;
}

/** What the big ports in orbit hold here once they are full, at the two kinds
 * of body where that can decide what to build. The figures are Plan's own
 * (population-figures.ts), not the answer's. */
export function populationWords(
  pick: Pick<EconomyCardPick, 'body'>,
): string | null {
  const kind = PEOPLE_BODIES.find((each) => each === pick.body.kind);
  if (!kind) return null;
  const rows = BIG_PORTS_IN_ORBIT.map(
    ([words, facility], position) =>
      `${words}${position ? '' : ' fills up'} to about ${peopleWords(PORTS[facility].people * BODY_TIMES[kind])}${position ? '' : ' people'}`,
  );
  const name = BODY_KIND_WORDS[kind];
  return `People: at ${/^[aeiou]/iu.test(name) ? 'an' : 'a'} ${name}, ${inWords(rows, 'and')}. It takes over a year. More people means more goods.`;
}

// -- the system's room, and its place in the list ---------------------------------------------

/**
 * Whether every body of the system is known: the game's count of them is on
 * record, and no more than are known. Only then can anything be said of
 * "the system"; otherwise it is said of its known bodies.
 */
export const allBodiesKnown = (room: EconomyCardRoom): boolean =>
  room.bodies_total != null && room.bodies_total <= room.bodies_known;

/**
 * Room on the ground in the whole system, or on as much of it as is known:
 * every landable body's slots together, said as that, with how many bodies
 * share them and the average.
 */
export function systemGroundWords(room: EconomyCardRoom): string {
  const all = allBodiesKnown(room);
  if (room.landable_bodies === 0)
    return all
      ? 'nothing to land on in the system'
      : 'nothing to land on among its known bodies';
  const has = `${all ? 'the whole system has' : 'the bodies known so far have'} room for ${groundTotalWords(room)}`;
  if (room.landable_bodies === 1)
    return `${has}, all on the one landable body: our guess`;
  const each = room.ground_slots / room.landable_bodies;
  return `${has} in total, across ${figure(room.landable_bodies)} landable bodies (${each < 1 ? 'fewer than 1' : `about ${figure(Math.round(each))}`} each): our guess`;
}

/** "81 or more ground builds": the system's, all its bodies together. */
export const groundTotalWords = (
  room: Pick<EconomyCardRoom, 'ground_slots' | 'ground_slots_at_limit'>,
): string => groundBuilds(room.ground_slots, room.ground_slots_at_limit);

/** The orbital-slot range for the whole system, or why there is none. */
export function orbitalWords(room: EconomyCardRoom): string {
  if (!room.orbital_slots)
    return `orbital slots very uncertain with fewer than ${room.orbital_min_bodies} bodies known; check in game`;
  return `orbital slots probably ${figure(room.orbital_slots.low)} to ${figure(room.orbital_slots.high)} across these ${figure(room.bodies_known)} bodies; check each body in game`;
}

/** How many of the system's bodies are known, as a plain fact. */
export const bodiesKnownWords = (room: EconomyCardRoom): string =>
  bodiesKnownText(room.bodies_known, room.bodies_total) ?? 'No bodies known';

/** Whether bodies are missing: then the system might be better than shown. */
export const bodiesMissing = (room: EconomyCardRoom): boolean =>
  room.bodies_total != null && room.bodies_total > room.bodies_known;

/**
 * The system's room under its Economies, one thing a line (the page puts
 * "Room:" and its help above them): the ground, the orbit with what to do
 * about it, and whether bodies are missing.
 */
export function roomLines(room: EconomyCardRoom): string[] {
  const orbit = room.orbital_slots
    ? `In orbit: probably ${figure(room.orbital_slots.low)} to ${figure(room.orbital_slots.high)} orbital slots across these ${figure(room.bodies_known)} bodies. Check each body in the game.`
    : `In orbit: cannot be said, as fewer than ${room.orbital_min_bodies} bodies are known. Count the orbital slots in the game.`;
  return [
    `On the ground: ${systemGroundWords(room)}.`,
    orbit,
    ...(bodiesMissing(room)
      ? [
          `Only ${figure(room.bodies_known)} of its ${figure(room.bodies_total ?? 0)} bodies ${room.bodies_known === 1 ? 'is' : 'are'} known, so it may be better than this.`,
        ]
      : []),
  ];
}

/**
 * "Why here?": the ground slots predicted on the bodies that can be landed
 * on. The prediction is this site's, as the System Map says of it.
 */
export function landableWords(room: EconomyCardRoom): string {
  if (room.landable_bodies === 0)
    return room.bodies_known === 1
      ? 'It cannot be landed on.'
      : 'None of them can be landed on.';
  return `${sentence(systemGroundWords(room))} Count them in the game.`;
}

/** What put a system below the one before it, where the rules call them equal. */
export const LEVEL_WORDS: Readonly<Record<EconomyLevel, string>> = {
  ground_slots:
    'By the rules, level with the system above. Listed lower because its build body has fewer ground slots.',
  asteroid_base:
    'By the rules, level with the system above. Listed lower because its build body has no rings or belt for an asteroid base.',
  bodies_known:
    'By the rules, level with the system above. Listed lower because fewer of its bodies are known, which stands for less room in orbit.',
  level:
    'Level with the system above: nothing Find can measure separates them. Their orbital slots will decide.',
};

/**
 * What a card says when its system's place in the list is not up to date.
 * Either Find's facts are being worked out again (the answer says so), or
 * the galaxy data for the system has changed since it was last scored.
 */
export function outOfStepWords(
  context: Pick<EconomyFindContext, 'facts'>,
): string {
  return context.facts.updating
    ? "Find's facts are being worked out again, and this system's place in the list is still the old one. It is put right as that work reaches it."
    : 'The galaxy data for this system changed after it was last scored. Its place in this list is from before the change; the next scoring run puts it right.';
}

// -- the search, in words ---------------------------------------------------------------------

type Asked = Readonly<{ economies: readonly string[]; order: string }>;

/** The results' heading. */
export function economyHeading(asked: Asked, nearName: string | null): string {
  const named = economiesLabel(asked.economies);
  if (!named) return nearName ? `Near ${nearName}` : 'Most ground to build on';
  return `${named}${nearName ? ` near ${nearName}` : ''}: ${
    asked.economies.length === 1 && asked.order !== 'purest'
      ? 'highest number'
      : 'cleanest market'
  }`;
}

/** How an answer's systems are ordered, in a few words: nothing where the heading
 * has said it. */
export function orderWords(asked: Asked): string {
  if (asked.economies.length > 1) return 'one body for both';
  if (asked.economies.length === 1) return '';
  return asked.order === 'nearest'
    ? 'nearest first'
    : 'most ground slots first';
}

/**
 * Where a search looks and how its systems are ordered, in one line. Across
 * the band a search reads a list of the best systems and no deeper: where
 * the answer says how deep, the line says "the best 20,000", not "the best".
 */
export function scopeWords(asked: {
  economies: readonly string[];
  order: string;
  /** The system searched near, and how far from it; none across the band. */
  near: { name: string; radius: number } | null;
  reach: number;
  /** How deep the band's ranked list goes, once an answer has said. */
  depth: number | null;
  /** Across the band: body filters thin the list after it is read. */
  filtered: boolean;
  /** Only the systems that can be claimed now. */
  claimable?: boolean;
}): string {
  const order = orderWords(asked);
  const then = order && ` · ${order}`;
  const only = asked.claimable ? ' · only what can be claimed now' : '';
  if (asked.near)
    return `Within ${figure(asked.near.radius)} ly of ${asked.near.name}${only}${then}`;
  const reach = `Up to ${figure(asked.reach)} ly from where people live${only}`;
  if (asked.depth === null) return `${reach}${then}`;
  const filters = asked.filtered ? ', then your body filters' : '';
  return asked.economies.length
    ? `${reach} · the best ${figure(asked.depth)} for ${economiesLabel(asked.economies)}${filters}${then}`
    : `${reach} · the ${figure(asked.depth)} systems with the most ground slots${filters}`;
}

/**
 * The line above the results: what each card names, and what "up to" counts.
 * For a pair the body is one that suits both, and each economy's "up to"
 * counts only the ground slots it is given.
 */
export function keyWords(
  context: Pick<EconomyFindContext, 'economies'>,
): string {
  const asked = context.economies.length;
  const names =
    asked === 0
      ? 'Each result names its strongest economies, and the body where each does best.'
      : asked === 1
        ? 'Each result names the body to build at, and what a port there is from day one.'
        : 'Each result names one body for both economies.';
  const slots = asked > 1 ? 'the economy is given' : 'it has';
  return `${names} "Up to" is what a port there starts with, plus a facility on every ground slot ${slots}. Your first port's place is fixed by the game: the flag in the system map.`;
}

/**
 * With no economy asked for, two economies at one body each count every
 * ground slot it has: the two "up to" numbers cannot both be had. At two
 * bodies they can. (A pair is one pick, and shares the slots out.)
 */
export function alternativesWords(
  picks: readonly {
    body: Pick<EconomyCardBody, 'id'>;
    numbers: readonly Pick<EconomyCardNumbers, 'ground_slots_used'>[];
  }[],
): string | null {
  const taken = picks.filter(({ numbers }) => numbers[0].ground_slots_used > 0);
  const bodies = new Set(taken.map(({ body }) => body.id));
  if (picks.length < 2 || !taken.length) return null;
  if (picks.every(({ body }) => body.id === picks[0].body.id))
    return 'Each "up to" takes every ground slot there: it is one or the other, not both.';
  return bodies.size < taken.length
    ? 'Each "up to" takes every ground slot of its body. Of two at the same body it is one or the other, not both.'
    : null;
}

/** "Why here?": which ports "port starts with" is true of. */
export const SPECIALISED_PORT_WORDS =
  '"Port starts with" is for a colony port: a Coriolis, an Orbis and the like. A specialised outpost (Industrial, Scientific, Military) starts with its own economy alone. The body can still add to it or take from it.';

/**
 * Why a search found nothing, as far as the page can tell. With body
 * filters on, it does not say that nothing suits the economy: the filters
 * may be all that stands in the way.
 */
export function emptyWords(asked: {
  economies: readonly string[];
  /** The system searched near, and how far from it; none across the band. */
  near: { name: string; radius: number } | null;
  reach: number;
  filtered: boolean;
  /** Only the systems that can be claimed now. */
  claimable?: boolean;
}): string {
  const named = economiesLabel(asked.economies);
  const where = asked.near
    ? `No system within ${figure(asked.near.radius)} ly of ${asked.near.name}`
    : named
      ? `None of the best systems for ${named}`
      : 'None of the systems with the most ground slots';
  const suits = asked.near && named ? `suits ${named}` : null;
  const found = asked.filtered
    ? suits
      ? `both ${suits} and passes your body filters`
      : 'passes your body filters'
    : (suits ?? 'can be listed');
  if (asked.claimable) {
    const all = [
      suits,
      asked.filtered ? 'passes your body filters' : null,
      'can be claimed now',
    ].filter((each) => each !== null);
    const further = asked.near
      ? asked.near.radius < ECONOMY_SEARCH_RADIUS_CAP_LY
        ? 'Look further away'
        : 'Search near another system'
      : asked.filtered
        ? 'Ask less of the bodies'
        : null;
    const advice = further
      ? `${further}, or see what can be claimed later.`
      : 'See what can be claimed later.';
    return `${where} ${inWords(all, 'and')}. ${advice}`;
  }
  return `${where} ${found}. Find lists only systems that are free to claim and within ${figure(asked.reach)} ly of where people live.`;
}

/**
 * What the words in a result mean, for the help beside them (pointed at or
 * tapped). Plain words, and nothing the numbers do not show.
 */
export const HELP = {
  each_facility_adds:
    "What one facility of this economy adds to a port on this body. It is the game's own number: the link, plus the body's bonuses and minus its penalties.",
  port_starts_with:
    'What a colony port here starts with, before anything else is built. A body that does not give a port this economy starts it at 0%; facilities then bring it.',
  room: 'How much there is to build on in the whole system, not at one body: the ground slots predicted on all its landable bodies, added up, and a likely range of orbital slots.',
} as const;

/** The short guide to a result, "How to read a result". */
export const HOW_TO_READ: readonly { lead: string; words: string }[] = [
  {
    lead: 'The gauge',
    words:
      'is how strong the economy gets with every ground slot of that body built. With no economy chosen, or where every result comes to the same, it is the ground slots in the whole system.',
  },
  {
    lead: 'The words.',
    words:
      'The economy, the body to build at, and what a port there is from day one. Green: it is what you asked for at once. Amber: it starts as something else.',
  },
  {
    lead: 'The blocks',
    words:
      'on the first result: what the port starts with, then one for each build on the ground.',
  },
  {
    lead: 'The order.',
    words:
      'Where two results are level, what each build adds, how clean the market is and how many bodies are known decide.',
  },
  {
    // Named as the key on each result is: "Press it" did not say what.
    lead: '“Why here?”',
    words:
      'on a result shows what to build and why, what to watch out for, and every number behind it.',
  },
  {
    lead: 'A dotted line',
    words: 'under a word: point at the word, or tap it, to see what it means.',
  },
];

/** One economy on a result's line, or several that stand level. */
export interface SummaryItem {
  readonly economies: readonly string[];
  /** "Up to", the same for each of them: that is what level means here. */
  readonly upTo: number;
}

/** What a result's line says: the economies, and the body to build at. */
export interface SummaryPlace {
  readonly body: EconomyCardBody;
  readonly items: readonly SummaryItem[];
}

/**
 * A result's line, as parts. For an economy, or a pair, its body and each
 * economy's "up to". With none asked for, the strongest economies grouped by
 * the body each does best at, those that stand level in one item ("High Tech
 * or Tourism"): their numbers are the same.
 */
export function summaryPlaces(
  picks: readonly Pick<
    EconomyCardPick,
    'body' | 'numbers' | 'level_with_previous' | 'economies'
  >[],
): SummaryPlace[] {
  const places: { body: EconomyCardBody; items: SummaryItem[] }[] = [];
  for (const pick of picks) {
    const last = places[places.length - 1];
    const here = last && last.body.id === pick.body.id ? last : null;
    if (pick.economies.length > 1 || pick.numbers.length > 1) {
      // A pair: one body, each economy with its own share of the slots.
      places.push({
        body: pick.body,
        items: pick.numbers.map((numbers) => ({
          economies: [numbers.economy],
          upTo: numbers.ground_part,
        })),
      });
      continue;
    }
    const upTo = pick.numbers[0]?.ground_part ?? 0;
    // "High Tech up to 0%" is no reason to go anywhere.
    if (upTo <= 0) continue;
    const previous = here?.items[here.items.length - 1];
    if (here && previous && pick.level_with_previous && previous.upTo === upTo)
      here.items[here.items.length - 1] = {
        economies: [...previous.economies, ...pick.economies],
        upTo,
      };
    else if (here) here.items.push({ economies: pick.economies, upTo });
    else
      places.push({
        body: pick.body,
        items: [{ economies: pick.economies, upTo }],
      });
  }
  return places;
}

/** A result's line in plain text: "Refinery up to 720% at body 6". */
export function summaryWords(
  picks: Parameters<typeof summaryPlaces>[0],
  system: string | null | undefined,
): string {
  return summaryPlaces(picks)
    .map(({ body, items }) => {
      const upTo = items.map(
        (item) =>
          `${item.economies.map(economyLabel).join(' or ')} up to ${upToWords(item.upTo)}`,
      );
      return `${inWords(upTo, 'and')} at ${bodyOfThis(body.name, system)}`;
    })
    .join(', ');
}

/**
 * What each order sorts by, by the name the API gives it, for the help beside
 * the picker's words. (tests/test_find_card.py checks that none is missing.)
 */
export const PICKER_HELP = {
  pair: 'Find looks for one body that suits both, with the cleanest market.',
  nearest:
    'What the port is to sell. With any economy, Find lists the nearest systems.',
  ground_slots:
    'What the port is to sell. With any economy, Find lists the systems with the most ground to build on.',
} as const;

// -- "Why here?": its answer in short ------------------------------------------------------------

/**
 * What the numbers mean (RB-0012: an economy a port takes from its body is
 * 100%; more is added on top of that).
 */
export const NUMBER_WORDS =
  "The numbers are the economy's strength in your port, as in the game. They add up: 80% and +40% make 120%.";

/** Each bonus and penalty in a word or two, for a chip. */
export const CONDITION_BRIEF: Readonly<Record<string, string>> = {
  on_or_orbiting_body_with_organics: 'biological signals',
  on_or_orbiting_body_with_geologicals: 'geological signals',
  on_or_orbiting_body_with_volcanism: 'volcanism',
  on_or_orbiting_icy_body: 'icy body',
  on_or_orbiting_rocky_ice_body: 'rocky ice body',
  on_or_orbiting_terraformable_body: 'terraformable body',
  on_or_orbiting_planet_tidally_locked_to_star: 'tidally locked',
  orbiting_ammonia_world: 'ammonia world',
  orbiting_earth_like_world: 'Earth-like world',
  orbiting_water_world: 'water world',
  system_low_or_depleted_resources: 'poor reserves',
  system_major_or_pristine_resources: 'rich reserves',
  system_with_black_hole: 'black hole',
  system_with_neutron_star: 'neutron star',
  system_with_white_dwarf: 'white dwarf',
};

export const conditionBrief = (condition: string): string =>
  CONDITION_BRIEF[condition] ?? conditionWords(condition);

/**
 * The way of adding to the port that the short answer speaks of: the one on
 * the ground where ground slots are counted, or else the best one.
 */
export function mainWay(numbers: EconomyCardNumbers): EconomyCardWay | null {
  const onGround =
    numbers.ground_slots_used > 0
      ? numbers.ways.find((way) => way.where === 'surface')
      : undefined;
  return onGround ?? numbers.ways.find((way) => way.best) ?? null;
}

const withArticle = (name: string): string =>
  `${/^[aeiou]/iu.test(name) ? 'an' : 'a'} ${name}`;

/** What to build for one economy: "a Refinery hub". */
function toBuild(numbers: EconomyCardNumbers, way: EconomyCardWay): string {
  const [first] = way.facility_ids;
  return withArticle(
    first
      ? facilityWords([first])
      : `small ${economyLabel(numbers.economy)} port`,
  );
}

/** Whether what would build this economy up stands on the ground, where it gets
 * no slot: the other economy of a pair has them all, or nobody knows how many
 * there are. */
export const getsNoSlot = (numbers: EconomyCardNumbers): boolean =>
  numbers.ground_slots_used === 0 && mainWay(numbers)?.where === 'surface';

/** "No ground slot goes to Industrial", with no full stop. */
export const noSlotWords = (economy: string): string =>
  `No ground slot goes to ${economyLabel(economy)}`;

/** The verdict's first sentence: what to build, and where. */
export function buildWords(
  pick: Pick<EconomyCardPick, 'body' | 'numbers'>,
): string {
  const without = pick.numbers.filter(getsNoSlot);
  const shared = pick.numbers.length - without.length > 1;
  const ground: string[] = [];
  const orbit: string[] = [];
  for (const numbers of pick.numbers) {
    const way = mainWay(numbers);
    if (!way || without.includes(numbers)) continue;
    const thing = toBuild(numbers, way);
    const slots = numbers.ground_slots_used;
    if (way.where !== 'surface') orbit.push(thing);
    else if (shared) ground.push(`${thing} on ${slots} of its ground slots`);
    else
      ground.push(
        slots === 1
          ? `${thing} on its 1 ground slot`
          : `${thing} on each of its ${slots} ground slots`,
      );
  }
  if (orbit.length) ground.push(`${inWords(orbit, 'and')} in orbit there`);
  const port = `Build your port at ${pick.body.name}`;
  return [
    ground.length ? `${port}, and put ${inWords(ground, 'and')}.` : `${port}.`,
    ...(without.length && pick.body.ground_slots == null
      ? ['We could not guess its ground slots, so none is counted.']
      : without.map(
          (numbers) =>
            `${noSlotWords(numbers.economy)}${numbers.port_starts_with > 0 ? ': it is only what the port starts with' : ''}.`,
        )),
  ].join(' ');
}

/** The verdict's second sentence: the main reason. It is said of what is built. */
export function reasonWords(pick: Pick<EconomyCardPick, 'numbers'>): string {
  const built = pick.numbers.filter((numbers) => !getsNoSlot(numbers));
  if (!built.length) return '';
  const reasons = built.map((numbers) => {
    const modifiers = mainWay(numbers)?.modifiers ?? [];
    const named = (good: boolean) =>
      inWords(
        modifiers
          .filter((modifier) => modifier.delta > 0 === good)
          .map((modifier) =>
            // "Tidally locked" on a chip is "the tidal lock" in a sentence.
            conditionBrief(modifier.condition).replace(
              /^tidally locked$/u,
              'tidal lock',
            ),
          ),
        'and',
      );
    const bonus = named(true);
    const penalty = named(false);
    const gets = [
      bonus && `a bonus for the ${bonus}`,
      penalty && `a penalty for the ${penalty}`,
    ].filter(Boolean);
    return gets.length ? `gets ${gets.join(', but ')}` : '';
  });
  if (reasons.every((reason) => reason === reasons[0])) {
    if (reasons[0]) return `Each one ${reasons[0]}.`;
    if (built.every((numbers) => numbers.port_start))
      return `The body itself gives a port ${inWords(
        built.map((numbers) => economyLabel(numbers.economy)),
        'and',
      )}.`;
    return 'No bonus or penalty is on record there.';
  }
  return `${built
    .map(
      (numbers, index) =>
        `${economyLabel(numbers.economy)} ${reasons[index] || 'gets no bonus'}`,
    )
    .join('; ')}.`;
}

/** What "each" is, where nothing on the ground is counted. */
export const WAY_EACH: Readonly<Record<EconomyCardWay['where'], string>> = {
  orbital: 'facility in orbit',
  surface: 'facility on the ground',
  nested: 'small port in orbit',
};

/** One short line of "Good to know" or "Watch out". */
export interface WhyPoint {
  readonly key: string;
  readonly words: string;
  /** Of the body, so the same for every economy there: said once. */
  readonly ofBody: boolean;
}

/** Another economy at the port: what it means, and whether to watch it. */
function otherPoint(other: EconomyCardOtherEconomy): {
  words: string;
  care: boolean;
} {
  const named = `${economyLabel(other.economy)} ${economyPercent(other.value)}`;
  const worst = other.place === 'second' ? null : worstColour(other);
  if (other.place === 'second')
    return {
      words: `${named} comes too, in second place: no harm.`,
      care: false,
    };
  if (!worst)
    return {
      words: `${named} comes too, ${PLACE_WORDS[other.place]}.`,
      care: false,
    };
  if (worst === 'orange' || worst === 'red')
    // Level with another there: one of them sits second, and does no harm.
    return {
      words:
        other.place === 'second_or_lower'
          ? `${named} comes too: unless it sits second, its own goods are not sure.`
          : `${named} comes too, third or lower: its own goods are not sure. The top two keep theirs.`,
      care: true,
    };
  const against = inWords(
    other.marks
      .filter((mark) => mark.colour === worst)
      .map((mark) => economyLabel(mark.against)),
    'and',
  );
  const how = {
    green: 'gets on well with',
    yellow: 'gets on fairly well with',
  }[worst];
  return { words: `${named} comes too: it ${how} ${against}.`, care: false };
}

/** "Good to know", a line each. */
export function goodToKnow(pick: EconomyCardPick): WhyPoint[] {
  const points: WhyPoint[] = [];
  if (!pick.also_at_that_port.length)
    points.push({
      key: 'pure',
      words: 'No other economy gets into that port.',
      ofBody: false,
    });
  for (const other of pick.also_at_that_port) {
    const { words, care } = otherPoint(other);
    if (!care) points.push({ key: other.economy, words, ofBody: false });
  }
  if (pick.body.has_rings)
    points.push({
      key: 'rings',
      words: 'It has rings or a belt: room for an asteroid base.',
      ofBody: true,
    });
  if (pick.numbers.some((numbers) => numbers.ground_slots_used > 0))
    points.push({
      key: 'orbit',
      words: 'Facilities in orbit add more. The game shows how many fit.',
      ofBody: true,
    });
  const [people] = pick.population;
  if (people)
    points.push({
      key: 'people',
      words: `A ${people.port} port at such a body grew to about ${peopleWords(people.people)} people in a year.`,
      ofBody: true,
    });
  return points;
}

/** The guide's bugs, a line each; the whole of it is `warningWords`. */
const WARNING_BRIEF: Readonly<Record<string, string>> = {
  orbit_drift_star: 'Sites in orbit can move out of reach (a game bug).',
  orbit_drift_pair:
    'One of a pair of bodies: sites in orbit can move out of reach (a game bug).',
  planetary_farm_port_bug:
    'A farm port on the ground sells beer and wine, but only half sell grain. In orbit it sells both.',
};

/** "Watch out", a line each: warnings, clashes, and what is not known. */
export function watchOut(pick: EconomyCardPick): WhyPoint[] {
  const points: WhyPoint[] = pick.warnings.map((warning) => ({
    key: warning,
    words: WARNING_BRIEF[warning] ?? warningWords(warning, pick),
    ofBody: warning !== 'planetary_farm_port_bug',
  }));
  for (const other of pick.also_at_that_port) {
    const { words, care } = otherPoint(other);
    if (care) points.push({ key: other.economy, words, ofBody: false });
  }
  const { body } = pick;
  if (body.is_landable === true && body.ground_slots == null)
    points.push({
      key: 'slots',
      words: 'We could not guess its ground slots: none is counted.',
      ofBody: true,
    });
  const old = oldScanWords({
    landable: body.is_landable,
    byTodaysRules: body.landable_by_todays_rules,
    scannedAt: body.source_updated_at,
  });
  if (old) points.push({ key: 'old-scan', words: old, ofBody: true });
  if (body.is_landable == null && !isStar(body) && !isGiant(body))
    points.push({
      key: 'landable',
      words: 'It is not known whether it can be landed on.',
      ofBody: true,
    });
  for (const unknown of pick.unknowns) {
    if (unknown === 'reserve') {
      const ranges = pick.numbers.flatMap((numbers) => {
        const range = numbers.if_reserve;
        if (!range) return [];
        const name =
          pick.numbers.length > 1 ? `${economyLabel(numbers.economy)} ` : '';
        return `${name}up to ${upToWords(range.low.ground_part)}`;
      });
      points.push({
        key: unknown,
        words: `Reserves are not on record, so they count as pristine${ranges.length ? `. With the worst: ${ranges.join('; ')}` : ''}.`,
        ofBody: false,
      });
    } else
      points.push({
        key: unknown,
        words:
          UNKNOWN_BRIEF[unknown] ??
          `Not known, so not counted: ${unknownName(unknown)}.`,
        ofBody: true,
      });
  }
  return points;
}

const UNKNOWN_BRIEF: Readonly<Record<string, string>> = {
  signals: 'No signals are on record. Scan it before you build.',
  volcanism: 'Volcanism is not known, so it is counted as none.',
  tidal_lock: 'Tidal lock is not known. Locked would be worse for farms.',
};

/** Where the numbers come from, in one sentence, with the pages of the rules that one
 * card rests on: "pages 49 to 52 and 72". Empty where none of them has a page. */
export function sourceWords(rules: readonly EconomyRule[]): string {
  const pages = [
    ...new Set(rules.flatMap((rule) => rule.pages ?? [])),
  ].toSorted((one, other) => one - other);
  if (!pages.length) return '';
  const runs: [number, number][] = [];
  for (const page of pages) {
    const last = runs.at(-1);
    if (last && page === last[1] + 1) last[1] = page;
    else runs.push([page, page]);
  }
  const named = runs.map(([from, to]) =>
    from === to ? `${from}` : `${from} to ${to}`,
  );
  return `The rules are from players' Colonisation Mega Guide, ${pages.length === 1 ? 'page' : 'pages'} ${inWords(named, 'and')}.`;
}

/** "body 16 i" for "HD 52057 16 i" of HD 52057, and "star A" for its stars, which
 * the game names by letters alone. A body with a name of its own, Earth say, and
 * the star that has the system's name, keep it. */
export function bodyOfThis(
  body: string,
  system: string | null | undefined,
): string {
  const rest = system ? shortBodyName(body, system) : body;
  if (rest === body) return body;
  return `${/^[A-Z]+$/u.test(rest) ? 'star' : 'body'} ${rest}`;
}

/** A card with the short name of each of its bodies. */
export function withShortNames<Card extends EconomySystem['card']>(
  card: Card,
  system: string | null | undefined,
): Card {
  return card && system
    ? {
        ...card,
        picks: card.picks.map((pick) => ({
          ...pick,
          body: { ...pick.body, name: bodyOfThis(pick.body.name, system) },
        })),
      }
    : card;
}

export const capital = (words: string): string =>
  words.charAt(0).toUpperCase() + words.slice(1);
