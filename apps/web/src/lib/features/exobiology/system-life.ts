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

/** What became of what they sampled there, on whichever PC: "You sampled Stratum
 * Tectonicas: sold", "You sampled Stratum Tectonicas and Bacterium Aurasus: on
 * board". Kinds that went different ways are said apart. Null where nothing says. */
export function sampledBefore(one: ExobiologyPlanetLife): string | null {
  const kinds = one.sampled_kinds ?? [];
  if (kinds.length === 0) return null;
  const fates = [...new Set(kinds.map(({ fate }) => fate))];
  const each = fates.map(
    (fate) =>
      `${inARow(kinds.filter((kind) => kind.fate === fate).map(({ name }) => name))}: ${FATES[fate]}`,
  );
  return `You sampled ${each.join('; ')}`;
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
