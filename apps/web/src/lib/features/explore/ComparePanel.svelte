<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { createQueries } from '@tanstack/svelte-query';
  import { ApiError, getSystemEconomies } from '$lib/api/client';
  import { queryClient, queryKeys } from '$lib/api/query';
  import Key from '$lib/components/kit/Key.svelte';
  import type { Id64 } from '$lib/domain/id64';
  import { createCanClaim } from '$lib/features/claims/can-claim.svelte';
  import CanClaim from '$lib/features/claims/CanClaim.svelte';
  import { leftToBrowser, mapHref } from '$lib/features/map/map-href';
  import BookmarkKey from '$lib/features/notes/BookmarkKey.svelte';
  import { createMyNotes } from '$lib/features/notes/my-notes.svelte';
  import { usePersistenceContext } from '$lib/persistence/context';
  import { countedSlots } from '$lib/features/plan/counted-slots';
  import type { CompareEntry } from '$lib/persistence/storage';
  import { colonyProjects } from '$lib/persistence/stores';
  import {
    buildCompareNotes,
    buildCompareRows,
    CLAIM_ROW,
    compareCsv,
    COMPARE_MAX,
    type CompareEconomies,
  } from './compare-metrics';
  import { inspectHref, navigateWithAnchor } from './navigation';
  import { togglePin } from './shortlist';

  let {
    onOpenDetail,
    inPopout = false,
  }: {
    onOpenDetail?: (id64: Id64) => void;
    /** Inside Find's "Compare" pop-out, whose title names it. */
    inPopout?: boolean;
  } = $props();
  const { compare, pins } = usePersistenceContext();
  const entries = $derived($compare.value);

  // With Find by economy, each system's economies are asked afresh from
  // Find's facts (the same answer as its Inspect page), never saved. 404:
  // Find keeps no facts for it; 422: an id64 beyond the key space.
  const isAbsent = (error: unknown): boolean =>
    error instanceof ApiError && (error.status === 404 || error.status === 422);
  const economyQueries = createQueries(
    () => ({
      queries: entries.map((entry) => ({
        queryKey: queryKeys.systemEconomies(entry.id64),
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          getSystemEconomies(entry.id64, signal),
        retry: (failureCount: number, error: unknown) =>
          !isAbsent(error) && failureCount < 1,
      })),
    }),
    () => queryClient,
  );
  const economies = $derived(
    Object.fromEntries(
      entries.map((entry, index): [string, CompareEconomies] => {
        const query = economyQueries[index];
        if (!query || query.isPending)
          return [entry.id64, { state: 'loading' }];
        if (query.isError)
          return [
            entry.id64,
            { state: isAbsent(query.error) ? 'unknown' : 'unavailable' },
          ];
        return [entry.id64, { state: 'available', answer: query.data }];
      }),
    ),
  );
  const claims = createCanClaim(
    () => entries.map((entry) => entry.id64).toSorted(),
    { mine: true },
  );
  const claimWords = $derived(
    Object.fromEntries(
      entries.map((entry) => [
        entry.id64,
        claims.line(entry.id64)?.whole ?? 'Loading…',
      ]),
    ),
  );
  const counted = $derived(
    Object.fromEntries(
      entries.map((entry) => [
        entry.id64,
        countedSlots($colonyProjects.value.state.projects, entry.id64),
      ]),
    ),
  );
  // Signed in, a bookmark on the account; else a pin in this browser.
  const myNotes = createMyNotes();
  let pinError = $state<string | null>(null);
  const rows = $derived(
    buildCompareRows(entries, { economies, claims: claimWords, counted }),
  );
  const notes = $derived(buildCompareNotes(entries));
  const componentId = $props.id();
  const headingId = `${componentId}-compare-title`;
  let refreshing = $state(false);
  let refreshStatus = $state('');

  /** With Find by economy: the economies asked again; what was saved stays. */
  async function refresh(candidates: readonly CompareEntry[]): Promise<void> {
    if (refreshing) return;
    refreshing = true;
    refreshStatus = 'Reading their economies again…';
    const asked = candidates.map((entry) =>
      economyQueries[entries.indexOf(entry)]?.refetch(),
    );
    const results = await Promise.all(asked);
    refreshStatus = results.every((result) => result && !result.isError)
      ? 'Economies read again.'
      : 'Some systems’ economies could not be read.';
    refreshing = false;
  }

  function remove(id64: Id64): void {
    compare.set(entries.filter((entry) => entry.id64 !== id64));
  }

  function clear(): void {
    if (
      window.confirm(`Clear all ${entries.length} systems from comparison?`)
    ) {
      compare.set([]);
    }
  }

  function exportCsv(): void {
    const blob = new Blob(
      [compareCsv(entries, { economies, claims: claimWords, counted })],
      {
        type: 'text/csv;charset=utf-8',
      },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ed-compare-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function inspectLink(id64: Id64): string {
    return page.url.pathname === resolve('/find')
      ? inspectHref(id64, page.url)
      : resolve(`/system?system=${id64}`);
  }

  function showOnMap(event: MouseEvent, id64: Id64): void {
    if (leftToBrowser(event)) return;
    event.preventDefault();
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route
    void goto(mapHref(id64));
  }

  function openInspect(event: MouseEvent, id64: Id64): void {
    if (
      page.url.pathname !== resolve('/find') ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    void navigateWithAnchor(inspectLink(id64));
  }
</script>

<section
  class="compare-panel"
  class:in-popout={inPopout}
  aria-labelledby={inPopout ? undefined : headingId}
>
  <header class="compare-heading">
    <div>
      {#if !inPopout}<h2 id={headingId}>Compare systems</h2>{/if}
      <p>Up to {COMPARE_MAX} candidates side by side.</p>
    </div>
    <span class="compare-count" aria-live="polite"
      >{entries.length} / {COMPARE_MAX} systems</span
    >
    {#if entries.length > 0}
      <div class="compare-actions">
        <button
          type="button"
          class="secondary-button"
          disabled={refreshing}
          onclick={() => void refresh(entries)}>Refresh</button
        >
        <button type="button" class="secondary-button" onclick={exportCsv}
          >Export CSV</button
        >
        <button type="button" class="secondary-button" onclick={clear}
          >Clear comparison</button
        >
      </div>
    {/if}
  </header>

  {#if $compare.diagnostic}
    <p role="alert">
      Your comparison could not be saved or restored in this browser. Changes
      may not survive a reload.
    </p>
  {/if}

  {#if refreshStatus}<p role="status">{refreshStatus}</p>{/if}
  {#if pinError ?? myNotes.error}<p role="alert">
      {pinError ?? myNotes.error}
    </p>{/if}

  {#if entries.length === 0}
    <div class="compare-empty">
      <h3>No systems added</h3>
      <p>
        Choose Compare on at least two systems in Find, Watchlist or Pinned to
        see their attributes side by side.
      </p>
    </div>
  {:else}
    {#if entries.length === 1}
      <p role="status">
        Add one more system to compare your candidates side by side.
      </p>
    {/if}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to scroll the wide comparison table.) -->
    <div
      class="compare-scroll"
      role="region"
      aria-label="Comparison metrics"
      tabindex="0"
    >
      <table>
        <caption>System comparison</caption>
        <thead>
          <tr>
            <th scope="col">Metric</th>
            {#each entries as entry (entry.id64)}
              <th scope="col">
                {#if onOpenDetail}
                  <button
                    type="button"
                    class="system-name"
                    onclick={() => onOpenDetail?.(entry.id64)}
                    >{entry.name}</button
                  >
                {:else}
                  <!-- eslint-disable svelte/no-navigation-without-resolve -- inspectLink resolves both destinations -->
                  <a
                    class="system-name"
                    href={inspectLink(entry.id64)}
                    onclick={(event) => openInspect(event, entry.id64)}
                    >{entry.name}</a
                  >
                  <!-- eslint-enable svelte/no-navigation-without-resolve -->
                {/if}
                <span class="onwards">
                  <Key
                    href={resolve(`/build/plan?system=${entry.id64}`)}
                    aria-label={`Plan here: ${entry.name}`}>Plan here</Key
                  >
                  <Key
                    href={mapHref(entry.id64)}
                    aria-label={`Show on map: ${entry.name}`}
                    onclick={(event) => showOnMap(event, entry.id64)}
                    >Show on map</Key
                  >
                  {#if myNotes.onAccount}
                    <BookmarkKey
                      id64={entry.id64}
                      name={entry.name}
                      notes={myNotes}
                    />
                  {:else}
                    {@const pinned = $pins.value.some(
                      (pin) => pin.id64 === entry.id64,
                    )}
                    <Key
                      aria-label={`${pinned ? 'Unpin' : 'Pin'} ${entry.name}`}
                      aria-pressed={pinned}
                      disabled={!$pins.hydrated}
                      onclick={() => (pinError = togglePin(pins, entry).error)}
                      >{pinned ? 'Pinned' : 'Pin'}</Key
                    >
                  {/if}
                </span>
                {#if economies[entry.id64]?.state === 'unknown'}
                  <span class="snapshot-detail" data-economies-absent
                    >Find keeps no facts for this system: it is not within 500
                    ly of an inhabited system.</span
                  >
                {:else if economies[entry.id64]?.state === 'unavailable'}
                  <span class="snapshot-detail" role="status"
                    >Its economies could not be read.
                    <button
                      type="button"
                      class="secondary-button"
                      disabled={refreshing}
                      aria-label={`Retry ${entry.name}`}
                      onclick={() => void refresh([entry])}>Retry</button
                    ></span
                  >
                {/if}
                <button
                  type="button"
                  class="remove-system"
                  aria-label={`Remove ${entry.name} from comparison`}
                  onclick={() => remove(entry.id64)}>Remove</button
                >
              </th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each rows as row (row.label)}
            <tr>
              <th scope="row">{row.label}</th>
              {#each row.cells as cell, index (entries[index].id64)}
                <td class:best={cell.best}>
                  {#if row.label === CLAIM_ROW}
                    <CanClaim
                      line={claims.line(entries[index].id64)}
                      name={entries[index].name}
                    />
                  {:else}
                    {cell.display}
                    {#if cell.best}<span class="best-value">Best value</span
                      >{/if}
                  {/if}
                </td>
              {/each}
            </tr>
          {/each}
          <tr>
            <th scope="row">Links</th>
            {#each entries as entry (entry.id64)}
              <td class="external-links">
                <a
                  href={`https://spansh.co.uk/system/${entry.id64}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${entry.name} on Spansh`}>Spansh ↗</a
                >
                <a
                  href={`https://inara.cz/starsystem/?search=${encodeURIComponent(entry.name)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${entry.name} on Inara`}>Inara ↗</a
                >
              </td>
            {/each}
          </tr>
        </tbody>
      </table>
    </div>
    {#each notes as note (note)}
      <p class="compare-note">{note}</p>
    {/each}
    <p class="compare-note">
      Each economy is shown at its best body. "Best value" marks the winner in
      each row.
    </p>
  {/if}
  <p class="compare-note">
    Saved in this browser. The economies and slots are read afresh each time;
    the rest is as it was when saved.
  </p>
</section>

<style>
  .compare-panel {
    min-width: 0;
    border: 1px solid var(--line);
    border-radius: 0.75rem;
    background: var(--color-panel);
    padding: 1.1rem;
  }
  /* In the pop-out, the pop-out is the panel. */
  .compare-panel.in-popout {
    padding: 0;
    border: 0;
    background: none;
  }
  .in-popout .compare-heading p {
    margin-top: 0;
  }
  /* The design kit's grip dots belong to the pop-out's own header only. */
  .in-popout .compare-heading::before {
    content: none;
  }
  .compare-heading {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 1rem;
    margin-bottom: 1rem;
  }
  .compare-heading h2 {
    margin: 0;
    font-size: 1.2rem;
  }
  .compare-heading p {
    margin: 0.4rem 0 0;
    color: var(--muted);
  }
  .compare-count {
    margin-left: auto;
    font-variant-numeric: tabular-nums;
  }
  .compare-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .compare-empty {
    padding: 1.5rem 0;
  }
  .compare-empty h3 {
    margin-top: 0;
  }
  .compare-empty p,
  .compare-note {
    color: var(--muted);
    line-height: 1.6;
  }
  .snapshot-detail {
    display: block;
    max-width: 24rem;
    margin-top: 0.5rem;
    color: var(--muted);
    font-size: 0.8rem;
    font-weight: 400;
    overflow-wrap: anywhere;
  }
  .compare-note {
    font-size: 0.82rem;
    margin-bottom: 0;
  }
  .compare-scroll {
    max-width: 100%;
    overflow-x: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;
  }
  caption {
    padding: 0.7rem;
    text-align: left;
    color: var(--muted);
  }
  th,
  td {
    padding: 0.8rem;
    text-align: left;
    border-top: 1px solid var(--line);
    vertical-align: top;
  }
  thead th {
    min-width: 12rem;
    background: var(--panel-raised);
  }
  th:first-child {
    position: sticky;
    left: 0;
    background: var(--color-panel);
    z-index: 1;
    min-width: 10rem;
  }
  tbody th {
    font-weight: 500;
  }
  .system-name,
  .remove-system {
    background: transparent;
    border: 0;
    color: inherit;
    font: inherit;
    cursor: pointer;
    text-align: left;
    padding: 0;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .system-name {
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1.1rem;
    font-weight: 700;
  }
  .onwards {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-top: 0.6rem;
  }
  .onwards > :global(*) {
    padding-inline: 0.7rem;
    font-size: 0.8rem;
  }
  .remove-system {
    display: block;
    color: var(--muted);
    font-size: 0.8rem;
    margin-top: 0.7rem;
  }
  .best {
    font-weight: 700;
  }
  .best {
    background: var(--badge-good-face);
  }
  .best-value {
    display: block;
    width: fit-content;
    margin-top: 0.4rem;
    border: 1px solid var(--badge-good-line);
    border-radius: var(--radius-pill);
    padding: 0.05rem 0.45rem;
    color: var(--badge-good-text);
    font-size: 0.72rem;
  }
  .external-links a {
    display: inline-block;
    margin: 0 0.7rem 0.3rem 0;
  }
</style>
