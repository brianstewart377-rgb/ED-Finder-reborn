import { describe, expect, it } from 'vitest';
import solBox from './fixtures/map-systems-sol-box.json';
import findNearSol from './fixtures/find-sol-first-60.json';
import towardsTheCore from './fixtures/systems-towards-the-core.json';
import {
  boxAround,
  chosenFromFind,
  EACH_COMMANDERS_LINES,
  JOURNEY_LINE_COLOUR,
  JOURNEY_LINE_STEP_LY,
  JOURNEY_LINE_WIDTH_PX,
  JOURNEY_LINES_GROUP,
  JOURNEY_LINES_IN_SHORT,
  JOURNEY_LINES_WORDS,
  JOURNEY_MARKERS_WITHIN_LY,
  journeyLines,
  JOURNEYS_ASKED_FOR,
  JOURNEYS_COLOUR,
  JOURNEYS_GROUP,
  JOURNEYS_WORDS,
  LONGEST_JUMP_LY,
  journeysDrawing,
  mapContent as merged,
  starsDrawing,
  visitsInWords,
  OPENING_DISTANCE_LY,
  RANGE_LY,
  rangeSphere,
  showingInWords,
  starClassInBox,
  starGroup,
  starGroups,
  whatToAdd,
  starsInRange,
  STARS_ASKED_FOR,
  type BoxSystem,
  type Journey,
  type MapSystem,
  type Showing,
} from './map-content';

// The live site's real answer for the 30 ly box around Sol on 13 Nov 2026
// (see the file's own note), with its fields named as the API client names
// them.
const SOL_BOX: BoxSystem[] = solBox.response.systems.map((system) => ({
  id64: String(system.id64),
  name: system.name,
  x: system.x,
  y: system.y,
  z: system.z,
  mainStarClass: system.main_star_class,
}));
const SOL: MapSystem = {
  id64: '10477373803',
  name: 'Sol',
  x: 0,
  y: 0,
  z: 0,
  star: 'G2',
};
// The first row Find gave for "within 500 ly of Sol" that day.
const WREGOE_ROW = findNearSol.results[0];
const WREGOE: MapSystem = {
  id64: String(WREGOE_ROW.id64),
  name: WREGOE_ROW.name,
  ...WREGOE_ROW.coords,
  star: WREGOE_ROW.main_star_type,
};

const solShowing = (changes: Partial<Showing> = {}): Showing => ({
  chosen: SOL,
  stars: starsInRange(SOL_BOX, SOL),
  starsState: 'ready',
  starsCutShort: false,
  ...changes,
});

/** What the map holds with the stars and My journeys on, or without one. */
const mapContent = (
  showing: Showing | null,
  journeys: readonly Journey[] | null,
) =>
  merged([
    ...(showing ? [starsDrawing(showing)] : []),
    ...(journeys ? [journeysDrawing(journeys)] : []),
  ]);

// Real systems of the box, with visits that are this test's own: nobody's
// journal is kept in the repository.
const ALPHA = SOL_BOX.find((system) => system.name === 'Alpha Centauri')!;
const visit = (
  system: BoxSystem,
  visits: number,
  firstVisit: string,
  lastVisit: string,
): Journey => ({
  id64: system.id64,
  name: system.name,
  x: system.x,
  y: system.y,
  z: system.z,
  visits,
  firstVisit,
  lastVisit,
});
const JOURNEYS: Journey[] = [
  visit(ALPHA, 3, '2026-01-02T10:00:00Z', '2026-03-04T12:00:00Z'),
  // A system outside every showing: Find's first result, 400 ly from Sol.
  {
    id64: WREGOE.id64,
    name: WREGOE.name,
    x: WREGOE.x,
    y: WREGOE.y,
    z: WREGOE.z,
    visits: 1,
    firstVisit: '2026-02-01T00:00:00Z',
    lastVisit: '2026-02-01T00:00:00Z',
  },
];

