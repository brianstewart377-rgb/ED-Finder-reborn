<script lang="ts">
  // The System page with no system to show: a search box, then the member's own
  // systems, first of all where they are now.
  import { createQuery } from '@tanstack/svelte-query';
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { getSystemSummary, type AutocompleteSystem } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import type { Id64 } from '$lib/domain/id64';
  import { findHome } from '$lib/features/explore/find-link';
  import SystemSwitch from '$lib/features/factions/SystemSwitch.svelte';
  import ReferenceSystemCombobox from '$lib/features/home/ReferenceSystemCombobox.svelte';
  import {
    createMySystems,
    MOST_OF_A_KIND,
  } from '$lib/features/my-systems/my-systems.svelte';
  import { createMyNotes } from '$lib/features/notes/my-notes.svelte';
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

  type Pick = { id64: Id64; name: string; note?: string | null };
  const { selectedSystem } = usePersistenceContext();
  const notes = createMyNotes();
  /** What the box offers too when it is pressed empty: here it is in view. */
  const mine = createMySystems();
  const COLONIES = 'your-colonies-and-plans';
  const OWN = ['Where you are', 'Your carriers', 'Your colonies and plans'];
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
  // its number is kept, so its name is asked for. With no name it is left out.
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
      // The account's bookmarks and notes.
      ...notes.notes.map((one) => ({
        id64: one.system_id64,
        name: one.system_name ?? `System ${one.system_id64}`,
      })),
    ]),
  );
  const lists = $derived(
    [
      ...mine.groups
        .filter((group) => OWN.includes(group.title))
        .map(({ title, systems }) => ({
          key: title.toLowerCase().replaceAll(' ', '-'),
          title,
          picks: systems
            .map(({ system, note }): Pick => ({ ...system, note }))
            .filter((pick) => pick.id64 !== asked),
        })),
      { key: 'saved', title: 'Saved systems', picks: saved },
      { key: 'recent', title: 'Looked at recently', picks: recent },
    ].filter((list) => list.picks.length > 0),
  );

  let picked = $state<AutocompleteSystem | null>(null);
  $effect(() => {
    if (picked) void goto(resolve(`/system?system=${picked.id64}`));
  });

  let search: ReferenceSystemCombobox;
  onMount(() => {
    // Not on a phone, where it would bring up the keyboard over the lists.
    if (window.matchMedia?.('(width > 56.25rem)').matches) search.focus();
  });
</script>

<div class="look-up">
  <header>
    <div>
      <h1 id="look-up-title">
        {asked ? 'We couldn’t find that system.' : 'Look up a system'}
      </h1>
      <p id="look-up-hint">
        {asked
          ? 'Search for it by name.'
          : 'See its bodies, its stations and which economies suit it.'}
      </p>
    </div>
    <SystemSwitch on="look-up" />
  </header>
  <section class="kit-panel look-up-search" aria-labelledby="look-up-title">
    <ReferenceSystemCombobox
      bind:this={search}
      bind:selected={picked}
      inputId="look-up-system"
      label="System name"
      describedBy={asked ? 'look-up-title look-up-hint' : 'look-up-hint'}
    />
    {#if asked}
      <p class="look-up-asked">You asked for: <code>{asked}</code></p>
    {/if}
    <p class="look-up-explore">
      Don’t have a system in mind?
      <a href={resolve(findHome())}>Find systems by what you need</a>
    </p>
  </section>

  {#if lists.length > 0}
    <div class="look-up-lists">
      {#each lists as list (list.key)}
        <section class="kit-panel" aria-labelledby={`look-up-${list.key}`}>
          <h2 id={`look-up-${list.key}`}>{list.title}</h2>
          <ul>
            {#each list.picks as pick (pick.id64)}
              <li>
                <a
                  class="look-up-pick cut-key"
                  href={resolve(`/system?system=${pick.id64}`)}
                  ><span>{pick.name}</span>{#if pick.note}{' '}<small
                      >{pick.note}</small
                    >{/if}</a
                >
              </li>
            {/each}
          </ul>
          {#if list.key === COLONIES && list.picks.length >= MOST_OF_A_KIND}
            <p class="all"><a href={resolve('/build')}>All of them</a></p>
          {/if}
        </section>
      {/each}
    </div>
  {/if}
</div>

<style>
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1.1rem;
    padding: 0.9rem 0.35rem;
  }
  h1 {
    margin: 0;
    font-size: clamp(1.6rem, 2.4vw, 2.15rem);
    line-height: 1.1;
  }
  #look-up-hint {
    margin: 0.2rem 0 0;
    font-size: 0.85rem;
  }
  /* The search is what the page is for: a large box on a line of its own. */
  .look-up-search {
    display: grid;
    gap: 0.9rem;
    padding: 1.3rem 1.4rem;
  }
  .look-up-search > :global(.reference-system) {
    max-width: 46rem;
  }
  .look-up-search :global(input) {
    min-height: 3.4rem;
    padding-inline: 1.1rem;
    font-size: 1.15rem;
  }
  .look-up-asked,
  .look-up-explore {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.875rem;
    overflow-wrap: anywhere;
  }
  .look-up-explore a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .all {
    margin: 0.7rem 0 0;
    font-size: 0.875rem;
  }
  .all a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .look-up-lists {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr));
    align-items: start;
    gap: 1rem;
    margin-top: 1rem;
  }
  .look-up-lists section {
    padding: 0.9rem 1rem 1rem;
  }
  h2 {
    margin: 0 0 0.7rem;
    font-size: 1.25rem;
    line-height: 1.15;
  }
  ul {
    display: grid;
    gap: 0.45rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .look-up-pick {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 0.9rem;
    min-height: 2.6rem;
    padding: 0.4rem 0.9rem;
    border: 1.5px solid var(--key-line);
    border-radius: var(--radius-key);
    background: var(--row-face);
    background-origin: border-box;
    box-shadow: var(--shadow-key);
    font-weight: 600;
    text-decoration: none;
    overflow-wrap: anywhere;
    transition:
      border-color 0.16s var(--ease),
      transform 0.16s var(--ease);
  }
  small {
    color: var(--text-muted);
    font-size: 0.78rem;
    font-weight: 400;
  }
  .look-up-pick:is(:hover, :focus-visible) {
    border-color: var(--key-line-lit);
    transform: var(--key-lift);
  }
  .look-up-pick:active {
    transform: var(--key-sink);
  }
  @media (prefers-reduced-motion: reduce) {
    .look-up-pick {
      transition: none;
    }
  }
</style>
