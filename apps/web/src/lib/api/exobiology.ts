// The Exobiology page's data: the systems near one where a valuable species
// is likely, best first, each with its planets, where the member was last seen,
// what they carry unsold and have sold, and where to sell it.
// Offered to the app through ./client, like everything in this folder.
import type {
  CodexColour,
  CodexCommander,
  CodexFind,
  CodexPicture,
  CodexPlace,
  CodexRegion,
  CodexReported,
  CodexSpecies,
  ExobiologyCodex,
  ExobiologyCodexPlaces,
  ExobiologyFind,
  ExobiologyFlownPast,
  ExobiologyHolding,
  ExobiologyIncome,
  ExobiologyLastSeen,
  ExobiologyMySamples,
  ExobiologyNew,
  ExobiologyElsewhere,
  ExobiologyOlder,
  ExobiologyOnTheWay,
  ExobiologyPlanetLife,
  ExobiologyPassed,
  ExobiologySample,
  ExobiologySamplesOnMap,
  ExobiologySellingPlaces,
  ExobiologySellingStation,
  ExobiologyStop,
  ExobiologySystemLife,
  ExobiologyTarget,
  ExobiologyTargets,
  ExobiologyUnreported,
  ExobiologyUnreportedBox,
  ExobiologyUnseen,
  ExobiologyTaken,
  ExobiologyLostSample,
  ExobiologyNotKnown,
  ExobiologyWhereSeen,
  ExobiologyCommanderSeen,
  ExobiologyPlays,
  ExobiologyWhereToSell,
} from './generated/types.gen';
import {
  getExobiologyCodex as getExobiologyCodexCall,
  getExobiologyCodexPlaces as getExobiologyCodexPlacesCall,
  getExobiologyFlownPast as getExobiologyFlownPastCall,
  getExobiologyLastSeen as getExobiologyLastSeenCall,
  getExobiologyMySamples as getExobiologyMySamplesCall,
  getExobiologyOnTheWay as getExobiologyOnTheWayCall,
  getExobiologySystem as getExobiologySystemCall,
  getExobiologyTargets as getExobiologyTargetsCall,
  getExobiologyUnreported as getExobiologyUnreportedCall,
  getExobiologyWhereToSell as getExobiologyWhereToSellCall,
  sayNothingOnBoard as sayNothingOnBoardCall,
} from './generated/sdk.gen';

export type {
  CodexColour,
  CodexCommander,
  CodexFind,
  CodexPicture,
  CodexPlace,
  CodexRegion,
  CodexReported,
  CodexSpecies,
  ExobiologyCodex,
  ExobiologyCodexPlaces,
  ExobiologyFind,
  ExobiologyFlownPast,
  ExobiologyHolding,
  ExobiologyIncome,
  ExobiologyLastSeen,
  ExobiologyMySamples,
  ExobiologyNew,
  ExobiologyElsewhere,
  ExobiologyOlder,
  ExobiologyOnTheWay,
  ExobiologyPlanetLife,
  ExobiologyPassed,
  ExobiologySample,
  ExobiologySamplesOnMap,
  ExobiologySellingPlaces,
  ExobiologySellingStation,
  ExobiologyStop,
  ExobiologySystemLife,
  ExobiologyTarget,
  ExobiologyTargets,
  ExobiologyUnreported,
  ExobiologyUnreportedBox,
  ExobiologyUnseen,
  ExobiologyTaken,
  ExobiologyLostSample,
  ExobiologyNotKnown,
  ExobiologyWhereSeen,
  ExobiologyCommanderSeen,
  ExobiologyPlays,
  ExobiologyWhereToSell,
};

export interface ExobiologySearch {
  /** The system to search around, by its number. */
  system: string;
  radiusLy: number;
  jumpRangeLy: number;
  species: string;
  /** Only planets with something that is not in their codex yet. */
  onlyNew?: boolean;
  /** Whose codex that goes by, by their Frontier ID; without one it is all of
   * theirs together. */
  codexOf?: string | null;
}

/** What lives in one system, planet by planet. */
export const getExobiologySystem = async (
  system: string,
  signal?: AbortSignal,
): Promise<ExobiologySystemLife> =>
  (
    await getExobiologySystemCall({
      path: { system },
      throwOnError: true,
      signal,
    })
  ).data;

