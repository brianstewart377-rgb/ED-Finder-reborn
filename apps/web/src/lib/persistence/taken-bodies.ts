import {
  createPersistedStore,
  PERSISTENCE_KEYS,
  takenBodiesCodec,
} from './storage';

/** So many systems are remembered; the one chosen in longest ago goes first. */
const SYSTEMS_KEPT = 200;

/**
 * On a system's page: which body the member took for which economy. In this
 * browser only. A body of '' is one let go that their plan or their ports had
 * given the economy.
 */
export const takenBodies = createPersistedStore<
  Record<string, Record<string, string>>
>({
  key: PERSISTENCE_KEYS.takenBodies,
  initial: () => ({}),
  codec: takenBodiesCodec,
  crossTab: true,
});

/** What was chosen in one system; an empty choice forgets it. */
export function chooseBodies(
  id64: string,
  chosen: Readonly<Record<string, string>>,
): void {
  // Read again, as another tab may have chosen in another system.
  const others = Object.entries(takenBodies.read().value).filter(
    ([id]) => id !== id64,
  );
  takenBodies.set(
    Object.fromEntries(
      [
        ...others,
        ...(Object.keys(chosen).length ? [[id64, { ...chosen }] as const] : []),
      ].slice(-SYSTEMS_KEPT),
    ),
  );
}
