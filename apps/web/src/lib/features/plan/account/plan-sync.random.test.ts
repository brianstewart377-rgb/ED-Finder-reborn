// Two members, two browsers (one with two tabs), and everything that can
// happen to a plan, in any order: changes, undo, copies, abandoning, links,
// stars, no network, answers that are lost, pages closed half way, a browser
// with no room, signing out, somebody else signing in, and plans made while
// signed out and brought over. Afterwards the network is back and every
// browser is opened once more, and then:
//
//   - every version of a plan that the member did not change further
//     themselves is on their account, as the plan or as a named copy;
//   - an abandoned plan has not come back;
//   - both browsers show just what the account has;
//   - and nobody has anything of anybody else's.
//
// What happens is made up from a number, so that a failure can be repeated:
// put the number it names in ONLY.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import type { PlanContent } from '$lib/api/client';
import { parseId64, type Id64 } from '$lib/domain/id64';
import { createPlanStores, type PlanStores } from '$lib/persistence/stores';
import {
  abandonPlan,
  addSite,
  emptyPlan,
  findPlannerProject,
  plannerToRecord,
  recordToPlanner,
  setSlotCount,
  type PlannerModel,
} from '../model';
import { FakeAccount, noAnswer, siteOf } from './fake-site';
import { bringOver, holdsMore, looseIn } from './plan-bring';
import { copyOf, planMark, planOf, rawCopy, refKey } from './plan-content';
import { PlanSync } from './plan-sync';

const ONLY: number | null = null;
const RUNS = 400;
const STEPS = 90;
const SYSTEMS = ['10477373803', '7780836610810'].map((id) => parseId64(id));

/** mulberry32 */
function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Member = 'A' | 'B';
/** What became of a version: the browsers in which the member has changed it
 * further (not the ones where Undo brought it back), or that they deleted a
 * copy of it. With neither it is still wanted. */
interface Fate {
  changedIn: Set<string>;
  deleted: boolean;
}
const isWanted = (fate: Fate) => !fate.deleted && fate.changedIn.size === 0;

interface Tab {
  browser: Browser;
  /** Whose plans the tab has; null for nobody's. */
  whose: Member | null;
  stores: PlanStores;
  engine: PlanSync | null;
  /** For Undo: the plans before, by system, and the one it left. */
  past: Map<string, { model: PlannerModel; links: Record<string, string> }[]>;
  left: Map<string, string>;
}
interface Browser {
  name: string;
  signedIn: Member | null;
  online: boolean;
  tabs: Tab[];
}

class World {
  roll: () => number;
  accounts = { A: new FakeAccount(), B: new FakeAccount() };
  browsers: Browser[] = [];
  /** Requests on their way: first the site does the work, then answers. */
  road: { go: () => void }[] = [];
  fates: Record<string, Map<string, Fate>> = {};
  /** The last thing done to each member's plan of a system. */
  last = new Map<string, { abandoned: boolean }>();
  made = 0;
  log: string[] = [];
  noRoom: string | null = null;

  constructor(seed: number) {
    this.roll = dice(seed);
    for (const [name, tabs] of [
      ['one', 2],
      ['two', 1],
    ] as const) {
      const browser: Browser = {
        name,
        signedIn: this.chance(0.5) ? 'A' : null,
        online: true,
        tabs: [],
      };
      for (let at = 0; at < tabs; at += 1)
        browser.tabs.push(this.open(browser, browser.signedIn));
      this.browsers.push(browser);
    }
  }

  chance(share: number): boolean {
    return this.roll() < share;
  }
  pick<T>(from: readonly T[]): T {
    return from[Math.floor(this.roll() * from.length)];
  }

  storesOf(browser: Browser, whose: Member | null): PlanStores {
    return createPlanStores(() => `${browser.name}|${whose ?? 'nobody'}`);
  }

  open(browser: Browser, whose: Member | null): Tab {
    const stores = this.storesOf(browser, whose);
    for (const store of Object.values(stores)) store.latest();
    const tab: Tab = {
      browser,
      whose,
      stores,
      engine: null,
      past: new Map(),
      left: new Map(),
    };
    if (whose) this.start(tab, whose);
    return tab;
  }

