// Whose place is gone by, for a member with two commanders. A name that is
// pressed goes first. It is a choice of its own: whose samples or builds they
// look at (commanderShown) says nothing of who is flying. While none is pressed
// the page stays with the commander it went by last, whoever else is seen.
//
// Both lapse by themselves (`stays` in last-seen.ts), so that no page sticks to
// one who has stopped flying. A pick is kept for this tab, over a reload too.
// The other is not: a reload begins afresh with whoever was seen last.
import { writable } from 'svelte/store';

export type Picked = Readonly<{
  /** The commander, by their Frontier ID. */
  fid: string;
  /** When the name was pressed. */
  at: number;
  /** They had stopped flying already, and were chosen all the same: that they
   * have stopped does not end it. */
  anyway?: boolean;
}>;

/** Something that was begun for one commander: a list of targets, a trip. */
export type Begun = Readonly<{
  /** Whose it is, by their Frontier ID. */
  fid: string | null;
  /** When it was asked for, or something of it was pressed last; nought for one
   * that came by itself. */
  at: number;
  /** Something of it has been pressed. */
  pressed: boolean;
  /** As above. */
  anyway?: boolean;
}>;

const STORED_AS = 'ed-finder:whose-place:v1';
/** For a tab whose storage is blocked. */
let held: Picked | null = null;

function read(): Picked | null {
  try {
    const kept: unknown = JSON.parse(
      sessionStorage.getItem(STORED_AS) ?? 'null',
    );
    if (kept === null || typeof kept !== 'object') return null;
    const { fid, at, anyway } = kept as Partial<Picked>;
    return typeof fid === 'string' && typeof at === 'number'
      ? { fid, at, anyway: anyway === true }
      : null;
  } catch {
    return held;
  }
}

/** The commander the page stays with while no name is pressed. */
export const staysWith = writable<Begun | null>(null);

const { subscribe, set } = writable<Picked | null>(null, (now) => now(read()));

export const whosePlace = {
  subscribe,
  /** One of them, or null for whoever flew last. */
  pick(fid: string | null, anyway = false): void {
    staysWith.set(null);
    held = fid === null ? null : { fid, at: Date.now(), anyway };
    try {
      if (held) sessionStorage.setItem(STORED_AS, JSON.stringify(held));
      else sessionStorage.removeItem(STORED_AS);
    } catch {
      // Blocked or full: it is still held here.
    }
    set(held);
  },
};
