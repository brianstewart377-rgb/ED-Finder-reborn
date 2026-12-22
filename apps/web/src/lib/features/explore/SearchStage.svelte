<script lang="ts">
  // How Find and Exobiology stand: the search at the left, which stays in view
  // while what it found scrolls past beside it. Narrow, one after the other.
  import type { Snippet } from 'svelte';

  let {
    search,
    beside = false,
    element = $bindable(),
    children,
  }: {
    search: Snippet;
    /** A side panel about one of those found is open: they move over, so that
     * they stand beside it. */
    beside?: boolean;
    /** The search's column, for what opens beside it. */
    element?: HTMLElement;
    children: Snippet;
  } = $props();
</script>

<div class="search-stage" class:beside>
  <div class="search-column" bind:this={element}>{@render search()}</div>
  <div class="found">{@render children()}</div>
</div>

<style>
  .search-stage {
    display: grid;
    grid-template-columns: 19.5rem minmax(0, 1fr);
    align-items: start;
    gap: 1rem;
  }
  .search-column,
  .found {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.9rem;
    min-width: 0;
  }
  .found {
    container: found / inline-size;
  }
  @media (min-width: 1200px) {
    :global(main:has(.search-stage.beside)) {
      width: auto;
      margin-right: calc(var(--side-panel-width, 34rem) + 1.9rem);
      margin-left: max(1rem, (100% - 100rem) / 2);
    }
  }
  @media (max-width: 900px) {
    .search-stage {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (min-width: 901px) {
    /* Its own padding is the room the frames' light needs. */
    .search-column {
      position: sticky;
      top: 0.5rem;
      z-index: 2;
      max-height: calc(100dvh - 1rem);
      margin: -0.6rem;
      padding: 0.6rem;
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
    }
  }
</style>
