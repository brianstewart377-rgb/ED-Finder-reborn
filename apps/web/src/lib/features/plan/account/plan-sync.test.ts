// One plan, two browsers, and what the member finds afterwards. Every order
// of events at random is in plan-sync.random.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import type { PlanContent } from '$lib/api/client';
import { parseId64, type Id64 } from '$lib/domain/id64';
import { createPlanStores, type PlanStores } from '$lib/persistence/stores';
import { realModel } from '../__fixtures__/kept-plan';
import {
  abandonPlan,
  addSite,
  emptyPlan,
  findPlannerProject,
  plannerToRecord,
  recordToPlanner,
  setSlotCount,
  updateSite,
  type PlannerModel,
} from '../model';
import { FakeAccount, noAnswer, siteOf } from './fake-site';
import { copyOf, planOf, rawCopy } from './plan-content';
import { PlanSync } from './plan-sync';

const HERE = parseId64(realModel().system_id64);
const THERE = parseId64('10477373803');

let account: FakeAccount;
let away: Set<string>;
let asked: string[];

/** A browser the member is signed in on. */
class Browser {
  stores: PlanStores;
  sync: PlanSync;
  /** What goes wrong next with a save: the way there, or the way back. */
  lose: 'nothing' | 'request' | 'answer' = 'nothing';

  constructor(readonly name: string) {
    this.stores = createPlanStores(() => `${name}|A`);
    this.sync = new PlanSync(
      this.stores,
      siteOf(
        () => account,
        async (work, what) => {
          asked.push(`${name} ${what}`);
          if (away.has(name) || this.lose === 'request') throw noAnswer();
          const answer = work();
          if (this.lose === 'answer') throw noAnswer();
          return answer;
        },
      ),
    );
    for (const store of Object.values(this.stores)) store.latest();
  }

  model(system: Id64 = HERE): PlannerModel {
    const record = findPlannerProject(
      this.stores.projects.latest().state.projects,
      system,
    );
    return record ? recordToPlanner(record) : emptyPlan(system);
  }
  names(system: Id64 = HERE): string[] {
    return this.model(system).sites.map((site) => site.name);
  }
  change(
    action: (model: PlannerModel) => PlannerModel,
    system: Id64 = HERE,
  ): void {
    const collection = this.stores.projects.latest();
    const { projects } = collection.state;
    const record = plannerToRecord(
      action(this.model(system)),
      findPlannerProject(projects, system),
      { systemName: 'LP 634-1' },
    );
    this.stores.projects.set({
      ...collection,
      state: { projects: { ...projects, [record.id]: record } },
    });
  }
  add(name: string, system: Id64 = HERE): void {
    this.change(
      (model) =>
        addSite(model, {
          schema: 'cpe_site_v1',
          site_id: `step ${name}`,
          facility_id: 'coriolis_station',
          body_ref: null,
          slot_kind: 'orbital',
          status: 'planned',
          name,
        }),
      system,
    );
  }
  copies(): Record<string, string[]> {
    return Object.fromEntries(
      Object.values(this.stores.copies.latest().state.copies).flatMap((raw) => {
        const plan = copyOf(raw)?.plan;
        return plan
          ? [[plan.kept_as!.name, plan.sites.map((site) => site.name)]]
          : [];
      }),
    );
  }
  notices() {
    return this.stores.book.latest().notices.map(({ kind }) => kind);
  }
}

let pc: Browser;
let phone: Browser;

beforeEach(() => {
  localStorage.clear();
  account = new FakeAccount();
  away = new Set();
  asked = [];
  pc = new Browser('pc');
  phone = new Browser('phone');
});

/** Both browsers have the same plan of one build. */
async function together(): Promise<void> {
  pc.add('one');
  expect(await pc.sync.run(true)).toBeNull();
  expect(await phone.sync.run(true)).toBeNull();
  expect(phone.names()).toEqual(['one']);
}

