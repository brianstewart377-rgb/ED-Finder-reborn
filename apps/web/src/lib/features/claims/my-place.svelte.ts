// What a system's own page knows of the signed-in member there: their colony
// and its builds, their carrier, and their plan. All of it is asked for by
// other pages already, under the same names.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { getHaulCarriers, type HaulCarrierPlace } from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import type { Id64 } from '$lib/domain/id64';
import { ago } from '$lib/features/haul/carrier-link';
import { findPlannerProject } from '$lib/features/plan/model';
import { hasPlannerSites } from '$lib/features/plan/overview';
import { colonyProjects } from '$lib/persistence/stores';
import { createMyColoniesAnswer } from './can-claim.svelte';

type Seen = Pick<HaulCarrierPlace, 'seen_at'>;

/** "2 being built, 4 finished. Your carrier is here, seen 2 hours ago." */
export function placeWords(
  builds: Readonly<{ building: number; complete: number }> | null,
  /** False when nothing says yet whose the building sites are. */
  mine: boolean,
  carriers: readonly Seen[],
  nowMs: number,
): string {
  const counted = builds
    ? [
        builds.building ? `${builds.building} being built` : null,
        builds.complete ? `${builds.complete} finished` : null,
      ]
        .filter(Boolean)
        .join(', ')
    : '';
  const seen = carriers[0]?.seen_at;
  return [
    builds && mine ? `${counted || 'Nothing built yet'}.` : null,
    builds && !mine && counted
      ? `Building sites you docked at: ${counted}.`
      : null,
    carriers.length === 1
      ? `Your carrier is here${seen ? `, seen ${ago(seen, nowMs)}` : ''}.`
      : carriers.length > 1
        ? `${carriers.length} of your carriers are here.`
        : null,
  ]
    .filter(Boolean)
    .join(' ');
}

export function createMyPlace(
  system: () => Id64 | null,
  now: () => number = Date.now,
) {
  const session = fromStore(auth);
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  const colonies = createMyColoniesAnswer(() => system() !== null);
  const carriers = createQuery(() => ({
    queryKey: queryKeys.carriers(accountId ?? ''),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getHaulCarriers(null, signal),
    enabled: accountId !== null && system() !== null,
    staleTime: 60_000,
    retry: 0,
  }));
  colonyProjects.hydrate();
  const projects = fromStore(colonyProjects);
  const colony = $derived(
    colonies.data?.colonies.find((one) => one.system_id64 === system()) ?? null,
  );
  const mine = $derived(
    colony !== null && colonies.data?.claims_known === true,
  );
  const here = $derived(
    accountId === null || carriers.isError
      ? []
      : (carriers.data?.carriers.filter(
          (one) => one.system_id64 && one.system_id64 === system(),
        ) ?? []),
  );
  return {
    /** What is said of the member beside whether it can be claimed. */
    get words() {
      return placeWords(colony, mine, here, now());
    },
    /** Haul has something of theirs to say here. */
    get building() {
      return (colony?.building ?? 0) > 0;
    },
    get planned() {
      const id64 = system();
      const project = id64
        ? findPlannerProject(projects.current.value.state.projects, id64)
        : undefined;
      return project !== undefined && hasPlannerSites(project);
    },
  };
}
