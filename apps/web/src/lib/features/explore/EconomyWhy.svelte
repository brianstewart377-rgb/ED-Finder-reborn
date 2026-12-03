<script lang="ts">
  import type {
    EconomyCardNumbers,
    EconomyCardPick,
    EconomyFindContext,
    EconomyRule,
    EconomySystem,
  } from '$lib/api/client';
  import {
    amount,
    arrivalWords,
    BASE_WORDS,
    bodiesKnownWords,
    bodyKindWords,
    economiesLabel,
    economyLabel,
    facilityWords,
    groundSlotsWords,
    groundSum,
    guidePage,
    itemSum,
    landableWords,
    LEVEL_WORDS,
    orbitalWords,
    outOfStepWords,
    pageNote,
    placeWords,
    populationWords,
    reserveRangeWords,
    ruleWords,
    signalsWords,
    specialisedPortWords,
    WAY_WORDS,
    warningWords,
  } from './economy-words';

  // "Why here?": how each number on a result's card is made up, in words,
  // with the guide's page for each part, and the rules behind them. The
  // numbers and their parts are the API's; nothing is worked out here.
  let {
    system,
    context,
  }: {
    system: EconomySystem;
    context: EconomyFindContext;
  } = $props();

  const card = $derived(system.card);
  // What a body gives a port, with the guide's page for that table.
  const fromTheBody = $derived(
    `${BASE_WORDS.port}${pageNote(context, 'body_economies')}`,
  );

  /** The rules one card cites, in the rulebook's order. */
  const rules = $derived.by((): EconomyRule[] => {
    if (!card) return [];
    const cited: string[] = [];
    const cite = (ids: readonly string[]) => {
      for (const id of ids) if (!cited.includes(id)) cited.push(id);
    };
    for (const pick of card.picks) {
      for (const numbers of pick.numbers) {
        for (const way of numbers.ways) cite(way.rule_ids);
        if (numbers.port_start) cite(numbers.port_start.rule_ids);
      }
      for (const other of pick.also_at_that_port) cite(other.rule_ids);
      if (pick.also_at_that_port.length) cite(['RB-0021']);
      if (pick.population.length) cite(['RB-0023', 'RB-0024']);
    }
    return cited
      .sort()
      .map((id) => context.rules[id])
      .filter((rule): rule is EconomyRule => rule !== undefined);
  });

  /** What the "up to" number adds up from. */
  function upTo(pick: EconomyCardPick, numbers: EconomyCardNumbers): string {
    const sum = groundSum(numbers);
    const port = amount(numbers.port_starts_with);
    if (!sum) {
      if (pick.body.is_landable !== true)
        return `the port's ${port}; nothing can be built on the ground here. Facilities in orbit add to it.`;
      if (pick.body.ground_slots == null)
        return `the port's ${port}; its ground slots could not be predicted, so none is counted.`;
      return `the port's ${port}; none of the ground slots goes to it here.`;
    }
    const share =
      pick.numbers.length > 1
        ? `its share of the ground slots (${numbers.ground_slots_used})`
        : numbers.ground_slots_used === 1
          ? 'its 1 ground slot'
          : `each of its ${numbers.ground_slots_used} ground slots`;
    return `the port's ${port}, plus ${sum} for a facility on ${share}.`;
  }
</script>

