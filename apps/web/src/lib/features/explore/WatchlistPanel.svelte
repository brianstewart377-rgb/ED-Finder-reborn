<script lang="ts">
  import { figure, LANGUAGE } from '$lib/words/figures';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import type { WatchlistEntry } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import type { Id64 } from '$lib/domain/id64';
  import { createCanClaim } from '$lib/features/claims/can-claim.svelte';
  import CanClaim from '$lib/features/claims/CanClaim.svelte';
  import { createSavedFree } from '$lib/features/claims/saved-free.svelte';
  import BookmarkKey from '$lib/features/notes/BookmarkKey.svelte';
  import { createMyNotes } from '$lib/features/notes/my-notes.svelte';
  import MySavedSystems from '$lib/features/notes/MySavedSystems.svelte';
  import { usePersistenceContext } from '$lib/persistence/context';
  import type { CompareEntry, PinnedEntry } from '$lib/persistence/storage';
  import {
    COMPARE_MAX,
    distanceReferenceLabel,
    formatCaptureTime,
    snapshotCapturedAt,
    snapshotDistance,
  } from './compare-metrics';
  import { inspectHref, navigateWithAnchor } from './navigation';
  import {
    snapshotFromPin,
    snapshotFromWatchlist,
    toggleComparison,
    togglePin,
  } from './shortlist';
  import Term from './Term.svelte';
  import { createWatchlistQuery } from './watchlist-query.svelte';

  type Sort = 'recent' | 'name' | 'distance';
  let {
    inPanel = false,
  }: {
    /** Inside Find's "Saved systems" side panel, whose title names it. */
    inPanel?: boolean;
  } = $props();
  const { pins, compare } = usePersistenceContext();
  const watchlist = createWatchlistQuery();
  // Signed in, the account's list is the one that counts. What this browser
  // had saved by itself stays below it, for as long as there is any.
  const notes = createMyNotes();
  let pinSort = $state<Sort>('recent');
  let watchSort = $state<Sort>('recent');
  let localError = $state<string | null>(null);
  let confirmClear = $state(false);
  const watched = $derived(watchlist.query.data?.watchlist ?? []);
  const comparisonIds = $derived(
    new Set($compare.value.map((entry) => entry.id64)),
  );
  const pinnedIds = $derived(new Set($pins.value.map((entry) => entry.id64)));
  const watchedIds = $derived(
    new Set(watched.map((entry) => entry.system_id64)),
  );
  const sortedPins = $derived(
    [...$pins.value].sort((a, b) => sortRows(a, b, pinSort, 'pinned_at')),
  );
  const sortedWatchlist = $derived(
    [...watched].sort((a, b) => sortRows(a, b, watchSort, 'added_at')),
  );
  const exportHref = $derived(
    `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify($pins.value, null, 2))}`,
  );

  const inBrowser = $derived([
    ...new Set([...sortedPins.map((entry) => entry.id64), ...watchedIds]),
  ]);
  const inBrowserWords = $derived(
    [
      $pins.value.length ? `${$pins.value.length} pinned` : null,
      watched.length ? `${watched.length} watched` : null,
    ]
      .filter(Boolean)
      .join(', '),
  );

  // Every saved system, here or on the account, by number: whether each can be
  // claimed is asked for all of them together.
  const everySaved = $derived(
    [
      ...new Set([...notes.notes.map((one) => one.system_id64), ...inBrowser]),
    ].toSorted(),
  );
  const claims = createCanClaim(() => everySaved, { mine: true });
  const freeOn = createSavedFree(
    () =>
      notes.state === 'loading' ||
      notes.state === 'error' ||
      !$pins.hydrated ||
      !watchlist.query.isSuccess
        ? null
        : everySaved,
    claims.state,
  );
  // A pin keeps the system as Find had it, free or not.
  const pinnedFree = (id64: Id64): string | null => {
    const pin = $pins.value.find((entry) => entry.id64 === id64);
    return pin?.claim_status === 'free' ? snapshotCapturedAt(pin) : null;
  };
  const claimOf = (id64: Id64) =>
    claims.line(id64, freeOn(id64) ?? pinnedFree(id64));

  function numeric(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }
  function distance(
    entry: Record<string, unknown> | WatchlistEntry,
  ): number | null {
    const coords = [numeric(entry.x), numeric(entry.y), numeric(entry.z)];
    if (!coords.every((value): value is number => value !== null)) return null;
    // (0,0,0) is the legacy placeholder for missing coordinates; only Sol truly
    // sits at the galactic origin, so treat any other all-zero row as unknown
    // rather than reporting it as 0 ly from Sol (repo coordinate contract).
    if (coords.every((value) => value === 0) && entry.name !== 'Sol')
      return null;
    return Math.hypot(...coords);
  }
  function populationLabel(
    entry: Record<string, unknown> | WatchlistEntry,
  ): string {
    // Zero on an inhabited system means unknown headcount, not literally zero
    // people (matches the comparison panel's population formatter).
    const row = entry as Record<string, unknown>;
    const value = numeric(row.population);
    if (value === null || value < 0) return 'Unknown';
    if (value === 0)
      return row.is_colonised === true || row.is_being_colonised === true
        ? 'Population unknown'
        : 'Uninhabited';
    return figure(value);
  }
  function dateValue(value: unknown): number {
    return typeof value === 'string' ? Date.parse(value) || 0 : 0;
  }
  function sortRows(
    a: PinnedEntry | WatchlistEntry,
    b: PinnedEntry | WatchlistEntry,
    sort: Sort,
    timestamp: 'pinned_at' | 'added_at',
  ): number {
    if (sort === 'name') return a.name.localeCompare(b.name);
    if (sort === 'distance')
      return (distance(a) ?? Infinity) - (distance(b) ?? Infinity);
    return (
      dateValue((b as Record<string, unknown>)[timestamp]) -
      dateValue((a as Record<string, unknown>)[timestamp])
    );
  }
  function coordinates(entry: PinnedEntry | WatchlistEntry): string {
    return [entry.x, entry.y, entry.z]
      .map((value) => numeric(value)?.toFixed(2) ?? 'Unknown')
      .join(', ');
  }
  function formattedDate(value: unknown): string {
    return typeof value === 'string' && Number.isFinite(Date.parse(value))
      ? new Date(value).toLocaleDateString(LANGUAGE)
      : 'Unknown';
  }
  function compareEntry(entry: CompareEntry): void {
    localError = toggleComparison(compare, entry).error;
  }
  function pinEntry(entry: CompareEntry): void {
    localError = togglePin(pins, entry).error;
  }
  function clearPins(): void {
    localError = pins.set([])
      ? null
      : 'Your pins could not be cleared in this browser. Try again.';
    confirmClear = false;
  }
  function followInspect(event: MouseEvent, id64: Id64): void {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    void navigateWithAnchor(inspectHref(id64, page.url));
  }