describe('a star’s group and colour', () => {
  // Star names as Find gives them, read from the live site on 13 Nov 2026.
  it.each([
    ['M (Red dwarf) Star', 'M class star'],
    ['K (Yellow-Orange) Star', 'K class star'],
    ['G (White-Yellow) Star', 'G class star'],
    ['F (White) Star', 'F class star'],
    ['A (Blue-White) Star', 'A class star'],
    ['B (Blue-White) Star', 'B class star'],
    ['L (Brown dwarf) Star', 'L brown dwarf'],
    ['T (Brown dwarf) Star', 'Y / T brown dwarf'],
    ['T Tauri Star', 'T Tauri / AeBe Herbig'],
    ['M (Red giant) Star', 'M / K giant or supergiant'],
    ['Neutron Star', 'Neutron star'],
    ['Black Hole', 'Black hole'],
    ['White Dwarf (DA) Star', 'White dwarf'],
  ])('%s is drawn as %s, in a colour bright enough to see', (star, group) => {
    const found = starGroup(star);
    expect(found.name).toBe(group);
    expect(found.color).toHaveLength(3);
    for (const part of found.color) {
      expect(Number.isInteger(part)).toBe(true);
      expect(part).toBeGreaterThanOrEqual(0);
      expect(part).toBeLessThanOrEqual(255);
    }
    expect(Math.max(...found.color)).toBeGreaterThanOrEqual(100);
  });

  it('takes the colour the rest of the site draws the class in', () => {
    // $lib/spatial/stellar-presentation: an M class core is [1, 0.2, 0.06]
    // and a G class core [1, 0.98, 0.66]. A black hole's core is black, so
    // it takes its ring's colour, [0.56, 0.43, 0.34].
    expect(starGroup('M (Red dwarf) Star').color).toEqual([255, 51, 15]);
    expect(starGroup('G2').color).toEqual([255, 250, 168]);
    expect(starGroup('Black Hole').color).toEqual([143, 110, 87]);
    expect(starGroup(null).name).toBe('Unknown star class');
  });

  it('puts every star class of the real box in a group of its own class', () => {
    for (const system of SOL_BOX) {
      const group = starGroup(system.mainStarClass).name;
      if (system.mainStarClass == null)
        expect(group).toBe('Unknown star class');
      else expect(group, system.mainStarClass).not.toBe('Unknown star class');
    }
    // Different classes are different groups in different colours.
    expect(starGroup('G2').name).toBe('G class star');
    expect(starGroup('D5').name).toBe('White dwarf');
    expect(starGroup('Y0').name).toBe('Y / T brown dwarf');
    expect(starGroup('G2').color).not.toEqual(starGroup('M3').color);
  });

  it('lists the groups among some systems commonest first, each once', () => {
    const systems = ['M3', 'K1', 'M5', null].map((star) => ({ star }));
    expect(starGroups(systems).map((group) => group.name)).toEqual([
      'M class star',
      'K class star',
      'Unknown star class',
    ]);
    expect(starGroups([])).toEqual([]);
  });
});

describe('the real stars in range of a chosen system', () => {
  it('asks the site for the box around it, widened to whole light years', () => {
    expect(RANGE_LY).toBe(15);
    expect(boxAround(SOL)).toEqual({
      minX: -15,
      maxX: 15,
      minY: -15,
      maxY: 15,
      minZ: -15,
      maxZ: 15,
      limit: STARS_ASKED_FOR,
    });
    expect(boxAround(WREGOE)).toMatchObject({
      minX: 293,
      maxX: 324,
      minY: -39,
      maxY: -8,
      minZ: -269,
      maxZ: -238,
    });
  });

  it('keeps those within 15 ly, nearest first, without the chosen system', () => {
    const stars = starsInRange(SOL_BOX, SOL);
    // The box holds 84 systems. 33 sit in its corners, further than 15 ly;
    // Sol is the chosen one.
    expect(SOL_BOX).toHaveLength(84);
    expect(stars).toHaveLength(50);
    expect(
      stars.every((star) => star.distance <= 15 && star.id64 !== SOL.id64),
    ).toBe(true);
    for (let index = 1; index < stars.length; index += 1)
      expect(stars[index - 1].distance).toBeLessThanOrEqual(
        stars[index].distance,
      );
    // Our data holds a system named "Test" one light year from Sol, with no
    // star class.
    expect(stars[0]).toEqual({
      id64: '7780433924818',
      name: 'Test',
      x: -1,
      y: 0,
      z: 0,
      star: null,
      distance: 1,
    });
    expect(stars[1].name).toBe('Alpha Centauri');
    expect(stars[1].distance.toFixed(2)).toBe('4.38');
    expect(stars.at(-1)!.name).toBe('LHS 449');
    expect(starsInRange(SOL_BOX, SOL, 5)).toHaveLength(2);
  });

  it('reads the chosen system’s own star class from the same answer', () => {
    expect(starClassInBox(SOL_BOX, SOL.id64)).toBe('G2');
    expect(starClassInBox(SOL_BOX, WREGOE.id64)).toBeNull();
  });
});

