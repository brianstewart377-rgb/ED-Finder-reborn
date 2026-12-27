<script lang="ts">
  // "Opens 17 systems nobody can claim today", and one press away the best of them
  // for each economy, with how far each is. In a box over the page, as the claim's
  // own line has it.
  import { resolve } from '$app/paths';
  import type { ClaimOpens } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import { shutsElsewhere } from '$lib/components/kit/shuts-elsewhere';
  import { lightYearsAway } from '$lib/features/claims/can-claim';
  import { amount, economyLabel } from '$lib/features/explore/economy-words';
  import { floatBy } from '$lib/features/explore/term-place';
  import { economyColour } from '$lib/features/plan/economy-presentation';
  import { bestSystems, opensBehind, opensWords } from './opens';

  let {
    answer,
    name,
    inARow = false,
  }: {
    /** Undefined on its way: its place is kept. Null: nothing can be said. */
    answer: ClaimOpens | null | undefined;
    /** The system's name. */
    name: string;
    /** In a row that says already what it is about. */
    inARow?: boolean;
  } = $props();

  const id = $props.id();
  let wrapper = $state<HTMLElement>();
  let word = $state<HTMLButtonElement>();
  let open = $state(false);
  $effect(() => {
    if (!open) return;
    return shutsElsewhere({
      inside: () => wrapper,
      by: () => word,
      onclose: () => (open = false),
    });
  });
</script>

{#if answer !== null}
  <span
    class="opens"
    class:row={inARow}
    bind:this={wrapper}
    data-opens={answer?.systems ?? ''}
  >
    {#if !answer}
      <span class="line waiting" aria-hidden="true">&nbsp;</span>
    {:else if answer.systems === 0}
      <span class="line quiet">{opensWords(answer, inARow)}</span>
    {:else}
      <button
        type="button"
        class="line press"
        bind:this={word}
        aria-expanded={open}
        aria-controls={open ? `${id}-more` : undefined}
        onclick={() => (open = !open)}
        ><span class="words">{opensWords(answer, inARow)}</span></button
      >
      {#if open}
        <span
          class="float"
          id={`${id}-more`}
          role="group"
          aria-label={`What a claim on ${name} opens`}
          data-opens-more
          {@attach floatBy(() => word)}
        >
          <span class="box cut-main">
            {#if answer.best.length > 0}
              <span class="head">The best for each economy, up to</span>
              <span class="places" role="list">
                {#each bestSystems(answer) as one (one.id64)}
                  <span class="one" role="listitem">
                    <span class="where"
                      ><a
                        href={resolve(
                          `/system?system=${one.id64}` as '/system',
                        )}>{one.name ?? `System ${one.id64}`}</a
                      >{#if one.name}<CopyText text={one.name} />{/if}<span
                        class="far">{lightYearsAway(one.distance_ly)}</span
                      ></span
                    >
                    <span class="goes">
                      {#each one.economies as { economy, up_to } (economy)}
                        <span class="what"
                          ><i
                            style:background={economyColour(economy)}
                            aria-hidden="true"
                          ></i>{economyLabel(economy)}
                          <b>{amount(up_to)}</b></span
                        >
                      {/each}
                    </span>
                  </span>
                {/each}
              </span>
            {/if}
            {#each opensBehind(answer) as sentence (sentence)}
              <span class="sentence">{sentence}</span>
            {/each}
          </span>
        </span>
      {/if}
    {/if}
  </span>
{/if}

<style>
  .opens {
    display: flex;
    width: fit-content;
    max-width: 100%;
  }
  /* As high as the claim's own line beside it, and on its way too. */
  .line {
    display: inline-flex;
    align-items: center;
    min-height: 1.6rem;
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 0.88rem;
    line-height: 1.3;
    text-align: left;
  }
  .row .line {
    min-height: 0;
    font-size: inherit;
  }
  .waiting {
    width: 15rem;
  }
  .quiet {
    color: var(--text-muted);
  }
  .press {
    cursor: pointer;
  }
  /* Dotted, as every word on the site with more behind it. */
  .press .words {
    border-bottom: 1px dotted currentColor;
  }
  .press:hover .words {
    color: var(--title);
  }
  .press:focus-visible {
    border-radius: var(--radius);
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .float {
    position: fixed;
    inset: auto;
    z-index: 200;
    width: max-content;
    max-width: min(23rem, calc(100vw - 1rem));
    margin: 0;
    padding: 0.35rem 0;
    border: 0;
    overflow: visible;
    background: none;
  }
  .box {
    display: grid;
    gap: 0.35rem;
    max-height: calc(100dvh - 1.5rem);
    padding: 0.7rem 0.8rem;
    border: 1.5px solid var(--float-line);
    border-radius: var(--radius-main);
    overflow-y: auto;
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
  .head {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .places {
    display: grid;
    gap: 0.55rem;
    margin-bottom: 0.25rem;
  }
  .one {
    display: grid;
    gap: 0.1rem;
  }
  .goes {
    display: flex;
    flex-wrap: wrap;
    gap: 0.1rem 0.9rem;
  }
  .what {
    white-space: nowrap;
  }
  .what i {
    display: inline-block;
    width: 0.55rem;
    height: 0.55rem;
    margin-right: 0.35rem;
    border-radius: 50%;
  }
  .what b {
    color: var(--title);
  }
  .where a {
    color: var(--title);
    text-decoration: underline;
    text-underline-offset: 0.15rem;
    overflow-wrap: anywhere;
  }
  .far {
    margin-left: 0.5rem;
    color: var(--text-muted);
    white-space: nowrap;
  }
</style>
