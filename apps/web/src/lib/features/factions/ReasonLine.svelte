<script lang="ts">
  // Why a system needs a look: a badge, and a few words.
  import Badge from '$lib/components/kit/Badge.svelte';
  import type { Reason } from './factions';

  let { reasons }: { reasons: readonly Reason[] } = $props();
</script>

<ul class="reasons">
  {#each reasons as { badge, text, tone } (badge + text)}
    <li><Badge {tone}>{badge}</Badge> <span>{text}</span></li>
  {/each}
</ul>

<style>
  .reasons {
    display: grid;
    gap: 0.4rem;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 0.9rem;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.6rem;
  }
  span {
    overflow-wrap: anywhere;
  }
</style>
