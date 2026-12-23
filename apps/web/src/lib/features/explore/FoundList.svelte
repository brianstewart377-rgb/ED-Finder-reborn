<script lang="ts">
  // The systems that were found, as tiles: the best one across the whole width
  // and the rest beside each other under it.
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    element = $bindable(),
    children,
    ...rest
  }: {
    element?: HTMLUListElement;
    children: Snippet;
  } & HTMLAttributes<HTMLUListElement> = $props();
</script>

<ul {...rest} class={['found-list', rest.class]} bind:this={element}>
  {@render children()}
</ul>

<style>
  .found-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(19rem, 100%), 1fr));
    gap: 0.8rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .found-list > :global(li) {
    /* A tile goes by its own width: beside an open panel it has little. */
    container: found-tile / inline-size;
    min-width: 0;
    scroll-margin-block: 0.75rem;
  }
  .found-list > :global(li.best) {
    grid-column: 1 / -1;
  }
</style>
