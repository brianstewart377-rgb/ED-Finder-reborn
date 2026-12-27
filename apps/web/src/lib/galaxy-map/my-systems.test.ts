import { describe, expect, it } from 'vitest';
import box from './fixtures/map-systems-sol-box.json';
import { MAP_LAYERS, type MapData, type MapLayer } from './layers';
import { mapContent, starsInRange, type MapSystem } from './map-content';
import {
  beenHereFrom,
  coloniesDrawing,
  coloniesInWords,
  colonyNote,
  type Been,
  type BeenHere,
  type Colony,
} from './my-systems';

// The systems are real, from the live site's answer for the 30 ly box around
// Sol. Who has claimed or visited them is this test's own.
const SOL: MapSystem = {
  id64: '10477373803',
  name: 'Sol',
  x: 0,
  y: 0,
  z: 0,
  star: 'G2',
};
const STARS = starsInRange(
  box.response.systems.map((one) => ({
    ...one,
    id64: String(one.id64),
    mainStarClass: one.main_star_class,
  })),
  SOL,
);
const [NEAREST, SECOND, THIRD] = STARS;

const NOTHING: MapData = {
  results: null,
  showing: null,
  me: null,
  journeys: null,
  colonies: null,
  carriers: null,
  planned: null,
  been: null,
  bookmarks: null,
  buying: null,
  targets: null,
};
const layer = (id: string): MapLayer =>
  MAP_LAYERS.find((one) => one.id === id)!;

const colony = (
  place: MapSystem | null,
  more: Partial<Colony> = {},
): Colony => ({
  id64: place?.id64 ?? '1',
  name: place?.name ?? 'Nowhere',
  place,
  claimedAt: '2026-11-14T01:51:22Z',
  building: 0,
  finished: 0,
  left: 0,
  ...more,
});

const been = (system: MapSystem, more: Partial<Been> = {}): [string, Been] => [
  system.id64,
  {
    id64: system.id64,
    visits: 1,
    firstVisit: '2026-12-01T10:00:00Z',
    lastVisit: '2026-12-01T10:00:00Z',
    bodiesScanned: 3,
    everyBody: false,
    ...more,
  },
];
const HERE: BeenHere = {
  asked: new Set([SOL, ...STARS.slice(0, 5)].map((one) => one.id64)),
  been: new Map([been(NEAREST), been(SECOND, { everyBody: true })]),
  onRecord: new Map([
    [SOL.id64, 40],
    [NEAREST.id64, 1],
    [THIRD.id64, 0],
  ]),
};
const AROUND_SOL: MapData = {
  ...NOTHING,
  showing: {
    chosen: SOL,
    stars: STARS,
    starsState: 'ready',
    starsCutShort: false,
  },
  been: HERE,
};

describe('My colonies', () => {
  it('has a ring round each, so that it is not told by its colour alone', () => {
    const drawing = coloniesDrawing([colony(NEAREST)]);
    expect(drawing.systems.map((one) => one.system)).toEqual([NEAREST]);
    const [ring] = drawing.lines!;
    expect(ring.categories).toEqual(['My colonies']);
    for (const [x, y, z] of ring.points)
      expect(
        Math.hypot(x - NEAREST.x, y - NEAREST.y, z - NEAREST.z),
      ).toBeCloseTo(2);
    expect(ring.points.at(-1)![0]).toBeCloseTo(ring.points[0][0]);
  });

  it('never draws one whose place is not known', () => {
    const drawing = coloniesDrawing([colony(null)]);
    expect([drawing.systems, drawing.lines]).toEqual([[], []]);
  });

  it('is drawn before what else is known of the system', () => {
    const both: MapData = { ...AROUND_SOL, colonies: [colony(NEAREST)] };
    const content = mapContent(
      MAP_LAYERS.flatMap((one: MapLayer) => one.draw(both) ?? []),
    );
    expect(
      content.records.find((one) => one.id64 === NEAREST.id64)!.categories[0],
    ).toBe('My colonies');
  });

  it('says how the builds stand', () => {
    expect(
      colonyNote(colony(NEAREST, { building: 2, finished: 1, left: 12345 })),
    ).toBe(
      'Claimed 14 Nov 2026 · 2 being built · 1 finished · 12,345 t still to deliver',
    );
    expect(colonyNote(colony(NEAREST))).toBe(
      'Claimed 14 Nov 2026 · no builds known yet',
    );
    expect(colonyNote(colony(NEAREST, { claimedAt: null, finished: 3 }))).toBe(
      '3 finished',
    );
    expect(
      colonyNote(colony(NEAREST, { claimedAt: null, mayBeFinished: 12 })),
    ).toBe('12 may be finished');
    expect(
      colonyNote(
        colony(NEAREST, {
          claimedAt: null,
          building: 1,
          left: 40,
          unticked: 2,
        }),
      ),
    ).toBe('1 being built · 40 t still to deliver · 2 unticked in Haul');
  });

  it('says of all of them together what Haul says, and how many it leaves out', () => {
    const two = [
      colony(NEAREST, { building: 2, left: 1_200, mayBeFinished: 1 }),
      colony(null, { building: 1, left: 34 }),
    ];
    expect(coloniesInWords(two)).toBe(
      '2 systems · 3 being built · 1,234 t still to deliver · 1 not counted: not read for two weeks, it may be finished',
    );
    expect(
      coloniesInWords([
        ...two,
        colony(null, { mayBeFinished: 8, unticked: 4 }),
      ]),
    ).toMatch(
      /· 9 not counted: not read for two weeks, they may be finished · 4 unticked in Haul$/u,
    );
  });
});

