// The systems nobody has reported that the member has marked Done or Skip, on
// their account. Apart from the planets' marks: a page that only knows those
// goes on as it was.
import { derived } from 'svelte/store';
import type { MarkKind } from '$lib/api/client';
import { createAccountMarks } from '$lib/marks/account-marks';
import {
  PERSISTENCE_KEYS,
  type ExobiologyMark,
} from '$lib/persistence/storage';
import type { Marks } from './exobiology';

const SYSTEM: MarkKind = 'system';

export const systemMarks = createAccountMarks({
  kinds: [SYSTEM],
  key: PERSISTENCE_KEYS.systemMarks,
  // Only a member has the list, so nothing was ever marked without an account.
  before: { read: () => ({}), write: () => {} },
});

/** What each system is marked, by its number. */
export const markedSystems = derived(
  systemMarks,
  ({ marks }) => (marks[SYSTEM] ?? {}) as Marks,
);

/** Marks a system, or takes its mark off. */
export function markSystem(id64: string, as: ExobiologyMark | null): void {
  void systemMarks.mark([{ kind: SYSTEM, thing: id64, mark: as }]);
}