describe('a plan on the account', () => {
  it('brings all of a real plan to another browser: builds, slot counts, layouts and links', async () => {
    pc.change(() => realModel());
    pc.change((model) =>
      updateSite(model, model.sites[0].site_id, {
        name: 'Café 🚀',
        layout: 'vulcan',
      }),
    );
    const [first] = pc.model().sites;
    expect(first.layout).toBe('vulcan');
    pc.stores.links.set({
      '3700000001': first.site_id,
      '1': 'of another plan',
    });
    expect(pc.sync.allSaved()).toBe(false);
    await pc.sync.run(true);
    expect(pc.sync.allSaved()).toBe(true);

    phone.stores.links.set({ '1': 'kept as it is' });
    await phone.sync.run(true);
    expect(phone.model()).toEqual(pc.model());
    expect(phone.stores.links.latest()).toEqual({
      '1': 'kept as it is',
      '3700000001': first.site_id,
    });
    expect(phone.sync.allSaved()).toBe(true);
  });

  it('saves every kind of change, one alone', async () => {
    await together();
    const step = pc.model().sites[0].site_id;
    for (const change of [
      () => pc.change((model) => setSlotCount(model, '1', 'orbital', 3)),
      () => pc.change((model) => setSlotCount(model, '1', 'orbital', null)),
      () =>
        pc.change((model) => updateSite(model, step, { layout: 'no_truss' })),
      () => pc.stores.links.set({ '3700000001': step }),
      () => pc.stores.links.set({}),
    ]) {
      change();
      expect(pc.sync.allSaved()).toBe(false);
      await pc.sync.run(false);
      await phone.sync.run(true);
      expect(phone.model()).toEqual(pc.model());
      expect(phone.stores.links.latest()).toEqual(pc.stores.links.latest());
    }
  });

  it('does not believe an answer that a newer one has overtaken', async () => {
    await together();
    phone.add('two');
    await phone.sync.run(false);
    // One tab asks; its answer is slow. Another tab is done meanwhile.
    let held = false;
    let arrive = () => {};
    const slow = new PlanSync(
      pc.stores,
      siteOf(
        () => account,
        async (work, what) => {
          const answer = work();
          if (what === 'read')
            await new Promise<void>((done) => {
              arrive = done;
              held = true;
            });
          return answer;
        },
      ),
    );
    const looking = slow.look();
    await vi.waitFor(() => expect(held).toBe(true));
    await pc.sync.run(true);
    pc.add('three');
    await pc.sync.run(false);
    arrive();
    await looking;
    expect(pc.names()).toEqual(['one', 'two', 'three']);
    expect(pc.sync.allSaved()).toBe(true);
    expect(pc.copies()).toEqual({});
  });

  it('asks only which versions there are when nothing has changed', async () => {
    await together();
    asked = [];
    await pc.sync.run(true);
    await phone.sync.run(true);
    expect(asked).toEqual(['pc list', 'phone list']);
  });

  it('keeps both when a plan was changed in two places, and the one in hand stays', async () => {
    await together();
    pc.add('from the pc');
    phone.add('from the phone');
    await pc.sync.run(false);
    await phone.sync.run(false);

    expect(phone.names()).toEqual(['one', 'from the phone']);
    const [[name, copy]] = Object.entries(phone.copies());
    expect(name).toMatch(/^From another device, 22 Dec, \d\d:\d\d$/u);
    expect(copy).toEqual(['one', 'from the pc']);
    expect(phone.stores.book.latest().notices).toMatchObject([
      { kind: 'both', system: HERE, name: 'LP 634-1', copy: name },
    ]);
    // The PC sees the same two when it looks again, and makes no more.
    await pc.sync.run(true);
    expect(pc.names()).toEqual(phone.names());
    expect(pc.copies()).toEqual(phone.copies());
    expect(pc.notices()).toEqual([]);
  });

  it('is not changed in two places when both made the same change', async () => {
    await together();
    pc.add('two');
    phone.add('two');
    await pc.sync.run(false);
    await phone.sync.run(false);
    expect(phone.copies()).toEqual({});
    expect(phone.sync.allSaved()).toBe(true);
  });

  it('stays abandoned when a browser that was away still changes it', async () => {
    await together();
    phone.add('typed on the train');
    pc.change(abandonPlan);
    await pc.sync.run(false);
    await phone.sync.run(true);
    expect(phone.names()).toEqual([]);
    expect(Object.values(phone.copies())).toEqual([
      ['one', 'typed on the train'],
    ]);
    expect(phone.notices()).toEqual(['emptied']);
    await pc.sync.run(true);
    expect(pc.names()).toEqual([]);
    expect(pc.copies()).toEqual(phone.copies());
  });

  it('is abandoned here although it was changed elsewhere, and that is kept too', async () => {
    await together();
    phone.add('two');
    await phone.sync.run(false);
    pc.change(abandonPlan);
    await pc.sync.run(true);
    expect(pc.names()).toEqual([]);
    expect(Object.values(pc.copies())).toEqual([['one', 'two']]);
  });

  it('knows its own save again when the answer never came', async () => {
    await together();
    pc.add('two');
    pc.lose = 'answer';
    expect(await pc.sync.run(false)).toMatchObject({ next: 'again' });
    expect(pc.sync.allSaved()).toBe(false);
    pc.add('three');
    pc.lose = 'nothing';
    await pc.sync.run(true);
    expect(pc.copies()).toEqual({});
    await phone.sync.run(true);
    expect(phone.names()).toEqual(['one', 'two', 'three']);
  });

  it('keeps what Undo brought back while the answer to the change was lost', async () => {
    await together();
    const before = pc.model();
    pc.change(abandonPlan);
    pc.lose = 'answer';
    await pc.sync.run(false);
    pc.change(() => before);
    expect(pc.sync.allSaved()).toBe(false);
    pc.lose = 'nothing';
    await pc.sync.run(true);
    expect(pc.names()).toEqual(['one']);
    await phone.sync.run(true);
    expect(phone.names()).toEqual(['one']);
  });

  it('goes on without the site, and catches up', async () => {
    await together();
    away.add('pc');
    pc.add('two');
    expect(await pc.sync.run(false)).toMatchObject({ next: 'again' });
    pc.add('three');
    away.clear();
    expect(await pc.sync.run(true)).toBeNull();
    await phone.sync.run(true);
    expect(phone.names()).toEqual(['one', 'two', 'three']);
  });

  it('saves what the account has lost, when a backup was brought back', async () => {
    await together();
    pc.add('elsewhere', THERE);
    const backup = new Map(
      [...account.rows].map(([key, row]) => [key, { ...row }]),
    );
    pc.add('two');
    await pc.sync.run(false);
    account.rows = backup;
    await pc.sync.run(true);
    expect(account.plan({ system: HERE, copy: null })?.sites).toHaveLength(2);
    expect(account.plan({ system: THERE, copy: null })?.sites).toHaveLength(1);
    expect(pc.copies()).toEqual({});
  });

  it('takes nothing that is missing for a deletion', async () => {
    await together();
    pc.stores.copies.set({
      version: 1,
      state: {
        copies: { [crypto.randomUUID()]: theCopy('v3') },
        opened: {},
      },
    });
    await pc.sync.run(false);
    // Something emptied the plans of this browser, but not the book.
    pc.stores.projects.clear();
    pc.stores.copies.clear();
    await pc.sync.run(true);
    expect(pc.names()).toEqual(['one']);
    expect(Object.keys(pc.copies())).toEqual(['v3']);
  });

  it('says nothing of a plan begun afresh after the old one had gone', async () => {
    await together();
    pc.stores.projects.clear();
    pc.add('begun again');
    await pc.sync.run(false);
    expect(pc.names()).toEqual(['begun again']);
    expect(Object.values(pc.copies())).toEqual([['one']]);
  });

  it('goes on with the others when the site will not take one', async () => {
    pc.add('one');
    pc.add('one', THERE);
    const save = account.save.bind(account);
    vi.spyOn(account, 'save').mockImplementation((ref, ...rest) => {
      if (ref.system === HERE)
        throw new ApiError(413, '', { detail: 'This plan is too large.' });
      return save(ref, ...rest);
    });
    expect(await pc.sync.run(false)).toEqual({
      words: 'This plan is too large.',
      next: 'nothing',
    });
    expect(account.plan({ system: THERE, copy: null })).not.toBeNull();
    // Not sent again and again; only once it has changed.
    asked = [];
    await pc.sync.run(false);
    expect(asked).toEqual([]);
    pc.add('two');
    await pc.sync.run(false);
    expect(asked).toEqual(['pc save']);
  });

  it('does nothing more once the page has turned to somebody else', async () => {
    await together();
    phone.add('two');
    await phone.sync.run(false);
    const looking = pc.sync.run(true);
    pc.sync.stop();
    expect(await looking).toBeNull();
    expect(pc.names()).toEqual(['one']);
  });

  it('writes nothing and says why when this browser is full', async () => {
    await together();
    pc.add('from the pc');
    phone.add('from the phone');
    await pc.sync.run(false);
    const setItem = Storage.prototype.setItem;
    const full = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, key, value) {
        if (key.includes('plan-copies'))
          throw new DOMException('full', 'QuotaExceededError');
        setItem.call(this, key, value);
      });
    expect(await phone.sync.run(true)).toMatchObject({ next: 'nothing' });
    expect(phone.names()).toEqual(['one', 'from the phone']);
    expect(account.plan({ system: HERE, copy: null })?.sites[1].name).toBe(
      'from the pc',
    );
    full.mockRestore();
    await phone.sync.run(true);
    expect(Object.values(phone.copies())).toEqual([['one', 'from the pc']]);
  });

  it('tells the account nothing of a change that this browser could not keep', async () => {
    await together();
    const setItem = Storage.prototype.setItem;
    const full = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, key, value) {
        if (key.includes('colony_projects'))
          throw new DOMException('full', 'QuotaExceededError');
        setItem.call(this, key, value);
      });
    pc.add('two');
    expect(pc.names()).toEqual(['one', 'two']);
    asked = [];
    expect(await pc.sync.run(true)).toMatchObject({
      words: expect.stringContaining('storage is full'),
    });
    expect(asked).toEqual([]);
    // Room again: it is kept, and then sent.
    full.mockRestore();
    await pc.sync.run(true);
    await phone.sync.run(true);
    expect(phone.names()).toEqual(['one', 'two']);
  });

  it('is not started by slot counts nobody entered', async () => {
    pc.change((model) => model);
    expect(pc.sync.allSaved()).toBe(true);
    pc.change((model) => setSlotCount(model, '1', 'orbital', 3));
    expect(pc.sync.allSaved()).toBe(false);
  });

  it('leaves the older items of a plan in the browser they are in', async () => {
    pc.add('one');
    const collection = pc.stores.projects.latest();
    const [record] = Object.values(collection.state.projects);
    const older = { schema: 'v2', name: 'From the site before' };
    pc.stores.projects.set({
      ...collection,
      state: {
        projects: {
          [record.id]: {
            ...record,
            build_plan_placements: [older, ...record.build_plan_placements],
          },
        },
      },
    });
    await pc.sync.run(true);
    expect(JSON.stringify(account.written)).not.toContain('site before');
    await phone.sync.run(true);
    phone.add('two');
    await phone.sync.run(false);
    await pc.sync.run(true);
    const [now] = Object.values(pc.stores.projects.latest().state.projects);
    expect(now.build_plan_placements[0]).toEqual(older);
    expect(pc.names()).toEqual(['one', 'two']);
  });
});

