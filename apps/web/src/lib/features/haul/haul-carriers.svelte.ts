// What the Haul page knows of the member's carriers beside their goods: where
// they are, and how their links to Frontier stand.
import { untrack } from 'svelte';
import {
  getHaulCarriers,
  type HaulAnswer,
  type HaulCarriersAnswer,
} from '$lib/api/client';
import { thisMinute } from '$lib/words/this-minute';
import { cameBack, carrierState } from './carrier-link';
import { createCarrierLinkAsking } from './carrier-link-asking.svelte';

// It looks for a station that sells fuel too.
const CARRIERS_EVERY_MS = 5 * 60_000;

export type HaulCarriers = ReturnType<typeof createHaulCarriers>;

export function createHaulCarriers(
  page: Readonly<{
    answer: HaulAnswer | null;
    /** There is a Carrier button: the links are asked for once it is there to
     * say how they stand. */
    listing: boolean;
    /** A panel that says where the carriers are is open. */
    open: boolean;
    /** Where what is being looked at is, for how far each carrier is from it. */
    to: string | null;
  }>,
  /** The member is back from Frontier: the carrier panel is to be shown. */
  onback: () => void,
) {
  // How the links to Frontier stand, for the Carrier button and the carrier
  // panel; and what the page's address said as it was opened, which is where
  // Frontier says how a sign-in went.
  const links = createCarrierLinkAsking();
  const openedWith = typeof location === 'undefined' ? '' : location.search;
  // Where the carriers are, asked for when a panel that says so opens.
  let places = $state.raw<HaulCarriersAnswer | null>(null);
  let failed = $state(false);
  let askedAt = 0;

  /** Where the carriers are, and how far from the system being looked at. What
   * is known stays on the screen until the answer has come. */
  async function ask(to = page.to): Promise<void> {
    failed = false;
    askedAt = Date.now();
    try {
      const next = await getHaulCarriers(to);
      // Another system may have been chosen meanwhile.
      if (to === page.to) places = next;
    } catch {
      if (to === page.to) failed = true;
    }
  }
  $effect(() => {
    if (!page.open) return;
    const { to } = page;
    untrack(() => void ask(to));
  });

  $effect(() => {
    if (page.listing) untrack(() => void links.load().then(maybeBack));
  });
  let shownBack = false;
  /** Back from Frontier, once. The words Frontier's answer left in the address
   * go, so that loading the page again does not open the panel again. */
  function maybeBack(): void {
    if (shownBack || !cameBack(openedWith, links.answer?.links.length ?? 0))
      return;
    shownBack = true;
    onback();
    const address = new URL(location.href);
    address.searchParams.delete('carrier');
    address.searchParams.delete('auth');
    history.replaceState(history.state, '', address);
  }

  /** What the Carrier button says. */
  const state = $derived(
    carrierState(
      links.answer,
      page.answer?.carrier_counted_t === null ||
        page.answer?.carrier_counted_t === undefined
        ? null
        : page.answer.carrier_at,
      links.failed,
      thisMinute().valueOf(),
    ),
  );

  return {
    links,
    openedWith,
    get state() {
      return state;
    },
    get places() {
      return places;
    },
    get failed() {
      return failed;
    },
    ask,
    /** Where they are now, for a panel that is left open. What it says stays
     * when the site does not answer. */
    async again(): Promise<void> {
      if (!page.open || Date.now() - askedAt < CARRIERS_EVERY_MS) return;
      const { to } = page;
      askedAt = Date.now();
      const next = await getHaulCarriers(to).catch(() => null);
      if (!next || to !== page.to) return;
      places = next;
      failed = false;
    },
    /** The member has signed out. */
    forget(): void {
      places = null;
    },
  };
}
