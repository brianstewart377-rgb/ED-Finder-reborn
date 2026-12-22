import type { Id64 } from '../domain/id64';
import {
  broughtOverCodec,
  createPersistedStore,
  PERSISTENCE_KEYS,
} from './storage';

/**
 * The systems saved in this browser that the member was asked about once:
 * bring them over to the account, or leave them. This browser's own list. It
 * says nothing of whose account, and the saved systems themselves stay.
 */
export const broughtOver = createPersistedStore<Id64[]>({
  key: PERSISTENCE_KEYS.broughtOver,
  initial: () => [],
  codec: broughtOverCodec,
  crossTab: true,
});
