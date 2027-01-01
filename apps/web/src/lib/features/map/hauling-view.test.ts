// What has which sign in the Map's Hauling view, and what is said of it. The stops are
// of real stations, as Haul hands them over; their tonnes and ages are made up.
// Carriers, commanders and "Test" systems are made up.
import { describe, expect, it } from 'vitest';
import type {
  HaulAnswer,
  HaulBuild,
  HaulCarrierPlace,
  MyRoute,
} from '$lib/api/client';
import type { SignId } from '$lib/galaxy-map/marks/signs';
import type { StationToBuyAt, WhereToBuy } from '$lib/galaxy-map/where-to-buy';
import {
  haulingView,
  shoppingList,
  waitingBuilds,
  type HaulingGiven,
  type HaulingRowId,
} from './hauling-view';

const NOW = Date.UTC(2026, 11, 20, 21, 4);
const minutes = (many: number) => new Date(NOW + many * 60_000).toISOString();
const ONE = 'F1000011';
const TWO = 'F1000013';
const SOL = { x: 0, y: 0, z: 0 };
const PLACES = {
  '10477373803': SOL,
  '2037701937507': { x: -4.47, y: 11, z: -82.72 },
  '1109989017963': { x: -33.66, y: 72.47, z: -20.66 },
};
const station = (
  stop: number | null,
  name: string,
  id64: string,
  system: string,
  goods: [string, number][],
): StationToBuyAt => ({
  market: 1_000 + (stop ?? 99),
  name,
  id64,
  system,
  distanceLy: 10,
  arrivalLs: 412,
  pad: 'L',
  updatedAt: minutes(-180),
  old: false,
  stop,
  goods: goods.map(([good, tonnes]) => ({ name: good, tonnes, short: false })),
  enoughOf: null,
});
const BUYING: WhereToBuy = {
  searchedAt: minutes(-30),
  changed: false,
  marketsAsOf: null,
  withinLy: 150,
  build: null,
  from: null,
  goods: 5,
  left: [],
  stations: [
    station(1, 'Davy Terminal', '2037701937507', 'Deriv-Dar', [
      ['Insulating Membrane', 487],
      ['CMM Composite', 3_868],
      ['Ceramic Composites', 1_216],
    ]),
    station(2, 'Daedalus', '10477373803', 'Sol', [['Steel', 6_262]]),
    station(3, 'Furukawa Enterprise', '10477373803', 'Sol', [
      ['Polymers', 111],
    ]),
    station(null, 'Abraham Lincoln', '10477373803', 'Sol', [['Steel', 900]]),
  ],
  places: PLACES,
};
const sent = (more: Partial<MyRoute> = {}): MyRoute => ({
  route_id: 'sent',
  commander: ONE,
  kind: 'buying',
  done: 1,
  sent_at: minutes(-10),
  stops: [
    ...BUYING.stations
      .filter(({ stop }) => stop !== null)
      .map((one) => ({
        system_id64: one.id64,
        system: one.system,
        market_id: one.market,
        station: one.name,
        arrival_ls: one.arrivalLs,
        goods: one.goods.map(({ name, tonnes }) => ({
          symbol: name,
          name,
          tonnes,
        })),
      })),
    {
      system_id64: '1109989017963',
      system: 'Alioth',
      market_id: 7,
      station: 'ABC-011',
      goods: [],
    },
  ],
  ...more,
});
/** A list of other stations than the search has. */
const another = (more: Partial<MyRoute> = {}): MyRoute => ({
  ...sent(),
  done: 0,
  stops: [{ ...sent().stops[0], market_id: 5, station: 'Another Port' }],
  ...more,
});
const list = (
  buying: WhereToBuy | null,
  routes: MyRoute[] = [],
  asked = false,
  whose = ONE,
) => shoppingList({ buying, asked, routes, whose });

