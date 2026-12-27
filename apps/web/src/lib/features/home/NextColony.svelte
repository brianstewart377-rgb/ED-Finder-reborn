<script lang="ts">
  // The next colony, for a member who may claim again: the system they have
  // planned, or saved, that a claim can be bought for now. With nothing being
  // built and none of those, the way to look for one.
  import { resolve } from '$app/paths';
  import { Search } from '@lucide/svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import CanClaim from '$lib/features/claims/CanClaim.svelte';
  import type { NextColonySays } from '$lib/features/claims/next-colony.svelte';
  import NowSystem from './NowSystem.svelte';
  import NowTile from './NowTile.svelte';

  let { says }: { says: NextColonySays } = $props();

  const NAMED = 2;
</script>

<NowTile
  title="Next colony"
  href={resolve((says.now.length ? '/build' : says.look) as '/build')}
  data-testid="now-next-colony"
>
  {#each says.now.slice(0, NAMED) as one (one.id64)}
    <div class="one">
      <NowSystem name={one.name} />
      <CanClaim line={one.line} name={one.name} whole />
      <a
        href={resolve(
          (one.planned
            ? `/build/plan?system=${one.id64}`
            : `/system?system=${one.id64}`) as '/build',
        )}
        >{one.planned
          ? `Your plan: ${one.planned} ${one.planned === 1 ? 'build' : 'builds'}`
          : 'You saved it: its page'}</a
      >
    </div>
  {:else}
    <p>Nothing of yours is being built.</p>
    <div>
      <Key href={resolve(says.look as '/build')}
        >{#snippet icon()}<Search size={16} aria-hidden="true" />{/snippet}Find
        one you can claim now</Key
      >
    </div>
  {/each}
  {#if says.who}<p>
      {says.who} can claim it: your other commander has a first port to finish.
    </p>{/if}
  {#if says.now.length > NAMED}<p>
      and {says.now.length - NAMED} more you can claim now
    </p>{/if}
</NowTile>

<style>
  .one {
    display: grid;
    justify-items: start;
    gap: 0.3rem;
  }
  .one + .one {
    padding-top: 0.55rem;
    border-top: 1px solid var(--line);
  }
  a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
</style>
