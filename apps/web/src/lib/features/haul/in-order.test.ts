// Where the way from stop to stop begins and ends, and what is said of it. The
// stations are the site's own answer for a real build; the commanders and the
// carriers are made up.
import { describe, expect, it } from 'vitest';
import type {
  HaulCarrier,
  HaulCarrierPlace,
  HaulSellersAnswer,
  MyRoute,
  RouteStop,
} from '$lib/api/client';
import { ONE, TWO } from '$lib/features/route/__fixtures__/the-routes';
import type { NoPlace, Seen } from '$lib/features/last-seen/last-seen';
import { stopsOf } from '$lib/features/route/my-route.svelte';
import told from '../../../../cypress/fixtures/journeys/haul/where-to-buy.json';
import { carrierToBringTo } from './bring-to';
import { lightYears } from './haul';
import { endFor, inOrder, type Known } from './in-order';

const found = told.within_150 as unknown as HaulSellersAnswer;
const SYSTEMS = {
  Sol: '10477373803',
  Alioth: '1109989017963',
  'Deriv-Dar': '2037701937507',
};
type Name = keyof typeof SYSTEMS;
const NEAREST_FIRST = 'FDAS';

/** The first letters of Furukawa Enterprise, Daedalus, (Crosby) Agricultural Hub in
 * Alioth and Stillman Settlement in Deriv-Dar. */
const letters = (answer: HaulSellersAnswer) =>
  answer.stops
    .map(({ station }) => station.station_name.replace('Crosby ', '')[0])
    .join('');

const seenIn = (name: Name, commander: typeof ONE | null = null) =>
  ({
    system: { id64: SYSTEMS[name], name },
    place: found.places![SYSTEMS[name]],
    fid: commander?.journal_fid ?? null,
    commander: commander?.commander_name ?? null,
  }) as Seen;
const notSeen = (commander: typeof ONE | null = null) =>
  ({
    fid: commander?.journal_fid ?? null,
    commander: commander?.commander_name ?? null,
  }) as NoPlace;
const carrierIn = (
  name: Name | null,
  commander_name: string | null = ONE.commander_name,
  carrier_id = '3700000011',
) =>
  ({
    carrier_id,
    callsign: 'ABC-011',
    commander_name,
    system_id64: name && SYSTEMS[name],
    system_name: name,
    place: name && found.places![SYSTEMS[name]],
  }) as unknown as HaulCarrierPlace;
const SITE: RouteStop = {
  system_id64: found.system_id64!,
  system: found.system_name!,
  market_id: found.market_id!,
  station: 'Test Site',
};
const known = (more: Partial<Known> = {}): Known => ({
  seen: [seenIn('Sol')],
  lists: [],
  commanders: [ONE],
  carriers: [],
  holds: [],
  ...more,
});
const says = (
  one: Known,
  bringTo: readonly RouteStop[] = [SITE],
  fid: string | null = null,
  first: string | null = one.commanders[0]?.journal_fid ?? null,
  answer = found,
) => {
  const { answer: now, words } = inOrder(answer, bringTo, one, { fid, first });
  // How far it is has tests of its own, below.
  return `${letters(now)} ${words?.replace(/: [\d,.]+ ly( from stop 1)?/u, '')}`;
};
const list = (stops: readonly RouteStop[], more: Partial<MyRoute> = {}) =>
  ({
    route_id: 'a',
    kind: 'buying',
    stops,
    done: 0,
    commander: ONE.journal_fid,
    sent_at: '2026-12-23T14:00:00Z',
    ...more,
  }) as MyRoute;

const WAY = 'In the order of the shortest way';
const BUILD = `the build in ${found.system_name}`;

