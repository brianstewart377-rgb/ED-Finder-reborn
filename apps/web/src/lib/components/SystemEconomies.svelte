<script lang="ts">
  import type { BuildBody, EconomyName } from '$lib/api/client';
  import { page } from '$app/state';
  import type { Id64 } from '$lib/domain/id64';
  import { alreadyFor, plannedFor } from '$lib/features/explore/already-for';
  import { ECONOMY_NAMES } from '$lib/features/explore/economy-state';
  import {
    bodyKindWords,
    bodyOfThis,
    economyLabel,
    inWords,
    reserveRows,
    roomLines,
    summaryWords,
    unknownNames,
    unknownLines,
    upToWords,
    warningWords,
    HELP,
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
    cleanerWords,
    inOrbitWords,
    marketOf,
    mostElsewhere,
    roomOf,
    rowsOf,
    severalWords,
    takenNow,
    whyWords,
    type Row,
    type Taken,
  } from '$lib/features/explore/where-to-build';
  import {
    countedSlots,
    countedSystemWords,
  } from '$lib/features/plan/counted-slots';
  import { economyColour } from '$lib/features/plan/economy-presentation';
  import { shortBodyName } from '$lib/features/plan/locations';
  import { colonyProjects } from '$lib/persistence/stores';
  import { chooseBodies, takenBodies } from '$lib/persistence/taken-bodies';
  import BodyName from './BodyName.svelte';
  import Key from './kit/Key.svelte';
  import type { FactsSourceState } from './source-freshness';

  // "Where to build what": for each of the seven economies the body to build it
  // on, with what its market will be like. The member takes a body for an
  // economy, and the other rows name their best of what is left. The order of
  // the bodies is the API's (where_to_build.py): a market as clean as can be
  // first, and then room. The biggest number any body could reach, by which
  // Find's Strongest list goes, stands beside it, smaller.
  let {
    id64,
    headingId,
    name = '',
    active = true,
    lived = false,
    portsStand = false,
    standing = [],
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
    /** The bodies its ports stand at, and what each is for. */
    standing?: readonly Taken[];
    /** Where the answer came from, for the page's sources pop-out. */
    onSourceChange?: (source: FactsSourceState) => void;
  } = $props();

  // Asked whichever tab is open: the page's sources pop-out, on every tab,
  // says which of Find's fills they came from.
  const economies = createSystemEconomies(() => id64);

  const answer = $derived(economies.data);
  const card = $derived(answer?.card);
  const where = $derived(answer?.where);
  const counted = $derived(
    countedSlots($colonyProjects.value.state.projects, id64),
  );
  const mine = $derived(countedSystemWords(counted));
  // Opened from a search for a pair, or for Purest: what Find says of it for
  // that is no row of the table.
  const looking = $derived(lookedFor(page.url.searchParams.get('from')));
  const found = $derived(
    answer && needsItsCard(looking) ? picksFor(answer, looking) : null,
  );

  const shortOf = (body: Pick<BuildBody, 'name'>): string =>
    name ? shortBodyName(body.name, name) : body.name;

  // -- what is taken ---------------------------------------------------------
  takenBodies.hydrate();
  const has = $derived(
    alreadyFor(
      standing,
      plannedFor($colonyProjects.value.state.projects, id64),
    ),
  );
  const chosen = $derived($takenBodies.value[id64] ?? {});
  const taken = $derived(takenNow(has, chosen));
  const rows = $derived(where ? rowsOf(where, taken) : []);
  const several = $derived(severalWords(rows, shortOf));
  function take(economy: EconomyName, body: string): void {
    chooseBodies(id64, { ...chosen, [economy]: body });
  }
  function letGo(economy: EconomyName): void {
    const rest = Object.fromEntries(
      Object.entries(chosen).filter(([one]) => one !== economy),
    );
    // What their plan or a port gives it stays let go; else it is forgotten.
    chooseBodies(
      id64,
      has.some((one) => one.economy === economy)
        ? { ...rest, [economy]: '' }
        : rest,
    );
  }
  const TAKEN_WORDS = { plan: 'In your plan', port: 'Its port stands' };

  const bodyOf = (id: string) => where!.bodies.find((one) => one.id === id)!;

  /** Every other body for an economy, the best first: the free ones, and then
   * those that are taken for another. */
  function othersOf(row: Row): { free: Option[]; gone: Option[] } {
    const options = row.of.places
      .filter((place) => place.body !== row.body?.id)
      .map((place): Option => {
        const body = bodyOf(place.body);
        const market = marketOf(body, row.economy, place.up_to);
        const by = taken.find((one) => one.body === body.id);
        return {
          id: body.id,
          by,
          words: `${shortOf(body)}: ${by ? `yours for ${economyLabel(by.economy)}` : market.words.charAt(0).toLowerCase() + market.words.slice(1)}, ${roomOf(body)}`,
        };
      });
    return {
      free: options.filter((one) => !one.by),
      gone: options.filter((one) => one.by),
    };
  }
  interface Option {
    id: string;
    words: string;
    by: Taken | undefined;
  }

  // Economies no body here suits, in the game's order, after the others.
  const unsuited = $derived(
    ECONOMY_NAMES.filter(
      (economy) => !rows.some((row) => row.economy === economy),
    ),
  );
  const unknown = $derived(
    unknownLines(
      unknownNames(where?.picks ?? []),
      reserveRows(where?.picks ?? []),
    ),
  );
  /** What to take care of at the body of a row. */
  const careOf = ({ place, body }: Row): string =>
    place && body
      ? [
          ...new Set(
            place.warnings.map((warning) => warningWords(warning, { body })),
          ),
        ].join(' ')
      : '';
  /** How the numbers of the rows are made up: of those at their first body. */
  const explained = $derived(
    (where?.picks ?? []).filter((pick) =>
      rows.some(
        (row) =>
          row.economy === pick.economies[0] && row.body?.id === pick.body.id,
      ),
    ),
  );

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
</script>

