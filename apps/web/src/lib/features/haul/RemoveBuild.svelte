<script lang="ts">
  // Taking a build off the member's list, from the build's own card. Haul
  // lists a site until the game's own list says it is finished, and the game
  // writes nothing when a site is demolished: so a site put down by mistake
  // would stay for good.
  //
  // It sits on the card because that is where the member meets a build they
  // do not want, not under the goods of a build they would first have to
  // open. A bin on the card opens a strip under that card which says what
  // will happen and asks; so it takes two presses, and no browser box.
  // Nothing is deleted on the site, and a build removed by mistake comes back
  // the next time the member docks there.
  import { tick } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import { Trash2 } from '@lucide/svelte';
  import { removeHaulBuild } from '$lib/api/client';

  let {
    marketId,
    title,
    onremoved,
  }: {
    /** The build's market number. */
    marketId: number;
    /** The site as its card names it, to say which one is going. */
    title: string;
    /** Called once it is off the list, so the page asks again. */
    onremoved: () => void | Promise<void>;
  } = $props();

  let open = $state(false);
  let removing = $state(false);
  let problem = $state<string | null>(null);
  let bin = $state<HTMLButtonElement | null>(null);
  let keep = $state<HTMLButtonElement | null>(null);

  function explain(cause: unknown): string {
    if (cause instanceof ApiError) {
      const detail =
        cause.body && typeof cause.body === 'object' && 'detail' in cause.body
          ? (cause.body as { detail: unknown }).detail
          : null;
      if (typeof detail === 'string') return detail;
      return 'The site could not be reached. Try again in a minute.';
    }
    return cause instanceof Error ? cause.message : String(cause);
  }

  async function ask(): Promise<void> {
    problem = null;
    open = true;
    await tick();
    // The safe answer is the one under the member's hand.
    keep?.focus();
  }

  async function shut(): Promise<void> {
    open = false;
    await tick();
    bin?.focus();
  }

  async function remove(): Promise<void> {
    removing = true;
    problem = null;
    try {
      await removeHaulBuild(marketId);
      await onremoved();
    } catch (cause) {
      problem = explain(cause);
    } finally {
      removing = false;
    }
  }
</script>

<button
  type="button"
  class="haul-bin"
  bind:this={bin}
  aria-expanded={open}
  aria-label={`Remove ${title} from my list`}
  title="Remove this build from my list (for a site you demolished in the game)"
  onclick={() => void (open ? shut() : ask())}
  data-testid={`haul-remove-${marketId}`}
>
  <Trash2 size={16} aria-hidden="true" />
</button>
{#if open}
  <!-- The listener only catches Escape from the buttons inside the strip. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="haul-remove"
    role="group"
    aria-label={`Remove ${title} from my list?`}
    onkeydown={(event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        void shut();
      }
    }}
    data-testid="haul-remove"
  >
    <p><strong>Remove {title} from your list?</strong></p>
    <p class="haul-remove-why">
      For a site you demolished in the game: the game does not tell Haul, so it
      would stay here for good. Nothing else changes, and if you dock at the
      site again it comes back by itself.
    </p>
    <div class="haul-remove-buttons">
      <button
        type="button"
        class="secondary-button"
        bind:this={keep}
        disabled={removing}
        onclick={() => void shut()}
        data-testid="haul-remove-no">Keep it</button
      >
      <button
        type="button"
        class="secondary-button haul-remove-yes"
        disabled={removing}
        onclick={() => void remove()}
        data-testid="haul-remove-yes"
        >{removing ? 'Removing…' : 'Yes, remove it'}</button
      >
    </div>
    {#if problem}<p role="alert" data-testid="haul-remove-problem">
        {problem}
      </p>{/if}
  </div>
{/if}

<style>
  /* On the card's right edge, under the box that counts the build in the
     total. The card keeps its text clear of this edge (HaulBoard's
     .haul-row .haul-build). It is placed from the top, so it stays put when
     the strip opens under the card. */
  .haul-bin {
    position: absolute;
    top: 2.35rem;
    right: 0.45rem;
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    cursor: pointer;
  }
  .haul-bin:hover,
  .haul-bin:focus-visible,
  .haul-bin[aria-expanded='true'] {
    border-color: var(--danger);
    color: var(--danger);
  }
  .haul-remove {
    display: grid;
    gap: 0.5rem;
    margin-top: 0.35rem;
    padding: 0.7rem 0.9rem;
    border: 1px solid var(--danger);
    border-radius: var(--radius-sm);
    background: var(--panel-raised);
  }
  .haul-remove p {
    margin: 0;
  }
  .haul-remove-why {
    color: var(--text-muted);
    font-size: 0.9rem;
  }
  .haul-remove-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .haul-remove-yes {
    border-color: var(--danger);
    color: var(--danger);
  }
</style>
