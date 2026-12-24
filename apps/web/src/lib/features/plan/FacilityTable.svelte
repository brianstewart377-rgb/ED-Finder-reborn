<script lang="ts">
  // Every facility of the catalogue side by side, as Raven Colonial's big
  // table of build types: opened by "Compare all" in the facility picker.
  // A table this wide does not fit the page's 34rem side panels, so it is a
  // modal dialog (the browser's own), over the page and the picker. It is for
  // reading; where the picker is open for a body, a facility that can go on
  // that body can be added from its row.
  import type { PlanFacilityV1 } from '$lib/api';
  import {
    isTopmostPopout,
    registerPopout,
  } from '$lib/components/popout-stack';
  import {
    DEFAULT_FACILITY_SORT,
    economyChoices,
    facilityTableRows,
    filterFacilityRows,
    nextFacilitySort,
    sortFacilityRows,
    type FacilitySortKey,
    type FacilityTableRow,
    type FacilityWhere,
  } from './facility-table';
  import { facilityFitsLocation, type PlannerLocation } from './locations';
  import { STAT_SHORT } from './picker-details';
  import { STAT_ROWS } from './stats-presentation';

  let {
    facilities,
    location,
    place = location?.name,
    canAdd = () => true,
    onadd,
    onclose,
  }: {
    facilities: PlanFacilityV1[];
    /** The body the picker is open for. Without it, nothing can be added. */
    location?: PlannerLocation;
    /** That body in words. */
    place?: string;
    /** Whether the plan can take this facility now (the picker's own rule:
     *  the 300-site limit, and a port first). */
    canAdd?: (facility: PlanFacilityV1) => boolean;
    onadd?: (facility: PlanFacilityV1) => void;
    onclose: () => void;
  } = $props();

  const id = $props.id();
  let dialog = $state<HTMLDialogElement>();
  let closeButton = $state<HTMLButtonElement>();
  let box = $state<HTMLDivElement>();

  /** What a * beside a base cost means. */
  const RISES_NOTE =
    'A port marked * costs this as the first or second after the Primary Port, and more after that. The picker shows what it would cost in this plan.';
  const WHERE: [FacilityWhere, string][] = [
    ['both', 'Both'],
    ['orbital', 'Orbital'],
    ['surface', 'Surface'],
  ];
  const TIERS = [1, 2, 3];
  /** The columns after the name (and Add here): what each heading says, its
   *  full words where the heading is short, and what a mark in it means. */
  const COLUMNS: {
    key: FacilitySortKey;
    label: string;
    full?: string;
    note?: string;
  }[] = [
    { key: 'where', label: 'Where' },
    { key: 'tier', label: 'Tier' },
    { key: 'pad', label: 'Largest pad' },
    { key: 'economy', label: 'Economy' },
    {
      key: 'costs',
      label: 'Base cost',
      note: RISES_NOTE,
    },
    { key: 'earns', label: 'Earns' },
    ...STAT_ROWS.map(([key, name]) => ({
      key,
      label: STAT_SHORT[key],
      ...(STAT_SHORT[key] === name ? {} : { full: name }),
    })),
    { key: 'needs', label: 'Needs first' },
    { key: 'unlocks', label: 'Unlocks' },
  ];

  let where = $state<FacilityWhere>('both');
  let tier = $state<number | null>(null);
  let economy = $state('');
  let search = $state('');
  let sort = $state(DEFAULT_FACILITY_SORT);

  const all = $derived(facilityTableRows(facilities));
  const choices = $derived(economyChoices(all));
  const rows = $derived(
    sortFacilityRows(
      filterFacilityRows(all, {
        where,
        tier,
        economy: economy || null,
        search,
      }),
      sort,
    ),
  );
  const adding = $derived(!!location && !!onadd);
  const columnCount = $derived(COLUMNS.length + (adding ? 2 : 1));

  function fits(row: FacilityTableRow): boolean {
    return (
      !!location &&
      facilityFitsLocation(row.facility, location) &&
      canAdd(row.facility)
    );
  }

  function ariaSort(key: FacilitySortKey) {
    if (sort.key !== key) return undefined;
    return sort.descending ? 'descending' : 'ascending';
  }

  function sortBy(key: FacilitySortKey) {
    sort = nextFacilitySort(sort, key);
  }

  function filtered() {
    if (box) box.scrollTop = 0;
  }

  // The browser's dialog is shut before the picker hears of it, so that the
  // page is no longer held behind it when the picker moves focus there.
  function shut() {
    if (dialog?.open) dialog.close();
  }

  function close() {
    shut();
    onclose();
  }

  function add(facility: PlanFacilityV1) {
    shut();
    onadd?.(facility);
  }

  // Escape is taken here only while this is the topmost tool, so the
  // picker under it does not close as well.
  function keydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !isTopmostPopout(dialog)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
  }

  $effect(() => {
    const element = dialog;
    if (!element) return;
    if (!element.open) element.showModal();
    closeButton?.focus({ preventScroll: true });
    // The page behind does not scroll while the table is open (as Why).
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const unregister = registerPopout(element);
    return () => {
      unregister();
      document.body.style.overflow = previousOverflow;
      if (element.open) element.close();
    };
  });
