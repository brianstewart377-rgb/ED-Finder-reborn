// The order of the stops as it is now: with where each commander is, as the site
// last heard, and what they have in EDMC. The rules are in in-order.ts.
import type {
  HaulCarrierPlace,
  HaulCommanderHold,
  HaulSellersAnswer,
  RouteStop,
} from '$lib/api/client';
import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
import type { MyRouteState } from '$lib/features/route/my-route.svelte';
import { endFor, inOrder, type InOrder, type Known } from './in-order';

export function createInOrder(
  page: Readonly<{
    route: MyRouteState;
    carriers: readonly HaulCarrierPlace[];
    holds: readonly HaulCommanderHold[] | null;
    /** Whether it is a load for a carrier. */
    load?: boolean;
    /** Whether the stops are looked at. */
    open: boolean;
  }>,
) {
  const where = createLastSeen(() => page.open);
  const known = (): Known => ({
    seen: where.settled ? [...where.each, ...where.without] : null,
    lists: page.route.routes,
    commanders: page.route.commanders,
    carriers: page.carriers,
    holds: page.holds ?? [],
    load: page.load,
  });
  return {
    /** For the commander with this Frontier ID; null where it is not said whose
     * they are. */
    of: (
      answer: HaulSellersAnswer,
      sites: readonly RouteStop[],
      fid: string | null = null,
      tripsSaid = false,
    ): InOrder =>
      inOrder(answer, sites, known(), {
        fid,
        first: page.route.theirs(null),
        tripsSaid,
      }),
    /** Where the same stops end for this one. */
    endFor: (
      answer: HaulSellersAnswer,
      sites: readonly RouteStop[],
      fid: string,
    ) => endFor(answer, sites, known(), fid),
  };
}

export type InOrderState = ReturnType<typeof createInOrder>;