describe('the order of the stops', () => {
  it('goes from where they are to the build, and says so', () => {
    // As the site gives them: nearest first from where it looked, which is Sol.
    expect(letters(found)).toBe(NEAREST_FIRST);
    expect(says(known())).toBe(`FDSA ${WAY} from Sol to ${BUILD}.`);
    expect(says(known({ seen: [seenIn('Alioth')] }))).toBe(
      `ASFD ${WAY} from Alioth to ${BUILD}.`,
    );
    // Only planned: there is no site to bring it to yet, and it is known where.
    expect(says(known(), [])).toBe(`FDSA ${WAY} from Sol to ${BUILD}.`);
  });

  it('ends at their own carrier, where that is as near as stations were looked for', () => {
    const to = (...carriers: HaulCarrierPlace[]) => says(known({ carriers }));
    expect(to(carrierIn('Alioth'))).toBe(
      `FDSA ${WAY} from Sol to your carrier in Alioth.`,
    );
    expect(to(carrierIn('Deriv-Dar', null))).toBe(
      `FDAS ${WAY} from Sol to your carrier in Deriv-Dar.`,
    );
    // Not at one that is far from all of this, or that is nobody knows where.
    const far = { ...carrierIn('Alioth'), place: { x: 900, y: 0, z: 0 } };
    expect(to(far)).toBe(`FDSA ${WAY} from Sol to ${BUILD}.`);
    expect(to(carrierIn(null))).toBe(`FDSA ${WAY} from Sol to ${BUILD}.`);
  });

  it('ends at the carrier a load is for, wherever that is', () => {
    const near = carrierIn('Deriv-Dar');
    const far = {
      ...carrierIn('Alioth', ONE.commander_name, '3700000012'),
      system_name: 'Test System',
      place: { x: -900, y: 0, z: 0 },
    };
    expect(says(known({ carriers: [near, far] }), carrierToBringTo(far))).toBe(
      `FDSA ${WAY} from Sol to your carrier in Test System.`,
    );
    // With a name for the system and no place, the way ends at the last stop.
    const noPlace = { ...far, place: null };
    expect(
      says(known({ carriers: [near, noPlace] }), carrierToBringTo(noPlace)),
    ).toBe(`FDAS ${WAY} from Sol.`);
  });

  it('is by the one who shops, from their place to their carrier, by name', () => {
    const two = known({
      commanders: [ONE, TWO],
      seen: [seenIn('Sol', ONE), seenIn('Alioth', TWO)],
      carriers: [
        carrierIn('Sol'),
        carrierIn('Deriv-Dar', TWO.commander_name, '3700000012'),
      ],
    });
    const one = `FDAS ${WAY} from Sol to Test Commander One's carrier in Sol.`;
    const other = `AFDS ${WAY} from Alioth to Test Commander Two's carrier in Deriv-Dar.`;
    expect(says(two, [SITE], ONE.journal_fid)).toBe(one);
    expect(says(two, [SITE], TWO.journal_fid)).toBe(other);
    // Where nobody is named it is the one the page would send them to, and of a load
    // the one whose carrier it is for.
    expect(says(two, [SITE], null, TWO.journal_fid)).toBe(other);
    expect(
      says(two, carrierToBringTo(two.carriers[1]), null, ONE.journal_fid),
    ).toBe(other);
  });

  it('says it where nobody knows where they are, and not while that is asked', () => {
    expect(says(known({ seen: [notSeen()] }))).toBe(
      `SAFD ${WAY} to ${BUILD}. We do not know where you are.`,
    );
    expect(says(known({ seen: null }))).toBe(`SAFD ${WAY} to ${BUILD}.`);
    // They are in a system that the galaxy data has no place for.
    const odd = { ...seenIn('Sol'), place: null };
    expect(says(known({ seen: [odd] }))).toBe(
      `SAFD ${WAY} to ${BUILD}. We do not know where Sol is.`,
    );
    // Never from where the other one is.
    const two = known({
      commanders: [ONE, TWO],
      seen: [seenIn('Alioth', ONE), notSeen(TWO)],
    });
    expect(says(two, [SITE], TWO.journal_fid)).toBe(
      `SAFD ${WAY} to ${BUILD}. We do not know where Test Commander Two is.`,
    );
  });

  it('says who shops: the one it is asked for, the carrier’s owner, or the one picked', () => {
    const twos = carrierIn('Alioth', TWO.commander_name);
    const two = known({ commanders: [ONE, TWO], carriers: [twos] });
    const shops = (bringTo: readonly RouteStop[], fid: string | null = null) =>
      inOrder(found, bringTo, two, { fid, first: ONE.journal_fid }).shops;
    expect(shops([SITE])).toBe(ONE.journal_fid);
    expect(shops(carrierToBringTo(twos))).toBe(TWO.journal_fid);
    expect(shops([SITE], TWO.journal_fid)).toBe(TWO.journal_fid);
    // Also where the order is that of a list that was sent.
    const sent = list(stopsOf(found), { commander: TWO.journal_fid });
    expect(
      inOrder(
        found,
        carrierToBringTo(twos),
        { ...two, lists: [sent] },
        {
          fid: null,
          first: ONE.journal_fid,
        },
      ).shops,
    ).toBe(TWO.journal_fid);
  });

  it('says how many trips are counted, by the hold of the one who shops', () => {
    const hold = (commander_name: string, hold_size_t: number) => ({
      commander_name,
      hold_size_t,
      hold_size_at: '2026-12-23T14:00:00Z',
    });
    const two = {
      commanders: [ONE, TWO],
      seen: [seenIn('Sol', ONE), seenIn('Sol', TWO)],
      holds: [hold(ONE.commander_name, 784), hold(TWO.commander_name, 1_232)],
    };
    // 15,661 t.
    expect(says(known(two), [SITE], TWO.journal_fid)).toBe(
      `FDSA ${WAY} from Sol to ${BUILD} once through. It takes 13 trips of 1,232 t.`,
    );
    expect(says(known(two), [SITE], ONE.journal_fid)).toContain(
      'It takes 20 trips of 784 t.',
    );
    // Where that stands beside them already, the order is the same and it is not
    // said twice.
    const shopper = { fid: TWO.journal_fid, first: null, tripsSaid: true };
    const { answer, words } = inOrder(found, [SITE], known(two), shopper);
    expect(`${letters(answer)} ${words}`).toBe(
      `FDSA ${WAY} from Sol to ${BUILD}: 513.5 ly once through.`,
    );
    // A Viper's hold is no cargo ship's, and one load says nothing of trips.
    for (const size of [6, 20_000])
      expect(
        says(known({ ...two, holds: [hold(ONE.commander_name, size)] }), [
          SITE,
        ]),
      ).toBe(`FDSA ${WAY} from Sol to ${BUILD}.`);
  });

  it('is never turned round under who flies it', () => {
    // Sent from Sol; two stops are done, and they are in Deriv-Dar, or anywhere.
    const sent = inOrder(found, [SITE], known(), {
      fid: null,
      first: null,
    }).answer;
    expect(letters(sent)).toBe('FDSA');
    const stops = stopsOf(sent, [SITE]);
    for (const at of ['Alioth', 'Deriv-Dar', 'Sol'] as const)
      for (const done of [0, 2, 5])
        expect(
          says(known({ seen: [seenIn(at)], lists: [list(stops, { done })] })),
        ).toBe('FDSA In the order you sent them.');
    // So is one that was sent as it came, before there was this order.
    const before = [list(stopsOf(found))];
    expect(says(known({ seen: [seenIn('Alioth')], lists: before }))).toBe(
      'FDAS In the order you sent them.',
    );
    // Their own before the other one's.
    const two = known({
      commanders: [ONE, TWO],
      seen: [seenIn('Alioth', ONE), seenIn('Alioth', TWO)],
      lists: [
        list(stops),
        list(stopsOf(found), { commander: TWO.journal_fid }),
      ],
    });
    expect(says(two, [SITE], ONE.journal_fid)).toContain('FDSA');
    expect(says(two, [SITE], TWO.journal_fid)).toContain('FDAS');
  });

  it('is another list once something else is to be bought, or it is a trip', () => {
    const at = (lists: MyRoute[]) =>
      says(known({ seen: [seenIn('Alioth')], lists }));
    const now = `ASFD ${WAY} from Alioth to ${BUILD}.`;
    const all = stopsOf(found);
    expect(at([list(all.slice(1))])).toBe(now);
    const [first, ...rest] = all;
    const less = first.goods!.map((good) => ({ ...good, tonnes: 1 }));
    expect(at([list([{ ...first, goods: less }, ...rest])])).toBe(now);
    expect(at([list(all, { kind: 'trip' })])).toBe(now);
  });

  it('changes nothing but the order', () => {
    const { answer } = inOrder(
      found,
      [SITE],
      known({ seen: [seenIn('Alioth')] }),
      { fid: null, first: null },
    );
    const byMarket = (one: HaulSellersAnswer) =>
      one.stops.toSorted((a, b) => a.station.market_id - b.station.market_id);
    expect(answer.stops).not.toEqual(found.stops);
    expect({ ...answer, stops: byMarket(answer) }).toEqual({
      ...found,
      stops: byMarket(found),
    });
    // Where there is one stop there is no order, and nothing is said of it.
    const one = told.one_stop_more as unknown as HaulSellersAnswer;
    const alone = inOrder(one, [SITE], known(), { fid: null, first: null });
    expect(alone.answer).toEqual(one);
    expect(alone.words).toBeNull();
    expect(alone.bringTo).toEqual([SITE]);
  });

  it('stays as it came where an answer kept from before does not say where they are', () => {
    const before = { ...found, places: undefined };
    expect(says(known(), [SITE], null, null, before)).toBe(
      'FDAS Nearest first.',
    );
  });
});

