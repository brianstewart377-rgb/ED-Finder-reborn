// What has which sign in the Map's Exploring view, and what is said of it. The answer is
// the site's own, recorded (tests/test_journal_on_map.py); what is changed in it is said
// here.
import { describe, expect, it } from 'vitest';
import type { JournalOnMap, OnMapFound, RareStars } from '$lib/api/client';
import type { SignId } from '$lib/galaxy-map/marks/signs';
import rareStars from '../../../../cypress/fixtures/journeys/rare-stars.json';
import recorded from '../../../../cypress/fixtures/journeys/exploring.json';
import {
  daysInWords,
  exploringAim,
  exploringView,
  THIRTY_DAYS,
  type ExploringGiven,
  type ExploringRowId,
  EXPLORING_ROWS,
} from './exploring-view';

const FOUND = (recorded as unknown as JournalOnMap).found!;
/** The site's own answers round Sol, and round Eta Carinae (tests/test_rare_stars.py). */
const NEAR = rareStars.near as RareStars;
const OUTSIDE = rareStars.outside as RareStars;
const YU_P = '630496135763';
const UU_F = '1195645015202';
const NAME = FOUND.places[YU_P].name!;
/** Eta Carinae. */
const ME = {
  id64: '11304103',
  name: 'Eta Carinae',
  x: 7320,
  y: -110,
  z: 2300,
  star: null,
};
const given = (
  more: Partial<OnMapFound> = {},
  rest: Partial<ExploringGiven> = {},
): ExploringGiven => ({
  me: ME,
  here: 'You are here',
  span: THIRTY_DAYS,
  found: { ...FOUND, ...more },
  near: OUTSIDE,
  nearAsked: 'there',
  nearWhere: null,
  nebulae: null,
  nebulaeFailed: false,
  off: new Set(),
  room: 1,
  ...rest,
});
const view = (
  more: Partial<OnMapFound> = {},
  rest: Partial<ExploringGiven> = {},
) => exploringView(given(more, rest));
const row = (shown: ReturnType<typeof view>, id: ExploringRowId) =>
  shown.rows.find((one) => one.id === id)!;
const signed = (shown: ReturnType<typeof view>, sign: SignId) =>
  shown.marks.marks.filter((one) => one.sign === sign).map(({ id64 }) => id64);
const worth = (system_id64: string, body: string, adds_cr: number) => ({
  ...FOUND.worth.shown[0],
  system_id64,
  body_name: `${FOUND.places[system_id64].name} ${body}`,
  adds_cr,
});

describe('the signs', () => {
  it('are of what was found first, not finished and worth a map, each where it is', () => {
    const shown = view();
    expect(signed(shown, 'first')).toEqual([YU_P, UU_F]);
    expect(signed(shown, 'unfinished')).toEqual([YU_P]);
    expect(signed(shown, 'map-it')).toEqual([YU_P]);
    expect(signed(shown, 'me')).toEqual([ME.id64]);
    const { x, y, z } = FOUND.places[YU_P];
    expect(
      shown.marks.marks.find(({ sign }) => sign === 'map-it'),
    ).toMatchObject({
      at: [x, y, z],
      name: NAME,
      more: 'D 1: water world, can be terraformed · 2.8 M',
      named: false,
    });
    // Each system once among the stars, with them.
    expect(shown.drawing.systems.map(({ system }) => system.id64)).toEqual([
      ME.id64,
      YU_P,
      UU_F,
    ]);
    expect([shown.lightYears, shown.firsts]).toEqual(['282', '9']);
    expect(shown.rows.map(({ count }) => count)).toEqual([
      '9 jumps',
      '2',
      '1',
      '1',
      'not known',
      null,
    ]);
  });

  it('go with their line of the key, and the worth of a map has a line of its own', () => {
    for (const id of ['first', 'unfinished', 'map-it'] as const) {
      const shown = view({}, { off: new Set([id]) });
      expect(signed(shown, id)).toEqual([]);
      expect(shown.all.some((part) => part.id === id)).toBe(false);
      // How many there are is still said.
      expect(row(shown, id).count).not.toBeNull();
    }
    const shown = view({}, { off: new Set(['way']) });
    expect(shown.marks.path).toBeNull();
    expect(signed(shown, 'first')).toHaveLength(2);
  });

  it('two planets of one system are one sign, with both', () => {
    const shown = view({
      worth: {
        planets: 2,
        shown: [worth(YU_P, 'D 1', 2_809_262), worth(YU_P, 'B 4', 2_100_000)],
      },
    });
    expect(signed(shown, 'map-it')).toEqual([YU_P]);
    expect(row(shown, 'map-it').count).toBe('2');
    expect(shown.next[0].words).toMatch(
      /^D 1: water world.*; B 4: water world/u,
    );
    expect(shown.lines.get(YU_P)!.map(({ title }) => title)).toEqual([
      'D 1',
      'B 4',
      '3 of 11 bodies left to find',
    ]);
  });
});