const needs = (left: number, buy = left) => ({
  goods: [
    {
      symbol: 'steel',
      name: 'Steel',
      required: 1_000,
      provided: 1_000 - left,
      left,
      to_buy: buy,
    },
  ],
  delivered: [],
  left_t: left,
  to_buy_t: buy,
});
const build = (
  market_id: number,
  system_id64: string,
  progress: number,
  left: number,
  more: Partial<HaulBuild> = {},
): HaulBuild => ({
  market_id,
  read_at: minutes(-60),
  system_id64,
  system_name: `Test System ${system_id64}`,
  site_name: `Test Site ${market_id}`,
  progress,
  needs: needs(left),
  ...more,
});
const carrier = (
  n: number,
  id64: string | null,
  place: HaulCarrierPlace['place'],
  more: Partial<HaulCarrierPlace> = {},
): HaulCarrierPlace => ({
  carrier_id: String(n),
  callsign: `ABC-0${n}`,
  commander_name: `Test Commander ${n}`,
  system_id64: id64,
  system_name: id64 && `Test System ${id64}`,
  seen_at: minutes(-20),
  place,
  ...more,
});
const haulOf = (more: Partial<HaulAnswer> = {}): HaulAnswer => ({
  builds: [],
  together: needs(0),
  carriers: [
    {
      carrier_id: '11',
      counted_t: 3_000,
      aboard_t: 3_360,
      capacity_t: 24_660,
      read_at: minutes(-60),
    },
  ],
  ...more,
});
const given = (more: Partial<HaulingGiven> = {}): HaulingGiven => ({
  me: null,
  here: 'You are here',
  shopper: null,
  list: list(BUYING),
  haul: haulOf(),
  builds: [],
  carriers: { ready: true, carriers: [] },
  places: PLACES,
  now: NOW,
  settled: true,
  off: new Set(),
  phone: false,
  ...more,
});
const signs = (view: ReturnType<typeof haulingView>) =>
  view.marks.marks.map(({ sign, name, more }): [SignId, string, string] => [
    sign,
    name,
    more,
  ]);
const row = (view: ReturnType<typeof haulingView>, id: HaulingRowId) =>
  view.rows.find((one) => one.id === id)!;
const ME = { id64: '5', name: 'Test Place', x: 0, y: 0, z: 40, star: null };

