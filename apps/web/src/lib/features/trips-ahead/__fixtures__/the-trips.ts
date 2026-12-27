// The member's planned trips, for the tests of the pages with "Add to trip": it
// keeps them as the site does (tests/test_trips_ahead.py holds the site to it),
// and can be out of reach.
import type {
  TripAhead,
  TripAheadPlan,
  TripAheadSaved,
  TripsAhead,
} from '$lib/api/client';

const ID = '00000000-0000-4000-8000-0000000000';

export const theTrips = {
  kept: [] as TripAhead[],
  ready: true,
  reachable: true,
  /** Where the systems are that the site has a place for. */
  places: {} as TripsAhead['places'],
  /** How often they were asked for. */
  asked: 0,
  clear(): void {
    this.kept = [];
    this.places = {};
    this.ready = this.reachable = true;
    this.asked = 0;
  },
  /** One that is there already. */
  has(plan: Partial<TripAheadPlan & Pick<TripAhead, 'flown'>> = {}): TripAhead {
    const trip: TripAhead = {
      name: 'Round Carina',
      stops: [],
      ends_there: false,
      ...plan,
      trip_id: `${ID}${10 + this.kept.length}`,
      version: 1,
      changed_at: '2026-12-23T12:00:00Z',
    };
    this.kept = [trip, ...this.kept];
    return trip;
  },
  /** The names of the systems in the one changed last. */
  get systems(): string[] {
    return (this.kept[0]?.stops ?? []).map((one) => one.system);
  },
};

function answers(): void {
  if (!theTrips.reachable) throw new Error('out of reach');
}

/** For the stand-in of '$lib/api/client'. */
export const tripsApi = {
  TRIP_STOPS_MAX: 100,
  TRIP_NAME_MAX: 80,
  async getTripsAhead(): Promise<TripsAhead> {
    theTrips.asked += 1;
    answers();
    return {
      ready: theTrips.ready,
      trips: structuredClone(theTrips.kept),
      places: theTrips.places,
    };
  },
  async addTripAhead(_: string, plan: TripAheadPlan): Promise<TripAheadSaved> {
    answers();
    return {
      saved: true,
      now: structuredClone(theTrips.has(plan)),
      places: theTrips.places,
    };
  },
  async changeTripAhead(
    _: string,
    id: string,
    was: number,
    { name, stops, ends_there }: TripAheadPlan,
  ): Promise<TripAheadSaved> {
    answers();
    const before = theTrips.kept.find((one) => one.trip_id === id);
    if (before?.version !== was)
      return { saved: false, now: before ?? null, places: theTrips.places };
    const now = structuredClone({
      ...before,
      name,
      stops: [...stops],
      ends_there,
      version: was + 1,
    });
    theTrips.kept = [now, ...theTrips.kept.filter((one) => one !== before)];
    return { saved: true, now: structuredClone(now), places: theTrips.places };
  },
  async removeTripAhead(_: string, id: string): Promise<void> {
    answers();
    theTrips.kept = theTrips.kept.filter((one) => one.trip_id !== id);
  },
};
