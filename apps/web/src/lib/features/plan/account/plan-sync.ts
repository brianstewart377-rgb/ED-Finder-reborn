// Keeps the plans in this browser and the ones on the member's account the
// same, and never loses a version while doing it.
//
// The browser's own copy is the one worked in: a change is there at once, and
// goes to the account a moment later. For each plan and named copy the
// browser remembers which version of the account's it last had the same of
// (the "book"). What is not the same as that has been changed here and is to
// be saved. Nothing else says so, so nothing is forgotten when a page closes,
// a save fails or a second tab makes the change.
//
// Each save says which version it was changed from, and the site writes it
// only when that is still the newest. When it is not, the plan was changed in
// two places, and both are kept: the one being worked in here stays the plan,
// so that nothing moves under the member's hands and Undo still leads back
// from it, and the other becomes a named copy. There is one exception. A plan
// abandoned elsewhere stays abandoned, and what was changed here becomes the
// copy, so that a browser that was away never brings a plan back by itself.
//
// Nothing here is taken for a deletion but a deletion: a plan that is missing,
// here or on the account, is fetched or saved again.
import { ApiError } from '@ed-finder/api-client/core';
import {
  PLANS_READ_MAX,
  type PlanContent,
  type PlanOnAccount,
  type PlanRead,
  type PlanRef,
  type PlanSaved,
} from '$lib/api/client';
import { parseId64, type Id64 } from '$lib/domain/id64';
import type {
  ColonyProjectRecord,
  PersistedStore,
  PlanAccountBook,
  PlanKnown,
  PlanNotice,
} from '$lib/persistence/storage';
import type { PlanStores } from '$lib/persistence/stores';
import { get } from 'svelte/store';
import { findPlannerProject } from '../model';
import {
  contentMark,
  copyOf,
  isEmpty,
  keep,
  keepAsCopy,
  planOf,
  putCopy,
  putPlan,
  refKey,
} from './plan-content';

/** The site, as far as plans go: lib/api/my-plans.ts for one account. */
export interface PlanSite {
  list(): Promise<{ plans: PlanOnAccount[]; stars: Id64[] } | null>;
  read(wanted: readonly PlanRef[]): Promise<PlanRead[]>;
  save(
    ref: PlanRef,
    plan: PlanContent,
    was: number,
    save: string,
    closing: boolean,
  ): Promise<PlanSaved>;
  deleteCopy(ref: PlanRef & { copy: string }): Promise<void>;
  star(system: Id64, favourite: boolean): Promise<void>;
}

/** Why what is here is not all on the account yet. */
export interface PlanTrouble {
  words: string;
  /** What to do next: try again by itself, sign in again, ask again who is
   * signed in, or nothing until the member changes something. */
  next: 'again' | 'sign-in' | 'who' | 'nothing';
}

/** The page has moved on to somebody else's plans: whatever was on its way is
 * dropped, and nothing more is written. */
class Stopped extends Error {}
class BrowserFull extends Error {}
class NotReady extends Error {}

const MOST_NOTICES = 20;
/** How many sends without an answer are remembered for one plan. */
const MOST_SENT = 4;
/** Where something may still be under way and it is not known what. */
const UNDER_WAY = '?';
const NEW: Omit<PlanKnown, 'record'> = {
  version: 0,
  save: '',
  mark: '',
  builds: 0,
  sent: [],
};

/** The plan is as the account had it when last heard. While something was sent
 * and never answered that is not certain, not even of a plan that Undo has
 * brought back to what it was: it is sent again. */
const isSame = (known: PlanKnown, plan: PlanContent): boolean =>
  known.mark === contentMark(plan) && known.sent.length === 0;

function words(body: unknown): string | null {
  return body !== null &&
    typeof body === 'object' &&
    'detail' in body &&
    typeof body.detail === 'string'
    ? body.detail
    : null;
}

export function explain(error: unknown): PlanTrouble {
  if (error instanceof BrowserFull)
    return {
      words: "This browser's storage is full, so not every plan fits in it.",
      next: 'nothing',
    };
  if (error instanceof NotReady)
    return {
      words: 'This site cannot keep plans on an account just now.',
      next: 'again',
    };
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 401)
    return { words: 'Sign in again to save it.', next: 'sign-in' };
  if (status === 403)
    return {
      words: 'Somebody else is signed in in this browser now.',
      next: 'who',
    };
  if (status === 409 || status === 413)
    return {
      words:
        words((error as ApiError).body) ?? 'There is no room on your account.',
      next: 'nothing',
    };
  if (status === 422)
    return { words: 'The site could not read this plan.', next: 'nothing' };
  return {
    words: 'The site did not answer. It is tried again by itself.',
    next: 'again',
  };
}

