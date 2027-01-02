<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { createQueries } from '@tanstack/svelte-query';
  import { Bookmark, MapPin, X } from '@lucide/svelte';
  import type { EconomyName, ExploreSystem } from '$lib/api/client';
  import { queryClient } from '$lib/api/query';
  import CopyText from '$lib/components/CopyText.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import type { Id64 } from '$lib/domain/id64';
  import { createCanClaim } from '$lib/features/claims/can-claim.svelte';
  import CanClaim from '$lib/features/claims/CanClaim.svelte';
  import { asksWhatItOpens } from '$lib/features/opens/opens';
  import { createOpens } from '$lib/features/opens/opens.svelte';
  import Opens from '$lib/features/opens/Opens.svelte';
  import { leftToBrowser, mapHref } from '$lib/features/map/map-href';
  import LongFlight from '$lib/features/haul/LongFlight.svelte';
  import { createMyNotes } from '$lib/features/notes/my-notes.svelte';
  import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import MeasuredFrom from '$lib/features/last-seen/MeasuredFrom.svelte';
  import { usePersistenceContext } from '$lib/persistence/context';
  import { countedSlots } from '$lib/features/plan/counted-slots';
  import { planHereQuery } from '$lib/features/plan/find-advice';
  import type { CompareEntry } from '$lib/persistence/storage';
  import { colonyProjects } from '$lib/persistence/stores';
  import { thisMinute } from '$lib/words/this-minute';
  import {
    buildCompareRows,
    CLAIM_ROW,
    comparableDistance,
    compareCsv,
    COMPARE_MAX,
    NOTE_ROW,
    OPENS_ROW,
    savedSince,
    setOut,
    type CompareEconomies,
    type CompareMetricRow,
  } from './compare-metrics';
  import { DEFAULT_ECONOMY_ORDER, ECONOMY_NAMES } from './economy-state';
  import { economiesLabel, economyLabel } from './economy-words';
  import {
    ANY_ECONOMY,
    needsItsCard,
    picksFor,
    type LookedFor,
  } from './looked-for';
  import { inspectHref, navigateWithAnchor } from './navigation';
  import { snapshotFromExplore, toggleComparison } from './shortlist';
  import { economiesQuery, isAbsent } from './system-economies.svelte';

  let {
    asked = ANY_ECONOMY,
    offer = [],
    onOpenDetail,
    inPopout = false,
  }: {
    /** What Find was last asked for: what is said of that is first. */
    asked?: LookedFor;
    /** What stands on Find's page, to put side by side with one press while
     * nothing is. */
    offer?: readonly ExploreSystem[];
    onOpenDetail?: (id64: Id64) => void;
    /** Inside Find's "Compare" pop-out, whose title names it. */
    inPopout?: boolean;
  } = $props();
  const { compare } = usePersistenceContext();
  const entries = $derived($compare.value);
  /** Another economy, chosen here: '' for none of them. */
  let other = $state<EconomyName | '' | null>(null);
  const looking = $derived<LookedFor>(
    other === null
      ? asked
      : other === ''
        ? ANY_ECONOMY
        : { economies: [other], order: DEFAULT_ECONOMY_ORDER },
  );
  /** A pair, or the purest of one: no choice of the list says that. */
  const AS_ASKED = 'as-asked';
  const lookingAs = $derived(
    needsItsCard(looking) ? AS_ASKED : (looking.economies[0] ?? ''),
  );

  // With Find by economy, each system's economies are asked afresh from
  // Find's facts (the same answer as its Inspect page), never saved.
  const economyQueries = createQueries(
    () => ({
      queries: entries.map((entry) =>
        economiesQuery(
          entry.id64,
          $colonyProjects.value.state.projects,
          looking,
        ),
      ),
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
  // One small question for each that is still to be claimed: six at the most.
  const toClaim = $derived(
    entries
      .map(({ id64 }) => id64)
      .filter((id64) => asksWhatItOpens(claims.line(id64))),
  );
  const opens = createOpens(() => toClaim);
  // Its row is there from the first: a claim not known yet may still open some.
  const opensCount = $derived(
    Object.fromEntries(
      entries
        .filter(({ id64 }) => !claims.line(id64) || toClaim.includes(id64))
        .map(({ id64 }) => {
          const answer = opens(id64);
          return [id64, answer && answer.systems];
        }),
    ),
  );
  // For the file, which can go to others: of the system, not of who may claim.
  const claimWords = $derived(
    Object.fromEntries(
      entries.map(({ id64 }) => [
        id64,
        (claims.mine(id64) ? claims.line(id64) : claims.ofIt(id64))?.whole ??
          'Loading…',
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
  const myNotes = createMyNotes();
  // Only where the searches they came from began in different places.
  const seen = createLastSeen(
    () => entries.length > 1 && !comparableDistance(entries),
  );
  const said = $derived(
    Object.fromEntries(
      entries.map(({ id64 }) => [id64, myNotes.of(id64)?.note?.trim() ?? '']),
    ),
  );
  // Without their notes, which are for nobody else: the file has these.
  const options = $derived({
    economies,
    claims: claimWords,
    opens: opensCount,
    counted,
    looking,
    from: seen.measured,
  });
  const table = $derived(
    setOut(buildCompareRows(entries, { ...options, notes: said })),
  );
  const since = $derived(
    table.asSaved ? savedSince(entries, thisMinute().valueOf()) : null,
  );
  let othersOpen = $state(false);
  const componentId = $props.id();
  const headingId = `${componentId}-compare-title`;
  /** Taken out just now, all of them or one: one press brings them back. */
  let takenOut = $state.raw<readonly CompareEntry[] | null>(null);
  const goneWords = $derived.by(() => {
    if (!takenOut) return null;
    const gone = takenOut.filter(
      (one) => !entries.some(({ id64 }) => id64 === one.id64),
    );
    return gone.length === 0
      ? null
      : gone.length === 1
        ? `${gone[0].name} is taken out.`
        : `${gone.length} systems are taken out.`;
  });

  function again(entry: CompareEntry): void {
    void economyQueries[entries.indexOf(entry)]?.refetch();
  }

  function takeOut(id64: Id64 | null): void {
    takenOut = entries;
    compare.set(
      id64 === null ? [] : entries.filter((entry) => entry.id64 !== id64),
    );
  }

  function putBack(): void {
    if (takenOut) compare.set([...takenOut]);
    takenOut = null;
  }

  const offered = $derived(offer.slice(0, COMPARE_MAX));
  function compareThese(): void {
    takenOut = null;
    for (const system of offered)
      toggleComparison(compare, snapshotFromExplore(system));
  }

  function exportCsv(): void {
    const blob = new Blob([compareCsv(entries, options)], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ed-compare-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  /** With what Find advises there, for what is looked for: as "Plan here" in
   * "Why here?" has it. */
  function planQuery(id64: Id64): string {
    const known = economies[id64];
    const picks =
      known?.state === 'available' ? picksFor(known.answer, looking) : null;
    return planHereQuery({ id64, card: { picks: picks ?? [] } });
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

{#snippet keys()}
  <Key kind="main" onclick={compareThese}
    >Compare the first {offered.length} on this page</Key
  >
{/snippet}
{#snippet line(row: CompareMetricRow)}
  <tr>
    <th scope="row">{row.label}</th>
    {#each row.cells as cell, index (entries[index].id64)}
      <td class:best={cell.best} class:note={row.label === NOTE_ROW}>
        {#if row.label === CLAIM_ROW}
          <CanClaim
            line={claims.line(entries[index].id64)}
            name={entries[index].name}
          />
        {:else if row.label === OPENS_ROW && opens(entries[index].id64)}
          <Opens
            answer={opens(entries[index].id64)}
            name={entries[index].name}
            inARow
          />
        {:else}
          {cell.display}{#if cell.best}<span class="best-word">&nbsp;best</span
            >{/if}
          {#if cell.arrivalLs !== undefined}<LongFlight
              ls={cell.arrivalLs}
            />{/if}
        {/if}
      </td>
    {/each}
  </tr>
{/snippet}

<section
  class="compare-panel"
  class:in-popout={inPopout}
  aria-labelledby={inPopout ? undefined : headingId}
>
  {#if !inPopout}<h2 id={headingId}>Compare systems</h2>{/if}
  {#if $compare.diagnostic}
    <p role="alert">
      This browser could not keep your comparison. It may be gone when you open
      the page again.
    </p>
  {/if}
  {#if myNotes.error}<p role="alert">{myNotes.error}</p>{/if}
  <p role="status" class="gone">
    {#if goneWords}{goneWords}
      <Key onclick={putBack}>Put back</Key>{/if}
  </p>

  {#if entries.length === 0}
    <Nothing
      title="Nothing to compare yet"
      level={3}
      keys={offered.length > 1 ? keys : undefined}
    >
      Up to {COMPARE_MAX} systems side by side: press Compare on each in Find, or
      in your bookmarks.
    </Nothing>
  {:else}
    <div class="compare-heading">
      <label class="for">
        Compare for
        <select
          value={lookingAs}
          onchange={({ currentTarget: { value } }) =>
            (other = value === AS_ASKED ? null : (value as EconomyName | ''))}
        >
          <option value="">Any economy</option>
          {#if needsItsCard(asked)}<option value={AS_ASKED}
              >{economiesLabel(asked.economies)}{asked.economies.length > 1
                ? ''
                : ', cleaner markets'}</option
            >{/if}
          {#each ECONOMY_NAMES as name (name)}
            <option value={name}>{economyLabel(name)}</option>
          {/each}
        </select>
      </label>
      <div class="compare-actions">
        <Key onclick={exportCsv}>Save as a file</Key>
        <Key onclick={() => takeOut(null)}>Clear</Key>
      </div>
    </div>
    {#if entries.length === 1}
      <p role="status">Add one more system to see what differs.</p>
    {/if}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to scroll the wide comparison table.) -->
    <div
      class="compare-scroll"
      role="region"
      aria-label="What differs"
      tabindex="0"
      style:--systems={entries.length}
    >
      <table aria-label="System comparison">
        <thead>
          <tr>
            <td></td>
            {#each entries as entry (entry.id64)}
              {@const marked = myNotes.of(entry.id64)?.bookmarked === true}
              <th scope="col">
                <span class="name">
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
                  {/if}<CopyText text={entry.name} />
                </span>
                <span class="onwards">
                  <Key
                    href={resolve(
                      `/build/plan?${planQuery(entry.id64)}` as '/build/plan',
                    )}
                    aria-label={`Plan here: ${entry.name}`}>Plan here</Key
                  >
                  <Key
                    href={mapHref(entry.id64)}
                    class="sign"
                    aria-label={`Show on map: ${entry.name}`}
                    title="Show on map"
                    onclick={(event) => showOnMap(event, entry.id64)}
                    ><MapPin aria-hidden="true" size={15} /></Key
                  >
                  {#if myNotes.onAccount}
                    <Key
                      class="sign"
                      aria-label={`${marked ? 'Bookmarked' : 'Bookmark'} ${entry.name}`}
                      aria-pressed={marked}
                      title={marked ? 'Take the bookmark off' : 'Bookmark'}
                      disabled={myNotes.state !== 'ready' || myNotes.busy}
                      onclick={() => void myNotes.bookmark(entry.id64, !marked)}
                      ><Bookmark
                        aria-hidden="true"
                        size={15}
                        fill={marked ? 'currentColor' : 'none'}
                      /></Key
                    >
                  {/if}
                  <Key
                    class="sign"
                    aria-label={`Take ${entry.name} out of the comparison`}
                    title="Take it out"
                    onclick={() => takeOut(entry.id64)}
                    ><X aria-hidden="true" size={15} /></Key
                  >
                </span>
                {#if economies[entry.id64]?.state === 'unknown'}
                  <span class="aside" data-economies-absent
                    >Find knows nothing of its economies: it is over 500 ly from
                    where people live.</span
                  >
                {:else if economies[entry.id64]?.state === 'unavailable'}
                  <span class="aside" role="status"
                    >Its economies could not be read.
                    <Key
                      aria-label={`Try ${entry.name} again`}
                      onclick={() => again(entry)}>Try again</Key
                    ></span
                  >
                {/if}
              </th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each table.rows as row (row.label)}{@render line(row)}{/each}
          {#if othersOpen}
            {#each table.aside as row (row.label)}{@render line(row)}{/each}
          {/if}
          <tr>
            <th scope="row">Elsewhere</th>
            {#each entries as entry (entry.id64)}
              <td class="links">
                <a
                  href={`https://spansh.co.uk/system/${entry.id64}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${entry.name} on Spansh`}>Spansh</a
                >
                <a
                  href={`https://inara.cz/starsystem/?search=${encodeURIComponent(entry.name)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${entry.name} on Inara`}>Inara</a
                >
              </td>
            {/each}
          </tr>
        </tbody>
      </table>
    </div>
    {#if table.aside.length > 0}
      <p>
        <Key
          aria-expanded={othersOpen}
          onclick={() => (othersOpen = !othersOpen)}
          >{othersOpen
            ? 'Hide the other economies'
            : looking.economies.length
              ? `The other economies (${table.aside.length})`
              : `Each economy (${table.aside.length})`}</Key
        >
      </p>
    {/if}
    {#if table.alike.length > 0}
      <p class="compare-note" data-compare-alike>
        <strong>The same for {entries.length === 2 ? 'both' : 'all'}:</strong>
        {#each table.alike as one, at (one.label)}{at > 0
            ? ' · '
            : ''}{one.label}
          <b>{one.words}</b>{/each}
      </p>
    {/if}
    {#if entries.length > 1 && !comparableDistance(entries)}
      <MeasuredFrom measured={seen.measured} />
    {/if}
    {#if entries.some((entry) => counted[entry.id64]?.ground.bodies)}
      <p class="compare-note" data-compare-counted>
        Where you counted ground slots, the numbers go by your count.
      </p>
    {/if}
    {#if since}
      <p class="compare-note" data-compare-since>
        People, status and worlds are as they were when each was put in, the
        first on {since}.
      </p>
    {/if}
  {/if}
</section>

<style>
  .compare-panel {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.8rem;
    min-width: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius-main);
    background: var(--color-panel);
    padding: 1.1rem;
  }
  /* In the pop-out, the pop-out is the panel. */
  .compare-panel.in-popout {
    padding: 0;
    border: 0;
    background: none;
  }
  h2 {
    margin: 0;
    font-size: 1.2rem;
  }
  p {
    margin: 0;
    line-height: 1.55;
  }
  .gone:empty {
    display: none;
  }
  .compare-heading,
  .compare-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }
  .compare-actions {
    gap: 0.5rem;
  }
  .for {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    font-weight: 600;
  }
  .for select {
    min-height: 2.25rem;
    padding-inline: 0.7rem;
  }
  .compare-note,
  .aside {
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  .compare-note b {
    color: var(--text);
    font-weight: 600;
  }
  .aside {
    display: grid;
    justify-items: start;
    gap: 0.3rem;
    margin-top: 0.5rem;
    font-weight: 400;
  }
  .compare-scroll {
    max-width: 100%;
    overflow-x: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;
    font-variant-numeric: tabular-nums;
  }
  th,
  td {
    padding: 0.5rem 0.65rem;
    border-top: 1px solid var(--line);
    line-height: 1.35;
    text-align: left;
    vertical-align: top;
  }
  thead :is(th, td) {
    border-top: 0;
    background: var(--panel-raised);
  }
  thead th {
    width: calc(100% / (var(--systems) + 0.8));
    min-width: 9.2rem;
  }
  tr > :first-child {
    position: sticky;
    left: 0;
    z-index: 1;
    min-width: 7.6rem;
    background: var(--color-panel);
  }
  thead tr > :first-child {
    background: var(--panel-raised);
  }
  tbody th {
    color: var(--text-muted);
    font-weight: 500;
  }
  .name {
    display: block;
  }
  .system-name {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1.2;
    text-align: left;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .onwards {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    margin-top: 0.45rem;
  }
  .onwards > :global(*) {
    padding-inline: 0.6rem;
  }
  .onwards > :global(.sign) {
    width: 2.25rem;
    padding: 0;
  }
  .best {
    background: var(--badge-good-face);
    font-weight: 700;
  }
  .best-word {
    color: var(--badge-good-text);
    font-size: 0.75rem;
    font-weight: 600;
  }
  .note {
    font-size: 0.82rem;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .links a {
    margin-right: 0.7rem;
  }
  /* On a phone what a row says stands over it, so that the systems have the
     whole width: two of them and the start of the third. */
  @media (max-width: 43.75rem) {
    table,
    thead,
    tbody {
      display: block;
      width: 100%;
    }
    table {
      min-width: calc(var(--systems) * 8.8rem);
    }
    tr {
      display: grid;
      grid-template-columns: repeat(var(--systems), minmax(0, 1fr));
    }
    tr > :first-child {
      grid-column: 1 / -1;
      justify-self: start;
      padding-block: 0.45rem 0;
      background: none;
      font-size: 0.76rem;
    }
    thead tr > :first-child {
      display: none;
    }
    tbody td {
      padding-top: 0.15rem;
      border-top: 0;
    }
    thead th {
      width: auto;
      min-width: 0;
    }
    tbody tr {
      border-top: 1px solid var(--line);
    }
    tbody th {
      border-top: 0;
    }
  }
</style>
