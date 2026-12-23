import {
  createPersistedStore,
  PERSISTENCE_KEYS,
  savedFreeCodec,
} from './storage';

/**
 * The day each saved system was last seen free, in this browser, so that the
 * list of saved systems can say which has been claimed since. The site keeps
 * how a system stands now, not how it stood when it was saved.
 */
export const savedFree = createPersistedStore<Record<string, string>>({
  key: PERSISTENCE_KEYS.savedFree,
  initial: () => ({}),
  codec: savedFreeCodec,
  crossTab: true,
});
