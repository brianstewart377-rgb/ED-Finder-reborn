<script lang="ts">
  // What is being looked at, on instruments: how far along it is, what is still
  // to buy and to deliver, the trips, and by when it would be done.
  import BigNumber from '$lib/components/kit/BigNumber.svelte';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import Switch from '$lib/components/kit/Switch.svelte';
  import CopyText from '$lib/components/CopyText.svelte';
  import { claimMarks } from '$lib/features/build/claim-marks';
  import { clockOf } from '$lib/features/build/first-port';
  import FirstPortClock from '$lib/features/build/FirstPortClock.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import type { BroughtNow } from './brought';
  import BuildPace from './BuildPace.svelte';
  import {
    buildTitle,
    commanderHolds,
    percentDone,
    shareDelivered,
    tonnes,
    tripsLeft,
    whoseHold,
  } from './haul';
  import type { HaulAsking } from './haul-asking.svelte';
  import type { HaulLooking } from './haul-looking.svelte';
  import { loadsOf } from './next-trip';
  import NextLoads from './NextLoads.svelte';
  import { isPlanned } from './planned';
  import ShareBuild from './ShareBuild.svelte';
  import { readText } from './sharing';

  let {
    asking,
    at,
    brought = null,
    element = $bindable(),
  }: {
    asking: HaulAsking;
    at: HaulLooking;
    /** What has just been brought to it. */
    brought?: BroughtNow | null;
    element?: HTMLElement;
  } = $props();

  const { answer, now } = $derived(asking);
  const {
    chosenBuild,
    chosenShared,
    allPlanned,
    estimated,
    active,
    countedAll,
    oneBuild,
    oneClaim,
    table,
    carrierColumn,
    next,
    stepWords,
    ahead,
  } = $derived(at);
  // Two or more commanders with a hold size of their own: trips are counted
  // at each one's hold instead of at the one the account has.
  const ownHolds = $derived(commanderHolds(answer?.commanders));
  // The one build all of this is about: the one that was pressed, or the only
  // one that is ticked.
  const about = $derived(chosenBuild ?? oneBuild);
  // Until a carrier is known, still to buy is still needed: one column says
  // it.
  const buyColumn = $derived(carrierColumn);
  // How far along what is being looked at is, as a whole percentage: the
  // game's own share for one build; for the builds being counted, the tonnes
  // delivered out of all they ask for.
  const done = $derived(
    about ? percentDone(about.progress) : table ? shareDelivered(table) : null,
  );
  const aboardT = $derived(table ? table.left_t - table.to_buy_t : 0);
  /** What somebody has gone for, where two of them fly: no more of a good than
   * is still to buy. */
  const comingT = $derived(
    (at.twoFly ? (table?.goods ?? []) : []).reduce(
      (total, good) =>
        total +
        Math.min(
          good.to_buy,
          (at.coming.get(good.symbol) ?? []).reduce(
            (all, line) => all + line.tonnes,
            0,
          ),
        ),
      0,
    ),
  );
  const carrierWord = $derived(
    (answer?.carriers?.length ?? 0) > 1 ? 'carriers' : 'carrier',
  );
  const trips = $derived(
    table &&
      tripsLeft(
        table.left_t,
        table.trips,
        answer?.hold_size_t,
        answer?.hold_size_at,
        ownHolds,
        now,
        answer && whoseHold(answer),
      ),
  );
  const beforeNotKnown = $derived(trips?.notKnown.length ? ', ' : '');
  // What to do next, where that is one thing (haul-looking.svelte.ts): a
  // ship's last trip, or else one load of a carrier: for this build, or for all
  // that are ticked here.
  const say = $derived(stepWords ?? ahead?.words ?? null);
  const loads = $derived(loadsOf(next));
  /** "Steel 500 t, Water 200 t, Tea 84 t and 2 more". */
  function broughtGoods({ goods }: BroughtNow): string {
    const named = goods
      .slice(0, 3)
      .map((good) => `${good.name} ${tonnes(good.tonnes)}`)
      .join(', ');
    return goods.length > 3 ? `${named} and ${goods.length - 3} more` : named;
  }
</script>

