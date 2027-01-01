/**
 * The rare stars and Earth-like worlds of the Map's Exploring view: which systems have
 * one, what a system's card says of it, and how far what is known goes.
 *
 * They come from two places, and the page always says which. Near the commander: the
 * site's list, which goes as far from where people live as `band_ly`
 * (apps/api/src/edfinder_api/rare_stars.py). Anywhere: what they scanned themselves in
 * the days of the view (.../journal/on_map.py). A system that is on neither is never
 * said to have none.
 */
import type { OnMapFound, RareStars } from '$lib/api/client';
import { listed } from '$lib/features/exobiology/exobiology';
import type { MapSystem } from '$lib/galaxy-map/map-content';
import { apart, type Place } from '$lib/spatial/apart';
import { counted, figure } from '$lib/words/figures';
import type { CardLine } from './card-lines';

export const RARE = [
  'neutron',
  'black-hole',
  'white-dwarf',
  'earth-like',
] as const;
export type RareKind = (typeof RARE)[number];
export const isRare = (sign: string): sign is RareKind =>
  RARE.some((kind) => kind === sign);

const NAMES: Readonly<Record<RareKind, readonly [string, string]>> = {
  neutron: ['neutron star', 'neutron stars'],
  'black-hole': ['black hole', 'black holes'],
  'white-dwarf': ['white dwarf', 'white dwarfs'],
  'earth-like': ['Earth-like world', 'Earth-like worlds'],
};

/** What a jet does to the next jump, and to the ship. */
const jet = (times: string): string =>
  `Fly through one of its jets in supercruise and your next jump goes ${times} as far`;
const RISK =
  'Risky: a jet throws the ship about and wears its drive. Drop out of supercruise in one and it can wreck the ship';
const USE: Readonly<Record<RareKind, readonly string[]>> = {
  neutron: [jet('4 times'), RISK],
  'black-hole': ['Only a sight: it gives the ship nothing'],
  'white-dwarf': [jet('one and a half times'), RISK],
  'earth-like': [],
};

export type RareOf = Readonly<{
  kind: RareKind;
  many: number;
  /** Whether it is the star they arrive at; null where that is not known. */
  arrival: boolean | null;
  /** On the site's list, and scanned by them in the days of the view. */
  listed: boolean;
  scanned: boolean;
}>;
export type RareSystemHere = Readonly<{
  id64: string;
  name: string | null;
  place: Place | null;
  star: string | null;
  kinds: readonly RareOf[];
}>;

/** What both say, each system once: what is near first, as the site lists it, and then
 * what they scanned, the newest first. */
export function rareSystems(
  near: RareStars | null,
  found: Pick<OnMapFound, 'rare' | 'places'> | null,
): RareSystemHere[] {
  const all = new Map<string, RareSystemHere>();
  for (const { system_id64: id64, name, x, y, z, star, kinds } of near?.shown ??
    [])
    all.set(id64, {
      id64,
      name,
      place: { x, y, z },
      star,
      kinds: kinds.map((one) => ({ ...one, listed: true, scanned: false })),
    });
  for (const { system_id64: id64, kinds } of found?.rare.shown ?? []) {
    const before = all.get(id64);
    const place = found!.places[id64] ?? null;
    const theirs = (kind: RareKind) => kinds.find((one) => one.kind === kind);
    all.set(id64, {
      id64,
      name: before?.name ?? place?.name ?? null,
      place: before?.place ?? place,
      star: before?.star ?? place?.star ?? null,
      kinds: [
        ...(before?.kinds.map((one) => {
          const own = theirs(one.kind);
          return own
            ? {
                ...one,
                many: Math.max(one.many, own.many),
                arrival: one.arrival ?? own.arrival,
                scanned: true,
              }
            : one;
        }) ?? []),
        ...kinds
          .filter(({ kind }) => !before?.kinds.some((one) => one.kind === kind))
          .map((one) => ({ ...one, listed: false, scanned: true })),
      ],
    });
  }
  return [...all.values()];
}

