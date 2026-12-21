<script lang="ts">
  import { tick } from 'svelte';
  import {
    isTopmostPopout,
    registerPopout,
  } from '$lib/components/popout-stack';
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
  } from '$lib/api';
  import {
    buildBodyTree,
    flattenBodyTree,
    nonCurrentLocation,
    shortBodyName,
    type PlannerLocation,
  } from './locations';
  import {
    countLocationSlots,
    locationSlots,
    MAX_SITES,
    surfaceSlotPrediction,
    type PlannerModel,
    type PlannerSite,
  } from './model';
  import { resultLabel } from './presentation';
  import {
    economyColour,
    economyWords,
    isPlanChartChoice,
    PLAN_CHART_CHOICES,
    portChart,
    strongestEconomies,
    type ChartSegment,
  } from './economy-presentation';
  import {
    planCharts,
    planHideEmptyBodies,
    planSystemView,
  } from '$lib/persistence/stores';
  import PlanIcon from './PlanIcon.svelte';
  import SlotEditor from './SlotEditor.svelte';
  import FacilityPicker from './FacilityPicker.svelte';
  import SitesTable from './SitesTable.svelte';
  import SystemSchematic from './SystemSchematic.svelte';
  import { buildSchematic, drawnRefResolver } from './schematic';
  import {
    BODY_FEATURES,
    filterBodyTree,
    type BodyFeature,
    type FeatureMatch,
  } from './body-filter';

  let {
    bodies,
    model,
    systemName,
    facilities,
    evaluation,
    selectedBody,
    selectedSite = null,
    stale,
    view = 'after_plan',
    hidden = false,
    onselectbody,
    onopenbody,
    onselectsite,
    onslot,
    onadd,
    onupdate = () => {},
    onremove = () => {},
  }: {
    bodies: PlanBodiesV1;
    model: PlannerModel;
    systemName: string;
    facilities: PlanFacilityV1[];
    evaluation: PlanEvaluationV1 | null;
    selectedBody: string | null;
    /** The site whose card is open; its tile shows it is chosen. */
    selectedSite?: string | null;
    stale: boolean;
    /** The Summary's Now / After the plan: the economies follow it. */
    view?: 'now' | 'after_plan';
    hidden?: boolean;
    onselectbody: (ref: string) => void;
    /** A body's name was pressed: it selects the body and opens its card.
     * Without it, the name only selects the body. */
    onopenbody?: (ref: string) => void;
    onselectsite: (id: string) => void;
    onslot: (
      ref: string,
      kind: 'orbital' | 'surface',
      value: number | null,
    ) => void;
    onadd: (facility: PlanFacilityV1, ref: string) => boolean | void;
    /** Changes a site from the table: the plan's own updateSite. */
    onupdate?: (
      id: string,
      patch: Partial<
        Pick<
          PlannerSite,
          'name' | 'status' | 'body_ref' | 'facility_id' | 'slot_kind'
        >
      >,
    ) => void;
    /** Removes a site from the table: the plan's own removeSite. */
    onremove?: (id: string) => boolean | void;
  } = $props();
  let showNames = $state(true);
  planCharts.hydrate();
  const charts = $derived(
    isPlanChartChoice($planCharts.value) ? $planCharts.value : 'main',
  );
  let picker = $state<string | null>(null);
  const id = $props.id();
  const pickerId = `${id}-facility-picker`;
  let pickerTrigger = $state<HTMLButtonElement>();
  /** The small "+" in each body's row. A body has two ways to add a build:
   * that "+" and the "Add a build here" button under its builds. Both anchor
   * the choices to the "+", so they open in the same place and focus comes
   * back to the same button, which is always there. */
  let plusButtons = $state<Record<string, HTMLButtonElement | null>>({});
  let pickerPanel = $state<HTMLDivElement>();
  let pickerLayer = $state(30);
  let pickerComponent = $state<{ dismissPreview: () => boolean }>();
  let addition = $state('');
  let pickerLeft = $state(8);
  let pickerTop = $state(8);
  // The visible height can be smaller than the layout viewport while a
  // mobile keyboard is open; the panel must fit what the commander can see.
  let pickerMaxHeight = $state<number | null>(null);
  const tree = $derived(flattenBodyTree(buildBodyTree(bodies)));
  // Bodies (the tree) or Table, and whether empty bodies are hidden: this
  // browser's own choices, kept like Charts. The feature ticks are not kept.
  planSystemView.hydrate();
  planHideEmptyBodies.hydrate();
  const systemView = $derived(
    $planSystemView.value === 'table' ? 'table' : 'bodies',
  );
  const hideEmpty = $derived($planHideEmptyBodies.value === 'yes');
  let ticked = $state<BodyFeature[]>([]);
  let match = $state<FeatureMatch>('including');
  let filterOpen = $state(false);
  const filterId = `${id}-body-filter`;
  const builtOn = $derived(new Set(model.sites.map((site) => site.body_ref)));
  const shownTree = $derived(
    filterBodyTree(tree, { features: ticked, match, hideEmpty }, (ref) =>
      builtOn.has(ref),
    ),
  );
  /** The body rows drawn: none while the table is shown. */
  const bodyRows = $derived(systemView === 'table' ? [] : shownTree);
  const filterCount = $derived(ticked.length + (hideEmpty ? 1 : 0));
  function isShown(ref: string): boolean {
    return shownTree.some((location) => location.body_ref === ref);
  }
  function tickFeature(feature: BodyFeature, on: boolean): void {
    ticked = on
      ? BODY_FEATURES.map((item) => item.key).filter(
          (key) => key === feature || ticked.includes(key),
        )
      : ticked.filter((key) => key !== feature);
  }
  function showEveryBody(): void {
    ticked = [];
    planHideEmptyBodies.set('no');
  }
  /**
   * Shows a body's row, for the Summary and Review when they point at a
   * body: the body list comes back in place of the table, and a filter
   * that hides the body is lifted (as Raven Colonial's body pills do).
   */
  export function showBody(ref: string): void {
    if (systemView !== 'bodies') planSystemView.set('bodies');
    if (!tree.some((location) => location.body_ref === ref) || isShown(ref))
      return;
    ticked = [];
    if (!isShown(ref)) planHideEmptyBodies.set('no');
  }
  const pickerLocation = $derived(
    tree.find((location) => location.body_ref === picker),
  );
  const schematic = $derived(buildSchematic(tree, model.sites, facilities));
  const schematicSelected = $derived(
    selectedBody ? drawnRefResolver(tree)(selectedBody) : null,
  );
  const facilityById = $derived(
    new Map(facilities.map((facility) => [facility.id, facility])),
  );
  const steps = $derived(
    new Map(evaluation?.steps.map((step) => [step.site_id, step]) ?? []),
  );
  /** Each port's economies in the view the Summary shows. */
  const portEconomies = $derived(
    new Map(
      (evaluation?.system_id64 === model.system_id64
        ? evaluation.economies[view]
        : []
      ).map((port) => [port.site_id, port]),
    ),
  );
  const viewWords = $derived(view === 'now' ? 'now' : 'after the plan');
  /** The colour square on a site's line: a port's strongest economy, or
   * the economy a facility gives out. None when there is none. */
  function siteEconomy(
    site: PlannerSite,
    facility: PlanFacilityV1 | undefined,
  ): { name: string; label: string } | null {
    if (facility?.is_port) {
      const [first, ...level] = strongestEconomies(
        portEconomies.get(site.site_id)?.economies ?? [],
      );
      if (!first) return null;
      return {
        name: first,
        label: `${economyWords(first)} economy${level.length ? `, level with ${level.map(economyWords).join(' and ')}` : ''}`,
      };
    }
    return facility?.economy
      ? {
          name: facility.economy,
          label: `${economyWords(facility.economy)} economy`,
        }
      : null;
  }
  function chartLabel(segments: ChartSegment[]): string {
    return `${charts === 'links' ? 'Market links' : 'Economies'} ${viewWords}: ${segments
      .map((segment) => segment.title)
      .join(
        charts === 'links' ? '; ' : ', ',
      )}${stale ? '. From before your last change' : ''}`;
  }
  const unplaced = $derived(
    model.sites.filter(
      (site) =>
        site.body_ref === null ||
        (!tree.some((body) => body.body_ref === site.body_ref) &&
          !nonCurrentLocation(bodies, site.body_ref)),
    ),
  );
  const nonCurrentSites = $derived(
    model.sites.filter((site) => nonCurrentLocation(bodies, site.body_ref)),
  );
  function lifecycleLabel(state: string): string {
    return state === 'RETIRED' ? 'retired' : 'missing from the latest data';
  }
  function features(
    location: PlannerLocation,
  ): { marker: string; label: string }[] {
    if (location.belt)
      return [location.belt.ring_type, location.belt.reserve]
        .filter((item): item is string => !!item)
        .map((label) => ({ marker: label[0], label }));
    const body = location.body!;
    return [
      body.is_landable === true ? { marker: 'L', label: 'Landable' } : null,
      body.has_rings ? { marker: '◎', label: 'Rings' } : null,
      body.geological_signals
        ? {
            marker: `G${body.geological_signals}`,
            label: `Geological ${body.geological_signals}`,
          }
        : null,
      body.biological_signals
        ? {
            marker: `B${body.biological_signals}`,
            label: `Biological ${body.biological_signals}`,
          }
        : null,
      body.volcanism && body.volcanism.toLowerCase() !== 'no volcanism'
        ? { marker: 'V', label: `Volcanism: ${body.volcanism}` }
        : null,
      body.terraforming_state &&
      body.terraforming_state.toLowerCase() !== 'not terraformable'
        ? { marker: 'T', label: `Terraformable: ${body.terraforming_state}` }
        : null,
      body.atmosphere && body.atmosphere.toLowerCase() !== 'no atmosphere'
        ? { marker: 'A', label: `Atmosphere: ${body.atmosphere}` }
        : null,
    ].filter((item): item is { marker: string; label: string } => !!item);
  }
  function discSize(radius: number | null): number {
    return radius === null
      ? 24
      : Math.min(28, Math.max(16, 10 + Math.log10(Math.max(1, radius)) * 4));
  }

  function positionPicker() {
    if (!pickerPanel || !pickerTrigger) return;
    const anchor = pickerTrigger.getBoundingClientRect();
    const panel = pickerPanel.getBoundingClientRect();
    const margin = 8;
    const viewport = window.visualViewport;
    const layoutWidth =
      document.documentElement.clientWidth || window.innerWidth;
    const layoutHeight =
      document.documentElement.clientHeight || window.innerHeight;
    const width = Math.min(viewport?.width ?? layoutWidth, layoutWidth);
    const height = Math.min(viewport?.height ?? layoutHeight, layoutHeight);
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    // A changed limit resizes the panel; its ResizeObserver repositions it.
    pickerMaxHeight = Math.max(0, Math.floor(height - margin * 2));
    const maxLeft = Math.max(
      left + margin,
      left + width - panel.width - margin,
    );
    const maxTop = Math.max(top + margin, top + height - panel.height - margin);
    if (width < 640) {
      pickerLeft = Math.max(left + margin, left + (width - panel.width) / 2);
      pickerTop = Math.max(top + margin, top + (height - panel.height) / 2);
      return;
    }
    const beside = anchor.right + margin;
    const below = anchor.bottom + margin;
    pickerLeft = Math.max(
      left + margin,
      Math.min(
        beside <= maxLeft ? beside : anchor.left - panel.width - margin,
        maxLeft,
      ),
    );
    pickerTop = Math.max(
      top + margin,
      Math.min(
        below <= maxTop ? below : anchor.top - panel.height - margin,
        maxTop,
      ),
    );
  }

  function closePicker() {
    picker = null;
    pickerTrigger?.focus({ preventScroll: true });
    void tick().then(() => {
      if (pickerTrigger?.disabled)
        document
          .getElementById('plan-tab-system-layout')
          ?.focus({ preventScroll: true });
    });
  }

  async function togglePicker(
    location: PlannerLocation,
    trigger: HTMLButtonElement,
  ) {
    if (picker === location.body_ref) {
      closePicker();
      return;
    }
    onselectbody(location.body_ref);
    pickerTrigger = trigger;
    picker = location.body_ref;
    await tick();
    if (picker !== location.body_ref || pickerTrigger !== trigger) return;
    positionPicker();
    pickerPanel
      ?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
      ?.focus({ preventScroll: true });
  }

  function pickerKeydown(event: KeyboardEvent) {
    if (picker && isTopmostPopout(pickerPanel) && event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!pickerComponent?.dismissPreview()) closePicker();
    }
  }

  /** Whether a click landed on one of the two buttons that open the choices
   * for a body: the "+" in its row, or "Add a build here" under its builds.
   * Each opens and closes the choices itself, so neither is "outside". */
  function isOpenerOf(ref: string, target: Node): boolean {
    return (
      target instanceof Element &&
      target.closest('[data-add-build]')?.getAttribute('data-add-build') === ref
    );
  }

  function outsideClick(event: MouseEvent) {
    if (
      picker &&
      isTopmostPopout(pickerPanel) &&
      event.target instanceof Node &&
      !pickerPanel?.contains(event.target) &&
      !pickerTrigger?.contains(event.target) &&
      !isOpenerOf(picker, event.target)
    )
      closePicker();
  }

  $effect(() => {
    if (hidden || !pickerLocation) picker = null;
  });

  $effect(() => {
    // The table, or a filter that hides the body, takes its "+" away: the
    // choices for that body close with it.
    if (picker !== null && (systemView === 'table' || !isShown(picker)))
      picker = null;
  });

  $effect(() => {
    const panel = pickerPanel;
    if (!panel) return;
    positionPicker();
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(positionPicker);
    observer?.observe(panel);
    const scroll = (event: Event) => {
      // Scrolling the choices does not move their anchor.
      if (event.target instanceof Node && panel.contains(event.target)) return;
      positionPicker();
    };
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', positionPicker);
    window.visualViewport?.addEventListener('resize', positionPicker);
    window.visualViewport?.addEventListener('scroll', positionPicker);
    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', positionPicker);
      window.visualViewport?.removeEventListener('resize', positionPicker);
      window.visualViewport?.removeEventListener('scroll', positionPicker);
    };
  });

  $effect(() => {
    if (!picker || hidden || !pickerPanel) return;
    return registerPopout(pickerPanel, (value) => (pickerLayer = value));
  });
