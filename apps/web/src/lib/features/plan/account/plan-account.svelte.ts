// Whose plans the pages show, and keeping them on that member's account.
//
// Each member has a place of their own in the browser, and there is one for
// plans that belong to nobody in particular (made while signed out, or before
// plans were kept on accounts). The pages show one of them:
//
//   - signed in: the member's, kept the same as on their account;
//   - signed in with plans of nobody's here: those, as before, until the
//     member has said whether they are theirs, so that nothing they were
//     working on seems to have gone;
//   - the sign-in has run out (it does after a month without a visit), or the site does not
//     answer: still the member's, as this browser last had them. What they
//     change is saved when they sign in again;
//   - signed out with the button, or somebody else signed in: the member's
//     are put away, and taken off this browser once all of them are on the
//     account.
//
// The work itself is plan-sync.ts's. A change is saved a moment after it was
// made, and when the page is left; what was changed elsewhere is asked for
// when the page opens, when the member comes back to it, and when the site says
// that something has.
import { get, type Readable } from 'svelte/store';
import {
  deletePlanCopy,
  listMyPlans,
  readPlans,
  savePlan,
  starPlan,
} from '$lib/api/client';
import { whenChanged } from '$lib/api/pulse';
import { isTyping } from '$lib/api/while-open';
import { auth, type AuthState } from '$lib/auth/auth';
import { PERSISTENCE_KEYS, type PlanNotice } from '$lib/persistence/storage';
import {
  createPlanStores,
  planStores,
  plansShownOf,
  rememberedPlansOf,
  showPlansOf,
  type PlansOf,
  type PlanStores,
} from '$lib/persistence/stores';
import { bringOver, holdsMore, looseIn, type Loose } from './plan-bring';
import { PlanSync, type PlanSite, type PlanTrouble } from './plan-sync';

/** How long after the last change it is saved, and the longest a change
 * waits while more are being made. */
export const SAVE_AFTER_MS = 1_500;
export const SAVE_WITHIN_MS = 10_000;
/** When it is tried again after no answer, a little later each time. */
export const TRY_AGAIN_MS = [15_000, 30_000, 60_000, 120_000, 300_000];
/** Coming back to the page asks what is new, but not more often than this. */
const LOOK_AGAIN_MS = 2_000;
/** Whether the site can keep plans by now, when it could not. */
const ASK_SITE_AGAIN_MS = 30_000;
/** Signing out waits this long for the last change to be saved. */
const LAST_SAVE_MS = 4_000;

const SIGN_IN: PlanTrouble = {
  words: 'You are signed out. Sign in to save it.',
  next: 'sign-in',
};

/** "Keep these 6 plans on your account?" */
export interface PlanQuestion extends Loose {
  /** How many plans there are on the account already. */
  onAccount: number;
}

export const theSite = (account: string): PlanSite => ({
  list: () => listMyPlans(account),
  read: (wanted) => readPlans(account, wanted),
  save: (ref, plan, was, save, closing) =>
    savePlan(account, ref, plan, was, save, closing),
  deleteCopy: (ref) => deletePlanCopy(account, ref),
  star: (system, on) => starPlan(account, system, on),
});

type Session = Readable<AuthState> &
  Pick<typeof auth, 'bootstrap' | 'lookAgain'>;

export class PlanAccount {
  /** Whose plans the pages show (PlansOf). A page starts afresh when it
   * changes: nothing of one member's stays on it, not even for Undo. */
  shown = $state.raw<PlansOf>(plansShownOf());
  /** It is not known yet what to show. */
  waiting = $state(plansShownOf() === undefined);
  /** What is here of a member's: all on the account, or some not yet. */
  saved = $state(true);
  /** What was changed elsewhere is being asked for. */
  looking = $state(false);
  trouble = $state.raw<PlanTrouble | null>(null);
  question = $state.raw<PlanQuestion | null>(null);
  /** The plans of the question are on their way to the account. */
  moving = $state(false);
  moveTrouble = $state<string | null>(null);
  /** Plans of nobody's that the member chose to leave. */
  leftHere = $state.raw<Loose | null>(null);
  /** When a system's plan last changed here by what came from elsewhere. */
  newer = $state.raw<Readonly<Record<string, string>>>({});

