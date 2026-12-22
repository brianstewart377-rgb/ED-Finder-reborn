<script lang="ts">
  // The Exobiology page: the planets near a system where a valuable species
  // is likely, best credits an hour first. The list says only what is needed
  // to choose; the rest is one press away, in the panel (TargetPanel).
  import { onDestroy, onMount } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import { Copy } from '@lucide/svelte';
  import {
    getExobiologyLastSeen,
    getExobiologyTargets,
    type AutocompleteSystem,
    type ExobiologyTarget,
    type ExobiologyTargets,
  } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import CopyText from '$lib/components/CopyText.svelte';
  import { parseId64 } from '$lib/domain/id64';
  import Term from '$lib/features/explore/Term.svelte';
  import ReferenceSystemCombobox from '$lib/features/home/ReferenceSystemCombobox.svelte';
  import type { ExobiologyMark } from '$lib/persistence/storage';
  import { exobiology } from '$lib/persistence/stores';
  import {
    bonusBadge,
    DISTANCES,
    FIRST_ROWS,
    JUMP_RANGE_MAX,
    JUMP_RANGE_MIN,
    jumpRange,
    jumpsText,
    lastSeenLine,
    millions,
    openTargets,
    percent,
    searchedLine,
    shortBody,
    SPECIES,
    totalLine,
  } from './exobiology';
  import TargetPanel from './TargetPanel.svelte';

  // The search, as the member has it.
  let start = $state<AutocompleteSystem | null>(null);
  let startNote = $state('');
  let ready = $state(false);
  let typedRange = $state('');
  let distance = $state<number>(50);
  let species = $state<string>(SPECIES[0].id);
  let problems = $state<{ start?: string; range?: string }>({});

  let answer = $state<ExobiologyTargets | null>(null);
  let loading = $state(false);
  let failed = $state<string | null>(null);
  let opened = $state<ExobiologyTarget | null>(null);
  let everyRow = $state(false);
  let showMarked = $state(false);
  let copied = $state('');

  let generation = 0;
  let asking: AbortController | null = null;
  let welcomed = false;

  const marks = $derived($exobiology.value.marks);
  const waiting = $derived(openTargets(answer?.targets ?? [], marks));
  const markedHere = $derived((answer?.targets.length ?? 0) - waiting.length);
  const listed = $derived(showMarked ? (answer?.targets ?? []) : waiting);
  const rows = $derived(everyRow ? listed : listed.slice(0, FIRST_ROWS));
  const next = $derived(waiting[0] ?? null);

  onMount(() => {
    exobiology.hydrate();
    const kept = exobiology.read().value;
    typedRange = kept.jumpRange;
    if (DISTANCES.some((one) => one === kept.distance))
      distance = kept.distance!;
  });

  // Once it is known who is asking: where they were last seen, to start from.
  $effect(() => {
    if ($auth.loading) return;
    if (!$auth.authenticated) {
      welcomed = false;
      generation += 1;
      asking?.abort();
      answer = null;
      opened = null;
      start = null;
      startNote = '';
      ready = false;
      loading = false;
      failed = null;
      return;
    }
    if (welcomed) return;
    welcomed = true;
    void findStart();
  });

  onDestroy(() => {
    generation += 1;
    asking?.abort();
  });

  async function findStart(): Promise<void> {
    const mine = generation;
    try {
      const seen = await getExobiologyLastSeen();
      if (mine !== generation) return;
      if (seen.system) {
        start = {
          id64: parseId64(seen.system.id64),
          name: seen.system.name,
        };
        startNote = lastSeenLine(seen, new Date());
      }
    } catch {
      // Not worth a word: the member types where they are instead.
    }
    if (mine === generation) ready = true;
  }

  function explain(cause: unknown): string {
    if (cause instanceof ApiError) {
      if (cause.status === 429)
        return 'That is a lot of searches in one minute. Wait a moment, then try again.';
      const detail =
        cause.body && typeof cause.body === 'object' && 'detail' in cause.body
          ? (cause.body as { detail: unknown }).detail
          : null;
      if (typeof detail === 'string') return detail;
    }
    return 'The site could not be reached. Try again in a minute.';
  }

  async function search(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const range = jumpRange(typedRange);
    problems = {
      ...(start ? {} : { start: 'Choose a system from the list.' }),
      ...(range === null
        ? {
            range: `Type a number from ${JUMP_RANGE_MIN} to ${JUMP_RANGE_MAX}.`,
          }
        : {}),
    };
    if (!start || range === null) return;
    exobiology.set({
      ...exobiology.read().value,
      jumpRange: typedRange.trim(),
      distance,
    });
    const mine = ++generation;
    asking?.abort();
    asking = new AbortController();
    loading = true;
    failed = null;
    try {
      const found = await getExobiologyTargets(
        {
          system: start.id64,
          radiusLy: distance,
          jumpRangeLy: range,
          species,
        },
        asking.signal,
      );
      if (mine !== generation) return;
      answer = found;
      everyRow = false;
      opened = null;
    } catch (cause) {
      if (mine !== generation) return;
      answer = null;
      opened = null;
      failed = explain(cause);
    }
    loading = false;
  }

  /** Marks a planet, or takes its mark off. */
  function mark(target: ExobiologyTarget, as: ExobiologyMark | null): void {
    // Read again first: another tab may have marked something.
    const kept = exobiology.read().value;
    const others = Object.fromEntries(
      Object.entries(kept.marks).filter(([body]) => body !== target.body_id),
    );
    exobiology.set({
      ...kept,
      marks: as === null ? others : { ...others, [target.body_id]: as },
    });
  }

  async function copyNext(name: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(name);
      copied = `Copied ${name}`;
    } catch {
      copied =
        'Copying did not work here: select the name and copy it by hand.';
    }
  }
