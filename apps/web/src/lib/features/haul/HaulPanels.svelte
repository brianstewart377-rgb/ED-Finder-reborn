<script lang="ts">
  // The page's three side panels: Where to buy, Fill a carrier, and the carrier.
  // What is in them is fetched after the page (late-parts.ts).
  import { untrack } from 'svelte';
  import type { HaulBuild, HaulSellersAnswer } from '$lib/api/client';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import { carrierToBringTo, sitesToBringTo } from './bring-to';
  import {
    buildNames,
    buildTitle,
    rememberSearch,
    togetherTable,
    type SearchMemory,
  } from './haul';
  import type { HaulAsking } from './haul-asking.svelte';
  import type { HaulCarriers } from './haul-carriers.svelte';
  import type { HaulLooking } from './haul-looking.svelte';
  import type { HaulPanel } from './haul-panel';
  import './haul-words.css';
  import { lateParts } from './late-parts';
  import type { LoadToBuy } from './load-to-buy';
  import { isPlanned } from './planned';
  import { canBring } from './sharing';

  let {
    asking,
    at,
    carriers,
    panel = $bindable(),
  }: {
    asking: HaulAsking;
    at: HaulLooking;
    carriers: HaulCarriers;
    /** The panel that is open. */
    panel: HaulPanel | null;
  } = $props();

  // What a press opens, once its code is here (late-parts.ts).
  const parts = $derived(lateParts.here);
  const { answer, builds, shared } = $derived(asking);
  // `counting`: the ticked builds the page is about, this system's or all.
  const {
    counting,
    planned,
    chosen,
    chosenBuild,
    chosenShared,
    allPlanned,
    estimated,
    active,
    table,
    somethingToBuy,
    fitGroup,
    fitBuilds,
    fitPlan,
    fitAbout,
    named,
    haulingKey,
    planKey,
  } = $derived(at);
  // The sites of a carrier load, by market number, when Where to buy was
  // opened from Fill a carrier for them; null when it is about what is being
  // looked at.
  let loadMarkets = $state<number[] | null>(null);
  // And the carrier it is for, by its number.
  let loadCarrier = $state<string | null>(null);
  // One load of many, when Where to buy was opened for that.
  let oneLoad = $state.raw<LoadToBuy | null>(null);
  // The load's sites that are still listed, and what they need together.
  const loadBuilds = $derived(
    loadMarkets
      ? [...builds, ...shared, ...planned.builds].filter((build) =>
          loadMarkets?.includes(build.market_id),
        )
      : [],
  );
  const loadTable = $derived(
    loadBuilds.length > 0 ? togetherTable(loadBuilds) : null,
  );
  /** The one shared build Where to buy is about, looked at or the only one
   * that counts. */
  const tellOf = $derived.by((): HaulBuild | null => {
    const one =
      chosenBuild ??
      (counting.length === 1 && estimated.length === 0
        ? [...builds, ...shared].find(
            (build) => build.market_id === counting[0],
          )
        : null);
    return one && !isPlanned(one) && canBring(one) ? one : null;
  });
  // What the Where to buy panel is about.
  const whereAbout = $derived(
    oneLoad
      ? oneLoad.about
      : loadTable
        ? loadBuilds.length === 1
          ? `A carrier load: ${buildTitle(loadBuilds[0])}`
          : `A carrier load: ${loadBuilds.length} sites`
        : chosenBuild
          ? buildTitle(chosenBuild)
          : allPlanned.length > 0
            ? `Planned in ${active?.name}`
            : `Ticked builds${at.inHere}`,
  );
  // The search kept for what is being looked at. A planned build has no
  // market number, so its step's id names it.
  const whereMemory = $derived.by((): SearchMemory | undefined => {
    if (chosenBuild)
      return isPlanned(chosenBuild)
        ? `plan:${chosenBuild.planned.id}`
        : undefined;
    if (!active) return undefined;
    if (allPlanned.length > 0) return `planned:${active.key}`;
    return at.hereAlone ? `here:${active.key}` : undefined;
  });
  /** The system goods for planned builds are for: the newest real build's
   * among those counted, as the site has it, or else the planned ones'. */
  function estimatedFor(all: readonly HaulBuild[]): string | null {
    return (
      (all.find((build) => build.system_id64) ?? null)?.system_id64 ?? null
    );
  }

  /** Where it goes: the sites that are being looked at, or that count. */
  const toTheSites = (found: HaulSellersAnswer) =>
    sitesToBringTo(
      chosenBuild
        ? [chosenBuild]
        : [...builds, ...shared].filter((build) =>
            counting.includes(build.market_id),
          ),
      found,
    );
  /** A load for a carrier goes there first. */
  const toTheCarrier = () =>
    carrierToBringTo(
      carriers.places?.carriers.find((one) => one.carrier_id === loadCarrier),
    );

  function shut(which: HaulPanel): void {
    if (panel === which) panel = null;
  }

  // The panel belongs to what was being looked at: choosing another build, or
  // all of them, or the other side of This system | All ticked, shuts it.
  const looksAt = $derived(
    `${chosen} ${at.side === 'here' ? active?.key : 'all'}`,
  );
  let before = untrack(() => looksAt);
  // Before what is in it is made anew: that would look up at once, for a panel
  // that is then shut.
  $effect.pre(() => {
    if (looksAt === before) return;
    before = looksAt;
    untrack(() => shut('where'));
    loadMarkets = null;
    oneLoad = null;
  });

  /** Opens Where to buy for what is being looked at. */
  export function where(): void {
    loadMarkets = null;
    oneLoad = null;
    panel = 'where';
  }
</script>

