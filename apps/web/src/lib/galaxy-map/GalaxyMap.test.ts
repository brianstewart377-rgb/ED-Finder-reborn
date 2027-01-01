import { cleanup, render, screen, within } from '@testing-library/svelte';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import solBox from './fixtures/map-systems-sol-box.json';
import towardsTheCore from './fixtures/systems-towards-the-core.json';
import GalaxyMap, { type MapAim, type MapResume } from './GalaxyMap.svelte';
import {
  failNextMap,
  FAKE_HOME,
  fakeMaps,
  resetFakeMaps,
  type FakeMap,
} from './fake-almanac';
import {
  JOURNEY_LINE_COLOUR,
  JOURNEY_LINE_WIDTH_PX,
  JOURNEY_LINES_GROUP,
  journeysDrawing,
  JOURNEYS_GROUP,
  mapContent,
  OPENING_DISTANCE_LY,
  starsDrawing,
  starsInRange,
  type BoxSystem,
  type Journey,
  type MapSystem,
  type Showing,
} from './map-content';
import { projector } from './marks/projection';

// The map draws with WebGL2, which the test browser does not have. A
// stand-in keeps what the page hands the map (see fake-almanac.ts).
vi.mock('@elite-dangerous-almanac/galaxy-map', () => import('./fake-almanac'));
vi.mock('@elite-dangerous-almanac/galaxy-map/nebulae', () => ({
  nebulae: { the: 'library’s own nebulae' },
}));

// The live site's real answer for the 30 ly box around Sol on 13 Nov 2026.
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
const ALPHA = SOL_BOX.find((system) => system.name === 'Alpha Centauri')!;
const BARNARD = SOL_BOX.find((system) => system.name === "Barnard's Star")!;
const asChosen = (system: BoxSystem): MapSystem => ({
  id64: system.id64,
  name: system.name,
  x: system.x,
  y: system.y,
  z: system.z,
  star: system.mainStarClass ?? null,
});

const looking = (chosen: MapSystem = SOL): Showing => ({
  chosen,
  stars: [],
  starsState: 'loading',
  starsCutShort: false,
});
const found = (chosen: MapSystem = SOL): Showing => ({
  ...looking(chosen),
  stars: starsInRange(SOL_BOX, chosen),
  starsState: 'ready',
});
// A real system far from Sol, with a visit that is this test's own.
const VISITED: Journey = {
  id64: '3068561197395',
  name: 'Wregoe SJ-I d9-89',
  x: 308.4375,
  y: -23.25,
  z: -253.0625,
  visits: 2,
  firstVisit: '2026-02-01T00:00:00Z',
  lastVisit: '2026-02-03T00:00:00Z',
};

const LOOKS = { names: true, regions: true, nebulae: true, grid: false };

/** What the page hands the map for a chosen system and the journeys. */
type Given = Partial<{
  showing: Showing | null;
  journeys: readonly Journey[] | null;
  aim: MapAim | null;
  looks: typeof LOOKS;
  hidden: ReadonlySet<string>;
  resume: MapResume | null;
  onLeave: (resume: MapResume) => void;
  onPick: (id64: string | null) => void;
}>;
const asGiven = ({ showing = null, journeys = null, ...rest }: Given = {}) => ({
  looks: LOOKS,
  content: mapContent([
    ...(showing ? [starsDrawing(showing)] : []),
    ...(journeys ? [journeysDrawing(journeys)] : []),
  ]),
  aim: showing
    ? {
        key: showing.chosen.id64,
        cursor: [showing.chosen.x, showing.chosen.y, showing.chosen.z] as const,
        distance: OPENING_DISTANCE_LY,
        pick: showing.chosen.id64,
      }
    : null,
  ...rest,
});

async function started(given: Given = {}) {
  const view = render(GalaxyMap, { props: asGiven(given) });
  await vi.waitFor(() =>
    expect(
      view.container.querySelector('[data-galaxy-map="ready"]'),
    ).not.toBeNull(),
  );
  return {
    ...view,
    rerender: (next: Given) => view.rerender(asGiven(next)),
    map: fakeMaps.at(-1) as FakeMap,
  };
}

