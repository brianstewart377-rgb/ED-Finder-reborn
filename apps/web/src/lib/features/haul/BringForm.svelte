<script lang="ts">
  // "I'm bringing the titanium": tells those who see a shared build, so that
  // two of them do not fetch the same thing. One good at a time. The site
  // keeps at most what the build still needs, and lets it go when it is
  // delivered, taken back, or after two days.
  import { bringToHaulBuild, type HaulBuild } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { isSharedWithMe, problemText, typedTonnes } from './sharing';

  let {
    build,
    onsaid,
  }: {
    build: HaulBuild;
    /** Called once it is kept, so that the page asks again. */
    onsaid: () => void | Promise<void>;
  } = $props();

  let symbol = $state('');
  let typed = $state('');
  let busy = $state(false);
  let problem = $state<string | null>(null);

  const goods = $derived(build.needs.goods);
  const good = $derived(goods.find((one) => one.symbol === symbol) ?? null);
  const amount = $derived(typedTonnes(typed));
  const help = $derived(
    `Everyone who sees this build sees your name with it. It goes when you have delivered it, when you take it back, or after two days.${
      isSharedWithMe(build) && !build.helping ? ' It ticks the build too.' : ''
    }`,
  );

  async function say(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!good || amount === null || busy) return;
    busy = true;
    problem = null;
    try {
      await bringToHaulBuild(
        build.market_id,
        good.symbol,
        Math.min(amount, good.left),
      );
      symbol = typed = '';
      await onsaid();
    } catch (cause) {
      problem = problemText(cause);
    } finally {
      busy = false;
    }
  }
</script>

<form onsubmit={(event) => void say(event)} data-testid="haul-bring">
  <span class="lead"><Term label="I'm bringing" {help} /></span>
  <select
    bind:value={symbol}
    aria-label="Good I'm bringing"
    data-testid="haul-bring-good"
  >
    <option value="">Choose a good</option>
    {#each goods as one (one.symbol)}
      <option value={one.symbol}>{one.name ?? one.symbol}</option>
    {/each}
  </select>
  <span class="amount"
    ><input
      type="text"
      inputmode="numeric"
      size="7"
      placeholder={good ? String(good.left) : ''}
      aria-label="Tonnes I'm bringing"
      bind:value={typed}
      data-testid="haul-bring-tonnes"
    />
    t</span
  >
  <Key
    type="submit"
    disabled={busy || !good || amount === null}
    data-testid="haul-bring-say">Tell the others</Key
  >
  {#if problem}<p role="alert" data-testid="haul-bring-problem">
      {problem}
    </p>{/if}
</form>

<style>
  form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.6rem;
    margin-bottom: 0.8rem;
    font-size: 0.88rem;
  }
  select {
    flex: 0 1 14rem;
    min-width: 0;
    min-height: 2.4rem;
    padding: 0 0.6rem;
  }
  .amount {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }
  input {
    width: 6rem;
    min-height: 2.4rem;
    padding: 0 0.6rem;
    text-align: right;
  }
  p {
    flex-basis: 100%;
    margin: 0;
    color: var(--danger);
  }
</style>