</script>

<svelte:window onkeydown={pickerKeydown} onclick={outsideClick} />

{#snippet siteGroups(sites: PlannerSite[], locationLabel: string)}
  {#each ['orbital', 'surface'] as kind (kind)}
    {@const groupSites = sites.filter((site) => site.slot_kind === kind)}
    {@const groupName = kind === 'orbital' ? 'Orbital' : 'Surface'}
    {#if groupSites.length}
      <div class="plan-site-group" class:surface={kind === 'surface'}>
        <h3 class="site-group-heading">
          <PlanIcon kind={kind === 'orbital' ? 'orbital' : 'surface'} />
          {groupName}
        </h3>
        <ul
          class="plan-sites"
          aria-label={`${groupName} sites ${locationLabel}`}
        >
          {#each groupSites as site (site.site_id)}
            {@const siteIndex = model.sites.indexOf(site)}
            {@const step = steps.get(site.site_id)}
            {@const facility = facilityById.get(site.facility_id)}
            {@const facilityName = facility?.name ?? site.facility_id}
            {@const name = showNames ? site.name : ''}
            {@const nonCurrent = nonCurrentLocation(bodies, site.body_ref)}
            {@const economy = siteEconomy(site, facility)}
            {@const chart = portChart(portEconomies.get(site.site_id), charts)}
            {@const label = [
              `Step ${siteIndex + 1}`,
              ...(siteIndex === 0 ? ['Primary Port'] : []),
              site.status,
              ...(name ? [name] : []),
              facilityName,
              ...(economy ? [economy.label] : []),
              site.slot_kind,
              ...(site.status === 'planned' && step
                ? [resultLabel[step.result]]
                : []),
              ...(nonCurrent
                ? [
                    nonCurrent.name,
                    lifecycleLabel(nonCurrent.lifecycle_state),
                    'location no longer current',
                  ]
                : []),
            ].join(', ')}
            <li class="plan-site-row">
              <button
                type="button"
                class="plan-tile"
                class:blocked={step?.result === 'BLOCKED'}
                class:stale
                title={label}
                aria-label={label}
                aria-pressed={selectedSite === site.site_id}
                data-plan-tile={site.site_id}
                onclick={() => onselectsite(site.site_id)}
              >
                <span class="tile-number"
                  >{#if siteIndex === 0}<span aria-hidden="true"
                      >★
                    </span>{/if}{siteIndex + 1}</span
                ><PlanIcon kind={site.status} />
                {#if economy}<span
                    class="economy-square"
                    aria-hidden="true"
                    title={economy.label}
                    data-economy={economy.name}
                    style:--economy-colour={economyColour(economy.name)}
                  ></span>{/if}
                <span class="tile-label">
                  <strong class="site-name">{name || facilityName}</strong>
                  {#if name}<span class="site-type" title={facilityName}
                      >{facilityName}</span
                    >{/if}
                  {#if nonCurrent}<span
                      class="site-type"
                      title={`${nonCurrent.name} · ${lifecycleLabel(nonCurrent.lifecycle_state)}`}
                      >{nonCurrent.name} · {lifecycleLabel(
                        nonCurrent.lifecycle_state,
                      )}</span
                    >{/if}
                </span>
                {#if facility}<span class="plan-chip">T{facility.tier}</span
                  >{/if}
                {#if site.status === 'planned' && step}<PlanIcon
                    kind={step.result}
                  />{/if}
              </button>
              {#if chart.length}
                <div
                  class="economy-chart"
                  class:stale
                  role="img"
                  aria-label={chartLabel(chart)}
                  data-economy-chart={charts}
                  data-site-id={site.site_id}
                >
                  {#each chart as segment (segment.name)}<span
                      class="chart-segment"
                      title={segment.title}
                      data-economy-name={segment.name}
                      style:width={`${segment.share * 100}%`}
                      style:--economy-colour={economyColour(segment.name)}
                    ></span>{/each}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  {/each}
{/snippet}

<div
  class="plan-pane system-pane"
  role="tabpanel"
  tabindex="-1"
  id="plan-system-layout"
  aria-labelledby="plan-tab-system-layout"
  {hidden}
  inert={hidden}
>
  <div class="pane-heading">
    <h2 id="plan-system-title">System</h2>
    <div class="system-view-controls">
      <div
        class="system-view-switch"
        role="group"
        aria-label="Show the system as"
      >
        {#each [['bodies', 'Bodies'], ['table', 'Table']] as [value, label] (value)}<button
            type="button"
            aria-pressed={systemView === value}
            title={value === 'table'
              ? 'Every build in one table, to change many quickly'
              : 'The bodies, with the builds on each'}
            onclick={() => planSystemView.set(value)}>{label}</button
          >{/each}
      </div>
      {#if systemView === 'bodies'}
        <button
          type="button"
          aria-pressed={showNames}
          onclick={() => (showNames = !showNames)}
          >{showNames ? 'Names and types' : 'Types only'}</button
        >
        <label class="chart-choice"
          >Charts:
          <select
            value={charts}
            title="What the thin bar under a port shows"
            onchange={(event) => planCharts.set(event.currentTarget.value)}
          >
            {#each PLAN_CHART_CHOICES as choice (choice.value)}
              <option value={choice.value}>{choice.label}</option>
            {/each}
          </select></label
        >
        <button
          type="button"
          class="filter-toggle"
          aria-expanded={filterOpen}
          aria-controls={filterOpen ? filterId : undefined}
          title="Show only some bodies, by their features or their builds"
          onclick={() => (filterOpen = !filterOpen)}
          >Filter bodies{#if filterCount}<span class="plan-sr-only">,</span>
            <span class="filter-count">{filterCount} on</span>{/if}</button
        >
      {/if}
    </div>
  </div>
  {#if systemView === 'bodies' && filterOpen}
    <div
      id={filterId}
      class="body-filter"
      role="group"
      aria-label="Filter bodies"
    >
      <label class="filter-hide-empty"
        ><input
          type="checkbox"
          checked={hideEmpty}
          onchange={(event) =>
            planHideEmptyBodies.set(event.currentTarget.checked ? 'yes' : 'no')}
        /> Hide empty bodies</label
      >
      <fieldset class="filter-features">
        <legend>Body features</legend>
        {#each BODY_FEATURES as feature (feature.key)}<label
            ><input
              type="checkbox"
              checked={ticked.includes(feature.key)}
              onchange={(event) =>
                tickFeature(feature.key, event.currentTarget.checked)}
            />
            {feature.label}</label
          >{/each}
      </fieldset>
      <fieldset class="filter-match">
        <legend class="plan-sr-only">The ticked features</legend>
        {#each [['including', 'Including matches'], ['excluding', 'Excluding matches']] as [value, label] (value)}<label
            ><input
              type="radio"
              name={`${filterId}-match`}
              {value}
              checked={match === value}
              onchange={() => (match = value as FeatureMatch)}
            />
            {label}</label
          >{/each}
        <button
          type="button"
          title="Untick every feature"
          disabled={!ticked.length}
          onclick={() => (ticked = [])}>Clear</button
        >
      </fieldset>
      <p class="plan-muted filter-hint">
        {match === 'including'
          ? 'Only the bodies with every ticked feature are shown.'
          : 'Every body with a ticked feature is left out.'}
        While a feature is ticked the list is flat: moons are not set in under their
        planets.
      </p>
    </div>
  {/if}
  <details class="plan-key" hidden={systemView === 'table'}>
    <summary>What the marks mean</summary>
    <dl>
      <div>
        <dt><span aria-hidden="true">◌</span> 0/3</dt>
        <dd>
          Orbital slots: used / total. Choose it to enter the total the game's
          Architect Mode shows; until then the total is ?.
        </dd>
      </div>
      <div>
        <dt><span aria-hidden="true">◍</span> 0/2</dt>
        <dd>
          Surface slots: used / total. "predicted" under it means our guess from
          the body; choose it to enter the game's number instead. – means none:
          the body is not landable.
        </dd>
      </div>
      <div>
        <dt>L</dt>
        <dd>Landable</dd>
      </div>
      <div>
        <dt>A</dt>
        <dd>Has an atmosphere</dd>
      </div>
      <div>
        <dt>V</dt>
        <dd>Volcanism</dd>
      </div>
      <div>
        <dt>T</dt>
        <dd>Terraformable</dd>
      </div>
      <div>
        <dt>
          <span aria-hidden="true">◎</span><span class="plan-sr-only"
            >Ring mark</span
          >
        </dt>
        <dd>Rings</dd>
      </div>
      <div>
        <dt>G2, B1</dt>
        <dd>Geological and biological signals, and how many</dd>
      </div>
      <div>
        <dt>+</dt>
        <dd>Add a build on that body</dd>
      </div>
      <div>
        <dt>
          <span class="key-square" aria-hidden="true"></span><span
            class="plan-sr-only">Colour square</span
          >
        </dt>
        <dd>
          A build's economy: for a port, its strongest economy (Now or After the
          plan, as the Summary shows); for a facility, the economy it gives out.
        </dd>
      </div>
      <div>
        <dt>
          <span class="key-bar" aria-hidden="true"></span><span
            class="plan-sr-only">Bar under a port</span
          >
        </dt>
        <dd>
          Its economies side by side, each as wide as its share; or, with
          Charts: Market links, its strong and weak links for each economy (one
          strong link as wide as eight weak ones). Rest the pointer on a part
          for its figures; Port economies has them all.
        </dd>
      </div>
    </dl>
    <p>
      Rest the pointer on a letter for the body's details. On a belt, the
      letters are the first letters of its type and its reserves.
    </p>
  </details>
  {#if schematic.length}
    <SystemSchematic
      items={schematic}
      selectedRef={schematicSelected}
      {systemName}
    />
  {/if}
  {#if systemView === 'table'}
    <SitesTable
      {model}
      {facilities}
      locations={tree}
      {bodies}
      {systemName}
      {evaluation}
      {stale}
      {selectedSite}
      economy={(site) => siteEconomy(site, facilityById.get(site.facility_id))}
      {onupdate}
      {onremove}
      {onselectsite}
      onshowbodies={() => planSystemView.set('bodies')}
    />
  {:else if filterCount && shownTree.length}<p
      class="plan-muted filter-status"
      data-filter-status
    >
      Showing {shownTree.length} of {tree.length} bodies.
    </p>{/if}
  <ul class="plan-body-tree" hidden={systemView === 'table'}>
    {#each bodyRows as location (location.body_ref)}
      {@const used = countLocationSlots(model, bodies, location.body_ref)}
      {@const slots = locationSlots(model, bodies, location.body_ref)}
      <li
        class="plan-body"
        class:selected={selectedBody === location.body_ref}
        class:child={location.depth > 0}
        style={`--body-depth: ${Math.min(location.depth, 4)}`}
        data-plan-body={location.body_ref}
      >
        <div class="body-heading compact-body-row">
          <span
            class="body-disc"
            class:star={location.body?.body_type?.toLowerCase() === 'star'}
            class:belt={location.kind === 'belt'}
            style={`--disc-size: ${discSize(location.radius_km)}px`}
            aria-hidden="true"
          ></span>
          <button
            type="button"
            class="body-name"
            title={location.name}
            aria-pressed={selectedBody === location.body_ref}
            onclick={() => (onopenbody ?? onselectbody)(location.body_ref)}
            >{shortBodyName(location.name, systemName)}</button
          >
          <div class="body-features">
            {#each features(location) as feature, featureIndex (featureIndex)}<span
                class="body-feature"
                role="img"
                title={feature.label}
                aria-label={feature.label}>{feature.marker}</span
              >{/each}
          </div>
          <div class="body-slots">
            <SlotEditor
              {hidden}
              label={location.name}
              kind="orbital"
              used={used.orbital_slots}
              value={slots?.orbital_slots ?? null}
              onchange={(value) => onslot(location.body_ref, 'orbital', value)}
            />
            {#if location.kind !== 'belt'}<SlotEditor
                {hidden}
                label={location.name}
                kind="surface"
                used={used.surface_slots}
                value={slots?.surface_slots ?? null}
                source={model.slots[location.body_ref]?.surface_slots != null
                  ? 'entered by you'
                  : 'predicted'}
                prediction={surfaceSlotPrediction(location.body)}
                disabled={location.is_landable === false}
                onchange={(value) =>
                  onslot(location.body_ref, 'surface', value)}
              />{/if}
          </div>
          <button
            type="button"
            class="add-build"
            data-add-build={location.body_ref}
            bind:this={plusButtons[location.body_ref]}
            aria-label={`Add a build on ${location.name}`}
            aria-haspopup="dialog"
            aria-expanded={picker === location.body_ref}
            aria-controls={picker === location.body_ref ? pickerId : undefined}
            disabled={model.sites.length >= MAX_SITES}
            onclick={(event) => togglePicker(location, event.currentTarget)}
            >+</button
          >
        </div>
        {@render siteGroups(
          model.sites.filter((site) => site.body_ref === location.body_ref),
          `on ${shortBodyName(location.name, systemName)}`,
        )}
        {#if selectedBody === location.body_ref}
          <button
            type="button"
            class="add-build-here"
            data-add-build={location.body_ref}
            aria-label={`Add a build here, on ${location.name}`}
            aria-haspopup="dialog"
            aria-expanded={picker === location.body_ref}
            aria-controls={picker === location.body_ref ? pickerId : undefined}
            disabled={model.sites.length >= MAX_SITES}
            onclick={(event) =>
              togglePicker(
                location,
                plusButtons[location.body_ref] ?? event.currentTarget,
              )}><span aria-hidden="true">+</span> Add a build here</button
          >
        {/if}
      </li>
    {/each}
  </ul>
  {#if !tree.length}<p>No bodies are recorded for this system.</p>{/if}
  {#if systemView === 'bodies' && tree.length && !shownTree.length}
    <div class="plan-empty filter-empty" data-filter-empty>
      {#if hideEmpty && !tree.some( (location) => builtOn.has(location.body_ref) )}
        <p>
          {model.sites.length
            ? 'None of the bodies has a build on it yet.'
            : 'There are no builds in this system yet.'}
        </p>
        <p class="plan-muted">Untick "Hide empty bodies" to see every body.</p>
      {:else}
        <p>No bodies match these filters.</p>
        <p class="plan-muted">
          {match === 'including'
            ? 'Try "Excluding matches" to see the bodies without these features.'
            : 'Try "Including matches", or untick a feature.'}
        </p>
      {/if}
      <button type="button" onclick={showEveryBody}>Show every body</button>
    </div>
  {/if}
  {#if systemView === 'bodies' && nonCurrentSites.length}<h3 class="plan-muted">
      No longer in the galaxy data
    </h3>
    {@render siteGroups(
      nonCurrentSites,
      'on locations no longer in the galaxy data',
    )}{/if}
  {#if systemView === 'bodies' && unplaced.length}<h3>Unplaced</h3>
    <p class="plan-muted">
      Choose a recorded location in the build's edit row.
    </p>
    {@render siteGroups(unplaced, 'in Unplaced')}{/if}
  {#if model.sites.length >= MAX_SITES}<p role="status">
      300-site limit reached. Remove a site before adding another.
    </p>{/if}
  <p
    class="plan-addition"
    role="status"
    aria-live="polite"
    aria-atomic="true"
    data-plan-addition
  >
    {addition}
  </p>
  {#if pickerLocation && !hidden}
    <div
      bind:this={pickerPanel}
      class="facility-picker-dialog"
      style:z-index={pickerLayer}
      id={pickerId}
      role="dialog"
      aria-modal="false"
      aria-labelledby={`${pickerId}-title`}
      tabindex="-1"
      style:left={`${pickerLeft}px`}
      style:top={`${pickerTop}px`}
      style:max-height={pickerMaxHeight === null
        ? undefined
        : `min(38rem, ${pickerMaxHeight}px)`}
    >
      {#key pickerLocation.body_ref}
        <FacilityPicker
          bind:this={pickerComponent}
          location={pickerLocation}
          {facilities}
          {model}
          {bodies}
          titleId={`${pickerId}-title`}
          onclose={closePicker}
          onadd={async (facility) => {
            const locationName = pickerLocation.name;
            if (onadd(facility, pickerLocation.body_ref) === false) return;
            closePicker();
            addition = '';
            await tick();
            addition = `${facility.name} added to plan on ${locationName}.`;
          }}
        />
      {/key}
    </div>
  {/if}
</div>

<style>
  .facility-picker-dialog {
    position: fixed;
    z-index: 30;
    display: flex;
    flex-direction: column;
    width: min(34rem, calc(100% - 1rem));
    max-height: min(38rem, calc(100dvh - 1rem));
    overflow: hidden;
    border: 1px solid var(--neon);
    border-radius: var(--radius);
    background: var(--panel);
    box-shadow: var(--shadow-panel);
  }
  .system-view-controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.4rem 0.75rem;
  }
  .chart-choice {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    color: var(--text-muted);
    font-size: 0.8rem;
    white-space: nowrap;
  }
  :global(.plan-workspace) .chart-choice select {
    padding: 0.2rem 0.4rem;
    font-size: 0.8rem;
  }
  /* Bodies or Table: two halves of one switch. */
  .system-view-switch {
    display: inline-flex;
  }
  :global(.plan-workspace) .system-view-switch button {
    padding: 0.25rem 0.6rem;
    font-size: 0.8rem;
  }
  :global(.plan-workspace) .system-view-switch button:first-child {
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
  }
  :global(.plan-workspace) .system-view-switch button:last-child {
    margin-left: -1px;
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
  }
  :global(.plan-workspace) .filter-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.25rem 0.6rem;
    font-size: 0.8rem;
  }
  :global(.plan-workspace) .filter-toggle[aria-expanded='true'] {
    border-color: var(--neon);
  }
  .filter-count {
    padding: 0 0.35rem;
    border-radius: var(--radius-pill);
    background: var(--neon-soft);
    color: var(--neon-hi);
    font-size: 0.7rem;
  }
  .body-filter {
    display: grid;
    gap: 0.45rem;
    margin: 0.4rem 0 0.6rem;
    padding: 0.5rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--panel-sunken);
    font-size: 0.8rem;
  }
  .body-filter fieldset {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.9rem;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .body-filter legend {
    margin-bottom: 0.2rem;
    padding: 0;
    color: var(--text-muted);
    font-size: 0.72rem;
    font-weight: 650;
  }
  .body-filter label {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    white-space: nowrap;
  }
  .body-filter input {
    accent-color: var(--neon);
  }
  .body-filter .filter-match {
    padding-top: 0.4rem;
    border-top: 1px solid var(--line);
  }
  :global(.plan-workspace) .filter-match button {
    margin-left: auto;
    padding: 0.2rem 0.6rem;
  }
  .filter-hint,
  .filter-status {
    margin: 0;
    font-size: 0.75rem;
  }
  .filter-status {
    margin-top: 0.35rem;
  }
  .filter-empty {
    display: grid;
    justify-items: start;
    gap: 0.3rem;
    margin: 0.6rem 0;
  }
  .filter-empty p {
    margin: 0;
  }
  /* A build's economy, as on Raven Colonial: a small square in its colour. */
  .economy-square,
  .key-square {
    display: inline-block;
    flex: 0 0 10px;
    width: 10px;
    height: 10px;
    border: 1px solid var(--bg-void);
    border-radius: 2px;
    background: var(--economy-colour, var(--text-muted));
  }
  /* Under a port: its economies (or links) side by side, in their colours. */
  .economy-chart {
    display: flex;
    width: calc(100% - 0.6rem);
    max-width: 240px;
    height: 12px;
    margin: 0 0.3rem 3px;
    overflow: hidden;
    border-radius: 2px;
    background: var(--panel-sunken);
  }
  .chart-segment {
    flex: 0 0 auto;
    min-width: 2px;
    height: 100%;
    background: var(--economy-colour);
    box-shadow: inset -1px 0 var(--bg-void);
  }
  .key-bar {
    display: inline-block;
    width: 2.5rem;
    height: 8px;
    border-radius: 2px;
    background: linear-gradient(
      90deg,
      var(--text) 0 55%,
      var(--text-muted) 55% 85%,
      var(--text-dim) 85%
    );
  }
  .plan-addition {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .plan-body-tree {
    margin: 0.5rem 0 0;
  }
  .plan-body {
    position: relative;
    margin: 2px 0 2px calc(var(--body-depth) * 0.45rem);
    padding: 0 0 0 0.3rem;
    border-left: 1px solid transparent;
  }
  .plan-body.child {
    border-left-color: var(--line);
  }
  .plan-body.child::before {
    content: '';
    position: absolute;
    width: 0.3rem;
    border-top: 1px solid var(--line);
    top: 16px;
    left: 0;
  }
  .plan-body.selected {
    background: color-mix(in srgb, var(--neon) 4%, var(--panel));
    border-left-color: var(--neon);
    border-radius: var(--radius-sm);
  }
  .compact-body-row {
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 0.25rem;
    min-width: 0;
    min-height: 32px;
  }
  .body-disc {
    display: inline-block;
    width: var(--disc-size);
    height: var(--disc-size);
    flex: 0 0 var(--disc-size);
    border-radius: var(--radius-pill);
    background: radial-gradient(
      circle at 30% 25%,
      var(--neon),
      var(--line-strong) 65%,
      var(--panel-sunken)
    );
    border: 1px solid var(--neon);
  }
  .body-disc.star {
    background: radial-gradient(
      circle at 35% 30%,
      var(--warn),
      var(--accent-hi) 50%,
      var(--accent)
    );
    border-color: var(--accent-hi);
  }
  .body-disc.belt {
    background: repeating-radial-gradient(
      ellipse,
      var(--line) 0 2px,
      var(--text-muted) 3px 4px,
      transparent 5px 6px
    );
    transform: rotate(-25deg) scaleY(0.65);
    border: 2px dotted var(--text-muted);
  }
  :global(.plan-workspace) .body-name {
    min-width: 0;
    flex: 1;
    padding: 0.2rem 0;
    border: 0;
    background: transparent;
    text-align: left;
    font-size: 0.75rem;
    font-weight: 650;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .body-features,
  .body-slots {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    flex-wrap: nowrap;
    gap: 0.2rem;
  }
  .body-feature {
    color: var(--text-muted);
    font-size: 0.65rem;
    line-height: 1;
    white-space: nowrap;
  }
  :global(.plan-workspace) .add-build {
    flex: 0 0 24px;
    width: 24px;
    height: 24px;
    padding: 0;
    font-size: 1rem;
    line-height: 1;
  }
  /* Under the selected body's builds: the same choices as the "+" in its row,
     in words, so a first-time visitor does not have to guess what "+" does. */
  :global(.plan-workspace) .add-build-here {
    display: flex;
    width: calc(100% - 0.3rem);
    margin: 0.3rem 0 0.35rem 0.3rem;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    padding: 0.3rem 0.6rem;
    border: 1px dashed var(--neon);
    background: transparent;
    font-size: 0.78rem;
    font-weight: 650;
  }
  :global(.plan-workspace) .add-build-here:hover:not(:disabled),
  :global(.plan-workspace) .add-build-here[aria-expanded='true'] {
    background: var(--neon-soft);
  }
  @media (max-width: 600px) {
    .plan-body {
      margin-left: calc(var(--body-depth) * 0.3rem);
    }
    .compact-body-row {
      gap: 0.2rem;
    }
    .body-features {
      gap: 0.12rem;
    }
    .body-feature {
      font-size: 0.6rem;
    }
  }
</style>