describe('the way', () => {
  it('is as old as it is: the newest at 0, the oldest at 1, with its gaps', () => {
    const { points, from } = view().marks.path!;
    expect(points).toHaveLength(FOUND.way.flat().length);
    expect([points[0].age, points.at(-1)!.age]).toEqual([1, 0]);
    expect(points.filter(({ joined }) => !joined)).toHaveLength(
      FOUND.way.length,
    );
    expect(from).toBe('Where it began');
  });

  it('is looked at whole, from above, and anew for other days', () => {
    const { aim } = view({}, { me: null });
    expect(aim).toMatchObject({ key: exploringAim(THIRTY_DAYS), pitch: 62 });
    const xs = FOUND.way.flat().map(([x]) => x);
    expect(aim!.cursor[0]).toBeCloseTo((Math.min(...xs) + Math.max(...xs)) / 2);
    expect(view({}, { span: '2026' }).aim!.key).not.toBe(aim!.key);
    // All that is drawn has to be in the picture, and nothing that is not.
    const places = (off: ExploringRowId[]) =>
      view({}, { me: null, off: new Set(off) }).aim!.all!;
    const way = FOUND.way.flat();
    for (const [x, y, z] of way) expect(aim!.all).toContainEqual([x, y, z]);
    expect(aim!.all!.length).toBeGreaterThan(way.length);
    expect(places(EXPLORING_ROWS.filter((row) => row !== 'way'))).toHaveLength(
      way.length,
    );
    // Not before there is an answer: then the map would fly twice.
    expect(view({}, { found: null }).aim).toBeNull();
  });
});

