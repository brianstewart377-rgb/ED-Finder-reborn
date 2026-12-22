<script lang="ts">
  // The top of "Why here?": the star, the system's own figures, and the score.
  // What to build, and why, stands under it in words.
  import type { EconomyFindContext, EconomySystem } from '$lib/api/client';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import FigureRow from './FigureRow.svelte';
  import { barsOf, dialsOf, pageFigures } from './result-figures';
  import StarBall from './StarBall.svelte';

  let {
    system,
    context,
  }: { system: EconomySystem; context: EconomyFindContext } = $props();

  const alone = $derived(pageFigures([system], context));
  const dials = $derived(dialsOf(system, context, alone, true));
</script>

<div class="why-head">
  <StarBall star={system.main_star_type} />
  <FigureRow
    figures={barsOf(system, alone, false).filter((bar) => !bar.cool)}
  />
  {#each dials as one (one.label)}
    <Gauge value={one.value} max={one.max} text={one.text} label={one.label} />
  {/each}
</div>

<style>
  .why-head {
    --ball: 3.6rem;
    --gauge-size: 6.6rem;
    display: grid;
    grid-auto-flow: column;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 0.5rem 1.1rem;
  }
  @media (max-width: 480px) {
    .why-head {
      --ball: 2.4rem;
      --gauge-size: 5rem;
      gap: 0.5rem;
    }
  }
</style>