<div class="economy-why" data-economy-why={system.id64}>
  {#if system.level_with_previous}
    <p class="why-note">{LEVEL_WORDS[system.level_with_previous]}</p>
  {/if}
  {#if !card}
    <p class="why-note">
      The details of this system could not be worked out, so there is nothing to
      explain here. Its place in the list still stands.
    </p>
  {:else}
    {#each card.picks as pick, position (position)}
      {@const arrival = arrivalWords(pick.body)}
      {@const signals = signalsWords(pick)}
      {@const people = populationWords(pick, context)}
      <section class="why-pick" data-why-pick={pick.economies.join('+')}>
        <h3>
          {economiesLabel(pick.economies)} at {pick.body.name}
        </h3>
        <p class="why-body">
          {bodyKindWords(pick.body)} · {groundSlotsWords(pick.body)}{pick.body
            .has_rings
            ? ' · rings or a belt, so room for an asteroid base'
            : ''}{arrival ? ` · ${arrival}` : ''}
        </p>
        {#each pick.numbers as numbers (numbers.economy)}
          {@const reserves = reserveRangeWords(numbers)}
          <div class="why-economy" data-why-economy={numbers.economy}>
            {#if pick.numbers.length > 1}
              <h4>{economyLabel(numbers.economy)}</h4>
            {/if}
            <p>
              <strong
                >Each facility adds {amount(
                  numbers.each_facility_adds,
                )}.</strong
              >
              The best of these ways:
            </p>
            <ul>
              {#each numbers.ways as way (way.where)}
                {@const built = facilityWords(way.facility_ids)}
                <li data-way={way.where} data-best={way.best}>
                  <strong>{WAY_WORDS[way.where]}: {amount(way.value)}.</strong>
                  That is {itemSum(way, BASE_WORDS.way)}.{built
                    ? ` Built as: ${built}.`
                    : way.where === 'nested'
                      ? ` A small port passes its economy on to the main one${guidePage(context, 'nested_port')}.`
                      : ''}
                </li>
              {/each}
            </ul>
            <p>
              <strong
                >A port here starts with {amount(
                  numbers.port_starts_with,
                )}.</strong
              >
              {#if numbers.port_start}
                That is {itemSum(numbers.port_start, fromTheBody)}.
              {:else}
                This body does not give a port {economyLabel(
                  numbers.economy,
                )}{guidePage(context, 'body_economies')}; facilities bring it.
              {/if}
            </p>
            <p>
              <strong>Up to {amount(numbers.ground_part)}:</strong>
              {upTo(pick, numbers)}
            </p>
            {#if reserves}
              <p data-why-reserves>
                <strong>Reserves are not known,</strong> so they are counted as
                neither good nor bad: {reserves}.
              </p>
            {/if}
          </div>
        {/each}
        <p class="why-body">
          "Up to" counts ground slots only: nobody knows how many orbital slots
          one body has until it is checked in game.{pick.body
            .ground_slots_at_limit
            ? ` The ground-slot rule stops at ${pick.body.ground_slots}; a few bodies have more${guidePage(context, 'ground_slots')}, and then "up to" is higher.`
            : ''}
        </p>
        <p class="why-body" data-why-colony-port>
          {specialisedPortWords(context)}
        </p>
        {#if pick.also_at_that_port.length}
          <p>
            <strong>Also at that port.</strong> A port's top two economies
            always get on{guidePage(
              context,
              'top_two',
            )}{pick.also_at_that_port.some((other) => other.marks.length > 0)
              ? `; the guide's table says how a third gets on with them${guidePage(context, 'third_economies')}. That table is its authors' best assessment, not a rule of the game.`
              : '.'}
          </p>
          <ul>
            {#each pick.also_at_that_port as other (other.economy)}
              <li data-why-other={other.economy}>
                <strong
                  >{economyLabel(other.economy)}
                  {amount(other.value)}.</strong
                >
                That is {itemSum(other, fromTheBody)}. It {placeWords(other)}.
              </li>
            {/each}
          </ul>
        {:else}
          <p>
            <strong>Nothing else at that port.</strong> A port here starts with
            no other economy{guidePage(context, 'pure_market')}.
          </p>
        {/if}
        {#if signals}<p data-why-signals>{signals}</p>{/if}
        {#if pick.unknowns.includes('volcanism')}
          <p>
            Whether {pick.body.name} has volcanism is not on record, so it is counted
            as having none.
          </p>
        {/if}
        {#if pick.unknowns.includes('tidal_lock')}
          <p>
            Whether {pick.body.name} is tidally locked is not on record, so it is
            counted as not locked. A locked body is worse for farms.
          </p>
        {/if}
        {#each pick.warnings as warning (warning)}
          <p class="take-care">{warningWords(warning, pick, context)}</p>
        {/each}
        {#if people}<p>{people}</p>{/if}
      </section>
    {/each}
    <section class="why-room" data-why-room>
      <h3>Room in the system</h3>
      {#if card.room.bodies_known === 0}
        <p>
          None of its bodies are known yet, so nothing can be said of its room.
        </p>
      {:else}
        <p>
          {bodiesKnownWords(card.room)}. {landableWords(card.room)}
        </p>
        <p>
          For the whole system, {orbitalWords(card.room)}.{card.room
            .orbital_slots
            ? ' About 8 systems in 10 fall inside such a range.'
            : ''}
        </p>
      {/if}
      <p>
        Your first port's place is fixed by the game: look for the flag in the
        system map{guidePage(context, 'first_port')}.
      </p>
    </section>
    {#if !card.in_step}<p class="take-care">{outOfStepWords(context)}</p>{/if}
    {#if rules.length}
      <details class="why-rules">
        <summary>The rules behind these numbers ({rules.length})</summary>
        <ul>
          {#each rules as rule (rule.id)}
            <!-- The rules name each other by these ids. -->
            <li data-why-rule={rule.id}>
              <strong>{rule.id} · {rule.title}.</strong>
              {ruleWords(rule)}
            </li>
          {/each}
        </ul>
      </details>
    {/if}
  {/if}
</div>

<style>
  .economy-why {
    display: grid;
    gap: 0.75rem;
    min-width: 0;
    font-size: 0.88rem;
    line-height: 1.45;
  }
  .economy-why :global(p),
  .economy-why :global(ul) {
    margin: 0;
  }
  .economy-why :global(ul) {
    padding-left: 1.1rem;
  }
  .why-pick,
  .why-room,
  .why-economy {
    display: grid;
    gap: 0.4rem;
    min-width: 0;
  }
  .why-pick + .why-pick,
  .why-room {
    padding-top: 0.6rem;
    border-top: 1px solid var(--line);
  }
  h3,
  h4 {
    margin: 0;
    font-size: 0.95rem;
  }
  h4 {
    color: var(--text-muted);
    font-size: 0.85rem;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .why-body,
  .why-note {
    color: var(--text-muted);
  }
  li[data-best='false'] {
    color: var(--text-muted);
  }
  .take-care {
    color: var(--warn);
  }
  .why-rules summary {
    cursor: pointer;
    color: var(--text-muted);
  }
  .why-rules ul {
    display: grid;
    gap: 0.4rem;
    margin-top: 0.4rem;
  }
</style>
