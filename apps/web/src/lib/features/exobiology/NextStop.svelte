<script lang="ts">
  // The next stop, to use beside the game with one hand: one large line, what
  // to check on each planet, and one large button that stays where it is. It
  // copies the system's name; once that is done it marks the stop done and
  // copies the one after.
  import { Copy } from '@lucide/svelte';
  import type { ExobiologyStop, ExobiologyTarget } from '$lib/api/client';
  import type { ExobiologyMark } from '$lib/persistence/storage';
  import { jumpsText, shortBody, whatToCheck } from './exobiology';

  let {
    stop,
    planets,
    after,
    onmark,
    onundo,
  }: {
    stop: ExobiologyStop | null;
    /** Its planets that are not marked. */
    planets: readonly ExobiologyTarget[];
    /** The stop after it. */
    after: ExobiologyStop | null;
    onmark: (planets: readonly ExobiologyTarget[], as: ExobiologyMark) => void;
    onundo: (planets: readonly ExobiologyTarget[]) => void;
  } = $props();

  const LINES = 3;
  let copiedId = $state<string | null>(null);
  let said = $state('');
  let last = $state.raw<readonly ExobiologyTarget[]>([]);
  const isCopied = $derived(stop !== null && copiedId === stop.system.id64);

  async function copy(which: ExobiologyStop): Promise<string> {
    // The button moves on even where copying is refused: the name is on the
    // line, to copy by hand.
    copiedId = which.system.id64;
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

  function skip(): void {
    if (stop === null) return;
    said = `Skipped ${stop.system.name}.`;
    last = planets;
    onmark(planets, 'skip');
  }

  function undo(): void {
    onundo(last);
    last = [];
    said = 'Put back.';
  }
</script>

<section class="exo-next" aria-label="Next stop" data-testid="exo-next">
  {#if stop}
    <p class="exo-next-line">
      <span class="exo-next-word">Next</span>
      <strong>{stop.system.name}</strong>
      <span>{jumpsText(stop.jumps)}</span>
    </p>
    <ul>
      {#each planets.slice(0, LINES) as planet (planet.body_id)}
        <li>
          <strong>Planet {shortBody(planet, stop.system.name)}</strong>: {whatToCheck(
            planet,
          )}
        </li>
      {/each}
      {#if planets.length > LINES}
        <li>and {planets.length - LINES} more, on the list below</li>
      {/if}
    </ul>
    <div class="exo-next-buttons">
      <button
        type="button"
        class="primary-button exo-go"
        onclick={(event) => void press(event)}
        data-testid="exo-go"
      >
        {#if !isCopied}
          <Copy size={18} aria-hidden="true" /> Copy next target
        {:else if after}
          Done, copy the next
        {:else}
          Done
        {/if}
      </button>
      <button type="button" class="secondary-button" onclick={skip}>Skip</button
      >
    </div>
  {:else}
    <p class="exo-next-line" data-testid="exo-all-marked">
      You have marked every target here. Move on and search again.
    </p>
  {/if}
  <p class="exo-said">
    <span role="status">{said}</span>
    {#if last.length > 0}
      <button type="button" onclick={undo}>Undo</button>
    {/if}
  </p>
</section>

<style>
  .exo-next {
    margin-bottom: 1.25rem;
    padding: 1rem 1.25rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel-sunken);
  }
  .exo-next p {
    margin: 0;
  }
  .exo-next-line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.9rem;
    font-size: 1.1rem;
  }
  .exo-next-line strong {
    font-size: 1.6rem;
    line-height: 1.25;
    overflow-wrap: anywhere;
    user-select: all;
  }
  .exo-next-word {
    color: var(--text-muted);
  }
  .exo-next ul {
    margin: 0.4rem 0 0.9rem;
    padding: 0;
    list-style: none;
    font-size: 1.05rem;
    line-height: 1.6;
  }
  .exo-next-buttons {
    display: flex;
    gap: 0.75rem;
  }
  .exo-go {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    min-width: 16rem;
    min-height: 3.25rem;
    font-size: 1.05rem;
  }
  .exo-next-buttons .secondary-button {
    min-height: 3.25rem;
  }
  .exo-next .exo-said {
    min-height: 1.4rem;
    margin-top: 0.5rem;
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
  @media (max-width: 700px) {
    .exo-next {
      padding: 0.9rem;
    }
    .exo-next-line strong {
      flex-basis: 100%;
      font-size: 1.4rem;
    }
    .exo-go {
      flex: 1;
      min-width: 0;
    }
  }
</style>
