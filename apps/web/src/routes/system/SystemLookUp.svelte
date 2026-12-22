<script lang="ts">
  // The System page with no system to show: a search box, then the systems this
  // browser already knows the member cares about.
  import { createQuery } from '@tanstack/svelte-query';
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { getSystemSummary, type AutocompleteSystem } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import type { Id64 } from '$lib/domain/id64';
  import { findHome } from '$lib/features/explore/find-home';
  import { createWatchlistQuery } from '$lib/features/explore/watchlist-query.svelte';
  import ReferenceSystemCombobox from '$lib/features/home/ReferenceSystemCombobox.svelte';
  import { usePersistenceContext } from '$lib/persistence/context';
  import {
    RECENT_SYSTEMS_MAX,
    recentSystems,
  } from '$lib/persistence/recent-systems';

  let {
    asked = null,
  }: {
    /** What the address asked for, when it is not a system we have. */
    asked?: string | null;
  } = $props();

  type Pick = { id64: Id64; name: string };

  const { selectedSystem, pins, colonyProjects } = usePersistenceContext();
  const watchlist = createWatchlistQuery();
  recentSystems.hydrate();

  /** Each system once, the first time it is named, without the one asked for. */
  function once(picks: Pick[]): Pick[] {
    return picks.filter(
      (pick, at) =>
        pick.id64 !== asked &&
        picks.findIndex((other) => other.id64 === pick.id64) === at,
    );
  }

  // The selected system is the last one looked at, here or in Find. Only
  // its number is kept, so its name is asked for (the bar above every page
  // asks the same question, once for both). With no name it is left out.
  const selectedId = $derived($selectedSystem.value);
  const known = $derived(
    $recentSystems.value.find((entry) => entry.id64 === selectedId)?.name,
  );
  const summary = createQuery(() => ({
    queryKey: queryKeys.systemSummary(selectedId),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getSystemSummary(selectedId!, signal),
    enabled: selectedId !== null && selectedId !== asked && !known,
    staleTime: Infinity,
    retry: 0,
  }));
  const selectedName = $derived(known ?? summary.data?.name);

  const recent = $derived(
    once([
      ...(selectedId && selectedName
        ? [{ id64: selectedId, name: selectedName }]
        : []),
      ...$recentSystems.value,
    ]).slice(0, RECENT_SYSTEMS_MAX),
  );
  const saved = $derived(
    once([
      ...$pins.value,
      ...(watchlist.query.data?.watchlist ?? []).map((entry) => ({
        id64: entry.system_id64,
        name: entry.name,
      })),
    ]),
  );
  const planned = $derived(
    once(
      Object.values($colonyProjects.value.state.projects)
        .filter(
          (project) =>
            !project.archived_at &&
            project.build_plan_placements.some(
              (placement) => placement.schema === 'cpe_site_v1',
            ),
        )
        .map((project) => ({
          id64: project.system_id64,
          name:
            typeof project.system_name === 'string' && project.system_name
              ? project.system_name
              : `System ${project.system_id64}`,
        })),
    ),
  );
  const lists = $derived(
    [
      { key: 'recent', title: 'Looked at recently', picks: recent },
      { key: 'saved', title: 'Pinned and watched', picks: saved },
      { key: 'planned', title: 'Plans kept in this browser', picks: planned },
    ].filter((list) => list.picks.length > 0),
  );

  let picked = $state<AutocompleteSystem | null>(null);
  $effect(() => {
    if (picked) void goto(resolve(`/system?system=${picked.id64}`));
  });

  let search: ReferenceSystemCombobox;
  onMount(() => {
    // Not on a phone, where it would bring up the keyboard over the lists.
    if (window.matchMedia?.('(min-width: 901px)').matches) search.focus();
  });
</script>

<section class="system-detail look-up" aria-labelledby="look-up-title">
  <p class="eyebrow">System</p>
  <h1 id="look-up-title">
    {asked ? 'We couldn’t find that system.' : 'Look up a system'}
  </h1>
  <p class="state-copy" id="look-up-hint">
    {asked
      ? 'Search for it by name.'
      : 'See its bodies, its stations and which economies suit it.'}
  </p>
  <div class="look-up-search">
    <ReferenceSystemCombobox
      bind:this={search}
      bind:selected={picked}
      inputId="look-up-system"
      label="System name"
      describedBy={asked ? 'look-up-title look-up-hint' : 'look-up-hint'}
    />
  </div>
  {#if asked}
    <p class="look-up-asked">You asked for: <code>{asked}</code></p>
  {/if}

  {#each lists as list (list.key)}
    <section aria-labelledby={`look-up-${list.key}`}>
      <h2 id={`look-up-${list.key}`}>{list.title}</h2>
      <ul>
        {#each list.picks as pick (pick.id64)}
          <li>
            <a
              class="look-up-pick"
              href={resolve(`/system?system=${pick.id64}`)}>{pick.name}</a
            >
          </li>
        {/each}
      </ul>
    </section>
  {/each}

  <p class="look-up-explore">
    Don’t have a system in mind?
    <a href={resolve(findHome())}>Find systems by what you need</a>
  </p>
</section>

<style>
  #look-up-hint {
    margin: 0.5rem 0 0;
  }
  .look-up-search {
    max-width: 32rem;
    margin-top: 1rem;
  }
  .look-up-asked {
    margin: 0.75rem 0 0;
    color: var(--text-muted);
    font-size: 0.8rem;
    overflow-wrap: anywhere;
  }
  .look-up section {
    margin-top: 1.5rem;
  }
  h2 {
    margin: 0 0 0.6rem;
    font-size: 1rem;
  }
  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .look-up-pick {
    display: inline-flex;
    align-items: center;
    min-height: 2.5rem;
    padding: 0.4rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel-sunken);
    overflow-wrap: anywhere;
  }
  .look-up-pick:hover {
    border-color: var(--line-strong);
  }
  .look-up-explore {
    margin: 1.75rem 0 0;
    color: var(--text-muted);
    font-size: 0.875rem;
  }
  .look-up-explore a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
</style>
