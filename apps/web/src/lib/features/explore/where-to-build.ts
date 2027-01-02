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
import { economyPercent } from '$lib/features/plan/economy-presentation';
import { inARow } from '$lib/words/in-a-row';
import { conditionBrief, economyLabel } from './economy-words';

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
  /** The body named, and what the API says of it for this economy. A body their
   * plan uses can be one with no ground: then there is no place. */
  readonly body: BuildBody | null;
  readonly place: BuildPlace | null;
  readonly taken: Taken | null;
  /** Other bodies that are taken for it too. */
  readonly alsoAt: readonly BuildBody[];
  /** The other economies taken at the same body: a mixed market on purpose. */
  readonly shares: readonly EconomyName[];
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

/** A row for each economy: the taken ones first, and for the others the best of
 * the bodies nobody has taken. */
export function rowsOf(where: WhereToBuild, taken: readonly Taken[]): Row[] {
  const body = (id: string | undefined) =>
    where.bodies.find((one) => one.id === id) ?? null;
  const gone = new Set(taken.map((one) => one.body));
  const rows = where.economies.map((of): Row => {
    const mine = taken.filter(
      (one) => one.economy === of.economy && body(one.body),
    );
    const named =
      mine[0]?.body ?? of.places.find((place) => !gone.has(place.body))?.body;
    return {
      economy: of.economy,
      of,
      body: body(named),
      place: of.places.find((place) => place.body === named) ?? null,
      taken: mine[0] ?? null,
      alsoAt: mine.slice(1).map((one) => body(one.body)!),
      shares: mine[0]
        ? taken
            .filter((one) => one.body === named && one.economy !== of.economy)
            .map((one) => one.economy)
        : [],
    };
  });
  return [
    ...rows.filter((row) => row.taken),
    ...rows.filter((row) => !row.taken),
  ];
}

/** What a port there starts with beside the economy, the strongest first. */
const beside = (body: BuildBody, economy: string) =>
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
  body: BuildBody,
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
  const then = safe
    ? `Your ${mine} goods are on sale all the same: a port sells the goods of its two strongest economies.${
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
      ? [`its ports start with ${economyLabel(economy)}`]
      : []),
    helps.length || starts ? room : `chosen only for its ${room}`,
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
    ? `Or in orbit round the star ${name}, if it has 3 slots or more there`
    : `Or in orbit round ${name}, an ammonia world, if it has many slots there`;

/** The highest number any body could reach for it, where that is another one. */
export function mostElsewhere(
  row: Row,
): { body: string; up_to: number } | null {
  const most = row.of.places.reduce<BuildPlace | null>(
    (best, place) => (place.up_to > (best?.up_to ?? 0) ? place : best),
    null,
  );
  return most &&
    most.body !== row.body?.id &&
    most.up_to > (row.place?.up_to ?? 0)
    ? { body: most.body, up_to: most.up_to }
    : null;
}

/** "16 i comes first for 4 of them": a body has one main economy only. */
export function severalWords(
  rows: readonly Row[],
  short: (body: BuildBody) => string,
): string | null {
  const counts = new Map<BuildBody, number>();
  for (const { taken, body } of rows)
    if (!taken && body) counts.set(body, (counts.get(body) ?? 0) + 1);
  const several = [...counts].filter(([, times]) => times > 1);
  if (!several.length) return null;
  const named = inARow(
    several.map(([body, times]) => `${short(body)} comes first for ${times}`),
  );
  return `${named}. A body can have only one main economy: take it for one, and the others move to their next best.`;
}
