<script lang="ts">
  // What a worked-out layout needs taken down first, only where the member
  // allowed it: each build by name, with what is lost with it. Every figure is
  // the solver's.
  import type { PlanFacilityV1, PlanProposalV1 } from '$lib/api/client';
  import { ratingEconomyLabel } from '$lib/components/system-detail-format';
  import Term from '$lib/features/explore/Term.svelte';
  import { tonnes } from '$lib/features/haul/haul';
  import { facilityName } from './facility-names';
  import { listed, type GoodsTable } from './goods';
  import { DEMOLISH_HELP, percent, statLabel, type StatName } from './propose';

  let {
    stop,
    facilities,
    table,
    portName,
  }: {
    stop: PlanProposalV1;
    facilities: readonly PlanFacilityV1[];
    table: GoodsTable | null;
    /** A build of the plan, and where it is. */
    portName: (siteId: string) => string;
  } = $props();

  type Gone = NonNullable<PlanProposalV1['taken_down']>[number];
  const going = $derived(stop.taken_down ?? []);
  const lostGoods = $derived(stop.lost_goods ?? []);
  const names = $derived(
    new Map(table?.goods.map((good) => [good.symbol, good.name])),
  );

  function lost(gone: Gone): string[] {
    const points = [
      gone.t2 < 0 ? `${-gone.t2} T2` : '',
      gone.t3 < 0 ? `${-gone.t3} T3` : '',
    ].filter(Boolean);
    const stats = Object.entries(gone.stats)
      .filter(([, change]) => change < 0)
      .map(([stat, change]) => `${statLabel(stat as StatName)} ${-change}`);
    const strong = gone.adds
      .filter((item) => item.link !== 'weak')
      .map(
        (item) =>
          `${ratingEconomyLabel(item.economy)} ${percent(item.strength)} at ${portName(item.port_site_id)}`,
      );
    const weak = new Set(
      gone.adds
        .filter((item) => item.link === 'weak')
        .map((item) => item.port_site_id),
    ).size;
    return [
      `${tonnes(gone.tonnes)} of goods hauled into it`,
      ...(points.length ? [`${points.join(' and ')} in points`] : []),
      ...strong,
      ...(weak ? [`5% at ${weak} ${weak === 1 ? 'port' : 'ports'}`] : []),
      ...(stats.length ? [listed(stats)] : []),
    ];
  }
  function siteText(gone: Gone): string {
    const facility = facilities.find((item) => item.id === gone.facility_id);
    const kind = facility
      ? facilityName(facility, facilities)
      : gone.facility_id;
    const name = portName(gone.site_id);
    return name.startsWith(kind) ? name : `${name} (${kind})`;
  }
</script>

{#if going.length}
  <section class="goes" data-testid="plan-propose-taken-down">
    <h4>Demolish first</h4>
    <ul>
      {#each going as gone (gone.site_id)}
        <li data-taken-down={gone.site_id}>
          <strong>{siteText(gone)}</strong>
          <span>You lose {listed(lost(gone))}.</span>
        </li>
      {/each}
    </ul>
    {#if lostGoods.length}
      <details>
        <summary
          >{lostGoods.length === 1 ? '1 port' : `${lostGoods.length} ports`} no longer
          sure of some goods</summary
        >
        <ul>
          {#each lostGoods as port (port.site_id)}
            <li>
              <strong>{portName(port.site_id)}:</strong>
              {port.goods.map((good) => names.get(good) ?? good).join(', ')}
            </li>
          {/each}
        </ul>
      </details>
    {/if}
    <p><Term label="How demolishing works" help={DEMOLISH_HELP} /></p>
  </section>
{/if}

<style>
  .goes {
    display: grid;
    gap: 0.5rem;
    padding: 0.7rem 0.8rem;
    border: 1px solid var(--warn);
    border-radius: var(--radius);
    background: var(--row-face);
    font-size: 0.85rem;
  }
  h4,
  p,
  ul {
    margin: 0;
  }
  h4 {
    color: var(--warn);
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 700;
  }
  ul {
    display: grid;
    gap: 0.4rem;
    padding: 0;
    list-style: none;
  }
  li span {
    display: block;
    color: var(--text-muted);
  }
  summary {
    cursor: pointer;
  }
  details ul {
    margin-top: 0.4rem;
    font-size: 0.8rem;
  }
  p {
    color: var(--text-muted);
  }
</style>