describe('a system chosen in Find', () => {
  it('is taken with its name, position and star, as Find holds them', () => {
    expect(
      chosenFromFind({ ...WREGOE_ROW, id64: String(WREGOE_ROW.id64) }),
    ).toEqual(WREGOE);
    expect(
      chosenFromFind({ id64: '42', name: '  ', coords: { x: 1, y: 2, z: 3 } }),
    ).toEqual({ id64: '42', name: 'System 42', x: 1, y: 2, z: 3, star: null });
  });

  it('is not shown without a position, and never on top of Sol', () => {
    expect(chosenFromFind(null)).toBeNull();
    expect(chosenFromFind({ id64: '42', name: 'Somewhere' })).toBeNull();
    expect(
      chosenFromFind({ id64: '42', coords: { x: 1, y: null, z: 3 } }),
    ).toBeNull();
    expect(
      chosenFromFind({ id64: '42', coords: { x: 1, y: Number.NaN, z: 3 } }),
    ).toBeNull();
    // Our data stores an unknown position as 0, 0, 0: only Sol is there.
    expect(
      chosenFromFind({ id64: '42', coords: { x: 0, y: 0, z: 0 } }),
    ).toBeNull();
    expect(
      chosenFromFind({
        id64: '10477373803',
        name: 'Sol',
        coords: { x: 0, y: 0, z: 0 },
      }),
    ).toMatchObject({ name: 'Sol', x: 0, y: 0, z: 0 });
  });
});