  start(tab: Tab, whose: Member): void {
    const { browser } = tab;
    tab.engine = new PlanSync(
      tab.stores,
      siteOf(
        () => this.accounts[whose],
        (work) =>
          new Promise((done, fail) => {
            const lost = !browser.online || this.chance(0.08);
            const answerLost = this.chance(0.12);
            // The site looks at who is asking when the request arrives.
            this.road.push({
              go: () => {
                if (lost) return fail(noAnswer());
                if (browser.signedIn !== whose)
                  return fail(
                    new ApiError(browser.signedIn ? 403 : 401, '', ''),
                  );
                let answer: ReturnType<typeof work>;
                try {
                  answer = work();
                } catch (error) {
                  return fail(error as Error);
                }
                this.road.push({
                  go: () => (answerLost ? fail(noAnswer()) : done(answer)),
                });
              },
            });
          }),
      ),
    );
  }

  /** Whose versions these are: a member's, or nobody's in one browser. */
  owner(tab: Tab): string {
    return tab.whose ?? `nobody in ${tab.browser.name}`;
  }
  fate(owner: string, mark: string): Fate {
    const fates = (this.fates[owner] ??= new Map());
    const fate = fates.get(mark) ?? { changedIn: new Set(), deleted: false };
    fates.set(mark, fate);
    return fate;
  }

  /** What the pages do as they change something: they write what they show. */
  freshen(tab: Tab): void {
    for (const store of Object.values(tab.stores)) store.latest();
  }

  now(tab: Tab, system: Id64): { model: PlannerModel; plan: PlanContent } {
    const record = findPlannerProject(
      tab.stores.projects.latest().state.projects,
      system,
    );
    return {
      model: record ? recordToPlanner(record) : emptyPlan(system),
      plan: (record && planOf(record, tab.stores.links.latest())) ?? {
        sites: [],
        slots: {},
        links: {},
      },
    };
  }

  /** `links`: the ones of this plan, when they change too. */
  write(tab: Tab, model: PlannerModel, links?: Record<string, string>): void {
    const system = parseId64(model.system_id64);
    const before = this.now(tab, system).plan;
    const collection = tab.stores.projects.latest();
    const existing = findPlannerProject(collection.state.projects, system);
    const record = plannerToRecord(model, existing, {
      systemName: `System ${system}`,
    });
    tab.stores.projects.set({
      ...collection,
      state: {
        ...collection.state,
        projects: { ...collection.state.projects, [record.id]: record },
      },
    });
    if (links) {
      const own = new Set(
        [...before.sites, ...model.sites].map((site) => site.site_id),
      );
      tab.stores.links.set({
        ...Object.fromEntries(
          Object.entries(tab.stores.links.latest()).filter(
            ([, step]) => !own.has(step),
          ),
        ),
        ...links,
      });
    }
    const after = this.now(tab, system).plan;
    tab.left.set(system, planMark(after));
    if (planMark(before) !== planMark(after)) {
      const owner = this.owner(tab);
      this.fate(owner, planMark(before)).changedIn.add(tab.browser.name);
      this.fate(owner, planMark(after)).changedIn.delete(tab.browser.name);
    }
    this.last.set(`${this.owner(tab)}/${system}`, { abandoned: false });
  }

