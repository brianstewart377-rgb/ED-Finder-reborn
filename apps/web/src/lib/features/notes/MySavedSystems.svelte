<script lang="ts">
  // The one list of a member's bookmarks and notes, kept on their account: in
  // Find's "Saved systems". What this browser had pinned, before there were
  // bookmarks, is offered once.
  import { resolve } from '$app/paths';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import type { SystemNote } from '$lib/api/client';
  import Field from '$lib/components/kit/Field.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import SystemName from '$lib/components/kit/SystemName.svelte';
  import { apart, createMyPlaces } from '$lib/components/system-from-me.svelte';
  import type { Id64 } from '$lib/domain/id64';
  import type { ClaimLine } from '$lib/features/claims/can-claim';
  import CanClaim from '$lib/features/claims/CanClaim.svelte';
  import {
    inspectHref,
    navigateWithAnchor,
  } from '$lib/features/explore/navigation';
  import { lightYears } from '$lib/features/haul/haul';
  import { COMPARE_MAX } from '$lib/features/explore/compare-metrics';
  import { toggleComparison } from '$lib/features/explore/shortlist';
  import { leftToBrowser, mapHref } from '$lib/features/map/map-href';
  import AddToTrip from '$lib/features/trips-ahead/AddToTrip.svelte';
  import { createTripChanges } from '$lib/features/trips-ahead/trips-ahead.svelte';
  import { broughtOver } from '$lib/persistence/brought-over';
  import { usePersistenceContext } from '$lib/persistence/context';
  import BookmarkKey from './BookmarkKey.svelte';
  import type { createMyNotes } from './my-notes.svelte';
  import { whenInWords } from './note-words';

  let {
    notes,
    pinned,
    claim,
  }: {
    notes: ReturnType<typeof createMyNotes>;
    /** The systems this browser had pinned. */
    pinned: readonly { id64: Id64; name: string }[];
    /** Whether a system can be claimed; null while that is on its way. */
    claim: (id64: Id64) => ClaimLine | null;
  } = $props();

  /** Rows drawn at first; the search looks through all of them. */
  const FIRST = 50;
  type Order = 'recent' | 'name' | 'distance';
  const places = createMyPlaces();
  /** From where they are; from Sol while that is not known. */
  const start = $derived(
    places.mine ?? { from: 'Sol', place: { x: 0, y: 0, z: 0 } },
  );

  const { compare } = usePersistenceContext();
  // For a key on each row; nothing is asked before one is pressed.
  const trips = createTripChanges();
  broughtOver.hydrate();
  let asked = $state('');
  let order = $state<Order>('recent');
  let everyRow = $state(false);
  let said = $state('');
  let compareError = $state<string | null>(null);

  const nameOf = (one: SystemNote): string =>
    one.system_name ?? `System ${one.system_id64}`;
  const howFar = (one: SystemNote): number | null =>
    one.place ? apart(one.place, start.place) : null;

  /** "38.4 ly from you"; "you are here". */
  const awayWords = (ly: number): string =>
    ly >= 0.05
      ? `${lightYears(ly)} from ${start.from}`
      : start.from === 'you'
        ? 'you are here'
        : `where ${start.from} is`;

  const words = $derived(
    asked.toLowerCase().split(/\s+/u).filter(Boolean) as readonly string[],
  );
  /** Every word asked for is in its name or its note. */
  const found = $derived(
    notes.notes.filter((one) => {
      const text = `${nameOf(one)}\n${one.note}`.toLowerCase();
      return words.every((word) => text.includes(word));
    }),
  );
  const rows = $derived.by(() => {
    if (order === 'name')
      return found.toSorted((a, b) =>
        nameOf(a).localeCompare(nameOf(b), 'en', { numeric: true }),
      );
    if (order === 'distance')
      return found.toSorted(
        (a, b) => (howFar(a) ?? Infinity) - (howFar(b) ?? Infinity),
      );
    return found.toSorted((a, b) => b.changed_at.localeCompare(a.changed_at));
  });
  const compared = $derived(new Set($compare.value.map((one) => one.id64)));

  const notHere = $derived(
    notes.state === 'ready'
      ? pinned.filter(
          ({ id64 }) =>
            !notes.of(id64)?.bookmarked && !$broughtOver.value.includes(id64),
        )
      : [],
  );
  /** The first few by name: these are shown nowhere else. */
  const named = $derived.by(() => {
    const names = notHere.map(({ name }) => name);
    const last =
      names.length > 5 ? `${names.length - 4} more` : (names.at(-1) ?? '');
    const first = names.slice(0, names.length > 5 ? 4 : -1);
    return first.length ? `${first.join(', ')} and ${last}` : last;
  });
  const answered = (systems: readonly Id64[]) =>
    broughtOver.set([...new Set([...$broughtOver.value, ...systems])]);

  async function bringOver(): Promise<void> {
    const systems = notHere.map(({ id64 }) => id64);
    const leftOut = await notes.bring(systems);
    if (!leftOut) return;
    const brought = systems.filter((one) => !leftOut.includes(one));
    answered(brought);
    said = leftOut.length
      ? `${brought.length} brought over. ${leftOut.length} did not fit: the list is full.`
      : `${brought.length} brought over.`;
  }

  function open(event: MouseEvent, id64: Id64): void {
    if (leftToBrowser(event)) return;
    event.preventDefault();
    void navigateWithAnchor(inspectHref(id64, page.url));
  }
  function show(event: MouseEvent, id64: Id64): void {
    if (leftToBrowser(event)) return;
    event.preventDefault();
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- mapHref resolves the Map route
    void goto(mapHref(id64));
  }
  function compareWith(one: SystemNote): void {
    compareError = toggleComparison(compare, {
      id64: one.system_id64,
      name: nameOf(one),
      coords: one.place ?? { x: null, y: null, z: null },
    }).error;
  }
  const file = $derived(
    `data:application/json;charset=utf-8,${encodeURIComponent(
      JSON.stringify(notes.notes, null, 2),
    )}`,
  );
