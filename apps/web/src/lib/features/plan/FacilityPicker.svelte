<script lang="ts">
  import Term from '$lib/features/explore/Term.svelte';
  import { tick, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import {
    type PlanBodiesV1,
    type PlanFacilityV1,
    type PlanRequestV1,
    type PlanStepV1,
    type PlanEconomiesV1,
  } from '$lib/api';
  import { facilityFitsLocation, type PlannerLocation } from './locations';
  import { toPlanRequest, MAX_SITES, type PlannerModel } from './model';
  import { evaluatePlanPreview } from './preview';
  import {
    CONTRIBUTION_LABELS,
    economyPercent,
    economyWords,
    strengthsInPerCent,
  } from './economy-presentation';
  import {
    facilityKind,
    facilityName,
    facilitySearch,
    searchFinds,
    type FacilityKind,
  } from './facility-names';
  import {
    allowedLocationWords,
    blockedSteps,
    changedStats,
    facilityEconomy,
    facilityPad,
    facilityStats,
    facilityTypeWords,
    facilityUnlocks,
    pointsWarnings,
    prerequisiteStates,
    statShortWords,
    statWords,
  } from './picker-details';
  import { PLAN_WORDS, resultLabel, stepReasonLabel } from './presentation';
  import { facilityLayouts, layoutChoiceWords } from './layouts';
  import FacilityTable from './FacilityTable.svelte';

  let {
    location,
    where = location.name,
    facilities,
    model,
    bodies,
    onadd,
    onclose,
    titleId,
  }: {
    location: PlannerLocation;
    /** The body in words: "body 2", "the star". */
    where?: string;
    facilities: PlanFacilityV1[];
    model: PlannerModel;
    bodies: PlanBodiesV1;
    /** With the layout chosen in the preview, if one was. */
    onadd: (facility: PlanFacilityV1, layout?: string) => void;
    onclose: () => void;
    titleId?: string;
  } = $props();

  type Tab = 'Both' | 'Orbital' | 'Surface';
  const tabs: Tab[] = ['Both', 'Orbital', 'Surface'];
  const sectionNames = [
    'Orbital starports',
    'Orbital outposts',
    'Orbital installations',
    'Surface ports',
    'Surface settlements',
    'Surface hubs',
  ];
  const starportOrder = [
    'coriolis_station',
    'asteroid_base',
    'dodecahedron_t3',
    'ocellus_station',
    'orbis_t3',
  ];
  const id = $props.id();
  let tab = $state<Tab>(
    untrack(() =>
      !model.sites.length || location.is_landable === false
        ? 'Orbital'
        : 'Both',
    ),
  );
  let search = $state('');
  let previews = $state<Record<string, PlanStepV1>>({});
  let previewErrors = $state<Record<string, boolean>>({});
  let economyPreviews = $state<Record<string, PlanEconomiesV1>>({});
  let selected = $state<PlanFacilityV1 | null>(null);
  // The layout chosen in the preview. Each preview starts with none.
  let chosenLayout = $state<string | undefined>();
  // The plan's own steps that the server's check found blocked: the same in
  // every row's preview, since a new facility is checked after all of them.
  let blockedSites = $state<string[]>([]);
  const openUnlocks = new SvelteSet<string>();
  let previewHeading = $state<HTMLHeadingElement>();
  let previewTrigger: HTMLButtonElement | undefined;
  let previewListScrollTop = 0;
  let scrollContainer = $state<HTMLDivElement>();
  let visibleIds = $state<string[]>([]);
  const atLimit = $derived(model.sites.length >= MAX_SITES);
  // "Compare all": every facility in one table, over the picker.
  let comparing = $state(false);
  let compareButton = $state<HTMLButtonElement>();

  // The sections follow the kinds the site card uses too (facility-names.ts).
  const sectionOfKind: Record<FacilityKind, number> = {
    starport: 0,
    outpost: 1,
    installation: 2,
    port: 3,
    settlement: 4,
    hub: 5,
  };

  function sectionFor(facility: PlanFacilityV1): number {
    return sectionOfKind[facilityKind(facility)];
  }

  /** The name a row shows: the kind is added where names are shared. */
  function nameOf(facility: PlanFacilityV1): string {
    return facilityName(facility, facilities);
  }

  function compareFacilities(a: PlanFacilityV1, b: PlanFacilityV1): number {
    if (sectionFor(a) === 0) {
      const orderA = starportOrder.indexOf(a.id);
      const orderB = starportOrder.indexOf(b.id);
      const fixedOrder =
        (orderA < 0 ? starportOrder.length : orderA) -
        (orderB < 0 ? starportOrder.length : orderB);
      if (fixedOrder) return fixedOrder;
    }
    return b.tier - a.tier || a.name.localeCompare(b.name);
  }

  const sections = $derived.by(() => {
    const matches = facilities.filter((facility) => {
      const surface = facility.allowed_location.includes('surface');
      return (
        facilityFitsLocation(facility, location) &&
        (tab === 'Both' || (tab === 'Surface' ? surface : !surface)) &&
        searchFinds(facilitySearch(facility, facilities), search)
      );
    });
    return sectionNames
      .map((name, index) => ({
        name,
        facilities: matches
          .filter((facility) => sectionFor(facility) === index)
          .sort(compareFacilities),
      }))
      .filter((section) => section.facilities.length);
  });
  const rows = $derived(sections.flatMap((section) => section.facilities));

  function selectTab(next: Tab) {
    selected = null;
    tab = next;
    if (scrollContainer) scrollContainer.scrollTop = 0;
  }

  async function showPreview(
    facility: PlanFacilityV1,
    trigger: HTMLButtonElement,
  ) {
    previewTrigger = trigger;
    previewListScrollTop = scrollContainer?.scrollTop ?? 0;
    selected = facility;
    chosenLayout = undefined;
    await tick();
    previewHeading?.focus({ preventScroll: true });
  }

  // The containing pop-out delegates Escape here before closing the picker.
  export function dismissPreview(): boolean {
    if (!selected) return false;
    selected = null;
    void tick().then(() => {
      if (scrollContainer) scrollContainer.scrollTop = previewListScrollTop;
      previewTrigger?.focus({ preventScroll: true });
    });
    return true;
  }

  function siteName(siteId: string): string {
    if (selected && siteId === `preview-${selected.id}`)
      return nameOf(selected);
    const site = model.sites.find((item) => item.site_id === siteId);
    const facility = facilities.find((item) => item.id === site?.facility_id);
    return site?.name || (facility && nameOf(facility)) || siteId;
  }

  function requirementsOf(facility: PlanFacilityV1) {
    return prerequisiteStates(facility, facilities, model.sites, blockedSites);
  }

  /** What a screen reader says after a row's name: its tier and pad, its
   * points (and any warning), what it needs first, and what it gives. */
  function rowDescription(facility: PlanFacilityV1): string {
    return [
      'tier',
      facilityPad(facility) && 'pad',
      'cost',
      facility.prerequisites.length && 'requires',
      (facilityEconomy(facility) || changedStats(facility).length) && 'facts',
    ]
      .filter(Boolean)
      .map((part) => `${id}-${part}-${facility.id}`)
      .join(' ');
  }

  function toggleUnlocks(facilityId: string) {
    if (openUnlocks.has(facilityId)) openUnlocks.delete(facilityId);
    else openUnlocks.add(facilityId);
  }

  function navigateTabs(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const available = tabs.filter(
      (item) => item !== 'Surface' || location.is_landable !== false,
    );
    const index = available.indexOf(tab);
    const next =
      event.key === 'Home'
        ? available[0]
        : event.key === 'End'
          ? available[available.length - 1]
          : available[
              (index +
                (event.key === 'ArrowRight' ? 1 : -1) +
                available.length) %
                available.length
            ];
    selectTab(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  }

  function cpSummary(preview: PlanStepV1): string {
    return (
      [
        preview.cost_t3 ? `-${preview.cost_t3} T3` : '',
        preview.cost_t2 ? `-${preview.cost_t2} T2` : '',
        preview.reward_t3 ? `+${preview.reward_t3} T3` : '',
        preview.reward_t2 ? `+${preview.reward_t2} T2` : '',
      ]
        .filter(Boolean)
        .join(' · ') || 'No points'
    );
  }

  type PreviewContext = {
    request: PlanRequestV1;
    bodyRef: string;
    controller: AbortController;
    candidates: PlanFacilityV1[];
    visible: Set<string>;
    requested: Set<string>;
    ready: boolean;
    timer?: ReturnType<typeof setTimeout>;
  };
  let context: PreviewContext | undefined;
  let inFlight = 0;

  function schedulePreviews(current: PreviewContext) {
    clearTimeout(current.timer);
    current.ready = false;
    current.timer = setTimeout(() => {
      current.ready = true;
      drainPreviews();
    }, 250);
  }

  // Preview the actual next step on the server, only for rows in view and at
  // most six outstanding requests. Catalogue constants never stand in for
  // escalating or Primary Port costs. Keep the shared evaluator's rate limit.
  function drainPreviews() {
    const current = context;
    if (!current?.ready || current.controller.signal.aborted) return;
    const selectedId = untrack(() => selected?.id);
    const candidates = [...current.candidates].sort(
      (a, b) => Number(b.id === selectedId) - Number(a.id === selectedId),
    );
    for (const facility of candidates) {
      if (inFlight >= 6) break;
      if (
        !current.visible.has(facility.id) ||
        current.requested.has(facility.id) ||
        (!current.request.sites.length && !facility.is_port)
      )
        continue;
      current.requested.add(facility.id);
      inFlight++;
      const siteId = `preview-${facility.id}`;
      void (async () => {
        try {
          const result = await evaluatePlanPreview(
            {
              ...current.request,
              sites: [
                ...current.request.sites,
                {
                  site_id: siteId,
                  facility_id: facility.id,
                  body_ref: current.bodyRef,
                  slot_kind: facility.allowed_location.includes('surface')
                    ? 'surface'
                    : 'orbital',
                  status: 'planned',
                  name: '',
                },
              ],
            },
            current.controller.signal,
          );
          const step = result.steps.find((entry) => entry.site_id === siteId);
          if (!step) throw new Error('The preview did not contain this site.');
          if (!current.controller.signal.aborted) {
            previews = { ...previews, [facility.id]: step };
            blockedSites = blockedSteps(result.steps, siteId);
            // Keep only this candidate's returned port snapshot and links it
            // supplies or passes on. Do not calculate new economy strengths.
            economyPreviews = {
              ...economyPreviews,
              [facility.id]: {
                now: [],
                after_plan: result.economies.after_plan
                  .map((port) => ({
                    ...port,
                    economies: port.economies
                      .map((economy) => ({
                        ...economy,
                        items: economy.items.filter(
                          (item) =>
                            port.site_id === siteId ||
                            item.source_site_ids.includes(siteId) ||
                            item.via_site_id === siteId,
                        ),
                      }))
                      .filter(
                        (economy) =>
                          port.site_id === siteId || economy.items.length,
                      ),
                  }))
                  .filter(
                    (port) => port.site_id === siteId || port.economies.length,
                  ),
                notes: result.economies.notes.filter(
                  (note) => !note.site_id || note.site_id === siteId,
                ),
              },
            };
          }
        } catch {
          if (!current.controller.signal.aborted)
            previewErrors = { ...previewErrors, [facility.id]: true };
        } finally {
          // Aborting a context does not free capacity until its outstanding
          // calls settle, including transports that cannot cancel immediately.
          inFlight--;
          drainPreviews();
        }
      })();
    }
  }

  $effect(() => {
    const current: PreviewContext = {
      request: toPlanRequest(model, bodies),
      bodyRef: location.body_ref,
      // rows depends on location, tab and search, invalidating stale previews.
      candidates: atLimit ? [] : rows,
      controller: new AbortController(),
      visible: new Set(
        untrack(() => [...visibleIds, ...(selected ? [selected.id] : [])]),
      ),
      requested: new Set(),
      ready: false,
    };
    context = current;
    previews = {};
    previewErrors = {};
    economyPreviews = {};
    blockedSites = [];
    schedulePreviews(current);
    return () => {
      clearTimeout(current.timer);
      current.controller.abort();
      if (context === current) context = undefined;
    };
  });

  $effect(() => {
    const root = scrollContainer;
    const candidates = rows;
    if (!root) return;
    if (typeof IntersectionObserver === 'undefined') {
      visibleIds = candidates.slice(0, 6).map((facility) => facility.id);
      return;
    }
    visibleIds = [];
    const intersecting = new SvelteSet<string>();
    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!active) return;
        for (const entry of entries) {
          const facilityId = (entry.target as HTMLElement).dataset.previewId;
          if (!facilityId) continue;
          if (entry.isIntersecting) intersecting.add(facilityId);
          else intersecting.delete(facilityId);
        }
        visibleIds = candidates
          .filter((facility) => intersecting.has(facility.id))
          .map((facility) => facility.id);
      },
      { root, threshold: 0 },
    );
    root
      .querySelectorAll('[data-preview-id]')
      .forEach((row) => observer.observe(row));
    return () => {
      active = false;
      observer.disconnect();
    };
  });

  $effect(() => {
    const visible = visibleIds;
    const selectedId = selected?.id;
    untrack(() => {
      if (!context) return;
      context.visible = new Set([
        ...visible,
        ...(selectedId ? [selectedId] : []),
      ]);
      schedulePreviews(context);
    });
  });