describe('what the map is handed', () => {
  it('gets the chosen system first, then every star, each in its own star’s group', () => {
    const content = mapContent(solShowing(), null);
    expect(content.records).toHaveLength(51);
    expect(content.records[0]).toEqual({
      name: 'Sol',
      id64: '10477373803',
      coords: { x: 0, y: 0, z: 0 },
      categories: ['G class star'],
      primaryStar: 'G2',
    });
    expect(content.records[2]).toEqual({
      name: 'Alpha Centauri',
      id64: '1178708478315',
      coords: { x: 3.03125, y: -0.09375, z: 3.15625 },
      categories: ['G class star'],
      primaryStar: 'G2',
    });
    // Sol's own class first, then the others, the commonest first.
    expect(content.groups.map((group) => group.name)).toEqual([
      'G class star',
      'M class star',
      'Y / T brown dwarf',
      'K class star',
      'F class star',
      'A class star',
      'L brown dwarf',
      'Unknown star class',
      'White dwarf',
    ]);
    // Star classes differ on the map: no two groups share a colour.
    const colours = content.groups.map((group) => group.color.join());
    expect(new Set(colours).size).toBe(colours.length);
    // Every record's group is one the map was told about.
    const told = new Set(content.groups.map((group) => group.name));
    for (const made of content.records)
      expect(told.has(made.categories[0]), made.name).toBe(true);
    // No system is on the map twice.
    expect(new Set(content.records.map((made) => made.id64)).size).toBe(51);
  });

  it('draws the claim range as a faint 15 ly ball around the chosen system', () => {
    expect(mapContent(solShowing(), null).spheres).toEqual([
      {
        name: '15 ly around Sol',
        position: [0, 0, 0],
        radius: 15,
        color: [255, 170, 80],
        opacity: 0.1,
      },
    ]);
    expect(rangeSphere(WREGOE).position).toEqual([308.4375, -23.25, -253.0625]);
    expect(OPENING_DISTANCE_LY).toBeGreaterThan(2 * RANGE_LY);
  });

  it('shows the chosen system alone until the stars have been found', () => {
    const content = mapContent(
      solShowing({ stars: [], starsState: 'loading' }),
      null,
    );
    expect(content.records.map((made) => made.name)).toEqual(['Sol']);
    expect(content.spheres).toHaveLength(1);
  });

  it('is empty with nothing chosen and My journeys off', () => {
    expect(mapContent(null, null)).toEqual({
      groups: [],
      records: [],
      spheres: [],
      lines: [],
    });
  });

  it('adds the visited systems as one quiet group, each system once', () => {
    const content = mapContent(solShowing(), JOURNEYS);
    expect(content.groups.at(-2)).toEqual({
      name: JOURNEYS_GROUP,
      color: JOURNEYS_COLOUR,
      description: JOURNEYS_WORDS,
      markerStyle: 'disc',
      // From further out the markers of a route run into one thick stroke.
      maxDrawRange: 1_000,
    });
    expect(JOURNEY_MARKERS_WITHIN_LY).toBe(1_000);
    expect(JOURNEYS_WORDS).toContain('within 1,000 ly');
    // Then the lines' own group, named for what the lines are, so that
    // nobody takes them for the whole of their travel. It holds no system.
    expect(content.groups.at(-1)).toEqual({
      name: 'My trips over 1,000 ly',
      color: JOURNEY_LINE_COLOUR,
      description: JOURNEY_LINES_WORDS,
    });
    expect(JOURNEY_LINES_GROUP).toBe('My trips over 1,000 ly');
    expect(JOURNEY_LINES_WORDS).toContain('Shorter travel has no line');
    expect(JOURNEY_LINES_IN_SHORT).toBe('lines are trips over 1,000 ly');
    expect(
      content.records.some((made) =>
        made.categories.includes(JOURNEY_LINES_GROUP),
      ),
    ).toBe(false);
    expect(content.groups[0].name).toBe('G class star');
    // Alpha Centauri is a star in range and visited: one marker, in its
    // star's colour, counted in both groups.
    const alpha = content.records.filter((made) => made.id64 === ALPHA.id64);
    expect(alpha).toHaveLength(1);
    expect(alpha[0].categories).toEqual(['G class star', JOURNEYS_GROUP]);
    // The system visited far from Sol is a marker of the journeys alone.
    expect(content.records.at(-1)).toEqual({
      name: WREGOE.name,
      id64: WREGOE.id64,
      coords: { x: 308.4375, y: -23.25, z: -253.0625 },
      categories: [JOURNEYS_GROUP],
    });
    expect(content.records).toHaveLength(52);
    expect(new Set(content.records.map((made) => made.id64)).size).toBe(52);
  });

  it('shows the visited systems with nothing chosen, and no range', () => {
    const content = mapContent(null, JOURNEYS);
    expect(content.groups.map((group) => group.name)).toEqual([
      JOURNEYS_GROUP,
      JOURNEY_LINES_GROUP,
    ]);
    expect(content.records.map((made) => made.name)).toEqual([
      'Alpha Centauri',
      WREGOE.name,
    ]);
    expect(content.spheres).toEqual([]);
    // Alpha Centauri and a system 400 ly off are no long trip: no line.
    expect(content.lines).toEqual([]);
    // Switched on with no visits: the two groups are there, empty.
    expect(mapContent(null, []).groups).toHaveLength(2);
    expect(JOURNEYS_ASKED_FOR).toBe(20_000);
  });
});

