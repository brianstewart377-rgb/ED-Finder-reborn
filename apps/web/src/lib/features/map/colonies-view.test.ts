// What has which sign in the Map's Colonies view, and what is said of it. Whether a system
// can be claimed is the site's own answer for real systems (tests/test_can_claim.py), put
// in words by ../claims as on every other page. Whose they are is made up, and so are the
// "Test" systems.
import { describe, expect, it } from 'vitest';
import type {
  HaulClaim,
  HaulSite,
  HaulSitesAnswer,
  SystemClaimState,
} from '$lib/api/client';
import { parseId64 } from '$lib/domain/id64';
import { clocksOf } from '$lib/features/build/first-port';
import { claimLine } from '$lib/features/claims/can-claim';
import { CLAIM_STATES } from '$lib/features/claims/fixtures';
import { mayClaim } from '$lib/features/claims/who-may-claim';
import type { SignId } from '$lib/galaxy-map/marks/signs';
import type { Colony } from '$lib/galaxy-map/my-systems';
import {
  COLONIES_AIM,
  coloniesView,
  grownFrom,
  whoMayClaim,
  type ColoniesGiven,
  type ColoniesRowId,
  type Wanted,
} from './colonies-view';

const NOW = Date.UTC(2026, 11, 15, 12);
const day = (days: number) => new Date(NOW + days * 86_400_000).toISOString();
const ONE = { journal_fid: 'F1000011', commander_name: 'Test Commander One' };
const TWO = { journal_fid: 'F1000013', commander_name: 'Test Commander Two' };

/** In reach of Wregoe ZN-X c28-28; refused; far from any that sells; lived in. */
const [NEAR, REFUSED, FAR, SOL] = CLAIM_STATES;
const WREGOE = {
  id64: NEAR.seller!.system_id64,
  name: NEAR.seller!.system_name!,
  ...NEAR.seller!.place!,
  star: null,
};
const PLACES: Record<
  string,
  { name: string; x: number; y: number; z: number }
> = {
  [NEAR.system_id64]: {
    name: 'Wregoe ZN-X c28-29',
    x: 230.09,
    y: 28.56,
    z: 183.47,
  },
  [REFUSED.system_id64]: {
    name: 'Synuefe XR-H d11-102',
    x: 357.34,
    y: -49.34,
    z: -74.75,
  },
  [FAR.system_id64]: { name: 'LP 634-1', x: -23.34, y: -9.78, z: 28.19 },
  [SOL.system_id64]: { name: 'Sol', x: 0, y: 0, z: 0 },
};
const system = (id64: string) => ({ id64, star: null, ...PLACES[id64] });
const wanted = (
  id64: string,
  planned = 0,
  more: Partial<Wanted> = {},
): Wanted => ({
  id64: parseId64(id64),
  name: PLACES[id64]?.name ?? `System ${id64}`,
  planned,
  place: PLACES[id64] ? system(id64) : null,
  ...more,
});
/** A system of theirs, so many light years east of Wregoe ZN-X c28-28. */
const mine = (n: number, east: number, more: Partial<Colony> = {}): Colony => ({
  id64: String(100 + n),
  name: `Test System ${n}`,
  place: {
    ...WREGOE,
    id64: String(100 + n),
    name: `Test System ${n}`,
    x: WREGOE.x + east,
  },
  claimedAt: day(-100 + n),
  building: 0,
  finished: 2,
  left: 0,
  sellsClaims: true,
  ...more,
});
const claim = (
  n: number,
  due: number | null,
  more: Partial<HaulClaim> = {},
): HaulClaim => ({
  system_id64: String(100 + n),
  system_name: `Test System ${n}`,
  journal_fid: ONE.journal_fid,
  claimed_at: day(-20),
  first_port: due === null ? 'finished' : 'building',
  due_at: due === null ? null : day(due),
  ...more,
});
const site = (
  n: number,
  progress: number,
  more: Partial<HaulSite> = {},
): HaulSite => ({
  market_id: n,
  read_at: day(-1),
  system_id64: String(100 + n),
  system_name: `Test System ${n}`,
  site_name: 'Test Landing',
  progress,
  state: 'building',
  left_t: 8_297,
  ...more,
});

