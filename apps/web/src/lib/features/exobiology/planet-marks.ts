// The planets the member has marked Done or Skip, on their account. All their
// commanders share them, as they do what has been sampled.
import { derived } from 'svelte/store';
import type { MarkKind, Marks as AllMarks } from '$lib/api/client';
import { createAccountMarks } from '$lib/marks/account-marks';
import {
  PERSISTENCE_KEYS,
  type ExobiologyMark,
} from '$lib/persistence/storage';
import { exobiology } from '$lib/persistence/stores';
import type { Marks } from './exobiology';

const PLANET: MarkKind = 'planet';
const planetsOf = (marks: AllMarks): Marks => (marks[PLANET] ?? {}) as Marks;

export const planetMarks = createAccountMarks({
  kinds: [PLANET],
  key: PERSISTENCE_KEYS.planetMarks,
  before: {
    read: () => ({ [PLANET]: exobiology.latest().marks }),
    write: (marks) =>
      exobiology.set({
        ...exobiology.latest(),
        marks: { ...planetsOf(marks) },
      }),
  },
});

/** What each planet is marked, by its number. */
export const markedPlanets = derived(planetMarks, ({ marks }) =>
  planetsOf(marks),
);

/** Marks planets, or takes their marks off. */
export function markPlanets(
  planets: readonly { body_id: string }[],
  as: ExobiologyMark | null,
): void {
  void planetMarks.mark(
    planets.map(({ body_id }) => ({ kind: PLANET, thing: body_id, mark: as })),
  );
}
