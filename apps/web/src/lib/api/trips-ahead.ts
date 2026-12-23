// The trips the signed-in member is planning. Offered to the app through
// ./client, like everything in this folder.
import type {
  TripAhead as TripAsSent,
  TripAheadSaved as SavedAsSent,
  TripAheadStop,
  TripPlace,
} from './generated/types.gen';
import {
  addTripAhead as addCall,
  changeTripAhead as changeCall,
  getTripsAhead as getCall,
  removeTripAhead as removeCall,
} from './generated/sdk.gen';
import { SHOWN_FOR } from './shown-for';

export type { TripAheadStop };

/** The site's own limits. */
export const TRIP_STOPS_MAX = 100;
export const TRIP_NAME_MAX = 80;

export interface TripAheadPlan {
  name: string;
  stops: TripAheadStop[];
  ends_there: boolean;
}

export type TripAhead = TripAheadPlan & Omit<TripAsSent, keyof TripAheadPlan>;

/** Where their systems are, by the system's number. */
type Places = Record<string, TripPlace>;

export interface TripsAhead {
  /** False until the site has a place for them. */
  ready: boolean;
  /** The last changed first. */
  trips: TripAhead[];
  places: Places;
}

export interface TripAheadSaved {
  /** False: it has changed since, or is gone, and nothing was written. */
  saved: boolean;
  now: TripAhead | null;
  places: Places;
}

const whole = (trip: TripAsSent): TripAhead => ({
  ...trip,
  stops: trip.stops ?? [],
  ends_there: trip.ends_there ?? false,
});
const answered = ({ saved, now, places }: SavedAsSent): TripAheadSaved => ({
  saved,
  now: now ? whole(now) : null,
  places: places ?? {},
});

export const getTripsAhead = async (
  signal?: AbortSignal,
): Promise<TripsAhead> => {
  const { ready, trips, places } = (
    await getCall({ throwOnError: true, signal })
  ).data;
  return { ready, trips: (trips ?? []).map(whole), places: places ?? {} };
};

export const addTripAhead = async (
  account: string,
  plan: TripAheadPlan,
): Promise<TripAheadSaved> =>
  answered(
    (
      await addCall({
        body: plan,
        headers: { [SHOWN_FOR]: account },
        throwOnError: true,
      })
    ).data,
  );

/** Keep a trip that was changed from its version `was`. It still goes when the
 *  page is being closed. */
export const changeTripAhead = async (
  account: string,
  id: string,
  was: number,
  { name, stops, ends_there }: TripAheadPlan,
): Promise<TripAheadSaved> =>
  answered(
    (
      await changeCall({
        path: { trip_id: id },
        body: { name, stops, ends_there, was },
        headers: { [SHOWN_FOR]: account },
        throwOnError: true,
        keepalive: true,
      })
    ).data,
  );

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
