<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import { isId64 } from '$lib/domain/id64';
  import BuildSwitch from '$lib/features/build/BuildSwitch.svelte';
  import HaulBoard from '$lib/features/haul/HaulBoard.svelte';

  const system = $derived(page.url.searchParams.get('system'));

  /** The address follows the system chosen in Haul, so that Plan in the
   * switch opens that one's plan. A system the game has given no number has
   * no plan and no address: the one open in Plan stays. */
  function follow(picked: string): void {
    if (!isId64(picked)) return;
    void goto(resolve(`/build/haul?system=${picked}`), {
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
    {switches}
    onpick={follow}
  />
</main>
