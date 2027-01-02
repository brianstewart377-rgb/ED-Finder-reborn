// What goes first on the Mining page and what is said of the others, over real
// systems: what a power holds within 25 ly of Tau Bootis, as Spansh had it on
// 1 January 2027.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MiningPlaces } from '$lib/api/client';
import coreAnswer from '../../../../cypress/fixtures/journeys/mining/near-tau-bootis-core.json';
import laserAnswer from '../../../../cypress/fixtures/journeys/mining/near-tau-bootis-laser.json';
import { ownRates } from './my-rates';
import {
  difference,
  everyTrip,
  freeGoesFirst,
  jumpsTo,
  listed,
  theFew,
  type Trip,
} from './order';
import {
  asStops,
  demandWords,
  leftOut,
  mayPayLess,
  meritWords,
  powerSeen,
  reachWords,
  ranOut,
  ringName,
  spotWords,
  standsShort,
  twoHolds,
  wayToMine,
  whichOne,
  whyNothing,
  ofTrip,
  saysGuess,
} from './words';

const laser = laserAnswer as MiningPlaces;
const core = coreAnswer as MiningPlaces;
const NOW = Date.parse('2027-01-01T22:30:00Z');
const HOLD = 192;
const trips = everyTrip(laser, HOLD, 'laser', NOW);
const names = (list: readonly Trip[]) =>
  list.map(({ mine, free }) => free?.system.name ?? mine.system.name);
const named = (name: string, among = trips) =>
  among.find((trip) => names([trip])[0] === name)!;
const like = (trip: Trip, change: Partial<Trip>): Trip => ({
  ...trip,
  ...change,
});

describe('the order of the places', () => {
  it('has one trip for each system, and the sure ones by their merits', () => {
    expect(new Set(trips.map(({ id }) => id)).size).toBe(trips.length);
    expect(names(listed(trips).next).slice(0, 4)).toEqual([
      'LHS 2661',
      '59 Virginis',
      'LHS 2764a',
      'Meliae',
    ]);
    expect(names([listed(trips).first!])).toEqual(['Belobog']);
  });
  it('sells in the same system, or within reach in a free one', () => {
    for (const { free, mine, port } of trips)
      if (free) {
        expect(free.ports).toContain(port);
        expect(mine.to_ly).toBeLessThanOrEqual(30);
      } else
        expect(
          laser.held.find(({ system }) => system.id64 === mine.system.id64)!
            .ports,
        ).toContain(port);
  });
  it('puts an old price behind', () => {
    const old = everyTrip(
      {
        ...laser,
        held: laser.held.map((place) =>
          place.system.name === 'Belobog'
            ? {
                ...place,
                ports: place.ports.map((port) => ({
                  ...port,
                  seen_at: '2026-12-25T22:29:00Z',
                })),
              }
            : place,
        ),
      },
      HOLD,
      'laser',
      NOW,
    );
    expect(names([listed(old).first!])).toEqual(['LHS 2661']);
    expect(named('Belobog', old).old).toBe(true);
    // It stands behind every sure one, for all it pays.
    const { next } = listed(old);
    expect(next.findIndex((trip) => trip.old)).toBe(
      next.filter((trip) => !trip.old && trip.load.holds).length,
    );
  });
  it('takes the fuller of two rings that pay the same', () => {
    const [one] = laser.held.filter(({ system }) => system.name === 'Belobog');
    const spot = one.rings.find(({ hotspots }) =>
      hotspots.some(({ good }) => good === 'lowtemperaturediamond'),
    )!;
    const rings = ['Low', 'Pristine', 'Common'].map((reserve, at) => ({
      ...spot,
      reserve,
      arrival_ls: at * 100,
    }));
    const [trip] = everyTrip(
      { ...laser, free: [], held: [{ ...one, rings }] },
      HOLD,
      'laser',
      NOW,
    );
    expect(trip.ring.reserve).toBe('Pristine');
  });

  it('leaves out settlements, what is far and what wants too little', () => {
    const out = listed(trips).out;
    expect(out.every(({ port }) => port.settlement)).toBe(true);
    expect(leftOut(out)).toBe('Left out: 2 settlements on the ground.');
    const [one] = laser.held;
    const at = (ls: number, demand: number, ring = 400) =>
      everyTrip(
        {
          ...laser,
          free: [],
          held: [
            {
              ...one,
              rings: [{ ...one.rings[0], type: 'Metallic', arrival_ls: ring }],
              ports: [
                {
                  ...one.ports[0],
                  settlement: false,
                  arrival_ls: ls,
                  goods: [
                    { good: 'gold', name: 'Gold', sell_price: 5e4, demand },
                  ],
                },
              ],
            },
          ],
        },
        HOLD,
        'laser',
        NOW,
      )[0].out;
    expect(at(100_000, 48)).toBeNull();
    expect(at(100_001, 48)).toBe('far');
    expect(at(100, 47)).toBe('little');
    expect(at(100, 48, 100_001)).toBe('far');
    const all = listed(trips, { all: true });
    expect(all.out).toEqual([]);
    expect(all.next.length).toBe(listed(trips).next.length + 2);
  });
  it('puts a Stronghold Carrier behind another port: whether that counts is not known', () => {
    const [one] = laser.held.filter(({ system }) => system.name === 'Belobog');
    const [port] = one.ports;
    const answer = (...names: string[]) =>
      everyTrip(
        {
          ...laser,
          free: [],
          held: [
            {
              ...one,
              ports: names.map((name, at) => ({
                ...port,
                name,
                goods: port.goods.map((good) => ({
                  ...good,
                  sell_price: good.sell_price * (names.length - at),
                })),
              })),
            },
          ],
        },
        HOLD,
        'laser',
        NOW,
      )[0];
    expect(answer('Stronghold Carrier', 'Test Port').port.name).toBe(
      'Test Port',
    );
    const only = answer('Stronghold Carrier');
    expect(only.port.name).toBe('Stronghold Carrier');
    expect(difference(only, listed(trips).first!, [], null)).toBe(
      'Least sure: sold at a Stronghold Carrier',
    );
  });
  it('forgets what they said no to, and begins with what they chose', () => {
    const [first, second] = trips;
    const without = listed(trips, { not: new Set([first.id]) });
    expect(without.first).toBe(second);
    expect(without.hidden).toEqual([first]);
    const chosen = listed(trips, { picked: second.id });
    expect(chosen.first).toBe(second);
    // What it was before is the next best, and not lost.
    expect(chosen.next[0]).toBe(first);
  });
  it('shows the nearest in the last place where it would not show', () => {
    const { first, next } = listed(trips);
    expect(names(theFew(next, first!, 3))).toEqual([
      'LHS 2661',
      '59 Virginis',
      'LHS 350',
    ]);
    expect(theFew(next.slice(0, 2), first!, 3)).toEqual(next.slice(0, 2));
  });
});

