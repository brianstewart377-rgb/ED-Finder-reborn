<script lang="ts">
  // "What could this body have?" on a body's card: the best the solver finds
  // for each economy the body can really reach, with everything already
  // planned or built kept as it is. One press adds a choice to the end of the
  // plan, and Undo takes it out again.
  import type {
    PlanBodyChoicesV1,
    PlanBodyChoiceV1,
    PlanFacilityV1,
  } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { tonnes } from '$lib/features/haul/haul';
  import {
    addedLine,
    bestFor,
    buildsLine,
    costLine,
    failedWords,
    NONE,
    sellsLine,
    SHOWN,
    type CouldHave,
  } from './body-could-have';
  import { economyColour, economyWords } from './economy-presentation';
  import { readWords } from './goods';

  let {
    bodyRef,
    name,
    facilities,
    could,
    siteName,
  }: {
    bodyRef: string;
    /** The body's short name. */
    name: string;
    facilities: readonly PlanFacilityV1[];
    could: CouldHave;
    siteName: (siteId: string) => string;
  } = $props();

  let answer = $state.raw<PlanBodyChoicesV1 | null>(null);
  let failed = $state('');
  let busy = $state(false);
  let added = $state('');
  let control: AbortController | null = null;
  let adding = false;

  const planKey = $derived(could.planKey);
  const goodNames = $derived(
    new Map(could.table?.goods.map((good) => [good.symbol, good.name])),
  );

  $effect(() => {
    // Another plan: the last answer is not for it, and what was said of the
    // last one added stays only while the plan is as that left it.
    void planKey;
    if (!adding) added = '';
    adding = false;
    answer = null;
    failed = '';
    busy = false;
    return () => control?.abort();
  });

  async function ask(): Promise<void> {
    control?.abort();
    const own = (control = new AbortController());
    answer = null;
    failed = '';
    added = '';
    busy = true;
    try {
      const found = await could.ask(bodyRef, own.signal);
      if (!own.signal.aborted) answer = found;
    } catch (cause) {
      if (!own.signal.aborted) failed = failedWords(cause);
    } finally {
      if (!own.signal.aborted) busy = false;
    }
  }

  function add(choice: PlanBodyChoiceV1): void {
    const label = addedLine(choice, name);
    adding = could.add(choice, label);
    if (adding)
      added = `${label}. Undo takes ${choice.builds.length === 1 ? 'it' : 'them'} out again.`;
  }

  const inWords = (goods: readonly string[]) =>
    goods.map((good) => goodNames.get(good) ?? good).join(', ');
</script>

{#snippet card(choice: PlanBodyChoiceV1)}
  <li data-body-choice={choice.best_for.join('+')}>
    <h4>
      {#each choice.best_for as economy (economy)}<span
          class="swatch"
          style:background={economyColour(economy)}
          aria-hidden="true"
        ></span>{/each}{bestFor(choice)}
      {#if choice.second_to}<small
          ><Term
            label={`second to ${economyWords(choice.second_to)}`}
            help="Another economy is stronger here. That is enough: a port sells what its two strongest economies make."
          /></small
        >{/if}
    </h4>
    <p class="builds">{buildsLine(choice, facilities)}</p>
    <p class="muted">
      {costLine(choice)}, about {tonnes(choice.tonnes)}
      {#if choice.builds.some((build) => build.on_predicted_slots)}<Term
          label="on a guessed slot"
          help="Nobody has counted the ground slots here. Plan guessed how many there are: check in the game first."
        />{/if}
    </p>
    {#if !choice.market}<p class="care">Its port may have no market yet.</p>
    {:else if choice.founds || choice.more.length}<details>
        <summary>{sellsLine(choice)}</summary>
        <p class="goods">
          {inWords(choice.founds ? choice.sells : choice.more)}
        </p>
      </details>
    {:else}<p class="muted">{sellsLine(choice)}</p>{/if}
    {#if choice.lost.length}<details data-body-lost>
        <summary class="care"
          >{choice.lost.length === 1 ? '1 port' : `${choice.lost.length} ports`} no
          longer sure of some goods</summary
        >
        <ul>
          {#each choice.lost as lost (lost.site_id)}<li>
              <strong>{siteName(lost.site_id)}:</strong>
              {inWords(lost.goods)}
            </li>{/each}
        </ul>
      </details>{/if}
    <Key
      onclick={() => add(choice)}
      aria-label={`Add to plan: ${buildsLine(choice, facilities)}`}
      >Add to plan</Key
    >
  </li>
{/snippet}

<div class="could" data-body-could-have>
  {#if !could.started}<p class="muted">
      Choose the system's first port, and Plan can say what this body could
      have.
    </p>
  {:else if !could.signedIn}<p class="muted">
      Sign in, and Plan can say what this body could have.
    </p>
  {:else if !answer}<Key disabled={busy} onclick={ask}
      >{busy ? 'Working it out…' : 'What could this body have?'}</Key
    >{/if}
  <div aria-live="polite">
    {#if failed}<p class="care">{failed}</p>
    {:else if added}<p class="done">{added}</p>
    {:else if answer?.why}<p class="muted">{NONE[answer.why]}</p>{/if}
  </div>
  {#if answer?.choices.length}
    <ol aria-label="What this body could have">
      {#each answer.choices.slice(0, SHOWN) as choice (choice)}
        {@render card(choice)}
      {/each}
    </ol>
    {#if answer.choices.length > SHOWN}<details class="rest">
        <summary>{answer.choices.length - SHOWN} more</summary>
        <ol start={SHOWN + 1} aria-label="More that this body could have">
          {#each answer.choices.slice(SHOWN) as choice (choice)}
            {@render card(choice)}
          {/each}
        </ol>
      </details>{/if}
    {#if !answer.complete}<p class="care">
        The time ran out before every economy was tried.
      </p>{/if}
    {#if could.table}<p class="muted">
        <Term
          of="two-strongest"
          label="How sure is this?"
          help={`The rest of your plan stays as it is. ${readWords(could.table.read)}`}
        />
      </p>{/if}
  {/if}
</div>

<style>
  .could,
  .could > div,
  ol,
  ol > li,
  .rest {
    display: grid;
    gap: 0.45rem;
  }
  .could > div:empty {
    display: none;
  }
  .could > :global(.kit-key) {
    width: 100%;
  }
  p,
  h4,
  ol {
    margin: 0;
  }
  ol {
    gap: 0.6rem;
    padding: 0;
    list-style: none;
  }
  .rest ol {
    margin-top: 0.5rem;
  }
  ol > li {
    gap: 0.3rem;
    padding: 0.6rem 0.7rem 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--row-face);
  }
  h4 {
    color: var(--heading);
    font-size: 0.85rem;
    font-weight: 700;
  }
  h4 small {
    font-weight: 400;
  }
  .swatch {
    display: inline-block;
    width: 0.65rem;
    height: 0.65rem;
    margin-right: 0.35rem;
    border-radius: 0.15rem;
  }
  .builds {
    font-weight: 650;
  }
  summary {
    cursor: pointer;
  }
  details ul,
  .goods {
    margin: 0.3rem 0 0;
    font-size: 0.8rem;
  }
  details ul {
    display: grid;
    gap: 0.25rem;
    padding-left: 1.1rem;
  }
  .muted {
    color: var(--text-muted);
  }
  .care {
    color: var(--warn);
  }
  .done {
    color: var(--ok);
  }
  li :global(.kit-key) {
    justify-self: start;
  }
</style>
