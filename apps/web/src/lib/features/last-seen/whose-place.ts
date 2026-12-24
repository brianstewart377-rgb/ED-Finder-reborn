// Whose place is gone by, for a member with two commanders. A name that is
// pressed goes first. It is a choice of its own: whose samples or builds they
// look at (commanderShown) says nothing of who is flying. While none is pressed
// a tab stays with the commander it went by last, whoever else is seen.
//
// Both are kept for this tab only, over a reload too, and lapse by themselves
// (`stays` in last-seen.ts), so that no page sticks to one who has stopped
// flying.
import { writable } from 'svelte/store';

export type Picked = Readonly<{
  /** The commander, by their Frontier ID. */
  fid: string;
  /** When the name was pressed. */
  at: number;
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
}>;

function keptInTheTab<What>(
  storedAs: string,
  /** What was stored, or null where it is no such thing. */
  known: (kept: Partial<Record<string, unknown>>) => What | null,
) {
  /** For a tab whose storage is blocked. */
  let held: What | null = null;
  function read(): What | null {
    try {
      const kept: unknown = JSON.parse(
        sessionStorage.getItem(storedAs) ?? 'null',
      );
      return kept === null || typeof kept !== 'object' ? null : known(kept);
    } catch {
      return held;
    }
  }
  const { subscribe, set } = writable<What | null>(null, (now) => now(read()));
  return {
    subscribe,
    set(what: What | null): void {
      held = what;
      try {
        if (held) sessionStorage.setItem(storedAs, JSON.stringify(held));
        else sessionStorage.removeItem(storedAs);
      } catch {
        // Blocked or full: it is still held here.
      }
      set(held);
    },
  };
}

/** The commander this tab stays with while no name is pressed. */
export const staysWith = keptInTheTab<Begun>(
  'ed-finder:stays-with:v1',
  ({ fid, at, pressed }) =>
    typeof fid === 'string' && typeof at === 'number'
      ? { fid, at, pressed: pressed === true }
      : null,
);

const picked = keptInTheTab<Picked>(
  'ed-finder:whose-place:v1',
  ({ fid, at }) =>
    typeof fid === 'string' && typeof at === 'number' ? { fid, at } : null,
);

export const whosePlace = {
  subscribe: picked.subscribe,
  /** One of them, or null for whoever flew last. */
  pick(fid: string | null): void {
    staysWith.set(null);
    picked.set(fid === null ? null : { fid, at: Date.now() });
  },
};
