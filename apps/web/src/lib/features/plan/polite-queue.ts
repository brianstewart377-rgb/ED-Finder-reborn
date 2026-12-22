// Asking Plan's check about several plans without crowding it. The API takes
// 60 checks a minute from one address, and an open plan needs some of them,
// so the opening page asks one at a time and for at most half of that.
import { ApiError } from '@ed-finder/api-client/core';

const MINUTE_MS = 60_000;
export const CHECKS_A_MINUTE = 30;
/** How long to wait when the API says "too many" but not for how long. */
const WAIT_SECONDS = 60;

export type PoliteQueue = <T>(
  task: () => Promise<T>,
  signal?: AbortSignal,
) => Promise<T>;

interface Waiting {
  run: () => Promise<void>;
  signal?: AbortSignal;
  drop: () => void;
}

/** Runs tasks one after another, at most ``perMinute`` in any minute. One
 * whose signal is aborted before its turn is never started. One the API
 * turns away as too many (429) waits as long as the API says, with everything
 * behind it, and is asked once more. */
export function createPoliteQueue(perMinute = CHECKS_A_MINUTE): PoliteQueue {
  const waiting: Waiting[] = [];
  let starts: number[] = [];
  let holdUntil = 0;
  let busy = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function next(): void {
    if (busy || timer !== null) return;
    while (waiting[0]?.signal?.aborted) waiting.shift()?.drop();
    if (!waiting.length) return;
    const now = Date.now();
    starts = starts.filter((at) => now - at < MINUTE_MS);
    const free = starts.length < perMinute ? now : starts[0] + MINUTE_MS;
    const wait = Math.max(free, holdUntil) - now;
    if (wait > 0) {
      timer = setTimeout(() => {
        timer = null;
        next();
      }, wait);
      return;
    }
    busy = true;
    starts.push(now);
    void waiting
      .shift()!
      .run()
      .finally(() => {
        busy = false;
        next();
      });
  }

  return <T>(task: () => Promise<T>, signal?: AbortSignal) =>
    new Promise<T>((resolve, reject) => {
      let again = true;
      const entry: Waiting = {
        signal,
        drop: () => reject(signal?.reason),
        run: async () => {
          try {
            resolve(await task());
          } catch (error) {
            if (again && error instanceof ApiError && error.status === 429) {
              again = false;
              const said =
                'retryAfterSeconds' in error ? error.retryAfterSeconds : null;
              const seconds =
                typeof said === 'number' && said > 0 ? said : WAIT_SECONDS;
              holdUntil = Date.now() + seconds * 1000;
              waiting.unshift(entry);
            } else reject(error);
          }
        },
      };
      waiting.push(entry);
      next();
    });
}

/** The one queue of the opening page's cards. */
export const askPolitely = createPoliteQueue();
