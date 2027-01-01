// The targets that "Fly these tonight" leaves out until it is told to take them
// too: those where they would most likely find nothing. It goes by the chance and
// not by the pay, for one that pays little can be sure and lie on the way.
import type { ExobiologyStop, ExobiologyTarget } from '$lib/api/client';
import { noneThere } from './what-is-left';

/** A system is poor under this chance of finding any of it. */
const POOR = 1 / 6;
export const POOR_IN_WORDS = 'a chance under 1 in 6 of finding any';

/** By all their planets together: four of 15% are no poor stop. One where nobody
 * has measured how often it is there is not known to be. */
export const isPoor = (open: readonly ExobiologyTarget[]): boolean =>
  open.every(({ evidence }) => evidence === 'known') &&
  1 - noneThere(open) < POOR;

/** A planet to land on before going on to any other target, for who is in its system:
 * not where they would most likely find nothing, or nobody knows how likely it is. */
export const isWorthALanding = (one: ExobiologyTarget): boolean =>
  one.evidence === 'known' && !isPoor([one]);

/** The systems of these that are poor. None where there is nothing better. */
export function poorOnes(
  stops: readonly Readonly<{
    stop: ExobiologyStop;
    open: readonly ExobiologyTarget[];
  }>[],
): ReadonlySet<string> {
  const poor = stops.filter(({ open }) => isPoor(open));
  return new Set(
    poor.length < stops.length ? poor.map(({ stop }) => stop.system.id64) : [],
  );
}
