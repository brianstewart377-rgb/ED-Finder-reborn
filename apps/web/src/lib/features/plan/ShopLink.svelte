<script lang="ts">
  // From a planned build to Haul, opened on it with where to buy its goods, less
  // what is on the member's carrier, before it is started in the game.
  import { resolve } from '$app/paths';
  import { ShoppingCart } from '@lucide/svelte';
  import Key from '$lib/components/kit/Key.svelte';

  let {
    system,
    step,
    label = 'Shop for this',
    about,
  }: {
    /** The system's number. */
    system: string;
    /** The step's id in the plan, or "all" for every planned one here. */
    step: string;
    label?: string;
    /** What it is for, where the page has more than one of these. */
    about?: string;
  } = $props();

  const href = $derived(
    `${resolve('/build/haul')}?${new URLSearchParams({
      system,
      buy: step === 'all' ? 'planned' : `plan:${step}`,
    })}`,
  );
</script>

<Key
  {href}
  title="Opens Haul on it, with where to buy its goods"
  aria-label={about ? `${label}: ${about}` : undefined}
  data-testid={`plan-shop-${step}`}
>
  {#snippet icon()}<ShoppingCart size={16} aria-hidden="true" />{/snippet}
  {label}
</Key>
