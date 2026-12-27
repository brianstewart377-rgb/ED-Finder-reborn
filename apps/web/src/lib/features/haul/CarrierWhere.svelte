<script lang="ts">
  // "Where it is", at the top of the Haul page's carrier panel: the system each
  // of the member's own carriers was last seen in, when, and how far that is
  // from the system being hauled to.
  import { setCarrierMine, type HaulCarriersAnswer } from '$lib/api/client';
  import { tick } from 'svelte';
  import CopyText from '$lib/components/CopyText.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { thisMinute } from '$lib/words/this-minute';
  import CarrierFuelLine from './CarrierFuelLine.svelte';
  import CarrierGone from './CarrierGone.svelte';
  import { siteSaid } from './site-said';
  import {
    carrierName,
    carrierSystem,
    jumpLine,
    seenWhen,
    wayTo,
  } from './carrier-where';

  let {
    answer,
    failed,
    haulingTo,
    onretry,
    onchanged,
    now = () => thisMinute().valueOf(),
  }: {
    /** What the site says, or null until it has. */
    answer: HaulCarriersAnswer | null;
    failed: boolean;
    /** The name of the system the page is on. */
    haulingTo: string | null;
    onretry: () => void;
    /** Called when a carrier no longer counts, or counts again. */
    onchanged: () => void;
    now?: () => number;
  } = $props();

  const read = $derived(answer ? now() : 0);

  // The carrier just said to be gone, to put it back. It leaves the list at
  // once, not only when the site has said the list again (`from` is the list
  // it was in).
  let gone = $state.raw<{
    id: string;
    name: string;
    from: HaulCarriersAnswer | null;
  } | null>(null);
  let problem = $state<string | null>(null);
  let back = $state<HTMLButtonElement | null>(null);
  const listed = $derived(
    (answer?.carriers ?? []).filter(
      ({ carrier_id }) => gone?.from !== answer || gone?.id !== carrier_id,
    ),
  );

  async function noLonger(id: string, name: string): Promise<void> {
    gone = { id, name, from: answer };
    problem = null;
    onchanged();
    // What was pressed is not there any more: the way back has the focus.
    await tick();
    back?.focus();
  }

  async function putBack(id: string): Promise<void> {
    problem = null;
    try {
      await setCarrierMine(id, true);
      gone = null;
      onchanged();
    } catch (cause) {
      problem = siteSaid(cause);
    }
  }
</script>

<section data-testid="haul-carrier-where">
  <h3>Where it is</h3>
  {#if gone}
    {@const { id, name } = gone}
    <p role="status" class="gone" data-testid="haul-carrier-gone">
      {name} no longer counts.
      <button
        type="button"
        class="quiet-button"
        bind:this={back}
        onclick={() => void putBack(id)}>Put it back</button
      >
    </p>
    {#if problem}<p role="alert">{problem}</p>{/if}
  {/if}
  {#if failed}
    <p role="alert">
      That could not be read just now.
      <button type="button" class="quiet-button" onclick={onretry}
        >Try again</button
      >
    </p>
  {:else if !answer}
    <p role="status">Looking…</p>
  {:else if !answer.ready}
    <p>Not ready on this site yet.</p>
  {:else if listed.length === 0}
    {#if !gone}
      <p>
        No carrier known yet. Open Carrier Management in the game with EDMC
        running.
      </p>
    {/if}
  {:else}
    <ul>
      {#each listed as carrier (carrier.carrier_id)}
        {@const system = carrierSystem(carrier)}
        {@const jump = jumpLine(carrier, read)}
        {@const way = haulingTo ? wayTo(carrier.distance_ly, haulingTo) : null}
        <li>
          <span class="whose">{carrierName(carrier)}</span>
          {#if system}
            <p class="system">
              <strong>{system}</strong><CopyText text={system} />
              <small>{seenWhen(carrier, read)}</small>
            </p>
            {#if way}<CarrierFuelLine
                {carrier}
                {way}
                to={haulingTo}
                now={read}
              />{/if}
          {:else}
            <p>Not seen yet. Dock at it with EDMC running.</p>
          {/if}
          {#if jump}<p class="jump">{jump}</p>{/if}
          <CarrierGone
            carrierId={carrier.carrier_id}
            name={carrierName(carrier)}
            ongone={() =>
              void noLonger(carrier.carrier_id, carrierName(carrier))}
          />
        </li>
      {/each}
    </ul>
    <p class="how">
      <Term
        label="How ED-Finder knows"
        help="From your last docking at it. To see its jumps too, tick “Tell ED-Finder where my fleet carrier is” in the plugin’s settings. Only you see this."
      />
    </p>
  {/if}
</section>

<style>
  ul {
    display: grid;
    gap: 0.9rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  p {
    margin: 0;
    line-height: 1.5;
  }
  .whose {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .system {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.35rem;
  }
  .system strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.5rem;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }
  .system small {
    margin-left: 0.25rem;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .jump {
    color: var(--warn);
  }
  .gone {
    margin-bottom: 0.6rem;
  }
  .how {
    margin-top: 0.6rem;
    font-size: 0.85rem;
  }
</style>