{#if answer}
  <SidePanel
    id="haul-where-panel"
    heading="Where to buy"
    subtitle={whereAbout}
    label={`Where to buy for ${whereAbout}`}
    width="wide"
    open={panel === 'where'}
    onclose={() => shut('where')}
  >
    {#if !parts}{:else if oneLoad}
      {@const { needs, system: forSystem } = oneLoad}
      <!-- Opened from Fill a carrier, for one load of many. -->
      <p class="state-copy" data-testid="haul-where-one-load">
        For this load alone.
        <button
          type="button"
          class="haul-text-button"
          onclick={() => (panel = 'fit')}
          data-testid="haul-back-to-loads">Back to the loads</button
        >
      </p>
      {#key oneLoad}
        <parts.WhereToBuy
          shown={panel === 'where'}
          carriers={carriers.places?.carriers}
          marketId={null}
          {needs}
          memory="load"
          listed={{ system: forSystem }}
          bringTo={() => oneLoad?.bringTo ?? []}
          holds={answer.commanders}
          alone
        />
      {/key}
    {:else if loadTable}
      <!-- Opened from Fill a carrier: the sites of the load alone. -->
      {#if loadTable.to_buy_t === 0}
        <p class="state-copy" data-testid="haul-where-load-nothing">
          Nothing to buy for this load: your carriers already have what {loadBuilds.length ===
          1
            ? 'this site still needs'
            : 'these sites still need'}.
        </p>
      {:else}
        <p class="state-copy" data-testid="haul-where-load-note">
          For {loadBuilds.length === 1
            ? 'the site'
            : `the ${loadBuilds.length} sites`} in the load: {loadBuilds
            .map((build) => buildNames(build).site)
            .join(', ')}. What all your carriers already have is taken off.
        </p>
        {#key loadBuilds.map((build) => build.market_id).join(',')}
          <parts.WhereToBuy
            shown={panel === 'where'}
            carriers={carriers.places?.carriers}
            marketId={null}
            needs={loadTable}
            counted={loadBuilds.map((build) => build.market_id)}
            memory="load"
            bringTo={toTheCarrier}
            holds={answer.commanders}
            alone
            listed={loadBuilds.some(isPlanned)
              ? { system: estimatedFor(loadBuilds) }
              : null}
          />
        {/key}
      {/if}
    {:else if table && somethingToBuy}
      {#key chosenBuild ? chosenBuild.market_id : (whereMemory ?? 'together')}
        <parts.WhereToBuy
          shown={panel === 'where'}
          carriers={carriers.places?.carriers}
          marketId={chosenBuild && !isPlanned(chosenBuild)
            ? chosenBuild.market_id
            : null}
          needs={table}
          counted={counting}
          memory={whereMemory}
          bringTo={toTheSites}
          rooms={answer.carriers}
          holds={answer?.commanders}
          tell={tellOf && {
            build: tellOf,
            ontold: () => asking.refresh(true),
          }}
          listed={estimated.length > 0
            ? {
                system: estimatedFor([
                  ...(chosenBuild || allPlanned.length > 0
                    ? []
                    : [...builds, ...shared].filter((build) =>
                        counting.includes(build.market_id),
                      )),
                  ...estimated,
                ]),
              }
            : null}
        />
      {/key}
    {:else}
      <p class="state-copy">Nothing is left to buy.</p>
    {/if}
  </SidePanel>
  <SidePanel
    id="haul-fit-panel"
    heading="Fill a carrier"
    subtitle={fitGroup ? `${fitGroup.name}: ${fitAbout}` : 'The ticked builds'}
    width="wide"
    open={panel === 'fit'}
    onclose={() => shut('fit')}
  >
    {#if fitGroup && at.split && !at.hereAlone && !chosenBuild && allPlanned.length === 0}
      <p class="state-copy" data-testid="haul-fit-here">
        Only the ticked builds in {fitGroup.name}: a carrier is in one system at
        a time.
      </p>
    {/if}
    {#if parts}<parts.CarrierFitPanel
        builds={fitBuilds}
        carriers={answer.carriers ?? []}
        carrierAt={answer.carrier_at}
        systemName={fitGroup?.name ?? 'this system'}
        places={fitGroup?.key === haulingKey ? carriers.places?.carriers : []}
        holds={answer.commanders}
        shown={panel === 'fit'}
        {named}
        plan={fitPlan}
        placeOf={planned.placeOf}
        onplan={planned.count}
        onwhere={(markets, carrierId) => {
          oneLoad = null;
          loadMarkets = markets;
          loadCarrier = carrierId;
          panel = 'where';
        }}
        onload={(load) => {
          // What the load's card has looked up is Where to buy's first answer.
          if (load.found) rememberSearch('load', load.found);
          loadMarkets = null;
          oneLoad = load;
          panel = 'where';
        }}
      />{/if}
  </SidePanel>
  <SidePanel
    id="haul-carrier-panel"
    heading="Your carrier"
    trigger={() =>
      document.querySelector<HTMLElement>('[data-testid=haul-carrier-open]')}
    open={panel === 'carrier'}
    onclose={() => shut('carrier')}
  >
    {#if parts}<parts.CarrierPanel
        goods={table?.goods ?? []}
        mine={answer.my_carriers}
        seen={answer.carrier_total_t !== null &&
          answer.carrier_total_t !== undefined}
        links={carriers.links}
        search={carriers.openedWith}
        carriers={carriers.places}
        carriersFailed={carriers.failed}
        haulingTo={chosenShared?.system_name ??
          (planKey ? (active?.name ?? null) : null)}
        oncarriers={() => void carriers.ask()}
        counted={{ carriers: answer.carriers ?? [], at: answer.carrier_at }}
        onsaved={() => asking.refresh()}
      />{/if}
  </SidePanel>
{/if}
