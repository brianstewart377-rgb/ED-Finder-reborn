<script lang="ts">
  // What is on the member's own carrier, typed ("Haul — design", step 7). The
  // journal gives each transfer but never what was aboard before, so the
  // member types what the carrier's cargo screen shows, and Haul adds the
  // later transfers to it.
  import { ApiError } from '@ed-finder/api-client/core';
  import { putCarrierStock, type HaulGood } from '$lib/api/client';
  import { CARRIER_CAPACITY_T, tonnes, typedFigures } from './haul';

  let {
    goods,
    onsaved,
  }: {
    /** The goods in the page's table, with the carrier's figure for each. */
    goods: readonly HaulGood[];
    /** Called once the figures are kept, so the page asks again. */
    onsaved: () => void | Promise<void>;
  } = $props();

  // What has been typed, by good; a good left alone is not in it.
  let typed = $state<Record<string, string>>({});
  let saving = $state(false);
  let problem = $state<string | null>(null);
  let done = $state<string | null>(null);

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

  async function save(): Promise<void> {
    done = null;
    const { figures, unreadable } = typedFigures(goods, typed);
    if (unreadable.length > 0) {
      problem = `Type a whole number of tonnes from 0 to ${tonnes(CARRIER_CAPACITY_T)} for: ${unreadable.join(', ')}.`;
      return;
    }
    if (figures.length === 0) {
      problem = 'Nothing has been changed.';
      return;
    }
    saving = true;
    problem = null;
    try {
      const kept = await putCarrierStock(figures);
      typed = {};
      await onsaved();
      done = `Kept ${kept.saved} ${kept.saved === 1 ? 'figure' : 'figures'}.`;
    } catch (cause) {
      problem = explain(cause);
    } finally {
      saving = false;
    }
  }
</script>

<div class="haul-carrier-type" data-testid="haul-carrier-type">
  <p class="state-copy">
    Copy the tonnes from your carrier's cargo screen. Leave a box empty if you
    have not looked.
  </p>
  <form
    onsubmit={(event) => {
      event.preventDefault();
      void save();
    }}
  >
    <ul class="haul-carrier-goods">
      {#each goods as good (good.symbol)}
        <li>
          <label>
            <span>{good.name ?? good.symbol}</span>
            <input
              type="text"
              inputmode="numeric"
              autocomplete="off"
              data-testid={`haul-carrier-type-${good.symbol}`}
              placeholder={tonnes(good.carrier ?? 0)}
              bind:value={typed[good.symbol]}
            />
          </label>
        </li>
      {/each}
    </ul>
    <button type="submit" class="secondary-button" disabled={saving}>
      {saving ? 'Saving…' : 'Save carrier figures'}
    </button>
  </form>
  {#if problem}<p role="alert" data-testid="haul-carrier-type-problem">
      {problem}
    </p>{/if}
  {#if done}<p role="status" data-testid="haul-carrier-type-done">
      {done}
    </p>{/if}
</div>

<style>
  .haul-carrier-type p {
    margin: 0 0 0.75rem;
  }
  .haul-carrier-goods {
    list-style: none;
    padding: 0;
    margin: 0 0 0.75rem;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(13rem, 100%), 1fr));
    gap: 0.4rem 1rem;
  }
  .haul-carrier-goods label {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.5rem;
  }
  .haul-carrier-goods input {
    width: 6rem;
    min-height: 2rem;
    padding-inline: 0.5rem;
    text-align: right;
  }
</style>
