import { describe, expect, it } from 'vitest';
import type { JournalFlightDay, JournalFlightStop } from '$lib/api/client';
import story from '../../../cypress/fixtures/journeys/flight-log.json';
import {
  aimAtAll,
  clock,
  dayInWords,
  deathNote,
  daysOfMonth,
  FLIGHT_COLOUR,
  FLIGHT_GROUP,
  flightDrawing,
  flightOnCard,
  gapBefore,
  gapNote,
  holeNote,
  monthsOf,
  nameOfStop,
  nearestDay,
  placeOfStop,
  routeOfDay,
  stopMarks,
  stopNote,
  systemsOfDay,
} from './flight-log';
import { chosenDrawing, mapContent, OPENING_DISTANCE_LY } from './map-content';

// The site's own answers for a made-up flight between real systems
// (tests/helpers/my_flights.py says what is real in it).
const [FIRST] = Object.keys(story.day) as (keyof typeof story.day)[];
const DAY = (story.day[FIRST] as Record<string, unknown>)[
  '2026-12-20'
] as JournalFlightDay;
const changed = (
  change: (stop: JournalFlightStop, at: number) => Partial<JournalFlightStop>,
): JournalFlightDay => ({
  ...DAY,
  stops: DAY.stops.map((stop, at) => ({ ...stop, ...change(stop, at) })),
});

describe('a day on the map', () => {
  it('is every system once, and one line through the stops in order', () => {
    const drawing = flightDrawing(DAY);
    // Seven stops: the day began and ended at the same system.
    expect(DAY.stops).toHaveLength(7);
    expect(drawing.systems).toHaveLength(6);
    expect(drawing.lines).toHaveLength(1);
    expect(drawing.lines![0]).toMatchObject({
      name: 'Your route from Eta Carinae to Eta Carinae',
      points: DAY.stops.map(({ position }) => [
        position!.x,
        position!.y,
        position!.z,
      ]),
      categories: [FLIGHT_GROUP],
    });
  });

  it('breaks the line where some of the way is not known', () => {
    const lines = routeOfDay(
      changed((stop, at) => ({ joined: stop.joined && at !== 3 })),
    );
    expect(lines.map((line) => line.points.length)).toEqual([3, 4]);
    // The stops on both sides of the gap are still on the map.
    expect(systemsOfDay(DAY)).toHaveLength(6);
  });

  it('draws no line through a place nobody knows, and never puts it at Sol', () => {
    const lost = changed((_, at) => (at === 2 ? { position: null } : {}));
    expect(placeOfStop(lost.stops[2])).toBeNull();
    expect(routeOfDay(lost).map((line) => line.points.length)).toEqual([2, 4]);
    const atZero = { ...DAY.stops[1], position: { x: 0, y: 0, z: 0 } };
    expect(placeOfStop(atZero)).toBeNull();
  });

  it('gives its stops its own colour, over a star of the chosen system', () => {
    const chosen = systemsOfDay(DAY)[0];
    const content = mapContent([
      flightDrawing(DAY),
      chosenDrawing({
        chosen,
        stars: [],
        starsState: 'ready',
        starsCutShort: false,
      }),
    ]);
    expect(content.records[0].categories[0]).toBe(FLIGHT_GROUP);
    expect(content.groups[0].color).toEqual(FLIGHT_COLOUR);
  });

  it('has all of the day in the view, however short the way was', () => {
    const systems = systemsOfDay(DAY);
    const aim = aimAtAll('a day', systems)!;
    for (const { x, y, z } of systems)
      expect(
        Math.hypot(x - aim.cursor[0], y - aim.cursor[1], z - aim.cursor[2]),
      ).toBeLessThanOrEqual(aim.distance / 2);
    expect(aimAtAll('one', systems.slice(0, 1))?.distance).toBe(
      OPENING_DISTANCE_LY,
    );
    expect(aimAtAll('none', [])).toBeNull();
    // A phone's map is narrow: the same way from further out.
    expect(aimAtAll('a day', systems, 1.6)!.distance).toBeGreaterThan(
      1.5 * aim.distance,
    );
  });
});

