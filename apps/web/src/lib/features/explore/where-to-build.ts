/**
 * The System page's "Where to build what": which body to build each economy on,
 * what its market will be like, and what is left once a body is taken. The order
 * of the bodies and every figure are the API's (where_to_build.py); nothing here
 * knows a rule of the game but the words for it.
 */
import type {
  BuildBody,
  BuildEconomy,
  BuildPlace,
  EconomyName,
  WhereToBuild,
} from '$lib/api/client';
import {
  asTheGameShows,
  economyPercent,
} from '$lib/features/plan/economy-presentation';
import { shortBodyName } from '$lib/features/plan/locations';
import { inARow } from '$lib/words/in-a-row';
import {
  conditionBrief,
  economyLabel,
  isStar,
  upToWords,
} from './economy-words';

/** A body given to an economy: by the member here, or by what they have. */
export interface Taken {
  readonly economy: EconomyName;
  readonly body: string;
  /** Where it is from, if not chosen here. */
  readonly from?: 'plan' | 'port';
}

export interface Row {
  readonly economy: EconomyName;
  readonly of: BuildEconomy;
  /** The body named, and what the API says of it for this economy: none once all
   * are in use. A body their
   * plan uses can be one with no ground: then there is no place. */
  readonly body: BuildBody | null;
  readonly place: BuildPlace | null;
  readonly taken: Taken | null;
  /** Other bodies that are taken for it too. */
  readonly alsoAt: readonly BuildBody[];
  /** The other economies taken at the same body: a mixed market on purpose. */
  readonly shares: readonly EconomyName[];
  /** The other economies it suits better than the body they have. */
  readonly alsoGoodFor: readonly EconomyName[];
}

/** What is taken: what they have, but where they chose otherwise here. */
export function takenNow(
  has: readonly Taken[],
  chosen: Readonly<Record<string, string>>,
): Taken[] {
  return [
    ...has.filter(({ economy }) => !Object.hasOwn(chosen, economy)),
    ...Object.entries(chosen).flatMap(([economy, body]) =>
      body ? [{ economy: economy as EconomyName, body }] : [],
    ),
  ];
}

/** Whether the body itself speaks for the economy, and not only its room: a port
 * there starts as it, or something there helps each build. */
const suits = (body: BuildBody, economy: EconomyName, place: BuildPlace) =>
  place.good &&
  (place.helped_by.length > 0 ||
    body.starts_with.some((one) => one.economy === economy));

interface Choice {
  readonly body: string;
  /** What is lost against the best body there is for it: 0 is that body. */
  readonly cost: number;
}
/** A worse market, or less help, weighs as much as three tenths of the strength. */
const A_STEP_DOWN = 0.3;

/**
 * One body for each economy and no body twice, so that as little as can be is lost
 * in all; as many economies as can be get one. Each way to hand out the bodies
 * seen so far is kept once for each set of economies served: at most 128.
 */
function handOut(
  wanted: ReadonlyMap<EconomyName, readonly Choice[]>,
): Map<EconomyName, string> {
  const names = [...wanted.keys()];
  const bodies = new Set([...wanted.values()].flat().map((one) => one.body));
  type Way = { cost: number; given: Map<EconomyName, string> };
  let ways = new Map<number, Way>([[0, { cost: 0, given: new Map() }]]);
  for (const body of bodies) {
    const next = new Map(ways);
    for (const [served, way] of ways)
      names.forEach((name, at) => {
        const choice = wanted.get(name)!.find((one) => one.body === body);
        if (!choice || served & (1 << at)) return;
        const then = served | (1 << at);
        const cost = way.cost + choice.cost;
        if (cost < (next.get(then)?.cost ?? Infinity))
          next.set(then, { cost, given: new Map(way.given).set(name, body) });
      });
    ways = next;
  }
  return [...ways.values()].toSorted(
    (one, other) => other.given.size - one.given.size || one.cost - other.cost,
  )[0].given;
}

/**
 * A row for each economy, no body named twice: the ones in use first, then what
 * the system is best for. What is left goes to the economies it suits first, and
 * only then to those that take a body for its room. `first` is the economy they
 * came here for from a search: it chooses before all others.
 */
