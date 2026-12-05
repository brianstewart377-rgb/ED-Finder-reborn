import { get } from 'svelte/store';
import type { ExploreSystem, WatchlistEntry } from '$lib/api/client';
import { snapshotDistanceReference } from '$lib/persistence/storage';
import type {
  CompareEntry,
  PersistedStore,
  PinnedEntry,
} from '$lib/persistence/storage';
import { COMPARE_MAX } from './compare-metrics';

type SelectionResult = { selected: boolean; error: string | null };
const saveError =
  'Your shortlist could not be saved in this browser. Check browser storage before leaving this page.';

/**
 * A saved system as it is saved again. Where its distance was measured from
 * is said outright, null when the save does not say; everything else stays
 * as it was saved.
 */
function withSavedReference(snapshot: CompareEntry): CompareEntry {
  return {
    ...snapshot,
    distance_reference: snapshotDistanceReference(snapshot),
  };
}

/**
 * Snapshot a Find result for pin/compare: the system's own facts, and where
 * its distance was measured from, so that a later comparison only sets
 * distances side by side when they were measured from the same system.
 */
export function snapshotFromExplore(system: ExploreSystem): CompareEntry {
  // A result of Find by economy carries its card, which is worked out
  // afresh with every answer: it is not kept with a pin or a comparison.
  const kept: ExploreSystem & { card?: unknown } = { ...system };
  delete kept.card;
  return {
    ...kept,
    name: system.name?.trim() || `System ${system.id64}`,
    distance_reference: system.distance_reference ?? null,
  };
}

export function snapshotFromPin(pin: PinnedEntry): CompareEntry {
  return withSavedReference({
    ...pin,
    captured_at:
      pin.captured_at === undefined ? pin.pinned_at : pin.captured_at,
    coords: pin.coords ?? {
      x: pin.x ?? null,
      y: pin.y ?? null,
      z: pin.z ?? null,
    },
    // Legacy pin.economy is a suggestion, not the system's current economy.
    primaryEconomy: pin.primaryEconomy ?? pin.primary_economy ?? null,
  });
}

export function snapshotFromWatchlist(entry: WatchlistEntry): CompareEntry {
  return withSavedReference({
    id64: entry.system_id64,
    name: entry.name,
    coords: { x: entry.x ?? null, y: entry.y ?? null, z: entry.z ?? null },
    population: entry.population,
    is_colonised: entry.is_colonised,
  });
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

export function togglePin(
  store: PersistedStore<PinnedEntry[]>,
  snapshot: CompareEntry,
): SelectionResult {
  const entries = get(store).value;
  const exists = entries.some((entry) => entry.id64 === snapshot.id64);
  const coords =
    snapshot.coords && typeof snapshot.coords === 'object'
      ? (snapshot.coords as Record<string, unknown>)
      : {};
  const pin: PinnedEntry = {
    ...snapshot,
    captured_at:
      snapshot.captured_at === undefined
        ? new Date().toISOString()
        : snapshot.captured_at,
    x: coords.x ?? null,
    y: coords.y ?? null,
    z: coords.z ?? null,
    economy: snapshot.economy_suggestion ?? snapshot.primaryEconomy ?? null,
    pinned_at: new Date().toISOString(),
  };
  const saved = store.set(
    exists
      ? entries.filter((entry) => entry.id64 !== snapshot.id64)
      : [pin, ...entries],
  );
  return {
    selected: get(store).value.some((entry) => entry.id64 === snapshot.id64),
    error: saved ? null : saveError,
  };
}