</script>

<section class="my-saved" aria-label="Bookmarks and notes" data-my-saved>
  {#if notHere.length > 0}
    <div class="offer" data-bring-over>
      <p>
        <strong
          >You pinned {notHere.length === 1
            ? '1 system'
            : `${notHere.length} systems`} in this browser: {named}.</strong
        >
        Bookmarks have taken the place of pins. Bookmark {notHere.length === 1
          ? 'it'
          : 'them'} on your account?
      </p>
      <Key kind="main" disabled={notes.busy} onclick={() => void bringOver()}
        >Bring {notHere.length === 1 ? 'it' : 'them'} over</Key
      >
      <Key onclick={() => answered(notHere.map(({ id64 }) => id64))}
        >No thanks</Key
      >
    </div>
  {/if}
  <p role="status" class="said">{said}</p>
  {#if notes.error}<p role="alert">
      That was not kept. {notes.error}
    </p>{/if}
  {#if compareError}<p role="alert">{compareError}</p>{/if}

  {#if notes.state === 'error'}
    <p role="alert">Your saved systems could not be read just now.</p>
    <Key onclick={() => void notes.retry()}>Try again</Key>
  {:else if notes.state !== 'ready'}
    <p role="status">Reading your saved systems…</p>
  {:else if notes.notes.length === 0}
    <p class="empty">Nothing saved yet</p>
    <p>
      Press Bookmark on a result in Find, or write a note on a system’s page.
    </p>
  {:else}
    <div class="look">
      <Field label="Search names and notes">
        <input type="search" bind:value={asked} autocomplete="off" />
      </Field>
      <Field label="Order">
        <select bind:value={order}>
          <option value="recent">Last changed</option>
          <option value="name">Name</option>
          <option value="distance">Nearest to {start.from}</option>
        </select>
      </Field>
    </div>
    <p class="count" role="status">
      {words.length
        ? `${rows.length} of ${notes.notes.length}`
        : `${rows.length} ${rows.length === 1 ? 'system' : 'systems'}`} · only you
      see them
    </p>
    <ul>
      {#each everyRow ? rows : rows.slice(0, FIRST) as one (one.system_id64)}
        {@const name = nameOf(one)}
        {@const far = howFar(one)}
        <li class="kit-tile" data-saved-system={one.system_id64}>
          <div class="top">
            <SystemName {name} level={3} />
            <span class="facts"
              >{[
                far === null ? null : awayWords(far),
                whenInWords(one.changed_at),
              ]
                .filter(Boolean)
                .join(' · ')}</span
            >
          </div>
          <div><CanClaim line={claim(one.system_id64)} {name} /></div>
          {#if one.note}<p class="note">{one.note}</p>{/if}
          <div class="keys">
            <BookmarkKey id64={one.system_id64} {name} {notes} />
            <Key
              href={inspectHref(one.system_id64, page.url)}
              aria-label={`${one.note ? 'Open and edit' : 'Open'} ${name}`}
              onclick={(event) => open(event, one.system_id64)}
              >{one.note ? 'Open and edit' : 'Open'}</Key
            >
            <Key
              href={mapHref(one.system_id64)}
              aria-label={`Show on map: ${name}`}
              onclick={(event) => show(event, one.system_id64)}>Map</Key
            >
            <Key
              href={resolve(`/build/plan?system=${one.system_id64}`)}
              aria-label={`Plan in ${name}`}>Plan</Key
            >
            <Key
              aria-label={`${compared.has(one.system_id64) ? 'Comparing' : 'Compare'} ${name}`}
              aria-pressed={compared.has(one.system_id64)}
              disabled={!$compare.hydrated ||
                (!compared.has(one.system_id64) &&
                  compared.size >= COMPARE_MAX)}
              onclick={() => compareWith(one)}
              >{compared.has(one.system_id64) ? 'Comparing' : 'Compare'}</Key
            >
            <AddToTrip
              stops={[{ system_id64: one.system_id64, system: name }]}
              about={name}
              {trips}
            />
          </div>
        </li>
      {/each}
    </ul>
    {#if rows.length === 0}<p>None of them has all of those words.</p>{/if}
    <div class="keys">
      {#if !everyRow && rows.length > FIRST}
        <Key onclick={() => (everyRow = true)}>Show all {rows.length}</Key>
      {/if}
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a file made on the page, not an address -->
      <a class="file" href={file} download="ed-finder-saved-systems.json"
        >Save this list as a file</a
      >
    </div>
  {/if}
</section>

<style>
  .my-saved {
    display: grid;
    gap: 0.75rem;
    min-width: 0;
  }
  p {
    margin: 0;
  }
  .said:empty {
    display: none;
  }
  .offer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
    padding: 0.75rem 0.9rem;
    border: 1.5px solid var(--key-line-lit);
    border-radius: var(--radius);
    background: var(--well-face);
  }
  .offer p {
    flex: 1 1 16rem;
  }
  .look {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(9rem, 13rem);
    gap: 0.7rem;
  }
  .count,
  .facts {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .facts {
    color: var(--text-on-plate);
  }
  .empty {
    font-weight: 600;
  }
  ul {
    display: grid;
    gap: 0.6rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    gap: 0.55rem;
    min-width: 0;
    padding: 0.7rem 0.8rem 0.8rem;
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.1rem 1rem;
  }
  .note {
    max-height: 9rem;
    padding: 0.5rem 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
    color: var(--text);
    font-size: 0.9rem;
    line-height: 1.5;
    overflow-y: auto;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.45rem;
  }
  li .keys > :global(*) {
    padding-inline: 0.7rem;
  }
  .file {
    margin-left: auto;
    color: var(--neon-hi);
    font-size: 0.8rem;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  @media (max-width: 30rem) {
    .look {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
