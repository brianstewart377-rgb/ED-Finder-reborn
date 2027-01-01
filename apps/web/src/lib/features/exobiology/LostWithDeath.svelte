<script lang="ts">
  // After a death: what it took, on which planets, and the way back to them.
  // It stands first on My samples, for as long as the site tells of it
  // (my_samples.py, `Taken`): the moment a member opens the page to see what
  // is gone. The systems are targets again by themselves; the keys here make
  // one the next stop in EDMC, or put it in a planned trip. Who died again before
  // all of it was sampled again has one of these for each death, the newest first.
  import { Check } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import type { ExobiologyTaken } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import SystemName from '$lib/components/kit/SystemName.svelte';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import AddToTrip from '$lib/features/trips-ahead/AddToTrip.svelte';
  import { createTripChanges } from '$lib/features/trips-ahead/trips-ahead.svelte';
  import { counted } from '$lib/words/figures';
  import {
    AGAIN_WORDS,
    lostBeside,
    lostBySystem,
    lostHeading,
    lostInFew,
    lostNotes,
    lostSum,
    takeAgainStop,
  } from './lost';
  import { credits } from './my-samples';

  let {
    taken,
    now,
    newest = true,
    lastTold = false,
  }: {
    taken: ExobiologyTaken;
    now: Date;
    /** It stands first and open: the large key is in it, and what it means is said
     * once. One before it is folded to its heading and its sum. */
    newest?: boolean;
    /** The site tells of no death before it (`isLastTold`). */
    lastTold?: boolean;
  } = $props();

  const route = createMyRoute();
  const trips = createTripChanges();
  const systems = $derived(lostBySystem(taken));
  const notes = $derived(lostNotes(taken, lastTold));
  /** The first with something left is where to go: its key is the large one. */
  const first = $derived(systems.find((one) => one.left > 0)?.id64);
</script>

{#snippet whatWent()}
  <p class="sum">
    <strong>{lostSum(taken)}</strong>
    {lostBeside(taken)}
  </p>
  <ul>
    {#each systems as system (system.id64)}
      {@const stop = takeAgainStop(system)}
      <li data-testid="exo-lost-system">
        <div class="where">
          {#if system.name}
            <SystemName name={system.name} level={3} />
          {:else}
            <h3 class="unnamed">{system.called}</h3>
          {/if}
          <p class="left">
            {#if system.left > 0}
              {counted(system.left, 'sample')} to take again, {credits(
                system.leftCr,
              )}
            {:else}
              All taken again
            {/if}
          </p>
          <dl>
            {#each system.planets as planet (planet.planet)}
              <div>
                <dt>{planet.planet || 'Planet not named'}</dt>
                <dd>
                  {#each planet.kinds as kind, place (place)}
                    <span class="kind" class:again={kind.again}
                      >{#if kind.again}<Check
                          aria-hidden="true"
                          size={14}
                        />{/if}{kind.name}
                      <small>{kind.again ? 'taken again' : kind.worth}</small
                      ></span
                    >
                  {/each}
                </dd>
              </div>
            {/each}
          </dl>
        </div>
        <div class="keys">
          {#if stop}
            <NextInEdmc
              {route}
              {stop}
              commander={taken.journal_fid}
              main={newest && system.id64 === first}
            />
            <AddToTrip
              stops={[stop]}
              about={stop.system}
              {trips}
              called="Exobiology"
            />
          {/if}
          <Key
            href={resolve(`/system?system=${system.id64}`)}
            aria-label={`System page: ${system.called}`}>System page</Key
          >
        </div>
      </li>
    {/each}
  </ul>
  {#if newest || notes.length > 0}
    <p class="words">
      {#if newest}{AGAIN_WORDS}{/if}
      {notes.join(' ')}
    </p>
  {/if}
{/snippet}

{#if newest}
  <Panel title={lostHeading(taken, now)} class="lost" data-testid="exo-lost"
    >{@render whatWent()}</Panel
  >
{:else}
  <!-- On board is what the page is opened for on other evenings: an earlier death is
       one line above it. -->
  <details class="kit-panel lost earlier" data-testid="exo-lost">
    <summary
      ><h2>{lostHeading(taken, now)}</h2>
      <span>{lostInFew(taken)}</span></summary
    >
    {@render whatWent()}
  </details>
{/if}

<style>
  :global(.lost) {
    margin-bottom: 0.9rem;
  }
  .earlier {
    min-width: 0;
    padding: 0.6rem 1rem;
  }
  .earlier[open] {
    padding-bottom: 1rem;
  }
  summary {
    min-height: 2.25rem;
    align-content: center;
    cursor: pointer;
  }
  .earlier[open] summary {
    margin-bottom: 0.5rem;
  }
  summary h2 {
    display: inline;
    margin: 0 0.6rem 0 0.15rem;
    color: var(--heading);
    font-size: 1.1rem;
    line-height: 1.3;
  }
  summary span {
    white-space: nowrap;
  }
  .sum {
    margin: 0 0 0.8rem;
    color: var(--text-muted);
    line-height: 1.5;
  }
  .sum strong {
    display: block;
    color: var(--danger);
    font-family: var(--font-hud);
    font-size: 1.5rem;
    font-weight: 700;
    line-height: 1.2;
  }
  ul {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: start;
    justify-content: space-between;
    gap: 0.6rem 1.5rem;
    padding-block: 0.8rem;
    border-top: 1px solid var(--line);
  }
  .where {
    flex: 1 1 18rem;
    min-width: 0;
  }
  .unnamed {
    margin: 0;
    font-size: 1.1rem;
  }
  .left {
    margin: 0.15rem 0 0.5rem;
    color: var(--text-muted);
    font-size: 0.88rem;
  }
  dl {
    display: grid;
    gap: 0.35rem;
    margin: 0;
  }
  dl div {
    display: grid;
    grid-template-columns: 6.5rem minmax(0, 1fr);
    gap: 0.75rem;
  }
  dt {
    color: var(--name);
    font-weight: 650;
    overflow-wrap: anywhere;
  }
  dd {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem 1.2rem;
    margin: 0;
  }
  .kind small {
    margin-left: 0.3rem;
    white-space: nowrap;
    color: var(--number);
    font-variant-numeric: tabular-nums;
  }
  .again,
  .again small {
    color: var(--text-muted);
  }
  .again :global(svg) {
    /* In the line of the name, and not on one of its own. */
    display: inline;
    margin-right: 0.25rem;
    vertical-align: -0.1rem;
    color: var(--ok);
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .words {
    margin: 0;
    padding-top: 0.7rem;
    border-top: 1px solid var(--line);
    color: var(--text-muted);
    font-size: 0.88rem;
    line-height: 1.55;
  }
</style>
