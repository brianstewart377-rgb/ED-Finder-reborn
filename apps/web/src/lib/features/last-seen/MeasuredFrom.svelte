<script lang="ts">
  // The distances on this page are not from the one it goes by: why, from whose
  // place they are instead, and what to do about it (`measuredFrom` in last-seen.ts).
  // Nothing where they are from that one.
  import Term from '$lib/features/explore/Term.svelte';
  import type { Measured } from './last-seen';

  let { measured }: { measured: Measured | null } = $props();
</script>

{#if measured?.said}
  <p class="measured-from" data-testid="measured-from">
    <span role="status">{measured.said.what}</span>
    {#if measured.said.todo}<Term
        label="What to do"
        help={measured.said.todo}
      />{/if}
  </p>
{/if}

<style>
  .measured-from {
    margin: 0;
    font-size: 0.85rem;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
</style>
