<script lang="ts">
  // The top of "Why here?": the star, the system's own figures, and the score.
  // What to build, and why, stands under it in words.
  import type { EconomyFindContext, EconomySystem } from '$lib/api/client';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import { allCounted, countedSlots } from '$lib/features/plan/counted-slots';
  import { colonyProjects } from '$lib/persistence/stores';
  import FigureRow from './FigureRow.svelte';
  import LongFlight from '$lib/features/haul/LongFlight.svelte';
  import {
    ARRIVAL,
    arrivalOf,
    barsOf,
    dialsOf,
    pageFigures,
    SLOTS,
  } from './result-figures';
  import StarBall from './StarBall.svelte';

  let {
    system,
    context,
  }: { system: EconomySystem; context: EconomyFindContext } = $props();

  const alone = $derived(pageFigures([system], context));
  // The member's own count of every landable body stands for the predicted sum.
  const counted = $derived(
    countedSlots($colonyProjects.value.state.projects, system.id64),
  );
  const mine = $derived(
    allCounted(counted, system.card?.room ?? null).ground && counted
      ? counted.ground.slots
      : null,
  );
  function own<One extends { label: string; text: string; value: number }>(
    one: One,
  ): One {
    return mine !== null && /^ground slots$/iu.test(one.label)
      ? {
          ...one,
          value: mine,
          text: String(mine),
          label: `${one.label}, you counted`,
        }
      : one;
  }
  const shown = $derived(dialsOf(system, context, alone, true));
  const bySlots = $derived(shown[0]?.label === SLOTS);
  const dials = $derived(shown.map(own));
</script>

<div class="why-head">
  <StarBall star={system.main_star_type} />
  <div class="figures">
    <!-- What the dial shows is not said twice. -->
    <FigureRow
      figures={barsOf(system, alone, bySlots)
        .map(own)
        .map((one) =>
          one.label === ARRIVAL ? { ...one, means: 'ls' as const } : one,
        )}
    />
    <LongFlight ls={arrivalOf(system)} />
  </div>
  {#each dials as one (one.label)}
    <Gauge
      value={one.value}
      max={Math.max(one.max, one.value)}
      text={one.text}
      label={one.label}
    />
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
  .figures {
    display: grid;
    justify-items: start;
    gap: 0.4rem;
  }
  @media (max-width: 30rem) {
    .why-head {
      --ball: 2.4rem;
      --gauge-size: 5rem;
      gap: 0.5rem;
    }
  }
</style>
