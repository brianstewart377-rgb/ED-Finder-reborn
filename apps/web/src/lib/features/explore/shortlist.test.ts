import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseId64 } from '$lib/domain/id64';
import { compare, pins } from '$lib/persistence/stores';
import {
  PERSISTENCE_KEYS,
  snapshotDistanceReference,
} from '$lib/persistence/storage';
import { recorded } from './economy-fixtures';
import {
  snapshotFromExplore,
  snapshotFromPin,
  snapshotFromWatchlist,
  toggleComparison,
  togglePin,
} from './shortlist';

const system = {
  id64: parseId64('9007199254740993'),
  name: 'Test system',
  coords: { x: 1, y: 2, z: 3 },
  distance: 12,
  primaryEconomy: 'Industrial',
  elw_count: 2,
};

describe('Finder shortlist actions', () => {
  beforeEach(() => {
    localStorage.clear();
    pins.set([]);
    compare.set([]);
  });

  it('pins full snapshots newest first and removes by exact Id64', () => {
    const first = snapshotFromExplore(system);
    expect(togglePin(pins, first)).toEqual({ selected: true, error: null });
    togglePin(pins, {
      ...first,
      id64: parseId64('9007199254740992'),
      name: 'Second',
    });
    const saved = get(pins).value;
    expect(saved.map((entry) => entry.name)).toEqual(['Second', 'Test system']);
    expect(saved[1]).toMatchObject({
      x: 1,
      y: 2,
      z: 3,
      economy: 'Industrial',
    });
    expect(snapshotFromPin(saved[1])).toMatchObject({ ...first, elw_count: 2 });
    expect(togglePin(pins, first).selected).toBe(false);
    expect(get(pins).value.map((entry) => entry.id64)).toEqual([
      '9007199254740992',
    ]);
  });

  it('persists six comparison snapshots, rejects a seventh, and still removes at capacity', () => {
    for (let index = 1; index <= 6; index++) {
      expect(
        toggleComparison(compare, { ...system, id64: parseId64(String(index)) })
          .selected,
      ).toBe(true);
    }
    const before = localStorage.getItem(PERSISTENCE_KEYS.compare);
    expect(
      toggleComparison(compare, snapshotFromExplore(system)).error,
    ).toMatch(/6/);
    expect(localStorage.getItem(PERSISTENCE_KEYS.compare)).toBe(before);
    expect(
      toggleComparison(compare, { ...system, id64: parseId64('3') }).selected,
    ).toBe(false);
    expect(get(compare).value).toHaveLength(5);
    expect(get(compare).value[0]).toMatchObject({ elw_count: 2, distance: 12 });
  });

  it('adapts legacy pins and backend watchlist rows without inventing missing facts', () => {
    expect(
      snapshotFromPin({
        id64: system.id64,
        name: 'Legacy',
        pinned_at: '',
        x: 1,
        economy: 'Extraction',
      }),
    ).toMatchObject({
      id64: system.id64,
      name: 'Legacy',
      primaryEconomy: null,
      coords: { x: 1, y: null, z: null },
    });
    const snapshot = snapshotFromWatchlist({
      system_id64: system.id64,
      name: system.name,
      added_at: '2026-09-21T00:00:00Z',
      population: 0,
      // What the watchlist once sent of the old Find's scores is not kept.
      score: 30,
      archetype_score: 70,
      primary_archetype: 'agri_hub',
      economy_suggestion: 'Agriculture',
    });
    expect(snapshot).toEqual({
      id64: system.id64,
      name: system.name,
      coords: { x: null, y: null, z: null },
      population: 0,
      is_colonised: undefined,
      distance_reference: null,
    });
    expect(snapshot.primaryEconomy).toBeUndefined();
    expect(snapshot.elw_count).toBeUndefined();
  });

  it('records new capture times and preserves the original capture when copying a pin', () => {
    const capturedAt = '2026-11-01T10:11:12Z';
    const snapshot = snapshotFromPin({
      id64: system.id64,
      name: 'Older pin',
      pinned_at: capturedAt,
    });
    toggleComparison(compare, snapshot);
    expect(get(compare).value[0].captured_at).toBe(capturedAt);
    expect(get(compare).value[0].captured_at).not.toBe(
      new Date().toISOString(),
    );
    togglePin(pins, snapshotFromExplore(system));
    const capture = get(pins).value[0].captured_at;
    expect(typeof capture).toBe('string');
    expect(Number.isFinite(Date.parse(capture as string))).toBe(true);
    toggleComparison(compare, snapshot);
    toggleComparison(compare, snapshotFromExplore(system));
    expect(
      Number.isFinite(Date.parse(get(compare).value[0].captured_at as string)),
    ).toBe(true);
  });

  it('reports storage failures instead of claiming durable success', () => {
    const spy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('quota');
      });
    expect(
      toggleComparison(compare, snapshotFromExplore(system)).error,
    ).toMatch(/saved/);
    spy.mockRestore();
  });

  it('keeps a zero distance and where it was measured from, through pin, compare and reload', () => {
    const reference = {
      kind: 'sol',
      id64: parseId64('10477373803'),
      name: 'Sol',
    } as const;
    const found = snapshotFromExplore({
      ...system,
      distance: 0,
      distance_reference: reference,
    });
    expect(found).toMatchObject({
      distance: 0,
      distance_reference: reference,
    });
    expect(toggleComparison(compare, found).selected).toBe(true);
    expect(togglePin(pins, found).selected).toBe(true);
    compare.hydrate();
    pins.hydrate();
    expect(get(compare).value[0]).toEqual({
      ...found,
      captured_at: expect.any(String),
    });
    expect(snapshotFromPin(get(pins).value[0])).toMatchObject(found);
  });

  it('leaves an older pin as it was saved, old scores and all, and reads no reference from it', () => {
    // A pin from before 5 December 2026 holds the old Find's scores. They
    // are not shown or compared any more, and not rewritten either.
    const olderPin = {
      id64: system.id64,
      name: 'Older pin',
      pinned_at: '2026-09-21T00:00:00Z',
      archetype_score: 84,
      primary_archetype: 'agri_hub',
      selected_archetype: 'agri_hub',
      score_kind: 'selected_fit',
      ranking_score: 73,
      distance: 0,
      notes: 'Keep this',
    };
    const fromPin = snapshotFromPin(olderPin);
    expect(fromPin).toMatchObject(olderPin);
    expect(fromPin.distance_reference).toBeNull();
    expect(snapshotDistanceReference(fromPin)).toBeNull();
    expect(toggleComparison(compare, fromPin).selected).toBe(true);
    expect(get(compare).value[0]).toMatchObject(olderPin);
  });

  it('saves no score, tier or colony type with a result, and null where no reference is known', () => {
    const snapshot = snapshotFromExplore(system);
    expect(snapshot.distance_reference).toBeNull();
    for (const old of [
      'archetype_score',
      'overall_development_potential',
      'ranking_score',
      'ranking_tier',
      'score_kind',
      'selected_archetype',
      'ranking_provenance',
    ])
      expect(old in snapshot, old).toBe(false);
  });

  it('does not keep a result’s card with a pin or a comparison', () => {
    // A result of Find by economy, as the live site answered it: its card is
    // worked out afresh with every answer, and is some 2,000 characters.
    const row = recorded('refinery-band').results[0];
    expect(row.card).not.toBeNull();
    expect(JSON.stringify(row.card).length).toBeGreaterThan(1500);
    const snapshot = snapshotFromExplore(row);
    expect('card' in snapshot).toBe(false);
    expect(snapshot.id64).toBe(row.id64);
    expect(snapshot.name).toBe(row.name);
    // The row itself still has its card.
    expect(row.card).not.toBeNull();
    togglePin(pins, snapshot);
    toggleComparison(compare, snapshot);
    for (const key of [PERSISTENCE_KEYS.pins, PERSISTENCE_KEYS.compare]) {
      const kept = localStorage.getItem(key) ?? '';
      expect(kept).toContain(row.name!);
      expect(kept).not.toContain('"picks"');
    }
  });
});
