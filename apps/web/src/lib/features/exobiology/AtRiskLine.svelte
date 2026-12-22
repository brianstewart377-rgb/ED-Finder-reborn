<script lang="ts">
  // Above the target list: what would be lost by dying further out, and how
  // far it is to sell it. Not there while there is little to lose.
  import type { ExobiologyHolding } from '$lib/api/client';
  import type { ExobiologyWhereToSell } from '$lib/api/client';
  import { onDay } from './exobiology';
  import { atRiskLine } from './selling';

  let {
    holding,
    where,
    onshow,
  }: {
    holding: ExobiologyHolding | null;
    where: ExobiologyWhereToSell | null;
    /** Opens My samples, which has the rest. */
    onshow: () => void;
  } = $props();

  const line = $derived(atRiskLine(holding, where));
</script>

{#if line}
  <p data-testid="exo-at-risk">
    <strong>{line.sum}</strong>
    {#if holding?.read_to}<span
        >by your journals up to {onDay(holding.read_to)}.</span
      >{/if}
    {#if line.nearest}<span>{line.nearest}</span>{/if}
    <button type="button" onclick={onshow}>See My samples</button>
  </p>
{/if}

<style>
  p {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.2rem 0.6rem;
    margin: 0 0 0.9rem;
    padding: 0.6rem 0.85rem;
    border: 1px solid var(--line);
    border-left: 3px solid var(--warn);
    border-radius: var(--radius-sm);
    background: var(--well-face);
    font-size: 0.88rem;
  }
  strong {
    font-family: var(--font-hud);
    font-size: 1.1rem;
  }
  button {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
