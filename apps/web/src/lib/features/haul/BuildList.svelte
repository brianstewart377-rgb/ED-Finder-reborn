<script lang="ts">
  // The list at the left: whose systems, which system, and its builds, each
  // with the tick that has it count. A press on a build looks at it.
  import { tick } from 'svelte';
  import { resolve } from '$app/paths';
  import CopyText from '$lib/components/CopyText.svelte';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import CommanderSwitch from '$lib/features/build/CommanderSwitch.svelte';
  import {
    commandersOf,
    notKnownText,
    whoseText,
  } from '$lib/features/build/commanders';
  import FirstPortClock from '$lib/features/build/FirstPortClock.svelte';
  import { commanderShown } from '$lib/persistence/stores';
  import FinishedBuilds from './FinishedBuilds.svelte';
  import {
    buildNames,
    groupTick,
    isForgotten,
    percentDone,
    siteType,
    STALE_AFTER_DAYS,
    tonnes,
  } from './haul';
  import type { HaulAsking } from './haul-asking.svelte';
  import type { HaulLooking } from './haul-looking.svelte';
  import './haul-words.css';
  import PlannedBuilds from './PlannedBuilds.svelte';
  import RemoveBuild from './RemoveBuild.svelte';
  import SharedWithMe from './SharedWithMe.svelte';
  import { readText, sharedWithText } from './sharing';

  let {
    asking,
    at,
    figures,
  }: {
    asking: HaulAsking;
    at: HaulLooking;
    /** The figures above the list on a phone: what has been pressed is there. */
    figures?: HTMLElement;
  } = $props();

  const { answer, now, builds, shared, counted } = $derived(asking);
  const { planned, claimOf, noneIn, pickSystem, commanderPicked, bringBack } =
    $derived(at);
  const {
    chosen,
    chosenBuild,
    allPlanned,
    together,
    oneClaim,
    countedAll,
    countedText,
    commanders,
    picked,
    groups,
    countedElsewhere,
    notKnown,
    active,
    planKey,
  } = $derived(at);
  // Narrow, the list of builds folds into one line, as the search does on Find.
  // A press on a build shuts it, and nothing else does: the page chooses one by
  // itself too, when a plan comes in or a build has gone. With none ticked it
  // opens: there is nothing else to look at.
  let listOpen = $state(false);
  const nothingToSee = $derived(
    answer !== null && !chosenBuild && countedAll === 0,
  );
  // Once the page has chosen what it opens on: a step the address asks for is
  // chosen as soon as the plans are here, just after this is asked.
  $effect(() => {
    if (!nothingToSee) return;
    void tick().then(() => {
      if (nothingToSee) listOpen = true;
    });
  });
  let list = $state<HTMLElement>();
  let listLine = $state<HTMLElement>();
  /** What has been chosen is above the list: it comes into view, and the focus
   * goes to the line that the list has become. */
  export async function fold(): Promise<void> {
    if (!listOpen || nothingToSee) return;
    listOpen = false;
    await tick();
    if (!list || getComputedStyle(list).display !== 'none') return;
    listLine?.querySelector('button')?.focus({ preventScroll: true });
    figures?.scrollIntoView?.({ block: 'start' });
  }
  /** The member has pressed a build, or all of them. */
  function choose(which: HaulLooking['chosen']): void {
    at.chosen = which;
    void fold();
  }
</script>

