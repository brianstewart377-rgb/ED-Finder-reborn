// One system's economies, for every place that shows them: Compare, "Why
// here?", the System page, "Plan here". They ask the same question, so that they
// say the same: with the ground slots the member counted there in the place of
// the predicted ones, and with Find's own card for what was looked for.
import { createQueries, createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import { page } from '$app/state';
import {
  ApiError,
  getSystemEconomies,
  type EconomiesQuestion,
  type EconomyCard,
  type SystemEconomies,
} from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import type { Id64 } from '$lib/domain/id64';
import { countedGround } from '$lib/features/plan/counted-slots';
import type { ColonyProjectRecord } from '$lib/persistence/storage';
import { colonyProjects } from '$lib/persistence/stores';
import { cardFor, lookedFor, needsItsCard, type LookedFor } from './looked-for';

/** 404: Find keeps no facts for it (beyond 500 ly of inhabited space). 422: an
 * id64 beyond the key space. */
export const isAbsent = (error: unknown): boolean =>
  error instanceof ApiError && (error.status === 404 || error.status === 422);

const sameButTheCounts = (one: readonly unknown[], other: readonly unknown[]) =>
  JSON.stringify(one.slice(0, -1)) === JSON.stringify(other.slice(0, -1));

export function economiesQuery(
  id64: Id64,
  projects: Record<string, ColonyProjectRecord>,
  looking: LookedFor,
) {
  const counts = countedGround(projects, id64);
  const question: EconomiesQuestion = {
    ...(needsItsCard(looking)
      ? {
          economies: looking.economies,
          ...(looking.economies.length === 1 ? { order: looking.order } : {}),
        }
      : {}),
    ...(counts ? { ground_slots: counts } : {}),
  };
  const queryKey = queryKeys.systemEconomies(id64, question);
  return {
    queryKey,
    queryFn: ({ signal }: { signal: AbortSignal }): Promise<SystemEconomies> =>
      getSystemEconomies(id64, signal, question),
    retry: (failureCount: number, error: unknown) =>
      !isAbsent(error) && failureCount < 1,
    // The member's plans can come after the page: what stands there stays until
    // the same is worked out with their counts.
    placeholderData: (
      before: SystemEconomies | undefined,
      query: { queryKey: readonly unknown[] } | undefined,
    ) =>
      query && sameButTheCounts(query.queryKey, queryKey) ? before : undefined,
  };
}

/** Of one system's own page, with what was looked for where it was opened from a
 * search. `watch`: only the same answer as another part of the page asks for. */
export function createSystemEconomies(
  id64: () => Id64,
  { watch = false }: { watch?: boolean } = {},
) {
  const projects = fromStore(colonyProjects);
  return createQuery(() => ({
    ...economiesQuery(
      id64(),
      projects.current.value.state.projects,
      lookedFor(page.url.searchParams.get('from')),
    ),
    ...(watch ? { enabled: false } : {}),
  }));
}

/** Find's card of each system where the member counted ground slots, by those.
 * Find's lists are the same for everybody, and go by the predicted ones. */
export function createCountedCards(
  systems: () => readonly { id64: Id64 }[],
  looking: () => LookedFor,
): (id64: Id64) => {
  /** Null while it is on its way, or could not be worked out. */
  card: EconomyCard | null;
  failed: boolean;
} | null {
  const projects = fromStore(colonyProjects);
  const kept = $derived(projects.current.value.state.projects);
  const counted = $derived(
    systems()
      .map(({ id64 }) => id64)
      .filter((id64) => countedGround(kept, id64) !== null),
  );
  const answers = createQueries(() => ({
    queries: counted.map((id64) => economiesQuery(id64, kept, looking())),
  }));
  return (id64) => {
    const answer = answers[counted.indexOf(id64)];
    if (!answer) return null;
    return {
      card:
        answer.data && !answer.isPlaceholderData
          ? cardFor(answer.data, looking())
          : null,
      failed: answer.isError,
    };
  };
}