export function rowsOf(
  where: WhereToBuild,
  taken: readonly Taken[],
  first?: EconomyName,
): Row[] {
  const body = (id: string | undefined) =>
    where.bodies.find((one) => one.id === id) ?? null;
  const gone = new Set(taken.map((one) => one.body));
  const mineOf = (economy: EconomyName) =>
    taken.filter((one) => one.economy === economy && body(one.body));
  const open = where.economies.filter(
    (one) => !mineOf(one.economy).length && one.places.length,
  );

  /** What each body would cost an economy, of those still free. */
  const choices = (
    of: BuildEconomy,
    only: (place: BuildPlace) => boolean,
  ): Choice[] => {
    const best = of.places[0].up_to || 1;
    const seen: string[] = [];
    return of.places.flatMap((place) => {
      const kind = [
        place.good,
        beside(body(place.body)!, of.economy).length,
        place.helped_by.length,
      ].join();
      if (!seen.includes(kind)) seen.push(kind);
      return gone.has(place.body) || !only(place)
        ? []
        : [
            {
              body: place.body,
              cost:
                seen.indexOf(kind) * A_STEP_DOWN +
                Math.max(0, 1 - place.up_to / best),
            },
          ];
    });
  };
  const given = new Map<EconomyName, string>();
  const give = (only: (of: BuildEconomy, place: BuildPlace) => boolean) => {
    const wanted = new Map(
      open
        .filter((of) => !given.has(of.economy))
        .map((of) => [of.economy, choices(of, (place) => only(of, place))]),
    );
    for (const [economy, id] of handOut(wanted)) {
      given.set(economy, id);
      gone.add(id);
    }
  };
  give((of) => of.economy === first);
  give((of, place) => suits(body(place.body)!, of.economy, place));
  give((_, place) => place.good);
  give(() => true);

  const rows = where.economies.map((of): Row => {
    const { economy } = of;
    const mine = mineOf(economy);
    const named = mine[0]?.body ?? given.get(economy);
    const here = body(named);
    return {
      economy,
      of,
      body: here,
      place: of.places.find((place) => place.body === named) ?? null,
      taken: mine[0] ?? null,
      alsoAt: mine.slice(1).map((one) => body(one.body)!),
      shares: mine[0]
        ? taken
            .filter((one) => one.body === named && one.economy !== economy)
            .map((one) => one.economy)
        : [],
      alsoGoodFor: here
        ? where.economies
            .filter((one) => {
              if (one.economy === economy) return false;
              const places = one.places.map((place) => place.body);
              const at = places.indexOf(here.id);
              const its = places.indexOf(
                mineOf(one.economy)[0]?.body ?? given.get(one.economy) ?? '',
              );
              return (
                at >= 0 &&
                (its < 0 || at < its) &&
                suits(here, one.economy, one.places[at])
              );
            })
            .map((one) => one.economy)
        : [],
    };
  });
  const rank = (row: Row) => [
    row.taken ? 0 : 1,
    row.place?.good ? 0 : 1,
    row.body ? beside(row.body, row.economy).length : 9,
    -(row.place?.up_to ?? 0),
  ];
  return rows.toSorted((one, other) => {
    const [mine, its] = [rank(one), rank(other)];
    return mine.reduce((found, step, at) => found || step - its[at], 0);
  });
}

/** For an economy no body is left for: the best of those that have another, and
 * which that is. */
export function couldShare(
  row: Row,
  rows: readonly Row[],
): { body: string; with: EconomyName[] } | null {
  const [place] = row.of.places;
  const others = rows.filter(({ body }) => body && body.id === place?.body);
  return !row.body && others.length
    ? { body: place.body, with: others.map(({ economy }) => economy) }
    : null;
}

/** What a port there starts with beside the economy, the strongest first. */
const beside = (body: Pick<BuildBody, 'starts_with'>, economy: string) =>
  body.starts_with.filter((one) => one.economy !== economy);

/** An economy with no goods of its own: it is not "also sold". */
const SELLS_NOTHING = 'Terraforming';

export interface Market {
  readonly kind: 'clean' | 'two' | 'mixed';
  readonly words: string;
  readonly help: string;
}

/** What else will be on sale at a port there, and what that does. */
export function marketOf(
  body: Pick<BuildBody, 'starts_with'>,
  economy: EconomyName,
  upTo: number | null,
): Market {
  const mine = economyLabel(economy);
  const all = beside(body, economy);
  const sold = all
    .filter((one) => one.economy !== SELLS_NOTHING)
    .map((one) => economyLabel(one.economy));
  if (!sold.length)
    return {
      kind: 'clean',
      words: 'Clean',
      help: `A port here sells ${mine} goods and nothing that gets in their way.`,
    };
  const gives = inARow(
    all.map(
      (one) => `${economyLabel(one.economy)} ${economyPercent(one.value)}`,
    ),
  );
  // The two strongest economies of a port have their goods on sale
  // (docs/development/what-ports-sell.md); those of a third may be missing.
  const safe =
    upTo !== null && all.filter((one) => one.value >= upTo).length < 2;
  // With nothing built yet two others can be ahead of it: then it takes builds.
  const start =
    body.starts_with.find((one) => one.economy === economy)?.value ?? 0;
  const behind = all.filter((one) => one.value >= start).length > 1;
  const then = safe
    ? `${behind ? 'Once its ground is filled, your' : 'Your'} ${mine} goods are on sale all the same: a port sells the goods of its two strongest economies.${
        sold.length > 1 ? ' Goods of the weaker ones may be missing.' : ''
      }`
    : `With so little room, ${mine} stays weaker than these, and its goods may be missing.`;
  return {
    kind: sold.length > 1 ? 'mixed' : 'two',
    words: sold.length > 1 ? `Mixed: also ${inARow(sold)}` : `Also ${sold[0]}`,
    help: `Every port at this body starts with ${gives}, wanted or not. ${then}`,
  };
}

