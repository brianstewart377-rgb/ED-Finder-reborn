<script lang="ts">
  // The next target, to use beside the game with one hand: one large line, what
  // to look for on each planet, and one large button that stays where it is. It
  // copies the system's name; once that is done it marks the stop done and
  // copies the one after.
  import type { Snippet } from 'svelte';
  import { Copy } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import type {
    ExobiologyStop,
    ExobiologyTarget,
    RouteStop,
    SystemNote,
  } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import { createOnPhone } from '$lib/components/kit/on-phone.svelte';
  import Panel from '$lib/components/kit/Panel.svelte';
  import FigureRow from '$lib/features/explore/FigureRow.svelte';
  import SystemTile from '$lib/features/explore/SystemTile.svelte';
  import NoteMark from '$lib/features/notes/NoteMark.svelte';
  import type { ExobiologyMark } from '$lib/persistence/storage';
  import ChanceDial from './ChanceDial.svelte';
  import NextOnPhone from './NextOnPhone.svelte';
  import { aboutHowLong } from './selling';
  import { LIFE_ID } from './system-life';
  import CodexMark from './CodexMark.svelte';
  import type { Whose } from './codex-mark';
  import {
    farOut,
    AT_BEST,
    nextHeading,
    nextKeyWords,
    shortBody,
    stopPays,
    whatToDo,
  } from './exobiology';

  let {
    stop,
    way,
    planets,
    named,
    whose = null,
    after,
    note,
    oncopied,
    onmark,
    onundo,
    onwhy,
    further,
    goesAlong = false,
    skipMeans,
    forAll = false,
    toSend = null,
    commander = null,
    isOver,
    here = false,
  }: {
    stop: ExobiologyStop | null;
    /** How far it is, and from where. */
    way: string;
    /** Its planets that are not marked. */
    planets: readonly ExobiologyTarget[];
    /** The list is about more than one species: each planet's are named. */
    named: boolean;
    /** Whose codex the marks go by: the one who is picked, or all of theirs. */
    whose?: Whose | null;
    /** The stop after it. */
    after: ExobiologyStop | null;
    /** The member's own bookmark or note on it. */
    note?: SystemNote;
    /** Its name is in the game, or on its way there: they fly to it. */
    oncopied?: (id64: string) => void;
    onmark: (planets: readonly ExobiologyTarget[], as: ExobiologyMark) => void;
    onundo: (planets: readonly ExobiologyTarget[]) => void;
    /** Asks for the panel about a planet. */
    onwhy: (planet: ExobiologyTarget) => void;
    /** The key that looks further out, where that finds more. */
    further?: Snippet;
    /** The page looks from where they are by itself. */
    goesAlong?: boolean;
    /** What Skip does, in a few words. */
    skipMeans: string;
    /** The member has more commanders than one, and it is skipped for each. */
    forAll?: boolean;
    /** This one and the one after it as stops for EDMC, for a phone. */
    toSend?: readonly RouteStop[] | null;
    /** Whose list it is, by their Frontier ID. */
    commander?: string | null;
    /** Whether nothing is left to do in one of the list's systems. */
    isOver?: (id64: string) => boolean;
    /** They are in this system now. Its name is not offered to copy or to send:
     * the large key is for when they are done there, and the way to what lives
     * there stands beside it. */
    here?: boolean;
  } = $props();

  const LINES = 3;
  const phone = createOnPhone();
  let copiedId = $state<string | null>(null);
  let said = $state('');
  let last = $state.raw<readonly ExobiologyTarget[]>([]);
  /** Its name is in the game already: copied, or they are there. */
  const isCopied = $derived(
    stop !== null && (here || copiedId === stop.system.id64),
  );

  const pays = $derived(stop && stopPays(stop, planets));
  // First what the list goes by. How likely it is to be there stands beside them,
  // on the gauge; and on a phone they have one row, so that the large key is on the
  // first screen: so how long it takes stands with the way.
  const figures = $derived([
    ...(pays?.hour
      ? [{ text: pays.hour, label: 'an hour', means: 'an-hour' as const }]
      : []),
    ...(pays?.sums ?? []).map(({ text, label }) => ({
      text,
      label,
      means:
        label === AT_BEST ? ('if-there' as const) : ('on-average' as const),
    })),
  ]);
  const wayAndTime = $derived(
    [
      here ? '' : way,
      pays?.minutes ? `${aboutHowLong(pays.minutes)} in all` : '',
    ]
      .filter(Boolean)
      .join(' · ')
      .replace(/^a/u, 'A'),
  );

  async function copy(which: ExobiologyStop): Promise<string> {
    // The button moves on even where copying is refused: the name is on the
    // line, to copy by hand.
    copiedId = which.system.id64;
    oncopied?.(which.system.id64);
    try {
      await navigator.clipboard.writeText(which.system.name);
      return `Copied ${which.system.name}.`;
    } catch {
      return 'Copying did not work here: select the name and copy it by hand.';
    }
  }

  async function press(event: MouseEvent): Promise<void> {
    // The second half of a double click is not a second press.
    if (stop === null || event.detail > 1) return;
    if (!isCopied) {
      last = [];
      said = await copy(stop);
      return;
    }
    const name = stop.system.name;
    const following = after;
    last = planets;
    onmark(planets, 'done');
    said = `Done with ${name}.`;
    if (following) said = `Done with ${name}. ${await copy(following)}`;
  }

  /** Done on a phone, where the next one goes to EDMC and nothing is copied. */
  function done(): void {
    if (stop === null) return;
    said = `Done with ${stop.system.name}.`;
    last = planets;
    onmark(planets, 'done');
  }

  /** Says what was skipped, here or further down the page, beside the way back. */
  export function skipped(
    name: string,
    which: readonly ExobiologyTarget[],
  ): void {
    said = `Skipped ${name}${forAll ? ' for all your commanders' : ''}.`;
    last = which;
  }

  /** Says why the next one stands here now, with nothing pressed. */
  export function nothingLeft(name: string): void {
    said = `Nothing is left for you in ${name}.`;
    last = [];
  }

  function skip(): void {
    if (stop === null) return;
    skipped(stop.system.name, planets);
    onmark(planets, 'skip');
  }

  function undo(): void {
    onundo(last);
    last = [];
    said = 'Put back.';
  }
