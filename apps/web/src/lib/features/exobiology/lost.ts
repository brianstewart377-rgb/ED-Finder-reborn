// What a commander's deaths took: the words of it, on My samples and on
// Home. Which samples, on which planets and what they would have paid comes from
// the site (apps/api/src/edfinder_api/exobiology/my_samples.py, `Taken`); nothing is
// worked out here but the order and the sums of a system.
import type {
  ExobiologyHolding,
  ExobiologyLostSample,
  ExobiologyNotKnown,
  ExobiologyTaken,
} from '$lib/api/client';
import { wordsForAStop } from '$lib/features/trips-ahead/trip-ahead';
import { ago } from '$lib/words/ago';
import { counted } from '$lib/words/figures';
import { inARow } from '$lib/words/in-a-row';
import { atTime } from './as-of';
import { credits, placeOf } from './my-samples';

/** Home says it for this long after the death: the evening it happened. My
 * samples goes on for as long as the site tells of it. */
export const FRESH_MS = 24 * 3_600_000;

/** So many deaths of one commander the site tells of at most (`DEATHS_MAX` in
 * my_samples.py). */
export const DEATHS_TOLD = 5;

/** What of a holding's is told, the newest first: each death that took a sample
 * which is still to be taken again. Who died again before that has more than one. */
export const takenOf = (
  holding: ExobiologyHolding | null | undefined,
): ExobiologyTaken[] =>
  (holding?.taken ?? []).filter((one) => one.taken_again < one.samples_total);

/** The newest of them, while Home says it. */
export function freshlyTaken(
  holding: ExobiologyHolding | null | undefined,
  now: Date,
): ExobiologyTaken | null {
  const [newest] = takenOf(holding)
    .filter((one) => {
      const since = now.valueOf() - Date.parse(one.at);
      return since >= 0 && since <= FRESH_MS;
    })
    .toSorted((one, other) => Date.parse(other.at) - Date.parse(one.at));
  return newest ?? null;
}

/** What the same commander's deaths before that one took, and is still to be taken
 * again. */
export type Earlier = Readonly<{ deaths: number; left: number }>;
export function earlierThan(
  newest: ExobiologyTaken,
  holding: ExobiologyHolding | null | undefined,
): Earlier {
  const before = takenOf(holding).filter(
    (one) =>
      one.journal_fid === newest.journal_fid &&
      Date.parse(one.at) < Date.parse(newest.at),
  );
  return {
    deaths: before.length,
    left: before.reduce(
      (sum, one) => sum + one.samples_total - one.taken_again,
      0,
    ),
  };
}

/** The last one that the site tells of: what a death before it took is not on the
 * page. */
export const isLastTold = (
  taken: ExobiologyTaken,
  all: readonly ExobiologyTaken[],
): boolean => {
  const theirs = all.filter((one) => one.journal_fid === taken.journal_fid);
  return theirs.length >= DEATHS_TOLD && theirs.at(-1) === taken;
};

/** What it means that they were lost, and no more than that: a lost planet only
 * stops counting as sampled. Targets lists it when it is within a search from
 * where they are, and for the life that is looked for. */
export const AGAIN_WORDS =
  'They no longer count as sampled, so Targets offers them again when you search near them. When you are back in the system, the plugin names the planet and says “lost before”.';

/** "4 minutes ago", and from two days on "on 22 December, 20:00". */
function when(taken: Pick<ExobiologyTaken, 'at'>, now: Date): string {
  const since = now.valueOf() - Date.parse(taken.at);
  return since >= 0 && since < 48 * 3_600_000
    ? ago(taken.at, now.valueOf())
    : `on ${atTime(taken.at, now)}`;
}

/** "Lost when you died 4 minutes ago". */
export const lostHeading = (
  taken: Pick<ExobiologyTaken, 'at' | 'commander'>,
  now: Date,
): string => `Lost when ${taken.commander ?? 'you'} died ${when(taken, now)}`;

/** The same for the deaths of which the site had no time to work out what they
 * took, the newest first. */
export const notKnownHeading = (
  deaths: readonly ExobiologyNotKnown[],
  now: Date,
): string =>
  deaths.length === 1
    ? lostHeading(deaths[0], now)
    : `Lost in ${deaths.length} deaths, the newest ${when(deaths[0], now)}`;

/** What is said of them, and no figure: part of it may have been sold before. The
 * page asks again by itself (carried.svelte.ts). */
export const NOT_KNOWN_WORDS =
  'This could not be worked out just now. ED-Finder first looks for missing parts of the journals, and that took too long. This page tries again by itself.';

/** The same on the Map, under how many were lost. */
export const NOT_KNOWN_SHORT =
  'What a death took could not be worked out just now: there may be more.';

/** And of what is on board, where the same took too long. */
export const NOT_CHECKED_WORDS =
  'Some of this may be sold already. ED-Finder could not look for missing parts of the journals in time. This page tries again by itself.';

/** The same on Home, where there is room for one line. */
export const NOT_CHECKED_SHORT =
  'Some of it may be sold: ED-Finder could not look for missing parts of the journals just now.';

/** "3 samples that would have paid 115 M." */
export function lostSum(taken: ExobiologyTaken): string {
  const { samples_total: all, worth_cr: worth, at_least: least } = taken;
  const paid = `${least ? 'at least ' : ''}${credits(worth)}`;
  return `${counted(all, 'sample')} that would have paid ${paid}.`;
}

/** "3 samples, 115 M", beside the heading of one that is folded; and of which so many
 * are still to be taken again, once some are. */
export function lostInFew(taken: ExobiologyTaken): string {
  const { samples_total: all, taken_again: again } = taken;
  const sum = `${counted(all, 'sample')}, ${taken.at_least ? 'at least ' : ''}${credits(taken.worth_cr)}`;
  return again > 0 ? `${sum}, ${all - again} to take again` : sum;
}

