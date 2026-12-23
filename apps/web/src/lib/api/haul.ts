// The Haul page's data ("Haul — design", step 4): a member's unfinished
// builds and what each still needs. Offered to the app through ./client,
// like everything in this folder.
import type {
  CarrierFigure,
  CarrierFiguresSaved,
  HaulAnswer,
  HaulBringing,
  HaulBuild,
  HaulBuildRemoved,
  HaulCarrier,
  HaulCarrierPlace,
  HaulTritium,
  HaulCarriersAnswer,
  HaulClaim,
  HaulColoniesAnswer,
  HaulCommander,
  HaulCommanderHold,
  HaulDelivery,
  HaulGood,
  HaulGoodSellers,
  HaulMyCarrier,
  HaulOffer,
  HaulPace,
  HaulSeller,
  HaulSellersAnswer,
  HaulSharedBuild,
  HaulSharing,
  HaulSite,
  HaulSitesAnswer,
  HaulStation,
  HaulStationGood,
  HaulStop,
  HaulStopGood,
  HaulTable,
  StandingBuild,
  StandingHere,
} from './generated/types.gen';
import {
  bringAllToHaulBuild as bringAllToHaulBuildCall,
  bringToHaulBuild as bringToHaulBuildCall,
  deleteHaulBuild as deleteHaulBuildCall,
  getHaul as getHaulCall,
  getHaulCarriers as getHaulCarriersCall,
  getHaulColonies as getHaulColoniesCall,
  getHaulPace as getHaulPaceCall,
  getHaulSellers as getHaulSellersCall,
  getHaulSellersOfGoods as getHaulSellersOfGoodsCall,
  getHaulSellersTogether as getHaulSellersTogetherCall,
  getHaulSites as getHaulSitesCall,
  getHaulStanding as getHaulStandingCall,
  putHaulCarrier as putHaulCarrierCall,
  putHaulCarrierStock as putHaulCarrierStockCall,
  shareHaulBuild as shareHaulBuildCall,
  stopSharingHaulBuild as stopSharingHaulBuildCall,
  tickSharedHaulBuild as tickSharedHaulBuildCall,
} from './generated/sdk.gen';
import { parseId64, type Id64 } from '@ed-finder/api-client/id64';

