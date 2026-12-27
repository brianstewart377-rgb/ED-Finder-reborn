<script lang="ts">
  // One system on the Build page where nothing is going on: a line, so that
  // the ones being worked on have the page. The star makes it a card.
  import { LANGUAGE } from '$lib/words/figures';
  import { Star } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import CopyText from '$lib/components/CopyText.svelte';
  import { sitesLeftOut } from './new-site';
  import { systemLabel, type SystemOverview } from './overview';
  import PlanIcon from './PlanIcon.svelte';

  let {
    system,
    onfavourite,
    whose = null,
    people = null,
  }: {
    system: SystemOverview;
    onfavourite: () => void;
    whose?: string | null;
    people?: string | null;
  } = $props();

  const label = $derived(systemLabel(system));
  const leftOut = sitesLeftOut(
    typeof localStorage === 'undefined' ? null : localStorage,
  );
  /** Real sites that its plan does not have, but for those left out of it. */
  const outside = $derived(
    system.notInPlan.filter((market) => !leftOut.includes(market)).length,
  );
  const changed = $derived(
    system.changedAt
      ? new Intl.DateTimeFormat(LANGUAGE, { dateStyle: 'medium' }).format(
          new Date(system.changedAt),
        )
      : null,
  );
</script>

<div class="line" data-system-card={system.id64} data-system-line>
  <span class="name"
    ><a href={resolve(`/build/plan?system=${system.id64}`)}>{label}</a
    >{#if system.name}<CopyText text={system.name} />{/if}</span
  >
  <span class="count"
    ><PlanIcon kind="complete" />
    {system.counts.complete} finished{#if system.counts.failed}, {system.counts
        .failed} failed{/if}{#if outside}<small>{outside} not in the plan</small
      >{/if}</span
  >
  <span class="more"
    >{[people, whose, changed].filter(Boolean).join(' · ')}</span
  >
  <button
    type="button"
    aria-label={`Favourite: ${label}`}
    aria-pressed="false"
    title="Make a favourite: it is a card then"
    onclick={onfavourite}
    data-card-star><Star size={16} aria-hidden="true" /></button
  >
</div>

<style>
  .line {
    display: grid;
    grid-template-columns:
      minmax(12rem, 1.1fr) minmax(7rem, 0.5fr) minmax(0, 2fr)
      auto;
    align-items: center;
    gap: 0.25rem 1rem;
    padding: 0.3rem 0.6rem 0.3rem 0.9rem;
    border-bottom: 1px solid var(--line);
  }
  .name {
    overflow-wrap: anywhere;
  }
  .name a {
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-weight: 600;
    text-decoration: none;
  }
  .name a:is(:hover, :focus-visible) {
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .count {
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
  }
  .count small {
    display: block;
    color: var(--warn);
  }
  .more {
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  button {
    display: inline-grid;
    place-items: center;
    width: 2.25rem;
    height: 2.25rem;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    cursor: pointer;
  }
  button:is(:hover, :focus-visible) {
    border-color: var(--accent);
  }
  @media (max-width: 40rem) {
    .line {
      grid-template-columns: minmax(0, 1fr) auto auto;
      gap: 0 0.6rem;
      padding: 0.2rem 0.2rem 0.5rem 0.6rem;
    }
    .more {
      grid-row: 2;
      grid-column: 1 / -1;
    }
  }
</style>
