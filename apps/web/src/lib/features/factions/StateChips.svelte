<script lang="ts">
  // The states a faction is in, on their way, or wearing off, as small chips.
  import Badge from '$lib/components/kit/Badge.svelte';
  import type { Chip } from './factions';

  let { chips }: { chips: readonly Chip[] } = $props();
</script>

{#if chips.length > 0}
  <ul class="state-chips" aria-label="States">
    {#each chips as { text, tone } (text)}
      <li><Badge {tone}>{text}</Badge></li>
    {/each}
  </ul>
{/if}

<style>
  .state-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
