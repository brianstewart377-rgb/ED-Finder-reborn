// What a system's own page knows of the signed-in member there: their colony,
// what they are building, their claim's clock, their carrier, and their plan.
// All of it is asked for by other pages already, under the same names.
import { createQuery } from '@tanstack/svelte-query';
import { fromStore } from 'svelte/store';
import {
  getHaulCarriers,
  getHaulSites,
  type HaulCarrierPlace,
  type HaulClaim,
  type HaulColoniesAnswer,
} from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { signInEnded, whileOpen } from '$lib/api/while-open';
import { auth } from '$lib/auth/auth';
import type { Id64 } from '$lib/domain/id64';
import { ago } from '$lib/words/ago';
import { figure } from '$lib/words/figures';
import { buildChoices } from '$lib/features/haul/build-marks';
import { asCounted, percentDone, tonnes } from '$lib/features/haul/haul';
import {
  followsTheGame,
  HAUL_SITES_KEY,
  sitesIn,
} from '$lib/features/plan/haul-sites';
import { findPlannerProject } from '$lib/features/plan/model';
import {
  systemOverviews,
  type SystemOverview,
} from '$lib/features/plan/overview';
import { createSiteLinks } from '$lib/features/plan/site-links.svelte';
import { colonyProjects } from '$lib/persistence/stores';
import { thisMinute } from '$lib/words/this-minute';
import { createMyColoniesAnswer } from './can-claim.svelte';

type Seen = Pick<HaulCarrierPlace, 'seen_at'> & {
  /** Which of theirs it is, where they have two. */
  name?: string | null;
};

/** "AAA-000 (Test Commander One)". */
const whichCarrier = ({
  callsign,
  commander_name,
}: HaulCarrierPlace): string =>
  commander_name ? `${callsign} (${commander_name})` : callsign;

type Builds = Readonly<
  Pick<
    HaulColoniesAnswer['colonies'][number],
    'building' | 'complete' | 'may_be_finished' | 'unticked'
  >
>;

/** The builds that do not count in Haul: "12 more may be finished" or "2 are
 * unticked", or both; empty when all of them do. `more`: others were named
 * before them. */
function notCounted(
  { may_be_finished: mayBe = 0, unticked = 0 }: Partial<Builds>,
  more: boolean,
): string {
  const also = more ? ' more' : '';
  return [
    mayBe ? `${figure(mayBe)}${also} may be finished` : null,
    unticked
      ? `${figure(unticked)}${mayBe ? '' : also} ${unticked === 1 ? 'is' : 'are'} unticked`
      : null,
  ]
    .filter(Boolean)
    .join(' and ');
}

/** "4 finished. Your carrier is here, seen 2 hours ago." What is being built has
 * a line of its own under it, with their names. */
export function placeWords(
  builds: Builds | null,
  /** False when nothing says yet whose the building sites are. */
  mine: boolean,
  carriers: readonly Seen[],
  nowMs: number,
): string {
  const counted = builds
    ? [
        builds.building ? `${builds.building} being built` : null,
        builds.complete ? `${builds.complete} finished` : null,
        notCounted(builds, false),
      ]
        .filter(Boolean)
        .join(', ')
    : '';
  const { seen_at: seen, name } = carriers[0] ?? {};
  return [
    builds && mine
      ? builds.complete
        ? `${builds.complete} finished.`
        : builds.building || notCounted(builds, false)
          ? null
          : 'Nothing built yet.'
      : null,
    builds && !mine && counted
      ? `Building sites you docked at: ${counted}.`
      : null,
    carriers.length === 1
      ? `Your carrier ${name ? `${name} ` : ''}is here${seen ? `, seen ${ago(seen, nowMs)}` : ''}.`
      : carriers.length > 1
        ? `${carriers.length} of your carriers are here.`
        : null,
  ]
    .filter(Boolean)
    .join(' ');
}

/** "20 finished, 5 being built, 24 planned": the plan, as its card on Build
 * counts it. */
export const planWords = ({
  complete,
  building,
  planned,
}: SystemOverview['counts']): string =>
  [
    complete ? `${complete} finished` : null,
    building ? `${building} being built` : null,
    planned ? `${planned} planned` : null,
  ]
    .filter(Boolean)
    .join(', ');