describe('which stops', () => {
  it('are of Haul’s search that the tab holds, in its order, with its numbers', () => {
    const found = list(BUYING)!;
    expect(found.from).toBe('haul');
    expect(found.stops.map(({ number, name }) => [number, name])).toEqual([
      [1, 'Davy Terminal'],
      [2, 'Daedalus'],
      [3, 'Furukawa Enterprise'],
    ]);
  });

  it('are EDMC’s once they are sent: with what is behind them, and the search’s markets', () => {
    const found = list(BUYING, [sent()])!;
    expect(found).toMatchObject({ from: 'edmc', done: 1, searched: true });
    expect(found.stops.map(({ number, seen }) => [number, seen?.pad])).toEqual([
      [2, 'L'],
      [3, 'L'],
    ]);
    // The same shopping is the same look.
    expect(found.id).toBe(list(BUYING)!.id);
    // Sent before this search, it says nothing of it.
    expect(list(BUYING, [sent({ sent_at: minutes(-40) })])).toMatchObject({
      from: 'haul',
      done: 0,
    });
  });

  it('have the order, the numbers and the end that were sent, and not those of the search', () => {
    const [one, two, three, end] = sent().stops;
    const turned = sent({ done: 0, stops: [three, two, one, end] });
    for (const asked of [false, true]) {
      const found = list(
        {
          ...BUYING,
          then: [{ id64: '5', name: 'Test Place', market: 1, station: null }],
        },
        [turned],
        asked,
      )!;
      expect(found.stops.map(({ number, name }) => [number, name])).toEqual([
        [1, 'Furukawa Enterprise'],
        [2, 'Daedalus'],
        [3, 'Davy Terminal'],
      ]);
      expect(found.then).toEqual([
        {
          id64: '1109989017963',
          name: 'Alioth',
          market: 7,
          station: 'ABC-011',
        },
      ]);
    }
  });

  it('are each commander’s own where they are shared out, and all of them where the search was asked for', () => {
    const [one, two, three] = sent().stops;
    const shared = [
      sent({ done: 0, stops: [two] }),
      sent({ commander: TWO, route_id: 'two', done: 1, stops: [one, three] }),
    ];
    const names = (found: ReturnType<typeof list>) => [
      found!.done,
      ...found!.stops.map(({ number, name }) => `${number} ${name}`),
    ];
    expect(names(list(BUYING, shared))).toEqual([0, '1 Daedalus']);
    expect(list(BUYING, shared)!.searched).toBe(false);
    expect(names(list(BUYING, shared, false, TWO))).toEqual([
      1,
      '2 Furukawa Enterprise',
    ]);
    // What either of them has bought is done.
    expect(names(list(BUYING, shared, true))).toEqual([
      1,
      '2 Daedalus',
      '3 Furukawa Enterprise',
    ]);
    // Both are to buy at it, and only one of them has been.
    const both = [shared[0], sent({ ...shared[1], stops: [two, three] })];
    expect(list(BUYING, both, true)!.done).toBe(0);
    // The same stations with less to buy at one of them is a part as well.
    const less = { ...one, goods: [{ symbol: 'a', name: 'A', tonnes: 1 }] };
    const part = sent({ done: 0, stops: [less, two, three] });
    expect(list(BUYING, [part], true)!.from).toBe('haul');
  });

  it('are of the one the search was made for, and held against that one’s list', () => {
    const forTwo = { ...BUYING, shopper: TWO };
    expect(list(forTwo, [], true)!.shopper).toBe(TWO);
    // The page goes by One. Two has sent these stops, and is past the first.
    const twos = sent({ commander: TWO, route_id: 'two' });
    for (const asked of [false, true])
      expect(list(forTwo, [twos], asked)).toMatchObject({
        from: 'edmc',
        route: 'two',
        done: 1,
        shopper: TWO,
      });
    // One's own shopping is shown where the search was not asked for.
    const ones = another({ sent_at: minutes(-50) });
    expect(list(forTwo, [ones], true)).toMatchObject({
      from: 'haul',
      shopper: TWO,
    });
    expect(list(forTwo, [ones])).toMatchObject({ from: 'edmc', shopper: ONE });
    expect(list(forTwo, [{ ...ones, done: 1 }])!.from).toBe('haul');
  });

  it('do not end at a building site that is full, as in Haul', () => {
    const site = (market_id: number) => ({
      system_id64: '32',
      system: 'Test System 32',
      market_id,
      station: `Test Site ${market_id}`,
      goods: [],
    });
    const steel = {
      ...sent().stops[1],
      goods: [{ symbol: 'steel', name: 'Steel', tonnes: 6_262 }],
    };
    const ends = (haul: HaulAnswer | null) =>
      shoppingList({
        buying: null,
        asked: false,
        routes: [
          sent({ done: 0, stops: [steel, site(1), site(2), site(3), site(4)] }),
        ],
        whose: ONE,
        haul,
      })!.then.map(({ market }) => market);
    // 1 needs steel, 2 is full and 3 is finished. Haul does not have 4.
    const haul = haulOf({
      builds: [build(1, '32', 0.5, 10), build(2, '32', 1, 0)],
      finished: [build(3, '32', 1, 0)] as never,
    });
    expect(ends(haul)).toEqual([1, 4]);
    // Not read is not full.
    expect(ends(null)).toEqual([1, 2, 3, 4]);
  });

  it('are the other commander’s only where there is nothing else, and it says so', () => {
    const others = sent({ commander: TWO, done: 0 });
    expect(list(BUYING, [others])).toMatchObject({
      from: 'haul',
      shopper: null,
    });
    expect(list(null, [others])).toMatchObject({ from: 'edmc', shopper: TWO });
    // Where nobody knows who it is, or whose the list is, it is not said to be another's.
    expect(
      shoppingList({
        buying: BUYING,
        asked: false,
        routes: [others],
        whose: null,
      }),
    ).toMatchObject({ from: 'edmc' });
    expect(list(null, [sent({ commander: null })])!.shopper).toBeNull();
  });

  it('are EDMC’s where there is no search, with where the goods go after them', () => {
    const found = list(null, [sent()])!;
    expect(found).toMatchObject({
      from: 'edmc',
      done: 1,
      then: [
        {
          id64: '1109989017963',
          name: 'Alioth',
          market: 7,
          station: 'ABC-011',
        },
      ],
    });
    expect(found.stops.map(({ number, name }) => [number, name])).toEqual([
      [2, 'Daedalus'],
      [3, 'Furukawa Enterprise'],
    ]);
  });

  it('are EDMC’s where another list was sent since, but not where the search was asked for', () => {
    expect(list(BUYING, [another()])!.from).toBe('edmc');
    expect(list(BUYING, [another()], true)!.from).toBe('haul');
    expect(list(BUYING, [another({ sent_at: minutes(-50) })])!.from).toBe(
      'haul',
    );
  });

  it('are of the commander the page goes by, and never a trip', () => {
    const both = [another({ commander: TWO, route_id: 'two' }), sent()];
    expect(list(null, both)!.id).toBe('sent');
    expect(list(null, both, false, TWO)!.id).toBe('two');
    expect(list(null, [sent({ kind: 'trip' })])).toBeNull();
    expect(list(null)).toBeNull();
  });
});

