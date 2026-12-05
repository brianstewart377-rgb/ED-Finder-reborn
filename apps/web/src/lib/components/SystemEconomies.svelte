<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { ApiError, getSystemEconomies } from '$lib/api/client';
  import type { EconomyCardPick } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import type { Id64 } from '$lib/domain/id64';
  import { ECONOMY_NAMES } from '$lib/features/explore/economy-state';
  import {
    HELP,
    alternativesWords,
    amount,
    bodyKindWords,
    economyLabel,
    inWords,
    nothingElseWords,
    otherBrief,
    roomWords,
    unknownNames,
    warningWords,
    worstColour,
  } from '$lib/features/explore/economy-words';
  import EconomyWhy from '$lib/features/explore/EconomyWhy.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { economyColour } from '$lib/features/plan/economy-presentation';
  import type { FactsSourceState } from './source-freshness';

  // Inspect's Overview leads with what each of the seven economies can do in
  // the system: the body that suits it best, the game's two numbers for it,
  // what "up to" adds up to, and the port's other economies there; strongest
  // first, as Find's Strongest order ranks them ("Ratings rebuild — design",
  // step 7). Every number is the API's, worked out by the planner's own
  // code; "How each number is made up" names the rule behind it.
  let {
    id64,
    headingId,
    active = true,
    onSourceChange,
  }: {
    id64: Id64;
    headingId: string;
    active?: boolean;
    /** Where the answer came from, for the page's sources pop-out. */
    onSourceChange?: (source: FactsSourceState) => void;
  } = $props();

  // 404: Find keeps no facts for the system (beyond 500 ly of inhabited
  // space). 422: an id64 beyond the signed 64-bit key space.
  const isAbsent = (error: unknown): boolean =>
    error instanceof ApiError && (error.status === 404 || error.status === 422);

  // Asked whichever tab is open: the page's sources pop-out, on every tab,
  // says which of Find's fills they came from.
  const economies = createQuery(() => ({
    queryKey: queryKeys.systemEconomies(id64),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getSystemEconomies(id64, signal),
    retry: (failureCount: number, error: unknown) =>
      !isAbsent(error) && failureCount < 1,
  }));

  const answer = $derived(economies.data);
  const card = $derived(answer?.card);
  const picks = $derived(card?.picks ?? []);
  // Economies no body here suits, in the game's order, after the others.
  const unsuited = $derived(
    ECONOMY_NAMES.filter(
      (economy) => !picks.some((pick) => pick.economies[0] === economy),
    ),
  );
  const alternatives = $derived(
    alternativesWords(picks.map((pick) => pick.numbers[0])),
  );
  const unknown = $derived(unknownNames(picks));
  const warnings = $derived.by(() => {
    const said: string[] = [];
    for (const pick of picks)
      for (const warning of pick.warnings) {
        const words = warningWords(warning, pick);
        if (!said.includes(words)) said.push(words);
      }
    return said;
  });

  $effect(() => {
    onSourceChange?.({
      id64,
      status: economies.isPending
        ? 'loading'
        : economies.isError
          ? isAbsent(economies.error)
            ? 'unknown'
            : 'unavailable'
          : 'available',
      facts: economies.data?.context.facts ?? null,
      retry: () => void economies.refetch(),
    });
  });

  /** Beside an economy that stands level with the one above it. */
  function levelWords(pick: EconomyCardPick, position: number): string {
    return position > 0 && pick.level_with_previous
      ? `level with ${economyLabel(picks[position - 1].economies[0])}`
      : '';
  }
</script>