{#if table && answer}
  <section
    class={['kit-panel haul-now', { says: say !== null }]}
    bind:this={element}
    aria-labelledby="haul-needs-heading"
    data-testid="haul-now"
  >
    {#if at.split && !chosenBuild && allPlanned.length === 0}
      <!-- Above every figure, as it changes them all. With one build pressed
           they are that build's, whichever side this is on. -->
      <div class="haul-side" data-testid="haul-side">
        <Switch
          label="Which ticked builds to add up"
          value={at.side}
          options={[
            { value: 'here', text: `This system (${at.countedHere})` },
            { value: 'all', text: `All ticked (${at.everyTick})` },
          ]}
          onchange={at.pickSide}
        />
        <Term
          label="What this changes"
          help="Every figure at the top, the goods, Where to buy and the stops you send to EDMC. Your ticks stay as they are, and so do EDMC's tracker and the other pages. Fill a carrier is always for one system alone."
        />
      </div>
    {/if}
    {#if done !== null && (about ? !isPlanned(about) : allPlanned.length === 0 && countedAll > 0)}
      <Gauge value={done} max={100} text={`${done}%`} label="done" />
    {/if}
    <div class="haul-about">
      <div class="haul-head">
        <h2 id="haul-needs-heading">
          {about
            ? buildTitle(about)
            : allPlanned.length > 0
              ? `Planned in ${active?.name}`
              : `Ticked builds${at.inHere}`}{#if about?.system_name}<CopyText
              text={about.system_name}
            />{/if}
        </h2>
        <p data-testid="haul-about">
          {#if estimated.length > 0 && (about || allPlanned.length > 0)}
            <Term of="estimate" />
          {:else if about}
            {#if chosenShared}
              <strong data-testid="haul-whose-build"
                >{chosenShared.owner_name}'s build.</strong
              >
            {/if}
            <Term
              label={readText(about).replace(/^a/u, 'A')}
              help={`The game's own list from ${about.read_by ? 'the last docking' : 'your last docking'} there.`}
            />
          {:else}
            <Term
              label={countedAll === 1
                ? '1 build'
                : `${countedAll} builds together`}
              help="What is on your carrier is counted once."
            />
            {#if estimated.length > 0}{estimated.length === 1
                ? '1 of them is only planned: an estimate.'
                : `${estimated.length} of them are only planned: an estimate.`}{/if}
          {/if}
        </p>
      </div>
      {#if say}
        <p class="haul-next" role="status" data-testid="haul-next">
          <strong>{say.what}</strong>
          {say.where ?? ''}
        </p>
      {/if}
      {#if ahead?.room}
        <p class="haul-room" data-testid="haul-room-for-next">{ahead.room}</p>
      {/if}
      <div class="haul-rest">
        {#if trips && table.goods.length > 0 && !next?.last}
          <p class="haul-trips" data-testid="haul-trips">
            <span><Term label="Trips left" help={trips.help} />:</span>
            {#each trips.each as one, index (index)}
              <span
                >{one}{index < trips.each.length - 1 || trips.together
                  ? trips.either
                    ? ', or '
                    : ', '
                  : beforeNotKnown}</span
              >
            {/each}
            {#if trips.together}
              <span data-testid="haul-trips-together"
                >{trips.together}{beforeNotKnown}</span
              >
            {/if}
            {#if trips.notKnown.length}<span>{trips.notKnown.join(', ')}</span
              >{/if}
          </p>
        {/if}
        {#if at.aboardWantedElsewhere && !chosenBuild && allPlanned.length === 0}
          <p data-testid="haul-aboard-elsewhere">
            Ticked builds in other systems need some of what is aboard too.
          </p>
        {/if}
        {#if about && !chosenShared && !isPlanned(about) && answer.sharing_ready}
          {#key about.market_id}
            <div class="haul-sharing">
              <ShareBuild
                marketId={about.market_id}
                title={buildTitle(about)}
                sharing={about.sharing}
                onchanged={() => asking.refresh(true)}
              />
            </div>
          {/key}
        {/if}
      </div>
    </div>
    {#if table.goods.length > 0}
      <div class="haul-numbers">
        {#if buyColumn}
          <BigNumber
            label="Still to buy"
            means="still-to-buy"
            value={table.to_buy_t}
            format={(figure) => tonnes(figure)}
            note={[
              aboardT > 0
                ? `${tonnes(aboardT)} is on your ${carrierWord}`
                : comingT > 0
                  ? null
                  : `None is on your ${carrierWord}`,
              comingT > 0 ? `${tonnes(comingT)} on the way` : null,
            ]
              .filter(Boolean)
              .join(', ')}
          />
        {/if}
        <BigNumber
          label="Still to deliver"
          means="still-to-deliver"
          value={table.left_t}
          format={(figure) => tonnes(figure)}
          note={table.goods.length === 1
            ? '1 good'
            : `${table.goods.length} goods`}
        />
      </div>
    {/if}
    {#if about && loads.length > 0}
      <NextLoads trips={loads} site={about} />
    {/if}
    {#if brought}
      <p class="haul-brought" role="status" data-testid="haul-brought">
        <strong>{tonnes(brought.tonnes)} brought, {brought.time}:</strong>
        {broughtGoods(brought)}
      </p>
    {/if}
    {#if oneBuild}
      <div class="haul-when">
        <BuildPace
          build={oneBuild}
          dueOn={clockOf(oneClaim, $claimMarks.value, now)?.day}
          {now}
        />
        <FirstPortClock claim={oneClaim} {now} />
      </div>
    {/if}
  </section>
{/if}

<style>
  /* What is being looked at, on instruments: how far along, and how much. */
  .haul-now {
    --gauge-size: 9.5rem;
    grid-column: 2;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem 1.5rem;
    padding: 0.85rem 1.1rem;
  }
  .haul-side {
    display: flex;
    flex: 1 0 100%;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 1rem;
    font-size: 0.9rem;
  }
  .haul-about {
    flex: 1 1 16rem;
    min-width: 0;
  }
  .haul-about p {
    margin: 0.35rem 0 0;
    color: var(--text-muted);
    font-size: 0.85rem;
    line-height: 1.5;
  }
  .haul-about .haul-trips {
    color: var(--text);
  }
  /* The next step: the one sentence here that is to be read first. */
  .haul-about .haul-next {
    color: var(--text);
    font-size: 0.95rem;
  }
  .haul-about .haul-room {
    color: var(--text);
  }
  .haul-next strong {
    color: var(--ok);
    font-size: 1.05rem;
  }
  /* A load that was counted: seen from across the room, and still. */
  .haul-brought {
    flex: 1 0 100%;
    margin: 0;
    padding: 0.35rem 0.7rem;
    border-left: 3px solid var(--ok);
    background: var(--well-face);
    font-size: 0.95rem;
  }
  .haul-brought strong {
    color: var(--ok);
  }
  /* When it would be done, and by when it has to be: a line of their own. */
  .haul-when {
    display: flex;
    flex: 1 0 100%;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.5rem;
  }
  .haul-when:not(:has(*)) {
    display: none;
  }
  h2 {
    margin: 0;
    color: var(--name);
    font-size: 1.55rem;
    line-height: 1.15;
  }
  .haul-sharing {
    margin-top: 0.6rem;
  }
  /* A commander's name is as long as it is: it takes a second line rather
     than running off the side. */
  .haul-sharing :global(.kit-key) {
    max-width: 100%;
    padding-block: 0.35rem;
    overflow-wrap: anywhere;
    text-align: left;
    white-space: normal;
  }
  .haul-sharing :global(.kit-key svg) {
    flex: none;
  }
  .haul-numbers {
    display: grid;
    grid-auto-columns: minmax(12.5rem, 1fr);
    grid-auto-flow: column;
    gap: 0.75rem;
  }
  /* One commander's trips: side by side when there is room, and one under
     the other when there is not. */
  .haul-trips {
    display: flex;
    flex-wrap: wrap;
    gap: 0 0.4rem;
  }
  @media (max-width: 87.5rem) {
    .haul-now {
      --gauge-size: 7.5rem;
      --big-number-size: 2.5rem;
      gap: 0.75rem 1.1rem;
      padding-inline: 0.8rem;
    }
    .haul-about {
      flex-basis: 13rem;
    }
    .haul-numbers {
      grid-auto-columns: minmax(10.25rem, 1fr);
      gap: 0.6rem;
    }
    h2 {
      font-size: 1.3rem;
    }
  }
  @media (max-width: 56.25rem) {
    .haul-now {
      grid-row: auto;
      grid-column: 1;
    }
    .haul-numbers {
      width: 100%;
      grid-auto-columns: minmax(0, 1fr);
    }
  }
  @media (max-width: 40rem) {
    .haul-now {
      --gauge-size: 6.5rem;
      --big-number-size: 1.95rem;
      gap: 0.75rem;
    }
    .haul-about,
    .haul-head {
      flex: 1 1 9rem;
      min-width: 0;
    }
    /* The step has the whole width under the dial, and the two large figures come
       right after it. */
    .says .haul-about {
      display: contents;
    }
    .says .haul-about > p {
      flex: 1 0 100%;
      margin-top: 0;
    }
    .says .haul-rest {
      flex: 1 0 100%;
      order: 1;
    }
  }
  /* The narrowest phones, or larger letters. */
  @media (max-width: 22rem) {
    .haul-numbers {
      grid-auto-flow: row;
    }
  }
</style>
