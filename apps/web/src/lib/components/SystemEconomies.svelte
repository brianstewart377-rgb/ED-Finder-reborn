<script lang="ts">
  import type { EconomyCardPick } from '$lib/api/client';
  import { page } from '$app/state';
  import type { Id64 } from '$lib/domain/id64';
  import { ECONOMY_NAMES } from '$lib/features/explore/economy-state';
  import {
    HELP,
    alternativesWords,
    bodyKindWords,
    economyLabel,
    nothingElseWords,
    otherBrief,
    reserveRows,
    roomLines,
    summaryWords,
    unknownNames,
    unknownLines,
    upToWords,
    warningWords,
    worstColour,
  } from '$lib/features/explore/economy-words';
  import EconomyWhy from '$lib/features/explore/EconomyWhy.svelte';
  import {
    lookedFor,
    needsItsCard,
    picksFor,
  } from '$lib/features/explore/looked-for';
  import {
    createSystemEconomies,
    isAbsent,
  } from '$lib/features/explore/system-economies.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import {
    countedSlots,
    countedSystemWords,
  } from '$lib/features/plan/counted-slots';
  import {
    asTheGameShows,
    economyColour,
    economyPercent,
  } from '$lib/features/plan/economy-presentation';
  import { colonyProjects } from '$lib/persistence/stores';
  import BodyName from './BodyName.svelte';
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
    name = '',
    active = true,
    lived = false,
    portsStand = false,
    onSourceChange,
  }: {
    id64: Id64;
    headingId: string;
    /** The system's: its bodies are "body 1 a". */
    name?: string;
    active?: boolean;
    /** People live there: it is what could be, and not what is. */
    lived?: boolean;
    /** Its first port has long been built. */
    portsStand?: boolean;
    /** Where the answer came from, for the page's sources pop-out. */
    onSourceChange?: (source: FactsSourceState) => void;
  } = $props();

  // Asked whichever tab is open: the page's sources pop-out, on every tab,
  // says which of Find's fills they came from.
  const economies = createSystemEconomies(() => id64);

  const answer = $derived(economies.data);
  const card = $derived(answer?.card);
  const picks = $derived(card?.picks ?? []);
  const counted = $derived(
    countedSlots($colonyProjects.value.state.projects, id64),
  );
  const mine = $derived(countedSystemWords(counted));
  // Opened from a search for a pair, or for Purest: what Find says of it for
  // that is no row of the table, where each economy is at its strongest.
  const looking = $derived(lookedFor(page.url.searchParams.get('from')));
  const found = $derived(
    answer && needsItsCard(looking) ? picksFor(answer, looking) : null,
  );
  // Economies no body here suits, in the game's order, after the others.
  const unsuited = $derived(
    ECONOMY_NAMES.filter(
      (economy) => !picks.some((pick) => pick.economies[0] === economy),
    ),
  );
  const alternatives = $derived(alternativesWords(picks));
  const unknown = $derived(
    unknownLines(unknownNames(picks), reserveRows(picks)),
  );
  /** What to take care of with the best one stands above the table; with
   * another one, in its row. */
  const warningsOf = (pick: EconomyCardPick | undefined): string[] => [
    ...new Set(
      (pick?.warnings ?? []).map((warning) => warningWords(warning, pick!)),
    ),
  ];
  const warnings = $derived(warningsOf(picks[0]));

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

