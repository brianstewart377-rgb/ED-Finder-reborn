<script lang="ts">
  // On a plan of a system that is not the member's yet: whether it can be
  // claimed. Nothing once it is their colony, which the plan is then about.
  import type { Id64 } from '$lib/domain/id64';
  import { createCanClaim } from './can-claim.svelte';
  import CanClaim from './CanClaim.svelte';

  let { id64, name }: { id64: Id64; name: string } = $props();
  const claims = createCanClaim(() => [id64], { mine: true });
</script>

{#if !claims.mine(id64)}
  <CanClaim line={claims.line(id64)} {name} />
{/if}
