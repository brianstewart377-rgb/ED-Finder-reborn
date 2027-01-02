// The Mining page's facts: the systems a power holds near a place, and the free
// ones it works on, each with the rings there and the ports that buy what is in
// them. What a hold of it pays is worked out in features/mining/sum.ts.
// Offered to the app through ./client, like everything in this folder.
import type {
  GetMiningPlacesData,
  MiningFreePlace,
  MiningGood,
  MiningPlace,
  MiningPlaces,
  MiningPort,
  MiningRing,
  MiningSource,
} from './generated/types.gen';
import { getMiningPlaces as getMiningPlacesCall } from './generated/sdk.gen';

export type {
  MiningFreePlace,
  MiningGood,
  MiningPlace,
  MiningPlaces,
  MiningPort,
  MiningRing,
  MiningSource,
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
