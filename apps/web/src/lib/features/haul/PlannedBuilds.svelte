<script lang="ts">
  // The steps of a system's plan that have not been started, under its real
  // builds: each can be looked at and shopped for like a build, and counts in
  // the goods once it is ticked.
  import Term from '$lib/features/explore/Term.svelte';
  import { tonnes } from './haul';
  import type { PlannedBuild } from './planned';

  let {
    builds,
    systemName,
    counted,
    chosen,
    placeOf,
    onchoose,
    oncount,
  }: {
    builds: readonly PlannedBuild[];
    systemName: string;
    /** The ones that are ticked. */
    counted: readonly PlannedBuild[];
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
  const total = $derived(
    builds.reduce((sum, build) => sum + build.needs.left_t, 0),
  );
</script>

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
          <span class="t">{tonnes(total)}</span>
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
          <span class="t">{tonnes(build.needs.left_t)}</span>
          {#if place}<small>{place}</small>{/if}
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
  .t {
    color: var(--text);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  small {
    grid-column: 1;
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