export class PlanSync {
  #stores: PlanStores;
  #site: PlanSite;
  #now: () => string;
  #stopped = false;
  /** The saves on their way, so that a plan is not sent twice at once. */
  #sending = new Map<string, Promise<void>>();
  /** What the site would not take, by what was in it: not sent again until it
   * has changed. */
  #refused = new Map<string, { mark: string; trouble: PlanTrouble }>();
  #running: Promise<PlanTrouble | null> | null = null;
  /** Systems whose plan was changed by what came from the account. */
  onNewer: (system: Id64, at: string) => void = () => {};

  constructor(
    stores: PlanStores,
    site: PlanSite,
    now = () => new Date().toISOString(),
  ) {
    this.#stores = stores;
    this.#site = site;
    this.#now = now;
  }

  stop(): void {
    this.#stopped = true;
  }

  // What is here, and what of it is to be saved.

  /** Every plan and copy in this browser that can be read. */
  #here(): { ref: PlanRef; plan: PlanContent; record: string }[] {
    const links = get(this.#stores.links).value;
    const { projects } = get(this.#stores.projects).value.state;
    const systems = new Set(
      Object.values(projects).map((project) => project.system_id64),
    );
    return [
      ...[...systems].flatMap((system) => {
        const record = findPlannerProject(projects, system);
        const plan = record && planOf(record, links);
        return plan
          ? [{ ref: { system, copy: null }, plan, record: record.id }]
          : [];
      }),
      ...Object.entries(get(this.#stores.copies).value.state.copies).flatMap(
        ([copy, raw]) => {
          const found = copyOf(raw);
          return found
            ? [
                {
                  ref: { system: found.system, copy },
                  plan: found.plan,
                  record: '',
                },
              ]
            : [];
        },
      ),
    ];
  }

  #record(ref: PlanRef): ColonyProjectRecord | undefined {
    return findPlannerProject(
      this.#stores.projects.latest().state.projects,
      ref.system,
    );
  }

  /** One of them, as it is at this moment. */
  #one(ref: PlanRef): PlanContent | null {
    if (ref.copy !== null)
      return (
        copyOf(this.#stores.copies.latest().state.copies[ref.copy])?.plan ??
        null
      );
    const record = this.#record(ref);
    return record ? planOf(record, this.#stores.links.latest()) : null;
  }

  #gone(): Record<string, string> {
    return this.#stores.copies.latest().state.gone ?? {};
  }

  #isChanged(
    { ref, plan, record }: { ref: PlanRef; plan: PlanContent; record: string },
    book: PlanAccountBook,
  ): boolean {
    const known = book.known[refKey(ref)];
    // An empty plan that the account never had is nothing to keep.
    if (!known || known.record !== record)
      return !isEmpty(plan) || ref.copy !== null;
    return !isSame(known, plan);
  }