/** What else went, or did not. */
export const lostBeside = (taken: ExobiologyTaken): string => {
  const who = taken.commander ? 'They' : 'You';
  const whose = taken.commander ? 'their' : 'your';
  return taken.ship_lost
    ? `The ship went too, and with it the scans ${who.toLowerCase()} had not sold.`
    : `${who} were on foot or in the SRV, and kept ${whose} scans.`;
};

/** What is said under the list, where it applies. `lastTold`: see `isLastTold`. */
export function lostNotes(taken: ExobiologyTaken, lastTold = false): string[] {
  const { taken_again: again, samples_total: all, older = 0 } = taken;
  const who = taken.commander ? 'they' : 'you';
  return [
    ...(again > 0
      ? [
          `${again} of the ${all} ${who} have sampled again since: ${again === 1 ? 'it is' : 'they are'} ticked.`,
        ]
      : []),
    ...(older > 0
      ? [
          `${counted(older, 'older sample')} ${older === 1 ? 'is' : 'are'} not counted: part of ${taken.commander ? 'their' : 'your'} journals from before the death is missing, and ${older === 1 ? 'it' : 'they'} may have been sold.`,
        ]
      : []),
    ...(taken.samples.length < all
      ? [`The best paid ${taken.samples.length} of ${all} are listed.`]
      : []),
    ...(lastTold
      ? [
          `Only the last ${DEATHS_TOLD} deaths are shown. What an older one took no longer counts as sampled either.`,
        ]
      : []),
  ];
}

export type LostKind = Readonly<{
  name: string;
  /** "95.1 M", or "not known". */
  worth: string;
  again: boolean;
}>;
export type LostPlanet = Readonly<{
  /** "Planet D 4", as the list of samples calls it. */
  planet: string;
  kinds: readonly LostKind[];
}>;
export type LostSystem = Readonly<{
  id64: string;
  /** Null where the member's journals do not name it. */
  name: string | null;
  /** What the page calls it. */
  called: string;
  planets: readonly LostPlanet[];
  /** What is still to be taken again there would have paid. */
  leftCr: number;
  /** How many are still to be taken again there. */
  left: number;
}>;

const worthOfLost = (sample: ExobiologyLostSample): string =>
  typeof sample.value_cr === 'number' ? credits(sample.worth_cr) : 'not known';

/** The samples by system and planet. The system with the most still to take
 * again first, and one where all is taken again last; within one, as the site
 * gave them: the best paid first. */
export function lostBySystem(taken: ExobiologyTaken): LostSystem[] {
  const found = new Map<
    string,
    {
      name: string | null;
      called: string;
      planets: Map<string, LostKind[]>;
      leftCr: number;
      left: number;
    }
  >();
  for (const sample of taken.samples) {
    const { system, planet } = placeOf(sample);
    const one = found.get(sample.system_id64) ?? {
      name: sample.system_name ?? null,
      called: system,
      planets: new Map<string, LostKind[]>(),
      leftCr: 0,
      left: 0,
    };
    found.set(sample.system_id64, one);
    const again = sample.taken_again === true;
    one.planets.set(planet, [
      ...(one.planets.get(planet) ?? []),
      { name: sample.name, worth: worthOfLost(sample), again },
    ]);
    if (!again) {
      one.leftCr += sample.worth_cr;
      one.left += 1;
    }
  }
  return [...found]
    .map(([id64, one]) => ({
      id64,
      name: one.name,
      called: one.called,
      planets: [...one.planets].map(([planet, kinds]) => ({ planet, kinds })),
      leftCr: one.leftCr,
      left: one.left,
    }))
    .toSorted(
      (one, other) =>
        Number(other.left > 0) - Number(one.left > 0) ||
        other.leftCr - one.leftCr,
    );
}

/** The system as a stop, in EDMC or of a planned trip: what is to be sampled
 * again there are its words. None where its name is not known, or nothing is
 * left to take there. */
export function takeAgainStop(
  system: LostSystem,
): { system_id64: string; system: string; words: string } | null {
  if (!system.name || system.left === 0) return null;
  const planets = system.planets
    .map(({ planet, kinds }) => ({
      planet: planet.replace(/^Planet /u, ''),
      kinds: kinds.filter((one) => !one.again).map((one) => one.name),
    }))
    .filter((one) => one.kinds.length > 0)
    .map(({ planet, kinds }) =>
      planet ? `${inARow(kinds)} on ${planet}` : inARow(kinds),
    );
  return {
    system_id64: system.id64,
    system: system.name,
    words: wordsForAStop(`Sample again: ${planets.join('; ')}`),
  };
}

/** One line for Home: "You died 4 minutes ago and lost 3 samples that would
 * have paid 115 M, in 2 systems. From an earlier death, 2 samples are still to be
 * taken again too." */
export function lostInShort(
  taken: ExobiologyTaken,
  now: Date,
  { deaths, left }: Earlier = { deaths: 0, left: 0 },
): string {
  const systems = lostBySystem(taken);
  const where =
    taken.samples.length < taken.samples_total
      ? ''
      : systems.length === 1
        ? ` in ${systems[0].called}`
        : ` in ${counted(systems.length, 'system')}`;
  const sum = lostSum(taken).replace(/\.$/u, '');
  const before = deaths
    ? ` From ${deaths === 1 ? 'an earlier death' : `${deaths} earlier deaths`}, ${counted(left, 'sample')} ${left === 1 ? 'is' : 'are'} still to be taken again too.`
    : '';
  return `${taken.commander ?? 'You'} died ${when(taken, now)} and lost ${sum}${where}.${before}`;
}
