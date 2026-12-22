// The Exobiology page's data: the systems near one where a valuable species
// is likely, best first, each with its planets, and where the member was last seen.
// Offered to the app through ./client, like everything in this folder.
import type {
  ExobiologyFind,
  ExobiologyLastSeen,
  ExobiologyStop,
  ExobiologyTarget,
  ExobiologyTargets,
} from './generated';
import {
  getExobiologyLastSeen as getExobiologyLastSeenCall,
  getExobiologyTargets as getExobiologyTargetsCall,
} from './generated/sdk.gen';

export type {
  ExobiologyFind,
  ExobiologyLastSeen,
  ExobiologyStop,
  ExobiologyTarget,
  ExobiologyTargets,
};

export interface ExobiologySearch {
  /** The system to search around, by its number. */
  system: string;
  radiusLy: number;
  jumpRangeLy: number;
  species: string;
}

/** The targets near a system, one entry for each system, best first. */
export const getExobiologyTargets = async (
  { system, radiusLy, jumpRangeLy, species }: ExobiologySearch,
  signal?: AbortSignal,
): Promise<ExobiologyTargets> =>
  (
    await getExobiologyTargetsCall({
      query: {
        system,
        radius_ly: radiusLy,
        jump_range_ly: jumpRangeLy,
        species,
      },
      throwOnError: true,
      signal,
    })
  ).data;

/** The newest system the member's own journals or plugin put them in. */
export const getExobiologyLastSeen = async (
  signal?: AbortSignal,
): Promise<ExobiologyLastSeen> =>
  (await getExobiologyLastSeenCall({ throwOnError: true, signal })).data;
