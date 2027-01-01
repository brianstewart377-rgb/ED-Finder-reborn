<script lang="ts">
  // What the Map's Colonies view has of one system, on its card: how it stands with them,
  // the station that sells its claim, and what a port there would open, in the words of
  // the system's own page (../opens).
  import { resolve } from '$app/paths';
  import type { ClaimOpens } from '$lib/api/client';
  import { lightYearsAway } from '$lib/features/claims/can-claim';
  import {
    economiesLabel,
    upToWords,
  } from '$lib/features/explore/economy-words';
  import { bestSystems } from '$lib/features/opens/opens';
  import Opens from '$lib/features/opens/Opens.svelte';
  import Sign from '$lib/galaxy-map/marks/Sign.svelte';
  import CardLineList from './CardLineList.svelte';
  import type { CardLine } from './card-lines';

  let {
    name,
    lines,
    opens,
  }: {
    /** The system's name. */
    name: string;
    lines: readonly CardLine[];
    /** Undefined on its way; null where there is nothing to say. */
    opens: ClaimOpens | null | undefined;
  } = $props();
  const best = $derived(opens ? bestSystems(opens)[0] : undefined);
</script>

{#if lines.length}
  <section aria-label="Your colonies" data-card-part="colonies">
    <CardLineList {lines} />
  </section>
{/if}
{#if opens !== null}
  <section aria-label="What a port here would open" data-card-part="opens">
    <h3>What a port here would open</h3>
    <CardLineList>
      {#snippet more()}
        <li>
          <Sign of="flag-not-yet" size={22} />
          <span class="what">
            <Opens answer={opens} {name} inARow />
            {#if opens?.systems}<small>that nobody can claim today</small>{/if}
          </span>
        </li>
        {#if best}
          <li>
            <Sign of="result-not-yet" size={22} />
            <span class="what">
              <a href={resolve(`/system?system=${best.id64}` as '/system')}
                >{best.name ?? `System ${best.id64}`}</a
              >
              <small
                >best of them for {economiesLabel([best.economies[0].economy])},
                {lightYearsAway(best.distance_ly)}</small
              >
            </span>
            <span class="pay">{upToWords(best.economies[0].up_to)}</span>
          </li>
        {/if}
      {/snippet}
    </CardLineList>
  </section>
{/if}

<style>
  section {
    margin-top: 0.7rem;
  }
  h3 {
    margin: 0 0 0.3rem;
    color: var(--heading);
    font-size: 0.98rem;
    line-height: 1.2;
  }
  a {
    color: var(--name);
    font-size: 0.86rem;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 0.15rem;
    overflow-wrap: anywhere;
  }
  .pay {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 600;
  }
  a:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