  /** The member changes something, on the page they are looking at. */
  change(tab: Tab): string {
    this.freshen(tab);
    const system = this.pick(SYSTEMS);
    const { model, plan: shown } = this.now(tab, system);
    const { links } = shown;
    // As on the page: a plan that came from elsewhere has no way back.
    const past =
      tab.left.get(system) === planMark(shown)
        ? (tab.past.get(system) ?? [])
        : [];
    tab.past.set(system, past);
    const id = `${this.owner(tab)}#${(this.made += 1)}`;
    const copies = Object.entries(
      tab.stores.copies.latest().state.copies,
    ).flatMap(([copy, raw]) => {
      const found = copyOf(raw);
      return found?.system === system ? [{ copy, plan: found.plan }] : [];
    });
    const what = this.roll();
    if (what < 0.45) {
      past.push({ model, links });
      this.write(
        tab,
        addSite(model, {
          schema: 'cpe_site_v1',
          site_id: id,
          facility_id: 'coriolis_station',
          body_ref: null,
          slot_kind: 'orbital',
          status: 'planned',
          name: id,
        }),
      );
      return `adds ${id}`;
    }
    if (what < 0.52) {
      past.push({ model, links });
      this.write(
        tab,
        setSlotCount(model, `body ${id}`, 'orbital', this.made % 60),
      );
      return `counts slots ${id}`;
    }
    if (what < 0.6 && model.sites.length) {
      past.push({ model, links });
      const step = this.pick(model.sites).site_id;
      this.write(tab, model, { ...links, [String(3e9 + this.made)]: step });
      return `links a site to ${step}`;
    }
    if (what < 0.68 && model.sites.length) {
      past.push({ model, links });
      this.write(tab, abandonPlan(model));
      this.last.set(`${this.owner(tab)}/${system}`, {
        abandoned: this.everyoneKnows(tab, system),
      });
      return 'abandons the plan';
    }
    if (what < 0.78 && past.length) {
      const back = past.pop()!;
      this.write(tab, back.model, back.links);
      return 'presses Undo';
    }
    const collection = tab.stores.copies.latest();
    if (what < 0.88 && model.sites.length) {
      const { plan } = this.now(tab, system);
      tab.stores.copies.set({
        ...collection,
        state: {
          ...collection.state,
          copies: {
            ...collection.state.copies,
            [crypto.randomUUID()]: rawCopy(system, {
              ...plan,
              kept_as: { name: id, saved_at: new Date().toISOString() },
            }),
          },
        },
      });
      return `keeps a copy ${id}`;
    }
    if (!copies.length) return 'does nothing';
    const { copy, plan } = this.pick(copies);
    if (what < 0.92) {
      past.push({ model, links });
      this.write(
        tab,
        {
          system_id64: system,
          sites: (rawCopy(system, plan).plan as PlannerModel).sites,
          slots: plan.slots,
        },
        plan.links,
      );
      return `opens the copy ${plan.kept_as!.name}`;
    }
    if (what < 0.96) {
      const raw = collection.state.copies[copy] as Record<string, unknown>;
      tab.stores.copies.set({
        ...collection,
        state: {
          ...collection.state,
          copies: { ...collection.state.copies, [copy]: { ...raw, name: id } },
        },
      });
      return `renames a copy to ${id}`;
    }
    const others = { ...collection.state.copies };
    delete others[copy];
    tab.stores.copies.set({
      ...collection,
      state: {
        ...collection.state,
        copies: others,
        ...(tab.whose
          ? { gone: { ...collection.state.gone, [copy]: system } }
          : {}),
      },
    });
    this.fate(this.owner(tab), planMark(plan)).deleted = true;
    return `deletes the copy ${plan.kept_as!.name}`;
  }

  /** Every browser that has a plan for the system has had the account's:
   * then an abandoned plan is known as one everywhere. */
  everyoneKnows(tab: Tab, system: Id64): boolean {
    if (!tab.whose) return false;
    return this.browsers.every((browser) => {
      const stores = this.storesOf(browser, tab.whose);
      const known = stores.book.latest().known[refKey({ system, copy: null })];
      const record = findPlannerProject(
        stores.projects.latest().state.projects,
        system,
      );
      // With a save on its way the member may have begun a new plan there.
      return record
        ? !!known?.builds && !known.sent.length
        : browser !== tab.browser;
    });
  }

  star(tab: Tab): string {
    const favourites = tab.stores.favourites.latest();
    const system = this.pick(SYSTEMS);
    const on = !favourites.systems.includes(system);
    tab.stores.favourites.set({
      ...favourites,
      systems: on
        ? [...favourites.systems, system]
        : favourites.systems.filter((id) => id !== system),
    });
    return `${on ? 'stars' : 'takes the star off'} ${system}`;
  }

