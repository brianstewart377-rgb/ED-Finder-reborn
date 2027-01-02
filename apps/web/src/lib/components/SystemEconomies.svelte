<script lang="ts">
  import type { BuildBody, EconomyName } from '$lib/api/client';
  import { page } from '$app/state';
  import type { Id64 } from '$lib/domain/id64';
  import { alreadyFor, plannedFor } from '$lib/features/explore/already-for';
  import { ECONOMY_NAMES } from '$lib/features/explore/economy-state';
  import {
    bodyKindWords,
    economyLabel,
    inWords,
    reserveRows,
    roomLines,
    summaryWords,
    unknownNames,
    unknownLines,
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
    couldShare,
    inOrbitWords,
    marketOf,
    bodyTitle,
    careWords,
    strengthOf,
    STRENGTH_HELP,
    roomOf,
    rowsOf,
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
    portsStand = false,
    standing = [],
    onSourceChange,
  }: {
    id64: Id64;
    headingId: string;
    /** The system's: its bodies are "body 1 a". */
    name?: string;
    active?: boolean;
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
  // What they came here for chooses its body first, as Find names it.
  const wanted = $derived(
    looking.economies.length === 1 ? looking.economies[0] : undefined,
  );
  const rows = $derived(where ? rowsOf(where, taken, wanted) : []);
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

  const titleOf = (body: BuildBody): string => bodyTitle(body, name);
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
          : 'You looked for the cleanest market'}:
        <strong>{summaryWords(found, name) || 'no body here suits it'}</strong>.
      </p>
    {/if}
    {#if rows.length}
      <div class="lead">
        <p>
          Each economy on a body of its own, the one that suits it best. Press
          Use on those you want, and the others are worked out again without
          them.
        </p>
        {#if Object.keys(chosen).length}
          <Key onclick={() => chooseBodies(id64, {})} data-economies-again
            >Start again</Key
          >
        {/if}
      </div>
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
          <th scope="col"
            ><Term label="Strength if filled" help={STRENGTH_HELP} /></th
          >
          <th scope="col"><span class="whole">Use it</span></th>
        </tr>
      </thead>
      <tbody>
        {#each rows as row (row.economy)}
          {@const { economy, body } = row}
          {@const label = economyLabel(economy)}
          {@const strength = strengthOf(row, (id) => titleOf(bodyOf(id)))}
          {@const others = othersOf(row)}
          <tr
            data-economy-row={economy}
            data-taken={row.taken ? '' : undefined}
          >
            <th scope="row">
              {@render economyName(economy)}
              {#if row.taken}<span class="small" data-taken-from
                  >{row.taken.from
                    ? TAKEN_WORDS[row.taken.from]
                    : 'You chose this'}</span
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
                    data-least-bad>Nothing good left. The least bad:</span
                  >{/if}
                <strong class="body-name">{titleOf(body)}</strong>
                <span class="body-kind">{bodyKindWords(body)}</span>
                <span class="small"
                  ><span data-why>{whyWords(row)}</span
                  >{#each row.place?.warnings ?? [] as warning (warning)}.
                    <span data-economies-warning
                      ><Term
                        label={careWords(warning)}
                        help={warningWords(warning, { body })}
                      /></span
                    >{/each}</span
                >
                {#if row.alsoGoodFor.length && !row.shares.length}<span
                    class="small"
                    data-also-good
                    >Also good for {inWords(
                      row.alsoGoodFor.map(economyLabel),
                      'and',
                    )}</span
                  >{/if}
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
                      titleOf(bodyOf(row.of.in_orbit)),
                    )}</span
                  >{/if}
              </td>
              <td class="market" data-market={market.kind}>
                <Term label={market.words} help={market.help} />
                {#if cleaner}<span class="small">{cleaner}</span>{/if}
              </td>
              <td class="strength">
                {#if strength}
                  <span class="bar" style:--share={strength.share}></span>
                  <Term label={strength.word} help={strength.help} />
                {/if}
              </td>
            {:else}
              {@const share = couldShare(row, rows)}
              <td colspan="3" class="unsuited" data-no-body>
                No body is left for it.
                {#if share}It could share {titleOf(bodyOf(share.body))} with {inWords(
                    share.with.map(economyLabel),
                    'and',
                  )}.{/if}
              </td>
            {/if}
            <td class="keys">
              {#if row.taken}
                <Key
                  onclick={() => letGo(economy)}
                  aria-label={`Stop using ${body ? shortOf(body) : 'it'} for ${label}`}
                  >Stop using</Key
                >
              {:else if body}
                <Key
                  onclick={() => take(economy, body.id)}
                  aria-label={`Use ${shortOf(body)} for ${label}`}
                  >Use {shortOf(body)}</Key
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
      <p>
        <Term label="Room in the whole system" help={HELP.room} />: {roomLines(
          card.room,
        ).join(' ')}
        {#if mine}{mine}.{counted?.ground.bodies
            ? ' All of this goes by your count.'
            : ''}{/if}
      </p>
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
  .strength {
    white-space: nowrap;
  }
  .bar {
    display: inline-block;
    width: 5.5rem;
    height: 0.56rem;
    margin-right: 0.5rem;
    border-radius: var(--bar-radius);
    background:
      var(--bar-face) 0 / calc(var(--share, 0) * 100%) 100% no-repeat,
      var(--bar-rest);
    mask-image: var(--bar-cut);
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
    .strength {
      grid-area: up;
    }
    .bar {
      width: 4rem;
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
