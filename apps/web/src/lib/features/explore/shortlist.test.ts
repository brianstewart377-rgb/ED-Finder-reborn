import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseId64 } from '$lib/domain/id64';
import { compare } from '$lib/persistence/stores';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import { recorded } from './economy-fixtures';
import { referenceSystemDetail } from '$lib/api/v3-system-fixtures';
import {
  snapshotFromDetail,
  snapshotFromExplore,
  toggleComparison,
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
    compare.set([]);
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

  it('keeps a zero distance and where it was measured from, through compare and reload', () => {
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
    compare.hydrate();
    expect(get(compare).value[0]).toEqual({
      ...found,
      captured_at: expect.any(String),
    });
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

  it('does not keep a result’s card with a comparison', () => {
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
    toggleComparison(compare, snapshot);
    const kept = localStorage.getItem(PERSISTENCE_KEYS.compare) ?? '';
    expect(kept).toContain(row.name!);
    expect(kept).not.toContain('"picks"');
  });

  it('takes from a system’s own page its place, its star and its worlds, where every body is known', () => {
    const detail = referenceSystemDetail();
    const [star, planet] = [
      { ...detail.bodies[0], isMainStar: true, bodyClass: 'K (Orange) Star' },
      { ...detail.bodies[0], isMainStar: null, bodyClass: 'Water world' },
    ];
    const known = {
      ...detail,
      x: 1,
      y: 2,
      z: 3,
      bodies: [star, planet, { ...planet, bodyClass: 'Icy body' }],
      sourceBodyCount: 3,
    };
    expect(snapshotFromDetail(known)).toEqual({
      id64: detail.id64,
      name: detail.name,
      coords: { x: 1, y: 2, z: 3 },
      main_star_type: 'K (Orange) Star',
      elw_count: 0,
      ww_count: 1,
      ammonia_count: 0,
    });
    // The empty point a pair circles is no body, and hides none that is missing.
    expect(
      snapshotFromDetail({
        ...known,
        bodies: [star, planet, { ...planet, bodyType: 'barycentre' }],
      }),
    ).not.toHaveProperty('ww_count');
    // Nor where nobody knows how many there are.
    expect(
      snapshotFromDetail({ ...known, sourceBodyCount: null }),
    ).not.toHaveProperty('ww_count');
    // With a body missing there may be more: nothing is counted.
    expect(
      snapshotFromDetail({ ...known, x: undefined, sourceBodyCount: 9 }),
    ).toEqual({
      id64: detail.id64,
      name: detail.name,
      coords: { x: null, y: 2, z: 3 },
      main_star_type: 'K (Orange) Star',
    });
  });
});