describe('what is not known is said', () => {
  const note = (id: ExploringRowId, more: Partial<OnMapFound>) =>
    row(view(more), id).note;

  it('of the way: gaps, a carrier’s jumps, and days there was no room for', () => {
    expect(note('way', { gaps: 0, carrier_jumps: 0 })).toBeNull();
    expect(note('way', { gaps: 1, carrier_jumps: 0 })).toBe(
      'One part of the way is not in your journals: the line has a gap there.',
    );
    expect(note('way', { gaps: 0, carrier_jumps: 2 })).toBe(
      '2 of the jumps were on a carrier, and not in the light years.',
    );
    expect(
      note('way', {
        gaps: 0,
        carrier_jumps: 0,
        first_day: '2026-01-01',
        from_day: '2026-03-01',
      }),
    ).toBe(
      'From 1 March 2026 on: with the days before it there is more than ED-Finder reads at once. Those days are in the Flight log.',
    );
  });

  it('of more than 62 days: what may have been found before them', () => {
    expect(
      note('first', {
        first: { ...FOUND.first, looked_up_to: '2026-03-04T12:00:00Z' },
      }),
    ).toBe(
      'A body you found before these days counts here too, if you scanned it again after 4 March 2026 with its first scan still unsold.',
    );
    expect(note('first', {})).toBeNull();
  });

  it('of what is not finished: no count of bodies, and more than was looked at', () => {
    expect(
      note('unfinished', {
        unfinished: { ...FOUND.unfinished, not_counted: 4, not_looked_up: 12 },
      }),
    ).toBe(
      'Of 4 more systems your journals do not say how many bodies there are. 12 older systems were not looked at.',
    );
  });

  it('where there are more than the map has, and where a place is not known', () => {
    expect(note('first', { first: { ...FOUND.first, systems: 1_240 } })).toBe(
      'The newest 2 of 1,240 are on the map.',
    );
    expect(note('map-it', { worth: { ...FOUND.worth, planets: 320 } })).toBe(
      'The best paid 1 of 320 are on the map.',
    );
    const shown = view({ places: { [UU_F]: FOUND.places[UU_F] } });
    expect(signed(shown, 'unfinished')).toEqual([]);
    expect(row(shown, 'unfinished')).toMatchObject({
      count: '1',
      note: '1 system is not on the map: your journals do not say where it is.',
    });
    expect(shown.next).toEqual([]);
  });

  it('and nothing is counted before there is an answer', () => {
    const shown = view({}, { found: null });
    expect(shown.rows.map(({ count }) => count)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect([shown.lightYears, shown.firsts, shown.days]).toEqual([
      '…',
      '…',
      '',
    ]);
    // Where they are is known, and shown.
    expect(signed(shown, 'me')).toEqual([ME.id64]);
  });
});

describe('rare stars and worlds', () => {
  const DWARF = NEAR.shown[1].system_id64;
  const SOL = { ...ME, id64: NEAR.shown[0].system_id64, name: 'Sol' };
  const there = { me: { ...SOL, x: 0, y: 0, z: 0 }, near: NEAR };
  const own = {
    rare: {
      systems: 1,
      shown: [
        {
          system_id64: UU_F,
          kinds: [
            { kind: 'black-hole' as const, many: 1, arrival: true },
            { kind: 'earth-like' as const, many: 1, arrival: false },
          ],
        },
      ],
    },
  };

  it('have a sign for each kind, from the list and from their own scans', () => {
    const shown = view(own, there);
    expect(signed(shown, 'white-dwarf')).toEqual([DWARF]);
    expect(signed(shown, 'black-hole')).toEqual([UU_F]);
    expect(signed(shown, 'earth-like')).toEqual([SOL.id64, UU_F]);
    expect(row(shown, 'rare')).toMatchObject({ count: '3' });
    // Each with its own star under it, in the class of it, and theirs once.
    const stars = shown.drawing.systems.map(({ system }) => system);
    expect(stars.filter(({ id64 }) => id64 === SOL.id64)).toEqual([
      expect.objectContaining({ star: 'G (White-Yellow) Star' }),
    ]);
    expect(stars.find(({ id64 }) => id64 === DWARF)).toMatchObject({
      name: 'LP 634-1',
      star: 'White Dwarf (DA) Star',
    });
    expect(shown.rare.map(({ sign, words }) => [sign, words])).toEqual([
      ['earth-like', '2 Earth-like worlds · here'],
      ['white-dwarf', 'White dwarf · 37.9 ly'],
      ['black-hole', expect.stringMatching(/^Black hole · [\d,]+ ly$/u)],
    ]);
    expect(shown.lines.get(DWARF)!.map(({ title }) => title)).toEqual([
      'White dwarf',
    ]);
    expect(shown.todo.get(DWARF)).toMatch(/Risky/u);
    expect(shown.all.at(-1)!.systems).toHaveLength(3);
  });

  it('go with their line of the key, and then nothing is said of a list', () => {
    const shown = view(own, {
      ...there,
      near: null,
      nearAsked: 'waiting',
      off: new Set(['rare']),
    });
    for (const sign of ['white-dwarf', 'black-hole', 'earth-like'] as const)
      expect(signed(shown, sign)).toEqual([]);
    expect(shown.rare).toEqual([]);
    expect(row(shown, 'rare')).toMatchObject({ count: '', note: null });
  });

  it('with no sign it never says that there is none', () => {
    const count = (rest: Partial<ExploringGiven>) =>
      row(view({}, rest), 'rare').count;
    const empty = { ...NEAR, systems: 40, totals: [], shown: [] };
    expect(count({ ...there, near: empty })).toBe('none known');
    expect(count({ near: OUTSIDE })).toBe('not known');
    expect(count({ near: { ...OUTSIDE, kept: false } })).toBe('not known');
    expect(count({ near: null, nearAsked: 'failed' })).toBe('not known');
    // Not before there is an answer.
    expect(count({ near: null, nearAsked: 'waiting' })).toBeNull();
  });

  it('what is to be done in the system comes before that it is rare', () => {
    const shown = view({
      rare: {
        systems: 1,
        shown: [
          {
            system_id64: YU_P,
            kinds: [{ kind: 'neutron', many: 1, arrival: true }],
          },
        ],
      },
    });
    expect(shown.todo.get(YU_P)).toMatch(/^Map D 1/u);
    expect(shown.lines.get(YU_P)!.at(-1)!.title).toBe('Neutron star');
  });
});

describe('the names of nebulae', () => {
  const nebulae = [
    { words: 'Orion Nebula', radius: 30, at: [594, -432, -1072] as const },
    {
      words: 'Eta Carina Nebula',
      radius: 108,
      at: [8582, -141, 2706] as const,
    },
  ];
  it('are on the map, with the nearest told, and go with their line', () => {
    const shown = view({}, { nebulae });
    expect(shown.marks.labels).toEqual(nebulae);
    expect(row(shown, 'nebulae')).toMatchObject({
      count: '2',
      note: 'The nearest to you: Eta Carina Nebula, 1,326 ly.',
    });
    expect(
      view({}, { nebulae, off: new Set(['nebulae']) }).marks.labels,
    ).toEqual([]);
  });
  it('that could not be read are said to be', () => {
    expect(row(view({}, { nebulaeFailed: true }), 'nebulae')).toMatchObject({
      count: 'not read',
      note: 'Just now the map’s names could not be read.',
    });
  });
});

describe('worth going back for', () => {
  const far = {
    ...FOUND.places[UU_F],
    name: 'Achenar',
    x: 7320,
    y: -110,
    z: 2310,
  };
  const two = {
    places: { ...FOUND.places, [UU_F]: far },
    worth: {
      planets: 2,
      shown: [worth(YU_P, 'D 1', 2_809_262), worth(UU_F, '2', 2_100_000)],
    },
  };

  it('is the nearest planet worth a map first, and then what is not finished', () => {
    const shown = view({
      ...two,
      worth: { planets: 1, shown: [worth(UU_F, '2', 2_100_000)] },
    });
    expect(shown.next.map(({ id64, sign }) => [id64, sign])).toEqual([
      [UU_F, 'map-it'],
      [YU_P, 'unfinished'],
    ]);
    expect(shown.next[1].words).toBe('3 of 11 bodies left to find · 27.5 ly');
    // The nearer one pays less.
    expect(view(two).next.map(({ id64 }) => id64)).toEqual([UU_F, YU_P]);
  });

  it('leaves out what is switched off, and says no distance with no place of theirs', () => {
    expect(view({}, { off: new Set(['map-it']) }).next[0].sign).toBe(
      'unfinished',
    );
    expect(view({}, { off: new Set(['map-it', 'unfinished']) }).next).toEqual(
      [],
    );
    expect(view({}, { me: null }).next[0].words).not.toContain(' ly');
  });

  it('says on the card and in EDMC what to do there', () => {
    const shown = view();
    expect(shown.todo.get(YU_P)).toBe(
      'Map D 1: water world, can be terraformed, 2.8 M',
    );
    expect(shown.lines.get(YU_P)!.at(-1)).toMatchObject({
      sign: 'unfinished',
      says: ['Open the full spectrum scanner there again'],
    });
    expect(view({ worth: { planets: 0, shown: [] } }).todo.get(YU_P)).toBe(
      'Full spectrum scanner: 3 of 11 bodies left to find',
    );
  });
});

it('the days are said as short as they can be', () => {
  expect(daysInWords('2026-11-21', '2026-12-20')).toBe(
    '21 November to 20 December 2026',
  );
  expect(daysInWords('2026-11-08', '2026-11-25')).toBe('8 to 25 November 2026');
  expect(daysInWords('2026-12-28', '2027-01-03')).toBe(
    '28 December 2026 to 3 January 2027',
  );
  expect(daysInWords('2026-12-20', '2026-12-20')).toBe('20 December 2026');
});
