// Who runs a system, and how the signed-in member's own systems stand.
// Offered to the app through ./client, like everything in this folder.
import { parseId64, type Id64 } from '@ed-finder/api-client/id64';
import type {
  FactionHistory,
  MyFactions as MyFactionsAnswer,
  MySystemFactions as MySystemFactionsAnswer,
  MyPopulation,
  PopulationSince,
  SystemFactions,
} from './generated/types.gen';
import {
  getFactionHistory as getHistory,
  getMyFactions as getMine,
  getMyPopulation as getMinePopulation,
  getPopulationSince as getPopulation,
  getSystemFactions as getFactions,
} from './generated/sdk.gen';

export type {
  FactionHistory,
  FactionReading,
  MyPopulation,
  PopulationSince,
  SystemFaction,
  SystemFactions,
} from './generated/types.gen';
export type MySystemFactions = Omit<MySystemFactionsAnswer, 'system_id64'> & {
  system_id64: Id64;
};
export type MyFactions = Omit<MyFactionsAnswer, 'systems'> & {
  systems: MySystemFactions[];
};

const at = (id64: Id64) => ({
  system_id64: parseId64(id64) as unknown as number,
});

/** The factions of any system, as last read in the game. */
export const getSystemFactions = async (
  id64: Id64,
  signal?: AbortSignal,
): Promise<SystemFactions> => {
  const { data } = await getFactions({
    path: at(id64),
    throwOnError: true,
    signal,
  });
  return data;
};

/** The member's own systems, each with its factions. */
export const getMyFactions = async (
  signal?: AbortSignal,
): Promise<MyFactions> => {
  const { data } = await getMine({ throwOnError: true, signal });
  return {
    ...data,
    systems: data.systems.map((one) => ({
      ...one,
      system_id64: parseId64(one.system_id64),
    })),
  };
};

/** The last weeks of a system, if it is one of the member's own. */
export const getFactionHistory = async (
  id64: Id64,
  signal?: AbortSignal,
): Promise<FactionHistory> => {
  const { data } = await getHistory({
    path: at(id64),
    throwOnError: true,
    signal,
  });
  return data;
};

/** How many people live in one of the member's own systems, and how many did
 * when it was first counted for them. */
export const getPopulationSince = async (
  id64: Id64,
  signal?: AbortSignal,
): Promise<PopulationSince> => {
  const { data } = await getPopulation({
    path: at(id64),
    throwOnError: true,
    signal,
  });
  return data;
};

/** The same of all the member's own systems that somebody lives in. */
export const getMyPopulation = async (
  signal?: AbortSignal,
): Promise<MyPopulation> => {
  const { data } = await getMinePopulation({ throwOnError: true, signal });
  return data;
};