/** What of a body helps, as a player says it. */
const HELPS: Readonly<Record<string, string>> = {
  on_or_orbiting_body_with_organics: 'life',
  on_or_orbiting_body_with_geologicals: 'geology',
  on_or_orbiting_body_with_volcanism: 'volcanism',
  on_or_orbiting_terraformable_body: 'terraformable ground',
  orbiting_earth_like_world: 'an Earth-like world',
  orbiting_water_world: 'a water world',
  orbiting_ammonia_world: 'an ammonia world',
  system_with_black_hole: 'the black hole',
  system_with_neutron_star: 'the neutron star',
  system_with_white_dwarf: 'the white dwarf',
};

export const roomOf = (
  body: Pick<BuildBody, 'ground_slots' | 'ground_slots_at_limit'>,
): string =>
  body.ground_slots === 0
    ? 'orbit only'
    : `room for ${body.ground_slots}${body.ground_slots_at_limit ? ' or more' : ''}`;

/** Why this body, in a few words: what helps, and how much room. */
export function whyWords(row: Pick<Row, 'body' | 'place' | 'economy'>): string {
  const { body, place, economy } = row;
  if (!body) return '';
  const helps = (place?.helped_by ?? []).map(
    (condition) => HELPS[condition] ?? conditionBrief(condition),
  );
  const starts = body.starts_with.some((one) => one.economy === economy);
  const room = roomOf(body);
  const parts = [
    ...(helps.length
      ? [
          `${inARow([...new Set(helps)])} ${helps.length > 1 ? 'help' : 'helps'} each build`,
        ]
      : []),
    ...(starts && !helps.length
      ? [`a port here starts as ${economyLabel(economy)}`]
      : []),
    helps.length || starts
      ? room
      : body.ground_slots
        ? `chosen only for its ${room}`
        : `nothing here helps it, ${room}`,
  ];
  const words = parts.join(', ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** A port that starts with its own economy alone, whatever the body gives
 * (RB-0011's outposts). On the ground there is one for these two. */
const ALONE: Partial<Record<EconomyName, string>> = {
  HighTech: 'a Scientific outpost',
  Industrial: 'an Industrial outpost',
};
/** What to do about a mixed market, where something can be done. */
export function cleanerWords(
  economy: EconomyName,
  market: Market,
): string | null {
  const port = ALONE[economy];
  return port && market.kind === 'mixed'
    ? `Cleaner with ${port} as its port`
    : null;
}

/** The guide's other way, with nothing on the ground. */
export const inOrbitWords = (economy: EconomyName, name: string): string =>
  economy === 'Military'
    ? `Or in orbit round ${name.startsWith('Star ') ? name : `the star ${name}`}, if it has 3 slots or more there`
    : `Or in orbit round ${name}, an ammonia world, if it has many slots there`;

/** How strong the economy gets with every ground slot of the body filled: a word
 * for it, and where more could be had. */
export function strengthOf(
  row: Row,
  nameOf: (id: string) => string,
): { word: 'Strong' | 'Fair' | 'Weak'; share: number; help: string } | null {
  if (!row.place) return null;
  const { up_to } = row.place;
  const word = up_to >= STRONG ? 'Strong' : up_to >= FAIR ? 'Fair' : 'Weak';
  const most = row.of.places.reduce(
    (best, place) => (place.up_to > best.up_to ? place : best),
    row.place,
  );
  return {
    word,
    share: asTheGameShows(up_to) / 10,
    help: [
      `${upToWords(up_to)} with every ground slot filled; the game stops at 999%.`,
      ...(most.up_to > up_to
        ? [`${nameOf(most.body)} could reach ${upToWords(most.up_to)}.`]
        : []),
    ].join(' '),
  };
}
/** What the words stand for; the heading's help says them too. */
const STRONG = 6;
const FAIR = 3;
export const STRENGTH_HELP = `How strong the economy gets in your port with every ground slot there filled. Strong is ${economyPercent(STRONG)} or more, weak is under ${economyPercent(FAIR)}. More people and builds in orbit come on top.`;

/** "Moon 16 i", "Planet 7", "Star B"; one with a name of its own has that. */
export function bodyTitle(
  body: Pick<BuildBody, 'name' | 'kind' | 'is_moon'>,
  system: string,
): string {
  const short = system ? shortBodyName(body.name, system) : body.name;
  if (short === body.name) return short;
  return `${isStar(body) ? 'Star' : body.is_moon ? 'Moon' : 'Planet'} ${short}`;
}

/** What to take care of, in a few words; the tooltip has the rest. */
const CARE: Readonly<Record<BuildPlace['warnings'][number], string>> = {
  orbit_drift_star: 'Its orbits can drift',
  orbit_drift_pair: 'Its orbits can drift',
  planetary_farm_port_bug: 'Keep its port in orbit',
};
export const careWords = (warning: BuildPlace['warnings'][number]): string =>
  CARE[warning] ?? 'Take care';
