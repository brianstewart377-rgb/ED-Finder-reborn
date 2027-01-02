// How a page that is left open beside the game hears within seconds that
// something of the member's is another than before, and asks for that alone.
//
// The site keeps a counter for each kind of thing (apps/api/src/edfinder_api/
// changes.py). Beat.svelte asks for all of them every quarter of a minute,
// once for the whole site however many parts of a page are open, and here is
// what follows from the answer. Each question says which kinds its answer goes
// with, and where one of those has gone up it is asked again:
//
//   ...whileOpen({ haul: 0, pcs: 300 })     beside a query (while-open.ts)
//   whenChanged({ sold: 60, flown: 600 }, ask)     for a page's own asking
//
// The figure is the least time in seconds between its last answer and the next
// question: 0 is with the next beat, and one that is much to read waits however
// often such a thing changes. Nothing is asked twice at once, and what is on the
// page stays until the new answer is there.
import { ApiError } from '@ed-finder/api-client/core';
import type { Query, QueryClient } from '@tanstack/svelte-query';
import { get, readonly, writable } from 'svelte/store';
import type { Changes } from './generated/types.gen';

/** As the site names them; what each means is said there (changes.py). */
export const KINDS = [
  'place',
  'flown',
  'sold',
  'haul',
  'carriers',
  'stops',
  'marks',
  'plans',
  'notes',
  'pcs',
  'mined',
] as const;
/** Who of theirs is playing is no counter: it can change by time going on alone.
 * The site says it as a text, which is compared in the same way. */
export type Kind = (typeof KINDS)[number] | 'playing';
const EVERY: readonly Kind[] = [...KINDS, 'playing'];
/** Whether this is another than it was. */
const isOther = (kind: Kind, before: Changes, said: Changes): boolean =>
  kind === 'playing'
    ? (before.playing ?? '') !== (said.playing ?? '')
    : (before.counts[kind] ?? 0) !== (said.counts[kind] ?? 0);
/** The kinds an answer goes with, and how many seconds old it has to be. */
export type Goes = Readonly<Partial<Record<Kind, number>>>;

const MINUTE = 60_000;
/** What the counters cannot tell (another program has written it, or only the
 * clock has changed it) is on a page this long at most. */
export const AT_LEAST_EVERY_MS = 15 * MINUTE;
/** One that failed is asked again after this long, though nothing changes. */
const FAILED_AGAIN_MS = MINUTE;
/** The API has been started anew, and its counters say nothing of before: all is
 * asked once, and no oftener than this should it go on starting. */
const ANEW_MS = MINUTE;
/** A site from before the counters: as often as the pages asked then. */
const NO_COUNTERS_MS = 2 * MINUTE;
/** Coming back is told twice, by the tab and by the window. */
const JUST_NOW_MS = 2_000;

/** A question of a page that is open. */
interface Open {
  /** What it is known by here. */
  it: object;
  goes: Goes;
  /** When it was answered last, or failed. */
  at: number;
  asking: boolean;
  /** It failed, and may well be answered the next time. */
  failed: boolean;
  /** Nothing is wrong with the answer there is. */
  well: boolean;
  ask: () => void;
}
/** It is to be asked again, from `due` on, for a change that no answer from
 * before the next one can have. */
type Owed = Readonly<{ due: number; at: number; asking: boolean }>;

/** What the site was last heard to say, for the line that says it does not
 * answer (NotAnswered). */
export interface Heard {
  /** What the last beat came back with; null when it was answered. */
  trouble: unknown;
  /** When that was, and when one was answered last; 0 for never. */
  at: number;
  since: number;
}
const silence: Heard = { trouble: null, at: 0, since: 0 };
const last = writable<Heard>(silence);
export const heard = readonly(last);

let known: (Changes & { account: string }) | null = null;
/** The sign-in had ended at the last beat, and every page has been told. */
let ended = false;
/** Each with how it is asked for a beat. */
const clients = new Map<QueryClient, () => Promise<unknown>>();
const others = new Map<() => Open, (olderThan: number) => void>();
let owed = new WeakMap<object, Owed>();
let sure = new WeakMap<object, number>();

/** For a query: the kinds its answer goes with. */
export const goesWith = (goes: Goes) => ({ meta: { goes } });

/** Several parts of a page can have the same question, each with what it goes
 * with: the least of them is taken. */
function goesOf(query: Query): Goes {
  const all: Partial<Record<Kind, number>> = {};
  for (const { meta } of [query, ...query.observers.map((one) => one.options)])
    for (const [kind, seconds] of Object.entries((meta?.goes ?? {}) as Goes))
      all[kind as Kind] = Math.min(all[kind as Kind] ?? Infinity, seconds);
  return all;
}
/** It is no use asking again for what is not there, or for one signed out. */
const mayPass = (error: unknown): boolean =>
  !(error instanceof ApiError) || error.status === 429 || error.status >= 500;

const queriesOf = (client: QueryClient): Open[] =>
  client
    .getQueryCache()
    .getAll()
    .map((query) => ({
      it: query,
      goes: goesOf(query),
      at: Math.max(query.state.dataUpdatedAt, query.state.errorUpdatedAt),
      asking: query.state.fetchStatus !== 'idle',
      failed:
        query.isActive() &&
        query.state.status === 'error' &&
        mayPass(query.state.error),
      well: query.state.status === 'success' && !query.state.isInvalidated,
      // One that no open part has is only marked: it is asked once it has.
      ask: () =>
        void client.invalidateQueries(
          { predicate: (one) => one === query },
          { cancelRefetch: false },
        ),
    }));

