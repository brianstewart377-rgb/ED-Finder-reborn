import { get } from 'svelte/store';
import type { ExploreSystem } from '$lib/api/client';
import type { CompareEntry, PersistedStore } from '$lib/persistence/storage';
import { COMPARE_MAX } from './compare-metrics';

type SelectionResult = { selected: boolean; error: string | null };
const saveError =
  'Your shortlist could not be saved in this browser. Check browser storage before leaving this page.';

/**
 * Snapshot a Find result for comparing: the system's own facts, and where
 * its distance was measured from, so that a later comparison only sets
 * distances side by side when they were measured from the same system.
 */
export function snapshotFromExplore(system: ExploreSystem): CompareEntry {
  // A result of Find by economy carries its card, which is worked out
  // afresh with every answer: it is not kept with a comparison.
  const kept: ExploreSystem & { card?: unknown } = { ...system };
  delete kept.card;
  return {
    ...kept,
    name: system.name?.trim() || `System ${system.id64}`,
    distance_reference: system.distance_reference ?? null,
  };
}

/** Retain complete snapshots so a different Finder search never loses facts. */
export function toggleComparison(
  store: PersistedStore<CompareEntry[]>,
  snapshot: CompareEntry,
): SelectionResult {
  const entries = get(store).value;
  const exists = entries.some((entry) => entry.id64 === snapshot.id64);
  if (!exists && entries.length >= COMPARE_MAX) {
    return {
      selected: false,
      error: `Comparison is full (max ${COMPARE_MAX}). Remove a system first.`,
    };
  }
  const saved = store.set(
    exists
      ? entries.filter((entry) => entry.id64 !== snapshot.id64)
      : [
          ...entries,
          {
            ...snapshot,
            captured_at:
              snapshot.captured_at === undefined
                ? new Date().toISOString()
                : snapshot.captured_at,
          },
        ],
  );
  return {
    selected: get(store).value.some((entry) => entry.id64 === snapshot.id64),
    error: saved ? null : saveError,
  };
}
