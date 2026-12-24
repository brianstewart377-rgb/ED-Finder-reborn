<script lang="ts">
  // How likely the species is on the planets of one stop: the best chance
  // among them on a gauge. Where one was seen there, or nobody has measured a
  // chance, there is no figure to show, so it is the word for what is known.
  import type { ExobiologyTarget } from '$lib/api/client';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import {
    bestChance,
    chanceText,
    leading,
    lifeText,
    surest,
  } from './exobiology';

  let { planets }: { planets: readonly ExobiologyTarget[] } = $props();

  const LIKELY = 0.5;
  const best = $derived(bestChance(planets));
  const sure = $derived(surest(planets));
  const life = $derived(sure && lifeText(sure));
</script>

{#if best}
  {@const likely = best.chance >= LIKELY}
  <div class:likely>
    <Gauge
      value={best.chance}
      max={1}
      text={best.text}
      label={planets.length > 1 ? 'best chance' : 'chance'}
      tone={likely ? 'good' : 'plain'}
    />
  </div>
{:else if sure}
  <p class="cut-key">
    <strong>{chanceText(leading(sure))}</strong>
    {#if life}<small>{life}</small>{/if}
  </p>
{/if}

<style>
  .likely {
    --gauge-number: var(--gauge-number-good);
  }
  p {
    container-type: inline-size;
    display: grid;
    align-content: center;
    align-self: start;
    width: var(--gauge-size);
    min-height: calc(var(--gauge-size) * 0.62);
    margin: 0;
    padding: 0.4rem;
    border: 1.5px solid var(--gauge-rim);
    border-radius: var(--radius);
    background: var(--gauge-face);
    text-align: center;
  }
  strong {
    color: var(--gauge-number);
    font-family: var(--font-hud);
    font-size: clamp(1.05rem, 20cqi, 2.2rem);
    font-weight: 700;
    line-height: 1.1;
  }
  small {
    color: var(--text-muted);
    font-size: 0.74rem;
  }
</style>