/** Asks what goes with these kinds, or notes that it is to be asked. `gap`: the
 * least time since its last answer, from what it says for each of them. */
function follow(
  changed: readonly Kind[],
  asked: number,
  gap = (seconds: number[]) => Math.min(...seconds) * 1000,
): void {
  const now = Date.now();
  for (const one of [
    ...[...clients.keys()].flatMap(queriesOf),
    ...[...others.keys()].map((open) => open()),
  ]) {
    const { it, goes, at, asking } = one;
    if (Object.keys(goes).length === 0) continue;
    let debt = owed.get(it);
    // Answered since: paid, unless that was asked before the change was known.
    if (debt && at > debt.at)
      debt = debt.asking ? { ...debt, at, asking } : undefined;
    const gaps = changed.flatMap((kind) => goes[kind] ?? []);
    const dues = [
      ...(debt ? [debt.due] : []),
      ...(gaps.length ? [at + gap(gaps)] : []),
      ...(one.failed && !debt ? [at + FAILED_AGAIN_MS] : []),
    ];
    if (dues.length === 0) {
      owed.delete(it);
      if (!asking && one.well) sure.set(it, asked);
      continue;
    }
    const due = Math.min(...dues);
    if (due > now || asking)
      owed.set(
        it,
        gaps.length || !debt ? { due, at, asking } : { ...debt, due },
      );
    else {
      owed.delete(it);
      one.ask();
    }
  }
}

/** The member has just signed in, or the page has been loaded: what is asked from
 * here on is as new as these counters. */
export function begin(account: string, said: Changes): void {
  if (known?.account === account) return hear(account, said);
  forget();
  known = { ...said, account };
}

/** The site has said what has changed of this member's. `asked`: when it was
 * asked, by this computer's clock. */
export function hear(account: string, said: Changes, asked = Date.now()): void {
  const before = known?.account === account ? known : null;
  const back = ended;
  known = { ...said, account };
  ended = false;
  if (back) follow(EVERY, asked, () => 0);
  else if (!before || before.start !== said.start)
    follow(EVERY, asked, (seconds) =>
      Math.max(Math.min(...seconds) * 1000, ANEW_MS),
    );
  else
    follow(
      EVERY.filter((kind) => isOther(kind, before, said)),
      asked,
    );
  const at = Date.now();
  last.set({ trouble: null, at, since: at });
}

/** It could not say. */
export function missed(error: unknown): void {
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 404)
    // An older site, which has no counters.
    follow(EVERY, 0, (seconds) =>
      Math.max(Math.max(...seconds) * 1000, NO_COUNTERS_MS),
    );
  else if (status === 401 && !ended) {
    // Each part of the page has to be told that the sign-in has ended.
    ended = true;
    follow(EVERY, 0, () => 0);
  }
  last.update(({ since }) =>
    status === 404 ? silence : { trouble: error, at: Date.now(), since },
  );
}

/** Nobody is signed in, or somebody else. */
export function forget(): void {
  known = null;
  ended = false;
  owed = new WeakMap();
  sure = new WeakMap();
  last.set(silence);
}

/** The queries of this client go along, until it is told to stop. `beat` asks the
 * site what has changed. */
export function follows(
  client: QueryClient,
  beat: () => Promise<unknown>,
): () => void {
  clients.set(client, beat);
  return () => clients.delete(client);
}

/** The member has come back to the page: what has changed meanwhile, at once. */
export async function lookNow(): Promise<void> {
  if (Date.now() - get(last).since >= JUST_NOW_MS)
    await Promise.allSettled([...clients.values()].map((beat) => beat()));
}
/** And after that, as the library does with its queries: what has not been asked
 * for long. */
export function lookAtTheOld(): void {
  for (const again of others.values()) again(AT_LEAST_EVERY_MS / 2);
}

/** For what a page asks by its own hand. `ask` is called once something of these
 * kinds has changed; where it gives false, or fails, once more in a minute.
 * Also now and then without a change, as every query. */
export function whenChanged(goes: Goes, ask: () => unknown): () => void {
  const it = {};
  let at = Date.now();
  let asking = false;
  let failed = false;
  async function run(): Promise<void> {
    asking = true;
    try {
      failed = (await ask()) === false;
    } catch {
      failed = true;
    }
    at = Date.now();
    asking = false;
  }
  const open = (): Open => ({
    it,
    goes,
    at,
    asking,
    failed,
    well: true,
    ask: () => void run(),
  });
  const again = (olderThan: number) => {
    if (!asking && Date.now() - at >= olderThan) void run();
  };
  others.set(open, again);
  const timer = setInterval(() => {
    if (document.visibilityState === 'visible') again(AT_LEAST_EVERY_MS);
  }, MINUTE);
  return () => {
    others.delete(open);
    clearInterval(timer);
  };
}

/** Up to when a query's answer is known to hold, though it was not asked again:
 * the site has said since that nothing has changed. 0 where it has not. */
export function sureOf(
  client: QueryClient,
  queryKey: readonly unknown[],
): number {
  const query = client.getQueryCache().find({ queryKey, exact: true });
  return (query && sure.get(query)) ?? 0;
}
