// The Haul page's data ("Haul — design", step 4): a member's unfinished
// builds and what each still needs. Offered to the app through ./client,
// like everything in this folder.
import type {
  CarrierFigure,
  CarrierFiguresSaved,
  HaulAnswer,
  HaulBuild,
  HaulGood,
  HaulGoodSellers,
  HaulOffer,
  HaulSeller,
  HaulSellersAnswer,
  HaulSite,
  HaulSitesAnswer,
  HaulStation,
  HaulStationGood,
  HaulStop,
  HaulStopGood,
  HaulTable,
} from './generated';
import {
  getHaul as getHaulCall,
  getHaulSellers as getHaulSellersCall,
  getHaulSites as getHaulSitesCall,
  putHaulCarrierStock as putHaulCarrierStockCall,
} from './generated/sdk.gen';

export type {
  CarrierFigure,
  CarrierFiguresSaved,
  HaulAnswer,
  HaulBuild,
  HaulGood,
  HaulGoodSellers,
  HaulOffer,
  HaulSeller,
  HaulSellersAnswer,
  HaulSite,
  HaulSitesAnswer,
  HaulStation,
  HaulStationGood,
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
  /** Only stations with enough of a good for all that is still to buy of it. */
  onlyEnough: boolean;
  /** No ports or settlements on a body's surface. */
  noSurface: boolean;
  /** The furthest from the arrival star, in light seconds; null for no limit. */
  maxArrivalLs: number | null;
  /** A system to measure distances from instead of the build's; null for the build's. */
  nearId64: string | null;
}

/** The member's builds. Every open build is listed; "together" adds up only
 * the builds in `counted` (market ids), or all of them when it is left out.
 * An empty list counts none. */
export const getHaul = async (
  signal?: AbortSignal,
  counted?: readonly number[],
): Promise<HaulAnswer> =>
  (
    await getHaulCall({
      ...(counted === undefined
        ? {}
        : { query: { counted: counted.join(',') } }),
      throwOnError: true,
      signal,
    })
  ).data;

/** Where to buy what one build still needs ("Haul — design", part 7). */
export const getHaulSellers = async (
  marketId: number,
  {
    reach,
    pad,
    cheapestFirst,
    hideOld,
    onlyEnough,
    noSurface,
    maxArrivalLs,
    nearId64,
  }: HaulSellersOptions,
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
        enough: onlyEnough ? 'only' : 'any',
        surface: noSurface ? 'hide' : 'show',
        ...(maxArrivalLs === null ? {} : { arrival: maxArrivalLs }),
        ...(nearId64 === null ? {} : { near: nearId64 }),
      },
      throwOnError: true,
      signal,
    })
  ).data;

/** Every construction site the member has a reading of, finished ones too,
 * newest first: what Plan lists beside a system's plan. */
export const getHaulSites = async (
  signal?: AbortSignal,
): Promise<HaulSitesAnswer> =>
  (await getHaulSitesCall({ throwOnError: true, signal })).data;

/** Keeps what the member typed for what their own carrier holds, good by
 * good. The journal's later transfers are added to it. */
export const putCarrierStock = async (
  goods: readonly CarrierFigure[],
): Promise<CarrierFiguresSaved> =>
  (
    await putHaulCarrierStockCall({
      body: { goods: [...goods] },
      throwOnError: true,
    })
  ).data;
