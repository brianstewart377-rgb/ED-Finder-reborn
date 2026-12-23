<script lang="ts">
  // The steps of a system's plan that have not been started, under its real
  // builds: each can be looked at and shopped for like a build, and counts in
  // the goods once it is ticked.
  import type { HaulTable } from '$lib/api/client';
  import Term from '$lib/features/explore/Term.svelte';
  import { togetherTable, tonnes } from './haul';
  import { aboardCountsTwice, allAboard, type PlannedBuild } from './planned';

  let {
    builds,
    systemName,
    counted,
    counting,
    chosen,
    placeOf,
    onchoose,
    oncount,
  }: {
    builds: readonly PlannedBuild[];
    systemName: string;
    /** The ones that are ticked. */
    counted: readonly PlannedBuild[];
    /** What the real builds being counted need together. */
    counting: HaulTable;
    /** The one being looked at, by its number, or all of them. */
    chosen: number | 'all' | 'planned';
    /** "Body 2", once it is known. */
    placeOf: (build: PlannedBuild) => string | null;
    onchoose: (which: number | 'planned') => void;
    oncount: (builds: readonly PlannedBuild[], on: boolean) => void;
  } = $props();

  // A long plan is folded to its next few steps. One that is ticked or looked
  // at is never hidden.
  const FIRST = 5;
  let opened = $state(false);
  const ticked = $derived(new Set(counted.map((build) => build.market_id)));
  const needed = $derived(
    builds.findLastIndex(
      (build) => ticked.has(build.market_id) || build.market_id === chosen,
    ) + 1,
  );
  const short = $derived(builds.length <= FIRST + 1 || needed > FIRST);
  const all = $derived(opened || short);
  const listed = $derived(all ? builds : builds.slice(0, FIRST));
  const on = $derived(
    builds.filter((build) => ticked.has(build.market_id)).length,
  );
  const together = $derived(togetherTable(builds));
  // What is left to buy, once something aboard is of use to any of them.
  const someAboard = $derived(together.to_buy_t < together.left_t);
  const twice = $derived(aboardCountsTwice([{ needs: counting }, ...builds]));
  // Ready to build, and folded away: said on top, for nobody would look there.
  const ready = $derived(builds.slice(listed.length).find(allAboard) ?? null);
</script>

{#snippet figures(all: number, buy: number)}
  <span class="figures">
    {tonnes(all)}
    {#if someAboard}
      <small class:aboard={buy === 0}
        >{buy === 0 ? 'Everything is aboard' : `${tonnes(buy)} to buy`}</small
      >
    {/if}
  </span>
{/snippet}

<section
  class="planned"
  aria-label={`Planned in ${systemName}`}
  data-testid="haul-planned"
>
  <h3>
    <Term
      label="Planned, an estimate"
      help="Steps of your plan that you have not started. The tonnes are an estimate: a real site asks a little more or less. Once you have docked at the site and it is linked to its step, the game's own list takes over."
    />
  </h3>
  {#if someAboard && twice}
    <p class="itself" data-testid="haul-planned-by-itself">
      To buy: each step by itself. What is aboard can only be used once.
    </p>
  {/if}
  {#if ready}
    {@const { market_id: which, planned: step } = ready}
    <button
      type="button"
      class="more"
      onclick={() => onchoose(which)}
      data-testid="haul-planned-ready"
      >Everything is aboard for step {step.number}: {step.label}</button
    >
  {/if}
  <ul>
    {#if builds.length > 1}
      <li>
        <label>
          <input
            type="checkbox"
            checked={on === builds.length}
            indeterminate={on > 0 && on < builds.length}
            onchange={(event) => oncount(builds, event.currentTarget.checked)}
            data-testid="haul-count-planned"
          />
          <span class="sr-only"
            >Count all {builds.length} planned builds in {systemName} in the total</span
          >
        </label>
        <button
          type="button"
          aria-pressed={chosen === 'planned'}
          onclick={() => onchoose('planned')}
          data-testid="haul-planned-all"
        >
          <strong>All {builds.length} planned</strong>
          {@render figures(together.left_t, together.to_buy_t)}
        </button>
      </li>
    {/if}
    {#each listed as build (build.market_id)}
      {@const place = placeOf(build)}
      <li>
        <label>
          <input
            type="checkbox"
            checked={ticked.has(build.market_id)}
            onchange={(event) => oncount([build], event.currentTarget.checked)}
            data-testid={`haul-count-plan-${build.planned.id}`}
          />
          <span class="sr-only">Count {build.site_name} in the total</span>
        </label>
        <button
          type="button"
          aria-pressed={chosen === build.market_id}
          onclick={() => onchoose(build.market_id)}
          data-testid={`haul-plan-${build.planned.id}`}
        >
          <strong>{build.site_name}</strong>
          {#if place}<small>{place}</small>{/if}
          {@render figures(build.needs.left_t, build.needs.to_buy_t)}
        </button>
      </li>
    {/each}
  </ul>
  {#if !short}
    <button
      type="button"
      class="more"
      aria-expanded={opened}
      onclick={() => (opened = !opened)}
      data-testid="haul-planned-more"
      >{opened ? 'Show fewer' : `Show all ${builds.length}`}</button
    >
  {/if}
</section>

<style>
  .planned {
    display: grid;
    gap: 0.4rem;
  }
  h3 {
    margin: 0.2rem 0.4rem 0;
    color: var(--text-muted);
    font-size: 0.78rem;
    font-weight: 500;
  }
  ul {
    display: grid;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    position: relative;
  }
  label {
    position: absolute;
    z-index: 1;
    top: 0.6rem;
    right: 0.9rem;
    display: flex;
    cursor: pointer;
  }
  input {
    width: 1.15rem;
    height: 1.15rem;
    cursor: pointer;
  }
  /* A planned build is one press, as a build is; its edge is dashed, because
     it is not there yet. */
  li > button {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.1rem 0.6rem;
    align-items: baseline;
    width: 100%;
    min-height: 2.4rem;
    padding: 0.5rem 2.6rem 0.5rem 0.7rem;
    border: 1.5px dashed var(--field-line);
    border-radius: var(--radius);
    background: var(--well-face);
    background-origin: border-box;
    color: var(--text);
    font: inherit;
    font-size: 0.85rem;
    text-align: left;
    cursor: pointer;
    transition: border-color 0.16s var(--ease);
  }
  li > button:is(:hover, :focus-visible) {
    border-color: var(--key-line-lit);
  }
  li > button[aria-pressed='true'] {
    border-style: solid;
    border-color: var(--accent);
    background: var(--number-face);
    background-origin: border-box;
    box-shadow: var(--line-glow);
  }
  strong {
    overflow-wrap: anywhere;
    font-weight: 650;
  }
  .figures {
    display: grid;
    grid-row: 1 / span 2;
    grid-column: 2;
    align-self: start;
    text-align: right;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  small {
    grid-column: 1;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .figures small {
    grid-column: auto;
  }
  .figures .aboard {
    color: var(--ok);
  }
  .itself {
    margin: 0 0.4rem;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .more {
    justify-self: start;
    margin-left: 0.4rem;
    padding: 0.2rem 0;
    border: 0;
    background: none;
    color: var(--neon);
    font: inherit;
    font-size: 0.82rem;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .more:is(:hover, :focus-visible) {
    color: var(--neon-hi);
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    li > button {
      transition: none;
    }
  }
</style>
