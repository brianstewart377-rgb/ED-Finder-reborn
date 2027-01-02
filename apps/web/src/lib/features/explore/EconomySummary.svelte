<script lang="ts">
  import type {
    EconomyCardBody,
    EconomyFindContext,
    EconomySystem,
  } from '$lib/api/client';
  import Badge from '$lib/components/kit/Badge.svelte';
  import { economyColour } from '$lib/features/plan/economy-presentation';
  import {
    BODY_KIND_WORDS,
    bodyKindWords,
    economiesLabel,
    economyLabel,
    summaryPlaces,
    upToWords,
  } from './economy-words';
  import { marketAt, otherBody, portStart } from './port-from-day-one';
  import PortStartLine from './PortStartLine.svelte';
  import { needsCare } from './result-figures';
  import Term from './Term.svelte';

  // Why a result is good, in brief: each economy in its colour and how far it
  // can be built up ("up to"), the body to build at and what that is, and then
  // what a port there is from day one. The numbers behind it are in "Why here?".
  let {
    system,
    context,
    explain = false,
  }: {
    system: EconomySystem;
    context: EconomyFindContext;
    /** On the first card of a page its marks say what they mean. */
    explain?: boolean;
  } = $props();

  // The spaces are part of the words, so that the line reads the same as
  // text (to a screen reader, say) as it looks.
  const BETWEEN = ' · ';
  const OR = ' or ';
  const UP_TO = ' up to ';
  const AT = ' at ';
  const SPACE = ' ';
  const COMMA = ', ';
  const NOT_BOTH = ': not both';
  const card = $derived(system.card);
  const places = $derived(summaryPlaces(card?.picks ?? []));
  // Of two economies at one body, each with all its ground slots.
  const either = $derived(
    context.economies.length === 0 &&
      places.length === 1 &&
      places[0].items.flatMap(({ economies }) => economies).length > 1,
  );
  const start = $derived(
    context.economies.length && card?.picks.length === 1
      ? { ...portStart(card.picks[0]), clean: false }
      : null,
  );

  // What else is on sale there, as a mark: the economies and their numbers are in
  // the line below.
  const market = $derived(start && card ? marketAt(card.picks[0]) : null);
  const MARKS = {
    clean: { tone: 'good', short: null },
    two: { tone: 'quiet', short: null },
    mixed: { tone: 'plain', short: 'Mixed' },
  } as const;

  /** "icy body", "high metal content world". */
  const kindOf = (body: EconomyCardBody): string =>
    BODY_KIND_WORDS[body.kind] ?? bodyKindWords(body);
  /** "HD 52057 16 i" of the system HD 52057: the eye needs only "16 i". */
  function nameParts(body: string): [system: string, own: string] {
    const start = `${system.name ?? ''} `;
    return system.name && body.startsWith(start)
      ? [start, body.slice(start.length)]
      : ['', body];
  }
</script>

<p class="economy-summary" data-economy-summary>
  {#if !card}
    <span class="quiet">Its details could not be worked out.</span>
  {:else if places.length === 0}
    <span class="quiet"
      >{card.room.bodies_known === 0
        ? 'None of its bodies are known yet.'
        : context.economies.length
          ? `No body here suits ${economiesLabel(context.economies)}.`
          : 'No body here gives a port an economy.'}</span
    >
  {:else}
    {#each places as place, placeIndex (placeIndex)}
      {@const [of, own] = nameParts(place.body.name)}
      {#if placeIndex > 0}<span class="quiet">{BETWEEN}</span>{/if}
      {#each place.items as item, itemIndex (itemIndex)}
        {#if itemIndex > 0}<span class="quiet">{BETWEEN}</span>{/if}
        {#each item.economies as economy, index (economy)}
          {#if index > 0}<span class="quiet">{OR}</span>{/if}
          <span class="economy" style:color={economyColour(economy)}
            >{economyLabel(economy)}</span
          >
        {/each}
        <span class="quiet">{UP_TO}</span><strong>{upToWords(item.upTo)}</strong
        >
      {/each}
      <span class="quiet">{AT}</span><span class="body"
        >{#if of}<span class="sr-only">{of}</span>{/if}{#if of}<span
            class="own"
            class:star={/^[A-Z]+$/u.test(own)}>{own}</span
          >{:else}{own}{/if}</span
      >{#if context.economies.length}{COMMA}<span class="quiet"
          >{kindOf(place.body)}</span
        >{/if}
    {/each}
  {/if}{#if either}<span class="quiet">{NOT_BOTH}</span>{/if}
  {#if market}{SPACE}<Badge tone={MARKS[market.kind].tone}
      ><span data-market={market.kind}
        >{#if explain}<Term
            label={MARKS[market.kind].short ?? market.words}
            help={market.help}
          />{:else}{MARKS[market.kind].short ?? market.words}{/if}</span
      ></Badge
    >{/if}
  {#if needsCare(system)}{SPACE}<Badge
      >{#if explain}<Term of="take-care" label="take care" />{:else}take care{/if}</Badge
    >{/if}
</p>
{#if start && card}<PortStartLine
    {start}
    {explain}
    other={otherBody(card.picks[0], system.name ?? null, context.order)}
  />{/if}

<style>
  .economy-summary {
    margin: 0;
    font-size: 0.9em;
    line-height: 1.55;
  }
  .economy,
  strong,
  .body {
    font-weight: 700;
  }
  /* The name of a body in its system can be a bare number, and a star's is
     letters alone. It stays whole at the end of a line. */
  .own {
    white-space: nowrap;
  }
  .own::before {
    content: 'body ';
    font-weight: 400;
  }
  .own.star::before {
    content: 'star ';
  }
  .quiet {
    color: var(--text-muted);
  }
</style>
