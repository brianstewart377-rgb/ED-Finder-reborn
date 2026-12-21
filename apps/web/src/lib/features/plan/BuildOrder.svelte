<script lang="ts">
  import { flushSync, tick } from 'svelte';
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
    PlanStepV1,
  } from '$lib/api';
  import type { HaulSite } from '$lib/api/client';
  import { asOf, percentDone } from '$lib/features/haul/haul';
  import DockedBuildIt from './DockedBuildIt.svelte';
  import {
    planStep,
    progressText,
    siteOfStep,
    sitesForStep,
    type JoinedSites,
  } from './haul-sites';
  import {
    facilityFitsLocation,
    locationLabel,
    nonCurrentLocation,
    shortBodyName,
    type PlannerLocation,
  } from './locations';
  import {
    canMoveSite,
    facilitySlotKind,
    moveSiteTo,
    plannedPlaces,
    primaryPortLocks,
    PRIMARY_PORT_PROTECTION,
    type PlannerModel,
    type PlannerSite,
  } from './model';
  import PlanIcon from './PlanIcon.svelte';
  import TakeOffHaul from './TakeOffHaul.svelte';
  import { restatesStatus, resultLabel } from './presentation';

  let {
    model,
    facilities,
    locations,
    bodies,
    systemName,
    evaluation,
    stale,
    selectedBody,
    selectedSite,
    filter,
    onfilter,
    onwhy,
    onmove,
    onmoveto,
    onupdate,
    onremove,
    hidden = false,
    onclose,
    realSites = null,
    joined = {},
    lookingForSites = false,
    onlink,
    onlook,
    onoffhaul,
  }: {
    model: PlannerModel;
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    bodies?: PlanBodiesV1;
    systemName: string;
    evaluation: PlanEvaluationV1 | null;
    stale: boolean;
    selectedBody: string | null;
    selectedSite: string | null;
    filter: string;
    onfilter: (filter: string) => void;
    onwhy: (id: string) => void;
    onmove: (id: string, direction: 'up' | 'down') => void;
    /** Moves a planned step to the place `toIndex`; false when it could not. */
    onmoveto: (id: string, toIndex: number) => boolean;
    onupdate: (id: string, patch: Partial<PlannerSite>) => void;
    onremove: (id: string) => void;
    hidden?: boolean;
    onclose?: () => void;
    /** The member's real construction sites in this system, from Haul; null
     * for a visitor, and until they are known. With them, a step shows the
     * real site it is, or "Docked? Build it" to say which one it is. */
    realSites?: readonly HaulSite[] | null;
    /** Which step the member has said each real site is. */
    joined?: JoinedSites;
    lookingForSites?: boolean;
    /** The member said a real site is this step. */
    onlink?: (siteId: string, marketId: number) => void;
    /** Ask the site again for the member's sites. */
    onlook?: () => void;
    /** Take a real site off the member's Haul list (it was demolished in
     * the game). Throws when the site will not. */
    onoffhaul?: (marketId: number) => Promise<void>;
  } = $props();
  // The step just set to "demolished" that was linked to a real site still
  // being built: the member is asked whether to take that site off Haul.
  // The site is kept here because a demolished step is no longer matched to
  // it.
  let leaving = $state<{ stepId: string; site: HaulSite } | null>(null);
  // The step whose "Docked? Build it" box is open.
  let asking = $state<string | null>(null);

  async function stopAsking(siteId: string): Promise<void> {
    asking = null;
    await tick();
    document.getElementById(`plan-docked-${siteId}`)?.focus();
  }
  // The sites being built here that are no step of the plan yet: what the
  // member has placed in the game and not yet said which step it is.
  const unplanned = $derived(
    (realSites ?? []).filter(
      (site) =>
        site.state === 'building' &&
        // Not the site the member is being asked about just now, under the
        // step they have set to demolished.
        site.market_id !== leaving?.site.market_id &&
        planStep(site, model.sites, joined) === null,
    ),
  );
  /** "In game: 62%" for the real site a step is. */
  function inGame(real: HaulSite): string {
    if (real.state === 'complete') return 'In game: finished';
    if (real.state === 'failed') return 'In game: build failed';
    return `In game: ${percentDone(real.progress)}%`;
  }
  const steps = $derived(
    new Map(evaluation?.steps.map((step) => [step.site_id, step]) ?? []),
  );
  const facilityById = $derived(
    new Map(facilities.map((facility) => [facility.id, facility])),
  );
  const locationById = $derived(
    new Map(locations.map((location) => [location.body_ref, location])),
  );
  /** A step being dragged: where it started and the place it is over now. */
  let drag = $state<{
    id: string;
    pointerId: number;
    from: number;
    to: number;
  } | null>(null);
  let list = $state<HTMLOListElement>();
  let moved = $state('');
  let lastY = 0;
  let scrollFrame = 0;
  /** While a step is dragged it is shown where it would go; nothing is saved until it is dropped. */
  const shown = $derived.by(() => {
    if (!drag) return model.sites;
    try {
      return moveSiteTo(model, drag.id, drag.to).sites;
    } catch {
      return model.sites;
    }
  });
  const places = $derived(plannedPlaces(model));
  const visible = $derived(
    shown.filter(
      (site) =>
        filter === 'All' ||
        (filter === 'body'
          ? site.body_ref === selectedBody
          : steps.get(site.site_id)?.result === filter),
    ),
  );
  function name(site: PlannerSite): string {
    return (
      site.name || facilityById.get(site.facility_id)?.name || site.facility_id
    );
  }
  function locationName(bodyRef: string | null): string {
    return locationLabel(bodyRef, locations, bodies, systemName);
  }
  /** Under the title: the facility (unless the title already says it), where it goes, and on what. */
  function described(site: PlannerSite): string {
    const facilityName =
      facilityById.get(site.facility_id)?.name ?? site.facility_id;
    return [
      facilityName === name(site) ? null : facilityName,
      site.slot_kind,
      locationName(site.body_ref),
    ]
      .filter(Boolean)
      .join(' · ');
  }
  function moveOptions(site: PlannerSite): PlannerLocation[] {
    const facility = facilityById.get(site.facility_id);
    return locations.filter(
      (location) =>
        // A site stays shown where it is, even where it no longer fits: the
        // game once let anything be built on a star's belt, and those sites
        // are still there.
        location.body_ref === site.body_ref ||
        ((site.slot_kind !== 'surface' || location.is_landable !== false) &&
          (!facility || facilityFitsLocation(facility, location))),
    );
  }
  type Tier = 2 | 3;
  const TIERS: readonly Tier[] = [2, 3];
  const after = (step: PlanStepV1, tier: Tier) =>
    tier === 2 ? step.t2_after : step.t3_after;
  /** A total, with the same minus sign as the cells beside it. */
  const signed = (count: number) => (count < 0 ? `−${-count}` : `${count}`);
  const cost = (step: PlanStepV1, tier: Tier) =>
    tier === 2 ? step.cost_t2 : step.cost_t3;
  const reward = (step: PlanStepV1, tier: Tier) =>
    tier === 2 ? step.reward_t2 : step.reward_t3;
  const points = (count: number, tier: Tier) =>
    `${count} Tier ${tier} point${count === 1 ? '' : 's'}`;
  /** What the step itself costs (−) and earns (+), as the order panel shows it. */
  function pointsShown(step: PlanStepV1, tier: Tier): string {
    const parts = [
      cost(step, tier) > 0 ? `−${cost(step, tier)}` : '',
      reward(step, tier) > 0 ? `+${reward(step, tier)}` : '',
    ].filter(Boolean);
    return parts.length ? parts.join(' ') : '0';
  }
  function pointsSaid(step: PlanStepV1, tier: Tier): string {
    const [paid, earned] = [cost(step, tier), reward(step, tier)];
    if (paid && earned)
      return `Costs ${paid} and earns ${points(earned, tier)}.`;
    if (paid) return `Costs ${points(paid, tier)}.`;
    if (earned) return `Earns ${points(earned, tier)}.`;
    return `No Tier ${tier} points.`;
  }
  /** How many points short a blocked step is, when it is blocked for want of them. */
  function shortfall(step: PlanStepV1, tier: Tier): number | null {
    if (
      step.result !== 'BLOCKED' ||
      !step.reasons.includes(tier === 2 ? 'INSUFFICIENT_T2' : 'INSUFFICIENT_T3')
    )
      return null;
    return cost(step, tier) - (tier === 2 ? step.t2_before : step.t3_before);
  }
  const needs = (count: number, tier: Tier) => `Needs +${points(count, tier)}`;
  /**
   * A big port after the second costs more than the catalogue's price
   * (cpe/budget.py, RB-0003): the engine's cost is then above the base cost.
   */
  function raised(
    step: PlanStepV1,
    facility: PlanFacilityV1 | undefined,
    tier: Tier,
  ): boolean {
    return (
      facility !== undefined &&
      cost(step, tier) >
        (tier === 2 ? facility.yellow_cp_cost : facility.green_cp_cost)
    );
  }
  function ordinal(count: number): string {
    const suffix =
      count % 100 >= 11 && count % 100 <= 13
        ? 'th'
        : (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[
            count % 10
          ] ?? 'th');
    return `${count}${suffix}`;
  }
  /**
   * A blocked port is not counted, so the engine gives it no number. It
   * would be the next after every big port counted before it: the built and
   * building ones, which the engine counts first, and the planned ones above it.
   */
  function raisedSaid(step: PlanStepV1): string {
    if (step.counted_port_number !== null)
      return `Higher price: this is the ${ordinal(step.counted_port_number)} extra big port`;
    const engineSteps = evaluation?.steps ?? [];
    const at = engineSteps.indexOf(step);
    const before = engineSteps.filter(
      (other, position) =>
        other.counted_port_number !== null &&
        (other.status !== 'planned' || position < at),
    ).length;
    return `Higher price: this would be the ${ordinal(before + 1)} extra big port`;
  }
  function cellTitle(
    step: PlanStepV1,
    facility: PlanFacilityV1 | undefined,
    tier: Tier,
  ): string | undefined {
    const short = shortfall(step, tier);
    const said = [
      short === null ? null : needs(short, tier),
      raised(step, facility, tier) ? raisedSaid(step) : null,
    ].filter(Boolean);
    return said.length ? said.join('. ') : undefined;
  }

  function announce(text: string): void {
    moved = text;
  }
  function grip(id: string): HTMLButtonElement | null | undefined {
    return document
      .getElementById(`plan-step-${id}`)
      ?.querySelector<HTMLButtonElement>('[data-step-grip]');
  }
  function commit(site: PlannerSite, to: number): void {
    if (!onmoveto(site.site_id, to)) return;
    announce(`Moved ${name(site)} to step ${to + 1}`);
    void tick().then(() => {
      const button = grip(site.site_id);
      if (button && document.activeElement !== button)
        button.focus({ preventScroll: true });
    });
  }
  /** Arrow keys move one planned place; Home and End to the first or last. */
  function gripKey(event: KeyboardEvent, site: PlannerSite): void {
    if (drag) return;
    const at = places.indexOf(model.sites.indexOf(site));
    const last = places.length - 1;
    const target =
      event.key === 'ArrowUp'
        ? at - 1
        : event.key === 'ArrowDown'
          ? at + 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (target === null || at < 0) return;
    event.preventDefault();
    if (target === at || target < 0 || target > last) {
      announce(
        `${name(site)} is already the ${event.key === 'ArrowUp' || event.key === 'Home' ? 'first' : 'last'} planned step`,
      );
      return;
    }
    commit(site, places[target]);
  }

  /** The place in the list of a row a dragged step can go to, or null. */
  function placeOf(row: HTMLElement): number | null {
    const index = shown.findIndex(
      (site) => site.site_id === row.dataset.planSite,
    );
    return index > 0 && shown[index].status === 'planned' ? index : null;
  }
  /**
   * The step moves as the pointer passes the middle of the next planned row
   * above or below it. Built and building rows are passed over: they keep
   * their places.
   */
  function follow(y: number): void {
    for (let guard = 0; drag && list && guard <= model.sites.length; guard++) {
      const id = drag.id;
      const rows = [
        ...list.querySelectorAll<HTMLElement>(':scope > li[data-plan-site]'),
      ];
      const at = rows.findIndex((row) => row.dataset.planSite === id);
      const below = rows.slice(at + 1).find((row) => placeOf(row) !== null);
      const above = rows
        .slice(0, Math.max(at, 0))
        .findLast((row) => placeOf(row) !== null);
      const middle = (row: HTMLElement) => {
        const box = row.getBoundingClientRect();
        return box.top + box.height / 2;
      };
      const next =
        below && y > middle(below)
          ? placeOf(below)
          : above && y < middle(above)
            ? placeOf(above)
            : null;
      if (at < 0 || next === null) return;
      drag = { ...drag, to: next };
      flushSync();
    }
  }
  /** Near the top or bottom of the window, the page scrolls on while dragging. */
  function scrollWhileDragging(): void {
    scrollFrame = 0;
    if (!drag) return;
    const edge = 48;
    const step =
      lastY < edge
        ? -Math.ceil((edge - lastY) / 4)
        : lastY > window.innerHeight - edge
          ? Math.ceil((lastY - window.innerHeight + edge) / 4)
          : 0;
    if (step) {
      window.scrollBy(0, step);
      follow(lastY);
    }
    scrollFrame = requestAnimationFrame(scrollWhileDragging);
  }
  function startDrag(
    event: PointerEvent,
    site: PlannerSite,
    index: number,
  ): void {
    if (
      drag ||
      !event.isPrimary ||
      (event.pointerType === 'mouse' && event.button !== 0)
    )
      return;
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    drag = {
      id: site.site_id,
      pointerId: event.pointerId,
      from: index,
      to: index,
    };
    lastY = event.clientY;
    if (typeof requestAnimationFrame === 'function')
      scrollFrame = requestAnimationFrame(scrollWhileDragging);
  }
  function dragMove(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    lastY = event.clientY;
    follow(lastY);
  }
  function stopDrag(): void {
    if (scrollFrame && typeof cancelAnimationFrame === 'function')
      cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    drag = null;
  }
  function drop(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { id, from, to } = drag;
    stopDrag();
    const site = model.sites.find((item) => item.site_id === id);
    if (site && to !== from) commit(site, to);
  }
  /** A cancelled drag (Escape, or the browser took the pointer) puts the step back. */
  function cancelDrag(event: PointerEvent): void {
    if (drag && event.pointerId === drag.pointerId) stopDrag();
  }
  function facilityOptions(site: PlannerSite, index: number): PlanFacilityV1[] {
    const location = site.body_ref
      ? locationById.get(site.body_ref)
      : undefined;
    return facilities.filter(
      (facility) =>
        (index !== 0 || facility.is_port) &&
        (!location || facilityFitsLocation(facility, location)),
    );
  }
