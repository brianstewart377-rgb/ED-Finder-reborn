// "My colonies" and "My plans" on the Map page: the systems the signed-in
// account has claimed, with how their builds stand, and the systems it only
// has a plan for. The plans are the ones the planner shows in this browser;
// here the site is told their systems' numbers only to say where those are.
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
import { signInEnded, whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import {
  claimMarks,
  claimsMarked,
  isGone,
} from '$lib/features/build/claim-marks';
import {
  isShown,
  pickedCommander,
  whoseText,
} from '$lib/features/build/commanders';
import { systemOverviews } from '$lib/features/plan/overview';
import { chosenFromFind } from '$lib/galaxy-map/map-content';
import type { Colony, PlannedSystem } from '$lib/galaxy-map/my-systems';
import { lookWhileOpen } from '$lib/marks/account-marks';
import { colonyProjects, commanderShown } from '$lib/persistence/stores';

/** The most plans whose place is asked for at once: the API's own limit. */
const PLANS_ASKED_FOR = 200;

export function createMyColonies(
  shown: () => Readonly<{ colonies: boolean; planned: boolean }>,
) {
  const session = fromStore(auth);
  const projects = fromStore(colonyProjects);
  colonyProjects.hydrate();
  commanderShown.hydrate();
  const kept = fromStore(commanderShown);
  lookWhileOpen(claimsMarked);
  const marks = fromStore(claimMarks);
  const accountId = $derived(
    session.current.loading ? null : (session.current.user?.account_id ?? null),
  );
  /** The builds of each plan, by its system. */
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
      // Which builds count goes with the member's ticks in Haul.
      ...whileOpen({ haul: 60, marks: 0 }),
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
  const data = $derived(
    accountId === null || signInEnded(answer.error) ? undefined : answer.data,
  );
  const commanders = $derived(data?.my_commanders ?? []);
  const picked = $derived(pickedCommander(kept.current.value, commanders));
  const every = $derived(
    data?.colonies
      // "No longer mine", said on its card on Build.
      .filter((one) => !isGone(marks.current.value, one))
      .map((one): Colony & { fids: readonly string[] } => {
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
          mayBeFinished: one.may_be_finished,
          unticked: one.unticked,
          sellsClaims: one.sells_claims ?? null,
          fids: one.journal_fids ?? [],
          whose: whoseText(
            { fids: one.journal_fids ?? [], claimed: data.claims_known },
            commanders,
          ),
        };
      }) ?? null,
  );
  /** Everyone's, or the picked commander's. */
  const colonies = $derived(
    every?.filter((one) => isShown(one.fids, picked)) ?? null,
  );
  const planned = $derived.by((): PlannedSystem[] | null => {
    if (!data || answer.isPlaceholderData) return null;
    // A colony is not drawn as a plan too, nor one that is not drawn now
    // because it is another commander's.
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
      if (colonies) return 'ready';
      return answer.isError ? 'error' : 'loading';
    },
    /** The site is a build ahead of its tables: trying again will not help. */
    get notReady() {
      return answer.error instanceof ApiError && answer.error.status === 503;
    },
    /** To draw, or null when none may be drawn. */
    get colonies() {
      return shown().colonies ? colonies : null;
    },
    /** Every commander's, whoever is picked. */
    get every() {
      return shown().colonies ? every : null;
    },
    get commanders() {
      return commanders;
    },
    get picked() {
      return picked;
    },
    /** How many are left out because it is not known yet whose they are. */
    get notKnown() {
      return picked
        ? (every?.filter((one) => one.fids.length === 0).length ?? 0)
        : 0;
    },
    get planned() {
      return shown().planned ? planned : null;
    },
    /** False: other commanders' sites may be among them. */
    get claimsKnown() {
      return data?.claims_known ?? true;
    },
    /** The site's own answer; for what could be claimed next (../claims). */
    get answer(): HaulColoniesAnswer | null {
      return data && !answer.isPlaceholderData ? data : null;
    },
    retry: () => answer.refetch(),
  };
}
