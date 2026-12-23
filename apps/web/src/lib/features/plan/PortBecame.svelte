<script lang="ts">
  // "In the game", on the card of a finished port: what players last saw it
  // to be, beside what the plan says for what is built so far. It only shows:
  // nothing in the plan changes by it.
  import type { EconomyV1, HaulSite, SystemPorts } from '$lib/api/client';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import InStock from '$lib/features/ports/InStock.svelte';
  import {
    beside,
    dayWords,
    DOCK_THERE,
    economiesWords,
    portOfStep,
    sameMain,
    seenHelp,
    serviceWords,
    shareWords,
  } from '$lib/features/ports/ports';
  import { economyColour, economyWords } from './economy-presentation';
  import type { PlannerSite } from './model';

  let {
    step,
    real = null,
    system,
    plan,
    stale = false,
  }: {
    step: Pick<PlannerSite, 'name'>;
    /** The member's own site that the step is, when they have one. */
    real?: Pick<HaulSite, 'market_id' | 'site_name'> | null;
    /** The system's ports; null when they could not be read. */
    system: SystemPorts | null;
    /** The port's economies for what is built so far; null while the plan has
     * no figures. */
    plan: readonly EconomyV1[] | null;
    stale?: boolean;
  } = $props();

  const id = $props.id();
  const port = $derived(system ? portOfStep(step, real, system.ports) : null);
  const rows = $derived(port && plan ? beside(port, plan) : null);
  const differ = $derived(rows?.filter((row) => row.more !== 0).length ?? 0);
  const main = $derived(port && plan && !rows ? sameMain(port, plan) : null);
  const name = $derived((real?.site_name || step.name).trim());
  const services = $derived(port ? serviceWords(port) : null);
</script>

<section
  class="became"
  aria-labelledby={`${id}-became`}
  data-plan-port-became={port?.market_id ?? ''}
>
  <div class="became-head">
    <h3 id={`${id}-became`}>In the game</h3>
    {#if rows}
      {#if differ}<Badge tone="bad"
          >{differ === 1 ? '1 differs' : `${differ} differ`}</Badge
        >{:else}<Badge tone="good">As planned</Badge>{/if}
    {:else if main}<Badge tone="good">Same main economy</Badge
      >{:else if main === false}<Badge tone="bad">Another main economy</Badge
      >{/if}
  </div>

  {#if !system}
    <p class="plan-muted">What it became could not be read just now.</p>
  {:else if !port && !name}
    <p class="plan-muted">
      Give this build the port's name in the game to see what it became.
    </p>
  {:else if !port}
    <p>Nobody has docked at {name} since it was finished. {DOCK_THERE}</p>
    <p class="plan-muted">
      Another name in the game? Give this build that name.
    </p>
  {:else if !port.economies.length}
    <p>Its economies have not been read yet. {DOCK_THERE}</p>
  {:else}
    {#if port.economies_at}<p class="plan-muted">
        <Term
          label={`Seen ${dayWords(port.economies_at)}`}
          help={`${seenHelp(port)} The plan's figures are for what is built so far.`}
        />
      </p>{/if}
    <div class:stale>
      {#if rows}
        <table>
          <thead>
            <tr
              ><th scope="col">Economy</th><th scope="col">In the game</th><th
                scope="col">The plan</th
              ></tr
            >
          </thead>
          <tbody>
            {#each rows as row (row.name)}
              <tr class:differs={row.more !== 0} data-economy={row.name}>
                <th scope="row" style:--economy-colour={economyColour(row.name)}
                  ><span class="square" aria-hidden="true"></span>{economyWords(
                    row.name,
                  )}</th
                >
                <td>
                  <strong
                    >{row.game === null ? 'none' : shareWords(row.game)}</strong
                  >
                  {#if row.more}
                    <small
                      >{Math.abs(row.more)}
                      {row.more > 0 ? 'more' : 'less'}</small
                    >
                  {/if}
                </td>
                <td>{row.plan === null ? 'none' : shareWords(row.plan)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {:else}
        <p>{economiesWords(port)}</p>
        {#if plan?.length}<p>
            The plan says {economiesWords({
              economies: plan.map((one) => ({
                name: one.name,
                share: one.strength,
              })),
            })}
          </p>{/if}
        {#if port.economies_from === 'nightly'}<p class="plan-muted">
            Its percentages have not been read yet.
          </p>{/if}
      {/if}
    </div>
  {/if}
  {#if port && system}
    {#if services}<p>{services}</p>{/if}
    <InStock {port} of={system.building_goods} />
  {/if}
</section>

<style>
  /* As the card's other parts are drawn. */
  .became {
    display: grid;
    gap: 0.45rem;
    padding-top: 0.5rem;
    border-top: 1px solid var(--line);
  }
  h3 {
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 700;
  }
  .became-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  h3,
  p {
    margin: 0;
  }
  p {
    font-size: 0.9rem;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.9rem;
  }
  th,
  td {
    padding: 0.35rem 0;
    border-bottom: 1px solid var(--line);
    text-align: left;
    vertical-align: baseline;
  }
  td,
  thead th:not(:first-child) {
    padding-left: 0.6rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  thead th {
    color: var(--text-muted);
    font-size: 0.78rem;
    font-weight: 500;
  }
  tbody th {
    font-weight: 500;
  }
  td strong {
    font-weight: 650;
  }
  .square {
    display: inline-block;
    width: 0.6rem;
    height: 0.6rem;
    margin-right: 0.45rem;
    border-radius: 2px;
    background: var(--economy-colour);
  }
  .differs strong {
    color: var(--warn);
  }
  small {
    display: block;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
</style>
