<script lang="ts">
  // How Find and Exobiology stand: the search at the left, which stays in view
  // while what it found scrolls past beside it. Narrow, one after the other:
  // there the search folds into one line once it has found something, so that
  // what it found is on the first screen.
  import { untrack, type Snippet } from 'svelte';
  import { Search } from '@lucide/svelte';
  import Key from '$lib/components/kit/Key.svelte';

  let {
    search,
    asked = null,
    folded = $bindable(false),
    beside = false,
    element = $bindable(),
    children,
  }: {
    search: Snippet;
    /** What was searched for, in one line; none before there is an answer. */
    asked?: string | null;
    /** Narrow, only that line shows, with a key to change it. The page folds
     * the search when it has found something. */
    folded?: boolean;
    /** A side panel about one of those found is open: they move over, so that
     * they stand beside it. */
    beside?: boolean;
    /** The search's column, for what opens beside it. */
    element?: HTMLElement;
    children: Snippet;
  } = $props();

  const id = $props.id();
  let form = $state<HTMLElement>();
  let line = $state<HTMLElement>();
  let was = untrack(() => folded);
  $effect(() => {
    const now = folded;
    const before = was;
    was = now;
    if (!now || before || !form || !line) return;
    // The form has just gone, on a narrow screen: the line it became comes
    // into view, and has the focus if the form had it.
    if (getComputedStyle(form).display !== 'none') return;
    line.scrollIntoView?.({ block: 'nearest' });
    const focused = document.activeElement;
    if (!focused || focused === document.body || form.contains(focused))
      line.querySelector('button')?.focus({ preventScroll: true });
  });
</script>

<div class="search-stage" class:beside>
  <div
    class="search-column"
    class:folded={folded && asked !== null}
    bind:this={element}
  >
    {#if asked !== null}
      <div class="asked kit-panel" data-testid="searched-for" bind:this={line}>
        <Search size={16} aria-hidden="true" />
        <p>{asked}</p>
        <Key
          aria-expanded={!folded}
          aria-controls={`${id}-search`}
          onclick={() => (folded = !folded)}>{folded ? 'Change' : 'Hide'}</Key
        >
      </div>
    {/if}
    <div class="search-form" id={`${id}-search`} bind:this={form}>
      {@render search()}
    </div>
  </div>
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
  .search-form,
  .found {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.9rem;
    min-width: 0;
  }
  .found {
    container: found / inline-size;
  }
  @media (min-width: 75rem) {
    :global(main:has(.search-stage.beside)) {
      width: auto;
      margin-right: calc(var(--side-panel-width, 34rem) + 1.9rem);
      margin-left: max(1rem, (100% - 100rem) / 2);
    }
  }
  .asked {
    display: none;
  }
  @media (max-width: 56.25rem) {
    .search-stage {
      grid-template-columns: minmax(0, 1fr);
    }
    .asked {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      padding: 0.3rem 0.35rem 0.3rem 0.75rem;
      scroll-margin-block: 0.5rem;
    }
    .asked > :global(svg) {
      flex: none;
      color: var(--neon);
    }
    .asked p {
      flex: 1 1 0;
      min-width: 0;
      margin: 0;
      font-size: 0.88rem;
      font-weight: 650;
      line-height: 1.3;
      overflow-wrap: anywhere;
    }
    .folded .search-form {
      display: none;
    }
  }
  @media (width > 56.25rem) {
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
    /* The column scrolls, so a name box's list would be cut off at its foot:
       while one is open the column is tall enough for it. */
    .search-column:has(:global(.suggestions)) {
      align-content: start;
      min-height: min(27rem, 100dvh - 1rem);
    }
  }
</style>
