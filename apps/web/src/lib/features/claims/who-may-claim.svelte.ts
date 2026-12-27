// The same for a page: from what Haul knows of the member's claims, which Now
// and Build ask for too, under the same name.
import { createQuery } from '@tanstack/svelte-query';
import { untrack } from 'svelte';
import { fromStore } from 'svelte/store';
import { getHaulSites } from '$lib/api/client';
import { whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import { claimMarks, claimsMarked } from '$lib/features/build/claim-marks';
import { clocksOf } from '$lib/features/build/first-port';
import { HAUL_SITES_KEY } from '$lib/features/plan/haul-sites';
import { thisMinute } from '$lib/words/this-minute';
import { ANYBODY, mayClaim, type MayClaim } from './who-may-claim';

export function createMayClaim(
  /** Not asked where nothing on the page can be claimed anyway. */
  wanted: () => boolean,
) {
  const session = fromStore(auth);
  const marks = fromStore(claimMarks);
  const account = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const sites = createQuery(() => ({
    queryKey: HAUL_SITES_KEY,
    queryFn: ({ signal }: { signal: AbortSignal }) => getHaulSites(signal),
    enabled: account !== null && wanted(),
    ...whileOpen({ haul: 30 }),
    retry: false,
  }));
  const clocks = $derived(
    clocksOf(sites.data?.claims ?? [], marks.current.value, thisMinute()),
  );
  // What they said of a claim on another device, "No longer mine", counts here
  // too: asked for once where one of them keeps them from claiming.
  claimsMarked.show();
  const waits = $derived(wanted() && clocks.length > 0);
  $effect(() => {
    if (waits) untrack(() => void claimsMarked.look());
  });
  return {
    /** Null while it is on its way. What the site cannot tell keeps nobody from
     *  anything: the game has the last word. */
    get now(): MayClaim | null {
      if (session.current.loading) return null;
      if (account === null) return ANYBODY;
      if (sites.isPending) return null;
      return mayClaim(clocks, sites.data?.my_commanders ?? []);
    },
  };
}
