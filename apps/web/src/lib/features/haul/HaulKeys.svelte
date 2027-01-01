<script lang="ts">
  // The three keys at the page's top: the carrier, Fill a carrier and Where to
  // buy. Each opens its side panel (HaulPanels.svelte).
  import {
    CircleAlert,
    Container,
    PackageCheck,
    ShoppingCart,
  } from '@lucide/svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import { isOpen, isShopping } from '$lib/features/route/at-it';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import { buildTitle } from './haul';
  import type { HaulCarriers } from './haul-carriers.svelte';
  import type { HaulLooking } from './haul-looking.svelte';
  import type { HaulPanel } from './haul-panel';

  let {
    at,
    carriers,
    panel = $bindable(),
    onwhere,
  }: {
    at: HaulLooking;
    carriers: HaulCarriers;
    /** The panel that is open. */
    panel: HaulPanel | null;
    /** Where to buy, of what is being looked at. */
    onwhere: () => void;
  } = $props();

  const { chosenBuild, allPlanned, active, somethingToBuy, carrierFirst } =
    $derived(at);
  const whereTitle = $derived(
    chosenBuild
      ? buildTitle(chosenBuild)
      : allPlanned.length > 0
        ? `what is planned in ${active?.name}`
        : 'the ticked builds',
  );
  // While they fly from shop to shop the stops are what the page is about.
  const route = createMyRoute();
  // Who flies is asked only where there are some.
  const lastSeen = createLastSeen(() =>
    route.routes.some((one) => one.kind === 'buying' && isOpen(one)),
  );
  const shopping = $derived(isShopping(route, lastSeen.chosen, lastSeen.each));
  // The one orange key is the step the top names: where it says that one load
  // of a carrier finishes the build, that is Fill a carrier, and otherwise
  // Where to buy.
  const fillFirst = $derived(carrierFirst !== null && !shopping);
</script>

<div class="haul-bar">
  <Key
    class={carriers.state.needsYou ? 'haul-carrier-needs-you' : undefined}
    aria-expanded={panel === 'carrier'}
    title={carriers.state.each}
    onclick={() => (panel = 'carrier')}
    data-testid="haul-carrier-open"
  >
    {#snippet icon()}<Container size={17} aria-hidden="true" />{/snippet}
    Carrier: {carriers.state.text}{#if carriers.state.late}<span
        class="haul-carrier-late"
        data-testid="haul-carrier-late"
        ><CircleAlert size={15} aria-hidden="true" /><span class="sr-only"
          >{carriers.state.late}</span
        ></span
      >{/if}
  </Key>
  <Key
    kind={fillFirst ? 'main' : 'quiet'}
    aria-expanded={panel === 'fit'}
    title="Which whole sites one load of a carrier could finish"
    onclick={() => (panel = 'fit')}
    data-testid="haul-fit-open"
  >
    {#snippet icon()}<PackageCheck size={17} aria-hidden="true" />{/snippet}
    Fill a carrier
  </Key>
  <Key
    kind={somethingToBuy && !shopping && !fillFirst ? 'main' : 'quiet'}
    aria-expanded={panel === 'where'}
    aria-label={`Where to buy for ${whereTitle}`}
    title={somethingToBuy
      ? `Where to buy what ${chosenBuild ? 'this build' : 'the ticked builds'} still need${chosenBuild ? 's' : ''}`
      : 'Nothing is left to buy'}
    disabled={!somethingToBuy}
    onclick={onwhere}
    data-testid="haul-where-open"
  >
    {#snippet icon()}<ShoppingCart size={19} aria-hidden="true" />{/snippet}
    Where to buy
  </Key>
</div>

<style>
  .haul-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .haul-bar :global(.kit-key svg) {
    flex: none;
  }
  /* More than the edge: it says "needs you" too. */
  .haul-bar :global(.haul-carrier-needs-you) {
    border-color: var(--warn);
    color: var(--warn);
  }
  .haul-carrier-late {
    display: inline-flex;
    margin-left: 0.4rem;
    color: var(--warn);
    vertical-align: -0.15em;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  @media (max-width: 40rem) {
    .haul-bar {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      width: 100%;
    }
    .haul-bar :global(.kit-key:not(.main)) {
      padding: 0.3rem 0.6rem;
      font-size: 0.78rem;
      white-space: normal;
    }
    .haul-bar :global(.kit-key.main) {
      grid-row: 1;
      grid-column: 1 / -1;
    }
  }
</style>
