// The Haul page's data ("Haul — design", step 4): a member's unfinished
// builds and what each still needs. Offered to the app through ./client,
// like everything in this folder.
import type {
  HaulAnswer,
  HaulBuild,
  HaulGood,
  HaulGoodSellers,
  HaulOffer,
  HaulSeller,
  HaulSellersAnswer,
  HaulStop,
  HaulStopGood,
  HaulTable,
} from './generated';
import {
  getHaul as getHaulCall,
  getHaulSellers as getHaulSellersCall,
} from './generated/sdk.gen';

export type {
  HaulAnswer,
  HaulBuild,
  HaulGood,
  HaulGoodSellers,
  HaulOffer,
  HaulSeller,
  HaulSellersAnswer,
  HaulStop,
  HaulStopGood,
  HaulTable,
};

export type HaulPad = 'S' | 'M' | 'L';

export interface HaulSellersOptions {
  reach: 50 | 150;
  pad: HaulPad;
  cheapestFirst: boolean;
  hideOld: boolean;
}

export const getHaul = async (signal?: AbortSignal): Promise<HaulAnswer> =>
  (await getHaulCall({ throwOnError: true, signal })).data;

/** Where to buy what one build still needs ("Haul — design", part 7). */
export const getHaulSellers = async (
  marketId: number,
  { reach, pad, cheapestFirst, hideOld }: HaulSellersOptions,
  signal?: AbortSignal,
): Promise<HaulSellersAnswer> =>
  (
    await getHaulSellersCall({
      path: { market_id: marketId },
      query: {
        reach,
        pad,
        order: cheapestFirst ? 'cheapest' : 'nearest',
        old: hideOld ? 'hide' : 'show',
      },
      throwOnError: true,
      signal,
    })
  ).data;