const theCopy = (name: string) => {
  const plan: PlanContent = planOf(
    plannerToRecord(pc.model()),
    pc.stores.links.latest(),
  )!;
  return rawCopy(HERE, {
    ...plan,
    kept_as: { name, saved_at: '2026-12-22T12:00:00.000Z' },
  });
};
function putCopies(browser: Browser, copies: Record<string, unknown>): void {
  const collection = browser.stores.copies.latest();
  browser.stores.copies.set({
    ...collection,
    state: { ...collection.state, copies },
  });
}

describe('named copies on the account', () => {
  const ID = '5f0c1f0e-6d4b-4a52-9c0e-0d4d2f0a7b11';
  beforeEach(async () => {
    await together();
    putCopies(pc, { [ID]: theCopy('v3') });
    await pc.sync.run(false);
    await phone.sync.run(true);
  });
  const remove = (browser: Browser) => {
    const collection = browser.stores.copies.latest();
    browser.stores.copies.set({
      ...collection,
      state: { ...collection.state, copies: {}, gone: { [ID]: HERE } },
    });
  };

  it('are there on the other device, and so is a new name', async () => {
    expect(phone.copies()).toEqual({ v3: ['one'] });
    putCopies(phone, { [ID]: theCopy('v4') });
    await phone.sync.run(false);
    await pc.sync.run(true);
    expect(pc.copies()).toEqual({ v4: ['one'] });
  });

  it('are deleted everywhere, also where the copy was renamed meanwhile', async () => {
    putCopies(phone, { [ID]: theCopy('renamed on the train') });
    remove(pc);
    await pc.sync.run(false);
    await phone.sync.run(true);
    await pc.sync.run(true);
    expect([pc.copies(), phone.copies()]).toEqual([{}, {}]);
    expect(pc.sync.allSaved()).toBe(true);
  });

  it('are deleted once the site can be reached again, and do not come back before', async () => {
    remove(pc);
    away.add('pc');
    await pc.sync.run(true);
    expect(pc.sync.allSaved()).toBe(false);
    away.clear();
    await pc.sync.run(true);
    expect(pc.copies()).toEqual({});
    await phone.sync.run(true);
    expect(phone.copies()).toEqual({});
  });

  it('do not come back by a save that was still on its way', async () => {
    const late = '0e2f3a44-0000-4000-8000-000000000001';
    putCopies(pc, { [late]: theCopy('late') });
    pc.lose = 'answer';
    await pc.sync.run(false);
    pc.lose = 'nothing';
    await phone.sync.run(true);
    phone.stores.copies.set({
      version: 1,
      state: { copies: {}, opened: {}, gone: { [late]: HERE } },
    });
    await phone.sync.run(false);
    await pc.sync.run(false);
    expect(Object.keys(pc.copies())).not.toContain('late');
  });

  it('that cannot be read are left alone and never sent', async () => {
    const damaged = {
      system_id64: HERE,
      name: 'broken',
      saved_at: '2026-12-22T12:00:00.000Z',
      plan: { schema: 'cpe_plan_export_v1', sites: [{ site_id: 1 }] },
    };
    putCopies(pc, {
      ...pc.stores.copies.latest().state.copies,
      damaged,
    });
    expect(pc.sync.allSaved()).toBe(true);
    await pc.sync.run(true);
    expect(pc.stores.copies.latest().state.copies.damaged).toEqual(damaged);
  });
});

