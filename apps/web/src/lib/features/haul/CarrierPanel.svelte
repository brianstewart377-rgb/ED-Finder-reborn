<script lang="ts">
  // What is in the page's "Your carrier" panel: where it is, and the three ways
  // to tell Haul what is on it. Each is a job done once or now and then, so they are
  // kept off the page, whose Carrier button says how things stand.
  import type {
    HaulCarriersAnswer,
    HaulGood,
    HaulMyCarrier,
  } from '$lib/api/client';
  import type { Counted } from './carrier-link';
  import type { CarrierLinkAsking } from './carrier-link-asking.svelte';
  import CarrierLinkBox from './CarrierLinkBox.svelte';
  import CarrierStockBox from './CarrierStockBox.svelte';
  import CarrierWhere from './CarrierWhere.svelte';

  let {
    goods,
    mine = [],
    seen,
    links = undefined,
    search = undefined,
    carriers,
    carriersFailed,
    haulingTo,
    oncarriers,
    counted = null,
    onreturned,
    onsaved,
  }: {
    /** The goods in the page's table, to type a figure for. */
    goods: readonly HaulGood[];
    /** The carriers the member has now, to type for one of them. */
    mine?: readonly HaulMyCarrier[];
    /** Whether the game has told Haul that the member has a carrier: the site
     * takes no typed figures before that. */
    seen: boolean;
    /** The page's asking about the links to Frontier. */
    links?: CarrierLinkAsking;
    /** The query the page was opened with: how a sign-in at Frontier went. */
    search?: string;
    /** Where the member's carriers are, or null until the site has said. */
    carriers: HaulCarriersAnswer | null;
    carriersFailed: boolean;
    /** The name of the system the page is on. */
    haulingTo: string | null;
    /** Ask where they are again. */
    oncarriers: () => void;
    /** What Haul counts on the carriers now. */
    counted?: Counted | null;
    onreturned?: () => void;
    onsaved: () => void | Promise<void>;
  } = $props();
</script>

<div class="carrier-ways">
  <CarrierWhere
    answer={carriers}
    failed={carriersFailed}
    {haulingTo}
    onretry={oncarriers}
    onchanged={() => {
      oncarriers();
      void onsaved();
    }}
  />
  <p class="ways">Tell Haul what is on it in any one of these ways:</p>
  <CarrierLinkBox asking={links} {search} {counted} {onreturned} />
  <section data-testid="haul-carrier-edmc">
    <h3>From EDMC</h3>
    <ol>
      <li>
        In EDMC's Settings, open the Configuration tab and switch on "Enable
        Fleet Carrier CAPI Queries".
      </li>
      <li>Open Carrier Management in the game.</li>
    </ol>
  </section>
  <section>
    <h3>Type it yourself</h3>
    {#if !seen}
      <p class="state-copy" data-testid="haul-carrier-unseen">
        First open Carrier Management in the game with EDMC running. Then you
        can type your figures here.
      </p>
    {:else if goods.length === 0}
      <p class="state-copy">Nothing more is needed, so there is no need to.</p>
    {:else}
      <CarrierStockBox {goods} carriers={mine} {onsaved} />
    {/if}
  </section>
</div>

<style>
  .carrier-ways {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.75rem;
  }
  .ways {
    margin-top: 0.4rem;
    color: var(--text-muted);
  }
  /* Where it is, and the three ways, each on a plate of its own. */
  .carrier-ways > :global(section) {
    padding: 0.85rem 1rem 1rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--row-face);
  }
  .carrier-ways :global(h3) {
    margin: 0 0 0.5rem;
    color: var(--heading);
    font-size: 1.15rem;
  }
  ol {
    display: grid;
    gap: 0.3rem;
    margin: 0;
    padding-left: 1.4rem;
    list-style: decimal;
    line-height: 1.5;
  }
  p {
    margin: 0;
  }
</style>
