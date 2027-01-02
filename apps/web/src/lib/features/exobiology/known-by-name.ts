// The words of "Known by name only": systems with a name and a place on record, and no
// star and no planet (apps/api/src/edfinder_api/exobiology/known_by_name.py). Their place
// is exact, so there is a distance; but that nothing is on record is not that nobody was
// there.
import type { ExobiologyUnreported, TripAheadStop } from '$lib/api/client';
import { figure } from '$lib/words/figures';
import { counted } from './my-samples';

type ByName = NonNullable<ExobiologyUnreported['by_name']>;
export type KnownSystem = ByName['systems'][number];

/** Why they are known, and what that does not say. */
export const NOBODY_THERE =
  'A name and a place come in when somebody plots a route past a system, so nobody has to have stopped there. But one who flies without EDMC or another program that sends what it sees leaves no trace. Only the game can tell you that you are the first.';
/** Counted for this; the figures are in unreported.py. */
export const WHY_THESE =
  'It goes by the letter in the name: c first, then d, then b, and of each the nearest first. Of systems with planets on record, one that Targets would list was in 119 of 1,446 with a c in the name, 106 of 1,389 with a d and 95 of 1,958 with a b. With a c and a K star it was 96 of 1,072, and with a d and an F or K star 67 of 602.';

const many = ({ total, more }: ByName): string =>
  `${more ? 'More than ' : ''}${counted(total, 'system')}`;

/** "63 systems within 50 ly of Sol are known by name only" */
export const inAll = (known: ByName, start: string): string =>
  `${many(known)} within ${known.radius_ly} ly of ${start} ${known.total === 1 && !known.more ? 'is' : 'are'} known by name only`;

/** Which of them are listed, and what is left out. Null where that is all of them. */
export function whatIsListed(known: ByName): string | null {
  const { total, systems, locked } = known;
  const parts = [
    ...(systems.length < total
      ? [`The best ${systems.length} are listed`]
      : []),
    ...(locked
      ? [
          `${figure(locked)} more ${locked === 1 ? 'needs' : 'need'} a permit and ${locked === 1 ? 'is' : 'are'} left out`,
        ]
      : []),
  ];
  return parts.length ? `${parts.join('. ')}.` : null;
}

/** What to look for there, by the letter in its name: the counts are in
 * `WHY_THESE`. */
const ON_CARD: Readonly<Record<string, string>> = {
  c: 'Look for an orange star (K)',
  d: 'Look for an orange (K) or yellow-white (F) star',
  b: 'A long shot: about 1 in 20, any star',
};
export const starOnCard = ({ letter }: KnownSystem): string | null =>
  (letter && ON_CARD[letter]) || null;

const STARS: Readonly<Record<string, string>> = {
  c: 'a K star',
  d: 'an F or K star',
};
/** As a stop of a trip: EDMC shows the words there. */
export function asStop({ id64, name, letter }: KnownSystem): TripAheadStop {
  const star = letter ? STARS[letter] : undefined;
  return {
    system_id64: id64,
    system: name,
    words: `Known by name only${star ? `. Worth the full scan if it has ${star}` : ''}`,
  };
}
