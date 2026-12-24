// What has changed of the member's since a page asked: one small question for
// the whole site (components/Beat.svelte), answered from the API's memory.
// Offered to the app through ./client, like everything in this folder.
import { getChanges as getChangesCall } from './generated/sdk.gen';
import type { Changes } from './generated/types.gen';

export type { Changes };

export const getChanges = async (signal?: AbortSignal): Promise<Changes> =>
  (await getChangesCall({ throwOnError: true, signal })).data;