describe('the stops on the map', () => {
  it('stand side by side in one system, with one name and their tonnes together', () => {
    expect(signs(haulingView(given()))).toEqual([
      ['stop', 'Deriv-Dar', 'Davy Terminal · 5,571 t'],
      ['stop', 'Sol', '2 stops · 6,373 t'],
      ['stop', 'Sol', '2 stops · 6,373 t'],
    ]);
  });

  it('are a list with the largest goods first, and the system’s name to copy', () => {
    const view = haulingView(given());
    expect(view.next[0]).toMatchObject({
      name: 'Davy Terminal',
      number: 1,
      words: 'Deriv-Dar · 412 ls',
      more: 'CMM Composite 3,868 t, Ceramic Composites 1,216 t, 1 more',
      pay: '5,571 t',
      copy: 'Deriv-Dar',
    });
    expect(new Set(view.next.map(({ key }) => key)).size).toBe(3);
    expect(view.toBuy).toBe('11,944 t');
    expect(view.todo.get('10477373803')).toBe(
      'Buy at Daedalus: Steel 6,262 t · Buy at Furukawa Enterprise: Polymers 111 t',
    );
  });

  it('say how many are done, and which nobody can place', () => {
    const view = haulingView(
      given({ list: list(null, [sent()]), places: { '1109989017963': SOL } }),
    );
    expect(row(view, 'stop').note).toBe(
      '1 of 3 shops is done. Not on the map, as ED-Finder does not know where they are: Sol, Sol.',
    );
    expect(view.next[0].words).toContain('not on the map');
  });

  it('have their goods on the card where they are EDMC’s: Haul’s card has its own', () => {
    expect(haulingView(given()).lines.get('10477373803')).toBeUndefined();
    const card = haulingView(given({ list: list(null, [sent()]) })).lines.get(
      '10477373803',
    )!;
    expect(card.map(({ number, title, pay }) => [number, title, pay])).toEqual([
      [2, 'Daedalus', '6,262 t'],
      [3, 'Furukawa Enterprise', '111 t'],
    ]);
    // How old its market is comes from the search, where the tab still has it.
    expect(card[0].says.join()).not.toMatch(/market/iu);
    const both = haulingView(given({ list: list(BUYING, [sent()]) })).lines;
    expect(both.get('10477373803')![0].says).toContain('Market reported today');
    // The one that is done is on no card.
    expect(both.get('2037701937507')).toBeUndefined();
  });
});