describe('how far it is from stop to stop', () => {
  const at = (
    one: Known,
    sites: readonly RouteStop[] = [SITE],
    answer = found,
  ) => inOrder(answer, sites, one, { fid: null, first: ONE.journal_fid });
  const say = ({ legs }: ReturnType<typeof at>) =>
    legs.map((leg) => leg && `${lightYears(leg.ly)} from ${leg.from}`);
  /** The whole that is said, and what the legs that are shown come to. */
  const whole = ({ words, legs }: ReturnType<typeof at>, first = 0) => [
    /: ([\d,.]+ ly)/u.exec(words!)![1],
    lightYears(
      legs
        .slice(first)
        .reduce((all, leg) => all + Number(leg!.ly.toFixed(1)), 0),
    ),
  ];

  it('is from the stop before, of the first from where they are, and adds up', () => {
    const now = at(
      known({ carriers: [carrierIn('Sol')], seen: [seenIn('Alioth')] }),
    );
    expect(letters(now.answer)).toBe('ASFD');
    expect(say(now)).toEqual([
      '0 ly from Alioth',
      '92.1 ly from stop 1',
      '83.6 ly from stop 2',
      '0 ly from stop 3',
      '0 ly from stop 4',
    ]);
    for (const from of Object.keys(SYSTEMS) as Name[])
      for (const to of Object.keys(SYSTEMS) as Name[]) {
        const one = at(
          known({ carriers: [carrierIn(to)], seen: [seenIn(from)] }),
        );
        const [said, legs] = whole(one);
        expect(said).toBe(legs);
      }
    // To the site it is a leg as well.
    const [said, legs] = whole(at(known()));
    expect([said, legs]).toEqual(['513.5 ly', '513.5 ly']);
  });

  it('says from where the search looked where nobody knows where they are, and leaves that out of the whole', () => {
    const now = at(
      known({ seen: [notSeen()], carriers: [carrierIn('Alioth')] }),
    );
    expect(now.words).toContain(
      ' ly from stop 1. We do not know where you are.',
    );
    expect(say(now)[0]).toBe('83.6 ly from Sol');
    const [said, legs] = whole(now, 1);
    expect(said).toBe(legs);
  });

  it('says none of a way that is behind them, or that nobody can measure', () => {
    const sent = at(known({ carriers: [carrierIn('Alioth')] }));
    const stops = stopsOf(sent.answer, sent.bringTo);
    const on = (done: number) =>
      say(
        at(
          known({
            carriers: [carrierIn('Alioth')],
            seen: [seenIn('Deriv-Dar')],
            lists: [list(stops, { done })],
          }),
        ),
      );
    // Before they set off the first is from where they are now.
    expect(on(0)[0]).toBe('83.6 ly from Deriv-Dar');
    expect(on(1)).toEqual([null, ...on(0).slice(1)]);
    // A second building site in a system whose place did not come with the answer.
    const far = {
      ...SITE,
      system_id64: '1',
      system: 'Test System',
      market_id: 7,
    };
    const two = at(known(), [SITE, far]);
    expect(say(two).at(-1)).toBeNull();
    expect(two.words).toBe(`${WAY} from Sol to the 2 building sites.`);
    const next = at(known(), [SITE, { ...SITE, market_id: 7 }]);
    expect(say(next).at(-1)).toBe('0 ly from stop 5');
  });
});

