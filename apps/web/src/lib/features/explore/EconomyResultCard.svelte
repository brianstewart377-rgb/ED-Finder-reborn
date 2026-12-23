<script lang="ts">
  import type {
    EconomyCardBody,
    EconomyCardPick,
    EconomyFindContext,
    EconomySystem,
  } from '$lib/api/client';
  import {
    bodyRoomWords,
    countedSlots,
    countedSystemWords,
  } from '$lib/features/plan/counted-slots';
  import { economyColour } from '$lib/features/plan/economy-presentation';
  import { colonyProjects } from '$lib/persistence/stores';
  import Term from './Term.svelte';
  import {
    HELP,
    alternativesWords,
    amount,
    arrivalWords,
    bodyKindWords,
    economiesLabel,
    economyLabel,
    inWords,
    LEVEL_WORDS,
    noGroundWords,
    nothingElseWords,
    otherBrief,
    outOfStepWords,
    populationWords,
    roomWords,
    sharesWords,
    unknownNames,
    unknownWords,
    warningWords,
    worstColour,
  } from './economy-words';

  // The details of one result of Find by economy: the body to build on, the
  // game's two numbers for each economy asked for with what they add up to,
  // the port's other economies, the system's room, and what is not known.
  // Every number is the API's; "Why here?" gives the rule behind each.
  let {
    system,
    context,
  }: {
    system: EconomySystem;
    /** What the answer was asked for, and the guide's pages it names. */
    context: EconomyFindContext;
  } = $props();

  // Each table is named by the line above it that says where to build.
  const uid = $props.id();
  const card = $derived(system.card);
  const counted = $derived(
    countedSlots($colonyProjects.value.state.projects, system.id64),
  );
  const mine = $derived(countedSystemWords(counted));
  const asked = $derived(context.economies.length > 0);

  // With no economy asked for, a card is the system's two strongest
  // economies, one line of numbers each. The body to build on is said once
  // where both do best at the same body, which is most systems.
  type Place = {
    body: EconomyCardBody;
    lines: Array<{ pick: EconomyCardPick; level: string }>;
  };
  const places = $derived.by(() => {
    const found: Place[] = [];
    const picks = card?.picks ?? [];
    picks.forEach((pick, position) => {
      // Beside the second of two economies that stand level. The space is
      // part of the words, so that they read apart whatever lays them out.
      const level =
        position > 0 && pick.level_with_previous
          ? ` (level with ${economiesLabel(picks[position - 1].economies)})`
          : '';
      const last = found[found.length - 1];
      if (last && last.body.id === pick.body.id)
        last.lines.push({ pick, level });
      else found.push({ body: pick.body, lines: [{ pick, level }] });
    });
    return found;
  });
  // What is not known of either is named once ("Why here?" has the numbers
  // both ways), and every warning of theirs is still said, once.
  const unknown = $derived(unknownNames(card?.picks ?? []));
  const warnings = $derived.by(() => {
    const said: string[] = [];
    for (const pick of card?.picks ?? [])
      for (const warning of pick.warnings) {
        const words = warningWords(warning, pick);
        if (!said.includes(words)) said.push(words);
      }
    return said;
  });
</script>