function given(
  {
    claims = [],
    sites = [],
    states = CLAIM_STATES,
    commanders = [ONE],
  }: {
    claims?: HaulClaim[];
    sites?: HaulSite[];
    states?: readonly SystemClaimState[];
    commanders?: HaulSitesAnswer['my_commanders'];
  } = {},
  more: Partial<ColoniesGiven> = {},
): ColoniesGiven {
  const clocks = clocksOf(claims, {}, new Date(NOW));
  const may = mayClaim(clocks, commanders!);
  const state = (id64: string) =>
    states.find((one) => one.system_id64 === id64) ?? null;
  return {
    me: null,
    settled: true,
    colonies: [],
    sites: { sites, claims, my_commanders: commanders },
    clocks,
    wanted: [],
    results: [],
    before: 0,
    line: (id64) => claimLine(state(id64), NOW, { may }),
    ofIt: (id64) => claimLine(state(id64), NOW),
    may,
    commanders: commanders!,
    now: NOW,
    off: new Set(),
    picked: null,
    phone: false,
    ...more,
  };
}
const row = (view: ReturnType<typeof coloniesView>, id: ColoniesRowId) =>
  view.rows.find((one) => one.id === id)!;
const signs = (view: ReturnType<typeof coloniesView>) =>
  view.marks.marks.map(({ id64, sign }): [string, SignId] => [id64, sign]);
const says = (view: ReturnType<typeof coloniesView>, id64: string) =>
  view.lines.get(id64)!.flatMap(({ title, says: words }) => [title, ...words]);