  /** What has been changed here and is not on the account yet. */
  toSave(): PlanRef[] {
    const book = get(this.#stores.book).value;
    return [
      ...this.#here()
        .filter((one) => this.#isChanged(one, book))
        .map(({ ref }) => ref),
      ...Object.entries(
        get(this.#stores.copies).value.state.gone ?? {},
      ).flatMap(([copy, system]) => {
        try {
          return [{ system: parseId64(system), copy }];
        } catch {
          return [];
        }
      }),
    ];
  }

  /** Whether everything of the member's here is on their account too. */
  allSaved(): boolean {
    return this.toSave().length === 0 && !this.#starsToSave().length;
  }

  /** The site would not take one of them as it is now. */
  refusal(): PlanTrouble | null {
    for (const [key, { mark, trouble }] of this.#refused)
      if (
        this.#here().some(
          ({ ref, plan }) => refKey(ref) === key && contentMark(plan) === mark,
        )
      )
        return trouble;
    return null;
  }

  // The book.

  #book(change: (book: PlanAccountBook) => Partial<PlanAccountBook>): void {
    const book = this.#stores.book.latest();
    this.#stores.book.set({ ...book, ...change(book) });
  }

  /** What is known of the plan that is here now: nothing, when it was begun
   * after the one the book speaks of had gone from this browser. */
  #known(ref: PlanRef): PlanKnown | undefined {
    const known = this.#stores.book.latest().known[refKey(ref)];
    return known?.record === this.#recordId(ref) ? known : undefined;
  }

  #recordId(ref: PlanRef): string {
    return ref.copy === null ? (this.#record(ref)?.id ?? '') : '';
  }

  #know(ref: PlanRef, known: Omit<PlanKnown, 'record'> | null): void {
    const record = this.#recordId(ref);
    this.#book((book) => {
      const { [refKey(ref)]: _, ...others } = book.known;
      void _;
      return {
        known: known
          ? { ...others, [refKey(ref)]: { ...known, record } }
          : others,
      };
    });
  }

  #tell(notice: Omit<Extract<PlanNotice, { system: string }>, 'id' | 'at'>) {
    this.#book((book) => ({
      notices: [
        ...book.notices,
        { ...notice, id: crypto.randomUUID(), at: this.#now() },
      ].slice(-MOST_NOTICES),
    }));
  }

  // Doing it.

  /** Waits for the site, and goes no further when the page has moved on. */
  async #ask<T>(answer: Promise<T>): Promise<T> {
    try {
      return await answer;
    } finally {
      if (this.#stopped) throw new Stopped();
      this.#mustBeKept();
    }
  }

  /** The page may have a change that the browser could not keep. It is tried
   * once more; until it is kept nothing is said of plans here, as it would
   * not be so when the page is opened again. */
  #mustBeKept(): void {
    const { projects, copies, links, book } = this.#stores;
    const kept = <T>(store: PersistedStore<T>): boolean => {
      const value = store.latest();
      return (
        get(store).diagnostic?.problem !== 'unavailable' || store.set(value)
      );
    };
    // Without the book the next page only asks more than it needs to.
    kept(book);
    if (!kept(links) || !kept(projects) || !kept(copies))
      throw new BrowserFull();
  }

  /**
   * Saves what was changed here, and with `look` first asks what was changed
   * elsewhere. What went wrong, or null. One at a time: asked for again
   * meanwhile, it goes round once more.
   */
  async run(look: boolean): Promise<PlanTrouble | null> {
    while (this.#running) await this.#running;
    this.#running = this.#go(look);
    try {
      return await this.#running;
    } finally {
      this.#running = null;
    }
  }

  async #go(look: boolean): Promise<PlanTrouble | null> {
    if (this.#stopped) return null;
    try {
      this.#mustBeKept();
      if (look) {
        // There may be room by now for what there was none for.
        this.#refused.clear();
        await this.look();
      }
      await this.#save();
      await this.#saveStars();
      return this.refusal();
    } catch (error) {
      if (error instanceof Stopped) return null;
      return explain(error);
    }
  }

  /** Takes over what was changed elsewhere. */
  async look(): Promise<void> {
    // Answers can pass each other on the way: what was known before asking
    // tells an old answer from an account that has gone back in time.
    const before = this.#versions();
    const list = await this.#ask(this.#site.list());
    if (!list) throw new NotReady();
    this.#stars(list.stars);
    const gone = this.#gone();
    const wanted: PlanRef[] = [];
    const listed = new Set<string>();
    for (const one of list.plans) {
      const ref = { system: one.system, copy: one.copy };
      listed.add(refKey(ref));
      if (!one.there) {
        if (ref.copy !== null) this.#drop(ref.copy, ref);
        continue;
      }
      if (ref.copy !== null && ref.copy in gone) continue;
      if (this.#known(ref)?.version !== one.version || !this.#one(ref))
        wanted.push(ref);
    }
    // The account has forgotten one: a backup from before it was brought
    // back. It is saved again, as a new one.
    const forgotten = [...before].flatMap(([key, version]) =>
      version && !listed.has(key) ? [key] : [],
    );
    if (forgotten.length)
      this.#book((book) => {
        const known = { ...book.known };
        for (const key of forgotten)
          if (known[key])
            known[key] = {
              ...NEW,
              record: known[key].record,
              builds: known[key].builds,
              sent: [...known[key].sent, known[key].save].slice(-MOST_SENT),
            };
        return { known };
      });
    for (let at = 0; at < wanted.length; at += PLANS_READ_MAX) {
      const some = wanted.slice(at, at + PLANS_READ_MAX);
      const asked = this.#versions();
      for (const one of await this.#ask(this.#site.read(some)))
        this.#meet(one, asked.get(refKey(one)) ?? 0);
    }
  }

  #versions(): Map<string, number> {
    return new Map(
      Object.entries(this.#stores.book.latest().known).map(([key, known]) => [
        key,
        known.version,
      ]),
    );
  }

  /** A copy that was deleted elsewhere. */
  #drop(id: string, ref: PlanRef): void {
    const copies = this.#stores.copies.latest();
    if (id in copies.state.copies || id in (copies.state.gone ?? {})) {
      const { [id]: _, ...others } = copies.state.copies;
      const { [id]: __, ...gone } = copies.state.gone ?? {};
      void _;
      void __;
      if (
        !keep(this.#stores.copies, {
          ...copies,
          state: {
            ...copies.state,
            copies: others,
            gone,
            opened: Object.fromEntries(
              Object.entries(copies.state.opened).filter(
                ([, opened]) => opened !== id,
              ),
            ),
          },
        })
      )
        throw new BrowserFull();
    }
    this.#know(ref, null);
  }

  /** Takes the account's version as it is. */
  #take(ref: PlanRef, one: PlanRead & { plan: PlanContent }): void {
    const kept =
      ref.copy === null
        ? putPlan(this.#stores, ref.system, one.plan, one.changedAt)
        : putCopy(this.#stores, ref.copy, ref.system, one.plan);
    if (!kept) throw new BrowserFull();
    this.#same(ref, one);
  }

  /** The account has this, and what is here starts from it. */
  #same(ref: PlanRef, one: PlanRead & { plan: PlanContent }): void {
    this.#know(ref, {
      version: one.version,
      save: one.save,
      mark: contentMark(one.plan),
      builds: one.plan.sites.length,
      sent: [],
    });
  }

  /**
   * What the account has now of one plan, beside what is here. All of this
   * happens at once, so nothing can be typed in between. `asked` is the
   * version this browser knew of as it asked.
   */
  #meet(one: PlanRead, asked: number): void {
    const ref = { system: one.system, copy: one.copy };
    const { plan } = one;
    if (!plan) {
      if (ref.copy !== null) this.#drop(ref.copy, ref);
      return;
    }
    const there = { ...one, plan };
    if (ref.copy !== null && ref.copy in this.#gone()) return;
    const known = this.#known(ref);
    const here = this.#one(ref);
    if (!here || (!known && isEmpty(here))) return this.#take(ref, there);
    // An answer that a newer one has overtaken says nothing any more.
    if (known && one.version <= known.version && one.version >= asked) return;
    const mark = contentMark(here);
    const theirs = contentMark(plan);
    if (mark === theirs) return this.#same(ref, there);
    // Older than what this browser has already had from the account: a backup
    // was brought back. What is here is newer, and is saved over it.
    if (known && one.version < known.version) return this.#same(ref, there);
    if (known && isSame(known, here)) {
      this.#take(ref, there);
      if (ref.copy === null) this.onNewer(ref.system, one.changedAt);
      return;
    }
    // This browser's own earlier save, whose answer never came. And of a
    // copy only the name can have changed: the newer name stands.
    if (known?.sent.includes(one.save) || ref.copy !== null)
      return this.#same(ref, there);
    this.#bothChanged(ref, here, known, there);
  }

  #bothChanged(
    ref: PlanRef,
    here: PlanContent,
    known: PlanKnown | undefined,
    there: PlanRead & { plan: PlanContent },
  ): void {
    const name =
      here.system_name || there.plan.system_name || `System ${ref.system}`;
    const abandoned =
      !!known?.builds && !there.plan.sites.length && here.sites.length > 0;
    // The copy first, and only then what it is a copy of: closed in between,
    // there are two of it and never none.
    if (abandoned) {
      const copy = keepAsCopy(
        this.#stores,
        ref.system,
        here,
        'From this browser',
        this.#now(),
        this.#now(),
      );
      if (copy === null) throw new BrowserFull();
      this.#take(ref, there);
      this.#tell({ kind: 'emptied', system: ref.system, name, copy });
      return;
    }
    if (!isEmpty(there.plan)) {
      const copy = keepAsCopy(
        this.#stores,
        ref.system,
        there.plan,
        'From another device',
        there.changedAt,
        this.#now(),
      );
      if (copy === null) throw new BrowserFull();
      this.#tell({ kind: 'both', system: ref.system, name, copy });
    }
    this.#same(ref, there);
  }

  /** Saves everything that was changed here, one after another. */
  async #save(): Promise<void> {
    // More than once round: a plan changed in two places is saved after its
    // other version has been kept, and the copy made of it as well.
    for (let round = 0; round < 5; round += 1) {
      const refs = this.toSave().filter((ref) => !this.#isRefused(ref));
      if (!refs.length) return;
      for (const ref of refs) await this.#send(ref, false);
    }
  }

  #isRefused(ref: PlanRef): boolean {
    const refused = this.#refused.get(refKey(ref));
    const here = refused && this.#one(ref);
    return !!here && contentMark(here) === refused.mark;
  }

  #send(ref: PlanRef, closing: boolean): Promise<void> {
    const key = refKey(ref);
    const already = this.#sending.get(key);
    if (already) return already;
    const sending = this.#sendNow(ref, closing).finally(() =>
      this.#sending.delete(key),
    );
    this.#sending.set(key, sending);
    return sending;
  }

  async #sendNow(ref: PlanRef, closing: boolean): Promise<void> {
    if (ref.copy !== null && ref.copy in this.#gone()) {
      await this.#ask(this.#site.deleteCopy({ ...ref, copy: ref.copy }));
      this.#drop(ref.copy, ref);
      return;
    }
    const here = this.#one(ref);
    const record = this.#recordId(ref);
    if (
      !here ||
      !this.#isChanged({ ref, plan: here, record }, this.#stores.book.latest())
    )
      return;
    const mark = contentMark(here);
    const known = this.#known(ref) ?? NEW;
    // Written down before it goes: should the answer be lost, this browser
    // still knows its own plan when it meets it on the account.
    const save = crypto.randomUUID();
    this.#know(ref, {
      ...known,
      sent: [...known.sent, save].slice(-MOST_SENT),
    });
    if (get(this.#stores.book).diagnostic?.problem === 'unavailable')
      throw new BrowserFull();
    let answer: PlanSaved;
    try {
      answer = await this.#ask(
        this.#site.save(ref, here, known.version, save, closing),
      );
    } catch (error) {
      const trouble = error instanceof Stopped ? null : explain(error);
      if (trouble?.next !== 'nothing') throw error;
      // This one is not taken as it is; the others may well be.
      this.#refused.set(refKey(ref), { mark, trouble });
      return;
    }
    this.#refused.delete(refKey(ref));
    // The plan it was about has gone from this browser meanwhile, in another
    // tab: the answer says nothing of what is here now.
    if (this.#recordId(ref) !== record) return;
    const { saved, now } = answer;
    if (!now) {
      // The account has none to change: it is a new one, then.
      this.#know(ref, { ...(this.#known(ref) ?? NEW), version: 0 });
    } else if (!saved) {
      this.#meet(now, known.version);
    } else {
      const since = this.#known(ref);
      const sent = since?.sent ?? [];
      const at = sent.indexOf(save);
      // Another tab of this browser may be as far, or further, already.
      if (
        since &&
        (since.version > now.version ||
          (since.version === now.version && at === -1))
      )
        return;
      this.#know(ref, {
        version: now.version,
        save,
        mark,
        builds: here.sites.length,
        // What was sent before this one comes too late now.
        sent: at >= 0 ? sent.slice(at + 1) : sent.length ? [UNDER_WAY] : [],
      });
    }
  }

  /** The page is being left: what is not saved is sent without waiting. */
  leaving(): void {
    if (this.#stopped) return;
    for (const ref of this.toSave())
      if (!this.#isRefused(ref)) this.#send(ref, true).catch(() => {});
  }

  // The stars on the Build cards. The last word counts, here or elsewhere.

  #starsToSave(): { system: Id64; on: boolean }[] {
    const { systems, onAccount = [] } = this.#stores.favourites.latest();
    return [
      ...systems
        .filter((id) => !onAccount.includes(id))
        .map((system) => ({ system, on: true })),
      ...onAccount
        .filter((id) => !systems.includes(id))
        .map((system) => ({ system, on: false })),
    ];
  }

  #keepStars(systems: readonly Id64[], onAccount: readonly Id64[]): void {
    const favourites = this.#stores.favourites.latest();
    if (
      !keep(this.#stores.favourites, {
        ...favourites,
        systems: [...new Set(systems)],
        onAccount: [...new Set(onAccount)],
      })
    )
      throw new BrowserFull();
  }

  /** What the account says now, with what was changed here on top of it. */
  #stars(there: readonly Id64[]): void {
    const changed = new Map(
      this.#starsToSave().map(({ system, on }) => [system, on]),
    );
    const { systems, onAccount } = this.#stores.favourites.latest();
    const now = [
      ...systems.filter((id) => there.includes(id) || changed.get(id)),
      ...there.filter(
        (id) => changed.get(id) !== false && !systems.includes(id),
      ),
    ];
    if (JSON.stringify([now, there]) !== JSON.stringify([systems, onAccount]))
      this.#keepStars(now, there);
  }

  async #saveStars(): Promise<void> {
    for (const { system, on } of this.#starsToSave()) {
      await this.#ask(this.#site.star(system, on));
      const { systems, onAccount = [] } = this.#stores.favourites.latest();
      this.#keepStars(systems, [
        ...onAccount.filter((id) => id !== system),
        ...(on ? [system] : []),
      ]);
    }
  }
}
