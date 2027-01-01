// What has which sign in the Map's Exobiology view, and what is said of it. The
// answers are this code's own, recorded for the browser journeys (tests/test_my_samples.py
// and its like); what is changed in them is said here.
import { describe, expect, it } from 'vitest';
import type {
  ExobiologyFlownPast,
  ExobiologyMySamples,
  ExobiologySample,
  ExobiologyTargets,
  ExobiologyWhereToSell,
} from '$lib/api/client';
import { asKept } from '$lib/features/exobiology/next-targets';
import { starGroup } from '$lib/galaxy-map/map-content';
import type { SignId } from '$lib/galaxy-map/marks/signs';
import { apart } from '$lib/spatial/apart';
import flownPast from '../../../../cypress/fixtures/journeys/exobiology-flown-past.json';
import samplesOnMap from '../../../../cypress/fixtures/journeys/exobiology-my-samples-on-map.json';
import nearEtaCarinae from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import whereToSell from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';
import {
  exobiologyView,
  targetsFor,
  VIEW_AIM,
  type KeyRowId,
  type ViewGiven,
} from './exobiology-view';

const found = nearEtaCarinae as unknown as ExobiologyTargets;
const samples = samplesOnMap as unknown as ExobiologyMySamples;
const passed = flownPast as unknown as ExobiologyFlownPast;
const selling = whereToSell as unknown as ExobiologyWhereToSell;
const [, FIRST, SECOND] = samples.holdings;

const ETA = {
  id64: found.start.id64,
  name: found.start.name,
  ...found.places[found.start.id64],
  star: null,
};
const STOPS = found.stops.map((stop) => ({
  ...asKept(stop, stop.targets, false),
  place: found.places[stop.system.id64],
}));
const given = (more: Partial<ViewGiven> = {}): ViewGiven => ({
  me: ETA,
  here: 'You are here',
  isThere: true,
  rangeLy: 30,
  targets: STOPS,
  trip: null,
  marked: {},
  holding: FIRST,
  maybeSold: null,
  onMap: samples.on_map!,
  passed,
  sell: selling.samples,
  off: new Set(),
  settled: true,
  room: 1,
  ...more,
});
const view = (more: Partial<ViewGiven> = {}) => exobiologyView(given(more));
const marksOf = (shown: ReturnType<typeof view>, sign: SignId) =>
  shown.marks.marks.filter((one) => one.sign === sign);
const namesOf = (shown: ReturnType<typeof view>, sign: SignId) =>
  marksOf(shown, sign).map(({ name }) => name);
const row = (shown: ReturnType<typeof view>, id: KeyRowId) =>
  shown.rows.find((one) => one.id === id)!;
const YR_U = 'Bleia Eork YR-U c19-1';
const YU_P = 'NGC 3324 Sector YU-P d5-18';
const WU_F = 'NGC 3324 Sector WU-F c11-1';