describe('where a claim could go', () => {
  it('is filled where one can be bought today, and hollow where not, by the words of every page', () => {
    const view = coloniesView(
      given(
        {},
        {
          wanted: [wanted(NEAR.system_id64, 9), wanted(REFUSED.system_id64)],
          results: [system(FAR.system_id64), system(SOL.system_id64)],
        },
      ),
    );
    expect(signs(view)).toEqual([
      [NEAR.system_id64, 'flag'],
      [REFUSED.system_id64, 'flag-not-yet'],
      [FAR.system_id64, 'result-not-yet'],
      [SOL.system_id64, 'result-not-yet'],
    ]);
    expect(view.marks.marks.map(({ more }) => more)).toEqual([
      '9 builds planned',
      'saved · The game may not let you claim it',
      'Too far to claim: 7+ colonies first',
      'Somebody lives here',
    ]);
    expect(view.today).toBe(1);
    expect(row(view, 'result').note).toBe('1 of them is taken by now.');
  });

  it('has Find’s own numbers, on a later page too, and a system once: theirs, planned, then found', () => {
    const view = coloniesView(
      given(
        {},
        {
          colonies: [mine(1, 0, { id64: SOL.system_id64 })],
          wanted: [wanted(FAR.system_id64)],
          results: [SOL, FAR, NEAR].map((one) => system(one.system_id64)),
          before: 20,
        },
      ),
    );
    expect(view.marks.marks.map(({ sign, number }) => [sign, number])).toEqual([
      ['colony', undefined],
      ['flag-not-yet', undefined],
      ['result', 23],
    ]);
  });

  it('lists what to claim next: planned, saved, then found, with the station that sells it', () => {
    const view = coloniesView(
      given(
        {},
        {
          wanted: [wanted(FAR.system_id64, 3)],
          results: [system(NEAR.system_id64)],
        },
      ),
    );
    expect(view.next).toEqual([
      expect.objectContaining({
        id64: NEAR.system_id64,
        number: 1,
        sign: 'result',
        // Seen longer ago than the site counts as lately.
        words:
          'from Soundproof Hidden Basement Dungeon, last seen selling on 3 September',
        pay: '4.8 ly',
      }),
    ]);
    const lately = {
      ...NEAR,
      seller: { ...NEAR.seller!, seen_at: day(-29) },
    };
    const again = coloniesView(
      given({ states: [lately] }, { results: [system(NEAR.system_id64)] }),
    );
    expect(again.next[0].words).toBe('from Soundproof Hidden Basement Dungeon');
    const never = { ...NEAR, seller: { ...NEAR.seller!, seen_at: null } };
    expect(
      coloniesView(
        given({ states: [never] }, { results: [system(NEAR.system_id64)] }),
      ).next[0].words,
    ).toMatch(/, not known when it last sold one$/u);
  });

  it('says of what nobody can tell, and of what has no place, and counts neither as claimable', () => {
    const view = coloniesView(
      given(
        { states: [{ ...NEAR, seller: null, claims: null }] },
        { wanted: [wanted(NEAR.system_id64), wanted('5')] },
      ),
    );
    expect(view.today).toBe(0);
    expect(row(view, 'flag').count).toBe('1');
    expect(row(view, 'flag').note).toMatch(
      /^Of 1 of them it is not known whether it can be claimed\. Press one to see why\. 1 system is not on the map, nobody knows where it is: System 5\.$/u,
    );
  });

  it('sends nobody to one that the game may refuse, though a station in reach sells claims', () => {
    const ended = { ...NEAR, status: 'claim_ended_unknown' as const };
    const placed = { ...NEAR, placed_site: 'generation_ship' as const };
    for (const [id64, states] of [
      [REFUSED.system_id64, CLAIM_STATES],
      [NEAR.system_id64, [ended]],
      [NEAR.system_id64, [placed]],
    ] as const) {
      const view = coloniesView(
        given({ states }, { wanted: [wanted(id64)], picked: id64 }),
      );
      expect(view.next).toEqual([]);
      expect(view.marks.lines).toEqual([]);
      expect(says(view, id64).join(' ')).toContain(
        'it sells claims, and this is in its reach',
      );
      expect(says(view, id64).join(' ')).not.toContain('buy the claim here');
    }
    const open = coloniesView(
      given(
        {},
        { wanted: [wanted(NEAR.system_id64), wanted(FAR.system_id64)] },
      ),
    );
    expect(says(open, NEAR.system_id64).join(' ')).toContain(
      'buy the claim here',
    );
    expect(says(open, FAR.system_id64).join(' ')).toContain(
      'the nearest that sells claims',
    );
  });

  it('says how many are claimable only once all are known', () => {
    const waiting = given({}, { results: [system(NEAR.system_id64)] });
    expect(coloniesView({ ...waiting, line: () => null }).today).toBeNull();
  });

  it('draws the way from the station that sells it to the one that is pressed', () => {
    const shown = given(
      {},
      {
        results: [system(NEAR.system_id64), system(FAR.system_id64)],
      },
    );
    expect(coloniesView(shown).marks.lines).toEqual([]);
    expect(
      coloniesView({ ...shown, picked: NEAR.system_id64 }).marks.lines,
    ).toEqual([
      {
        from: [WREGOE.x, WREGOE.y, WREGOE.z],
        to: [230.09, 28.56, 183.47],
        tone: '--mark-claim',
        words: '4.8 ly',
      },
    ]);
    // From the nearest seller to one that is out of its reach goes no claim.
    expect(
      coloniesView({ ...shown, picked: FAR.system_id64 }).marks.lines,
    ).toEqual([]);
  });

  it('on a phone leaves out the results that cannot be claimed until their own line is pressed', () => {
    const shown = given(
      {},
      {
        phone: true,
        wanted: [wanted(REFUSED.system_id64)],
        results: [system(NEAR.system_id64), system(FAR.system_id64)],
        off: new Set(['result-not-yet'] as const),
      },
    );
    const ids = (view: ReturnType<typeof coloniesView>) =>
      view.marks.marks.map(({ id64 }) => id64);
    expect(ids(coloniesView(shown))).toEqual([
      REFUSED.system_id64,
      NEAR.system_id64,
    ]);
    expect(row(coloniesView(shown), 'result-not-yet').count).toBe('1');
    expect(ids(coloniesView({ ...shown, off: new Set() }))).toContain(
      FAR.system_id64,
    );
    // At a desk there is no such line, and all of them are there.
    const desk = coloniesView({ ...shown, phone: false });
    expect(row(desk, 'result-not-yet')).toBeUndefined();
    expect(ids(desk)).toContain(FAR.system_id64);
  });
});

describe('who may claim', () => {
  const due = { claims: [claim(1, 17)], sites: [site(1, 0.62)] };
  const found = { results: [system(NEAR.system_id64)] };

  it('is nobody while a lone commander has a first port: hollow, and listed for after it', () => {
    const view = coloniesView(
      given(due, { ...found, colonies: [mine(1, 0, { sellsClaims: false })] }),
    );
    expect(signs(view)).toContainEqual([NEAR.system_id64, 'result-not-yet']);
    expect(view.today).toBe(0);
    expect(view.waits).toEqual([
      'You have a first port to finish in Test System 1.',
    ]);
    expect(view.next.map(({ id64 }) => id64)).toEqual([NEAR.system_id64]);
    expect(whoMayClaim(mayClaim(given(due).clocks, [ONE]), [ONE])).toBe(
      'You have a first port to finish in Test System 1',
    );
  });

  it('is the other commander, who is named', () => {
    const shown = given({ ...due, commanders: [ONE, TWO] }, found);
    const view = coloniesView(shown);
    expect(view.today).toBe(1);
    expect(view.waits).toEqual([]);
    expect(whoMayClaim(shown.may, shown.commanders)).toBe(
      'Test Commander Two can claim now',
    );
  });

  it('is both, or the one there is', () => {
    const may = { who: 'all', waits: [] } as const;
    expect(whoMayClaim(may, [ONE, TWO])).toBe(
      'Both your commanders can claim now',
    );
    expect(whoMayClaim(may, [ONE])).toBe('You can claim now');
    expect(whoMayClaim(null, [ONE])).toBeNull();
  });
});

