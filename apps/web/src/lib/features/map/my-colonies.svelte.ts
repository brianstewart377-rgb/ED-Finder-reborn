// "My colonies" and "Planned too" on the Map page: the systems the signed-in
// account has claimed, with how their builds stand, and the systems it only
// has a plan for. The plans are in this browser; the site is told their
// systems' numbers only to say where those are, and keeps nothing of them.
//
// Everything here is keyed by the account, so a sign-out or a switch of
// account never shows another's.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import {
  ApiError,
  getHaulColonies,
  type HaulColoniesAnswer,
} from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { systemOverviews } from '$lib/features/plan/overview';
import { chosenFromFind } from '$lib/galaxy-map/map-content';
import type { Colony, PlannedSystem } from '$lib/galaxy-map/my-systems';
import { colonyProjects } from '$lib/persistence/stores';

/** The most plans whose place is asked for at once: the API's own limit. */
const PLANS_ASKED_FOR = 200;

export function createMyColonies(
  shown: () => Readonly<{ colonies: boolean; planned: boolean }>,
) {
  const session = fromStore(auth);
  const projects = fromStore(colonyProjects);
  colonyProjects.hydrate();
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  /** The builds of each plan in this browser, by its system. */
  const plans = $derived(
    shown().planned
      ? systemOverviews(projects.current.value.state.projects, [])
          .slice(0, PLANS_ASKED_FOR)
          .map(({ id64, counts }) => ({
            id64,
            builds: counts.planned + counts.building + counts.complete,
          }))
      : [],
  );
  const answer = createQuery(() => {
    const account = accountId ?? '';
    const planned = plans.map((plan) => plan.id64);
    return {
      queryKey: queryKeys.colonies(account, planned),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getHaulColonies(planned, signal),
      enabled: accountId !== null && (shown().colonies || shown().planned),
      staleTime: 60_000,
      retry: 0,
      // Switching the plans on leaves the same member's colonies in place.
      placeholderData: (
        before: HaulColoniesAnswer | undefined,
        asked: { queryKey: readonly unknown[] } | undefined,
      ) =>
        asked?.queryKey[2] === queryKeys.colonies(account, [])[2]
          ? before
          : undefined,
    };
  });
  // Never what was read before, once the query is failing: the sign-in may
  // have ended.
  const data = $derived(
    accountId === null || answer.isError ? undefined : answer.data,
  );
  const colonies = $derived(
    data?.colonies.map((one): Colony => {
      const name = one.system_name ?? `System ${one.system_id64}`;
      return {
        id64: one.system_id64,
        name,
        place: chosenFromFind({
          id64: one.system_id64,
          name,
          coords: one.place,
        }),
        claimedAt: one.claimed_at ?? null,
        building: one.building,
        finished: one.complete,
        left: one.left_t,
      };
    }) ?? null,
  );
  const planned = $derived.by((): PlannedSystem[] | null => {
    if (!data || answer.isPlaceholderData) return null;
    // One that is drawn as a colony already is not drawn as a plan too.
    const drawn = shown().colonies
      ? data.colonies.map((one) => one.system_id64)
      : [];
    return data.planned.flatMap((one) => {
      const place = chosenFromFind({
        id64: one.system_id64,
        name: one.system_name,
        coords: one.place,
      });
      return place && !drawn.includes(place.id64)
        ? [
            {
              ...place,
              builds:
                plans.find((plan) => plan.id64 === place.id64)?.builds ?? 0,
            },
          ]
        : [];
    });
  });

  return {
    get state(): 'loading' | 'error' | 'ready' {
      return answer.isError ? 'error' : colonies ? 'ready' : 'loading';
    },
    /** The site is a build ahead of its tables: trying again will not help. */
    get notReady() {
      return answer.error instanceof ApiError && answer.error.status === 503;
    },
    /** To draw, or null when none may be drawn. */
    get colonies() {
      return shown().colonies ? colonies : null;
    },
    get planned() {
      return shown().planned ? planned : null;
    },
    /** False: other commanders' sites may be among them. */
    get claimsKnown() {
      return data?.claims_known ?? true;
    },
    retry: () => answer.refetch(),
  };
}
