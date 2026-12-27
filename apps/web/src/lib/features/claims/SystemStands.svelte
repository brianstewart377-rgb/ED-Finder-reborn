<script lang="ts">
  // The line under a system's name on its own page: the member's colony, or
  // whether it can be claimed, and what that would open; then what they have there.
  import type { Id64 } from '$lib/domain/id64';
  import { asksWhatItOpens } from '$lib/features/opens/opens';
  import { createOpens } from '$lib/features/opens/opens.svelte';
  import Opens from '$lib/features/opens/Opens.svelte';
  import { createCanClaim } from './can-claim.svelte';
  import CanClaim from './CanClaim.svelte';

  let {
    id64,
    name,
    words,
    empty = false,
  }: {
    id64: Id64;
    name: string;
    words: string;
    /** No station is known there: it is most likely still to be claimed. */
    empty?: boolean;
  } = $props();
  const claims = createCanClaim(() => [id64], { mine: true });
  const line = $derived(claims.line(id64));
  const opens = createOpens(() => (asksWhatItOpens(line) ? [id64] : []));
</script>

<p class="stands" data-system-stands>
  <CanClaim {line} {name} whole />
  <!-- Its place is kept from the first, so that nothing moves as it comes. -->
  {#if line ? asksWhatItOpens(line) : empty}
    <Opens answer={opens(id64)} {name} />
  {/if}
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
