import { beforeEach, describe, expect, it } from 'vitest';
import type { HaulClaim, HaulSite } from '$lib/api/client';
import { planFavouritesCodec } from '$lib/persistence/storage';
import {
  SHIP_SYSTEM,
  TWO_SITE_SYSTEM,
  realSites,
} from '$lib/features/haul/__fixtures__/real-sites';
import { realRecord } from './__fixtures__/kept-plan';
import { emptyPlan, plannerToRecord, type PlannerSite } from './model';
import {
  favouritesFirst,
  finishedShare,
  goesOn,
  systemLabel,
  systemOverviews,
  toggleFavourite,
  totalCounts,
} from './overview';

const NONE = { complete: 0, building: 0, planned: 0, failed: 0 };

function step(id: string, name: string, status: PlannerSite['status']) {
  return {
    schema: 'cpe_site_v1' as const,
    site_id: id,
    facility_id: 'orbital_outpost_commercial',
    body_ref: null,
    slot_kind: 'orbital' as const,
    status,
    name,
  };
}
/** A plan kept for a system, by record id. */
function kept(
  id64: string,
  steps: PlannerSite[],
  now = '2025-01-01T00:00:00.000Z',
  systemName?: string,
) {
  const record = plannerToRecord(
    { ...emptyPlan(id64), sites: steps },
    undefined,
    { now, systemName },
  );
  return { [record.id]: record };
}

let sites: HaulSite[];
beforeEach(() => {
  sites = realSites();
});
const ship = () => sites.filter((site) => site.system_id64 === SHIP_SYSTEM);

describe('one entry for each system', () => {
  it('says since when a build the member has not been back to is finished', () => {
    const [first] = ship();
    const own = { ...first, market_id: first.market_id + 1 };
    sites.push(own);
    first.state = own.state = 'complete';
    first.finished_at = '2026-12-19T10:00:00Z';
    // Read so by the member's own game: no news.
    own.finished_at = own.read_at;
    const found = systemOverviews({}, sites).find(
      (one) => one.id64 === SHIP_SYSTEM,
    )!;
    expect(found.finished).toEqual([
      {
        market_id: first.market_id,
        name: first.site_name,
        at: '2026-12-19T10:00:00Z',
      },
    ]);
    // Both count, and neither is among those being built.
    expect(found.counts.complete).toBe(2);
    expect(found.building.map((one) => one.market_id)).not.toContain(
      first.market_id,
    );
  });

  it('joins the sites and the plan of one system by its number', () => {
    const [name] = ship().map((site) => site.site_name!);
    const [found, ...more] = systemOverviews(
      kept(SHIP_SYSTEM, [
        step('port', name, 'planned'),
        step('next', '', 'planned'),
        step('gone', '', 'demolished'),
      ]),
      ship(),
    );
    expect(more).toEqual([]);
    expect(found.name).toBe(ship()[0].system_name);
    // The game says the port is being built: counted once, as that.
    expect(found.counts).toEqual({ ...NONE, building: 1, planned: 1 });
    expect(found.notInPlan).toEqual([]);
    expect(found.plan?.sites[0].status).toBe('building');
  });

  it('keeps the plan as it is when the member has said it does not follow the game', () => {
    const [found] = systemOverviews(
      kept(SHIP_SYSTEM, [step('port', ship()[0].site_name!, 'planned')]),
      ship(),
      {},
      false,
    );
    expect(found.counts).toEqual({ ...NONE, planned: 1 });
    expect(found.plan?.sites[0].status).toBe('planned');
  });

  it('follows what the member said a site is, and never moves a step back', () => {
    const [found] = systemOverviews(
      kept(SHIP_SYSTEM, [step('port', 'Another name', 'complete')]),
      ship(),
      { [String(ship()[0].market_id)]: 'port' },
    );
    expect(found.counts).toEqual({ ...NONE, complete: 1 });
  });

  it('counts the sites that are no step of the plan, and says which', () => {
    const two = sites.filter((site) => site.system_id64 === TWO_SITE_SYSTEM);
    const plan = kept(TWO_SITE_SYSTEM, [step('port', 'Elsewhere', 'complete')]);
    expect(systemOverviews(plan, two)[0]).toMatchObject({
      counts: { complete: 1, building: 2, planned: 0 },
      notInPlan: two.map((site) => site.market_id),
    });
    // Two sites of the step's own name: the step is one of them, not both.
    const same = two.map((site) => ({ ...site, site_name: 'Elsewhere' }));
    expect(systemOverviews(plan, same)[0]).toMatchObject({
      counts: { complete: 1, building: 1, planned: 0 },
      notInPlan: [expect.any(Number)],
    });
  });

  it('tells a system where something goes on from one where nothing does', () => {
    const [ship_] = ship();
    const over = { ...ship_, state: 'complete' as const };
    const of = (...args: Parameters<typeof systemOverviews>) =>
      goesOn(systemOverviews(...args)[0]);
    expect(of({}, ship())).toBe(true);
    expect(of({}, [over])).toBe(false);
    expect(of({}, [{ ...ship_, state: 'failed' }])).toBe(false);
    // Finished by others since the member was there: that is news.
    expect(of({}, [{ ...over, finished_at: '2999-01-01T00:00:00Z' }])).toBe(
      true,
    );
    const plan = (status: 'planned' | 'complete') =>
      kept(SHIP_SYSTEM, [step('port', 'Elsewhere', status)]);
    expect(of(plan('planned'), [])).toBe(true);
    expect(of(plan('complete'), [])).toBe(false);
    expect(
      of({}, [], {}, true, [
        { system_id64: SHIP_SYSTEM, first_port: 'waiting' } as HaulClaim,
      ]),
    ).toBe(true);
  });

  it('counts a failed build apart, and nothing twice in the totals', () => {
    const states = sites.map((site, index) => ({
      ...site,
      state: (['complete', 'failed', 'building'] as const)[index],
    }));
    const found = systemOverviews({}, states);
    expect(found.map((system) => system.plan)).toEqual([null, null]);
    expect(totalCounts(found)).toEqual({
      complete: 1,
      building: 1,
      planned: 0,
      failed: 1,
    });
  });

  it('leaves out abandoned and empty plans, and counts every step of a real one', () => {
    const real = realRecord();
    const found = systemOverviews(
      {
        ...kept(SHIP_SYSTEM, []),
        old: {
          ...Object.values(
            kept(TWO_SITE_SYSTEM, [step('port', '', 'planned')]),
          )[0],
          archived_at: '2025-01-02T00:00:00.000Z',
        },
        [real.id]: real,
      },
      [],
    );
    expect(found.map((system) => system.id64)).toEqual([real.system_id64]);
    expect(found[0].counts).toEqual({
      complete: 20,
      building: 5,
      planned: 24,
      failed: 0,
    });
  });

  it('gives a system with no name its number', () => {
    const [found] = systemOverviews(
      kept(SHIP_SYSTEM, [step('port', '', 'planned')]),
      [],
    );
    expect(found.name).toBeNull();
    expect(systemLabel(found)).toBe(`System ${SHIP_SYSTEM}`);
  });
});

