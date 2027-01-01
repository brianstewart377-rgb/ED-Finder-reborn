<script lang="ts">
  // "I want it to sell": on a port's card, the smallest changes that have it
  // sell one good. Plan's engine finds and checks them; one press adds the
  // builds to the end of the plan, and Undo takes them out again.
  import { untrack } from 'svelte';
  import type {
    PlanFacilityV1,
    PlanPortGoodsV1,
    PlanSellV1,
    PlanSellWayV1,
  } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import Select from '$lib/components/kit/Select.svelte';
  import { tonnes } from '$lib/features/haul/haul';
  import Term from '$lib/features/explore/Term.svelte';
  import { listed, readWords, type GoodsTable } from './goods';
  import {
    addedWords,
    buildsWords,
    cannotWords,
    noWayWords,
    changes,
    movesWords,
    pointsWords,
    reasonWords,
    whereWords,
    type WantToSell,
  } from './sell-ways';

  let {
    siteId,
    port,
    ports,
    table,
    facilities,
    want,
    bodyName,
    portName,
    atStar = false,
  }: {
    siteId: string;
    port: PlanPortGoodsV1;
    /** What every port of the plan sells now, this one too. */
    ports: readonly PlanPortGoodsV1[];
    table: GoodsTable;
    facilities: readonly PlanFacilityV1[];
    want: WantToSell;
    bodyName: (ref: string) => string;
    portName: (siteId: string) => string;
    /** The port is a base in a star's belt: its own builds go at the star. */
    atStar?: boolean;
  } = $props();

  let good = $state('');
  let answer = $state.raw<PlanSellV1 | null>(null);
  let failed = $state(false);
  let busy = $state(false);
  let added = $state('');
  let control: AbortController | null = null;

  const planKey = $derived(want.planKey);
  const wanted = $derived(table.goods.find((item) => item.symbol === good));
  const options = $derived([
    { value: '', text: 'Choose a good' },
    ...table.goods
      .filter((item) => !port.sells.includes(item.symbol))
      .map((item) => ({ value: item.symbol, text: item.name })),
  ]);

  $effect(() => {
    // Another good, or another plan: the last answer is not for it.
    const [asked] = [good, planKey];
    answer = null;
    failed = false;
    control?.abort();
    if (!asked) {
      busy = false;
      return;
    }
    const own = (control = new AbortController());
    busy = true;
    untrack(() => want)
      .ask(siteId, asked, own.signal)
      .then((found) => {
        if (!own.signal.aborted) answer = found;
      })
      .catch(() => {
        if (!own.signal.aborted) failed = true;
      })
      .finally(() => {
        if (!own.signal.aborted) busy = false;
      });
    return () => own.abort();
  });

  function add(way: PlanSellWayV1): void {
    if (!wanted) return;
    const label = addedWords(way, wanted.name);
    if (!want.add(way, label)) return;
    good = '';
    added = `${label}. Undo takes them out again.`;
  }
</script>

<div class="want" data-port-want>
  <Select
    label="I want it to sell"
    {options}
    bind:value={good}
    onchange={() => (added = '')}
  />
  <div aria-live="polite">
    {#if busy}<p class="muted">Working it out…</p>
    {:else if failed}<p class="care">
        That could not be worked out just now. Choose the good again in a
        moment.
      </p>
    {:else if added}<p class="done">{added}</p>
    {:else if answer && wanted}
      {#if answer.already}<p>
          {wanted.only_under.length
            ? `It has what it needs. Only a port under ${listed(wanted.only_under, 'or')} sells it.`
            : 'It has all a port can have for that. Not every such port sells it.'}
        </p>{/if}
      {#if answer.sold_at.length}<p class="muted">
          Already sold at {listed(
            answer.sold_at.slice(0, 2).map(portName),
          )}{answer.sold_at.length > 2
            ? `, and ${answer.sold_at.length - 2} more`
            : ''}.
        </p>{/if}
      {#if !answer.ways.length && answer.cannot_elsewhere}<p>
          <strong>{noWayWords(answer)}</strong>
        </p>{/if}
    {/if}
  </div>
  {#if answer && wanted && !busy}
    {#if answer.ways.length}
      <ol aria-label={`Ways to sell ${wanted.name}`}>
        {#each answer.ways as way, at (at)}
          {@const points = pointsWords(way)}
          {@const what = changes(
            way,
            siteId,
            wanted.symbol,
            table,
            ports,
            portName,
          )}
          <li data-sell-way={way.where}>
            <h4>{whereWords(way.where, atStar)}</h4>
            <p class="builds">
              {buildsWords(way, facilities, bodyName, atStar)}
            </p>
            <p class="muted">
              About {tonnes(way.tonnes)}{points ? `, ${points}` : ''}
              {#if way.builds.some((build) => build.slot_kind === 'surface' && want.isGuess(build.body_ref))}<Term
                  label="on a guessed slot"
                  help="Nobody has counted the ground slots there. Plan guessed how many there are: check in the game first."
                />{/if}
            </p>
            {#if way.word === 'perhaps' && way.chance !== null}<p class="care">
                Then {way.chance} in 100: no port is sure to have it.
              </p>{/if}
            <p>{movesWords(way)}</p>
            {#if what.more}<p class="muted">
                {what.more} more {what.more === 1 ? 'good comes' : 'goods come'} with
                it.
              </p>{/if}
            {#if what.lost.length}<p class="care">
                No longer sure here: {listed(what.lost)}.
              </p>{/if}
            {#if what.gone.length}<p class="care" data-sell-gone>
                No port in the plan would be sure to sell {listed(
                  what.gone,
                  'or',
                )} any more.
              </p>{/if}
            {#if what.others.length}<details>
                <summary
                  >{what.others.length} other {what.others.length === 1
                    ? 'port changes'
                    : 'ports change'}</summary
                >
                <ul>
                  {#each what.others as other (other.port)}<li>
                      <strong>{other.port}:</strong>
                      {other.words}
                    </li>{/each}
                </ul>
              </details>{/if}
            {#each reasonWords(way) as reason (reason)}<p class="care">
                {reason}
              </p>{/each}
            <Key
              onclick={() => add(way)}
              aria-label={`Add to plan: ${buildsWords(way, facilities, bodyName, atStar)}`}
              >Add to plan</Key
            >
          </li>
        {/each}
      </ol>
    {/if}
    {#each cannotWords(answer, atStar) as line (line)}<p class="muted">
        {line}
      </p>{/each}
    <p class="muted">
      <Term
        of="two-strongest"
        label="How sure is this?"
        help={readWords(table.read)}
      />
    </p>
  {/if}
</div>

<style>
  .want,
  ol,
  ol > li,
  .want > div {
    display: grid;
    gap: 0.45rem;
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
  ol > li {
    gap: 0.3rem;
    padding: 0.6rem 0.7rem 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--row-face);
  }
  h4 {
    color: var(--heading);
    font-size: 0.75rem;
    font-weight: 650;
  }
  .builds {
    font-size: 0.95rem;
    font-weight: 700;
  }
  summary {
    cursor: pointer;
  }
  details ul {
    display: grid;
    gap: 0.25rem;
    margin: 0.3rem 0 0;
    padding-left: 1.1rem;
    font-size: 0.8rem;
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
