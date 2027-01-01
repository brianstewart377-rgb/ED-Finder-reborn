<script lang="ts">
  import StrengthBar from './StrengthBar.svelte';
  import type {
    EconomyCardItem,
    EconomyCardNumbers,
    EconomyCardPick,
    EconomyFindContext,
    EconomyRule,
    EconomySystem,
  } from '$lib/api/client';
  import {
    allCounted,
    bodyRoomWords,
    countedHereWords,
    countedSlots,
    countedSystemWords,
    noOrbitWords,
  } from '$lib/features/plan/counted-slots';
  import {
    asTheGameShows,
    economyColour,
    economyPercent,
    ruleSaid,
    stopsWords,
  } from '$lib/features/plan/economy-presentation';
  import YouCounted from '$lib/features/plan/YouCounted.svelte';
  import Term from './Term.svelte';
  import { colonyProjects } from '$lib/persistence/stores';
  import {
    alternativesWords,
    arrivalWords,
    BASE_WORDS,
    bodiesKnownWords,
    bodyKindWords,
    buildWords,
    capital,
    conditionBrief,
    economiesLabel,
    economyLabel,
    facilityWords,
    goodToKnow,
    groundSum,
    groundTotalWords,
    itemSum,
    landableWords,
    LEVEL_WORDS,
    LINK_WORDS,
    mainWay,
    NUMBER_WORDS,
    orbitalWords,
    outOfStepWords,
    placeWords,
    populationWords,
    reasonWords,
    reserveRangeWords,
    sentence,
    ruleWords,
    signalsWords,
    signedPercent,
    SPECIALISED_PORT_WORDS,
    upToWords,
    WAY_EACH,
    WAY_WORDS,
    warningWords,
    watchOut,
    withShortNames,
    type WhyPoint,
  } from './economy-words';

  // "Why here?": what to build and the main reason, the sum behind each "up
  // to" in chips, and what to know and watch out for, a line each. All else
  // (how every number is made up, in words; the body; the system's room; the
  // rules, with the guide's pages) is in folds under it, shut to begin with.
  // The numbers and their parts are the API's.
  let {
    system,
    context,
    inList = true,
    portsStand = false,
  }: {
    system: Pick<EconomySystem, 'id64' | 'level_with_previous' | 'card'> &
      Partial<Pick<EconomySystem, 'name'>>;
    context: Pick<EconomyFindContext, 'facts' | 'rules'>;
    /** False on a system's own page, where there is no list to have a
     *  place in: what is said of its place is left out. */
    inList?: boolean;
    /** Its first port has long been built. */
    portsStand?: boolean;
  } = $props();

  // The page or the panel is about this one system: its bodies are "body 16 i".
  const card = $derived(withShortNames(system.card, system.name));
  // The slots the member counted in the game stand before the site's guess.
  const counted = $derived(
    countedSlots($colonyProjects.value.state.projects, system.id64),
  );
  const countedAll = $derived(allCounted(counted, card?.room ?? null));
  // What a body gives a port.
  const fromTheBody = BASE_WORDS.port;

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
      if (populationWords(pick)) cite(['RB-0023']);
    }
    return cited
      .sort()
      .map((id) => context.rules[id])
      .filter((rule): rule is EconomyRule => rule !== undefined);
  });

  // A system's own page has up to seven picks: each is then a fold of its
  // own, the first one open.
  const folded = $derived((card?.picks.length ?? 0) > 2);

  /** What was said of the same body just above is not said again. */
  function unsaid(
    points: (pick: EconomyCardPick) => WhyPoint[],
    position: number,
  ): WhyPoint[] {
    const picks = card?.picks ?? [];
    const pick = picks[position];
    const before = folded
      ? []
      : picks
          .slice(0, position)
          .filter((other) => other.body.id === pick.body.id)
          .flatMap(points);
    return points(pick).filter(
      (point) =>
        !point.ofBody || !before.some((said) => said.words === point.words),
    );
  }

  const alternatives = $derived(alternativesWords(card?.picks ?? []));

  /** The bodies to build at, each once. */
  const bodies = $derived(
    (card?.picks ?? [])
      .map((pick) => pick.body)
      .filter(
        (body, index, all) =>
          all.findIndex((other) => other.id === body.id) === index,
      ),
  );

  /** Whether the game would show less of it than it adds up to. */
  const stops = ({ ground_part }: EconomyCardNumbers): boolean =>
    ground_part > asTheGameShows(ground_part);

  /** What the "up to" number adds up from. */
  function upTo(pick: EconomyCardPick, numbers: EconomyCardNumbers): string {
    const sum = groundSum(numbers);
    const port = economyPercent(numbers.port_starts_with);
    if (!sum) {
      if (pick.body.is_landable !== true)
        return `the port's ${port}; nothing can be built on the ground here. Facilities in orbit add to it.`;
      if (pick.body.ground_slots == null)
        return `the port's ${port}; its ground slots could not be predicted, so none is counted.`;
      return `the port's ${port}; none of the ground slots goes to it here.`;
    }
    const share =
      pick.numbers.length > 1
        ? `its share of the ground slots at ${pick.body.name} (${numbers.ground_slots_used})`
        : numbers.ground_slots_used === 1
          ? `the 1 ground slot at ${pick.body.name}`
          : `each of the ${numbers.ground_slots_used} ground slots at ${pick.body.name}`;
    const all = `the port's ${port}, plus ${sum} for a facility on ${share}.`;
    return stops(numbers) ? `${all} ${stopsWords(numbers.ground_part)}` : all;
  }
