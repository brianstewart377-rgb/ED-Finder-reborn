// Whose plans the pages show, and when they are saved: signing in and out,
// a second member in the same browser, the question about plans that are
// there already, a site that cannot keep plans yet, and few requests.
import { get, writable } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import type { AuthState } from '$lib/auth/auth';
import { parseId64, type Id64 } from '$lib/domain/id64';
import {
  colonyProjects,
  createPlanStores,
  forgetWhosePlansAreShown,
  planStores,
  rememberedPlansOf,
  showPlansOf,
  type PlanStores,
} from '$lib/persistence/stores';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import { deleteCopy, saveCopy } from '../copies';
import {
  addSite,
  emptyPlan,
  findPlannerProject,
  plannerToRecord,
  recordToPlanner,
} from '../model';
import { FakeAccount, noAnswer, siteOf } from './fake-site';
import {
  PlanAccount,
  SAVE_AFTER_MS,
  SAVE_WITHIN_MS,
  TRY_AGAIN_MS,
} from './plan-account.svelte';

const HERE = parseId64('10477373803');
const THERE = parseId64('7780836610810');
const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';

let accounts: Record<string, FakeAccount>;
/** Who the site thinks is signed in, whatever the page thinks. */
let cookie: string | null;
let site: 'answers' | 'silent' | 'no place yet';
let asked: string[];
let closing: boolean[];
let session: ReturnType<typeof aSession>;
let pages: { page: PlanAccount; close: () => void }[];

const state = (account: string | null, error: string | null = null) =>
  ({
    loading: false,
    authenticated: account !== null,
    user: account && {
      account_id: account,
      commander_name: null,
      is_owner: false,
    },
    ownerClaimAvailable: false,
    error,
  }) as AuthState;

function aSession() {
  const store = writable<AuthState>({ ...state(null), loading: true });
  return {
    ...store,
    bootstrap: vi.fn(async () => {
      store.set(site === 'silent' ? state(null, 'no answer') : state(cookie));
    }),
    // As the real one (auth.ts): nothing is changed by no answer.
    lookAgain: vi.fn(async () => {
      if (site !== 'silent' && (cookie || get(store).error))
        store.set(state(cookie));
    }),
  };
}

function theSite(account: string) {
  const reach = async <T>(work: () => T, what: string): Promise<T> => {
    asked.push(what);
    if (site === 'silent') throw noAnswer();
    if (cookie !== account) throw new ApiError(cookie ? 403 : 401, '', '');
    return work();
  };
  const real = siteOf(() => (accounts[account] ??= new FakeAccount()), reach);
  return {
    ...real,
    list: () =>
      real.list().then((list) => (site === 'no place yet' ? null : list)),
    save: (...sent: Parameters<typeof real.save>) => {
      closing.push(sent[4]);
      return real.save(...sent);
    },
  };
}

/** Opens a page of the site in this browser. */
async function open(who: string | null): Promise<PlanAccount> {
  forgetWhosePlansAreShown();
  cookie = who;
  session = aSession();
  const page = new PlanAccount(session, theSite);
  pages.push({ page, close: page.start() });
  for (const store of Object.values(planStores)) store.hydrate();
  await session.bootstrap();
  await settle();
  return page;
}
const settle = () => vi.advanceTimersByTimeAsync(0);

function names(system: Id64 = HERE, stores: PlanStores = planStores): string[] {
  const record = findPlannerProject(
    stores.projects.latest().state.projects,
    system,
  );
  return record ? recordToPlanner(record).sites.map((site) => site.name) : [];
}
function add(name: string, system: Id64 = HERE): void {
  const collection = colonyProjects.latest();
  const { projects } = collection.state;
  const existing = findPlannerProject(projects, system);
  const model = addSite(
    existing ? recordToPlanner(existing) : emptyPlan(system),
    {
      schema: 'cpe_site_v1',
      site_id: crypto.randomUUID(),
      facility_id: 'coriolis_station',
      body_ref: null,
      slot_kind: 'orbital',
      status: 'planned',
      name,
    },
  );
  const record = plannerToRecord(model, existing, { systemName: `S${system}` });
  colonyProjects.set({
    ...collection,
    state: { projects: { ...projects, [record.id]: record } },
  });
}
const onAccount = (account: string, system: Id64 = HERE) =>
  accounts[account]
    ?.plan({ system, copy: null })
    ?.sites.map((one) => one.name) ?? null;
