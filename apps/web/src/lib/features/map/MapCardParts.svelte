<script lang="ts">
  // What is in one system for the member, on its card on the map: the life, their
  // samples, what they found first and what is worth a map, each with its sign.
  import { resolve } from '$app/paths';
  import { NOT_IN_JOURNALS } from '$lib/components/journal-firsts';
  import { LIFE_ID } from '$lib/features/exobiology/system-life';
  import { eachOf, visitsInWords } from '$lib/galaxy-map/map-content';
  import Sign from '$lib/galaxy-map/marks/Sign.svelte';
  import type { CardAnswers } from './card-answers.svelte';
  import {
    foundLines,
    isFound,
    lifeLines,
    moreWith,
    type CardLine,
  } from './card-lines';
  import { isRare } from './rare-stars';

  let {
    system,
    lines,
    answers,
    whose,
    told,
  }: {
    system: Readonly<{ id64: string; name: string }>;
    /** What the open view has of it. */
    lines: readonly CardLine[];
    answers: CardAnswers;
    /** The commander the page goes by, by their Frontier ID: another is named. */
    whose: string | null;
    /** What the card says already. */
    told: readonly string[];
  } = $props();

  const sells = $derived(lines.filter(({ sign }) => sign === 'sell'));
  const rares = $derived(lines.filter(({ sign }) => isRare(sign)));
  const life = $derived(
    lifeLines(
      lines.filter(
        ({ sign }) => sign !== 'sell' && !isFound(sign) && !isRare(sign),
      ),
      answers.life.life,
      whose,
    ),
  );
  const found = $derived(
    foundLines(
      lines.filter(({ sign }) => isFound(sign)),
      answers.history,
      system.name,
    ),
  );
  /** In the view of what they found that comes first. */
  const foundFirst = $derived(
    lines.length > 0 &&
      lines.every(({ sign }) => isFound(sign) || isRare(sign)),
  );
  const visits = $derived.by((): string | null => {
    const been = answers.history;
    if (!been) return null;
    if (been.visits === 0) return `${NOT_IN_JOURNALS}.`;
    const words = visitsInWords(
      {
        visits: been.visits,
        firstVisit: been.first_visited_at,
        lastVisit: been.last_visited_at,
        each: eachOf(been.by_commander),
      },
      true,
    );
    return told.some((one) => one.startsWith(words)) ? null : words;
  });
</script>

{#snippet list(these: readonly CardLine[])}
  <ul>
    {#each these as line, n (n)}
      <li data-card-line={line.sign}>
        <Sign of={line.sign} size={22} number={line.number} />
        <span class="what">
          <b>{line.title}</b>
          {#each line.says as words (words)}<small>{words}</small>{/each}
        </span>
        {#if line.pay}
          <span class="pay"
            >{line.pay}{#if line.means}<small>{line.means}</small>{/if}</span
          >
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet living()}
  {#if life.lines.length || life.open}
    <section aria-label="Life" data-card-part="life">
      <h3>Life</h3>
      {#if life.lines.length}{@render list(life.lines)}{/if}
      {#if life.more}
        <p>
          <a href={resolve(`/system?system=${system.id64}#${LIFE_ID}`)}
            >{moreWith(life.more, 'with life')}</a
          >
        </p>
      {/if}
      {#if life.open}<p>{life.open}</p>{/if}
    </section>
  {/if}
{/snippet}

{#snippet exploring()}
  {#if visits || found.lines.length}
    <section aria-label="Exploring" data-card-part="exploring">
      <h3>Exploring</h3>
      {#if found.lines.length}{@render list(found.lines)}{/if}
      {#if found.more}<p>{moreWith(found.more, 'worth a map')}</p>{/if}
      {#if visits}<p>{visits}</p>{/if}
    </section>
  {/if}
{/snippet}

{#if sells.length}{@render list(sells)}{/if}
{#if rares.length}
  <section aria-label="Rare" data-card-part="rare">
    {@render list(rares)}
  </section>
{/if}
{#if foundFirst}{@render exploring()}{/if}
{@render living()}
{#if !foundFirst}{@render exploring()}{/if}
{#if answers.asking}
  <p class="status" role="status">Looking up what is here…</p>
{:else if answers.failed.length}
  <p class="status" role="alert" data-card-part="failed">
    Just now this could not be read: {answers.failed.join(' and ')}.
    <button type="button" onclick={() => answers.again()}>Try again</button>
  </p>
{/if}

<style>
  section {
    margin-top: 0.7rem;
  }
  h3 {
    margin: 0 0 0.3rem;
    color: var(--heading);
    font-size: 0.98rem;
    line-height: 1.2;
  }
  ul {
    margin: 0;
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--well-face);
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.4rem 0.6rem;
  }
  li + li {
    border-top: 1px solid var(--line);
  }
  p {
    margin: 0.35rem 0;
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.4;
  }
  .status {
    margin-top: 0.6rem;
  }
  .what {
    display: grid;
    flex: 1;
    min-width: 0;
    line-height: 1.3;
  }
  b {
    color: var(--name);
    font-size: 0.86rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  small {
    display: block;
    color: var(--text-muted);
    font-size: 0.76rem;
    line-height: 1.35;
  }
  small::first-letter {
    text-transform: uppercase;
  }
  .pay {
    max-width: 6rem;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 600;
    line-height: 1.15;
    text-align: right;
  }
  .pay small {
    font-family: var(--font-sans);
    font-size: 0.75rem;
    font-weight: 400;
  }
  .pay small::first-letter {
    text-transform: none;
  }
  a {
    text-decoration: underline;
  }
  button {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent-hi);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  button:focus-visible,
  a:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
