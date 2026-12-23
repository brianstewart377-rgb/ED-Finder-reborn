<script lang="ts">
  // What the member counted themselves, set apart from what the site predicts,
  // with what it changes in Find's advice where it does.
  import { Pencil } from '@lucide/svelte';

  let { words, changes = null }: { words: string; changes?: string | null } =
    $props();
</script>

<p class="you-counted" data-you-counted>
  <Pencil aria-hidden="true" size={15} />
  <span
    >{words}.
    {#if changes}<strong data-count-changes>{changes}</strong>{/if}</span
  >
</p>

<style>
  p {
    display: flex;
    gap: 0.5rem;
    align-items: baseline;
    margin: 0;
    color: var(--text);
    overflow-wrap: anywhere;
  }
  p > :global(svg) {
    flex: none;
    color: var(--neon-hi);
    transform: translateY(0.15em);
  }
</style>
