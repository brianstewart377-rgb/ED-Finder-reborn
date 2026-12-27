<script lang="ts">
  // From a build that is being built to Haul, opened on it: what it still
  // needs, less what is on the member's carriers.
  import { resolve } from '$app/paths';
  import { Package } from '@lucide/svelte';
  import Key from '$lib/components/kit/Key.svelte';

  let {
    system,
    market,
    label = 'Its goods in Haul',
    about,
  }: {
    /** The system's number. */
    system: string;
    /** The site's market number. */
    market: number;
    label?: string;
    /** Which build, where the page has more than one of these. */
    about?: string;
  } = $props();

  const href = $derived(
    `${resolve('/build/haul')}?${new URLSearchParams({ system, build: String(market) })}`,
  );
</script>

<Key
  {href}
  aria-label={about ? `${label}: ${about}` : undefined}
  data-testid={`plan-haul-${market}`}
>
  {#snippet icon()}<Package size={16} aria-hidden="true" />{/snippet}
  {label}
</Key>
