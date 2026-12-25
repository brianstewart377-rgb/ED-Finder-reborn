// How many people live in a system that is the member's own, and how that has
// changed since the first day the site counted it for them. In words.
import type { PopulationSince } from '$lib/api/client';
import { dayWords } from '$lib/features/ports/ports';
import { figure } from '$lib/words/figures';

export const PEOPLE_HELP =
  'As the last player who came by read it in the game. The change is from the first day the site counted it for you.';

interface Figures {
  population?: number | null;
  since?: string | null;
  population_then?: number | null;
}

/** "up 3,100 since 3 January". Null where it has not changed, or there is
 * nothing to compare it with yet. */
function change(told: Figures, now?: Date): string | null {
  const more = (told.population ?? 0) - (told.population_then ?? 0);
  if (told.population_then == null || !told.since || more === 0) return null;
  return `${more > 0 ? 'up' : 'down'} ${figure(Math.abs(more))} since ${dayWords(told.since, now)}`;
}

/** On a card of Build: "12,400 people, up 3,100 since 3 January", or the people
 * alone. */
export const peopleOnCard = (told: Figures, now?: Date): string | null =>
  told.population
    ? [`${figure(told.population)} people`, change(told, now)]
        .filter(Boolean)
        .join(', ')
    : null;

/** "12,400 people", and "up 3,100 since 3 January". Null where there is nothing
 * to say: it is not theirs, or nobody lives there. */
export function peopleSince(
  told: PopulationSince | null | undefined,
  now?: Date,
): { people: string; since: string } | null {
  if (!told?.ready || !told.mine || !told.population) return null;
  const people = `${figure(told.population)} people`;
  if (!told.since || told.population_then == null)
    return { people, since: 'counted from tonight on' };
  const changed = change(told, now);
  if (changed) return { people, since: changed };
  const day = dayWords(told.since, now);
  // Nobody has read it on another day since: there is nothing to compare yet.
  return {
    people,
    since:
      dayWords(told.read_at, now) === day
        ? `counted since ${day}`
        : `the same since ${day}`,
  };
}
