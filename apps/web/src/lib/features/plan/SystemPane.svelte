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
  import { STATUS_LABELS } from './site-card';
  import { bodyLook } from './body-colours';
  import { facilityName as nameOf } from './facility-names';
  import { withLayout } from './layouts';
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
    keyOpen = false,
    onkey,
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
    /** The Summary's Built so far / Whole plan built: the economies follow it. */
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
    onadd: (
      facility: PlanFacilityV1,
      ref: string,
      layout?: string,
    ) => boolean | void;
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
    /** Whether the key to the marks is open: a side panel of the page. */
    keyOpen?: boolean;
    /** Opens the key to the marks, or shuts it. */
    onkey?: () => void;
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
  let controlsBox = $state<HTMLDivElement>();
  $effect(() => {
    // The height of the controls that stay under the command bar: what is
    // brought into view (by a press, the keyboard or a skip link) stops below
    // them, not under them.
    const box = controlsBox;
    const root = document.documentElement;
    if (!box || hidden || typeof ResizeObserver === 'undefined') return;
    const measure = () =>
      root.style.setProperty(
        '--plan-system-controls-height',
        `${box.offsetHeight}px`,
      );
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    measure();
    return () => {
      observer.disconnect();
      root.style.removeProperty('--plan-system-controls-height');
    };
  });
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
  /** A body chosen in the drawing: the same as pressing its name in the
   * list (its card opens), and its row is brought into view. */
  async function openFromDrawing(ref: string): Promise<void> {
    showBody(ref);
    (onopenbody ?? onselectbody)(ref);
    await tick();
    [...document.querySelectorAll<HTMLElement>('[data-plan-body]')]
      .find((row) => row.dataset.planBody === ref)
      ?.scrollIntoView?.({ block: 'nearest' });
  }
  const pickerLocation = $derived(
    tree.find((location) => location.body_ref === picker),
  );
  const schematic = $derived(buildSchematic(tree, model.sites, facilities));
  const schematicSelected = $derived(
    selectedBody ? drawnRefResolver(tree)(selectedBody) : null,
  );
  /** Each body's colour and type in words, for its circle here and in the
   * drawing. */
  const looks = $derived(
    new Map(tree.map((location) => [location.body_ref, bodyLook(location)])),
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
  const viewWords = $derived(
    view === 'now' ? 'built so far' : 'with the whole plan built',
  );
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
  type Feature = { marker: string; label: string; icon?: 'landable' };
  function features(location: PlannerLocation): Feature[] {
    if (location.belt)
      return [location.belt.ring_type, location.belt.reserve]
        .filter((item): item is string => !!item)
        .map((label) => ({ marker: label[0], label }));
    const body = location.body!;
    return [
      // A drawn mark, not an "L": the picker's "L" is the large pad.
      body.is_landable === true
        ? { marker: '', label: 'Landable', icon: 'landable' as const }
        : null,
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
    ].filter((item): item is Feature => !!item);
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
          .getElementById('plan-system-layout')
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

  /** Whether a click landed on the "+" that opens the choices for a body. It
   * opens and closes the choices itself, so it is not "outside". (The body
   * card's "Add a build here" presses that same "+".) */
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

<!-- Hears the keys before the page under it does (a card, a side panel). -->
<svelte:window onkeydowncapture={pickerKeydown} onclick={outsideClick} />

<!-- A body's builds, in Raven Colonial's box: the orbital builds, then the
     surface builds on a shaded part. Each line has the ring or globe mark, so
     neither part needs a heading. -->
{#snippet siteGroups(sites: PlannerSite[], locationLabel: string)}
  {#each ['orbital', 'surface'] as kind (kind)}
    {@const groupSites = sites.filter((site) => site.slot_kind === kind)}
    {@const groupName = kind === 'orbital' ? 'Orbital' : 'Surface'}
    {#if groupSites.length}
      <div
        class="plan-site-group"
        class:surface={kind === 'surface'}
        data-site-group={kind}
      >
        <ul
          class="plan-sites"
          aria-label={`${groupName} sites ${locationLabel}`}
        >
          {#each groupSites as site (site.site_id)}
            {@const siteIndex = model.sites.indexOf(site)}
            {@const step = steps.get(site.site_id)}
            {@const facility = facilityById.get(site.facility_id)}
            {@const facilityName = facility
              ? nameOf(facility, facilities)
              : site.facility_id}
            {@const facilityInFull = withLayout(facilityName, site.layout)}
            {@const name = showNames ? site.name : ''}
            {@const nonCurrent = nonCurrentLocation(bodies, site.body_ref)}
            {@const economy = siteEconomy(site, facility)}
            {@const chart = portChart(portEconomies.get(site.site_id), charts)}
            {@const label = [
              `Step ${siteIndex + 1}`,
              ...(siteIndex === 0 ? ['Primary Port'] : []),
              STATUS_LABELS[site.status],
              ...(name ? [name] : []),
              facilityInFull,
              ...(economy ? [economy.label] : []),
              site.slot_kind === 'surface' ? 'Surface' : 'Orbital',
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
            <!-- The site's layout is in the tile's title (facilityInFull),
                 not its text, to keep tiles short. -->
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
                data-status={site.status}
                onclick={() => onselectsite(site.site_id)}
              >
                <span class="tile-number"
                  >{#if siteIndex === 0}<span aria-hidden="true"
                      >★
                    </span>{/if}{siteIndex + 1}</span
                ><span class="tile-kind"
                  ><PlanIcon
                    kind={site.slot_kind === 'surface' ? 'surface' : 'orbital'}
                  /></span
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
                  {#if name}<span class="site-type" title={facilityInFull}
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
                {#if facility}<span class="tile-tier">Tier {facility.tier}</span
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
  role="region"
  tabindex="-1"
  id="plan-system-layout"
  aria-label="System layout"
  {hidden}
  inert={hidden}
>
  <!-- The Bodies / Table switch, Charts and Filter bodies (and the filter's
       choices, while open) stay under the command bar while the bodies
       scroll, as Raven Colonial's do: no scrolling back up to change them. -->
  <div class="system-controls" data-system-controls bind:this={controlsBox}>
    <!-- The Bodies / Table switch comes straight after the heading, so it is
       in the same place in both views; what only the bodies have follows it. -->
    <div class="pane-heading system-heading">
      <h2 id="plan-system-title">System</h2>
      <div
        class="system-view-switch"
        role="group"
        aria-label="Show the system as"
        data-system-view-switch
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
        <div class="system-view-controls">
          <label class="names-choice"
            ><input
              type="checkbox"
              checked={showNames}
              onchange={(event) => (showNames = event.currentTarget.checked)}
            /> Show names</label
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
        </div>
      {/if}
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
              planHideEmptyBodies.set(
                event.currentTarget.checked ? 'yes' : 'no',
              )}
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
  </div>
  {#if systemView === 'bodies' && onkey}<button
      type="button"
      id="plan-tool-key"
      class="key-button"
      aria-expanded={keyOpen}
      aria-controls="plan-panel-key"
      onclick={onkey}>What the marks mean</button
    >{/if}
  {#if schematic.length && systemView === 'bodies'}
    <SystemSchematic
      items={schematic}
      selectedRef={schematicSelected}
      looks={(ref) => looks.get(ref) ?? null}
      {systemName}
      onselect={openFromDrawing}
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
      {@const here = model.sites.filter(
        (site) => site.body_ref === location.body_ref,
      )}
      {@const short = shortBodyName(location.name, systemName)}
      {@const look = looks.get(location.body_ref) ?? bodyLook(location)}
      <li
        class="plan-body"
        class:selected={selectedBody === location.body_ref}
        class:child={location.depth > 0}
        style={`--body-depth: ${Math.min(location.depth, 4)}`}
        data-plan-body={location.body_ref}
      >
        <!-- As on Raven Colonial: the body on one short line, and its builds
             in a box beside it (under it on a phone). The "+" and the slot
             counts sit on the box's edge, in the same place on every body. -->
        <div class="body-line" class:has-sites={here.length > 0}>
          <div class="body-heading compact-body-row">
            <!-- Coloured by the body's type, which its title says in words. -->
            <span
              class="body-disc"
              class:star={look.star}
              class:dark={look.dark}
              class:belt={look.belt}
              class:unknown={!look.belt && !look.colour}
              style:--disc-size={`${discSize(location.radius_km)}px`}
              style:--body-colour={look.colour}
              role="img"
              aria-label={look.words}
              title={look.words}
              data-body-kind={look.kind ?? (look.belt ? 'belt' : 'unknown')}
              data-body-class={look.bodyClass}
            ></span>
            <button
              type="button"
              class="body-name"
              title={location.name}
              aria-pressed={selectedBody === location.body_ref}
              onclick={() => (onopenbody ?? onselectbody)(location.body_ref)}
              >{short}</button
            >
            <div class="body-features">
              {#each features(location) as feature, featureIndex (featureIndex)}<span
                  class="body-feature"
                  role="img"
                  title={feature.label}
                  aria-label={feature.label}
                  >{#if feature.icon}<PlanIcon
                      kind={feature.icon}
                    />{:else}{feature.marker}{/if}</span
                >{/each}
            </div>
          </div>
          <div class="body-controls" data-body-controls>
            <button
              type="button"
              class="add-build"
              data-add-build={location.body_ref}
              aria-label={`Add a build on ${location.name}`}
              title="Add a build here"
              aria-haspopup="dialog"
              aria-expanded={picker === location.body_ref}
              aria-controls={picker === location.body_ref
                ? pickerId
                : undefined}
              disabled={model.sites.length >= MAX_SITES}
              onclick={(event) => togglePicker(location, event.currentTarget)}
              >+</button
            >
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
          {#if here.length}
            <div class="site-box" data-site-box>
              {@render siteGroups(here, `on ${short}`)}
            </div>
          {/if}
        </div>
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
    <div class="site-box loose" data-site-box>
      {@render siteGroups(
        nonCurrentSites,
        'on locations no longer in the galaxy data',
      )}
    </div>{/if}
  {#if systemView === 'bodies' && unplaced.length}<h3>Unplaced</h3>
    <p class="plan-muted">Open a build's card and choose the body it is on.</p>
    <div class="site-box loose" data-site-box>
      {@render siteGroups(unplaced, 'in Unplaced')}
    </div>{/if}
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
          onadd={async (facility, layout) => {
            const locationName = pickerLocation.name;
            if (onadd(facility, pickerLocation.body_ref, layout) === false)
              return;
            closePicker();
            addition = '';
            await tick();
            addition = `${withLayout(nameOf(facility, facilities), layout)} added to plan on ${locationName}.`;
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
  /* Under the command bar while the page scrolls, across the whole pane,
     on the pane's own colour so nothing shows through. Under the pop-outs
     and the command bar's More menu. */
  .system-controls {
    position: sticky;
    z-index: 6;
    top: var(--plan-bar-height, 3.25rem);
    margin: -0.65rem -0.65rem 0;
    padding: 0.65rem 0.65rem 0.4rem;
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    background: var(--panel);
  }
  /* What is brought into view stops below the bar and these controls. */
  :global(:root:has(#plan-system-layout:not([hidden]) [data-system-controls])) {
    scroll-padding-top: calc(
      var(--plan-bar-height, 3.25rem) +
        var(--plan-system-controls-height, 2.5rem) + 0.5rem
    );
  }
  /* The way to the key: words that open a side panel, quieter than the
     controls above it. */
  :global(.plan-workspace) .key-button {
    display: block;
    min-height: 24px;
    margin: 0.1rem 0 0.4rem;
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font-size: 0.85rem;
    text-decoration: underline dotted;
    text-underline-offset: 0.2em;
  }
  /* The heading, then the switch, then the rest, from the left: nothing
     before the switch changes between the views, so it stays put. On one
     line where there is room (from about 700 px); where there is not (a
     phone, a small tablet), what does not fit goes onto the next line, so
     each control is on the screen. (They used to scroll sideways in a row of
     their own, where a member would not find Charts or Filter bodies.) The
     controls after the switch take their places in the heading's line
     themselves, so on a phone Show names stays beside the switch and only
     Charts and Filter bodies take a second line. */
  .system-heading {
    flex-wrap: wrap;
    justify-content: flex-start;
    gap: 0.4rem 0.75rem;
  }
  .system-heading > h2,
  .system-view-switch {
    flex-shrink: 0;
  }
  .system-view-controls {
    display: contents;
  }
  .names-choice,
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
  :global(.plan-workspace) .names-choice input {
    margin: 0;
    padding: 0;
    accent-color: var(--neon);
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
    /* Holds the words kept for screen readers ("Filter bodies, 1 on"):
       placed out of the flow, they are placed from the nearest box that is
       itself placed. Without this that was a box far outside the row, which
       let the hidden comma widen the page on a phone once a filter was on. */
    position: relative;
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
  .economy-square {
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
    container: body-tree / inline-size;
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
  /* On a phone: the body's name, letters, "+" and slots on one line, and its
     box of builds under them. */
  .body-line {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 2px 0.4rem;
    min-width: 0;
  }
  .compact-body-row {
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 0.25rem;
    min-width: 0;
    min-height: 32px;
  }
  .body-heading {
    flex: 1 1 8rem;
  }
  .body-controls {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 0.25rem;
    min-height: 32px;
  }
  .site-box {
    flex: 1 1 100%;
    min-width: 0;
    margin: 0 0 3px 0.9rem;
    padding: 1px;
    border: 1px dashed var(--line-strong);
    border-radius: var(--radius-sm);
  }
  .site-box.loose {
    margin-left: 0;
  }
  .site-box .plan-site-group {
    margin: 0;
    padding: 1px 0.1rem;
  }
  /* Wide enough: the box beside the body, as on Raven Colonial, no wider
     than its builds need. The names, and the "+" and slots, take the same
     width on every line (less a moon's indent), so they and the boxes line
     up down the list. */
  @container body-tree (min-width: 36rem) {
    .body-line {
      flex-wrap: nowrap;
    }
    .body-heading {
      flex: 0 0 calc(11rem - var(--body-depth) * 0.45rem);
    }
    .body-controls {
      flex: 0 0 9rem;
      align-items: flex-start;
      padding-top: 4px;
    }
    .site-box {
      flex: 0 1 auto;
      min-width: 12rem;
      max-width: 40rem;
      margin: 2px 0;
    }
  }
  /* Each body in the colour of its type (body-colours.ts), lit from the
     top left. Its edge is the colour itself, which stands out from the
     panel. */
  .body-disc {
    display: inline-block;
    width: var(--disc-size);
    height: var(--disc-size);
    flex: 0 0 var(--disc-size);
    border-radius: var(--radius-pill);
    background: radial-gradient(
      circle at 30% 25%,
      color-mix(in srgb, var(--body-colour, var(--neon)) 55%, var(--text)),
      var(--body-colour, var(--neon)) 55%,
      color-mix(in srgb, var(--body-colour, var(--neon)) 60%, var(--bg-void))
    );
    border: 1px solid var(--body-colour, var(--neon));
  }
  /* A star glows. */
  .body-disc.star {
    background: radial-gradient(
      circle at 35% 30%,
      var(--text),
      var(--body-colour) 45%,
      color-mix(in srgb, var(--body-colour) 75%, var(--bg-void))
    );
    box-shadow: 0 0 6px color-mix(in srgb, var(--body-colour) 60%, transparent);
  }
  /* A black hole: dark, with a bright edge. */
  .body-disc.dark {
    background: radial-gradient(
      circle,
      var(--bg-void) 55%,
      color-mix(in srgb, var(--body-colour) 70%, var(--bg-void))
    );
  }
  /* A body whose kind is not known: an outline, not a colour. */
  .body-disc.unknown {
    background: var(--panel-raised);
    border: 1px dashed var(--text-muted);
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
    flex: 0 1 auto;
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
  .body-features {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    flex-wrap: nowrap;
    gap: 0.2rem;
  }
  .body-feature {
    display: inline-flex;
    color: var(--text-muted);
    font-size: 0.65rem;
    line-height: 1;
    white-space: nowrap;
  }
  /* Quiet, like the slot counts beside it: orange is for the page's main
     actions, not for a "+" on every body. */
  :global(.plan-workspace) .add-build {
    flex: 0 0 24px;
    width: 24px;
    height: 24px;
    padding: 0;
    border-color: var(--line-strong);
    background: var(--panel-raised);
    color: var(--neon-hi);
    font-size: 1rem;
    font-weight: 650;
    line-height: 1;
  }
  :global(.plan-workspace)
    .add-build:not(:disabled):not([aria-disabled='true']):is(
      :hover,
      :focus-visible,
      [aria-expanded='true']
    ) {
    border-color: var(--neon);
    background: var(--neon-soft);
    box-shadow: none;
  }
  .tile-kind {
    display: inline-flex;
    flex-shrink: 0;
    color: var(--text-muted);
  }
  .tile-tier {
    flex-shrink: 0;
    color: var(--text-muted);
    white-space: nowrap;
  }
  /* How far along a build is, from its name at a glance, as on Raven
     Colonial: planned in italics in a quiet colour, being built in a warm
     yellow, finished as it is, demolished dimmed and struck out. The mark
     before the name still says it too. Each colour is a page colour that
     stays readable on every tile's background. */
  .plan-tile[data-status='planned'] .site-name {
    color: var(--text-muted);
    font-style: italic;
  }
  .plan-tile[data-status='building'] .site-name {
    color: var(--warn);
  }
  .plan-tile[data-status='demolished'] .site-name {
    color: var(--text-muted);
    text-decoration: line-through;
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