{#snippet economyName(economy: string)}
  <span class="economy" style:color={economyColour(economy)}
    >{economyLabel(economy)}</span
  >
{/snippet}

<section
  class="system-economies"
  aria-labelledby={`${headingId}-economies`}
  aria-busy={economies.isPending && active}
>
  <h2 id={`${headingId}-economies`}>Economies</h2>
  {#if economies.isPending}
    <p class="state-copy" role="status">Reading its economies…</p>
  {:else if economies.isError}
    {#if isAbsent(economies.error)}
      <p class="state-copy" data-economies-absent>
        Find keeps its facts only for systems within 500 ly of an inhabited
        system, and has none for this one.
      </p>
    {:else}
      <div class="economies-error" role="alert">
        <p class="state-copy">Its economies could not be loaded.</p>
        <button
          class="secondary-button"
          type="button"
          onclick={() => economies.refetch()}>Retry</button
        >
      </div>
    {/if}
  {:else if card && card.room.bodies_known === 0}
    <p class="state-copy" data-economies-no-bodies>
      None of its bodies are known yet, so there is nothing to work out.
    </p>
  {:else if card}
    <p class="lede">
      What each economy can do here, strongest first, at the body that suits it
      best.
    </p>
    <div class="table-wrap">
      <table class="economies" aria-labelledby={`${headingId}-economies`}>
        <thead>
          <tr>
            <th scope="col">Economy</th>
            <th scope="col">Best body</th>
            <th scope="col"
              ><Term
                label="Each facility adds"
                help={HELP.each_facility_adds}
              /></th
            >
            <th scope="col"
              ><Term
                label="Port starts with"
                help={HELP.port_starts_with}
              /></th
            >
            <th scope="col"><Term label="Up to" help={HELP.up_to} /></th>
            <th scope="col">Also at that port</th>
          </tr>
        </thead>
        <tbody>
          {#each picks as pick, position (pick.economies[0])}
            {@const numbers = pick.numbers[0]}
            {@const level = levelWords(pick, position)}
            <tr data-economy-row={pick.economies[0]}>
              <th scope="row">
                {@render economyName(pick.economies[0])}
                {#if level}<span class="level">{level}</span>{/if}
              </th>
              <td>
                <span class="body-name">{pick.body.name}</span>
                <span class="body-kind">{bodyKindWords(pick.body)}</span>
              </td>
              <td>{amount(numbers.each_facility_adds)}</td>
              <td>{amount(numbers.port_starts_with)}</td>
              <td class="up-to">{amount(numbers.ground_part)}</td>
              <td class="also">
                {#if pick.also_at_that_port.length === 0}
                  {nothingElseWords(pick)}
                {:else}
                  {#each pick.also_at_that_port as other, index (other.economy)}
                    {@const colour =
                      other.place === 'second' ? null : worstColour(other)}
                    <span class="other" data-compatibility={colour ?? undefined}
                      >{otherBrief(other)}</span
                    >{index < pick.also_at_that_port.length - 1 ? ', ' : ''}
                  {/each}
                {/if}
              </td>
            </tr>
          {/each}
          {#each unsuited as economy (economy)}
            <tr data-economy-row={economy} data-economy-unsuited>
              <th scope="row">{@render economyName(economy)}</th>
              <td colspan="5" class="unsuited">No body here suits it.</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if alternatives}
      <p class="note" data-economies-alternatives>{alternatives}</p>
    {/if}
    {#if unknown.length}
      <p class="note" data-economies-unknown>
        Not known, so not counted: {inWords(unknown, 'and')}.
      </p>
    {/if}
    {#each warnings as warning (warning)}
      <p class="note take-care" data-economies-warning>{warning}</p>
    {/each}
    {#if !card.in_step}
      <p class="note take-care" data-economies-out-of-step>
        The galaxy data for this system changed after Find last worked out its
        facts. These numbers are from the data as it is now; Find's lists catch
        up at the next scoring run.
      </p>
    {/if}
    <p class="room" data-economies-room>
      <Term label="Room" help={HELP.room} />: {roomWords(card.room)}
    </p>
    {#if picks.length}
      <details class="how" data-economies-how>
        <summary>How each number is made up</summary>
        <EconomyWhy
          system={{ id64, level_with_previous: null, card }}
          context={answer!.context}
          inList={false}
        />
      </details>
    {/if}
  {/if}
</section>

<style>
  .system-economies {
    display: grid;
    gap: 0.5rem;
    min-width: 0;
  }
  .system-economies h2 {
    margin: 0;
    font-size: 1.05rem;
  }
  .system-economies p {
    margin: 0;
  }
  .lede,
  .note,
  .room,
  .also,
  .unsuited,
  .how summary {
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.4;
  }
  .table-wrap {
    overflow-x: auto;
  }
  .economies {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.85rem;
  }
  .economies th,
  .economies td {
    padding: 0.3rem 0.9rem 0.3rem 0;
    border-bottom: 1px solid var(--line);
    text-align: left;
    vertical-align: baseline;
  }
  .economies thead th {
    color: var(--text-muted);
    font-size: 0.72rem;
    font-weight: 500;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    white-space: nowrap;
  }
  .economies tbody th {
    font-weight: 600;
    white-space: nowrap;
  }
  .economies td:nth-child(3),
  .economies td:nth-child(4),
  .economies td:nth-child(5) {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .up-to {
    color: var(--text);
    font-weight: 700;
  }
  .body-name {
    display: block;
    color: var(--text);
    white-space: nowrap;
  }
  .level,
  .body-kind {
    display: block;
    color: var(--text-muted);
    font-size: 0.78rem;
    font-weight: 400;
  }
  /* The guide's four colours for an economy in third place or lower, as on
     Find's results. The words beside the dot say the same, so the colour is
     never alone. */
  .other[data-compatibility]::before {
    content: '';
    display: inline-block;
    width: 0.55rem;
    height: 0.55rem;
    margin-right: 0.3rem;
    border-radius: 50%;
    background: var(--text-dim);
  }
  .other[data-compatibility='green']::before {
    background: var(--ok);
  }
  .other[data-compatibility='yellow']::before {
    background: var(--warn);
  }
  .other[data-compatibility='orange']::before {
    background: var(--warn);
    box-shadow: 0 0 0 1px var(--danger);
  }
  .other[data-compatibility='red']::before {
    background: var(--danger);
  }
  .take-care {
    color: var(--warn);
  }
  .how summary {
    cursor: pointer;
  }
  .economies-error {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
</style>