/** "Neutron star", "2 white dwarfs". */
export function rareInWords({
  kind,
  many,
}: Pick<RareOf, 'kind' | 'many'>): string {
  const [one, more] = NAMES[kind];
  return many > 1
    ? counted(many, one, more)
    : `${one[0].toUpperCase()}${one.slice(1)}`;
}

/** What the card says of one: where in the system, who says so, and what it is good for. */
export function rareLine(one: RareOf): CardLine {
  const star = one.kind !== 'earth-like';
  const where = !star
    ? null
    : one.arrival === null
      ? 'Whether it is the star you arrive at is not known'
      : one.arrival
        ? 'The star you arrive at'
        : 'Not the star you arrive at: it is further in';
  return {
    sign: one.kind,
    title: rareInWords(one),
    planet: null,
    says: [
      ...(where ? [where] : []),
      one.scanned ? 'You scanned it' : 'From ED-Finder’s list',
      ...USE[one.kind],
    ],
  };
}

/** What to say of it in EDMC, when they fly there. */
export const rareToDo = (one: RareOf): string =>
  `${rareInWords(one)}${one.kind === 'neutron' || one.kind === 'white-dwarf' ? ': it can boost the next jump. Its jets are risky' : ''}`;

/** How what is near them is known. */
export type NearAsked = 'waiting' | 'failed' | 'there';

const OWN = 'On the map: only those you scanned in these days.';

/** Where the signs come from and where that ends, in as few words as it takes. */
export function rareNote(
  me: MapSystem | null,
  near: RareStars | null,
  asked: NearAsked,
): string | null {
  if (!me)
    return `Where you are is not known, so neither is what is near you. ${OWN}`;
  if (asked === 'failed')
    return `Just now ED-Finder’s list could not be read, so what is near you is not known. ${OWN}`;
  if (!near) return null;
  if (!near.kept)
    return `ED-Finder is writing its list of stars again, so what is near you is not known yet. ${OWN}`;
  const band = `${figure(near.band_ly, 0)} ly`;
  const { people_ly: people } = near;
  if (near.searched_ly === 0)
    return `You are ${people === null ? 'far' : `${figure(people, 0)} ly`} from where people live, and ED-Finder’s list ends at ${band}. So what is near you is not known. ${OWN}`;
  const reach = `${figure(near.searched_ly, 0)} ly`;
  const more = near.totals.flatMap(({ kind, systems }) => {
    const shown = near.shown.filter(({ kinds }) =>
      kinds.some((one) => one.kind === kind),
    ).length;
    return systems > shown
      ? [`${figure(shown)} of ${figure(systems)} ${NAMES[kind][1]}`]
      : [];
  });
  return [
    people !== null && people + near.searched_ly > near.band_ly
      ? `Within ${reach} of you, as far as ED-Finder’s list goes: ${band} from where people live. What is past that is not known.`
      : `Within ${reach} of you, from ED-Finder’s list.`,
    more.length > 0 && `The nearest ${listed(more, 'and')}.`,
    near.not_known > 0 &&
      `${figure(near.not_known)} of the ${counted(near.systems, 'system')} there ${near.not_known === 1 ? 'has' : 'have'} no star on record.`,
    near.updating && 'The list is being written again, so some can be missing.',
    'Elsewhere: only those you scanned in these days.',
  ]
    .filter(Boolean)
    .join(' ');
}

/** The nearest system with each kind, the nearest first. */
export function nearestOfEach(
  systems: readonly RareSystemHere[],
  me: Place | null,
): Readonly<{ system: RareSystemHere; one: RareOf; ly: number }>[] {
  if (!me) return [];
  const placed = systems
    .filter(({ place }) => place !== null)
    .map((system) => ({ system, ly: apart(me, system.place!) }))
    .toSorted((one, other) => one.ly - other.ly);
  return RARE.flatMap((kind) => {
    const found = placed.find(({ system }) =>
      system.kinds.some((one) => one.kind === kind),
    );
    return found
      ? [
          {
            ...found,
            one: found.system.kinds.find((one) => one.kind === kind)!,
          },
        ]
      : [];
  }).toSorted((one, other) => one.ly - other.ly);
}