/** The targets near a system, one entry for each system, best first. */
export const getExobiologyTargets = async (
  {
    system,
    radiusLy,
    jumpRangeLy,
    species,
    onlyNew = false,
    codexOf = null,
  }: ExobiologySearch,
  signal?: AbortSignal,
): Promise<ExobiologyTargets> =>
  (
    await getExobiologyTargetsCall({
      query: {
        system,
        radius_ly: radiusLy,
        jump_range_ly: jumpRangeLy,
        species,
        ...(onlyNew ? { only_new: true } : {}),
        ...(codexOf ? { commander: codexOf } : {}),
      },
      throwOnError: true,
      signal,
    })
  ).data;

/** What is worth a stop near the next piece of a way through these systems,
 * from so many light years along it on. */
export const getExobiologyOnTheWay = async (
  way: readonly string[],
  fromLy: number,
  signal?: AbortSignal,
): Promise<ExobiologyOnTheWay> =>
  (
    await getExobiologyOnTheWayCall({
      query: { way: [...way], from_ly: fromLy },
      throwOnError: true,
      signal,
    })
  ).data;

/** The newest system the member's own journals or plugin put them in, and the
 * same of each of their commanders where they have more than one. */
export const getExobiologyLastSeen = async (
  signal?: AbortSignal,
): Promise<ExobiologyWhereSeen> =>
  (await getExobiologyLastSeenCall({ throwOnError: true, signal })).data;

/** What the member has not sold yet, and what they have sold month by month,
 * from the journals they uploaded. */
export const getExobiologyMySamples = async (
  signal?: AbortSignal,
): Promise<ExobiologyMySamples> =>
  (await getExobiologyMySamplesCall({ throwOnError: true, signal })).data;

/** The same for the Map page, with where the samples are and where those that
 * were sold came from. */
export const getExobiologySamplesOnMap = async (
  signal?: AbortSignal,
): Promise<ExobiologyMySamples> =>
  (
    await getExobiologyMySamplesCall({
      query: { on_map: true },
      throwOnError: true,
      signal,
    })
  ).data;

/** Say that one of the member's commanders, by their Frontier ID, has nothing
 * on board any more, or take that back; and what the member has then. */
export const sayNothingOnBoard = async (
  commander: string,
  nothing: boolean,
): Promise<ExobiologyMySamples> =>
  (
    await sayNothingOnBoardCall({
      body: { journal_fid: commander, nothing },
      throwOnError: true,
    })
  ).data;

/** The nearest places to sell samples and scans, from where the member was
 * last seen: the commander who carries them, by their Frontier ID, or with none
 * named the one who played last. */
export const getExobiologyWhereToSell = async (
  commander: string | null,
  signal?: AbortSignal,
): Promise<ExobiologyWhereToSell> =>
  (
    await getExobiologyWhereToSellCall({
      ...(commander ? { query: { commander } } : {}),
      throwOnError: true,
      signal,
    })
  ).data;

/** The same, from a system: where a trip that ends there can sell. */
export const getWhereToSellFrom = async (
  id64: string,
): Promise<ExobiologyWhereToSell> =>
  (
    await getExobiologyWhereToSellCall({
      query: { near: id64 },
      throwOnError: true,
    })
  ).data;

/** Planets in the member's own journals with life they never sampled. How far
 * they are is from the commander named by their Frontier ID, or else from
 * whoever was seen last. */
export const getExobiologyFlownPast = async (
  commander: string | null = null,
  signal?: AbortSignal,
): Promise<ExobiologyFlownPast> =>
  (
    await getExobiologyFlownPastCall({
      query: commander ? { commander } : {},
      throwOnError: true,
      signal,
    })
  ).data;

/** What the member's own commanders have found, in which colour and region, and
 * which life other players have reported. */
export const getExobiologyCodex = async (
  signal?: AbortSignal,
): Promise<ExobiologyCodex> =>
  (await getExobiologyCodexCall({ throwOnError: true, signal })).data;

/** A few systems where players have reported this entry, the nearest to the
 * member first. */
export const getExobiologyCodexPlaces = async (
  query: {
    species: string;
    colour?: string;
    /** Where to look first. */
    region?: number;
    /** Whose place it goes by, by their Frontier ID. */
    commander?: string;
  },
  signal?: AbortSignal,
): Promise<ExobiologyCodexPlaces> =>
  (await getExobiologyCodexPlacesCall({ query, throwOnError: true, signal }))
    .data;

/** Systems near this one that nobody has reported, box by box, the best to go
 * to first. */
export const getExobiologyUnreported = async (
  system: string,
  radiusLy: number,
  signal?: AbortSignal,
): Promise<ExobiologyUnreported> =>
  (
    await getExobiologyUnreportedCall({
      query: { system, radius_ly: radiusLy },
      throwOnError: true,
      signal,
    })
  ).data;
