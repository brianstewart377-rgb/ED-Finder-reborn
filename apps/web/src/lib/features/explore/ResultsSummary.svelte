<script lang="ts">
  // How many of Find's results are shown, and of how many: the summary
  // above the list. Taken from FinderResultRanking, the colony types' Find's
  // card, when that Find was retired (ratings rebuild, step 8).
  import { figure } from '$lib/words/figures';
  import type { FinderPageEnvelope } from '$lib/api/client';

  let {
    page,
    counting = false,
    short = false,
  }: {
    page: FinderPageEnvelope;
    /** The page's matches were not counted, and the count is on its way. */
    counting?: boolean;
    /** In a few words, for a phone: "10 of 1,000+". */
    short?: boolean;
  } = $props();
  // The API answered this page before its matches were counted: its total
  // is only how many matches the page shows there to be.
  const uncounted = $derived(
    page.truncation.source === 'local-search' &&
      page.truncation.total_is_counted === false,
  );
  const first = $derived(page.count === 0 ? 0 : page.offset + 1);
  const last = $derived(page.count === 0 ? 0 : page.offset + page.count);
  const shown = $derived.by(() => {
    if (short) {
      const here =
        first > 1
          ? `${figure(first)} to ${figure(last)}`
          : `${uncounted ? 'The first ' : ''}${figure(last)}`;
      if (uncounted) return here;
      const more =
        page.truncation.source === 'local-search' &&
        page.truncation.total_is_capped;
      return `${here} of ${figure(page.total)}${more ? '+' : ''}`;
    }
    const here = `Showing ${figure(first)} to ${figure(last)}`;
    if (uncounted) return here;
    const all = `${here} of ${figure(page.total)}`;
    return page.truncation.source === 'local-search' &&
      page.truncation.total_is_capped
      ? `${all}+, the first ${figure(page.navigation_limit)} listed`
      : all;
  });
</script>

<!-- That none was found is said once, right below. -->
{#if page.total > 0 || (uncounted && !short)}
  <p class="ranking-summary" data-matches-counted={!uncounted}>
    <span>{shown}</span>
    {#if uncounted}
      <span>
        {#if counting}
          Counting the matches…
        {:else}
          At least {figure(page.total)}
          {page.total === 1 ? 'match' : 'matches'}; they could not be counted in
          time.
        {/if}
      </span>
    {/if}
  </p>
{/if}

<style>
  .ranking-summary {
    margin: 0;
  }
  span:first-child {
    color: var(--text);
    font-weight: 600;
  }
</style>