{#snippet economyName(economy: string)}
  <span class="economy" style:color={economyColour(economy)}
    >{economyLabel(economy)}</span
  >
{/snippet}

<section
  class="kit-panel system-economies"
  aria-labelledby={`${headingId}-economies`}
  aria-busy={economies.isPending && active}
>
  <h2 id={`${headingId}-economies`}>Where to build what</h2>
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
    {#if rows.length}
      <div class="lead">
        <p>
          The best body for each economy: a clean market first, then room to
          build. Take the ones you want, and the others show what is best
          without them.
        </p>
        {#if Object.keys(chosen).length}
          <Key onclick={() => chooseBodies(id64, {})} data-economies-again
            >Start again</Key
          >
        {/if}
      </div>
      {#if several}<p class="note" data-economies-several>{several}</p>{/if}
    {/if}
    <table class="economies" aria-labelledby={`${headingId}-economies`}>
      <thead>
        <tr>
          <th scope="col">Economy</th>
          <th scope="col">Build it on</th>
          <th scope="col"
            ><Term
              label="Its market"
              help="What a port there sells. A planet gives every port at it some economies of its own, wanted or not. The fewer there are beside the one you want, the cleaner the market."
            /></th
          >
          <th scope="col"><Term of="up-to" label="Up to" /></th>
          <th scope="col"><span class="whole">Take it</span></th>
        </tr>
      </thead>
      <tbody>
        {#each rows as row (row.economy)}
          {@const { economy, body } = row}
          {@const label = economyLabel(economy)}
          {@const care = careOf(row)}
          {@const others = othersOf(row)}
          {@const most = mostElsewhere(row)}
          <tr
            data-economy-row={economy}
            data-taken={row.taken ? '' : undefined}
          >
            <th scope="row">
              {@render economyName(economy)}
              {#if row.taken}<span class="small" data-taken-from
                  >{row.taken.from
                    ? TAKEN_WORDS[row.taken.from]
                    : 'You took it'}</span
                >{/if}
            </th>
            {#if body}
              {@const market = marketOf(
                body,
                economy,
                row.place?.up_to ?? null,
              )}
              {@const cleaner = cleanerWords(economy, market)}
              <td class="where">
                {#if !row.taken && !row.place?.good}<span
                    class="small"
                    data-least-bad>Nothing good left. Least bad:</span
                  >{/if}
                <strong class="body-name"
                  ><BodyName name={body.name} system={name} /></strong
                >
                <span class="body-kind">{bodyKindWords(body)}</span>
                <span class="small"
                  ><span data-why>{whyWords(row)}</span>{#if care}.
                    <span data-economies-warning
                      ><Term label="Take care" help={care} /></span
                    >{/if}</span
                >
                {#if row.shares.length}<span class="small" data-shares
                    >Shared with {inWords(row.shares.map(economyLabel), 'and')}:
                    one mixed market</span
                  >{/if}
                {#if row.alsoAt.length}<span class="small"
                    >And at {inWords(row.alsoAt.map(shortOf), 'and')}</span
                  >{/if}
                {#if !row.taken && row.of.in_orbit}<span
                    class="small"
                    data-in-orbit
                    >{inOrbitWords(
                      economy,
                      bodyOfThis(bodyOf(row.of.in_orbit).name, name),
                    )}</span
                  >{/if}
              </td>
              <td class="market" data-market={market.kind}>
                <Term label={market.words} help={market.help} />
                {#if cleaner}<span class="small">{cleaner}</span>{/if}
              </td>
              <td class="up-to">
                {#if row.place}<strong>{upToWords(row.place.up_to)}</strong
                  >{/if}
                {#if most}<span class="small" data-most
                    >{shortOf(bodyOf(most.body))} reaches {upToWords(
                      most.up_to,
                    )}</span
                  >{/if}
              </td>
            {:else}
              <td colspan="3" class="unsuited">No body is left for it.</td>
            {/if}
            <td class="keys">
              {#if row.taken}
                <Key
                  onclick={() => letGo(economy)}
                  aria-label={`Let go of ${body ? shortOf(body) : 'it'} for ${label}`}
                  >Let go</Key
                >
              {:else if body}
                <Key
                  onclick={() => take(economy, body.id)}
                  aria-label={`Take ${shortOf(body)} for ${label}`}
                  >Take {shortOf(body)}</Key
                >
              {/if}
              {#if others.free.length + others.gone.length}
                <select
                  aria-label={`Another body for ${label}`}
                  value=""
                  onchange={(event) => {
                    const { value } = event.currentTarget;
                    event.currentTarget.value = '';
                    if (value) take(economy, value);
                  }}
                >
                  <option value="">Another body</option>
                  {#each others.free as one (one.id)}<option value={one.id}
                      >{one.words}</option
                    >{/each}
                  {#if others.gone.length}<optgroup label="Share one of yours">
                      {#each others.gone as one (one.id)}<option value={one.id}
                          >{one.words}</option
                        >{/each}
                    </optgroup>{/if}
                </select>
              {/if}
            </td>
          </tr>
        {/each}
        {#each unsuited as economy (economy)}
          <tr data-economy-row={economy} data-economy-unsuited>
            <th scope="row">{@render economyName(economy)}</th>
            <td colspan="4" class="unsuited">No body here suits it.</td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if new Set(taken.map((one) => one.body)).size > 1}
      <p class="note" data-economies-weak>
        Each build also gives the ports at your other bodies 5% of its own
        economy. That takes nothing from the two strongest there.
      </p>
    {/if}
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
    {#if explained.length}
      <details class="how" data-economies-how>
        <summary>How each number is made up</summary>
        <EconomyWhy
          system={{
            id64,
            name,
            level_with_previous: null,
            card: { ...card, picks: explained },
          }}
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
  .lead {
    display: flex;
    align-items: start;
    justify-content: space-between;
    gap: 1rem;
  }
  .lead p {
    max-width: 62ch;
    line-height: 1.45;
  }
  .note,
  .room,
  .unsuited,
  .small,
  .body-kind,
  .how summary {
    color: var(--text-muted);
    font-size: 0.82rem;
    font-weight: 400;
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
  .economies {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.9rem;
  }
  .economies th,
  .economies td {
    padding: 0.55rem 0.9rem 0.55rem 0;
    border-bottom: 1px solid var(--line);
    text-align: left;
    vertical-align: top;
  }
  .economies thead th {
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 500;
    white-space: nowrap;
  }
  .economies tbody tr:hover {
    background: var(--neon-soft);
  }
  /* A body that is taken: its row is lit at the side. */
  .economies tr[data-taken] {
    background: var(--neon-soft);
    box-shadow: inset 0.2rem 0 0 var(--accent);
  }
  .economies tr[data-taken] th {
    padding-left: 0.7rem;
  }
  .economy {
    font-family: var(--font-hud);
    font-size: 1.1rem;
    font-weight: 700;
    white-space: nowrap;
  }
  .body-name {
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1.15;
  }
  .small {
    display: block;
  }
  .body-kind {
    margin-left: 0.35rem;
  }
  .market {
    position: relative;
  }
  .economies .market {
    padding-left: 1.1rem;
  }
  .market::before {
    content: '';
    position: absolute;
    left: 0;
    width: 0.6rem;
    height: 0.6rem;
    margin-top: 0.4rem;
    border-radius: 50%;
    background: var(--text-dim);
  }
  .market[data-market='clean']::before {
    background: var(--ok);
  }
  .market[data-market='mixed']::before {
    background: var(--warn);
  }
  .up-to {
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .up-to strong {
    color: var(--text);
    font-weight: 600;
  }
  .keys {
    width: 15.5rem;
    white-space: nowrap;
  }
  .keys :global(.kit-key) {
    min-width: 6.6rem;
  }
  .keys select {
    width: 7.8rem;
    min-height: 2.25rem;
    margin-left: 0.3rem;
    font-size: 0.78rem;
  }
  .whole {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* Too narrow for five columns: each economy is a card, its name and its
     keys at the top. */
  @container (max-width: 44rem) {
    .economies,
    .economies tbody {
      display: block;
    }
    .economies thead {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .economies tbody tr {
      display: grid;
      grid-template:
        'name up' auto 'where where' auto 'market market' auto 'keys keys' auto /
        minmax(0, 1fr) auto;
      gap: 0.3rem 0.8rem;
      padding: 0.7rem 0;
      border-bottom: 1px solid var(--line);
    }
    .economies tr[data-taken] {
      padding-left: 0.7rem;
    }
    .economies tbody :is(th, td),
    .economies tr[data-taken] th {
      padding: 0;
      border: 0;
    }
    .economies tbody .market {
      padding-left: 1rem;
    }
    .economies tbody th {
      grid-area: name;
    }
    .where,
    .unsuited {
      grid-area: where;
    }
    .market {
      grid-area: market;
    }
    .up-to {
      grid-area: up;
      text-align: right;
    }
    .keys {
      display: grid;
      grid-area: keys;
      grid-template-columns: 1fr 1fr;
      gap: 0.5rem;
      width: auto;
      margin-top: 0.2rem;
    }
    .keys :global(.kit-key),
    .keys select {
      width: 100%;
      min-height: 2.5rem;
      margin: 0;
    }
    .lead {
      flex-wrap: wrap;
    }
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