describe('what is said of a stop', () => {
  const words = (at: number) =>
    stopMarks(DAY.stops[at]).map(({ text }) => text);

  it('names what was done there', () => {
    expect(words(3)).toEqual([
      '8 first discoveries',
      '8 scanned',
      '1 mapped',
      'Sampled Stratum Tectonicas',
    ]);
    expect(words(6)).toEqual(['Samples sold 69.6 M', 'Scans sold 3.2 M']);
    expect(words(2)).toEqual([]);
  });

  it('counts two samples of one species together, and one discovery in words', () => {
    expect(
      stopMarks({
        ...DAY.stops[2],
        first_discoveries: 1,
        samples: ['Frutexa Acus', 'Concha Labiata', 'Frutexa Acus'],
      }).map(({ text }) => text),
    ).toEqual([
      'First discovery',
      'Sampled Frutexa Acus × 2',
      'Sampled Concha Labiata',
    ]);
  });

  it('says the star, the distance and the carrier', () => {
    expect(stopNote(DAY.stops[0])).toBe('B class star · where the day began');
    expect(stopNote(DAY.stops[1])).toBe('K class star · 13.7 ly');
    expect(stopNote(DAY.stops[6])).toBe('B class star · by carrier · 46.8 ly');
    expect(stopNote({ ...DAY.stops[2], star_class: null })).toBe('26.1 ly');
  });

  it('is honest about a place the journals or the galaxy do not name', () => {
    expect(nameOfStop({ ...DAY.stops[1], system_name: null })).toBe(
      'System 1195645015202',
    );
    expect(
      nameOfStop({ ...DAY.stops[1], system_id64: null, system_name: null }),
    ).toBe('Your journals do not say where');
  });

  it('says a gap only after the first stop', () => {
    const gaps = (day: JournalFlightDay) =>
      day.stops.map((_, at) => gapBefore(day, at));
    expect(gaps(DAY)).not.toContain(true);
    expect(gaps(changed(() => ({ joined: false })))).toEqual([
      false,
      ...Array<boolean>(6).fill(true),
    ]);
  });

  it('says a death in a sentence, with what went unsold', () => {
    const [, SECOND] = Object.keys(story.day) as (keyof typeof story.day)[];
    const day = (story.day[SECOND] as Record<string, unknown>)[
      '2026-11-30'
    ] as JournalFlightDay;
    const place = day.stops.findIndex((stop) => stop.deaths.length);
    const [death] = day.stops[place].deaths;
    expect(deathNote(death, 'UTC')).toBe(
      'You died here at 13:31. Lost unsold: 1 sample and 2 scanned bodies, worth about 95.3 M.',
    );
    const lost = (change: Partial<NonNullable<typeof death.lost>>) =>
      deathNote({ ...death, lost: { ...death.lost!, ...change } }, 'UTC');
    expect(lost({ samples: 1200, bodies: 0 })).toBe(
      'You died here at 13:31. Lost unsold: 1,200 samples, worth about 95.3 M.',
    );
    // Some of it was there before a part that is missing.
    expect(lost({ samples: 4, bodies: 0, older: 25 })).toBe(
      'You died here at 13:31. Lost unsold: 4 samples, worth about 95.3 M. 25 older samples may have been sold before that: part of your journals is missing.',
    );
    // Nothing was carried, or the journals cannot say what.
    for (const said of [
      lost({ samples: 0, bodies: 0, worth_cr: 0 }),
      deathNote({ ...death, lost: null }, 'UTC'),
    ])
      expect(said).toBe('You died here at 13:31.');
    // The next flight starts wherever that left the member.
    expect(gapBefore(day, place + 1)).toBe(true);
    expect(gapNote(day, place + 1)).toBe(
      'You set off again from somewhere else',
    );
    expect(
      gapNote(
        changed(() => ({ joined: false })),
        1,
      ),
    ).toBe('Some of the way is not in your journals');
    // The map's own card leaves it out.
    expect(flightOnCard(day, day.stops[place].system_id64!)).not.toMatch(
      /died/iu,
    );
  });

  it('says from when to when a part is missing, on the member’s clock', () => {
    const hole = {
      from_at: '2026-12-20T17:52:00+00:00',
      to_at: '2026-12-21T11:02:00+00:00',
    };
    expect(holeNote(hole, 'UTC')).toBe(
      'Missing from your journals: 20 December, 17:52 to 21 December, 11:02',
    );
    expect(holeNote(hole, 'Asia/Tokyo')).toContain('21 December, 02:52 to');
  });

  it('of two commanders is two routes, and each gap is their own', () => {
    const both = story.both as unknown as JournalFlightDay;
    expect(
      routeOfDay(both).map(({ name, points }) => [name, points.length]),
    ).toEqual([
      ['Your route from Eta Carinae to NGC 3324 Sector UU-F c11-4', 2],
      ['Your route from Eta Carinae to Eta Carinae', 7],
    ]);
    // Each one's first stop has nothing before it, though the other's has.
    expect(both.stops.map((_, at) => gapBefore(both, at))).not.toContain(true);
    const names = (id: string) => (id === FIRST ? 'One' : 'Two');
    expect(flightOnCard(both, both.stops[2].system_id64!, names)).toMatch(
      /18:58, One.*; 19:02, Two/u,
    );
  });

  it('tells a system’s card each visit of the day', () => {
    expect(flightOnCard(DAY, DAY.stops[0].system_id64!)).toBe(
      'Sun, 20 Dec 2026: where the day began; 22:15, Samples sold 69.6 M, Scans sold 3.2 M',
    );
    expect(flightOnCard(DAY, '10477373803')).toBeNull();
  });
});

describe('times and days', () => {
  it('tells the time where the member is', () => {
    const at = '2026-07-20T23:30:00+00:00';
    expect(clock(at, 'UTC')).toBe('23:30');
    expect(clock(at, 'Europe/London')).toBe('00:30');
    expect(clock(at, 'America/New_York')).toBe('19:30');
  });

  it('names a day as itself, wherever the computer is', () => {
    expect(dayInWords('2026-12-20')).toBe('Sun, 20 Dec 2026');
  });

  it('lays a month out from Monday', () => {
    const december = daysOfMonth('2026-12');
    expect(december.slice(0, 2)).toEqual([null, '2026-12-01']);
    expect(december.at(-1)).toBe('2026-12-31');
    expect(daysOfMonth('2027-02')[0]).toBe('2027-02-01');
    expect(daysOfMonth('2028-02').at(-1)).toBe('2028-02-29');
    expect(daysOfMonth('2026-11').indexOf('2026-11-01')).toBe(6);
  });

  it('lists each month once, newest first', () => {
    expect(monthsOf(['2026-12-20', '2026-12-19', '2026-11-30'])).toEqual([
      '2026-12',
      '2026-11',
    ]);
  });

  it('goes to the nearest day that has something', () => {
    const days = ['2026-12-20', '2026-12-19', '2026-12-17'];
    expect(nearestDay(days, null)).toBe('2026-12-20');
    expect(nearestDay(days, 'latest')).toBe('2026-12-20');
    expect(nearestDay(days, '2026-12-19')).toBe('2026-12-19');
    expect(nearestDay(days, '2026-12-18')).toBe('2026-12-17');
    expect(nearestDay(days, '2020-01-01')).toBe('2026-12-17');
    expect(nearestDay([], '2026-12-18')).toBeNull();
  });
});
