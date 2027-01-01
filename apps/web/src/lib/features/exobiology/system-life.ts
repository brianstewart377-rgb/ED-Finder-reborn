// What lives in one system, in words: one line for the whole of it, and one for
// each planet, in the same figures as the targets and EDMC have.
import type {
  ExobiologyPlanetLife,
  ExobiologySystemLife,
  ExobiologyTarget,
} from '$lib/api/client';
import { figure } from '$lib/words/figures';
import {
  chanceText,
  eachWithItsChance,
  leading,
  paysInWords,
  paysOf,
  shortBody,
  type Pays,
} from './exobiology';
import { inARow } from '$lib/words/in-a-row';

const planets = (count: number): string =>
  `${figure(count)} planet${count === 1 ? '' : 's'}`;

/** Whether anything is said to live there: by its count, or by its chance. */
const hasLife = ({ biological_signals, target }: ExobiologyPlanetLife) =>
  Boolean(biological_signals) || target != null;

/** Those with life, and those where nobody has counted it. */
export const withLife = (life: ExobiologySystemLife): ExobiologyPlanetLife[] =>
  life.planets.filter(hasLife);
export const notCounted = (
  life: ExobiologySystemLife,
): ExobiologyPlanetLife[] => life.planets.filter((one) => !hasLife(one));

const paid = ({ all_life, target }: ExobiologyPlanetLife): Pays | null =>
  target ? paysOf(target) : (all_life ?? null);

/** "3 planets, 48 M, or 240 M with the bonus": what is left to sample. Null where
 * there is no life to speak of. */
export function lifeInAll(life: ExobiologySystemLife): string | null {
  const all = withLife(life);
  if (all.length === 0) return null;
  const left = all.filter(({ done }) => !done);
  if (left.length === 0) return `${planets(all.length)}, all sampled by you`;
  const each = left.map(paid).filter((one) => one !== null);
  const sum = (what: keyof Pays) =>
    each.reduce((total, one) => total + one[what], 0);
  return [
    `${planets(left.length)}${left.length < all.length ? ' left' : ''}`,
    ...(each.length
      ? [
          paysInWords(
            {
              least_cr: sum('least_cr'),
              most_cr: sum('most_cr'),
              least_with_bonus_cr: sum('least_with_bonus_cr'),
              most_with_bonus_cr: sum('most_with_bonus_cr'),
            },
            life.lived_in,
          ),
        ]
      : []),
  ].join(', ');
}

/** What is likely on a planet of the targets, with how sure that is. */
function likelyOn(target: ExobiologyTarget): string {
  const names = eachWithItsChance(target);
  return names.includes('%')
    ? names
    : `${names} ${chanceText(leading(target)).toLowerCase()}`;
}

/** What is on one planet: "Stratum Tectonicas and 6 more" where that is known,
 * "Stratum Tectonicas 98% and 4 more", "likely Bacterium Aurasus and 2 more", or "4
 * life signals". */
export function lifeOnPlanet(one: ExobiologyPlanetLife): string {
  const { target, biological_signals: signals } = one;
  const [first] = one.kinds;
  const [words, named] =
    first && (first.known || !target)
      ? [`${first.known ? '' : 'likely '}${first.name}`, 1]
      : target
        ? [likelyOn(target), target.kinds.length]
        : [null, 0];
  if (words === null)
    return `${figure(signals ?? 0)} life signal${signals === 1 ? '' : 's'}`;
  const more = (signals ?? 0) - named;
  return more > 0 ? `${words} and ${figure(more)} more` : words;
}

/** The name of the Life part in the address of a system's page: a link to
 * `/system?system=…#life` leads straight to it. */
export const LIFE_ID = 'life';

/** On a phone a planet's line names this many kinds before it folds: six names
 * are three lines there, and a planet rarely has more than seven. A desk has
 * room for all of them, and nothing folds. */
export const KINDS_FOLDED = 6;

export type KindsHere = Readonly<{
  /** Every kind a map or a sighting names there, as the site gives them: the best
   * paid first. */
  names: readonly string[];
  /** How many more signals the planet has than names. */
  more: number;
}>;

/** The kinds a planet is known to have, where that is more than one name. Null
 * where one line says it all (`lifeOnPlanet`): nothing is named for sure, or one
 * kind is. */
