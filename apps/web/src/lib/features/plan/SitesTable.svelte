<script lang="ts">
  // System layout as a table: one row per site, for changing many sites
  // quickly (Raven Colonial's sites table). Every change goes through the
  // plan's own rules (updateSite, removeSite and the Primary Port locks in
  // model.ts), as the site's card does; the table adds none.
  import { tick } from 'svelte';
  import { ask } from '$lib/components/kit/ask';
  import { Trash2 } from '@lucide/svelte';
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
  } from '$lib/api';
  import { economyColour } from './economy-presentation';
  import {
    facilityFitsLocation,
    locationLabel,
    nonCurrentLocation,
    placeName,
    type PlannerLocation,
  } from './locations';
  import {
    facilitySlotKind,
    primaryPortLocks,
    PRIMARY_PORT_PROTECTION,
    type PlannerModel,
    type PlannerSite,
  } from './model';
  import PlanIcon from './PlanIcon.svelte';
  import { restatesStatus, resultLabel } from './presentation';
  import { facilityOptionLabel, facilityShortName } from './facility-names';
  import { STATUS_LABELS } from './site-card';
  import {
    DEFAULT_SITES_SORT,
    nextSitesSort,
    sortSites,
    stepPoints,
    type SitesSortKey,
  } from './sites-table';

  type Patch = Partial<
    Pick<
      PlannerSite,
      'name' | 'status' | 'body_ref' | 'facility_id' | 'slot_kind'
    >
  >;
  let {
    model,
    facilities,
    locations,
    bodies,
    systemName,
    evaluation,
    stale,
    selectedSite = null,
    economy,
    onupdate,
    onremove,
    onselectsite,
    onshowbodies,
  }: {
    model: PlannerModel;
    facilities: PlanFacilityV1[];
    /** The bodies and belts, in the order the body list shows them. */
    locations: PlannerLocation[];
    bodies: PlanBodiesV1;
    systemName: string;
    evaluation: PlanEvaluationV1 | null;
    stale: boolean;
    /** The site whose card is open. */
    selectedSite?: string | null;
    /** The colour square for a site, as its tile in the body list has. */
    economy: (site: PlannerSite) => { name: string; label: string } | null;
    onupdate: (id: string, patch: Patch) => void;
    onremove: (id: string) => boolean | void;
    /** Opens (or, pressed again, closes) the site's card. */
    onselectsite: (id: string) => void;
    /** Goes back to the body list, where a build is added. */
    onshowbodies: () => void;
  } = $props();

  const id = $props.id();
  const STATUSES: PlannerSite['status'][] = [
    'planned',
    'building',
    'complete',
    'demolished',
  ];
  /** The headings a member can sort by. */
  const SORT_LABELS: Record<SitesSortKey, string> = {
    body: 'Body',
    name: 'Name',
    facility: 'Facility',
    status: 'Status',
  };
  type Column = SitesSortKey | 'step' | 'result' | 'points' | 'remove';
  /** At a desk: each build by its body, as on Raven Colonial. */
  const DESK_COLUMNS: Column[] = [
    'step',
    'body',
    'name',
    'facility',
    'status',
    'result',
    'points',
    'remove',
  ];
  /** On a phone the first screen holds what a member changes most: the
   * step, name, facility and status. The rest follow, off to the side. */
  const PHONE_COLUMNS: Column[] = [
    'step',
    'name',
    'facility',
    'status',
    'body',
    'result',
    'points',
    'remove',
  ];
  function sortable(column: Column): column is SitesSortKey {
    return column in SORT_LABELS;
  }
  let phone = $state(false);
  $effect(() => {
    const query = window.matchMedia?.('(width > 40rem)');
    if (!query) return;
    const update = () => (phone = !query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  });
  const columns = $derived(phone ? PHONE_COLUMNS : DESK_COLUMNS);
  let sort = $state(DEFAULT_SITES_SORT);
  let editing = $state<string | null>(null);
  let draft = $state('');
  let said = $state('');
  let wrap = $state<HTMLDivElement>();

  const facilityById = $derived(
    new Map(facilities.map((facility) => [facility.id, facility])),
  );
  const locationById = $derived(
    new Map(locations.map((location) => [location.body_ref, location])),
  );
  const steps = $derived(
    new Map(evaluation?.steps.map((step) => [step.site_id, step]) ?? []),
  );
  const rows = $derived(
    sortSites(model.sites, sort, {
      bodyOrder: new Map(
        locations.map((location, at) => [location.body_ref, at]),
      ),
      name: siteName,
      facility: (site) => {
        const facility = facilityById.get(site.facility_id);
        return facility
          ? facilityOptionLabel(facility, facilities)
          : site.facility_id;
      },
    }),
  );

  /** What the facility is called here, as in the picker: "Military outpost". */
  function facilityWords(site: PlannerSite): string {
    const facility = facilityById.get(site.facility_id);
    return facility
      ? facilityShortName(facility, facilities)
      : site.facility_id;
  }

  function siteName(site: PlannerSite): string {
    return site.name || facilityWords(site);
  }

  function facilityOptions(site: PlannerSite, index: number): PlanFacilityV1[] {
    const location = site.body_ref
      ? locationById.get(site.body_ref)
      : undefined;
    return facilities.filter(
      (option) =>
        // The Primary Port must stay a port, and a site keeps to what fits
        // where it is; move it first to build something else.
        (index !== 0 || option.is_port) &&
        (!location || facilityFitsLocation(option, location)),
    );
  }

  function bodyOptions(site: PlannerSite): PlannerLocation[] {
    const facility = facilityById.get(site.facility_id);
    return locations.filter(
      (option) =>
        option.body_ref === site.body_ref ||
        !facility ||
        facilityFitsLocation(facility, option),
    );
  }

  function sortBy(key: SitesSortKey): void {
    sort = nextSitesSort(sort, key);
  }

  function find(selector: string): HTMLElement | null {
    return wrap?.querySelector<HTMLElement>(selector) ?? null;
  }

  async function startEditing(site: PlannerSite): Promise<void> {
    draft = site.name;
    editing = site.site_id;
    await tick();
    const input = find(`[data-name-input="${site.site_id}"]`);
    if (input instanceof HTMLInputElement) {
      input.focus();
      input.select();
    }
  }

  async function stopEditing(site: PlannerSite, save: boolean): Promise<void> {
    const name = draft.trim();
    editing = null;
    if (save && name !== site.name) onupdate(site.site_id, { name });
    await tick();
    find(`[data-rename="${site.site_id}"]`)?.focus();
  }

  function nameKeydown(event: KeyboardEvent, site: PlannerSite): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void stopEditing(site, true);
    } else if (event.key === 'Escape') {
      // Only the name editing stops: nothing else that Escape closes.
      event.preventDefault();
      event.stopPropagation();
      void stopEditing(site, false);
    }
  }

  async function remove(site: PlannerSite, index: number): Promise<void> {
    const title = siteName(site);
    const agreed = await ask({
      title: `Remove step ${index + 1}, ${title}, from the plan?`,
      words: 'It goes from the build order too.',
      yes: 'Remove it',
    });
    if (!agreed) return;
    // Focus goes to the row that takes this one's place, or the one above.
    const at = rows.findIndex((row) => row.site.site_id === site.site_id);
    const next = rows[at + 1] ?? rows[at - 1];
    onremove(site.site_id);
    await tick();
    if (model.sites.some((item) => item.site_id === site.site_id)) return;
    said = '';
    await tick();
    said = `${title} removed from the plan.`;
    const target = next
      ? (find(`[data-remove="${next.site.site_id}"]`) ??
        find(`[data-plan-tile="${next.site.site_id}"]`))
      : null;
    (target ?? wrap)?.focus({ preventScroll: true });
  }
