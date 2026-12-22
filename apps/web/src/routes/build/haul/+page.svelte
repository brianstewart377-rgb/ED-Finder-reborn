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

<svelte:head><title>Haul — ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page haul-page">
  <div class="haul-title">
    <h1>Haul</h1>
    <BuildSwitch on="haul" system={isId64(system) ? system : null} />
  </div>
  <HaulBoard {system} onpick={follow} />
</main>

<style>
  .haul-title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    margin-bottom: 0.75rem;
  }
  h1 {
    margin: 0.5rem 0 0;
    font-size: clamp(1.7rem, 3vw, 2.6rem);
  }
</style>