</script>

{#snippet goKey()}
  <Key
    kind="main"
    class="exo-go"
    onclick={(event) => void press(event)}
    data-testid="exo-go"
  >
    {#if !isCopied}
      <Copy size={18} aria-hidden="true" /> Copy next target
    {:else if after}
      {nextKeyWords(here, true)}
    {:else}
      {nextKeyWords(here, false)}
    {/if}
  </Key>
{/snippet}

<section aria-label={nextHeading(here)} data-testid="exo-next">
  {#if stop}
    <SystemTile
      name={stop.system.name}
      star={planets[0]?.star?.star_class}
      best
    >
      {#snippet above()}<p class="next">{nextHeading(here)}</p>{/snippet}
      {#snippet under()}{wayAndTime}
        <NoteMark {note} />{/snippet}
      {#snippet dial()}<ChanceDial {planets} />{/snippet}
      <ul class="check">
        {#each planets.slice(0, LINES) as planet (planet.body_id)}
          <li>
            <strong>Planet {shortBody(planet, stop.system.name)}</strong>: {whatToDo(
              planet,
              named,
            )}
            {#if farOut(planet)}<span class="far">It is {farOut(planet)}.</span
              >{/if}
            <CodexMark target={planet} {whose} />
          </li>
        {/each}
        {#if planets.length > LINES}
          <li>and {planets.length - LINES} more, on the list below</li>
        {/if}
      </ul>
      <FigureRow {figures} />
      {#snippet actions()}
        {#if phone.current && toSend?.length}
          <NextOnPhone
            stop={toSend[0]}
            after={toSend[1] ?? null}
            {commander}
            {isOver}
            {here}
            ondone={done}>{@render goKey()}</NextOnPhone
          >
        {:else}{@render goKey()}{/if}
        {#if here}
          <Key
            href={resolve(
              `/system?system=${stop.system.id64}#${LIFE_ID}` as '/system',
            )}
            aria-label={`Life in this system: ${stop.system.name}`}
            data-testid="exo-life-here">Life in this system</Key
          >
        {/if}
        <Key title={skipMeans} onclick={skip}>Skip</Key>
        {#if planets.length > 0}
          <Key onclick={() => onwhy(planets[0])}>Why this one?</Key>
        {/if}
      {/snippet}
    </SystemTile>
  {:else}
    <Panel class="all-marked">
      <p data-testid="exo-all-marked">
        You have marked every target here.{further
          ? ''
          : goesAlong
            ? ' Fly on, and the page looks again from there.'
            : ' Move on and search again.'}
      </p>
      {@render further?.()}
    </Panel>
  {/if}
  <p class="exo-said">
    <span role="status">{said}</span>
    {#if last.length > 0}
      <button type="button" onclick={undo}>Undo</button>
    {/if}
  </p>
</section>

<style>
  /* The tile is as high as its own row, so that what is said has a place under
     it. */
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .next {
    margin: 0 0 0.1rem;
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-weight: 700;
  }
  .check {
    margin: 0;
    padding: 0;
    list-style: none;
    line-height: 1.55;
  }
  .far {
    white-space: nowrap;
  }
  .check strong {
    color: var(--ok);
  }
  section :global(.exo-go) {
    min-width: 13.5rem;
    min-height: 3rem;
  }
  section :global(.all-marked) {
    padding: 2.5rem 1.5rem;
    font-size: 1.1rem;
    text-align: center;
  }
  section :global(.all-marked p) {
    margin: 0;
  }
  section :global(.all-marked .kit-key) {
    margin-top: 0.8rem;
  }
  .exo-said {
    min-height: 1.4rem;
    margin: 0.35rem 0.35rem 0;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .exo-said button {
    margin-left: 0.4rem;
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  .exo-said button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