/** Everything this browser holds, whoever it is of. */
const wholeBrowser = () => JSON.stringify({ ...localStorage });

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 22, 12) });
  localStorage.clear();
  forgetWhosePlansAreShown();
  accounts = {};
  site = 'answers';
  asked = [];
  closing = [];
  pages = [];
});
afterEach(() => {
  for (const { close } of pages) close();
  showPlansOf(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('signed out', () => {
  it('keeps plans in the browser, as before, and asks the site nothing', async () => {
    const page = await open(null);
    add('one');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toEqual([]);
    expect(page.onAccount).toBe(false);
    expect(localStorage.getItem(PERSISTENCE_KEYS.colonyProjects)).toContain(
      '"one"',
    );
  });
});

describe('the first time signed in', () => {
  it('shows the plans of the account in a browser that has none', async () => {
    await open(A);
    add('from the pc');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    localStorage.clear();
    for (const { close } of pages) close();
    const phone = await open(A);
    expect(phone.waiting).toBe(false);
    expect(phone.question).toBeNull();
    expect(names()).toEqual(['from the pc']);
  });

  it('asks for the list of plans once as a page opens, with plans or without', async () => {
    // A member with no plans yet: the first page in this browser, and the next.
    await open(A);
    expect(asked).toEqual(['list']);
    for (const { close } of pages) close();
    asked = [];
    await open(A);
    expect(asked).toEqual(['list']);
    add('from the pc');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    // The same member in a browser that has nothing of theirs.
    localStorage.clear();
    for (const { close } of pages) close();
    asked = [];
    const phone = await open(A);
    expect(asked).toEqual(['list', 'read']);
    expect(names()).toEqual(['from the pc']);
    expect(phone.saved).toBe(true);
    // Coming back to it still asks what is new.
    asked = [];
    await vi.advanceTimersByTimeAsync(5_000);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(asked).toEqual(['list']);
  });

  it('asks before it sends anything of what the browser has', async () => {
    await open(null);
    add('mine');
    pages[0].close();
    const page = await open(A);
    expect(page.question).toMatchObject({
      plans: [{ system: HERE, name: `S${HERE}`, builds: 1 }],
      onAccount: 0,
    });
    // Until then all is as it was.
    expect(names()).toEqual(['mine']);
    add('mine too');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toEqual(['list']);

    await page.keep();
    await settle();
    expect(page.question).toBeNull();
    expect(names()).toEqual(['mine', 'mine too']);
    expect(onAccount(A)).toEqual(['mine', 'mine too']);
    expect(planStores.book.latest().notices).toMatchObject([
      { kind: 'brought', plans: 1, both: [] },
    ]);
    // They went over: nobody else is offered them.
    expect(
      names(
        HERE,
        createPlanStores(() => null),
      ),
    ).toEqual([]);
  });

  it('keeps both where the account has another plan for the system', async () => {
    accounts[A] = new FakeAccount();
    await open(A);
    add('on the account');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    pages[0].close();
    localStorage.clear();
    await open(null);
    add('in this browser');
    add('elsewhere', THERE);
    pages[1].close();
    const page = await open(A);
    expect(page.question).toMatchObject({ onAccount: 1 });
    await page.keep();
    await settle();
    expect(names()).toEqual(['on the account']);
    expect(names(THERE)).toEqual(['elsewhere']);
    expect(planStores.book.latest().notices).toMatchObject([
      {
        plans: 2,
        both: [
          {
            name: `S${HERE}`,
            copy: expect.stringMatching(/^From this browser, 22 Dec/u),
          },
        ],
      },
    ]);
    expect(
      Object.values(planStores.copies.latest().state.copies),
    ).toMatchObject([{ plan: { sites: [{ name: 'in this browser' }] } }]);
  });

  it('leaves them when told to, does not ask again, and can still bring them', async () => {
    await open(null);
    add('not mine');
    pages[0].close();
    const page = await open(A);
    page.leave();
    await settle();
    expect(names()).toEqual([]);
    expect(page.onAccount).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(accounts[A].written).toEqual([]);
    pages[1].close();
    const again = await open(A);
    expect(again.question).toBeNull();
    expect(again.leftHere?.plans).toHaveLength(1);
    again.askAgain();
    await again.keep();
    await settle();
    expect(onAccount(A)).toEqual(['not mine']);
    expect(again.leftHere).toBeNull();
  });

  it('changes nothing when the site goes silent in the middle', async () => {
    await open(null);
    add('mine');
    pages[0].close();
    const page = await open(A);
    site = 'silent';
    await page.keep();
    expect(page.moveTrouble).toBe(
      'The site did not answer. Nothing was changed: they are still in this browser.',
    );
    expect(names()).toEqual(['mine']);
    site = 'answers';
    await page.keep();
    await settle();
    expect(onAccount(A)).toEqual(['mine']);
  });

  it('moves all of it or nothing when this browser has no room, and can do it later', async () => {
    await open(null);
    add('mine');
    add('elsewhere', THERE);
    const plan = recordToPlanner(
      findPlannerProject(colonyProjects.latest().state.projects, HERE)!,
    );
    expect(saveCopy('v3', plan)).toBe('');
    pages[0].close();
    const page = await open(A);
    // The plans still fit in the member's place, and the copies no longer.
    const setItem = Storage.prototype.setItem;
    const full = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, key, value) {
        if (
          key === `${PERSISTENCE_KEYS.planCopies}:${A}` &&
          value.includes('v3')
        )
          throw new DOMException('full', 'QuotaExceededError');
        setItem.call(this, key, value);
      });
    await page.keep();
    await settle();
    expect(page.moveTrouble).toContain('They are still in this browser.');
    expect(page.question?.plans).toHaveLength(2);
    expect([names(), names(THERE)]).toEqual([['mine'], ['elsewhere']]);
    const own = createPlanStores(() => A);
    expect([names(HERE, own), names(THERE, own)]).toEqual([[], []]);
    expect(accounts[A].written).toEqual([]);

    // They go on with it, and there is room again.
    add('mine too');
    full.mockRestore();
    await page.keep();
    await settle();
    expect(names()).toEqual(['mine', 'mine too']);
    expect(onAccount(A)).toEqual(['mine', 'mine too']);
    expect(onAccount(A, THERE)).toEqual(['elsewhere']);
    expect(
      Object.values(planStores.copies.latest().state.copies),
    ).toMatchObject([{ name: 'v3' }]);
    expect(planStores.book.latest().notices).toMatchObject([{ both: [] }]);
  });

  it('has them again after a build that does not know of accounts was live for a while', async () => {
    await open(null);
    add('mine');
    pages[0].close();
    const page = await open(A);
    await page.keep();
    await settle();
    pages[1].close();
    // Such a build reads and writes only what belongs to nobody.
    const earlier = createPlanStores(() => null);
    expect(names(HERE, earlier)).toEqual([]);
    pages.push({ page, close: () => {} });
    const newer = await open(A);
    expect(newer.question).toBeNull();
    expect(names()).toEqual(['mine']);
    pages.at(-1)!.close();
    // And a plan made on it meanwhile is asked about: both are kept.
    showPlansOf(null);
    add('made meanwhile');
    const again = await open(A);
    expect(again.question).toMatchObject({ onAccount: 1 });
    await again.keep();
    await settle();
    expect(names()).toEqual(['mine']);
    expect(
      Object.values(planStores.copies.latest().state.copies),
    ).toMatchObject([{ plan: { sites: [{ name: 'made meanwhile' }] } }]);
  });

  it('leaves plans in the browser while the site has no place for them, and takes it up later', async () => {
    site = 'no place yet';
    const page = await open(A);
    expect(page.onAccount).toBe(false);
    expect(page.waiting).toBe(false);
    add('mine');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(names()).toEqual(['mine']);
    expect(asked).toEqual(['list']);
    site = 'answers';
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(page.question?.plans).toHaveLength(1);
  });
});

describe('saving', () => {
  it('sends one request for many quick changes, and not much later than the first', async () => {
    const page = await open(A);
    asked = [];
    for (let at = 0; at < 50; at += 1) {
      add(`build ${at}`);
      await vi.advanceTimersByTimeAsync(150);
    }
    expect(page.saved).toBe(false);
    expect(asked).toEqual([]);
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    expect(asked).toEqual(['save']);
    expect(onAccount(A)).toHaveLength(50);
    expect(page.saved).toBe(true);
    // Changing it without a pause for a minute.
    asked = [];
    for (let at = 0; at < 60; at += 1) {
      add(`more ${at}`);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(asked.length).toBeGreaterThanOrEqual(60_000 / SAVE_WITHIN_MS - 1);
    expect(asked.length).toBeLessThanOrEqual(60_000 / SAVE_WITHIN_MS + 1);
  });

  it('sends what is left as the page is closed', async () => {
    await open(A);
    add('last thing');
    window.dispatchEvent(new Event('pagehide'));
    await settle();
    expect(closing).toEqual([true]);
    expect(onAccount(A)).toEqual(['last thing']);
  });

  it('says so when the site is silent, tries again by itself, and less and less often', async () => {
    const page = await open(A);
    site = 'silent';
    add('one');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    expect(page.saved).toBe(false);
    expect(page.trouble).toMatchObject({ next: 'again' });
    asked = [];
    await vi.advanceTimersByTimeAsync(TRY_AGAIN_MS[0] + TRY_AGAIN_MS[1]);
    expect(asked).toHaveLength(2);
    site = 'answers';
    await vi.advanceTimersByTimeAsync(TRY_AGAIN_MS[2]);
    expect(page.trouble).toBeNull();
    expect(onAccount(A)).toEqual(['one']);
  });

  it('looks what is new when the member comes back to the page', async () => {
    const page = await open(A);
    add('one');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    // On the phone.
    const phone = accounts[A];
    const ref = { system: HERE, copy: null };
    const row = phone.rows.get(`${HERE}/`)!;
    phone.save(ref, { sites: [], slots: {}, links: {} }, row.version, 'x');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(names()).toEqual(['one']);
    window.dispatchEvent(new Event('focus'));
    expect(page.looking).toBe(true);
    await settle();
    expect(page.looking).toBe(false);
    expect(names()).toEqual([]);
    expect(page.newer[HERE]).toBeTruthy();
    // Not at every turn of the head.
    asked = [];
    for (let at = 0; at < 5; at += 1) window.dispatchEvent(new Event('focus'));
    await settle();
    expect(asked).toEqual([]);
  });
});

describe('one browser, two members', () => {
  it("takes a member's plans off the browser when they sign out", async () => {
    const page = await open(A);
    add('of A');
    // Straight after the last change.
    await page.beforeSignOut();
    cookie = null;
    await session.bootstrap();
    page.putAway();
    expect(onAccount(A)).toEqual(['of A']);
    expect(names()).toEqual([]);
    expect(wholeBrowser()).not.toContain('of A');
    pages[0].close();
    await open(B);
    expect(names()).toEqual([]);
    add('of B');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    pages[1].close();
    await open(A);
    expect(names()).toEqual(['of A']);
    expect(onAccount(B)).toEqual(['of B']);
  });

  it('keeps for them what could not be saved, and shows it to nobody else', async () => {
    const page = await open(A);
    site = 'silent';
    add('of A');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    page.putAway();
    pages[0].close();
    site = 'answers';
    const other = await open(B);
    expect(other.question).toBeNull();
    expect(names()).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(accounts[B].written).toEqual([]);
    pages[1].close();
    await open(A);
    expect(names()).toEqual(['of A']);
    expect(onAccount(A)).toEqual(['of A']);
  });

  it('goes on showing them when the sign-in has only run out, until somebody else signs in', async () => {
    const first = await open(A);
    add('one');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    cookie = null;
    add('two');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    expect(first.signedOut).toBe(true);
    expect(names()).toEqual(['one', 'two']);
    pages[0].close();
    const next = await open(null);
    expect(next.signedOut).toBe(true);
    expect(next.saved).toBe(false);
    expect(names()).toEqual(['one', 'two']);
    pages[1].close();
    await open(B);
    expect(names()).toEqual([]);
    // What was not saved waits here for A, and only then.
    expect(wholeBrowser()).toContain('two');
    pages[2].close();
    await open(A);
    expect(names()).toEqual(['one', 'two']);
    expect(onAccount(A)).toEqual(['one', 'two']);
    expect(accounts[B].written).toEqual([]);
  });

  it('takes up a new sign-in from another tab when the member comes back to this one', async () => {
    const page = await open(A);
    add('one');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    cookie = null;
    add('two');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    expect(page.signedOut).toBe(true);
    const back = () => window.dispatchEvent(new Event('focus'));
    // Not signed in anywhere yet: the page stays as it is.
    await vi.advanceTimersByTimeAsync(10_000);
    back();
    back();
    await settle();
    expect(session.lookAgain).toHaveBeenCalledOnce();
    expect(page.signedOut).toBe(true);
    // In another tab, which tells nobody.
    cookie = A;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(page.signedOut).toBe(true);
    back();
    await settle();
    expect(page.signedOut).toBe(false);
    expect(get(session).user?.account_id).toBe(A);
    expect(onAccount(A)).toEqual(['one', 'two']);
  });

  it('asks a visitor nothing when they come back', async () => {
    await open(null);
    await vi.advanceTimersByTimeAsync(10_000);
    window.dispatchEvent(new Event('focus'));
    expect(session.lookAgain).not.toHaveBeenCalled();
  });

  it('finds out by itself who is there once the site answers, also with no member before', async () => {
    site = 'silent';
    const page = await open(null);
    expect(get(session).error).not.toBeNull();
    await vi.advanceTimersByTimeAsync(TRY_AGAIN_MS[0] + TRY_AGAIN_MS[1]);
    expect(session.lookAgain).toHaveBeenCalledTimes(2);
    site = 'answers';
    cookie = A;
    await vi.advanceTimersByTimeAsync(TRY_AGAIN_MS[2]);
    expect(page.shown).toBe(A);
    await vi.advanceTimersByTimeAsync(TRY_AGAIN_MS[4]);
    expect(session.lookAgain).toHaveBeenCalledTimes(3);
  });

  it("takes them off the browser when somebody else signs in and they are all on A's account", async () => {
    await open(A);
    add('of A');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    pages[0].close();
    await open(B);
    expect(wholeBrowser()).not.toContain('of A');
  });

  it('shows nothing before it knows who is there', async () => {
    await open(A);
    add('of A');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    pages[0].close();
    forgetWhosePlansAreShown();
    session = aSession();
    const page = new PlanAccount(session, theSite);
    pages.push({ page, close: page.start() });
    for (const store of Object.values(planStores)) store.hydrate();
    expect(page.waiting).toBe(true);
    expect(names()).toEqual([]);
    add('nowhere');
    cookie = B;
    await session.bootstrap();
    await settle();
    expect(page.waiting).toBe(false);
    expect(names()).toEqual([]);
    expect(wholeBrowser()).not.toContain('nowhere');
  });

  it("stops in every open tab, and never writes into the other's account", async () => {
    const page = await open(A);
    add('of A');
    // In another tab A signed out and B signed in.
    cookie = B;
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    expect(accounts[B]?.written ?? []).toEqual([]);
    expect(session.bootstrap).toHaveBeenCalledTimes(2);
    expect(page.shown).toBe(B);
    expect(names()).toEqual([]);
  });

  it('hears of it from the other tab before it does anything', async () => {
    const page = await open(A);
    add('of A');
    cookie = null;
    localStorage.removeItem(PERSISTENCE_KEYS.plansOf);
    asked = [];
    window.dispatchEvent(
      new StorageEvent('storage', { key: PERSISTENCE_KEYS.plansOf }),
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toEqual([]);
    expect(page.shown).toBeNull();
    expect(names()).toEqual([]);
    expect(rememberedPlansOf()).toBeNull();
  });

  it('keeps everything in view when the site does not say who is there', async () => {
    await open(A);
    add('of A');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    pages[0].close();
    site = 'silent';
    const page = await open(A);
    expect(names()).toEqual(['of A']);
    expect(page.signedOut).toBe(false);
    add('two');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    // By itself, without anybody pressing anything.
    site = 'answers';
    await vi.advanceTimersByTimeAsync(TRY_AGAIN_MS[0]);
    expect(page.trouble).toBeNull();
    expect(onAccount(A)).toEqual(['of A', 'two']);
  });
});

describe('named copies made and deleted on the page', () => {
  it('go to the account with their links, and off it', async () => {
    await open(A);
    add('one');
    const record = findPlannerProject(
      colonyProjects.latest().state.projects,
      HERE,
    )!;
    const plan = recordToPlanner(record);
    planStores.links.set({ '3700000001': plan.sites[0].site_id, '5': 'x' });
    expect(saveCopy('v3', plan)).toBe('');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    const [id] = Object.keys(planStores.copies.latest().state.copies);
    const ref = { system: HERE, copy: id };
    expect(accounts[A].plan(ref)).toMatchObject({
      kept_as: { name: 'v3' },
      links: { '3700000001': plan.sites[0].site_id },
    });
    expect(deleteCopy(id)).toBe('');
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    expect(accounts[A].plan(ref)).toBeNull();
    expect(planStores.copies.latest().state.gone).toEqual({});
  });
});
