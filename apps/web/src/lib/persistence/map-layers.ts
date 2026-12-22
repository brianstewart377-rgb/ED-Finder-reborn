import {
  MAP_SWITCHES,
  type MapLayerId,
  type MapLookId,
} from '$lib/galaxy-map/layers';
import {
  createPersistedStore,
  PERSISTENCE_KEYS,
  type Codec,
  type PersistedStore,
} from './storage';

/**
 * The switches of the Map page. `density` is one of a map before this one:
 * nothing reads it, and it is kept as it was saved.
 */
export type MapLayerPreferences = { density: boolean } & Record<
  MapLayerId | MapLookId,
  boolean
>;

const initial = (): MapLayerPreferences =>
  Object.fromEntries([
    ['density', true],
    ...MAP_SWITCHES.map((one) => [one.id, one.startsOn]),
  ]) as MapLayerPreferences;

const wrongShape = {
  ok: false,
  problem: 'invalid-shape',
  detail: 'Stored map layer preferences have the wrong shape',
} as const;

const mapLayerPreferencesCodec: Codec<MapLayerPreferences> = {
  version: 1,
  decode(raw) {
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      return {
        ok: false,
        problem: 'corrupt-json',
        detail: 'Stored map layer preferences are not valid JSON',
      };
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      return wrongShape;
    const saved = value as Record<string, unknown>;
    if (
      typeof saved.version === 'number' &&
      Number.isInteger(saved.version) &&
      saved.version > 1
    ) {
      return {
        ok: false,
        problem: 'unsupported-version',
        detail: 'Stored map layer preferences use a newer version',
      };
    }
    // The first two switches have always been saved. One added since is
    // missing from what was saved before it, and starts as a new visitor's.
    if (
      saved.version !== 1 ||
      typeof saved.density !== 'boolean' ||
      typeof saved.journeys !== 'boolean'
    )
      return wrongShape;
    const preferences = initial();
    for (const id of Object.keys(
      preferences,
    ) as (keyof MapLayerPreferences)[]) {
      const kept = saved[id];
      if (kept === undefined) continue;
      if (typeof kept !== 'boolean') return wrongShape;
      preferences[id] = kept;
    }
    return { ok: true, value: preferences };
  },
  encode: (preferences) =>
    JSON.stringify({
      version: 1,
      ...Object.fromEntries(
        Object.keys(initial()).map((id) => [
          id,
          preferences[id as keyof MapLayerPreferences],
        ]),
      ),
    }),
};

/** Browser preferences only: journal data and account identity are never stored. */
export function createMapLayerPreferences(): PersistedStore<MapLayerPreferences> {
  return createPersistedStore({
    key: PERSISTENCE_KEYS.mapLayers,
    initial,
    codec: mapLayerPreferencesCodec,
  });
}
