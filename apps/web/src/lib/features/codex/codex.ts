// "My codex": what the member has found, out of what there is. The site sends
// what there is and every find once; everything that is counted here follows
// from those two, for the whole galaxy or for one region of it.
//
// One entry is a colour of a species, or a thing that has no colours: a kind of
// star, a geyser, a Guardian relic. The game gives each once for every region.

import type {
  CodexColour,
  CodexFind,
  CodexPicture,
  CodexSpecies,
  ExobiologyCodex,
} from '$lib/api/client';

export type Kind = CodexSpecies['kind'];
export const LIFE: Kind = 'life';
/** The kinds, in the order the page has them. */
export const KINDS: readonly { id: Kind; text: string }[] = [
  { id: 'life', text: 'Life' },
  { id: 'geology', text: 'Geology' },
  { id: 'stars', text: 'Stars' },
  { id: 'planets', text: 'Planets' },
  { id: 'guardian', text: 'Guardian' },
  { id: 'thargoid', text: 'Thargoid' },
];

/** A colour as the page paints it (--life-... in app.css); a plain one where it
 * is not known what it looks like. */
export const paintOf = (hue: CodexColour['hue']): string =>
  hue ? `var(--life-${hue})` : 'var(--cool)';
/** The paint of an entry: of its colour, or of a species that has one look. */
export const paintOfEntry = ({
  species,
  colour,
}: Pick<Entry, 'species' | 'colour'>): string =>
  paintOf(colour ? colour.hue : species.hue);

/** What there is to show of an entry: its own picture, or its species' in the
 * colour that one is in. `shows` is the colour on it, null where the species has
 * one look, and `own` whether that is the one that was asked for: a picture of
 * another colour never goes without saying so. */
export function pictureOf({
  species,
  colour,
}: Pick<Entry, 'species' | 'colour'>): {
  picture: CodexPicture;
  shows: CodexColour | null;
  own: boolean;
} | null {
  if (colour?.picture)
    return { picture: colour.picture, shows: colour, own: true };
  const { picture, colours } = species;
  if (!picture) return null;
  const shows = colours.find((one) => one.picture?.url === picture.url) ?? null;
  // Which colour is on it is not known: it would pass for this one.
  if (colours.length > 0 && !shows) return null;
  return { picture, shows, own: colours.length === 0 };
}

export type State = 'found' | 'reported' | 'neither';
export type Shown = 'found' | 'reported' | 'all';
const RANK: Record<State, number> = { found: 0, reported: 1, neither: 2 };
const SHOWS: Record<Shown, number> = { found: 0, reported: 1, all: 2 };
/** What can be shown: `others`, where it is known what others reported. */
export const shownOf = (
  others: boolean,
): readonly { value: Shown; text: string }[] => [
  { value: 'found', text: 'Found' },
  ...(others ? [{ value: 'reported' as const, text: 'Reported too' }] : []),
  { value: 'all', text: 'All' },
];

export interface Entry {
  key: string;
  species: CodexSpecies;
  /** Null for a thing that has no colours. */
  colour: CodexColour | null;
  state: State;
}
export interface SpeciesRow {
  species: CodexSpecies;
  /** Those that are shown. */
  entries: Entry[];
  found: number;
  of: number;
}
export interface GenusRow {
  genus: string;
  species: SpeciesRow[];
  found: number;
  reported: number;
  of: number;
  /** The paint of those that are found. */
  hues: string[];
}

const NOT_TOLD = 'not told';
export const keyOf = (
  species: string,
  colour: string | null | undefined,
): string => `${species}|${colour ?? NOT_TOLD}`;

/** The catalogue in the order of its names. An old line of the journals does not
 * say which colour a find had: that is one more for its species then. */
export function everySpecies(codex: ExobiologyCodex): CodexSpecies[] {
  const all = new Map(codex.species.map((one) => [one.code, one]));
  for (const { species, colour } of codex.finds) {
    const known = all.get(species);
    if (
      known &&
      !colour &&
      known.colours.length > 0 &&
      known.colours.at(-1)!.code !== NOT_TOLD
    )
      all.set(species, {
        ...known,
        colours: [
          ...known.colours,
          { code: NOT_TOLD, name: 'Colour not told', hue: null },
        ],
      });
  }
  return [...all.values()].toSorted(
    (one, other) =>
      one.genus.localeCompare(other.genus) ||
      one.name.localeCompare(other.name),
  );
}
export const ofKind = (
  all: readonly CodexSpecies[],
  kind: Kind,
): CodexSpecies[] => all.filter((one) => one.kind === kind);

const entriesOf = (
  species: CodexSpecies,
): { key: string; colour: CodexColour | null }[] =>
  species.colours.length === 0
    ? [{ key: keyOf(species.code, null), colour: null }]
    : species.colours.map((colour) => ({
        key: `${species.code}|${colour.code}`,
        colour,
      }));

interface InRegion {
  entries: Set<string>;
  species: Set<string>;
  /** Reported there by others, and not found there. */
  reported: Set<string>;
}
/** Where each entry of a kind was found, and where it was reported. */
export interface Known {
  finds: ReadonlyMap<string, CodexFind[]>;
  reported: ReadonlyMap<string, ReadonlySet<number>>;
  regions: ReadonlyMap<number, InRegion>;
}