describe('stars on the account', () => {
  const stars = (browser: Browser, ...systems: Id64[]) =>
    browser.stores.favourites.set({
      ...browser.stores.favourites.latest(),
      systems,
    });

  it('are put together, and one taken off is off everywhere', async () => {
    stars(pc, HERE);
    stars(phone, THERE);
    await pc.sync.run(true);
    await phone.sync.run(true);
    await pc.sync.run(true);
    expect([...pc.stores.favourites.latest().systems].sort()).toEqual(
      [HERE, THERE].sort(),
    );
    stars(pc, THERE);
    await pc.sync.run(false);
    await phone.sync.run(true);
    expect(phone.stores.favourites.latest().systems).toEqual([THERE]);
  });

  it('are not all taken off because this browser has forgotten them', async () => {
    stars(pc, HERE);
    await pc.sync.run(true);
    pc.stores.favourites.clear();
    await pc.sync.run(true);
    expect(pc.stores.favourites.latest().systems).toEqual([HERE]);
    expect(account.stars.size).toBe(1);
  });

  it('leave "Favourites only" to each browser', async () => {
    pc.stores.favourites.set({ systems: [HERE], only: true });
    await pc.sync.run(true);
    await phone.sync.run(true);
    expect(phone.stores.favourites.latest().only).toBe(false);
    expect(pc.stores.favourites.latest().only).toBe(true);
  });
});
