<script lang="ts">
  // From 27 December to 15 January: the way to the year that is looked back on.
  // On other days there is nothing here.
  import { CalendarDays, ChevronRight } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import { lookBack } from '$lib/features/year/look-back';

  let { now }: { now: Date } = $props();
  const back = $derived(lookBack(now));
</script>

{#if back}
  <a
    class="kit-tile year"
    href={resolve(`/year${back.query}` as '/year')}
    data-testid="now-year"
  >
    <CalendarDays aria-hidden="true" size={22} />
    <span
      ><strong>Your {back.year}</strong>: how far you flew, what you found and
      what you built</span
    >
    <ChevronRight aria-hidden="true" size={18} />
  </a>
{/if}

<style>
  .year {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    min-height: 2.9rem;
    margin-bottom: 0.9rem;
    padding: 0.55rem 1rem;
    color: var(--text-on-plate);
    line-height: 1.4;
    text-decoration: none;
  }
  .year:is(:hover, :focus-visible) {
    transform: var(--key-lift);
  }
  .year > :global(svg) {
    flex: none;
    color: var(--heading);
  }
  span {
    flex: 1 1 auto;
    min-width: 0;
  }
  strong {
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.2rem;
    font-weight: 700;
  }
</style>