{#snippet alsoThere(pick: EconomyCardPick)}
  {#if pick.also_at_that_port.length === 0}
    {nothingElseWords(pick)}
  {:else}
    {#each pick.also_at_that_port as other, index (other.economy)}
      {@const colour = other.place === 'second' ? null : worstColour(other)}
      <span class="other" data-compatibility={colour ?? undefined}
        >{otherBrief(other)}</span
      >{index < pick.also_at_that_port.length - 1 ? ', ' : ''}
    {/each}
  {/if}
{/snippet}

<section
  class="kit-panel system-economies"
  aria-labelledby={`${headingId}-economies`}
  aria-busy={economies.isPending && active}
>
  <h2 id={`${headingId}-economies`}>
    {#if picks.length && lived}<Term
        label="What each economy could reach"
        help="As if nothing stood there yet."
      />{:else}Economies{/if}
  </h2>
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
          onclick={() => economies.refetch()}>Try again</button
        >
      </div>
    {/if}
  {:else if card && card.room.bodies_known === 0}
    <p class="state-copy" data-economies-no-bodies>
      None of its bodies are known yet, so there is nothing to work out.
    </p>
  {:else if card}
    <!-- What to take care of comes before the numbers it is about. -->
    {#each warnings as warning (warning)}
      <p class="note take-care" data-economies-warning>{warning}</p>
    {/each}
    {#if !card.in_step}
      <p class="note take-care" data-economies-out-of-step>
        These numbers are from the newest data. Find's lists catch up {answer
          ?.context.facts.updating
          ? 'within a week'
          : 'tonight'}.
      </p>
    {/if}
    {#if found}
      <p data-economies-looked-for>
        {looking.economies.length > 1
          ? 'You looked for both at one body'
          : 'You looked for the purest'}:
        <strong>{summaryWords(found, name) || 'no body here suits it'}</strong>.
      </p>
    {/if}
    <div class="table-wrap">
      <table class="economies" aria-labelledby={`${headingId}-economies`}>
        <thead>
          <tr>
            <th scope="col">Economy</th>
            <th scope="col"
              ><Term
                of="up-to"
                label="Up to"
                help={alternatives ?? undefined}
              /></th
            >
            <th scope="col">Best body</th>
            <th scope="col" class="wide"
              ><Term
                label="Each facility adds"
                help={HELP.each_facility_adds}
              /></th
            >
            <th scope="col" class="wide"
              ><Term
                label="Port starts with"
                help={HELP.port_starts_with}
              /></th
            >
            <th scope="col" class="wide">Also at that port</th>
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
                {#if position > 0 && pick.warnings.length > 0}<span
                    class="level"
                    data-economies-warning
                    ><Term
                      label="take care"
                      help={warningsOf(pick).join(' ')}
                    /></span
                  >{/if}
              </th>
              <td
                class="number up-to"
                style:--share={asTheGameShows(numbers.ground_part) / 10}
                >{upToWords(numbers.ground_part)}</td
              >
              <td>
                <span class="body-name"
                  ><BodyName name={pick.body.name} system={name} /></span
                >
                <span class="body-kind">{bodyKindWords(pick.body)}</span>
              </td>
              <td class="number wide"
                >{economyPercent(numbers.each_facility_adds)}</td
              >
              <td class="number wide"
                >{economyPercent(numbers.port_starts_with)}</td
              >
              <td class="also wide">{@render alsoThere(pick)}</td>
            </tr>
            <!-- Narrow: the last three columns, under their row. -->
            <tr class="rest" data-economy-rest={pick.economies[0]}>
              <td colspan="3">
                <details>
                  <summary>More about {economyLabel(pick.economies[0])}</summary
                  >
                  <p>
                    <Term
                      label="Each facility adds"
                      help={HELP.each_facility_adds}
                    />
                    <strong>{economyPercent(numbers.each_facility_adds)}</strong
                    >
                  </p>
                  <p>
                    <Term
                      label="Port starts with"
                      help={HELP.port_starts_with}
                    />
                    <strong>{economyPercent(numbers.port_starts_with)}</strong>
                  </p>
                  <p>
                    {#if pick.also_at_that_port.length > 0}Also at that port:
                    {/if}{@render alsoThere(pick)}
                  </p>
                </details>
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
    <!-- One thing a line: what is not known and what that does to the
         numbers, then the room on the ground, the room in orbit, and what to
         do about each. -->
    {#if unknown.length}
      <ul class="note lines" data-economies-unknown>
        {#each unknown as line (line)}<li>{line}</li>{/each}
      </ul>
    {/if}
    <div class="room" data-economies-room>
      <p><Term label="Room" help={HELP.room} />:</p>
      <ul class="lines">
        {#each roomLines(card.room) as line (line)}<li>{line}</li>{/each}
        {#if mine}
          <li>
            {mine}.{counted?.ground.bodies
              ? ' The numbers above go by your count.'
              : ''}
          </li>
        {/if}
      </ul>
    </div>
    {#if picks.length}
      <details class="how" data-economies-how>
        <summary>How each number is made up</summary>
        <EconomyWhy
          system={{ id64, name, level_with_previous: null, card }}
          context={answer!.context}
          inList={false}
          {portsStand}
        />
      </details>
    {/if}
  {/if}
</section>

<style>
  .system-economies {
    container-type: inline-size;
    display: grid;
    gap: 0.5rem;
    min-width: 0;
    padding: 0.9rem 1.1rem 1rem;
  }
  .system-economies h2 {
    margin: 0;
    font-size: 1.25rem;
    line-height: 1.15;
  }
  .system-economies p {
    margin: 0;
  }
  .note,
  .room,
  .also,
  .unsuited,
  .how summary {
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.4;
  }
  .room p,
  .lines {
    margin: 0;
  }
  .lines {
    display: grid;
    gap: 0.15rem;
    padding-left: 1.1rem;
    list-style: disc;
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
    padding: 0.4rem 0.9rem 0.4rem 0;
    border-bottom: 1px solid var(--line);
    text-align: left;
    vertical-align: middle;
  }
  .economies thead th {
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 500;
    white-space: nowrap;
  }
  .economies tbody th {
    font-weight: 600;
    white-space: nowrap;
  }
  .economies .number {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .economies tbody tr:not(.rest):hover {
    background: var(--neon-soft);
  }
  .economy {
    font-family: var(--font-hud);
    font-size: 1.1rem;
    font-weight: 700;
  }
  /* The number people come for, and a bar to compare it by. */
  .up-to {
    position: relative;
    min-width: 13rem;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.45rem;
    font-weight: 700;
    line-height: 1;
  }
  .up-to::after {
    content: '';
    position: absolute;
    top: calc(50% - 0.28rem);
    right: 1.6rem;
    /* Clear of "999%", in both looks. */
    left: 4.75rem;
    height: 0.56rem;
    border-radius: var(--bar-radius);
    background:
      var(--bar-face) 0 / calc(var(--share, 0) * 100%) 100% no-repeat,
      var(--bar-rest);
    mask-image: var(--bar-cut);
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
  .economies .rest {
    display: none;
  }
  .rest p,
  .rest summary {
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.5;
  }
  .rest summary {
    cursor: pointer;
  }
  .rest strong {
    color: var(--text);
  }
  /* Too narrow for six columns: "Up to" and the body stay, and the rest of
     each row is in a fold under it. */
  @container (max-width: 50rem) {
    .economies .wide {
      display: none;
    }
    .economies .rest {
      display: table-row;
    }
    .economies [data-economy-row]:not([data-economy-unsuited]) > * {
      padding-bottom: 0;
      border-bottom: 0;
    }
    .body-name {
      white-space: normal;
    }
    .up-to {
      min-width: 0;
    }
    .up-to::after {
      display: none;
    }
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
  .system-economies .take-care {
    padding: 0.5rem 0.8rem;
    border: 1px solid var(--badge-line);
    border-radius: var(--radius);
    background: var(--badge-face);
    color: var(--badge-text);
  }
  .how summary {
    cursor: pointer;
  }
  .how[open] summary {
    margin-bottom: 0.6rem;
  }
  .economies-error {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
</style>
