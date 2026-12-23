<script lang="ts">
  // "Tell the others I'm bringing these", under the stops that have just been
  // sent to EDMC for a shared build: in one press what the form beside its
  // goods (BringForm) asks for one at a time.
  import { Check } from '@lucide/svelte';
  import {
    bringAllToHaulBuild,
    type HaulBuild,
    type HaulStop,
  } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import { tonnes } from './haul';
  import { broughtBy, isSharedWithMe, isTold, problemText } from './sharing';

  let {
    build,
    stops,
    ontold,
  }: {
    build: HaulBuild;
    stops: readonly Pick<HaulStop, 'goods'>[];
    /** Called once it is kept, so that the page asks again. */
    ontold: () => void | Promise<void>;
  } = $props();

  let busy = $state(false);
  let problem = $state<string | null>(null);
  const goods = $derived(broughtBy(stops, build));
  const told = $derived(goods.length > 0 && isTold(goods, build));
  const total = $derived(goods.reduce((sum, one) => sum + one.tonnes, 0));

  async function tell(): Promise<void> {
    busy = true;
    problem = null;
    try {
      await bringAllToHaulBuild(build.market_id, goods);
      await ontold();
    } catch (cause) {
      problem = problemText(cause);
    } finally {
      busy = false;
    }
  }
</script>

{#if goods.length > 0}
  <div class="tell" data-testid="haul-tell-others">
    {#if told}
      <p role="status">
        <Check size={17} aria-hidden="true" /> The others see that you are bringing
        these.
      </p>
    {:else}
      <Key disabled={busy} onclick={() => void tell()}
        >Tell the others I'm bringing these</Key
      >
      <small
        >{tonnes(total)} of {goods.length === 1
          ? '1 good'
          : `${goods.length} goods`}, with your name. It goes when you have
        delivered it, or after two days.{isSharedWithMe(build) && !build.helping
          ? ' It ticks the build too.'
          : ''}</small
      >
    {/if}
    {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  </div>
{/if}

<style>
  .tell {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.8rem;
    margin: 0.6rem 0 0.8rem;
  }
  small {
    flex: 1 1 16rem;
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.45;
  }
  p {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin: 0;
    font-size: 0.9rem;
  }
  p > :global(svg) {
    flex: none;
    color: var(--ok);
  }
  .problem {
    flex-basis: 100%;
    color: var(--danger);
  }
</style>
