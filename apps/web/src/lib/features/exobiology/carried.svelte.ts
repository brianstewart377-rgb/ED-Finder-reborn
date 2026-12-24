// What the member carries unsold and where to sell it: one answer, read by both
// of the Exobiology page's first views. "If you die now you lose 108 M" is only
// true until the next sale, so a page that is left open asks again by itself.
import {
  getExobiologyMySamples,
  getExobiologyWhereToSell,
  type ExobiologyMySamples,
  type ExobiologyWhereToSell,
} from '$lib/api/client';
import { onComingBack, signInEnded } from '$lib/api/while-open';
import { carriedBy } from './selling';

const MINUTE = 60_000;
/** While the page is in view. All of the member's scans are read for it: no
 * oftener than this. */
const AGAIN_EVERY_MS = 10 * MINUTE;
/** Read longer ago than this, it is asked again as they come back to the page. */
const OLD_MS = 5 * MINUTE;

/** Always made anew, and never changed. */
const atThisMoment = (): Date => new Date(Date.now());

export interface Carried {
  /** Null until it is read. */
  readonly answer: ExobiologyMySamples | null;
  readonly failed: boolean;
  /** What it came back with last, where it was asked in vain. */
  readonly trouble: unknown;
  /** Where to sell what a commander carries, from where they were last seen,
   * by their Frontier ID; with null, what more than one carry. Null until it is
   * read (`look`), and 'not read' when it could not be. */
  readonly places: (
    commander: string | null,
  ) => ExobiologyWhereToSell | 'not read' | null;
  /** Reads those, once. */
  look: (commander: string | null) => Promise<void>;
  /** Reads again what `look` has read: they are somewhere else now. */
  lookAgain: () => void;
  /** The time, for what is only true for some hours. */
  readonly now: Date;
  /** Reads what is carried, and then where to sell it if there is any. */
  ask: () => Promise<void>;
  /** Takes an answer that came another way: what they said has changed it. */
  take: (answer: ExobiologyMySamples) => Promise<void>;
  /** Drops it all: the member has signed out, or the page is left. */
  forget: () => void;
}

export function createCarried(
  /** Whose place is gone by, by their Frontier ID, for what more than one of
   * them carry. */
  fromWhom: () => string | null = () => null,
): Carried {
  let answer = $state.raw<ExobiologyMySamples | null>(null);
  let places = $state.raw<
    Readonly<Record<string, ExobiologyWhereToSell | 'not read'>>
  >({});
  let failed = $state(false);
  let trouble = $state.raw<unknown>(null);
  let asking: AbortController | null = null;
  /** Whose places were asked for since what they carry was. */
  let looked: readonly string[] = [];
  /** The newest question for each: an older one that comes later is dropped. */
  const newest: Record<string, symbol> = {};
  let now = $state.raw(atThisMoment());
  /** When it was asked last, answered or not. */
  let askedAt = 0;
  /** It is being asked by itself, and they were seen elsewhere meanwhile. */
  let quietly = false;
  let jumped = false;
  $effect(() => {
    const timer = setInterval(() => {
      now = atThisMoment();
      if (document.visibilityState === 'visible') again(AGAIN_EVERY_MS);
    }, MINUTE);
    const stop = onComingBack(() => {
      now = atThisMoment();
      again(OLD_MS);
    });
    return () => {
      clearInterval(timer);
      stop();
    };
  });

  /** Asks by itself: what they carry, and then where to sell it. What is on the
   * page stays until there is something to take its place, and when the site
   * does not answer. */
  function again(after: number): void {
    const mine = asking;
    if (!mine || answer === null || quietly) return;
    if (Date.now() - askedAt < after) return;
    quietly = true;
    jumped = false;
    askedAt = Date.now();
    void getExobiologyMySamples(mine.signal)
      .then((found) => {
        // Unless they have asked themselves meanwhile, or said something.
        if (mine.signal.aborted) return;
        quietly = false;
        looked = [];
        void show(found);
      })
      .catch((cause) => {
        if (mine.signal.aborted) return;
        quietly = false;
        trouble = cause;
        if (jumped && !signInEnded(cause)) lookAgain();
      })
      .finally(() => (quietly = false));
  }

  function lookAgain(): void {
    // Where to sell comes after what they carry, once.
    if (quietly) {
      jumped = true;
      return;
    }
    const before = looked;
    looked = [];
    for (const whose of before) void look(whose || null);
  }

  async function look(commander: string | null): Promise<void> {
    const mine = asking;
    const whose = commander ?? '';
    if (!mine || looked.includes(whose)) return;
    looked = [...looked, whose];
    const question = Symbol(whose);
    newest[whose] = question;
    const found = await getExobiologyWhereToSell(
      commander ?? fromWhom(),
      mine.signal,
    ).catch(() => places[whose] ?? ('not read' as const));
    if (!mine.signal.aborted && newest[whose] === question)
      places = { ...places, [whose]: found };
  }

  /** What is asked from now on. An answer to what was asked before is dropped. */
  function begin(): AbortSignal {
    asking?.abort();
    asking = new AbortController();
    askedAt = Date.now();
    looked = [];
    failed = false;
    trouble = null;
    return asking.signal;
  }

  async function show(found: ExobiologyMySamples): Promise<void> {
    now = atThisMoment();
    answer = found;
    trouble = null;
    // All of them together come first.
    const [everybody] = found.holdings;
    if (everybody && everybody.total_cr > 0)
      await look(carriedBy(found, everybody));
  }

  async function ask(): Promise<void> {
    const signal = begin();
    let found: ExobiologyMySamples;
    try {
      found = await getExobiologyMySamples(signal);
    } catch (cause) {
      if (signal.aborted) return;
      failed = true;
      trouble = cause;
      return;
    }
    if (!signal.aborted) await show(found);
  }

  return {
    get answer() {
      return answer;
    },
    get failed() {
      return failed;
    },
    get trouble() {
      return trouble;
    },
    places: (commander) => places[commander ?? ''] ?? null,
    look,
    lookAgain,
    get now() {
      return now;
    },
    ask,
    async take(found) {
      begin();
      await show(found);
    },
    forget() {
      asking?.abort();
      asking = null;
      answer = null;
      places = {};
      failed = false;
      trouble = null;
    },
  };
}
