/**
 * What one page hands to the Map page when the member presses Show on map, so
 * that nothing is asked for a second time.
 *
 * It is not in the address, because it is too long for one. It is held in
 * memory, and in the tab's own session storage so that the Map page can be
 * reloaded. It is the member's own, so what is handed over carries whose it is,
 * and the map shows it to nobody else.
 */
export type HandedOver<T> = Readonly<{
  keep: (value: T) => void;
  /** What was handed over has changed. It is not handed over again by that. */
  renew: (value: T) => void;
  /** The last that was handed over in this tab. */
  kept: () => T | null;
  /** Whether it was handed over just now; true once for each time. */
  take: () => boolean;
  /** Forget it, here and in the tab: another account has signed in, or a test
   *  starts as a new visit. */
  forget: () => void;
  /** For the tests: as after a reload of the page. */
  reload: () => void;
}>;

/** @param isKept Whether what the tab holds is what this version of the site
 *  put there. */
export function handedOver<T>(
  storedAs: string,
  isKept: (value: unknown) => value is T,
): HandedOver<T> {
  let held: T | null = null;
  let readFromTab = false;
  /** Show on map was pressed, and the map has not opened since. */
  let justHanded = false;
  function hold(value: T): void {
    held = value;
    readFromTab = true;
    try {
      sessionStorage.setItem(storedAs, JSON.stringify(value));
    } catch {
      // Storage is blocked or full: it is still held in memory.
    }
  }
  return {
    keep(value) {
      justHanded = true;
      hold(value);
    },
    renew: hold,
    kept() {
      if (!readFromTab) {
        readFromTab = true;
        try {
          const value: unknown = JSON.parse(
            sessionStorage.getItem(storedAs) ?? 'null',
          );
          if (isKept(value)) held = value;
        } catch {
          // Blocked or garbled: there is nothing from before.
        }
      }
      return held;
    },
    take() {
      const now = justHanded;
      justHanded = false;
      return now;
    },
    forget() {
      held = null;
      justHanded = false;
      try {
        sessionStorage.removeItem(storedAs);
      } catch {
        // Blocked: nothing was kept there.
      }
    },
    reload() {
      held = null;
      justHanded = false;
      readFromTab = false;
    },
  };
}

// -- what an ``isKept`` is made of ------------------------------------------

type Fields = Record<string, unknown>;
export const fields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const finite = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value);
export const text = (value: unknown): boolean => typeof value === 'string';
export const orNull =
  (is: (value: unknown) => boolean) =>
  (value: unknown): boolean =>
    value === null || is(value);
export const all = (value: unknown, is: (one: Fields) => boolean): boolean =>
  Array.isArray(value) && value.every((one) => fields(one) && is(one));
/** A system by its number and name. */
export const named = (value: unknown): boolean =>
  fields(value) && text(value.id64) && text(value.name);
/** Where systems are, by their numbers. */
export const placed = (value: unknown): boolean =>
  fields(value) &&
  all(
    Object.values(value),
    (one) => finite(one.x) && finite(one.y) && finite(one.z),
  );