/** Let the promises of ended flights run. */
const settled = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => resetFakeMaps());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('starting the map', () => {
  it('opens on the whole galaxy with nothing on it, nebulae on and none of the map’s own panels', async () => {
    const { map, container } = await started();
    expect(fakeMaps).toHaveLength(1);
    expect(map.canvas).toBe(container.querySelector('canvas'));
    expect(map.options.nebulae).toEqual({ the: 'library’s own nebulae' });
    expect(map.options.systemNames).toBe(true);
    expect(map.options.startView).toBeUndefined();
    // The page has its own Layers panel and its own card.
    expect(map.options.hud).toBeUndefined();
    expect(map.systemCount()).toBe(0);
    expect(map.flights).toHaveLength(0);
    expect(map.getView()).toEqual(FAKE_HOME);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says so in plain words when the map cannot start, and stops', async () => {
    // The map's own words (0.7.1) for a browser that draws on the processor.
    failNextMap(
      'This map needs hardware rendering. The browser reports "SwiftShader", which draws on the processor. See .devcontainer/README.md.',
    );
    const { container } = render(GalaxyMap, {
      props: asGiven({ showing: found() }),
    });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'The galaxy map could not start on this device.',
    );
    expect(alert).toHaveTextContent(
      'Close every window of the browser and open it again',
    );
    expect(alert).toHaveTextContent(
      'acceleration is on. The rest of the site works without it.',
    );
    expect(
      within(alert).getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
    // Its reason is passed on, without its pointer to its developers' notes.
    expect(alert).toHaveTextContent(
      'The browser reports "SwiftShader", which draws on the processor.',
    );
    expect(alert).not.toHaveTextContent('devcontainer');
    expect(
      container.querySelector('[data-galaxy-map="failed"]'),
    ).not.toBeNull();
    expect(fakeMaps[0].disposed).toBe(true);
    expect(fakeMaps[0].systemCount()).toBe(0);
  });

  it('blames the graphics card only when that is the reason', async () => {
    failNextMap('Failed to fetch dynamically imported module');
    render(GalaxyMap, { props: asGiven({ showing: found() }) });
    const alert = await screen.findByRole('alert');
    expect(alert).not.toHaveTextContent('graphics card');
    expect(
      within(alert).getByRole('button', { name: 'Try again' }),
    ).toBeVisible();
  });

  it('draws the region borders from as far out as it opens', () => {
    // The package as installed, with our patch (patches/README.md): as it is
    // published the borders stop at 30,000 light years, and it opens at 60,000.
    const code = readFileSync(
      resolve(
        process.cwd(),
        'node_modules/@elite-dangerous-almanac/galaxy-map/dist/index.js',
      ),
      'utf8',
    );
    const opens = Number(code.match(/\bdistance: ([1-9][\de]*),/u)?.[1]);
    const fade = code.match(/\bsi = ([\de]+), ci = ([\de]+),/u);
    expect(opens).toBe(60_000);
    expect(Number(fade?.[2])).toBeGreaterThan(opens);
    expect(Number(fade?.[1])).toBeGreaterThan(Number(fade?.[2]));
  });

  it('hears its movement keys only while the pointer or the focus is on it', async () => {
    const { map, container } = await started();
    const stage = container.querySelector<HTMLElement>('.galaxy-map-stage')!;
    // The keys are heard anywhere on the page, so they start switched off.
    expect(map.interaction.keys).toBe(false);
    expect(map.interaction.zoom).toBe(true);
    stage.dispatchEvent(new PointerEvent('pointerenter'));
    expect(map.interaction.keys).toBe(true);
    stage.dispatchEvent(new PointerEvent('pointerleave'));
    expect(map.interaction.keys).toBe(false);
    // The map can be reached with the Tab key, and says what the keys do.
    expect(stage.tabIndex).toBe(0);
    expect(stage).toHaveAccessibleName('Galaxy map');
    expect(stage).toHaveAccessibleDescription(/W A S D R and F move it/);
    expect(stage.getAttribute('role')).toBe('group');
    stage.focus();
    expect(map.interaction.keys).toBe(true);
    stage.blur();
    expect(map.interaction.keys).toBe(false);
  });

  it('is taken down when the page leaves', async () => {
    const { map, unmount } = await started();
    unmount();
    expect(map.disposed).toBe(true);
  });

  it('hands its graphics memory back when the page leaves, after the map is taken down', async () => {
    // A browser with real graphics: the tests' own has none.
    const order: string[] = [];
    const loseContext = vi.fn(() => order.push('memory handed back'));
    vi.stubGlobal('WebGL2RenderingContext', class {});
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(
        () =>
          ({
            getExtension: (name: string) =>
              name === 'WEBGL_lose_context' ? { loseContext } : null,
          }) as unknown as RenderingContext,
      );
    try {
      const { map, unmount } = await started();
      const dispose = map.dispose.bind(map);
      map.dispose = () => {
        order.push('map taken down');
        dispose();
      };
      expect(loseContext).not.toHaveBeenCalled();
      unmount();
      expect(order).toEqual(['map taken down', 'memory handed back']);
      expect(getContext).toHaveBeenCalledWith('webgl2');
    } finally {
      getContext.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

describe('a system chosen in Find', () => {
  it('is put on the map at once, selected, with its 15 ly range, and flown to', async () => {
    const { map } = await started({ showing: looking() });
    expect([...map.systems.keys()]).toEqual([SOL.id64]);
    expect(map.getSelection()?.name).toBe('Sol');
    expect(map.spheres).toEqual([
      expect.objectContaining({ position: [0, 0, 0], radius: 15 }),
    ]);
    expect(map.flights).toHaveLength(1);
    expect(map.flights[0].target).toEqual({
      cursor: [0, 0, 0],
      distance: 70,
      pitch: 35,
    });
    expect(map.isFlying()).toBe(true);
  });

  it('is looked at with all that belongs in the picture, by the size the picture has', async () => {
    const aim = (key: string): MapAim => ({
      key,
      cursor: [0, 0, 0],
      distance: 9_000,
      pitch: 62,
      pick: null,
      all: [
        [0, 0, -400],
        [300, 40, 900],
      ],
    });
    // Not laid out yet, as in a test's page: the look that came with it.
    const { map, rerender } = await started({ aim: aim('one') });
    expect(map.flights[0].target).toEqual({
      cursor: [0, 0, 0],
      distance: 9_000,
      pitch: 62,
    });
    const size = { width: 1136, height: 740 };
    vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(
      size.width,
    );
    vi.spyOn(
      HTMLCanvasElement.prototype,
      'clientHeight',
      'get',
    ).mockReturnValue(size.height);
    await rerender({ aim: aim('two') });
    const { yaw } = map.getView();
    const { target } = map.flights.at(-1)!;
    expect(target).toMatchObject({ pitch: 62, yaw });
    const put = projector(target as never, size);
    for (const place of aim('two').all!) {
      const { x, y } = put(place);
      expect(x).toBeGreaterThan(100);
      expect(x).toBeLessThan(size.width - 100);
      expect(y).toBeGreaterThan(50);
      expect(y).toBeLessThan(size.height - 40);
    }
  });

  it('gets its real stars when they arrive, each star class its own group, with nothing taken off the map first', async () => {
    const { map, rerender } = await started({ showing: looking() });
    expect(map.opened).toEqual([SOL.id64]);
    const fills = map.fills;
    await rerender({ showing: found() });
    expect(map.systemCount()).toBe(51);
    // Star classes differ: the M dwarfs and the G stars are separate groups
    // in separate colours, and Sol is among the G stars.
    expect(map.namesIn('G class star')).toContain('Sol');
    expect(map.namesIn('G class star')).toContain('Alpha Centauri');
    expect(map.namesIn('M class star')).toContain("Barnard's Star");
    expect(map.groups.get('G class star')!.color).not.toEqual(
      map.groups.get('M class star')!.color,
    );
    expect(map.groups.size).toBe(9);
    // Sol's own class leads the map's list, as it did before the stars came.
    expect([...map.groups.keys()][0]).toBe('G class star');
    // The stars were added to what was there: the map was not emptied, the
    // selection was not touched, and the one flight is still on its way.
    expect(map.fills).toBe(fills);
    expect(map.opened).toEqual([SOL.id64]);
    expect(map.getSelection()?.name).toBe('Sol');
    expect(map.flights).toHaveLength(1);
    expect(map.isFlying()).toBe(true);
    map.land();
    await settled();
    expect(map.getView()).toMatchObject({ cursor: [0, 0, 0], distance: 70 });
  });

  it('leaves the camera alone if the player took it before the stars arrived', async () => {
    const { map, rerender } = await started({ showing: looking() });
    map.playerMovesTo({ cursor: [500, 0, 500], distance: 2_000 });
    await settled();
    await rerender({ showing: found() });
    expect(map.systemCount()).toBe(51);
    expect(map.flights).toHaveLength(1);
    expect(map.getView()).toMatchObject({
      cursor: [500, 0, 500],
      distance: 2_000,
    });
    expect(map.getSelection()?.name).toBe('Sol');
  });

  it('flies to the next system chosen, and shows only that system’s stars', async () => {
    const { map, rerender } = await started({ showing: found() });
    map.land();
    await settled();
    const next = asChosen(ALPHA);
    await rerender({ showing: found(next) });
    expect(map.getSelection()?.name).toBe('Alpha Centauri');
    expect(map.flights.at(-1)!.target).toMatchObject({
      cursor: [ALPHA.x, ALPHA.y, ALPHA.z],
      distance: 70,
    });
    expect(map.spheres).toHaveLength(1);
    expect(map.spheres[0]).toMatchObject({
      position: [ALPHA.x, ALPHA.y, ALPHA.z],
    });
    // Sol is 4.4 ly from Alpha Centauri, so it is now one of the stars.
    expect(map.systems.has(SOL.id64)).toBe(true);
    expect(map.systemCount()).toBe(starsInRange(SOL_BOX, next).length + 1);
  });

  it('leaves the map exactly as the player has it when the same answer comes again', async () => {
    const { map, rerender } = await started({
      showing: found(),
      journeys: [VISITED],
    });
    map.land();
    await settled();
    map.playerSelects(BARNARD.id64);
    map.playerMovesTo({ cursor: [1, 2, 3], distance: 40 });
    const before = {
      fills: map.fills,
      opened: map.opened.length,
      view: map.getView(),
    };
    // A refreshed search hands the page the same systems as new objects.
    await rerender({ showing: found(), journeys: [{ ...VISITED }] });
    expect(map.fills).toBe(before.fills);
    expect(map.opened).toHaveLength(before.opened);
    expect(map.getView()).toEqual(before.view);
    expect(map.getSelection()?.name).toBe("Barnard's Star");
    expect(map.flights).toHaveLength(1);
    expect(map.systemCount()).toBe(52);
  });

  it('takes everything off the map when nothing is chosen any more', async () => {
    const { map, rerender } = await started({ showing: found() });
    await rerender({ showing: null });
    expect(map.systemCount()).toBe(0);
    expect(map.spheres).toEqual([]);
    expect(map.getSelection()).toBeNull();
  });
});

describe('the picked system', () => {
  it('tells the page which system the player picked, and when none is', async () => {
    const onPick = vi.fn();
    const { map, component } = await started({ showing: found(), onPick });
    // The chosen system is picked as the map goes to it.
    expect(onPick.mock.calls).toEqual([[SOL.id64]]);
    map.playerSelects(BARNARD.id64);
    expect(onPick).toHaveBeenLastCalledWith(BARNARD.id64);
    map.setSelection(null);
    expect(onPick).toHaveBeenLastCalledWith(null);
    // The page's own lists pick one the same way.
    component.pick(ALPHA.id64);
    expect(map.getSelection()?.name).toBe('Alpha Centauri');
    expect(onPick).toHaveBeenLastCalledWith(ALPHA.id64);
    expect(onPick).toHaveBeenCalledTimes(4);
  });

  it('says nothing of it while the map is filled again with the system still picked', async () => {
    const onPick = vi.fn();
    const { map, rerender } = await started({
      showing: found(),
      journeys: [VISITED],
      onPick,
    });
    map.playerSelects(BARNARD.id64);
    onPick.mockClear();
    const fills = map.fills;
    await rerender({ showing: found(), journeys: null, onPick });
    expect(map.fills).toBe(fills + 1);
    expect(map.getSelection()?.name).toBe("Barnard's Star");
    expect(onPick).not.toHaveBeenCalled();
  });

  it('says so when the system picked has left the map', async () => {
    const onPick = vi.fn();
    const { map, rerender } = await started({ journeys: [VISITED], onPick });
    map.playerSelects(VISITED.id64);
    await rerender({ journeys: null, onPick });
    expect(onPick).toHaveBeenLastCalledWith(null);
  });
});

describe('all of Find’s results in one view', () => {
  const RESULTS: MapAim = {
    key: 'results?by=economy',
    cursor: [10, 20, 30],
    distance: 400,
    pick: null,
  };

  it('is flown to with nothing picked, and left alone when it comes again', async () => {
    const { map, rerender } = await started({
      journeys: [VISITED],
      aim: RESULTS,
    });
    expect(map.flights).toHaveLength(1);
    expect(map.flights[0].target).toEqual({
      cursor: [10, 20, 30],
      distance: 400,
      pitch: 35,
    });
    expect(map.getSelection()).toBeNull();
    await rerender({ journeys: [VISITED], aim: { ...RESULTS } });
    expect(map.flights).toHaveLength(1);
  });
});

describe('the switches of how the map looks', () => {
  it('start as they were kept, and move the map’s own switches', async () => {
    const off = { names: false, regions: false, nebulae: false, grid: true };
    const { map, rerender } = await started({ looks: off });
    expect(map.options.systemNames).toBe(false);
    expect(map.looks).toEqual({ regions: false, nebulae: false, grid: true });
    await rerender({ looks: LOOKS });
    expect(map.looks).toEqual({ regions: true, nebulae: true, grid: false });
    expect(map.areSystemNamesVisible()).toBe(true);
    // Nothing on the map was touched for it.
    expect(map.fills).toBe(1);
  });
});

describe('My journeys', () => {
  it('adds the visited systems as their own group without moving the camera or the selection', async () => {
    const { map, rerender } = await started({ showing: found() });
    map.land();
    await settled();
    map.playerSelects(BARNARD.id64);
    map.playerMovesTo({ cursor: [1, 2, 3], distance: 40 });
    const before = map.getView();

    await rerender({ showing: found(), journeys: [VISITED] });
    expect(map.namesIn(JOURNEYS_GROUP)).toEqual(['Wregoe SJ-I d9-89']);
    expect(map.groups.get(JOURNEYS_GROUP)).toMatchObject({
      markerStyle: 'disc',
      visible: true,
    });
    expect(map.systemCount()).toBe(52);
    expect(map.getSelection()?.name).toBe("Barnard's Star");
    expect(map.getView()).toEqual(before);
    expect(map.flights).toHaveLength(1);
    // Switched off again: the visited systems go, the showing stays.
    await rerender({ showing: found(), journeys: null });
    expect(map.groups.has(JOURNEYS_GROUP)).toBe(false);
    expect(map.systemCount()).toBe(51);
    expect(map.getView()).toEqual(before);
  });

  it('shows with nothing chosen, and keeps a group that is switched off switched off', async () => {
    const hidden = new Set(['M class star']);
    const { map, rerender } = await started({ journeys: [VISITED], hidden });
    expect(map.namesIn(JOURNEYS_GROUP)).toEqual(['Wregoe SJ-I d9-89']);
    expect(map.flights).toHaveLength(0);
    // A system is chosen: its stars come, those of the class switched off too.
    await rerender({ showing: found(), journeys: [VISITED], hidden });
    expect(map.isCategoryVisible('M class star')).toBe(false);
    expect(map.isCategoryVisible('G class star')).toBe(true);
    // Another system, which fills the map again.
    await rerender({ showing: found(asChosen(ALPHA)), hidden });
    expect(map.isCategoryVisible('M class star')).toBe(false);
    await rerender({
      showing: found(asChosen(ALPHA)),
      hidden: new Set<string>(),
    });
    expect(map.isCategoryVisible('M class star')).toBe(true);
  });
});

describe('the routes of My journeys', () => {
  // Sol and three real systems on the line towards the galaxy's centre, each
  // within a jump of the next and the last 1,346 ly out (see the fixture's
  // own note). When each was first reached is this test's own.
  const PRAEA_EUQ = towardsTheCore.systems[2];
  const TRIP: Journey[] = [
    { id64: SOL.id64, name: SOL.name, x: 0, y: 0, z: 0 },
    ...towardsTheCore.systems
      .slice(0, 3)
      .map((system) => ({ ...system, id64: String(system.id64) })),
  ].map((place, day) => ({
    ...place,
    visits: 1,
    firstVisit: `2026-03-0${day + 1}T12:00:00Z`,
    lastVisit: '2026-06-01T00:00:00Z',
  }));
  const ROUTE = {
    name: 'Your route from Sol to Praea Euq EI-B d13-107',
    points: [
      [0, 0, 0],
      [PRAEA_EUQ.x, PRAEA_EUQ.y, PRAEA_EUQ.z],
    ],
    color: JOURNEY_LINE_COLOUR,
    width: JOURNEY_LINE_WIDTH_PX,
    categories: [JOURNEY_LINES_GROUP],
  };

  it('draws a long trip as a thin line, and its markers only near where the map looks', async () => {
    const { map, rerender } = await started({ journeys: TRIP });
    // Seen on the live site: from far out, the markers of a route ran into
    // one thick dark stroke, "like someone drew in paint".
    expect(map.lines).toEqual([ROUTE]);
    expect(map.groups.get(JOURNEYS_GROUP)).toMatchObject({
      markerStyle: 'disc',
      maxDrawRange: 1_000,
    });
    expect(map.namesIn(JOURNEYS_GROUP)).toHaveLength(4);
    // The lines are in a group of their own, named for what they are: the
    // owner asked that nobody take them for the whole of their travel.
    expect(JOURNEY_LINES_GROUP).toBe('My trips over 1,000 ly');
    expect(map.groups.has(JOURNEY_LINES_GROUP)).toBe(true);
    expect(map.namesIn(JOURNEY_LINES_GROUP)).toEqual([]);

    // A system chosen in Find gets its ball; the line is there once.
    await rerender({ showing: found(), journeys: TRIP });
    expect(map.lines).toEqual([ROUTE]);
    expect(map.spheres).toHaveLength(1);

    // My journeys switched off: the line goes with the markers.
    await rerender({ showing: found(), journeys: null });
    expect(map.lines).toEqual([]);
    expect(map.spheres).toHaveLength(1);
  });

  it('keeps the lines switched off when the map is filled again', async () => {
    const hidden = new Set([JOURNEY_LINES_GROUP]);
    const { map, rerender } = await started({
      showing: found(),
      journeys: TRIP,
      hidden,
    });
    expect(map.isShapeCategoryVisible(JOURNEY_LINES_GROUP)).toBe(false);
    const fills = map.fills;
    // Another system is chosen, which empties and fills the map.
    await rerender({ showing: found(asChosen(ALPHA)), journeys: TRIP, hidden });
    expect(map.fills).toBe(fills + 1);
    expect(map.lines).toEqual([ROUTE]);
    expect(map.isShapeCategoryVisible(JOURNEY_LINES_GROUP)).toBe(false);
    expect(map.isCategoryVisible(JOURNEYS_GROUP)).toBe(true);
  });
});

describe('the camera buttons of the page', () => {
  it('does not start a flight again that is already on its way to the chosen system', async () => {
    const { map, component } = await started({ showing: found() });
    expect(map.flights).toHaveLength(1);
    component.centre();
    expect(map.flights).toHaveLength(1);
    map.land();
    await settled();
    // Landed: now there is somewhere to fly back from.
    component.centre();
    expect(map.flights).toHaveLength(2);
  });

  it('fly back to the chosen system, and out to the whole galaxy', async () => {
    const { map, component } = await started({ showing: found() });
    map.land();
    await settled();
    map.playerMovesTo({ cursor: [900, 0, 0], distance: 5_000 });
    component.centre();
    expect(map.flights.at(-1)!.target).toEqual({
      cursor: [0, 0, 0],
      distance: 70,
      pitch: 35,
    });
    component.wholeGalaxy();
    expect(map.flights.at(-1)!.target).toEqual(FAKE_HOME);
    map.land();
    await settled();
    expect(map.getView()).toEqual(FAKE_HOME);
  });
});

describe('making sure what the map is handed gets drawn', () => {
  // The real map rests when nothing moves, and a change wakes it for about a
  // second only. On a page too busy to draw within that, the change was never
  // drawn (seen in a browser: a map opened where it was left had no markers
  // until the camera moved).
  let frames: (() => void)[];
  let cancelled: number[];
  beforeEach(() => {
    frames = [];
    cancelled = [];
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
      frames.push(run);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => cancelled.push(id));
  });
  afterEach(() => vi.unstubAllGlobals());
  const nextFrame = () => {
    const due = frames;
    frames = [];
    for (const run of due) run();
  };

  it('wakes the map from the next animation frame, without moving it or touching what is selected', async () => {
    const { map } = await started({ showing: found() });
    // Handed its systems, and not yet woken a second time.
    expect(map.systemCount()).toBe(51);
    expect(map.wakes).toBe(0);
    const before = {
      view: map.getView(),
      flights: map.flights.length,
      selected: map.getSelection()?.name,
      names: map.areSystemNamesVisible(),
    };
    nextFrame();
    expect(map.wakes).toBe(1);
    // The wake is the map's names switch set to the value it already had.
    expect(map.areSystemNamesVisible()).toBe(before.names);
    expect(map.getView()).toEqual(before.view);
    expect(map.flights).toHaveLength(before.flights);
    expect(map.getSelection()?.name).toBe(before.selected);
    // Nothing more is asked until the map is handed something again.
    nextFrame();
    expect(map.wakes).toBe(1);
  });

  it('asks for one wake however much is handed before the frame comes, and again after the next change', async () => {
    const { map, rerender } = await started({ showing: looking() });
    await rerender({ showing: found() });
    await rerender({ showing: found(), journeys: [VISITED] });
    expect(frames).toHaveLength(1);
    nextFrame();
    expect(map.wakes).toBe(1);
    await rerender({ showing: found(), journeys: null });
    expect(frames).toHaveLength(1);
    nextFrame();
    expect(map.wakes).toBe(2);
  });

  it('keeps a names switch the player turned off as it is', async () => {
    const { map } = await started({ showing: found() });
    map.namesVisible = false;
    nextFrame();
    expect(map.wakes).toBe(1);
    expect(map.areSystemNamesVisible()).toBe(false);
  });

  it('drops a wake that is still waiting when the page leaves', async () => {
    const { map, unmount } = await started({ showing: found() });
    expect(frames).toHaveLength(1);
    unmount();
    expect(cancelled).toEqual([1]);
    // Were the frame to come anyway, the map that was taken down is left alone.
    nextFrame();
    expect(map.wakes).toBe(0);
  });
});

describe('leaving and coming back', () => {
  it('hands back where the camera was, and opens there again without a flight', async () => {
    const onLeave = vi.fn<(resume: MapResume) => void>();
    const first = await started({ showing: found(), onLeave });
    first.map.land();
    await settled();
    first.map.playerMovesTo({ cursor: [10, 0, 10], distance: 300, yaw: 40 });
    first.unmount();
    expect(onLeave).toHaveBeenCalledTimes(1);
    const resume = onLeave.mock.calls[0][0];
    expect(resume).toEqual({
      view: { cursor: [10, 0, 10], distance: 300, yaw: 40, pitch: 35 },
      home: FAKE_HOME,
      shownId: SOL.id64,
      picked: SOL.id64,
    });

    const second = await started({ showing: found(), resume });
    expect(second.map.options.startView).toEqual(resume.view);
    expect(second.map.systemCount()).toBe(51);
    expect(second.map.flights).toHaveLength(0);
    expect(second.map.getView()).toEqual(resume.view);
    // The whole-galaxy button still knows the view the map first opened on.
    second.component.wholeGalaxy();
    expect(second.map.flights[0].target).toEqual(FAKE_HOME);
  });

  it('picks the system whose card was open once it is on the map, unless another is picked by then', async () => {
    const view = { cursor: [10, 0, 10], distance: 300, yaw: 40, pitch: 35 };
    const resume = {
      view,
      home: FAKE_HOME,
      shownId: null,
      picked: VISITED.id64,
    } as MapResume;
    const other = { ...VISITED, id64: ALPHA.id64, name: ALPHA.name };
    const first = await started({ resume, journeys: [other] });
    expect(first.map.getSelection()).toBeNull();
    await first.rerender({ resume, journeys: [other, VISITED] });
    expect(first.map.getSelection()?.name).toBe(VISITED.name);
    expect(first.map.getView()).toEqual(view);
    cleanup();

    const second = await started({ resume, journeys: [other] });
    second.map.playerSelects(other.id64);
    await second.rerender({ resume, journeys: [other, VISITED] });
    expect(second.map.getSelection()?.name).toBe(ALPHA.name);
  });

  it('left while still flying to a system, it opens there and flies the rest of the way', async () => {
    const onLeave = vi.fn<(resume: MapResume) => void>();
    const first = await started({ showing: found(), onLeave });
    // The flight to Sol has not landed when the page is left.
    expect(first.map.flights).toHaveLength(1);
    first.unmount();
    const resume = onLeave.mock.calls[0][0];
    // Sol was not reached, so it is not handed back as shown.
    expect(resume.shownId).toBeNull();

    const second = await started({ showing: found(), resume });
    expect(second.map.options.startView).toEqual(resume.view);
    expect(second.map.flights).toHaveLength(1);
    expect(second.map.flights[0].target).toMatchObject({
      cursor: [0, 0, 0],
      distance: 70,
    });
    expect(second.map.getSelection()?.name).toBe('Sol');
  });
});

describe('the map’s licence', () => {
  const fromWeb = (path: string) => resolve(process.cwd(), path);
  // pnpm keeps a package's own dependencies beside it.
  const galaxyMap = realpathSync(
    fromWeb('node_modules/@elite-dangerous-almanac/galaxy-map'),
  );
  const SHIPPED: [string, string][] = [
    ['galaxy-map-LICENSE.txt', resolve(galaxyMap, 'LICENSE.md')],
    [
      'galaxy-map-THIRD_PARTY_NOTICES.txt',
      resolve(galaxyMap, 'THIRD_PARTY_NOTICES.md'),
    ],
    ['almanac-core-LICENSE.txt', resolve(galaxyMap, '../core/LICENSE')],
    [
      'almanac-core-THIRD_PARTY_NOTICES.txt',
      resolve(galaxyMap, '../core/THIRD_PARTY_NOTICES.md'),
    ],
    ['gl-matrix-LICENSE.txt', resolve(galaxyMap, '../../gl-matrix/LICENSE.md')],
  ];

  it.each(SHIPPED)(
    'ships %s exactly as the installed package has it',
    (shipped, installed) => {
      expect(readFileSync(fromWeb(`static/licences/${shipped}`), 'utf8')).toBe(
        readFileSync(installed, 'utf8'),
      );
    },
  );

  it('shows every "Required Notice" line of the licence beside the map', async () => {
    // PolyForm Noncommercial 1.0.0 asks that anyone given a copy also gets
    // the terms and each line beginning "Required Notice:". The licence's
    // own worked example is a quoted line ("> Required Notice: …").
    const notices = readFileSync(resolve(galaxyMap, 'LICENSE.md'), 'utf8')
      .split(/\r?\n/u)
      .map((line) => line.trimEnd())
      .filter((line) => line.startsWith('Required Notice:'));
    expect(notices).toEqual([
      'Required Notice: Copyright 2026 Dark Session (https://github.com/Elite-Dangerous-Almanac/Galaxy-Map)',
    ]);
    const { container } = await started();
    const shown = container
      .querySelector('.galaxy-map-notice')!
      .textContent!.replace(/\s+/gu, ' ');
    for (const notice of notices) expect(shown).toContain(notice);
    expect(shown).toContain('property of Frontier Developments plc');
  });

  it('links the terms and the notices, to files the site serves', async () => {
    const { container } = await started();
    const links = [...container.querySelectorAll('.galaxy-map-notice a')]
      .map((link) => link.getAttribute('href') ?? '')
      .filter((href) => href.includes('/licences/'));
    expect(links).toHaveLength(2);
    for (const href of links)
      expect(
        existsSync(fromWeb(`static${href.slice(href.indexOf('/licences/'))}`)),
      ).toBe(true);
  });

  it('shows the notice even where the map cannot start', async () => {
    failNextMap('no graphics card');
    const { container } = render(GalaxyMap, { props: asGiven() });
    await screen.findByRole('alert');
    expect(
      container.querySelector('.galaxy-map-notice')!.textContent,
    ).toContain('Required Notice: Copyright 2026 Dark Session');
  });
});
