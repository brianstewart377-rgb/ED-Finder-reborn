<script lang="ts" module>
  import {
    CircleQuestionMark,
    Flag,
    Hourglass,
    House,
    TriangleAlert,
    Users,
  } from '@lucide/svelte';
  import type { ClaimTone } from './can-claim';

  /** The colour and the sign carry the answer; the words say it too. */
  const SIGNS = {
    yes: Flag,
    'not-yet': Hourglass,
    no: Users,
    'not-known': CircleQuestionMark,
    mine: House,
    news: TriangleAlert,
  } satisfies Record<ClaimTone, unknown>;
</script>

<script lang="ts">
  // Whether a system can be claimed, in one line. Where to buy the claim, with
  // its system to copy and when it was last seen, is one press away, in a box
  // over the page that Escape, a press elsewhere or a second press shuts.
  import CopyText from '$lib/components/CopyText.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { floatBy } from '$lib/features/explore/term-place';
  import { sellerWords, type ClaimLine } from './can-claim';
  import ClaimPlaces from './ClaimPlaces.svelte';
  import GoAndClaim from './GoAndClaim.svelte';

  let {
    line,
    name,
    whole = false,
    now = Date.now(),
  }: {
    /** Null while it is on its way. */
    line: ClaimLine | null;
    /** The system's name. */
    name: string;
    /** There is room for the sentence with the place in it. */
    whole?: boolean;
    now?: number;
  } = $props();

  const id = $props.id();
  let wrapper = $state<HTMLElement>();
  let word = $state<HTMLButtonElement>();
  let open = $state(false);
  const Sign = $derived(line ? SIGNS[line.tone] : null);
  const more = $derived(
    line !== null && (line.behind.length > 0 || line.seller !== null),
  );

  function press(event: MouseEvent): void {
    // On a card that opens something else when it is pressed.
    event.stopPropagation();
    open = !open;
  }
  $effect(() => {
    if (!open) return;
    const elsewhere = (event: Event): void => {
      if (!(event.target instanceof Node) || !wrapper?.contains(event.target))
        open = false;
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // Only this goes, not the panel it may be in.
      event.stopPropagation();
      open = false;
      word?.focus();
    };
    window.addEventListener('pointerdown', elsewhere, true);
    window.addEventListener('focusin', elsewhere, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', elsewhere, true);
      window.removeEventListener('focusin', elsewhere, true);
      window.removeEventListener('keydown', escape, true);
    };
  });
</script>

