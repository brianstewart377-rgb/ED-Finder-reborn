// Whether systems can be claimed, and from where. Offered to the app through
// ./client, like everything in this folder.
import { parseId64, type Id64 } from '@ed-finder/api-client/id64';
import type {
  ClaimOpens as OpensAnswer,
  ClaimPlace as PlaceAnswer,
  ClaimPlaces as PlacesAnswer,
  ClaimSeller as SellerAnswer,
  SystemClaimState as StateAnswer,
} from './generated/types.gen';
import {
  getCanClaim as getCanClaimCall,
  getClaimOpens as getClaimOpensCall,
  getClaimPlaces as getClaimPlacesCall,
} from './generated/sdk.gen';

/** The most systems in one question: the API's own limit. */
export const CAN_CLAIM_AT_ONCE = 200;

export type ClaimSeller = SellerAnswer;
export type ClaimPlace = PlaceAnswer;
export type ClaimPlaces = PlacesAnswer;
export type ClaimOpens = OpensAnswer;
export type SystemClaimState = Omit<StateAnswer, 'system_id64'> & {
  system_id64: Id64;
  /** How far a claim reaches, in light years. */
  reach_ly: number;
};

/** How each of up to 200 systems stands. One we do not have is left out. */
export const getCanClaim = async (
  systems: readonly Id64[],
  signal?: AbortSignal,
): Promise<readonly SystemClaimState[]> => {
  const { data } = await getCanClaimCall({
    body: { systems: [...systems] },
    throwOnError: true,
    signal,
  });
  return data.systems.map((one) => ({
    ...one,
    system_id64: parseId64(one.system_id64),
    reach_ly: data.reach_ly,
  }));
};

/** Every place in reach that sells a claim on one system, and who runs it. */
export const getClaimPlaces = async (
  system: Id64,
  signal?: AbortSignal,
): Promise<ClaimPlaces> => {
  const { data } = await getClaimPlacesCall({
    path: { system_id64: system as unknown as number },
    throwOnError: true,
    signal,
  });
  return data;
};

/** What a claim on one system opens: how many that nobody can claim today, and
 *  for each economy the best of them. */
export const getClaimOpens = async (
  system: Id64,
  signal?: AbortSignal,
): Promise<ClaimOpens> => {
  const { data } = await getClaimOpensCall({
    path: { system_id64: system as unknown as number },
    throwOnError: true,
    signal,
  });
  return data;
};