  /** The tab turns to somebody else's plans, or nobody's. */
  turn(tab: Tab, whose: Member | null): void {
    if (tab.whose === whose) return;
    tab.engine?.stop();
    this.freshen(tab);
    if (tab.engine?.allSaved() && !holdsMore(tab.stores))
      for (const store of Object.values(tab.stores)) store.clear();
    const at = tab.browser.tabs.indexOf(tab);
    tab.browser.tabs[at] = this.open(tab.browser, whose);
  }

  bring(tab: Tab): string {
    const { whose, browser } = tab;
    if (!whose) return 'is nobody';
    const from = this.storesOf(browser, null);
    if (!looseIn(from, []).keys.length) return 'has nothing to bring';
    const brought = bringOver(from, tab.stores);
    if (!brought) return 'has no room to bring anything';
    const loose = (this.fates[`nobody in ${browser.name}`] ??= new Map());
    // What was not changed further there is the member's now.
    for (const [mark, fate] of loose)
      if (isWanted(fate)) this.fate(whose, mark);
    loose.clear();
    for (const system of SYSTEMS)
      this.last.set(`${whose}/${system}`, { abandoned: false });
    return `brings ${JSON.stringify(brought)}`;
  }

  async settle(): Promise<void> {
    for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
  }

  async step(): Promise<void> {
    const browser = this.pick(this.browsers);
    const at = Math.floor(this.roll() * browser.tabs.length);
    const tab = browser.tabs[at];
    const what = this.roll();
    let said: string;
    if (what < 0.3 && !this.noRoom) said = this.change(tab);
    else if (what < 0.34 && !this.noRoom) said = this.star(tab);
    else if (what < 0.44) {
      void tab.engine?.run(true);
      said = 'looks and saves';
    } else if (what < 0.52) {
      void tab.engine?.run(false);
      said = 'saves';
    } else if (what < 0.55) {
      tab.engine?.leaving();
      said = 'is left';
    } else if (what < 0.86) {
      if (!this.road.length) return;
      this.road.splice(Math.floor(this.roll() * this.road.length), 1)[0].go();
      said = '(something arrives)';
    } else if (what < 0.89) {
      browser.online = !browser.online;
      said = browser.online ? 'is online' : 'is offline';
    } else if (what < 0.92) {
      tab.engine?.stop();
      browser.tabs[at] = this.open(browser, tab.whose);
      said = 'is closed and opened again';
    } else if (what < 0.95) {
      browser.signedIn = this.pick(['A', 'A', 'B', null] as const);
      this.turn(tab, browser.signedIn);
      said = `is signed in as ${browser.signedIn}`;
    } else if (what < 0.97) {
      this.turn(tab, browser.signedIn);
      said = 'notices who is signed in';
    } else if (what < 0.985) said = this.noRoom ? '' : this.bring(tab);
    else {
      this.noRoom = this.noRoom ? null : browser.name;
      said = this.noRoom ? 'has no room' : 'has room again';
    }
    this.log.push(`${browser.name}.${at} (${tab.whose}) ${said}`);
    await this.settle();
  }

  async arrive(): Promise<void> {
    while (this.road.length) {
      this.road.shift()!.go();
      await this.settle();
    }
  }

  /** The network is back, and the member opens each browser once more. */
  async end(whose: Member): Promise<void> {
    this.noRoom = null;
    await this.arrive();
    this.chance = () => false;
    for (let round = 0; round < 3; round += 1)
      for (const browser of this.browsers) {
        browser.online = true;
        browser.signedIn = whose;
        for (const tab of [...browser.tabs]) this.turn(tab, whose);
        for (const tab of browser.tabs) {
          let trouble: unknown = 'not done';
          void tab.engine!.run(true).then((said) => (trouble = said));
          for (let turn = 0; turn < 500 && trouble === 'not done'; turn += 1) {
            await this.arrive();
            await this.settle();
          }
          expect(trouble).toBeNull();
        }
      }
  }
}

