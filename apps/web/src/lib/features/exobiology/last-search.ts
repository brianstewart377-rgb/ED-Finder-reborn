// The last answer on the Exobiology page, held in memory while the member
// looks at it on the map, so that it is still there when they come back.
// Nothing is kept past a reload: where they are will have changed.
//
// And when a page looks by itself from where they are: Exobiology, and the front
// page while they explore. Both have the one answer, so that nothing is asked twice.
import type { AutocompleteSystem, ExobiologyTargets } from '$lib/api/client';
import { isLately, type Seen } from '$lib/features/last-seen/last-seen';
import type { Chosen } from '$lib/features/last-seen/whose-place';
import type { Whose } from './codex-mark';
import type { GoodOrder } from './good-order';

/** Whose the list is. */
export type Begun = Chosen &
  Readonly<{
    /** Something on it has been pressed, or they have flown to one of it. */
    pressed: boolean;
    /** The system whose name they copied last, by its number: they fly there. */
    headed?: string;
  }>;

export type LastSearch = Readonly<{
  account: string;
  answer: ExobiologyTargets;
  /** When it came. */
  now: Date;
  start: AutocompleteSystem | null;
  /** The system the page has put in the box itself. */
  filled: string | null;
  /** It was looked for from there, and not from a start they typed. */
  follows: boolean;
  /** The commander it was found for, and whether they fly along it. */
  begun: Begun;
  species: string;
  /** Only what would be new in their codex was asked for. */
  onlyNew?: boolean;
  /** Whose codex it was asked with; null for all of theirs together. */
  codexOf?: Whose | null;
  order: GoodOrder | null;
}>;

/** With the list of another one of theirs, where they were flying along that one
 * when the page went over to this. */
type Held = LastSearch & Readonly<{ aside: LastSearch | null }>;

/** Between two searches that the page makes by itself: it is the largest
 * question it asks. */
export const BY_ITSELF_EVERY_MS = 2 * 60_000;

let held: Held | null = null;
/** Where the page has looked from last since it was loaded, and for whom. */
let looked: Readonly<{ account: string; from: string; at: number }> | null =
  null;

export function rememberSearch(search: Held | null): void {
  held = search;
}

/** Only for the account that asked. */
export const lastSearch = (account: string | undefined): Held | null =>
  held && held.account === account ? held : null;

/** They are flying along it: something of it was pressed, or they have come to one
 * of its systems. */
export function pressedIt(): void {
  if (held && !held.begun.pressed)
    held = { ...held, begun: { ...held.begun, pressed: true } };
}

/** The site is asked for targets from here. What comes back takes that back, for a
 * page that is left before the answer: the next one may ask then. */
export function lookedFrom(
  account: string | undefined,
  from: string,
): () => void {
  const before = looked;
  const now = { account: account ?? '', from, at: Date.now() };
  looked = now;
  return () => {
    if (looked === now) looked = before;
  };
}

/** Whether the page may look by itself from here now: once from each place,
 * also where no answer came, and not twice in two minutes; or `atOnce`, for
 * another commander. */
export function mayLookFrom(
  account: string | undefined,
  from: string,
  atOnce = false,
): boolean {
  if (looked?.account !== (account ?? '')) return true;
  return (
    looked.from !== from &&
    (atOnce || Date.now() - looked.at >= BY_ITSELF_EVERY_MS)
  );
}

/** THE RULE of looking by itself from where somebody is now: they were seen there
 * lately, their jump range is known, the list there is is not being flown, and it is
 * another place than the last time. `over`: the list is for another one of theirs. */
export const looksByItself = (
  account: string | undefined,
  seen: Seen,
  rangeLy: number | null,
  inUse: boolean,
  over = false,
): boolean =>
  (!inUse || over) &&
  isLately(seen, Date.now()) &&
  rangeLy !== null &&
  mayLookFrom(account, seen.system.id64, over);

/** The member has signed out. */
export function forgetSearch(): void {
  held = looked = null;
}