</script>

{#snippet chips(
  first: string,
  modifiers: EconomyCardItem['modifiers'],
  raisedTo: string | null,
)}
  <span class="chips">
    <span class="chip">{first}</span>
    {#each modifiers as modifier (modifier.condition)}
      <span class="chip" data-chip={modifier.delta < 0 ? 'penalty' : 'bonus'}
        >{signedPercent(modifier.delta)}
        {conditionBrief(modifier.condition)}</span
      >
    {/each}
    {#if raisedTo}<span class="chip">raised to {raisedTo}, the least</span>{/if}
  </span>
{/snippet}

{#snippet sum(numbers: EconomyCardNumbers, most: number)}
  {@const way = mainWay(numbers)}
  {@const slots = groundSum(numbers) ? numbers.ground_slots_used : 0}
  {@const start = numbers.port_start}
  <div
    class="why-sum"
    data-why-sum={numbers.economy}
    style:--economy-colour={economyColour(numbers.economy)}
  >
    <h4>{economyLabel(numbers.economy)}</h4>
    <dl>
      <div>
        <dt>Port's start: <b>{economyPercent(numbers.port_starts_with)}</b></dt>
        <dd>
          {@render chips(
            `${economyPercent(start?.base ?? 0)} from the body`,
            start?.modifiers ?? [],
            start?.floored ? economyPercent(start.value) : null,
          )}
        </dd>
      </div>
      {#if way}
        <div>
          <dt>
            {#if slots}
              + {slots}
              {slots === 1 ? 'ground build' : 'ground builds'} on this body ×
              <b>{economyPercent(way.value)}</b>
            {:else}
              Each {WAY_EACH[way.where]}: <b>{economyPercent(way.value)}</b>
            {/if}
          </dt>
          <dd>
            {@render chips(
              `${economyPercent(way.base)} before bonuses`,
              way.modifiers,
              way.floored ? economyPercent(way.value) : null,
            )}
          </dd>
        </div>
      {/if}
    </dl>
    <p class="total">
      <strong>= up to {upToWords(numbers.ground_part)}</strong>{#if !slots},
        plus what you build in orbit{/if}
    </p>
    {#if stops(numbers)}
      <p class="why-body" data-why-stops>{stopsWords(numbers.ground_part)}</p>
    {/if}
    {#if slots && most > 0}
      <StrengthBar {numbers} share={numbers.ground_part / most} />
    {/if}
  </div>
{/snippet}

{#snippet pointList(title: string, points: WhyPoint[], care: boolean)}
  {#if points.length}
    <div class="why-points" data-why-points={care ? 'care' : 'good'}>
      <h4 class:take-care={care}>{title}</h4>
      <ul>
        {#each points as point (point.key)}
          <li data-why-point={point.key}>{point.words}</li>
        {/each}
      </ul>
    </div>
  {/if}
{/snippet}

{#snippet pickHead(pick: EconomyCardPick)}
  <h3>
    {economiesLabel(pick.economies)} at {pick.body.name}
  </h3>
{/snippet}

{#snippet pickAnswer(pick: EconomyCardPick, position: number)}
  {@const arrival = arrivalWords(pick.body)}
  {@const signals = signalsWords(pick)}
  {@const people = populationWords(pick)}
  {@const most = Math.max(...pick.numbers.map((each) => each.ground_part))}
  <p class="why-verdict" data-why-verdict>
    {buildWords(pick)}
    {reasonWords(pick)}
  </p>
  {#if position === 0 && !portsStand}
    <p class="why-first" data-why-first-port>
      Your first port goes where the game's flag stands: see the system map. If
      that is not {pick.body.name}, build this one second.
    </p>
  {/if}
  {#if countedHereWords(counted?.at(pick.body.id), pick.body.name)}
    <YouCounted
      words={sentence(bodyRoomWords(pick.body, counted)).slice(0, -1)}
      changes={noOrbitWords(counted?.at(pick.body.id), pick.body)}
    />
  {:else}
    <p class="why-room-here">{sentence(bodyRoomWords(pick.body, null))}</p>
  {/if}
  {#each pick.numbers as numbers (numbers.economy)}
    {@render sum(numbers, most)}
  {/each}
  {#if position === 0}
    <p class="why-body" data-why-number>{NUMBER_WORDS}</p>
  {/if}
  {@render pointList('Good to know', unsaid(goodToKnow, position), false)}
  {@render pointList('Watch out', unsaid(watchOut, position), true)}
  <details data-why-fold="numbers">
    <summary>Other ways to build, and the full sums</summary>
    <div class="fold">
      <p class="why-body">{LINK_WORDS}</p>
      {#each pick.numbers as numbers (numbers.economy)}
        {@const reserves = reserveRangeWords(numbers)}
        <div class="why-economy" data-why-economy={numbers.economy}>
          {#if pick.numbers.length > 1}
            <p class="why-name">{economyLabel(numbers.economy)}</p>
          {/if}
          <p>
            <strong
              >Each facility adds {economyPercent(
                numbers.each_facility_adds,
              )}.</strong
            >
            The best of these ways:
          </p>
          <ul>
            {#each numbers.ways as way (way.where)}
              {@const built = facilityWords(way.facility_ids)}
              <li data-way={way.where} data-best={way.best}>
                <strong
                  >{WAY_WORDS[way.where]}: {economyPercent(way.value)}.</strong
                >
                That is {itemSum(way, BASE_WORDS.way)}.{built
                  ? ` Built as: ${built}.`
                  : way.where === 'nested'
                    ? ` A small port passes its economy on to the main one.`
                    : ''}
              </li>
            {/each}
          </ul>
          <p>
            <strong
              >A port here starts with {economyPercent(
                numbers.port_starts_with,
              )}.</strong
            >
            {#if numbers.port_start}
              That is {itemSum(numbers.port_start, fromTheBody)}.
            {:else}
              This body does not give a port {economyLabel(numbers.economy)};
              facilities bring it.
            {/if}
          </p>
          <p>
            <strong>Up to {upToWords(numbers.ground_part)}:</strong>
            {upTo(pick, numbers)}
          </p>
          {#if reserves}
            <p data-why-reserves>
              <strong
                ><Term of="reserves" label="Reserves" /> are not known,</strong
              >
              so they count as pristine, the best there is: {reserves}.
            </p>
          {/if}
        </div>
      {/each}
    </div>
  </details>
  <details data-why-fold="body">
    <summary>More about this body and port</summary>
    <div class="fold">
      <p data-why-kind>
        {capital(pick.body.name)}: {bodyKindWords(pick.body)}{arrival
          ? ` · ${arrival}`
          : ''}
      </p>
      {#if pick.body.has_rings}
        <p>It has rings or a belt, so room for an asteroid base.</p>
      {/if}
      <p class="why-body">
        "Up to" counts ground slots only: nobody knows how many orbital slots
        one body has until it is checked in game.{pick.body
          .ground_slots_at_limit
          ? ` The ground-slot rule stops at ${pick.body.ground_slots} for one body; a few bodies have more, and then "up to" is higher.`
          : ''}
      </p>
      <p class="why-body" data-why-colony-port>
        {SPECIALISED_PORT_WORDS}
      </p>
      {#if pick.also_at_that_port.length}
        <p>
          <strong>Also at that port.</strong> A port's top two economies always
          get on{pick.also_at_that_port.some((other) => other.marks.length > 0)
            ? "; the guide's table says how a third gets on with them. That table is its authors' best assessment, not a rule of the game."
            : '.'}
        </p>
        <ul>
          {#each pick.also_at_that_port as other (other.economy)}
            <li data-why-other={other.economy}>
              <strong
                >{economyLabel(other.economy)}
                {economyPercent(other.value)}.</strong
              >
              That is {itemSum(other, fromTheBody)}. It {placeWords(other)}.
            </li>
          {/each}
        </ul>
      {:else}
        <p>
          <strong>Nothing else at that port.</strong> A port here starts with no other
          economy.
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
          Whether {pick.body.name} is
          <Term of="tidally-locked" label="tidally locked" /> is not on record, so
          it is counted as not locked.
        </p>
      {/if}
      {#each pick.warnings as warning (warning)}
        <p class="take-care">{warningWords(warning, pick)}</p>
      {/each}
      {#if people}<p>{people}</p>{/if}
    </div>
  </details>
{/snippet}

<div class="economy-why" data-economy-why={system.id64}>
  {#if !card}
    {#if inList && system.level_with_previous}
      <p class="why-note">{LEVEL_WORDS[system.level_with_previous]}</p>
    {/if}
    <p class="why-note">
      The details of this system could not be worked out, so there is nothing to
      explain here. Its place in the list still stands.
    </p>
  {:else}
    {#if alternatives}
      <p data-why-alternatives>{alternatives}</p>
    {/if}
    {#each card.picks as pick, position (position)}
      {#if folded}
        <details
          class="why-pick"
          data-why-pick={pick.economies.join('+')}
          open={position === 0}
        >
          <summary>{@render pickHead(pick)}</summary>
          <div class="fold">{@render pickAnswer(pick, position)}</div>
        </details>
      {:else}
        <section class="why-pick" data-why-pick={pick.economies.join('+')}>
          {@render pickHead(pick)}
          {@render pickAnswer(pick, position)}
        </section>
      {/if}
    {/each}
    {#if inList && !card.in_step}
      <p class="take-care">Its place in this list is out of date.</p>
    {/if}
    {#if card.room.bodies_known === 0}
      <p data-why-room>
        None of its bodies are known yet, so nothing can be said of its room.
      </p>
    {:else}
      <details data-why-fold="room" data-why-room>
        <summary
          >Room in the whole system{countedAll.ground && counted
            ? `: ${counted.ground.slots} ground ${counted.ground.slots === 1 ? 'slot' : 'slots'}, you counted`
            : card.room.landable_bodies
              ? `: ${groundTotalWords(card.room)}, all bodies together`
              : ''}</summary
        >
        <div class="fold">
          {#if counted}
            <YouCounted words={countedSystemWords(counted) ?? ''} />
          {/if}
          {#each bodies as body (body.id)}
            <p data-why-room-body>
              {sentence(bodyRoomWords(body, counted))}
            </p>
          {/each}
          <p>
            {bodiesKnownWords(card.room)}. {landableWords(card.room)}
          </p>
          <p>
            For the whole system, {orbitalWords(card.room)}.{card.room
              .orbital_slots
              ? ' About 8 systems in 10 fall inside such a range.'
              : ''}
          </p>
        </div>
      </details>
    {/if}
    {#if inList && (system.level_with_previous || !card.in_step)}
      <details data-why-fold="place">
        <summary>Its place in the list</summary>
        <div class="fold">
          {#if system.level_with_previous}
            <p>{LEVEL_WORDS[system.level_with_previous]}</p>
          {/if}
          {#if !card.in_step}
            <p class="take-care">{outOfStepWords(context)}</p>
          {/if}
        </div>
      </details>
    {/if}
    {#if rules.length}
      <details class="why-rules">
        <summary>The rules behind these numbers ({rules.length})</summary>
        <ul>
          {#each rules as rule (rule.id)}
            <!-- The rules name each other by these ids. -->
            <li data-why-rule={rule.id}>
              <strong>{rule.id} · {ruleSaid(rule).title}.</strong>
              {ruleWords(rule)}
            </li>
          {/each}
        </ul>
      </details>
    {/if}
  {/if}
</div>

<style>
  .economy-why,
  .why-pick,
  .why-sum,
  .why-points,
  .why-economy,
  .fold {
    display: grid;
    gap: 0.45rem;
    min-width: 0;
  }
  .economy-why {
    gap: 0.7rem;
    font-size: 0.88rem;
    line-height: 1.45;
  }
  .why-pick {
    gap: 0.7rem;
  }
  .economy-why :global(p),
  .economy-why :global(ul) {
    margin: 0;
  }
  .economy-why :global(ul) {
    padding-left: 1.1rem;
    list-style: disc;
  }
  .why-pick + .why-pick {
    padding-top: 0.7rem;
    border-top: 1px solid var(--line);
  }
  h3,
  h4 {
    margin: 0;
    font-weight: 700;
    font-size: 0.95rem;
  }
  h3 {
    font-size: 1.2rem;
  }
  .why-points h4,
  .why-sum h4 {
    font-size: 1.05rem;
  }
  summary h3 {
    display: inline;
  }
  .why-sum h4 {
    color: var(--economy-colour);
  }
  /* What to do, first and plainest. */
  .why-verdict {
    padding: 0.75rem 0.9rem;
    border: 1px solid var(--badge-good-line);
    border-left-width: 4px;
    border-radius: var(--radius);
    background: var(--badge-good-face);
    font-size: 1rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  .why-body,
  .why-note {
    color: var(--text-muted);
  }
  .why-name {
    font-weight: 700;
  }
  .why-sum {
    gap: 0.6rem;
    padding: 0.75rem 0.9rem 0.85rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.4rem;
  }
  .chip {
    padding: 0.05rem 0.5rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }
  .chip[data-chip='bonus'] {
    border-color: currentColor;
    color: var(--ok);
  }
  .chip[data-chip='penalty'] {
    border-color: currentColor;
    color: var(--danger);
  }
  .total strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.5rem;
    line-height: 1.1;
  }
  dl {
    display: grid;
    gap: 0.35rem;
    margin: 0;
  }
  dl > div {
    display: grid;
    grid-template-columns: 10.5rem minmax(0, 1fr);
    gap: 0.2rem 0.5rem;
    align-items: baseline;
  }
  dt {
    color: var(--text-muted);
  }
  dt b {
    color: var(--text);
  }
  dd {
    margin: 0;
  }
  @media (max-width: 30rem) {
    dl > div {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  li[data-best='false'] {
    color: var(--text-muted);
  }
  .take-care {
    color: var(--warn);
  }
  summary {
    padding-block: 0.2rem;
    cursor: pointer;
    color: var(--text-muted);
  }
  summary:hover {
    color: var(--neon-hi);
  }
  .why-pick > summary {
    color: var(--text);
  }
  .fold {
    margin-top: 0.4rem;
    padding-left: 0.9rem;
  }
  .why-pick > .fold {
    gap: 0.7rem;
    padding-left: 0;
  }
  .why-rules ul {
    display: grid;
    gap: 0.4rem;
    margin-top: 0.4rem;
  }
</style>