</script>

<div
  id="plan-build-order"
  class="plan-pane build-order-pane"
  role="tabpanel"
  tabindex="-1"
  aria-labelledby="plan-tab-build-order"
  data-plan-build-order
  {hidden}
  inert={hidden}
>
  <div class="pane-heading">
    <h2 id="plan-order-title" tabindex="-1">Build order</h2>
    <span>{model.sites.length} sites</span>
    {#if onclose}<button type="button" onclick={onclose}>Close</button>{/if}
  </div>
  <div class="plan-filters" role="group" aria-label="Filter build order">
    {#each [['All', 'All'], ['BLOCKED', 'Blocked'], ['NEEDS_INFO', 'Needs info'], ['body', `On ${selectedBody ? shortBodyName(locationById.get(selectedBody)?.name ?? selectedBody, systemName) : 'selected body'}`]] as [value, label] (value)}
      <button
        type="button"
        aria-pressed={filter === value}
        disabled={value === 'body' && selectedBody === null}
        onclick={() => onfilter(value)}>{label}</button
      >
    {/each}
  </div>
  {#if !model.sites.length}<p class="plan-empty">
      Start with a Primary Port. Use + beside a body to choose a build.
    </p>{:else}<p id="plan-order-hint" class="order-hint plan-muted">
      Built and building sites count first, wherever they are in the list.
      Planned sites count next, from the top down. To change their order, drag a
      planned site by its handle, or select the handle and press the up or down
      arrow, Home or End.
    </p>{/if}
  {#if unplanned.length > 0 && onlink}
    <p class="docked-notice" role="status" data-testid="plan-docked-notice">
      {unplanned.length === 1
        ? 'Haul has read a construction site of yours here that is not in the plan yet:'
        : `Haul has read ${unplanned.length} construction sites of yours here that are not in the plan yet:`}
      <strong
        >{unplanned
          .map((site) => site.site_name ?? 'a site not named yet')
          .join(', ')}</strong
      >. On the step it is, press “Docked? Build it”.
    </p>
  {/if}
  <p class="plan-sr-only" aria-live="polite" aria-atomic="true">{moved}</p>
  {#if visible.length}
    <div class="build-order-head" aria-hidden="true">
      <span class="head-number">#</span>
      <span class="head-site">Build</span>
      <span class="step-points">
        <span>T2</span><span>T3</span><span>T2 after</span><span>T3 after</span>
      </span>
    </div>
  {/if}
  <ol class="build-order-list" class:dragging={drag !== null} bind:this={list}>
    {#each visible as site (site.site_id)}
      {@const index = shown.indexOf(site)}
      {@const step = steps.get(site.site_id)}
      {@const facility = facilityById.get(site.facility_id)}
      {@const locks = index === 0 ? primaryPortLocks(site) : null}
      {@const options = facilityOptions(site, index)}
      {@const nonCurrent = bodies
        ? nonCurrentLocation(bodies, site.body_ref)
        : null}
      {@const real = realSites
        ? siteOfStep(
            // The step's place in the plan itself: a row being dragged is
            // shown elsewhere for a moment.
            model.sites.findIndex(
              (planned) => planned.site_id === site.site_id,
            ),
            realSites,
            model.sites,
            joined,
          )
        : null}
      {@const fitting =
        realSites && real === null
          ? sitesForStep(site, realSites, model.sites, joined).fits.length
          : 0}
      {@const canLink =
        realSites !== null &&
        onlink !== undefined &&
        real === null &&
        // On every planned step: that is what the member goes and places.
        // On a step already marked as being built, only when Haul has a
        // site it could be, so the rows stay quiet.
        (site.status === 'planned' ||
          (site.status === 'building' && fitting > 0))}
      <li
        value={index + 1}
        class="build-step compact-step"
        class:selected={selectedSite === site.site_id}
        class:blocked={step?.result === 'BLOCKED'}
        class:dragging={drag?.id === site.site_id}
        id={`plan-step-${site.site_id}`}
        data-plan-site={site.site_id}
        tabindex="-1"
      >
        <div class="step-title">
          <span class="step-grip-cell"
            >{#if index > 0 && site.status === 'planned'}<button
                type="button"
                class="step-grip"
                data-step-grip
                aria-label={`Reorder ${name(site)}`}
                aria-describedby="plan-order-hint"
                title="Drag to change the order, or use the arrow keys"
                disabled={places.length < 2}
                onpointerdown={(event) => startDrag(event, site, index)}
                onpointermove={dragMove}
                onpointerup={drop}
                onpointercancel={cancelDrag}
                onlostpointercapture={cancelDrag}
                onkeydown={(event) => gripKey(event, site)}
                ><svg
                  viewBox="0 0 10 16"
                  width="10"
                  height="16"
                  aria-hidden="true"
                  focusable="false"
                  fill="currentColor"
                  >{#each [3, 8, 13] as y (y)}<circle
                      cx="3"
                      cy={y}
                      r="1.3"
                    /><circle cx="7" cy={y} r="1.3" />{/each}</svg
                ></button
              >{/if}</span
          >
          <span class="step-number">{index + 1}</span>
          <span class="step-state" title={site.status}
            ><PlanIcon kind={site.status} /><span class="plan-sr-only"
              >{site.status}</span
            ></span
          >
          <div class="step-site">
            <h3 title={name(site)}>{name(site)}</h3>
            {#if index === 0}<span class="plan-chip primary-label"
                >Primary Port</span
              >{/if}
            {#if real}<span
                class="plan-chip real-site"
                title={`${real.site_name ?? 'A site not named yet'}: ${progressText(real)}, ${asOf(real.read_at)}. This step follows that site. To unlink it, open Your sites.`}
                data-testid={`plan-real-site-${site.site_id}`}
                >{inGame(real)}</span
              >{:else if canLink}
              <!-- Beside the step's name, where the member looks once they
                   have placed it in the game, and where "In game: 62%" goes
                   once it is linked. -->
              <button
                type="button"
                class="docked-open"
                id={`plan-docked-${site.site_id}`}
                aria-expanded={asking === site.site_id}
                aria-label={`Docked? Build it: ${name(site)}`}
                title={fitting > 0
                  ? 'Haul has read a construction site of yours here that is not in the plan yet. Is it this step?'
                  : 'Placed this step in the game and docked at it? Link the real site to this step'}
                onclick={() =>
                  asking === site.site_id
                    ? void stopAsking(site.site_id)
                    : (asking = site.site_id)}
                data-testid={`plan-docked-${site.site_id}`}
                >Docked? Build it</button
              >{/if}
            <span
              class="step-description plan-muted"
              title={`${facility?.name ?? site.facility_id} · ${site.slot_kind} · ${locationName(site.body_ref)}`}
            >
              {described(site)}
            </span>
            {#if step}{#each TIERS as tier (tier)}{@const short = shortfall(
                  step,
                  tier,
                )}{#if short !== null}<span class="step-shortfall" class:stale
                    >{needs(short, tier)}</span
                  >{/if}{/each}{/if}
          </div>
          {#if !step}<span class="step-awaiting plan-muted"
              >Awaiting evaluation</span
            >{:else if !restatesStatus(site.status, step.result)}<span
              class="plan-chip evaluation-value"
              class:stale
              data-result={step.result}
              ><PlanIcon kind={step.result} /> {resultLabel[step.result]}</span
            >{/if}
        </div>
        <div class="step-detail-row">
          {#if step}
            <span
              class="step-points step-budget"
              class:stale={stale || drag !== null}
            >
              {#if step.result === 'IGNORED'}<span class="plan-sr-only"
                  >Not counted.</span
                >{:else}
                {#each TIERS as tier (tier)}
                  {@const title = cellTitle(step, facility, tier)}
                  <span
                    class="step-cell"
                    class:raised={raised(step, facility, tier)}
                    class:short={shortfall(step, tier) !== null}
                    data-tier={tier}
                    {title}
                    ><span aria-hidden="true">{pointsShown(step, tier)}</span
                    ><span class="plan-sr-only"
                      >{pointsSaid(step, tier)}{title ? ` ${title}.` : ''}</span
                    ></span
                  >
                {/each}
                {#each TIERS as tier (tier)}
                  <span
                    class="step-cell step-total"
                    class:negative={after(step, tier) < 0}
                    data-total={tier}
                    ><span aria-hidden="true">{signed(after(step, tier))}</span
                    ><span class="plan-sr-only"
                      >Tier {tier} total after: {signed(
                        after(step, tier),
                      )}.</span
                    ></span
                  >
                {/each}
              {/if}
            </span>
          {/if}
          <div class="step-actions">
            <button
              type="button"
              aria-label={`Move up ${name(site)}`}
              title={locks ? PRIMARY_PORT_PROTECTION : 'Move up'}
              disabled={!canMoveSite(model, site.site_id, 'up')}
              onclick={() => onmove(site.site_id, 'up')}
              ><span aria-hidden="true">↑</span></button
            >
            <button
              type="button"
              aria-label={`Move down ${name(site)}`}
              title={locks ? PRIMARY_PORT_PROTECTION : 'Move down'}
              disabled={!canMoveSite(model, site.site_id, 'down')}
              onclick={() => onmove(site.site_id, 'down')}
              ><span aria-hidden="true">↓</span></button
            >
            <button
              type="button"
              aria-label={`Why? ${name(site)}`}
              disabled={!step}
              onclick={() => onwhy(site.site_id)}>Why?</button
            >
          </div>
          <details class="step-edit">
            <summary aria-label={`Edit ${name(site)}`}
              >Edit<span class="plan-sr-only"> {name(site)}</span></summary
            >
            <div class="step-edit-fields">
              <label
                >Facility <select
                  aria-label={`Facility for step ${index + 1}`}
                  value={site.facility_id}
                  disabled={locks?.facility ?? false}
                  onchange={(event) => {
                    const chosen = facilityById.get(event.currentTarget.value);
                    if (chosen)
                      onupdate(site.site_id, {
                        facility_id: chosen.id,
                        slot_kind: facilitySlotKind(chosen),
                      });
                  }}
                >
                  {#if !options.some((item) => item.id === site.facility_id)}<option
                      value={site.facility_id}
                      disabled
                      >{facility?.name ?? site.facility_id} — choose a valid facility</option
                    >{/if}
                  {#each ['orbital', 'surface'] as kind (kind)}
                    {@const group = options.filter(
                      (option) => facilitySlotKind(option) === kind,
                    )}
                    {#if group.length}
                      <optgroup
                        label={kind === 'orbital' ? 'Orbital' : 'Surface'}
                      >
                        {#each group as option (option.id)}<option
                            value={option.id}>{option.name}</option
                          >{/each}
                      </optgroup>
                    {/if}
                  {/each}
                </select></label
              >
              <label
                >Name <input
                  maxlength="64"
                  aria-label={`Name for step ${index + 1}`}
                  value={site.name}
                  oninput={(event) =>
                    onupdate(site.site_id, { name: event.currentTarget.value })}
                /></label
              >
              <label
                >Status <select
                  aria-label={`Status for step ${index + 1}`}
                  disabled={locks?.status ?? false}
                  value={site.status}
                  onchange={(event) => {
                    const status = event.currentTarget
                      .value as PlannerSite['status'];
                    // Demolished in the game, and Haul still lists the
                    // site: ask, under the step, whether to take it off.
                    if (
                      status === 'demolished' &&
                      real?.state === 'building' &&
                      onoffhaul
                    )
                      leaving = { stepId: site.site_id, site: real };
                    else if (leaving?.stepId === site.site_id) leaving = null;
                    onupdate(site.site_id, { status });
                  }}
                >
                  {#each locks?.allowedStatuses ?? ['planned', 'building', 'complete', 'demolished'] as status (status)}<option
                      value={status}>{status}</option
                    >{/each}
                </select></label
              >
              <label
                >Move to body <select
                  aria-label={`Body for step ${index + 1}`}
                  disabled={locks?.body ?? false}
                  value={site.body_ref ?? ''}
                  onchange={(event) =>
                    onupdate(site.site_id, {
                      body_ref: event.currentTarget.value || null,
                    })}
                >
                  {#if nonCurrent}<option value={site.body_ref} disabled
                      >{locationName(site.body_ref)} — location no longer current</option
                    >{/if}
                  <option value="">Unplaced</option
                  >{#each moveOptions(site) as location (location.body_ref)}<option
                      value={location.body_ref}
                      >{shortBodyName(location.name, systemName)}</option
                    >{/each}
                </select></label
              >
              {#if locks?.remove}<p>{PRIMARY_PORT_PROTECTION}</p>{:else}<button
                  type="button"
                  class="remove-build"
                  aria-label={`Remove ${name(site)}`}
                  onclick={() => onremove(site.site_id)}>Remove build</button
                >{/if}
            </div>
          </details>
          {#if asking === site.site_id && canLink && realSites}
            <DockedBuildIt
              step={site}
              {index}
              label={name(site)}
              sites={realSites}
              planSites={model.sites}
              {joined}
              looking={lookingForSites}
              onlink={(found, patch) => {
                onlink?.(site.site_id, found.market_id);
                if (Object.keys(patch).length > 0)
                  onupdate(site.site_id, patch);
                asking = null;
              }}
              {onlook}
              onclose={() => void stopAsking(site.site_id)}
            />
          {/if}
          {#if leaving?.stepId === site.site_id && onoffhaul}
            {@const gone = leaving.site}
            <TakeOffHaul
              site={gone}
              onyes={() => onoffhaul(gone.market_id)}
              onclose={() => (leaving = null)}
            />
          {/if}
        </div>
      </li>
    {/each}
  </ol>
  {#if model.sites.length && !visible.length}<p>
      No builds match this filter.
    </p>{/if}
  {#if evaluation && model.sites.length}
    <p class="build-order-total" class:stale data-testid="build-order-total">
      <span
        >Total after the plan: <span
          class:negative={evaluation.after_plan.t2 < 0}
          >T2 {signed(evaluation.after_plan.t2)}</span
        >
        ·
        <span class:negative={evaluation.after_plan.t3 < 0}
          >T3 {signed(evaluation.after_plan.t3)}</span
        ></span
      >
    </p>
  {/if}
</div>

<svelte:window
  onkeydown={(event) => {
    if (drag && event.key === 'Escape') {
      event.preventDefault();
      stopDrag();
    }
  }}
/>

<style>
  .build-order-pane {
    /* The rows line up as columns, like a table, while there is room. */
    container: build-order / inline-size;
    --grip: 1.75rem;
    --change: 2.75rem;
    --cell: 2.75rem;
    --points: calc(2 * var(--change) + 2 * var(--cell) + 0.75rem);
    --order-columns: var(--grip) 1.5rem 1rem minmax(0, 1fr) 6rem var(--points)
      6.5rem 2.5rem;
  }
  .order-hint {
    margin: 0 0 0.35rem;
    font-size: 0.7rem;
    line-height: 1.35;
  }
  .build-order-list {
    margin: 0;
  }
  .build-order-list.dragging {
    user-select: none;
    -webkit-user-select: none;
    cursor: grabbing;
  }
  .build-order-head,
  .compact-step {
    display: grid;
    grid-template-columns: var(--order-columns);
    align-items: center;
    column-gap: 0.25rem;
    row-gap: 0.125rem;
    padding: 0.125rem 0.25rem;
    border: 1px solid transparent;
  }
  .build-order-head {
    color: var(--text-muted);
    font-size: 0.65rem;
    line-height: 1.2;
  }
  .head-number {
    grid-column: 2;
    text-align: center;
  }
  .head-site {
    grid-column: 4;
  }
  .build-order-head .step-points {
    grid-column: 6;
  }
  .compact-step {
    border-color: var(--line);
    border-radius: var(--radius-sm);
    margin-top: 0.125rem;
    scroll-margin-top: 0.5rem;
    font-size: 0.7rem;
    line-height: 1.25;
  }
  .build-step.selected {
    border-color: var(--neon);
  }
  .build-step.dragging {
    position: relative;
    z-index: 1;
    border-color: var(--neon);
    background: var(--panel-raised);
    box-shadow: var(--line-glow);
  }
  .step-title,
  .step-detail-row {
    display: contents;
  }
  .step-grip-cell {
    grid-column: 1;
    display: flex;
  }
  .step-number {
    grid-column: 2;
    display: grid;
    place-items: center;
    width: 1.25rem;
    height: 1.25rem;
    justify-self: center;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    font-size: 0.7rem;
    font-variant-numeric: tabular-nums;
  }
  .step-state {
    grid-column: 3;
    display: flex;
    justify-content: center;
  }
  .step-site {
    grid-column: 4;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: 0.25rem;
    min-width: 0;
  }
  .step-site h3 {
    flex: 0 1 auto;
    min-width: 2rem;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.75rem;
    line-height: 1.2;
  }
  .primary-label {
    flex: 0 0 auto;
    color: var(--accent);
    font-size: 0.7rem;
  }
  .step-description {
    /* Where room is short the description is cut first; what is left of
       the line goes on a second one rather than cutting the name. */
    flex: 1 1 0;
    min-width: 4rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .step-shortfall {
    flex: 0 0 auto;
    margin-left: auto;
    color: var(--danger);
    font-weight: 700;
    white-space: nowrap;
  }
  .evaluation-value,
  .step-awaiting {
    grid-column: 5;
    display: flex;
    align-items: center;
    gap: 0.25rem;
    justify-self: start;
    max-width: 100%;
    overflow: hidden;
    white-space: nowrap;
  }
  .step-awaiting {
    grid-column: 5 / 7;
  }
  .step-points {
    grid-column: 6;
    display: grid;
    grid-template-columns: var(--change) var(--change) var(--cell) var(--cell);
    column-gap: 0.25rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .step-points > :nth-child(3) {
    border-left: 1px solid var(--line);
  }
  .step-cell {
    white-space: nowrap;
  }
  .step-cell.raised {
    color: var(--warn);
    font-weight: 700;
  }
  .step-cell.short {
    color: var(--danger);
    font-weight: 700;
  }
  .step-actions {
    grid-column: 7;
    display: flex;
    justify-content: flex-end;
    gap: 0.25rem;
  }
  .step-grip,
  .step-actions button,
  .step-edit summary {
    box-sizing: border-box;
    display: inline-flex;
    justify-content: center;
    align-items: center;
    min-width: 1.5rem;
    min-height: 1.5rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: var(--panel-raised);
    padding: 0.125rem 0.25rem;
    font-size: 0.7rem;
    line-height: 1.25;
    cursor: pointer;
  }
  .docked-open {
    flex-shrink: 0;
    box-sizing: border-box;
    min-height: 1.25rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: var(--panel-raised);
    padding: 0 0.45rem;
    color: inherit;
    font-size: inherit;
    line-height: 1.25;
    white-space: nowrap;
    cursor: pointer;
  }
  .docked-open:hover,
  .docked-open[aria-expanded='true'] {
    border-color: var(--accent);
    color: var(--accent);
  }
  .docked-notice {
    margin: 0.35rem 0 0;
    padding: 0.4rem 0.6rem;
    border: 1px solid var(--accent);
    border-radius: var(--radius-sm);
    background: var(--panel-raised);
    font-size: 0.8rem;
    line-height: 1.35;
  }
  .real-site {
    flex-shrink: 0;
    padding: 0.1rem 0.3rem;
    font-size: inherit;
    line-height: inherit;
    white-space: nowrap;
  }
  .step-grip {
    border-color: transparent;
    background: transparent;
    color: var(--text-muted);
    cursor: grab;
    /* A finger on the handle drags the row instead of scrolling the page. */
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }
  .step-grip:hover:not(:disabled) {
    border-color: var(--line-strong);
    color: var(--text);
  }
  .step-grip:disabled {
    cursor: default;
    opacity: 0.5;
  }
  .build-order-list.dragging .step-grip {
    cursor: grabbing;
  }
  .step-edit {
    grid-column: 8;
    min-width: 0;
    justify-self: end;
  }
  .step-edit[open] {
    grid-column: 1 / -1;
    justify-self: stretch;
  }
  .step-edit summary {
    position: relative;
    list-style: none;
  }
  .step-edit[open] > summary {
    /* Open, it stays at the right, under where it was. */
    display: flex;
    margin-left: auto;
    width: fit-content;
  }
  .step-edit summary::-webkit-details-marker {
    display: none;
  }
  .step-edit summary:hover {
    border-color: var(--line-strong);
    box-shadow: var(--line-glow);
  }
  .step-edit-fields {
    border-top: 1px solid var(--line);
    margin-top: 0.5rem;
    padding: 0 0.25rem 0.25rem;
    font-size: 0.8rem;
  }
  .step-edit label {
    display: grid;
    gap: 0.35rem;
    margin: 0.7rem 0;
    font-size: 0.85rem;
  }
  .step-edit select {
    width: 100%;
  }
  .build-order-total {
    display: flex;
    justify-content: flex-end;
    margin: 0.35rem 0 0;
    /* Ends under the running totals. */
    padding-right: calc(0.25rem + 1px + 6.5rem + 2.5rem + 0.5rem);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
  }
  @media (pointer: coarse) {
    .build-order-pane {
      --grip: 2.25rem;
    }
    .step-grip {
      min-width: 2.25rem;
      min-height: 2.25rem;
    }
  }
  /* Narrow: the figures, buttons and Edit go on a line under the name. */
  @container build-order (max-width: 42rem) {
    .compact-step,
    .build-order-head {
      --change: 2rem;
      grid-template-columns: var(--grip) 1.5rem 1rem minmax(0, 1fr) auto;
    }
    .head-number,
    .head-site {
      display: none;
    }
    .build-order-head .step-points {
      grid-column: 1 / -1;
    }
    .step-site {
      flex-wrap: wrap;
    }
    .step-site h3 {
      /* The name keeps the first line with its number and wraps rather than being cut. */
      white-space: normal;
      overflow-wrap: anywhere;
    }
    .step-description {
      flex: 0 1 auto;
      white-space: normal;
    }
    .step-shortfall {
      margin-left: 0;
      white-space: normal;
    }
    .step-awaiting {
      grid-column: 5;
    }
    .step-detail-row {
      grid-column: 1 / -1;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.25rem;
      min-width: 0;
    }
    .step-actions {
      margin-left: auto;
    }
    .step-edit[open] {
      flex-basis: 100%;
    }
    .build-order-total {
      justify-content: flex-start;
      padding-right: 0;
    }
  }
</style>
