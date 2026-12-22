<script lang="ts">
  // Plan's opening page: any system by name, then a card for every system the
  // member is colonising: the ones Haul has seen them dock at a construction
  // site in, and the ones with a plan kept in this browser.
  import { createQuery } from '@tanstack/svelte-query';
  import { tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { getHaulSites, type AutocompleteSystem } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import { findHome } from '$lib/features/explore/find-home';
  import ReferenceSystemCombobox from '$lib/features/home/ReferenceSystemCombobox.svelte';
  import BuildSwitch from '$lib/features/build/BuildSwitch.svelte';
  import { colonyProjects, planFavourites } from '$lib/persistence/stores';
  import { HAUL_SITES_KEY, followsTheGame, loadJoined } from './haul-sites';
  import {
    favouritesFirst,
    systemOverviews,
    toggleFavourite,
    totalCounts,
  } from './overview';
  import PlanIcon from './PlanIcon.svelte';
  import SystemCard from './SystemCard.svelte';

  let { problem = null }: { problem?: string | null } = $props();

  const all = createQuery(() => ({
    queryKey: HAUL_SITES_KEY,
    queryFn: ({ signal }) => getHaulSites(signal),
    enabled: $auth.authenticated,
    staleTime: 60_000,
    retry: false,
  }));
  /** Haul has answered, or will not be asked. */
  const settled = $derived(
    !$auth.loading && (!$auth.authenticated || !all.isPending),
  );

  planFavourites.hydrate();
  const favourites = $derived($planFavourites.value);
  const storage = typeof localStorage === 'undefined' ? null : localStorage;
  const joined = loadJoined(storage);
  const follow = followsTheGame(storage);
  const systems = $derived(
    systemOverviews(
      $colonyProjects.value.state.projects,
      $auth.authenticated && all.data ? all.data.sites : [],
      joined,
      follow,
    ),
  );
  const shown = $derived(favouritesFirst(systems, favourites));
  const totals = $derived(totalCounts(shown));

  let grid = $state<HTMLUListElement>();
  let onlySwitch = $state<HTMLButtonElement>();
  /** Stars a system or takes the star off. The card may move, or go when only
   * favourites are shown: focus stays on its star, or goes to the switch. */
  async function star(id64: string): Promise<void> {
    planFavourites.set(toggleFavourite(favourites, id64));
    await tick();
    const card = [
      ...(grid?.querySelectorAll<HTMLElement>('[data-system-card]') ?? []),
    ].find((element) => element.dataset.systemCard === id64);
    (card?.querySelector<HTMLElement>('[data-card-star]') ?? onlySwitch)?.focus(
      { preventScroll: true },
    );
  }

  let picked = $state<AutocompleteSystem | null>(null);
  $effect(() => {
    if (picked) void goto(resolve(`/build/plan?system=${picked.id64}`));
  });
</script>

<main class="product-page plan-chooser">
  <div class="plan-chooser-title">
    <h1>Colony planner</h1>
    <BuildSwitch on="plan" />
  </div>
  {#if problem}<p role="alert">{problem}</p>{/if}

  <section aria-labelledby="plan-choose-any">
    <h2 id="plan-choose-any">Plan any system</h2>
    <div class="plan-choose-row">
      <div class="plan-choose-search">
        <ReferenceSystemCombobox
          bind:selected={picked}
          inputId="plan-choose-system"
          label="System name"
        />
      </div>
      <nav aria-label="Other ways to choose a system">
        <a class="secondary-button" href={resolve(findHome())}>Find</a>
        <a class="secondary-button" href={resolve('/system')}>System</a>
      </nav>
    </div>
  </section>

  <section aria-labelledby="plan-choose-yours">
    <h2 id="plan-choose-yours">Your systems</h2>
    {#if $auth.loading}
      <p role="status">Loading your account…</p>
    {:else if !$auth.authenticated}
      <p class="state-copy" data-testid="plan-choose-sign-in">
        Sign in, with the button above, to see the systems Haul knows you are
        building in.
      </p>
    {:else if all.isPending}
      <p role="status">Loading your systems…</p>
    {:else if all.isError}
      <div class="plan-choose-failed" data-testid="plan-choose-no-haul">
        <p class="state-copy">
          Your construction sites could not be read just now.
          {systems.length
            ? 'Only the plans kept in this browser are shown.'
            : 'You can still open a system by name above.'}
        </p>
        <button
          type="button"
          class="quiet-button"
          onclick={() => void all.refetch()}>Try again</button
        >
      </div>
    {:else if !all.data.sites.some((site) => site.system_id64)}
      <p class="state-copy" data-testid="plan-choose-none">
        Haul has no construction sites of yours yet. It learns of one when you
        dock there with the ED-Finder plugin running in EDMC.
      </p>
    {/if}

    {#if systems.length > 0}
      <div class="plan-choose-bar" data-testid="plan-choose-totals">
        <ul aria-label="Totals of the systems shown">
          <li>
            <strong>{shown.length}</strong>
            {shown.length === 1 ? 'system' : 'systems'}
          </li>
          <li>
            <PlanIcon kind="complete" /> <strong>{totals.complete}</strong> finished
          </li>
          <li>
            <PlanIcon kind="building" /> <strong>{totals.building}</strong> being
            built
          </li>
          <li>
            <PlanIcon kind="planned" /> <strong>{totals.planned}</strong> planned
          </li>
        </ul>
        <div class="plan-choose-only">
          <span id="plan-choose-only-label">Favourites only</span>
          <button
            type="button"
            class="kit-switch"
            role="switch"
            aria-checked={favourites.only}
            aria-labelledby="plan-choose-only-label"
            onclick={() =>
              planFavourites.set({ ...favourites, only: !favourites.only })}
            bind:this={onlySwitch}
          ></button>
        </div>
      </div>
      {#if shown.length > 0}
        <ul
          class="plan-choose-grid"
          aria-label="Your systems"
          data-testid="plan-choose-systems"
          bind:this={grid}
        >
          {#each shown as system (system.id64)}
            <li>
              <SystemCard
                {system}
                favourite={favourites.systems.some((id) => id === system.id64)}
                onfavourite={() => void star(system.id64)}
                ready={settled}
              />
            </li>
          {/each}
        </ul>
      {:else}
        <p class="state-copy" data-testid="plan-choose-no-favourites">
          No favourites yet. Turn off “Favourites only” to see every system, and
          press the star on a card to make it one.
        </p>
      {/if}
    {/if}
  </section>
</main>

<style>
  .plan-chooser-title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }
  /* Smaller than other pages' titles: the cards are what the page is for. */
  .plan-chooser h1 {
    margin: 0.5rem 0 0;
    font-size: clamp(1.7rem, 3vw, 2.6rem);
  }
  .plan-chooser section {
    margin-top: 1.5rem;
  }
  .plan-chooser h2 {
    margin: 0 0 0.5rem;
    font-size: 1.05rem;
  }
  .plan-chooser ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .plan-choose-row {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.75rem 1rem;
  }
  .plan-choose-search {
    flex: 1 1 16rem;
    max-width: 28rem;
  }
  .plan-choose-failed {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
  }
  .plan-choose-failed p {
    margin: 0;
  }
  .plan-choose-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1.5rem;
    margin: 0.75rem 0;
  }
  .plan-choose-bar ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1.25rem;
    font-variant-numeric: tabular-nums;
  }
  .plan-choose-only {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .plan-choose-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(19rem, 100%), 1fr));
    gap: 1rem;
  }
</style>
