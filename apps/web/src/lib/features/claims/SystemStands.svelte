<script lang="ts">
  // The line under a system's name on its own page: the member's colony, or
  // whether it can be claimed; then what they have there.
  import type { Id64 } from '$lib/domain/id64';
  import { createCanClaim } from './can-claim.svelte';
  import CanClaim from './CanClaim.svelte';

  let { id64, name, words }: { id64: Id64; name: string; words: string } =
    $props();
  const claims = createCanClaim(() => [id64], { mine: true });
</script>

<p class="stands" data-system-stands>
  <CanClaim line={claims.line(id64)} {name} whole />
  {#if words}<span>{words}</span>{/if}
</p>

<style>
  .stands {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.7rem;
    margin: 0.35rem 0 0.15rem;
    font-size: 0.95rem;
  }
</style>