describe('the targets along the trip in EDMC', () => {
  const names = found.stops.map(({ system }) => system.name);
  const stop = (n: number) => ({
    system_id64: found.stops[n].system.id64,
    system: names[n],
  });
  /** PUT TOGETHER: where a trip ends, which is no target. */
  const SELL = {
    system_id64: '2957217181161',
    system: 'NGC 5315 Sector PD-S b4-1',
  };
  /** In another order than the list, and one of them beyond the first ten. */
  const TRIP = {
    kind: 'trip' as const,
    done: 0,
    stops: [stop(3), stop(11), stop(1), SELL],
  };
  const order = (shown: ReturnType<typeof view>) =>
    shown.next.map(({ name }) => names.indexOf(name));

  it('come first, in its order, with their numbers in every place', () => {
    const shown = view({ trip: TRIP });
    expect(order(shown)).toEqual([3, 11, 1, 0, 2]);
    expect(namesOf(shown, 'target').slice(0, 4)).toEqual(
      [3, 11, 1, 0].map((n) => names[n]),
    );
    expect(marksOf(shown, 'target').map(({ number }) => number)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(shown.lines.get(found.stops[3].system.id64)![0]).toMatchObject({
      number: 1,
    });
    expect(shown.before).toBeNull();
  });

  it('go on with it, and what it has gone past comes last', () => {
    expect(order(view({ trip: { ...TRIP, done: 2 } }))).toEqual([
      1, 0, 2, 4, 5,
    ]);
    const few = { targets: STOPS.slice(0, 4) };
    expect(order(view({ ...few, trip: { ...TRIP, done: 2 } }))).toEqual([
      1, 0, 2, 3,
    ]);
    // Finished: as they were found.
    expect(order(view({ ...few, trip: { ...TRIP, done: 4 } }))).toEqual([
      0, 1, 2, 3,
    ]);
  });

  it('stay as they are with shopping, with nothing and with a trip that is done', () => {
    for (const trip of [
      null,
      { ...TRIP, kind: 'buying' as const },
      { ...TRIP, done: 4 },
    ]) {
      const shown = view({ trip });
      expect(order(shown)).toEqual([0, 1, 2, 3, 4]);
      expect(shown.before).toBeNull();
    }
  });

  it('say where the trip goes first where that is no target, but not of where they are', () => {
    const trip = { ...TRIP, stops: [SELL, stop(3)] };
    // Also of a trip through none of them, and with no targets at all.
    const other = { ...TRIP, stops: [SELL] };
    expect(order(view({ trip: other }))).toEqual([0, 1, 2, 3, 4]);
    expect(view({ trip: other }).before).toBe(SELL.system);
    expect(view({ trip, targets: [] }).before).toBe(SELL.system);
    const shown = view({ trip });
    expect(shown.before).toBe(SELL.system);
    expect(order(shown)[0]).toBe(3);
    expect(
      view({ trip, me: { ...ETA, id64: SELL.system_id64 } }).before,
    ).toBeNull();
  });

  it('wait until it is known, and no number is there before', () => {
    const shown = view({ trip: undefined });
    expect(row(shown, 'target').count).toBeNull();
    expect(shown.next).toEqual([]);
    expect(namesOf(shown, 'target')).toEqual([]);
  });
});

describe('how far a jump goes', () => {
  const note = (more: Partial<ViewGiven>) =>
    row(view({ rangeLy: null, ...more }), 'rings').note;
  it('says that there was no jump only of one whose place is known', () => {
    expect(note({})).toMatch(/^Your journals have no jump of the last 30/u);
    expect(note({ me: null })).toBe(
      'Where you are is not known, so no circle is drawn.',
    );
    // Not before there is an answer.
    expect(note({ me: null, settled: false })).toBeNull();
  });
});

describe('at one of the targets', () => {
  const at = (n: number): Partial<ViewGiven> => ({
    me: {
      ...ETA,
      id64: found.stops[n].system.id64,
      name: found.stops[n].system.name,
      ...found.places[found.stops[n].system.id64],
    },
  });
  const numbers = (shown: ReturnType<typeof view>) =>
    shown.next.map(({ number }) => number);

  it('that one comes first, with its own number, and the rest stay', () => {
    const shown = view(at(2));
    expect(numbers(shown)).toEqual([3, 1, 2, 4, 5]);
    expect(shown.next[0].name).toBe(found.stops[2].system.name);
    expect(marksOf(shown, 'target').map(({ number }) => number)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    // Also one further down than the map has signs for.
    const last = view({
      ...at(10),
      targets: [
        ...STOPS.slice(0, 10),
        ...STOPS.slice(11, 13),
        STOPS[10],
        STOPS[13],
      ],
    });
    expect(numbers(last)).toEqual([13, 1, 2, 3, 4]);
    expect(marksOf(last, 'target')).toHaveLength(11);
    expect(marksOf(last, 'target').at(-1)).toMatchObject({ number: 13 });
    expect(last.lines.get(STOPS[10].id64)![0].number).toBe(13);
  });

  it('but not where they would most likely find nothing, nor a day later, nor on a trip', () => {
    expect(numbers(view(at(11)))).toEqual([1, 2, 3, 4, 5]);
    expect(numbers(view({ ...at(2), isThere: false }))).toEqual([
      1, 2, 3, 4, 5,
    ]);
    const on = view({
      ...at(2),
      trip: {
        kind: 'trip',
        done: 0,
        stops: [
          {
            system_id64: found.stops[4].system.id64,
            system: found.stops[4].system.name,
          },
        ],
      },
    });
    expect(on.next[0]).toMatchObject({
      name: found.stops[4].system.name,
      number: 1,
    });
  });
});

describe('the signs', () => {
  it('numbers the first ten targets, each with its planets and what they pay', () => {
    const shown = view();
    expect(marksOf(shown, 'target').map(({ number }) => number)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(namesOf(shown, 'target')).toEqual(
      found.stops.slice(0, 10).map(({ system }) => system.name),
    );
    const [first] = marksOf(shown, 'target');
    expect(first).toMatchObject({
      name: WU_F,
      more: 'Planets A 4, A 2 and A 3 · 103 M',
      named: true,
    });
    expect(row(shown, 'target')).toMatchObject({
      count: '10',
      note: 'The first 10 of 14. The rest are in Exobiology.',
    });
    expect(shown.next.map(({ number, words }) => [number, words])).toEqual([
      [1, '2 jumps · 45.8 ly'],
      [2, '2 jumps · 42.1 ly'],
      [3, '2 jumps · 45.6 ly'],
      [4, '2 jumps · 46.8 ly'],
      [5, '2 jumps · 35.7 ly'],
    ]);
  });

  it('has what is on board, lost and sold of the one commander, and nothing of the other', () => {
    const shown = view({ targets: [], passed: null });
    expect(namesOf(shown, 'aboard')).toEqual([YR_U]);
    expect(namesOf(shown, 'sold')).toEqual([YR_U]);
    // The most to take again first.
    expect(namesOf(shown, 'lost')).toEqual([YU_P, WU_F]);
    expect(shown.aboard).toBe('12.0 M');
    expect(shown.lines.get('371145512098')).toEqual([
      {
        sign: 'lost',
        title: 'A 3',
        planet: 'A 3',
        says: ['Concha Labiata, lost when you died: take it again'],
        pay: '12 M',
      },
      {
        sign: 'lost',
        title: 'A 2',
        planet: 'A 2',
        says: ['Frutexa Acus, lost when you died: take it again'],
        pay: '7.8 M',
      },
    ]);
    const other = view({ targets: [], passed: null, holding: SECOND });
    expect(namesOf(other, 'aboard')).toEqual([YR_U]);
    expect(namesOf(other, 'lost')).toEqual([]);
    expect(namesOf(other, 'sold')).toEqual([]);
  });

  it('says why the sold ones are not known where only the places did not come', () => {
    const without = {
      ...FIRST,
      samples: [],
      samples_total: 0,
      samples_cr: 0,
      taken: [],
    };
    expect(row(view({ holding: without, onMap: null }), 'sold')).toMatchObject({
      count: null,
      note: 'Where your samples are could not be looked up just now.',
    });
    // With some on board it stands there, once.
    const some = view({ onMap: null });
    expect(row(some, 'aboard').note).toContain('could not be looked up');
    expect(row(some, 'sold').note).toBeNull();
    // Not while it is still asked.
    expect(row(view({ holding: null, onMap: null }), 'sold').note).toBeNull();
  });

  it('a lost sample that was taken again is none', () => {
    const [death] = FIRST.taken!;
    const again = {
      ...FIRST,
      taken: [
        {
          ...death,
          taken_again: 1,
          samples: death.samples.map((one) => ({
            ...one,
            taken_again: one.system_name === YU_P,
          })),
        },
      ],
    };
    expect(namesOf(view({ holding: again }), 'lost')).toEqual([WU_F]);
  });

  it('life flown past has no second sign where there is a target or a sample of it', () => {
    const shown = view({ holding: null, targets: [] });
    expect(namesOf(shown, 'passed')).toEqual(
      passed.planets.map(({ system }) => system.name),
    );
    expect(row(shown, 'passed').count).toBe('4');
    // Three of the four are targets, two of them past the first ten.
    const both = view({ holding: null });
    expect(
      namesOf(both, 'passed').filter((name) =>
        namesOf(both, 'target').includes(name),
      ),
    ).toEqual([]);
    expect(namesOf(both, 'passed').length).toBeGreaterThan(0);
    // D 6 was flown past and has since been sampled.
    const d6 = {
      ...FIRST,
      samples: [
        { ...FIRST.samples[0], body_name: `${YU_P} D 6` } as ExobiologySample,
      ],
    };
    expect(namesOf(view({ targets: [], holding: d6 }), 'passed')).not.toContain(
      YU_P,
    );
  });

  it('a target goes once all it was listed for is on board, and the numbers close up', () => {
    const planet = STOPS[1].planets[0];
    const sampled = (stop: (typeof STOPS)[number], name: string) => ({
      ...FIRST.samples[0],
      name,
      system_id64: stop.id64,
      body_name: `${stop.name} ${stop.planets[0].name}`,
    });
    const aboard = (...taken: ExobiologySample[]) =>
      view({ holding: { ...FIRST, samples: taken } });
    // The third target has one planet, listed for its Stratum.
    expect(STOPS[2].planets).toHaveLength(1);
    const after = aboard(sampled(STOPS[2], 'Stratum Tectonicas'));
    expect(namesOf(after, 'target')).not.toContain(STOPS[2].name);
    expect(marksOf(after, 'target')[2]).toMatchObject({
      number: 3,
      name: STOPS[3].name,
    });
    expect(row(after, 'target').note).toMatch(/^The first 10 of 13/u);
    // Another kind from the same planet leaves it; of two planets the other one stays.
    const other = aboard(sampled(STOPS[2], 'Bacterium Aurasus'));
    expect(namesOf(other, 'target')).toContain(STOPS[2].name);
    const one = aboard(sampled(STOPS[1], 'Stratum Tectonicas'));
    expect(STOPS[1].planets).toHaveLength(2);
    expect(marksOf(one, 'target')[1].more).toMatch(
      new RegExp(`^Planet ${STOPS[1].planets[1].name} · `, 'u'),
    );
    expect(planet.name).not.toBe(STOPS[1].planets[1].name);
  });

  it('what is marked as done or skipped under Targets has none', () => {
    const [first] = passed.planets;
    const shown = view({
      targets: [],
      marked: { [first.target.body_id]: 'skip' },
    });
    expect(namesOf(shown, 'passed')).not.toContain(first.system.name);
  });

  it('a line of the key that is off takes its signs and their stars away, and no others', () => {
    const shown = view({ off: new Set<KeyRowId>(['passed', 'sold', 'rings']) });
    expect(namesOf(shown, 'passed')).toEqual([]);
    expect(namesOf(shown, 'sold')).toEqual([]);
    expect(shown.marks.rings).toEqual([]);
    expect(namesOf(shown, 'target')).toHaveLength(10);
    const stars = shown.drawing.systems.map(({ system }) => system.name);
    expect(stars).not.toContain(passed.planets[1].system.name);
    expect(shown.all.map(({ id }) => id)).toEqual(['target', 'aboard', 'lost']);
    // How many there are is still said.
    expect(row(shown, 'sold').count).toBe('1');
  });

  it('stands over a star in the colour of its own class, where the galaxy has it', () => {
    const { drawing } = view({ targets: [], passed: null });
    const groupOf = (name: string) =>
      drawing.systems.find(({ system }) => system.name === name)!.groups;
    expect(groupOf(YU_P)).toEqual([starGroup('F1').name]);
    expect(groupOf(YR_U)).toEqual([starGroup('K7').name]);
    expect(groupOf(YU_P)).not.toEqual(groupOf(YR_U));
    const colours = drawing.groups.map(({ color }) => color.join());
    expect(new Set(colours).size).toBe(colours.length);
    // A target kept in the browser from before the site said its main star has none, and
    // the star its life goes by can be another.
    const kept = {
      onMap: null,
      holding: null,
      passed: null,
      targets: STOPS.map((stop) => ({ ...stop, main_star: undefined })),
    };
    const [target] = view(kept).drawing.systems.filter(
      ({ system }) => system.name === YU_P,
    );
    expect(target.system.star).toBeNull();
    // It is grey: no colour of a class it may not have.
    const grey = view(kept).drawing.groups;
    expect(drawing.groups.length).toBeGreaterThan(1);
    expect(grey.map(({ color }) => color.join())).toEqual(['178,186,198']);
  });

  it('has the main star of a target and of life flown past, as their answers say it', () => {
    const shown = view({ onMap: null, holding: null });
    const starOf = (id64: string) =>
      shown.drawing.systems.find(({ system }) => system.id64 === id64)!.system
        .star;
    const stops = found.stops.slice(0, 10);
    expect(stops.every(({ main_star }) => main_star)).toBe(true);
    for (const { system, main_star } of stops)
      expect(starOf(system.id64)).toBe(main_star);
    const flown = passed.planets.find(
      ({ system }) =>
        !stops.some((stop) => stop.system.id64 === system.id64) &&
        shown.marks.marks.some(({ id64 }) => id64 === system.id64),
    )!;
    expect(flown.main_star).toBeTruthy();
    expect(starOf(flown.system.id64)).toBe(flown.main_star);
  });
});

describe('how far a jump goes', () => {
  it('has a circle for one and for two, by the jump that is known', () => {
    const shown = view({ rangeLy: 42.5 });
    expect(shown.marks.rings).toEqual([
      { at: [ETA.x, ETA.y, ETA.z], radius: 42.5, words: '1 jump · 42.5 ly' },
      { at: [ETA.x, ETA.y, ETA.z], radius: 85, words: '2 jumps' },
    ]);
    expect(row(shown, 'rings')).toMatchObject({ count: '42.5 ly', note: null });
  });

  it('has none where no journal says, and counts no jumps then', () => {
    const shown = view({ rangeLy: null });
    expect(shown.marks.rings).toEqual([]);
    expect(row(shown, 'rings').count).toBe('not known');
    expect(row(shown, 'rings').note).toMatch(/no circle is drawn/u);
    expect(shown.next[0].words).toBe('45.8 ly');
  });

  it('has none where nobody knows where they are', () => {
    const shown = view({ me: null });
    expect(shown.marks.rings).toEqual([]);
    expect(marksOf(shown, 'me')).toEqual([]);
    expect(shown.marks.plane).toBeNull();
    expect(shown.next[0].words).toBe('Planets A 4, A 2 and A 3');
  });
});

describe('where to sell', () => {
  it('points to the nearest buyer, and has its sign', () => {
    const shown = view();
    const pipework = selling.samples.nearest!;
    const far = Math.round(apart(ETA, pipework.place!)).toLocaleString('en-GB');
    expect(shown.buyer).toBe(`${far} ly`);
    expect(shown.marks.pointers).toEqual([
      {
        at: [pipework.place!.x, pipework.place!.y, pipework.place!.z],
        sign: 'sell',
        words: `Sell at The Pipework · ${far} ly`,
      },
    ]);
    expect(namesOf(shown, 'sell')).toEqual(['The Pipework']);
    expect(shown.lines.get(pipework.system.id64)).toEqual([
      {
        sign: 'sell',
        title: 'The Pipework',
        planet: null,
        says: ['Buys samples'],
      },
    ]);
  });

  it('is their own carrier where that is nearer, as My samples says it', () => {
    const carrier = {
      carrier_id: '3700000007',
      callsign: 'AAA-000',
      system: { id64: '630496135763', name: YU_P },
      place: found.places['630496135763'],
      distance_ly: 35.7,
      sold_at: '2026-12-01T10:00:00Z',
    };
    const shown = view({ sell: { ...selling.samples, carrier } });
    expect(shown.buyer).toBe('35.7 ly');
    expect(shown.marks.pointers[0].words).toBe(
      'Sell at your carrier AAA-000 · 35.7 ly',
    );
    expect(shown.lines.get('630496135763')![0]).toMatchObject({
      sign: 'sell',
      title: 'Your carrier AAA-000',
      says: ['Buys samples'],
    });
  });

  it('is not pointed to where its place is not known, and its distance is still said', () => {
    const shown = view({
      sell: {
        ...selling.samples,
        nearest: { ...selling.samples.nearest!, place: null },
      },
    });
    expect(shown.marks.pointers).toEqual([]);
    expect(namesOf(shown, 'sell')).toEqual([]);
    expect(shown.buyer).toBe('3,119 ly');
  });
});

describe('when there is more than the map has', () => {
  const many = (systems: number) => {
    const ids = Array.from({ length: systems }, (_, n) => String(n + 1));
    return {
      holding: {
        ...FIRST,
        taken: [],
        samples: ids.map((id64) => ({
          ...FIRST.samples[0],
          system_id64: id64,
          system_name: `System ${id64}`,
          body_name: `System ${id64} A 1`,
        })),
      },
      onMap: {
        places: Object.fromEntries(
          ids.map((id64) => [
            id64,
            { x: Number(id64), y: 0, z: 0, name: `System ${id64}`, star: 'M' },
          ]),
        ),
        sold: [
          { journal_fid: 'F1000001', systems: ids, systems_total: systems },
        ],
      },
    };
  };

  it('has the best paid hundred and the newest two hundred, and says so', () => {
    const shown = view({ targets: [], passed: null, ...many(412) });
    expect(marksOf(shown, 'aboard')).toHaveLength(100);
    expect(row(shown, 'aboard')).toMatchObject({
      count: '100',
      note: 'The 100 best paid of 412 systems.',
    });
    expect(marksOf(shown, 'sold')).toHaveLength(200);
    expect(row(shown, 'sold')).toMatchObject({
      count: '200',
      note: 'The newest 200 of 412 systems.',
    });
    const few = view({ targets: [], passed: null, ...many(3) });
    expect(row(few, 'aboard').note).toBeNull();
    expect(row(few, 'sold').note).toBeNull();
  });

  it('says how many flown past the site leaves out', () => {
    const more = { ...passed, total: 240, complete: false };
    expect(row(view({ passed: more }), 'passed').note).toBe(
      'The 50 best paid and the 50 nearest, of 240 planets. There are more in your journals than were looked at.',
    );
  });

  it('never puts one at Sol whose place nobody knows, and says so', () => {
    const shown = view({
      targets: [],
      passed: null,
      onMap: { places: {}, sold: samples.on_map!.sold },
    });
    expect(marksOf(shown, 'aboard')).toEqual([]);
    expect(row(shown, 'aboard')).toMatchObject({
      count: 'none',
      note: '1 system is not on the map: nobody knows where it is.',
    });
    expect(row(shown, 'lost').note).toBe(
      '2 systems are not on the map: nobody knows where they are.',
    );
  });
});

describe('what the figures leave open, as My samples and Now say it', () => {
  it('does not say that nothing was lost where a death could not be worked out', () => {
    const death = { at: '2026-12-22T21:20:00Z' };
    const shown = view({
      holding: { ...FIRST, taken: [], taken_not_known: [death] },
    });
    expect(row(shown, 'lost')).toMatchObject({
      count: null,
      note: 'What a death took could not be worked out just now: there may be more.',
    });
    // With an earlier one that is known, both are said.
    const both = view({ holding: { ...FIRST, taken_not_known: [death] } });
    expect(row(both, 'lost')).toMatchObject({
      count: '2',
      note: expect.stringContaining('there may be more'),
    });
    expect(row(view(), 'lost').note).toBeNull();
  });

  it('says that some of it may be sold where there was no time to look', () => {
    const shown = view({ holding: { ...FIRST, not_checked: true } });
    expect(row(shown, 'aboard').note).toBe(
      'Some of it may be sold: ED-Finder could not look for missing parts of the journals just now.',
    );
    const played = 'You played on the laptop until 21 December, 21:30.';
    expect(row(view({ maybeSold: played }), 'aboard').note).toBe(played);
  });

  it('is not known, and not nothing, where there are only older samples', () => {
    const older = [
      {
        why: 'hole' as const,
        samples: FIRST.samples,
        samples_total: 1,
        bodies: 0,
        worth_cr: 12_023_500,
      },
    ];
    const only = view({
      holding: {
        ...FIRST,
        samples: [],
        samples_total: 0,
        samples_cr: 0,
        older,
      },
    });
    expect(only.aboard).toBe('not known');
    expect(row(only, 'aboard')).toMatchObject({
      count: null,
      note: '1 older sample may be sold or lost: part of your journals is missing.',
    });
    expect(view({ holding: { ...FIRST, older } }).aboard).toBe(
      'at least 12.0 M',
    );
  });

  it('says so where only the places did not come, and keeps what is on board', () => {
    const shown = view({ onMap: null });
    expect(shown.aboard).toBe('12.0 M');
    expect(row(shown, 'aboard')).toMatchObject({
      count: null,
      note: 'Where your samples are could not be looked up just now.',
    });
    expect(row(shown, 'lost')).toMatchObject({ count: null, note: null });
    expect(row(shown, 'sold').count).toBeNull();
    expect(row(shown, 'passed').count).toBe('2');
  });
});

describe('with nothing yet', () => {
  const nothing: Partial<ViewGiven> = {
    targets: [],
    holding: {
      ...FIRST,
      samples: [],
      samples_total: 0,
      samples_cr: 0,
      taken: [],
    },
    onMap: { places: {}, sold: [] },
    passed: { ...passed, planets: [], total: 0, with_life: 0 },
    sell: null,
  };

  it('says none of each, and looks at where they are with two jumps around', () => {
    const shown = view(nothing);
    expect(shown.aboard).toBe('Nothing');
    expect(shown.buyer).toBeNull();
    expect(shown.rows.map(({ count }) => count)).toEqual([
      'none',
      'none',
      'none',
      'none',
      'none',
      '30 ly',
    ]);
    expect(shown.marks.marks.map(({ sign }) => sign)).toEqual(['me']);
    expect(shown.aim).toMatchObject({
      key: VIEW_AIM,
      cursor: [ETA.x, ETA.y, ETA.z],
      distance: 132,
    });
    // Each target and where they are have to be in the picture.
    expect(shown.aim!.all).toContainEqual([ETA.x, ETA.y, ETA.z]);
    expect(shown.aim!.all!.length).toBeGreaterThan(1);
    // With none, the whole of what two jumps reach, on every side.
    const alone = view({ ...nothing, rangeLy: 42.5 }).aim!.all!;
    for (const [x, z] of [
      [85, 0],
      [-85, 0],
      [0, 85],
      [0, -85],
    ])
      expect(
        alone.some(
          ([ax, , az]) => Math.hypot(ax - ETA.x - x, az - ETA.z - z) < 0.001,
        ),
      ).toBe(true);
  });

  it('looks nowhere until it is known where they are, and then not where nobody knows', () => {
    expect(view({ settled: false }).aim).toBeNull();
    expect(view({ ...nothing, me: null }).aim).toBeNull();
  });

  it('what is not read yet has no number', () => {
    const shown = view({
      holding: null,
      onMap: null,
      passed: null,
      sell: null,
    });
    expect(shown.aboard).toBe('…');
    expect(row(shown, 'aboard').count).toBeNull();
    expect(row(shown, 'passed').count).toBeNull();
    expect(row(shown, 'target').count).toBe('10');
  });
});

describe('which list of targets', () => {
  const handed = {
    lookingFor: 'Stratum Tectonicas',
    start: found.start,
    ordered: true,
    whose: 'F1000001',
    places: found.places,
    // The page's own order, which is not the best first.
    targets: STOPS.toReversed().map((stop) => ({
      id64: stop.id64,
      name: stop.name,
      way: '2 jumps',
      what: `Stratum Tectonicas on ${stop.planets[0].name}`,
      stop,
    })),
  };
  const newest = { stops: STOPS, whose: 'F1000003' };
  const ids = (list: readonly { id64: string }[]) =>
    list.map(({ id64 }) => id64);

  it('has the numbers of the Exobiology page, while that list is the newest', () => {
    const list = targetsFor(handed, newest, {}, false);
    expect(list.whose).toBe('F1000001');
    expect(ids(list.stops)).toEqual(ids(STOPS).toReversed());
    // EDMC is told what the page says of it, with the species.
    const shown = view({ targets: list.stops });
    expect(shown.todo.get(list.stops[0].id64)).toMatch(
      /^Stratum Tectonicas on/u,
    );
  });

  it('is the newest one once the page has found others, unless those were asked for', () => {
    const later = {
      stops: [{ ...STOPS[0], id64: '1', name: 'Another' }, ...STOPS],
      whose: 'F1000003',
    };
    expect(targetsFor(handed, later, {}, false)).toBe(later);
    expect(targetsFor(handed, later, {}, true).whose).toBe('F1000001');
    expect(targetsFor(null, later, {}, true)).toBe(later);
  });

  it('leaves out what was marked since, and the numbers close up', () => {
    const [last] = STOPS.toReversed();
    const marked = Object.fromEntries(
      last.planets.map(({ id }) => [id, 'done' as const]),
    );
    const list = targetsFor(handed, newest, marked, true);
    expect(ids(list.stops)).toEqual(ids(STOPS).toReversed().slice(1));
  });

  it('reads a list that the tab has from before the map had this view', () => {
    const old = {
      ...handed,
      targets: handed.targets.map((one) => ({ ...one, stop: undefined })),
    };
    const list = targetsFor(old, { stops: [], whose: null }, {}, true);
    const [first] = marksOf(view({ targets: list.stops }), 'target');
    expect(first).toMatchObject({ number: 1, more: 'Target' });
  });
});
