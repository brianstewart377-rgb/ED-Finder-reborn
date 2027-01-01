// Where the way from stop to stop begins and ends, and what is said of it. The
// stations are the site's own answer for a real build; the commanders and the
// carriers are made up.
import { describe, expect, it } from 'vitest';
import type {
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
import { inOrder, type Known } from './in-order';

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
  return `${letters(now)} ${words}`;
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
      `FDSA ${WAY} from Sol to ${BUILD}, in 13 trips of 1,232 t.`,
    );
    expect(says(known(two), [SITE], ONE.journal_fid)).toContain(
      'in 20 trips of 784 t.',
    );
    // Where that stands beside them already, the order is the same and it is not
    // said twice.
    const shopper = { fid: TWO.journal_fid, first: null, tripsSaid: true };
    const { answer, words } = inOrder(found, [SITE], known(two), shopper);
    expect(`${letters(answer)} ${words}`).toBe(
      `FDSA ${WAY} from Sol to ${BUILD}.`,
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
    expect(inOrder(one, [SITE], known(), { fid: null, first: null })).toEqual({
      answer: one,
      words: null,
    });
  });

  it('stays as it came where an answer kept from before does not say where they are', () => {
    const before = { ...found, places: undefined };
    expect(says(known(), [SITE], null, null, before)).toBe(
      'FDAS Nearest first.',
    );
  });
});
