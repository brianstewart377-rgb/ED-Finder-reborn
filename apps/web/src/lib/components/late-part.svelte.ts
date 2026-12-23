// A part of a page that is opened now and then. Its code is not in the page's
// own: it is fetched when it is first wanted, or a little before (inAdvance),
// so that the page itself is there sooner. LateNotice.svelte says so when it
// cannot be fetched.
import { updated } from '$app/state';
import { loadPageAgain } from './load-page-again';

/** Whether a part that was wanted could not be fetched. */
export const late = $state({ missing: false });

export class LatePart<T> {
  readonly #get: () => Promise<T>;
  #here = $state.raw<T>();
  #fetching: Promise<T> | null = null;

  constructor(get: () => Promise<T>) {
    this.#get = get;
  }

  /** The part, once it has been fetched. */
  get here(): T | undefined {
    return this.#here;
  }

  fetch(): Promise<T> {
    this.#fetching ??= this.#get().then(
      (part) => (this.#here = part),
      (error: unknown) => {
        // Not kept: the next one to want it asks again.
        this.#fetching = null;
        throw error;
      },
    );
    return this.#fetching;
  }

  /**
   * Somebody pressed for it. False when it cannot be had: a page left open
   * over a new build asks for a file that is no longer there, and is then
   * loaded again. Anything else, no network say, is said, and the member
   * chooses.
   */
  async wanted(): Promise<boolean> {
    late.missing = false;
    try {
      await this.fetch();
      return true;
    } catch {
      if (await updated.check().catch(() => false)) loadPageAgain();
      else late.missing = true;
      return false;
    }
  }
}

/**
 * Fetches a part once the browser has nothing better to do, so that the first
 * press does not wait. When it does not come, nothing is said: a press asks
 * again. Gives back what stops it.
 */
export function inAdvance(part: LatePart<unknown>): () => void {
  const fetchIt = () => void part.fetch().catch(() => undefined);
  // Safari has no requestIdleCallback.
  if (typeof requestIdleCallback !== 'function') {
    const timer = setTimeout(fetchIt, 500);
    return () => clearTimeout(timer);
  }
  const waiting = requestIdleCallback(fetchIt, { timeout: 2000 });
  return () => cancelIdleCallback(waiting);
}