describe('a way that is not shown to its end', () => {
  const at = (sites: readonly RouteStop[], more: Partial<Known> = {}) =>
    inOrder(found, sites, known(more), { fid: null, first: ONE.journal_fid });

  it('has no whole for a build that is only planned, as no stop is there to bring it to', () => {
    const planned = at([]);
    expect(planned.words).toBe(`${WAY} from Sol to ${BUILD}.`);
    expect(planned.legs).toHaveLength(found.stops.length);
    // With its site in the list the last way is a leg, and the whole is said.
    expect(at([SITE]).words).toBe(`${WAY} from Sol to ${BUILD}: 513.5 ly.`);
  });

  it('ends at the last stop for a load whose carrier nobody knows the place of', () => {
    for (const carriers of [[], [carrierIn(null)]]) {
      const load = at([], { carriers, load: true });
      expect(load.words).toBe(
        `${WAY} from Sol: ${lightYears(
          load.legs.reduce((all, leg) => all + leg!.ly, 0),
        )}.`,
      );
      expect(load.bringTo).toEqual([]);
    }
    // Nor does it go to another carrier of theirs for that.
    const other = at([], { carriers: [carrierIn('Alioth')], load: true });
    expect(other.words).toMatch(/ from Sol: [\d.]+ ly\.$/u);
    expect(other.bringTo).toEqual([]);
  });
});