describe('ours or a free one', () => {
  const ours = named('Belobog');
  /** As if its price were of the same day, and its port wanted enough. */
  const real = named('Ross 1047');
  const free = like(real, { old: false, load: { ...real.load, holds: true } });
  const pays = (
    us: [number, number],
    them: number,
    stands: Trip['stands'] = us[0] === us[1] ? 'near' : 'past',
  ) =>
    [
      like(ours, { merits: us, stands }),
      like(free, { merits: [them, them] }),
    ] as const;

  it('stays ours until the free one promises a quarter more', () => {
    expect(freeGoesFirst(...pays([10_000, 10_000], 12_400))).toBe(false);
    expect(freeGoesFirst(...pays([10_000, 10_000], 12_500))).toBe(true);
    // Where it is not known how ours stands, it is ours at its best that counts.
    expect(freeGoesFirst(...pays([8_000, 13_000], 16_000))).toBe(false);
    expect(freeGoesFirst(...pays([8_000, 13_000], 16_300))).toBe(true);
    expect(freeGoesFirst(ours, undefined)).toBe(false);
    expect(freeGoesFirst(undefined, free)).toBe(true);
  });
  it('comes to the top by that rule, and the other one is weighed with it', () => {
    const [us, them] = pays([10_000, 10_000], 20_000);
    const list = listed([us, them, named('LHS 2661')]);
    expect(list.first).toBe(them);
    expect(list.ours).toBe(us);
    expect(names(list.next)).toEqual(['LHS 2661']);
  });
  it('does not pass a sure one of ours while it is not sure itself', () => {
    const [us, them] = pays([10_000, 10_000], 30_000);
    const unsure: [string, Partial<Trip>][] = [
      ['older than a week', { old: true }],
      ['wants too little', { load: { ...them.load, holds: false } }],
      ["since this week's change", { reachOpen: true }],
      ['left out of the list', { out: 'settlement' }],
    ];
    for (const [why, change] of unsure) {
      const it = like(them, change);
      expect(freeGoesFirst(us, it), why).toBe(false);
      expect(listed([us, it], { all: true }).first).toBe(us);
      const said = whichOne(us, it);
      expect(said.say).toBe('Sell in ours.');
      expect(said.why).toContain('3 times as many merits');
      expect(said.why).toContain(why);
    }
    // Two that are not sure are weighed by their merits.
    expect(
      freeGoesFirst(like(us, { old: true }), like(them, { old: true })),
    ).toBe(true);
  });
  it('is not sure where the mine was last seen before this week', () => {
    const seen = (at: string | null) =>
      everyTrip(
        {
          ...laser,
          held: [],
          free: laser.free.map((one) => ({
            ...one,
            mines: one.mines.map((mine) => ({ ...mine, power_seen_at: at })),
          })),
        },
        HOLD,
        'laser',
        NOW,
      )[0];
    const fresh = seen('2027-01-01T20:00:00Z');
    expect(fresh.reachOpen).toBe(false);
    expect(reachWords(fresh, NOW)).toMatch(/: within the (20|30) that count$/u);
    const stale = seen('2026-12-29T16:07:57Z');
    expect(stale.reachOpen).toBe(true);
    expect(reachWords(stale, NOW)).toMatch(
      /seen on Tuesday, before this week's change: whether it still counts is not known$/u,
    );
    expect(reachWords(seen(null), NOW)).toContain('nobody has said when');
    expect(
      difference(like(stale, { old: false }), listed(trips).first!, [], null),
    ).toBe('Least sure: it may not count any more');
  });
  it('counts for less in the order, as what it promises is a guess', () => {
    const sells = (sell_price: number) => ({
      seen_at: '2027-01-01T20:00:00Z',
      goods: [{ good: 'osmium', name: 'Osmium', sell_price, demand: 90_000 }],
    });
    const list = everyTrip(
      {
        ...laser,
        held: laser.held
          .filter(({ system }) => system.name === 'Meliae')
          .map((one) => ({
            ...one,
            ports: one.ports.map((port) => ({ ...port, ...sells(95_000) })),
          })),
        free: laser.free.map((one) => ({
          ...one,
          ports: one.ports.map((port) => ({ ...port, ...sells(90_000) })),
          mines: one.mines.map((mine) => ({
            ...mine,
            power_seen_at: '2027-01-01T20:00:00Z',
          })),
        })),
      },
      HOLD,
      'laser',
      NOW,
    );
    const [us, them] = [named('Meliae', list), named('Ross 1047', list)];
    // It promises more, and not a quarter more: it comes after ours.
    expect(them.merits[0]).toBeGreaterThan(us.merits[0]);
    expect(them.merits[0]).toBeLessThan(us.merits[0] * 1.25);
    expect(names(list)).toEqual(['Meliae', 'Ross 1047']);
  });
  it('says which, and why', () => {
    const say = (...of: Parameters<typeof pays>) => {
      const { say, why } = whichOne(...pays(...of));
      return `${say} ${why}`;
    };
    expect(say([10_000, 10_000], 20_000)).toBe(
      'Sell in the free one. It should give at least 2 times as many merits, and 23.8 M fewer credits. That is not measured. Players report about twice as many merits as at home for the same credits.',
    );
  });
  it('never says as known what nobody has measured', () => {
    const why = (them: number, credits: number, best = 10_000) =>
      whichOne(
        like(ours, { merits: [best, best] }),
        like(free, {
          merits: [them, them],
          load: { ...free.load, credits },
        }),
      ).why;
    // Twice as many as at home for so many credits would be 15,600.
    expect(why(11_000, 20_000_000)).toMatch(
      /^The free system may give more merits, .*: at least 10% more merits, and by what players report 56% more merits\. It goes first here only from a quarter more that is sure\.$/u,
    );
    expect(why(9_000, 20_000_000)).toContain(
      ': how many is not measured, and by what',
    );
    expect(why(4_200, 9_400_000)).toMatch(
      /^The free system gives no more merits even by what players report/u,
    );
    for (const text of [why(11_000, 20_000_000), why(9_000, 20_000_000)])
      expect(text).not.toMatch(/promises|worked out/u);
  });
});