describe('how much of a system is finished', () => {
  const share = (complete: number, all: number) =>
    finishedShare({ ...NONE, complete, planned: all - complete });

  it('is the whole per cent, and not one too low where it comes out even', () => {
    expect([share(29, 50), share(29, 100), share(57, 100)]).toEqual([
      58, 29, 57,
    ]);
    // Never rounded up: 199 of 200 is not finished.
    expect([share(199, 200), share(200, 200), share(0, 7)]).toEqual([
      99, 100, 0,
    ]);
    expect(finishedShare(NONE)).toBeNull();
  });
});

describe('the order of the cards', () => {
  it('puts the most recently read or changed first, whichever it was', () => {
    const order = (now: string) =>
      systemOverviews(
        kept(SHIP_SYSTEM, [step('port', '', 'planned')], now),
        sites,
      ).map((system) => system.id64);
    const newest = Math.max(...sites.map((site) => Date.parse(site.read_at)));
    expect(order('2020-01-01T00:00:00.000Z')).toEqual([
      TWO_SITE_SYSTEM,
      SHIP_SYSTEM,
    ]);
    expect(order(new Date(newest + 1000).toISOString())).toEqual([
      SHIP_SYSTEM,
      TWO_SITE_SYSTEM,
    ]);
  });

  it('puts favourites first, or shows them alone', () => {
    const found = systemOverviews({}, sites);
    const starred = toggleFavourite({ systems: [], only: false }, SHIP_SYSTEM);
    const ids = (only: boolean) =>
      favouritesFirst(found, { ...starred, only }).map((system) => system.id64);
    expect(ids(false)).toEqual([SHIP_SYSTEM, TWO_SITE_SYSTEM]);
    expect(ids(true)).toEqual([SHIP_SYSTEM]);
    expect(toggleFavourite(starred, SHIP_SYSTEM).systems).toEqual([]);
  });

  it('reads back the favourites it can, and no others', () => {
    const read = (value: unknown) =>
      planFavouritesCodec.decode(JSON.stringify(value));
    expect(
      read({ systems: [SHIP_SYSTEM, SHIP_SYSTEM, 'x', 7], only: true }),
    ).toEqual({ ok: true, value: { systems: [SHIP_SYSTEM], only: true } });
    expect(read({ only: true }).ok).toBe(false);
    expect(read([]).ok).toBe(false);
  });
});
