<script lang="ts">
  // "Not reported": systems near the member that nobody has sent in. First those that
  // are known by name only (KnownByName), then those whose number is missing, a box of
  // the game's at a time, each with its name to copy. From the place and as far
  // out as the search on Targets, and looked for again when the view is opened
  // with another search there. Once they are elsewhere it says so, and looks from
  // there when it is asked to: they fly along these names.
  import { onDestroy, untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import {
    getExobiologyUnreported,
    type ExobiologyUnreported,
  } from '$lib/api/client';
  import { signInEnded } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import CopyText from '$lib/components/CopyText.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import Nothing from '$lib/components/kit/Nothing.svelte';
  import FoundList from '$lib/features/explore/FoundList.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { whereNow, whyNoPlace } from '$lib/features/last-seen/last-seen';
  import type { LastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import StopsInEdmc from '$lib/features/route/StopsInEdmc.svelte';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import MarksUnreachable from '$lib/marks/MarksUnreachable.svelte';
  import { exobiology } from '$lib/persistence/stores';
  import { rangeOf, showLeftOut, whyNoAnswer } from './exobiology';
  import KnownByName from './KnownByName.svelte';
  import { lastSearch } from './last-search';
  import { markedSystems, markSystem, systemMarks } from './system-marks';
  import {
    aboutHowFar,
    asStops,
    FIRST_BOXES,
    FIRST_NAMES,
    howMany,
    HOW_KNOWN,
    nothingNear,
    peopleLive,
    stillToDo,
    WHY_THESE,
  } from './unreported';

  let {
    where,
    shown = true,
  }: {
    /** Where they are, and whose place the page goes by. */
    where: LastSeen;
    /** The view is open. */
    shown?: boolean;
  } = $props();

  let answer = $state.raw<ExobiologyUnreported | null>(null);
  let trouble = $state.raw<unknown>(null);
  let looking = $state(false);
  /** It was looked for from where they were, and not from a start they typed. */
  let follows = $state(true);
  let everyBox = $state(false);
  let showMarked = $state(false);
  const opened = new SvelteSet<string>();
  let asking: AbortController | null = null;
  let asked = '';
  onDestroy(() => asking?.abort());

  lookWhileOpen(systemMarks);
  const marks = $derived($markedSystems);
  const boxes = $derived(answer ? stillToDo(answer, marks, showMarked) : []);
  const rows = $derived(everyBox ? boxes : boxes.slice(0, FIRST_BOXES));
  const marked = $derived(
    [
      ...(answer?.by_name?.systems ?? []),
      ...(answer?.boxes ?? []).flatMap(({ systems }) => systems),
    ].filter(({ id64 }) => marks[id64]).length,
  );
  /** Where they are, when the list is from somewhere else. */
  const moved = $derived(
    follows &&
      answer &&
      where.chosen &&
      where.chosen.system.id64 !== answer.start.id64
      ? where.chosen
      : null,
  );

  /** The same start as on Targets: the one they typed there, or else where they
   * are. */
  function from(): { id64: string; typed: boolean } | null {
    const search = lastSearch($auth.user?.account_id);
    if (search && !search.follows)
      return { id64: search.answer.start.id64, typed: true };
    return where.chosen
      ? { id64: where.chosen.system.id64, typed: false }
      : null;
  }
  /** What is asked for, as it is chosen on Targets. */
  function theSearch(): string {
    const start = from();
    return `${start?.typed ? start.id64 : 'here'} ${exobiology.read().value.distance}`;
  }
  async function look(): Promise<void> {
    const start = from();
    if (!start) return;
    asking?.abort();
    const mine = (asking = new AbortController());
    [asked, looking, trouble] = [theSearch(), true, null];
    try {
      const found = await getExobiologyUnreported(
        start.id64,
        exobiology.read().value.distance ?? 50,
        mine.signal,
      );
      if (asking !== mine) return;
      answer = found;
      follows = !start.typed;
      everyBox = false;
      opened.clear();
    } catch (cause) {
      if (asking !== mine) return;
      trouble = cause;
    }
    looking = false;
  }
  // When the view is opened, and when it is opened again with another search on
  // Targets. That they have flown on is said, and is no reason by itself.
  const known = $derived(where.chosen !== null);
  $effect(() => {
    if (!shown || !where.settled) return;
    void known;
    untrack(() => {
      if (from() && asked !== theSearch()) void look();
    });
  });
</script>

{#if trouble && !answer}
  {#snippet again()}<Key kind="main" onclick={() => void look()}>Try again</Key
    >{/snippet}
  <Nothing
    trouble
    title="These systems could not be looked up"
    keys={signInEnded(trouble) ? undefined : again}
    data-testid="exo-unreported-problem"
  >
    {signInEnded(trouble)
      ? 'Sign in again to see these.'
      : whyNoAnswer(trouble)}
  </Nothing>
{:else if !answer && where.settled && !looking}
  <Nothing title="Where are you?" data-testid="exo-unreported-nowhere">
    {#if where.noPlace}
      {@const { what, todo } = whyNoPlace(where.noPlace, where.now)}
      {what}
      {todo} Or choose a system to start from on Targets, and look there first.
    {:else}
      ED-Finder does not know where you are. Choose a system to start from on
      Targets, and look there first.
    {/if}
  </Nothing>
{:else if !answer}
  <p role="status">Looking for systems nobody has reported…</p>
{:else}
  <div class="summary">
    {#if moved}
      {@const [who, place, when] = whereNow(moved, where.now)}
      <p class="moved" data-testid="exo-unreported-moved">
        <span role="status">{who} <strong>{place}</strong>{when}.</span>
        <Key disabled={looking} onclick={() => void look()}
          >{looking ? 'Looking…' : 'Look from there'}</Key
        >
      </p>
    {/if}
    {#if trouble}<p role="alert">{whyNoAnswer(trouble)}</p>{/if}
    <p data-testid="exo-unreported-for">
      You may be the first in one of them. Go there for that, or when one lies
      on your way. The list on Targets earns more.
    </p>
  </div>
  <MarksUnreachable marks={systemMarks} what="Done and Skip" />

  {#if answer.by_name}
    {#key answer}
      <KnownByName
        {answer}
        known={answer.by_name}
        here={follows ? where.chosen : null}
        rangeLy={rangeOf(exobiology.read().value.jumpRange, where.chosen)}
        commander={where.chosen?.fid ?? null}
        {marks}
        {showMarked}
      />
    {/key}
  {:else if answer.by_name === null}
    <p class="late" data-testid="exo-by-name-late">
      The systems that are known by name only could not be looked up in time.
    </p>
  {/if}

  <div class="summary numbers" data-testid="exo-unreported-total">
    <h2>Not even known by name, near {answer.start.name}</h2>
    {#if answer.boxes.length === 0}
      <p data-testid="exo-unreported-none">{nothingNear(answer)}</p>
    {:else}
      <p>
        <Term label="Their numbers are missing" help={HOW_KNOWN} />, so nobody
        can say what is in them.
        <Term label="About 1 in 12" help={WHY_THESE} /> like them has a planet where
        Stratum can grow. Jump in and honk. An orange star (<Term
          of="star-class"
          label="K"
        />)? Scan every planet.
      </p>
      <p>
        Copy a name and paste it into the game's galaxy map. If the map does not
        know it, press Skip.
      </p>
    {/if}
  </div>

  {#if answer.boxes.length > 0 && boxes.length === 0}
    <p data-testid="exo-unreported-done">
      You have marked every one of these. Fly on, and look from there.
    </p>
  {/if}
  {#if rows.length > 0}
    <FoundList
      aria-label="Parts of space with systems nobody has reported, the best to go to first"
      data-testid="exo-unreported"
    >
      {#each rows as { box, systems }, at (box.name)}
        {@const every = opened.has(box.name)}
        {@const toSend = asStops(systems, marks)}
        <li>
          <div class="box kit-tile" data-testid="exo-unreported-box">
            <h3>{box.name}</h3>
            <p>
              {aboutHowFar(box, answer.give_or_take_ly)}. {howMany(box)}. {peopleLive(
                box,
              )}
            </p>
            <ul aria-label={`Not reported in ${box.name}`}>
              {#each every ? systems : systems.slice(0, FIRST_NAMES) as { id64, name } (id64)}
                <li class:faded={marks[id64]}>
                  <span class="name">{name}<CopyText text={name} /></span>
                  <span class="keys">
                    {#if marks[id64]}
                      <Key
                        aria-label={`Put back ${name}`}
                        onclick={() => markSystem(id64, null)}>Put back</Key
                      >
                    {:else}
                      <Key
                        aria-label={`Done with ${name}`}
                        onclick={() => markSystem(id64, 'done')}>Done</Key
                      >
                      <Key
                        aria-label={`Skip ${name}`}
                        onclick={() => markSystem(id64, 'skip')}>Skip</Key
                      >
                    {/if}
                  </span>
                </li>
              {/each}
            </ul>
            {#if !every && systems.length > FIRST_NAMES}
              <Key
                aria-label={`Show ${systems.length} names in ${box.name}`}
                onclick={() => opened.add(box.name)}
                >Show {systems.length} names</Key
              >
            {/if}
            <!-- With the first, and with those whose names they look at. -->
            {#if at === 0 || every || systems.length <= FIRST_NAMES}
              <StopsInEdmc
                stops={toSend}
                words={toSend.length === 1
                  ? 'Send it to EDMC'
                  : `Send these ${toSend.length} to EDMC`}
                about={box.name}
                what="one at a time. Press Next there for one the map does not know"
              />
            {/if}
          </div>
        </li>
      {/each}
    </FoundList>
  {/if}
  <div class="more">
    {#if rows.length < boxes.length}
      <Key onclick={() => (everyBox = true)}
        >Show all {boxes.length} parts of space</Key
      >
    {/if}
    {#if marked > 0}
      <label>
        <input type="checkbox" bind:checked={showMarked} />
        {showLeftOut(marked, 0)}
      </label>
    {/if}
  </div>
{/if}

<style>
  .summary {
    margin-bottom: 0.9rem;
    padding-inline: 0.35rem;
  }
  h2 {
    margin: 0 0 0.2rem;
    font-size: 1.25rem;
    line-height: 1.2;
  }
  .summary p {
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.6;
  }
  .numbers {
    margin-top: 1.6rem;
  }
  .late {
    margin: 0;
    padding-inline: 0.35rem;
    font-size: 0.88rem;
  }
  .summary .moved {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 0.8rem;
    margin-block: 0.35rem;
  }
  .moved strong,
  .name {
    color: var(--name);
  }
  .box {
    height: 100%;
    padding: 0.75rem 0.85rem 0.85rem;
  }
  h3 {
    margin: 0;
    font-size: 1rem;
    line-height: 1.2;
  }
  .box > p {
    margin: 0.15rem 0 0.5rem;
    color: var(--text-on-plate);
    font-size: 0.8rem;
    line-height: 1.4;
  }
  .box ul {
    margin: 0 0 0.6rem;
    padding: 0;
    list-style: none;
  }
  .box li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.25rem 0.3rem;
    padding-block: 0.3rem;
    border-top: 1px solid var(--tile-line);
  }
  .box li.faded .name {
    color: var(--text-on-plate);
  }
  .name {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-size: 0.92rem;
    font-weight: 600;
  }
  .keys {
    display: flex;
    gap: 0.35rem;
  }
  /* A name and its keys are one line in the narrowest column. */
  .keys :global(.kit-key) {
    min-height: 2rem;
    padding-inline: 0.5rem;
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    margin-top: 0.9rem;
    padding-inline: 0.35rem;
  }
</style>
