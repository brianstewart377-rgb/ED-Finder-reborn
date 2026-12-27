<script lang="ts">
  // The question about a new construction site, on the plan of its system. The
  // game's list for the site is in Haul's answer, and what each facility takes
  // is the site's own table: both are asked for only when there is a site to
  // ask about. Without them the question is asked with no guess.
  import { createQuery } from '@tanstack/svelte-query';
  import {
    getHaul,
    getPlanCargoFigures,
    type HaulSite,
    type PlanFacilityV1,
  } from '$lib/api/client';
  import { isForgotten } from '$lib/features/haul/haul';
  import { HAUL_HOLD_KEY } from './cargo';
  import { stepOnBody } from './facility-names';
  import { linkPatch, planStep, type JoinedSites } from './haul-sites';
  import { bodyWords, type PlannerLocation } from './locations';
  import type { PlannerSite } from './model';
  import NewSite from './NewSite.svelte';
  import {
    askedFor,
    leaveOut,
    likelyStep,
    sitesLeftOut,
    stepsItCouldBe,
  } from './new-site';

  let {
    sites,
    steps,
    joined,
    facilities,
    locations,
    systemName,
    lead,
    asking = $bindable(false),
    onlink,
  }: {
    /** The member's real sites in this system. */
    sites: readonly HaulSite[];
    steps: readonly PlannerSite[];
    joined: JoinedSites;
    facilities: readonly PlanFacilityV1[];
    locations: readonly PlannerLocation[];
    systemName: string;
    /** What the box begins with, where this is its first line. */
    lead: string | null;
    /** Whether there is a question, for the box it is a line of. */
    asking?: boolean;
    /** The member said the site is that step; `patch` is what changes on it. */
    onlink: (
      stepId: string,
      marketId: number,
      patch: Partial<Pick<PlannerSite, 'status' | 'name'>>,
    ) => void;
  } = $props();

  const storage = typeof localStorage === 'undefined' ? null : localStorage;
  let left = $state.raw(sitesLeftOut(storage));
  /** The newest site nobody has said anything about, and what it could be. */
  const asked = $derived.by(() => {
    for (const site of sites) {
      if (
        site.state !== 'building' ||
        isForgotten(site) ||
        left.includes(site.market_id) ||
        planStep(site, steps, joined) !== null
      )
        continue;
      const could = stepsItCouldBe(site, steps, sites, joined);
      if (could.length > 0) return { site, could };
    }
    return null;
  });
  const haul = createQuery(() => ({
    // Told of every change, whichever answer comes first.
    notifyOnChangeProps: 'all' as const,
    queryKey: [...HAUL_HOLD_KEY, 'for', asked?.site.market_id ?? null],
    queryFn: ({ signal }) => getHaul(signal),
    enabled: asked !== null,
    staleTime: 60_000,
    retry: false,
  }));
  const figures = createQuery(() => ({
    // Told of every change, whichever answer comes first.
    notifyOnChangeProps: 'all' as const,
    queryKey: ['ed-finder', 'plan-cargo-figures'],
    queryFn: ({ signal }) => getPlanCargoFigures(signal),
    enabled: asked !== null,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  }));
  const settled = $derived(!haul.isPending && !figures.isPending);
  $effect.pre(() => {
    asking = asked !== null && settled;
  });
  const likely = $derived.by(() => {
    const build = haul.data?.builds.find(
      (one) => one.market_id === asked?.site.market_id,
    );
    if (!asked || !build || !figures.data) return null;
    const index = likelyStep(askedFor(build), asked.could, steps, figures.data);
    return index === null ? null : steps[index].site_id;
  });

  function words(index: number): string {
    const step = steps[index];
    const facility = facilities.find((one) => one.id === step.facility_id);
    const body = bodyWords(step.body_ref, locations, systemName);
    return `step ${index + 1}, ${stepOnBody(step, facility, facilities, body)}`;
  }
</script>

{#if asked && settled}
  {@const { site, could } = asked}
  {#key site.market_id}
    <NewSite
      {lead}
      site={site.site_name ?? 'not named yet'}
      steps={could.map((index) => ({
        id: steps[index].site_id,
        words: words(index),
      }))}
      {likely}
      onyes={(id) => {
        const step = steps.find((one) => one.site_id === id);
        if (step) onlink(id, site.market_id, linkPatch(step, site, false));
      }}
      onleave={() => (left = leaveOut(storage, site.market_id))}
    />
  {/key}
{/if}