describe('for who mines by all of them', () => {
  /** One system with only that ring of it. */
  const only = (system: string, type: string, how: 'laser' | 'core' | 'all') =>
    everyTrip(
      {
        ...laser,
        free: [],
        held: laser.held
          .filter((one) => one.system.name === system)
          .map((one) => ({
            ...one,
            rings: one.rings.filter((ring) => ring.type === type),
          })),
      },
      HOLD,
      how,
      NOW,
    )[0];
  it('lasers stand first where they do for the same good as a core', () => {
    const [byLaser, byCore, byAll] = (['laser', 'core', 'all'] as const).map(
      (how) => only('LHS 2764a', 'Metallic', how),
    );
    expect(byCore.load.goods[0].good).toBe('platinum');
    expect(byCore.merits[1]).toBeGreaterThan(byLaser.merits[1]);
    expect({ ...byAll, orElse: null }).toEqual(byLaser);
    expect(wayToMine(byAll)).toBe('laser, or core');
    // For who mines one way the other is not said.
    expect([wayToMine(byLaser), wayToMine(byCore)]).toEqual(['laser', 'core']);
  });
  it('a core of something else stays, and what lasers would give is beside it', () => {
    const byLaser = only('Belobog', 'Metallic', 'laser');
    const byAll = only('Belobog', 'Metallic', 'all');
    expect({ ...byAll, orElse: null }).toEqual(
      only('Belobog', 'Metallic', 'core'),
    );
    expect(byAll.merits[1]).toBeGreaterThan(byLaser.merits[1]);
    expect(wayToMine(byAll)).toBe(
      `core, or laser for ${byLaser.load.goods[0].name.toLowerCase()}: ${meritWords(byLaser.merits)} merits`,
    );
  });
});