describe('what to add to the map when nothing has to come off it', () => {
  const alone = solShowing({ stars: [], starsState: 'loading' });

  it('adds a system’s stars to it when they arrive: new groups at the end, new systems, the same ball', () => {
    const drawn = mapContent(alone, null);
    const next = mapContent(solShowing(), null);
    const add = whatToAdd(drawn, next)!;
    expect(add.groups.map((group) => group.name)).toEqual(
      next.groups.slice(1).map((group) => group.name),
    );
    expect(add.groups).toHaveLength(8);
    // Sol is on the map already, and unchanged.
    expect(add.records).toHaveLength(50);
    expect(add.records.map((made) => made.name)).not.toContain('Sol');
    expect(add.shapes).toBe(false);
    // Adding them gives the same groups, in the same order, as starting again.
    expect([...drawn.groups, ...add.groups]).toEqual(next.groups);
  });

  it('adds nothing when the same answer comes again', () => {
    expect(
      whatToAdd(
        mapContent(solShowing(), JOURNEYS),
        mapContent(solShowing(), [
          ...JOURNEYS.map((journey) => ({ ...journey })),
        ]),
      ),
    ).toEqual({ groups: [], records: [], shapes: false });
  });

  it('adds a system chosen while only the journeys were on the map, with its ball', () => {
    const add = whatToAdd(
      mapContent(null, JOURNEYS),
      mapContent(solShowing(), JOURNEYS),
    )!;
    expect(add.groups[0].name).toBe('G class star');
    expect(add.shapes).toBe(true);
    // Alpha Centauri was a visited system; it is now also a star in range,
    // so it is given again, in its star's group first.
    expect(
      add.records.find((made) => made.id64 === ALPHA.id64)!.categories,
    ).toEqual(['G class star', JOURNEYS_GROUP]);
    expect(add.records.map((made) => made.name)).not.toContain(WREGOE.name);
  });

  it('cannot add when something has to come off: another system chosen, or the journeys switched off', () => {
    const wregoe: Showing = { ...alone, chosen: WREGOE };
    expect(
      whatToAdd(mapContent(solShowing(), null), mapContent(wregoe, null)),
    ).toBeNull();
    expect(
      whatToAdd(
        mapContent(solShowing(), JOURNEYS),
        mapContent(solShowing(), null),
      ),
    ).toBeNull();
    expect(
      whatToAdd(mapContent(alone, null), mapContent(null, null)),
    ).toBeNull();
  });

  it('adds the journeys once stars are on the map, and takes none of them off', () => {
    const add = whatToAdd(
      mapContent(solShowing(), null),
      mapContent(solShowing(), JOURNEYS),
    )!;
    expect(add.groups.map((group) => group.name)).toEqual([
      JOURNEYS_GROUP,
      JOURNEY_LINES_GROUP,
    ]);
    // Alpha Centauri again, now in both its groups, and the one far away.
    expect(add.records.map((made) => made.name)).toEqual([
      'Alpha Centauri',
      WREGOE.name,
    ]);
  });
});