describe('the way', () => {
  const along = (view: ReturnType<typeof haulingView>) =>
    view.marks.path?.points.map(({ at }) => at[2]);
  /** Haul's search for a load of carrier 11, which was in Alioth then. */
  const forCarrier = list({
    ...BUYING,
    then: [
      { id64: '1109989017963', name: 'Alioth', market: 11, station: 'ABC-011' },
    ],
  });

  it('goes from where they are, by each stop once for a system, to where Haul says the goods go', () => {
    const view = haulingView(given({ me: ME, list: forCarrier }));
    expect(along(view)).toEqual([40, -82.72, 0, -20.66]);
    expect(view.marks.path!.arrows).toBe(true);
    expect(view.way).toBe('289.4 ly');
    expect(row(view, 'round')).toMatchObject({ count: '289.4 ly', note: null });
  });

  it('has the light years that Haul has: each leg to the tenth, and then the sum', () => {
    const on = (z: number) => ({ x: 0, y: 0, z });
    const view = haulingView(
      given({
        me: { ...ME, z: 0 },
        list: forCarrier,
        places: {
          '2037701937507': on(10.04),
          '10477373803': on(20.08),
          '1109989017963': on(30.12),
        },
      }),
    );
    expect(view.way).toBe('30 ly');
  });

  it('has no light years where a part of it is not known, and says which', () => {
    const round = (more: Partial<HaulingGiven>) => {
      const view = haulingView(given({ me: ME, list: forCarrier, ...more }));
      expect(view.way).toBeNull();
      return [row(view, 'round').count, row(view, 'round').note];
    };
    // A build that is only planned has no site to bring it to.
    expect(round({ list: list(BUYING) })).toEqual([
      'in part',
      'It ends at the last stop: where the goods go is not known.',
    ]);
    const without = (id64: string) =>
      Object.fromEntries(
        Object.entries(PLACES).filter(([one]) => one !== id64),
      );
    expect(round({ places: without('2037701937507') })).toEqual([
      'in part',
      'It leaves out the stops that are not on the map.',
    ]);
    expect(round({ places: without('1109989017963') })).toEqual([
      'in part',
      'It leaves out where the goods go, as that is not on the map.',
    ]);
    // Nobody knows where they are: the light years are from the first stop on.
    expect(round({ me: null })).toEqual([
      '166.1 ly',
      'It begins at stop 1: it is not known where you are.',
    ]);
  });

  it('begins where the one who shops is, as in Haul, or else at the first stop', () => {
    const name = 'Test Commander Two';
    const there = { ...ME, id64: '6', name: 'Place Of Two', z: -90 };
    const by = (at: typeof ME | null, more: Partial<HaulingGiven> = {}) =>
      haulingView(
        given({ me: ME, list: forCarrier, shopper: { name, at }, ...more }),
      );
    const known = by(there);
    expect(along(known)).toEqual([-90, -82.72, 0, -20.66]);
    expect(known.way).toBe('180 ly');
    expect(row(known, 'round').note).toBe(
      'It begins where Test Commander Two was last seen.',
    );
    // Both of them have their sign: the way does not begin at nothing.
    expect(signs(known).filter(([sign]) => sign === 'me')).toEqual([
      ['me', 'Test Place', 'You are here'],
      ['me', 'Place Of Two', 'Test Commander Two was last seen here'],
    ]);
    const unknown = by(null);
    expect(along(unknown)).toEqual([-82.72, 0, -20.66]);
    expect(unknown.way).toBeNull();
    expect(row(unknown, 'round')).toMatchObject({
      count: '166.1 ly',
      note: 'It begins at stop 1: it is not known where Test Commander Two is.',
    });
    // All is bought, and nobody knows where they are: there is no way to draw.
    const done = list(null, [sent({ commander: TWO, done: 3 })]);
    expect(by(null, { list: done }).marks.path).toBeNull();
    expect(along(by(there, { list: done }))).toEqual([-90, -20.66]);
  });

  it('ends where the carrier is about to jump to, as in Haul', () => {
    const jump = {
      system_id64: '23',
      system_name: 'Test System 23',
      leaves_at: minutes(20),
    };
    const to = (place: HaulCarrierPlace['place']) =>
      haulingView(
        given({
          me: ME,
          list: forCarrier,
          carriers: {
            ready: true,
            carriers: [
              carrier(
                11,
                '21',
                { x: 0, y: 0, z: 90 },
                {
                  jump: { ...jump, place },
                },
              ),
            ],
          },
        }),
      );
    expect(along(to({ x: 0, y: 0, z: 60 }))!.at(-1)).toBe(60);
    // Nobody can place it: it is not said to end where the carrier is now.
    expect(along(to(null))!.at(-1)).toBe(0);
    expect(row(to(null), 'round').count).toBe('in part');
  });

  it('goes to the carrier where it is now, and never to another one that is nearer', () => {
    const fleet = [
      carrier(12, '22', { x: 0, y: 0, z: 1 }),
      carrier(11, '21', { x: 0, y: 0, z: 90 }),
    ];
    const carriers = { ready: true, carriers: fleet };
    expect(
      along(haulingView(given({ list: forCarrier, carriers })))!.at(-1),
    ).toBe(90);
    // Where the goods go is not known: the last stop is the end.
    expect(along(haulingView(given({ carriers })))).toEqual([-82.72, 0]);
  });

  it('goes where EDMC has it, also when all of the stops are done', () => {
    expect(
      along(haulingView(given({ list: list(null, [sent()]) })))!.at(-1),
    ).toBe(-20.66);
    const done = list(null, [sent({ done: 3 })]);
    expect(along(haulingView(given({ me: ME, list: done })))).toEqual([
      40, -20.66,
    ]);
  });
});