describe('how a system stands', () => {
  /** Belobog at another progress, for a member of that rank. */
  const at = (control_progress: number | null, rank = 12) => {
    const held = laser.held
      .filter(({ system }) => system.name === 'Belobog')
      .map((one) => ({ ...one, control_progress }));
    const ranks = [
      { power: laser.power, journal_fid: 'F1000001', rank, at: '' },
    ];
    return everyTrip(
      { ...laser, free: [], held },
      HOLD,
      'laser',
      NOW,
      ownRates({ ranks }, laser.power),
    )[0];
  };
  it('is said only where it may pay less, and by what', () => {
    expect([0.25, 1, 3, null].map((far) => mayPayLess(at(far)))).toEqual([
      '',
      'Past its level: may pay less',
      'Past its level: may pay less',
      'How strongly it is held is not known: may pay less',
    ]);
    expect([0.25, 1, 3, null].map((far) => mayPayLess(at(far, 85)))).toEqual([
      'At rank 85 and more it may pay less',
      'Past its level: may pay less',
      'Far past its level, and your rank is 85 or more: paid less in the one we know',
      'How strongly it is held is not known: may pay less',
    ]);
    expect([0.25, 1, 3].map((far) => standsShort(at(far)))).toEqual([
      'Ours',
      'Ours, past its level',
      'Ours, far past its level',
    ]);
  });
  it('has nothing to do with what was done for it and against it', () => {
    const one = laser.held.find(({ system }) => system.name === 'Belobog')!;
    const merits = [
      [0, 0],
      [87_000, 0],
      [20_000, 20_000],
      [0, 119_532],
    ].map(
      ([reinforcement, undermining]) =>
        everyTrip(
          {
            ...laser,
            free: [],
            held: [{ ...one, reinforcement, undermining }],
          },
          HOLD,
          'laser',
          NOW,
        )[0].merits,
    );
    expect(new Set(merits.map(String)).size).toBe(1);
  });
  it('has the most alone after "up to", where the port wants too little', () => {
    const { load } = named('Belobog');
    const merits = [8_100, 13_000] as const;
    expect(ofTrip({ merits, load: { ...load, holds: true } })).toBe(
      '8,100 to 13,000',
    );
    expect(ofTrip({ merits, load: { ...load, holds: false } })).toBe('13,000');
  });
  it('is marked as a guess only where its words do not say so', () => {
    expect(saysGuess('Past its level: may pay less')).toBe(true);
    expect(saysGuess('Edmund Mahon may pay more for mining')).toBe(true);
    expect(saysGuess('Your hold adds about 2,400 points')).toBe(false);
  });
  it('is said in the words of the EDMC plugin', () => {
    const plugin = readFileSync(
      resolve(process.cwd(), '../edmc-plugin/EDFinder/edfinder_mining.py'),
      'utf8',
    );
    for (const said of [at(1), at(3, 85), at(null), at(0.25, 85)].map(
      mayPayLess,
    ))
      expect(plugin).toContain(`"${said}"`);
  });
});

