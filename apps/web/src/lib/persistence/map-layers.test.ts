import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createMapLayerPreferences } from './map-layers';
import { PROFILE_SYNC_KEYS } from './profile-sync';
import { PERSISTENCE_KEYS } from './storage';

/** Every switch as a new visitor finds it. */
const AS_NEW = {
  density: true,
  colonies: true,
  carriers: true,
  planned: false,
  been: false,
  buying: true,
  targets: true,
  bookmarks: false,
  results: true,
  stars: true,
  journeys: false,
  names: true,
  regions: true,
  nebulae: true,
  grid: false,
};

describe('map layer preferences', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('defaults density on and journeys off without creating a stored value', () => {
    const preferences = createMapLayerPreferences();
    preferences.hydrate();
    expect(get(preferences)).toEqual({
      value: AS_NEW,
      hydrated: true,
      diagnostic: null,
    });
    expect(localStorage.getItem(PERSISTENCE_KEYS.mapLayers)).toBeNull();
  });

  it('round-trips both switches per browser without account or journal data', () => {
    const preferences = createMapLayerPreferences();
    expect(preferences.set({ ...AS_NEW, density: false, journeys: true })).toBe(
      true,
    );
    expect(
      JSON.parse(localStorage.getItem(PERSISTENCE_KEYS.mapLayers)!),
    ).toEqual({
      version: 1,
      ...AS_NEW,
      density: false,
      journeys: true,
    });
    const restored = createMapLayerPreferences();
    restored.hydrate();
    expect(get(restored).value).toEqual({
      ...AS_NEW,
      density: false,
      journeys: true,
    });
    expect(PROFILE_SYNC_KEYS).not.toContain(PERSISTENCE_KEYS.mapLayers);
    expect(restored.set(AS_NEW)).toBe(true);
    expect(createMapLayerPreferences().read().value).toEqual(AS_NEW);
  });

  it.each([
    '{broken',
    'null',
    '[]',
    '{}',
    '{"version":1,"density":"false","journeys":true}',
    '{"version":1,"density":false,"journeys":1}',
    '{"version":1,"density":false}',
    '{"version":1,"density":true,"journeys":true,"stars":"yes"}',
    '{"version":0,"density":false,"journeys":true}',
  ])('recovers invalid stored preferences using defaults: %s', (raw) => {
    localStorage.setItem(PERSISTENCE_KEYS.mapLayers, raw);
    const preferences = createMapLayerPreferences();
    preferences.hydrate();
    expect(get(preferences).value).toEqual(AS_NEW);
    expect(get(preferences).diagnostic?.problem).toBe(
      raw === '{broken' ? 'corrupt-json' : 'invalid-shape',
    );
    expect(localStorage.getItem(PERSISTENCE_KEYS.mapLayers)).toBe(raw);
  });

  it('preserves preferences belonging to a newer application version', () => {
    const raw = '{"version":2,"density":false,"journeys":true}';
    localStorage.setItem(PERSISTENCE_KEYS.mapLayers, raw);
    const preferences = createMapLayerPreferences();
    preferences.hydrate();
    expect(get(preferences).diagnostic?.problem).toBe('unsupported-version');
    expect(preferences.set({ ...AS_NEW, density: false })).toBe(false);
    expect(localStorage.getItem(PERSISTENCE_KEYS.mapLayers)).toBe(raw);
  });

  it('only decodes and encodes switch positions', () => {
    const preferences = createMapLayerPreferences();
    expect(
      preferences.setFromJsonValue({
        version: 1,
        density: false,
        journeys: true,
        journals: [{ system: 'private' }],
        account: 'private',
      }),
    ).toBe(true);
    expect(
      JSON.parse(localStorage.getItem(PERSISTENCE_KEYS.mapLayers)!),
    ).toEqual({
      version: 1,
      ...AS_NEW,
      density: false,
      journeys: true,
    });
  });

  it('keeps what was saved before the Map tab, with the newer switches as they start', () => {
    // Exactly what the site wrote until 22 December 2026.
    localStorage.setItem(
      PERSISTENCE_KEYS.mapLayers,
      '{"version":1,"density":false,"journeys":true}',
    );
    const preferences = createMapLayerPreferences();
    preferences.hydrate();
    expect(get(preferences)).toMatchObject({
      value: { ...AS_NEW, density: false, journeys: true },
      diagnostic: null,
    });
  });

  it('keeps what was saved before the member’s own layers were there', () => {
    localStorage.setItem(
      PERSISTENCE_KEYS.mapLayers,
      '{"version":1,"density":true,"results":false,"stars":false,"journeys":true,"names":true,"regions":true,"nebulae":false,"grid":true}',
    );
    const preferences = createMapLayerPreferences();
    preferences.hydrate();
    expect(get(preferences)).toMatchObject({
      value: {
        ...AS_NEW,
        results: false,
        stars: false,
        journeys: true,
        nebulae: false,
        grid: true,
      },
      diagnostic: null,
    });
  });

  it.each(['getter', 'getItem', 'setItem'] as const)(
    'keeps switches usable when localStorage %s throws',
    (failure) => {
      const unavailable = () => {
        throw new DOMException('Storage blocked', 'SecurityError');
      };
      if (failure === 'getter') {
        vi.spyOn(window, 'localStorage', 'get').mockImplementation(unavailable);
      } else {
        vi.spyOn(Storage.prototype, failure).mockImplementation(unavailable);
      }
      const preferences = createMapLayerPreferences();
      expect(() => preferences.hydrate()).not.toThrow();
      expect(get(preferences).value).toEqual(AS_NEW);
      expect(
        preferences.set({ ...AS_NEW, density: false, journeys: true }),
      ).toBe(false);
      expect(get(preferences)).toMatchObject({
        value: { density: false, journeys: true },
        hydrated: true,
        diagnostic: { problem: 'unavailable' },
      });
    },
  );

  it('can be constructed and hydrated without a browser', () => {
    vi.stubGlobal('window', undefined);
    const preferences = createMapLayerPreferences();
    expect(() => preferences.hydrate()).not.toThrow();
    expect(get(preferences)).toEqual({
      value: AS_NEW,
      hydrated: true,
      diagnostic: null,
    });
  });
});