export type {
  CarrierFigure,
  CarrierFiguresSaved,
  HaulAnswer,
  HaulBringing,
  HaulBuild,
  HaulBuildRemoved,
  HaulCarrier,
  HaulCarrierPlace,
  HaulTritium,
  HaulCarriersAnswer,
  HaulClaim,
  HaulColoniesAnswer,
  HaulCommander,
  HaulCommanderHold,
  HaulDelivery,
  HaulGood,
  HaulGoodSellers,
  HaulMyCarrier,
  HaulOffer,
  HaulPace,
  HaulSeller,
  HaulSellersAnswer,
  HaulSharedBuild,
  HaulSharing,
  HaulSite,
  HaulSitesAnswer,
  HaulStation,
  HaulStationGood,
  HaulStop,
  HaulStopGood,
  HaulTable,
  StandingBuild,
  StandingHere,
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
 * the builds in `counted` (market ids), or, when it is left out, all of the
 * member's own and the ticked ones of those shared with them. An empty list
 * counts none. */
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

/** The search options as the address takes them. */
function sellersQuery({
  reach,
  pad,
  cheapestFirst,
  hideOld,
  onlyEnough,
  noSurface,
  maxArrivalLs,
  nearId64,
}: HaulSellersOptions) {
  return {
    reach,
    pad,
    order: cheapestFirst ? ('cheapest' as const) : ('nearest' as const),
    old: hideOld ? ('hide' as const) : ('show' as const),
    enough: onlyEnough ? ('only' as const) : ('any' as const),
    surface: noSurface ? ('hide' as const) : ('show' as const),
    ...(maxArrivalLs === null ? {} : { arrival: maxArrivalLs }),
    ...(nearId64 === null ? {} : { near: nearId64 }),
  };
}

/** Where to buy what one build still needs ("Haul — design", part 7). */
export const getHaulSellers = async (
  marketId: number,
  options: HaulSellersOptions,
  signal?: AbortSignal,
): Promise<HaulSellersAnswer> =>
  (
    await getHaulSellersCall({
      path: { market_id: marketId },
      query: sellersQuery(options),
      throwOnError: true,
      signal,
    })
  ).data;

/** Where to buy what the builds in `counted` (market ids, the ticked ones)
 * still need together, with the carriers counted once. An empty
 * list counts none. */
export const getHaulSellersTogether = async (
  counted: readonly number[],
  options: HaulSellersOptions,
  signal?: AbortSignal,
): Promise<HaulSellersAnswer> =>
  (
    await getHaulSellersTogetherCall({
      query: { counted: counted.join(','), ...sellersQuery(options) },
      throwOnError: true,
      signal,
    })
  ).data;

/** Where to buy a list of goods, for builds that are only planned: the page
 * knows what they take, and the site has nothing of them to look up.
 * `system` is the number of the system they are for. */
export const getHaulSellersOfGoods = async (
  goods: readonly Pick<HaulGood, 'symbol' | 'to_buy'>[],
  system: string | null,
  options: HaulSellersOptions,
  signal?: AbortSignal,
): Promise<HaulSellersAnswer> =>
  (
    await getHaulSellersOfGoodsCall({
      query: {
        goods: goods
          .filter((good) => good.to_buy > 0)
          .map((good) => `${good.symbol}:${good.to_buy}`)
          .join(','),
        ...(system === null ? {} : { system }),
        ...sellersQuery(options),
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

/** What stands in one of the member's own systems, build by build. */
export const getHaulStanding = async (
  systemId: Id64,
  signal?: AbortSignal,
): Promise<StandingHere> =>
  (
    await getHaulStandingCall({
      path: { system_id64: parseId64(systemId) as unknown as number },
      throwOnError: true,
      signal,
    })
  ).data;

/** Every system the member has claimed, where it is, and how its builds stand;
 * and where the systems in `planned` are, which only this browser knows of. */
export const getHaulColonies = async (
  planned: readonly string[] = [],
  signal?: AbortSignal,
): Promise<HaulColoniesAnswer> =>
  (
    await getHaulColoniesCall({
      ...(planned.length ? { query: { planned: planned.join(',') } } : {}),
      throwOnError: true,
      signal,
    })
  ).data;

/** The deliveries of the last weeks to one of the member's builds. */
export const getHaulPace = async (
  marketId: number,
  signal?: AbortSignal,
): Promise<HaulPace> =>
  (
    await getHaulPaceCall({
      path: { market_id: marketId },
      throwOnError: true,
      signal,
    })
  ).data;

/** Where each of the member's own fleet carriers was last seen, and how far
 * that is from the system `to`, when it is given. */
export const getHaulCarriers = async (
  to: string | null = null,
  signal?: AbortSignal,
): Promise<HaulCarriersAnswer> =>
  (
    await getHaulCarriersCall({
      ...(to ? { query: { to } } : {}),
      throwOnError: true,
      signal,
    })
  ).data;

/** Keeps what the member typed for what one of their own carriers holds, good
 * by good. The journal's later transfers are added to it. Without a carrier's
 * number the site takes the only one there is. */
export const putCarrierStock = async (
  goods: readonly CarrierFigure[],
  carrierId?: string,
): Promise<CarrierFiguresSaved> =>
  (
    await putHaulCarrierStockCall({
      body: {
        goods: [...goods],
        ...(carrierId ? { carrier_id: carrierId } : {}),
      },
      throwOnError: true,
    })
  ).data;

/** Takes one of the member's builds off their Haul list: for a site they
 * demolished in the game, which the game never tells Haul. Nothing is
 * deleted, and the build comes back if they dock there again. */
export const removeHaulBuild = async (
  marketId: number,
): Promise<HaulBuildRemoved> =>
  (
    await deleteHaulBuildCall({
      path: { market_id: marketId },
      throwOnError: true,
    })
  ).data;

/** Says that the member no longer has a carrier, or has it after all. Nothing
 * the site knows of it is deleted. */
export const setCarrierMine = async (
  carrierId: string,
  mine: boolean,
): Promise<void> => {
  await putHaulCarrierCall({
    path: { carrier_id: Number(carrierId) },
    body: { mine },
    throwOnError: true,
  });
};

/** One change to who sees a build of the member's: all members, one commander
 * more by name, or one fewer. Gives who sees it now. */
export const shareHaulBuild = async (
  marketId: number,
  change: { everyone: true } | { add: string } | { remove: string },
): Promise<HaulSharing> =>
  (
    await shareHaulBuildCall({
      path: { market_id: marketId },
      body: change,
      throwOnError: true,
    })
  ).data;

/** Shares a build of the member's with nobody. */
export const stopSharingHaulBuild = async (marketId: number): Promise<void> => {
  await stopSharingHaulBuildCall({
    path: { market_id: marketId },
    throwOnError: true,
  });
};

/** Ticks or unticks a build another member shares. */
export const tickSharedHaulBuild = async (
  marketId: number,
  ticked: boolean,
): Promise<void> => {
  await tickSharedHaulBuildCall({
    path: { market_id: marketId },
    body: { ticked },
    throwOnError: true,
  });
};

/** Tells those who see a shared build how much of a good the member is
 * bringing; 0 takes it back. */
export const bringToHaulBuild = async (
  marketId: number,
  symbol: string,
  tonnes: number,
): Promise<void> => {
  await bringToHaulBuildCall({
    path: { market_id: marketId },
    body: { symbol, tonnes },
    throwOnError: true,
  });
};

/** The same for several goods at once: all of it is kept, or nothing. */
export const bringAllToHaulBuild = async (
  marketId: number,
  goods: readonly { symbol: string; tonnes: number }[],
): Promise<void> => {
  await bringAllToHaulBuildCall({
    path: { market_id: marketId },
    body: { goods: goods.map(({ symbol, tonnes }) => ({ symbol, tonnes })) },
    throwOnError: true,
  });
};