describe('the end of the list', () => {
  const end = (more: Partial<HaulingGiven>) =>
    haulingView(given({ me: ME, ...more })).then.map(
      ({ name, words, sign, id64, copy }) => [name, words, sign, id64, copy],
    );
  const to = (station: string, market: number) =>
    list({
      ...BUYING,
      then: [{ id64: '1109989017963', name: 'Alioth', market, station }],
    });
  const there = (more: Partial<HaulCarrierPlace> = {}) => ({
    ready: true,
    carriers: [carrier(11, '21', { x: 0, y: 0, z: 90 }, more)],
  });
  const jump = (at: string) => ({
    jump: { system_id64: '23', system_name: 'Achenar', leaves_at: at },
  });

  it('says where the goods go: the carrier by its name, where it is now', () => {
    expect(end({ list: to('ABC-011', 11), carriers: there() })).toEqual([
      [
        'Then to ABC-011',
        'in Test System 21',
        'carrier',
        '21',
        'Test System 21',
      ],
    ]);
    // Not among the carriers that are known: where the list has it.
    expect(end({ list: to('ABC-099', 99), carriers: there() })).toEqual([
      ['Then to ABC-099', 'in Alioth', 'carrier', '1109989017963', 'Alioth'],
    ]);
  });

  it('says where a carrier is about to jump to, and when', () => {
    expect(
      end({ list: to('ABC-011', 11), carriers: there(jump(minutes(12))) }),
    ).toEqual([
      [
        'Then to ABC-011',
        expect.stringMatching(/^in Achenar after \d\d:16$/u),
        'carrier-next',
        '23',
        'Achenar',
      ],
    ]);
    // Its time is over, and nobody has seen it there.
    expect(
      end({
        list: to('ABC-011', 11),
        carriers: there(jump(minutes(-4))),
      })[0][1],
    ).toMatch(/^was to jump to Achenar at \d\d:00, not seen since$/u);
  });

  it('is the building site by its name, and nothing where it is not known', () => {
    expect(end({ list: to('Test Landing', 8) })).toEqual([
      [
        'Then to Test Landing',
        'in Alioth',
        'building',
        '1109989017963',
        'Alioth',
      ],
    ]);
    expect(end({ list: list(BUYING) })).toEqual([]);
    expect(end({ list: null })).toEqual([]);
    // Also once everything is bought.
    expect(end({ list: list(null, [sent({ done: 3 })]) })[0][0]).toBe(
      'Then to ABC-011',
    );
  });
});