</script>

<section class="facility-picker" aria-label={`Facilities for ${location.name}`}>
  <div class="picker-heading">
    <h3 id={titleId}>Add a facility on {where}</h3>
    <button
      type="button"
      class="picker-compare"
      bind:this={compareButton}
      aria-haspopup="dialog"
      aria-expanded={comparing}
      onclick={() => (comparing = true)}>Compare all</button
    >
    <button type="button" aria-label="Close picker" onclick={onclose}
      >{PLAN_WORDS.close}</button
    >
  </div>
  {#if comparing}
    <FacilityTable
      {facilities}
      {location}
      place={where}
      canAdd={(facility) =>
        !atLimit && (model.sites.length > 0 || facility.is_port)}
      onadd={(facility) => {
        comparing = false;
        compareButton?.focus({ preventScroll: true });
        onadd(facility);
      }}
      onclose={() => {
        comparing = false;
        compareButton?.focus({ preventScroll: true });
      }}
    />
  {/if}
  <div class="picker-tabs" role="tablist" aria-label="Facility location">
    {#each tabs as item (item)}
      <button
        id={`${id}-tab-${item}`}
        type="button"
        role="tab"
        aria-selected={tab === item}
        aria-controls={`${id}-list`}
        tabindex={tab === item ? 0 : -1}
        disabled={item === 'Surface' && location.is_landable === false}
        title={item === 'Surface' && location.is_landable === false
          ? 'Surface facilities require a landable body.'
          : undefined}
        onkeydown={navigateTabs}
        onclick={() => selectTab(item)}>{item}</button
      >
    {/each}
  </div>
  <div
    class="picker-content"
    id={`${id}-list`}
    role="tabpanel"
    aria-labelledby={`${id}-tab-${tab}`}
    tabindex="0"
  >
    <label class="picker-search" hidden={!!selected}
      >Find a facility <input
        type="search"
        value={search}
        oninput={(event) => {
          search = event.currentTarget.value;
          if (scrollContainer) scrollContainer.scrollTop = 0;
        }}
      /></label
    >
    {#if !model.sites.length && !selected}<p>
        Choose a port for the Primary Port first.
      </p>{/if}
    {#if atLimit}<p role="alert">
        A plan can contain at most 300 sites. Remove a site before adding
        another.
      </p>{/if}
    <div
      bind:this={scrollContainer}
      class="picker-list"
      hidden={!!selected}
      inert={!!selected}
    >
      {#each sections as section (section.name)}
        <h4>{section.name}</h4>
        <ul>
          {#each section.facilities as facility (facility.id)}
            {@const preview = previews[facility.id]}
            {@const name = nameOf(facility)}
            {@const economy = facilityEconomy(facility)}
            {@const pad = facilityPad(facility)}
            {@const stats = changedStats(facility)}
            {@const unlocks = facilityUnlocks(facility)}
            {@const requirements = requirementsOf(facility)}
            <li
              data-preview-id={facility.id}
              style:--economy-colour={economy?.colour}
            >
              <button
                type="button"
                data-facility-id={facility.id}
                aria-describedby={rowDescription(facility)}
                disabled={atLimit || (!model.sites.length && !facility.is_port)}
                aria-controls={selected?.id === facility.id
                  ? `${id}-preview`
                  : undefined}
                onclick={(event) => showPreview(facility, event.currentTarget)}
                >{name}</button
              >
              <span class="picker-chips">
                {#if pad}<span
                    class="picker-pad"
                    id={`${id}-pad-${facility.id}`}
                    title={pad.title}
                    ><span aria-hidden="true">{pad.short}</span><span
                      class="plan-sr-only">{pad.title}</span
                    ></span
                  >{/if}
                <span class="plan-chip" id={`${id}-tier-${facility.id}`}
                  >T{facility.tier}</span
                >
              </span>
              <span class="picker-cost" id={`${id}-cost-${facility.id}`}
                >{preview
                  ? cpSummary(preview)
                  : !model.sites.length && !facility.is_port
                    ? 'Choose a Primary Port first'
                    : previewErrors[facility.id]
                      ? 'Points not known just now'
                      : 'Working out the points…'}
                {#each pointsWarnings(preview) as warning (warning)}
                  <span class="picker-warning" data-points-warning
                    ><span class="picker-mark" aria-hidden="true">⚠</span>
                    {warning}</span
                  >
                {/each}</span
              >
              <!-- At once, without the preview: the line says what it costs and
                   gives. Its name opens the rest. -->
              <button
                type="button"
                class="picker-add"
                aria-label={`Add ${name}`}
                title={`Add it on ${where}. Its name shows more first.`}
                disabled={atLimit || (!model.sites.length && !facility.is_port)}
                onclick={() => onadd(facility)}
                data-picker-add={facility.id}>Add</button
              >
              {#if economy || stats.length || unlocks.length}
                <span class="picker-facts">
                  {#if economy || stats.length}<span
                      class="picker-gives"
                      id={`${id}-facts-${facility.id}`}
                    >
                      {#if economy}<span
                          class="picker-economy"
                          data-economy-name={economy.name}
                          ><span
                            class="economy-square"
                            aria-hidden="true"
                            style:--economy-colour={economy.colour}
                          ></span>
                          {economy.words}</span
                        >{/if}
                      {#if stats.length}<span
                          class="picker-stats"
                          class:beside-unlocks={unlocks.length > 0}
                          title={statWords(stats)}
                          ><span aria-hidden="true"
                            >{statShortWords(stats)}</span
                          ><span class="plan-sr-only">{statWords(stats)}</span
                          ></span
                        >{/if}
                    </span>{/if}
                  {#if unlocks.length}<button
                      type="button"
                      class="picker-unlocks-toggle"
                      aria-expanded={openUnlocks.has(facility.id)}
                      aria-controls={`${id}-unlocks-${facility.id}`}
                      onclick={() => toggleUnlocks(facility.id)}
                      >Unlocks<span class="plan-sr-only">: {name}</span></button
                    >{/if}
                </span>
              {/if}
              {#if requirements.length}
                <span
                  class="picker-prerequisites"
                  id={`${id}-requires-${facility.id}`}
                >
                  {#each requirements as requirement, index (index)}
                    {#if index}<span aria-hidden="true"> · </span>{/if}
                    <span
                      class="picker-requirement"
                      data-requirement={requirement.state}
                      ><span class="picker-mark" aria-hidden="true"
                        >{requirement.state === 'met' ? '✓' : '⚠'}</span
                      >
                      {requirement.text}</span
                    >
                  {/each}
                </span>
              {/if}
              {#if unlocks.length}
                <ul
                  class="picker-unlocks"
                  id={`${id}-unlocks-${facility.id}`}
                  aria-label={`What ${name} unlocks`}
                  hidden={!openUnlocks.has(facility.id)}
                >
                  {#each unlocks as unlock, index (index)}
                    <li>{unlock.kind}: {unlock.text}</li>
                  {/each}
                </ul>
              {/if}
            </li>
          {/each}
        </ul>
      {/each}
      {#if !rows.length}<p>No matching facilities.</p>{/if}
    </div>
    {#if selected}
      {@const preview = previews[selected.id]}
      {@const economies = economyPreviews[selected.id]}
      {@const name = nameOf(selected)}
      {@const economy = facilityEconomy(selected)}
      {@const pad = facilityPad(selected)}
      {@const unlocks = facilityUnlocks(selected)}
      {@const requirements = requirementsOf(selected)}
      {@const layouts = facilityLayouts(selected.id)}
      <section
        class="facility-preview"
        id={`${id}-preview`}
        data-facility-preview={selected.id}
        aria-labelledby={`${id}-preview-title`}
      >
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to scroll the loaded facility details.) -->
        <div
          class="preview-details"
          role="region"
          aria-label={`${name} preview details`}
          tabindex="0"
        >
          <h4
            bind:this={previewHeading}
            id={`${id}-preview-title`}
            tabindex="-1"
          >
            Preview: {name}
          </h4>
          <p>
            On {where}. Nothing is added until you choose Add to plan.
          </p>
          {#if layouts.length}
            <!-- The layout it is built in, as the game names it: chosen now
                 or later on the site's card, or not at all. -->
            <div
              class="preview-layouts"
              role="group"
              aria-labelledby={`${id}-layouts`}
              data-preview-layouts
            >
              <span id={`${id}-layouts`} class="preview-layouts-label"
                >Layout</span
              >
              <button
                type="button"
                aria-pressed={chosenLayout === undefined}
                onclick={() => (chosenLayout = undefined)}>Not chosen</button
              >
              {#each layouts as name, at (name)}
                <button
                  type="button"
                  aria-pressed={chosenLayout === name}
                  onclick={() => (chosenLayout = name)}
                  >{layoutChoiceWords(layouts, at)}</button
                >
              {/each}
            </div>
          {/if}
          <dl class="preview-facts">
            <div>
              <dt><Term of="tier" /></dt>
              <dd>Tier {selected.tier}</dd>
            </div>
            <div>
              <dt>Slot kind</dt>
              <dd>
                {selected.allowed_location.includes('surface')
                  ? 'Surface'
                  : 'Orbital'}
              </dd>
            </div>
            <div>
              <dt>Facility type</dt>
              <dd>{facilityTypeWords(selected)}</dd>
            </div>
            <div>
              <dt>Allowed location</dt>
              <dd>{allowedLocationWords(selected)}</dd>
            </div>
            <div>
              <dt>Economy</dt>
              <dd data-economy-name={economy?.name}>
                {#if economy}<span
                    class="economy-square"
                    aria-hidden="true"
                    style:--economy-colour={economy.colour}
                  ></span>
                  {economy.words}{:else}None{/if}
              </dd>
            </div>
            {#if pad}
              <div>
                <dt><Term of="pads" label="Largest landing pad" /></dt>
                <dd>{pad.words}</dd>
              </div>
            {/if}
            <div>
              <dt>Construction points</dt>
              <dd>
                {preview
                  ? cpSummary(preview)
                  : previewErrors[selected.id]
                    ? 'Points not known just now'
                    : 'Working out the points…'}
              </dd>
            </div>
          </dl>
          {#each requirements as requirement, index (index)}
            <p class="picker-requirement" data-requirement={requirement.state}>
              <span class="picker-mark" aria-hidden="true"
                >{requirement.state === 'met' ? '✓' : '⚠'}</span
              >
              {requirement.text}
            </p>
          {/each}
          <h5>What it adds</h5>
          <dl class="preview-stats">
            {#each facilityStats(selected) as stat (stat.key)}
              <div>
                <dt>{stat.name}</dt>
                <dd>{stat.value}</dd>
              </div>
            {/each}
          </dl>
          {#if unlocks.length}
            <h5>Unlocks</h5>
            <ul class="preview-unlocks">
              {#each unlocks as unlock, index (index)}
                <li>{unlock.kind}: {unlock.text}</li>
              {/each}
            </ul>
          {/if}
          {#if preview}
            <p data-preview-result={preview.result}>
              {resultLabel[preview.result]}
            </p>
            {#each preview.reasons as reason, index (index)}<p>
                {stepReasonLabel(preview, reason)}
              </p>{/each}
          {/if}
          <h5>Economy and links after adding</h5>
          {#if bodies.economy_facts_generation_id == null}
            <p>This system's economy data is not available yet.</p>
          {:else if economies}
            {#each economies.after_plan as port (port.site_id)}
              <div class="preview-economy">
                <h6>{siteName(port.site_id)}</h6>
                {#if port.supports}<p>
                    Supports {siteName(port.supports)}
                  </p>{/if}
                {#each port.economies as economy (economy.name)}
                  <p>
                    {economyWords(economy.name)}{port.site_id ===
                    `preview-${selected.id}`
                      ? `: ${economyPercent(economy.strength)}`
                      : ''}
                  </p>
                  <ul
                    aria-label={`${economyWords(economy.name)} contributions to ${siteName(port.site_id)}`}
                  >
                    {#each economy.items as item, index (index)}
                      <li>
                        {CONTRIBUTION_LABELS[item.kind]}: {economyPercent(
                          item.value,
                        )}
                        {#if item.source_site_ids.length}
                          from {item.source_site_ids
                            .map(siteName)
                            .join(', ')}{/if}
                        {#if item.via_site_id}
                          via {siteName(item.via_site_id)}{/if}
                      </li>
                    {/each}
                  </ul>
                {/each}
              </div>
            {/each}
            {#if !economies.after_plan.some((port) => port.economies.length)}<p>
                No economy or links returned for this facility.
              </p>{/if}
            {#each economies.notes as note, index (index)}<p>
                {strengthsInPerCent(note.message)}
              </p>{/each}
          {:else}<p>
              {previewErrors[selected.id]
                ? 'Economy not known just now.'
                : 'Working out the economy and links…'}
            </p>{/if}
        </div>
        <div class="preview-actions">
          <button type="button" onclick={dismissPreview}>Close preview</button>
          <button
            type="button"
            data-add-to-plan
            disabled={atLimit || (!model.sites.length && !selected.is_port)}
            onclick={() => selected && onadd(selected, chosenLayout)}
            >Add to plan</button
          >
        </div>
      </section>
    {/if}
  </div>
  {#if Object.keys(previewErrors).length}<p role="status">
      Costs not shown. You can still add builds.
    </p>{/if}
</section>

<style>
  .facility-picker {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    padding: 0.75rem;
    overflow: hidden;
    background: var(--panel);
    background-image: var(--panel-gloss);
  }
  .picker-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    margin-bottom: 0.75rem;
  }
  .picker-heading h3 {
    margin: 0;
    font-size: 1.1rem;
    font-family: var(--font-hud, inherit);
  }
  .picker-heading button {
    flex-shrink: 0;
  }
  /* Beside "Close picker", at the right of the heading. */
  .picker-heading .picker-compare {
    margin-left: auto;
  }
  [role='tablist'] {
    display: flex;
    gap: 0.3rem;
    margin-bottom: 0.65rem;
  }
  [role='tab'] {
    flex: 1;
    padding: 0.4rem 0.6rem;
    font-size: 0.8rem;
  }
  .picker-search {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8rem;
  }
  .picker-search input {
    flex: 1;
    min-width: 0;
    width: 100%;
  }
  p {
    margin: 0.6rem 0;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .picker-list {
    flex: 1 1 auto;
    min-height: 0;
    max-height: 28rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
    margin-top: 0.4rem;
  }
  .picker-content {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
  }
  h4 {
    margin: 0.8rem 0 0.35rem;
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 0.95rem;
    font-weight: 700;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .picker-list > ul > li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(5rem, max-content) auto;
    align-items: center;
    gap: 0.25rem 0.4rem;
    margin-bottom: 0.35rem;
    padding: 0.35rem 0.4rem 0.35rem 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background:
      linear-gradient(
        90deg,
        var(--economy-colour, var(--line-strong)) 0 4px,
        transparent 4px
      ),
      var(--row-face);
  }
  /* Each a plate, its name the key, with its economy down its side: as the
     build will stand on its body. */
  :global(.plan-workspace) .picker-list > ul > li > button {
    position: static;
    min-height: 2rem;
    padding: 0.2rem 0.6rem;
    border-color: var(--key-line);
    background: var(--key-face);
    background-origin: border-box;
    box-shadow: var(--shadow-key);
    color: var(--key-text);
    font-size: 0.85rem;
    font-weight: 650;
    text-align: left;
    overflow-wrap: anywhere;
  }
  :global(.plan-workspace)
    .picker-list
    > ul
    > li
    > button:not(:disabled):is(:hover, :focus-visible) {
    border-color: var(--key-line-lit);
    background: var(--key-face-lit);
    background-origin: border-box;
    box-shadow: var(--shadow-key-lit);
  }
  .picker-chips {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }
  .plan-chip {
    white-space: nowrap;
  }
  /* The largest landing pad: L, M, S, or a choice such as S/L. */
  .picker-pad {
    min-width: 1.15rem;
    padding: 0.1rem 0.25rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
    color: var(--text);
    font-size: 0.75rem;
    font-weight: 600;
    text-align: center;
    white-space: nowrap;
  }
  .picker-add {
    min-height: 2rem;
    padding: 0 0.7rem;
    font-size: 0.78rem;
  }
  .picker-cost {
    max-width: 11rem;
    padding-right: 0.3rem;
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    text-align: right;
  }
  .picker-warning {
    display: block;
    color: var(--warn);
  }
  .picker-facts {
    display: flex;
    grid-column: 1 / -1;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.15rem 0.6rem;
    padding: 0 0.3rem 0 0.4rem;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .picker-gives {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.15rem 0.6rem;
    min-width: 0;
  }
  .picker-economy {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    color: var(--text);
  }
  /* A build's economy, as in System layout: a small square in its colour. */
  .economy-square {
    display: inline-block;
    flex: 0 0 10px;
    width: 10px;
    height: 10px;
    border: 1px solid var(--bg-void);
    border-radius: 2px;
    background: var(--economy-colour, var(--text-muted));
  }
  .picker-unlocks-toggle {
    margin-left: auto;
    padding: 0.05rem 0.45rem;
    font-size: 0.75rem;
  }
  .picker-prerequisites {
    grid-column: 1 / -1;
    padding: 0 0.4rem 0.25rem;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .picker-requirement:not([data-requirement='met']) {
    color: var(--warn);
  }
  .picker-requirement[data-requirement='met'] .picker-mark {
    color: var(--ok);
  }
  .picker-unlocks {
    grid-column: 1 / -1;
    margin: 0 0.3rem 0.25rem 0.4rem;
    padding: 0.3rem 0.5rem;
    border-left: 2px solid var(--neon);
    background: var(--panel-sunken);
    font-size: 0.75rem;
  }
  .picker-unlocks li + li {
    margin-top: 0.15rem;
  }
  /* On a phone the points go under the chips, and the economy beside them,
     so that a row is still only one line taller than its name. */
  @media (max-width: 25rem) {
    .picker-list > ul > li {
      grid-template-columns: minmax(0, 1fr) auto auto;
    }
    .picker-add {
      grid-row: 1;
      grid-column: 3;
    }
    .picker-facts,
    .picker-gives {
      display: contents;
    }
    .picker-cost {
      grid-row: 2;
      grid-column: 2 / -1;
      justify-self: end;
    }
    .picker-economy {
      grid-row: 2;
      grid-column: 1;
      padding-left: 0.4rem;
    }
    .picker-stats {
      grid-column: 1 / -1;
      padding-left: 0.4rem;
    }
    .picker-stats.beside-unlocks {
      grid-column: 1;
    }
    .picker-unlocks-toggle {
      grid-column: 2;
      justify-self: end;
    }
  }
  [hidden] {
    display: none;
  }
  .facility-preview {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
    margin-top: 0.5rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--panel-raised);
  }
  .preview-details {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0.75rem;
  }
  .preview-details:focus-visible {
    outline-offset: -3px;
  }
  .preview-details h4,
  .preview-details h5,
  .preview-details h6 {
    margin: 0.4rem 0;
    font-family: var(--font-hud, inherit);
    font-size: 0.9rem;
    color: inherit;
  }
  .preview-layouts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem;
    margin: 0 0 0.6rem;
    font-size: 0.8rem;
  }
  .preview-layouts-label {
    margin-right: 0.2rem;
    color: var(--text-muted);
  }
  :global(.plan-workspace) .preview-layouts button {
    border-radius: var(--radius-pill);
    padding: 0.2rem 0.55rem;
  }
  .preview-facts {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.6rem;
    font-size: 0.8rem;
  }
  .preview-facts dt {
    color: var(--text-muted);
  }
  .preview-facts dd {
    margin: 0.15rem 0 0;
    overflow-wrap: anywhere;
  }
  .preview-facts .economy-square {
    margin-right: 0.3rem;
    vertical-align: -1px;
  }
  .preview-stats {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
    gap: 0.3rem 0.6rem;
    margin: 0;
    font-size: 0.8rem;
  }
  .preview-stats div {
    display: flex;
    justify-content: space-between;
    gap: 0.4rem;
  }
  .preview-stats dt {
    color: var(--text-muted);
  }
  .preview-stats dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .preview-unlocks {
    font-size: 0.8rem;
  }
  .preview-unlocks li {
    padding: 0.15rem 0;
  }
  .preview-economy {
    margin-top: 0.6rem;
    padding-top: 0.4rem;
    border-top: 1px solid var(--line);
    font-size: 0.8rem;
  }
  .preview-economy li {
    padding: 0.2rem 0;
  }
  .preview-actions {
    display: flex;
    flex-shrink: 0;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.5rem;
    padding: 0.65rem;
    border-top: 1px solid var(--line);
  }
  :global(.plan-workspace) [data-add-to-plan] {
    min-height: 2.5rem;
    padding: 0 1.2rem;
    border: 1.5px solid var(--main-line);
    border-radius: var(--radius-main);
    background: var(--main-face);
    background-origin: border-box;
    box-shadow: var(--shadow-main);
    color: var(--accent-text);
    font-family: var(--font-hud);
    font-weight: 700;
  }
</style>
