// Named copies of a plan, on the real fifty-site plan of a real system and on
// a second real system (each fixture's `source` says how it was made).
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import { planCopies } from '$lib/persistence/stores';
import lpBodies from '../../../../cypress/fixtures/journeys/lp-634-1/plan-bodies.json';
import real from './__fixtures__/plan-propose-real.json';
import {
  FULL,
  MAX_COPIES,
  deleteCopy,
  keepOpened,
  nameProblem,
  openedNow,
  planToOpen,
  readCopies,
  renameCopy,
  saveCopy,
  suggestedName,
} from './copies';
import { planKey } from './history';
import { FACILITY_LAYOUTS } from './layouts';
import {
  removeSite,
  updateSite,
  type PlannerModel,
  type PlannerSite,
} from './model';

const SYSTEM = real.bodies.system_id64;
const OTHER = lpBodies.system_id64;
const KEY = PERSISTENCE_KEYS.planCopies;
const model: PlannerModel = {
  system_id64: SYSTEM,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};
const here = (system = SYSTEM) => readCopies(planCopies.read().value, system);
const byName = (name: string) =>
  here().copies.find((copy) => copy.name === name)!;

beforeEach(() => {
  localStorage.clear();
  planCopies.hydrate();
});
afterEach(() => vi.restoreAllMocks());

describe('named copies of a plan', () => {
  it('keeps the whole plan: every build, its layout, and the slot counts', () => {
    const at = model.sites.findIndex((site) =>
      FACILITY_LAYOUTS.has(site.facility_id),
    );
    const site = model.sites[at];
    const layout = FACILITY_LAYOUTS.get(site.facility_id)![0];
    const plan = updateSite(model, site.site_id, { layout });
    expect(saveCopy('  v3 ', plan, '2026-12-22T10:00:00.000Z')).toBe('');
    // Read again from what the browser holds.
    planCopies.hydrate();
    const [copy] = here().copies;
    expect(copy).toMatchObject({
      name: 'v3',
      saved_at: '2026-12-22T10:00:00.000Z',
    });
    expect(copy.plan).toEqual(plan);
    expect(copy.plan.sites[at].layout).toBe(layout);
  });

  it('lists each system’s own copies, the newest first, and names the next one', () => {
    expect(suggestedName(here().copies)).toBe('Copy 1');
    saveCopy('Copy 1', model, '2026-12-20T10:00:00.000Z');
    saveCopy('v3', model, '2026-12-22T10:00:00.000Z');
    saveCopy('Copy 1', { system_id64: OTHER, sites: [], slots: {} });
    expect(here().copies.map((copy) => copy.name)).toEqual(['v3', 'Copy 1']);
    expect(here(OTHER).copies.map((copy) => copy.name)).toEqual(['Copy 1']);
    expect(suggestedName(here().copies)).toBe('Copy 2');
  });

  it('asks for a name of 1 to 64 characters that no other copy here has', () => {
    saveCopy('v3', model);
    expect(nameProblem('   ', [])).toBe('Give the copy a name.');
    expect(nameProblem('x'.repeat(64), [])).toBe('');
    expect(nameProblem('x'.repeat(65), [])).toContain('at most 64');
    expect(saveCopy('V3 ', model)).toContain('already a copy called “V3”');
    expect(here().copies).toHaveLength(1);
  });

  it(`keeps at most ${MAX_COPIES} for a system, and says so when full`, () => {
    for (let n = 1; n <= MAX_COPIES; n++)
      expect(saveCopy(`Copy ${n}`, model)).toBe('');
    expect(saveCopy('One more', model)).toBe(FULL);
    expect(here().copies).toHaveLength(MAX_COPIES);
    expect(saveCopy('v1', { system_id64: OTHER, sites: [], slots: {} })).toBe(
      '',
    );
    deleteCopy(byName('Copy 4').id);
    expect(saveCopy('One more', model)).toBe('');
  });

  it('renames a copy without touching its plan, and deletes only the one asked for', () => {
    saveCopy('v3', model);
    saveCopy('v4', removeSite(model, model.sites.at(-1)!.site_id));
    const { id } = byName('v3');
    keepOpened(SYSTEM, id);
    expect(renameCopy(SYSTEM, id, 'v4')).toContain('already a copy');
    expect(renameCopy(SYSTEM, id, 'V3')).toBe('');
    expect(byName('V3')).toMatchObject({ id, plan: model });
    expect(deleteCopy(id)).toBe('');
    expect(here().copies.map((copy) => copy.name)).toEqual(['v4']);
    expect(openedNow(SYSTEM)).toBeNull();
  });

  it('leaves out a damaged copy, counts it, and never loses it or the others', () => {
    saveCopy('v3', model);
    const held = JSON.parse(localStorage.getItem(KEY)!);
    const good = Object.values(held.state.copies)[0] as {
      plan: { sites: object[] };
    };
    held.state.copies.site = {
      ...good,
      plan: { ...good.plan, sites: [{ ...good.plan.sites[0], status: '?' }] },
    };
    held.state.copies.time = { ...good, saved_at: 'yesterday' };
    held.state.copies.nothing = null;
    held.state.copies.elsewhere = { ...good, system_id64: OTHER, name: 7 };
    localStorage.setItem(KEY, JSON.stringify(held));
    planCopies.hydrate();
    expect(here().copies.map((copy) => copy.name)).toEqual(['v3']);
    expect(here().unreadable).toBe(3);
    saveCopy('v4', model);
    expect(
      Object.keys(JSON.parse(localStorage.getItem(KEY)!).state.copies),
    ).toEqual(expect.arrayContaining(['site', 'time', 'nothing', 'elsewhere']));
  });

  it('reads nothing from a store that is not copies at all, without failing', () => {
    for (const raw of ['{broken', '[]', '{"state":{"copies":3},"version":1}']) {
      localStorage.setItem(KEY, raw);
      planCopies.hydrate();
      expect(get(planCopies).diagnostic).not.toBeNull();
      expect(here()).toEqual({ copies: [], unreadable: 0 });
    }
  });

  it('says so when the browser is full, and goes on listing what is really kept', () => {
    saveCopy('v3', model);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(saveCopy('v4', model)).toContain('its storage may be full');
    const listed = readCopies(get(planCopies).value, SYSTEM).copies;
    expect(listed.map((copy) => copy.name)).toEqual(['v3']);
  });

  it('leaves copies saved by a newer version alone', () => {
    const raw = '{"state":{"copies":{}},"version":2}';
    localStorage.setItem(KEY, raw);
    planCopies.hydrate();
    expect(saveCopy('v3', model)).toContain('newer version');
    expect(localStorage.getItem(KEY)).toBe(raw);
  });

  it('keeps a finished Primary Port finished, and refuses a copy with another', () => {
    // The real plan's Primary Port is finished; the copy is from before.
    const [port, ...rest] = model.sites;
    expect(port.status).toBe('complete');
    saveCopy('early', {
      ...model,
      sites: [{ ...port, status: 'planned' }, ...rest],
    });
    expect(planKey(planToOpen(model, byName('early')))).toBe(planKey(model));
    saveCopy('other port', { ...model, sites: rest });
    expect(() => planToOpen(model, byName('other port'))).toThrow(
      '“other port” cannot be opened',
    );
  });
});