describe('their systems', () => {
  it('are houses, and the one whose first port is being built fills with it, with the days left', () => {
    const view = coloniesView(
      given(
        {
          claims: [claim(1, null), claim(2, 17)],
          // The newest list of the port first, as the site has them.
          sites: [
            site(2, 0.62),
            site(2, 0.1, { read_at: day(-9) }),
            site(1, 0.3),
          ],
        },
        {
          colonies: [
            mine(1, 0, { building: 2, left: 12_400 }),
            mine(2, 10, { sellsClaims: false }),
          ],
        },
      ),
    );
    expect(
      view.marks.marks.map(({ sign, share, more }) => [sign, share, more]),
    ).toEqual([
      ['colony', 0, '2 being built · 12,400 t'],
      ['building', 0.62, 'First port 62% · 17 days left'],
    ]);
    expect(view.due).toBe('17 days');
    expect([row(view, 'colony').count, row(view, 'building').count]).toEqual([
      '1',
      '1',
    ]);
    expect(says(view, '102')).toEqual([
      'Test Landing',
      'Due by about 1 January: 17 days left',
      '8,297 t to go',
      'Your system',
      expect.stringContaining('Claimed'),
      'Probably claimed from Test System 1, 10.0 ly: a guess from the dates',
    ]);
  });

  it('say so where the port was never docked at, and where its day has passed', () => {
    const view = coloniesView(
      given(
        {
          claims: [
            claim(1, 26, { first_port: 'waiting' }),
            claim(2, -3),
            claim(3, -40),
          ],
        },
        { colonies: [mine(1, 0), mine(2, 40), mine(3, 80)] },
      ),
    );
    expect(view.marks.marks.map(({ more }) => more)).toEqual([
      'First port not seen yet · 26 days left',
      'First port not seen finished',
      'First port not seen finished',
    ]);
    expect(view.due).toBe('26 days');
  });

  it('say which are not on the map, by name', () => {
    const view = coloniesView(
      given({}, { colonies: [mine(1, 0), mine(2, 0, { place: null })] }),
    );
    expect(row(view, 'colony').count).toBe('1');
    expect(row(view, 'colony').note).toBe(
      '1 system is not on the map, nobody knows where it is: Test System 2.',
    );
    expect(view.all[0].systems.map(({ name }) => name)).toEqual([
      'Test System 1',
    ]);
  });
});

describe('how far a claim reaches', () => {
  const ground = (view: ReturnType<typeof coloniesView>) =>
    view.marks.reaches!.map(({ at, radius, soon }) => [
      Math.round(at[0] - WREGOE.x),
      radius,
      soon,
    ]);

  it('is round each that sells, and dashed round the port being built or not on the list yet', () => {
    const view = coloniesView(
      given(
        {
          claims: [claim(2, 17), claim(5, -20)],
          sites: [
            site(3, 1, { state: 'complete', finished_at: day(-2) }),
            site(4, 1, { state: 'complete', finished_at: day(-8) }),
          ],
        },
        {
          colonies: [
            mine(1, 0),
            ...[2, 3, 4, 5].map((n) => mine(n, n, { sellsClaims: false })),
          ],
        },
      ),
    );
    expect(ground(view)).toEqual([
      [0, 15, false],
      [2, 15, true],
      [3, 15, true],
    ]);
    expect(row(view, 'reach').note).toBe(
      '1 system of yours has no station that is known to sell claims.',
    );
  });

  it('is not drawn, and says why, before any night has written down who sells', () => {
    const view = coloniesView(
      given({}, { colonies: [mine(1, 0, { sellsClaims: null })] }),
    );
    expect(ground(view)).toEqual([]);
    expect(row(view, 'reach').note).toMatch(/is not known yet/u);
  });

  it('says how many more the port being built opens: those no claim reaches today', () => {
    const view = coloniesView(
      given(
        { claims: [claim(1, 17)], sites: [site(1, 0.5)] },
        {
          colonies: [
            mine(1, 0, {
              sellsClaims: false,
              place: { ...system(FAR.system_id64), id64: '101', x: -20 },
            }),
          ],
          // The second can be claimed today: it is not opened by this port.
          results: [
            system(FAR.system_id64),
            { ...system(NEAR.system_id64), x: -22, y: -10, z: 28 },
          ],
        },
      ),
    );
    expect(says(view, '101')).toContain(
      'Once it stands, 1 more of these can be claimed',
    );
  });
});