export function whatIsKnown(
  codex: ExobiologyCodex,
  species: readonly CodexSpecies[],
  commander: string | null,
): Known {
  const these = new Set(species.map(({ code }) => code));
  const finds = new Map<string, CodexFind[]>();
  const reported = new Map<string, Set<number>>();
  const regions = new Map<number, InRegion>();
  const regionOf = (id: number): InRegion => {
    let one = regions.get(id);
    if (!one) {
      one = { entries: new Set(), species: new Set(), reported: new Set() };
      regions.set(id, one);
    }
    return one;
  };
  for (const find of codex.finds) {
    if (!these.has(find.species)) continue;
    if (commander && find.commander_fid !== commander) continue;
    const key = keyOf(find.species, find.colour);
    const already = finds.get(key);
    if (already) already.push(find);
    else finds.set(key, [find]);
    if (find.region_id == null) continue;
    const region = regionOf(find.region_id);
    region.entries.add(key);
    region.species.add(find.species);
  }
  for (const { species: code, colour, region_id } of codex.reported ?? []) {
    if (!these.has(code)) continue;
    const key = keyOf(code, colour);
    const already = reported.get(key);
    if (already) already.add(region_id);
    else reported.set(key, new Set([region_id]));
    const region = regionOf(region_id);
    if (!region.entries.has(key)) region.reported.add(key);
  }
  for (const list of finds.values())
    list.sort((one, other) => one.first_at.localeCompare(other.first_at));
  return { finds, reported, regions };
}

export function stateOf(
  key: string,
  known: Known,
  region: number | null,
): State {
  const finds = known.finds.get(key);
  if (
    region === null
      ? finds
      : finds?.some(({ region_id }) => region_id === region)
  )
    return 'found';
  const reported = known.reported.get(key);
  return (region === null ? reported : reported?.has(region))
    ? 'reported'
    : 'neither';
}

/** The list, group by group, with as much in it as is asked for. */
export function genera(
  species: readonly CodexSpecies[],
  known: Known,
  region: number | null,
  shown: Shown,
): GenusRow[] {
  const found = new Map<string, GenusRow>();
  for (const one of species) {
    const every = entriesOf(one).map(({ key, colour }): Entry => ({
      key,
      species: one,
      colour,
      state: stateOf(key, known, region),
    }));
    let genus = found.get(one.genus);
    if (!genus) {
      genus = {
        genus: one.genus,
        species: [],
        found: 0,
        reported: 0,
        of: 0,
        hues: [],
      };
      found.set(one.genus, genus);
    }
    const mine = every.filter(({ state }) => state === 'found');
    genus.of += every.length;
    genus.found += mine.length;
    genus.reported += every.filter(({ state }) => state === 'reported').length;
    for (const each of mine) {
      const paint = paintOfEntry(each);
      if ((each.colour ?? one).hue != null && !genus.hues.includes(paint))
        genus.hues.push(paint);
    }
    const entries = every.filter(({ state }) => RANK[state] <= SHOWS[shown]);
    if (entries.length > 0)
      genus.species.push({
        species: one,
        entries,
        found: mine.length,
        of: every.length,
      });
  }
  // Those with something found come first.
  return [...found.values()]
    .filter(({ species }) => species.length > 0)
    .toSorted((one, other) => Number(other.found > 0) - Number(one.found > 0));
}

export interface Counts {
  found: number;
  of: number;
  species: number;
  ofSpecies: number;
  regions: number;
  reported: number;
}
export function counts(
  species: readonly CodexSpecies[],
  known: Known,
  region: number | null,
): Counts {
  const here = region === null ? null : known.regions.get(region);
  const everywhere = region === null;
  return {
    found: everywhere ? known.finds.size : (here?.entries.size ?? 0),
    of: species.reduce(
      (sum, { colours }) => sum + Math.max(1, colours.length),
      0,
    ),
    species: everywhere
      ? new Set([...known.finds.values()].map(([one]) => one.species)).size
      : (here?.species.size ?? 0),
    ofSpecies: species.length,
    regions: [...known.regions.values()].filter(({ entries }) => entries.size)
      .length,
    reported: everywhere
      ? [...known.reported.keys()].filter((key) => !known.finds.has(key)).length
      : (here?.reported.size ?? 0),
  };
}

/** The entries found last, each with the find that brought it. */
export function newest(
  known: Known,
  region: number | null,
  most: number,
): { key: string; find: CodexFind }[] {
  return [...known.finds]
    .flatMap(([key, finds]) => {
      const find =
        region === null
          ? finds[0]
          : finds.find(({ region_id }) => region_id === region);
      return find ? [{ key, find }] : [];
    })
    .toSorted((one, other) =>
      other.find.first_at.localeCompare(one.find.first_at),
    )
    .slice(0, most);
}

/** The species with the fewest colours still to find, and some found. In a region
 * only those count that are known to be there: many never grow in it. */
export function nearlyDone(
  species: readonly CodexSpecies[],
  known: Known,
  region: number | null,
  most: number,
): SpeciesRow[] {
  return genera(species, known, region, region === null ? 'all' : 'reported')
    .flatMap(({ species: rows }) =>
      rows.map((row) => ({ ...row, of: row.entries.length })),
    )
    .filter(({ found, of }) => found > 0 && found < of)
    .toSorted(
      (one, other) =>
        other.found / other.of - one.found / one.of ||
        other.found - one.found ||
        one.species.name.localeCompare(other.species.name),
    )
    .slice(0, most);
}

/** How deep a region is tinted: 0 for nothing found there, 4 for a lot. */
export const depthOf = (found: number): number =>
  found === 0 ? 0 : found < 4 ? 1 : found < 12 ? 2 : found < 30 ? 3 : 4;
