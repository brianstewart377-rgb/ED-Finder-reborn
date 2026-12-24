// The asking on the Haul page: the member's builds and what they come to, at the
// first look, at a press, after a tick, and by itself while the page is open.
// Which builds count is asked with it, as the site adds them up.
import { onDestroy, onMount, untrack } from 'svelte';
import { fromStore } from 'svelte/store';
import { ApiError } from '@ed-finder/api-client/core';
import { getHaul, type HaulAnswer } from '$lib/api/client';
import { onComingBack } from '$lib/api/while-open';
import { lookWhileOpen } from '$lib/marks/account-marks';
import {
  buildChoices,
  buildMarks,
  buildsPutBack,
  countBuilds,
  putBuildsBack,
  ticksInWords,
} from './build-marks';
import { addsUpWanted, countedIds, type CountChoices } from './haul';
import { isEveryBuild, withPutBack } from './put-back';
import { tickedIds } from './sharing';

/** Always made anew, and never changed. */
const atThisMoment = (): Date => new Date(Date.now());

// The boxes a member types into. A tick box or a drop-down keeps the focus
// once it has been clicked, but nothing is being typed in it: counting those
// would stop the page asking again until the member clicked somewhere else.
const TEXT_BOXES = [
  'text',
  'search',
  'number',
  'email',
  'url',
  'tel',
  'password',
];

function explain(cause: unknown): string {
  if (cause instanceof ApiError) {
    const detail =
      cause.body && typeof cause.body === 'object' && 'detail' in cause.body
        ? (cause.body as { detail: unknown }).detail
        : null;
    if (typeof detail === 'string') return detail;
    // A page in place of an answer (Cloudflare's, when the site is down):
    // say so plainly rather than show the page's text.
    return 'The site could not be reached. Try again in a minute.';
  }
  return cause instanceof Error ? cause.message : String(cause);
}

export type HaulAsking = ReturnType<typeof createHaulAsking>;

