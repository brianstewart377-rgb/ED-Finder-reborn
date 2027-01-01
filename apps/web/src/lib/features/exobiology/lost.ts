// What a commander's last death took: the words of it, on My samples and on
// Home. Which samples, on which planets and what they would have paid comes from
// the site (apps/api/src/edfinder_api/exobiology/my_samples.py, `Taken`); nothing is
// worked out here but the order and the sums of a system.
import type {
  ExobiologyHolding,
  ExobiologyLostSample,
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

/** What of a holding's is told: a death that took a sample which is still to be
 * taken again. */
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

/** What it means that they were lost, and no more than that: a lost planet only
 * stops counting as sampled. Targets lists it when it is within a search from
 * where they are, and for the life that is looked for. */
export const AGAIN_WORDS =
  'They count as not sampled again: Targets offers them when you search near them, and the plugin says “lost before” when you are back there.';

/** "4 minutes ago", and from two days on "on 22 December, 20:00". */
function when(taken: ExobiologyTaken, now: Date): string {
  const since = now.valueOf() - Date.parse(taken.at);
  return since >= 0 && since < 48 * 3_600_000
    ? ago(taken.at, now.valueOf())
    : `on ${atTime(taken.at, now)}`;
}

/** "Lost when you died 4 minutes ago". */
export const lostHeading = (taken: ExobiologyTaken, now: Date): string =>
  `Lost when ${taken.commander ?? 'you'} died ${when(taken, now)}`;

/** "3 samples that would have paid 115 M." */
export function lostSum(taken: ExobiologyTaken): string {
  const { samples_total: all, worth_cr: worth, at_least: least } = taken;
  const paid = `${least ? 'at least ' : ''}${credits(worth)}`;
  return `${counted(all, 'sample')} that would have paid ${paid}.`;
}

/** What else went, or did not. */
export const lostBeside = (taken: ExobiologyTaken): string => {
  const who = taken.commander ? 'They' : 'You';
  const whose = taken.commander ? 'their' : 'your';
  return taken.ship_lost
    ? `The ship went too, and with it the scans ${who.toLowerCase()} had not sold.`
    : `${who} were on foot or in the SRV, and kept ${whose} scans.`;
};

/** What is said under the list, where it applies. */
export function lostNotes(taken: ExobiologyTaken): string[] {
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
 * have paid 115 M, in 2 systems." */
export function lostInShort(taken: ExobiologyTaken, now: Date): string {
  const systems = lostBySystem(taken);
  const where =
    taken.samples.length < taken.samples_total
      ? ''
      : systems.length === 1
        ? ` in ${systems[0].called}`
        : ` in ${counted(systems.length, 'system')}`;
  const sum = lostSum(taken).replace(/\.$/u, '');
  return `${taken.commander ?? 'You'} died ${when(taken, now)} and lost ${sum}${where}.`;
}
