// Whose place is gone by, for a member with two commanders. A name that is
// pressed goes first. It is a choice of its own: whose samples or builds they
// look at (commanderShown) says nothing of who is flying. While none is pressed
// the page stays with the commander it went by last, whoever else is seen.
//
// Both are over once that one has stopped and another one plays (`staysWith` in
// last-seen.ts). A pick is kept for this tab, over a reload too. The other is not:
// a reload begins afresh.
import { writable } from 'svelte/store';

export type Chosen = Readonly<{
  /** The commander, by their Frontier ID. */
  fid: string | null;
  /** Who played then (`chooses` in last-seen.ts); empty where nobody has pressed
   * anything for it. */
  during: string;
}>;

const STORED_AS = 'ed-finder:whose-place:v2';
/** For a tab whose storage is blocked. */
let held: Chosen | null = null;

function read(): Chosen | null {
  try {
    const kept: unknown = JSON.parse(
      sessionStorage.getItem(STORED_AS) ?? 'null',
    );
    if (kept === null || typeof kept !== 'object') return null;
    const { fid, during } = kept as Partial<Chosen>;
    return typeof fid === 'string' && typeof during === 'string'
      ? { fid, during }
      : null;
  } catch {
    return held;
  }
}

/** The commander the page stays with while no name is pressed. */
export const pageStays = writable<Chosen | null>(null);

const { subscribe, set } = writable<Chosen | null>(null, (now) => now(read()));

export const whosePlace = {
  subscribe,
  /** One of them, or null for whoever plays. */
  pick(chosen: Chosen | null): void {
    pageStays.set(null);
    held = chosen;
    try {
      if (held) sessionStorage.setItem(STORED_AS, JSON.stringify(held));
      else sessionStorage.removeItem(STORED_AS);
    } catch {
      // Blocked or full: it is still held here.
    }
    set(held);
  },
};
