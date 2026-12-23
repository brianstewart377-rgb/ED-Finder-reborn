// Since the signed-in member was last on the front page. Offered to the app
// through ./client, like everything in this folder.
import type { LastVisit } from './generated/types.gen';
import { visitHome as visitHomeCall } from './generated/sdk.gen';

export type { LastVisit, NewsFight, NewsSystem } from './generated/types.gen';

/** Says that the member is on the front page, and gives what is new since the
 * visit before: nothing when they have not been away. */
export const visitHome = async (signal?: AbortSignal): Promise<LastVisit> => {
  const { data } = await visitHomeCall({ throwOnError: true, signal });
  return data;
};
