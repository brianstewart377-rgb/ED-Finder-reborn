<script lang="ts">
  // The Haul page ("Haul — design", step 4): the member's unfinished builds,
  // what each still needs, and the ones they count added up together. Every
  // figure is the game's own list from the member's newest docking at the
  // site, sent by ED-Finder's EDMC plugin. The game says nothing when a site
  // is finished unless the member is docked there, so builds not read for a
  // fortnight start unticked, and the member ticks what counts.
  import { tick, untrack, type Snippet } from 'svelte';
  import { auth } from '$lib/auth/auth';
  import { inAdvance, late } from '$lib/components/late-part.svelte';
  import LateNotice from '$lib/components/LateNotice.svelte';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import SidePanel from '$lib/components/SidePanel.svelte';
  import NotAnswered from '$lib/components/NotAnswered.svelte';
  import MarksUnreachable from '$lib/marks/MarksUnreachable.svelte';
  import BringForm from './BringForm.svelte';
  import { buildMarks } from './build-marks';
  import BuildList from './BuildList.svelte';
  import { carriersNote } from './carriers-note';
  import FinishedBuilds from './FinishedBuilds.svelte';
  import GoodsTable from './GoodsTable.svelte';
  import { createHaulAsking } from './haul-asking.svelte';
  import { createHaulCarriers } from './haul-carriers.svelte';
  import { createHaulLooking } from './haul-looking.svelte';
  import HaulKeys from './HaulKeys.svelte';
  import HaulNow from './HaulNow.svelte';
  import type { HaulPanel } from './haul-panel';
  import HaulSetUp from './HaulSetUp.svelte';
  import HaulStatus from './HaulStatus.svelte';
  import './haul-words.css';
  import { lateParts } from './late-parts';
  import type { LoadToBuy } from './load-to-buy';
  import { fitToWindow } from './pane-height';
  import { isPlanned } from './planned';
  import SiteNews from './SiteNews.svelte';
  import RouteBox from '$lib/features/route/RouteBox.svelte';
  import { canBring } from './sharing';
  import {
    buildNames,
    buildTitle,
    rememberSearch,
    togetherTable,
    type SearchMemory,
  } from './haul';
  import type { HaulBuild } from '$lib/api/client';

  let {
    system = null,
    step = null,
    buy = null,
    build = null,
    open = null,
    switches,
    onpick,
  }: {
    /** The system number from the address (?system=), when there is one: the
     * system the page opens on instead of the one chosen last time. */
    system?: string | null;
    /** The planned step the page opens on (?step=, "Shop for this" in Plan):
     * its id in the plan, or "all" for every one planned in the system. */
    step?: string | null;
    /** The search the map was sent from (?buy=): Where to buy opens on it. */
    buy?: string | null;
    /** The real build the page opens on (?build=), the member's own or one
     * shared with them: its market number. */
    build?: string | null;
    /** The panel to open at once (?open=carrier). */
    open?: string | null;
    /** The page's own switches, in its header: Plan | Haul. */
    switches?: Snippet;
    /** Called when the member chooses another system. */
    onpick?: (system: string) => void;
  } = $props();

  // What a press opens, once its code is here (late-parts.ts).
  const parts = $derived(lateParts.here);
  const asking = createHaulAsking({
    onread: () => at.read(),
    onagain: () => void carriers.again(),
  });
  const answer = $derived(asking.answer);
  const now = $derived(asking.now);
  const at = createHaulLooking({
    asking,
    first: untrack(() => system),
    onpick: (key) => onpick?.(key),
  });
  let wasAuthenticated = false;
  // The side panel that is open, if any.
  let panel = $state<HaulPanel | null>(null);
  let list = $state<BuildList>();
  let figures = $state<HTMLElement>();
  let setup = $state<HaulSetUp>();
  let setupOpen = $state(false);
  // The sites of a carrier load, by market number, when Where to buy was
  // opened from Fill a carrier for them; null when it is about what is being
  // looked at.
  let loadMarkets = $state<number[] | null>(null);
  // One load of many, when Where to buy was opened for that.
  let oneLoad = $state.raw<LoadToBuy | null>(null);
  const { builds, shared, counted } = $derived(asking);
  const { planned, pickSystem, bringBack } = at;
  const {
    chosen,
    chosenBuild,
    allPlanned,
    estimated,
    chosenShared,
    table,
    carrierColumn,
    somethingToBuy,
    fitGroup,
    fitBuilds,
    haulingKey,
    coming,
    countedAll,
    somethingListed,
    active,
    elsewhere,
    planKey,
  } = $derived(at);
  const note = $derived(answer ? carriersNote(answer, now) : null);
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
  const goodsTitle = $derived(
    chosenBuild
      ? `Goods for ${buildNames(chosenBuild).site}`
      : countedAll === 1
        ? 'Goods for 1 build'
        : `Goods for ${countedAll} builds`,
  );
  /** The one shared build Where to buy is about, looked at or the only one
   * that counts. */
  const tellOf = $derived.by((): HaulBuild | null => {
    const one =
      chosenBuild ??
      (counted.length === 1 && estimated.length === 0
        ? [...builds, ...shared].find((build) => build.market_id === counted[0])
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
            : 'Builds you are counting',
  );
  // The search kept for what is being looked at. A planned build has no
  // market number, so its step's id names it.
  const whereMemory = $derived.by((): SearchMemory | undefined => {
    if (chosenBuild)
      return isPlanned(chosenBuild)
        ? `plan:${chosenBuild.planned.id}`
        : undefined;
    return allPlanned.length > 0 && active
      ? `planned:${active.key}`
      : undefined;
  });
  /** The system goods for planned builds are for: the newest real build's
   * among those counted, as the site has it, or else the planned ones'. */
  function estimatedFor(all: readonly HaulBuild[]): string | null {
    return (
      (all.find((build) => build.system_id64) ?? null)?.system_id64 ?? null
    );
  }
  const carriers = createHaulCarriers(
    {
      get answer() {
        return answer;
      },
      get listing() {
        return $auth.authenticated && somethingListed;
      },
      get open() {
        return panel !== null;
      },
      get to() {
        return haulingKey;
      },
    },
    () => (panel = 'carrier'),
  );

  // What is open and has no code yet is asked for; without a press, it is
  // fetched once the builds stand there. A page with none has the plugin on it
  // at once.
  const setUpFirst = $derived(
    answer !== null &&
      builds.length + shared.length === 0 &&
      !somethingListed &&
      planned.ready,
  );
  $effect(() => {
    if (panel === null && !setupOpen && !setUpFirst) late.missing = false;
    else if (!lateParts.here) void lateParts.wanted();
  });
  const stands = $derived(answer !== null);
  $effect(() => {
    if (stands) return inAdvance(lateParts);
  });

  function shut(which: typeof panel): void {
    if (panel === which) panel = null;
  }

  // The panel belongs to what was being looked at: choosing another build, or
  // all of them, shuts it.
  $effect(() => {
    void chosen;
    untrack(() => shut('where'));
    loadMarkets = null;
    oneLoad = null;
  });

  // What the address asks for among the planned builds: "Shop for this" in
  // Plan, or a search the map was sent from. It is opened as soon as the
  // plans are here, unless the member has chosen something by then.
  let seeking = $state.raw<{ step: string | null; where: boolean } | null>(
    untrack(() => {
      const [what, id] = buy?.split(/:(.*)/su) ?? [];
      if (what === 'plan' || what === 'planned')
        return { step: what === 'plan' ? id : 'all', where: true };
      return { step, where: false };
    }),
  );
  $effect(() => {
    if (!seeking || !answer || !planned.ready || !active) return;
    const { step: wanted, where } = seeking;
    const group = active;
    untrack(() => {
      seeking = null;
      if (at.chosen !== 'all') return;
      if (wanted === 'all' && group.planned.length > 0) at.chosen = 'planned';
      else
        at.chosen =
          group.planned.find((build) => build.planned.id === wanted)
            ?.market_id ??
          planned.siteOf(wanted, group.builds) ??
          (buy ? 'all' : at.startOn(group));
      // Choosing shuts the panel; it opens once that is done.
      if (where && at.chosen !== 'all')
        void tick().then(() => (panel = 'where'));
    });
  });

  /** Back from the map: Where to buy opens on the search it was sent from, a
   * build's own or the ticked builds'. A carrier load is made anew, so there
   * the panel it is made in opens. */
  async function openAsked(): Promise<void> {
    if (answer && open === 'carrier') panel = 'carrier';
    if (build && answer) at.lookAt(Number(build));
    if (!buy || !answer) return;
    if (buy === 'load') {
      panel = 'fit';
      return;
    }
    // A planned build's search opens once the plans are here.
    if (/^plan(ned)?:/u.test(buy)) return;
    if (buy !== 'together') {
      if (!at.lookAt(Number(buy))) return;
      // Choosing a build shuts the panel; it opens once that is done.
      await tick();
    }
    if (at.somethingToBuy) panel = 'where';
  }

  $effect(() => {
    const authenticated = $auth.authenticated;
    if (!authenticated) {
      wasAuthenticated = false;
      asking.forget();
      carriers.forget();
      return;
    }
    if (!wasAuthenticated) {
      wasAuthenticated = true;
      void asking.refresh().then(openAsked);
    }
  });
</script>

{#snippet status()}
  {#if $auth.authenticated && answer}
    <HaulStatus
      {asking}
      onpcs={somethingListed ? () => void setup?.show() : undefined}
    />
  {/if}
{/snippet}

{#snippet actions()}
  <HaulKeys
    {at}
    {carriers}
    bind:panel
    onwhere={() => {
      loadMarkets = null;
      oneLoad = null;
      panel = 'where';
    }}
  />
{/snippet}

<PageHeader
  title="Haul"
  facts={status}
  {switches}
  actions={$auth.authenticated && somethingListed ? actions : undefined}
/>
{#if $auth.loading}
  <p role="status">Loading your account…</p>
{:else if !$auth.authenticated}
  <section class="identity-panel">
    <h2>Sign in to see your builds</h2>
    <p class="state-copy">
      Haul lists the construction sites you are working on. Use the sign-in
      button above to continue with Frontier.
    </p>
  </section>
{:else if asking.notReady}
  <p role="status" data-testid="haul-not-ready">
    Haul is not ready on this site yet.
  </p>
{:else if answer === null}
  {#if asking.problem}
    <p role="alert" data-testid="haul-problem">{asking.problem}</p>
  {:else}
    <p aria-live="polite">Loading your builds…</p>
  {/if}
{:else}
  {#if asking.problem}
    <p role="alert" data-testid="haul-problem">{asking.problem}</p>
  {/if}
  <NotAnswered
    trouble={asking.trouble}
    at={asking.troubleAt}
    since={asking.answeredAt}
  />
  <MarksUnreachable marks={buildMarks} what="Your ticks" />
  {#if builds.length + shared.length === 0}
    <section class="identity-panel" data-testid="haul-empty">
      {#if answer?.claims_known}
        <h2>No builds in your systems</h2>
        <p class="state-copy" data-testid="haul-empty-claimed">
          Haul lists the construction sites in the systems you have claimed, and
          it has read none there that is still being built. Dock at one of your
          sites while ED-Finder's plugin for EDMC is running and it will be
          listed. Sites in other commanders' systems are not.
        </p>
      {:else}
        <h2>No builds yet</h2>
        <p class="state-copy">
          Haul lists the construction sites you dock at while ED-Finder's plugin
          for EDMC is running. Set it up below, then dock at a site, or press
          Send past journals in the plugin's settings.
        </p>
      {/if}
    </section>
    {#if setUpFirst}<FinishedBuilds
        builds={answer.finished ?? []}
        onputback={bringBack}
      />{#if parts}<parts.PluginKeysPanel />{/if}{/if}
  {/if}
  <RouteBox />
  <SiteNews
    {answer}
    {planned}
    {now}
    putBack={asking.putBack}
    onputback={bringBack}
    onshop={(build) => {
      if (build.system_id64 && build.system_id64 !== active?.key)
        pickSystem(build.system_id64);
      at.chosen = build.market_id;
      void list?.fold();
    }}
  />
  {#if planned.failed}
    <p class="haul-notice" role="status" data-testid="haul-planned-failed">
      What your planned builds take could not be read.
      <button
        type="button"
        class="haul-text-button"
        onclick={() => planned.again()}>Try again</button
      >
    </p>
  {/if}
  {#if somethingListed}
    {#if builds.length > 0 && active?.builds.length === 0 && planned.ready}
      <p class="haul-notice haul-none-here" data-testid="haul-none-here">
        <span
          ><strong
            >{planned.finishedIn(active.key)
              ? `Nothing is being built in ${active.name} now.`
              : `No builds in ${active.name} yet.`}</strong
          >
          {active.planned.length > 0
            ? 'What its plan has next is here, as an estimate.'
            : 'Dock at a site there and it is listed.'}</span
        >
        {#if elsewhere}
          {@const other = elsewhere}
          <button
            type="button"
            class="haul-text-button"
            onclick={() => pickSystem(other.key)}
            data-testid="haul-show-others">Show my other builds</button
          >
        {/if}
      </p>
    {/if}
    <div class="haul-layout" {@attach fitToWindow}>
      {#if table}
        <HaulNow {asking} {at} bind:element={figures} />
      {/if}
      <BuildList {asking} {at} {figures} bind:this={list} />
      {#if table}
        <Panel title={goodsTitle} class="haul-needs">
          {#if table.goods.length === 0}
            <p class="state-copy" data-testid="haul-nothing-to-add">
              {#if !chosenBuild && countedAll === 0}
                No build is ticked. Tick the ones to add up in the list.
              {:else if asking.adding && !chosenBuild}
                Adding up…
              {:else}
                Nothing more is needed.
              {/if}
            </p>
          {:else}
            {#if chosenBuild && canBring(chosenBuild)}
              {#key chosenBuild.market_id}
                <BringForm
                  build={chosenBuild}
                  onsaid={() => asking.refresh(true)}
                />
              {/key}
            {/if}
            <GoodsTable
              {table}
              carriers={answer.carriers ?? []}
              {coming}
              underForm={chosenBuild !== null && canBring(chosenBuild)}
              ontaken={() => asking.refresh(true)}
            />
          {/if}
          {#if note || (!carrierColumn && table.goods.length > 0)}
            <p class="state-copy" data-testid="haul-carrier-note">
              {note ?? "Your carrier's goods are not counted yet."}
              {#if !carrierColumn}
                <button
                  type="button"
                  class="haul-text-button"
                  onclick={() => (panel = 'carrier')}
                  data-testid="haul-carrier-set-up">Set up your carrier</button
                >
              {/if}
            </p>
          {/if}
        </Panel>
      {/if}
    </div>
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
            carriers={carriers.places?.carriers}
            marketId={null}
            {needs}
            memory="load"
            listed={{ system: forSystem }}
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
              carriers={carriers.places?.carriers}
              marketId={null}
              needs={loadTable}
              counted={loadBuilds.map((build) => build.market_id)}
              memory="load"
              listed={loadBuilds.some(isPlanned)
                ? { system: estimatedFor(loadBuilds) }
                : null}
            />
          {/key}
        {/if}
      {:else if table && somethingToBuy}
        {#key chosenBuild ? chosenBuild.market_id : (whereMemory ?? 'together')}
          <parts.WhereToBuy
            carriers={carriers.places?.carriers}
            marketId={chosenBuild && !isPlanned(chosenBuild)
              ? chosenBuild.market_id
              : null}
            needs={table}
            {counted}
            memory={whereMemory}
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
                          counted.includes(build.market_id),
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
      subtitle={fitGroup
        ? `${fitGroup.name}: the builds you are counting`
        : 'The builds you are counting'}
      width="wide"
      open={panel === 'fit'}
      onclose={() => shut('fit')}
    >
      {#if parts}<parts.CarrierFitPanel
          builds={fitBuilds}
          carriers={answer.carriers ?? []}
          carrierAt={answer.carrier_at}
          systemName={fitGroup?.name ?? 'this system'}
          places={fitGroup?.key === haulingKey ? carriers.places?.carriers : []}
          shown={panel === 'fit'}
          onwhere={(markets) => {
            oneLoad = null;
            loadMarkets = markets;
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
    <HaulSetUp bind:open={setupOpen} bind:this={setup} />
  {/if}
{/if}
{#if late.missing}<LateNotice
    words="This part of Haul could not be opened. Your ticks are kept."
  />{/if}

<style>
  [data-testid='haul-empty'] {
    margin-bottom: 1rem;
  }

  .haul-none-here {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.35rem 1rem;
    margin: 0 0 1rem;
    font-size: 0.88rem;
  }

  /* The builds at the left; the figures, then the goods, beside them. The
     goods need the room more: the list gives way first. */
  .haul-layout {
    display: grid;
    grid-template-columns: clamp(17.5rem, 27vw, 21rem) minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    gap: 1rem;
    align-items: start;
  }
  .haul-layout > :global(.haul-needs) {
    grid-column: 2;
  }

  h2 {
    margin: 0;
    color: var(--name);
    font-size: 1.55rem;
    line-height: 1.15;
  }

  @media (max-width: 87.5rem) {
    h2 {
      font-size: 1.3rem;
    }
  }
  @media (max-width: 56.25rem) {
    .haul-layout {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: none;
    }
    .haul-layout > :global(.haul-needs) {
      grid-row: auto;
      grid-column: 1;
    }
  }
</style>
