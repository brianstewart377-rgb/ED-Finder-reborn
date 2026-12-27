// The words of "Not reported": systems whose number is missing from the galaxy
// data although a higher one is known (apps/api/src/edfinder_api/exobiology/
// unreported.py). Only their box is known, so no distance is said as if it were
// exact; and nobody having reported one is not nobody having been there.
import type {
  ExobiologyUnreported,
  ExobiologyUnreportedBox,
  RouteStop,
} from '$lib/api/client';
import { figure } from '$lib/words/figures';
import { howFar, type Marks } from './exobiology';

/** How many boxes the list opens with, and how many names in each. */
export const FIRST_BOXES = 6;
export const FIRST_NAMES = 3;

export const HOW_KNOWN =
  'The game numbers the systems of each part of space, from 0. Where number 15 has been reported and number 3 has not, number 3 is almost surely there. Somebody may still have been there without sending it in.';
/** Counted for this; the figures are in unreported.py too. */
export const WHY_THESE =
  '119 of 1,446 systems with a c like these had one that Targets would list: 7 to 10 in 100. They were counted in six places, 5,000 to 16,000 ly from Sol, among systems that have been reported. With a K star it was 96 of 1,072. In a system with a d in its name, F and K stars are the ones to scan: 67 of 602.';

/** Each box with what is still to do there; one with nothing left is gone, but
 * where the marked ones are asked for. */
export const stillToDo = (
  { boxes }: ExobiologyUnreported,
  marks: Marks,
  withMarked = false,
) =>
  boxes
    .map((box) => ({
      box,
      systems: box.systems.filter(({ id64 }) => withMarked || !marks[id64]),
    }))
    .filter(({ systems }) => systems.length > 0);

/** The systems of a box as stops for EDMC, which shows the words with each: those
 * that are not marked. Where they are is not known, so EDMC says no distance. */
export const asStops = (
  systems: ExobiologyUnreportedBox['systems'],
  marks: Marks,
): RouteStop[] =>
  systems
    .filter(({ id64 }) => !marks[id64])
    .map(({ id64, name }) => ({
      system_id64: id64,
      system: name,
      words: 'Nobody has reported it',
    }));

/** To a system of it, as well as that is known. */
export function aboutHowFar(
  { distance_ly }: ExobiologyUnreportedBox,
  giveOrTake: number,
): string {
  const about = Math.round(distance_ly);
  return about > giveOrTake
    ? `About ${about} ly away, give or take ${giveOrTake}`
    : `Within ${about + giveOrTake} ly or so`;
}

/** Where people live near, somebody has more often been there already. */
export const peopleLive = ({ people_ly: ly }: ExobiologyUnreportedBox) =>
  typeof ly === 'number'
    ? `The nearest people live about ${howFar(ly)} away.`
    : '';

/** "14 of its first 15 are not reported": the number is the highest known one. */
export const howMany = ({ missing, highest }: ExobiologyUnreportedBox) =>
  `${figure(missing)} of its first ${figure(highest)} ${missing === 1 ? 'is' : 'are'} not reported`;

/** With nothing to list. */
export const nothingNear = ({ start, radius_ly }: ExobiologyUnreported) =>
  `None is known within ${radius_ly} ly of ${start.name}. Nearly every system there has been reported, or too few to tell which are missing. In and near a nebula the names cannot be worked out.`;