</script>

<div class="sites-table" data-plan-sites-table>
  <p class="plan-sr-only" role="status" aria-live="polite" aria-atomic="true">
    {said}
  </p>
  {#if !model.sites.length}
    <p class="plan-empty sites-empty">
      No builds yet. Add one with + on a body.
      <button type="button" onclick={onshowbodies}>Show the bodies</button>
    </p>
  {:else}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to scroll the table sideways on narrow screens.) -->
    <div
      bind:this={wrap}
      class="sites-table-wrap"
      role="region"
      aria-labelledby={`${id}-caption`}
      tabindex="0"
    >
      <table>
        <caption id={`${id}-caption`} class="plan-sr-only">
          Builds in the plan, one row each. Press a heading to sort by it.
        </caption>
        <thead>
          <tr>
            {#each columns as column (column)}
              {#if column === 'step'}
                <th scope="col" class="col-step">Step</th>
              {:else if sortable(column)}
                <th
                  scope="col"
                  data-column={column}
                  aria-sort={sort.key === column
                    ? sort.descending
                      ? 'descending'
                      : 'ascending'
                    : undefined}
                >
                  <button
                    type="button"
                    class="sort-button"
                    title={`Sort by ${SORT_LABELS[column].toLowerCase()}`}
                    onclick={() => sortBy(column)}
                    >{SORT_LABELS[column]}<span
                      class="sort-caret"
                      aria-hidden="true"
                      >{sort.key === column
                        ? sort.descending
                          ? '▼'
                          : '▲'
                        : ''}</span
                    ></button
                  >
                </th>
              {:else if column === 'result'}
                <th scope="col" data-column="result">Result</th>
              {:else if column === 'points'}
                <th scope="col" class="col-points" data-column="points"
                  >Points</th
                >
              {:else}
                <th scope="col" data-column="remove"
                  ><span class="plan-sr-only">Remove</span></th
                >
              {/if}
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each rows as { site, index, groupStart } (site.site_id)}
            {@const step = steps.get(site.site_id)}
            {@const facility = facilityById.get(site.facility_id)}
            {@const locks = index === 0 ? primaryPortLocks(site) : null}
            {@const options = facilityOptions(site, index)}
            {@const nonCurrent = nonCurrentLocation(bodies, site.body_ref)}
            {@const square = economy(site)}
            {@const title = siteName(site)}
            {@const chosen = selectedSite === site.site_id}
            {@const slotWord =
              site.slot_kind === 'surface' ? 'Surface' : 'Orbital'}
            <tr
              class:planned={site.status === 'planned'}
              class:demolished={site.status === 'demolished'}
              class:group-start={groupStart}
              class:selected={chosen}
              data-plan-row={site.site_id}
            >
              {#each columns as column (column)}
                {#if column === 'step'}
                  <td class="col-step">
                    <button
                      type="button"
                      class="sites-step"
                      aria-label={`Step ${index + 1}${index === 0 ? ', Primary Port' : ''}: open its card`}
                      title="Open its card"
                      aria-pressed={chosen}
                      onclick={() => onselectsite(site.site_id)}
                      >{#if index === 0}<span aria-hidden="true">★</span
                        >{/if}{index + 1}</button
                    >
                  </td>
                {:else if column === 'body'}
                  <td class="col-body">
                    <select
                      aria-label={`Body for step ${index + 1}`}
                      value={site.body_ref ?? ''}
                      disabled={locks?.body ?? false}
                      title={locks?.body ? PRIMARY_PORT_PROTECTION : undefined}
                      aria-describedby={locks?.body
                        ? `${id}-protection`
                        : undefined}
                      onchange={(event) =>
                        onupdate(site.site_id, {
                          body_ref: event.currentTarget.value || null,
                        })}
                    >
                      {#if nonCurrent}<option value={site.body_ref} disabled
                          >{locationLabel(
                            site.body_ref,
                            locations,
                            bodies,
                            systemName,
                          )}</option
                        >{/if}
                      <option value="">Unplaced</option>
                      {#each bodyOptions(site) as option (option.body_ref)}<option
                          value={option.body_ref}
                          >{placeName(option, systemName)}</option
                        >{/each}
                    </select>
                  </td>
                {:else if column === 'name'}
                  <th scope="row" class="col-name">
                    {#if editing === site.site_id}
                      <div class="name-edit">
                        <input
                          bind:value={draft}
                          maxlength="64"
                          aria-label={`Name for step ${index + 1}`}
                          placeholder={facilityWords(site)}
                          data-name-input={site.site_id}
                          onkeydown={(event) => nameKeydown(event, site)}
                        />
                        <button
                          type="button"
                          aria-label="Save the name"
                          title="Save the name"
                          onclick={() => stopEditing(site, true)}
                          ><span aria-hidden="true">✓</span></button
                        >
                        <button
                          type="button"
                          aria-label="Cancel"
                          title="Cancel"
                          onclick={() => stopEditing(site, false)}
                          ><span aria-hidden="true">✕</span></button
                        >
                      </div>
                    {:else}
                      <div class="name-cell">
                        <button
                          type="button"
                          class="sites-name"
                          class:unnamed={!site.name}
                          title="Open its card"
                          aria-pressed={chosen}
                          data-plan-tile={site.site_id}
                          onclick={() => onselectsite(site.site_id)}
                          >{title}</button
                        >
                        <button
                          type="button"
                          class="sites-rename"
                          aria-label={`Change the name of step ${index + 1}`}
                          title="Change the name"
                          data-rename={site.site_id}
                          onclick={() => startEditing(site)}
                          ><span aria-hidden="true">✎</span></button
                        >
                      </div>
                    {/if}
                  </th>
                {:else if column === 'facility'}
                  <td class="col-facility">
                    <div class="facility-cell">
                      <span class="slot-kind" title={slotWord}
                        ><PlanIcon kind={site.slot_kind} /><span
                          class="plan-sr-only">{slotWord}</span
                        ></span
                      >{#if square}<span
                          class="economy-square"
                          class:stale
                          role="img"
                          aria-label={square.label}
                          title={square.label}
                          data-economy={square.name}
                          style:--economy-colour={economyColour(square.name)}
                        ></span>{/if}
                      <select
                        aria-label={`Facility for step ${index + 1}`}
                        value={site.facility_id}
                        disabled={locks?.facility ?? false}
                        title={locks?.facility
                          ? PRIMARY_PORT_PROTECTION
                          : undefined}
                        aria-describedby={locks?.facility
                          ? `${id}-protection`
                          : undefined}
                        onchange={(event) => {
                          const picked = facilityById.get(
                            event.currentTarget.value,
                          );
                          if (picked)
                            onupdate(site.site_id, {
                              facility_id: picked.id,
                              slot_kind: facilitySlotKind(picked),
                            });
                        }}
                      >
                        {#if !options.some((option) => option.id === site.facility_id)}<option
                            value={site.facility_id}
                            disabled
                            >{facility
                              ? facilityOptionLabel(
                                  facility,
                                  facilities,
                                  site.layout,
                                )
                              : site.facility_id} (choose one that fits)</option
                          >{/if}
                        {#each ['orbital', 'surface'] as kind (kind)}
                          {@const group = options.filter(
                            (option) => facilitySlotKind(option) === kind,
                          )}
                          {#if group.length}
                            <optgroup
                              label={kind === 'orbital' ? 'Orbital' : 'Surface'}
                            >
                              <!-- The site's own facility with its layout:
                                   "Refinery (Silenus) · T2". -->
                              {#each group as option (option.id)}<option
                                  value={option.id}
                                  >{facilityOptionLabel(
                                    option,
                                    facilities,
                                    option.id === site.facility_id
                                      ? site.layout
                                      : undefined,
                                  )}</option
                                >{/each}
                            </optgroup>
                          {/if}
                        {/each}
                      </select>
                    </div>
                  </td>
                {:else if column === 'status'}
                  <td class="col-status">
                    <select
                      aria-label={`Status for step ${index + 1}`}
                      value={site.status}
                      disabled={locks?.status ?? false}
                      title={locks?.status
                        ? PRIMARY_PORT_PROTECTION
                        : undefined}
                      aria-describedby={locks?.status
                        ? `${id}-protection`
                        : undefined}
                      onchange={(event) =>
                        onupdate(site.site_id, {
                          status: event.currentTarget
                            .value as PlannerSite['status'],
                        })}
                    >
                      {#each locks?.allowedStatuses ?? STATUSES as status (status)}<option
                          value={status}>{STATUS_LABELS[status]}</option
                        >{/each}
                    </select>
                  </td>
                {:else if column === 'result'}
                  <td
                    class="col-result"
                    class:stale={stale && !!step}
                    data-result={step?.result}
                  >
                    {#if !step}<span class="plan-muted">Not checked yet</span
                      >{:else if restatesStatus(site.status, step.result)}<span
                        aria-hidden="true">-</span
                      ><span class="plan-sr-only"
                        >{resultLabel[step.result]}</span
                      >{:else}<PlanIcon kind={step.result} />
                      {resultLabel[step.result]}{/if}
                  </td>
                {:else if column === 'points'}
                  <td class="col-points" class:stale={stale && !!step}>
                    {#if step}{@const shown = stepPoints(step)}<span
                        aria-hidden="true">{shown.shown}</span
                      ><span class="plan-sr-only">{shown.said}</span>{/if}
                  </td>
                {:else}
                  <td class="col-remove">
                    {#if locks}<span
                        class="plan-muted"
                        title={PRIMARY_PORT_PROTECTION}
                        ><span aria-hidden="true">-</span><span
                          class="plan-sr-only"
                          >The Primary Port can't be removed</span
                        ></span
                      >{:else}<button
                        type="button"
                        class="sites-remove"
                        aria-label={`Remove build, step ${index + 1}, ${title}`}
                        title="Remove this build"
                        data-remove={site.site_id}
                        onclick={() => remove(site, index)}
                        ><Trash2 size={16} aria-hidden="true" /><span
                          >Remove build</span
                        ></button
                      >{/if}
                  </td>
                {/if}
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="plan-muted sites-note">
      <span id={`${id}-protection`}
        ><span aria-hidden="true">★</span> {PRIMARY_PORT_PROTECTION}</span
      >
      {#if model.sites[0].status !== 'planned'}If this was not the first port,
        say so on its card.{/if}
    </p>
  {/if}
</div>

<style>
  .sites-table {
    container: sites / inline-size;
    display: grid;
    /* Without this the table's own width would widen the column, and the
       page with it. */
    grid-template-columns: minmax(0, 1fr);
    gap: 0.4rem;
    min-width: 0;
  }
  .sites-empty {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin: 0.5rem 0;
  }
  .sites-note {
    margin: 0;
    font-size: 0.75rem;
  }
  /* On a narrow screen the table scrolls sideways in its own box; the page
     does not. */
  .sites-table-wrap {
    /* Holds the words kept for screen readers too: placed out of the flow,
       they would otherwise widen the page from the far side of the table. */
    position: relative;
    min-width: 0;
    max-width: 100%;
    overflow-x: auto;
  }
  .sites-table-wrap:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }
  th,
  td {
    padding: 0.2rem 0.3rem;
    border-bottom: 1px solid var(--line);
    text-align: left;
    vertical-align: middle;
    white-space: nowrap;
    overflow-wrap: normal;
  }
  thead th {
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 650;
  }
  tbody th {
    font-weight: 400;
  }
  tbody tr:nth-child(even) {
    background: color-mix(in srgb, var(--panel-raised) 45%, transparent);
  }
  /* Where the body (facility, status) changes, as on Raven Colonial. */
  tbody tr.group-start > * {
    border-top: 1px dotted var(--line-strong);
  }
  tr.planned {
    font-style: italic;
  }
  tr.demolished {
    color: var(--text-muted);
  }
  /* The row whose card is open: a bar down its side. */
  tr.selected > :first-child {
    box-shadow: inset 3px 0 0 var(--neon);
  }
  :global(.plan-workspace) .sites-table select,
  :global(.plan-workspace) .sites-table input {
    padding: 0.15rem 0.3rem;
    font-size: 0.78rem;
  }
  :global(.plan-workspace) .sites-table select:disabled {
    border-style: dashed;
    color: var(--text-muted);
    cursor: not-allowed;
  }
  :global(.plan-workspace) .sort-button {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.15rem 0.2rem;
    border-color: transparent;
    background: transparent;
    color: inherit;
    font-weight: 650;
  }
  :global(.plan-workspace) .sort-button:hover {
    color: var(--text);
  }
  .sort-caret {
    min-width: 0.6rem;
    color: var(--neon-hi);
    font-size: 0.75rem;
  }
  :global(.plan-workspace) .sites-step,
  :global(.plan-workspace) .sites-name,
  :global(.plan-workspace) .sites-rename {
    padding: 0.15rem 0.3rem;
    border-color: transparent;
    background: transparent;
    text-align: left;
  }
  :global(.plan-workspace) .sites-step {
    min-width: 2.25rem;
    font-weight: 650;
  }
  :global(.plan-workspace) .sites-name {
    max-width: 14rem;
    overflow: hidden;
    font-weight: 650;
    text-overflow: ellipsis;
  }
  :global(.plan-workspace) .sites-name.unnamed {
    color: var(--text-muted);
    font-weight: 400;
  }
  :global(.plan-workspace) :is(.sites-step, .sites-name)[aria-pressed='true'] {
    border-color: var(--neon);
  }
  :global(.plan-workspace) .sites-rename {
    color: var(--neon-hi);
  }
  /* Quiet on every row; red where it is pointed at. */
  :global(.plan-workspace) .sites-remove {
    padding: 0.15rem 0.45rem;
    border-color: transparent;
    background: transparent;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  :global(.plan-workspace) .sites-remove:is(:hover, :focus-visible) {
    border-color: var(--danger);
    color: var(--danger);
  }
  :global(.plan-workspace) .sites-table .col-body select {
    max-width: 11rem;
  }
  .sites-remove > :global(svg) {
    display: none;
  }
  /* Less room than all of it takes: a bin for "Remove build", and shorter
     boxes, before the table has to scroll. */
  @container sites (max-width: 66rem) {
    .sites-remove > :global(svg) {
      display: block;
    }
    .sites-remove > span {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
  @container sites (max-width: 60rem) {
    :global(.plan-workspace) .sites-name {
      max-width: 8.5rem;
    }
    :global(.plan-workspace) .sites-table .col-body select {
      max-width: 7rem;
    }
    :global(.plan-workspace) .sites-table .col-facility select {
      max-width: 9.5rem;
    }
  }
  /* On a phone, the name and facility stay narrow enough for the status to
     be on the first screen too. */
  @media (max-width: 40rem) {
    :global(.plan-workspace) .sites-name {
      max-width: 8.5rem;
    }
    :global(.plan-workspace) .sites-table .col-facility select {
      max-width: 9.5rem;
    }
  }
  .name-cell,
  .name-edit,
  .facility-cell {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }
  .name-edit input {
    width: 10rem;
  }
  .slot-kind {
    display: inline-flex;
    color: var(--text-muted);
  }
  /* A build's economy, as on its tile: a small square in its colour. */
  .economy-square {
    display: inline-block;
    flex: 0 0 10px;
    width: 10px;
    height: 10px;
    border: 1px solid var(--bg-void);
    border-radius: 2px;
    background: var(--economy-colour, var(--text-muted));
  }
  .col-result[data-result='BLOCKED'] {
    color: var(--accent);
  }
  .col-points {
    text-align: right;
  }
  .col-remove {
    text-align: right;
  }
</style>