export function kindsOnPlanet(one: ExobiologyPlanetLife): KindsHere | null {
  if (!one.kinds[0]?.known) return null;
  const names = one.kinds.filter(({ known }) => known).map(({ name }) => name);
  if (names.length < 2) return null;
  return {
    names,
    more: Math.max(0, (one.biological_signals ?? 0) - names.length),
  };
}

/** The same in words. All of them: "A, B and C", or "A, B and 2 more" where not
 * every signal has a name. `folded`, where there are more than a fold and one:
 * the first few in `said`, and in `behind` how many more there are, for the key
 * that unfolds them. One name alone is never folded away. */
export function kindsInWords(
  { names, more }: KindsHere,
  folded: boolean,
): { said: string; behind: number } {
  if (folded && names.length > KINDS_FOLDED + 1)
    return {
      said: names.slice(0, KINDS_FOLDED).join(', '),
      behind: names.length - KINDS_FOLDED + more,
    };
  return {
    said: inARow(more > 0 ? [...names, `${figure(more)} more`] : names),
    behind: 0,
  };
}

/** Whether Life comes first on a phone, straight under the star: nobody lives in
 * the system, and a planet has life that is not all sampled. Where people live
 * the page is about them first. */
export function lifeComesFirst(
  life: ExobiologySystemLife | null,
  livedIn: boolean,
): boolean {
  return (
    life !== null &&
    !livedIn &&
    !life.lived_in &&
    withLife(life).some(({ done }) => !done)
  );
}

/** What one planet pays; null where nobody can say. */
export function lifePays(
  one: ExobiologyPlanetLife,
  livedIn: boolean,
): string | null {
  const pays = paid(one);
  return pays && paysInWords(pays, livedIn);
}

const FATES = {
  on_board: 'on board',
  sold: 'sold',
  lost: 'lost, so it is there to sample again',
  gone: 'no longer on board',
} as const;

type Sampled = NonNullable<ExobiologyPlanetLife['sampled_kinds']>;

/** A sample of the one the page goes by: with one commander all of them are. */
export const isTheirs = (
  { commander, journal_fid }: Sampled[number],
  whose: string | null,
): boolean => !commander || (whose !== null && journal_fid === whose);

/** What became of what they sampled there, on whichever PC: "You sampled Stratum
 * Tectonicas: sold", "You sampled Stratum Tectonicas and Bacterium Aurasus: on
 * board". Kinds that went different ways are said apart. With two commanders one is
 * named who is not `whose`, the one the page goes by: "Test Commander Two sampled…".
 * Null where nothing says. */
export function sampledBefore(
  one: ExobiologyPlanetLife,
  whose: string | null = null,
): string | null {
  const kinds = one.sampled_kinds ?? [];
  const own = kinds.filter((kind) => isTheirs(kind, whose));
  const others = kinds.filter((kind) => !isTheirs(kind, whose));
  return (
    [
      becameOf('You', own),
      ...[...new Set(others.map(({ commander }) => commander!))].map((name) =>
        becameOf(
          name,
          others.filter(({ commander }) => commander === name),
        ),
      ),
    ]
      .filter((said) => said !== null)
      .join('. ') || null
  );
}

function becameOf(who: string, kinds: Sampled): string | null {
  if (kinds.length === 0) return null;
  const fates = [...new Set(kinds.map(({ fate }) => fate))];
  const each = fates.map(
    (fate) =>
      `${inARow(kinds.filter((kind) => kind.fate === fate).map(({ name }) => name))}: ${FATES[fate]}`,
  );
  return `${who} sampled ${each.join('; ')}`;
}

/** One planet in a line, for a body's own row: "Stratum Tectonicas and 1 more, 21 M,
 * or 104 M with the bonus". Null where there is no life on it to speak of. */
export function lifeOfBody(
  life: ExobiologySystemLife,
  bodyId: string,
): string | null {
  const one = life.planets.find(({ body_id }) => body_id === bodyId);
  if (!one || !hasLife(one)) return null;
  const pays = lifePays(one, life.lived_in);
  return [lifeOnPlanet(one), ...(pays ? [pays] : [])].join(', ');
}

/** "A 5, A 11 and B 4": those nobody has counted the life of. */
export function namesOf(
  life: ExobiologySystemLife,
  bodies: readonly ExobiologyPlanetLife[],
): string {
  return inARow(
    bodies.map(({ body_name }) => shortBody({ body_name }, life.system.name)),
  );
}
