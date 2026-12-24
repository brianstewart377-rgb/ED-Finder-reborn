// Whose place is gone by, for a member with two commanders: whoever flew last,
// until a name is pressed. It is a choice of its own. Whose samples or builds
// they look at (commanderShown) says nothing of who is flying.
//
// A pick is kept for this tab only, and lapses by itself (`holds` in
// last-seen.ts), so that no page sticks to one who has stopped flying.
import { writable } from 'svelte/store';

export type Picked = Readonly<{
  /** The commander, by their Frontier ID. */
  fid: string;
  /** When the name was pressed. */
  at: number;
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
    const { fid, at } = kept as Partial<Picked>;
    return typeof fid === 'string' && typeof at === 'number'
      ? { fid, at }
      : null;
  } catch {
    return held;
  }
}

const { subscribe, set } = writable<Picked | null>(null, (now) => now(read()));

export const whosePlace = {
  subscribe,
  /** One of them, or null for whoever flew last. */
  pick(fid: string | null): void {
    held = fid === null ? null : { fid, at: Date.now() };
    try {
      if (held) sessionStorage.setItem(STORED_AS, JSON.stringify(held));
      else sessionStorage.removeItem(STORED_AS);
    } catch {
      // Blocked or full: it is still held here.
    }
    set(held);
  },
};