  #session: Session;
  #site: (account: string) => PlanSite;
  #signedIn: string | null = null;
  #engine: PlanSync | null = null;
  /** Counts who came and went, so that a late answer is not taken for the
   * one who is there now. */
  #turn = 0;
  #stops: (() => void)[] = [];
  #check: ReturnType<typeof setTimeout> | undefined;
  #save: ReturnType<typeof setTimeout> | undefined;
  #again: ReturnType<typeof setTimeout> | undefined;
  #firstChange: number | null = null;
  #tries = 0;
  #lookedAt = -Infinity;
  #askedWhoAt = -Infinity;

  constructor(session: Session = auth, site = theSite) {
    this.#session = session;
    this.#site = site;
  }

  /** From when the site opens until its page is closed. */
  start(): () => void {
    this.shown = plansShownOf();
    this.waiting = this.shown === undefined;
    const listen = (
      target: EventTarget,
      name: string,
      heard: (event: Event) => void,
    ) => {
      target.addEventListener(name, heard);
      return () => target.removeEventListener(name, heard);
    };
    const stops = [
      this.#session.subscribe((state) => this.#heard(state)),
      listen(window, 'focus', () => this.#cameBack()),
      listen(window, 'online', () => this.#cameBack()),
      listen(document, 'visibilitychange', () => {
        if (document.visibilityState === 'hidden') this.#leaving();
        else this.#cameBack();
      }),
      listen(window, 'pagehide', () => this.#leaving()),
      // What they are typing on the page would go with the plan as it was.
      whenChanged({ plans: 0 }, () => !isTyping() && this.#cameBack()),
      listen(window, 'storage', (event) => {
        if ((event as StorageEvent).key === PERSISTENCE_KEYS.plansOf)
          this.#heardFromAnotherTab();
      }),
    ];
    return () => {
      for (const stop of stops) stop();
      this.#turn += 1;
      this.#putDown();
    };
  }

  /** A member's plans are shown, whether or not they are signed in now. */
  get onAccount(): boolean {
    return typeof this.shown === 'string';
  }
  /** They are, and the member is signed out. */
  get signedOut(): boolean {
    return this.onAccount && this.trouble?.next === 'sign-in';
  }

  // Who is there.

  #heard(state: AuthState): void {
    if (state.loading) return;
    clearTimeout(this.#again);
    const account = state.authenticated ? state.user?.account_id : null;
    if (account) void this.#arrived(account);
    else this.#nobody(state.error !== null);
  }

  #nobody(siteAway: boolean): void {
    this.#turn += 1;
    this.#signedIn = null;
    this.question = null;
    const last = rememberedPlansOf();
    if (this.shown !== last) this.#show(last);
    this.waiting = false;
    if (last)
      this.trouble = siteAway
        ? { words: 'The site did not answer.', next: 'again' }
        : SIGN_IN;
    if (siteAway) this.#tryAgain(() => this.#whoIsThere());
  }

  /** The site was away, or the sign-in has ended here: a new one, made in another
   * tab, is for this one too. */
  async #whoIsThere(): Promise<void> {
    const turn = this.#turn;
    this.#askedWhoAt = Date.now();
    await this.#session.lookAgain();
    if (turn === this.#turn && get(this.#session).error)
      this.#tryAgain(() => this.#whoIsThere());
  }

  #tryAgain(what: () => Promise<void>): void {
    const wait = TRY_AGAIN_MS[Math.min(this.#tries, TRY_AGAIN_MS.length - 1)];
    this.#tries += 1;
    clearTimeout(this.#again);
    this.#again = setTimeout(() => void what(), wait);
  }

  async #arrived(account: string): Promise<void> {
    const turn = (this.#turn += 1);
    this.#signedIn = account;
    if (this.shown === account) {
      this.trouble = null;
      return this.#run(true);
    }
    // Another member's plans were shown here last.
    const last = rememberedPlansOf();
    if (last && last !== account) this.#putAway(last);

    const own = createPlanStores(() => account);
    const beenHere = own.book.readStored().present;
    const nobodys = createPlanStores(() => null);
    const loose = looseIn(nobodys, nobodys.book.latest().left[account] ?? []);
    if (beenHere && !loose.keys.length) return this.#open(account);

    this.waiting = this.#mayWait();
    let list: Awaited<ReturnType<PlanSite['list']>> = null;
    try {
      list = await this.#site(account).list();
    } catch {
      // As on a site that has no place for them yet: see below.
    }
    if (turn !== this.#turn) return;
    if (list && loose.keys.length) {
      if (this.shown !== null) this.#show(null);
      this.waiting = false;
      this.question = {
        ...loose,
        onAccount: list.plans.filter((one) => one.there && one.copy === null)
          .length,
      };
      return;
    }
    if (!list && !beenHere) {
      // The plans stay in the browser, as they always did.
      if (this.shown !== null) this.#show(null);
      this.waiting = false;
      this.#lookedAt = Date.now();
      return;
    }
    if (list && !beenHere) {
      // The first time in this browser: read first, and shown when all of it
      // is there. The list that has just come is not asked for again.
      const site = this.#site(account);
      const trouble = await new PlanSync(own, {
        ...site,
        list: async () => list,
      }).run(true);
      if (turn !== this.#turn) return;
      if (!trouble) {
        // Also of a member with no plans yet: the next page need not begin
        // here again.
        own.book.set(own.book.latest());
        this.#lookedAt = Date.now();
        return this.#open(account, false);
      }
    }
    return this.#open(account);
  }

  /** Nothing is being worked on that would be taken from the page. */
  #mayWait(): boolean {
    return this.shown !== null || !looseIn(planStores, []).keys.length;
  }

  /** `look`: what is on the account is not known yet. */
  #open(account: string, look = true): Promise<void> {
    this.#show(account);
    this.waiting = false;
    return this.#run(look);
  }

  #show(whose: string | null): void {
    this.#putDown();
    showPlansOf(whose);
    this.shown = whose;
    this.newer = {};
    this.trouble = null;
    this.saved = true;
    this.leftHere = null;
    if (whose === null) return;
    const engine = new PlanSync(planStores, this.#site(whose));
    engine.onNewer = (system, at) => {
      this.newer = { ...this.newer, [system]: at };
    };
    this.#engine = engine;
    this.saved = engine.allSaved();
    for (const store of [
      planStores.projects,
      planStores.copies,
      planStores.links,
      planStores.favourites,
    ])
      this.#stops.push(store.subscribe(() => this.#changed()));
    const loose = looseIn(
      createPlanStores(() => null),
      [],
    );
    this.leftHere = loose.keys.length ? loose : null;
  }

  /** Stops working with the plans that are shown. */
  #putDown(): void {
    this.#engine?.stop();
    this.#engine = null;
    for (const stop of this.#stops) stop();
    this.#stops = [];
    clearTimeout(this.#check);
    clearTimeout(this.#save);
    clearTimeout(this.#again);
    this.#check = this.#save = this.#again = undefined;
    this.#firstChange = null;
    this.#tries = 0;
    this.looking = false;
  }

  /** Takes a member's plans off this browser, unless something of them is
   * here and nowhere else: then all of it waits for them. */
  #putAway(account: string): void {
    this.#putDown();
    const own: PlanStores = createPlanStores(() => account);
    const unused = new PlanSync(own, this.#site(account));
    for (const store of Object.values(own)) store.latest();
    if (!unused.allSaved() || holdsMore(own)) return;
    for (const store of Object.values(own)) store.clear();
  }

  // Signing out.

  /** Before the sign-out: the last changes go to the account first. */
  async beforeSignOut(): Promise<void> {
    if (!this.#engine || !this.#signedIn || this.#engine.allSaved()) return;
    await Promise.race([
      this.#engine.run(false),
      new Promise((done) => setTimeout(done, LAST_SAVE_MS)),
    ]);
  }

  /** The member signed out, or says that the plans shown are not theirs. */
  putAway(): void {
    const last = rememberedPlansOf();
    this.#turn += 1;
    this.#signedIn = null;
    this.question = null;
    if (last) this.#putAway(last);
    this.#show(null);
    this.waiting = false;
  }

  #heardFromAnotherTab(): void {
    if (rememberedPlansOf() === (this.shown ?? null)) return;
    // Another tab signed out or in: nothing more is sent from here before it
    // is known who is there now.
    this.#turn += 1;
    this.#signedIn = null;
    this.#putDown();
    this.shown = undefined;
    this.waiting = true;
    void this.#session.bootstrap();
  }

  // Saving, and looking what is new.

  #changed(): void {
    // Once for all that happens now, and never in the way of the change.
    this.#check ??= setTimeout(() => {
      this.#check = undefined;
      this.#afterChange();
    }, 0);
  }

  #afterChange(): void {
    if (!this.#engine) return;
    this.saved = this.#engine.allSaved();
    if (this.saved) {
      clearTimeout(this.#save);
      this.#firstChange = null;
      return;
    }
    // A change made in another tab is saved by that one.
    if (document.visibilityState === 'hidden') return;
    const now = Date.now();
    this.#firstChange ??= now;
    clearTimeout(this.#save);
    this.#save = setTimeout(
      () => void this.#run(false),
      Math.max(
        0,
        Math.min(SAVE_AFTER_MS, this.#firstChange + SAVE_WITHIN_MS - now),
      ),
    );
  }

  async #run(look: boolean): Promise<void> {
    const engine = this.#engine;
    if (!engine || this.#signedIn !== this.shown) return;
    clearTimeout(this.#save);
    clearTimeout(this.#again);
    this.#firstChange = null;
    if (look) {
      this.looking = true;
      this.#lookedAt = Date.now();
    }
    const trouble = await engine.run(look);
    if (engine !== this.#engine) return;
    if (look) this.looking = false;
    this.saved = engine.allSaved();
    this.trouble = trouble;
    if (!trouble) {
      this.#tries = 0;
      // Changed while the last of it was on its way.
      if (!this.saved) this.#changed();
      return;
    }
    if (trouble.next === 'again') {
      this.#tryAgain(() => this.#run(true));
    } else if (trouble.next !== 'nothing') {
      // The sign-in has run out, or somebody else signed in: who is there?
      this.#signedIn = null;
      if (Date.now() - this.#askedWhoAt < ASK_SITE_AGAIN_MS) return;
      this.#askedWhoAt = Date.now();
      void this.#session.bootstrap();
    }
  }

  #cameBack(): void {
    if (document.visibilityState === 'hidden') return;
    if (!this.#signedIn) {
      const { loading, error } = get(this.#session);
      if (
        !loading &&
        (error || this.onAccount) &&
        Date.now() - this.#askedWhoAt >= LOOK_AGAIN_MS
      )
        void this.#whoIsThere();
      return;
    }
    const since = Date.now() - this.#lookedAt;
    if (this.#engine) {
      if (since >= LOOK_AGAIN_MS) void this.#run(true);
    } else if (
      !this.question &&
      !this.moving &&
      !this.waiting &&
      since >= ASK_SITE_AGAIN_MS
    )
      void this.#arrived(this.#signedIn);
  }

  #leaving(): void {
    if (this.#signedIn && this.#signedIn === this.shown)
      this.#engine?.leaving();
  }

  // "Keep these 6 plans on your account?"

  /** They are the member's: moves them to the account. */
  async keep(): Promise<void> {
    const account = this.#signedIn;
    if (!account || !this.question || this.moving) return;
    const turn = this.#turn;
    this.moving = true;
    this.moveTrouble = null;
    try {
      const own =
        this.shown === account ? planStores : createPlanStores(() => account);
      // What the account has comes first, to put these beside.
      const engine =
        this.shown === account
          ? this.#engine!
          : new PlanSync(own, this.#site(account));
      const trouble = await engine.run(true);
      if (turn !== this.#turn) return;
      if (trouble && trouble.next !== 'nothing') {
        this.moveTrouble = `${trouble.words.split('. ')[0].replace(/\.$/u, '')}. Nothing was changed: they are still in this browser.`;
        return;
      }
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- only read
      const now = new Date().toISOString();
      const brought = bringOver(
        createPlanStores(() => null),
        own,
        now,
      );
      if (!brought) {
        this.moveTrouble =
          "This browser's storage is full, so they could not be moved. They are still in this browser.";
        return;
      }
      const book = own.book.latest();
      own.book.set({
        ...book,
        notices: [
          ...book.notices,
          { ...brought, kind: 'brought', id: crypto.randomUUID(), at: now },
        ],
      });
      this.question = null;
      if (this.shown === account) {
        this.leftHere = null;
        void this.#run(false);
      } else {
        engine.stop();
        void this.#open(account);
      }
    } finally {
      this.moving = false;
    }
  }

  /** They are not, or not to be on the account: they stay in this browser,
   * and show when nobody is signed in. */
  leave(): void {
    const account = this.#signedIn;
    if (!account || !this.question) return;
    const nobodys = createPlanStores(() => null);
    const book = nobodys.book.latest();
    nobodys.book.set({
      ...book,
      left: {
        ...book.left,
        [account]: looseIn(nobodys, []).keys,
      },
    });
    this.question = null;
    this.moveTrouble = null;
    if (this.shown !== account) void this.#arrived(account);
  }

  /** Asks again about the ones that were left. */
  askAgain(): void {
    if (!this.leftHere || !this.#signedIn) return;
    this.question = { ...this.leftHere, onAccount: 0 };
  }

  dismiss(notice: PlanNotice): void {
    const book = planStores.book.latest();
    planStores.book.set({
      ...book,
      notices: book.notices.filter((one) => one.id !== notice.id),
    });
  }
}

export const planAccount = new PlanAccount();
