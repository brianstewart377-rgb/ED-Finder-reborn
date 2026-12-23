// What the member carries unsold and where to sell it: asked for once, and
// read by both of the Exobiology page's first views.
import {
  getExobiologyMySamples,
  getExobiologyWhereToSell,
  type ExobiologyMySamples,
  type ExobiologyWhereToSell,
} from '$lib/api/client';
import { carriedBy } from './selling';

/** Always made anew, and never changed. */
const atThisMoment = (): Date => new Date(Date.now());

export interface Carried {
  /** Null until it is read. */
  readonly answer: ExobiologyMySamples | null;
  readonly failed: boolean;
  /** Where to sell what a commander carries, from where they were last seen,
   * by their Frontier ID; with null, what more than one carry. Null until it is
   * read (`look`), and 'not read' when it could not be. */
  readonly places: (
    commander: string | null,
  ) => ExobiologyWhereToSell | 'not read' | null;
  /** Reads those, once. */
  look: (commander: string | null) => Promise<void>;
  /** The time, for what is only true for some hours. */
  readonly now: Date;
  /** Reads what is carried, and then where to sell it if there is any. */
  ask: () => Promise<void>;
  /** Drops it all: the member has signed out, or the page is left. */
  forget: () => void;
}

export function createCarried(): Carried {
  let answer = $state.raw<ExobiologyMySamples | null>(null);
  let places = $state.raw<
    Readonly<Record<string, ExobiologyWhereToSell | 'not read'>>
  >({});
  let failed = $state(false);
  let asking: AbortController | null = null;
  /** Whose places were asked for since what they carry was. */
  let looked: readonly string[] = [];
  let now = $state.raw(atThisMoment());
  $effect(() => {
    const timer = setInterval(() => (now = atThisMoment()), 60_000);
    return () => clearInterval(timer);
  });

  async function look(commander: string | null): Promise<void> {
    const mine = asking;
    const whose = commander ?? '';
    if (!mine || looked.includes(whose)) return;
    looked = [...looked, whose];
    const found = await getExobiologyWhereToSell(commander, mine.signal).catch(
      () => places[whose] ?? ('not read' as const),
    );
    if (!mine.signal.aborted) places = { ...places, [whose]: found };
  }

  async function ask(): Promise<void> {
    asking?.abort();
    const mine = (asking = new AbortController());
    looked = [];
    failed = false;
    try {
      const found = await getExobiologyMySamples(mine.signal);
      if (mine.signal.aborted) return;
      now = atThisMoment();
      answer = found;
    } catch {
      if (!mine.signal.aborted) failed = true;
      return;
    }
    // All of them together come first.
    const [everybody] = answer.holdings;
    if (everybody && everybody.total_cr > 0)
      await look(carriedBy(answer, everybody));
  }

  return {
    get answer() {
      return answer;
    },
    get failed() {
      return failed;
    },
    places: (commander) => places[commander ?? ''] ?? null,
    look,
    get now() {
      return now;
    },
    ask,
    forget() {
      asking?.abort();
      asking = null;
      answer = null;
      places = {};
      failed = false;
    },
  };
}
