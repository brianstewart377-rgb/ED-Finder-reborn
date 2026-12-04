<script lang="ts">
  // Choosing which system to plan: the systems the member is building in
  // (from Haul), the plans kept in this browser, or any system by name.
  import { createQuery } from '@tanstack/svelte-query';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { getHaulSites, type AutocompleteSystem } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import { findHome } from '$lib/features/explore/find-home';
  import ReferenceSystemCombobox from '$lib/features/home/ReferenceSystemCombobox.svelte';
  import { colonyProjects } from '$lib/persistence/stores';
  import { HAUL_SITES_KEY, countsText, sitesBySystem } from './haul-sites';

  let { problem = null }: { problem?: string | null } = $props();

  const all = createQuery(() => ({
    queryKey: HAUL_SITES_KEY,
    queryFn: ({ signal }) => getHaulSites(signal),
    enabled: $auth.authenticated,
    staleTime: 60_000,
    retry: false,
  }));
  const building = $derived(
    $auth.authenticated && all.data ? sitesBySystem(all.data.sites) : [],
  );
  // One line per system with planner sites kept in this browser.
  const kept = $derived.by(() => {
    const found: { id64: string; name: string; sites: number }[] = [];
    for (const project of Object.values($colonyProjects.value.state.projects)) {
      if (project.archived_at) continue;
      const sites = project.build_plan_placements.filter(
        (placement) => placement.schema === 'cpe_site_v1',
      ).length;
      if (!sites || found.some((plan) => plan.id64 === project.system_id64))
        continue;
      found.push({
        id64: project.system_id64,
        name:
          typeof project.system_name === 'string' && project.system_name
            ? project.system_name
            : `System ${project.system_id64}`,
        sites,
      });
    }
    return found;
  });

  let picked = $state<AutocompleteSystem | null>(null);
  $effect(() => {
    if (picked) void goto(resolve(`/plan?system=${picked.id64}`));
  });
</script>

<main class="product-page inspect-page plan-chooser">
  <h1>Colony planner</h1>
  {#if problem}<p role="alert">{problem}</p>{/if}
  <p>Choose the system to plan.</p>

  <section aria-labelledby="plan-choose-building">
    <h2 id="plan-choose-building">Systems you are building in</h2>
    {#if $auth.loading}
      <p role="status">Loading your account…</p>
    {:else if !$auth.authenticated}
      <p class="state-copy" data-testid="plan-choose-sign-in">
        Sign in, with the button above, to see the systems Haul knows you are
        building in.
      </p>
    {:else if all.isPending}
      <p aria-live="polite">Loading your systems…</p>
    {:else if all.isError}
      <p class="state-copy" data-testid="plan-choose-no-haul">
        Your construction sites could not be read just now. You can still open a
        system by name below.
      </p>
    {:else if building.length === 0}
      <p class="state-copy" data-testid="plan-choose-none">
        Haul has no construction sites of yours yet. It learns of one when you
        dock there with the ED-Finder plugin running in EDMC.
      </p>
    {:else}
      <ul data-testid="plan-choose-systems">
        {#each building as system (system.system_id64)}
          <li>
            <a href={resolve(`/plan?system=${system.system_id64}`)}
              >{system.system_name ?? `System ${system.system_id64}`}</a
            >
            <span class="state-copy">{countsText(system)}</span>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  {#if kept.length > 0}
    <section aria-labelledby="plan-choose-kept">
      <h2 id="plan-choose-kept">Plans kept in this browser</h2>
      <ul data-testid="plan-choose-kept-list">
        {#each kept as plan (plan.id64)}
          <li>
            <a href={resolve(`/plan?system=${plan.id64}`)}>{plan.name}</a>
            <span class="state-copy"
              >{plan.sites === 1 ? '1 site' : `${plan.sites} sites`}</span
            >
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <section aria-labelledby="plan-choose-any">
    <h2 id="plan-choose-any">Any other system</h2>
    <div class="plan-choose-search">
      <ReferenceSystemCombobox
        bind:selected={picked}
        inputId="plan-choose-system"
        label="System name"
      />
    </div>
    <nav aria-label="Other ways to choose a system">
      <a class="secondary-button" href={resolve(findHome())}>Explore</a>
      <a class="secondary-button" href={resolve('/inspect')}>Inspect</a>
    </nav>
  </section>
</main>

<style>
  .plan-chooser section {
    margin-top: 1.5rem;
  }
  .plan-chooser h2 {
    margin: 0 0 0.5rem;
    font-size: 1.05rem;
  }
  .plan-chooser ul {
    display: grid;
    gap: 0.4rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .plan-chooser li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.75rem;
  }
  .plan-choose-search {
    max-width: 28rem;
    margin-bottom: 0.75rem;
  }
</style>