describe('the carriers', () => {
  const at21 = carrier(
    11,
    '21',
    { x: 0, y: 0, z: 10 },
    {
      fuel_t: 780,
      used_t: 9_000,
    },
  );
  const leaving = (at: string) =>
    carrier(
      12,
      '22',
      { x: 0, y: 0, z: 300 },
      {
        jump: {
          system_id64: '23',
          system_name: 'Test System 23',
          leaves_at: at,
          place: { x: 0, y: 0, z: 60 },
        },
      },
    );

  it('have their room, and hollow where the next jump goes, with the way there', () => {
    const view = haulingView(
      given({
        carriers: { ready: true, carriers: [at21, leaving(minutes(41))] },
      }),
    );
    const ships = signs(view).filter(([sign]) => sign !== 'stop');
    expect(ships).toEqual([
      ['carrier', 'ABC-011', '21,300 t free'],
      ['carrier', 'ABC-012', 'room not known'],
      [
        'carrier-next',
        'ABC-012',
        expect.stringMatching(/^is here after \d\d:45$/u),
      ],
    ]);
    expect(view.marks.lines).toEqual([
      expect.objectContaining({ from: [0, 0, 300], to: [0, 0, 60], words: '' }),
    ]);
    expect(view.leaves).toEqual({ callsign: 'ABC-012', at: minutes(41) });
    expect(row(view, 'carrier').note).toBeNull();
    expect(view.lines.get('21')![0].says).toEqual(
      expect.arrayContaining([
        '21,300 t free',
        'Tank for about 8 jumps of 500 ly',
      ]),
    );
  });

  it('are not said to have jumped once the time has passed', () => {
    const view = haulingView(
      given({ carriers: { ready: true, carriers: [leaving(minutes(-5))] } }),
    );
    expect(signs(view).at(-1)![2]).toMatch(/^was to jump here at/u);
    expect(view.leaves).toBeNull();
  });

  it('say what has to be done for a jump, or a carrier, to be seen', () => {
    const note = (carriers: HaulCarrierPlace[]) =>
      row(
        haulingView(given({ carriers: { ready: true, carriers } })),
        'carrier',
      ).note;
    expect(note([at21])).toMatch(/“Tell ED-Finder where my fleet carrier is”/u);
    expect(note([])).toMatch(/^None known yet\. Open Carrier Management/u);
    expect(note([carrier(11, null, null)])).toMatch(
      /ABC-011 has not been seen yet: dock at it/u,
    );
    // Not read is not none.
    const unread = row(haulingView(given({ carriers: null })), 'carrier');
    expect([unread.count, unread.note]).toEqual([null, null]);
  });
});

