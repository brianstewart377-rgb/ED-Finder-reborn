// What the site says about the carriers' links to Frontier. The page asks, as
// its Carrier button says how they stand; the box in the carrier panel, where
// the links are made and removed, asks again after each change.
import { onMount } from 'svelte';
import { ApiError } from '@ed-finder/api-client/core';
import { getCarrierLink, type CarrierLinkAnswer } from '$lib/api/client';
import { onComingBack } from '$lib/api/while-open';

/** The page is left open for hours, and its Carrier button says when the last
 * list came. A few rows of the member's own. */
const AGAIN_EVERY_MS = 5 * 60_000;

export type CarrierLinkAsking = ReturnType<typeof createCarrierLinkAsking>;

export function createCarrierLinkAsking(now = () => Date.now()) {
  let answer = $state<CarrierLinkAnswer | null>(null);
  let failed = $state(false);
  // The site accepts the button only for a short while after a sign-in. It
  // says how long is left when it answers; the page counts down from there
  // with its own clock, so a clock that is out cannot make it wrong.
  let loadedAt = $state(now());
  /** When it was asked last, answered or not. */
  let askedAt = 0;
  let busy = $state(false);

  /** `quietly`: the page does it by itself, and what it says stays when the
   * site does not answer. */
  async function load(quietly = false): Promise<void> {
    askedAt = now();
    try {
      const next = await getCarrierLink();
      answer =
        next && typeof next === 'object' && Array.isArray(next.links)
          ? next
          : null;
      failed = false;
      loadedAt = now();
    } catch (cause) {
      // Not signed in is not a problem to report here; the page says so.
      if (!quietly && !(cause instanceof ApiError && cause.status === 401))
        failed = true;
    }
  }

  function again(): void {
    if (busy || !answer || now() - askedAt < AGAIN_EVERY_MS) return;
    void load(true);
  }
  onMount(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') again();
    }, 15_000);
    const stop = onComingBack(again);
    return () => {
      clearInterval(timer);
      stop();
    };
  });

  return {
    get answer() {
      return answer;
    },
    /** The site could not be asked. */
    get failed() {
      return failed;
    },
    get loadedAt() {
      return loadedAt;
    },
    /** One of the links is being made or changed: nothing is asked meanwhile. */
    get busy() {
      return busy;
    },
    set busy(is: boolean) {
      busy = is;
    },
    load,
  };
}
