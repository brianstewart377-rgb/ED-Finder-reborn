<script lang="ts">
  // Above the target list: what would be lost by dying further out, and how
  // far it is to sell it. Not there while there is little to lose.
  import type { ExobiologyHolding } from '$lib/api/client';
  import type { ExobiologyWhereToSell } from '$lib/api/client';
  import { onBoard, type AsOf } from './as-of';
  import { onDay } from './exobiology';
  import PlayedElsewhere from './PlayedElsewhere.svelte';
  import { atRiskLine } from './selling';
  import SoldSince from './SoldSince.svelte';

  let {
    holding,
    where,
    asOf,
    now,
    rangeLy = null,
    onshow,
    onbring,
  }: {
    holding: ExobiologyHolding | null;
    where: ExobiologyWhereToSell | null;
    asOf: AsOf | null;
    now: Date;
    /** How far the one who carries it jumps, where that is known. */
    rangeLy?: number | null;
    /** Opens My samples, which has the rest. */
    onshow: () => void;
    /** Opens what brings it up to date. */
    onbring: () => void;
  } = $props();

  const old = $derived(onBoard(asOf, now));
  const line = $derived(atRiskLine(holding, where, old, rangeLy));
</script>

{#if line}
  <div class="at-risk" data-testid="exo-at-risk">
    <strong class:old={old !== null}>{line.sum}</strong>
    <!-- On a phone it is with My samples: here it would push the next target
         off the first screen. -->
    {#if old !== null && asOf}<div class="more">
        <SoldSince {asOf} {now} short {onbring} />
      </div>{:else if holding?.read_to && !asOf?.now}<span class="more"
        >by your journals up to {onDay(holding.read_to)}.</span
      >{/if}
    {#if asOf && asOf.elsewhere.length > 0}<div class="more">
        <PlayedElsewhere {asOf} {now} {onbring} />
      </div>{/if}
    {#if line.nearest}<span>{line.nearest}</span>{/if}
    <button type="button" onclick={onshow}>See My samples</button>
  </div>
{/if}

<style>
  .at-risk {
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
  .old {
    color: var(--text-muted);
  }
  @media (max-width: 37.5rem) {
    .more {
      display: none;
    }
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
  @media (pointer: coarse) {
    button {
      padding-block: 0.4rem;
      margin-block: -0.4rem;
    }
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