describe('where the list ends', () => {
  const ends = (
    one: Known,
    sites: readonly RouteStop[] = [SITE],
    fid = ONE.journal_fid,
  ) => {
    const { bringTo, whose } = inOrder(found, sites, one, { fid, first: null });
    return [
      whose,
      ...bringTo.map(({ station, system }) => `${station} in ${system}`),
    ];
  };

  it('is at the carrier that the way is counted to, and else at the sites', () => {
    expect(ends(known({ carriers: [carrierIn('Alioth')] }))).toEqual([
      'Your carrier',
      'ABC-011 in Alioth',
    ]);
    const far = { ...carrierIn('Alioth'), place: { x: 900, y: 0, z: 0 } };
    for (const carriers of [[], [far], [carrierIn(null)]])
      expect(ends(known({ carriers })).slice(1)).toEqual([
        `Test Site in ${found.system_name}`,
      ]);
  });

  it('is each one’s own, by name, where two fly the same stops', () => {
    const two = known({
      commanders: [ONE, TWO],
      seen: [seenIn('Sol', ONE), seenIn('Sol', TWO)],
      carriers: [carrierIn('Alioth')],
    });
    expect(ends(two)).toEqual([
      "Test Commander One's carrier",
      'ABC-011 in Alioth',
    ]);
    // The other one has none near: never to this one's, who alone can take it aboard.
    expect(ends(two, [SITE], TWO.journal_fid)[1]).toBe(
      `Test Site in ${found.system_name}`,
    );
    expect(endFor(found, [SITE], two, TWO.journal_fid)).toMatchObject({
      bringTo: [SITE],
      name: BUILD,
    });
  });

  it('is where the carrier will be, when it is about to jump', () => {
    const jumping = {
      ...carrierIn('Sol'),
      jump: {
        system_id64: SYSTEMS.Alioth,
        system_name: 'Alioth',
        leaves_at: '2026-12-23T14:15:00Z',
        place: found.places![SYSTEMS.Alioth],
      },
    };
    const now = inOrder(found, [SITE], known({ carriers: [jumping] }), {
      fid: null,
      first: null,
    });
    // As for one that is in Alioth; the stop goes by where it is until then, as the
    // site has it (at_carriers in my_route.py), and follows it by itself.
    expect(letters(now.answer)).toBe('FDSA');
    expect(now.words).toBe(
      `${WAY} from Sol to your carrier, which jumps to Alioth: 175.7 ly.`,
    );
    expect(now.legs.at(-1)).toEqual({ ly: 0, from: 'stop 4' });
    expect(now.bringTo[0].system).toBe('Sol');
    // A site from before this does not say where that is: then nobody can measure it.
    const jump = { ...jumping.jump, place: undefined };
    const before = inOrder(
      found,
      carrierToBringTo(jumping),
      known({ carriers: [{ ...jumping, jump }] }),
      { fid: null, first: null },
    );
    expect(before.legs.at(-1)).toBeNull();
    expect(before.words).toBe(`${WAY} from Sol.`);
  });

  it('is as it was sent, wherever that is', () => {
    const carriers = [carrierIn('Alioth')];
    const sent = (bringTo: readonly RouteStop[], more = known({ carriers })) =>
      inOrder(
        found,
        [SITE],
        { ...more, lists: [list(stopsOf(found, bringTo))] },
        { fid: null, first: null },
      );
    // Sent before it ended at a carrier, and after.
    expect(sent([SITE]).bringTo).toEqual([SITE]);
    const aboard = carrierToBringTo(carriers[0]);
    expect(sent(aboard).bringTo).toEqual(aboard);
    // The site has the carrier where it is since: that is no other list.
    const [stop] = aboard;
    const moved = [{ ...stop, system: 'Sol', system_id64: SYSTEMS.Sol }];
    expect(sent(moved).bringTo).toEqual(moved);
    // Nor is it where the carrier is not near any more, or not known here.
    expect(sent(aboard, known()).bringTo).toEqual(aboard);
    expect(sent(aboard, known()).whose).toBe('Your carrier');
    // With only the shops in it, it ends where it would now.
    expect(sent([]).bringTo).toEqual(aboard);
  });
});

