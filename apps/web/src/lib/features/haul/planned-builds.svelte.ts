// The member's planned builds for the Haul page: their plans, which this
// browser has from their account, with what each facility takes (asked for
// once), less the steps that are real sites by now. Which of them count in the
// goods is the member's own tick, kept on their account (build-marks.ts).
import { createQuery } from '@tanstack/svelte-query';
import { untrack } from 'svelte';
import { fromStore } from 'svelte/store';
import {
  getHaulSites,
  getPlanCargoFigures,
  getPlanSystem,
  getV3PlanCatalogue,
  listV3PlanBodies,
  type HaulAnswer,
  type HaulBuild,
} from '$lib/api/client';
import { queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { isId64, type Id64 } from '$lib/domain/id64';
import { stepOnBody } from '$lib/features/plan/facility-names';
import {
  HAUL_SITES_KEY,
  planStep,
  sitesIn,
} from '$lib/features/plan/haul-sites';
import { planAccount } from '$lib/features/plan/account/plan-account.svelte';
import { bodyWords, resolvePlanLocations } from '$lib/features/plan/locations';
import {
  findPlannerProject,
  recordToPlanner,
  type PlannerSite,
} from '$lib/features/plan/model';
import { createSiteLinks } from '$lib/features/plan/site-links.svelte';
import { colonyProjects } from '$lib/persistence/stores';
import { countPlanned, plannedTicks } from './build-marks';
import {
  savedName,
  systemPlans,
  type PlannedBuild,
  type SystemPlan,
} from './planned';

export function createPlannedBuilds(page: {
  readonly answer: HaulAnswer | null;
  /** The system the address asks for, by its number. */
  readonly asked: string | null;
  /** Whether it is wanted now, for a page that is not about builds alone. */
  readonly on?: boolean;
}) {
  const signedIn = fromStore(auth);
  const projects = fromStore(colonyProjects);
  const links = createSiteLinks();
  const ticks = fromStore(plannedTicks);

  const authenticated = $derived(
    signedIn.current.authenticated && page.on !== false,
  );
  const plans = $derived(projects.current.value.state.projects);
  const anyPlanned = $derived(
    Object.values(plans).some(({ build_plan_placements: steps }) =>
      steps.some(
        (step) => step.schema === 'cpe_site_v1' && step.status === 'planned',
      ),
    ),
  );
  const wanted = $derived(authenticated && anyPlanned);

  // Both are the same for everybody until the site is built again. The first
  // is Plan's own.
  //
  // Every query here says 'all': left to itself the library tells the page only
  // of what the page had read by then, and what is read here depends on what
  // the others have answered.
  const catalogue = createQuery(() => ({
    notifyOnChangeProps: 'all' as const,
    queryKey: ['ed-finder', 'plan-catalogue'],
    queryFn: ({ signal }) => getV3PlanCatalogue(signal),
    enabled: wanted,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  }));
  const figures = createQuery(() => ({
    notifyOnChangeProps: 'all' as const,
    queryKey: ['ed-finder', 'plan-cargo-figures'],
    queryFn: ({ signal }) => getPlanCargoFigures(signal),
    enabled: wanted,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  }));
  // Every real site, the finished ones too: a step that is one of them is not
  // planned any more, whether or not its plan has been opened since. Haul's
  // own answer has only the unfinished ones.
  const sites = createQuery(() => ({
    notifyOnChangeProps: 'all' as const,
    queryKey: HAUL_SITES_KEY,
    queryFn: ({ signal }) => getHaulSites(signal),
    enabled: authenticated,
    staleTime: 60_000,
    retry: false,
  }));
  // Asked for again only when a build has come or gone: the member docked at
  // a new site, or finished one.
  const markets = $derived(
    page.answer?.builds
      .map((build) => build.market_id)
      .sort()
      .join(',') ?? null,
  );
  let seen: string | null = null;
  $effect(() => {
    if (markets === null) return;
    if (seen !== null && seen !== markets)
      untrack(() => {
        if (sites.isEnabled) void sites.refetch();
      });
    seen = markets;
  });

  const systems = $derived.by((): SystemPlan[] => {
    const { answer } = page;
    if (!wanted || !answer || !catalogue.data || !figures.data) return [];
    if (sites.isPending) return [];
    return systemPlans(
      plans,
      [...answer.builds, ...(sites.data?.sites ?? [])],
      links.joined,
      catalogue.data.facilities,
      figures.data,
      (answer.carrier_counted_t ?? null) === null
        ? null
        : (answer.carriers ?? []),
    );
  });
  const builds = $derived(systems.flatMap(({ planned }) => planned));
  const counted = $derived(
    builds.filter(({ planned }) => ticks.current.includes(planned.id)),
  );

  // Which body each is on, by name: Plan's own question, for the system being
  // looked at alone.
  let open = $state<Id64 | null>(null);
  const bodies = createQuery(() => ({
    notifyOnChangeProps: 'all' as const,
    queryKey: queryKeys.planBodies(open ?? ''),
    queryFn: ({ signal }) => listV3PlanBodies(open ?? '', signal),
    enabled: open !== null,
    staleTime: Infinity,
    retry: false,
  }));
  const places = $derived(
    open !== null && bodies.data?.system_id64 === open
      ? resolvePlanLocations(bodies.data)
      : [],
  );

  /** A system's name, by its plan. */
  function nameOf(system: string): string {
    const plan = findPlannerProject(plans, system);
    return (plan && savedName(plan)) || '';
  }

  // A system the address asks for may have no build and no plan, and so no
  // name here: it is then asked for as Plan asks for it.
  const known = $derived.by((): string | null => {
    const { asked, answer } = page;
    if (asked === null) return null;
    const plan = findPlannerProject(plans, asked);
    return (
      answer?.builds.find((one) => one.system_id64 === asked)?.system_name ??
      (plan && savedName(plan)) ??
      sites.data?.sites.find((one) => one.system_id64 === asked)?.system_name ??
      null
    );
  });
  const nameless = $derived.by(() => {
    const { asked, answer } = page;
    const settled = answer !== null && !sites.isPending;
    return settled && isId64(asked) && known === null ? asked : null;
  });
  const identity = createQuery(() => ({
    notifyOnChangeProps: 'all' as const,
    queryKey: ['ed-finder', 'plan-system', nameless],
    queryFn: ({ signal }) => getPlanSystem(nameless ?? '', signal),
    enabled: nameless !== null,
    staleTime: Infinity,
    retry: false,
  }));

  return {
    /** Every system the member has a plan for, the one changed last first. */
    get systems() {
      return systems;
    },
    get builds() {
      return builds;
    },
    /** False while it is not known yet what is planned: in a new browser the
     * plans are still on their way from the account. */
    get ready() {
      return (
        !planAccount.waiting &&
        (!wanted ||
          (!catalogue.isPending && !figures.isPending && !sites.isPending))
      );
    },
    /** What the planned builds take could not be read. */
    get failed() {
      return wanted && (catalogue.isError || figures.isError);
    },
    again(): void {
      if (catalogue.isError) void catalogue.refetch();
      if (figures.isError) void figures.refetch();
    },
    /** The member's sites and claims, as far as they are known. */
    get sites() {
      return sites.data ?? null;
    },
    /** What every facility takes; null until it is known. */
    get figures() {
      return figures.data ?? null;
    },
    /** Which step the member has said each real site is. */
    get joined() {
      return links.joined;
    },
    join: (market: number, step: string | null) => links.join(market, step),
    /** Every step of a system's plan, whatever became of it; none when there
     * is no plan. */
    stepsOf(system: string | null | undefined): PlannerSite[] {
      const project = system && findPlannerProject(plans, system);
      return project ? recordToPlanner(project).sites : [];
    },
    /** Whether a system has a plan with something in it still to start. */
    hasPlan: (system: string): boolean =>
      systems.some(({ key, planned }) => key === system && planned.length > 0),
    /** "step 7, Refinery hub on body 2": the body once it is known, which it
     * is for the system being looked at. */
    stepWords(
      system: string | null | undefined,
      step: PlannerSite,
      index: number,
    ): string {
      const body =
        system && system === open
          ? bodyWords(step.body_ref, places, nameOf(system))
          : null;
      const facilities = catalogue.data?.facilities ?? [];
      const facility = facilities.find(({ id }) => id === step.facility_id);
      return `step ${index + 1}, ${stepOnBody(step, facility, facilities, body)}`;
    },
    /** The step of a system's plan to start next. */
    nextIn: (system: string): PlannedBuild | null =>
      systems.find(({ key }) => key === system)?.planned[0] ?? null,
    /** The ones the member has ticked. */
    get counted() {
      return counted;
    },
    count(these: readonly PlannedBuild[], on: boolean): void {
      void countPlanned(
        these.map(({ planned }) => planned.id),
        on,
      );
    },
    /** The real site among these that is the step with this id. */
    siteOf(
      step: string | null,
      among: readonly Pick<
        HaulBuild,
        'market_id' | 'site_name' | 'system_id64'
      >[],
    ): number | null {
      const found = among.find((site) => {
        const project =
          site.system_id64 && findPlannerProject(plans, site.system_id64);
        if (!project) return false;
        const steps = recordToPlanner(project).sites;
        const index = planStep(site, steps, links.joined);
        return index !== null && steps[index].site_id === step;
      });
      return found?.market_id ?? null;
    },
    /** The system being looked at, to say which body each of its planned
     * builds is on; null when it has none. */
    lookAt(system: string | null): void {
      open = isId64(system) ? system : null;
    },
    /** "Body 2", "The star", a belt's name; null when it is on none, or not
     * known. */
    placeOf({ planned, system_name }: PlannedBuild): string | null {
      const words = bodyWords(planned.body, places, system_name ?? '');
      return words && words.replace(/^./u, (first) => first.toUpperCase());
    },
    /** The name of the system the address asks for. */
    get askedName(): string | null {
      return known ?? identity.data?.name ?? null;
    },
    /** Whether the member has finished builds in a system, by the game or by
     * their plan: an old colony's sites were read by nobody. */
    finishedIn(system: string): boolean {
      const project = findPlannerProject(plans, system);
      return (
        sitesIn(sites.data?.sites ?? [], system).some(
          (site) => site.state === 'complete',
        ) ||
        (!!project &&
          recordToPlanner(project).sites.some(
            (step) => step.status === 'complete',
          ))
      );
    },
  };
}

export type PlannedBuilds = ReturnType<typeof createPlannedBuilds>;