export function createHaulAsking({
  onread,
  onagain,
}: {
  /** The builds have been read: what is being looked at may be gone. */
  onread: () => void;
  /** The page asks again by itself: what else is to be asked with it. */
  onagain: () => void;
}) {
  let given = $state.raw<HaulAnswer | null>(null);
  // The finished builds the member has put back in the list.
  const back = fromStore(buildsPutBack);
  const putBack = $derived(back.current);
  const answer = $derived(given && withPutBack(given, putBack));
  let loading = $state(false);
  // True from a tick (or showing other sites) until the site has added the
  // builds up again, so a table that is still the old one is not read as the
  // new total.
  let adding = $state(false);
  let notReady = $state(false);
  let problem = $state<string | null>(null);
  // What the page's own asking came back with when it failed, and when the
  // site answered last.
  let trouble = $state.raw<unknown>(null);
  let troubleAt = $state(0);
  let answeredAt = $state(0);
  let generation = 0;
  // What the member has ticked or unticked, kept on their account. The last
  // total was asked for with these.
  lookWhileOpen(buildMarks);
  const kept = fromStore(buildChoices);
  const choices = $derived<CountChoices>(kept.current);
  let addedWith = '';
  // When the builds were read from the site, for "not read for a fortnight".
  let now = $state.raw(atThisMoment());

  // Once any of the member's claims is known, the site lists only the builds
  // in systems they have claimed, so everything here is theirs to list.
  const builds = $derived(answer?.builds ?? []);
  // The builds other members share with this one: listed apart, and counted
  // only once they are ticked. The site keeps those ticks.
  const shared = $derived(answer?.shared ?? []);
  const ticked = $derived(tickedIds(shared));
  const counted = $derived([...countedIds(builds, choices, now), ...ticked]);

  /** The site has answered: no trouble from before is so any longer. */
  function answered(): void {
    answeredAt = Date.now();
    trouble = null;
    problem = null;
  }

  /** Asks the site again. A quiet one (the page doing it by itself) shows
   * nothing while it waits, and what is on screen stays when it fails. That is
   * only said once it goes on (NotAnswered). */
  async function refresh(quiet = false): Promise<void> {
    const mine = ++generation;
    if (!quiet) {
      loading = true;
      problem = null;
    }
    // What was ticked on another device since, asked for beside the rest.
    const ticks = buildMarks.look();
    try {
      // Every open build is listed, but the total adds up only those that
      // count. They are nearly always the ones that counted last time, so
      // those are asked for at once.
      const listed = answer?.builds ?? [];
      const last = [...countedIds(listed, choices, atThisMoment()), ...ticked];
      const every = [
        ...(given?.builds ?? []),
        ...shared.filter((build) => build.helping),
      ];
      const asked = isEveryBuild(last, { builds: every }) ? undefined : last;
      let next = await (asked ? getHaul(undefined, asked) : getHaul());
      await ticks;
      if (mine !== generation) return;
      addedWith = ticksInWords(choices, putBack);
      const when = atThisMoment();
      // Asked again only where that was not it: at the first look, or when the
      // list of builds, or how old one's reading is, has changed. A finished
      // one the member put back counts too, and is in the total only when it is
      // asked for. Of the builds shared with them, the ticked ones count.
      const shownNow = withPutBack(next, putBack).builds;
      const theirs = next.shared ?? [];
      const wanted = [
        ...countedIds(shownNow, choices, when),
        ...tickedIds(theirs),
      ];
      const added = asked
        ? [...shownNow, ...theirs]
        : [...next.builds, ...theirs.filter((build) => build.helping)];
      if (!addsUpWanted(added, asked, wanted)) {
        next = await getHaul(undefined, wanted);
        if (mine !== generation) return;
      }
      now = when;
      given = next;
      answered();
      // One put back is finished no longer by what the site says now, or gone.
      const still = putBack.filter((id) =>
        next.finished?.some((build) => build.market_id === id),
      );
      if (still.length < putBack.length)
        void putBuildsBack(
          putBack.filter((id) => !still.includes(id)),
          false,
        );
      addedWith = ticksInWords(choices, putBack);
      notReady = false;
      onread();
    } catch (cause) {
      if (mine !== generation) return;
      if (quiet) {
        trouble = cause;
        troubleAt = Date.now();
      } else if (cause instanceof ApiError && cause.status === 503)
        notReady = true;
      else problem = explain(cause);
    } finally {
      if (mine === generation) {
        // The newest question has been answered, whatever it was: an older
        // Refresh it overtook is not coming back to clear its own flag.
        adding = false;
        loading = false;
      }
    }
  }

  // While the page is open and in view it asks again every half minute, and
  // when the member comes back to it, so what the plugin has just sent shows
  // without pressing Refresh. Not while they are typing in a box.
  const AGAIN_EVERY_MS = 30_000;
  /** Not when they have gone back to the game and left the cursor in one: the
   * page beside it would stand still for the evening. */
  function typing(): boolean {
    const active = document.activeElement;
    return (
      document.hasFocus() &&
      (active instanceof HTMLTextAreaElement ||
        (active instanceof HTMLInputElement &&
          TEXT_BOXES.includes(active.type)))
    );
  }
  /** Coming back to the tab is told twice, by the tab and by the window; and
   * somebody who goes to and fro between the game and the page comes back all
   * the time. */
  const NOT_AGAIN_MS = 10_000;
  let askedAgainAt = 0;
  function askAgain(): void {
    if (
      Date.now() - askedAgainAt < NOT_AGAIN_MS ||
      answer === null ||
      loading ||
      document.visibilityState !== 'visible' ||
      typing()
    )
      return;
    askedAgainAt = Date.now();
    void refresh(true);
    onagain();
  }
  onMount(() => {
    const timer = setInterval(askAgain, AGAIN_EVERY_MS);
    const stop = onComingBack(askAgain);
    return () => {
      clearInterval(timer);
      stop();
    };
  });

  /** Ticks or unticks builds (one, or all of a system's), keeps the choice,
   * and adds up again once. */
  async function count(marketIds: number[], on: boolean): Promise<void> {
    void countBuilds(marketIds, on);
    addedWith = ticksInWords(choices, putBack);
    const mine = ++generation;
    adding = true;
    try {
      const next = await getHaul(undefined, counted);
      if (mine !== generation) return;
      given = next;
      answered();
    } catch (cause) {
      if (mine !== generation) return;
      problem = explain(cause);
    } finally {
      if (mine === generation) {
        adding = false;
        loading = false;
      }
    }
  }

  // Ticked on another device, or in another tab: what is on the page is not
  // the total of that.
  $effect(() => {
    const ticks = ticksInWords(choices, putBack);
    untrack(() => {
      if (given && ticks !== addedWith) void refresh(true);
    });
  });

  onDestroy(() => {
    generation += 1;
  });

  return {
    /** What the site said last, with the builds the member put back; null until
     * it has. */
    get answer() {
      return answer;
    },
    get builds() {
      return builds;
    },
    get shared() {
      return shared;
    },
    get putBack() {
      return putBack;
    },
    /** The market numbers of the shared builds that count, and of all. */
    get ticked() {
      return ticked;
    },
    get counted() {
      return counted;
    },
    get now() {
      return now;
    },
    get loading() {
      return loading;
    },
    get adding() {
      return adding;
    },
    get notReady() {
      return notReady;
    },
    get problem() {
      return problem;
    },
    get trouble() {
      return trouble;
    },
    get troubleAt() {
      return troubleAt;
    },
    get answeredAt() {
      return answeredAt;
    },
    refresh,
    count,
    /** The member has signed out. */
    forget(): void {
      given = null;
    },
  };
}
