<script lang="ts">
  import type { EconomyFindContext, EconomySystem } from '$lib/api/client';
  import { economyColour } from '$lib/features/plan/economy-presentation';
  import {
    amount,
    economiesLabel,
    economyLabel,
    roomBrief,
    summaryPlaces,
  } from './economy-words';

  // A result's line, in brief: each economy in its colour and how far it can
  // be built up ("up to"), then the body to build at. The numbers behind it
  // are in the result's details. Only text: it sits inside the line's button.
  let {
    system,
    context,
  }: { system: EconomySystem; context: EconomyFindContext } = $props();

  // The spaces are part of the words, so that the line reads the same as
  // text (to a screen reader, say) as it looks.
  const BETWEEN = ' · ';
  const OR = ' or ';
  const UP_TO = ' up to ';
  const AT = ' at ';
  const SPACE = ' ';
  const card = $derived(system.card);
  const places = $derived(summaryPlaces(card?.picks ?? []));
  const takeCare = $derived(
    (card?.picks ?? []).some((pick) => pick.warnings.length > 0) ||
      card?.in_step === false,
  );
  // For an economy or a pair asked for: a port there with no other economy.
  const pure = $derived(
    context.economies.length > 0 &&
      card?.picks.length === 1 &&
      card.picks[0].also_at_that_port.length === 0,
  );
</script>

<span class="economy-summary" data-economy-summary>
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
      {#if placeIndex > 0}<span class="quiet">{BETWEEN}</span>{/if}
      {#each place.items as item, itemIndex (itemIndex)}
        {#if itemIndex > 0}<span class="quiet">{BETWEEN}</span>{/if}
        {#each item.economies as economy, index (economy)}
          {#if index > 0}<span class="quiet">{OR}</span>{/if}
          <span class="economy" style:color={economyColour(economy)}
            >{economyLabel(economy)}</span
          >
        {/each}
        <span class="quiet">{UP_TO}</span><strong class="up-to"
          >{amount(item.upTo)}</strong
        >
      {/each}
      <span class="quiet">{AT}</span><span class="body">{place.body.name}</span>
    {/each}
  {/if}
  {#if card && card.room.bodies_known > 0}<span class="quiet">{BETWEEN}</span
    ><span class="room">{roomBrief(card.room)}</span>{/if}
  {#if pure}{SPACE}<span class="badge pure"
      >{card!.picks[0].numbers.length > 1 ? 'pure pair' : 'pure'}</span
    >{/if}
  {#if takeCare}{SPACE}<span class="badge take-care">take care</span>{/if}
</span>

<style>
  .economy-summary {
    display: inline;
    line-height: 1.5;
  }
  .economy {
    font-weight: 600;
  }
  .up-to {
    color: var(--text);
    font-weight: 700;
  }
  .body {
    color: var(--text);
  }
  .quiet,
  .room {
    color: var(--text-muted);
  }
  .room {
    white-space: nowrap;
  }
  .badge {
    display: inline-block;
    margin-left: 0.15rem;
    padding: 0 0.4rem;
    border: 1px solid currentColor;
    border-radius: var(--radius-pill);
    font-size: 0.72rem;
    line-height: 1.35;
    white-space: nowrap;
  }
  .pure {
    color: var(--ok);
  }
  .take-care {
    color: var(--warn);
  }
</style>