describe('whether there is room on the carrier', () => {
  const NOW = Date.parse('2026-12-23T14:00:00Z');
  // 15,661 t are to be bought at the four.
  const NEED = 15_661;
  const holds = (free: number | null, more: Partial<HaulCarrier> = {}) =>
    ({
      carrier_id: '3700000011',
      callsign: 'ABC-011',
      counted_t: 1_000,
      capacity_t: free === null ? null : free + 1_000,
      read_at: '2026-12-23T12:00:00Z',
      ...more,
    }) as HaulCarrier;
  const at = (
    rooms: HaulCarrier[],
    more: Partial<Known> = {},
    sites: readonly RouteStop[] = [SITE],
    atSite = false,
    answer = found,
  ) =>
    inOrder(
      answer,
      sites,
      known({ carriers: [carrierIn('Alioth')], rooms, now: NOW, ...more }),
      { fid: null, first: ONE.journal_fid, atSite },
    );
  const last = (one: ReturnType<typeof at>) => one.bringTo[0]?.station;

  it('ends there where all of it fits, to the tonne, and else at the site, and says why', () => {
    const fits = at([holds(NEED)]);
    expect([last(fits), fits.why]).toEqual(['ABC-011', null]);
    const full = at([holds(NEED - 1)]);
    expect([last(full), full.why, full.choice]).toEqual([
      'Test Site',
      'ABC-011 has no room for 15,661 t: it has 15,660 t free.',
      null,
    ]);
    // The order, the line, the legs and the trips are of the way to the site then.
    const site = at([], { carriers: [] });
    expect({ ...full, why: null }).toEqual(site);
    expect(full.words).not.toBe(fits.words);
  });

  it('asks for room only for what this list still buys', () => {
    // A part of it: as where two share it out.
    const part = { ...found, stops: found.stops.slice(0, 3) };
    expect(last(at([holds(249)], {}, [SITE], false, part))).toBe('ABC-011');
    expect(at([holds(248)], {}, [SITE], false, part).why).toBe(
      'ABC-011 has no room for 249 t: it has 248 t free.',
    );
    // All the steel has come aboard since: it takes up room there, and is not bought again.
    const goods = found.stops.flatMap((stop) => stop.goods);
    const steel = goods
      .filter(({ symbol }) => symbol === 'steel')
      .reduce((all, { tonnes }) => all + tonnes, 0);
    expect(steel).toBe(4_262);
    const needs = found.goods.map(({ symbol, to_buy }) => ({
      symbol,
      to_buy: symbol === 'steel' ? 0 : to_buy,
    }));
    const aboard = [
      holds(NEED - steel, {
        counted_t: 1_000 + steel,
        capacity_t: NEED + 1_000,
      }),
    ];
    expect(last(at(aboard, { needs }))).toBe('ABC-011');
    expect(last(at(aboard))).toBe('Test Site');
  });

  it('never calls it full by a figure that is not known, or may be out of date', () => {
    const unknown =
      'Haul does not know how much ABC-011 can hold yet. It learns that when you open Carrier Management in the game while EDMC is running.';
    for (const rooms of [[], [holds(null)]]) {
      const one = at(rooms);
      expect([last(one), one.why]).toEqual(['ABC-011', unknown]);
      expect(one.choice).not.toBeNull();
    }
    const old = at([holds(5, { read_at: '2026-12-21T13:59:00Z' })]);
    expect(last(old)).toBe('ABC-011');
    expect(old.why).toMatch(
      /^ABC-011 had 5 t free, as of 21 Dec 2026, \d\d:\d\d\. Open Carrier Management in the game to bring this up to date\.$/u,
    );
    // Within two days it is taken as it is.
    expect(last(at([holds(5, { read_at: '2026-12-21T14:01:00Z' })]))).toBe(
      'Test Site',
    );
  });

  it('says why where the carrier is too far, or nobody knows where', () => {
    const far = { ...carrierIn('Alioth'), place: { x: 900, y: 0, z: 0 } };
    expect(at([holds(NEED)], { carriers: [far] }).why).toBe(
      'ABC-011 is further off than the 150 ly that were searched.',
    );
    expect(at([holds(NEED)], { carriers: [carrierIn(null)] }).why).toBe(
      'We do not know where ABC-011 is.',
    );
    // Seen in a system that the galaxy data has no place for.
    const odd = { ...carrierIn('Alioth'), place: null };
    expect(at([holds(NEED)], { carriers: [odd] }).why).toBe(
      'We do not know how far off Alioth is, where ABC-011 is.',
    );
    // Not of the other one's, nor where there is none.
    const other = [carrierIn(null, TWO.commander_name)];
    expect(at([], { commanders: [ONE, TWO], carriers: other }).why).toBeNull();
    expect(at([], { carriers: [] }).why).toBeNull();
  });

  it('leaves the choice where both are possible, and all follows it', () => {
    const rule = at([holds(NEED)]);
    expect(rule.choice).toEqual({
      carrier: 'ABC-011',
      site: 'Test Site',
      atSite: false,
    });
    const picked = at([holds(NEED)], {}, [SITE], true);
    const site = at([], { carriers: [] });
    expect(picked).toEqual({
      ...site,
      choice: { ...rule.choice, atSite: true },
    });
    const two = [SITE, { ...SITE, market_id: 7 }];
    expect(at([holds(NEED)], {}, two).choice?.site).toBe('2 building sites');
    // The other one's end goes by the same.
    const both = known({
      commanders: [ONE, TWO],
      carriers: [carrierIn('Alioth')],
    });
    expect(endFor(found, [SITE], both, ONE.journal_fid).bringTo).not.toEqual([
      SITE,
    ]);
    expect(endFor(found, [SITE], both, ONE.journal_fid, true).bringTo).toEqual([
      SITE,
    ]);
  });

  it('is no choice for a load, for what is only planned, or for a list that was sent', () => {
    const load = carrierToBringTo(carrierIn('Alioth'));
    for (const atSite of [false, true]) {
      const one = at([holds(1)], { load: true }, load, atSite);
      expect([last(one), one.why, one.choice]).toEqual(['ABC-011', null, null]);
      expect(one.carrier?.callsign).toBe('ABC-011');
    }
    const planned = at([holds(NEED)], {}, []);
    expect([last(planned), planned.choice]).toEqual(['ABC-011', null]);
    expect(last(at([holds(NEED)], {}, [], true))).toBe('ABC-011');
    // Sent with only its shops, before a list had an end: it is flown, and no choice.
    const shops = at([holds(NEED)], { lists: [list(stopsOf(found))] });
    expect([last(shops), shops.why, shops.choice]).toEqual([
      'ABC-011',
      null,
      null,
    ]);
    // Sent to the carrier, which has filled up since; and to the site, with room there.
    for (const [end, rooms, picked] of [
      [load, [holds(1)], true],
      [[SITE], [holds(NEED)], false],
    ] as const) {
      const lists = [list(stopsOf(found, end))];
      const sent = at([...rooms], { lists }, [SITE], picked);
      expect([sent.bringTo, sent.why, sent.choice]).toEqual([end, null, null]);
    }
  });
});