</script>

<svelte:window onkeydown={keydown} />

<dialog
  bind:this={dialog}
  class="facility-table-dialog"
  aria-labelledby={`${id}-title`}
  data-facility-table
  oncancel={(event) => {
    event.preventDefault();
    close();
  }}
>
  <div class="table-heading">
    <h3 id={`${id}-title`}>Compare all facilities</h3>
    <button type="button" bind:this={closeButton} onclick={close}>Close</button>
  </div>
  <div class="table-filters">
    <div class="filter-group" role="group" aria-labelledby={`${id}-where`}>
      <span id={`${id}-where`} class="filter-label">Where</span>
      {#each WHERE as [value, label] (value)}
        <button
          type="button"
          aria-pressed={where === value}
          onclick={() => {
            where = value;
            filtered();
          }}>{label}</button
        >
      {/each}
    </div>
    <div class="filter-group" role="group" aria-labelledby={`${id}-tier`}>
      <span id={`${id}-tier`} class="filter-label">Tier</span>
      <button
        type="button"
        aria-pressed={tier === null}
        onclick={() => {
          tier = null;
          filtered();
        }}>All</button
      >
      {#each TIERS as value (value)}
        <button
          type="button"
          aria-pressed={tier === value}
          onclick={() => {
            tier = value;
            filtered();
          }}><span class="plan-sr-only">Tier</span> {value}</button
        >
      {/each}
    </div>
    <label class="filter-field"
      ><span class="filter-label">Economy</span>
      <select bind:value={economy} onchange={filtered}>
        <option value="">Any</option>
        {#each choices as choice (choice.value)}
          <option value={choice.value}>{choice.label}</option>
        {/each}
      </select></label
    >
    <label class="filter-field filter-search"
      ><span class="filter-label">Find</span>
      <input type="search" bind:value={search} oninput={filtered} /></label
    >
  </div>
  <p class="table-count" role="status" data-facility-count>
    Showing {rows.length} of {all.length}
  </p>
  <div class="table-notes">
    {#if adding && location}<p>
        Add here puts a facility on {place}, at the end of the plan; only
        facilities that can go there have it.
      </p>{/if}
    <p>
      Base cost and Earns are construction points, from the catalogue. {RISES_NOTE}
      The Primary Port costs nothing.
    </p>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to scroll the table both ways on a narrow screen.) -->
  <div
    bind:this={box}
    class="table-box"
    role="region"
    aria-labelledby={`${id}-caption`}
    tabindex="0"
  >
    <table>
      <caption id={`${id}-caption`} class="plan-sr-only">
        Every facility in Plan's catalogue, one row each. Press a heading to
        sort by it.
      </caption>
      <thead>
        <tr>
          <th scope="col" class="name-column" aria-sort={ariaSort('name')}>
            <button
              type="button"
              class="sort-button"
              title="Sort by name"
              onclick={() => sortBy('name')}
              >Name<span class="sort-caret" aria-hidden="true"
                >{sort.key === 'name'
                  ? sort.descending
                    ? '▼'
                    : '▲'
                  : ''}</span
              ></button
            >
          </th>
          {#if adding}<th scope="col"
              ><span class="plan-sr-only">Add on {location?.name}</span></th
            >{/if}
          {#each COLUMNS as column (column.key)}
            <th scope="col" aria-sort={ariaSort(column.key)}>
              <button
                type="button"
                class="sort-button"
                title={`Sort by ${(column.full ?? column.label).toLowerCase()}${column.note ? `. ${column.note}` : ''}`}
                onclick={() => sortBy(column.key)}
                >{#if column.full}<span aria-hidden="true">{column.label}</span
                  ><span class="plan-sr-only">{column.full}</span
                  >{:else}{column.label}{/if}<span
                  class="sort-caret"
                  aria-hidden="true"
                  >{sort.key === column.key
                    ? sort.descending
                      ? '▼'
                      : '▲'
                    : ''}</span
                ></button
              >
            </th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each rows as row (row.facility.id)}
          <tr data-facility-row={row.facility.id}>
            <th scope="row" class="name-column">{row.name}</th>
            {#if adding}<td class="add-cell"
                >{#if fits(row)}<button
                    type="button"
                    data-add-here
                    onclick={() => add(row.facility)}
                    >Add here<span class="plan-sr-only">: {row.name}</span
                    ></button
                  >{/if}</td
              >{/if}
            <td data-column="where" title={row.whereWords}
              >{row.where}{#if row.whereDetail}<span class="cell-detail"
                  >{row.whereDetail}</span
                >{/if}</td
            >
            <td data-column="tier" class="number">{row.facility.tier}</td>
            <td data-column="pad">{row.pad?.words ?? ''}</td>
            <td data-column="economy"
              >{#if row.economy}<span
                  class="economy"
                  data-economy-name={row.economy.name}
                  ><span
                    class="economy-square"
                    aria-hidden="true"
                    style:--economy-colour={row.economy.colour}
                  ></span>{row.economy.words}</span
                >{/if}</td
            >
            <td data-column="costs" class="number"
              >{row.costs}{#if row.rises}<span class="rises" aria-hidden="true"
                  >*</span
                ><span class="plan-sr-only"
                  >, more after the first two ports</span
                >{/if}</td
            >
            <td data-column="earns" class="number">{row.earns}</td>
            {#each row.stats as stat (stat.key)}
              <td
                data-column={stat.key}
                class="number stat"
                class:plus={stat.value.startsWith('+')}
                class:minus={stat.value.startsWith('\u2212')}
                >{stat.value === '0' ? '' : stat.value}</td
              >
            {/each}
            <td data-column="needs" class="wrap">{row.needs.join(' and ')}</td>
            <td data-column="unlocks"
              >{#if row.unlocks.length}<details class="unlocks">
                  <summary
                    title={row.unlocks
                      .map((unlock) => `${unlock.kind}: ${unlock.text}`)
                      .join('\n')}
                    ><span class="unlocks-short">{row.unlocks[0].text}</span>
                    {#if row.unlocks.length > 1}<span class="unlocks-more"
                        >+{row.unlocks.length - 1} more</span
                      >{/if}</summary
                  >
                  <ul aria-label={`What ${row.name} unlocks`}>
                    {#each row.unlocks as unlock, index (index)}
                      <li>{unlock.kind}: {unlock.text}</li>
                    {/each}
                  </ul>
                </details>{/if}</td
            >
          </tr>
        {:else}
          <tr>
            <td class="table-empty" colspan={columnCount}
              ><span>No facilities match these filters.</span></td
            >
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</dialog>

<style>
  .facility-table-dialog {
    width: min(100rem, calc(100vw - 1rem));
    max-width: none;
    max-height: min(56rem, calc(100dvh - 1rem));
    padding: 0.75rem;
    overflow: hidden;
    border: 1px solid var(--neon);
    border-radius: var(--radius);
    background: var(--panel);
    background-image: var(--panel-gloss);
    box-shadow: var(--shadow-panel);
    color: var(--text);
    overflow-wrap: normal;
  }
  .facility-table-dialog[open] {
    display: flex;
    flex-direction: column;
  }
  .facility-table-dialog::backdrop {
    background: color-mix(in srgb, var(--bg-void) 72%, transparent);
  }
  .table-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    margin-bottom: 0.6rem;
  }
  .table-heading h3 {
    margin: 0;
    color: var(--heading);
    font-family: var(--font-hud, inherit);
    font-size: 1rem;
  }
  .table-heading button {
    flex-shrink: 0;
    font-size: 0.8rem;
  }
  .table-filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    font-size: 0.8rem;
  }
  .filter-group,
  .filter-field {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem;
  }
  .filter-label {
    color: var(--text-muted);
  }
  .filter-group button {
    padding: 0.3rem 0.6rem;
  }
  /* The economy and the search share a line, even on a phone. */
  .filter-field {
    flex: 1 1 9rem;
    flex-wrap: nowrap;
  }
  .filter-field:not(.filter-search) {
    max-width: 20rem;
  }
  .filter-search {
    flex-grow: 2;
  }
  .filter-field select,
  .filter-field input {
    flex: 1;
    width: 100%;
    min-width: 0;
  }
  p {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .table-count {
    margin-top: 0.5rem;
    color: var(--text);
  }
  .table-notes {
    display: grid;
    gap: 0.2rem;
    margin: 0.3rem 0 0.5rem;
  }
  /* The table scrolls both ways in its own box; the page never does. The
     box holds the words kept for screen readers too (placed absolutely), so
     that they scroll with it instead of stretching the dialog. What is
     scrolled to stays clear of the sticky headings and names. */
  .table-box {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    scroll-padding: 2.5rem 0 0 9rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
  }
  .table-box:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  table {
    min-width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }
  th,
  td {
    padding: 0.3rem 0.35rem;
    border-bottom: 1px solid var(--line);
    background: var(--panel);
    text-align: left;
    vertical-align: top;
    white-space: nowrap;
  }
  /* The heading row stays at the top, and each name at the left. */
  thead th {
    position: sticky;
    top: 0;
    z-index: 2;
    padding: 0.15rem 0.25rem;
    background: var(--panel-raised);
    color: var(--text-muted);
    font-size: 0.75rem;
    vertical-align: bottom;
  }
  .name-column {
    position: sticky;
    left: 0;
    z-index: 1;
    box-shadow: inset -1px 0 0 var(--line);
  }
  thead .name-column {
    z-index: 3;
  }
  tbody th {
    font-weight: 600;
  }
  tbody tr:nth-child(even) > * {
    background: color-mix(in srgb, var(--panel-raised) 45%, var(--panel));
  }
  .sort-button {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.15rem 0.2rem;
    border-color: transparent;
    background: transparent;
    color: inherit;
    font-weight: 650;
    white-space: nowrap;
  }
  .sort-button:hover {
    color: var(--text);
  }
  .sort-caret {
    min-width: 0.6rem;
    color: var(--neon-hi);
    font-size: 0.75rem;
  }
  .number {
    text-align: right;
  }
  .stat.plus {
    color: var(--ok);
  }
  .stat.minus {
    color: var(--danger);
  }
  .cell-detail {
    display: block;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .wrap {
    min-width: 9rem;
    white-space: normal;
  }
  .economy {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  /* A build's economy, as in the picker: a small square in its colour,
     always with its name. */
  .economy-square {
    display: inline-block;
    flex: 0 0 10px;
    width: 10px;
    height: 10px;
    border: 1px solid var(--bg-void);
    border-radius: 2px;
    background: var(--economy-colour, var(--text-muted));
  }
  .rises {
    margin-left: 0.1rem;
    color: var(--warn);
  }
  .add-cell button {
    padding: 0.15rem 0.5rem;
    border-color: var(--neon);
    font-size: 0.75rem;
  }
  .unlocks summary {
    display: flex;
    gap: 0.25rem;
    max-width: 13rem;
    list-style: none;
    cursor: pointer;
  }
  .unlocks summary::-webkit-details-marker {
    display: none;
  }
  .unlocks summary::before {
    content: '▸';
    color: var(--text-muted);
  }
  .unlocks[open] summary::before {
    content: '▾';
  }
  .unlocks-short {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .unlocks-more {
    flex-shrink: 0;
    color: var(--text-muted);
  }
  .unlocks ul {
    max-width: 18rem;
    margin: 0.3rem 0 0;
    padding: 0.3rem 0.5rem;
    border-left: 2px solid var(--neon);
    background: var(--panel-sunken);
    list-style: none;
    white-space: normal;
  }
  .unlocks li + li {
    margin-top: 0.15rem;
  }
  .table-empty {
    padding: 1rem 0;
    color: var(--text-muted);
  }
  /* In view however far the table was scrolled sideways. */
  .table-empty span {
    position: sticky;
    left: 0.75rem;
    padding: 0 0.75rem;
  }
</style>
