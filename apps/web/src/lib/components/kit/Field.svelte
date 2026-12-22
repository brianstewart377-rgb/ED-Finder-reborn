<script lang="ts">
  // A box to fill in with its name above it. What is inside, an <input>, a
  // <select> or a textarea, is sunk into the page by the shared styles.
  import type { Snippet } from 'svelte';

  let {
    label,
    hint,
    children,
  }: {
    label: string;
    /** A few words under the box. */
    hint?: string;
    children: Snippet;
  } = $props();
</script>

<label class="kit-field">
  <span>{label}</span>
  {@render children()}
  {#if hint}<small>{hint}</small>{/if}
</label>

<style>
  .kit-field {
    display: grid;
    gap: 0.3rem;
    min-width: 0;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .kit-field :global(:is(input, select, textarea)) {
    width: 100%;
    min-width: 0;
    min-height: 2.6rem;
    padding: 0 0.7rem;
    font-size: 0.9rem;
  }
</style>
