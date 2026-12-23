// Under a criminal faction the game turns the builds that add to security
// round (its update of 9 December 2026, by Frontier's notes). Which of them,
// and by how much, waits for a look in the game, so Plan's figure stays as it
// is and says so where it may be wrong.
import type { SystemFaction } from '$lib/api/client';
import { governmentInGame } from '$lib/domain/game-words';
import { conflicts } from '$lib/features/factions/factions';

export const SECURITY_NOTE =
  'Under a criminal faction this figure may be turned round; it waits for a check in the game.';

/** Whether a criminal faction runs the system, or may: it fights for control
 * now, or nobody lives there yet and who will run it is not known. */
export function mayBeCriminal(factions: readonly SystemFaction[]): boolean {
  const criminals = factions
    .filter(({ government }) => governmentInGame(government) === 'Criminal')
    .map(({ name }) => name);
  const ruler = factions.find(({ controlling }) => controlling);
  return (
    !ruler ||
    criminals.includes(ruler.name) ||
    conflicts(factions).some(
      ({ forControl, between }) =>
        forControl && between.some((name) => criminals.includes(name)),
    )
  );
}
