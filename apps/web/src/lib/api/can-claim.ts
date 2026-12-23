// Whether systems can be claimed, and from where. Offered to the app through
// ./client, like everything in this folder.
import { parseId64, type Id64 } from '@ed-finder/api-client/id64';
import type {
  ClaimSeller as SellerAnswer,
  SystemClaimState as StateAnswer,
} from './generated/types.gen';
import { getCanClaim as getCanClaimCall } from './generated/sdk.gen';

/** The most systems in one question: the API's own limit. */
export const CAN_CLAIM_AT_ONCE = 200;

export type ClaimSeller = SellerAnswer;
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