/** "Judson Depot 62% and 2 more. 18,318 t still to deliver. 12 more may be
 * finished." The furthest along is the one named. */
export function buildWords(
  building: SystemOverview['building'],
  left: number,
  builds: Partial<Builds> = {},
): string {
  const others = notCounted(builds, true);
  const [first, ...more] = building;
  return [
    first
      ? `${first.name} ${percentDone(first.progress)}%${more.length ? ` and ${more.length} more` : ''}.`
      : null,
    `${tonnes(left)} still to deliver.`,
    others && `${others}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

export type MyPlace = ReturnType<typeof createMyPlace>;

export function createMyPlace(
  system: () => Id64 | null,
  now: () => number = () => thisMinute().valueOf(),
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
    ...whileOpen({ carriers: 30 }),
    retry: 0,
  }));
  colonyProjects.hydrate();
  const projects = fromStore(colonyProjects);
  const links = createSiteLinks();
  const follow = followsTheGame(
    typeof localStorage === 'undefined' ? null : localStorage,
  );
  const colony = $derived(
    colonies.data?.colonies.find((one) => one.system_id64 === system()) ?? null,
  );
  const mine = $derived(
    colony !== null && colonies.data?.claims_known === true,
  );
  const here = $derived.by((): Seen[] => {
    if (accountId === null || signInEnded(carriers.error)) return [];
    const theirs = carriers.data?.carriers ?? [];
    return theirs
      .filter((one) => one.system_id64 && one.system_id64 === system())
      .map((one) => ({
        seen_at: one.seen_at,
        name: theirs.length > 1 ? whichCarrier(one) : null,
      }));
  });
  // The builds by name, and the claim's clock: only for a system that is, or
  // may be, theirs.
  const sites = createQuery(() => ({
    queryKey: HAUL_SITES_KEY,
    queryFn: ({ signal }: { signal: AbortSignal }) => getHaulSites(signal),
    enabled: accountId !== null && colony !== null,
    ...whileOpen({ haul: 30 }),
    retry: false,
  }));
  const known = $derived(
    accountId === null || colony === null || signInEnded(sites.error)
      ? undefined
      : sites.data,
  );
  const overview = $derived.by(() => {
    const id64 = system();
    const project = id64
      ? findPlannerProject(projects.current.value.state.projects, id64)
      : undefined;
    return id64
      ? systemOverviews(
          project ? { [project.id]: project } : {},
          sitesIn(known?.sites ?? [], id64),
          links.joined,
          follow,
        )[0]
      : undefined;
  });
  // The names of the ones that the tonnes are of.
  const choices = fromStore(buildChoices);
  const counted = $derived.by(() => {
    const on = asCounted(
      known?.sites ?? [],
      choices.current,
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- made anew each time, never changed
      new Date(now()),
    ).counted;
    return (overview?.building ?? []).filter((one) =>
      on.some((site) => site.market_id === one.market_id),
    );
  });
  return {
    /** The plan in words, or null when there is none. */
    get plan(): string | null {
      return overview?.plan ? planWords(overview.counts) : null;
    },
    /** What is being built, in words, as Haul counts it; null when nothing is.
     * Of builds that may all be finished it says that alone. */
    get builds(): { what: string; words: string } | null {
      if (!colony) return null;
      if (colony.building)
        return {
          what: 'Being built',
          words: buildWords(counted, colony.left_t, colony),
        };
      const words = notCounted(colony, false);
      return words ? { what: 'Not counted in Haul', words: `${words}.` } : null;
    },
    /** Their claim of it, for its clock. */
    get claim(): HaulClaim | null {
      return known?.claims?.find((one) => one.system_id64 === system()) ?? null;
    },
    /** What is said of the member beside whether it can be claimed. With a plan,
     * its own line counts the builds: two counts would only raise the question
     * why they differ. */
    get words() {
      return placeWords(
        mine && overview?.plan ? null : colony,
        mine,
        here,
        now(),
      );
    },
    get planned() {
      return Boolean(overview?.plan);
    },
  };
}