function lookAt(world: World, whose: Member): void {
  const account = world.accounts[whose];
  const kept = new Set<string>();
  for (const { ref } of account.rows.values()) {
    const plan = account.plan(ref);
    if (plan) kept.add(planMark(plan));
  }
  // Nothing is lost.
  for (const [mark, fate] of world.fates[whose] ?? [])
    if (isWanted(fate) && mark !== NOTHING)
      expect(kept.has(mark), `${whose} still has ${mark}`).toBe(true);
  // Every browser shows what the account has.
  for (const browser of world.browsers) {
    const stores = world.storesOf(browser, whose);
    const site = siteOf(() => account);
    const engine = new PlanSync(stores, site);
    for (const store of Object.values(stores)) store.latest();
    expect(engine.toSave()).toEqual([]);
    const here = [
      ...Object.values(stores.projects.latest().state.projects).flatMap(
        (record) => {
          const plan = planOf(record, stores.links.latest());
          // Nothing at all is not kept, and need not be there.
          return plan && planMark(plan) !== NOTHING
            ? [`${record.system_id64}/ ${planMark(plan)}`]
            : [];
        },
      ),
      ...Object.entries(stores.copies.latest().state.copies).map(
        ([copy, raw]) => {
          const found = copyOf(raw)!;
          return `${found.system}/${copy} ${planMark(found.plan)} ${found.plan.kept_as!.name}`;
        },
      ),
    ].sort();
    const there = [...account.rows.values()]
      .flatMap(({ ref }) => {
        const plan = account.plan(ref);
        return plan && (ref.copy || planMark(plan) !== NOTHING)
          ? [
              `${refKey(ref)} ${planMark(plan)}${plan.kept_as ? ` ${plan.kept_as.name}` : ''}`,
            ]
          : [];
      })
      .sort();
    expect(here).toEqual(there);
    expect([...stores.favourites.latest().systems].sort()).toEqual(
      [...account.stars].sort(),
    );
    expect(stores.copies.latest().state.gone ?? {}).toEqual({});
  }
  // An abandoned plan has not come back.
  for (const system of SYSTEMS)
    if (world.last.get(`${whose}/${system}`)?.abandoned)
      expect(
        account.plan({ system, copy: null })?.sites ?? [],
        `${whose}'s abandoned plan for ${system}`,
      ).toEqual([]);
  // Nobody has anything of anybody else's.
  const other = whose === 'A' ? 'B' : 'A';
  const all = JSON.stringify([
    account.written,
    ...world.browsers.map((browser) =>
      Object.values(world.storesOf(browser, whose)).map((store) =>
        store.latest(),
      ),
    ),
  ]);
  expect(all).not.toContain(`"${other}#`);
  for (const browser of world.browsers)
    expect(
      JSON.stringify(
        Object.values(world.storesOf(browser, null)).map((store) =>
          store.latest(),
        ),
      ),
    ).not.toMatch(/"[AB]#/u);
}
const NOTHING = planMark({ sites: [], slots: {}, links: {} });

afterEach(() => vi.restoreAllMocks());

describe('plans in two browsers, whatever happens', () => {
  it('loses nothing, mixes nobody up and ends the same everywhere', async () => {
    const setItem = Storage.prototype.setItem;
    let world: World;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key,
      value,
    ) {
      if (world.noRoom && key.includes(`:${world.noRoom}|`))
        throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, key, value);
    });
    let versions = 0;
    let kept = 0;
    for (let seed = ONLY ?? 1; seed <= (ONLY ?? RUNS); seed += 1) {
      localStorage.clear();
      world = undefined as unknown as World;
      world = Object.assign(Object.create(World.prototype), { noRoom: null });
      world = new World(seed);
      try {
        for (let at = 0; at < STEPS; at += 1) await world.step();
        for (const whose of ['A', 'B'] as const) {
          await world.end(whose);
          lookAt(world, whose);
        }
      } catch (error) {
        console.error(`Seed ${seed}:\n${world.log.join('\n')}`);
        throw error;
      }
      for (const whose of ['A', 'B'] as const) {
        versions += world.accounts[whose].written.length;
        kept += [...world.accounts[whose].rows.values()].filter(
          ({ ref, plan }) =>
            ref.copy && /From (this|another)/u.test(plan ?? ''),
        ).length;
      }
    }
    // It did what it says, and not a few times.
    if (ONLY === null) {
      expect(versions).toBeGreaterThan(RUNS * 3);
      expect(kept).toBeGreaterThan(RUNS / 8);
    }
  }, 120_000);
});
