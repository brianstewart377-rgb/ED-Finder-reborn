<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import { isId64 } from '$lib/domain/id64';
  import BuildSwitch from '$lib/features/build/BuildSwitch.svelte';
  import type { TickedSide } from '$lib/features/haul/haul';
  import HaulBoard from '$lib/features/haul/HaulBoard.svelte';

  const system = $derived(page.url.searchParams.get('system'));

  /** The address follows the system chosen in Haul, so that Plan in the
   * switch opens that one's plan. With a system in it the page opens on that
   * one's ticked builds, so it says when all of them are added up: loaded
   * again, it is as it was. A system the game has given no number has
   * no plan and no address: the one open in Plan stays. */
  function follow(picked: string, side: TickedSide): void {
    if (!isId64(picked)) return;
    const all = side === 'all' ? '&ticked=all' : '';
    void goto(resolve(`/build/haul?system=${picked}${all}` as '/build/haul'), {
      replaceState: true,
      keepFocus: true,
      noScroll: true,
    });
  }
</script>

<svelte:head><title>Haul · ED-Finder</title></svelte:head>
<WorkspaceHeader />
{#snippet switches()}
  <BuildSwitch on="haul" system={isId64(system) ? system : null} />
{/snippet}
<main class="product-page">
  <HaulBoard
    {system}
    step={page.url.searchParams.get('step')}
    buy={page.url.searchParams.get('buy')}
    build={page.url.searchParams.get('build')}
    open={page.url.searchParams.get('open')}
    ticked={page.url.searchParams.get('ticked')}
    {switches}
    onpick={follow}
  />
</main>
