<script lang="ts">
  // What is on one of the member's own carriers, typed (Haul's design, step 7). The
  // journal gives each transfer but never what was aboard before, so the
  // member types what the carrier's cargo screen shows, and Haul adds the
  // later transfers to it.
  import {
    putCarrierStock,
    type HaulGood,
    type HaulMyCarrier,
  } from '$lib/api/client';
  import { carrierName } from './carrier-where';
  import { CARRIER_CAPACITY_T, tonnes, typedFigures } from './haul';
  import { siteSaid } from './site-said';

  let {
    goods,
    carriers = [],
    onsaved,
  }: {
    /** The goods in the page's table, with the carriers' figure for each. */
    goods: readonly HaulGood[];
    /** The member's own carriers: with two or more, the figures are typed for
     * the one that is chosen. */
    carriers?: readonly HaulMyCarrier[];
    /** Called once the figures are kept, so the page asks again. */
    onsaved: () => void | Promise<void>;
  } = $props();

  let picked = $state<string | null>(null);
  const carrier = $derived(
    carriers.find((one) => one.carrier_id === picked) ?? carriers[0] ?? null,
  );
  const several = $derived(carriers.length > 1);
  // The goods with what this one carrier holds of each, not all of them.
  const aboard = $derived(
    several && carrier
      ? goods.map((good) => ({
          ...good,
          carrier: good.by_carrier?.[carrier.carrier_id] ?? null,
        }))
      : goods,
  );
  // What has been typed, by good; a good left alone is not in it. It was read
  // off one carrier's screen, so choosing another one empties the boxes.
  let typed = $state<Record<string, string>>({});
  let saving = $state(false);
  let problem = $state<string | null>(null);
  let done = $state<string | null>(null);

  async function save(): Promise<void> {
    done = null;
    const whose = several ? carrier?.callsign : null;
    const { figures, unreadable } = typedFigures(aboard, typed);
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
      const kept = await (carrier
        ? putCarrierStock(figures, carrier.carrier_id)
        : putCarrierStock(figures));
      typed = {};
      await onsaved();
      done = `Kept ${kept.saved} ${kept.saved === 1 ? 'figure' : 'figures'}${whose ? ` for ${whose}` : ''}.`;
    } catch (cause) {
      problem = siteSaid(cause);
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
    {#if several && carrier}
      <label class="which">
        <span>Which carrier</span>
        <select
          value={carrier.carrier_id}
          onchange={(event) => {
            picked = event.currentTarget.value;
            typed = {};
            problem = done = null;
          }}
          data-testid="haul-carrier-type-which"
        >
          {#each carriers as one (one.carrier_id)}
            <option value={one.carrier_id}>{carrierName(one)}</option>
          {/each}
        </select>
      </label>
    {/if}
    <ul class="haul-carrier-goods">
      {#each aboard as good (good.symbol)}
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
      {saving
        ? 'Saving…'
        : several && carrier
          ? `Save for ${carrier.callsign}`
          : 'Save carrier figures'}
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
  .which {
    display: grid;
    gap: 0.3rem;
    margin-bottom: 0.75rem;
  }
  .which select {
    width: 100%;
    min-height: 2.6rem;
    padding: 0 0.7rem;
  }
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