</script>

<section
  class="saved-systems"
  class:in-panel={inPanel}
  aria-labelledby={inPanel ? undefined : 'saved-systems-title'}
>
  <div class="saved-heading">
    {#if !inPanel}<h2 id="saved-systems-title">Saved systems</h2>{/if}
    {#if notes.onAccount}
      <MySavedSystems {notes} {inBrowser} claim={claimOf} />
    {:else}
      <p>
        <span>Pins stay in this browser. Watched systems are saved online.</span
        >
        {#if notes.state === 'not-ready'}
          Bookmarks and notes on your account are not ready on this site yet.
        {:else if !$auth.loading && !$auth.authenticated && !$auth.error}
          <a href={resolve('/account')}>Sign in</a> to keep bookmarks and notes on
          your account.
        {/if}
      </p>
    {/if}
  </div>
  {#if !notes.onAccount}
    {@render savedInBrowser()}
  {:else if inBrowser.length > 0}
    <details class="in-browser" data-in-browser>
      <summary>Saved in this browser: {inBrowserWords}</summary>
      {@render savedInBrowser()}
    </details>
  {/if}
</section>

{#snippet savedInBrowser()}
  {#if localError}<p role="alert">{localError}</p>{/if}
  {#if $pins.diagnostic}
    <p role="alert">
      Your pins could not be saved or restored in this browser. Changes may not
      survive a reload.
    </p>
  {/if}

  <section aria-labelledby="pinned-systems-title">
    <header class="list-heading">
      <h3 id="pinned-systems-title">
        Pinned <span>({$pins.value.length})</span>
      </h3>
      <label
        >Sort pins
        <select bind:value={pinSort}>
          <option value="recent">Recently pinned</option><option value="name"
            >Name</option
          ><option value="distance">Distance from Sol: nearest first</option>
        </select>
      </label>
      {#if $pins.value.length > 0}
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- data: URI download of pins JSON, not route navigation -->
        <a class="kit-pill" href={exportHref} download="ed-finder-pins.json"
          >Export pins as JSON</a
        >
        <button
          class="kit-pill"
          type="button"
          onclick={() => (confirmClear = true)}>Clear all pins</button
        >
      {/if}
    </header>
    {#if confirmClear && $pins.value.length > 0}
      <div
        class="clear-confirmation"
        role="group"
        aria-label="Confirm clear pins"
      >
        <p>Clear all {$pins.value.length} pinned systems?</p>
        <button class="kit-pill" type="button" onclick={clearPins}
          >Confirm clear pins</button
        >
        <button
          class="kit-pill"
          type="button"
          onclick={() => (confirmClear = false)}>Keep pins</button
        >
      </div>
    {/if}
    {#if !$pins.hydrated}
      <p role="status">Loading pinned systems…</p>
    {:else if sortedPins.length === 0}
      <p class="empty-title">No pinned systems yet</p>
      <p>Choose Pin on a result in Find to keep a shortlist here.</p>
    {:else}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to scroll the wide table.) -->
      <div
        class="table-scroll"
        tabindex="0"
        role="region"
        aria-label="Pinned systems table"
      >
        <table>
          <caption class="sr-only">Pinned systems</caption>
          <thead
            ><tr
              ><th scope="col">System</th><th scope="col">Coords (LY)</th><th
                scope="col">Saved distance</th
              ><th scope="col"
                ><Term
                  label="Captured at"
                  help="Each pin shows the system as it was at this time."
                /></th
              ><th scope="col">Links</th><th scope="col">Actions</th></tr
            ></thead
          >
          <tbody>
            {#each sortedPins as entry (entry.id64)}
              <tr>
                <!-- eslint-disable svelte/no-navigation-without-resolve -- inspectHref resolves the System page -->
                <th scope="row"
                  ><a
                    href={inspectHref(entry.id64, page.url)}
                    onclick={(event) => followInspect(event, entry.id64)}
                    aria-label={`Open ${entry.name}`}>{entry.name}</a
                  ><span class="claim-line"
                    ><CanClaim
                      line={claimOf(entry.id64)}
                      name={entry.name}
                    /></span
                  ></th
                >
                <!-- eslint-enable svelte/no-navigation-without-resolve -->
                <td
                  >{coordinates(entry)}{#if distance(entry) !== null}<span
                      class="detail-line"
                      >{distance(entry)?.toFixed(1)} ly from Sol</span
                    >{/if}</td
                >
                <td>
                  {snapshotDistance(entry) !== null
                    ? `${snapshotDistance(entry)?.toFixed(2)} LY`
                    : 'Unknown'}
                  <span class="detail-line"
                    >{distanceReferenceLabel(entry) ??
                      'Reference unknown'}</span
                  >
                </td>
                <td>
                  {#if snapshotCapturedAt(entry)}
                    <time datetime={snapshotCapturedAt(entry)!}
                      >{formatCaptureTime(snapshotCapturedAt(entry))}</time
                    >
                  {:else}
                    Unknown
                  {/if}
                </td>
                <td
                  ><div class="row-actions">
                    <a
                      href={`https://spansh.co.uk/system/${entry.id64}`}
                      target="_blank"
                      rel="noopener noreferrer">Spansh</a
                    ><a
                      href={`https://inara.cz/starsystem/?search=${encodeURIComponent(entry.name)}`}
                      target="_blank"
                      rel="noopener noreferrer">Inara</a
                    >
                  </div></td
                >
                <td
                  ><div class="row-actions">
                    <button
                      class="kit-pill"
                      type="button"
                      aria-label={`Compare ${entry.name}`}
                      aria-pressed={comparisonIds.has(entry.id64)}
                      disabled={!$compare.hydrated ||
                        (!comparisonIds.has(entry.id64) &&
                          comparisonIds.size >= COMPARE_MAX)}
                      onclick={() => compareEntry(snapshotFromPin(entry))}
                      >Compare</button
                    >
                    {#if notes.onAccount}
                      <BookmarkKey
                        id64={entry.id64}
                        name={entry.name}
                        {notes}
                      />
                    {:else}<button
                        class="kit-pill"
                        type="button"
                        aria-label={`Watch ${entry.name}`}
                        disabled={!watchlist.ready ||
                          watchlist.pending ||
                          watchedIds.has(entry.id64)}
                        onclick={() => watchlist.add(entry.id64)}
                        >{watchedIds.has(entry.id64)
                          ? 'Watching'
                          : 'Watch'}</button
                      >{/if}
                    <button
                      class="kit-pill"
                      type="button"
                      aria-label={`Unpin ${entry.name}`}
                      onclick={() => pinEntry(snapshotFromPin(entry))}
                      >Unpin</button
                    >
                  </div></td
                >
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>

  <section
    aria-labelledby="watchlist-title"
    aria-busy={watchlist.query.isFetching}
  >
    <header class="list-heading">
      <h3 id="watchlist-title">Watchlist <span>({watched.length})</span></h3>
      <label
        >Sort watchlist
        <select bind:value={watchSort}>
          <option value="recent">Recently added</option><option value="name"
            >Name</option
          ><option value="distance">Distance from Sol: nearest first</option>
        </select>
      </label>
      <button
        class="kit-pill"
        type="button"
        disabled={!watchlist.ready ||
          watchlist.query.isFetching ||
          watchlist.pending}
        onclick={() => watchlist.query.refetch()}>Refresh watchlist</button
      >
    </header>
    {#if watchlist.error}
      <p role="alert">{watchlist.error}</p>
      <button
        class="kit-pill"
        type="button"
        onclick={() => watchlist.retry()}
        disabled={watchlist.pending}>Retry watchlist change</button
      >
    {/if}
    {#if watchlist.query.isError}
      <p role="alert">Your watchlist could not be loaded. Try again.</p>
      <button
        class="kit-pill"
        type="button"
        onclick={() => watchlist.query.refetch()}>Retry watchlist</button
      >
    {/if}
    {#if watchlist.query.isPending}
      <p role="status">Loading watchlist…</p>
    {:else if !watchlist.query.isError && watched.length === 0}
      <p class="empty-title">No systems watched yet</p>
      <p>
        Choose Watch on a result in Find or a pinned system to follow it here.
      </p>
    {/if}
    {#if watched.length > 0}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to scroll the wide table.) -->
      <div
        class="table-scroll"
        tabindex="0"
        role="region"
        aria-label="Watched systems table"
      >
        <table>
          <caption class="sr-only">Watched systems</caption>
          <thead
            ><tr
              ><th scope="col">System</th><th scope="col">Coords (LY)</th><th
                scope="col">Population</th
              ><th scope="col">Added</th><th scope="col">Actions</th></tr
            ></thead
          >
          <tbody>
            {#each sortedWatchlist as entry (entry.system_id64)}
              <tr>
                <!-- eslint-disable svelte/no-navigation-without-resolve -- inspectHref resolves the System page -->
                <th scope="row"
                  ><a
                    href={inspectHref(entry.system_id64, page.url)}
                    onclick={(event) => followInspect(event, entry.system_id64)}
                    aria-label={`Open ${entry.name}`}>{entry.name}</a
                  ><span class="claim-line"
                    ><CanClaim
                      line={claimOf(entry.system_id64)}
                      name={entry.name}
                    /></span
                  ></th
                >
                <!-- eslint-enable svelte/no-navigation-without-resolve -->
                <td
                  >{coordinates(entry)}{#if distance(entry) !== null}<span
                      class="detail-line"
                      >{distance(entry)?.toFixed(1)} ly from Sol</span
                    >{/if}</td
                >
                <td>{populationLabel(entry)}</td>
                <td>{formattedDate(entry.added_at)}</td>
                <td
                  ><div class="row-actions">
                    <button
                      class="kit-pill"
                      type="button"
                      aria-label={`Compare ${entry.name}`}
                      aria-pressed={comparisonIds.has(entry.system_id64)}
                      disabled={!$compare.hydrated ||
                        (!comparisonIds.has(entry.system_id64) &&
                          comparisonIds.size >= COMPARE_MAX)}
                      onclick={() => compareEntry(snapshotFromWatchlist(entry))}
                      >Compare</button
                    >
                    {#if notes.onAccount}
                      <BookmarkKey
                        id64={entry.system_id64}
                        name={entry.name}
                        {notes}
                      />
                    {:else}<button
                        class="kit-pill"
                        type="button"
                        aria-label={`Pin ${entry.name}`}
                        aria-pressed={pinnedIds.has(entry.system_id64)}
                        disabled={!$pins.hydrated}
                        onclick={() => pinEntry(snapshotFromWatchlist(entry))}
                        >{pinnedIds.has(entry.system_id64)
                          ? 'Pinned'
                          : 'Pin'}</button
                      >{/if}
                    <button
                      class="kit-pill"
                      type="button"
                      aria-label={`Remove ${entry.name} from watchlist`}
                      disabled={!watchlist.ready || watchlist.pending}
                      onclick={() => watchlist.remove(entry.system_id64)}
                      >Remove</button
                    >
                  </div></td
                >
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>
{/snippet}

<style>
  .saved-systems {
    min-width: 0;
    border: 1px solid var(--line);
    background: var(--panel);
    background-image: var(--panel-gloss);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-panel);
  }
  .saved-heading,
  .saved-systems > section,
  .in-browser {
    padding: 1rem 1.15rem;
  }
  /* In the pop-out, the pop-out is the panel. */
  .saved-systems.in-panel {
    border: 0;
    border-radius: 0;
    background: none;
    box-shadow: none;
  }
  .in-panel .saved-heading,
  .in-panel > section,
  .in-panel > .in-browser {
    padding-inline: 0;
  }
  .in-panel .saved-heading {
    padding-top: 0;
  }
  .in-panel .saved-heading p {
    margin-top: 0;
  }
  /* The design kit's grip dots belong to the pop-out's own header only. */
  .in-panel .list-heading::before {
    content: none;
  }
  .saved-systems > section,
  .in-browser {
    border-top: 1px solid var(--line);
  }
  .in-browser > section {
    padding-top: 1rem;
  }
  summary {
    color: var(--text-muted);
    cursor: pointer;
  }
  .saved-heading a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .saved-heading h2,
  h3,
  p {
    margin: 0;
  }
  p {
    margin-top: 0.6rem;
    color: var(--muted);
  }
  .saved-systems > p {
    margin: 1rem;
  }
  .list-heading,
  .row-actions,
  .clear-confirmation {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .list-heading {
    margin-bottom: 1rem;
  }
  .list-heading h3 {
    margin-right: auto;
    color: var(--heading);
    font-size: 1.25rem;
  }
  .list-heading h3 span {
    color: var(--muted);
    font-size: 0.85em;
  }
  label {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.85rem;
  }
  select,
  .kit-pill {
    padding: 0.45rem 0.65rem;
    font-size: 0.8rem;
  }
  button {
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.55;
    cursor: default;
  }
  .empty-title {
    color: inherit;
    font-weight: 600;
  }
  .table-scroll {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.82rem;
  }
  th,
  td {
    padding: 0.65rem 0.5rem;
    text-align: left;
    vertical-align: top;
    border-bottom: 1px solid var(--line);
  }
  thead th {
    color: var(--muted);
    font-weight: 500;
    white-space: nowrap;
  }
  tbody th {
    min-width: 9rem;
    font-family: var(--font-hud);
    font-size: 1.1rem;
    font-weight: 700;
  }
  td {
    font-variant-numeric: tabular-nums;
  }
  .claim-line {
    display: block;
    margin-top: 0.35rem;
    font-family: var(--font-sans);
  }
  .detail-line {
    display: block;
    font-family: var(--font-sans);
    font-weight: 400;
    margin-top: 0.2rem;
    font-size: 0.75rem;
    color: var(--muted);
  }
  .row-actions {
    min-width: 10rem;
  }
  .clear-confirmation {
    padding-bottom: 1rem;
  }
  .clear-confirmation p {
    margin: 0;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  @media (max-width: 640px) {
    .list-heading {
      align-items: flex-start;
    }
    label {
      flex-wrap: wrap;
    }
    .saved-heading,
    .saved-systems > section,
    .in-browser {
      padding: 0.85rem;
    }
  }
</style>
