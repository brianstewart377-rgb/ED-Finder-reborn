import {
  createPersistedStore,
  PERSISTENCE_KEYS,
  recentSystemsCodec,
  type RecentSystem,
} from './storage';

/** How many systems "Looked at recently" keeps. */
export const RECENT_SYSTEMS_MAX = 8;

/**
 * The systems last looked at in Inspect, newest first. This browser's own
 * list: it is not synced with a profile.
 */
export const recentSystems = createPersistedStore<RecentSystem[]>({
  key: PERSISTENCE_KEYS.recentSystems,
  initial: () => [],
  codec: recentSystemsCodec,
  crossTab: true,
});

/** Put a system at the front of the list, once. */
export function rememberSystem({ id64, name }: RecentSystem): void {
  if (!name.trim()) return;
  // Read again, as another tab may have added to the list.
  const kept = recentSystems.read().value;
  if (kept[0]?.id64 === id64 && kept[0].name === name) return;
  recentSystems.set(
    [{ id64, name }, ...kept.filter((entry) => entry.id64 !== id64)].slice(
      0,
      RECENT_SYSTEMS_MAX,
    ),
  );
}
