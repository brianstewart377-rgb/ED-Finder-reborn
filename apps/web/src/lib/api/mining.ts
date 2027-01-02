// The Mining page's facts: the systems a power holds near a place, and the free
// ones it works on, each with the rings there and the ports that buy what is in
// them. What a hold of it pays is worked out in features/mining/sum.ts.
// And what a member's own sales gave, if they let the plugin send them.
// Offered to the app through ./client, like everything in this folder.
import type {
  GetMiningPlacesData,
  MiningFreePlace,
  MiningGood,
  MiningPlace,
  MiningPlaces,
  MiningPort,
  MiningRate,
  MiningRateHere,
  MiningRing,
  MiningRun,
  MiningSale,
  MiningSource,
  MyMiningRates,
  MyMiningRuns,
} from './generated/types.gen';
import {
  deleteMyMiningRuns as deleteMyMiningRunsCall,
  getMiningPlaces as getMiningPlacesCall,
  getMyMiningRates as getMyMiningRatesCall,
  getMyMiningRuns as getMyMiningRunsCall,
} from './generated/sdk.gen';

export type {
  MiningFreePlace,
  MiningGood,
  MiningPlace,
  MiningPlaces,
  MiningPort,
  MiningRate,
  MiningRateHere,
  MiningRing,
  MiningRun,
  MiningSale,
  MiningSource,
  MyMiningRates,
  MyMiningRuns,
};

type Asks = Required<GetMiningPlacesData['query']>;
export type MiningPad = Asks['pad'];
/** With lasers, out of the core, or either. */
export type MiningWay = Asks['how'];

export interface MiningQuestion {
  power: string;
  /** A system, by its number. */
  near: string;
  reach: 50 | 100;
  pad: MiningPad;
  hold: number;
  how: MiningWay;
  /** The power's own systems and the free ones, or those of the other powers. */
  goal: Asks['goal'];
}

export const getMiningPlaces = async (
  question: MiningQuestion,
  signal?: AbortSignal,
): Promise<MiningPlaces> =>
  (await getMiningPlacesCall({ query: question, throwOnError: true, signal }))
    .data;

/** The newest runs, or those from before a time. */
export const getMyMiningRuns = async (
  before: string | null,
  signal?: AbortSignal,
): Promise<MyMiningRuns> =>
  (
    await getMyMiningRunsCall({
      query: before === null ? {} : { before },
      throwOnError: true,
      signal,
    })
  ).data;

export const getMyMiningRates = async (
  signal?: AbortSignal,
): Promise<MyMiningRates> =>
  (await getMyMiningRatesCall({ throwOnError: true, signal })).data;

/** All of them, and the rates with them. */
export const deleteMyMiningRuns = async (): Promise<void> => {
  await deleteMyMiningRunsCall({ throwOnError: true });
};