describe('Where I’ve been', () => {
  it('puts each system asked about in one of three groups, and no other', () => {
    const drawing = layer('been').draw(AROUND_SOL)!;
    const named = (name: string) =>
      drawing.systems
        .filter((one) => one.groups[0] === name)
        .map((one) => one.system.name);
    expect(named('Visited')).toEqual([NEAREST.name]);
    expect(named('Every body scanned by you')).toEqual([SECOND.name]);
    expect(named('Not in your journals')).toHaveLength(4);
    expect(drawing.systems).toHaveLength(HERE.asked.size);
    // Told apart by shape as well as by colour.
    expect(drawing.groups.map((group) => group.markerStyle)).toEqual([
      undefined,
      'disc',
      'disc',
    ]);
  });

  it('lists what is still to scan, nearest first', () => {
    const listed = layer('been').list(AROUND_SOL);
    expect(listed.map((one) => one.name)).toEqual([
      'Sol',
      NEAREST.name,
      ...STARS.slice(2, 5).map((one) => one.name),
    ]);
    const note = (id64: string) => layer('been').notes!.of(AROUND_SOL, id64);
    expect(note(SOL.id64)).toBe(
      'The chosen system · not in your journals · 40 bodies on record',
    );
    expect(note(NEAREST.id64)).toBe(
      `${NEAREST.distance.toFixed(2)} ly · visited, 3 scanned · 1 body on record`,
    );
    expect(note(THIRD.id64)).toMatch(/ · no bodies on record$/u);
  });

  it('says so when there are more stars than are asked about at once', () => {
    const says = (stars: typeof STARS) =>
      layer('been').says({
        ...AROUND_SOL,
        showing: { ...AROUND_SOL.showing!, stars },
      });
    const four =
      '1 visited · 1 with every body scanned · 4 not in the journals you have uploaded';
    expect(says(STARS.slice(0, 5))).toBe(four);
    expect(says(STARS)).toBe(`${four} · only the nearest stars are marked`);
  });

  it('names each of two commanders on the card, and counts the bodies together', () => {
    const here = beenHereFrom([SOL.id64], {
      systems: [
        {
          system_id64: SOL.id64,
          visits: 4,
          first_visited_at: '2026-02-01T10:00:00Z',
          last_visited_at: '2026-12-04T10:00:00Z',
          by_commander: [
            {
              name: 'Test Commander Two',
              visits: 1,
              first_visited_at: '2026-02-01T10:00:00Z',
              last_visited_at: '2026-02-01T10:00:00Z',
            },
            {
              name: 'Test Commander One',
              visits: 3,
              first_visited_at: '2026-02-01T10:00:00Z',
              last_visited_at: '2026-12-04T10:00:00Z',
            },
          ],
          bodies_scanned: 3,
          every_body_scanned: false,
        },
      ],
      bodies_on_record: {},
    });
    expect(layer('been').tells({ ...AROUND_SOL, been: here }, SOL.id64)).toBe(
      'Test Commander One: 3 times, last 4 Dec 2026. Test Commander Two: once, 1 Feb 2026. 3 bodies scanned by you',
    );
  });

  it('says on the card only what the journals can say', () => {
    const says = (id64: string, data: MapData = AROUND_SOL) =>
      layer('been').tells(data, id64);
    expect(says(SOL.id64)).toBe(
      'Not in the journals you have uploaded · 40 bodies on record',
    );
    expect(says(NEAREST.id64)).toBe(
      'You have been here once, on 1 Dec 2026. 3 bodies scanned by you · 1 body on record',
    );
    // My journeys says the visits itself, when it is on.
    expect(says(SECOND.id64, { ...AROUND_SOL, journeys: [] })).toBe(
      'Every body scanned by you',
    );
    expect(says(STARS.at(-1)!.id64)).toBeNull();
    // The visits' own row, of a member's first system.
    const visit = { id64: SOL.id64, visits: 1 } as NonNullable<
      MapData['journeys']
    >[number];
    const row = (journeys: MapData['journeys']) =>
      layer('journeys').says({ ...AROUND_SOL, journeys });
    expect(row([visit])).toBe('1 system');
    expect(row([visit, visit])).toBe('2 systems');
    for (const one of MAP_LAYERS)
      expect(`${one.about} ${one.says(AROUND_SOL)}`).not.toMatch(
        /never|not visited/iu,
      );
  });
});
