// The Haul page's data ("Haul — design", step 4): a member's unfinished
// builds and what each still needs. Offered to the app through ./client,
// like everything in this folder.
import type { HaulAnswer, HaulBuild, HaulGood, HaulTable } from './generated';
import { getHaul as getHaulCall } from './generated/sdk.gen';

export type { HaulAnswer, HaulBuild, HaulGood, HaulTable };

export const getHaul = async (signal?: AbortSignal): Promise<HaulAnswer> =>
  (await getHaulCall({ throwOnError: true, signal })).data;