{#snippet where(body: EconomyCardBody, id: string)}
  {@const arrival = arrivalWords(body)}
  <span class="build-at" {id}
    >Build at <strong>{body.name}</strong>, {bodyKindWords(body)}</span
  >
  <span class="body-facts"
    >{bodyRoomWords(body, counted)}{body.has_rings
      ? ' · rings or a belt'
      : ''}{arrival ? ` · ${arrival}` : ''}</span
  >
{/snippet}

{#snippet columns(pair: boolean)}
  <thead>
    <tr>
      <th scope="col">Economy</th>
      <th scope="col"
        ><Term label="Each facility adds" help={HELP.each_facility_adds} /></th
      >
      <th scope="col"
        ><Term label="Port starts with" help={HELP.port_starts_with} /></th
      >
      <th scope="col"
        ><Term label="Up to" help={pair ? HELP.up_to_pair : HELP.up_to} /></th
      >
    </tr>
  </thead>
{/snippet}

{#snippet economyName(economy: string)}
  <span class="economy" style:color={economyColour(economy)}
    >{economyLabel(economy)}</span
  >
{/snippet}

<div class="economy-card" data-economy-card={system.id64}>
  {#if system.level_with_previous}
    <p class="card-note" data-card-level={system.level_with_previous}>
      {LEVEL_WORDS[system.level_with_previous]}
    </p>
  {/if}
  {#if !card}
    <p class="card-note" data-card-missing>
      The details of this system could not be worked out. Its place in the list
      still stands.
    </p>
  {:else}
    {#if card.picks.length === 0}
      <p class="card-note" data-card-empty>
        {card.room.bodies_known === 0
          ? 'None of its bodies are known yet.'
          : asked
            ? `No body here suits ${economiesLabel(context.economies)}.`
            : 'No body here gives a port an economy to build on.'}
      </p>
    {/if}
    {#if !asked && card.picks.length}
      <div class="strongest" data-card-strongest>
        <p class="strongest-head" id={`${uid}-strongest`}>
          Its strongest economies
        </p>
        {#each places as place, index (index)}
          {@const counted = place.lines.map((line) => line.pick.numbers[0])}
          {@const alternatives = alternativesWords(counted)}
          {@const noGround = noGroundWords(counted)}
          <div class="place" data-card-place={place.body.id}>
            <p class="pick-head">
              {@render where(place.body, `${uid}-place-${index}`)}
            </p>
            <table
              class="numbers"
              aria-labelledby={`${uid}-strongest ${uid}-place-${index}`}
            >
              {@render columns(false)}
              <tbody>
                {#each place.lines as line (line.pick.economies.join('+'))}
                  {@const numbers = line.pick.numbers[0]}
                  <tr data-card-pick={line.pick.economies.join('+')}>
                    <th scope="row"
                      >{@render economyName(numbers.economy)}<span class="share"
                        >{line.level}</span
                      ></th
                    >
                    <td>{amount(numbers.each_facility_adds)}</td>
                    <td>{amount(numbers.port_starts_with)}</td>
                    <td class="up-to">{amount(numbers.ground_part)}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
            {#if alternatives}
              <p class="card-note" data-card-alternatives>{alternatives}</p>
            {/if}
            {#if noGround}
              <p class="card-note" data-card-no-ground>{noGround}</p>
            {/if}
          </div>
        {/each}
      </div>
      {#if unknown.length}
        <p class="card-note" data-card-unknown>
          Not known, so not counted: {inWords(unknown, 'and')}.
        </p>
      {/if}
      {#each warnings as warning (warning)}
        <p class="card-note take-care" data-card-warning>{warning}</p>
      {/each}
    {:else}
      {#each card.picks as pick, position (position)}
        {@const notKnown = unknownWords(pick)}
        {@const people = populationWords(pick)}
        {@const shares = sharesWords(pick)}
        {@const noGround = noGroundWords(pick.numbers)}
        <section class="pick" data-card-pick={pick.economies.join('+')}>
          <p class="pick-head">
            <span class="kit-chip">{economiesLabel(pick.economies)}</span>
            {@render where(pick.body, `${uid}-pick-${position}`)}
          </p>
          <table class="numbers" aria-labelledby={`${uid}-pick-${position}`}>
            {@render columns(pick.numbers.length > 1)}
            <tbody>
              {#each pick.numbers as numbers (numbers.economy)}
                <tr>
                  <th scope="row">{@render economyName(numbers.economy)}</th>
                  <td>{amount(numbers.each_facility_adds)}</td>
                  <td>{amount(numbers.port_starts_with)}</td>
                  <td class="up-to">{amount(numbers.ground_part)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
          {#if shares}<p class="card-note" data-card-shares>{shares}</p>{/if}
          {#if noGround}
            <p class="card-note" data-card-no-ground>{noGround}</p>
          {/if}
          {#if pick.also_at_that_port.length === 0}
            <p class="also">{nothingElseWords(pick)}</p>
          {:else}
            <p class="also">
              Also at that port:
              {#each pick.also_at_that_port as other, index (other.economy)}
                {@const colour =
                  other.place === 'second' ? null : worstColour(other)}
                <span class="other" data-compatibility={colour ?? undefined}
                  >{otherBrief(other)}</span
                >{index < pick.also_at_that_port.length - 1 ? ', ' : '.'}
              {/each}
            </p>
          {/if}
          {#if notKnown.length}
            <p class="card-note" data-card-unknown>
              Not known, so not counted: {inWords(notKnown, 'and')}.
            </p>
          {/if}
          {#each pick.warnings as warning (warning)}
            <p class="card-note take-care" data-card-warning={warning}>
              {warningWords(warning, pick)}
            </p>
          {/each}
          {#if people}<p class="card-note">{people}</p>{/if}
        </section>
      {/each}
    {/if}
    {#if card.also_level.length}
      <p class="card-note" data-card-also-level>
        Level with {economyLabel(
          card.picks[card.picks.length - 1]?.economies[0] ?? '',
        )} here: {inWords(card.also_level.map(economyLabel), 'and')}.
      </p>
    {/if}
    {#if !card.in_step}
      <p class="card-note take-care" data-card-out-of-step>
        {outOfStepWords(context)}
      </p>
    {/if}
  {/if}
  {#if card && card.room.bodies_known > 0}
    <p class="room" data-card-room>
      <Term label="Room" help={HELP.room} />: {roomWords(card.room)}{mine
        ? ` ${mine}.`
        : ''}
    </p>
  {/if}
</div>

<style>
  .economy-card {
    display: grid;
    gap: 0.35rem;
    min-width: 0;
    padding: 0 0.75rem 0.7rem 1rem;
    font-size: 0.85rem;
  }
  .economy-card :global(p) {
    margin: 0;
  }
  .pick,
  .strongest,
  .place {
    display: grid;
    gap: 0.3rem;
    min-width: 0;
  }
  .pick + .pick {
    padding-top: 0.4rem;
    border-top: 1px dashed var(--line);
  }
  .pick-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.2rem 0.6rem;
  }
  .pick-head .kit-chip {
    padding: 0.05rem 0.55rem;
    font-size: 0.78rem;
    white-space: nowrap;
  }
  .body-facts,
  .also,
  .room,
  .strongest-head,
  .card-note {
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.4;
  }
  .numbers {
    justify-self: start;
    width: auto;
    max-width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  .numbers th,
  .numbers td {
    padding: 0.1rem 1.1rem 0.1rem 0;
    text-align: left;
    vertical-align: baseline;
  }
  .numbers thead th {
    color: var(--text-muted);
    font-size: 0.72rem;
    font-weight: 500;
  }
  .numbers tbody th {
    font-weight: 600;
  }
  .numbers .up-to {
    color: var(--text);
    font-weight: 700;
  }
  .build-at :global(strong) {
    color: var(--text);
  }
  /* Two tables in one card line up: the first column is as wide in each. */
  .numbers th:first-child {
    min-width: 6.25rem;
  }
  .share {
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  /* The guide's four colours for an economy in third place or lower. The
     words beside the dot say the same, so the colour is never alone. */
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
</style>