describe('the routes the player travelled, as lines', () => {
  // Real systems on the line from Sol towards the galaxy's centre, each
  // within a jump (500 ly) of the next, then Colonia and Sagittarius A*
  // (see the file's own note). When each was first reached is this test's
  // own: nobody's journal is kept in the repository.
  const [
    HIP_86404, // 462 ly from Sol
    HIP_86522, // 898 ly
    PRAEA_EUQ, // 1,346 ly
    BLU_THUA_C6, // 1,794 ly
    BLU_THUA_D8, // 2,259 ly
    BLU_THUA_B55, // 2,705 ly
    SMOJAI, // 3,158 ly
    COLONIA,
    SAGITTARIUS_A,
  ] = towardsTheCore.systems.map((system) => ({
    ...system,
    id64: String(system.id64),
  }));
  const HOME = { id64: SOL.id64, name: SOL.name, x: 0, y: 0, z: 0 };
  type Place = typeof HOME;
  /** Each place first reached a day after the one before it. */
  const reachedInOrder = (...places: Place[]): Journey[] =>
    places.map((place, day) => ({
      ...place,
      visits: 1,
      firstVisit: `2026-03-${String(day + 1).padStart(2, '0')}T12:00:00Z`,
      lastVisit: '2026-06-01T00:00:00Z',
    }));
  const at = (place: Place) => [place.x, place.y, place.z];
  const pointsOf = (journeys: readonly Journey[]) =>
    journeyLines(journeys).map((line) => line.points);

  it('joins the systems of a long trip in the order they were first reached, a step at a time', () => {
    const trip = reachedInOrder(
      HOME,
      HIP_86404,
      HIP_86522,
      PRAEA_EUQ,
      BLU_THUA_C6,
      BLU_THUA_D8,
      BLU_THUA_B55,
    );
    // Its points are the first system, then each one at least 1,000 ly on
    // from the point before: 1,346 ly from Sol, then 1,359 ly from there.
    expect(JOURNEY_LINE_STEP_LY).toBe(1_000);
    expect(journeyLines(trip)).toEqual([
      {
        name: 'Your route from Sol to Blu Thua HK-Y b55-0',
        points: [at(HOME), at(PRAEA_EUQ), at(BLU_THUA_B55)],
        color: JOURNEY_LINE_COLOUR,
        width: JOURNEY_LINE_WIDTH_PX,
        // Its group is named for what it is, and can be switched off in
        // the map's own panel without the markers.
        categories: [JOURNEY_LINES_GROUP],
      },
    ]);
  });

  it('ends the line at the last system reached, though that is less than a step on', () => {
    expect(
      pointsOf(
        reachedInOrder(
          HOME,
          HIP_86404,
          HIP_86522,
          PRAEA_EUQ,
          BLU_THUA_C6,
          BLU_THUA_D8,
        ),
      ),
    ).toEqual([[at(HOME), at(PRAEA_EUQ), at(BLU_THUA_D8)]]);
  });

  it('goes by when each system was first reached, not by the order of the list', () => {
    const trip = reachedInOrder(
      HOME,
      HIP_86404,
      HIP_86522,
      PRAEA_EUQ,
      BLU_THUA_C6,
      BLU_THUA_D8,
      BLU_THUA_B55,
    );
    const shuffled = [3, 6, 0, 5, 1, 4, 2].map((index) => trip[index]);
    expect(journeyLines(shuffled)).toEqual(journeyLines(trip));
  });

  it('draws no line for a place never left', () => {
    // Travel that stays within 1,000 ly of where it began: 898 ly at most.
    expect(journeyLines(reachedInOrder(HOME, HIP_86404, HIP_86522))).toEqual(
      [],
    );
    // And the 50 systems around Sol, reached one after another.
    expect(
      journeyLines(
        reachedInOrder(
          ...SOL_BOX.map(({ id64, name, x, y, z }) => ({
            id64,
            name,
            x,
            y,
            z,
          })),
        ),
      ),
    ).toEqual([]);
    expect(journeyLines([])).toEqual([]);
  });

  it('joins no two systems further apart than any jump goes, and starts again past the gap', () => {
    expect(LONGEST_JUMP_LY).toBe(500);
    // Out from Sol; then Colonia, 22,000 ly away, reached by a road already
    // travelled or not in the journals; then a second trip further in.
    const journeys = reachedInOrder(
      HOME,
      HIP_86404,
      HIP_86522,
      PRAEA_EUQ,
      COLONIA,
      BLU_THUA_C6,
      BLU_THUA_D8,
      BLU_THUA_B55,
      SMOJAI,
      SAGITTARIUS_A,
    );
    expect(pointsOf(journeys)).toEqual([
      [at(HOME), at(PRAEA_EUQ)],
      [at(BLU_THUA_C6), at(SMOJAI)],
    ]);
    // Colonia and Sagittarius A* are on no line: each was reached alone.
    const drawn = pointsOf(journeys).flat();
    expect(drawn).not.toContainEqual(at(COLONIA));
    expect(drawn).not.toContainEqual(at(SAGITTARIUS_A));
  });

  it('leaves out a system whose first visit has no date it can read', () => {
    const trip = reachedInOrder(
      HOME,
      HIP_86404,
      HIP_86522,
      PRAEA_EUQ,
      BLU_THUA_C6,
    );
    // Without Praea Euq the trip is 1,794 ly long but has a 896 ly gap in
    // it, so it is two places never left.
    const undated = trip.map((journey) =>
      journey.id64 === PRAEA_EUQ.id64
        ? { ...journey, firstVisit: null }
        : journey,
    );
    expect(journeyLines(undated)).toEqual([]);
    const unreadable = trip.map((journey) =>
      journey.id64 === PRAEA_EUQ.id64
        ? { ...journey, firstVisit: 'not a date' }
        : journey,
    );
    expect(journeyLines(unreadable)).toEqual([]);
    expect(journeyLines(trip)).toHaveLength(1);
  });

  // When each of the two commanders first reached a place: `turns` is theirs,
  // in the order of the clock, one after the other.
  const flownByTwo = (...turns: [who: 0 | 1, place: Place][]): Journey[] => {
    const names = ['Test Commander One', 'Test Commander Two'];
    const found = new Map<string, Journey>();
    turns.forEach(([commander, place], hour) => {
      const at = `2026-03-01T${String(hour).padStart(2, '0')}:00:00Z`;
      const before = found.get(place.id64);
      found.set(place.id64, {
        ...place,
        visits: (before?.visits ?? 0) + 1,
        firstVisit: before?.firstVisit ?? at,
        lastVisit: at,
        firstOf: [
          ...(before?.firstOf ?? []),
          { commander, name: names[commander], at },
        ],
      });
    });
    return [...found.values()];
  };

  it('keeps a long trip whole while the other commander flies somewhere else', () => {
    // One leaves Sol for the core; the other is at Colonia all the while.
    const journeys = flownByTwo(
      [0, HOME],
      [1, COLONIA],
      [0, HIP_86404],
      [0, HIP_86522],
      [1, SAGITTARIUS_A],
      [0, PRAEA_EUQ],
      [0, BLU_THUA_C6],
      [1, SMOJAI],
      [0, BLU_THUA_D8],
    );
    expect(
      journeyLines(journeys).map(({ name, points }) => ({ name, points })),
    ).toEqual([
      {
        name: `Test Commander One: route from Sol to ${BLU_THUA_D8.name}`,
        points: [at(HOME), at(PRAEA_EUQ), at(BLU_THUA_D8)],
      },
    ]);
  });

  it('joins no system of one commander to one of the other', () => {
    // Together these would be one road from Sol to Blu Thua. Neither of them
    // flew it: each went under 1,000 ly.
    expect(
      journeyLines(
        flownByTwo(
          [0, HOME],
          [0, HIP_86404],
          [0, HIP_86522],
          [1, PRAEA_EUQ],
          [1, BLU_THUA_C6],
          [1, BLU_THUA_D8],
        ),
      ),
    ).toEqual([]);
  });

  it('draws the road for each of two who flew it, and says whose it is', () => {
    const road = [HOME, HIP_86404, HIP_86522, PRAEA_EUQ];
    const journeys = flownByTwo(
      ...road.map((place): [0, Place] => [0, place]),
      ...road.map((place): [1, Place] => [1, place]),
    );
    expect(journeys).toHaveLength(4);
    expect(journeyLines(journeys).map(({ name }) => name)).toEqual([
      'Test Commander One: route from Sol to Praea Euq EI-B d13-107',
      'Test Commander Two: route from Sol to Praea Euq EI-B d13-107',
    ]);
    const said = (all: readonly Journey[]) =>
      journeysDrawing(all).groups.find(
        ({ name }) => name === JOURNEY_LINES_GROUP,
      )?.description;
    expect(said(journeys)).toContain(EACH_COMMANDERS_LINES);
    expect(said(reachedInOrder(...road))).not.toContain(EACH_COMMANDERS_LINES);
  });

  it('hands the map the lines with the journeys, and none without them', () => {
    const trip = reachedInOrder(HOME, HIP_86404, HIP_86522, PRAEA_EUQ);
    expect(mapContent(null, trip).lines).toEqual(journeyLines(trip));
    expect(mapContent(solShowing(), trip).lines).toHaveLength(1);
    expect(mapContent(solShowing(), null).lines).toEqual([]);
    // More of a trip arriving changes its line: the map must draw it again.
    const longer = reachedInOrder(
      HOME,
      HIP_86404,
      HIP_86522,
      PRAEA_EUQ,
      BLU_THUA_C6,
    );
    expect(
      whatToAdd(mapContent(null, trip), mapContent(null, longer))!.shapes,
    ).toBe(true);
    expect(
      whatToAdd(mapContent(null, trip), mapContent(null, [...trip]))!.shapes,
    ).toBe(false);
  });
});