{#snippet says(text: string)}
  <Sign aria-hidden="true" size={14} /><span class="words">{text}</span>
{/snippet}

<span class="can-claim" class:whole bind:this={wrapper}>
  {#if !line}
    <span class="pill waiting" data-can-claim="waiting" aria-hidden="true"
      >&nbsp;</span
    >
  {:else if !more}
    <span class={['pill', line.tone]} data-can-claim={line.tone}
      >{@render says(whole ? line.whole : line.words)}</span
    >
  {:else}
    <button
      type="button"
      class={['pill', 'press', line.tone]}
      bind:this={word}
      data-can-claim={line.tone}
      aria-expanded={open}
      aria-controls={open ? `${id}-more` : undefined}
      onclick={press}>{@render says(whole ? line.whole : line.words)}</button
    >
    {#if open}
      <!-- It can have the focus itself: a press on its words would give it to the
           page around it, which means elsewhere. -->
      <span
        class="float"
        id={`${id}-more`}
        role="group"
        aria-label={`Claiming ${name}`}
        tabindex="-1"
        data-can-claim-more
        {@attach floatBy(() => word)}
      >
        <span class="box cut-main">
          {#if line.why}<span class="why">{line.why}</span>{/if}
          {#if line.seller}
            {@const { seller } = line}
            {@const said = sellerWords(seller, now)}
            {@const system =
              seller.system_name ?? `System ${seller.system_id64}`}
            <span class="head"
              >{line.tone === 'yes'
                ? 'Buy the claim at'
                : 'The nearest place that sells claims'}</span
            >
            <strong>{seller.station_name}</strong>
            {#if said.station}<span class="quiet">{said.station}</span>{/if}
            <span class="system"
              >{system}<CopyText text={system} /><span class="far"
                >{said.where}</span
              ></span
            >
            <span class="quiet">{said.seen}</span>
            {#if line.inReach}
              {#if line.tone === 'yes'}
                <GoAndClaim
                  system={line.inReach}
                  {name}
                  {seller}
                  commander={line.commander}
                />
              {/if}
              <ClaimPlaces
                system={line.inReach}
                name={line.tone === 'yes' ? name : null}
                {seller}
                commander={line.commander}
                {now}
              />
            {/if}
          {/if}
          {#if line.inARow}
            <span class="sentence"
              >It takes <Term of="claims-in-a-row" label={line.inARow} />.</span
            >
          {/if}
          {#each line.behind as sentence (sentence)}
            <span class="sentence">{sentence}</span>
          {/each}
        </span>
      </span>
    {/if}
  {/if}
</span>

<style>
  /* A box of its own, so that it is as tall waiting as it is answered. */
  .can-claim {
    display: flex;
    width: fit-content;
    max-width: 100%;
  }
  .pill {
    --face: var(--badge-quiet-face);
    --edge: var(--badge-quiet-line);
    --word: var(--badge-quiet-text);
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    max-width: 100%;
    min-height: 1.6rem;
    margin: 0;
    padding: 0.1rem 0.6rem;
    border: 1.5px solid var(--edge);
    border-radius: var(--radius-pill);
    background: var(--face);
    color: var(--word);
    font: inherit;
    font-size: 0.8rem;
    font-weight: 650;
    line-height: 1.3;
    text-align: left;
  }
  .pill > :global(svg) {
    flex: none;
  }
  .yes,
  .mine {
    --face: var(--badge-good-face);
    --edge: var(--badge-good-line);
    --word: var(--badge-good-text);
  }
  .not-yet {
    --face: var(--badge-face);
    --edge: var(--badge-line);
    --word: var(--badge-text);
  }
  .news {
    --face: var(--badge-bad-face);
    --edge: var(--badge-bad-line);
    --word: var(--badge-bad-text);
  }
  .waiting {
    width: 10rem;
    opacity: 0.45;
  }
  .press {
    cursor: pointer;
  }
  /* Dotted, as every word on the site with more behind it. */
  .press .words {
    border-bottom: 1px dotted currentColor;
  }
  .press:hover {
    box-shadow: var(--line-glow);
  }
  .press:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .whole .pill {
    border-radius: var(--radius);
    font-size: 0.88rem;
  }
  .float {
    position: fixed;
    inset: auto;
    z-index: 200;
    width: max-content;
    max-width: min(21rem, calc(100vw - 1rem));
    margin: 0;
    padding: 0.35rem 0;
    border: 0;
    overflow: visible;
    background: none;
  }
  .box {
    display: grid;
    gap: 0.15rem;
    padding: 0.7rem 0.8rem;
    border: 1.5px solid var(--float-line);
    border-radius: var(--radius-main);
    background: var(--float-face);
    box-shadow: var(--shadow-panel);
    color: var(--text);
    font-size: 0.85rem;
    font-weight: 400;
    letter-spacing: normal;
    line-height: 1.45;
    text-align: left;
    text-transform: none;
    white-space: normal;
    cursor: auto;
  }
  .box strong {
    color: var(--title);
    font-size: 1rem;
  }
  .head,
  .quiet {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .why {
    margin-bottom: 0.5rem;
  }
  .system {
    font-weight: 600;
  }
  .far {
    margin-left: 0.5rem;
    color: var(--text-muted);
    font-weight: 400;
    white-space: nowrap;
  }
  .sentence:not(:first-child) {
    margin-top: 0.4rem;
  }
</style>
