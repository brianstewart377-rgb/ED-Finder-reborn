// What the member carries unsold and where to sell it: asked for once, and
// read by both of the Exobiology page's first views.
import {
  getExobiologyMySamples,
  getExobiologyWhereToSell,
  type ExobiologyMySamples,
  type ExobiologyWhereToSell,
} from '$lib/api/client';

/** Always made anew, and never changed. */
const atThisMoment = (): Date => new Date(Date.now());

export interface Carried {
  /** Null until it is read. */
  readonly answer: ExobiologyMySamples | null;
  readonly failed: boolean;
  /** Null until it is read, or when it could not be. */
  readonly places: ExobiologyWhereToSell | null;
  /** The places could not be read. */
  readonly nowhere: boolean;
  /** The time, for what is only true for some hours. */
  readonly now: Date;
  /** Reads what is carried, and then where to sell it if there is any. */
  ask: () => Promise<void>;
  /** Drops it all: the member has signed out, or the page is left. */
  forget: () => void;
}

export function createCarried(): Carried {
  let answer = $state.raw<ExobiologyMySamples | null>(null);
  let places = $state.raw<ExobiologyWhereToSell | null>(null);
  let failed = $state(false);
  let nowhere = $state(false);
  let asking: AbortController | null = null;
  let now = $state.raw(atThisMoment());
  $effect(() => {
    const timer = setInterval(() => (now = atThisMoment()), 60_000);
    return () => clearInterval(timer);
  });

  async function ask(): Promise<void> {
    asking?.abort();
    const mine = (asking = new AbortController());
    failed = nowhere = false;
    try {
      const found = await getExobiologyMySamples(mine.signal);
      if (mine.signal.aborted) return;
      now = atThisMoment();
      answer = found;
    } catch {
      if (!mine.signal.aborted) failed = true;
      return;
    }
    if (!answer.holdings.some((one) => one.total_cr > 0)) return;
    try {
      const found = await getExobiologyWhereToSell(mine.signal);
      if (!mine.signal.aborted) places = found;
    } catch {
      if (!mine.signal.aborted) nowhere = true;
    }
  }

  return {
    get answer() {
      return answer;
    },
    get failed() {
      return failed;
    },
    get places() {
      return places;
    },
    get nowhere() {
      return nowhere;
    },
    get now() {
      return now;
    },
    ask,
    forget() {
      asking?.abort();
      answer = null;
      places = null;
      failed = nowhere = false;
    },
  };
}