describe('a visited system, in words', () => {
  it('says when and how often the player visited it', () => {
    expect(visitsInWords(JOURNEYS[0])).toBe(
      'You have been here 3 times, first on 2 Jan 2026, last on 4 Mar 2026.',
    );
    // One visit: one date, not the same date twice.
    expect(visitsInWords(JOURNEYS[1])).toBe(
      'You have been here once, on 1 Feb 2026.',
    );
    expect(
      visitsInWords({ ...JOURNEYS[1], firstVisit: null, lastVisit: null }),
    ).toBe('You have been here once.');
  });

  it('says it of each commander by name, the one who was there last first', () => {
    const [one, two, nobody] = [
      ['Test Commander One', 3, '2026-01-02', '2026-12-04'],
      ['Test Commander Two', 1, '2026-02-01', '2026-02-01'],
      [null, 2, '2025-03-01', '2025-03-01'],
    ].map(([name, visits, first, last]) => ({
      name: name as string | null,
      visits: visits as number,
      firstVisit: `${first}T10:00:00Z`,
      lastVisit: `${last}T12:00:00Z`,
    }));
    const says = (each: (typeof one)[], short = false) =>
      visitsInWords({ ...JOURNEYS[0], each }, short);
    expect(says([two, one])).toBe(
      'Test Commander One has been here 3 times, last on 4 Dec 2026. Test Commander Two once, on 1 Feb 2026.',
    );
    expect(says([two, one], true)).toBe(
      'Test Commander One: 3 times, last 4 Dec 2026. Test Commander Two: once, 1 Feb 2026.',
    );
    // Only one of the two was there: by name all the same.
    expect(says([two])).toBe(
      'Test Commander Two has been here once, on 1 Feb 2026.',
    );
    // From before the journals were kept by commander: no name is made up.
    expect(says([nobody, two, { ...nobody, visits: 1 }])).toBe(
      'Test Commander Two has been here once, on 1 Feb 2026. One of your commanders 3 times, on 1 Mar 2025: the journals do not say which.',
    );
    for (const each of [[nobody], []])
      expect(says(each)).toBe(
        'You have been here 3 times, first on 2 Jan 2026, last on 4 Mar 2026.',
      );
  });
});

describe('the showing in words, for every reader', () => {
  it('says what is on the map, and what is still on its way', () => {
    expect(showingInWords(null)).toBe(
      'Choose a system to see the real stars around it.',
    );
    expect(showingInWords(solShowing())).toBe(
      'Sol and the 50 real stars within 15 ly of it.',
    );
    expect(
      showingInWords(solShowing({ stars: [], starsState: 'loading' })),
    ).toBe('Flying to Sol. Looking for the real stars within 15 ly of it…');
    expect(
      showingInWords(solShowing({ stars: [], starsState: 'failed' })),
    ).toBe('Sol is on the map. The stars within 15 ly of it did not load.');
    expect(showingInWords(solShowing({ starsCutShort: true }))).toBe(
      'Sol and 50 of the real stars within 15 ly of it: more than the site returns at once.',
    );
    expect(
      showingInWords(solShowing({ stars: solShowing().stars.slice(0, 1) })),
    ).toBe('Sol and the 1 real star within 15 ly of it.');
  });
});
