<script lang="ts">
  // The Finder's system-name box and the suggestions under it. The Explore
  // page decides what choosing a system does, and what emptying the box does.
  // Moved here from ExploreWorkspace.svelte on 15 November 2026; its looks
  // come from app.css (.combobox-wrap, .search-control, .suggestions).
  import { createQuery } from '@tanstack/svelte-query';
  import { Search, X } from '@lucide/svelte';
  import {
    autocompleteSystems,
    type AutocompleteSystem,
  } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { leavesFocus } from '$lib/components/kit/leaves-focus';
  import MySystems from '$lib/features/my-systems/MySystems.svelte';

  let {
    query = $bindable(''),
    label = 'System name',
    onchoose,
    onemptied,
    clearLabel = null,
    onclear,
  }: {
    /** What is typed in the box. */
    query?: string;
    label?: string;
    /** A suggestion was chosen, by click or with Enter. */
    onchoose: (hit: AutocompleteSystem) => void;
    /** The box was emptied by typing. */
    onemptied: () => void;
    /** When set, an × in the box, named this, calls `onclear`. */
    clearLabel?: string | null;
    onclear?: () => void;
  } = $props();

  let activeSuggestion = $state(-1);
  let autocompleteOpen = $state(false);
  let searchInput = $state<HTMLInputElement>();
  const normalizedQuery = $derived(query.trim());
  const suggestions = createQuery(() => ({
    queryKey: queryKeys.autocomplete(normalizedQuery.toLocaleLowerCase()),
    queryFn: ({ signal }) => autocompleteSystems(normalizedQuery, signal),
    enabled: normalizedQuery.length >= 2,
    staleTime: 60_000,
  }));
  // Pressed while it is empty, it offers the member's own systems.
  const empty = $derived(query === '');
  let mine = $state.raw<readonly AutocompleteSystem[]>([]);
  const suggestionRows = $derived(
    empty ? mine : (suggestions.data?.results ?? []),
  );
  const expanded = $derived(
    autocompleteOpen &&
      (empty ? suggestionRows.length > 0 : normalizedQuery.length >= 2),
  );

  /** Puts the cursor in the box. */
  export function focus(options?: FocusOptions): void {
    searchInput?.focus(options);
  }

  /** Closes the suggestions. */
  export function close(): void {
    autocompleteOpen = false;
  }

  function chooseSuggestion(hit: AutocompleteSystem): void {
    query = hit.name;
    autocompleteOpen = false;
    onchoose(hit);
  }

  function handleQueryInput(event: Event): void {
    if (!(event.currentTarget as HTMLInputElement).value.trim()) onemptied();
    autocompleteOpen =
      (event.currentTarget as HTMLInputElement).value.trim().length >= 2;
    activeSuggestion = -1;
  }

  function handleQueryKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && autocompleteOpen) {
      autocompleteOpen = false;
      event.preventDefault();
      return;
    }
    if (!autocompleteOpen || !suggestionRows.length) {
      if (event.key === 'ArrowDown' && (empty || suggestionRows.length)) {
        autocompleteOpen = true;
        event.preventDefault();
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      activeSuggestion = (activeSuggestion + 1) % suggestionRows.length;
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      activeSuggestion =
        activeSuggestion <= 0
          ? suggestionRows.length - 1
          : activeSuggestion - 1;
    } else if (event.key === 'Home') {
      event.preventDefault();
      activeSuggestion = 0;
    } else if (event.key === 'End') {
      event.preventDefault();
      activeSuggestion = suggestionRows.length - 1;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // Of the member's own systems none is taken before it is marked.
      const hit =
        suggestionRows[
          empty ? activeSuggestion : Math.max(0, activeSuggestion)
        ];
      if (hit) chooseSuggestion(hit);
    }
  }
</script>

<div class="combobox-wrap">
  <label for="system-search">{label}</label>
  <div class="search-control">
    <Search aria-hidden="true" size={19} />
    <input
      id="system-search"
      type="search"
      placeholder="Try Sol, Achenar, Lave…"
      autocomplete="off"
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={expanded}
      aria-controls="system-suggestions"
      aria-activedescendant={autocompleteOpen &&
      suggestionRows[activeSuggestion]
        ? `suggestion-${activeSuggestion}`
        : undefined}
      bind:this={searchInput}
      bind:value={query}
      oninput={handleQueryInput}
      onfocus={() => (autocompleteOpen = normalizedQuery.length >= 2)}
      onclick={() => {
        if (!empty || autocompleteOpen) return;
        autocompleteOpen = true;
        activeSuggestion = -1;
      }}
      onblur={() => {
        if (empty) autocompleteOpen = false;
      }}
      onkeydown={handleQueryKeydown}
    />
    {#if clearLabel && onclear}
      <button
        type="button"
        class="search-clear"
        aria-label={clearLabel}
        title={clearLabel}
        onclick={onclear}><X aria-hidden="true" size={18} /></button
      >
    {/if}
  </div>
  {#if autocompleteOpen && empty}
    <MySystems
      id="system-suggestions"
      optionId={(index) => `suggestion-${index}`}
      active={activeSuggestion}
      onlist={(systems) => (mine = systems)}
      onchoose={chooseSuggestion}
    />
  {:else if expanded}
    <div
      id="system-suggestions"
      class="suggestions"
      role="listbox"
      aria-label="System suggestions"
      {@attach leavesFocus}
    >
      {#if suggestions.isPending}
        <p role="status">Looking for it…</p>
      {:else if suggestions.isError}
        <div role="alert">
          <p>No names could be looked up just now.</p>
          <button type="button" onclick={() => suggestions.refetch()}
            >Try again</button
          >
        </div>
      {:else if suggestionRows.length === 0}
        <p>No matching systems.</p>
      {:else}
        {#each suggestionRows as hit, index (hit.id64)}
          <button
            id={`suggestion-${index}`}
            type="button"
            role="option"
            aria-selected={index === activeSuggestion}
            class:active={index === activeSuggestion}
            onclick={() => chooseSuggestion(hit)}
          >
            <span>{hit.name}</span>
          </button>
        {/each}
      {/if}
    </div>
  {/if}
</div>

<style>
  /* The frame round the magnifier, the name and the × shows the focus. */
  .combobox-wrap .search-control input:focus-visible {
    outline: none;
  }
</style>
