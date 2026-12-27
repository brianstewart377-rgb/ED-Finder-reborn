<script lang="ts">
  // What they finished building in those days, and who lives there now. Build counts
  // more (the steps of a plan, and every year), so it is said here what this is.
  import { resolve } from '$app/paths';
  import type { YearBuilt } from '$lib/api/client';
  import Panel from '$lib/components/kit/Panel.svelte';
  import { counted } from '$lib/features/exobiology/my-samples';
  import Term from '$lib/features/explore/Term.svelte';
  import { tonnes } from '$lib/features/haul/haul';
  import { figure } from '$lib/words/figures';

  let {
    built,
    period,
  }: {
    built: YearBuilt;
    /** "2026", or "December 2026". */
    period: string;
  } = $props();
  const SHOWN = 6;
  let all = $state(false);
  const shown = $derived(all ? built.systems : built.systems.slice(0, SHOWN));
</script>

<Panel title="What you built" data-testid="year-built">
  <p class="sum">
    <strong>{figure(built.builds)}</strong>
    <span
      >{built.builds === 1 ? 'build' : 'builds'} finished{built.ports
        ? `, ${counted(built.ports, 'port')} among them`
        : ''}. {tonnes(built.tonnes)} went into {built.builds === 1
        ? 'it'
        : 'them'}.
      <Term
        label="What counts?"
        help={`The building sites you docked at that were finished in ${period}. Once the site knows a claim of yours, only those in systems you claimed. Build can have more: those finished at another time, in other systems or by another commander of yours, and steps of a plan that you set to finished yourself.`}
      /></span
    >
  </p>
  {#if built.people}
    <p class="sum">
      <strong>{figure(built.people)}</strong>
      <span>people live there now.</span>
    </p>
  {/if}
  <ul>
    {#each shown as one (one.system_id64)}
      <li>
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved, with the system after it -->
        <a href={`${resolve('/system')}?system=${one.system_id64}`}
          >{one.system_name ?? 'A system with no name yet'}</a
        >
        <span
          >{counted(one.builds, 'build')}{one.people
            ? ` · ${figure(one.people)} people`
            : ''}</span
        >
      </li>
    {/each}
  </ul>
  {#if built.systems.length > SHOWN}
    <button type="button" class="quiet-button" onclick={() => (all = !all)}
      >{all
        ? 'Show fewer'
        : `Show all ${figure(built.systems.length)} systems`}</button
    >
  {/if}
</Panel>

<style>
  .sum {
    display: flex;
    align-items: baseline;
    gap: 0.6rem;
    margin: 0 0 0.5rem;
  }
  strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 2.2rem;
    font-variant-numeric: tabular-nums;
    line-height: 1.05;
  }
  ul {
    display: grid;
    gap: 0.45rem;
    margin: 0.7rem 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0 1rem;
    padding-bottom: 0.4rem;
    border-bottom: 1px solid var(--line);
  }
  li span {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  button {
    margin-top: 0.6rem;
  }
</style>