describe('how the chain grew', () => {
  const four = [
    mine(4, 26),
    mine(1, 0),
    mine(3, 14),
    mine(2, 10),
    // Too far from all of them: a chain of its own.
    mine(5, 200),
  ];

  it('joins each to the nearest that was there before it, within reach of a claim', () => {
    const grown = grownFrom(four);
    expect([...grown].map(([id64, { from }]) => [id64, from.id64])).toEqual([
      ['102', '101'],
      ['103', '102'],
      ['104', '103'],
    ]);
    const { path } = coloniesView(given({}, { colonies: four })).marks;
    expect(path!.points.map(({ joined }) => joined)).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
    ]);
    // The newest is the brightest.
    expect(path!.points.at(-1)!.age).toBe(0);
    expect(path!.points[0].age).toBeGreaterThan(0.5);
  });

  it('says that it is a guess, and only where there is one', () => {
    expect(row(coloniesView(given({}, { colonies: four })), 'chain').note).toBe(
      'A guess from the dates of your claims.',
    );
    const alone = coloniesView(given({}, { colonies: [mine(1, 0)] }));
    expect(row(alone, 'chain').note).toBeNull();
    expect(alone.marks.path).toBeNull();
    // With no date it is joined to nothing.
    expect(grownFrom([mine(1, 0), mine(2, 5, { claimedAt: null })]).size).toBe(
      0,
    );
  });
});

describe('the first look', () => {
  it('is at the newest chain with what lies round it, and the whole is one press away', () => {
    const shown = given(
      {},
      {
        colonies: [
          mine(1, 0),
          mine(2, 20),
          mine(3, -900, { claimedAt: day(-300) }),
        ],
        results: [system(NEAR.system_id64), system(FAR.system_id64)],
      },
    );
    const view = coloniesView(shown);
    expect(view.aim!.key).toBe(COLONIES_AIM);
    expect(Math.abs(view.aim!.cursor[0] - WREGOE.x)).toBeLessThan(30);
    expect(view.whole!.distance).toBeGreaterThan(view.aim!.distance * 3);
    // With the ground round each that sells, to its near and its far side.
    const near = view.marks.reaches![0];
    for (const side of [-1, 1])
      expect(
        view.aim!.all!.some(
          ([x, , z]) =>
            Math.hypot(x - near.at[0], z - near.at[2] - side * near.radius) <
            0.001,
        ),
      ).toBe(true);
    expect(coloniesView({ ...shown, settled: false }).aim).toBeNull();
  });

  it('has nothing further to look at where that is all', () => {
    expect(
      coloniesView(given({}, { colonies: [mine(1, 0)] })).whole,
    ).toBeNull();
  });
});

describe('the lines of the key', () => {
  it('each take their own signs away', () => {
    const shown = given(
      { claims: [claim(2, 17)], sites: [site(2, 0.5)] },
      {
        colonies: [mine(1, 0), mine(2, 10)],
        wanted: [wanted(REFUSED.system_id64)],
        results: [system(NEAR.system_id64)],
      },
    );
    const without = (id: ColoniesRowId) =>
      coloniesView({ ...shown, off: new Set([id]) }).marks;
    const kinds = (marks: ReturnType<typeof without>) =>
      marks.marks.map(({ sign }) => sign);
    expect(kinds(without('colony'))).not.toContain('colony');
    expect(kinds(without('building'))).not.toContain('building');
    expect(kinds(without('flag'))).not.toContain('flag-not-yet');
    // The lone commander has a first port: nothing can be claimed.
    expect(kinds(without('result'))).not.toContain('result-not-yet');
    expect(kinds(without('chain'))).toHaveLength(4);
    expect(without('chain').path).toBeNull();
    expect(without('reach').reaches).toEqual([]);
  });
});
