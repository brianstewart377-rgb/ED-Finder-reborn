<script lang="ts">
  // Under a system's name on its own page, for a member who has something
  // there: the plan, what is being built and the claim's clock, one line each.
  // Each line is the way to where it is dealt with.
  import { resolve } from '$app/paths';
  import { ChevronRight, ListOrdered, Package } from '@lucide/svelte';
  import type { Id64 } from '$lib/domain/id64';
  import { claimMarks, claimsMarked } from '$lib/features/build/claim-marks';
  import { clockOf } from '$lib/features/build/first-port';
  import FirstPortClock from '$lib/features/build/FirstPortClock.svelte';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import { thisMinute } from '$lib/words/this-minute';
  import { beaconBy } from './beacon';
  import BeaconBy from './BeaconBy.svelte';
  import type { MyPlace } from './my-place.svelte';

  let { id64, mine }: { id64: Id64; mine: MyPlace } = $props();
  lookWhileOpen(claimsMarked);
  const now = $derived(thisMinute());
  const due = $derived(clockOf(mine.claim, $claimMarks.value, now));
  const beacon = $derived(beaconBy(mine.claim, $claimMarks.value, now));
  const haul = $derived(resolve(`/build/haul?system=${id64}`));
  const lines = $derived([
    ...(mine.plan === null
      ? []
      : [
          {
            what: 'Your plan',
            words: mine.plan,
            href: resolve(`/build/plan?system=${id64}`),
            icon: ListOrdered,
          },
        ]),
    ...(mine.builds === null
      ? []
      : [
          {
            what: 'Being built',
            words: mine.builds,
            href: haul,
            icon: Package,
          },
        ]),
  ]);
</script>

{#if lines.length > 0 || due || beacon}
  <ul class="my-place" aria-label="Yours here" data-my-place>
    {#each lines as { what, words, href, icon: Icon } (what)}
      <li>
        <!-- eslint-disable svelte/no-navigation-without-resolve -- resolved above -->
        <a {href}>
          <Icon size={16} aria-hidden="true" />
          <span><strong>{what}</strong> {words}</span>
          <ChevronRight size={16} aria-hidden="true" />
        </a>
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      </li>
    {/each}
    {#if beacon}<li><BeaconBy claim={mine.claim} {now} /></li>{/if}
    {#if due}
      <li class="due">
        <FirstPortClock claim={mine.claim} {now} />
        {#if mine.builds === null}
          <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved above -->
          <a href={haul}
            >Open Haul <ChevronRight size={16} aria-hidden="true" /></a
          >
        {/if}
      </li>
    {/if}
  </ul>
{/if}

<style>
  .my-place {
    display: grid;
    justify-items: start;
    gap: 0.15rem;
    margin: 0.35rem 0;
    padding: 0;
    list-style: none;
    font-size: 0.9rem;
  }
  li {
    max-width: 100%;
  }
  .due {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 0.9rem;
  }
  a {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 1.75rem;
    color: var(--text);
    text-decoration: none;
  }
  a > :global(svg) {
    flex: none;
    color: var(--accent-hi);
  }
  a:hover span {
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  a:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  /* The clock in the same line as the rest: no box of its own. */
  .my-place :global(.first-port-clock) {
    padding: 0.15rem 0;
    border: 0;
    background: none;
    font-size: inherit;
  }
  .my-place :global(.first-port-clock > div) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 0.9rem;
  }
  @media (max-width: 40rem) {
    a {
      min-height: 2.5rem;
    }
  }
</style>