describe('the builds', () => {
  const far = { '31': { x: 0, y: 0, z: 700 }, '32': { x: 0, y: 0, z: 20 } };

  it('are one house for a system, filled with what has been brought', () => {
    const view = haulingView(
      given({
        places: { ...PLACES, ...far },
        builds: [
          build(1, '32', 0.62, 380),
          build(2, '31', 0.9, 800),
          build(3, '31', 0.1, 600),
        ],
      }),
    );
    expect(
      view.marks.marks
        .filter(({ sign }) => sign === 'building')
        .map(({ share, more }) => [share, more]),
    ).toEqual([
      [0.62, '380 t to bring'],
      // By the tonnes of both, as Haul has it, and not by their own shares.
      [0.3, '1,400 t to bring'],
    ]);
    expect(row(view, 'waiting').count).toBe('3');
  });

  it('have a board for when they are out of the picture, with the carrier that stands there', () => {
    const view = haulingView(
      given({
        places: { ...PLACES, ...far },
        builds: [build(2, '31', 0.9, 800)],
        carriers: { ready: true, carriers: [carrier(11, '31', far['31'])] },
      }),
    );
    expect(view.marks.pointers.map(({ sign, words }) => [sign, words])).toEqual(
      [['building', 'Test System 31 · 2 carrier jumps · ABC-011']],
    );
  });

  it('are those of the ones that count that still need something', () => {
    const counted = [build(1, '32', 0.5, 10), build(2, '32', 1, 0)];
    expect(waitingBuilds(counted).map(({ market_id }) => market_id)).toEqual([
      1,
    ]);
  });

  it('are not said to be none while it is not known which count', () => {
    expect(row(haulingView(given({ builds: null })), 'waiting').count).toBe(
      null,
    );
    expect(row(haulingView(given()), 'waiting').count).toBe('none');
  });

  it('say on the card that one is only planned', () => {
    const step = {
      ...build(-1, '32', 0, 900, { site_name: 'Step 2: Refinery hub' }),
      planned: {
        id: 'a',
        number: 2,
        label: 'Refinery hub',
        facility: 'refinery-hub',
        body: null,
      },
    };
    const view = haulingView(
      given({ places: { ...PLACES, ...far }, builds: [step] }),
    );
    expect(view.lines.get('32')![0]).toMatchObject({
      title: 'Step 2: Refinery hub',
      says: expect.arrayContaining(['Planned, an estimate', '900 t to bring']),
    });
  });
});

describe('the first look', () => {
  it('is at the stops and what is near them, and not at a carrier far off', () => {
    const near = haulingView(given({ me: ME })).aim!;
    const away = haulingView(
      given({
        me: ME,
        carriers: {
          ready: true,
          carriers: [carrier(11, '21', { x: 0, y: 0, z: 9_000 })],
        },
      }),
    ).aim!;
    expect(away.distance).toBe(near.distance);
    expect(haulingView(given({ settled: false })).aim).toBeNull();
    // The same places are what the map fits to its picture.
    expect(near.all).toContainEqual([ME.x, ME.y, ME.z]);
    expect(near.all).toContainEqual([0, 0, 0]);
    expect(away.all).toEqual(near.all);
    // Another list is another look.
    expect(
      haulingView(given({ list: list(null, [sent()]) })).aim!.key,
    ).not.toBe(near.key);
  });
});

describe('the lines of the key', () => {
  it('each take their own signs away, and the boards with them', () => {
    const shown = given({
      me: ME,
      places: { ...PLACES, '31': { x: 0, y: 0, z: 700 } },
      builds: [build(1, '31', 0.5, 10)],
      carriers: {
        ready: true,
        carriers: [carrier(11, '21', { x: 0, y: 0, z: 10 })],
      },
    });
    const without = (id: HaulingRowId) =>
      haulingView({ ...shown, off: new Set([id]) }).marks;
    const kinds = (id: HaulingRowId) =>
      without(id).marks.map(({ sign }) => sign);
    expect(kinds('stop')).not.toContain('stop');
    expect(kinds('carrier')).not.toContain('carrier');
    expect(without('carrier').pointers.map(({ sign }) => sign)).toEqual([
      'building',
    ]);
    expect(kinds('waiting')).not.toContain('building');
    expect(without('waiting').pointers.map(({ sign }) => sign)).toEqual([
      'carrier',
    ]);
    expect(without('round').path).toBeNull();
  });
});
