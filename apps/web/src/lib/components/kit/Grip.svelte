<script lang="ts">
  // The handle of a row that is moved by hand (rows-by-hand.svelte.ts).
  import type { HTMLButtonAttributes } from 'svelte/elements';

  let {
    label,
    open = false,
    ...rest
  }: {
    /** "Move Sol". */
    label: string;
    /** Its Move up and Move down show. */
    open?: boolean;
  } & HTMLButtonAttributes = $props();
</script>

<button
  type="button"
  title="Drag it, use the arrow keys, or press for Move up and Move down"
  {...rest}
  class={['kit-grip', rest.class]}
  aria-label={label}
  aria-expanded={open}
  data-moves="handle"
>
  <svg
    viewBox="0 0 10 16"
    width="10"
    height="16"
    aria-hidden="true"
    focusable="false"
    fill="currentColor"
    >{#each [3, 8, 13] as y (y)}<circle cx="3" cy={y} r="1.3" /><circle
        cx="7"
        cy={y}
        r="1.3"
      />{/each}</svg
  >
</button>

<style>
  .kit-grip {
    display: inline-grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    cursor: grab;
    /* A finger on the handle drags the row and does not scroll the page. */
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }
  .kit-grip:hover:not(:disabled),
  .kit-grip[aria-expanded='true'] {
    border-color: var(--line-strong);
    color: var(--text);
  }
  .kit-grip:active:not(:disabled) {
    cursor: grabbing;
  }
  .kit-grip:disabled {
    opacity: 0.3;
    cursor: default;
  }
</style>
