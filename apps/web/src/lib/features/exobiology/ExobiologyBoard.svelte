<script lang="ts">
  // The Exobiology page: the systems near one where a valuable species is
  // likely, best credits an hour first, each with its planets. The list says
  // only what is needed to choose; the rest is one press away, in the panel
  // (TargetPanel).
  import { onDestroy, onMount } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import {
    getExobiologyLastSeen,
    getExobiologyTargets,
    type AutocompleteSystem,
    type ExobiologyStop,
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
    chanceText,
    countedNames,
    DISTANCES,
    FIRST_ROWS,
    JUMP_RANGE_MAX,
    JUMP_RANGE_MIN,
    jumpRange,
    jumpsText,
    lastSeenLine,
    lifeText,
    millions,
    offTheList,
    onDay,
    openPlanets,
    payRange,
    searchedLine,
    shortBody,
    showLeftOut,
    SPECIES,
    totalLine,
    unsampled,
    worthTogether,
  } from './exobiology';
  import NextStop from './NextStop.svelte';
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
  // When it came: how long ago things were seen is said from then.
  let now = $state.raw(new Date());
  let loading = $state(false);
  let failed = $state<string | null>(null);
  let opened = $state.raw<{
    stop: ExobiologyStop;
    target: ExobiologyTarget;
  } | null>(null);
  let everyRow = $state(false);
  let showMarked = $state(false);

  let generation = 0;
  let asking: AbortController | null = null;
  let welcomed = false;

  const marks = $derived($exobiology.value.marks);
  // Each system with its planets that are neither marked nor sampled.
  const stops = $derived(
    (answer?.stops ?? []).map((stop) => ({
      stop,
      open: openPlanets(stop, marks),
    })),
  );
  const waiting = $derived(stops.filter(({ open }) => open.length > 0));
  const planetsHere = $derived(stops.flatMap(({ stop }) => stop.targets));
  const sampledHere = $derived(
    planetsHere.filter((target) => target.sampled_at).length,
  );
  const markedHere = $derived(
    planetsHere.length -
      sampledHere -
      stops.reduce((sum, { open }) => sum + open.length, 0),
  );
  const listed = $derived(showMarked ? stops : waiting);
  const rows = $derived(everyRow ? listed : listed.slice(0, FIRST_ROWS));
  const oneSpecies = $derived(answer?.looking_for.species.length === 1);
  const pays = $derived(answer ? payRange(answer) : null);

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
      now = new Date();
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

  /** Marks planets, or takes their marks off. */
  function mark(
    targets: readonly ExobiologyTarget[],
    as: ExobiologyMark | null,
  ): void {
    // Read again first: another tab may have marked something.
    const kept = exobiology.read().value;
    const these = new Set(targets.map((target) => target.body_id));
    const others = Object.fromEntries(
      Object.entries(kept.marks).filter(([body]) => !these.has(body)),
    );
    exobiology.set({
      ...kept,
      marks:
        as === null
          ? others
          : {
              ...others,
              ...Object.fromEntries([...these].map((body) => [body, as])),
            },
    });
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
    <div class="exo-species">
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
      nearby where {species === SPECIES[0].id
        ? `${SPECIES[0].name} is likely`
        : 'one of the best-paid species is likely or can grow'}.
    </p>
  {:else if answer.total === 0 && sampledHere === 0}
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
        <h2 data-testid="exo-total">
          {answer.total === 0
            ? `You have sampled every likely planet within ${answer.radius_ly} ly of ${answer.start.name}`
            : totalLine(answer)}
        </h2>
        <p class="state-copy">
          {oneSpecies
            ? `${answer.looking_for.name} pays`
            : `These ${answer.looking_for.species.length} species pay`}
          {pays?.alone}, or {pays?.bonus} with the
          <Term
            label="first-time bonus"
            help="Paid to the first commander to sell a species from that planet. It is gone in systems people live in, so those are left out."
          />.
        </p>
        {#if searchedLine(answer)}
          <p class="state-copy" data-testid="exo-cut">{searchedLine(answer)}</p>
        {/if}
      </div>
    </div>

    {#key answer}
      {#if answer.total > 0}<NextStop
          stop={waiting[0]?.stop ?? null}
          planets={waiting[0]?.open ?? []}
          after={waiting[1]?.stop ?? null}
          onmark={mark}
          onundo={(planets) => mark(planets, null)}
        />{/if}
    {/key}

    {#if rows.length > 0}
      <table class="exo-table" data-testid="exo-table">
        <caption class="exo-hidden">{totalLine(answer)}, best first</caption>
        <thead>
          <tr>
            <th scope="col"><span class="exo-hidden">Place</span></th>
            <th scope="col">System and planets</th>
            <th scope="col"
              ><Term
                label="Chance"
                help={oneSpecies
                  ? 'How often planets like this one have the species.'
                  : 'A percentage is how often planets like this one have Stratum Tectonicas. For the others nobody has measured that. "Can grow" means players have found the species on planets of this kind, and no more.'}
              /></th
            >
            <th scope="col" class="exo-wide"
              ><Term
                label="Worth about"
                help={`The pay to expect, with the odds of the species and of the bonus counted. Planets of one system are one trip, and the list goes by the trip's pay for each hour. That is a rough guide and on the high side. ${
                  oneSpecies
                    ? 'A long shot can rank high: you scan first, and land only if there is life.'
                    : 'First come systems where a species is known to be there or its chance is measured; then those where one can grow and there is life; then those where nobody has counted the life. Of several species that can grow on a planet only the best paid counts, unless they are known to be there.'
                }`}
              /></th
            >
            <th scope="col" class="exo-wide">Jumps</th>
            <th scope="col"
              ><Term
                label="Bonus"
                help={answer.walks_recorded
                  ? 'Whether the first-time bonus is probably still there. "Walked on" and "Seen free" come from what players reported. The others are odds: nobody has said who has walked there.'
                  : 'Whether the first-time bonus is probably still there. These are odds: ED-Finder has no record yet of who has walked where.'}
              /></th
            >
            <th scope="col" class="exo-wide"
              ><span class="exo-hidden">Mark it</span></th
            >
          </tr>
        </thead>
        {#each rows as { stop, open } (stop.system.id64)}
          {@const planets = showMarked ? stop.targets : open}
          {@const alone = stop.targets.length === 1 ? stop.targets[0] : null}
          <tbody data-testid="exo-stop">
            <tr class:exo-marked={open.length === 0} data-testid="exo-row">
              <td class="exo-rank">{stop.rank}</td>
              <th scope="rowgroup">
                <span class="exo-system"
                  >{stop.system.name}<CopyText text={stop.system.name} /></span
                >
                {#if alone}
                  {@render planetName(stop, alone)}
                {:else}
                  <small
                    >{planets.length === 1
                      ? '1 planet left'
                      : `${planets.length} planets on one trip`}</small
                  >
                {/if}
                <span class="exo-narrow"
                  >{millions(
                    worthTogether(stop, open.length ? open : stop.targets),
                    0,
                  )}{stop.evidence === 'known' ? '' : ' if it is there'} · {jumpsText(
                    stop.jumps,
                  )}</span
                >
              </th>
              <td class="exo-number"
                >{#if alone}{@render chance(alone)}{/if}</td
              >
              <td class="exo-number exo-wide"
                >{millions(
                  worthTogether(stop, open.length ? open : stop.targets),
                  0,
                )}
                <small
                  >{stop.evidence !== 'known'
                    ? 'if it is there'
                    : open.length > 0 && open.length === unsampled(stop).length
                      ? `${millions(stop.cr_per_hour, 0)} an hour`
                      : ''}</small
                ></td
              >
              <td class="exo-wide"
                >{jumpsText(stop.jumps)}
                <small>{stop.distance_ly} ly</small></td
              >
              <td
                >{#if alone}{@render bonus(alone)}{/if}</td
              >
              <td class="exo-wide exo-marks">
                {#if open.length === 0}
                  <span>{offTheList(stop, marks)}</span>
                  {#if unsampled(stop).length > 0}
                    <button
                      type="button"
                      class="secondary-button"
                      aria-label={`Put ${stop.system.name} back on the list`}
                      onclick={() => mark(stop.targets, null)}>Put back</button
                    >
                  {/if}
                {:else}
                  <button
                    type="button"
                    class="secondary-button"
                    aria-label={`Done with ${stop.system.name}`}
                    onclick={() => mark(open, 'done')}>Done</button
                  >
                  <button
                    type="button"
                    class="secondary-button"
                    aria-label={`Skip ${stop.system.name}`}
                    onclick={() => mark(open, 'skip')}>Skip</button
                  >
                {/if}
              </td>
            </tr>
            {#if !alone}
              {#each planets as target (target.body_id)}
                <tr
                  class="exo-planet"
                  class:exo-marked={marks[target.body_id] !== undefined ||
                    target.sampled_at}
                  data-testid="exo-planet"
                >
                  <td></td>
                  <th scope="row">{@render planetName(stop, target)}</th>
                  <td class="exo-number">{@render chance(target)}</td>
                  <td class="exo-number exo-wide"
                    >{millions(target.pay_cr, 0)}
                    {#if stop.evidence === 'known' && target.evidence !== 'known'}<small
                        >if it is there</small
                      >{/if}</td
                  >
                  <td class="exo-wide"></td>
                  <td>{@render bonus(target)}</td>
                  <td class="exo-wide"></td>
                </tr>
              {/each}
            {/if}
          </tbody>
        {/each}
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
      {#if markedHere + sampledHere > 0}
        <label class="exo-show-marked">
          <input type="checkbox" bind:checked={showMarked} />
          {showLeftOut(markedHere, sampledHere)}
        </label>
      {/if}
    </div>
  {/if}
{/if}

{#if opened && answer}
  {@const { stop, target } = opened}
  {#key target.body_id}
    <TargetPanel
      {target}
      {stop}
      {now}
      start={answer.start.name}
      mark={marks[target.body_id] ?? null}
      onmark={(as) => {
        mark([target], as);
        opened = null;
      }}
      onclose={() => (opened = null)}
    />
  {/key}
{/if}

{#snippet planetName(stop: ExobiologyStop, target: ExobiologyTarget)}
  <button
    type="button"
    class="exo-open"
    aria-expanded={opened?.target.body_id === target.body_id}
    aria-label={`Planet ${shortBody(target, stop.system.name)}, ${stop.system.name}: why this one`}
    onclick={() => (opened = { stop, target })}
    data-testid="exo-open">Planet {shortBody(target, stop.system.name)}</button
  >
  {#if target.sampled_at}
    <span class="exo-sampled" data-testid="exo-sampled"
      >you sampled it on {onDay(target.sampled_at)}</span
    >
  {:else if target.landing === 'old_record'}
    <span class="exo-check">check you can land</span>
  {/if}
  {#if !oneSpecies}
    <small>{countedNames(target)}</small>
  {/if}
{/snippet}

{#snippet chance(target: ExobiologyTarget)}
  {#if !target.sampled_at}
    {chanceText(target.finds[0])}
    {#if lifeText(target)}<small>{lifeText(target)}</small>{/if}
  {/if}
{/snippet}

{#snippet bonus(target: ExobiologyTarget)}
  {#if !target.sampled_at}
    {@const badge = bonusBadge(target, now)}
    <span class={['exo-badge', `exo-${badge.tone}`]}>{badge.text}</span>
  {/if}
{/snippet}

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
  /* The planets of one system stand together under its name. */
  .exo-table tr:has(+ .exo-planet) > * {
    border-bottom: 0;
  }
  .exo-table .exo-planet > * {
    padding-block: 0.15rem 0.35rem;
  }
  .exo-table .exo-planet th {
    padding-left: 1.75rem;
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
  .exo-sampled {
    margin-left: 0.5rem;
    color: var(--text-muted);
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
  .exo-marked .exo-rank,
  .exo-marked .exo-open {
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
    .exo-species,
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
    /* "Seen free in March 2026" would take the width the names need. */
    .exo-badge {
      max-width: 6.5rem;
      border-radius: var(--radius-sm);
      white-space: normal;
    }
    .exo-check,
    .exo-sampled {
      display: block;
      margin-left: 0;
    }
    .exo-table th,
    .exo-table td {
      padding-inline: 0.35rem;
    }
    .exo-table .exo-planet th {
      padding-left: 0.9rem;
    }
  }
</style>
