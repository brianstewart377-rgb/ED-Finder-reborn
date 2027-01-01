<script lang="ts">
  // The commander the page goes by has no known system: said plainly, with whose it
  // is that is missing and what to do about it (`whyNoPlace` in last-seen.ts). The
  // one text for it, on every page that measures from where they are. Nothing where
  // there is a place.
  import Term from '$lib/features/explore/Term.svelte';
  import { whyNoPlace } from './last-seen';
  import type { LastSeen } from './last-seen.svelte';

  let { where }: { where: LastSeen } = $props();

  const words = $derived(
    where.noPlace ? whyNoPlace(where.noPlace, where.now) : null,
  );
</script>

{#if words}
  <p class="place-not-known" data-testid="place-not-known">
    <span role="status">{words.what}</span>
    <Term label="What to do" help={words.todo} />
  </p>
{/if}

<style>
  .place-not-known {
    margin: 0.4rem 0 0;
    font-size: 0.85rem;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
</style>
