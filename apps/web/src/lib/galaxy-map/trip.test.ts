import { describe, expect, it } from 'vitest';
import type { JournalTripFlown } from '$lib/api/client';
import recorded from '../../../cypress/fixtures/journeys/trips.json';
import {
  daysInWords,
  isBroken,
  isOnTrip,
  systemsOfTrip,
  thinnedInWords,
  TRIP_GROUP,
  tripDrawing,
  tripInAddress,
  tripOnCard,
} from './trip';

// What the site's own code says of two trips of a made-up flight between real
// systems (tests/test_journal_trips.py holds the file to the code).
const [GOING, WHOLE] = Object.values(
  recorded.trip,
) as unknown as JournalTripFlown[];

describe('a trip on the map', () => {
  it('is every system once, and a line for each part that is in the journals', () => {
    const drawing = tripDrawing(WHOLE);
    expect(WHOLE.route).toHaveLength(9);
    expect(drawing.systems).toHaveLength(6);
    expect(drawing.systems[0].groups).toEqual([TRIP_GROUP]);
    // The journal between the 17th and the 19th was lost.
    expect(drawing.lines!.map((line) => line.points.length)).toEqual([2, 7]);
    expect(isBroken(WHOLE.route)).toBe(true);
    expect(tripDrawing(GOING).lines).toHaveLength(1);
    expect(isBroken(GOING.route)).toBe(false);
  });

  it('never draws a place nobody knows', () => {
    const lost = {
      ...GOING,
      route: GOING.route.map((stop, at) =>
        at === 2 ? { ...stop, position: null } : stop,
      ),
    };
    expect(systemsOfTrip(lost)).toHaveLength(5);
    expect(tripDrawing(lost).lines!.map((one) => one.points.length)).toEqual([
      2, 4,
    ]);
  });
});

describe('what is said of a trip', () => {
  it('says its days, and that it is still going', () => {
    expect(daysInWords(WHOLE.trip)).toBe('17 Dec 2026 to 20 Dec 2026');
    expect(daysInWords(GOING.trip)).toBe('Since 20 Dec 2026');
    expect(
      daysInWords({ first_day: '2026-12-17', last_day: '2026-12-17' }),
    ).toBe('17 Dec 2026');
  });

  it('has its first day and its last, and with no last every day since', () => {
    const on = (trip: JournalTripFlown) =>
      ['2026-12-16', '2026-12-17', '2026-12-20', '2026-12-21'].filter((day) =>
        isOnTrip(day, trip.trip),
      );
    expect(on(WHOLE)).toEqual(['2026-12-17', '2026-12-20']);
    expect(on(GOING)).toEqual(['2026-12-20', '2026-12-21']);
  });

  it('says so when the map does not have every stop', () => {
    expect(thinnedInWords(WHOLE)).toBeNull();
    for (const [one_in, said] of [
      [2, 'every 2nd stop'],
      [3, 'every 3rd stop'],
      [11, 'every 11th stop'],
      [21, 'every 21st stop'],
    ] as const)
      expect(thinnedInWords({ one_in })).toContain(said);
  });

  it('says on a system’s card which days it was passed', () => {
    const [eta] = WHOLE.route;
    expect(tripOnCard(WHOLE, eta.system_id64!)).toBe(
      'Carina, the long way: 17 Dec 2026, 19 Dec 2026, 20 Dec 2026',
    );
    expect(tripOnCard(WHOLE, '1')).toBeNull();
    // Only where it set out from: no arrival there is in the trip.
    const begun = { ...GOING, route: GOING.route.slice(0, 2) };
    expect(tripOnCard(begun, GOING.route[0].system_id64!)).toBe(
      'To the nebula: where it set out from',
    );
  });

  it('is told from a day in the address by its number', () => {
    expect(tripInAddress(WHOLE.trip.trip_id)).toBe(WHOLE.trip.trip_id);
    for (const other of [null, '', 'latest', 'trips', '2026-12-20', 'x-1'])
      expect(tripInAddress(other)).toBeNull();
  });
});
