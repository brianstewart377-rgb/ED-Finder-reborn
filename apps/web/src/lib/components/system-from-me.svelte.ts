// How far a system is from the member: from each of their commanders where they
// were last seen, and from each of their carriers. The places are what the site
// has said already; with none of them, or signed out, it is from Sol.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { getHaulCarriers } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { signInEnded, whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import { carrierSystem, seenWhen } from '$lib/features/haul/carrier-where';
import { lightYears } from '$lib/features/haul/haul';
import {
  lastHeard,
  whyNoPlace,
  type Measured,
} from '$lib/features/last-seen/last-seen';
import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
import { apart, type Place } from '$lib/spatial/apart';

export interface Away {
  /** "you", "Test Commander One", "carrier AAA-000", "Sol". */
  from: string;
  ly: number;
  /** Where that is, and how long ago they were seen there: "Achenar, 21 days
   * ago". */
  where: string;
}

/** "38.4 ly", or that they are there. */
export const awayText = (ly: number): string =>
  ly < 0.05 ? 'here' : lightYears(ly);

/** From where each is measured: whose, and the place. */
export function createMyPlaces(wanted: () => boolean = () => true) {
  const session = fromStore(auth);
  const account = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const seen = createLastSeen(wanted);
  const answer = createQuery(() => ({
    queryKey: queryKeys.carriers(account ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getHaulCarriers(null, signal),
    enabled: account !== null && wanted(),
    ...whileOpen({ carriers: 30 }),
    retry: 0,
  }));
  const carriers = $derived(
    account === null || signInEnded(answer.error)
      ? []
      : (answer.data?.carriers ?? []),
  );
  return {
    /** From one of them, on a page with room for one; none until it is known who
     * that is. */
    get measured(): Measured | null {
      return seen.measured;
    },
    /** The one the page goes by, by their Frontier ID; null while nobody is. */
    get whose(): string | null {
      return seen.whose;
    },
    /** The one the page goes by, of whom no system is known: no distance is from
     * them, and none of another one's stands for theirs. */
    get notKnown(): { from: string; why: string } | null {
      const one = seen.noPlace;
      if (!one) return null;
      const { what, todo } = whyNoPlace(one, seen.now);
      return { from: one.commander ?? 'you', why: `${what} ${todo}` };
    },
    awayFrom(place: Place | null): Away[] {
      if (!place) return [];
      return [
        ...seen.each.flatMap((one) =>
          one.place
            ? [
                {
                  from: one.commander ?? 'you',
                  ly: apart(one.place, place),
                  where: `${one.system.name}, ${lastHeard(one, seen.now)}`,
                },
              ]
            : [],
        ),
        ...carriers.flatMap((one) =>
          one.place
            ? [
                {
                  from: `carrier ${one.callsign}`,
                  ly: apart(one.place, place),
                  where: [carrierSystem(one), seenWhen(one, seen.now)]
                    .filter(Boolean)
                    .join(', '),
                },
              ]
            : [],
        ),
      ];
    },
  };
}