describe('what is different', () => {
  const { first, next } = listed(trips);
  const of = (trip: Trip, here: string | null = null) =>
    difference(trip, first!, next, here);
  it('is said of each of them', () => {
    expect(of(named('LHS 350'), named('LHS 350').id)).toBe(
      'Nearest: you are in it',
    );
    expect(of(named('LHS 350'))).toBe('Nearest');
    expect(of(named('59 Virginis'))).toBe('Nearer, and pays less');
    expect(of(named('Meliae'))).toBe('Pays less');
    expect(of(named('Ross 1047'))).toBe('Least sure: an old price');
    expect(
      of(like(named('Ross 1047'), { old: false, load: first!.load })),
    ).toBe('A free system to win');
    expect(of(like(first!, { id: 'another' }))).toBe('About as good');
    const little = { ...first!.load, holds: false };
    expect(of(like(first!, { load: little }))).toBe('Wants little');
    expect(
      of(
        like(first!, {
          load: {
            ...little,
            goods: [{ ...little.goods[0], price: 999_999 }],
          },
        }),
      ),
    ).toBe('Better price, but wants little');
  });
  it('is never more than is known: both ends may reach the first', () => {
    const sure = listed(everyTrip(core, HOLD, 'core', NOW));
    expect(
      difference(
        like(named('Belobog', sure.next), { merits: [10_700, 38_600] }),
        sure.first!,
        sure.next,
        null,
      ),
    ).toBe('May pay as much');
  });
});