{#if answer}
  <nav
    class="haul-builds"
    class:haul-folded={!listOpen}
    aria-label="Your builds"
  >
    <!-- Narrow, the list is this line until it is asked for: the goods are
         what the page is about, and they stand under it. -->
    <div class="haul-list-line kit-panel" bind:this={listLine}>
      <p>{countedText} ticked{at.inHere}</p>
      <Key
        aria-expanded={listOpen}
        aria-controls="haul-list"
        onclick={() => (listOpen = !listOpen)}
        data-testid="haul-list-open">{listOpen ? 'Hide' : 'Choose builds'}</Key
      >
    </div>
    <div
      id="haul-list"
      class="haul-list"
      data-testid="haul-list"
      bind:this={list}
    >
      {#if commanders.length > 1}
        <div class="haul-whose">
          <CommanderSwitch {commanders} onpick={commanderPicked} />
        </div>
      {/if}
      {#if groups.length > 1}
        <label class="haul-system-pick">
          <span>System</span>
          <select
            onchange={(event) => pickSystem(event.currentTarget.value)}
            data-testid="haul-system-select"
          >
            {#each groups as group (group.key)}
              {@const on =
                group.builds.filter((build) =>
                  counted.includes(build.market_id),
                ).length +
                group.planned.filter((build) => planned.counted.includes(build))
                  .length}
              <!-- Says which systems have builds in the total, so nobody
                 has to open each one to find a tick. -->
              <option value={group.key} selected={group.key === active?.key}
                >{group.name}{group.builds.length === 0
                  ? `, ${noneIn(group.key).toLowerCase()}`
                  : ''}{on > 0 ? ` (${on} ticked)` : ''}</option
              >
            {/each}
          </select>
        </label>
      {/if}
      <ul>
        <li>
          <button
            type="button"
            class="haul-build"
            aria-pressed={chosenBuild === null && allPlanned.length === 0}
            onclick={() => choose('all')}
            data-testid="haul-all"
          >
            <strong>Ticked builds{at.inHere}</strong>
            <span
              >{countedText} · {tonnes(together?.left_t ?? 0)} still to deliver</span
            >
          </button>
          {#if countedElsewhere > 0}
            <p class="haul-elsewhere" data-testid="haul-counted-elsewhere">
              {countedElsewhere === 1
                ? '1 ticked build is not in this list.'
                : `${countedElsewhere} ticked builds are not in this list.`}
              <button
                type="button"
                class="haul-text-button"
                onclick={() => {
                  commanderShown.set('all');
                  commanderPicked();
                }}>Show all</button
              >
            </p>
          {/if}
        </li>
        {#each active ? [active] : [] as group (group.key)}
          {@const tick = groupTick(group, counted)}
          {@const on = group.builds.filter((build) =>
            counted.includes(build.market_id),
          ).length}
          {@const systemName = group.builds[0]?.system_name ?? null}
          {@const whose = whoseText(
            {
              fids: commandersOf(group.builds),
              claimed: answer.claims_known !== false,
            },
            commanders,
          )}
          <li class="haul-system" data-testid={`haul-system-${group.key}`}>
            {#if group.builds.length === 0}
              <p class="haul-system-count haul-system-plan">
                <span
                  ><strong>{group.name}</strong><CopyText
                    text={group.name}
                  /><small>{noneIn(group.key)}</small></span
                >
              </p>
            {:else}
              <label class="haul-system-count">
                <span>
                  <!-- One press copies the name for the galaxy map; it does
                   not tick the box this label belongs to. -->
                  <strong>{group.name}</strong>{#if systemName}<CopyText
                      text={systemName}
                    />{/if}
                  <small
                    >{#if whose}<span data-testid="haul-whose">{whose}</span> ·{/if}
                    {on} of {group.builds.length === 1
                      ? '1 build'
                      : `${group.builds.length} builds`} ticked</small
                  >
                </span>
                <input
                  type="checkbox"
                  checked={tick === 'all'}
                  indeterminate={tick === 'some'}
                  onchange={(event) =>
                    void asking.count(
                      group.builds.map((build) => build.market_id),
                      event.currentTarget.checked,
                    )}
                  data-testid={`haul-count-system-${group.key}`}
                />
                <span class="sr-only"
                  >Count {group.builds.length === 1
                    ? 'the 1 build'
                    : `all ${group.builds.length} builds`} in {group.name} in the
                  total</span
                >
              </label>
            {/if}
            {#if group.key !== oneClaim?.system_id64}
              <FirstPortClock claim={claimOf(group.key)} {now} />
            {/if}
            <ul class="haul-system-builds">
              {#each group.builds as build (build.market_id)}
                {@const names = buildNames(build)}
                <li class="haul-row">
                  <label class="haul-count">
                    <input
                      type="checkbox"
                      checked={counted.includes(build.market_id)}
                      onchange={(event) =>
                        void asking.count(
                          [build.market_id],
                          event.currentTarget.checked,
                        )}
                      data-testid={`haul-count-${build.market_id}`}
                    />
                    <span class="sr-only">Count {names.site} in the total</span>
                  </label>
                  <button
                    type="button"
                    class="haul-build"
                    aria-pressed={chosen === build.market_id}
                    onclick={() => choose(build.market_id)}
                    data-testid={`haul-build-${build.market_id}`}
                  >
                    <Gauge
                      value={percentDone(build.progress)}
                      max={100}
                      text={`${percentDone(build.progress)}%`}
                      label="done"
                    />
                    <span class="haul-build-words">
                      <strong>{names.site}</strong>
                      {#if siteType(build.site_type)}<span
                          >{siteType(build.site_type)}</span
                        >{/if}
                      <span class="haul-build-left"
                        >{tonnes(build.needs.left_t)} still to deliver</span
                      >
                      <small>{readText(build)}</small>
                      {#if sharedWithText(build.sharing)}
                        <small data-testid="haul-shared-mark"
                          >{sharedWithText(build.sharing)}</small
                        >
                      {/if}
                      {#if isForgotten(build, now)}
                        <small class="haul-stale" data-testid="haul-stale"
                          >{build.claim_over
                            ? 'Not read for over four weeks: the port is finished, or its claim has run out.'
                            : `Not read for over ${STALE_AFTER_DAYS} days: it may be finished.`}</small
                        >
                      {/if}
                    </span>
                  </button>
                  <!-- For a site demolished in the game: on its own card,
                     where the member sees it, and not inside the card's
                     button. -->
                  <RemoveBuild
                    marketId={build.market_id}
                    title={names.site}
                    onremoved={() => asking.refresh()}
                  />
                </li>
              {/each}
            </ul>
            {#if group.planned.length > 0}
              <PlannedBuilds
                builds={group.planned}
                systemName={group.name}
                counted={planned.counted}
                counting={answer.together}
                {chosen}
                placeOf={(build) => planned.placeOf(build)}
                onchoose={choose}
                oncount={(these, on) => planned.count(these, on)}
              />
            {/if}
          </li>
        {/each}
      </ul>
      {#if picked && groups.length === 0}
        <p class="haul-notice" data-testid="haul-none-picked">
          No build here is {picked.commander_name}'s.
        </p>
      {/if}
      {#if notKnown > 0}
        <p class="haul-notice" data-testid="haul-whose-not-known">
          {notKnownText(notKnown)}
        </p>
      {/if}
      {#if planKey}
        <a
          class="haul-plan-link"
          href={resolve(`/build/plan?system=${planKey}`)}
          data-testid="haul-open-plan">Open the plan for this system</a
        >
      {/if}
      <FinishedBuilds builds={answer.finished ?? []} onputback={bringBack} />
      {#if answer.claims_known === false && builds.length > 0}
        <p class="haul-notice" data-testid="haul-claims-unknown">
          This list may include other commanders' sites. To fix it, press Send
          past journals in the plugin once.
        </p>
      {/if}
      {#if shared.length > 0}
        <SharedWithMe
          builds={shared}
          {chosen}
          {now}
          onpick={choose}
          onticked={() => asking.refresh()}
        />
      {/if}
    </div>
  </nav>
{/if}

<style>
  .haul-builds {
    grid-column: 1;
    grid-row: 1 / span 2;
    display: block;
  }
  /* At a desk the list of builds keeps its place while the goods table
     scrolls with the page, and scrolls on its own when it is longer than the
     part of the window it is in (pane-height.ts sets that height). Before,
     the two could only be scrolled together: the builds at the foot of a long
     list and the goods at the foot of a long table were never on the screen
     at once. The padding is room for a card's focus ring, which a scrolling
     box would cut off. */
  @media (width > 56.25rem) {
    .haul-builds {
      position: sticky;
      top: 12px;
      max-height: var(--haul-pane-h, calc(100vh - 24px));
      overflow-y: auto;
      scrollbar-gutter: stable;
      scrollbar-width: thin;
      scrollbar-color: var(--line-strong) transparent;
      /* The scroll bar stands in the space between the two columns, which is
         as wide as Find's. */
      margin: -0.3rem -0.85rem 0 -0.3rem;
      padding: 0.3rem 0.45rem 0.6rem 0.3rem;
    }
  }
  .haul-builds ul {
    display: grid;
    gap: 0.7rem;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .haul-whose {
    margin-bottom: 0.7rem;
  }
  .haul-elsewhere {
    margin: 0.45rem 0.35rem 0;
    color: var(--warn);
    font-size: 0.8rem;
    line-height: 1.5;
  }
  .haul-system-pick {
    display: grid;
    gap: 0.3rem;
    margin-bottom: 0.7rem;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .haul-system-pick select {
    width: 100%;
    min-height: 2.6rem;
    padding: 0 0.7rem;
    font-size: 0.9rem;
  }
  /* The navigation's own link colour is dim grey; this one has to read as a link. */
  .haul-plan-link {
    display: inline-block;
    margin: 0.9rem 0 0 0.35rem;
    color: var(--neon);
    font-size: 0.85rem;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .haul-plan-link:hover,
  .haul-plan-link:focus-visible {
    color: var(--neon-hi);
  }
  /* A system: a metal plate, with each of its builds sunk into it. */
  .haul-system {
    --text-muted: var(--text-on-plate);
    display: grid;
    gap: 0.5rem;
    padding: 0.5rem;
    border: 1.5px solid var(--tile-line);
    border-radius: var(--radius-lg);
    background: var(--tile-face);
    background-origin: border-box;
    box-shadow: var(--shadow-tile);
  }
  .haul-system-builds {
    display: grid;
    gap: 0.5rem;
  }
  .haul-system-count {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.2rem 0.4rem;
    cursor: pointer;
  }
  .haul-system-plan {
    margin: 0;
    cursor: default;
  }
  .haul-system-count strong {
    font-family: var(--font-hud);
    font-size: 1.1rem;
  }
  .haul-system-count small {
    display: block;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  /* 24 px: the least that a pointer or a thumb hits surely. */
  .haul-builds input[type='checkbox'] {
    width: 1.5rem;
    height: 1.5rem;
    cursor: pointer;
  }
  .haul-row {
    position: relative;
  }
  /* The tick lies on the build's own key: the room round it is the tick's
     too, so that a press beside it does not choose the build instead. */
  .haul-count {
    position: absolute;
    z-index: 1;
    top: 0.25rem;
    right: 0.4rem;
    display: flex;
    padding: 0.5rem;
    cursor: pointer;
  }
  /* A build is one press: the figures beside it are then about it. */
  .haul-build {
    --gauge-size: clamp(4.4rem, 6vw, 5.4rem);
    display: grid;
    gap: 0.2rem;
    width: 100%;
    padding: 0.75rem 0.9rem;
    border: 1.5px solid var(--field-line);
    border-radius: var(--radius);
    background: var(--well-face);
    background-origin: border-box;
    box-shadow: var(--shadow-well);
    color: var(--text);
    font: inherit;
    font-size: 0.85rem;
    text-align: left;
    cursor: pointer;
    transition:
      border-color 0.16s var(--ease),
      box-shadow 0.16s var(--ease),
      transform 0.16s var(--ease);
  }
  .haul-build:is(:hover, :focus-visible) {
    border-color: var(--key-line-lit);
  }
  .haul-build:active {
    transform: scale(0.985);
  }
  .haul-build[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--number-face);
    background-origin: border-box;
    box-shadow: var(--line-glow);
  }
  .haul-row .haul-build {
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 0.8rem;
    padding: 0.6rem 2.6rem 0.6rem 0.7rem;
  }
  .haul-build strong {
    overflow-wrap: anywhere;
    font-family: var(--font-hud);
    font-size: 1.1rem;
    line-height: 1.15;
  }
  .haul-build span,
  .haul-build small {
    color: var(--text-muted);
  }
  .haul-build-words {
    display: grid;
    gap: 0.15rem;
  }
  .haul-build .haul-build-left {
    color: var(--text);
    font-variant-numeric: tabular-nums;
    font-weight: 650;
  }
  .haul-build small {
    font-size: 0.75rem;
  }
  .haul-build .haul-stale {
    color: var(--warn);
  }
  .haul-list-line {
    display: none;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  @media (max-width: 56.25rem) {
    .haul-builds {
      grid-row: auto;
      grid-column: 1;
    }
    .haul-list-line {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      padding: 0.3rem 0.35rem 0.3rem 0.75rem;
    }
    .haul-list-line p {
      flex: 1 1 0;
      min-width: 0;
      margin: 0;
      font-size: 0.88rem;
      font-weight: 650;
      line-height: 1.3;
    }
    .haul-list {
      margin-top: 0.7rem;
    }
    .haul-folded .haul-list {
      display: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .haul-build {
      transition: none;
    }
  }
</style>