</script>

{#if $auth.loading}
  <p role="status">Loading your account…</p>
{:else if !$auth.authenticated}
  <section class="identity-panel" data-testid="exo-signed-out">
    <h2>Sign in to find targets</h2>
    <p class="state-copy">
      Exobiology is for members. Use the sign-in button above to continue with
      Frontier.
    </p>
  </section>
{:else if !ready}
  <p role="status">Looking for where you were last seen…</p>
{:else}
  <form class="exo-search" novalidate onsubmit={(event) => void search(event)}>
    <div class="exo-start">
      <ReferenceSystemCombobox
        bind:selected={start}
        inputId="exo-start"
        label="Where you are"
        invalid={problems.start !== undefined}
        describedBy="exo-start-note"
      />
      <p id="exo-start-note" class="exo-note" class:exo-wrong={problems.start}>
        {problems.start ?? (start ? startNote : '')}
      </p>
    </div>
    <div>
      <label for="exo-range">Jump range, ly</label>
      <input
        id="exo-range"
        inputmode="decimal"
        autocomplete="off"
        placeholder="65"
        bind:value={typedRange}
        aria-invalid={problems.range !== undefined || undefined}
        aria-describedby="exo-range-note"
      />
      <p id="exo-range-note" class="exo-note" class:exo-wrong={problems.range}>
        {problems.range ?? ''}
      </p>
    </div>
    <div>
      <label for="exo-distance">Within</label>
      <select id="exo-distance" bind:value={distance}>
        {#each DISTANCES as one (one)}
          <option value={one}>{one} ly</option>
        {/each}
      </select>
    </div>
    <div>
      <label for="exo-species">Looking for</label>
      <select id="exo-species" bind:value={species}>
        {#each SPECIES as one (one.id)}
          <option value={one.id}>{one.name}</option>
        {/each}
      </select>
    </div>
    <button type="submit" class="primary-button" disabled={loading}
      >{loading ? 'Searching…' : 'Find targets'}</button
    >
  </form>

  {#if loading}
    <p role="status" data-testid="exo-loading">
      Looking at every system within {distance} ly…
    </p>
  {:else if failed}
    <p role="alert" data-testid="exo-problem">{failed}</p>
  {:else if answer === null}
    <p class="state-copy" data-testid="exo-before">
      Say where you are and how far you jump, and ED-Finder lists the planets
      nearby where {SPECIES.find((one) => one.id === species)?.name} is likely.
    </p>
  {:else if answer.total === 0}
    <section class="identity-panel" data-testid="exo-empty">
      <h2>No likely planets here</h2>
      <p class="state-copy">
        ED-Finder knows of none within {answer.radius_ly} ly of {answer.start
          .name}. Try a longer distance, or search again once you have moved on.
      </p>
    </section>
  {:else}
    <div class="exo-summary">
      <div>
        <h2 data-testid="exo-total">{totalLine(answer)}</h2>
        <p class="state-copy">
          {answer.species.name} pays {millions(answer.species.value_cr)}, or
          {millions(answer.species.value_with_bonus_cr)} with the
          <Term
            label="first-time bonus"
            help="Paid to the first commander to sell this species from that planet. It is gone in systems people live in, so those are left out."
          />.
        </p>
        {#if searchedLine(answer)}
          <p class="state-copy" data-testid="exo-cut">{searchedLine(answer)}</p>
        {/if}
      </div>
      {#if next}
        <div class="exo-next" data-testid="exo-next">
          <span>Next: <strong>{next.system.name}</strong></span>
          <button
            type="button"
            class="primary-button exo-copy"
            onclick={() => void copyNext(next.system.name)}
          >
            <Copy size={16} aria-hidden="true" /> Copy next target
          </button>
          <span class="exo-said" role="status">{copied}</span>
        </div>
      {/if}
    </div>

    {#if waiting.length === 0}
      <p class="state-copy" data-testid="exo-all-marked">
        You have marked every target here. Move on and search again.
      </p>
    {/if}
    {#if rows.length > 0}
      <table class="exo-table" data-testid="exo-table">
        <caption class="exo-hidden">{totalLine(answer)}, best first</caption>
        <thead>
          <tr>
            <th scope="col"><span class="exo-hidden">Place</span></th>
            <th scope="col">System and planet</th>
            <th scope="col"
              ><Term
                label="Chance"
                help="How often planets like this one have the species."
              /></th
            >
            <th scope="col" class="exo-wide"
              ><Term
                label="Worth about"
                help="The pay to expect, with both chances counted: that the species is there, and that the bonus is. The list goes by the pay for each hour, trip and landing included. That is a rough guide and on the high side. A long shot can rank high: you scan first, and land only if there is life."
              /></th
            >
            <th scope="col" class="exo-wide">Jumps</th>
            <th scope="col"
              ><Term
                label="Bonus"
                help="Whether the first-time bonus is probably still there. These are odds: ED-Finder has no record yet of who has walked where."
              /></th
            >
            <th scope="col" class="exo-wide"
              ><span class="exo-hidden">Mark it</span></th
            >
          </tr>
        </thead>
        <tbody>
          {#each rows as target (target.body_id)}
            {@const badge = bonusBadge(target)}
            {@const marked = marks[target.body_id]}
            <tr class:exo-marked={marked !== undefined} data-testid="exo-row">
              <td class="exo-rank">{target.rank}</td>
              <th scope="row">
                <span class="exo-system"
                  >{target.system.name}<CopyText
                    text={target.system.name}
                  /></span
                >
                <button
                  type="button"
                  class="exo-open"
                  aria-expanded={opened?.body_id === target.body_id}
                  aria-label={`Planet ${shortBody(target)}, ${target.system.name}: why this one`}
                  onclick={() => (opened = target)}
                  data-testid="exo-open">Planet {shortBody(target)}</button
                >
                {#if target.landing === 'old_record'}
                  <span class="exo-check">check you can land</span>
                {/if}
                <span class="exo-narrow"
                  >{millions(target.expected_cr, 0)} · {jumpsText(
                    target.jumps,
                  )}</span
                >
              </th>
              <td class="exo-number">{percent(target.species.chance)}</td>
              <td class="exo-number exo-wide"
                >{millions(target.expected_cr, 0)}
                <small>{millions(target.cr_per_hour, 0)} an hour</small></td
              >
              <td class="exo-wide"
                >{jumpsText(target.jumps)}
                <small>{target.distance_ly} ly</small></td
              >
              <td
                ><span class={['exo-badge', `exo-${badge.tone}`]}
                  >{badge.text}</span
                ></td
              >
              <td class="exo-wide exo-marks">
                {#if marked}
                  <span>{marked === 'done' ? 'Done' : 'Skipped'}</span>
                  <button
                    type="button"
                    class="secondary-button"
                    aria-label={`Put ${target.body_name} back on the list`}
                    onclick={() => mark(target, null)}>Put back</button
                  >
                {:else}
                  <button
                    type="button"
                    class="secondary-button"
                    aria-label={`Done with ${target.body_name}`}
                    onclick={() => mark(target, 'done')}>Done</button
                  >
                  <button
                    type="button"
                    class="secondary-button"
                    aria-label={`Skip ${target.body_name}`}
                    onclick={() => mark(target, 'skip')}>Skip</button
                  >
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
    <div class="exo-more">
      {#if rows.length < listed.length}
        <button
          type="button"
          class="secondary-button"
          onclick={() => (everyRow = true)}
          data-testid="exo-every-row">Show all {listed.length}</button
        >
      {/if}
      {#if markedHere > 0}
        <label class="exo-show-marked">
          <input type="checkbox" bind:checked={showMarked} />
          Show the {markedHere} you marked
        </label>
      {/if}
    </div>
  {/if}
{/if}

{#if opened && answer}
  {@const shown = opened}
  {#key shown.body_id}
    <TargetPanel
      target={shown}
      {answer}
      mark={marks[shown.body_id] ?? null}
      onmark={(as) => {
        mark(shown, as);
        opened = null;
      }}
      onclose={() => (opened = null)}
    />
  {/key}
{/if}

<style>
  .exo-search {
    display: grid;
    grid-template-columns: minmax(14rem, 2fr) 8rem 8rem minmax(11rem, 1fr) auto;
    gap: 1rem;
    align-items: start;
    margin-bottom: 1.5rem;
  }
  .exo-search label {
    display: block;
    margin-bottom: 0.5rem;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .exo-search input,
  .exo-search select {
    width: 100%;
    min-height: 3rem;
    padding: 0.75rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel-sunken);
    color: var(--text);
  }
  .exo-search input:focus-visible,
  .exo-search select:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .exo-search > button {
    min-height: 3rem;
    margin-top: 1.6rem;
  }
  .exo-note {
    min-height: 1.2rem;
    margin: 0.35rem 0 0;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .exo-wrong {
    color: var(--danger);
  }
  .exo-summary {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    justify-content: space-between;
    gap: 1rem 2rem;
    margin-bottom: 1rem;
  }
  .exo-summary h2 {
    margin: 0 0 0.25rem;
    font-size: 1.2rem;
  }
  .exo-summary p {
    margin: 0;
  }
  /* The help of the columns on the right would run off the page. */
  .exo-table thead :global(.term-help) {
    max-width: min(18rem, 60vw);
  }
  .exo-table thead th:nth-last-child(-n + 2) :global(.term-help) {
    right: 0;
    left: auto;
  }
  .exo-next {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
  }
  .exo-copy {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .exo-said:not(:empty) {
    flex-basis: 100%;
    color: var(--text-muted);
    font-size: 0.8rem;
    text-align: right;
  }
  .exo-table {
    width: 100%;
    border-collapse: collapse;
  }
  .exo-table th,
  .exo-table td {
    padding: 0.6rem 0.75rem;
    border-bottom: 1px solid var(--line);
    text-align: left;
    font-weight: 400;
    vertical-align: middle;
  }
  .exo-table thead th {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .exo-rank {
    width: 2rem;
    color: var(--text-muted);
  }
  .exo-number {
    font-variant-numeric: tabular-nums;
  }
  .exo-system {
    display: block;
    overflow-wrap: anywhere;
  }
  .exo-open {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    text-align: left;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  .exo-open:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .exo-check {
    margin-left: 0.5rem;
    color: var(--warn);
    font-size: 0.8rem;
  }
  .exo-table small {
    display: block;
    color: var(--text-muted);
  }
  .exo-narrow {
    display: none;
  }
  .exo-badge {
    display: inline-block;
    padding: 0.15rem 0.6rem;
    border: 1px solid currentColor;
    border-radius: var(--radius-pill);
    font-size: 0.8rem;
    white-space: nowrap;
  }
  .exo-good {
    color: var(--ok);
  }
  .exo-fair {
    color: var(--warn);
  }
  .exo-poor {
    color: var(--text-muted);
  }
  .exo-marks {
    text-align: right;
    white-space: nowrap;
  }
  .exo-marks .secondary-button {
    min-height: 2rem;
    padding: 0.25rem 0.7rem;
    font-size: 0.8rem;
  }
  .exo-marked .exo-system,
  .exo-marked .exo-rank {
    color: var(--text-muted);
    text-decoration: line-through;
  }
  .exo-more {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1rem;
    margin-top: 1rem;
  }
  .exo-show-marked {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }
  .exo-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  @media (max-width: 900px) {
    .exo-search {
      grid-template-columns: 1fr 1fr;
    }
    .exo-start,
    .exo-search > button {
      grid-column: 1 / -1;
    }
    .exo-search > button {
      margin-top: 0;
    }
  }
  @media (max-width: 700px) {
    .exo-wide {
      display: none;
    }
    .exo-narrow {
      display: block;
      color: var(--text-muted);
      font-size: 0.85rem;
    }
    .exo-check {
      display: block;
      margin-left: 0;
    }
    .exo-table th,
    .exo-table td {
      padding-inline: 0.35rem;
    }
  }
</style>