describe('the words', () => {
  it('name a ring as the game does', () => {
    const ring = (name: string, body: string) =>
      ringName({ name, body } as Trip['ring'], 'Sol');
    expect(ring('Sol 5 a A Ring', 'Sol 5 a')).toBe('Ring A of planet 5 a');
    expect(ring('Saturn B Ring', 'Saturn')).toBe('Ring B of Saturn');
    expect(ring('Sol A Ring', 'Sol')).toBe('Ring A of the star');
    expect(ring('Sol 6 B Ring', 'Saturn')).toBe('Ring B of Saturn');
  });
  it('say of a hotspot what is known of it', () => {
    expect(spotWords(named('Belobog'))).toBe(
      '2 low temperature diamond hotspots',
    );
    const bolg = named('Bolg');
    expect(spotWords(bolg)).toBe('No hotspot to mine at with lasers');
    expect(
      spotWords(like(bolg, { ring: { ...bolg.ring, mapped: false } })),
    ).toBe('Not mapped: there may be hotspots');
  });
  it('say what the port takes of the hold, and of two', () => {
    const wants = (wanted: number) => {
      const [main] = named('Belobog').load.goods;
      return like(named('Belobog'), {
        load: {
          ...named('Belobog').load,
          holds: wanted >= main.tons * 4,
          goods: [{ ...main, wanted, taken: Math.min(wanted, main.tons) }],
        },
      });
    };
    expect(demandWords(wants(768)).text).toBe(
      'The price holds: it wants 4 times your low temperature diamonds',
    );
    expect(demandWords(wants(767))).toEqual({
      good: false,
      text: 'al-Haytham City wants 767 t and you bring 192 t of low temperature diamonds: the price drops as you sell',
    });
    expect(demandWords(wants(100)).text).toContain(
      'wants only 100 of your 192 t',
    );
    expect(twoHolds(wants(1_536))).toContain('enough');
    expect(twoHolds(wants(1_535))).toContain('the price drops');
    expect(twoHolds(wants(383))).toContain('does not want');
  });
  it('say when the power was seen, and whether that was this week', () => {
    const seen = (at: string | null) => powerSeen(at, NOW);
    expect(seen('2027-01-01T20:30:00Z')).toBe('Power seen 2 hours ago');
    expect(seen('2026-12-29T16:07:57Z')).toBe(
      "Power seen on Tuesday, before this week's change",
    );
    expect(seen('2026-12-13T16:07:57Z')).toBe(
      "Power seen 19 days ago, before this week's change",
    );
    expect(seen(null)).toBe('Nobody has said how the power stands here');
    expect(powerSeen('2027-01-01T20:30:00Z', NOW, 'Ross 1047')).toBe(
      'Power in Ross 1047 seen 2 hours ago',
    );
  });
  it('say why nothing is on the list', () => {
    const why = (outs: Trip['out'][], hidden = 0) =>
      whyNothing(
        {
          out: outs.map((out) => like(trips[0], { out })),
          hidden: trips.slice(0, hidden),
        },
        'laser',
        50,
      );
    expect(why([])).toBe('No place within 50 ly pays merits for a laser miner');
    expect(why(['settlement', 'settlement'])).toBe(
      'Only settlements on the ground, within 50 ly',
    );
    expect(why(['far'])).toContain('over 100,000 ls');
    expect(why(['little'])).toContain('a quarter of your hold');
    expect(why(['little', 'far'])).toMatch(/^Only places that are far out/u);
    expect(why([], 1)).toBe('You said no to the only place');
    expect(why([], 3)).toBe('You said no to all 3 places');
    expect(why(['far'], 1)).toContain('over 100,000 ls');
  });
  it('count the steps to where it ran out, and no further', () => {
    const none = { ...laser, held: [], free: [] };
    expect(
      ranOut(
        { ...none, counts: { ...laser.counts, held: 1, with_ring: 0 } },
        [],
        HOLD,
        'laser',
      ).map(([count]) => count),
    ).toEqual([1, laser.counts.with_buyer, 0]);
  });
  it('tell EDMC what to do there, and what to keep', () => {
    const [belobog, ross] = [named('Belobog'), named('Ross 1047')];
    const goods = ({ load }: Trip) =>
      load.goods.map(({ name }) => name).join(', ');
    expect(goods(belobog)).toBe('Low Temperature Diamonds');
    expect(asStops(belobog)).toEqual([
      {
        system_id64: belobog.id,
        system: 'Belobog',
        words:
          'Mine: Ring A of planet 6. Keep: Low Temperature Diamonds. Sell: al-Haytham City',
      },
    ]);
    // A free one: where to sell is a stop of its own, or EDMC has nothing after the mine.
    const [mine, sell, ...rest] = asStops(ross);
    expect(rest).toEqual([]);
    expect(mine.system).toBe(ross.mine.system.name);
    expect(mine.words).toBe(
      `Mine: ${ringName(ross.ring, mine.system)}. Keep: ${goods(ross)}. Sell in Ross 1047`,
    );
    expect(sell).toEqual({
      system_id64: ross.free!.system.id64,
      system: 'Ross 1047',
      words: `Sell at ${ross.port.name}`,
    });
  });
  it('leave a good out where the words grow too long, and cut none short', () => {
    const [main] = named('Belobog').load.goods;
    const four = ['Platinum', 'Osmium', 'Palladium', 'Gold'];
    const said = (port: string) =>
      asStops(
        like(named('Belobog'), {
          port: { ...named('Belobog').port, name: port },
          load: {
            ...named('Belobog').load,
            goods: four.map((name) => ({ ...main, name })),
          },
        }),
      )[0].words!;
    expect(said('A'.repeat(40))).toContain(
      '. Keep: Platinum, Osmium, Palladium, Gold. Sell: A',
    );
    const long = said('A'.repeat(140));
    expect(long.length).toBeLessThanOrEqual(200);
    expect(`${long}, Palladium`.length).toBeGreaterThan(200);
    expect(long).toContain('. Keep: Platinum, Osmium. Sell: A');
    const none = said('A'.repeat(165));
    expect(none).toBe(`Mine: Ring A of planet 6. Sell: ${'A'.repeat(165)}`);
    expect(said('A'.repeat(300))).toHaveLength(200);
  });
  it('count jumps as whole ones', () => {
    expect([jumpsTo(24.8, 24.8), jumpsTo(24.9, 24.8)]).toEqual([1, 2]);
  });
});
