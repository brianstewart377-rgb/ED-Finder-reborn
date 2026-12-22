// The Exobiology page's data: the planets near a system where a valuable
// species is likely, best first, and where the member was last seen.
// Offered to the app through ./client, like everything in this folder.
import type {
  ExobiologyLastSeen,
  ExobiologyTarget,
  ExobiologyTargets,
} from './generated';
import {
  getExobiologyLastSeen as getExobiologyLastSeenCall,
  getExobiologyTargets as getExobiologyTargetsCall,
} from './generated/sdk.gen';

export type { ExobiologyLastSeen, ExobiologyTarget, ExobiologyTargets };

export interface ExobiologySearch {
  /** The system to search around, by its number. */
  system: string;
  radiusLy: number;
  jumpRangeLy: number;
  species: string;
}

/** The targets near a system, best credits an hour first. */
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
