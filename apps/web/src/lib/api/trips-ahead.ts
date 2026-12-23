// The trips the signed-in member is planning. Offered to the app through
// ./client, like everything in this folder.
import type {
  TripAhead,
  TripAheadSaved,
  TripAheadStop,
  TripsAhead,
} from './generated/types.gen';
import {
  addTripAhead as addCall,
  changeTripAhead as changeCall,
  getTripsAhead as getCall,
  removeTripAhead as removeCall,
} from './generated/sdk.gen';
import { SHOWN_FOR } from './shown-for';

export type { TripAhead, TripAheadSaved, TripAheadStop, TripsAhead };

/** The site's own limits. */
export const TRIP_STOPS_MAX = 100;
export const TRIP_NAME_MAX = 80;

export interface TripAheadPlan {
  name: string;
  stops: TripAheadStop[];
  ends_there: boolean;
}

export const getTripsAhead = async (
  signal?: AbortSignal,
): Promise<TripsAhead> => (await getCall({ throwOnError: true, signal })).data;

export const addTripAhead = async (
  account: string,
  plan: TripAheadPlan,
): Promise<TripAheadSaved> =>
  (
    await addCall({
      body: plan,
      headers: { [SHOWN_FOR]: account },
      throwOnError: true,
    })
  ).data;

/** Keep a trip that was changed from its version `was`. It still goes when the
 *  page is being closed. */
export const changeTripAhead = async (
  account: string,
  id: string,
  was: number,
  { name, stops, ends_there }: TripAheadPlan,
): Promise<TripAheadSaved> =>
  (
    await changeCall({
      path: { trip_id: id },
      body: { name, stops, ends_there, was },
      headers: { [SHOWN_FOR]: account },
      throwOnError: true,
      keepalive: true,
    })
  ).data;

export const removeTripAhead = async (
  account: string,
  id: string,
): Promise<void> => {
  await removeCall({
    path: { trip_id: id },
    headers: { [SHOWN_FOR]: account },
    throwOnError: true,
  });
};
