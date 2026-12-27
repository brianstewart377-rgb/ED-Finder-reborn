<script lang="ts">
  import { tick } from 'svelte';
  import { Columns3, Rows3 } from '@lucide/svelte';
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
    bodyWords,
    buildBodyTree,
    flattenBodyTree,
    nonCurrentLocation,
    placeName,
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
  import { bodyLook } from './body-colours';
  import { facilityShortName as nameOf } from './facility-names';
  import { withLayout } from './layouts';
  import BuildTile from './BuildTile.svelte';
  import { drawnSize, families, type BodyRow } from './families';
  import Planet from './Planet.svelte';
  import SystemLine from './SystemLine.svelte';
  import {
    buildEconomy,
    economyColour,
    isPlanChartChoice,
    PLAN_CHART_CHOICES,
    portChart,
    type ChartSegment,
  } from './economy-presentation';
  import {
    planCharts,
    planHideEmptyBodies,
    planSystemView,
    planTiling,
  } from '$lib/persistence/stores';
  import PlanIcon from './PlanIcon.svelte';
  import SlotEditor from './SlotEditor.svelte';
  import { keptFree, type KeptFree } from './kept-free';
  import FacilityPicker from './FacilityPicker.svelte';
  import SitesTable from './SitesTable.svelte';
  import SystemSchematic, { type DrawnBuild } from './SystemSchematic.svelte';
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
    shares,
    onslot,
    onkeep,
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
    /** How far along each real site is, from 0 to 1, by its step. */
    shares?: ReadonlyMap<string, number>;
    onslot: (
      ref: string,
      kind: 'orbital' | 'surface',
      value: number | null,
    ) => void;
    /** How many of a body's free slots to leave empty. */
    onkeep?: (ref: string, change: Partial<KeptFree>) => void;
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
  // Bodies (a card for each planet), Line (planets on a line) or Table, and
  // whether empty bodies are hidden: this browser's own choices, kept like
  // Charts. The feature ticks are not kept.
  planSystemView.hydrate();
  planHideEmptyBodies.hydrate();
  planTiling.hydrate();
  const VIEWS = [
    ['bodies', 'Bodies', 'A card for each planet, with its moons and builds'],
    [
      'line',
      'Line',
      'The planets on a line, with the builds over and under each',
    ],
    ['table', 'Table', 'Every build in one table, to change many quickly'],
  ] as const;
  const systemView = $derived(
    VIEWS.find(([value]) => value === $planSystemView.value)?.[0] ?? 'bodies',
  );
  /** How the bodies are laid out. Where there is no room for a band's builds
   * beside its name, on a phone, the two are the same and there is no choice. */
  const TILINGS = [
    ['rows', 'Rows', 'A band across the page for each planet', Rows3],
    [
      'columns',
      'Columns',
      'A card for each planet, read down each column',
      Columns3,
    ],
  ] as const;
  const tiling = $derived($planTiling.value === 'rows' ? 'rows' : 'columns');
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
  /** The bodies drawn, each planet with its moons: none while the table is
   * shown. */
  const shownFamilies = $derived(
    systemView === 'table' ? [] : families(shownTree),
  );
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
   * Shows a body, for the Summary when it points at one: the
   * bodies come back in place of the table, and a filter that hides the body
   * is lifted (as Raven Colonial's body pills do). Line has every body too.
   */
  export function showBody(ref: string): void {
    if (systemView === 'table') planSystemView.set('bodies');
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
  /** That body in words: "body 2", "the star". */
  const pickerWhere = $derived(
    pickerLocation
      ? (bodyWords(pickerLocation.body_ref, tree, systemName) ??
          pickerLocation.name)
      : '',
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
  /** The economy a build is drawn in, in the view the Summary shows. */
  const siteEconomy = (
    site: PlannerSite,
    facility: PlanFacilityV1 | undefined,
  ) => buildEconomy(facility, portEconomies.get(site.site_id)?.economies ?? []);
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
  type Feature = { marker: string; label: string; icon?: 'landable' | 'rings' };
  function features(location: PlannerLocation): Feature[] {
    if (location.belt)
      return [location.belt.ring_type, location.belt.reserve]
        .filter((item): item is string => !!item)
        .map((label) => ({ marker: label[0], label }));
    const body = location.body!;
    return [
      // Drawn marks: an "L" is the picker's large pad, and a ring from a
      // font is an "i" in some browsers.
      body.is_landable === true
        ? { marker: '', label: 'Landable', icon: 'landable' as const }
        : null,
      body.has_rings
        ? { marker: '', label: 'Rings', icon: 'rings' as const }
        : null,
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
  const shortName = (location: PlannerLocation): string =>
    placeName(location, systemName);
  const lookAt = (location: PlannerLocation) =>
    looks.get(location.body_ref) ?? bodyLook(location);
  /** The builds on each body of the drawing, those on its moons with them. */
  const drawnBuilds = $derived.by(() => {
    const drawnRef = drawnRefResolver(tree);
    const found: Record<string, DrawnBuild[]> = {};
    for (const site of model.sites) {
      const ref = site.body_ref === null ? null : drawnRef(site.body_ref);
      if (ref === null) continue;
      (found[ref] ??= []).push({
        id: site.site_id,
        colour: economyColour(
          siteEconomy(site, facilityById.get(site.facility_id))?.name ?? '',
        ),
        status: site.status,
        blocked:
          site.status === 'planned' &&
          steps.get(site.site_id)?.result === 'BLOCKED',
      });
    }
    return found;
  });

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

<!-- A body's builds: the ones in orbit, then the ones on its ground. Each has
     the ring or globe mark, so neither part needs a heading. -->
{#snippet siteGroups(sites: PlannerSite[], locationLabel: string)}
  {#each ['orbital', 'surface'] as kind (kind)}
    {@const groupSites = sites.filter((site) => site.slot_kind === kind)}
    {#if groupSites.length}
      <ul
        class="plan-sites"
        data-site-group={kind}
        aria-label={`${kind === 'orbital' ? 'Orbital' : 'Surface'} sites ${locationLabel}`}
      >
        {#each groupSites as site (site.site_id)}
          {@const facility = facilityById.get(site.facility_id)}
          {@const nonCurrent = nonCurrentLocation(bodies, site.body_ref)}
          {@const chart = portChart(portEconomies.get(site.site_id), charts)}
          <BuildTile
            {site}
            index={model.sites.indexOf(site)}
            {facility}
            facilityName={facility
              ? nameOf(facility, facilities)
              : site.facility_id}
            showName={showNames}
            step={steps.get(site.site_id)}
            economy={siteEconomy(site, facility)}
            elsewhere={nonCurrent && {
              name: nonCurrent.name,
              state: lifecycleLabel(nonCurrent.lifecycle_state),
            }}
            selected={selectedSite === site.site_id}
            share={shares?.get(site.site_id) ?? null}
            {stale}
            {chart}
            chartKind={charts}
            chartLabel={chart.length ? chartLabel(chart) : ''}
            onselect={onselectsite}
          />
        {/each}
      </ul>
    {/if}
  {/each}
{/snippet}

<!-- What a body is, in small marks. -->
{#snippet bodyFeatures(location: PlannerLocation)}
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
{/snippet}

<!-- Its slots, and the "+" that adds a build: in the same place on every body. -->
{#snippet bodyControls(location: PlannerLocation)}
  {@const used = countLocationSlots(model, bodies, location.body_ref)}
  {@const slots = locationSlots(model, bodies, location.body_ref)}
  {@const keep = keptFree(model, bodies, location.body_ref)}
  <div class="body-controls" data-body-controls>
    <div class="body-slots">
      <SlotEditor
        {hidden}
        label={location.name}
        kind="orbital"
        used={used.orbital_slots}
        value={slots?.orbital_slots ?? null}
        onchange={(value) => onslot(location.body_ref, 'orbital', value)}
        keep={keep.orbital}
        onkeep={onkeep &&
          ((count) => onkeep(location.body_ref, { orbital: count }))}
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
          onchange={(value) => onslot(location.body_ref, 'surface', value)}
          keep={keep.surface}
          onkeep={onkeep &&
            ((count) => onkeep(location.body_ref, { surface: count }))}
        />{/if}
    </div>
    <button
      type="button"
      class="add-build"
      data-add-build={location.body_ref}
      aria-label={`Add a build on ${location.name}`}
      title="Add a build here"
      aria-haspopup="dialog"
      aria-expanded={picker === location.body_ref}
      aria-controls={picker === location.body_ref ? pickerId : undefined}
      disabled={model.sites.length >= MAX_SITES}
      onclick={(event) => togglePicker(location, event.currentTarget)}>+</button
    >
  </div>
{/snippet}

<!-- One body in its card: a line with its circle, name, marks, slots and "+",
     and under it a well with its builds. -->
{#snippet bodyLine(location: BodyRow, size: number)}
  {@const here = model.sites.filter(
    (site) => site.body_ref === location.body_ref,
  )}
  <div class="body-line" class:has-sites={here.length > 0}>
    <div class="body-head">
      <div class="compact-body-row">
        <Planet
          look={lookAt(location)}
          {size}
          ringed={location.has_rings}
          class="body-disc"
        />
        <button
          type="button"
          class="body-name"
          title={location.name}
          aria-pressed={selectedBody === location.body_ref}
          onclick={() => (onopenbody ?? onselectbody)(location.body_ref)}
          >{shortName(location)}</button
        >
        {@render bodyFeatures(location)}
      </div>
      {@render bodyControls(location)}
    </div>
    {#if here.length}
      <div class="site-box" data-site-box>
        {@render siteGroups(here, `on ${shortName(location)}`)}
      </div>
    {/if}
  </div>
{/snippet}

<div
  class="system-pane"
  role="region"
  tabindex="-1"
  id="plan-system-layout"
  aria-label="System layout"
  {hidden}
  inert={hidden}
>
  <!-- The Bodies / Line / Table switch, Charts and Filter bodies (and the filter's
       choices, while open) stay under the command bar while the bodies
       scroll, as Raven Colonial's do: no scrolling back up to change them. -->
  <div class="system-controls" data-system-controls bind:this={controlsBox}>
    <!-- The switch comes straight after the heading, so it is in the same place
         in every view; what only the bodies have follows it. -->
    <div class="pane-heading system-heading">
      <h2 id="plan-system-title" class="first-to-go">System</h2>
      <div
        class="system-view-switch kit-switch-row"
        role="group"
        aria-label="Show the system as"
        data-system-view-switch
      >
        {#each VIEWS as [value, label, title] (value)}<button
            type="button"
            aria-pressed={systemView === value}
            {title}
            onclick={() => planSystemView.set(value)}>{label}</button
          >{/each}
      </div>
      {#if systemView !== 'table'}
        <div class="system-view-controls">
          {#if systemView === 'bodies'}<div
              class="system-view-switch tiling-switch kit-switch-row"
              role="group"
              aria-label="Lay the bodies out in"
              data-tiling-switch
            >
              {#each TILINGS as [value, label, title, Icon] (value)}<button
                  type="button"
                  aria-pressed={tiling === value}
                  aria-label={label}
                  {title}
                  onclick={() => planTiling.set(value)}
                  ><Icon size={15} aria-hidden="true" /><span
                    class="tiling-word">{label}</span
                  ></button
                >{/each}
            </div>{/if}
          <label class="names-choice"
            ><input
              type="checkbox"
              checked={showNames}
              onchange={(event) => (showNames = event.currentTarget.checked)}
            /> Show names</label
          >
          <label class="chart-choice"
            ><span class="first-to-go">Charts:</span>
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
          {#if onkey}<button
              type="button"
              id="plan-tool-key"
              class="key-button"
              aria-expanded={keyOpen}
              aria-controls="plan-panel-key"
              onclick={onkey}>What the marks mean</button
            >{/if}
        </div>
      {/if}
    </div>
    {#if systemView !== 'table' && filterOpen}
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
  {#if schematic.length && systemView === 'bodies'}
    <SystemSchematic
      items={schematic}
      selectedRef={schematicSelected}
      looks={(ref) => looks.get(ref) ?? null}
      builds={(ref) => drawnBuilds[ref] ?? []}
      {systemName}
      onselect={openFromDrawing}
    />
  {/if}
  {#if systemView === 'table'}
    <div class="table-frame">
      <SitesTable
        {model}
        {facilities}
        locations={tree}
        {bodies}
        {systemName}
        {evaluation}
        {stale}
        {selectedSite}
        economy={(site) =>
          siteEconomy(site, facilityById.get(site.facility_id))}
        {onupdate}
        {onremove}
        {onselectsite}
        onshowbodies={() => planSystemView.set('bodies')}
      />
    </div>
  {:else if filterCount && shownTree.length}<p
      class="plan-muted filter-status"
      data-filter-status
    >
      Showing {shownTree.length} of {tree.length} bodies.
    </p>{/if}
  {#if systemView === 'line'}
    {#if shownFamilies.length}<SystemLine
        families={shownFamilies}
        sites={model.sites}
        selected={selectedBody}
        {shortName}
        look={lookAt}
        onopen={(ref) => (onopenbody ?? onselectbody)(ref)}
        features={bodyFeatures}
        controls={bodyControls}
        tiles={siteGroups}
      />{/if}
  {:else}
    <ul
      class="plan-body-tree"
      class:rows={tiling === 'rows'}
      class:columns={tiling === 'columns'}
      hidden={systemView === 'table'}
      data-tiling={tiling}
    >
      {#each shownFamilies as { head, moons } (head.body_ref)}
        <li class="family">
          <div class="family-card">
            <div
              class="plan-body"
              class:selected={selectedBody === head.body_ref}
              data-plan-body={head.body_ref}
            >
              {@render bodyLine(
                head,
                lookAt(head).star ? 46 : drawnSize(head.radius_km, 27, 50),
              )}
            </div>
            {#if moons.length}
              <ul
                class="family-moons"
                aria-label={`Moons of ${shortName(head)}`}
              >
                {#each moons as moon (moon.body_ref)}
                  <li
                    class="plan-body child"
                    class:selected={selectedBody === moon.body_ref}
                    style:--under={Math.min(moon.under - 1, 3)}
                    data-plan-body={moon.body_ref}
                  >
                    {@render bodyLine(moon, drawnSize(moon.radius_km, 14, 32))}
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        </li>
      {/each}
    </ul>
  {/if}
  {#if !tree.length}<p>No bodies are recorded for this system.</p>{/if}
  {#if systemView !== 'table' && tree.length && !shownTree.length}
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
  {#if systemView !== 'table' && nonCurrentSites.length}<h3 class="plan-muted">
      No longer in the galaxy data
    </h3>
    <div class="site-box loose" data-site-box>
      {@render siteGroups(
        nonCurrentSites,
        'on locations no longer in the galaxy data',
      )}
    </div>{/if}
  {#if systemView !== 'table' && unplaced.length}<h3>Unplaced</h3>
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
          where={pickerWhere}
          {facilities}
          {model}
          {bodies}
          titleId={`${pickerId}-title`}
          onclose={closePicker}
          onadd={async (facility, layout) => {
            const locationName = pickerWhere;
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
  /* No frame of its own: the cards stand on the page, as a planet's builds do
     on its card. */
  .system-pane {
    min-width: 0;
  }
  .system-pane:focus {
    outline: none;
  }
  /* Under the command bar while the page scrolls, across the whole pane, on
     a solid colour so nothing shows through. Under the pop-outs and the
     command bar's More menu. */
  .system-controls {
    container: plan-controls / inline-size;
    position: sticky;
    z-index: 6;
    top: var(--plan-bar-height, 3.25rem);
    margin: 0 0 0.75rem;
    padding: 0.4rem 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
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
    min-height: 24px;
    margin: 0 0 0 auto;
    padding: 0 0.3rem;
    border: 0;
    background: none;
    box-shadow: none;
    color: var(--neon-hi);
    font-size: 0.8rem;
    font-weight: 400;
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
  .system-heading h2 {
    margin: 0;
    font-size: 1.3rem;
  }
  .system-heading {
    flex-wrap: wrap;
    justify-content: flex-start;
    gap: 0.4rem 0.6rem;
  }
  .system-heading > h2,
  .system-view-switch {
    display: inline-flex;
    flex-shrink: 0;
    gap: 0.15rem;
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
  :global(.plan-workspace) .system-view-switch button {
    min-height: 2rem;
    padding: 0 0.85rem;
    font-size: 0.9rem;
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
  :global(.plan-workspace) .tiling-switch button {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0 0.65rem;
    font-size: 0.8rem;
  }
  .filter-count {
    padding: 0 0.35rem;
    border-radius: var(--radius-pill);
    background: var(--neon-soft);
    color: var(--neon-hi);
    font-size: 0.75rem;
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
    font-size: 0.75rem;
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
  .plan-addition {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* Every build's plate is as wide and as tall as the next, on one grid that
     planets and moons share, and every body's line is one height. */
  .plan-body-tree {
    --plate: minmax(min(100%, 10.75rem), 1fr);
    container: body-tree / inline-size;
    margin: 0;
  }
  /* Columns: a card for each planet with its moons. The system's order goes
     down one column and on at the top of the next; the browser makes the
     columns about as long as each other. */
  .plan-body-tree.columns {
    columns: 26rem;
    column-gap: 0.85rem;
  }
  .columns .family {
    break-inside: avoid;
    padding-bottom: 0.85rem;
  }
  /* Rows: a band for each planet, its name and slots at the left and its builds
     beside them, with its moons as thinner bands on the same columns. */
  .plan-body-tree.rows {
    display: grid;
    gap: 0.5rem;
  }
  .table-frame {
    border: var(--bezel) solid transparent;
    border-radius: var(--radius-frame);
    background: var(--frame-face);
    box-shadow: var(--shadow-frame);
    padding: 0.25rem 0.5rem 0.75rem;
  }
  .family {
    min-width: 0;
  }
  .family-card {
    padding: 0.4rem 0.5rem 0.5rem;
    border: 1.5px solid var(--tile-line);
    border-radius: var(--radius-lg);
    background: var(--tile-face);
    background-origin: border-box;
    box-shadow: var(--shadow-tile);
  }
  .family-moons {
    display: grid;
    gap: 0.15rem;
    margin: 0.35rem 0 0;
    padding: 0.3rem 0 0;
    border-top: 1px solid
      color-mix(in srgb, var(--line-strong) 45%, transparent);
    list-style: none;
  }
  .plan-body {
    border-radius: var(--radius-sm);
  }
  /* A moon of a moon stands a step further in; its builds keep to the grid. */
  .plan-body.child .compact-body-row {
    padding-left: calc(0.2rem + var(--under, 0) * 0.8rem);
  }
  .body-line {
    display: grid;
    gap: 0.1rem;
    min-width: 0;
  }
  .body-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.4rem;
    min-width: 0;
  }
  .compact-body-row {
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
    min-height: 3rem;
    padding-left: 0.2rem;
  }
  .compact-body-row > :global(.planet:has(.planet-ring)) {
    margin: 0 0.45rem 0 0.35rem;
  }
  .child .compact-body-row {
    min-height: 2rem;
  }
  .body-controls,
  .body-slots {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 0.15rem;
  }
  /* No surface slots where there is no ground to build on. */
  .body-slots > :global(.slot-container:has(> .slot-box:disabled)) {
    display: none;
  }
  /* The builds stand on the card itself, so that a lone one has no dark hole
     beside it. In orbit first, then on the ground, on one grid. */
  .site-box {
    display: grid;
    flex: 1 1 100%;
    grid-template-columns: repeat(
      auto-fill,
      var(--plate, minmax(10.75rem, 1fr))
    );
    gap: 0.4rem;
    min-width: 0;
    padding: 0.1rem 0 0.35rem;
  }
  .site-box.loose {
    margin: 0.4rem 0 0.9rem;
  }
  .plan-sites {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 8.6rem), 1fr));
    gap: 0.4rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .site-box > .plan-sites {
    display: contents;
  }
  /* On a moon in Line: a thin line between its orbit and its ground. */
  .plan-sites + .plan-sites {
    margin-top: 0.4rem;
    padding-top: 0.4rem;
    border-top: 1px dashed var(--line-strong);
  }
  /* A phone keeps two plates side by side. */
  @container body-tree (max-width: 26rem) {
    .site-box {
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 9rem), 1fr));
    }
  }
  @container body-tree (min-width: 44rem) {
    .rows .body-line {
      display: grid;
      grid-template-columns: 19rem minmax(0, 1fr);
      align-items: start;
      column-gap: 0.9rem;
    }
    .rows .family-card {
      padding: 0.3rem 0.6rem;
    }
    /* A name stands level with the first line of its builds. A body with none
       is a thin line. */
    .rows .compact-body-row {
      min-height: 2.5rem;
    }
    .rows .child .compact-body-row {
      min-height: 1.75rem;
    }
    .rows .has-sites .compact-body-row {
      min-height: 3.6rem;
    }
    .rows .site-box {
      padding: 0;
    }
    .rows .family-moons {
      gap: 0.25rem;
      margin-top: 0.25rem;
      padding: 0;
      border: 0;
    }
    .rows .child {
      padding-top: 0.25rem;
      border-top: 1px solid
        color-mix(in srgb, var(--line-strong) 45%, transparent);
      border-radius: 0;
    }
  }
  :global(.plan-workspace) .body-name {
    flex: 0 1 auto;
    min-width: 0;
    padding: 0.1rem 0.15rem;
    overflow: hidden;
    border: 0;
    background: none;
    box-shadow: none;
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.4rem;
    font-weight: 700;
    line-height: 1.1;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :global(.plan-workspace) .child .body-name {
    font-size: 1.05rem;
  }
  :global(.plan-workspace) .body-name:is(:hover, :focus-visible) {
    color: var(--heading-on-plate);
  }
  /* The one whose card is open. (A round corner would cut the line's ends off.) */
  :global(.plan-workspace) .body-name[aria-pressed='true'] {
    border-radius: 0;
    text-decoration: underline 2px;
    text-underline-offset: 0.2em;
  }
  .body-features {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 0.3rem;
  }
  .body-feature {
    display: inline-flex;
    color: var(--text-on-plate);
    font-size: 0.75rem;
    font-weight: 650;
    line-height: 1;
    white-space: nowrap;
  }
  /* The small + that adds a build: fifty of them on a page, so no glow, in the
     shape of a key. */
  :global(.plan-workspace) .add-build {
    flex: none;
    width: 1.75rem;
    height: 1.75rem;
    margin-left: 0.15rem;
    padding: 0 0 0.1rem;
    border-color: var(--key-line);
    border-radius: var(--radius-sm);
    background: var(--key-face);
    background-origin: border-box;
    box-shadow: var(--shadow-key);
    color: var(--key-text);
    font-size: 1.15rem;
    font-weight: 650;
    line-height: 1;
  }
  :global(.plan-workspace)
    .add-build:not(:disabled):is(
      :hover,
      :focus-visible,
      [aria-expanded='true']
    ) {
    border-color: var(--key-line-lit);
    background: var(--key-face-lit);
    background-origin: border-box;
    box-shadow: var(--shadow-key-lit);
  }
  /* Where the controls are short of room the word that heads them, and the
     one before the charts, go: they are still said by a screen reader. */
  @container plan-controls (max-width: 62rem) {
    .first-to-go {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
  @container plan-controls (max-width: 62rem) {
    .tiling-word {
      display: none;
    }
  }
  @container plan-controls (max-width: 45rem) {
    .tiling-switch {
      display: none;
    }
  }
  /* On a phone the controls keep to two lines. */
  @media (max-width: 37.5rem) {
    .system-controls {
      padding: 0.35rem 0.4rem;
    }
    .key-button {
      order: -1;
    }
    .system-view-switch {
      order: -2;
    }
    :global(.plan-workspace) .system-view-switch button {
      padding: 0 0.6rem;
    }
  }
  @media (pointer: coarse) {
    :global(.plan-workspace) .add-build {
      width: 2.25rem;
      height: 2.25rem;
    }
  }
</style>
